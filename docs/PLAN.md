# Moyung Flow: Rencana Agentic Workflow (draft brainstorming)

Status: draft 1, 2026-11-30. Belum ada kode. Semua keputusan di bawah masih bisa diubah.

## 1. Tujuan

Web app lokal (self-hosted) dengan kanvas Flow/DAG gaya Dataiku. Mesinnya library `moyung`. Agent AI bekerja sebagai co-pilot dan bisa memanggil sub-agent untuk tugas tertentu. Setiap keputusan penting tetap lewat gate HITL. Targetnya, semua kemampuan moyung bisa dipakai dari UI.

## 2. Pembanding: apa yang diambil dari produk besar

| Produk | Konsep yang diambil | Versi Moyung |
|---|---|---|
| Dataiku | Flow: Dataset -> Recipe -> Dataset, zona, explore/chart per dataset | Kanvas: Source, Step, Check, ML, Output, Load |
| Databricks | Jobs/Workflows, run history, Unity Catalog lineage | Run history dari `JobState.runs`, lineage dari `_upstream` |
| dbt | Model + tests + docs, ref() graph | Spec = model, checks = tests, `spec_history` = versi |
| Airflow/Dagster | Asset, sensor, schedule | Watch folder + `auto` + `rebind` |
| Great Expectations | Expectation suite, data docs | `quality.py` checks + `verify_run` report |
| Alteryx/KNIME | Node palet drag & drop | `node_catalog` (19 node) jadi palet |

Hal yang sengaja TIDAK diambil (YAGNI untuk lokal): cluster compute, Spark, multi-tenant, notebook penuh.

## 3. Pemetaan moyung -> konsep Flow

| Konsep UI | Sumber di moyung |
|---|---|
| Project | `JobState` (satu job = satu project) |
| Dataset input | `FileRef` / `ConnRef` + role, `Source` |
| Discovery panel | `workbook_map`, `sheet_regions`, `render_range`, `propose_datasets`, `find_text`, `compare_sheets`, `formula_lineage`, `relate_tables` |
| Explore dataset | `profile_region`, `sample_data` |
| Recipe (node) | 19 step `@node`: drop_rows, fill_down, unpivot, unpivot_groups, parse_hierarchy, split_header_token, select, rename, cast, filter, derive, fill_missing, sort, dedupe, window, join, union, group_by, pivot |
| Skema per edge | `infer` setiap node (tanpa data) -> validasi live |
| Quality gate node | 9 jenis check (not_null ... reconcile), severity error/warn |
| ML zone | `ml` section: split, roles, preprocessing, `ml_candidates`, leakage |
| Output | parquet/csv per output |
| Load node | `plan_load` + `compare_target` (snowflake/databricks/bigquery), `record_load` |
| Run | `run_pipeline`, status ok/partial/failed, `blocked` |
| Run detail | `RunReport.nodes/outputs/checks/verify` |
| Versi | `spec_history`, `spec_sha256` |
| Inbox approval | `HitlState.pending`, 7 checkpoint, `approve`/`answer` |
| Knowledge | `lookup_knowledge` + `knowledge` |
| Recycle/automation | `rebind_sources`, `auto`, drift approval |

Kesimpulan: kanvas bisa digambar langsung dari spec. Spec tetap satu-satunya sumber kebenaran; UI hanya editor dan viewer spec.

## 4. Arsitektur

```
Browser (React + React Flow)
   |  REST + SSE/WebSocket (event run & agent)
FastAPI backend  ---- moyung (JobTools, engine, FileStore)
   |                         |
Agent runtime           Workspace di disk
(orchestrator + sub-agent)   jobs/<id>/state.json, files/, out/, snapshots/
   |
LLM provider (LiteLLM: Claude/OpenAI/lokal)
```

Prinsip:
1. Backend tipis. Semua logika data tetap di `moyung`; backend hanya membungkus `JobTools` dan host-only API (`add_file`, `add_connection`, `approve`, `answer`).
2. Satu jalur tulis. Edit dari UI dan edit dari agent sama-sama lewat `save_spec`/`edit_spec`, jadi validasi, history, dan konflik versi (`StateConflict`) berlaku sama.
3. Kredensial database hanya di host (env/keyring). `ConnRef` tetap tanpa secret.
4. Run berjalan di worker proses terpisah agar UI tidak macet, progres dikirim lewat SSE.

## 5. Desain agent

### 5.1 Orchestrator (co-pilot)
- Agent utama yang berbicara dengan user di panel chat samping kanvas.
- Diberi 29 agent tool + `build_context`. Playbook dari `skills/` (understand, build-spec, run-verify, recycle, load) dipakai sebagai system prompt per fase.
- Mode: "Suggest" (agent membuat draft perubahan spec, tampil sebagai diff di kanvas, user klik Apply) dan "Act" (agent langsung `edit_spec`, tetap berhenti di gate HITL wajib).

