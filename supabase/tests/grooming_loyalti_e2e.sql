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


-- ═════════ pembantu V1 (komit, kode voucher) ═════════
create function pg_temp.rep(p_sql text) returns void language plpgsql as $$
begin perform set_config('session_replication_role', 'replica', true); execute p_sql; perform set_config('session_replication_role', 'origin', true); end $$;
create function pg_temp.komit() returns void language plpgsql as $$ begin execute 'set constraints all immediate'; execute 'set constraints all deferred'; end $$;
create function pg_temp.try2(p_sql text) returns text language plpgsql as $$
begin
  begin execute p_sql; execute 'set constraints all immediate'; execute 'set constraints all deferred';
  exception when others then return 'ERR:' || sqlstate || ':' || sqlerrm; end;
  return 'ok';
end $$;
create function pg_temp.tpk(uid int, c int, k int, key text, sub numeric, disc numeric, lines jsonb) returns text language plpgsql as $$
begin return pg_temp.try2(format('select pg_temp.pp(%s,%s,%s,%L,%s,%s,%L::jsonb,true)', uid, c, k, key, sub, disc, lines::text)); end $$;
create function pg_temp.tsk(p_ref text, p_uid int, p_cust uuid, p_lines jsonb, p_disc numeric) returns text language plpgsql as $$
begin return pg_temp.try2(format('select pg_temp.sale3(%L,%s,%L,%L::jsonb,%s)', p_ref, p_uid, p_cust, p_lines::text, p_disc)); end $$;
create function pg_temp.g5k(c int, n int default 5) returns void language plpgsql as $$
declare k int; r text; begin for k in 1..n loop r := pg_temp.tpk(2, c, k, 'g5k-' || c || '-' || k, 60000, 0, jsonb_build_array(pg_temp.ln(1, 60000))); if r <> 'ok' then raise exception 'g5k gagal: %', r; end if; end loop; end $$;
create function pg_temp.g5pk(c int, n int default 5) returns void language plpgsql as $$
declare k int; r text; begin for k in 1..n loop r := pg_temp.tsk('g5pk-' || c || '-' || k, 2, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000)), 0); if r <> 'ok' then raise exception 'g5pk gagal: %', r; end if; end loop; end $$;
create function pg_temp.draft(p_ref text, p_uid int, p_cust uuid, p_lines jsonb, p_disc numeric, p_extra jsonb default '{}') returns uuid language plpgsql as $$
declare doc uuid; sub numeric; tot numeric; l jsonb; u text := 'fc100000-0000-4000-8000-00000000000' || p_uid; sh uuid := case p_uid when 2 then 'fc600000-0000-4000-8000-000000000003' when 1 then 'fc600000-0000-4000-8000-000000000004' else ('fc600000-0000-4000-8000-0000000000a' || p_uid) end::uuid;
begin
  perform pg_temp.as_(u);
  select sum((x ->> 'qty')::numeric * (x ->> 'harga')::numeric) into sub from jsonb_array_elements(p_lines) x;
  tot := sub - p_disc;
  set local role authenticated;
  insert into sales(branch_id, customer_id, no_struk, subtotal, discount, diskon_kategori, manual_discount, total, metode_bayar, bayar, kembali, poin_earned, poin_digunakan, cashier_id, shift_id, payment_plan, checkout_key, checkout_fingerprint, voucher_code, campaign_code)
    values ('fc200000-0000-4000-8000-000000000002', p_cust, p_ref, sub, p_disc, 0, 0, tot, 'Tunai', tot, 0, 0, 0, u::uuid, sh, case when tot = 0 then '[]'::jsonb else jsonb_build_array(jsonb_build_object('method', 'Tunai', 'amount', tot)) end, 'k:' || p_ref, repeat('b', 64),
            nullif(p_extra ->> 'voucher_code', ''), nullif(p_extra ->> 'campaign_code', '')) returning id into doc;
  for l in select value from jsonb_array_elements(p_lines) loop
    insert into sale_items(sale_id, item_id, nama, qty, harga, satuan, faktor, hpp, promo_discount)
      values (doc, nullif(l ->> 'item', '')::uuid, 'baris', (l ->> 'qty')::numeric, (l ->> 'harga')::numeric, 'jasa', 1, 0, coalesce((l ->> 'pd')::numeric, 0));
  end loop;
  reset role;
  return doc;
end $$;
create function pg_temp.fin2(p_uid int, p_doc uuid) returns text language plpgsql as $$
begin
  perform pg_temp.as_('fc100000-0000-4000-8000-00000000000' || p_uid);
  begin set local role authenticated; perform finalize_pos_sale(p_doc); reset role; perform pg_temp.komit(); return 'ok';
  exception when others then reset role; return 'ERR:' || sqlstate || ':' || left(sqlerrm, 200); end;
end $$;
-- kode voucher loyalti aktif milik pemilik c (kode kampanye LYL-...) dan kode voucher mentahnya
create function pg_temp.kode(c int, n int default 1) returns text language sql as $$ select kode from (select lv.kode, row_number() over (order by lv.diterbitkan_at, lv.id) rn from public.loyalti_grooming_voucher lv where lv.customer_id = pg_temp.cid(c)) x where rn = n $$;
create function pg_temp.raw(p_kode text) returns text language sql as $$ select v.code from public.loyalti_grooming_voucher lv join public.vouchers v on v.id = lv.voucher_id where lv.kode = p_kode $$;
create function pg_temp.nv(c int) returns integer language sql as $$ select count(*)::int from public.loyalti_grooming_voucher lv where lv.customer_id = pg_temp.cid(c) $$;
create function pg_temp.nvs(c int, p_status text) returns integer language sql as $$ select count(*)::int from public.loyalti_grooming_voucher lv where lv.customer_id = pg_temp.cid(c) and lv.status = p_status $$;
create or replace function pg_temp.ev(c int, j text) returns integer language sql as $$ select count(*)::int from public.loyalti_grooming_event where customer_id = pg_temp.cid(c) and (jenis = j or alasan = j) $$;
create function pg_temp.evs(c int, j text) returns integer language sql as $$ select count(*)::int from public.loyalti_grooming_event e where e.customer_id = pg_temp.cid(c) and e.jenis = j and clinic_private.lg_sah(e) $$;
create or replace function pg_temp.kartu(c int) returns integer language sql as $$ select (select stempel from clinic_private.lg_kartu(pg_temp.cid(c), clinic_private.lg_hari_ini())) $$;
create function pg_temp.bebas(c int) returns integer language sql as $$ select (select bebas from clinic_private.lg_kartu(pg_temp.cid(c), clinic_private.lg_hari_ini())) $$;
create or replace function pg_temp.sync(c int) returns void language sql as $$ select clinic_private.lg_sinkron(pg_temp.cid(c))::text::void $$;
-- posting klinik langsung LUNAS membawa kode. lines: array baris (pg_temp.ln). camp/raw = kode kampanye / kode voucher mentah (null = tidak ada)
create function pg_temp.ppv(uid int, c int, k int, key text, sub numeric, disc numeric, lines jsonb, camp text, raw text) returns uuid language plpgsql as $$
declare hdr jsonb;
begin
  perform pg_temp.as_('fc100000-0000-4000-8000-00000000000' || uid);
  hdr := jsonb_build_object('tanggal', current_date::text, 'subtotal', sub, 'discount', disc, 'tax', 0, 'total', sub - disc, 'dp_amount', 0, 'dp_date', null,
     'paid_status', 'Lunas', 'metode_bayar', 'Tunai', 'shift_id', 'fc600000-0000-4000-8000-00000000000' || uid, 'voucher_code', raw, 'salesperson_id', null)
     || case when camp is not null then jsonb_build_object('campaign_code', camp) else '{}'::jsonb end;
  return clinic_post_invoice(pg_temp.vz(c, k), key, hdr, lines);
