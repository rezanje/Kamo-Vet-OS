# PLAN RILIS — Impor Pencairan Shopee, bagian DB (b)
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
