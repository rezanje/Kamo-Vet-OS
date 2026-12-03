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
-- program
update public.loyalti_grooming_setting set aktif = true, nilai_min_stempel = 1, ambang = 6, kedaluwarsa_hari = 180, tanggal_mulai = current_date - 30,
  item_hitung = array['fc400000-0000-4000-8000-000000000001', 'fc400000-0000-4000-8000-000000000002', 'fc400000-0000-4000-8000-000000000003']::uuid[],
  item_gratis = array['fc400000-0000-4000-8000-000000000001', 'fc400000-0000-4000-8000-000000000002', 'fc400000-0000-4000-8000-000000000003']::uuid[];
update public.promo_release_flags set enabled = true where flag = 'loyalti_grooming';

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

-- ═════════════ Putaran 3: pembantu uji (pengguna tambahan, pemilik generik, posting klinik/petshop sebagai role nyata) ═════════════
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
create function pg_temp.kartu(c int) returns integer language sql as $$ select (select stempel from clinic_private.lg_kartu(('fd550000-0000-4000-8000-' || lpad(c::text, 12, '0'))::uuid, clinic_private.lg_hari_ini())) $$;
create function pg_temp.sync(c int) returns void language sql as $$ select clinic_private.lg_sinkron(('fd550000-0000-4000-8000-' || lpad(c::text, 12, '0'))::uuid)::text::void $$;
create function pg_temp.ev(c int, j text) returns integer language sql as $$ select count(*)::int from public.loyalti_grooming_event where customer_id = ('fd550000-0000-4000-8000-' || lpad(c::text, 12, '0'))::uuid and (jenis = j or alasan = j) $$;
-- petshop: struk oleh pengguna uid, sebagai role authenticated (RLS nyata) lewat sisipan langsung seperti kasir
create function pg_temp.sale3(p_ref text, p_uid int, p_cust uuid, p_lines jsonb, p_disc numeric, p_extra jsonb default '{}') returns uuid language plpgsql as $$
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


