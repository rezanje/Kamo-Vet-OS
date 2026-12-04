begin;
-- ROLLBACK SO PETUGAS: lepas trigger pada opname_counts dan opname_orders (penjaga pembuat), empat tabel baru (petugas, sakelar, riwayat sakelar, jejak) dan 19 fungsi barunya. Tidak ada data uang/stok yang diubah migrasi ini.
-- PERINGATAN: menghapus opname_petugas, opname_petugas_aturan, opname_petugas_aturan_log, dan opname_count_log (jejak kunci/buka) PERMANEN. Ekspor dulu bila jejaknya perlu disimpan.
-- Jalankan dalam SATU transaksi (begin; ...; commit;). Aplikasi harus sudah dikembalikan lebih dulu (kode lama tidak memakai objek ini).
set local lock_timeout = '10s';
drop trigger if exists opname_counts_d_petugas_wajib on public.opname_counts;
drop trigger if exists opname_counts_z_log on public.opname_counts;
drop trigger if exists opname_orders_beku_pembuat on public.opname_orders;
drop table if exists public.opname_petugas_aturan_log;
drop table if exists public.opname_petugas_aturan;
drop table if exists public.opname_petugas;
drop table if exists public.opname_count_log;
drop function if exists public.opname_counts_log();
drop function if exists public.opname_counts_petugas_wajib();
drop function if exists public.opname_count_log_protect();
drop function if exists public.opname_petugas_protect();
drop function if exists public.opname_petugas_gerbang(uuid,text);
drop function if exists public.opname_petugas_celah(uuid);
drop function if exists public.opname_tugaskan(uuid,uuid,uuid);
drop function if exists public.opname_cabut_tugas(uuid,text);
drop function if exists public.opname_petugas_wajib(uuid,boolean);
drop function if exists public.opname_buka_kunci(uuid,uuid,text);
drop function if exists public.opname_calon_petugas(uuid);
drop function if exists public.opname_petugas_baca(uuid);
drop function if exists public.opname_petugas_ringkas(uuid[]);
drop function if exists public.opname_dikunci_oleh(uuid);
drop function if exists public.opname_jejak_kunci(uuid);
drop function if exists public.opname_orders_beku_pembuat();
drop function if exists public.opname_petugas_layak(uuid,uuid);
drop function if exists public.opname_petugas_aturan_log_isi();
drop function if exists public.opname_petugas_aturan_log_protect();
do $rb$ begin
 if to_regclass('public.opname_petugas') is not null or to_regclass('public.opname_petugas_aturan') is not null or to_regclass('public.opname_count_log') is not null or to_regclass('public.opname_petugas_aturan_log') is not null
  or exists(select 1 from pg_proc p where p.pronamespace='public'::regnamespace and (p.proname like 'opname\_petugas%' or p.proname in ('opname_tugaskan','opname_cabut_tugas','opname_buka_kunci','opname_calon_petugas','opname_dikunci_oleh','opname_jejak_kunci','opname_counts_log','opname_counts_petugas_wajib','opname_count_log_protect','opname_orders_beku_pembuat')))
  or exists(select 1 from pg_trigger t where t.tgrelid='public.opname_counts'::regclass and t.tgname in ('opname_counts_d_petugas_wajib','opname_counts_z_log'))
  or exists(select 1 from pg_trigger t where t.tgrelid='public.opname_orders'::regclass and t.tgname='opname_orders_beku_pembuat') then
  raise exception 'SO_PETUGAS_ROLLBACK: objek petugas masih ada';
 end if;
end $rb$;
commit;