end $$;
create function pg_temp.tpv(uid int, c int, k int, key text, sub numeric, disc numeric, lines jsonb, camp text, raw text) returns text language plpgsql as $$
begin return pg_temp.try2(format('select pg_temp.ppv(%s,%s,%s,%L,%s,%s,%L::jsonb,%L,%L)', uid, c, k, key, sub, disc, lines::text, camp, raw)); end $$;
-- tebus standar: 1 grooming 60000 dibayar dengan kode (potongan 60000)
create function pg_temp.tebus(uid int, c int, k int, key text, p_kode text default null) returns text language plpgsql as $$
declare v_kode text := coalesce(p_kode, pg_temp.kode(c));
begin return pg_temp.tpv(uid, c, k, key, 60000, 60000, jsonb_build_array(pg_temp.ln(1, 60000)), v_kode, pg_temp.raw(v_kode)); end $$;

-- ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- V1 (Andri: "Gratisnya harus menggunakan diskon kode voucher"): kode LYL ditebus lewat posting NYATA oleh peran STAFF (tanpa izin diskon manual).
-- Pembantu 'komit' meniru COMMIT: trigger kendala DITUNDA dijalankan (set constraints all immediate) di dalam sub-blok yang sama dengan posting, jadi galat saat komit membatalkan posting.
-- Serangan peninjau 1-3 ditransposisikan ke voucher: struk dibuat dulu dibayar belakangan, pindah pemilik kunjungan, nota campuran + promo master, pakai ulang kode, kode pemilik lain,
-- item tidak layak, kedaluwarsa, jumlah potongan sebagian/berlebih, diskon header tanpa kode, bukti promo palsu, kombinasi void/refund.
-- ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════
create function pg_temp.nlunas(p_c int) returns integer language sql as $$
  select (select count(*)::int from public.invoices i join public.visits v on v.id = i.visit_id where v.customer_id = pg_temp.cid(p_c) and i.voided_at is null)
       + (select count(*)::int from public.sales s where s.customer_id = pg_temp.cid(p_c) and s.voided_at is null and s.payments_finalized_at is not null) $$;
-- galat pembuka (kode galat setelah 'ERR:SQLSTATE:')
create function pg_temp.pesan(p text, p_pat text) returns boolean language sql as $$ select coalesce(p like 'ERR:%' and p ~ p_pat, false) $$;
-- petshop dengan kode: draft + finalisasi (komit) oleh STAFF uid 2; kembalikan teks hasil finalisasi
create function pg_temp.jual_kode(p_ref text, p_c int, p_lines jsonb, p_disc numeric, p_camp text, p_uid int default 2) returns text language plpgsql as $$
declare d uuid;
begin
  begin
    d := pg_temp.draft(p_ref, p_uid, pg_temp.cid(p_c), p_lines, p_disc, jsonb_build_object('voucher_code', pg_temp.raw(p_camp), 'campaign_code', p_camp));
  exception when others then reset role; return 'ERR:' || sqlstate || ':' || sqlerrm; end;
  return pg_temp.fin2(p_uid, d);
end $$;
create function pg_temp.live(c int) returns integer language sql as $$
  select count(*)::int from public.loyalti_grooming_voucher lv where lv.customer_id = pg_temp.cid(c) and lv.status = 'aktif' and not exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t)) $$;

insert into public.items(id, code, name, unit, item_type, buy_price, sell_price) values ('fc400000-0000-4000-8000-000000000004', 'LGKN', 'Konsultasi bukan grooming', 'jasa', 'Jasa', 0, 100000);
-- ───────────────────────────── X1: jalan mulus lewat empat pintu (klinik tunggal, petshop kasir/POS = finalize_pos_sale sama) ─────────────────────────────
do $x1$
#variable_conflict use_column
declare c int; r text; k text; ne integer;
begin
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001'); perform pg_temp.komit();
  update public.loyalti_grooming_setting set nilai_min_stempel = 1, tanggal_mulai = current_date - 30, ambang = 6, voucher_hari = null;
  -- klinik tunggal
  c := 2001; perform pg_temp.cust(c);
  perform pg_temp.g5k(c, 4);
  perform pg_temp.ok('X101 4 stempel klinik (posting nyata STAFF): belum ada voucher', pg_temp.nv(c) = 0 and pg_temp.kartu(c) = 4, 'nv=' || pg_temp.nv(c));
  perform pg_temp.g5k(c, 5);
  perform pg_temp.ok('X102 stempel ke-5 DI DALAM transaksi bayar: voucher terbit tanpa memanggil apa pun sesudahnya (tidak ada sinkron malas)', pg_temp.nv(c) = 1 and pg_temp.live(c) = 1, 'nv=' || pg_temp.nv(c));
  k := pg_temp.kode(c);
  perform pg_temp.ok('X103 catat (RPC) untuk dokumen penerbit mengembalikan voucher_terbit (kode untuk kasir)', (select public.loyalti_grooming_catat('klinik', (select lv.dokumen_id from public.loyalti_grooming_voucher lv where lv.kode = k)) -> 'voucher_terbit' -> 0 ->> 'kode') = k);
  r := pg_temp.tebus(2, c, 6, 'x1-tb');
  perform pg_temp.ok('X104 STAFF menebus dengan mengetik kode: ok (grooming 60000, diskon 60000)', r = 'ok', r);
  perform pg_temp.ok('X105 tebus tercatat dalam transaksi yang sama; kartu 0; baris yang ditebus bukan stempel', pg_temp.evs(c, 'tebus') = 1 and pg_temp.kartu(c) = 0 and pg_temp.evs(c, 'stempel') = 5 and pg_temp.live(c) = 0, 'kartu=' || pg_temp.kartu(c));
  r := pg_temp.tebus(2, c, 7, 'x1-tb2', k);
  perform pg_temp.ok('X106 pakai ulang (berurutan) ditolak mesin kode lama (batas sekali pakai); tidak ada dokumen baru', pg_temp.pesan(r, 'KODE_KAMPANYE.*batas pemakaian') and pg_temp.nlunas(c) = 6, r);
  -- kode voucher mentah diketik langsung (tanpa kode kampanye): ditolak (aturan C05 lama)
  r := pg_temp.tpv(2, c, 8, 'x1-raw', 60000, 60000, jsonb_build_array(pg_temp.ln(1, 60000)), null, pg_temp.raw(k));
  perform pg_temp.ok('X107 kode voucher mentah (LYLV) tanpa kode kampanye: ditolak', pg_temp.pesan(r, 'KODE_KAMPANYE|LG_VOUCHER'), r);
  -- petshop: lima struk, kode, tebus
  c := 2002; perform pg_temp.cust(c);
  perform pg_temp.g5pk(c, 5);
  perform pg_temp.ok('X110 5 struk petshop (finalize_pos_sale nyata): voucher terbit pada komit', pg_temp.nv(c) = 1 and pg_temp.kartu(c) = 5, 'nv=' || pg_temp.nv(c));
  k := pg_temp.kode(c);
  r := pg_temp.jual_kode('x1-p-tb', c, jsonb_build_array(pg_temp.sl2(1, 60000)), 60000, k);
  perform pg_temp.ok('X111 petshop: STAFF menebus kode pada struk (diskon 60000): ok, tebus tercatat, kartu 0', r = 'ok' and pg_temp.evs(c, 'tebus') = 1 and pg_temp.kartu(c) = 0, r);
  r := pg_temp.jual_kode('x1-p-tb2', c, jsonb_build_array(pg_temp.sl2(1, 60000)), 60000, k);
  perform pg_temp.ok('X112 petshop: struk kedua dengan kode yang sama ditolak (satu kali pakai)', pg_temp.pesan(r, 'KODE_KAMPANYE|LG_VOUCHER_SUDAH_DIPAKAI'), r);
  -- qty 2 pada satu baris: satu unit gratis
  c := 2003; perform pg_temp.cust(c);
  perform pg_temp.g5k(c, 5);
  k := pg_temp.kode(c);
  r := pg_temp.tpv(2, c, 6, 'x1-q2', 120000, 60000, jsonb_build_array(pg_temp.ln(1, 60000, 2)), k, pg_temp.raw(k));
  perform pg_temp.ok('X113 baris qty 2 (dua hewan): satu unit ditebus (60000), unit lain stempel (kartu 1)', r = 'ok' and pg_temp.kartu(c) = 1 and pg_temp.evs(c, 'tebus') = 1, r || ' kartu=' || pg_temp.kartu(c));
