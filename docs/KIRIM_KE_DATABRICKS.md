# Mengirim hasil ke Databricks

Panduan ini memakai Databricks Free Edition, yang gratis. Setelah selesai, tombol **Kirim sekarang** muncul di
halaman Hasil.

> Free Edition hanya untuk keperluan non-komersial. Pakai data contoh, jangan data perusahaan.
> Pengiriman ini sudah diuji dengan database tiruan, tetapi belum dengan akun Databricks sungguhan.
> Mulailah dengan tabel percobaan.

## 1. Buat akun

Daftar di https://signup.databricks.com dan pilih Free Edition. Anda mendapat satu workspace dan satu SQL
warehouse kecil dengan kuota harian. Kalau kuotanya habis, warehouse berhenti sampai kuota dipulihkan; data tidak
hilang.

## 2. Buat tempat untuk file

File dititipkan di sebuah *volume* sebelum masuk ke tabel. Di Databricks, buka **SQL Editor** dan jalankan:

```sql
CREATE VOLUME workspace.default.moyung;
```

Kalau catalog `workspace` tidak ada, lihat nama yang tersedia di menu **Catalog**, lalu pakai nama itu di sini dan di
langkah 5.

## 3. Salin alamat warehouse

Buka **SQL Warehouses**, klik nama warehouse, lalu tab **Connection details**. Salin **Server hostname** dan
**HTTP path**.

## 4. Buat token

1. Klik nama Anda di kanan atas, lalu **Settings**, **Developer**.
2. Di sebelah **Access tokens** klik **Manage**, lalu **Generate new token**.
3. Isi masa berlaku, misalnya 30 hari.
4. Di pilihan scope, ambil **Other APIs**, lalu tambahkan `sql` dengan **Full access**. Jangan pilih **BI Tools**: token
   itu hanya bisa membaca, jadi tes koneksi berhasil tetapi pengiriman ditolak.
5. Klik **Generate** dan salin token-nya. Token hanya ditampilkan sekali.

Kalau unggah file ditolak karena izin token, buat token baru dan tambahkan juga scope `files`.

## 5. Isi `.env`

```
DATABRICKS_SERVER_HOSTNAME=dbc-a1b2c3d4-e5f6.cloud.databricks.com
DATABRICKS_HTTP_PATH=/sql/1.0/warehouses/a1b2c3d4e5f6
DATABRICKS_TOKEN=
DATABRICKS_CATALOG=workspace
DATABRICKS_SCHEMA=default
DATABRICKS_VOLUME=/Volumes/workspace/default/moyung
```

Tiga baris terakhir hanya isian awal; alamatnya bisa diganti setiap kali mengirim. Jangan bagikan token ini atau
menaruhnya di tempat lain. Aplikasi tidak pernah menampilkan, mencatat, atau memberikannya ke Co-pilot.

## 6. Pasang driver, lalu nyalakan aplikasi

Matikan aplikasi dulu. Di Windows, berkasnya terkunci selama aplikasi berjalan.

```
uv sync --extra databricks
uv run moyung-flow
```

`uv sync` tanpa `--extra databricks` akan melepas driver ini lagi.

## 7. Coba

1. Di **Pengaturan**, bagian **Database tujuan**, klik **Tes koneksi**. Tes ini hanya melihat, tidak mengubah apa pun.
2. Di **Hasil**, pilih output, buka **Kirim ke database**, dan pilih tabel percobaan sebagai tujuan.
3. Jalankan pipeline versi itu, setujui pengirimannya, lalu klik **Kirim sekarang**.

## Yang terjadi saat dikirim

- Tidak ada yang terkirim otomatis. Setiap pengiriman dimulai dari klik orang, dan Co-pilot tidak punya alat untuk itu.
- Persetujuan dan kecocokan kolom diperiksa lagi tepat sebelum file diunggah.
- **Tambah:** hasil eksekusi yang sama tidak masuk dua kali walaupun dikirim ulang.
- **Ganti:** kalau gagal di tengah jalan, isi lama dikembalikan. Kalau itu juga gagal, pesannya memuat perintah untuk
  mengembalikannya sendiri.
- **Perbarui:** baris masuk ke tabel sementara dan dihitung dulu, baru digabungkan.
- Jumlah baris dicocokkan dengan isi file. Berhasil atau gagal, hasilnya tercatat sendiri di Hasil.
- File paling besar 2 GB, karena driver Databricks memuat seluruh file ke memori saat mengunggah.

## Snowflake

Caranya sama: isi baris yang ditampilkan di Pengaturan, lalu `uv sync --extra snowflake`. Untuk memasang keduanya:
`uv sync --extra databricks --extra snowflake`. Pengiriman ke Snowflake juga belum dicoba dengan akun sungguhan.
