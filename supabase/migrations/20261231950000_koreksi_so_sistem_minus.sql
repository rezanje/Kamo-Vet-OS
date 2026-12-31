-- KOREKSI-SO-SISTEM-MINUS (KRM). Seluruh file dijalankan sebagai SATU transaksi (sengaja tanpa begin/commit).
--
-- MASALAH (OPR.00056, WH VET SRKN): "Koreksi" pada hasil opname ditolak seluruhnya dengan 'Angka sumber tidak konsisten. Rekonsiliasi diperlukan'
--  karena SATU baris lain (Pelontar obat Vet) stok sistemnya -1 saat dihitung. Stok sistem minus itu sumber yang sah: barang keluar melebihi stok
--  tercatat, lalu opname memasukkan selisih lebih yang menutup minus itu. Akibatnya salah ketik di baris lain tidak bisa dibetulkan.
--
-- ATURAN BARU (hanya public.stock_correction_plan; dipakai pratinjau dan simpan, opname dan penyesuaian):
--  1. Stok sistem minus tidak lagi menolak dokumen. Baris yang tidak diubah dilewati apa adanya (stok, lapisan, kartu stok, nilai jurnalnya tetap).
--  2. Bila baris bersistem minus itu SENDIRI yang diubah, hanya baris itu yang tertahan (KR001, muncul di daftar 'blocked') dengan alasan yang jelas.
--     Alasan ditahan: stock_in_fifo memakai barang masuknya untuk menutup minus lama, jadi lapisan FIFO-nya lebih kecil dari mutasinya (atau tidak ada).
--     Koreksi membalik lapisan = mutasi; membalik baris ini akan membuka lagi minus lama dan menilai ulang HPP yang sudah dibukukan tanpa bukti lapisan.
--  3. Tetap menolak SELURUH dokumen: selisih tidak cocok, NaN/tak hingga, jumlah fisik minus, mutasi/jurnal sumber tidak cocok.
--
-- TIDAK DIUBAH: correct_stock_document, preview_stock_document_correction, stock_correction_source, stock_in_fifo/stock_out_fifo, posting opname, data apa pun.
-- ROLLBACK: docs/rollback/2026-12-31-koreksi-so-sistem-minus-ROLLBACK.sql

set local lock_timeout = '5s';

do $patch$
declare
 fn constant regprocedure := to_regprocedure('public.stock_correction_plan(text,uuid,jsonb)');
 d text; p record; n integer;
begin
 if fn is null then raise exception 'KRM_SOURCE_CHANGED: stock_correction_plan tidak ada'; end if;
 d := pg_get_functiondef(fn);
 if md5(d) <> '8fd84224a0cf7499309294ffff76d070' then
  raise exception 'KRM_SOURCE_CHANGED: definisi stock_correction_plan berbeda dari yang ditinjau (md5 %)', md5(d);
 end if;
 for p in select * from (values
  (1,
   $a$if old_diff is distinct from r.selisih or old_diff::text in('NaN','Infinity','-Infinity') or r.qty<0 or r.qty_sistem<0 then raise exception 'Angka sumber$a$,
   $b$if old_diff is distinct from r.selisih or old_diff::text in('NaN','Infinity','-Infinity') or r.qty<0 then raise exception 'Angka sumber$b$),
  (2,
   $a$   if pre_block ? r.item_id::text then raise exception '%',pre_block->>r.item_id::text using errcode='KR001';end if;
$a$,
   $b$   if pre_block ? r.item_id::text then raise exception '%',pre_block->>r.item_id::text using errcode='KR001';end if;
   -- KOREKSI-SO-SISTEM-MINUS: barang masuk baris ini umumnya menutup minus lama (lapisan lebih kecil dari mutasi), jadi tidak bisa dibalik; tahan baris ini saja.
   if r.qty_sistem<0 then raise exception using errcode='KR001',message=format('Stok sistem barang ini minus (%s) saat dokumen dibuat, jadi baris ini tidak bisa dibalik dengan aman dan tidak diubah. Betulkan jumlahnya lewat Penyesuaian Persediaan.',trim_scale(r.qty_sistem)::text);end if;
$b$)
 ) x(urut, lama, baru) order by urut loop
  n := (length(d) - length(replace(d, p.lama, ''))) / length(p.lama);
  if n <> 1 then raise exception 'KRM_SOURCE_CHANGED: jangkar % muncul % kali', p.urut, n; end if;
  d := replace(d, p.lama, p.baru);
 end loop;
 execute d;
end $patch$;

-- create or replace mempertahankan ACL; ditegaskan ulang: fungsi internal, tanpa akses klien.
revoke all on function public.stock_correction_plan(text,uuid,jsonb) from public, anon, authenticated, service_role;
-- KRM-AKHIR

do $check$
declare d text := pg_get_functiondef('public.stock_correction_plan(text,uuid,jsonb)'::regprocedure);
begin
 if position('or r.qty<0 or r.qty_sistem<0 then' in d) > 0 or position('KOREKSI-SO-SISTEM-MINUS' in d) = 0
  or position('old_diff is distinct from r.selisih' in d) = 0 or position('or r.qty<0 then raise exception' in d) = 0
  or has_function_privilege('authenticated', 'public.stock_correction_plan(text,uuid,jsonb)', 'EXECUTE')
  or has_function_privilege('anon', 'public.stock_correction_plan(text,uuid,jsonb)', 'EXECUTE')
  or has_function_privilege('service_role', 'public.stock_correction_plan(text,uuid,jsonb)', 'EXECUTE') then
  raise exception 'KRM_CHECK: hasil pemasangan tidak sesuai';
 end if;
end $check$;
