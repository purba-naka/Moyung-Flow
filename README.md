# Moyung Flow

Aplikasi web lokal (satu pengguna) untuk mengerjakan ETL Excel/CSV lewat alur kerja ala Dataiku:
kanvas flow, co-pilot dengan sub-agent, dan persetujuan manusia. Semua keputusan data ada di
library [moyung](https://github.com/purba-naka/Moyung-ETL); Moyung Flow hanya lapisan UI dan agen di atasnya.

Aturan keras: agen tidak pernah memegang `run_pipeline`. Run hanya mulai dari klik orang; agen
hanya bisa `request_run`. Hal yang sama berlaku untuk mengirim hasil ke database.

## Menjalankan

Butuh Python 3.12+, [uv](https://docs.astral.sh/uv/), dan Node 20+.

```
uv sync
cd web && npm ci && npm run build && cd ..
cp .env.example .env        # isi model dan API key
uv run moyung-flow
```

Buka http://127.0.0.1:8000. Satu proses menyajikan UI dan API.

Tanpa API key, semuanya jalan kecuali co-pilot.

Untuk mengirim hasil langsung ke Databricks atau Snowflake: [docs/KIRIM_KE_DATABRICKS.md](docs/KIRIM_KE_DATABRICKS.md).

## Konfigurasi

Dibaca dari environment, atau dari `.env`. File `.env` dicari berurutan: path di `MOYUNG_FLOW_ENV`,
folder tempat perintah dijalankan, root proyek, lalu `$MOYUNG_FLOW_HOME`. Environment yang sudah ada
tidak ditimpa. `.env` masuk `.gitignore`; jangan pernah commit key.

Nama variabel harus persis seperti tabel di bawah. Variabel lain (misalnya `LLM_MODEL`) diabaikan,
dan nama model berbentuk `provider/model` tanpa spasi atau titik di akhir. Salah konfigurasi seperti
itu, atau kunci yang tidak cocok dengan provider model, ditampilkan sebagai peringatan di halaman
Pengaturan dan saat server mulai.

| Variabel | Fungsi | Bawaan |
|---|---|---|
| `MOYUNG_FLOW_MODEL` | model LiteLLM, mis. `anthropic/claude-sonnet-4-5` atau `openai/<model>` | `anthropic/claude-sonnet-4-5` |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` | key sesuai penyedia | - |
| `OPENAI_API_BASE` | gateway yang kompatibel dengan OpenAI | - |
| `DATABRICKS_SERVER_HOSTNAME`, `DATABRICKS_HTTP_PATH`, `DATABRICKS_TOKEN` | login untuk mengirim hasil ke Databricks; butuh `uv sync --extra databricks` | - |
| `DATABRICKS_CATALOG`, `DATABRICKS_SCHEMA`, `DATABRICKS_VOLUME` | isian awal alamat tujuan | - |
| `SNOWFLAKE_ACCOUNT`, `SNOWFLAKE_USER`, `SNOWFLAKE_PASSWORD`, `SNOWFLAKE_WAREHOUSE`, `SNOWFLAKE_ROLE` | login untuk mengirim hasil ke Snowflake; butuh `uv sync --extra snowflake` | - |
| `SNOWFLAKE_DATABASE`, `SNOWFLAKE_SCHEMA`, `SNOWFLAKE_STAGE` | isian awal alamat tujuan | - |
| `MOYUNG_FLOW_HOME` | folder data (job, state, upload, watch) | `~/.moyung-flow` |
| `MOYUNG_FLOW_USER` | nama approver di jejak audit | `local` |
| `MOYUNG_FLOW_WEB` | folder build UI | `web/dist` |
| `PORT` | port server | `8000` |
| `MOYUNG_FLOW_METRICS` | `1` mengaktifkan `GET /api/metrics` (JSON, atau Prometheus dengan `?format=prom`) dan `POST /api/_client-log` | `0` |
| `MOYUNG_FLOW_SLOW_MS` | request yang lebih lama dari ini dicatat sebagai `http.slow` | `500` |
| `MOYUNG_FLOW_LOG_LEVEL` | level log JSON (`$MOYUNG_FLOW_HOME/logs/server.jsonl` + stderr) | `INFO` |
| `MOYUNG_FLOW_LLM_TIMEOUT` | batas waktu (detik) per panggilan LLM; 2 retry otomatis, giliran co-pilot maksimal 600 detik | `120` |
| `MOYUNG_FLOW_LLM_SLOTS` | jumlah giliran co-pilot yang boleh jalan bersamaan (sisanya antre, lalu 503 `busy`) | `4` |
| `MOYUNG_FLOW_LLM_BREAKER_FAILS` | jumlah kegagalan LLM berturut-turut sebelum circuit breaker terbuka (chat langsung 503 `llm_unavailable`; status di `llm` pada `/api/health`) | `5` |
| `MOYUNG_FLOW_LLM_BREAKER_COOLDOWN_S` | detik breaker terbuka sebelum satu panggilan percobaan (half-open) | `30` |
| `MOYUNG_FLOW_MAX_RUNS` | jumlah run pipeline bersamaan di seluruh server; sisanya antre (event `run_queued`) | `2` |
| `MOYUNG_FLOW_PARALLEL_TOOLS` | `1`: tool call read-only dan `spawn_subagent` dalam satu balasan LLM berjalan bersamaan (tool yang mengubah spec tetap serial, hasil kembali sesuai urutan); `0` mematikan | `1` |
| `MOYUNG_FLOW_STREAM` | `1`: balasan teks orchestrator di-stream (`agent_delta`, efemeral, digabung ~80 ms) sehingga teks muncul sebelum giliran selesai; gagal di tengah stream jatuh kembali ke panggilan biasa; `0` mematikan | `1` |
| `MOYUNG_FLOW_ORJSON` | `0` mematikan encoder/decoder orjson untuk respons API dan `flow.json` (kembali ke `json` standar) | `1` |
| `MOYUNG_FLOW_SLO_PERSIST` | `0` mematikan penyimpanan bucket SLO per menit ke `$MOYUNG_FLOW_HOME/logs/slo.jsonl` (dimuat ulang saat start, ditulis tiap 60 detik dan saat shutdown, ukuran dibatasi 2 MB) | `1` |
| `MOYUNG_FLOW_PROFILE` | `1`: `?_profile=1` pada request non-SSE mengembalikan laporan HTML pyinstrument; `sample:0.02`: profil 2 % request, simpan yang > 200 ms. Butuh extra: `uv sync --extra profile` | mati |
| `MOYUNG_FLOW_PROFILE_DIR` | folder hasil profil mode `sample` | `$MOYUNG_FLOW_HOME/profiles` |
| `MF_PERF` | `1` menjalankan suite perf `tests/perf` (sama dengan `pytest --perf`) | - |

Data tersimpan permanen di `MOYUNG_FLOW_HOME`, jadi restart tidak menghapus apa pun.

## Pengembangan

```
uv run moyung-flow          # API di :8000
cd web && npm run dev       # UI di :5173, proxy /api ke :8000
```

## Tes

```
uv run pytest                              # backend
cd web && npm test                         # Vitest
cd web && npx playwright test              # E2E (LLM palsu berskrip)
```

Detail ada di `tests/TESTING.md`; bug yang pernah ditemukan di `tests/BUG_LOG.md`.
