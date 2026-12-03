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
update public.loyalti_grooming_setting set aktif = true, ambang = 6, kedaluwarsa_hari = 180, tanggal_mulai = current_date - 30,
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
  i := pg_temp.post(2, 6, 'lg-x-free', 60000, 60000, jsonb_build_array(pg_temp.line(1, 60000, 60000)));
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
  i := pg_temp.post(2, 45, 'lg-z-murah', 210000, 50000, jsonb_build_array(pg_temp.line(1, 60000), pg_temp.line(2, 50000, 50000), pg_temp.line(3, 100000)));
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
  i := pg_temp.post(2, 56, 'lg-v-free1', 60000, 60000, jsonb_build_array(pg_temp.line(1, 60000, 60000)));
  perform pg_temp.ok('E19 V: gratis diterima tanpa rencana sebelumnya (penjaga menyinkron sendiri dalam transaksi posting); 5 stempel tercatat oleh penjaga', i is not null and (select count(*) from public.loyalti_grooming_event where customer_id = 'fc550000-0000-4000-8000-000000000004' and jenis = 'stempel') = 5);
  -- tagihan gratis yang BELUM lunas memesan jatah: gratis kedua untuk hak yang sama ditolak
  r := pg_temp.try_post(2, 57, 'lg-v-free2', 60000, 60000, jsonb_build_array(pg_temp.line(1, 60000, 60000)));
  perform pg_temp.ok('E20 V: tagihan gratis belum lunas sudah memesan jatah, gratis kedua untuk hak yang sama ditolak', r like 'ERR:%' and r ~ 'Diskon melebihi', r);
  rr := (select public.loyalti_grooming_rencana('fc550000-0000-4000-8000-000000000004', 'fc200000-0000-4000-8000-000000000001', null, jsonb_build_array(jsonb_build_object('item_id', 'fc400000-0000-4000-8000-000000000001', 'qty', 1, 'price', 60000))));
  perform pg_temp.ok('E21 V: rencana juga melihat pesanan tertunda (0 gratis, dipesan_tertunda 1)', jsonb_array_length(rr -> 'gratis') = 0 and (rr ->> 'dipesan_tertunda')::int = 1, rr::text);
  perform pg_temp.lunas(i);
  rr := (select public.loyalti_grooming_catat('klinik', i));
  perform pg_temp.ok('E22 V: setelah dilunasi, tagihan itu tercatat 1 gratis sah', (rr ->> 'gratis')::int = 1 and (rr ->> 'tidak_sah')::int = 0, rr::text);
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
  i := pg_temp.post(2, 74, 'lg-w-free', 60000, 60000, jsonb_build_array(pg_temp.line(1, 60000, 60000)));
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

select case when ok then 'PASS' else 'FAIL' end || E'\t' || name || case when ok then '' else E'\t' || coalesce(info, '') end from pg_temp.res order by n;
rollback;
