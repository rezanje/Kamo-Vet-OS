-- CADANGAN tanpa rilis aplikasi atau migrasi: promo 2 PCS Rp38.000 PER VARIAN (tidak bisa campur varian), mulai 1 Jan 2027.
-- Pakai hanya bila APPLY.sql tidak sempat. Memakai cara hitung "total per paket" yang sudah berjalan. Butuh ACC tersendiri.
do $cadangan$
declare
 v_sampai date := '2027-12-31';                  -- SATU-SATUNYA parameter tanggal akhir
 r record; v_item uuid;
begin
 perform set_config('lock_timeout', '5s', true);
 if v_sampai is null or v_sampai < '2027-01-01' then raise exception 'CADANGAN: tanggal akhir tidak sah'; end if;
 if exists (select 1 from public.promos where is_active and id in ('b0270101-0000-4000-8000-000000000001', 'b0270101-0000-4000-8000-000000000002')) then
  raise exception 'CADANGAN: promo campur varian 2027 sudah aktif; cadangan tidak diperlukan';
 end if;
 for r in select * from (values
  ('b0270101-0000-4000-8000-000000000011'::uuid, 'DRC8993374326970', 'Bolt Ikan 800gr — 2 Rp38.000'),
  ('b0270101-0000-4000-8000-000000000012'::uuid, 'DRC8993374326987', 'Bolt Donat 800gr — 2 Rp38.000'),
  ('b0270101-0000-4000-8000-000000000013'::uuid, 'DRC8993374326994', 'Bolt Ikan Salmon 800gr — 2 Rp38.000'),
  ('b0270101-0000-4000-8000-000000000014'::uuid, 'DRC8994125000064', 'Cat Choize Tuna adult — 2 Rp38.000'),
  ('b0270101-0000-4000-8000-000000000015'::uuid, 'DRC8994125000118', 'Cat Choize Salmon adult — 2 Rp38.000')
 ) x(id, kode, nama) loop
  select id into v_item from public.items where code = r.kode and is_active and item_type = 'Persediaan' and unit = 'PCS' and sell_price = 20000;
  if v_item is null then raise exception 'CADANGAN: barang % berubah', r.kode; end if;
  insert into public.promos(id, name, promo_type, rule, is_active, branch_ids, valid_from, valid_until, min_qty, max_qty, kelipatan, auto_apply, discount_type, discount_value)
  values (r.id, r.nama, 'diskon_produk', jsonb_build_object('suggest', '2 PCS varian yang sama Rp38.000, berlaku kelipatan.', 'discount_mode', 'package_total', 'unit', 'PCS'),
   true, null, '2027-01-01', v_sampai, 2, null, true, true, 'nominal', 2000);
  insert into public.promo_items(promo_id, item_id) values (r.id, v_item);
 end loop;
end $cadangan$;
select id, name, valid_from, valid_until, is_active from public.promos where id::text like 'b0270101-0000-4000-8000-00000000001_' order by id;