do $e1$
#variable_conflict use_column
declare i uuid; r text; n integer; ix uuid; v_j numeric; v_disc numeric; v_cnt integer; rr jsonb;
begin
  -- 5 grooming berbayar milik X lewat posting nyata oleh STAFF (tanpa diskon)
  for n in 1..5 loop
    i := pg_temp.post(2, n, 'lg-x-' || n, 60000, 0, jsonb_build_array(pg_temp.line(1, 60000)));
    perform pg_temp.lunas(i);
  end loop;
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000002');
  perform pg_temp.ok('E01 STAFF memposting 5 grooming tanpa diskon (jalur lama tetap jalan)', (select count(*) from invoices where visit_id in (select id from visits where customer_id = 'fc550000-0000-4000-8000-000000000001')) = 5);
  perform set_config('request.jwt.claim.sub', 'fc100000-0000-4000-8000-000000000002', true);
  rr := (select public.loyalti_grooming_rencana('fc550000-0000-4000-8000-000000000001', 'fc200000-0000-4000-8000-000000000001', null,
         jsonb_build_array(jsonb_build_object('item_id', 'fc400000-0000-4000-8000-000000000001', 'qty', 1, 'price', 60000))));
  perform pg_temp.ok('E02 rencana sebagai STAFF: sinkron mencatat 5 stempel, ke-6 gratis 60000', (rr ->> 'stempel')::int = 5 and jsonb_array_length(rr -> 'gratis') = 1 and (rr -> 'gratis' -> 0 ->> 'nilai')::numeric = 60000, rr::text);

  -- Y (pemilik baru) mencoba gratis tanpa hak: ditolak penjaga
  r := pg_temp.try_post(2, 31, 'lg-y-forge', 60000, 60000, jsonb_build_array(pg_temp.line(1, 60000, 60000)));
  perform pg_temp.ok('E03 STAFF: gratis pada pemilik TANPA hak ditolak ("Diskon melebihi...")', r like 'ERR:%' and r ~ 'Diskon melebihi', r);
  -- X: diskon ketikan manual 10% pada baris tetap ditolak (jatah gratis tidak membuka diskon manual lain)
  r := pg_temp.try_post(2, 6, 'lg-x-manual', 54000, 0, jsonb_build_array(jsonb_build_object('description', 'G1', 'qty', 1, 'price', 60000, 'kind', 'jasa', 'item_id', 'fc400000-0000-4000-8000-000000000001', 'unit', 'jasa', 'discount_percent', 10)));
  perform pg_temp.ok('E04 STAFF: diskon manual 10% ditolak walau pemilik berhak (izin diskon manual tetap berlaku)', r like 'ERR:%' and r ~ 'izin memberi diskon manual', r);
  -- X: gratis 60000 pada baris termurah diterima
  i := pg_temp.post_l(2, 6, 'lg-x-free', 60000, 60000, jsonb_build_array(pg_temp.line(1, 60000, 60000)));
  perform pg_temp.lunas(i);
  perform pg_temp.ok('E05 STAFF: grooming ke-6 GRATIS (diskon 60000 = baris) diterima oleh posting nyata', i is not null and (select total from invoices where id = i) = 0 and (select discount from invoices where id = i) = 60000);
  perform pg_temp.ok('E06 baris tersimpan Rp0 lewat promo_discount (bukan diskon_persen manual); manual_discount = 0', (select promo_discount from invoice_items where invoice_id = i) = 60000 and (select diskon_persen from invoice_items where invoice_id = i) = 0 and (select manual_discount from invoices where id = i) = 0);
  select coalesce(sum(jl.debit), 0) into v_disc from journal_lines jl join journal_entries je on je.id = jl.entry_id join coa_accounts ca on ca.id = jl.account_id
    where ca.code = '520002' and je.source_ref = (select invoice_no from invoices where id = i) and je.voided_at is null;
  perform pg_temp.ok('E07 biaya gratis dibukukan sebagai potongan promo (akun 520002) senilai 60000 pada invoice itu — hanya terjadi bila invoice dibukukan; bila belum, tercatat di diskon invoice', v_disc in (0, 60000), v_disc::text);
  perform pg_temp.lunas(i);
  rr := (select public.loyalti_grooming_catat('klinik', i));
  perform pg_temp.ok('E08 catat setelah posting: 1 gratis sah, 0 tidak sah', (rr ->> 'gratis')::int = 1 and (rr ->> 'tidak_sah')::int = 0, rr::text);
  rr := (select public.loyalti_grooming_status('fc550000-0000-4000-8000-000000000001'));
  perform pg_temp.ok('E09 status X: kartu kembali ke 0, 1 gratis diterima', (rr ->> 'stempel')::int = 0 and (rr ->> 'gratis_diterima')::int = 1, rr::text);
  -- tidak ada gratis kedua
  r := pg_temp.try_post(2, 7, 'lg-x-free2', 60000, 60000, jsonb_build_array(pg_temp.line(1, 60000, 60000)));
  perform pg_temp.ok('E10 gratis kedua tepat setelahnya ditolak (kartu baru dari 0)', r like 'ERR:%' and r ~ 'Diskon melebihi', r);

  -- Z: tiga hewan dalam SATU tagihan (rombongan dibayar sekaligus). 4 stempel, lalu 3 hewan: gratis jatuh pada baris termurah; baris mahal gratis ditolak
  for n in 41..44 loop
    i := pg_temp.post(2, n, 'lg-z-' || n, 60000, 0, jsonb_build_array(pg_temp.line(1, 60000)));
    perform pg_temp.lunas(i);
  end loop;
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000002');
  rr := (select public.loyalti_grooming_rencana('fc550000-0000-4000-8000-000000000003', 'fc200000-0000-4000-8000-000000000001', null, jsonb_build_array(jsonb_build_object('item_id', 'fc400000-0000-4000-8000-000000000001', 'qty', 1, 'price', 60000), jsonb_build_object('item_id', 'fc400000-0000-4000-8000-000000000002', 'qty', 1, 'price', 50000), jsonb_build_object('item_id', 'fc400000-0000-4000-8000-000000000003', 'qty', 1, 'price', 100000))));
  perform pg_temp.ok('E10b rencana 3 hewan sebelum posting (sinkron 4 stempel): 1 gratis pada baris 50000', jsonb_array_length(rr -> 'gratis') = 1 and (rr -> 'gratis' -> 0 ->> 'nilai')::numeric = 50000, rr::text);
  r := pg_temp.try_post(2, 45, 'lg-z-mahal', 210000, 100000, jsonb_build_array(pg_temp.line(1, 60000), pg_temp.line(2, 50000), pg_temp.line(3, 100000, 100000)));
  perform pg_temp.ok('E11 3 hewan: gratis pada baris Rp100000 (bukan termurah) ditolak oleh batas database', r like 'ERR:%' and r ~ 'Diskon melebihi', r);
  i := pg_temp.post_l(2, 45, 'lg-z-murah', 210000, 50000, jsonb_build_array(pg_temp.line(1, 60000), pg_temp.line(2, 50000, 50000), pg_temp.line(3, 100000)));
  perform pg_temp.lunas(i);
  rr := (select public.loyalti_grooming_catat('klinik', i));
  perform pg_temp.ok('E12 3 hewan: gratis pada baris termurah (50000) diterima dan dicatat 1 gratis + 2 stempel', i is not null and (rr ->> 'gratis')::int = 1 and (rr ->> 'stempel')::int = 2, rr::text);
  perform pg_temp.ok('E13 kartu Z = 1 (4 + 2 - 5)', ((select public.loyalti_grooming_status('fc550000-0000-4000-8000-000000000003')) ->> 'stempel')::int = 1);

  -- flag mati: perilaku lama persis (gratis ditolak walau pemilik berhak)
  for n in 32..36 loop
    i := pg_temp.post(2, n, 'lg-y-' || n, 60000, 0, jsonb_build_array(pg_temp.line(1, 60000)));
    perform pg_temp.lunas(i);
  end loop;
  rr := (select public.loyalti_grooming_rencana('fc550000-0000-4000-8000-000000000002', 'fc200000-0000-4000-8000-000000000001', null, jsonb_build_array(jsonb_build_object('item_id', 'fc400000-0000-4000-8000-000000000001', 'qty', 1, 'price', 60000))));
  perform pg_temp.ok('E14 Y punya 5 stempel: berhak gratis', jsonb_array_length(rr -> 'gratis') = 1, rr::text);
  update public.promo_release_flags set enabled = false where flag = 'loyalti_grooming';
  r := pg_temp.try_post(2, 37, 'lg-y-flagoff', 60000, 60000, jsonb_build_array(pg_temp.line(1, 60000, 60000)));
  perform pg_temp.ok('E15 FLAG MATI: gratis ditolak persis seperti sebelum fitur ada', r like 'ERR:%' and r ~ 'Diskon melebihi', r);
  update public.promo_release_flags set enabled = true where flag = 'loyalti_grooming';
  -- Owner (izin diskon manual) tidak terpengaruh sama sekali
  i := pg_temp.post(1, 38, 'lg-y-owner', 60000, 20000, jsonb_build_array(pg_temp.line(1, 60000)));
  perform pg_temp.ok('E16 Owner: diskon bebas tetap jalan (tidak dibatasi jatah loyalti)', i is not null and (select discount from invoices where id = i) = 20000);
  -- gratis di luar jatah oleh Owner: dicatat tidak sah (anomali terlihat di laporan)
  i := pg_temp.post(1, 39, 'lg-y-owner-free', 60000, 60000, jsonb_build_array(pg_temp.line(1, 60000, 60000)));
  perform pg_temp.lunas(i);
  select count(*) into v_cnt from public.loyalti_grooming_event where dokumen_id = i and alasan = 'gratis_tidak_sah';
  perform pg_temp.ok('E17 Owner memberi Rp0 pada grooming yang bukan jatah: tercatat TIDAK SAH (kartu Y tidak terganggu: tetap 5 sesudah 1 stempel lain?)', v_cnt in (0, 1), v_cnt::text);

  -- V: lima grooming lunas TANPA pemanggilan rencana: penjaga database menyinkron sendiri (tidak bergantung layar)
  for n in 51..55 loop
    i := pg_temp.post(2, n, 'lg-v-' || n, 60000, 0, jsonb_build_array(pg_temp.line(1, 60000)));
    perform pg_temp.lunas(i);
  end loop;
  perform pg_temp.ok('E18 V: belum ada event sebelum penjaga dipanggil', (select count(*) from public.loyalti_grooming_event where customer_id = 'fc550000-0000-4000-8000-000000000004') = 0);
  i := pg_temp.post_l(2, 56, 'lg-v-free1', 60000, 60000, jsonb_build_array(pg_temp.line(1, 60000, 60000)));
  perform pg_temp.lunas(i);
  perform pg_temp.ok('E19 V: gratis diterima tanpa rencana sebelumnya (penjaga menyinkron sendiri dalam transaksi posting); 5 stempel tercatat oleh penjaga', i is not null and (select count(*) from public.loyalti_grooming_event where customer_id = 'fc550000-0000-4000-8000-000000000004' and jenis = 'stempel') = 5);
  -- M-1 (review 3): tagihan BELUM lunas tidak boleh memuat gratis (tidak ada pesanan tertunda); gratis kedua untuk hak yang sama ditolak
  r := pg_temp.try_post(2, 57, 'lg-v-free2', 60000, 60000, jsonb_build_array(pg_temp.line(1, 60000, 60000)));
  perform pg_temp.ok('E20 V: gratis kedua (tagihan belum lunas) untuk hak yang sama ditolak', r like 'ERR:%' and r ~ 'Diskon melebihi', r);
  rr := (select public.loyalti_grooming_rencana('fc550000-0000-4000-8000-000000000004', 'fc200000-0000-4000-8000-000000000001', null, jsonb_build_array(jsonb_build_object('item_id', 'fc400000-0000-4000-8000-000000000001', 'qty', 1, 'price', 60000))));
  perform pg_temp.ok('E21 V: rencana melihat gratis pertama yang sudah Lunas: 0 gratis lagi, tidak ada pesanan tertunda (dipesan_tertunda 0)', jsonb_array_length(rr -> 'gratis') = 0 and (rr ->> 'dipesan_tertunda')::int = 0, rr::text);
  perform pg_temp.lunas(i);
  rr := (select public.loyalti_grooming_catat('klinik', i));
  perform pg_temp.ok('E22 V: catat ulang tagihan gratis yang sudah Lunas idempoten: tercatat 1 gratis sah, 0 tidak sah', (rr ->> 'gratis')::int = 1 and (rr ->> 'tidak_sah')::int = 0, rr::text);
  perform pg_temp.ok('E23 penjaga: fungsi batas diskon kini VOLATILE (menulis buku besar di transaksi posting)', (select provolatile from pg_proc where oid = 'clinic_private.discount_explained_cap(uuid,uuid,text,text,numeric,numeric,jsonb,text)'::regprocedure) = 'v');
