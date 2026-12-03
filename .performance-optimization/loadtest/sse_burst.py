"""SSE thread-starvation repro (05 s1.1) at scale: N EventSources open *at once* (server
restart -> every tab reconnects; session restore), then a new tab opens SSE on a job that has
never run, POSTs a run, and times run_started. Needs a server seeded with >= 24 lt-* jobs.

    python sse_burst.py http://127.0.0.1:PORT N [probes=3]
"""

import asyncio
import sys
import time

import httpx

B, N = sys.argv[1], int(sys.argv[2])
P = int(sys.argv[3]) if len(sys.argv) > 3 else 3


async def idle(job: str) -> None:
    async with httpx.AsyncClient(timeout=httpx.Timeout(10, read=None)) as c:
        async with c.stream("GET", f"{B}/api/jobs/{job}/events") as r:
            async for _ in r.aiter_lines():
                pass


async def main() -> None:
    tasks = [asyncio.create_task(idle(f"lt-{i % 20:02d}")) for i in range(N)]
    await asyncio.sleep(4)
    res = []
    async with httpx.AsyncClient(timeout=60) as c:
        for k in range(P):
            job, got, t = f"lt-{21 + k:02d}", asyncio.Event(), {}

            async def lis(job=job, got=got, t=t):
                async with httpx.AsyncClient(timeout=httpx.Timeout(10, read=None)) as sc:
                    async with sc.stream("GET", f"{B}/api/jobs/{job}/events") as r:
                        async for line in r.aiter_lines():
                            if "run_started" in line:
                                t["g"] = time.perf_counter()
                                got.set()
                                return

            task = asyncio.create_task(lis())
            await asyncio.sleep(0.5)
            t0 = time.perf_counter()
            h = await c.get(f"{B}/api/health")
            th = (time.perf_counter() - t0) * 1000
            t0 = time.perf_counter()
            await c.post(f"{B}/api/jobs/{job}/runs")
            try:
                await asyncio.wait_for(got.wait(), 45)
                ms = (t["g"] - t0) * 1000
            except TimeoutError:
                ms = None
            res.append(
                {"new_tab_ms": ms and round(ms), "health_ms": round(th), "status": h.status_code}
            )
            task.cancel()
            await asyncio.sleep(3)
    print({"streams": N, "probes": res})
    for t in tasks:
        t.cancel()


asyncio.run(main())
