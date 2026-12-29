-- Badan suite promo 2 PCS Rp38.000 (migrasi 20261231600000). Dijalankan oleh scripts/test-quantity-pool-dua-pcs-postgres.py, yang
-- menempelkan fixture quantity_pool_pricing.sql di depannya (kasir, gudang, 5 barang fiktif, dua pool lama 6+2 berlaku mulai hari ini).
-- "31 Des" dan "1 Jan" ditiru dengan menggeser masa berlaku kedua promo terhadap hari ini, karena guard membaca now().
-- Pencatat: PASS<tab>/FAIL<tab> per asersi, tidak berhenti di kegagalan pertama. Semua di-rollback.
create temp table hasil(no serial, ok boolean, label text, info text);
create function pg_temp.cek(p_label text, p_ok boolean, p_info text default '') returns void language sql security definer as $$
 insert into pg_temp.hasil(ok, label, info) values (coalesce(p_ok, false), p_label, coalesce(p_info, ''))$$;
create function pg_temp.coba(stmt text) returns text language plpgsql as $$
declare m text; begin
 begin execute stmt; set constraints all immediate; exception when others then get stacked diagnostics m = message_text; return m; end;
 return 'OK';
end$$;
-- Seperti coba(), tetapi efeknya selalu dibatalkan.
create function pg_temp.intip(stmt text) returns text language plpgsql as $$
declare m text; begin
 begin execute stmt; set constraints all immediate; raise exception 'INTIP_OK'; exception when others then get stacked diagnostics m = message_text; end;
 return case when m = 'INTIP_OK' then 'OK' else m end;
end$$;
create function pg_temp.sebagai(n integer) returns void language plpgsql as $$begin
 perform set_config('request.jwt.claim.sub', 'e1100000-0000-4000-8000-00000000000' || n, true);
 perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);
end$$;
-- Struk lengkap: baris [{k:kode, q:qty, d:potongan}], diposting lewat RPC resmi. 'OK' atau pesan penolakan (tanpa sisa efek).
create function pg_temp.jual(ref text, baris jsonb, promo uuid, kantor boolean default false) returns text language plpgsql as $$
declare m text; b record; g numeric; d numeric; begin
 select sum((x->>'q')::numeric * 20000), sum((x->>'d')::numeric) into g, d from jsonb_array_elements(baris) x;
 begin
  perform pg_temp.sale(ref, g, g - d);
  for b in select x, o from jsonb_array_elements(baris) with ordinality y(x, o) loop
   perform pg_temp.pool_line(ref, b.x->>'k', (b.x->>'q')::numeric, (b.x->>'d')::numeric, (b.o - 1)::integer, promo => case when (b.x->>'d')::numeric > 0 then promo end);
  end loop;
  if kantor then perform quantity_pool_post_backoffice_atomic((select id from sales where no_struk = ref), 'e3300000-0000-4000-8000-000000000001');
  else perform pg_temp.post(ref); end if;
 exception when others then get stacked diagnostics m = message_text; return m; end;
 return 'OK';
end$$;
create function pg_temp.neto(ref text) returns numeric[] language sql security definer as $$
 select array_agg(p.net_paid order by p.source_position) from public.sale_line_pricing p join public.sales s on s.id = p.sale_id where s.no_struk = ref$$;
create function pg_temp.pool_baru(p_id uuid, p_scope text, p_rule jsonb, p_dari date, p_sampai date, p_aktif boolean default true) returns void language plpgsql as $$begin
 set constraints all deferred;
 insert into promos(id, name, promo_type, is_active, auto_apply, discount_type, discount_value, min_qty, kelipatan, valid_from, valid_until, rule)
 values (p_id, 'Fiktif ' || p_scope, 'diskon_produk', p_aktif, true, 'nominal', 1, 2, true, p_dari, p_sampai,
  jsonb_build_object('discount_mode', 'quantity_pool', 'quantity_pool_scope', p_scope, 'quantity_pool', p_rule));
 insert into promo_items(promo_id, item_id) select p_id, i.id from items i where i.code = any(case p_scope
  when 'bolt_800gr' then array['DRC8993374326970', 'DRC8993374326987', 'DRC8993374326994'] else array['DRC8994125000064', 'DRC8994125000118'] end);
