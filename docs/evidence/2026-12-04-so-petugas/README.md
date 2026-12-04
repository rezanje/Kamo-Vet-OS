# Bukti PR A — Petugas SO lewat akun pengguna (4 Des 2026) — putaran review 1 (perbaikan F1/F2/F3/F5/F6/F7)

Migrasi `supabase/migrations/20261224600000_so_petugas.sql` (terpasang paling akhir; di atas #660 200000, #661 300000, #663 400000, #664 410000; #665 500000 masih review).
Dasar: origin/main `a17307b1` (#664 merge). Semua uji native PostgreSQL 17 sekali pakai dengan data fiktif; tidak ada tulis ke hosted. Berkas utama untuk reviewer: `BRIEF-RE-REVIEW-PETUGAS.md` (putaran 1) dan `BRIEF-REVIEW-PETUGAS.md` (putaran awal).

| Mode (`scripts/test-so-petugas-postgres.py`) | Hasil |
|---|---|
| default (`green.json`) | 21/21: identitas (fungsi lama 0 berubah; fungsi baru 19; trigger baru 14, 1 di `opname_orders`; kolom baru 37 hanya di 4 tabel baru; indeks baru 10; kebijakan baru 4), suite `so_petugas.sql` 288 pernyataan, pasang-ulang gagal-tertutup, ROLLBACK terbukti di klon native, pagar Admin Online, suite saudara #660/#663/#661/#664 identik pada rantai gabungan |
| `--baseline` (`baseline.json`) | MERAH: 224 gagal, 39 lulus (regresi yang sama di rantai lama) |
| RED perbaikan (suite baru vs migrasi 306fe895) | 71 gagal (sebelum S20) |
| `--diff` (`diff.json`) | 240 kasus acak SO global x 3 keadaan IDENTIK (203 diposting, 37 ditolak aturan lama) |
| `--mutations` (`mutations.json`, `mutants-detail.json`) | 131/131 mutan mati oleh suite (77 lama + 54 baru), kontrol 288 lulus |
| `--conc` (`conc.json`) | 8/8, 6 balapan sesi independen tanpa deadlock |
| `--oldsuites` (`oldsuites.json`) | 9 suite SQL lama: identik tanpa vs dengan kandidat (2 gagal identik karena fixture/runner sendiri) |
| `--combined` (`combined.json`) | #660/#663/#661/#664 identik dengan kandidat terpasang terakhir (#661 gagal identik di kedua sisi setelah 17:00 UTC: artefak tanggal suite itu) |
| `--neighbours` (`neighbours.json`, `neighbours2.json`) | tidak ada FAIL hanya dengan kandidat; rincian kegagalan lingkungan di brief bagian 3 (`neighbour-cegah-selisih-*`) |
| Aplikasi | 65 berkas vitest bertema opname (653 uji) hijau pada pohon yang digabung dengan #664; eslint bersih; tsc terarah rc=0; Chrome nyata (CDP) untuk Enter pada pemilih: `f2-enter/` |

`ROLLBACK.sql` dibuktikan pada klon native. Kode galat baru: `OPNAME_PEMBUAT_BEKU`, `OPNAME_PETUGAS_SAKELAR`, `OPNAME_PETUGAS_DILINDUNGI`.
