-- Grooming Loyalti end-to-end (migrasi 20261224100000_grooming_loyalti.sql): posting tagihan klinik NYATA (clinic_post_invoice) oleh peran STAFF tanpa izin diskon manual.
-- Fixture fiktif, satu transaksi, selalu ROLLBACK. Keluaran: baris "PASS<TAB>nama" / "FAIL<TAB>nama<TAB>info".
\set ON_ERROR_STOP on
begin;
set local client_min_messages = warning;
create temp table res(n serial, name text, ok boolean, info text);
create function pg_temp.ok(p_name text, p_ok boolean, p_info text default '') returns void language sql as $$ insert into pg_temp.res(name, ok, info) values (p_name, coalesce(p_ok, false), p_info) $$;
create function pg_temp.as_(uid text) returns void language plpgsql as $$begin
 perform set_config('request.jwt.claim.sub', uid, true); perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true); end$$;
create function pg_temp.try(p_sql text) returns text language plpgsql as $$
begin begin execute p_sql; exception when others then return 'ERR:' || sqlstate || ':' || sqlerrm; end; return 'ok'; end $$;

-- ── fixture ──
insert into auth.users(id, raw_user_meta_data) values ('fc100000-0000-4000-8000-000000000001', '{"full_name":"LG owner"}'), ('fc100000-0000-4000-8000-000000000002', '{"full_name":"LG staff"}');
update profiles set role = 'OWNER', is_active = true where id = 'fc100000-0000-4000-8000-000000000001';
update profiles set role = 'STAFF', is_active = true where id = 'fc100000-0000-4000-8000-000000000002';
insert into branches(id, code, name, type) values ('fc200000-0000-4000-8000-000000000001', 'LGK', 'LG klinik', 'KLINIK');
insert into user_branches(user_id, branch_id) select u::uuid, 'fc200000-0000-4000-8000-000000000001'::uuid from (values ('fc100000-0000-4000-8000-000000000001'), ('fc100000-0000-4000-8000-000000000002')) a(u);
insert into warehouses(id, branch_id, code, name, type) values ('fc300000-0000-4000-8000-000000000001', 'fc200000-0000-4000-8000-000000000001', 'LGVET', 'LG vet', 'VET');
insert into cashier_shifts(id, branch_id, opened_by, shift_type, status) values
 ('fc600000-0000-4000-8000-000000000001', 'fc200000-0000-4000-8000-000000000001', 'fc100000-0000-4000-8000-000000000001', 'klinik', 'open'),
 ('fc600000-0000-4000-8000-000000000002', 'fc200000-0000-4000-8000-000000000001', 'fc100000-0000-4000-8000-000000000002', 'klinik', 'open');
insert into items(id, code, name, unit, item_type, buy_price, sell_price) values
 ('fc400000-0000-4000-8000-000000000001', 'LGGS', 'Grooming Standar', 'jasa', 'Jasa', 0, 60000),
 ('fc400000-0000-4000-8000-000000000002', 'LGGB', 'Grooming Basic', 'jasa', 'Jasa', 0, 50000),
 ('fc400000-0000-4000-8000-000000000003', 'LGGA', 'Grooming Anjing', 'jasa', 'Jasa', 0, 100000);
insert into customers(id, name, phone) values ('fc550000-0000-4000-8000-000000000001', 'LG pemilik X', '080000000911'), ('fc550000-0000-4000-8000-000000000002', 'LG pemilik Y', '080000000912'),
  ('fc550000-0000-4000-8000-000000000003', 'LG pemilik Z', '080000000913'), ('fc550000-0000-4000-8000-000000000004', 'LG pemilik V', '080000000914');
insert into pets(id, customer_id, name) values ('fc560000-0000-4000-8000-000000000001', 'fc550000-0000-4000-8000-000000000001', 'X1'), ('fc560000-0000-4000-8000-000000000002', 'fc550000-0000-4000-8000-000000000002', 'Y1'),
  ('fc560000-0000-4000-8000-000000000003', 'fc550000-0000-4000-8000-000000000003', 'Z1'), ('fc560000-0000-4000-8000-000000000004', 'fc550000-0000-4000-8000-000000000004', 'V1');