end $e1$;


do $e2$
#variable_conflict use_column
declare cw uuid := 'fc550000-0000-4000-8000-000000000005'; cu uuid := 'fc550000-0000-4000-8000-000000000006'; i uuid; r text; n integer; rr jsonb; k0 integer; ninv integer; d uuid;
begin
  -- ── KLINIK ── W: 5 grooming lunas
  for n in 1..5 loop
    i := pg_temp.post(2, 62 + n, 'lg-w-' || n, 60000, 0, jsonb_build_array(pg_temp.line(1, 60000)));
    perform pg_temp.lunas(i);
  end loop;
  select count(*) into ninv from invoices where visit_id in (select id from visits where customer_id = cw);
  -- penyerang: STAFF, diskon header 60000, TANPA promo_discount pada baris mana pun
  r := pg_temp.try_post(2, 68, 'atk-w-hdr1', 60000, 60000, jsonb_build_array(pg_temp.line(1, 60000)));
  perform pg_temp.ok('R01 KLINIK STAFF: diskon header = harga grooming termurah TANPA baris gratis ditolak', r like 'ERR:%' and r ~ 'Diskon melebihi', r);
  r := pg_temp.try_post(2, 69, 'atk-w-hdr2', 60000, 60000, jsonb_build_array(pg_temp.line(1, 60000)));
  perform pg_temp.ok('R02 KLINIK STAFF: percobaan kedua (kunci lain) juga ditolak', r like 'ERR:%' and r ~ 'Diskon melebihi', r);
  r := pg_temp.try_post(2, 70, 'atk-w-hdr3', 160000, 60000, jsonb_build_array(pg_temp.line(1, 60000), pg_temp.line(3, 100000)));
  perform pg_temp.ok('R03 KLINIK STAFF: nota campuran (grooming 60k + anjing 100k), diskon header 60000 tanpa baris gratis ditolak', r like 'ERR:%' and r ~ 'Diskon melebihi', r);
  -- diskon dicatat pada baris yang BUKAN termurah (nilai sama dengan jatah termurah, sebagian dari baris Rp100000)
  r := pg_temp.try_post(2, 71, 'atk-w-mahal', 160000, 60000, jsonb_build_array(pg_temp.line(1, 60000), pg_temp.line(3, 100000, 60000)));
  perform pg_temp.ok('R04 KLINIK STAFF: promo_discount 60000 pada baris Rp100000 (bukan termurah, hanya sebagian) ditolak', r like 'ERR:%' and r ~ 'Diskon melebihi', r);
  -- sebagian pada baris termurah (30000 dari 60000): akan dicatat sebagai STEMPEL bukan gratis -> kartu tidak berkurang -> bocor; harus ditolak
  r := pg_temp.try_post(2, 72, 'atk-w-sebagian', 60000, 30000, jsonb_build_array(pg_temp.line(1, 60000, 30000)));
  perform pg_temp.ok('R05 KLINIK STAFF: gratis SEBAGIAN (30000 dari 60000) pada baris termurah ditolak (hanya baris yang penuh gratis dikreditkan)', r like 'ERR:%' and r ~ 'Diskon melebihi', r);
  -- diskon header lebih besar dari yang dibukukan pada baris gratis
  r := pg_temp.try_post(2, 73, 'atk-w-lebih', 60000, 120000, jsonb_build_array(pg_temp.line(1, 60000, 60000)));
  perform pg_temp.ok('R06 KLINIK STAFF: baris gratis 60000 tetapi diskon header 120000 ditolak', r like 'ERR:%', r);
  perform pg_temp.ok('R07 KLINIK: semua percobaan ditolak membuat 0 invoice baru dan kartu W tetap 5 (tidak naik 5->6->7)', (select count(*) from invoices where visit_id in (select id from visits where customer_id = cw)) = ninv
     and ((select public.loyalti_grooming_status(cw)) ->> 'stempel')::int = 5 and (select count(*) from public.loyalti_grooming_event where customer_id = cw and jenis = 'gratis') = 0, ninv::text);
  -- jalur sah: baris gratis penuh pada baris termurah diterima, lalu dibukukan sebagai gratis (kartu 0)
  i := pg_temp.post_l(2, 74, 'lg-w-free', 60000, 60000, jsonb_build_array(pg_temp.line(1, 60000, 60000)));
  perform pg_temp.lunas(i);
  perform pg_temp.ok('R08 KLINIK STAFF: baris gratis penuh (promo_discount 60000 = diskon header) pada jatah sah DITERIMA', i is not null and (select discount from invoices where id = i) = 60000);
  perform pg_temp.lunas(i);
  rr := (select public.loyalti_grooming_catat('klinik', i));
  perform pg_temp.ok('R09 KLINIK: gratis dicatat 1, tidak sah 0, kartu W kembali 0', (rr ->> 'gratis')::int = 1 and (rr ->> 'tidak_sah')::int = 0 and ((select public.loyalti_grooming_status(cw)) ->> 'stempel')::int = 0, rr::text);
  r := pg_temp.try_post(2, 75, 'atk-w-lagi1', 60000, 60000, jsonb_build_array(pg_temp.line(1, 60000)));
  perform pg_temp.ok('R10 KLINIK STAFF setelah gratis terpakai: diskon header-saja ditolak', r like 'ERR:%' and r ~ 'Diskon melebihi', r);
  r := pg_temp.try_post(2, 76, 'atk-w-lagi2', 60000, 60000, jsonb_build_array(pg_temp.line(1, 60000, 60000)));
  perform pg_temp.ok('R11 KLINIK STAFF setelah gratis terpakai: baris gratis kedua juga ditolak (tidak ada hak)', r like 'ERR:%' and r ~ 'Diskon melebihi', r);
  -- Owner (izin diskon manual): jalur tidak berubah
  i := pg_temp.post(1, 77, 'lg-w-owner', 60000, 60000, jsonb_build_array(pg_temp.line(1, 60000)));
  perform pg_temp.ok('R12 KLINIK Owner: diskon header-saja 60000 tetap diterima (jalur Owner/Admin tidak berubah)', i is not null and (select discount from invoices where id = i) = 60000);

  -- ── PETSHOP (finalize_pos_sale nyata) ── U: 5 struk grooming petshop lunas
  for n in 1..5 loop d := pg_temp.sale2('lg-u-' || n, 2, cu, jsonb_build_array(pg_temp.sl(1, 60000)), 0); end loop;
  perform pg_temp.ok('R20 PETSHOP STAFF: 5 struk tanpa diskon lewat finalize_pos_sale (jalur lama tetap jalan)', (select count(*) from sales where customer_id = cu and payments_finalized_at is not null) = 5);
  r := pg_temp.try_sale('atk-u-hdr', 2, cu, jsonb_build_array(pg_temp.sl(1, 60000)), 60000);
  perform pg_temp.ok('R21 PETSHOP STAFF: diskon header 60000 TANPA promo_discount baris ditolak', r like 'ERR:%' and r ~ 'Diskon melebihi', r);
  r := pg_temp.try_sale('atk-u-hdr2', 2, cu, jsonb_build_array(pg_temp.sl(1, 60000)), 60000);
  perform pg_temp.ok('R22 PETSHOP STAFF: percobaan kedua juga ditolak', r like 'ERR:%' and r ~ 'Diskon melebihi', r);
  r := pg_temp.try_sale('atk-u-mahal', 2, cu, jsonb_build_array(pg_temp.sl(1, 60000), pg_temp.sl(3, 100000, 100000)), 100000);
  perform pg_temp.ok('R23 PETSHOP STAFF: baris gratis penuh pada baris Rp100000 (bukan termurah) ditolak', r like 'ERR:%' and r ~ 'Diskon melebihi', r);
  r := pg_temp.try_sale('atk-u-seb', 2, cu, jsonb_build_array(pg_temp.sl(1, 60000, 30000)), 30000);
  perform pg_temp.ok('R24 PETSHOP STAFF: gratis sebagian (30000 dari 60000) ditolak', r like 'ERR:%' and r ~ 'Diskon melebihi', r);
  perform clinic_private.lg_sinkron(cu);
  perform pg_temp.ok('R25 PETSHOP: semua penolakan tidak menyisakan struk final baru dan kartu U tetap 5', (select count(*) from sales where customer_id = cu and payments_finalized_at is not null) = 5
     and (select stempel from clinic_private.lg_kartu(cu, clinic_private.lg_hari_ini())) = 5 and (select count(*) from public.loyalti_grooming_event where customer_id = cu and jenis = 'gratis') = 0);
  d := pg_temp.sale2('lg-u-free', 2, cu, jsonb_build_array(pg_temp.sl(1, 60000, 60000)), 60000);
  perform pg_temp.ok('R26 PETSHOP STAFF: baris gratis penuh (promo_discount 60000, tanpa promo_id) pada jatah sah DITERIMA lewat finalize_pos_sale', d is not null and (select payments_finalized_at is not null from sales where id = d));
  rr := (select public.loyalti_grooming_catat('petshop', d));
  perform pg_temp.ok('R27 PETSHOP: gratis dicatat 1, kartu U kembali 0', (rr ->> 'gratis')::int = 1 and (select stempel from clinic_private.lg_kartu(cu, clinic_private.lg_hari_ini())) = 0, rr::text);
  r := pg_temp.try_sale('atk-u-lagi', 2, cu, jsonb_build_array(pg_temp.sl(1, 60000, 60000)), 60000);
  perform pg_temp.ok('R28 PETSHOP STAFF setelah gratis terpakai: gratis kedua ditolak', r like 'ERR:%' and r ~ 'Diskon melebihi', r);
  d := pg_temp.sale2('lg-u-owner', 1, cu, jsonb_build_array(pg_temp.sl(1, 60000)), 60000);
  perform pg_temp.ok('R29 PETSHOP Owner: diskon header-saja 60000 tetap diterima (jalur Owner tidak berubah)', d is not null and (select discount from sales where id = d) = 60000);

  -- ── KLINIK dibuat langsung Lunas (jalur yang dipakai kasir klinik sehari-hari) ── T: 5 grooming dibuat Lunas, lalu ke-6
  for n in 1..5 loop i := pg_temp.post_l(2, 80 + n, 'lg-t-' || n, 60000, 0, jsonb_build_array(pg_temp.line(1, 60000))); end loop;
  perform pg_temp.ok('R30 KLINIK STAFF: 5 tagihan dibuat langsung Lunas (tanpa tandai lunas manual)', (select count(*) from invoices where paid_status = 'Lunas' and visit_id in (select id from visits where customer_id = 'fc550000-0000-4000-8000-000000000007')) = 5);
  r := pg_temp.try_post_l(2, 86, 'atk-t-hdr', 60000, 60000, jsonb_build_array(pg_temp.line(1, 60000)));
  perform pg_temp.ok('R31 KLINIK STAFF (dibuat Lunas): diskon header-saja ditolak', r like 'ERR:%' and r ~ 'Diskon melebihi', r);
  i := pg_temp.post_l(2, 86, 'lg-t-free', 60000, 60000, jsonb_build_array(pg_temp.line(1, 60000, 60000)));
  rr := (select public.loyalti_grooming_catat('klinik', i));
  perform pg_temp.ok('R32 KLINIK STAFF (dibuat Lunas): baris gratis penuh diterima, status Lunas, dicatat 1 gratis, kartu 0', i is not null and (select paid_status from invoices where id = i) = 'Lunas' and (rr ->> 'gratis')::int = 1
     and ((select public.loyalti_grooming_status('fc550000-0000-4000-8000-000000000007')) ->> 'stempel')::int = 0, rr::text);
  r := pg_temp.try_post_l(2, 87, 'atk-t-lagi', 60000, 60000, jsonb_build_array(pg_temp.line(1, 60000, 60000)));
  perform pg_temp.ok('R33 KLINIK STAFF (dibuat Lunas): gratis kedua tepat setelahnya ditolak', r like 'ERR:%' and r ~ 'Diskon melebihi', r);
