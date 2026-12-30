-- Lantai HPP + voucher grooming loyalti (migrasi *_voucher_grooming_lantai_hpp.sql).
-- BODY saja: dirangkai scripts/test-voucher-grooming-lantai-postgres.py = bagian pembantu grooming_loyalti_e2e.sql (sampai 'do $x1$') + berkas ini. Fixture fiktif; satu transaksi; selalu ROLLBACK.
-- Kasus nyata: kunjungan c20dc881 (Panduraya, 30 Des 2026): grooming Rp90.000 ditebus voucher, Coatex 7 x Rp8.000 (HPP 5.348), Anthel Cat Rp18.000 (HPP 11.543); subtotal Rp234.000, diskon Rp90.000.

-- ── fixture barang ──
insert into items(id, code, name, unit, item_type, buy_price, sell_price) values
 ('fc400000-0000-4000-8000-000000000011', 'VGCOA', 'Coatex Efa Caps', 'tab', 'Persediaan', 5348, 8000),
 ('fc400000-0000-4000-8000-000000000012', 'VGANT', 'Anthel Cat', 'pcs', 'Persediaan', 11543, 18000),
 ('fc400000-0000-4000-8000-000000000013', 'VGPKG', 'Paket grooming + obat', 'paket', 'Grup', 0, 0);
insert into item_group_components(group_item_id, component_item_id, qty, unit, factor) values
 ('fc400000-0000-4000-8000-000000000013', 'fc400000-0000-4000-8000-000000000011', 1, 'tab', 1), ('fc400000-0000-4000-8000-000000000013', 'fc400000-0000-4000-8000-000000000001', 1, 'jasa', 1);
insert into stock(warehouse_id, item_id, qty) select w, i, 5000 from unnest(array['fc300000-0000-4000-8000-000000000001', 'fc300000-0000-4000-8000-000000000002']::uuid[]) w, unnest(array['fc400000-0000-4000-8000-000000000011', 'fc400000-0000-4000-8000-000000000012']::uuid[]) i;
insert into stock_layers(warehouse_id, item_id, tanggal, qty_in, qty_left, unit_cost, source)
 select w, i, current_date, 5000, 5000, case when i = 'fc400000-0000-4000-8000-000000000011' then 5348 else 11543 end, 'purchase'
   from unnest(array['fc300000-0000-4000-8000-000000000001', 'fc300000-0000-4000-8000-000000000002']::uuid[]) w, unnest(array['fc400000-0000-4000-8000-000000000011', 'fc400000-0000-4000-8000-000000000012']::uuid[]) i;
insert into role_modules(role, module_id) values ('STAFF', 'pos') on conflict do nothing;
insert into vouchers(code, tipe, nilai, is_active, valid_from, valid_until, min_belanja, boleh_gabung_promo) values ('VGBIASA', 'nominal', 90000, true, current_date - 1, current_date + 30, 0, true);

-- ── pembantu ──
create function pg_temp.obat(p_item int, p_qty int, p_price numeric, p_promo numeric default null, p_extra jsonb default '{}') returns jsonb language sql as $$
 select jsonb_build_object('description', case p_item when 11 then 'Coatex Efa Caps' else 'Anthel Cat' end, 'qty', p_qty, 'price', p_price, 'kind', 'obat', 'item_id', 'fc400000-0000-4000-8000-0000000000' || p_item,
   'unit', case p_item when 11 then 'tab' else 'pcs' end, 'discount_percent', 0) || case when p_promo is not null then jsonb_build_object('promo_discount', p_promo) else '{}'::jsonb end || p_extra $$;
