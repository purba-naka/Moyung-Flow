# moyung-flow: Database / Data-Path Optimization Plan (04)

Date: 2026-12-03. Inputs: `01-profiling.md`, `03-ux-analysis.md`.
Benchmarks: scratch scripts in `C:\tmp\mfdb\` (`b.py`, `c.py`), run with the repo `.venv` Python and duckdb 2.0.1. I did not modify the repo or the installed `moyung`, did not start any servers, and did not touch `~/.moyung-flow`.
Legend: **[M]** measured (here or in 01), **[E]** estimated from measured components.

## 0. Mapping "database tuning" onto this app

| Classic lever | Equivalent here | Applies? |
|---|---|---|
| Slow query log | cProfile of endpoints (01 §1) plus an optional `MOYUNG_FLOW_TIMING=1` middleware that logs requests over 200 ms | Yes, in a light form |
| Indexes | Precomputed results keyed by content hash: gate/drift cache, profile cache, Parquet snapshot of each parsed source | Yes. DuckDB ART indexes do **not** help, because every query is a full-scan ETL over a freshly loaded table |
| Query optimization | Avoid the work entirely: no per-parse `connect()`, no double source load, no extra Python re-read, no double `infer_schema` | Yes. This is the biggest win |
| Connection pooling | One long-lived, locked "parser" DuckDB connection, with a `cursor()` per thread or per call | Yes, but only for **data-less** connections (see §4) |
| Redis / memcached | In-process `dict`/LRU caches | **No Redis.** This is a single-user, single-process local app. A network cache would add a daemon, a port and serialization cost and would gain nothing. Process memory is the cache tier |
| Read replicas | – | **No.** There is one user and one process, the files sit on local disk, and there is nothing to replicate to |
| Sharding / partitioning | – | **No.** The data is per-project files of MB scale. Projects are already "sharded" by directory (`workspace.py:1-8`). Partitioned Parquet only becomes worth it at sources of 100 MB+ |
| Persistent DB file | Not recommended. Runs need a fresh, sandboxed connection (`allowed_paths` lock in `base.py:296-321`). Parquet snapshots give the reuse without shared mutable state | Partial (Parquet) |

## 1. Optimized data paths: before and after

| # | Path | Before | After | How measured |
|---|---|---|---|---|
| A | `sqlexpr._parse` (one expression parse) | 21.4 ms (`duckdb.connect()` + parse) [M] | 0.40 ms with a `cursor()` on a shared connection, 0.33 ms reusing the connection, **0.00005 ms** on an LRU hit [M] | `b.py` |
| A | `sqlexpr.bind` (temp table + bind) | ~26 ms (`connect()` + lock settings) [M, 01] | 0.67 ms with a cursor on a shared **locked** connection [M]. The cursor inherits `enable_external_access=false` (verified: `read_csv` refused) [M] | `c.py` |
| A | run wide-80 (80 steps, 2k rows) | 8.53 s [M] | ~1.0–1.5 s [E]. 321 connects × ~25 ms ≈ 6.2 s is removed, and dropping the duplicate `infer_schema` saves ~0.3 s more | from 01 §1.4 + A |
| A | validate / spec PUT, wide-80 | 5.4 s [M] | ~0.6 s [E] | same |
| A | validate big-200000 | 541 ms [M] | ~330 ms [E] (parse 175 ms → ~5 ms) | |
| B | `GET /api/jobs`, 33 projects | 2.9 s [M] | warm: ~40–60 ms [E] (33 × `Job.open` ~1.7 ms + stats + cache lookup). Cold: unchanged, or ~0 with persisted counts | cache (§3) |
| B | `GET /gates` big-200000 | 193 ms [M] | warm: ~5 ms [E] (sha check by stat key + dict hit) | |
| C | source load (200k CSV) | `read_table_file` 148 ms ×2 per run [M]: CSV load 66 ms + sniff 28 ms + DESCRIBE/CAST + Python re-read | Parquet snapshot load **11.5 ms**, lazy view 0.85 ms [M]. Once per run instead of twice → ~0.25 s saved per 200k run [E] | `b.py` |
| C | `_refuse_dropped_lines` | 34 ms at 200k, reads the whole file [M] | Read only the first `skip` lines (`itertools.islice`): <1 ms [E]. Also reuse the result of the one `sniff_csv` call (28 ms [M]) instead of sniffing twice | |
| D | `/profile?file=` big-200000 | 290 ms [M] | warm ~1 ms [E] (dict hit). Cold uses the Parquet snapshot, ~150 ms [E] | |
| E | `Job.state` deep copy | ~1.3 ms each, 227 per list = 0.3 s [M] | read-only accessor: ~0 [E] | |
| F | `preserve_insertion_order=false` | CSV load 66.0 ms | 61.6 ms (−7 %) [M] | `b.py`. Not worth it: row order is part of output semantics |
| – | sha256 of a 5.7 MB file | 2.9 ms in memory [M] (9–13 ms with I/O, 01) | key on `(path, size, mtime_ns)` → stat 0.004 ms [M]. Hash only on a miss | `b.py` |

## 2. "Index" equivalents

1. **Gate/drift result cache** (moyung-flow). Today, a list view computes blocking gates by re-ingesting every CSV, which is the same pattern as a full table scan per row in a listing. Store the result keyed by content (§3.1). This gives the biggest user-visible win: Projects LCP 3.1 s → <1 s.
2. **Persisted blocking summary** (moyung-flow, optional, second phase). Write `{"blocking": n, "key": ...}` into `jobs/<id>/flow.json` meta via the existing atomic `update_meta`, after every gates computation, spec PUT, approval, upload or run. `list_jobs` (`api.py:278-287`) can then read meta only and **never** call `host.gates`. This survives restarts. On a key mismatch it falls back to recomputing lazily, or it shows "?" and fills in later.
3. **Parquet snapshot of parsed sources** (moyung repo, behind a flag; moyung-flow passes a cache dir). Write `<home>/cache/src/<sha256>-<optionshash>.parquet` after the first `_create_table`, with the post-CAST types. Later loads use `read_parquet` (11.5 ms against 66 ms + sniff). Also covers xlsx regions (`inspect/tables.load_region`), where parsing is even more expensive. The key **must** include the reader options (delimiter, decimal, types, header, region ref), because the same file read with other options gives a different table. The read sandbox must list the snapshot path in `allowed_paths` (`base.py:319`).
4. **Profile cache** keyed by `(file sha256, ref, profile-code version)`.
5. Not useful: DuckDB indexes or `CREATE INDEX` on loaded tables. Tables are built, scanned once and dropped, so an index build costs more than it saves.

## 3. Caching strategy

All caches are in-process and live in a new `src/moyung_flow/cache.py`: a small `OrderedDict` LRU behind a `threading.Lock`. There is no external store.

| Cache | Key | Value | Invalidation | Bound |
|---|---|---|---|---|
| 3.1 gates | `(job_id, state.version, spec version number, tuple(stat_key(f) for f in source files), policy/approvals hash)` | gates dict (JSON-safe, so return a copy or treat it as immutable) | Implicit: any state write bumps `version`; a re-upload changes size/mtime/sha. Also delete explicitly in the upload, spec PUT and approve handlers | 256 entries (~a few KB each) |
| stat→sha | `(abs path, st_size, st_mtime_ns)` | sha256 | Implicit through mtime/size | 1024 entries |
| 3.2 profile | `(sha256, ref)` | profile dict | Content-addressed, never stale | 64 entries **and** a ~32 MB size cap (profiles hold samples) |
| 3.3 parse (moyung) | `(expr, wrap)` | parsed JSON dict, stored as JSON text and `json.loads` on hit, or treated as immutable | Pure function of the duckdb version | `lru_cache(maxsize=4096)` |
| 3.4 Parquet snapshots | `sha256 + options hash + moyung schema version` | file on disk | Content-addressed. GC by LRU on access time when the cache dir exceeds e.g. 1 GB or 2× the total size of `files/`. Delete a job's entries when the job is deleted | disk-bounded |
| `Job.open` | not cached | – | JSON parse costs 1.7 ms [M] and caching it would invite stale-state bugs | – |

**Correctness risks**
- *Stale gates after an out-of-band change.* The watch-folder scan or an agent turn that edits state also bumps `state.version`, so it is covered. Files replaced on disk while keeping the same size and mtime are a theoretical miss, so the full sha must be in the drift ref (`_drift_ref` already uses `_source_shas`). Keep `/gates` on the Flow page able to force a fresh computation (`?fresh=1`), which runs before Run.
- *Run gate decisions must never use the cache.* `run_pipeline`/`plan_load` enforce gates inside moyung on their own, and the cache only serves display. State this in code comments.
- *Mutating cached dicts:* return `copy.deepcopy` (cheap for gates) or freeze them.
- *Multi-process:* only one uvicorn worker is expected. If someone runs 2 workers, each process gets its own cache, and the version keys stay correct.

## 4. DuckDB connection reuse and configuration

**Constraints**
- A `DuckDBPyConnection` is not safe for concurrent use from several threads. `cursor()` creates a separate connection to the same database and is safe for one thread each. I ran 8 threads × 200 parses with per-thread cursors: 0.133 s with no errors [M].
- Run connections use `allowed_paths`/`allowed_directories` and then `enable_external_access=false`. These settings are database-wide and cannot be widened later (`base.py:300-321`). So **run/inspect connections must stay fresh per run.** This costs ~1–2 connects per run, which is fine.
- Only the **data-less** connections are candidates for pooling: `_parse`, `bind`, `_aggregates`, `type checks` (`sqlexpr.py:83,189,198,278,298`), `base.py:84` and `relops.py:38`. Together they make up ~99 % of the connects (321 of 323 in wide-80).

**Design (moyung repo, `moyung/nodes/base.py`)**
```python
_PARSER = None
_PARSER_LOCK = threading.Lock()


