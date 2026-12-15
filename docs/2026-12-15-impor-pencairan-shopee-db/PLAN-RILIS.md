# PLAN RILIS — Impor Pencairan Shopee (DB (b) + aplikasi (c)/(d), satu PR #698)
Status: DRAFT. **Butuh ACC Reza** sebelum apa pun dijalankan di hosted. Tidak ada migrasi produksi yang dijalankan oleh PR ini.

## Urutan (DB dulu, baru aplikasi)
1. ACC Reza (tertulis) atas PR ini + bagian app (c)/(d) bila sudah ada.
2. Pra-cek hosted (BACA SAJA): repo top = hosted top (`20261226100000`), `20261226200000` belum ada; fungsi `online_disburse_batch` md5 tidak berubah; tidak ada tabel/fungsi bernama sama.
3. Backup + readback: `pg_dump` skema+data `public.sales`, `journal_entries`, `journal_lines`, `cash_accounts` (atau snapshot Supabase/PITR dipastikan aktif); catat jumlah baris & `max(created_at)` jurnal `sale-online-cair`.
4. Apply migrasi `20261226200000_online_disburse_import.sql` (satu transaksi). Migrasi sudah memanggil `admin_online_private.guard_all()` dan `fence_all()` di akhirnya (idempotent).
5. Readback: `to_regprocedure('public.online_disburse_import(text,uuid,date,uuid,numeric,jsonb,text,text)')` ada; fungsi `prosecdef`, `proacl` = hanya `authenticated`+owner; fungsi memuat `deny_admin_online`; tabel `online_disbursement_imports` RLS aktif, tanpa grant ke anon/authenticated/service_role; jumlah baris sales/jurnal sama seperti langkah 3.
6. Jalankan ulang `select admin_online_private.guard_all(); select admin_online_private.fence_all();` bila ada migrasi lain yang ikut masuk (hasil harus 0 untuk guard = sudah terjaga).
7. Baru deploy aplikasi (bagian c/d) yang memanggil fungsi ini.
8. Uji asap pasca-rilis: satu berkas kecil nyata atas arahan finance; periksa jurnal `CAIR-…` seimbang; uji batalkan satu order.

## Catatan untuk keputusan Reza/finance
- Dr bank = jumlah dana order yang DIPOSTING (bukan seluruh mutasi); dana baris anomali yang dikecualikan dilaporkan di hasil (`dana_dikecualikan`) dan harus dicocokkan manual (belum ada jurnalnya).
- Blokir mismatch membandingkan mutasi bank dengan jumlah dana SEMUA baris berkas.
- komisi per order = total − dana (≈ potongan berkas, toleransi Rp 1) agar jurnal seimbang dan pembatalan per order tepat.
- Rollback: lihat ROLLBACK.md.

## Bagian aplikasi (c) parser/pratinjau + (d) layar konfirmasi — urutan rilis
Satu PR (#698) memuat DB + aplikasi, tetapi RILISNYA berurutan:
1. **DB dulu**: langkah 1–6 di atas (ACC Reza, pra-cek read-only, backup + readback, apply migrasi, readback). Aplikasi TIDAK boleh naik sebelum fungsi `online_disburse_import` ada di hosted (tombol akan gagal dengan galat database).
2. **PR #697** (perbaikan kecil: batas 1000 baris pada daftar piutang pencairan; aplikasi saja) adalah PR terpisah. Keduanya mengubah `src/app/(app)/penjualan/online/page.tsx`: gabungkan #697 dulu, lalu pastikan #698 mergeable/CI hijau di head terbaru.
3. **Aplikasi** naik di slot rilis biasa **13:00 atau 21:00 WIB** setelah DB terpasang dan terbaca ulang (bukan di tengah jam kerja kasir).
4. Uji asap pasca-rilis (butuh berkas Income Shopee NYATA dari finance): buka Penjualan Online → Impor Pencairan Shopee → unggah → pastikan pratinjau; bila muncul "Kolom tidak dikenali" kirim daftar header yang tampil ke tim (tambah satu baris alias di `src/lib/shopee-pencairan-kolom.ts`, tanpa mengubah kode lain). Catat satu kelompok kecil, cocokkan jurnal `CAIR-…` dengan mutasi bank, lalu uji batalkan satu order.

### Belum terverifikasi (jujur)
- **Nama kolom berkas Income Shopee** belum diverifikasi: belum ada berkas nyata. Semua tes memakai berkas SINTETIS; alias kolom Indonesia + Inggris dibuat dari perkiraan.
- Belum ada uji dengan login nyata / hosted; migrasi belum diterapkan di hosted.
- Alur layar diuji dengan tes komponen (jsdom) dan klien database palsu, bukan peramban sungguhan.