create function pg_temp.sub(p_lines jsonb) returns numeric language sql as $$ select sum((x ->> 'qty')::numeric * (x ->> 'price')::numeric) from jsonb_array_elements(p_lines) x $$;
-- posting klinik + komit; voucher = 'ya' memakai kode loyalti pemilik, selain itu voucher_code apa adanya (null = tanpa)
create function pg_temp.kv(uid int, c int, k int, key text, disc numeric, lines jsonb, p_kode text default null, p_raw text default null) returns text language plpgsql as $$
begin return pg_temp.tpv(uid, c, k, key, pg_temp.sub(lines), disc, lines, p_kode, coalesce(p_raw, pg_temp.raw(p_kode))); end $$;
create function pg_temp.siap(c int) returns text language plpgsql as $$ begin perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); return pg_temp.kode(c); end $$;
create function pg_temp.hppnya(p_key text) returns numeric language sql as $$ select sum(ii.hpp) from invoice_items ii join invoices i on i.id = ii.invoice_id where i.request_key = p_key $$;
create function pg_temp.jl(p_key text, p_code text) returns numeric language sql as $$ select sum(l.debit - l.credit) from journal_lines l join journal_entries e on e.id = l.entry_id join coa_accounts a on a.id = l.account_id join invoices i on i.invoice_no = e.source_ref where i.request_key = p_key and a.code = p_code $$;
-- struk kasir petshop: baris [{item,qty,harga,pd?,idv?,waiver?,obral?}] diposting lewat cashier_post_stock_atomic lalu komit
create function pg_temp.kasir(p_ref text, p_uid int, p_c int, p_lines jsonb, p_disc numeric, p_kode text default null, p_poin int default 0, p_raw text default null) returns text language plpgsql as $$
declare doc uuid; sub numeric; tot numeric; l jsonb; n int := 0; v_raw text := coalesce(p_raw, pg_temp.raw(p_kode)); v_cust uuid := pg_temp.cid(p_c); u text := 'fc100000-0000-4000-8000-00000000000' || p_uid; sh uuid := case p_uid when 2 then 'fc600000-0000-4000-8000-000000000003' else 'fc600000-0000-4000-8000-000000000004' end::uuid;
begin
  begin
    perform pg_temp.as_(u); perform set_config('request.jwt.claim.role', 'authenticated', true);
    select sum((x ->> 'qty')::numeric * (x ->> 'harga')::numeric) into sub from jsonb_array_elements(p_lines) x;
    tot := sub - p_disc;
    set local role authenticated;
    insert into sales(branch_id, customer_id, no_struk, subtotal, discount, diskon_kategori, manual_discount, total, metode_bayar, bayar, kembali, poin_earned, poin_digunakan, cashier_id, shift_id, payment_plan, checkout_key, checkout_fingerprint, voucher_code, campaign_code)
      values ('fc200000-0000-4000-8000-000000000002', v_cust, p_ref, sub, p_disc, 0, 0, tot, 'Tunai', tot, 0, 0, p_poin, u::uuid, sh, case when tot = 0 then '[]'::jsonb else jsonb_build_array(jsonb_build_object('method', 'Tunai', 'amount', tot)) end, 'k:' || p_ref, repeat('b', 64),
              v_raw, p_kode) returning id into doc;
    for l in select value from jsonb_array_elements(p_lines) loop
      insert into sale_items(sale_id, item_id, nama, qty, harga, satuan, faktor, hpp, promo_discount, item_discount_type, item_discount_value, below_hpp_owner_reason, source_position)
        select doc, i.id, i.name, (l ->> 'qty')::numeric, (l ->> 'harga')::numeric, i.unit, 1, 0, coalesce((l ->> 'pd')::numeric, 0), case when l ? 'idv' then 'nominal' end, coalesce((l ->> 'idv')::numeric, 0), l ->> 'obral', n
          from items i where i.id = ('fc400000-0000-4000-8000-0000000000' || lpad(l ->> 'item', 2, '0'))::uuid;
      n := n + 1;
    end loop;
    if exists (select 1 from jsonb_array_elements(p_lines) x where x ? 'waiver') then   -- penanda izin promo di bawah modal hanya ditulis jalur promo resmi; di uji ini ditanam langsung
      reset role; perform set_config('session_replication_role', 'replica', true);
      insert into promos(id, name, promo_type) values ('fc900000-0000-4000-8000-000000000001', 'Promo tanaman uji', 'bundling') on conflict do nothing;
      update sale_items set promo_floor_waiver = true, promo_id = 'fc900000-0000-4000-8000-000000000001', promo_claim_id = 'fc900000-0000-4000-8000-000000000001', promo_sets = 1, promo_hasil_units = 1 where sale_id = doc and promo_discount > 0;
      perform set_config('session_replication_role', 'origin', true); set local role authenticated;
    end if;
    perform cashier_post_stock_atomic(doc, 'fc300000-0000-4000-8000-000000000002');
    reset role;
    execute 'set constraints all immediate'; execute 'set constraints all deferred';
  exception when others then reset role; return 'ERR:' || sqlstate || ':' || sqlerrm; end;
  return 'ok';
end $$;
create function pg_temp.s(p_item int, p_qty numeric, p_harga numeric, p_extra jsonb default '{}') returns jsonb language sql as $$ select jsonb_build_object('item', p_item, 'qty', p_qty, 'harga', p_harga) || p_extra $$;
-- koreksi tagihan lewat RPC resmi
create function pg_temp.koreksi(uid int, d uuid, key text, disc numeric, lines jsonb, raw text) returns text language plpgsql as $$
declare sub numeric := pg_temp.sub(lines);
begin
  begin
    perform pg_temp.as_('fc100000-0000-4000-8000-00000000000' || uid);
    perform public.clinic_edit_invoice(d, key, jsonb_build_object('subtotal', sub, 'discount', disc, 'tax', 0, 'total', sub - disc, 'dp_amount', 0, 'paid_status', 'Belum Lunas',
      'metode_bayar', (select metode_bayar from public.invoices where id = d), 'voucher_code', raw, 'reason', 'uji koreksi lantai'), lines);
    execute 'set constraints all immediate'; execute 'set constraints all deferred';
  exception when others then return 'ERR:' || sqlstate || ':' || sqlerrm; end;
  return 'ok';
end $$;