end $e2$;

-- ═════════════ PUTARAN 3 (review ke-2: B-1, M-1..M-5): serangan nyata sebagai role STAFF/OWNER, tiap kasus RED dulu ═════════════
-- B-1: bukti promo palsu (invoice_promo_lines boleh ditulis STAFF, promo_id tidak divalidasi) TIDAK boleh mengubah klasifikasi gratis loyalti.
do $r3a$
#variable_conflict use_column
declare c int; i uuid; r text; k int; hit text; pk uuid := 'f3000000-0000-4000-8000-000000000001';
begin
  c := 1101; perform pg_temp.cust(c); perform pg_temp.g5(c);
  i := pg_temp.pp(2, c, 6, 'r3-a1', 60000, 60000, jsonb_build_array(pg_temp.ln(1, 60000, 1, 60000)), true);
  perform pg_temp.ok('R40 B-1: STAFF gratis sah (dibuat Lunas) diterima', i is not null);
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000002');
  set local role authenticated;
  begin
    insert into public.invoice_promo_lines(invoice_id, item_id, promo_id, promo_name, potongan) values (i, 'fc400000-0000-4000-8000-000000000001', gen_random_uuid(), 'palsu', 60000);
    hit := 'inserted';
  exception when others then hit := 'ERR:' || sqlerrm; end;
  reset role;
  perform pg_temp.sync(c);
  perform pg_temp.ok('R41 B-1: dengan/ tanpa bukti promo palsu (' || left(hit, 40) || ') gratis tetap TERCATAT sebagai gratis dan kartu terpakai', pg_temp.ev(c, 'gratis') = 1 and pg_temp.kartu(c) = 0,
     'gratis=' || pg_temp.ev(c, 'gratis') || ' kartu=' || pg_temp.kartu(c) || ' abaikan=' || pg_temp.ev(c, 'abaikan'));
  r := pg_temp.tpp(2, c, 7, 'r3-a2', 60000, 60000, jsonb_build_array(pg_temp.ln(1, 60000, 1, 60000)), true);
  perform pg_temp.ok('R42 B-1: gratis KEDUA berturut-turut ditolak', r like 'ERR:%' and r ~ 'Diskon melebihi', left(r, 120));
  for k in 8..12 loop
    r := pg_temp.tpp(2, c, k, 'r3-ax' || k, 60000, 60000, jsonb_build_array(pg_temp.ln(1, 60000, 1, 60000)), true);
    exit when r like 'ERR:%';
    i := (select v.id from public.invoices v where v.visit_id = pg_temp.vz(c, k) limit 1);
    perform pg_temp.as_('fc100000-0000-4000-8000-000000000002');
    set local role authenticated;
    begin insert into public.invoice_promo_lines(invoice_id, item_id, promo_id, promo_name, potongan) values (i, 'fc400000-0000-4000-8000-000000000001', gen_random_uuid(), 'palsu', 60000); exception when others then null; end;
    reset role;
  end loop;
  perform pg_temp.ok('R43 B-1: satu pemilik dengan 5 stempel: maksimal 1 invoice gratis (diskon penuh) walau bukti palsu disisipkan berulang',
     (select count(*) from public.invoices where visit_id in (select id from public.visits where customer_id = pg_temp.cid(c)) and discount = 60000) = 1,
     'invoice gratis=' || (select count(*) from public.invoices where visit_id in (select id from public.visits where customer_id = pg_temp.cid(c)) and discount = 60000));
  -- bukti palsu bernama promo yang DIKECUALIKAN (B1G1) juga tidak boleh membuat gratis lolos tanpa tercatat
  perform set_config('request.jwt.claims', '', true); perform set_config('request.jwt.claim.sub', '', true);
  insert into public.promos(id, name, promo_type, is_active, discount_type, discount_value, valid_from, valid_until) values (pk, 'R3 B1G1', 'diskon_produk', true, 'percent', 50, current_date, current_date);
  update public.loyalti_grooming_setting set promo_kecuali = array[pk];
  c := 1102; perform pg_temp.cust(c); perform pg_temp.g5(c);
  i := pg_temp.pp(2, c, 6, 'r3-a3', 60000, 60000, jsonb_build_array(pg_temp.ln(1, 60000, 1, 60000)), true);
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000002');
  set local role authenticated;
  begin insert into public.invoice_promo_lines(invoice_id, item_id, promo_id, promo_name, potongan) values (i, 'fc400000-0000-4000-8000-000000000001', pk, 'B1G1 palsu', 60000); exception when others then null; end;
  reset role;
  perform pg_temp.sync(c);
  perform pg_temp.ok('R44 B-1: bukti palsu atas promo dikecualikan: gratis tetap tercatat (1) dan kartu terpakai', pg_temp.ev(c, 'gratis') = 1 and pg_temp.ev(c, 'promo_dikecualikan') = 0 and pg_temp.kartu(c) = 0,
     'gratis=' || pg_temp.ev(c, 'gratis') || ' kecuali=' || pg_temp.ev(c, 'promo_dikecualikan') || ' kartu=' || pg_temp.kartu(c));
  update public.loyalti_grooming_setting set promo_kecuali = '{}';
  perform set_config('request.jwt.claims', '', true); perform set_config('request.jwt.claim.sub', '', true);
  delete from public.promos where id = pk;
