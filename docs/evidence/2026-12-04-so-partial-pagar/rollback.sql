begin;
-- ROLLBACK PAGAR DARURAT SO PARTIAL: lepas pagar, tabel sakelar/log, dan semua fungsi barunya. Tidak ada data uang yang diubah migrasi ini.
-- Jalankan dalam SATU transaksi (begin; ...; commit;). Efek: SO sebagian bisa diposting lagi (perilaku sebelum pagar).
set local lock_timeout = '10s';
drop trigger if exists a00_opname_partial_fence on public.opname_results;
drop function if exists public.opname_partial_fence();
drop function if exists public.opname_partial_gate_aktif();
drop table if exists public.opname_partial_gate_log;
drop table if exists public.opname_partial_gate;
drop function if exists public.opname_partial_gate_audit();
drop function if exists public.opname_partial_gate_log_protect();
do $rb$ begin
 if to_regclass('public.opname_partial_gate') is not null or to_regclass('public.opname_partial_gate_log') is not null
  or to_regprocedure('public.opname_partial_fence()') is not null or to_regprocedure('public.opname_partial_gate_aktif()') is not null
  or exists(select 1 from pg_trigger t where t.tgrelid='public.opname_results'::regclass and t.tgname='a00_opname_partial_fence') then
  raise exception 'PAGAR_SO_PARTIAL_ROLLBACK: objek pagar masih ada';
 end if;
end $rb$;
commit;