end $x1$;

-- ───────────────────────────── X2: jumlah potongan (sebagian, berlebih, header saja, nota campuran + promo master) ─────────────────────────────
do $x2$
#variable_conflict use_column
declare c int; r text; k text; nl integer;
begin
  c := 2010; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c); nl := pg_temp.nlunas(c);
  r := pg_temp.tpv(2, c, 6, 'x2-a', 60000, 59000, jsonb_build_array(pg_temp.ln(1, 60000)), k, pg_temp.raw(k));
  perform pg_temp.ok('X201 potongan SEBAGIAN (59000 dari 60000): ditolak LG_VOUCHER_POTONGAN_KURANG, tidak ada dokumen', pg_temp.pesan(r, 'LG_VOUCHER_POTONGAN_KURANG') and pg_temp.nlunas(c) = nl, r);
  r := pg_temp.tpv(2, c, 6, 'x2-b', 160000, 120000, jsonb_build_array(pg_temp.ln(1, 60000), pg_temp.ln(4, 100000)), k, pg_temp.raw(k));
  perform pg_temp.ok('X202 potongan BERLEBIH (diskon nota 120000; grooming 60000 + konsultasi 100000): penjaga lama TIDAK menolak (nilai voucher 200000), penjaga baru menolak LG_VOUCHER_POTONGAN_LEBIH', pg_temp.pesan(r, 'LG_VOUCHER_POTONGAN_LEBIH'), r);
  r := pg_temp.tpv(2, c, 6, 'x2-c', 160000, 160000, jsonb_build_array(pg_temp.ln(1, 60000), pg_temp.ln(4, 100000)), k, pg_temp.raw(k));
  perform pg_temp.ok('X203 nota campuran: diskon menutup seluruh nota (160000): ditolak LG_VOUCHER_POTONGAN_LEBIH', pg_temp.pesan(r, 'LG_VOUCHER_POTONGAN_LEBIH'), r);
  -- header saja: STAFF mengetik diskon tanpa kode voucher (tidak ada izin diskon manual) ditolak penjaga lama (tidak diubah)
  r := pg_temp.tpv(2, c, 6, 'x2-d', 60000, 60000, jsonb_build_array(pg_temp.ln(1, 60000)), null, null);
  perform pg_temp.ok('X204 diskon header tanpa kode (STAFF): ditolak penjaga diskon lama (promo master hanya 30000)', r like 'ERR:%Diskon melebihi%' or r like 'ERR:%diskon manual%', r);
  -- bukti promo palsu (invoice_promo_lines tulisan STAFF) tidak mengubah apa pun
  r := pg_temp.tpv(2, c, 6, 'x2-e', 60000, 60000, jsonb_build_array(pg_temp.ln(1, 60000)), k, pg_temp.raw(k));
  perform pg_temp.ok('X205 potongan tepat: sah', r = 'ok' and pg_temp.evs(c, 'tebus') = 1, r);
  -- promo master 50% pada item 1? (fixture e2e: item tanpa promo master) -> potongan baris 30000 + voucher 30000 = diskon nota 60000
  perform pg_temp.rep($r$insert into public.promos(id, name, promo_type, is_active, discount_type, discount_value, valid_from, valid_until) values ('fc700000-0000-4000-8000-000000000001', 'Uji grooming 50 persen', 'diskon_produk', true, 'percent', 50, current_date - 30, current_date + 30)$r$);
  perform pg_temp.rep($r$insert into public.promo_items(promo_id, item_id) values ('fc700000-0000-4000-8000-000000000001', 'fc400000-0000-4000-8000-000000000002')$r$);
  c := 2011; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c);
  r := pg_temp.tpv(2, c, 6, 'x2-f', 50000, 50000, jsonb_build_array(pg_temp.ln(2, 50000, 1, 25000)), k, pg_temp.raw(k));
  perform pg_temp.ok('X206 (voucher berdiri sendiri, 8 Des 2026) promo master 50% (25000) pada SATU-SATUNYA baris grooming + kode: ditolak LG_VOUCHER_TANPA_BARIS (baris yang ditebus tidak boleh membawa potongan lain)', pg_temp.pesan(r, 'LG_VOUCHER_TANPA_BARIS') and pg_temp.evs(c, 'tebus') = 0, r);
  c := 2012; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c);
  r := pg_temp.tpv(2, c, 6, 'x2-g', 100000, 100000, jsonb_build_array(pg_temp.ln(2, 50000, 1, 25000), pg_temp.ln(1, 50000)), k, pg_temp.raw(k));
  perform pg_temp.ok('X207 promo master 25000 pada baris LAIN + voucher 50000 pada baris bersih, diskon nota 100000 (25000 lebih dari 25000 promo + 50000 voucher): ditolak LG_VOUCHER_POTONGAN_LEBIH', pg_temp.pesan(r, 'LG_VOUCHER_POTONGAN_LEBIH'), r);
  r := pg_temp.tpv(2, c, 6, 'x2-h', 100000, 75000, jsonb_build_array(pg_temp.ln(2, 50000, 1, 25000), pg_temp.ln(1, 50000)), k, pg_temp.raw(k));
  perform pg_temp.ok('X208 diskon nota 75000 tepat (promo 25000 pada baris berpromo + voucher 50000 pada baris bersih): sah; baris item 2 (berpromo) menjadi stempel', r = 'ok' and (select nilai_gratis from public.loyalti_grooming_event where customer_id = pg_temp.cid(c) and jenis = 'tebus') = 50000 and pg_temp.evs(c, 'stempel') = 6, r);
end $x2$;

create function pg_temp.dpv(p_camp text) returns uuid language plpgsql as $$
declare hdr jsonb;
begin
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000002');
  hdr := jsonb_build_object('tanggal', current_date::text, 'subtotal', 60000, 'discount', 60000, 'tax', 0, 'total', 0, 'dp_amount', 0, 'dp_date', null, 'paid_status', 'Belum Lunas', 'metode_bayar', 'Tunai',
     'shift_id', 'fc600000-0000-4000-8000-000000000002', 'voucher_code', pg_temp.raw(p_camp), 'campaign_code', p_camp, 'salesperson_id', null);
  return clinic_post_invoice(pg_temp.vz(2024, 20), 'x3-dp', hdr, jsonb_build_array(pg_temp.ln(1, 60000)));
end $$;