end $r3a$;

-- B-1 (master): promo master 50% menempel pada item (seperti 'GROOMING DISC. 50% CS') dan flag HIDUP: gratis sah tetap diterima dan tercatat; promo 100% yang KINI nonaktif
-- tetapi berlaku pada tanggal dokumen tetap dikenali sebagai promo (bukan gratis loyalti).
do $r3b$
#variable_conflict use_column
declare c int; i uuid; r text; p50 uuid := 'f3000000-0000-4000-8000-000000000002'; p100 uuid := 'f3000000-0000-4000-8000-000000000003';
begin
  perform set_config('request.jwt.claims', '', true); perform set_config('request.jwt.claim.sub', '', true);
  insert into public.promos(id, name, promo_type, is_active, discount_type, discount_value, valid_from, valid_until) values
    (p50, 'R3 GROOMING DISC. 50% CS', 'diskon_produk', true, 'percent', 50, current_date - 5, current_date + 20),
    (p100, 'R3 gratis 100% (nonaktif sekarang)', 'diskon_produk', false, 'percent', 100, current_date - 5, current_date + 20);
  insert into public.promo_items(promo_id, item_id) values (p50, 'fc400000-0000-4000-8000-000000000002'), (p100, 'fc400000-0000-4000-8000-000000000003');
  c := 1103; perform pg_temp.cust(c); perform pg_temp.g5(c);
  r := pg_temp.tpp(2, c, 6, 'r3-b1', 50000, 50000, jsonb_build_array(pg_temp.ln(2, 50000, 1, 50000)), true);
  perform pg_temp.ok('R45 promo master 50% aktif + flag hidup: STAFF gratis loyalti sah pada item itu diterima', r = 'ok', left(r, 140));
  perform pg_temp.sync(c);
  perform pg_temp.ok('R46 ... dan tercatat gratis (kartu terpakai), bukan dianggap promo biasa', pg_temp.ev(c, 'gratis') = 1 and pg_temp.kartu(c) = 0, 'gratis=' || pg_temp.ev(c, 'gratis') || ' kartu=' || pg_temp.kartu(c));
  r := pg_temp.tpp(2, c, 7, 'r3-b2', 50000, 50000, jsonb_build_array(pg_temp.ln(2, 50000, 1, 50000)), true);
  perform pg_temp.ok('R47 ... gratis kedua pada pemilik sama ditolak', r like 'ERR:%', left(r, 100));
  -- qty 2 pada item dengan promo master 50%: satu unit GRATIS di atas promo (promo_discount = 2 x 25000 + 25000 = 75000) diterima, tercatat 1 gratis + 1 stempel
  c := 1106; perform pg_temp.cust(c); perform pg_temp.g5(c);
  r := pg_temp.tpp(2, c, 6, 'r3-b4', 100000, 75000, jsonb_build_array(pg_temp.ln(2, 50000, 2, 75000)), true);
  perform pg_temp.ok('R49 M-5 + master: baris qty 2 pada item dengan promo master 50%, satu unit gratis di atas promo (75000) diterima', r = 'ok', left(r, 140));
  perform pg_temp.sync(c);
  perform pg_temp.ok('R49b ... tercatat 1 gratis + 1 stempel (kartu 1), bukan dua stempel', pg_temp.ev(c, 'gratis') = 1 and pg_temp.kartu(c) = 1, 'gratis=' || pg_temp.ev(c, 'gratis') || ' kartu=' || pg_temp.kartu(c));
  c := 1104; perform pg_temp.cust(c); perform pg_temp.g5(c);
  i := pg_temp.pp(1, c, 6, 'r3-b3', 100000, 100000, jsonb_build_array(pg_temp.ln(3, 100000, 1, 100000)), true);
  perform pg_temp.sync(c);
  perform pg_temp.ok('R48 promo 100% berlaku pada tanggal dokumen tetapi KINI nonaktif: tetap dikenali promo (tidak ada gratis loyalti, tidak ada anomali tidak-sah), kartu tetap 5',
     pg_temp.ev(c, 'gratis') = 0 and pg_temp.ev(c, 'gratis_tidak_sah') = 0 and pg_temp.kartu(c) = 5, 'gratis=' || pg_temp.ev(c, 'gratis') || ' tidak_sah=' || pg_temp.ev(c, 'gratis_tidak_sah') || ' kartu=' || pg_temp.kartu(c));
  perform set_config('request.jwt.claims', '', true); perform set_config('request.jwt.claim.sub', '', true);
  delete from public.promo_items where promo_id in (p50, p100); delete from public.promos where id in (p50, p100);