end$$;
create function pg_temp.kini() returns date language sql as $$ select (now() at time zone 'Asia/Jakarta')::date $$;
create function pg_temp.r2() returns jsonb language sql immutable as $$ select '{"version":1,"unit":"PCS","normal_price":20000,"tiers":[{"qty":2,"total":38000}]}'::jsonb $$;
create function pg_temp.r62() returns jsonb language sql immutable as $$ select '{"version":1,"unit":"PCS","normal_price":20000,"tiers":[{"qty":6,"total":110000},{"qty":2,"total":38000}]}'::jsonb $$;
-- Menggeser kalender kedua generasi promo. Penyapu kedaluwarsa dilewati supaya "lewat tanggal tapi masih is_active" juga teruji.
create function pg_temp.kalender(p_hari text, p_lama_aktif boolean default true) returns void language plpgsql security definer as $$
declare t date := pg_temp.kini(); lama uuid[] := array['f2000000-0000-4000-8000-000000000001', 'f2000000-0000-4000-8000-000000000002'];
 baru uuid[] := array['b2000000-0000-4000-8000-000000000001', 'b2000000-0000-4000-8000-000000000002']; begin
 perform set_config('session_replication_role', 'replica', true);
 update public.promos set is_active = false where id = any(lama || baru);
 if p_hari = '31des' then
  update public.promos set valid_from = t - 60, valid_until = t where id = any(lama);
  update public.promos set valid_from = t + 1, valid_until = t + 365 where id = any(baru);
 else
  update public.promos set valid_from = t - 61, valid_until = t - 1 where id = any(lama);
  update public.promos set valid_from = t, valid_until = t + 364 where id = any(baru);
 end if;
 update public.promos set is_active = true where id = any(baru) or (p_lama_aktif and id = any(lama));
 perform set_config('session_replication_role', 'origin', true);
end$$;
grant execute on all functions in schema pg_temp to authenticated;

-- ═══ A. Bentuk aturan ═══
select pg_temp.sebagai(3);
select pg_temp.cek('A1 bentuk 2 PCS diterima untuk ' || s, pg_temp.intip(format($q$select pg_temp.pool_baru('b2000000-0000-4000-8000-00000000000a', %L, pg_temp.r2(), pg_temp.kini() + 31, pg_temp.kini() + 90)$q$, s)) = 'OK',
 pg_temp.intip(format($q$select pg_temp.pool_baru('b2000000-0000-4000-8000-00000000000a', %L, pg_temp.r2(), pg_temp.kini() + 31, pg_temp.kini() + 90)$q$, s)))
from unnest(array['bolt_800gr', 'cat_choize_adult']) s;
select pg_temp.cek('A2 bentuk lain ditolak: ' || n, pg_temp.intip(format($q$select pg_temp.pool_baru('b2000000-0000-4000-8000-00000000000b', 'bolt_800gr', %L::jsonb, pg_temp.kini() + 31, pg_temp.kini() + 90, false)$q$, r)) ~ 'promos_discount_mode_valid')
from (values
 ('hanya 6 PCS', '{"version":1,"unit":"PCS","normal_price":20000,"tiers":[{"qty":6,"total":110000}]}'),
 ('2 PCS harga lain', '{"version":1,"unit":"PCS","normal_price":20000,"tiers":[{"qty":2,"total":36000}]}'),
 ('3 PCS', '{"version":1,"unit":"PCS","normal_price":20000,"tiers":[{"qty":3,"total":38000}]}'),
 ('urutan terbalik', '{"version":1,"unit":"PCS","normal_price":20000,"tiers":[{"qty":2,"total":38000},{"qty":6,"total":110000}]}'),
 ('tingkat ganda', '{"version":1,"unit":"PCS","normal_price":20000,"tiers":[{"qty":2,"total":38000},{"qty":2,"total":38000}]}'),
 ('tanpa tingkat', '{"version":1,"unit":"PCS","normal_price":20000,"tiers":[]}'),
 ('harga normal lain', '{"version":1,"unit":"PCS","normal_price":19000,"tiers":[{"qty":2,"total":38000}]}'),
 ('satuan lain', '{"version":1,"unit":"SAK","normal_price":20000,"tiers":[{"qty":2,"total":38000}]}'),
 ('kunci tambahan', '{"version":1,"unit":"PCS","normal_price":20000,"tiers":[{"qty":2,"total":38000}],"x":1}')) v(n, r);
