begin;
-- ROLLBACK SO LAPORAN SAJA: hapus tiga tabel laporan (riwayat laporan HILANG: ekspor dulu: pg_dump -t opname_laporan -t opname_laporan_revisi -t opname_laporan_items) dan tiga belas fungsi.
-- Tidak ada data stok/jurnal/HPP yang diubah migrasi ini. Perintah opname yang sudah berstatus Selesai karena laporan tetap Selesai (hitungannya tetap terkunci) setelah rollback.
-- Jalankan dalam SATU transaksi (begin; ...; commit;).
set local lock_timeout = '10s';
drop table if exists public.opname_laporan_items;
drop table if exists public.opname_laporan_revisi;
drop table if exists public.opname_laporan;
drop function if exists public.baca_opname_laporan(uuid,uuid,integer);
drop function if exists public.batalkan_opname_laporan(uuid,text);
drop function if exists public.daftar_opname_laporan(uuid,integer,integer);
drop function if exists public.opname_laporan_akses(uuid,boolean);
drop function if exists public.opname_laporan_hitung(uuid,jsonb);
drop function if exists public.opname_laporan_nomor();
drop function if exists public.opname_laporan_ringkasan(jsonb,jsonb);
drop function if exists public.simpan_opname_laporan(uuid,date,jsonb);
drop function if exists public.ubah_opname_laporan(uuid,jsonb,text);
drop function if exists public.opname_laporan_guard();
drop function if exists public.opname_laporan_item_guard();
drop function if exists public.opname_laporan_no_truncate();
drop function if exists public.opname_laporan_revisi_guard();
do $rb$ begin
 if to_regclass('public.opname_laporan') is not null or to_regclass('public.opname_laporan_revisi') is not null or to_regclass('public.opname_laporan_items') is not null
  or exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and (p.proname like '%opname_laporan%')) then
  raise exception 'LAPORAN_SO_ROLLBACK: pemulihan tidak lengkap';
 end if;
end $rb$;
commit;