-- ───────────────────────────── X3: kode milik pemilik lain, item tidak layak, kedaluwarsa, DP, pasang belakangan ─────────────────────────────
do $x3$
#variable_conflict use_column
declare cA int := 2020; cB int := 2021; r text; k text; kb text; nl integer; d uuid;
begin
  perform pg_temp.cust(cA); perform pg_temp.cust(cB); perform pg_temp.g5k(cA, 5); perform pg_temp.g5k(cB, 5);
  k := pg_temp.kode(cA); kb := pg_temp.kode(cB); nl := pg_temp.nlunas(cB);
  r := pg_temp.tpv(2, cB, 6, 'x3-a', 60000, 60000, jsonb_build_array(pg_temp.ln(1, 60000)), k, pg_temp.raw(k));
  perform pg_temp.ok('X301 kode milik pemilik A dipakai pada tagihan pemilik B: ditolak (BUKAN_MILIK) dan tidak ada dokumen', pg_temp.pesan(r, 'LG_VOUCHER_BUKAN_MILIK|bukan milik') and pg_temp.nlunas(cB) = nl, r);
  r := pg_temp.jual_kode('x3-pa', cB, jsonb_build_array(pg_temp.sl2(1, 60000)), 60000, k);
  perform pg_temp.ok('X302 petshop: kode pemilik A pada struk pemilik B: ditolak saat finalisasi (struk tetap draft)', pg_temp.pesan(r, 'LG_VOUCHER_BUKAN_MILIK|bukan milik') and (select count(*) from public.sales where customer_id = pg_temp.cid(cB) and checkout_key = 'k:x3-pa' and payments_finalized_at is not null) = 0, r);
  r := pg_temp.tpv(2, cB, 6, 'x3-b', 100000, 60000, jsonb_build_array(pg_temp.ln(3, 100000)), kb, pg_temp.raw(kb));
  perform pg_temp.ok('X303 item grooming di luar daftar gratis/dihitung? (item 3 = daftar gratis) -> sah untuk item 3 (kontrol)', r = 'ok' or pg_temp.pesan(r, 'LG_VOUCHER'), r);
  -- pemilik baru: tebus pada tagihan produk saja
  perform pg_temp.cust(2022); perform pg_temp.g5k(2022, 5);
  k := pg_temp.kode(2022);
  r := pg_temp.tpv(2, 2022, 6, 'x3-c', 100000, 60000, jsonb_build_array(pg_temp.ln(4, 100000)), k, pg_temp.raw(k));
  perform pg_temp.ok('X304 tagihan hanya jasa non-grooming (konsultasi) dengan kode: ditolak LG_VOUCHER_TANPA_BARIS', pg_temp.pesan(r, 'LG_VOUCHER_TANPA_BARIS'), r);
  -- kedaluwarsa
  perform pg_temp.cust(2023); perform pg_temp.g5k(2023, 5);
  k := pg_temp.kode(2023);
  perform pg_temp.rep(format($r$update public.loyalti_grooming_voucher set berlaku_dari = current_date - 20, berlaku_sampai = current_date - 1 where kode = %L$r$, k));
  r := pg_temp.tpv(2, 2023, 6, 'x3-d', 60000, 60000, jsonb_build_array(pg_temp.ln(1, 60000)), k, pg_temp.raw(k));
  perform pg_temp.ok('X305 kode kedaluwarsa: ditolak', pg_temp.pesan(r, 'LG_VOUCHER_KEDALUWARSA|sudah kedaluwarsa|berakhir'), r);
  -- DP: klinik dengan kode harus langsung lunas
  perform pg_temp.cust(2024); perform pg_temp.g5k(2024, 5);
  k := pg_temp.kode(2024);
  r := pg_temp.try2(format($q$select pg_temp.dpv(%L)$q$, k));
  perform pg_temp.ok('X306 tagihan klinik BELUM LUNAS (DP) membawa kode: ditolak LG_VOUCHER_HARUS_LUNAS', pg_temp.pesan(r, 'LG_VOUCHER_HARUS_LUNAS'), r);
  -- pasang kode belakangan pada dokumen yang sudah ada
  d := (select i.id from public.invoices i join public.visits v on v.id = i.visit_id where v.customer_id = pg_temp.cid(2024) order by i.created_at limit 1);
  r := pg_temp.try2(format($q$update public.invoices set voucher_code = %L, campaign_code = %L where id = %L$q$, pg_temp.raw(k), k, d));
  perform pg_temp.ok('X307 memasang kode loyalti pada dokumen yang SUDAH ada: ditolak', r like 'ERR:%' and (select campaign_code from public.invoices where id = d) is null, r);
end $x3$;

-- ───────────────────────────── X4: B-A (struk petshop dibuat dulu, dibayar belakangan): tiga struk berkode yang sama ─────────────────────────────
do $x4$
#variable_conflict use_column
declare c int := 2030; d uuid[] := '{}'; k int; r text; nok int := 0; kd text; nsyn integer;
begin
  perform pg_temp.cust(c); perform pg_temp.g5pk(c, 5);
  kd := pg_temp.kode(c);
  for k in 1..3 loop d := d || pg_temp.draft('x4-d' || k, 2, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000)), 60000, jsonb_build_object('voucher_code', pg_temp.raw(kd), 'campaign_code', kd)); end loop;
  perform pg_temp.rep(format($q$update public.sales set created_at = created_at - interval '3 hours' where id = any(%L::uuid[])$q$, d));
  for k in 1..3 loop r := pg_temp.fin2(2, d[k]); if r = 'ok' then nok := nok + 1; end if; end loop;
  perform pg_temp.sync(c);
  perform pg_temp.ok('X401 B-A: tiga struk (dibuat lebih dulu) membawa kode yang sama, dibayar berurutan: TEPAT satu lolos; tebus tercatat 1; kartu terpakai (0)', nok = 1 and pg_temp.evs(c, 'tebus') = 1 and pg_temp.kartu(c) = 0 and pg_temp.live(c) = 0, 'lolos=' || nok || ' tebus=' || pg_temp.evs(c, 'tebus') || ' kartu=' || pg_temp.kartu(c));
  -- urutan terbalik: yang terakhir dibayar duluan
  c := 2031; perform pg_temp.cust(c); perform pg_temp.g5pk(c, 5); kd := pg_temp.kode(c); d := '{}'; nok := 0;
  for k in 1..3 loop d := d || pg_temp.draft('x4-e' || k, 2, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000)), 60000, jsonb_build_object('voucher_code', pg_temp.raw(kd), 'campaign_code', kd)); end loop;
  for k in reverse 3..1 loop r := pg_temp.fin2(2, d[k]); if r = 'ok' then nok := nok + 1; end if; end loop;
  perform pg_temp.ok('X402 B-A urutan terbalik: tetap tepat satu lolos', nok = 1 and pg_temp.evs(c, 'tebus') = 1, 'lolos=' || nok);
  -- draft dibuat SEBELUM lima stempel, kode belum ada: struk tanpa kode dengan diskon ketikan (header) ditolak (bukan lewat kode)
  c := 2032; perform pg_temp.cust(c);
  d := array[pg_temp.draft('x4-f1', 2, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000)), 60000)];
  perform pg_temp.g5pk(c, 5);
  r := pg_temp.fin2(2, d[1]);
  perform pg_temp.ok('X403 struk dibuat dulu dengan diskon ketikan 60000 tanpa kode, dibayar setelah 5 stempel: ditolak penjaga diskon lama; kartu tetap 5, voucher tetap 1 (tidak otomatis habis)', r like 'ERR:%' and pg_temp.kartu(c) = 5 and pg_temp.live(c) = 1, r);
end $x4$;

