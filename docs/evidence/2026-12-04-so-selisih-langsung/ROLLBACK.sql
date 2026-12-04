-- ROLLBACK PR B (opname_selisih_langsung). Migrasi hanya menambah SATU fungsi baca; tidak ada tabel/kolom/trigger/data yang berubah, jadi pembatalan = hapus fungsi.
-- Aman kapan saja: tidak ada objek lain yang bergantung padanya (panel menyembunyikan diri bila fungsi tidak ada: kode PGRST202/42883).
-- PR 'laporan saja' (#664) TIDAK memanggil fungsi ini (ia punya opname_laporan_hitung sendiri), jadi rollback ini tidak mempengaruhinya.
begin;
set local lock_timeout='10s';
drop function if exists public.opname_selisih_langsung(uuid);
do $$ begin
 if to_regprocedure('public.opname_selisih_langsung(uuid)') is not null then raise exception 'rollback gagal'; end if;
 if to_regprocedure('public.post_opname_atomic(uuid,date,jsonb)') is null then raise exception 'post_opname_atomic hilang?'; end if;
end $$;
commit;
