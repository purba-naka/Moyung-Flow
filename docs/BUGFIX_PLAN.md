# Rencana perbaikan BUG_LOG (17 bug, 2026-11-30)

Prinsip: perbaiki kelas bug, bukan satu kasus. Setiap bug sudah punya test merah yang ditandai
(xfail strict / it.fails / test.fail). Alur per bug: hapus penanda -> lihat merah -> perbaiki ->
hijau. Penanda strict menjamin tidak ada perbaikan yang lupa dicabut penandanya.

## Kelompok A: job id di route API (B002, B003)
Akar: tiap route harus ingat memanggil `tools(job_id)`; tiga route lupa, dan `Job.open`/`ws.exists`
dipanggil sebelum validasi id.
Perbaikan kelas: satu dependency FastAPI `JobId` yang memvalidasi id dan keberadaan job; semua
route `/api/jobs/{job_id}...` memakainya di signature, sehingga route baru tidak bisa lupa.
Plus handler global `WorkspaceError -> 404` sebagai jaring kedua.
Test penjaga: test yang sudah ada memparametrisasi 404 untuk SEMUA route job.

## Kelompok B: error moyung jadi 500 (E001)
Akar: `host_call` hanya menangkap `StateError, ValueError`; NodeError dari pembacaan tabel lolos.
Perbaikan kelas: `host_call` menangkap tuple error yang sama dengan yang dipakai moyung untuk
tool-nya (`moyung.tools._ERRORS`), jadi satu sumber kebenaran: apa pun yang moyung anggap
"error untuk pengguna" juga 422 di host.

## Kelompok C: validasi upload (E002, B004)
Akar: aturan file hanya ada di watch folder; upload langsung tidak punya aturan.
Perbaikan kelas: satu fungsi `Workspace.accept_upload(name)` (ekstensi tabel + panjang nama),
dipakai oleh upload API DAN watch folder. `TABLE_EXTENSIONS` pindah ke workspace (satu sumber).
Nama panjang dipotong (stem <= 100, ekstensi tetap) agar tidak gagal di filesystem.

## Kelompok D: input model yang tidak rapi (B005, B006)
Akar: argumen tool dari LLM dipercaya bentuknya.
Perbaikan kelas: normalisasi di satu titik saat tool call diterima (`arguments or "{}"`) dipakai
oleh trace, `_call_dict`, dan `_invoke`; `spawn_subagent` memvalidasi role sebelum menaikkan
counter dan mengembalikan error tool, bukan exception.

## Kelompok E: nomor urut event (B001)
Akar: seq = panjang list yang dipangkas.
Perbaikan: counter per job yang tidak pernah turun; list tetap dipangkas 500.

## Kelompok F: identitas run di riwayat (E005)
Akar: run dibedakan dengan `at` (presisi detik, dari moyung).
Perbaikan (FE, moyung tidak diubah): id run = `at#urutan` (urutan di antara run dengan `at` yang
sama), dipakai untuk key React dan pilihan.

## Kelompok G: input FE yang rusak (F001, F002, F003, F004)
- F001 parseHash: decode aman; segmen yang tidak bisa didecode dipakai apa adanya.
- F002 fmtTime/fmtRel: tanggal tidak valid -> ''.
- F003 typeTone: cek temporal sebelum integer; regex integer dengan batas kata.
- F004 api.call: parse JSON dengan aman; error non-JSON tetap ApiError(status, statusText).

## Kelompok H: state UI (E003, E004, F005, F006)
- E003: setelah upload pertama, file baru otomatis dipilih (efek: bila `file` kosong dan ada file).
- E004: balasan moyung "nothing about ..." = tidak ada hasil.
- F005: field inputs NodeForm diberi `htmlFor`/`id`.
- F006: pilihan enum dipetakan kembali ke nilai enum asli (angka tetap angka).

## Urutan
E (B001, High) -> A -> B -> C -> D -> F -> G -> H. Setelah tiap kelompok: suite lapis terkait.
Akhir: tiga suite penuh, coverage, BUG_LOG status `fixed` + ringkasan perbaikan per baris.
