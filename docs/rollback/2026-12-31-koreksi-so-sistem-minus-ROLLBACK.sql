-- ROLLBACK migrasi 20261231950000_koreksi_so_sistem_minus: mengembalikan stock_correction_plan persis seperti sebelumnya (diperiksa dengan md5).
-- Koreksi yang sudah tersimpan tidak disentuh. Sesudah rollback, dokumen yang punya baris bersistem minus kembali tidak bisa dikoreksi sama sekali.
begin;
set local lock_timeout = '5s';
do $rb$
declare
 d text := pg_get_functiondef('public.stock_correction_plan(text,uuid,jsonb)'::regprocedure);
 p record; n integer;
begin
 for p in select * from (values
  (1,
   $a$if old_diff is distinct from r.selisih or old_diff::text in('NaN','Infinity','-Infinity') or r.qty<0 then raise exception 'Angka sumber$a$,
   $b$if old_diff is distinct from r.selisih or old_diff::text in('NaN','Infinity','-Infinity') or r.qty<0 or r.qty_sistem<0 then raise exception 'Angka sumber$b$),
  (2,
   $a$   -- KOREKSI-SO-SISTEM-MINUS: barang masuk baris ini umumnya menutup minus lama (lapisan lebih kecil dari mutasi), jadi tidak bisa dibalik; tahan baris ini saja.
   if r.qty_sistem<0 then raise exception using errcode='KR001',message=format('Stok sistem barang ini minus (%s) saat dokumen dibuat, jadi baris ini tidak bisa dibalik dengan aman dan tidak diubah. Betulkan jumlahnya lewat Penyesuaian Persediaan.',trim_scale(r.qty_sistem)::text);end if;
$a$, '')
 ) x(urut, lama, baru) order by urut loop
  n := (length(d) - length(replace(d, p.lama, ''))) / length(p.lama);
  if n <> 1 then raise exception 'KRM_ROLLBACK_DRIFT: jangkar % muncul % kali', p.urut, n; end if;
  d := replace(d, p.lama, p.baru);
 end loop;
 if md5(d) <> '8fd84224a0cf7499309294ffff76d070' then raise exception 'KRM_ROLLBACK_DRIFT: hasil bukan definisi asal (md5 %)', md5(d); end if;
 execute d;
end $rb$;
revoke all on function public.stock_correction_plan(text,uuid,jsonb) from public, anon, authenticated, service_role;
commit;
