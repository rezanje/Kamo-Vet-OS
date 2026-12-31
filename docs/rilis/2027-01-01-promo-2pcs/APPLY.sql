-- Promo 2 PCS Rp38.000 (campur varian) mulai 1 Jan 2027: Bolt 800gr dan Cat Choize Adult. BELUM DIJALANKAN; butuh ACC.
-- Syarat urutan: (1) migrasi 20261231800000 terpasang, (2) aplikasi yang mengenal bentuk 2 PCS sudah rilis, (3) baru berkas ini.
-- Baris 2026 (6 PCS Rp110.000) tidak disentuh dan berakhir sendiri 31 Des 2026. Satu perintah: berhasil semua atau tidak ada yang berubah.
do $apply$
declare
 v_sampai date := '2027-12-31';                  -- SATU-SATUNYA parameter tanggal akhir
 v_aplikasi_sudah_rilis boolean := false;        -- ubah ke true HANYA setelah aplikasi baru READY di produksi
 v_mulai constant date := '2027-01-01';
 k_lama constant jsonb := '{"version":1,"unit":"PCS","normal_price":20000,"tiers":[{"qty":6,"total":110000},{"qty":2,"total":38000}]}';
 k_baru constant jsonb := '{"version":1,"unit":"PCS","normal_price":20000,"tiers":[{"qty":2,"total":38000}]}';
 k_saran constant text := 'Boleh campur varian satu merek; 2 PCS Rp38.000, berlaku kelipatan; sisa PCS harga normal. Tidak digabung antar merek.';
 r record; v_kode text[]; v_n integer;
begin
 perform set_config('lock_timeout', '5s', true);
 if not v_aplikasi_sudah_rilis then
  raise exception 'PROMO2PCS: aplikasi baru belum dipastikan rilis. Tanpa itu SEMUA checkout gagal mulai 1 Jan 2027';
 end if;
 if v_sampai is null or v_sampai < v_mulai then raise exception 'PROMO2PCS: tanggal akhir tidak sah'; end if;
 if not exists (select 1 from pg_constraint where conrelid = 'public.promos'::regclass and conname = 'quantity_pool_active_scope_period') then
  raise exception 'PROMO2PCS: migrasi 20261231800000 belum terpasang';
 end if;
 for r in select * from (values
  ('b0270101-0000-4000-8000-000000000001'::uuid, '2138fdb6-c5db-406f-a447-77dc266ffc9e'::uuid, 'bolt_800gr',
   'Bolt 800gr Campur Varian — 2 Rp38.000', array['DRC8993374326970','DRC8993374326987','DRC8993374326994']),
  ('b0270101-0000-4000-8000-000000000002'::uuid, '8ad9a2de-9c85-4c93-82cc-eb1f5cf187f1'::uuid, 'cat_choize_adult',
   'Cat Choize Adult Campur Varian — 2 Rp38.000', array['DRC8994125000064','DRC8994125000118'])
 ) x(id, id_lama, scope, nama, kode) loop
  perform 1 from public.promos where id = r.id_lama and rule->'quantity_pool' = k_lama and rule->>'quantity_pool_scope' = r.scope
    and valid_from = '2026-11-01' and valid_until = '2026-12-31' for update;
  if not found then raise exception 'PROMO2PCS: promo 2026 % tidak seperti yang diperiksa', r.scope; end if;
  if exists (select 1 from public.promos where id = r.id) then raise exception 'PROMO2PCS: promo 2027 % sudah ada', r.scope; end if;
  select array_agg(i.code::text order by i.code::text) into v_kode from public.items i
   where i.code = any(r.kode) and i.is_active and i.item_type = 'Persediaan' and i.unit = 'PCS' and i.sell_price = 20000;
  if v_kode is distinct from r.kode then raise exception 'PROMO2PCS: barang % berubah (kode/aktif/satuan/harga normal Rp20.000)', r.scope; end if;
  if exists (select 1 from public.promos p join public.promo_items t on t.promo_id = p.id join public.items i on i.id = t.item_id
    where p.is_active and i.code = any(r.kode) and p.rule->>'discount_mode' = 'package_total' and coalesce(p.valid_until, 'infinity') >= v_mulai) then
   raise exception 'PROMO2PCS: promo cadangan per varian % masih aktif; jalankan CADANGAN-BATAL.sql dulu', r.scope;
  end if;
  insert into public.promos(id, name, promo_type, rule, is_active, branch_ids, valid_from, valid_until, min_qty, max_qty, kelipatan, auto_apply, discount_type, discount_value)
  values (r.id, r.nama, 'diskon_produk', jsonb_build_object('suggest', k_saran, 'discount_mode', 'quantity_pool', 'quantity_pool_scope', r.scope, 'quantity_pool', k_baru),
   true, null, v_mulai, v_sampai, 2, null, true, true, 'nominal', 1);
  insert into public.promo_items(promo_id, item_id) select r.id, i.id from public.items i where i.code = any(r.kode);
  get diagnostics v_n = row_count;
  if v_n <> cardinality(r.kode) then raise exception 'PROMO2PCS: jumlah barang % salah', r.scope; end if;
 end loop;
end $apply$;