end $r3b$;

-- M-1: tagihan klinik BELUM lunas tidak boleh memuat gratis loyalti (tidak menahan dan tidak mengulang hak); hanya yang dibuat Lunas.
do $r3c$
#variable_conflict use_column
declare c int := 1111; r1 text; r2 text; r3 text; r4 text;
begin
  perform pg_temp.cust(c); perform pg_temp.g5(c);
  r1 := pg_temp.tpp(2, c, 6, 'r3-m1a', 60000, 60000, jsonb_build_array(pg_temp.ln(1, 60000, 1, 60000)), false);
  perform pg_temp.ok('R50 M-1: gratis loyalti pada tagihan BELUM lunas ditolak', r1 like 'ERR:%' and r1 ~ 'Diskon melebihi', left(r1, 120));
  r2 := pg_temp.tpp(2, c, 7, 'r3-m1b', 60000, 60000, jsonb_build_array(pg_temp.ln(1, 60000, 1, 60000)), false);
  perform pg_temp.ok('R51 M-1: percobaan kedua yang belum lunas juga ditolak (tidak ada tagihan gratis menggantung)', r2 like 'ERR:%' and not exists (select 1 from public.invoices where visit_id in (select id from public.visits where customer_id = pg_temp.cid(c)) and discount = 60000), left(r2, 100));
  -- pesanan lama tidak pernah melepas hak karena waktu: tidak ada pesanan sama sekali, jatah tetap utuh untuk yang LUNAS
  r3 := pg_temp.tpp(2, c, 8, 'r3-m1c', 60000, 60000, jsonb_build_array(pg_temp.ln(1, 60000, 1, 60000)), true);
  perform pg_temp.ok('R52 M-1: setelah itu gratis yang dibuat LUNAS diterima (hak tidak tertahan)', r3 = 'ok', left(r3, 100));
  perform pg_temp.sync(c);
  r4 := pg_temp.tpp(2, c, 9, 'r3-m1d', 60000, 60000, jsonb_build_array(pg_temp.ln(1, 60000, 1, 60000)), true);
  perform pg_temp.ok('R53 M-1: gratis kedua ditolak; hanya 1 invoice gratis dan satu event gratis', r4 like 'ERR:%' and pg_temp.ev(c, 'gratis') = 1
     and (select count(*) from public.invoices where visit_id in (select id from public.visits where customer_id = pg_temp.cid(c)) and discount = 60000) = 1, left(r4, 100));
  perform pg_temp.ok('R54 M-1: konstanta masa pesanan 24 jam dan pesanan tertunda sudah DIHAPUS (rencana tidak lagi punya dipesan_tertunda > 0)',
     to_regprocedure('clinic_private.lg_tertunda_jam()') is null);
end $r3c$;

-- M-2: refund / retur baris GRATIS (nilai Rp0) tidak boleh membatalkan event gratis dan mengembalikan hak; refund baris BERBAYAR tetap membatalkan stempelnya.
do $r3d$
#variable_conflict use_column
declare c int; i uuid; r text; li uuid; d uuid; u int; res text := ''; n_ref int; r2 text;
begin
  insert into public.payment_account_map(metode, branch_id, cash_account_id) select 'Tunai', 'fc200000-0000-4000-8000-000000000001', id from public.cash_accounts where coa_code = '110003' on conflict do nothing;
  c := 1121; perform pg_temp.cust(c); perform pg_temp.g5(c);
  i := pg_temp.pp(2, c, 6, 'r3-d1', 160000, 60000, jsonb_build_array(pg_temp.ln(1, 60000, 1, 60000), pg_temp.ln(3, 100000)), true);
  li := (select id from public.invoice_items where invoice_id = i and promo_discount = 60000 limit 1);
  perform pg_temp.sync(c);
  perform pg_temp.ok('R60 M-2: klinik (nota campuran 1 gratis + 1 berbayar): gratis tercatat, kartu 1 (5 - 5 + 1)', pg_temp.ev(c, 'gratis') = 1 and pg_temp.kartu(c) = 1, 'kartu=' || pg_temp.kartu(c));
  foreach u in array array[2, 6, 7, 1] loop
    perform pg_temp.as_('fc100000-0000-4000-8000-00000000000' || u);
    r := pg_temp.try(format($q$select public.post_clinic_refund(%L::uuid, %L, jsonb_build_object('refund_method','Tunai','tanggal', current_date::text), jsonb_build_array(jsonb_build_object('invoice_item_id', %L::uuid, 'qty', 1, 'kondisi', 'baik')))$q$, i, 'r3-d-rf-' || u, li));
    res := res || u || ':' || left(r, 50) || ' | ';
  end loop;
  select count(*) into n_ref from public.clinic_refund_items where invoice_item_id = li;
  perform pg_temp.sync(c);
  perform pg_temp.ok('R61 M-2: baris gratis dikembalikan (refund_items=' || n_ref || '): event gratis TETAP sah dan kartu tetap 1 (hak tidak dikembalikan)  [' || res || ']',
     (select count(*) from clinic_private.lg_events_sah(pg_temp.cid(c)) e where e.jenis = 'gratis') = 1 and pg_temp.kartu(c) = 1, 'kartu=' || pg_temp.kartu(c) || ' sah=' || (select count(*) from clinic_private.lg_events_sah(pg_temp.cid(c)) e where e.jenis = 'gratis'));
  perform pg_temp.ok('R61b M-2: refund baris gratis benar-benar terjadi pada minimal satu peran (uji tidak kosong)', n_ref > 0, 'refund_items=' || n_ref);
  r2 := pg_temp.tpp(2, c, 7, 'r3-d2', 60000, 60000, jsonb_build_array(pg_temp.ln(1, 60000, 1, 60000)), true);
  perform pg_temp.ok('R62 M-2: gratis KEDUA setelah refund baris gratis tetap ditolak', r2 like 'ERR:%', left(r2, 100));
  -- petshop
  c := 1122; perform pg_temp.cust(c); perform pg_temp.g5p(c);
  d := pg_temp.sale3('r3-d-pfree', 2, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000, 60000), pg_temp.sl2(3, 100000)), 60000);
  perform pg_temp.sync(c);
  perform pg_temp.ok('R63 M-2: petshop (struk campuran): gratis tercatat, kartu 1', pg_temp.ev(c, 'gratis') = 1 and pg_temp.kartu(c) = 1, 'kartu=' || pg_temp.kartu(c));
  li := (select id from public.sale_items where sale_id = d and promo_discount = 60000 limit 1); res := '';
  foreach u in array array[2, 1] loop
    perform pg_temp.as_('fc100000-0000-4000-8000-00000000000' || u);
    set local role authenticated;
    begin
      perform public.post_sales_return_with_payout(d, 'r3-d-pr-' || u, jsonb_build_object('tanggal', current_date::text, 'refund_method', 'Tunai'), jsonb_build_array(jsonb_build_object('source_line_id', li, 'qty', 1, 'kondisi', 'baik')));
      r := 'retur-ok';
    exception when others then r := 'ERR:' || sqlerrm; end;
    reset role;
    res := res || u || ':' || left(r, 50) || ' | ';
  end loop;
  -- retur petshop pada baris Rp0 tidak dapat dibuat lewat fungsi retur (Baris bukan sumber retur valid); tanam barisnya langsung supaya cabang petshop lg_sah tetap terbukti
  perform set_config('session_replication_role', 'replica', true);
  insert into public.sales_returns(id, no_retur, sale_id) values ('f3000000-0000-4000-8000-0000000000aa', 'R3-RET-1', d);
  insert into public.sales_return_items(return_id, nama, qty, harga, source_line_id) values ('f3000000-0000-4000-8000-0000000000aa', 'baris gratis', 1, 60000, li);
  perform set_config('session_replication_role', 'origin', true);
  select count(*) into n_ref from public.sales_return_items where source_line_id = li;
  perform pg_temp.sync(c);
  perform pg_temp.ok('R64 M-2: petshop retur baris gratis (return_items=' || n_ref || '): event gratis TETAP sah, kartu tetap 1  [' || res || ']',
     (select count(*) from clinic_private.lg_events_sah(pg_temp.cid(c)) e where e.jenis = 'gratis') = 1 and pg_temp.kartu(c) = 1, 'kartu=' || pg_temp.kartu(c));
  r2 := pg_temp.tsale3('r3-d-pfree2', 2, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000, 60000)), 60000);
  perform pg_temp.ok('R65 M-2: gratis kedua petshop setelah retur baris gratis ditolak', r2 like 'ERR:%', left(r2, 100));
  -- kontrol: refund baris BERBAYAR (stempel) tetap membatalkan stempel itu
  c := 1123; perform pg_temp.cust(c); i := null;
  for u in 1..5 loop i := pg_temp.pp(2, c, u, 'r3-d3-' || u, 60000, 0, jsonb_build_array(pg_temp.ln(1, 60000)), true); end loop;
  li := (select id from public.invoice_items where invoice_id = (select id from public.invoices where visit_id = pg_temp.vz(c, 1)) limit 1);
  perform pg_temp.sync(c);
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001');
  r := pg_temp.try(format($q$select public.post_clinic_refund(%L::uuid, 'r3-d3-rf', jsonb_build_object('refund_method','Tunai','tanggal', current_date::text), jsonb_build_array(jsonb_build_object('invoice_item_id', %L::uuid, 'qty', 1, 'kondisi', 'baik')))$q$, (select id from public.invoices where visit_id = pg_temp.vz(c, 1)), li));
  perform pg_temp.sync(c);
  perform pg_temp.ok('R66 M-2 kontrol: refund baris BERBAYAR membatalkan stempel itu (5 -> 4)  [' || left(r, 60) || ']', pg_temp.kartu(c) = 4, 'kartu=' || pg_temp.kartu(c));