select pg_temp.cek('A3 scope tak dikenal tetap ditolak', pg_temp.intip($q$select pg_temp.pool_baru('b2000000-0000-4000-8000-00000000000b', 'merek_lain', pg_temp.r2(), pg_temp.kini() + 31, pg_temp.kini() + 90, false)$q$) ~ 'promos_discount_mode_valid');
select pg_temp.cek('A4 bentuk lama 6+2 tetap diterima', pg_temp.intip($q$select pg_temp.pool_baru('b2000000-0000-4000-8000-00000000000b', 'bolt_800gr', pg_temp.r62(), pg_temp.kini() + 31, pg_temp.kini() + 90)$q$) = 'OK');

-- ═══ B. Tumpang tindih tanggal (pool lama fixture: hari ini s/d +30) ═══
create function pg_temp.uji_b(p_dari text, p_sampai text, p_aktif boolean default true, p_scope text default 'bolt_800gr') returns text language sql as $$
 select pg_temp.intip(format('select pg_temp.pool_baru(%L, %L, pg_temp.r2(), %s, %s, %L)', 'b2000000-0000-4000-8000-00000000000c', p_scope, p_dari, p_sampai, p_aktif))$$;
select pg_temp.cek('B1 mulai sehari setelah yang lama berakhir: boleh aktif bersamaan', pg_temp.uji_b('pg_temp.kini() + 31', 'pg_temp.kini() + 400') = 'OK', pg_temp.uji_b('pg_temp.kini() + 31', 'pg_temp.kini() + 400'));
select pg_temp.cek('B2 bertemu di hari yang sama: ditolak', pg_temp.uji_b('pg_temp.kini() + 30', 'pg_temp.kini() + 400') ~ 'quantity_pool_active_scope', pg_temp.uji_b('pg_temp.kini() + 30', 'pg_temp.kini() + 400'));
select pg_temp.cek('B3 tanpa tanggal mulai: ditolak', pg_temp.uji_b('null', 'pg_temp.kini() + 400') ~ 'quantity_pool_active_scope');
select pg_temp.cek('B4 tanpa tanggal akhir, mulai sesudahnya: boleh', pg_temp.uji_b('pg_temp.kini() + 31', 'null') = 'OK');
select pg_temp.cek('B5 nonaktif boleh tumpang tindih', pg_temp.uji_b('pg_temp.kini()', 'pg_temp.kini() + 400', false) = 'OK');
select pg_temp.cek('B6 mengaktifkan yang tumpang tindih: ditolak', pg_temp.intip($q$select pg_temp.pool_baru('b2000000-0000-4000-8000-00000000000c', 'bolt_800gr', pg_temp.r2(), pg_temp.kini(), null, false); update promos set is_active = true where id = 'b2000000-0000-4000-8000-00000000000c'$q$) ~ 'quantity_pool_active_scope');
select pg_temp.cek('B7 memundurkan tanggal lama sampai bertemu yang baru: ditolak', pg_temp.intip($q$select pg_temp.pool_baru('b2000000-0000-4000-8000-00000000000c', 'bolt_800gr', pg_temp.r2(), pg_temp.kini() + 31, null); update promos set valid_until = pg_temp.kini() + 31 where id = 'f2000000-0000-4000-8000-000000000001'$q$) ~ 'quantity_pool_active_scope');
select pg_temp.cek('B8 merek lain di tanggal sama tidak dianggap tumpang tindih', pg_temp.intip($q$update promos set is_active = false where id = 'f2000000-0000-4000-8000-000000000002'; select pg_temp.pool_baru('b2000000-0000-4000-8000-00000000000c', 'cat_choize_adult', pg_temp.r2(), pg_temp.kini(), null)$q$) = 'OK');
select pg_temp.cek('B9 barang kurang pada pool baru: ditolak', pg_temp.intip($q$select pg_temp.pool_baru('b2000000-0000-4000-8000-00000000000c', 'bolt_800gr', pg_temp.r2(), pg_temp.kini() + 31, null); delete from promo_items where promo_id = 'b2000000-0000-4000-8000-00000000000c' and item_id = 'e5500000-0000-4000-8000-000000000006'$q$) ~ 'QUANTITY_POOL_TARGET: exact');
-- Lapis kedua (guard barang) berdiri sendiri: tanpa kendala eksklusi, guard tetap menolak yang tumpang tindih dan menerima yang tidak.
select pg_temp.cek('B10 guard barang sendiri: tumpang tindih ditolak', pg_temp.intip($q$alter table promos drop constraint if exists quantity_pool_active_scope_period; select pg_temp.pool_baru('b2000000-0000-4000-8000-00000000000c', 'bolt_800gr', pg_temp.r2(), pg_temp.kini() + 30, null)$q$) ~ 'overlapping active pools',
 pg_temp.intip($q$alter table promos drop constraint if exists quantity_pool_active_scope_period; select pg_temp.pool_baru('b2000000-0000-4000-8000-00000000000c', 'bolt_800gr', pg_temp.r2(), pg_temp.kini() + 30, null)$q$));