### 5.2 Sub-agent (dipanggil bila perlu)
| Sub-agent | Tugas | Tool yang diberikan |
|---|---|---|
| Explorer | Petakan workbook besar per sheet secara paralel | workbook_map, sheet_regions, render_range, profile_region, find_text |
| Builder | Susun step untuk satu dataset | node_catalog, get_spec, edit_spec, validate_spec, sample_data |
| Quality | Usulkan checks dan reconcile | profile_region, sample_data, edit_spec, validate_spec |
| ML prep | Role kolom, split, leakage | ml_candidates, edit_spec, apply_ml_preprocessing |
| Loader | Rencana load dan cek target | plan_load, last_run |

Aturan:
- Sub-agent dapat subset tool (least privilege), konteks sendiri, dan hasil berupa ringkasan terstruktur ke orchestrator.
- Hanya orchestrator yang boleh `run_pipeline` dan `ask_human`.
- Batas: kedalaman spawn 1, maksimal N paralel (default 4), budget token per job.
- Penulisan spec paralel aman karena `StateConflict`; sub-agent yang kalah harus re-read dan ulang.

### 5.3 HITL di UI
- Inbox approval berisi semua `pending` dari 7 checkpoint, dengan tombol Approve/Reject dan nama approver.
- Gate tampil di kanvas sebagai badge pada node terkait (drift di Source, failed check di Check node, before_load di Load node).
- Kebijakan per project bisa diatur dari `HitlState.policy`.

## 6. Fitur UI per layar

1. Projects: daftar job, status run terakhir, pending approval.
2. Flow canvas: node dari spec, warna status run, skema di setiap edge, badge gate, zona (Ingest / Transform / Quality / ML / Output / Load).
3. Node inspector: form dari parameter node (`node_catalog`), preview 50 baris, profile kolom.
4. Discovery: tampilan grid Excel (`render_range`), region terdeteksi, tombol "jadikan Source" (`source_for_region`).
5. Run history: daftar `runs`, detail RunReport, diff antar run, verify report.
6. Lineage: graf kolom/tabel dari spec + formula_lineage.
7. Approvals inbox.
8. Knowledge: catatan bisnis yang dipakai agent.
9. Automation: watch folder -> `auto` -> rebind -> run, drift masuk inbox.
10. Settings: koneksi (host-only), provider LLM, batas agent.

## 7. Roadmap build

| Fase | Isi | Hasil yang bisa dicoba |
|---|---|---|
| W0 | Repo baru `moyung-flow`, FastAPI + React skeleton, pip install moyung dari git | App jalan, buat project, upload file |
| W1 | Read-only flow: render spec jadi kanvas, run history, RunReport viewer | Lihat pipeline yang dibuat via MCP |
| W2 | Editor: node inspector, tambah/hapus/sambung node, validasi live via `validate_spec`, preview data | Bangun pipeline tanpa agent |
| W3 | Run worker + SSE progres, approvals inbox | Run dan approve dari UI |
| W4 | Orchestrator agent + chat panel, mode Suggest/Act, diff spec | Co-pilot membangun pipeline |
| W5 | Sub-agent (Explorer, Builder, Quality dulu), budget dan log trace agent | Workbook besar dipetakan paralel |
| W6 | Discovery grid Excel, lineage view, ML zone, Load node | Semua kemampuan moyung terpakai |
| W7 | Automation: watch folder, schedule sederhana, rebind+drift | Recycle file bulanan otomatis |
| W8 | Postgres source (tergantung Phase 5 T5.2-T5.6 di moyung) | Multi-source |

Ketergantungan ke library (dicek 2026-11-30):
- BUG-023 BigQuery quote: sudah diperbaiki di main (`Profile.escape_backslash`), test adversarial hijau.
- CSV non-UTF-8: sudah jadi error satu baris "save it as UTF-8". Opsi `encoding` sengaja belum ada.
- profile_region / sample_data untuk CSV/Parquet/JSON: diperbaiki di branch `table-file-explore` (ref = file id, profile full).
- Sisa: find_text / propose_datasets tetap khusus Excel; Postgres menunggu T5.2-T5.6.

## 8. Keputusan (2026-11-30)

1. Repo terpisah `moyung-flow`.
2. Frontend React + React Flow.
3. LLM lewat LiteLLM.
4. Satu user lokal, tanpa login.
5. Agent tidak boleh run sendiri: `run_pipeline` selalu lewat konfirmasi manusia (mode Act tetap berhenti sebelum run).
6. Scheduler sederhana: watch folder + interval.
7. Editor JSON/YAML spec mentah disediakan di W2, dicatat pemakaiannya; dievaluasi setelah W6 apakah tetap perlu.
