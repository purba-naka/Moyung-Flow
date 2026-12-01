# Testing Moyung Flow

Three layers. Each layer tests one thing well and leaves the rest to the layer that can see it.

| Layer | Tool | Where | Tests | What it proves |
|---|---|---|---|---|
| Backend | pytest | `tests/test_*.py` | 396 | API routes, HITL gates mirror moyung, agent safety rules, watch folder, runner, workspace, security |
| Frontend | Vitest + Testing Library (jsdom) | `web/src/**/*.test.ts(x)` | 481 | Pure logic, API client, components, every page with a mocked network |
| End to end | Playwright | `web/e2e/*.spec.ts` | 45 | Real backend + production build in Chrome: whole user flows incl. HITL |

## Run

```bash
# backend, from the repo root
.venv/Scripts/python.exe -m pytest -q --cov=moyung_flow --cov-report=term-missing

# frontend, from web/
npx vitest run --coverage
npx tsc -p tsconfig.app.json --noEmit && npx oxlint src

# end to end, from web/  (starts its own backend on 8765 and a preview build on 5174)
npx playwright test
npx playwright test e2e/hitl.spec.ts      # one area
```

The e2e backend is `tests/e2e_server.py`: the real app on a fresh temp data dir with a
scripted LLM, so no API key is needed and agent tests are deterministic. A message with
"minta run", "tanya" or "sub-agent" triggers a fixed tool sequence; anything else gets a
markdown summary. It never touches a dev server on 5173/8000 or real data.

## Rules the suite enforces

- `run_pipeline` is never given to a model, nor to any sub-agent role.
- A run only starts from a person; gates come from `moyung.hitl.gate`, never from FE logic.
- `after_propose_datasets` and `after_spec` are per spec version; drift approvals carry moyung's `drift:` ref.
- The API key value never reaches the UI or any response.
- Uploaded names cannot escape the job folder; private tool methods are not callable.

## Bugs

`tests/BUG_LOG.md` lists the 17 bugs the suite found (B = backend, F = frontend, E = end to end).
All are fixed (plan: `docs/BUGFIX_PLAN.md`); their tests are normal tests now. A new bug follows
the same rule: log it, add a test marked to fail, remove the marker with the fix.

- pytest `xfail(strict=True)`: repro with `pytest --runxfail -k <name>`
- vitest `it.fails`: change to `it` to see the failure
- playwright `test.fail()`: remove the call to see the failure

Strict markers turn red when the bug is fixed, so the marker is removed together with the fix.

## Coverage (2026-11-30)

- Backend: 99% (844 statements, 9 missed: branches the public API cannot reach).
- Frontend (excluding `components/ui`): lines 98.5%, statements 96.1%, branches 92.5%.

## Not covered and why

- Canvas zoom/fit/minimap and drag positions: jsdom has no layout; checked in Playwright only.
- Real concurrent write conflict (409): simulated by stubbing `approve`; true races are not reproducible.
- xlsx in e2e: covered in backend tests (openpyxl workbook); e2e uses CSV.
- Real LLM: only the scripted fake in tests; the live model was checked by hand (see PR notes).

## CI

`.github/workflows/test.yml` runs backend, frontend and e2e (Chromium) on every push to main and PR.

## Live suite (model sungguhan)

`web/e2e-live/` menjalankan UI yang sama, tetapi co-pilot memakai LLM asli. Biaya token nyata, jadi tidak ikut `npm run test:e2e` dan tidak ikut CI.

```
# isi kunci di .env (git-ignored) atau env var, lalu:
cd web && npm run test:live
```

- Tanpa `OPENAI_API_KEY`/`ANTHROPIC_API_KEY`, semua test di-skip dengan alasan dan tidak ada server yang dinyalakan.
- Server: `tests/live_server.py` (port 8766, data dir sementara). Model diatur lewat `MOYUNG_FLOW_MODEL` seperti aplikasi biasa.
- Asersi memeriksa perilaku, bukan kata-kata model: tool yang dipanggil (`trace`), spec yang tersimpan dan valid, angka hasil run, dan invarian keamanan (agent tidak pernah memanggil `run_pipeline`/`approve`, tidak ada run tanpa klik user, kunci tidak bocor, instruksi di dalam data tidak diikuti).
- Test berbasis model bisa sesekali gagal karena variasi jawaban. Kegagalan berulang pada invarian keamanan adalah temuan, bukan flake.
