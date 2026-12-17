# PLAN-RILIS: Snapshot nilai stok harian (branch hermes/snapshot-nilai-stok)

DRAFT PR, DB saja. Migrasi `20261226150000_snapshot_nilai_stok_harian.sql` BELUM dipasang. Tidak di-merge tanpa izin Reza.

## Kategori
**Perubahan DB tambahan (uang/stok-adjacent, baca-saja terhadap data lama).** Dua tabel baru + fungsi baru; tidak mengubah tabel/fungsi/kebijakan lama. Bukan darurat. Pasang di slot **13.00 atau 21.00 WIB**, hanya setelah ACC Reza.

## Urutan: DB lebih dulu (wajib ACC Reza di tiap gerbang)
1. **CI hijau di head persis** PR (cek ulang bila ada commit baru). Cek ulang `max(version)` di Production (`schema_migrations`) harus < `20261226150000`; draf #698 memakai `20261226200000`.
2. **ACC Reza** (ready for review + merge/apply = wewenang Reza).
3. **Backup**: catat `pg_dump` skema+data tidak diperlukan (hanya tambahan), tetapi ambil **bukti sebelum**: (a) daftar objek `public` + digest fungsi/trigger/kebijakan (query yang sama dengan uji "tidak ada objek lain berubah"), (b) `select count(*)` tabel stok/lapis/jurnal, (c) tanda waktu backup Supabase terakhir (dashboard). `guard_all()/fence_all()` di akhir migrasi menyapu objek lama yang belum terpagari (di basis uji: 4 tabel wa_* dan 3 fungsi cuti) — bandingkan digest sebelum/sesudah supaya jelas apa yang berubah.
4. **Apply** lewat jalur biasa (satu transaksi) oleh operator; bukan di jam sibuk.
5. **Readback oleh Reza/operator** (baca-saja): 2 tabel ada + RLS aktif + tanpa hak klien; 6 fungsi ada dengan hak yang benar (`snapshot_nilai_stok` service_role saja; manual/laporan authenticated); `verify_ao_fence`; digest objek lama sama (selain sapuan guard/fence yang tercatat).
6. **Snapshot pertama** lewat service_role (`select snapshot_nilai_stok()`), cek `row_count` ≈ 5.600, `total_value` ≈ nilai lapis FIFO hari itu (Rp ±1,65 miliar), waktu <5 dtk. Ulang panggilan = tanpa perubahan (idempoten).
7. (Opsional, keputusan 5) `snapshot_nilai_stok_taksir('2026-10-31', kemarin)` per 120 hari, ditandai ESTIMASI.
8. PR aplikasi (jadwal + halaman + Excel) menyusul, bertumpuk; tidak dirilis sebelum langkah 1–6 hijau.

## Rollback
`docs/evidence/2026-12-17-snapshot-nilai-stok/ROLLBACK.sql` (drop 6 fungsi + 2 tabel + penjaga). Aman karena tidak ada objek lama yang bergantung. Data snapshot hilang bila di-rollback (hanya bukti historis; tidak memengaruhi stok/jurnal).

## Jadwal harian: keputusan
pg_cron **tidak terpasang** di Production (ekstensi tersedia, belum dipasang).
| Opsi | Catatan |
|---|---|
| **A. Cron Vercel** `/api/cron/snapshot-stok` `0 16 * * *` (=23:00 WIB) memanggil `snapshot_nilai_stok` (service-role, pola `wa-engine`) | **Rekomendasi.** Perlu cek: paket Vercel mengizinkan cron ke-3 (`vercel.json` sudah 2) — token Hermes tidak bisa membaca paket. Hobby bisa meleset hingga ±59 menit: DB sudah menangani (00:00–01:59 WIB = penutup kemarin). |
| **C. Skrip harian `/opt/data/scripts` via Management API (postgres)** | Cadangan bila cron ke-3 tidak diizinkan. **Menulis ke Production** → melanggar aturan "skrip harian hanya baca" (`kamo_laporan_harian.py` sengaja read-only); butuh ACC Reza + skrip terpisah, bukan mengubah skrip laporan. Bergantung VPS Hermes. Fungsi idempoten jadi aman dijalankan ganda. |
| **D. pg_cron** | Paling andal tetapi butuh pasang ekstensi (keputusan terpisah). |
Usulan: **A** utama + tombol manual Owner/Finance; skrip Hermes hanya **memantau** (alarm bila `stock_value_snapshot_runs` tak punya tanggal kemarin), baca-saja. DB tidak berubah apa pun pilihan jadwalnya.

## Risiko
- Selisih per cabang (snapshot vs buku besar) besar & akan tampil: akar masalah = pemindahan antar gudang/cabang tidak dijurnal. Laporan hanya melaporkan; keputusan jurnal terpisah (Finance).
- Hari yang terlewat tidak bisa diisi nilai asli (hanya taksiran).
- Ukuran: ±5.600 baris/hari ≈ 28 MB/bulan, ≈ 405 MB/tahun dengan retensi (diukur di PG17 asli); DB 2,07 GB dari disk 8 GB.

## Yang belum dilakukan
Apply ke Production, app/cron/Excel, ukur di Production, cek paket Vercel.