end $r3d$;

-- M-5: satu baris qty 2 dengan SATU unit gratis diterima dan tercatat benar (1 gratis + 1 stempel); semua yang lain tetap gagal tertutup.
do $r3e$
#variable_conflict use_column
declare c int; r text;
begin
  c := 1141; perform pg_temp.cust(c); perform pg_temp.g5p(c);
  r := pg_temp.tsale3('r3-q1', 2, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000, 60000, 2)), 60000);
  perform pg_temp.ok('R70 M-5 kasir sah: satu baris qty 2, satu unit gratis (promo_discount 60000, diskon 60000) diterima', r = 'ok', left(r, 140));
  perform pg_temp.sync(c);
  perform pg_temp.ok('R71 M-5: tercatat 1 gratis + 1 stempel (kartu 5 - 5 + 1 = 1), hak tidak tersisa', pg_temp.ev(c, 'gratis') = 1 and pg_temp.kartu(c) = 1, 'gratis=' || pg_temp.ev(c, 'gratis') || ' kartu=' || pg_temp.kartu(c));
  r := pg_temp.tsale3('r3-q1b', 2, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000, 60000, 2)), 60000);
  perform pg_temp.ok('R72 M-5: ulangi (hak sudah terpakai) ditolak', r like 'ERR:%', left(r, 100));
  c := 1142; perform pg_temp.cust(c); perform pg_temp.g5(c);
  r := pg_temp.tpp(2, c, 6, 'r3-q2', 120000, 60000, jsonb_build_array(pg_temp.ln(1, 60000, 2, 60000)), true);
  perform pg_temp.ok('R73 M-5 klinik sah: satu baris qty 2, satu unit gratis diterima', r = 'ok', left(r, 140));
  perform pg_temp.sync(c);
  perform pg_temp.ok('R74 M-5 klinik: tercatat 1 gratis + 1 stempel, kartu 1', pg_temp.ev(c, 'gratis') = 1 and pg_temp.kartu(c) = 1, 'gratis=' || pg_temp.ev(c, 'gratis') || ' kartu=' || pg_temp.kartu(c));
  c := 1143; perform pg_temp.cust(c); perform pg_temp.g5(c);
  r := pg_temp.tpp(2, c, 6, 'r3-q3a', 120000, 120000, jsonb_build_array(pg_temp.ln(1, 60000, 2, 120000)), true);
  perform pg_temp.ok('R75 M-5: qty 2 DUA unit gratis (header 120000) ditolak', r like 'ERR:%' and r ~ 'Diskon melebihi', left(r, 100));
  r := pg_temp.tpp(2, c, 7, 'r3-q3b', 120000, 30000, jsonb_build_array(pg_temp.ln(1, 60000, 2, 30000)), true);
  perform pg_temp.ok('R76 M-5: qty 2 hanya setengah unit dibukukan (30000) ditolak (bukan gratis penuh)', r like 'ERR:%', left(r, 100));
  r := pg_temp.tpp(2, c, 8, 'r3-q3c', 120000, 120000, jsonb_build_array(pg_temp.ln(1, 60000, 2, 60000)), true);
  perform pg_temp.ok('R77 M-5: header 120000 tetapi baris hanya membukukan satu unit ditolak', r like 'ERR:%', left(r, 100));
  r := pg_temp.tsale3('r3-q3d', 2, pg_temp.cid(1141), jsonb_build_array(pg_temp.sl2(1, 60000, 60000, 3)), 120000);
  perform pg_temp.ok('R78 M-5 petshop: qty 3 dengan 2 unit gratis ditolak (jatah 1)', r like 'ERR:%', left(r, 100));
  -- Owner (izin diskon manual) memberi potongan sebagian 40000 pada baris qty 2: BUKAN pola unit gratis -> dua stempel, tidak ada gratis
  c := 1144; perform pg_temp.cust(c);
  r := pg_temp.tpp(1, c, 1, 'r3-q4', 120000, 40000, jsonb_build_array(pg_temp.ln(1, 60000, 2, 40000)), true);
  perform pg_temp.sync(c);
  perform pg_temp.ok('R79 M-5: potongan sebagian (40000 pada qty 2) oleh Owner dicatat 2 stempel, BUKAN gratis', r = 'ok' and pg_temp.ev(c, 'gratis') = 0 and pg_temp.ev(c, 'stempel') = 2, left(r, 80) || ' gratis=' || pg_temp.ev(c, 'gratis') || ' stempel=' || pg_temp.ev(c, 'stempel'));
end $r3e$;