-- ───────────────────────────── X5: B-B (pemilik kunjungan dipindah) ─────────────────────────────
do $x5$
#variable_conflict use_column
declare cA int := 2040; cB int := 2041; r text; k text; i uuid;
begin
  perform pg_temp.cust(cA); perform pg_temp.cust(cB); perform pg_temp.g5k(cA, 5); perform pg_temp.g5k(cB, 2);
  k := pg_temp.kode(cA);
  -- kunjungan milik B dipindah ke A sebelum dibayar, lalu tagihan dibayar dengan kode A: kunjungan sah milik A saat dibayar (keputusan bisnis m-6: kasir menentukan pelanggan) -> tebus sah atas nama A
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001');
  update public.visits set customer_id = pg_temp.cid(cA) where id = pg_temp.vz(cB, 20);
  r := pg_temp.tpv(2, cB, 20, 'x5-a', 60000, 60000, jsonb_build_array(pg_temp.ln(1, 60000)), k, pg_temp.raw(k));
  perform pg_temp.ok('X501 kunjungan dipindah ke A SEBELUM dibayar: tagihan adalah milik A; tebus kode A sah atas nama A (batas yang diterima: kasir menentukan pelanggan, m-6)', r = 'ok' and pg_temp.evs(cA, 'tebus') = 1 and pg_temp.ev(cB, 'tebus') = 0, r);
  -- sesudah tercatat: pemilik tidak dapat dipindah
  r := pg_temp.try2(format($q$update public.visits set customer_id = %L where id = %L$q$, pg_temp.cid(cB), pg_temp.vz(cB, 20)));
  perform pg_temp.ok('X502 pindah pemilik kunjungan yang tagihannya sudah tercatat (penebus): ditolak LG_PEMILIK_TERKUNCI', pg_temp.pesan(r, 'LG_PEMILIK_TERKUNCI'), r);
  -- kasir B memakai kode A pada kunjungan B tanpa memindah: ditolak
  perform pg_temp.cust(2042); perform pg_temp.g5k(2042, 5);
  k := pg_temp.kode(2042);
  r := pg_temp.tpv(2, cB, 21, 'x5-c', 60000, 60000, jsonb_build_array(pg_temp.ln(1, 60000)), k, pg_temp.raw(k));
  perform pg_temp.ok('X503 kode pemilik C pada kunjungan B (tanpa pemindahan): ditolak BUKAN_MILIK', pg_temp.pesan(r, 'LG_VOUCHER_BUKAN_MILIK'), r);
  -- pindah pemilik kunjungan yang belum dibayar menggeser stempel yang BELUM tercatat: pemilik lama disinkron lebih dulu (tidak ada jendela)
  perform pg_temp.cust(2043); perform pg_temp.cust(2044);
  i := pg_temp.pp(2, 2043, 1, 'x5-d', 60000, 0, jsonb_build_array(pg_temp.ln(1, 60000)), true);
  r := pg_temp.try2(format($q$update public.visits set customer_id = %L where id = %L$q$, pg_temp.cid(2044), pg_temp.vz(2043, 1)));
  perform pg_temp.ok('X504 pindah pemilik kunjungan yang tagihannya lunas dan tercatat: ditolak', pg_temp.pesan(r, 'LG_PEMILIK_TERKUNCI'), r);
end $x5$;

-- ───────────────────────────── X6: kombinasi void / refund ─────────────────────────────
do $x6$
#variable_conflict use_column
declare c int := 2050; r text; k text; i uuid; d uuid; ln uuid; v1 uuid; st text := 'fc100000-0000-4000-8000-000000000002'; ow text := 'fc100000-0000-4000-8000-000000000001'; n integer;
begin
  perform pg_temp.cust(c); perform pg_temp.g5k(c, 5);
  k := pg_temp.kode(c);
  r := pg_temp.tebus(2, c, 6, 'x6-t', k);
  d := (select i2.id from public.invoices i2 where i2.campaign_code = k);
  perform pg_temp.ok('X601 dasar: voucher ditebus pada dokumen d', r = 'ok' and d is not null, r);
  -- STAFF mem-void dokumen penebus: boleh (kode bebas); STAFF mem-void dokumen STAMPEL yang menopang voucher ditebus: ditolak
  v1 := (select i2.id from public.invoices i2 join public.visits v on v.id = i2.visit_id where v.customer_id = pg_temp.cid(c) and i2.campaign_code is null order by i2.created_at limit 1);
  perform pg_temp.as_(st);
  r := pg_temp.try2(format($q$update public.invoices set voided_at = now() where id = %L$q$, v1));
  perform pg_temp.ok('X602 STAFF mem-void dokumen stempel yang menopang voucher ditebus: ditolak LG_STEMPEL_PENDUKUNG', pg_temp.pesan(r, 'LG_STEMPEL_PENDUKUNG'), r);
  select ii.id into ln from public.invoice_items ii where ii.invoice_id = v1;
  r := pg_temp.try2(format($q$insert into public.clinic_refund_items(refund_id, invoice_item_id, deskripsi, jenis, qty, amount, restock) values (gen_random_uuid(), %L, 'Refund', 'jasa', 1, 60000, false)$q$, ln));
  perform pg_temp.ok('X603 STAFF me-refund baris stempel itu: ditolak (LG_STEMPEL_PENDUKUNG atau penjaga refund lama)', r like 'ERR:%', r);
  perform pg_temp.as_(ow);
  r := pg_temp.try2(format($q$update public.invoices set voided_at = now() where id = %L$q$, v1));
  perform pg_temp.ok('X604 OWNER boleh; voucher yang sudah ditebus tetap ditebus (gratis sah), stempel gugur tampak sebagai anomali di laporan', r not like 'ERR:%LG_STEMPEL%'
     and ((select (public.loyalti_grooming_laporan(current_date - 400, current_date) -> 'anomali' ->> 'stempel_pendukung_batal')::int) >= 1), r);
  -- void dokumen penebus oleh STAFF: kode bebas; tebus ulang pada dokumen baru sah
  perform pg_temp.as_(st);
  r := pg_temp.try2(format($q$update public.invoices set voided_at = now() where id = %L$q$, d));
  perform pg_temp.ok('X605 STAFF mem-void dokumen penebus: boleh (tidak dibatasi penjaga loyalti)', r not like 'ERR:%LG_STEMPEL%', r);
  -- c2: voucher belum ditebus: void salah satu dokumen stempel (oleh STAFF) membatalkan voucher (stempel gugur) dan kode tidak lagi dapat dipakai
  c := 2051; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5);
  k := pg_temp.kode(c);
  v1 := (select i2.id from public.invoices i2 join public.visits v on v.id = i2.visit_id where v.customer_id = pg_temp.cid(c) order by i2.created_at limit 1);
  r := pg_temp.try2(format($q$update public.invoices set voided_at = now() where id = %L$q$, v1));
  perform pg_temp.ok('X606 void dokumen stempel (voucher belum ditebus) oleh STAFF: boleh', r not like 'ERR:%', r);
  r := pg_temp.tebus(2, c, 6, 'x6-t2', k);
  perform pg_temp.ok('X607 kode pada dokumen sesudahnya ditolak (LG_VOUCHER_STEMPEL_GUGUR)', pg_temp.pesan(r, 'LG_VOUCHER_STEMPEL_GUGUR'), r);
  perform pg_temp.sync(c);
  perform pg_temp.ok('X608 sinkron: voucher dibatalkan, 4 stempel bebas; stempel baru menerbitkan kode PENGGANTI', pg_temp.nvs(c, 'batal') = 1 and pg_temp.bebas(c) = 4);
  r := pg_temp.tpk(2, c, 7, 'x6-new', 60000, 0, jsonb_build_array(pg_temp.ln(1, 60000)));
  perform pg_temp.ok('X609 satu stempel baru (kunjungan lain): kode PENGGANTI terbit dengan kode berbeda dari yang dibatalkan', r = 'ok' and pg_temp.nv(c) = 2 and pg_temp.live(c) = 1 and pg_temp.kode(c, 2) is distinct from k, r);
end $x6$;

-- ───────────────────────────── X7: flag/program mati dengan voucher beredar; X8: rombongan; X9: OWNER; X10: bukti palsu; X11: tampungan ─────────────────────────────
create function pg_temp.ppx(uid int, c int, k int, key text, sub numeric, disc numeric, lines jsonb, camp text, raw text, carrier uuid) returns uuid language plpgsql as $$
declare hdr jsonb;
begin
  perform pg_temp.as_('fc100000-0000-4000-8000-00000000000' || uid);
  hdr := jsonb_build_object('tanggal', current_date::text, 'subtotal', sub, 'discount', disc, 'tax', 0, 'total', sub - disc, 'dp_amount', 0, 'dp_date', null,
     'paid_status', 'Lunas', 'metode_bayar', 'Tunai', 'shift_id', 'fc600000-0000-4000-8000-00000000000' || uid, 'voucher_code', raw, 'salesperson_id', null)
     || case when camp is not null then jsonb_build_object('campaign_code', camp) else '{}'::jsonb end || case when carrier is not null then jsonb_build_object('campaign_carrier_id', carrier) else '{}'::jsonb end;
  return clinic_post_invoice(pg_temp.vz(c, k), key, hdr, lines);
