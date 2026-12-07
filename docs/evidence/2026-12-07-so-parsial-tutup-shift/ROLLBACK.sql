begin;
-- ROLLBACK SO PARSIAL tutup shift: hapus satu fungsi baca. Tidak ada tabel/data yang dibuat atau diubah migrasi ini.
drop function if exists public.ringkasan_so_parsial_tutup_shift(uuid,date,integer);
do $rb$ begin if to_regprocedure('public.ringkasan_so_parsial_tutup_shift(uuid,date,integer)') is not null then raise exception 'RINGKASAN_SO_TUTUP_SHIFT_ROLLBACK: pemulihan tidak lengkap'; end if; end $rb$;
commit;
