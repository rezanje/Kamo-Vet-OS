# ROLLBACK — migrasi 20261226200000_online_disburse_import.sql

Migrasi ini hanya MENAMBAH objek baru (satu tabel audit + satu fungsi). Tidak ada baris data yang diubah/dihapus saat migrasi dijalankan, dan `online_disburse_batch` / `cancel_online_disbursement` tidak diubah.

## Sebelum ada impor yang dipakai (tabel kosong)
```sql
begin;
drop function if exists public.online_disburse_import(text, uuid, date, uuid, numeric, jsonb, text, text);
drop table if exists public.online_disbursement_imports;
commit;
```
Tidak ada data yang tersentuh. (`guard_all()/fence_all()` bersifat idempotent; tidak perlu dibalik.)

## Sesudah ada impor yang sudah terposting
Jangan drop tabel dulu (itu catatan audit berkas). Urutan aman:
1. Hentikan pemakaian (cabut tombol/aksi di aplikasi, atau `revoke execute on function public.online_disburse_import(...) from authenticated;`).
2. Pembukuan yang sudah terposting dibatalkan per order lewat jalur resmi `cancel_online_disbursement` (piutang 130009 kembali, jurnal balik). Jangan hapus jurnal manual.
3. Baru drop fungsi + tabel seperti di atas bila memang perlu.