def scratch() -> duckdb.DuckDBPyConnection:  # cursor on one locked, data-less db
    global _PARSER
    with _PARSER_LOCK:
        if _PARSER is None:
            _PARSER = connect(memory_limit="256MB")
    return _PARSER.cursor()  # caller: `with scratch() as con:`
```
- Use one cursor per call and close it in `with`. Temp tables (`__s` in `bind`) are scoped per cursor connection, so binds on concurrent run threads, SSE handlers or request threads don't collide. Per-call cursors cost 0.4–0.67 ms [M], which is cheap enough that thread-locals (and their leak/fork concerns) are unnecessary.
- `_parse`: `@lru_cache(4096)` over the `json_serialize_sql` text, sitting on top of `scratch()`.
- `memory_limit`: keep 4GB for run connections. Set the parser db to 256 MB. Consider a `MOYUNG_MEMORY_LIMIT` env override, because 4 GB per connection with several concurrent runs could over-commit a laptop.
- `threads`: keep the default (cores). Set `threads=1` on the parser db, since parsing is single-threaded and this avoids spawning a pool.
- `preserve_insertion_order`: **keep true.** It measured only −7 % [M], and turning it off would reorder outputs, which breaks output determinism and sha-based drift checks.
- `temp_directory`: set it to `<MOYUNG_FLOW_HOME>/cache/duckdb-tmp` for run connections, so a spill at 200k+ rows doesn't land in CWD. The directory must be allowed before the lock.
- CSV reader: call `sniff_csv` once and pass `delim`/`skip`/`header` explicitly to `read_csv`. Pass `sample_size` only when needed. Use a single `CREATE TABLE AS SELECT CAST(...)`, as today.

## 5. Implementation plan (priority order)

| P | Change | Where | Effort | Gain |
|---|---|---|---|---|
| 1 | Shared locked parser db + `cursor()` per call. Replace `duckdb.connect()`/`connect()` in `_parse`, `bind`, `_aggregates`, type helpers and `relops` | **moyung**: `nodes/base.py:296-322`, `nodes/sqlexpr.py:83,189,197-201,278,298`, `nodes/base.py:84`, `nodes/relops.py:38` | S (½ day + tests) | run wide-80 8.5 s → ~1.5 s, validate 5.4 s → ~0.6 s [E from M] |
| 2 | `lru_cache` on `_parse` | **moyung** `sqlexpr.py:197` | XS | repeat validate/PUT parse ~0 |
| 3 | Gates cache (key per §3.1) + stat→sha cache + invalidate in upload/spec/approve handlers | **moyung-flow** `host.py:38-109`, new `cache.py`, `api.py:278-287` (list), the `/gates` route | S–M (1 day) | `/api/jobs` 2.9 s → ~50 ms warm; `/gates` 193 → ~5 ms; also cuts the 0.3–0.6 s of gates on the run feedback path (03 §2) |
| 4 | Persist the blocking count in `flow.json` meta; `list_jobs` reads meta only | **moyung-flow** `api.py:285-287`, `workspace.py update_meta` | S | cold start list ~O(projects × 2 ms) |
| 5 | Read-only state accessor (`Job.state_view` returning the model without a copy, documented as read-only); use it in `host.gates`, `_version`, `list_jobs`, `/runs/last` | **moyung** `state.py:397`; **moyung-flow** `host.py:31,40`, `api.py:441-443` (also stop opening the job twice) | S | −0.3 s in the list (moot after #3), −1–10 ms per GET |
| 6 | Drop the duplicate `infer_schema` in `run` (bind already happened at build time) | **moyung** `nodes/general.py:176` (and the same pattern in other nodes) | S, but needs care (the run-time check guards against schema drift between build and run) | ~0.3 s for wide-80 |
| 7 | `_refuse_dropped_lines`: read only the first `skip+2` lines; share one sniff | **moyung** `nodes/source.py:475-493,431-433` | XS | ~30 ms per 200k load |
| 8 | Load each source once per run: pass the rebind-loaded relation/con into `engine._load_sources`, or make rebind only DESCRIBE (`LIMIT 0`) | **moyung** `rebind.py:264,336-354`, `engine.py:685` | M | ~150 ms per 200k run/validate |
| 9 | Profile cache by `(sha, ref)` | **moyung-flow** `host.py:113-130` | XS | `/profile` 290 → ~1 ms warm; helps Discovery (881 ms tab switch, 03) |
| 10 | Parquet snapshot cache for csv/xlsx sources (opt-in `cache_dir`) | **moyung** `source.py:410-434`, `inspect/tables.py:89,164`; **moyung-flow** passes `<home>/cache/src` and does GC | M–L | cold loads 148 → ~15 ms at 200k [M components]. Biggest effect on xlsx |
| 11 | `temp_directory` under home, `MOYUNG_MEMORY_LIMIT` env | **moyung** `base.py:296`; **moyung-flow** sets the env | XS | safety, not speed |
| 12 | Slow-request log middleware (>200 ms, env-gated) | **moyung-flow** `api.py` app setup | XS | ongoing observability |

**Sequencing:** moyung-flow can ship #3, #4, #9 and #12 on its own today. #1, #2 and #7 are small upstream PRs to purba-naka/Moyung-ETL that remove most of the step-count scaling. #8 and #10 are larger upstream changes and should come after them.

**Validation per change:** re-run the 01 scripts (`/api/jobs` with 33 projects, wide-80 run/validate, big-200000 gates/profile/run). Compare outputs byte-for-byte with sha256 against the baseline run. Add a concurrency test that runs 2 pipelines and validate in parallel threads to exercise the cursor and temp-table isolation of #1.