-- ═════════════ K: klinik ═════════════
do $k$
#variable_conflict use_column
declare c int; k text; r text; d uuid; nyata jsonb; t text;
begin
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001'); perform pg_temp.komit();
  update public.loyalti_grooming_setting set nilai_min_stempel = 1, tanggal_mulai = current_date - 30, ambang = 6, voucher_hari = null;
  nyata := jsonb_build_array(pg_temp.ln(1, 90000), pg_temp.obat(11, 7, 8000), pg_temp.obat(12, 1, 18000), pg_temp.ln(4, 70000));

  c := 3001; k := pg_temp.siap(c);
  r := pg_temp.kv(2, c, 6, 'vg-nyata', 90000, nyata, k);
  perform pg_temp.ok('K01 kasus nyata: grooming 90.000 ditebus voucher, Coatex 7 x 8.000 dan Anthel 18.000 di atas HPP: DITERIMA (STAFF)', r = 'ok', r);
  perform pg_temp.ok('K02 voucher tertebus sekali; total, diskon, dan HPP tagihan apa adanya (tidak ada uang yang berubah)',
    pg_temp.evs(c, 'tebus') = 1 and (select subtotal || '/' || discount || '/' || total from invoices where request_key = 'vg-nyata') = '234000.00/90000.00/144000.00' and pg_temp.hppnya('vg-nyata') = 7 * 5348 + 11543, pg_temp.hppnya('vg-nyata')::text);
  perform pg_temp.ok('K03 jurnal sama seperti aturan lama: pendapatan kotor 234.000, diskon 90.000, kas 144.000, HPP 48.979',
    pg_temp.jl('vg-nyata', '510002') = -234000 and pg_temp.jl('vg-nyata', '520002') = 90000 and pg_temp.jl('vg-nyata', '600001') = 48979 and pg_temp.jl('vg-nyata', '170001') = -48979,
    concat_ws('/', pg_temp.jl('vg-nyata', '510002'), pg_temp.jl('vg-nyata', '520002'), pg_temp.jl('vg-nyata', '600001')));

  c := 3002; k := pg_temp.siap(c);
  r := pg_temp.kv(2, c, 6, 'vg-bawah', 90000, jsonb_build_array(pg_temp.ln(1, 90000), pg_temp.obat(12, 1, 11000), pg_temp.ln(4, 70000)), k);
  perform pg_temp.ok('K04 obat BENAR-BENAR di bawah HPP bersama voucher: tetap DITOLAK; pesan memakai harga penuh baris (11.000) dan minimum = HPP (11.543)',
    pg_temp.pesan(r, 'PRICE_BELOW_HPP') and r like '%Anthel Cat: harga neto Rp11.000 per pcs, HPP Rp11.543 per pcs, harga minimum Rp11.543 per pcs%', r);
  r := pg_temp.kv(2, c, 6, 'vg-tepat-kurang', 90000, jsonb_build_array(pg_temp.ln(1, 90000), pg_temp.obat(12, 1, 11542.99)), k);
  perform pg_temp.ok('K05 satu sen di bawah HPP bersama voucher: DITOLAK', pg_temp.pesan(r, 'PRICE_BELOW_HPP'), r);
  r := pg_temp.kv(2, c, 6, 'vg-gratis', 90000, jsonb_build_array(pg_temp.ln(1, 90000), pg_temp.obat(12, 1, 0), pg_temp.ln(4, 70000)), k);
  perform pg_temp.ok('K06 obat Rp0 bersama voucher: DITOLAK PRICE_ZERO', pg_temp.pesan(r, 'PRICE_ZERO'), r);
  r := pg_temp.kv(2, c, 6, 'vg-tepat', 90000, jsonb_build_array(pg_temp.ln(1, 90000), pg_temp.obat(12, 1, 11543)), k);
  perform pg_temp.ok('K07 harga tepat = HPP bersama voucher: DITERIMA', r = 'ok', r);

  -- diskon lain tetap dibagi menurut porsi
  c := 3003; k := pg_temp.siap(c);
  r := pg_temp.kv(1, c, 6, 'vg-manual', 90000, nyata);
  perform pg_temp.ok('K08 diskon MANUAL 90.000 TANPA voucher (Owner): tetap DITOLAK dengan minimum 8.691 dan 18.758 (rumus lama tidak berubah)',
    pg_temp.pesan(r, 'PRICE_BELOW_HPP') and r like '%Coatex Efa Caps%harga minimum Rp8.691 per tab%' and r like '%Anthel Cat%harga minimum Rp18.758 per pcs%', r);
  r := pg_temp.kv(1, c, 6, 'vg-biasa', 90000, nyata, null, 'VGBIASA');
  perform pg_temp.ok('K09 voucher BIASA 90.000 (bukan loyalti): tetap dibagi ke semua baris dan DITOLAK sama persis', pg_temp.pesan(r, 'PRICE_BELOW_HPP') and r like '%Rp8.691%' and r like '%Rp18.758%', r);
  r := pg_temp.kv(1, c, 6, 'vg-gabung-besar', 90000 + 57600, nyata, k);
  perform pg_temp.ok('K10 voucher + diskon manual 57.600 (40% dari sisa 144.000): sisa diskon dibagi porsi, Anthel neto 10.800, DITOLAK',
    pg_temp.pesan(r, 'PRICE_BELOW_HPP') and r like '%Anthel Cat: harga neto Rp10.800 per pcs, HPP Rp11.543 per pcs, harga minimum Rp19.239 per pcs%', r);
  r := pg_temp.kv(1, c, 6, 'vg-gabung', 90000 + 14400, nyata, k);
  perform pg_temp.ok('K11 voucher + diskon manual 14.400 (10% dari sisa): Anthel neto 16.200, DITERIMA', r = 'ok', r);

  -- sisa baris grooming (qty 2) ikut menanggung diskon lain; hanya satu baris/satu unit yang ditebus
  c := 3004; k := pg_temp.siap(c);
  r := pg_temp.kv(1, c, 6, 'vg-qty2-besar', 90000 + 43200, jsonb_build_array(pg_temp.ln(1, 90000, 2), pg_temp.obat(12, 1, 18000)), k);
  perform pg_temp.ok('K12 grooming 2 unit: voucher hanya 1 unit, sisa 90.000 + 18.000 menanggung diskon 43.200 (40%): Anthel neto 10.800, DITOLAK', pg_temp.pesan(r, 'PRICE_BELOW_HPP') and r like '%harga neto Rp10.800 per pcs%', r);
  r := pg_temp.kv(2, c, 6, 'vg-dua', 60000, jsonb_build_array(pg_temp.ln(1, 90000), pg_temp.ln(2, 60000), pg_temp.obat(12, 1, 11543)), k);
  perform pg_temp.ok('K13 dua baris grooming: yang ditebus yang termurah (60.000); obat tepat HPP DITERIMA', r = 'ok' and (select e.harga from public.loyalti_grooming_event e where e.customer_id = pg_temp.cid(c) and e.jenis = 'tebus') = 60000, r);

  -- potongan > nilai voucher sah tidak pernah jadi celah: pemeriksaan komit tetap berjalan
  c := 3005; k := pg_temp.siap(c);
  r := pg_temp.kv(1, c, 6, 'vg-kurang', 50000, nyata, k);
  perform pg_temp.ok('K14 kode dibawa tetapi diskon hanya 50.000: lantai tidak menolak obat, komit menolak LG_VOUCHER_POTONGAN_KURANG', pg_temp.pesan(r, 'LG_VOUCHER_POTONGAN_KURANG'), r);
  r := pg_temp.kv(1, c, 6, 'vg-kurang2', 50000, jsonb_build_array(pg_temp.ln(1, 90000), pg_temp.obat(12, 1, 11000), pg_temp.ln(4, 70000)), k);
  perform pg_temp.ok('K14b diskon lebih kecil dari potongan voucher tidak boleh MENAIKKAN nilai obat: Anthel 11.000 tetap DITOLAK lantai', pg_temp.pesan(r, 'PRICE_BELOW_HPP') and r like '%harga neto Rp11.000 per pcs%', r);
  r := pg_temp.kv(1, c, 6, 'vg-tanpabaris', 60000, jsonb_build_array(pg_temp.ln(1, 90000, 1, 60000), pg_temp.obat(12, 1, 18000)), k);
  perform pg_temp.ok('K15 grooming membawa promo (bukan baris bersih): tidak ada baris ditebus, komit menolak LG_VOUCHER_TANPA_BARIS', pg_temp.pesan(r, 'LG_VOUCHER_TANPA_BARIS'), r);
  r := pg_temp.kv(1, c, 6, 'vg-promogrooming', 100000, jsonb_build_array(pg_temp.ln(1, 90000, 1, 10000), pg_temp.obat(12, 1, 18000), pg_temp.ln(4, 70000)), k);
  perform pg_temp.ok('K15b grooming berpromo 10.000 + sisa diskon 90.000 berkode: baris tidak bersih tidak menebus, sisa diskon tetap dibagi menurut porsi dan obat DITOLAK lantai', pg_temp.pesan(r, 'PRICE_BELOW_HPP'), r);
  r := pg_temp.kv(1, c, 6, 'vg-tanpagrooming', 90000, jsonb_build_array(pg_temp.ln(4, 160000), pg_temp.obat(12, 1, 18000)), k);
  perform pg_temp.ok('K16 kode dibawa tanpa baris grooming: potongan TIDAK boleh lari ke jasa lain, rumus lama menolak obat', pg_temp.pesan(r, 'PRICE_BELOW_HPP'), r);
  perform pg_temp.cust(3006);
  r := pg_temp.kv(1, 3006, 6, 'vg-orang-lain', 90000, nyata, k);
  perform pg_temp.ok('K17 voucher milik orang lain: DITOLAK LG_VOUCHER_BUKAN_MILIK', pg_temp.pesan(r, 'LG_VOUCHER_BUKAN_MILIK'), r);
  r := pg_temp.kv(2, c, 6, 'vg-sah', 90000, nyata, k);
  perform pg_temp.ok('K18 voucher yang sama lalu dipakai pemiliknya: DITERIMA', r = 'ok', r);
  r := pg_temp.kv(2, c, 7, 'vg-ulang', 90000, nyata, k);
  perform pg_temp.ok('K19 pakai ulang voucher: DITOLAK', pg_temp.pesan(r, 'KODE_KAMPANYE.*batas pemakaian|LG_VOUCHER_SUDAH_DIPAKAI'), r);

  -- promo baris + voucher
  c := 3007; k := pg_temp.siap(c);
  r := pg_temp.kv(1, c, 6, 'vg-promo-besar', 98000, jsonb_build_array(pg_temp.ln(1, 90000), pg_temp.obat(12, 1, 18000, 8000)), k);
  perform pg_temp.ok('K20 promo 8.000 di Anthel + voucher: neto 10.000, minimum 19.543, DITOLAK', pg_temp.pesan(r, 'PRICE_BELOW_HPP') and r like '%harga neto Rp10.000 per pcs%harga minimum Rp19.543 per pcs%', r);
  r := pg_temp.kv(1, c, 6, 'vg-promo', 93000, jsonb_build_array(pg_temp.ln(1, 90000), pg_temp.obat(12, 1, 18000, 3000)), k);
  perform pg_temp.ok('K21 promo 3.000 di Anthel + voucher: neto 15.000, DITERIMA', r = 'ok', r);

  -- paket: voucher yang menebus grooming DI DALAM paket memotong paket itu
  c := 3008; k := pg_temp.siap(c);
  t := '{"package_item_id":"fc400000-0000-4000-8000-000000000013","package_qty":1}';
  r := pg_temp.kv(1, c, 6, 'vg-paket-bawah', 60000, jsonb_build_array(pg_temp.ln(1, 60000, 1, null, t::jsonb), pg_temp.obat(11, 1, 5000, null, t::jsonb), pg_temp.ln(4, 900000)), k);
  perform pg_temp.ok('K22 paket grooming 60.000 + obat 5.000 (HPP 5.348): sesudah voucher paket tersisa 5.000, DITOLAK walau nota berisi jasa mahal lain',
    pg_temp.pesan(r, 'PRICE_BELOW_HPP') and r like '%(paket): harga neto Rp5.000 untuk seluruh paket, total HPP komponen Rp5.348, harga minimum paket Rp65.348%', r);
  r := pg_temp.kv(1, c, 6, 'vg-paket', 60000, jsonb_build_array(pg_temp.ln(1, 60000, 1, null, t::jsonb), pg_temp.obat(11, 1, 5348, null, t::jsonb)), k);
  perform pg_temp.ok('K23 paket yang sama dengan obat 5.348: sisa paket = HPP, DITERIMA', r = 'ok', r);

  -- voucher menggantung di tagihan belum lunas tetap ditolak
  c := 3009; k := pg_temp.siap(c);
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001');
  r := pg_temp.try2(format($q$select clinic_post_invoice(pg_temp.vz(3009, 6), 'vg-gantung', jsonb_build_object('tanggal', current_date::text, 'subtotal', 234000, 'discount', 90000, 'tax', 0, 'total', 144000, 'dp_amount', 0, 'dp_date', null,
     'paid_status', 'Belum Lunas', 'metode_bayar', 'Tunai', 'shift_id', 'fc600000-0000-4000-8000-000000000001', 'voucher_code', %L, 'campaign_code', %L, 'salesperson_id', null), %L::jsonb)$q$, pg_temp.raw(k), k, nyata::text));
  perform pg_temp.ok('K24 kode pada tagihan Belum Lunas: DITOLAK LG_VOUCHER_HARUS_LUNAS (kelonggaran lantai tidak bisa dipakai tanpa menebus)', pg_temp.pesan(r, 'LG_VOUCHER_HARUS_LUNAS'), r);

  -- koreksi tagihan (clinic_edit_invoice): lantai yang sama
  r := pg_temp.kv(2, c, 6, 'vg-koreksi', 90000, nyata, k); d := (select id from invoices where request_key = 'vg-koreksi');
  perform pg_temp.ok('K25 nota untuk uji koreksi: DITERIMA', r = 'ok', r);
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001');
  r := pg_temp.try2(format('select public.clinic_cancel_invoice_receipt(%L, %L, %L, current_date)', d, 'vg-batal-0001', 'uji batal penerimaan'));
  perform pg_temp.ok('K26 Owner membatalkan penerimaan', r = 'ok', r);
  r := pg_temp.koreksi(1, d, 'vg-edit-1', 90000, jsonb_build_array(pg_temp.ln(1, 90000), pg_temp.obat(11, 7, 8000), pg_temp.obat(12, 1, 11000), pg_temp.ln(4, 70000)), pg_temp.raw(k));
  perform pg_temp.ok('K27 koreksi menurunkan Anthel ke 11.000 (di bawah HPP): DITOLAK', pg_temp.pesan(r, 'PRICE_BELOW_HPP') and r like '%harga neto Rp11.000 per pcs%', r);
  r := pg_temp.koreksi(1, d, 'vg-edit-2', 90000, nyata, null);
  perform pg_temp.ok('K28 koreksi yang melepas voucher tetapi menahan diskonnya: DITOLAK (kode kampanye terkunci)', pg_temp.pesan(r, 'KODE_KAMPANYE'), r);
  r := pg_temp.koreksi(1, d, 'vg-edit-3', 90000, jsonb_build_array(pg_temp.ln(1, 90000), pg_temp.obat(11, 7, 8000), pg_temp.obat(12, 1, 12000), pg_temp.ln(4, 70000)), pg_temp.raw(k));
  perform pg_temp.ok('K29 koreksi Anthel ke 12.000 (di atas HPP): DITERIMA', r = 'ok', r);
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001');
  r := pg_temp.try2(format('select public.clinic_receive_invoice_payment(%L, current_date, 138000, %L, %L, null, %L)', d, 'Tunai', '110003', 'vg-bayar-ulang'));
  perform pg_temp.ok('K29b nota koreksi dibayar ulang: voucher ditebus sah tepat satu kali', r = 'ok' and pg_temp.evs(c, 'tebus') = 1, r || ' ' || pg_temp.evs(c, 'tebus'));

  -- pagar berlapis: pengaturan resmi hanya menerima Jasa; bila barang persediaan sampai masuk daftar gratis (ditanam langsung), barang itu sendiri yang menanggung voucher dan ditolak
  c := 3010; k := pg_temp.siap(c);
  update public.loyalti_grooming_setting set item_hitung = item_hitung || 'fc400000-0000-4000-8000-000000000012'::uuid, item_gratis = item_gratis || 'fc400000-0000-4000-8000-000000000012'::uuid;
  r := pg_temp.kv(1, c, 6, 'vg-barang-gratis', 18000, jsonb_build_array(pg_temp.ln(1, 90000), pg_temp.obat(12, 1, 18000)), k);
  perform pg_temp.ok('K30 (ditanam) barang persediaan sebagai baris yang ditebus: neto Rp0, DITOLAK PRICE_ZERO', pg_temp.pesan(r, 'PRICE_ZERO'), r);
  r := pg_temp.kasir('VG-0', 1, c, jsonb_build_array(pg_temp.s(12, 1, 18000), pg_temp.s(1, 1, 90000)), 18000, k);
  perform pg_temp.ok('K31 (ditanam) hal yang sama di kasir petshop: DITOLAK', pg_temp.pesan(r, 'Harga neto Persediaan nol'), r);
  update public.loyalti_grooming_setting set item_hitung = array_remove(item_hitung, 'fc400000-0000-4000-8000-000000000012'::uuid), item_gratis = array_remove(item_gratis, 'fc400000-0000-4000-8000-000000000012'::uuid);