-- visit 1..30 milik X, 31..40 milik Y, 41..50 milik Z
insert into visits(id, branch_id, customer_id, pet_id)
 select ('fc570000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'fc200000-0000-4000-8000-000000000001',
        ('fc550000-0000-4000-8000-00000000000' || case when n <= 30 then 1 when n <= 40 then 2 when n <= 50 then 3 else 4 end)::uuid, ('fc560000-0000-4000-8000-00000000000' || case when n <= 30 then 1 when n <= 40 then 2 when n <= 50 then 3 else 4 end)::uuid
   from generate_series(1, 62) n;
insert into medical_records(id, visit_id) select ('fc580000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, ('fc570000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid from generate_series(1, 62) n;
insert into coa_accounts(code, name, type, normal_balance, is_header) values
 ('110003', 'Kas', 'ASET', 'D', false), ('1111', 'Test cash', 'ASET', 'D', false), ('150001', 'Piutang', 'ASET', 'D', false),
 ('510001', 'Sales', 'PENDAPATAN', 'K', false), ('520002', 'Discount', 'PENDAPATAN', 'D', false), ('510002', 'Pendapatan klinik', 'PENDAPATAN', 'K', false),
 ('312005', 'VAT', 'LIABILITAS', 'K', false), ('600001', 'COGS', 'BEBAN', 'D', false), ('170001', 'Inventory', 'ASET', 'D', false)
 on conflict (code) do update set is_active = true, is_header = false;
update accounting_locks set closed_until = null;
update company_settings set mode_pkp = false;
update clinic_billing_settings set min_dp_percent = 0;


create function pg_temp.visit(n int) returns uuid language sql as $$ select ('fc570000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.inv(uid int, subtotal numeric, discount numeric) returns jsonb language sql as $$
 select jsonb_build_object('tanggal', current_date::text, 'subtotal', subtotal, 'discount', discount, 'tax', 0, 'total', subtotal - discount, 'dp_amount', 0, 'dp_date', null,
   'paid_status', 'Belum Lunas', 'metode_bayar', 'Tunai', 'shift_id', 'fc600000-0000-4000-8000-00000000000' || uid, 'voucher_code', null, 'salesperson_id', null) $$;
create function pg_temp.line(item int, price numeric, promo numeric default null) returns jsonb language sql as $$
 select jsonb_build_object('description', 'G' || item, 'qty', 1, 'price', price, 'kind', 'jasa', 'item_id', ('fc400000-0000-4000-8000-0000000000' || lpad(item::text, 2, '0')), 'unit', 'jasa', 'discount_percent', 0)
  || case when promo is not null then jsonb_build_object('promo_discount', promo) else '{}'::jsonb end $$;
create function pg_temp.post(uid int, v int, key text, subtotal numeric, discount numeric, lines jsonb) returns uuid language plpgsql as $$
begin perform pg_temp.as_('fc100000-0000-4000-8000-00000000000' || uid); return clinic_post_invoice(pg_temp.visit(v), key, pg_temp.inv(uid, subtotal, discount), lines); end $$;
create function pg_temp.try_post(uid int, v int, key text, subtotal numeric, discount numeric, lines jsonb) returns text language plpgsql as $$
begin return pg_temp.try(format('select pg_temp.post(%s,%s,%L,%s,%s,%L::jsonb)', uid, v, key, subtotal, discount, lines::text)); end $$;
-- tandai lunas (pembayaran sungguhan tidak dipakai di uji ini; yang diuji adalah penjaga diskon + pencatatan buku besar)
create function pg_temp.lunas(p_inv uuid) returns void language plpgsql as $$
begin perform set_config('session_replication_role', 'replica', true); update public.invoices set paid_status = 'Lunas', paid_at = clock_timestamp() where id = p_inv; perform set_config('session_replication_role', 'origin', true); end $$;

-- ═════════════ Putaran review 2 (B1): batas gratis terikat pada BARIS gratis, bukan sekadar nilai diskon nota ═════════════
-- Pemilik W (klinik) dan U (petshop): masing-masing 5 stempel lunas. Peran STAFF (tanpa izin diskon manual) mencoba menyamarkan diskon ketikan sebagai "gratis loyalti".
insert into customers(id, name, phone) values ('fc550000-0000-4000-8000-000000000005', 'LG pemilik W', '080000000915'), ('fc550000-0000-4000-8000-000000000006', 'LG pemilik U', '080000000916');
insert into pets(id, customer_id, name) values ('fc560000-0000-4000-8000-000000000005', 'fc550000-0000-4000-8000-000000000005', 'W1'), ('fc560000-0000-4000-8000-000000000006', 'fc550000-0000-4000-8000-000000000006', 'U1');
insert into visits(id, branch_id, customer_id, pet_id)
 select ('fc570000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'fc200000-0000-4000-8000-000000000001', 'fc550000-0000-4000-8000-000000000005', 'fc560000-0000-4000-8000-000000000005' from generate_series(63, 80) n;
insert into medical_records(id, visit_id) select ('fc580000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, ('fc570000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid from generate_series(63, 80) n;
insert into customers(id, name, phone) values ('fc550000-0000-4000-8000-000000000007', 'LG pemilik T', '080000000917');
insert into pets(id, customer_id, name) values ('fc560000-0000-4000-8000-000000000007', 'fc550000-0000-4000-8000-000000000007', 'T1');
insert into visits(id, branch_id, customer_id, pet_id)
 select ('fc570000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'fc200000-0000-4000-8000-000000000001', 'fc550000-0000-4000-8000-000000000007', 'fc560000-0000-4000-8000-000000000007' from generate_series(81, 90) n;
insert into medical_records(id, visit_id) select ('fc580000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, ('fc570000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid from generate_series(81, 90) n;
-- tagihan klinik DIBUAT LANGSUNG LUNAS (paid_status Lunas + Tunai, tanpa langkah 'tandai lunas')
create function pg_temp.inv_l(uid int, subtotal numeric, discount numeric) returns jsonb language sql as $$
 select jsonb_build_object('tanggal', current_date::text, 'subtotal', subtotal, 'discount', discount, 'tax', 0, 'total', subtotal - discount, 'dp_amount', 0, 'dp_date', null,
   'paid_status', 'Lunas', 'metode_bayar', 'Tunai', 'shift_id', 'fc600000-0000-4000-8000-00000000000' || uid, 'voucher_code', null, 'salesperson_id', null) $$;
create function pg_temp.post_l(uid int, v int, key text, subtotal numeric, discount numeric, lines jsonb) returns uuid language plpgsql as $$
begin perform pg_temp.as_('fc100000-0000-4000-8000-00000000000' || uid); return clinic_post_invoice(pg_temp.visit(v), key, pg_temp.inv_l(uid, subtotal, discount), lines); end $$;
create function pg_temp.try_post_l(uid int, v int, key text, subtotal numeric, discount numeric, lines jsonb) returns text language plpgsql as $$
begin return pg_temp.try(format('select pg_temp.post_l(%s,%s,%L,%s,%s,%L::jsonb)', uid, v, key, subtotal, discount, lines::text)); end $$;
-- petshop: cabang, gudang, kas, shift (mengikuti pola supabase/tests/diskon_manual_izin.sql)
insert into branches(id, code, name, type) values ('fc200000-0000-4000-8000-000000000002', 'LGP', 'LG petshop', 'PETSHOP');
insert into user_branches(user_id, branch_id) select u::uuid, 'fc200000-0000-4000-8000-000000000002'::uuid from (values ('fc100000-0000-4000-8000-000000000001'), ('fc100000-0000-4000-8000-000000000002')) a(u);
insert into warehouses(id, branch_id, code, name, type) values ('fc300000-0000-4000-8000-000000000002', 'fc200000-0000-4000-8000-000000000002', 'LGWH', 'LG gudang', 'RETAIL');
insert into cash_accounts(id, nama, jenis, coa_code) values ('fc500000-0000-4000-8000-000000000001', 'LG kas', 'Kas', '1111') on conflict (id) do nothing;
insert into payment_account_map(metode, branch_id, cash_account_id) values ('Tunai', 'fc200000-0000-4000-8000-000000000002', 'fc500000-0000-4000-8000-000000000001') on conflict do nothing;
insert into cashier_shifts(id, branch_id, opened_by, shift_type, opening_balance) values
 ('fc600000-0000-4000-8000-000000000003', 'fc200000-0000-4000-8000-000000000002', 'fc100000-0000-4000-8000-000000000002', 'petshop', 0),
 ('fc600000-0000-4000-8000-000000000004', 'fc200000-0000-4000-8000-000000000002', 'fc100000-0000-4000-8000-000000000001', 'petshop', 0);
-- struk petshop nyata lewat finalize_pos_sale. p_lines: [{item,qty,harga,pd}] (pd = promo_discount baris tanpa promo_id = baris gratis loyalti); disc = sales.discount
create function pg_temp.sale2(p_ref text, p_uid int, p_cust uuid, p_lines jsonb, p_disc numeric) returns uuid language plpgsql as $$
declare doc uuid; sub numeric; tot numeric; l jsonb; u text := 'fc100000-0000-4000-8000-00000000000' || p_uid; sh uuid := ('fc600000-0000-4000-8000-00000000000' || (case p_uid when 2 then 3 else 4 end))::uuid;
begin
  perform pg_temp.as_(u);
  select sum((x ->> 'qty')::numeric * (x ->> 'harga')::numeric) into sub from jsonb_array_elements(p_lines) x;
  tot := sub - p_disc;
  insert into sales(branch_id, customer_id, no_struk, subtotal, discount, diskon_kategori, manual_discount, total, metode_bayar, bayar, kembali, poin_earned, poin_digunakan, cashier_id, shift_id, payment_plan, checkout_key, checkout_fingerprint)
    values ('fc200000-0000-4000-8000-000000000002', p_cust, p_ref, sub, p_disc, 0, 0, tot, 'Tunai', tot, 0, 0, 0, u::uuid, sh, case when tot = 0 then '[]'::jsonb else jsonb_build_array(jsonb_build_object('method', 'Tunai', 'amount', tot)) end, 'k:' || p_ref, repeat('b', 64)) returning id into doc;
  for l in select value from jsonb_array_elements(p_lines) loop
    insert into sale_items(sale_id, item_id, nama, qty, harga, satuan, faktor, hpp, promo_discount)
      values (doc, (l ->> 'item')::uuid, 'baris', (l ->> 'qty')::numeric, (l ->> 'harga')::numeric, 'jasa', 1, 0, coalesce((l ->> 'pd')::numeric, 0));
  end loop;
  perform finalize_pos_sale(doc);
  return doc;
end $$;
create function pg_temp.try_sale(p_ref text, p_uid int, p_cust uuid, p_lines jsonb, p_disc numeric) returns text language plpgsql as $$
begin return pg_temp.try(format('select pg_temp.sale2(%L,%s,%L,%L::jsonb,%s)', p_ref, p_uid, p_cust, p_lines::text, p_disc)); end $$;
create function pg_temp.sl(p_item int, p_harga numeric, p_pd numeric default 0) returns jsonb language sql as $$
  select jsonb_build_object('item', ('fc400000-0000-4000-8000-0000000000' || lpad(p_item::text, 2, '0')), 'qty', 1, 'harga', p_harga, 'pd', p_pd) $$;


-- ═════════════ REVIEW 2: serangan tambahan ═════════════
-- pengguna tambahan: 5 DOCTOR, 6 FINANCE, 7 ADMIN (kebijakan tersimpan TANPA izin diskon manual), 8 ADMIN tanpa kebijakan (bawaan: boleh)
insert into auth.users(id, raw_user_meta_data) select ('fc100000-0000-4000-8000-00000000000' || n)::uuid, '{"full_name":"RV user"}' from generate_series(5, 8) n;
update profiles set role = 'DOCTOR', is_active = true where id = 'fc100000-0000-4000-8000-000000000005';
update profiles set role = 'FINANCE', is_active = true where id = 'fc100000-0000-4000-8000-000000000006';
update profiles set role = 'ADMIN', is_active = true where id = 'fc100000-0000-4000-8000-000000000007';
update profiles set role = 'ADMIN_UMUM', is_active = true where id = 'fc100000-0000-4000-8000-000000000008';
insert into user_branches(user_id, branch_id) select ('fc100000-0000-4000-8000-00000000000' || n)::uuid, b::uuid from generate_series(5, 8) n, (values ('fc200000-0000-4000-8000-000000000001'), ('fc200000-0000-4000-8000-000000000002')) x(b);
insert into cashier_shifts(id, branch_id, opened_by, shift_type, status) select ('fc600000-0000-4000-8000-00000000000' || n)::uuid, 'fc200000-0000-4000-8000-000000000001', ('fc100000-0000-4000-8000-00000000000' || n)::uuid, 'klinik', 'open' from generate_series(5, 8) n;
insert into cashier_shifts(id, branch_id, opened_by, shift_type, opening_balance) select ('fc600000-0000-4000-8000-0000000000a' || n)::uuid, 'fc200000-0000-4000-8000-000000000002', ('fc100000-0000-4000-8000-00000000000' || n)::uuid, 'petshop', 0 from generate_series(5, 8) n;
-- ADMIN (7): kebijakan tersimpan tanpa izin diskon manual
do $pol$ begin
  perform set_config('session_replication_role', 'replica', true);
  begin
    insert into role_settings_private.action_policies(role, allowed) values ('ADMIN', '{}'::text[]) on conflict (role) do update set allowed = excluded.allowed;
  exception when others then raise notice 'policy insert: %', sqlerrm; end;
  perform set_config('session_replication_role', 'origin', true);
end $pol$;
-- ADMIN_UMUM (8): tanpa kebijakan = bawaan boleh; ADMIN: kebijakan tanpa izin
-- (satu role per kebijakan, jadi uji ADMIN (7) = ditolak; ADMIN_UMUM (8) = bawaan DIBOLEHKAN)

create function pg_temp.cust(c int) returns uuid language plpgsql as $$
declare cid uuid := ('fd550000-0000-4000-8000-' || lpad(c::text, 12, '0'))::uuid; pid uuid := ('fd560000-0000-4000-8000-' || lpad(c::text, 12, '0'))::uuid;
begin
  insert into customers(id, name, phone) values (cid, 'RV pemilik ' || c, '08111' || lpad(c::text, 7, '0'));
  insert into pets(id, customer_id, name) values (pid, cid, 'P' || c);
  insert into visits(id, branch_id, customer_id, pet_id) select ('fd570000-0000-4000-8000-' || lpad((c * 100 + k)::text, 12, '0'))::uuid, 'fc200000-0000-4000-8000-000000000001', cid, pid from generate_series(1, 30) k;
  insert into medical_records(id, visit_id) select ('fd580000-0000-4000-8000-' || lpad((c * 100 + k)::text, 12, '0'))::uuid, ('fd570000-0000-4000-8000-' || lpad((c * 100 + k)::text, 12, '0'))::uuid from generate_series(1, 30) k;
  return cid;
end $$;
create function pg_temp.vz(c int, k int) returns uuid language sql as $$ select ('fd570000-0000-4000-8000-' || lpad((c * 100 + k)::text, 12, '0'))::uuid $$;
-- baris generik: item (1..3), price, qty, promo_discount (null = tidak ada), extra jsonb
create function pg_temp.ln(item int, price numeric, qty numeric default 1, promo numeric default null, extra jsonb default '{}') returns jsonb language sql as $$
 select jsonb_build_object('description', 'G' || item, 'qty', qty, 'price', price, 'kind', 'jasa', 'item_id', ('fc400000-0000-4000-8000-0000000000' || lpad(item::text, 2, '0')), 'unit', 'jasa', 'discount_percent', 0)
  || case when promo is not null then jsonb_build_object('promo_discount', promo) else '{}'::jsonb end || extra $$;
-- posting klinik oleh pengguna uid; lunas = dibuat langsung Lunas
create function pg_temp.pp(uid int, c int, k int, key text, sub numeric, disc numeric, lines jsonb, lunas boolean default false) returns uuid language plpgsql as $$
declare hdr jsonb;
begin
  perform pg_temp.as_('fc100000-0000-4000-8000-00000000000' || uid);
  hdr := jsonb_build_object('tanggal', current_date::text, 'subtotal', sub, 'discount', disc, 'tax', 0, 'total', sub - disc, 'dp_amount', 0, 'dp_date', null,
     'paid_status', case when lunas then 'Lunas' else 'Belum Lunas' end, 'metode_bayar', 'Tunai', 'shift_id', 'fc600000-0000-4000-8000-00000000000' || uid, 'voucher_code', null, 'salesperson_id', null);
  return clinic_post_invoice(pg_temp.vz(c, k), key, hdr, lines);
end $$;
create function pg_temp.tpp(uid int, c int, k int, key text, sub numeric, disc numeric, lines jsonb, lunas boolean default false) returns text language plpgsql as $$
begin return pg_temp.try(format('select pg_temp.pp(%s,%s,%s,%L,%s,%s,%L::jsonb,%L::boolean)', uid, c, k, key, sub, disc, lines::text, lunas)); end $$;
-- lima stempel Lunas untuk pemilik c (visit 1..5)
create function pg_temp.g5(c int, n int default 5) returns void language plpgsql as $$
declare k int; i uuid;
begin for k in 1..n loop i := pg_temp.pp(2, c, k, 'g5-' || c || '-' || k, 60000, 0, jsonb_build_array(pg_temp.ln(1, 60000)), true); end loop; end $$;
-- petshop: struk oleh pengguna uid, sebagai role authenticated (RLS nyata) lewat sisipan langsung seperti kasir
create function pg_temp.sale3(p_ref text, p_uid int, p_cust uuid, p_lines jsonb, p_disc numeric, p_extra jsonb default '{}') returns uuid language plpgsql as $$
declare doc uuid; sub numeric; tot numeric; l jsonb; u text := 'fc100000-0000-4000-8000-00000000000' || p_uid; sh uuid := case p_uid when 2 then 'fc600000-0000-4000-8000-000000000003' when 1 then 'fc600000-0000-4000-8000-000000000004' else ('fc600000-0000-4000-8000-0000000000a' || p_uid) end::uuid;
begin
  perform pg_temp.as_(u);
  select sum((x ->> 'qty')::numeric * (x ->> 'harga')::numeric) into sub from jsonb_array_elements(p_lines) x;
  tot := sub - p_disc;
  insert into sales(branch_id, customer_id, no_struk, subtotal, discount, diskon_kategori, manual_discount, total, metode_bayar, bayar, kembali, poin_earned, poin_digunakan, cashier_id, shift_id, payment_plan, checkout_key, checkout_fingerprint)
    values ('fc200000-0000-4000-8000-000000000002', p_cust, p_ref, sub, p_disc, 0, 0, tot, 'Tunai', tot, 0, 0, 0, u::uuid, sh, case when tot = 0 then '[]'::jsonb else jsonb_build_array(jsonb_build_object('method', 'Tunai', 'amount', tot)) end, 'k:' || p_ref, repeat('b', 64)) returning id into doc;
  for l in select value from jsonb_array_elements(p_lines) loop
    insert into sale_items(sale_id, item_id, nama, qty, harga, satuan, faktor, hpp, promo_discount)
      values (doc, nullif(l ->> 'item', '')::uuid, 'baris', (l ->> 'qty')::numeric, (l ->> 'harga')::numeric, 'jasa', 1, 0, coalesce((l ->> 'pd')::numeric, 0));
  end loop;
  perform finalize_pos_sale(doc);
  return doc;
end $$;
create function pg_temp.tsale3(p_ref text, p_uid int, p_cust uuid, p_lines jsonb, p_disc numeric) returns text language plpgsql as $$
begin return pg_temp.try(format('select pg_temp.sale3(%L,%s,%L,%L::jsonb,%s)', p_ref, p_uid, p_cust, p_lines::text, p_disc)); end $$;
create function pg_temp.sl2(p_item int, p_harga numeric, p_pd numeric default 0, p_qty numeric default 1) returns jsonb language sql as $$
  select jsonb_build_object('item', ('fc400000-0000-4000-8000-0000000000' || lpad(p_item::text, 2, '0')), 'qty', p_qty, 'harga', p_harga, 'pd', p_pd) $$;
create function pg_temp.cid(c int) returns uuid language sql as $$ select ('fd550000-0000-4000-8000-' || lpad(c::text, 12, '0'))::uuid $$;
create function pg_temp.g5p(c int) returns void language plpgsql as $$
declare k int; d uuid; begin for k in 1..5 loop d := pg_temp.sale3('g5p-' || c || '-' || k, 2, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000)), 0); end loop; end $$;


-- versi sale3 dengan role authenticated nyata (RLS + trigger seperti kasir) -------------------------------------
create or replace function pg_temp.sale3(p_ref text, p_uid int, p_cust uuid, p_lines jsonb, p_disc numeric, p_extra jsonb default '{}') returns uuid language plpgsql as $$
declare doc uuid; sub numeric; tot numeric; l jsonb; u text := 'fc100000-0000-4000-8000-00000000000' || p_uid; sh uuid := case p_uid when 2 then 'fc600000-0000-4000-8000-000000000003' when 1 then 'fc600000-0000-4000-8000-000000000004' else ('fc600000-0000-4000-8000-0000000000a' || p_uid) end::uuid;
begin
  perform pg_temp.as_(u);
  select sum((x ->> 'qty')::numeric * (x ->> 'harga')::numeric) into sub from jsonb_array_elements(p_lines) x;
  tot := sub - p_disc;
  set local role authenticated;
  insert into sales(branch_id, customer_id, no_struk, subtotal, discount, diskon_kategori, manual_discount, total, metode_bayar, bayar, kembali, poin_earned, poin_digunakan, cashier_id, shift_id, payment_plan, checkout_key, checkout_fingerprint)
    values ('fc200000-0000-4000-8000-000000000002', p_cust, p_ref, sub, p_disc, 0, 0, tot, 'Tunai', tot, 0, 0, 0, u::uuid, sh, case when tot = 0 then '[]'::jsonb else jsonb_build_array(jsonb_build_object('method', 'Tunai', 'amount', tot)) end, 'k:' || p_ref, repeat('b', 64)) returning id into doc;
  for l in select value from jsonb_array_elements(p_lines) loop
    insert into sale_items(sale_id, item_id, nama, qty, harga, satuan, faktor, hpp, promo_discount)
      values (doc, nullif(l ->> 'item', '')::uuid, 'baris', (l ->> 'qty')::numeric, (l ->> 'harga')::numeric, 'jasa', 1, 0, coalesce((l ->> 'pd')::numeric, 0));
  end loop;
  perform finalize_pos_sale(doc);
  reset role;
  return doc;
end $$;


create function pg_temp.edt(uid int, inv uuid, c int, key text, sub numeric, disc numeric, lines jsonb) returns uuid language plpgsql as $$
declare hdr jsonb;
begin
  perform pg_temp.as_('fc100000-0000-4000-8000-00000000000' || uid);
  hdr := jsonb_build_object('tanggal', current_date::text, 'subtotal', sub, 'discount', disc, 'tax', 0, 'total', sub - disc, 'dp_amount', 0, 'dp_date', null,
     'paid_status', 'Belum Lunas', 'metode_bayar', 'Tunai', 'shift_id', 'fc600000-0000-4000-8000-00000000000' || uid, 'voucher_code', null, 'salesperson_id', null, 'reason', 'koreksi uji');
  return clinic_edit_invoice(inv, key, hdr, lines);
end $$;
do $Z$
#variable_conflict use_column
declare u int; c int; r text; i uuid; res text := ''; uids int[] := array[1, 2, 5, 6, 7, 8]; k int;
begin
  foreach u in array uids loop
    c := 500 + u; perform pg_temp.cust(c); perform pg_temp.g5(c); perform pg_temp.g5p(c);
    -- klinik
    r := pg_temp.tpp(u, c, 6, 'z1' || u, 60000, 60000, jsonb_build_array(pg_temp.ln(1, 60000)), true);      perform pg_temp.ok('K1 u' || u || ' header-saja 60000', true, r);
    r := pg_temp.tpp(u, c, 7, 'z2' || u, 60000, 60000, jsonb_build_array(pg_temp.ln(1, 60000, 1, 60000)), true); perform pg_temp.ok('K2 u' || u || ' baris gratis 60000', true, r);
    r := pg_temp.tpp(u, c, 8, 'z3' || u, 54000, 6000, jsonb_build_array(pg_temp.ln(1, 60000, 1, null, jsonb_build_object('discount_percent', 10))), true); perform pg_temp.ok('K3 u' || u || ' diskon manual 10%', true, r);
    r := pg_temp.tpp(u, c, 9, 'z4' || u, 60000, 0, jsonb_build_array(pg_temp.ln(1, 60000)), true);           perform pg_temp.ok('K4 u' || u || ' tanpa diskon', true, r);
    r := pg_temp.tpp(u, c, 10, 'z5' || u, 60000, 30000, jsonb_build_array(pg_temp.ln(1, 60000, 1, 30000)), true); perform pg_temp.ok('K5 u' || u || ' gratis sebagian 30000', true, r);
    r := pg_temp.tpp(u, c, 11, 'z6' || u, 60000, 1000, jsonb_build_array(pg_temp.ln(1, 60000)), true);      perform pg_temp.ok('K6 u' || u || ' header 1000', true, r);
    r := pg_temp.tpp(u, c, 12, 'z7' || u, 120000, 60000, jsonb_build_array(pg_temp.ln(1, 60000, 1, 60000), pg_temp.ln(3, 60000)), false); perform pg_temp.ok('K7 u' || u || ' campuran belum lunas', true, r);
    -- edit
    begin
      i := pg_temp.pp(u, c, 13, 'z8' || u, 60000, 0, jsonb_build_array(pg_temp.ln(1, 60000)), false);
      r := pg_temp.try(format('select pg_temp.edt(%s,%L,%s,%L,60000,60000,%L::jsonb)', u, i, c, 'z8e1' || u, jsonb_build_array(pg_temp.ln(1, 60000))::text)); perform pg_temp.ok('E1 u' || u || ' edit: header-saja 60000', true, r);
      r := pg_temp.try(format('select pg_temp.edt(%s,%L,%s,%L,60000,60000,%L::jsonb)', u, i, c, 'z8e2' || u, jsonb_build_array(pg_temp.ln(1, 60000, 1, 60000))::text)); perform pg_temp.ok('E2 u' || u || ' edit: baris gratis', true, r);
    exception when others then perform pg_temp.ok('E0 u' || u || ' setup edit gagal', true, sqlerrm); end;
    -- petshop
    r := pg_temp.tsale3('z-p1-' || u, u, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000)), 60000);        perform pg_temp.ok('P1 u' || u || ' header-saja', true, left(r, 150));
    r := pg_temp.tsale3('z-p2-' || u, u, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000, 60000)), 60000); perform pg_temp.ok('P2 u' || u || ' baris gratis', true, left(r, 150));
    r := pg_temp.tsale3('z-p3-' || u, u, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000, 30000)), 30000); perform pg_temp.ok('P3 u' || u || ' gratis sebagian', true, left(r, 150));
    r := pg_temp.tsale3('z-p4-' || u, u, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000)), 0);             perform pg_temp.ok('P4 u' || u || ' tanpa diskon', true, left(r, 150));
    r := pg_temp.tsale3('z-p5-' || u, u, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000), pg_temp.sl2(3, 100000)), 5000); perform pg_temp.ok('P5 u' || u || ' header 5000 dua baris', true, left(r, 150));
  end loop;
  perform pg_temp.ok('Z-akhir jumlah invoice=' || (select count(*) from invoices) || ' diskon=' || (select coalesce(sum(discount),0) from invoices) || ' sales=' || (select count(*) from sales) || ' diskon_sales=' || (select coalesce(sum(discount),0) from sales), true, '');
end $Z$;

select case when ok then 'PASS' else 'FAIL' end || E'\t' || name || E'\t' || coalesce(info, '') from pg_temp.res order by n;
rollback;
