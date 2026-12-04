-- ROLLBACK PR B (opname_selisih_langsung + putaran "hitung langsung"). Migrasi hanya menambah TIGA fungsi (panel, data layar hitung, gerbang internal);
-- tidak ada tabel/kolom/trigger/data yang berubah, jadi pembatalan = hapus ketiga fungsi (urutan: pemanggil dulu, gerbang terakhir).
-- Aman kapan saja: tidak ada objek lain yang bergantung padanya (panel dan layar hitung menyembunyikan angka bila fungsi tidak ada: kode PGRST202/42883,
-- layar hitung kembali ke tampilan tanpa stok sistem). PR 'laporan saja' (#664) TIDAK memanggil fungsi ini (ia punya opname_laporan_hitung sendiri).
begin;
set local lock_timeout='10s';
drop function if exists public.opname_selisih_langsung(uuid);
drop function if exists public.opname_hitung_langsung(uuid);
drop function if exists public.opname_selisih_gerbang(uuid);
do $$ begin
 if to_regprocedure('public.opname_selisih_langsung(uuid)') is not null or to_regprocedure('public.opname_hitung_langsung(uuid)') is not null
  or to_regprocedure('public.opname_selisih_gerbang(uuid)') is not null then raise exception 'rollback gagal'; end if;
 if to_regprocedure('public.post_opname_atomic(uuid,date,jsonb)') is null then raise exception 'post_opname_atomic hilang?'; end if;
end $$;
commit;