end $$;
do $x7$
#variable_conflict use_column
declare c int := 2060; r text; k text; ne integer; nev integer;
begin
  perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c);
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001'); perform pg_temp.komit();
  update public.promo_release_flags set enabled = false where flag = 'loyalti_grooming';
  nev := (select count(*) from public.loyalti_grooming_event);
  r := pg_temp.tebus(2, c, 6, 'x7-a', k);
  perform pg_temp.ok('X701 flag MATI dengan voucher beredar: tebus ditolak LG_VOUCHER_PROGRAM_MATI (kill switch)', pg_temp.pesan(r, 'LG_VOUCHER_PROGRAM_MATI'), r);
  r := pg_temp.tpk(2, c, 7, 'x7-b', 60000, 0, jsonb_build_array(pg_temp.ln(1, 60000)));
  perform pg_temp.ok('X702 flag MATI: stempel biasa tetap diposting tanpa galat dan tanpa menulis buku besar/voucher', r = 'ok' and (select count(*) from public.loyalti_grooming_event) = nev and pg_temp.nv(c) = 1, r);
  update public.promo_release_flags set enabled = true where flag = 'loyalti_grooming';
  update public.loyalti_grooming_setting set aktif = false;
  r := pg_temp.tebus(2, c, 6, 'x7-c', k);
  perform pg_temp.ok('X703 sakelar bisnis MATI: tebus ditolak LG_VOUCHER_PROGRAM_MATI', pg_temp.pesan(r, 'LG_VOUCHER_PROGRAM_MATI'), r);
  update public.loyalti_grooming_setting set aktif = true;
  r := pg_temp.tebus(2, c, 6, 'x7-d', k);
  perform pg_temp.ok('X704 program hidup lagi: kode yang sama dapat ditebus (hak tidak hilang)', r = 'ok', r);
end $x7$;

do $x8$
#variable_conflict use_column
declare c int := 2070; r text; k text; d1 uuid; r2 text;
begin
  perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c);
  -- rombongan: dua hewan (kunjungan 6 dan 7). Nota pembawa kode memuat baris TERMURAH (item 2, 50000) dengan diskon 50000; nota hewan lain tanpa kode.
  r := pg_temp.try2(format($q$select pg_temp.ppx(2, %s, 6, 'x8-a', 50000, 50000, %L::jsonb, %L, %L, null)$q$, c, jsonb_build_array(pg_temp.ln(2, 50000))::text, k, pg_temp.raw(k)));
  perform pg_temp.ok('X801 rombongan: nota pembawa kode (hewan termurah) 50000 diskon 50000: sah', r = 'ok' and (select nilai_gratis from public.loyalti_grooming_event where customer_id = pg_temp.cid(c) and jenis = 'tebus') = 50000, r);
  d1 := (select i.id from public.invoices i where i.campaign_code = k);
  r2 := pg_temp.try2(format($q$select pg_temp.ppx(2, %s, 7, 'x8-b', 60000, 0, %L::jsonb, null, null, null)$q$, c, jsonb_build_array(pg_temp.ln(1, 60000))::text));
  perform pg_temp.ok('X802 rombongan: nota hewan kedua tanpa kode dan tanpa diskon: sah dan menjadi stempel (kartu 1)', r2 = 'ok' and pg_temp.kartu(c) = 1, r2);
  -- nota pendamping yang menumpang kode pembawa (cara lama pembagian potongan) = tebus kedua: ditolak
  perform pg_temp.cust(2071); perform pg_temp.g5k(2071, 5); k := pg_temp.kode(2071);
  r := pg_temp.try2(format($q$select pg_temp.ppx(2, 2071, 6, 'x8-c', 50000, 25000, %L::jsonb, %L, %L, null)$q$, jsonb_build_array(pg_temp.ln(2, 50000))::text, k, pg_temp.raw(k)));
  d1 := (select i.id from public.invoices i where i.campaign_code = k);
  r2 := pg_temp.try2(format($q$select pg_temp.ppx(2, 2071, 7, 'x8-d', 60000, 30000, %L::jsonb, null, %L, %L)$q$, jsonb_build_array(pg_temp.ln(1, 60000))::text, pg_temp.raw(k), d1));
  perform pg_temp.ok('X803 potongan voucher DIBAGI ke nota pendamping (cara lama): ditolak (voucher loyalti satu dokumen satu baris; pendamping = tebus kedua)', r2 like 'ERR:%', r || ' | ' || r2);
end $x8$;

do $x9$
#variable_conflict use_column
declare c int := 2080; r text; k text;
begin
  perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c);
  r := pg_temp.tpv(1, c, 6, 'x9-a', 160000, 130000, jsonb_build_array(pg_temp.ln(1, 60000), pg_temp.ln(4, 100000)), k, pg_temp.raw(k));
  perform pg_temp.ok('X901 OWNER (izin diskon manual): diskon tambahan 70000 di luar program lolos; tebus tetap tercatat 60000', r = 'ok' and (select nilai_gratis from public.loyalti_grooming_event where customer_id = pg_temp.cid(c) and jenis = 'tebus') = 60000, r);
  perform pg_temp.cust(2081); perform pg_temp.g5k(2081, 5);
  r := pg_temp.tpv(1, 2081, 6, 'x9-b', 60000, 60000, jsonb_build_array(pg_temp.ln(1, 60000)), k, pg_temp.raw(k));
  perform pg_temp.ok('X902 OWNER memakai kode pemilik lain: tetap ditolak (voucher bukan diskon manual)', pg_temp.pesan(r, 'LG_VOUCHER_BUKAN_MILIK|batas pemakaian'), r);
end $x9$;

do $x10$
#variable_conflict use_column
declare c int := 2090; r text; k text; d uuid; ntb integer;
begin
  perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c);
  r := pg_temp.tebus(2, c, 6, 'x10-a', k);
  d := (select i.id from public.invoices i where i.campaign_code = k);
  ntb := (select count(*) from public.loyalti_grooming_event where customer_id = pg_temp.cid(c));
  -- STAFF menulis bukti promo palsu sesudahnya (promo 100%): tidak mengubah klasifikasi/buku besar
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000002');
  r := pg_temp.try2(format($q$insert into public.invoice_promo_lines(invoice_id, item_id, promo_id, promo_name, potongan) values (%L, 'fc400000-0000-4000-8000-000000000001', 'fc700000-0000-4000-8000-000000000001', 'palsu', 60000)$q$, d));
  perform pg_temp.sync(c);
  perform pg_temp.ok('X1001 bukti promo palsu (invoice_promo_lines) ditulis STAFF sesudah tebus: buku besar tidak berubah (event sama, tebus 1)', (select count(*) from public.loyalti_grooming_event where customer_id = pg_temp.cid(c)) = ntb and pg_temp.evs(c, 'tebus') = 1, r);
  -- tampungan: CS KAMO PUSAT tidak dapat menebus kode orang lain
  insert into public.customers(id, name, phone) values ('99516b73-4075-4a08-8a10-2c404fe71cac', 'CS KAMO PUSAT', '081234500001') on conflict (id) do nothing;
  perform pg_temp.cust(2091); perform pg_temp.g5k(2091, 5);
  k := pg_temp.kode(2091);
  insert into public.pets(id, customer_id, name) values (md5('pet-tamp-e2e')::uuid, '99516b73-4075-4a08-8a10-2c404fe71cac', 'Umum') on conflict (id) do nothing;
  insert into public.visits(id, branch_id, customer_id, pet_id) values ('fd570000-0000-4000-8000-0000000fffff', 'fc200000-0000-4000-8000-000000000001', '99516b73-4075-4a08-8a10-2c404fe71cac', md5('pet-tamp-e2e')::uuid) on conflict (id) do nothing;
  insert into public.medical_records(id, visit_id) values ('fd580000-0000-4000-8000-0000000fffff', 'fd570000-0000-4000-8000-0000000fffff') on conflict (id) do nothing;
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000002');
  r := pg_temp.try2(format($q$select clinic_post_invoice('fd570000-0000-4000-8000-0000000fffff', 'x10-tamp', %L::jsonb, %L::jsonb)$q$,
        jsonb_build_object('tanggal', current_date::text, 'subtotal', 60000, 'discount', 60000, 'tax', 0, 'total', 0, 'dp_amount', 0, 'dp_date', null, 'paid_status', 'Lunas', 'metode_bayar', 'Tunai',
          'shift_id', 'fc600000-0000-4000-8000-000000000002', 'voucher_code', pg_temp.raw(k), 'campaign_code', k, 'salesperson_id', null)::text, jsonb_build_array(pg_temp.ln(1, 60000))::text));
  perform pg_temp.ok('X1002 CS KAMO PUSAT (tampungan) memakai kode pemilik lain: ditolak', pg_temp.pesan(r, 'LG_VOUCHER_BUKAN_MILIK'), r);
  r := pg_temp.tpk(2, 2091, 7, 'x10-ok', 60000, 0, jsonb_build_array(pg_temp.ln(1, 60000)));
  perform pg_temp.ok('X1003 kontrol: kode utuh dan dapat ditebus pemilik aslinya', pg_temp.tebus(2, 2091, 8, 'x10-fin', k) = 'ok');
