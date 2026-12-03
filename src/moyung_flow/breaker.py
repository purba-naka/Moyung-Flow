"""Circuit breaker for the LLM provider. After `threshold` consecutive failures it opens and
calls fail fast. When `cooldown` has passed one probe call is let through (half-open): success
closes the breaker, failure opens it again."""

from __future__ import annotations

import os
import threading
import time
from collections.abc import Callable


def _env(name: str, default: float) -> float:
    try:
        return max(0.0, float(os.environ.get(name) or default))
    except ValueError:
        return default


class Breaker:
    def __init__(
        self,
        threshold: int | None = None,
        cooldown: float | None = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.threshold = threshold or max(1, int(_env("MOYUNG_FLOW_LLM_BREAKER_FAILS", 5)))
        self.cooldown = (
            _env("MOYUNG_FLOW_LLM_BREAKER_COOLDOWN_S", 30) if cooldown is None else cooldown
        )
        self._clock = clock
        self._lock = threading.Lock()
        self._failures = 0
        self._opened_at: float | None = None
        self._probing = False

    def _state(self) -> str:
        if self._opened_at is None:
            return "closed"
        if self._clock() - self._opened_at >= self.cooldown:
            return "half_open"
        return "open"

    def retry_after(self) -> int:
        """Seconds until a call may go through; 0 when one may (closed, or a probe is due)."""
        with self._lock:
            if self._opened_at is None:
                return 0
            if self._probing:
                return 1
            return max(0, int(self.cooldown - (self._clock() - self._opened_at) + 0.999))

    def blocked(self) -> bool:
        """True while calls would fail fast; does not take the half-open probe."""
        with self._lock:
            state = self._state()
            return state == "open" or (state == "half_open" and self._probing)

    def allow(self) -> bool:
        with self._lock:
            state = self._state()
            if state == "closed":
                return True
            if state == "half_open" and not self._probing:
                self._probing = True
                return True
            return False

    def success(self) -> None:
        with self._lock:
            self._failures, self._opened_at, self._probing = 0, None, False

    def failure(self) -> None:
        with self._lock:
            self._failures += 1
            if self._opened_at is not None or self._failures >= self.threshold:
                self._opened_at = self._clock()
            self._probing = False

    def release(self) -> None:
        """A probe ended without a verdict (cancelled): let the next call probe."""
        with self._lock:
            self._probing = False

    def snapshot(self) -> dict:
        with self._lock:
            state = self._state()
            return {
                "state": "half_open" if state == "half_open" and self._probing else state,
                "failures": self._failures,
                "threshold": self.threshold,
                "cooldown_s": self.cooldown,
            }
