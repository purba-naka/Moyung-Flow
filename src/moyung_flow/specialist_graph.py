"""Bounded scheduling for independent, read-only specialists."""

from collections import deque
from collections.abc import Callable
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from copy import deepcopy
from graphlib import CycleError, TopologicalSorter
from threading import BoundedSemaphore, Event
from typing import Any

from moyung_flow import telemetry

MAX_WORKERS = 4
_slots = BoundedSemaphore(MAX_WORKERS)
Task = tuple[tuple[str, ...], Callable[[dict], Any]]


class GraphError(Exception):
    """The graph cannot produce a complete, consistent result."""


class GraphBusy(GraphError):
    pass


def _release_slot(_future) -> None:
    _slots.release()


def run_graph(tasks: dict[str, Task], cancelled: Callable[[], bool]) -> dict[str, Any]:
    """Share read-only outputs by node ID. Running reads must cooperate with cancellation.

    A conflicting read must raise or return an explicit error/conflict marker.
    Only timeout and connection exceptions are retried, once per node.
    """
    stopped = Event()

    def check() -> None:
        if stopped.is_set() or cancelled():
            raise GraphError("cancelled")

    def read(name: str, inputs: dict) -> Any:
        for attempt in range(2):
            check()
            try:
                value = tasks[name][1](deepcopy(inputs))
            except (TimeoutError, ConnectionError):
                if attempt:
                    raise
                continue
            if isinstance(value, dict):
                if value.get("conflict"):
                    raise GraphError(f"conflict: {name}")
                if value.get("error") or value.get("ok") is False:
                    raise GraphError(f"failed: {name}")
            return value

    check()
    graph: TopologicalSorter[str] = TopologicalSorter()
    for name, (deps, _) in tasks.items():
        if not tasks.keys() >= set(deps):
            raise GraphError(f"missing dependency: {name}")
        if len(set(deps)) != len(deps):
            raise GraphError(f"duplicate dependency: {name}")
        graph.add(name, *deps)
    try:
        graph.prepare()
    except CycleError as exc:
        raise GraphError("dependency cycle") from exc

    results: dict[str, Any] = {}
    ready = deque(graph.get_ready())
    running = {}
    pool = ThreadPoolExecutor(max_workers=MAX_WORKERS)
    try:
        while graph.is_active():
            check()
            while ready and len(running) < MAX_WORKERS:
                check()
                if not _slots.acquire(blocking=False):
                    if not running:
                        telemetry.REG.inc(
                            "mf_scheduler_overload_total", scheduler="specialist", action="rejected"
                        )
                        raise GraphBusy("busy: specialist capacity exhausted")
                    break
                name = ready.popleft()
                inputs = {dep: results[dep] for dep in tasks[name][0]}
                try:
                    future = pool.submit(read, name, inputs)
                except RuntimeError as exc:
                    _slots.release()
                    raise GraphError("specialist worker unavailable") from exc
                future.add_done_callback(_release_slot)
                running[future] = name
            done, _ = wait(running, timeout=0.05, return_when=FIRST_COMPLETED)
            check()
            for future in done:
                name = running.pop(future)
                try:
                    results[name] = future.result()
                except GraphError:
                    raise
                except Exception as exc:
                    raise GraphError(f"failed: {name}") from exc
                graph.done(name)
            ready.extend(graph.get_ready())
        return {name: results[name] for name in tasks}
    finally:
        stopped.set()
        pool.shutdown(wait=False, cancel_futures=True)