end $x10$;


-- ───────────────────────────── X10b: kode dipasang belakangan oleh peran tanpa RLS; tagihan dibayar belakangan (update paid_status) ─────────────────────────────
do $x10b$
#variable_conflict use_column
declare c int := 2095; r text; k text; d uuid; i uuid; n integer;
begin
  perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c);
  d := (select i2.id from public.invoices i2 join public.visits v on v.id = i2.visit_id where v.customer_id = pg_temp.cid(c) order by i2.created_at limit 1);
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001');
  r := pg_temp.try2(format($q$update public.invoices set voucher_code = %L where id = %L$q$, pg_temp.raw(k), d));
  perform pg_temp.ok('X1004 memasang kode voucher loyalti (voucher_code) pada dokumen yang SUDAH ada (OWNER): ditolak (C05 lama atau penjaga loyalti)', r like 'ERR:%' and (select voucher_code from public.invoices where id = d) is null, r);
  r := pg_temp.try2(format($q$update public.invoices set campaign_code = %L where id = %L$q$, k, d));
  perform pg_temp.ok('X1004b memasang kode kampanye loyalti pada dokumen yang SUDAH ada: ditolak (aturan C05 lama ATAU penjaga loyalti)', r like 'ERR:%' and (select campaign_code from public.invoices where id = d) is null, r);
  -- lapisan kedua: dengan penjaga kode kampanye LAMA dimatikan sementara (c05_invoice_campaign_code), penjaga loyalti sendiri tetap menolak (tidak bergantung pada urutan trigger)
  alter table public.invoices disable trigger c05_invoice_campaign_code;
  r := pg_temp.try2(format($q$update public.invoices set voucher_code = %L, campaign_code = %L where id = %L$q$, pg_temp.raw(k), k, d));
  alter table public.invoices enable trigger c05_invoice_campaign_code;
  perform pg_temp.ok('X1004c penjaga loyalti menolak sendiri (penjaga C05 lama dimatikan): LG_VOUCHER_TIDAK_DIPASANG', pg_temp.pesan(r, 'LG_VOUCHER_TIDAK_DIPASANG') and (select campaign_code from public.invoices where id = d) is null, r);
  -- tagihan klinik dibuat BELUM LUNAS lalu dilunasi (update paid_status): stempel tercatat dan voucher terbit pada komit, tanpa sinkron dari mana pun
  c := 2096; perform pg_temp.cust(c); perform pg_temp.g5k(c, 4);
  i := pg_temp.pp(2, c, 5, 'x1004-bl', 60000, 0, jsonb_build_array(pg_temp.ln(1, 60000)), false);
  perform pg_temp.ok('X1005 tagihan klinik belum lunas: belum ada stempel ke-5, belum ada voucher', pg_temp.nv(c) = 0 and pg_temp.evs(c, 'stempel') = 4);
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001');
  update public.invoices set paid_status = 'Lunas', paid_at = now() where id = i;
  perform pg_temp.komit();
  perform pg_temp.ok('X1006 dilunasi belakangan (update paid_status): stempel ke-5 tercatat dan voucher terbit di dalam transaksi pelunasan', pg_temp.nv(c) = 1 and pg_temp.evs(c, 'stempel') = 5, 'nv=' || pg_temp.nv(c) || ' stempel=' || pg_temp.evs(c, 'stempel'));
end $x10b$;

-- ───────────────────────────── X11: sifat acak (property test) lewat posting NYATA: terbit == ditebus + tersedia, stempel konsisten, tidak ada tebus ganda ─────────────────────────────
create temp table prop_vc(c int primary key, k int not null default 0, ps int not null default 0);
create function pg_temp.inv(c int) returns text language plpgsql as $$
declare n integer; amb integer; v_s integer; v_nb integer; v_red integer; v_av integer; v_pool integer; v_exp integer; cid uuid := pg_temp.cid(c);
begin
  select ambang into amb from public.loyalti_grooming_setting;
  if exists (select 1 from public.loyalti_grooming_voucher lv where lv.customer_id = cid and (select count(*) from public.loyalti_grooming_voucher_stempel s where s.voucher_id = lv.id) <> lv.ambang_stempel - 1) then return 'I1 jumlah ikatan <> ambang-1'; end if;
  if exists (select 1 from public.loyalti_grooming_voucher_stempel s join public.loyalti_grooming_voucher lv on lv.id = s.voucher_id where lv.customer_id = cid and s.aktif group by s.event_id having count(*) > 1) then return 'I2 stempel terikat ganda'; end if;
  if exists (select 1 from public.loyalti_grooming_event t where t.customer_id = cid and t.jenis = 'tebus' and clinic_private.lg_sah(t) group by t.voucher_id having count(*) > 1) then return 'I3 voucher ditebus dua kali (sah)'; end if;
  if exists (select 1 from public.loyalti_grooming_event t where t.customer_id = cid and t.jenis = 'tebus' and t.voucher_id is null) then return 'I4 tebus tanpa voucher'; end if;
  select count(*) into v_s from public.loyalti_grooming_event e where e.customer_id = cid and e.jenis = 'stempel' and clinic_private.lg_sah(e);
  select count(*) into v_nb from public.loyalti_grooming_voucher lv where lv.customer_id = cid and lv.status = 'aktif';
  select count(*) into v_red from public.loyalti_grooming_voucher lv where lv.customer_id = cid and lv.status = 'aktif' and exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t));
  v_av := pg_temp.live(c);
  if v_nb * (amb - 1) > v_s then return format('I5 voucher aktif %s x %s > stempel sah %s', v_nb, amb - 1, v_s); end if;
  if v_nb <> v_red + v_av then return format('I6 terbit %s <> ditebus %s + tersedia %s', v_nb, v_red, v_av); end if;
  v_pool := pg_temp.kartu(c);
  -- I7 (reset setelah tebus, Andri 29 Des 2026): tanpa tebus sah kartu = semua stempel sah; dengan tebus sah, kartu = stempel sah yang DICATAT sesudah tebus terakhir (atau di nota yang sama)
  -- ditambah stempel lebih tua yang masih menopang voucher AKTIF yang belum ditebus. (Model himpunan, bukan simulasi urutan.)
  select count(*) into v_exp from public.loyalti_grooming_event e
   where e.customer_id = cid and e.jenis = 'stempel' and clinic_private.lg_sah(e)
     and (not exists (select 1 from public.loyalti_grooming_event t where t.customer_id = cid and t.jenis = 'tebus' and t.voucher_id is not null and clinic_private.lg_sah(t))
          or e.created_at > (select max(t.created_at) from public.loyalti_grooming_event t where t.customer_id = cid and t.jenis = 'tebus' and t.voucher_id is not null and clinic_private.lg_sah(t))
          or e.dokumen_id = (select t.dokumen_id from public.loyalti_grooming_event t where t.customer_id = cid and t.jenis = 'tebus' and t.voucher_id is not null and clinic_private.lg_sah(t) order by t.created_at desc limit 1)
          or exists (select 1 from public.loyalti_grooming_voucher_stempel s join public.loyalti_grooming_voucher lv on lv.id = s.voucher_id
                      where s.event_id = e.id and s.aktif and not exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t))));
  if v_pool <> v_exp then return format('I7 kartu %s <> model %s (stempel %s, ditebus %s x %s)', v_pool, v_exp, v_s, v_red, amb - 1); end if;
  if v_s / (amb - 1) < v_nb then return 'I8 voucher > floor(stempel/(ambang-1))'; end if;
  return '';