select pg_temp.cek('B11 guard barang sendiri: hari terakhir pool baru = hari pertama pool lama, ditolak', pg_temp.intip($q$alter table promos drop constraint if exists quantity_pool_active_scope_period; select pg_temp.pool_baru('b2000000-0000-4000-8000-00000000000c', 'bolt_800gr', pg_temp.r2(), pg_temp.kini() - 10, pg_temp.kini())$q$) ~ 'overlapping active pools');

-- ═══ C. "31 Desember": pool lama jalan penuh, pool baru sudah dibuat dan aktif ═══
select pg_temp.cek('C0 dua pool 2 PCS disiapkan selagi yang lama aktif', pg_temp.coba($q$select pg_temp.pool_baru('b2000000-0000-4000-8000-000000000001', 'bolt_800gr', pg_temp.r2(), pg_temp.kini() + 31, pg_temp.kini() + 395);
 select pg_temp.pool_baru('b2000000-0000-4000-8000-000000000002', 'cat_choize_adult', pg_temp.r2(), pg_temp.kini() + 31, pg_temp.kini() + 395)$q$) = 'OK');
select pg_temp.kalender('31des');
set local role authenticated; select pg_temp.sebagai(1);
create function pg_temp.j(ref text, baris text, baru boolean, kantor boolean default false, cat boolean default false) returns text language sql as $$
 select pg_temp.jual(ref, baris::jsonb, (case when baru then 'b2' else 'f2' end || '000000-0000-4000-8000-00000000000' || case when cat then '2' else '1' end)::uuid, kantor)$$;
select pg_temp.cek('C1 31 Des: 6 PCS campur tetap Rp110.000', pg_temp.j('P2.C1', '[{"k":"DRC8993374326970","q":5,"d":8333},{"k":"DRC8993374326987","q":1,"d":1667}]', false) = 'OK' and pg_temp.neto('P2.C1') = array[91667, 18333]::numeric[]);
select pg_temp.cek('C2 31 Des: 2 PCS campur tetap Rp38.000', pg_temp.j('P2.C2', '[{"k":"DRC8993374326970","q":1,"d":1000},{"k":"DRC8993374326994","q":1,"d":1000}]', false) = 'OK' and pg_temp.neto('P2.C2') = array[19000, 19000]::numeric[]);
select pg_temp.cek('C3 31 Des: promo 2027 belum bisa dipakai', pg_temp.j('P2.C3', '[{"k":"DRC8993374326970","q":2,"d":2000}]', true) ~ 'QUANTITY_POOL_ELIGIBILITY: inactive, expired, future');
select pg_temp.cek('C4 31 Des: 6 PCS tidak boleh dihitung dengan aturan 2027', pg_temp.j('P2.C4', '[{"k":"DRC8993374326970","q":6,"d":6000}]', false) ~ 'QUANTITY_POOL_TOTAL');
select pg_temp.cek('C5 31 Des: Cat Choize 8 PCS tetap Rp148.000 (kantor)', pg_temp.j('P2.C5', '[{"k":"DRC8994125000118","q":8,"d":12000}]', false, true, true) = 'OK' and pg_temp.neto('P2.C5') = array[148000]::numeric[]);