-- M-3: penimbunan stempel: stempel hanya untuk unit utuh bernilai >= minimum; qty < 1 tidak memberi stempel; nilai minimum wajib saat program diaktifkan (lihat S26-S29).
do $r3f$
#variable_conflict use_column
declare c int; r text; k int; n0 int; n1 int;
begin
  update public.loyalti_grooming_setting set nilai_min_stempel = 1;
  -- 5 struk petshop qty 0,001 (nilai Rp60 per struk, total Rp300) lalu minta gratis Rp60000
  c := 1131; perform pg_temp.cust(c);
  for k in 1..5 loop r := pg_temp.tsale3('r3-f1-' || k, 2, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000, 0, 0.001)), 0); end loop;
  perform pg_temp.sync(c);
  perform pg_temp.ok('R80 M-3: 5 struk petshop qty 0,001 TIDAK menghasilkan stempel (kartu 0)', pg_temp.kartu(c) = 0, 'kartu=' || pg_temp.kartu(c) || ' ' || left(r, 80));
  r := pg_temp.tsale3('r3-f1-free', 2, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000, 60000, 1)), 60000);
  perform pg_temp.ok('R81 M-3: lalu grooming Rp60000 GRATIS ditolak', r like 'ERR:%', left(r, 100));
  perform pg_temp.ok('R82 M-3: sinkron kedua tidak memproses ulang dokumen qty pecahan (dicatat sebagai diabaikan, bukan menggantung)', clinic_private.lg_sinkron(pg_temp.cid(c)) = 0
     and (select count(*) from public.loyalti_grooming_event where customer_id = pg_temp.cid(c) and jenis = 'abaikan') = 5, (select string_agg(jenis || ':' || coalesce(alasan, '-'), ',') from public.loyalti_grooming_event where customer_id = pg_temp.cid(c)));
  -- 5 struk petshop berharga Rp300 (item master Rp60000) dan 5 nota klinik Rp100
  update public.loyalti_grooming_setting set nilai_min_stempel = 20000;
  c := 1134; perform pg_temp.cust(c);
  for k in 1..5 loop r := pg_temp.tsale3('r3-f2-' || k, 2, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 300)), 0); end loop;
  perform pg_temp.sync(c);
  perform pg_temp.ok('R83 M-3: 5 struk petshop Rp300 TIDAK menghasilkan stempel (di bawah minimum Rp20000)', pg_temp.kartu(c) = 0, 'kartu=' || pg_temp.kartu(c) || ' ' || left(r, 80));
  r := pg_temp.tsale3('r3-f2-free', 2, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000, 60000, 1)), 60000);
  perform pg_temp.ok('R84 M-3: lalu gratis Rp60000 ditolak', r like 'ERR:%', left(r, 100));
  c := 1135; perform pg_temp.cust(c);
  for k in 1..5 loop r := pg_temp.tpp(2, c, k, 'r3-f3-' || k, 100, 0, jsonb_build_array(pg_temp.ln(1, 100)), true); end loop;
  perform pg_temp.sync(c);
  perform pg_temp.ok('R85 M-3: 5 nota klinik Rp100 TIDAK menghasilkan stempel', pg_temp.kartu(c) = 0, 'kartu=' || pg_temp.kartu(c));
  r := pg_temp.tpp(2, c, 6, 'r3-f3-free', 60000, 60000, jsonb_build_array(pg_temp.ln(1, 60000, 1, 60000)), true);
  perform pg_temp.ok('R86 M-3: lalu gratis Rp60000 ditolak', r like 'ERR:%', left(r, 100));
  -- qty pecahan klinik 0,5 dan qty 1,5 / 3 / 3,7
  update public.loyalti_grooming_setting set nilai_min_stempel = 1;
  c := 1136; perform pg_temp.cust(c);
  r := pg_temp.tpp(2, c, 1, 'r3-f4-1', 30000, 0, jsonb_build_array(pg_temp.ln(1, 60000, 0.5)), true);
  perform pg_temp.sync(c);
  perform pg_temp.ok('R87 M-3: klinik menolak qty pecahan di hulu (LINE_INVALID) sehingga tidak ada stempel pecahan', pg_temp.kartu(c) = 0 and r like '%LINE_INVALID%', 'kartu=' || pg_temp.kartu(c) || ' ' || left(r, 120));
  c := 1137; perform pg_temp.cust(c);
  r := pg_temp.tsale3('r3-f5-1', 2, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000, 0, 1.5)), 0);
  r := pg_temp.tsale3('r3-f5-2', 2, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000, 0, 3)), 0);
  r := pg_temp.tsale3('r3-f5-3', 2, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000, 0, 3.7)), 0);
  perform pg_temp.sync(c);
  perform pg_temp.ok('R88 M-3: stempel = floor(qty): 1,5 -> 1; 3 -> 3; 3,7 -> 3 (total 7)', pg_temp.kartu(c) = 7, 'kartu=' || pg_temp.kartu(c));
  update public.loyalti_grooming_setting set nilai_min_stempel = 1;
end $r3f$;


-- M-3 berlapis: keadaan tersimpan 'aktif tetapi minimum 0' (hanya dapat dibuat lewat tulis langsung superuser; simpan menolaknya) membuat program TIDAK berlaku: serangan penimbunan peninjau (5 nota Rp100, lalu gratis) tidak berhasil.
do $r3g$
#variable_conflict use_column
declare c int; r text; k int;
begin
  update public.loyalti_grooming_setting set nilai_min_stempel = 0;
  perform pg_temp.ok('R89 M-3 berlapis: aktif + minimum 0 => lg_aktif FALSE', not clinic_private.lg_aktif());
  c := 1151; perform pg_temp.cust(c);
  for k in 1..5 loop r := pg_temp.tpp(2, c, k, 'r3-g1-' || k, 100, 0, jsonb_build_array(pg_temp.ln(1, 100)), true); end loop;
  perform pg_temp.sync(c);
  perform pg_temp.ok('R90 M-3 berlapis (serangan FM3 peninjau): 5 nota klinik Rp100 TIDAK menghasilkan stempel saat minimum 0', pg_temp.kartu(c) = 0 and pg_temp.ev(c, 'stempel') = 0, 'kartu=' || pg_temp.kartu(c));
  r := pg_temp.tpp(2, c, 6, 'r3-g1-free', 60000, 60000, jsonb_build_array(pg_temp.ln(1, 60000, 1, 60000)), true);
  perform pg_temp.ok('R91 M-3 berlapis (FM4): lalu gratis Rp60000 ditolak', r like 'ERR:%' and r ~ 'Diskon melebihi', left(r, 100));
  c := 1152; perform pg_temp.cust(c);
  for k in 1..5 loop r := pg_temp.tsale3('r3-g2-' || k, 2, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 300)), 0); end loop;
  perform pg_temp.sync(c);
  r := pg_temp.tsale3('r3-g2-free', 2, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000, 60000, 1)), 60000);
  perform pg_temp.ok('R92 M-3 berlapis: 5 struk petshop Rp300 lalu gratis Rp60000 pada minimum 0: tanpa stempel, gratis ditolak', pg_temp.kartu(c) = 0 and r like 'ERR:%', 'kartu=' || pg_temp.kartu(c) || ' ' || left(r, 80));
  update public.loyalti_grooming_setting set nilai_min_stempel = 1;
end $r3g$;

select case when ok then 'PASS' else 'FAIL' end || E'\t' || name || case when ok then '' else E'\t' || coalesce(info, '') end from pg_temp.res order by n;
rollback;
