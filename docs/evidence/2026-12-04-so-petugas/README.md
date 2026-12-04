# Bukti PR A — Petugas SO lewat akun pengguna (4 Des 2026)

Migrasi `supabase/migrations/20261224600000_so_petugas.sql` (hosted max saat dibuat: `20261224200000`; nomor lain: 300000 force, 400000/410000 tambal+laporan, 500000 selisih).
Dasar: origin/main `e88247eb` (PR #660 live). Semua uji native PostgreSQL 17 sekali pakai dengan data fiktif; tidak ada tulis ke hosted.

| Mode (`scripts/test-so-petugas-postgres.py`) | Hasil |
|---|---|
| default (identitas + suite SQL + pasang-ulang + ROLLBACK + Admin Online) | 17/17 lulus; suite `so_petugas.sql` 199 pernyataan lulus; fungsi lama 0 berubah (post_opname_atomic byte-identik), fungsi baru tepat 15, trigger baru tepat 9, kolom baru tepat 28 (hanya tabel baru; tidak ada kolom baru di opname_counts/opname_orders) |
| `--baseline` (rantai tanpa kandidat) | MERAH: 171 gagal, 28 lulus (regresi yang memang sama di rantai lama) |
| `--diff` (240 kasus acak SO global x 3 keadaan) | IDENTIK: 203 diposting + 37 ditolak aturan lama; hasil, jurnal, mutasi, FIFO, lapisan, stok, status, kuitansi, nomor OPR sama persis |
| `--mutations` | 77/77 mutan mati oleh suite (0 mati hanya karena gagal-pasang) |
| `--conc` | 8/8 (6 balapan sesi independen, tanpa deadlock) |
| `--neighbours` | lihat komentar PR (berjalan lama di antrean kunci berat) |
| Aplikasi | 9 berkas vitest baru + semua vitest bertema opname hijau; eslint bersih; tsc terarah rc=0; CI "KAMO technical checks" di kepala yang tepat |

Berkas: `BRIEF-REVIEW-PETUGAS.md` (untuk reviewer), `ROLLBACK.sql` (terbukti pada klon native), `*.json` (hasil per mode), `mutants-detail.json`.