end $k$;

-- ═════════════ P: kasir petshop ═════════════
do $p$
#variable_conflict use_column
declare c int; k text; r text; nyata jsonb;
begin
  nyata := jsonb_build_array(pg_temp.s(11, 7, 8000), pg_temp.s(12, 1, 18000), pg_temp.s(4, 1, 70000), pg_temp.s(1, 1, 90000));
  c := 3101; k := pg_temp.siap(c);
  r := pg_temp.kasir('VG-1', 1, c, nyata, 90000, k);
  perform pg_temp.ok('P01 kasir petshop, keranjang yang sama dengan voucher: DITERIMA', r = 'ok', r);
  perform pg_temp.ok('P02 voucher tertebus; HPP struk = biaya FIFO sebenarnya', pg_temp.evs(c, 'tebus') = 1 and (select sum(si.hpp) from sale_items si join sales s on s.id = si.sale_id where s.no_struk = 'VG-1') = 48979, '');
  c := 3102; k := pg_temp.siap(c);
  r := pg_temp.kasir('VG-2', 1, c, jsonb_build_array(pg_temp.s(12, 1, 11542), pg_temp.s(4, 1, 70000), pg_temp.s(1, 1, 90000)), 90000, k);
  perform pg_temp.ok('P03 barang benar-benar di bawah HPP bersama voucher: DITOLAK, stok tidak bergerak', pg_temp.pesan(r, 'di bawah HPP FIFO.*Anthel Cat') and not exists (select 1 from stock_moves where source_ref = 'VG-2'), r);
  r := pg_temp.kasir('VG-3', 1, c, nyata, 90000);
  perform pg_temp.ok('P04 diskon manual 90.000 tanpa voucher: tetap DITOLAK', pg_temp.pesan(r, 'di bawah HPP FIFO'), r);
  r := pg_temp.kasir('VG-4', 1, c, nyata, 90000, null, 0, 'VGBIASA');
  perform pg_temp.ok('P05 voucher biasa 90.000: tetap DITOLAK', pg_temp.pesan(r, 'di bawah HPP FIFO'), r);
  update customers set points = 200000 where id = pg_temp.cid(c);
  r := pg_temp.kasir('VG-5', 1, c, nyata, 90000 + 57600, k, 57600);
  perform pg_temp.ok('P06 voucher + poin 57.600 (40% dari sisa): poin tetap dibagi menurut porsi, DITOLAK', pg_temp.pesan(r, 'di bawah HPP FIFO'), r);
  r := pg_temp.kasir('VG-6', 1, c, jsonb_build_array(pg_temp.s(12, 1, 18000), pg_temp.s(1, 2, 90000)), 90000 + 43200, k, 43200);
  perform pg_temp.ok('P07 grooming 2 unit + poin 40% dari sisa 108.000: hanya satu unit ditebus, Anthel neto 10.800, DITOLAK', pg_temp.pesan(r, 'di bawah HPP FIFO'), r);
  r := pg_temp.kasir('VG-7', 1, c, jsonb_build_array(pg_temp.s(12, 1, 0), pg_temp.s(4, 1, 70000), pg_temp.s(1, 1, 90000)), 90000, k);
  perform pg_temp.ok('P08 barang Rp0 bersama voucher: DITOLAK', pg_temp.pesan(r, 'Harga neto Persediaan nol'), r);
  r := pg_temp.kasir('VG-8', 1, c, jsonb_build_array(pg_temp.s(12, 1, 11000, '{"obral":"stok lama hampir kedaluwarsa"}'), pg_temp.s(4, 1, 70000), pg_temp.s(1, 1, 90000)), 90000, k);
  perform pg_temp.ok('P09 jual di bawah modal (Owner, beralasan) bersama voucher: DITERIMA dan kerugian tercatat 543 (HPP 11.543 - harga 11.000, tanpa porsi voucher)',
    r = 'ok' and (select si.below_hpp_loss from sale_items si join sales s on s.id = si.sale_id where s.no_struk = 'VG-8' and si.below_hpp_owner_reason is not null) = 543, r || ' ' || coalesce((select si.below_hpp_loss::text from sale_items si join sales s on s.id = si.sale_id where s.no_struk = 'VG-8' and si.below_hpp_owner_reason is not null), '-'));
  c := 3103; k := pg_temp.siap(c); update customers set points = 200000 where id = pg_temp.cid(c);
  r := pg_temp.kasir('VG-9', 1, c, nyata, 90000 + 14400, k, 14400);
  perform pg_temp.ok('P10 voucher + poin 14.400 (10% dari sisa): DITERIMA', r = 'ok', r);
  c := 3104; k := pg_temp.siap(c);
  r := pg_temp.kasir('VG-10', 1, c, jsonb_build_array(pg_temp.s(12, 1, 11543), pg_temp.s(1, 1, 90000)), 90000, k);
  perform pg_temp.ok('P11 harga tepat = HPP: DITERIMA', r = 'ok', r);
  c := 3105; k := pg_temp.siap(c);
  r := pg_temp.kasir('VG-11', 1, c, jsonb_build_array(pg_temp.s(12, 1, 18000, '{"idv":7000}'), pg_temp.s(1, 1, 90000)), 90000 + 7000, k);
  perform pg_temp.ok('P12 diskon barang 7.000 di Anthel + voucher: neto 11.000, DITOLAK', pg_temp.pesan(r, 'di bawah HPP FIFO'), r);
  r := pg_temp.kasir('VG-12', 1, c, jsonb_build_array(pg_temp.s(12, 1, 11000), pg_temp.s(4, 1, 70000), pg_temp.s(1, 1, 90000)), 50000, k);
  perform pg_temp.ok('P13 potongan struk lebih kecil dari nilai voucher tidak boleh menaikkan nilai barang: Anthel 11.000 DITOLAK lantai', pg_temp.pesan(r, 'di bawah HPP FIFO'), r);
  r := pg_temp.kasir('VG-13', 1, c, jsonb_build_array(pg_temp.s(12, 1, 18000), pg_temp.s(1, 1, 90000, '{"idv":1000}')), 80000, k);
  perform pg_temp.ok('P14 grooming membawa diskon barang (bukan baris bersih): voucher tidak dibebankan ke baris itu, rumus lama menolak', pg_temp.pesan(r, 'di bawah HPP FIFO'), r);
  r := pg_temp.kasir('VG-14', 1, c, jsonb_build_array(pg_temp.s(12, 1, 18000, '{"pd":8000,"waiver":true}'), pg_temp.s(1, 1, 90000)), 90000 + 8000, k);
  perform pg_temp.ok('P15 baris promo berizin di bawah modal + voucher grooming: lantai menilai harga sesudah promo (10.000), voucher tidak menyentuhnya (klaim promo tanaman ini baru ditolak penjaga promo sesudah lantai)',
    r = 'ok' or (r like 'ERR:%' and r !~ 'HPP FIFO' and r ~ 'PROMO_SH'), r);
  update customers set points = 200000 where id = pg_temp.cid(c);
  r := pg_temp.kasir('VG-15', 1, c, jsonb_build_array(pg_temp.s(12, 1, 18000, '{"pd":8000,"waiver":true}'), pg_temp.s(1, 1, 90000)), 90000 + 8000 + 100, k, 100);
  perform pg_temp.ok('P16 baris yang sama + poin Rp100: poin menyentuh baris promo, tetap DITOLAK lantai', pg_temp.pesan(r, 'di bawah HPP FIFO.*baris promo di bawah HPP'), r);
