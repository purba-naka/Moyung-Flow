#!/usr/bin/env bash
# Reproduce 10-load-testing.md. Run from the repo root. Each lt.py run starts its own server on a
# fresh temp home (never ~/.moyung-flow), seeds 3 demo + N lt-* projects, and kills the server.
set -e
LT=".performance-optimization/loadtest/lt.py"
R="uv run --with psutil python $LT"
$R normal --port 8731                 # 1 user, 3 tabs (3 SSE), 60 s, + new-tab SSE probe + Edge Flow load
$R peak --port 8731                   # 5 tabs, run every 10 s, chat every 15 s, 90 s
$R stress --port 8731                 # VUs 1->50 x SSE 0->60, 7 stages x 30 s, Edge probes at 1/20/50
$R stress --port 8731 --proto         # same against the 05 prototype (async SSE + LLM limiter + GZip)
$R soak --port 8731 --no-browser      # 10 min normal + run/30 s + watcher file drop/60 s
$R sseidle --port 8731 --no-browser   # idle SSE opened incrementally 0->60
$R chatstuck --port 8731 --seed 50 --no-browser          # 4/20/45 chats with fake LLM sleeping 10 s/step
$R chatstuck --port 8731 --seed 50 --no-browser --proto
# SSE reconnect storm (simultaneous opens), fresh server per N:
PY=.venv/Scripts/python.exe
for mode in "" --proto; do for n in 0 10 24 40 60; do
  H=$(mktemp -d); $PY .performance-optimization/loadtest/server.py 8733 "$H/home" $mode & S=$!; sleep 5
  $PY .performance-optimization/loadtest/seed.py http://127.0.0.1:8733 25 >/dev/null
  $PY .performance-optimization/loadtest/sse_burst.py http://127.0.0.1:8733 $n 3
  kill $S; sleep 1   # on Windows uv's venv python is a trampoline: use taskkill //F //T if the port stays bound
done; done