end $$;
do $x11$
#variable_conflict use_column
declare cs int[] := array[2101, 2102, 2103]; c int; op int; i integer; r text; k text; msg text; d uuid; n integer; v uuid; nfail integer := 0; nops integer := 0; bad text := ''; nred integer := 0; nbad_exp integer := 0; oc int; kk text;
begin
  perform setseed(0.31416);
  foreach c in array cs loop perform pg_temp.cust(c); insert into prop_vc(c) values (c); end loop;
  for i in 1..120 loop
    c := cs[1 + floor(random() * 3)::int]; op := floor(random() * 100)::int; nops := nops + 1;
    select k into n from prop_vc where prop_vc.c = c;
    if op < 38 then   -- stempel klinik
      if n < 25 then update prop_vc set k = k + 1 where prop_vc.c = c; r := pg_temp.tpk(2, c, n + 1, 'prop-' || c || '-' || n, 60000, 0, jsonb_build_array(pg_temp.ln(1, 60000))); if r <> 'ok' then bad := bad || ' stempel:' || left(r, 80); end if; end if;
    elsif op < 50 then   -- stempel petshop
      update prop_vc set ps = ps + 1 where prop_vc.c = c;
      r := pg_temp.tsk('propp-' || c || '-' || nops, 2, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000)), 0); if r <> 'ok' then bad := bad || ' petshop:' || left(r, 80); end if;
    elsif op < 72 then   -- tebus kode aktif milik pemilik yang punya voucher tersedia (klinik)
      c := coalesce((select x from unnest(cs) x where pg_temp.live(x) > 0 order by random() limit 1), c);
      select k into n from prop_vc where prop_vc.c = c;
      k := (select lv.kode from public.loyalti_grooming_voucher lv where lv.customer_id = pg_temp.cid(c) and lv.status = 'aktif' and not exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t)) order by lv.diterbitkan_at limit 1);
      if k is not null and n < 25 then update prop_vc set k = k + 1 where prop_vc.c = c; r := pg_temp.tebus(2, c, n + 1, 'propt-' || c || '-' || nops, k); if r <> 'ok' then bad := bad || ' tebus:' || left(r, 90); else nred := nred + 1; end if; end if;
    elsif op < 80 then   -- kode pemilik lain harus ditolak
      oc := cs[1 + floor(random() * 3)::int];
      kk := (select lv.kode from public.loyalti_grooming_voucher lv where lv.customer_id = pg_temp.cid(oc) and lv.status = 'aktif' limit 1);
      if oc <> c and kk is not null and n < 25 then update prop_vc set k = k + 1 where prop_vc.c = c; r := pg_temp.tpv(2, c, n + 1, 'propx-' || c || '-' || nops, 60000, 60000, jsonb_build_array(pg_temp.ln(1, 60000)), kk, pg_temp.raw(kk)); if r = 'ok' then bad := bad || ' BOCOR:' || kk; end if; end if;
    elsif op < 87 then   -- pakai ulang kode yang sudah ditebus harus ditolak
      kk := (select lv.kode from public.loyalti_grooming_voucher lv where lv.customer_id = pg_temp.cid(c) and exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t)) limit 1);
      if kk is not null and n < 25 then update prop_vc set k = k + 1 where prop_vc.c = c; r := pg_temp.tpv(2, c, n + 1, 'propr-' || c || '-' || nops, 60000, 60000, jsonb_build_array(pg_temp.ln(1, 60000)), kk, pg_temp.raw(kk)); if r = 'ok' then bad := bad || ' PAKAI_ULANG:' || kk; end if; end if;
    elsif op < 93 then   -- void dokumen stempel acak (OWNER) yang tidak menopang voucher ditebus
      d := (select i.id from public.invoices i join public.visits v on v.id = i.visit_id join public.loyalti_grooming_event e on e.dokumen_id = i.id and e.jenis = 'stempel'
             where v.customer_id = pg_temp.cid(c) and i.voided_at is null and not exists (select 1 from public.loyalti_grooming_voucher_stempel s join public.loyalti_grooming_event t on t.voucher_id = s.voucher_id and t.jenis = 'tebus' and clinic_private.lg_sah(t) where s.event_id = e.id)
             order by md5(i.id::text || nops::text) limit 1);
      if d is not null then perform pg_temp.as_('fc100000-0000-4000-8000-000000000001'); r := pg_temp.try2(format($q$update public.invoices set voided_at = now() where id = %L$q$, d)); end if;
    else   -- void dokumen penebus (STAFF) membebaskan kode
      d := (select e.dokumen_id from public.loyalti_grooming_event e where e.customer_id = pg_temp.cid(c) and e.jenis = 'tebus' and clinic_private.lg_sah(e) and e.sumber = 'klinik' order by md5(e.id::text || nops::text) limit 1);
      if d is not null then perform pg_temp.as_('fc100000-0000-4000-8000-000000000002'); r := pg_temp.try2(format($q$update public.invoices set voided_at = now() where id = %L$q$, d)); end if;
    end if;
    foreach c in array cs loop
      perform pg_temp.as_('fc100000-0000-4000-8000-000000000001'); perform pg_temp.sync(c);
      msg := pg_temp.inv(c);
      if msg <> '' then nfail := nfail + 1; bad := bad || ' [langkah ' || i || ' pemilik ' || c || ': ' || msg || ']'; end if;
    end loop;
  end loop;
  perform pg_temp.ok('X1101 sifat acak: 120 langkah nyata (stempel klinik/petshop, tebus, kode pemilik lain, pakai ulang, void stempel/penebus): invarian I1-I8 utuh di setiap langkah (0 pelanggaran)', nfail = 0 and bad = '', 'langkah=' || nops || ' tebus_sukses=' || nred || ' ' || left(bad, 400));
  perform pg_temp.ok('X1102 sifat acak: tebus benar-benar terjadi dalam urutan (uji tidak kosong) dan voucher terbit', nred >= 3 and (select count(*) from public.loyalti_grooming_voucher where customer_id = any (select pg_temp.cid(x) from unnest(cs) x)) >= 3, 'tebus=' || nred || ' voucher=' || (select count(*) from public.loyalti_grooming_voucher where customer_id = any (select pg_temp.cid(x) from unnest(cs) x)));
end $x11$;

select case when ok then 'PASS' else 'FAIL' end || E'\t' || name || case when ok then '' else E'\t' || coalesce(info, '') end from pg_temp.res order by n;
rollback;