end $p$;

-- ═════════════ F: fungsi pembantu + sapuan acak ═════════════
do $f$
#variable_conflict use_column
declare c int := 3201; k text; inv uuid; rec record; n int; i int; j int; m int; s numeric; d numeric; v numeric; g numeric; x numeric; h numeric; harap text; hasil text; beda int := 0; tolak int := 0; terima int := 0; contoh text := ''; lama boolean; longgar int := 0; mundur int := 0;
        harga numeric[]; hpp numeric[]; share numeric; share_lama numeric;
begin
  perform pg_temp.ok('F01 klien (authenticated/anon/service_role) tidak dapat memanggil fungsi pembantu',
    not has_function_privilege('authenticated', 'clinic_private.lg_baris_voucher(text,uuid)', 'execute') and not has_function_privilege('anon', 'clinic_private.lg_baris_voucher(text,uuid)', 'execute')
    and not has_function_privilege('service_role', 'clinic_private.lg_baris_voucher(text,uuid)', 'execute'));
  select count(*) into n from invoices i, lateral clinic_private.lg_baris_voucher('klinik', i.id) b where i.voucher_code is null and i.campaign_code is null;
  perform pg_temp.ok('F02 nota tanpa kode: tidak ada baris', n = 0, n::text);
  select count(*) into n from invoices i, lateral clinic_private.lg_baris_voucher('klinik', i.id) b, public.loyalti_grooming_event e
    where e.dokumen_id = i.id and e.jenis = 'tebus' and clinic_private.lg_sah(e) and e.baris_id = b.baris and e.nilai_gratis = b.nilai;
  select count(*) into m from public.loyalti_grooming_event e where e.sumber = 'klinik' and e.jenis = 'tebus' and clinic_private.lg_sah(e);
  perform pg_temp.ok('F03 baris dan nilai pembantu = baris dan nilai yang ditulis buku besar loyalti (klinik)', n = m and m >= 8, n || '/' || m);
  select count(*) into n from sales i, lateral clinic_private.lg_baris_voucher('petshop', i.id) b, public.loyalti_grooming_event e
    where e.dokumen_id = i.id and e.jenis = 'tebus' and e.batal_at is null and e.baris_id = b.baris and e.nilai_gratis = b.nilai;
  select count(*) into m from public.loyalti_grooming_event e where e.sumber = 'petshop' and e.jenis = 'tebus' and e.batal_at is null;
  perform pg_temp.ok('F04 baris dan nilai pembantu = buku besar loyalti (petshop)', n = m and m >= 4, n || '/' || m);

  -- 400 nota acak ber-kode: hasil lantai dibandingkan dengan hitungan mandiri; dibanding rumus lama hanya boleh lebih longgar
  k := pg_temp.siap(c); perform setseed(0.2412);
  perform set_config('session_replication_role', 'replica', true);
  insert into invoices(visit_id, invoice_no, voucher_code, campaign_code, subtotal, discount, total) values (pg_temp.vz(c, 20), 'VG-ACAK', pg_temp.raw(k), k, 0, 0, 0) returning id into inv;
  for i in 1..400 loop
    delete from invoice_items where invoice_id = inv; s := 0; harga := '{}'; hpp := '{}';
    v := (array[50000, 60000, 90000])[1 + floor(random() * 3)::int]; g := v * (1 + floor(random() * 2)::int);
    insert into invoice_items(invoice_id, deskripsi, qty, harga, jenis, item_id, satuan) values (inv, 'G', (g / v)::int, v, 'jasa', 'fc400000-0000-4000-8000-000000000001', 'jasa');
    s := g;
    m := 1 + floor(random() * 3)::int;
    for j in 1..m loop
      x := 1000 + floor(random() * 40000); h := round((x * (0.3 + random() * 0.8))::numeric, 2);
      insert into invoice_items(invoice_id, deskripsi, qty, harga, jenis, item_id, satuan, hpp) values (inv, 'O' || j, 1, x, 'obat', 'fc400000-0000-4000-8000-000000000012', 'pcs', h);
      harga := harga || x; hpp := hpp || h; s := s + x;
    end loop;
    d := v + case when random() < 0.5 then 0 else floor(random() * (s - v) * 0.5) end;
    share := (s - d) / (s - v); share_lama := (s - d) / s; harap := 'ok'; lama := true;
    for j in 1..m loop
      if round(harga[j] * share, 2) <= 0 or round(harga[j] * share, 2) < hpp[j] then harap := 'tolak'; end if;
      if round(harga[j] * share_lama, 2) < hpp[j] then lama := false; end if;
    end loop;
    begin perform clinic_private.assert_invoice_price_floor(inv, s, d); hasil := 'ok'; exception when others then hasil := case when sqlerrm ~ '^PRICE_' then 'tolak' else sqlerrm end; end;
    if hasil <> harap then beda := beda + 1; contoh := format('s=%s d=%s v=%s harga=%s hpp=%s hasil=%s harap=%s', s, d, v, harga, hpp, hasil, harap); end if;
    if hasil = 'ok' then terima := terima + 1; else tolak := tolak + 1; end if;
    if hasil = 'ok' and not lama then longgar := longgar + 1; end if;
    if hasil <> 'ok' and lama then mundur := mundur + 1; end if;
  end loop;
  perform set_config('session_replication_role', 'origin', true);
  perform pg_temp.ok('F05 400 nota acak ber-voucher: keputusan lantai = hitungan mandiri', beda = 0, beda || ' beda; ' || contoh);
  perform pg_temp.ok('F06 sapuan acak bermakna: ada yang diterima, ditolak, dan dulu tertolak keliru; tidak ada yang dulu lolos kini ditolak', terima > 40 and tolak > 40 and longgar > 20 and mundur = 0, concat_ws('/', terima, tolak, longgar, mundur));
end $f$;

select case when ok then 'PASS' else 'FAIL' end || E'\t' || name || case when ok then '' else E'\t' || left(replace(coalesce(info, ''), E'\n', ' | '), 900) end from pg_temp.res order by n;
rollback;