-- ═══ D. "1 Januari": pool lama lewat tanggal, pool 2 PCS berlaku ═══
reset role; select pg_temp.kalender('1jan'); set local role authenticated; select pg_temp.sebagai(1);
select pg_temp.cek('D1 2 PCS campur varian Rp38.000', pg_temp.j('P2.D1', '[{"k":"DRC8993374326970","q":1,"d":1000},{"k":"DRC8993374326987","q":1,"d":1000}]', true) = 'OK' and pg_temp.neto('P2.D1') = array[19000, 19000]::numeric[]);
select pg_temp.cek('D2 6 PCS = Rp114.000 (tiga kali 2 PCS)', pg_temp.j('P2.D2', '[{"k":"DRC8993374326970","q":4,"d":4000},{"k":"DRC8993374326994","q":2,"d":2000}]', true) = 'OK' and pg_temp.neto('P2.D2') = array[76000, 38000]::numeric[]);
select pg_temp.cek('D3 7 PCS = Rp134.000, sisa harga normal', pg_temp.j('P2.D3', '[{"k":"DRC8993374326970","q":3,"d":2571},{"k":"DRC8993374326987","q":3,"d":2572},{"k":"DRC8993374326970","q":1,"d":857}]', true) ~ 'QUANTITY_POOL_TOTAL'
 and pg_temp.j('P2.D3B', '[{"k":"DRC8993374326970","q":3,"d":2572},{"k":"DRC8993374326987","q":3,"d":2571},{"k":"DRC8993374326970","q":1,"d":857}]', true) = 'OK', 'pembagian sisa harus ikut urutan baris');
select pg_temp.cek('D4 6 PCS harga lama Rp110.000 ditolak (klaim promo 2027)', pg_temp.j('P2.D4', '[{"k":"DRC8993374326970","q":6,"d":10000}]', true) ~ 'QUANTITY_POOL_TOTAL');
select pg_temp.cek('D5 6 PCS harga lama Rp110.000 ditolak (klaim promo 2026, masih is_active)', pg_temp.j('P2.D5', '[{"k":"DRC8993374326970","q":6,"d":10000}]', false) ~ 'QUANTITY_POOL_ELIGIBILITY: inactive, expired, future');
select pg_temp.cek('D6 layar tanpa potongan ditolak, stok tidak keluar', pg_temp.j('P2.D6', '[{"k":"DRC8993374326970","q":2,"d":0}]', true) ~ 'QUANTITY_POOL_TOTAL' and not exists (select 1 from stock_moves where source_ref = 'P2.D6'));
select pg_temp.cek('D7 1 PCS harga normal', pg_temp.j('P2.D7', '[{"k":"DRC8993374326970","q":1,"d":0}]', true) = 'OK' and pg_temp.neto('P2.D7') is null);
select pg_temp.cek('D8 antar merek tidak digabung', pg_temp.j('P2.D8', '[{"k":"DRC8993374326970","q":1,"d":0},{"k":"DRC8994125000064","q":1,"d":0}]', true) = 'OK' and pg_temp.neto('P2.D8') is null);
select pg_temp.cek('D9 Cat Choize 2 PCS campur Rp38.000 (kantor)', pg_temp.j('P2.D9', '[{"k":"DRC8994125000118","q":1,"d":1000},{"k":"DRC8994125000064","q":1,"d":1000}]', true, true, true) = 'OK' and pg_temp.neto('P2.D9') = array[19000, 19000]::numeric[]);
select pg_temp.cek('D10 snapshot menyimpan aturan 2 PCS', (select bool_and(p.snapshot->'promo_rule'->'quantity_pool' = pg_temp.r2()) from sale_line_pricing p join sales s on s.id = p.sale_id where s.no_struk = 'P2.D1'));
select pg_temp.cek('D11 HPP dan jurnal seimbang', not exists (select entry_id from journal_lines group by entry_id having sum(debit - credit) <> 0)
 and (select bool_and(i.hpp = i.qty * 17040) from sale_items i join sales s on s.id = i.sale_id where s.no_struk in ('P2.D1', 'P2.D2')));
reset role; select pg_temp.kalender('1jan', false); set local role authenticated; select pg_temp.sebagai(1);
select pg_temp.cek('D12 sama saja setelah promo lama dimatikan penyapu', pg_temp.j('P2.D12', '[{"k":"DRC8993374326987","q":6,"d":6000}]', true) = 'OK' and pg_temp.neto('P2.D12') = array[114000]::numeric[]);

-- ═══ E. Struk lama setelah pergantian: retur dan ubah struk memakai angka lama ═══
create function pg_temp.retur(ref text, kunci text, pos integer[], n numeric) returns text language sql as $$
 select pg_temp.coba(format('select pg_temp.cash_return(%L, %L, %L, %s)', ref, kunci, pos, n))$$;
create function pg_temp.total_retur(ref text) returns numeric language sql security definer as $$
 select sum(r.total) from public.sales_returns r join public.sales s on s.id = r.sale_id where s.no_struk = ref$$;
select pg_temp.cek('E1 retur 1 PCS dari struk 6 PCS Desember = Rp18.333', pg_temp.retur('P2.C1', 'p2-e1', array[1], 1) = 'OK' and pg_temp.total_retur('P2.C1') = 18333);
select pg_temp.cek('E2 sisa retur struk Desember genap Rp110.000', pg_temp.retur('P2.C1', 'p2-e2', array[0], 5) = 'OK' and pg_temp.total_retur('P2.C1') = 110000);
select pg_temp.cek('E3 retur 1 PCS dari struk 6 PCS Januari = Rp19.000', pg_temp.retur('P2.D2', 'p2-e3', array[1], 1) = 'OK' and pg_temp.total_retur('P2.D2') = 19000);
select pg_temp.sebagai(3);
create temp table e4 as select pg_temp.coba($q$select edit_posted_pos_sale(s.id, 0, 'p2-e4', 'Ganti metode bayar', jsonb_build_object(
  'header', jsonb_build_object('subtotal', 160000, 'discount', 12000, 'diskon_kategori', 0, 'total', 148000, 'merchant_fee_total', 0, 'metode_bayar', 'Tunai', 'bayar', 148000, 'kembali', 0,
   'payment_plan', '[{"method":"Tunai","amount":148000}]'::jsonb, 'poin_earned', 0),
  'lines', (select jsonb_agg(jsonb_build_object('source_line_id', i.id, 'item_id', i.item_id, 'nama', i.nama, 'qty', i.qty, 'harga', i.harga, 'satuan', i.satuan, 'faktor', i.faktor,
   'promo_id', i.promo_id, 'promo_discount', i.promo_discount, 'quantity_pool_claim', true) order by i.source_position) from sale_items i where i.sale_id = s.id)))
 from sales s where s.no_struk = 'P2.C5'$q$) m;
select pg_temp.cek('E4 ubah struk Desember membawa promo lama apa adanya', (select m from e4) = 'OK' and (select i.promo_discount = 12000 and i.promo_id = 'f2000000-0000-4000-8000-000000000002' and s.total = 148000 from sale_items i join sales s on s.id = i.sale_id where s.no_struk = 'P2.C5-U1'), (select m from e4));
select pg_temp.cek('E5 editor lama tetap menolak pool 2 PCS', pg_temp.intip($q$select edit_promo(p.id, read_promo_edit(p.id)->>'version', jsonb_build_object('name', p.name, 'promo_type', p.promo_type, 'suggest', 'x', 'min_subtotal', 0, 'min_qty', 2, 'max_qty', null,
  'kelipatan', true, 'auto_apply', true, 'discount_type', 'nominal', 'discount_value', 1, 'branch_ids', null, 'valid_from', p.valid_from, 'valid_until', p.valid_until), (select array_agg(item_id) from promo_items where promo_id = p.id))
 from promos p where p.id = 'b2000000-0000-4000-8000-000000000001'$q$) ~ 'QUANTITY_POOL_READONLY');
select pg_temp.cek('E6 Owner bisa mematikan pool 2 PCS', pg_temp.intip($q$update promos set is_active = false where id = 'b2000000-0000-4000-8000-000000000001'$q$) = 'OK' and exists (select 1 from promos where id = 'b2000000-0000-4000-8000-000000000001'));
-- @SILANG@
reset role;
select case when ok then 'PASS' else 'FAIL' end || E'\t' || label || case when info <> '' and not ok then ' [' || left(info, 200) || ']' else '' end from pg_temp.hasil order by no;
rollback;
