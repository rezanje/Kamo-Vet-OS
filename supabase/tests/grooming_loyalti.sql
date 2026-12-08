-- Suite Grooming Loyalti (migrasi 20261224100000_grooming_loyalti.sql). Satu transaksi, selalu ROLLBACK. Keluaran: baris "PASS<TAB>nama" / "FAIL<TAB>nama<TAB>info".
-- Dijalankan oleh scripts/test-grooming-loyalti-postgres.py (rantai native tanpa/dengan kandidat). Semua data fiktif.
\set ON_ERROR_STOP on
begin;
set local client_min_messages = warning;
create temp table res(n serial, name text, ok boolean, info text);
create function pg_temp.ok(p_name text, p_ok boolean, p_info text default '') returns void language sql as $$ insert into pg_temp.res(name, ok, info) values (p_name, coalesce(p_ok, false), p_info) $$;
-- jalankan SQL (satu kolom hasil) sebagai akun tertentu; galat -> 'ERR:<sqlstate>:<pesan>'; null uid = anon tanpa jwt
create function pg_temp.q(p_uid uuid, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', case when p_uid is null then '' else json_build_object('sub', p_uid, 'role', 'authenticated')::text end, true);
  perform set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true);
  perform set_config('request.jwt.claim.role', case when p_uid is null then 'anon' else 'authenticated' end, true);
  if p_uid is null then set local role anon; else set local role authenticated; end if;
  begin
    execute p_sql into v;
  exception when others then
    reset role; return 'ERR:' || sqlstate || ':' || sqlerrm;
  end;
  reset role;
  return v;
end $$;
create function pg_temp.j(p_uid uuid, p_sql text) returns jsonb language plpgsql as $$
declare v text := pg_temp.q(p_uid, p_sql);
begin if v like 'ERR:%' then raise exception 'pg_temp.j galat: %', v; end if; return v::jsonb; end $$;
create function pg_temp.err(p_uid uuid, p_sql text, p_pat text) returns boolean language sql as $$ select coalesce(pg_temp.q(p_uid, p_sql) like 'ERR:%' and pg_temp.q(p_uid, p_sql) ~ p_pat, false) $$;
-- galat dari SQL sebagai superuser (fungsi internal)
create function pg_temp.sx(p_sql text) returns text language plpgsql as $$
begin
  begin execute p_sql; exception when others then return 'ERR:' || sqlstate || ':' || sqlerrm; end;
  return null;
end $$;
-- seperti q tetapi TANPA ganti role (fungsi clinic_private tidak dapat dipanggil role authenticated); hanya mengatur identitas JWT (auth.uid())
create function pg_temp.qs(p_uid uuid, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  begin
    execute p_sql into v;
  exception when others then
    return 'ERR:' || sqlstate || ':' || sqlerrm;
  end;
  return coalesce(v, 'ok');
end $$;

-- ═════════════ 0. Fixture ═════════════
set local session_replication_role = replica;
insert into auth.users(id, email) values
 ('a0000000-0000-0000-0000-000000000001', 'owner@t.test'), ('a0000000-0000-0000-0000-000000000002', 'admin@t.test'), ('a0000000-0000-0000-0000-000000000003', 'admu@t.test'),
 ('a0000000-0000-0000-0000-000000000004', 'fin@t.test'), ('a0000000-0000-0000-0000-000000000005', 'staff1@t.test'), ('a0000000-0000-0000-0000-000000000006', 'staff2@t.test'),
 ('a0000000-0000-0000-0000-000000000007', 'doc@t.test'), ('a0000000-0000-0000-0000-000000000008', 'ao@t.test'), ('a0000000-0000-0000-0000-000000000009', 'fin2@t.test'),
 ('a0000000-0000-0000-0000-00000000000a', 'staffcab@t.test') on conflict (id) do nothing;
insert into public.profiles(id, full_name, role, is_active) values
 ('a0000000-0000-0000-0000-000000000001', 'Owner Uji', 'OWNER', true), ('a0000000-0000-0000-0000-000000000002', 'Admin Uji', 'ADMIN', true),
 ('a0000000-0000-0000-0000-000000000003', 'Admin Umum Uji', 'ADMIN_UMUM', true), ('a0000000-0000-0000-0000-000000000004', 'Finance Uji', 'FINANCE', true),
 ('a0000000-0000-0000-0000-000000000005', 'Staff Satu', 'STAFF', true), ('a0000000-0000-0000-0000-000000000006', 'Staff Dua', 'STAFF', true),
 ('a0000000-0000-0000-0000-000000000007', 'Dokter Uji', 'DOCTOR', true), ('a0000000-0000-0000-0000-000000000008', 'Admin Online Uji', 'ADMIN_ONLINE', true),
 ('a0000000-0000-0000-0000-000000000009', 'Finance Nonaktif', 'FINANCE', false), ('a0000000-0000-0000-0000-00000000000a', 'Staff Cabang', 'STAFF', true)
 on conflict (id) do update set role = excluded.role, is_active = excluded.is_active, full_name = excluded.full_name;
insert into public.branches(id, code, name, type, is_active) values
 ('b0000000-0000-0000-0000-000000000001', 'P1', 'Petshop Satu', 'PETSHOP', true), ('b0000000-0000-0000-0000-000000000002', 'P2', 'Petshop Dua', 'PETSHOP', true),
 ('b0000000-0000-0000-0000-000000000004', 'K1', 'Klinik Satu', 'KLINIK', true), ('b0000000-0000-0000-0000-000000000005', 'K2', 'Klinik Dua', 'KLINIK', true) on conflict do nothing;
-- STAFF Satu/Dua: semua cabang tidak otomatis; beri akses K1 dan P1 ke staff1, hanya P1 ke staffcab
insert into public.user_branches(user_id, branch_id) values
 ('a0000000-0000-0000-0000-000000000005', 'b0000000-0000-0000-0000-000000000004'), ('a0000000-0000-0000-0000-000000000005', 'b0000000-0000-0000-0000-000000000001'),
 ('a0000000-0000-0000-0000-00000000000a', 'b0000000-0000-0000-0000-000000000001') on conflict do nothing;
delete from role_settings_private.action_policies where role in ('ADMIN', 'STAFF', 'DOCTOR', 'FINANCE');
insert into role_settings_private.action_policies(role, allowed) values ('ADMIN', array['kasir.diskon_manual']);
insert into public.customers(id, name, phone) values ('99516b73-4075-4a08-8a10-2c404fe71cac', 'CS KAMO PUSAT', '081234500000') on conflict (id) do nothing;
insert into public.pets(id, customer_id, name) values (md5('pet-tamp')::uuid, '99516b73-4075-4a08-8a10-2c404fe71cac', 'Umum') on conflict (id) do nothing;
insert into public.item_categories(id, name) values ('ca000000-0000-0000-0000-000000000001', 'KUCING'), ('ca000000-0000-0000-0000-000000000002', 'ANJING'), ('ca000000-0000-0000-0000-000000000003', 'LAIN') on conflict do nothing;
insert into public.items(id, code, name, item_type, sell_price, category_id, is_active) values
 ('e0000000-0000-0000-0000-000000000001', 'GS-K', 'Grooming Standar Kucing', 'Jasa', 60000, 'ca000000-0000-0000-0000-000000000001', true),
 ('e0000000-0000-0000-0000-000000000002', 'GS-A', 'Grooming Standar Anjing', 'Jasa', 100000, 'ca000000-0000-0000-0000-000000000002', true),
 ('e0000000-0000-0000-0000-000000000003', 'GP-K', 'Grooming Premium Kucing', 'Jasa', 200000, 'ca000000-0000-0000-0000-000000000001', true),
 ('e0000000-0000-0000-0000-000000000004', 'GB-K', 'Grooming Basic Kucing', 'Jasa', 50000, 'ca000000-0000-0000-0000-000000000001', true),
 ('e0000000-0000-0000-0000-000000000005', 'GC-K', 'Grooming Dihitung Tanpa Gratis', 'Jasa', 70000, 'ca000000-0000-0000-0000-000000000001', true),
 ('e0000000-0000-0000-0000-000000000009', 'OB-1', 'Obat Bukan Jasa', 'Persediaan', 10000, 'ca000000-0000-0000-0000-000000000003', true) on conflict do nothing;
insert into public.promos(id, name, promo_type, is_active, discount_type, discount_value, valid_from, valid_until) values
 ('f0000000-0000-0000-0000-000000000001', 'Grooming B1G1', 'diskon_produk', true, 'percent', 50, '2026-12-12', '2026-12-12'),
 ('f0000000-0000-0000-0000-000000000002', 'Grooming 50 persen', 'diskon_produk', true, 'percent', 50, '2026-11-01', '2026-12-31') on conflict do nothing;
insert into public.promo_items(promo_id, item_id) values ('f0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000001') on conflict do nothing;

create function pg_temp.w(p text) returns timestamptz language sql as $$ select (p || ' 10:00:00+07')::timestamptz $$;
create function pg_temp.c(p_n integer) returns uuid language plpgsql as $$
declare v uuid := ('c1000000-0000-0000-0000-' || lpad(p_n::text, 12, '0'))::uuid;
begin
  perform set_config('session_replication_role', 'replica', true);
  insert into public.customers(id, name, phone) values (v, 'Pemilik ' || p_n, '08120000' || lpad(p_n::text, 4, '0')) on conflict (id) do nothing;
  insert into public.pets(id, customer_id, name) values (md5('pet' || p_n)::uuid, v, 'Hewan ' || p_n) on conflict (id) do nothing;
  perform set_config('session_replication_role', 'origin', true);
  return v;
end $$;
-- dokumen klinik. p_lines: [{item,qty,harga,pd,dp,promo}] (pd = promo_discount, dp = diskon_persen, promo = id promo yang tercatat di invoice_promo_lines)
create function pg_temp.dk(p_cust uuid, p_waktu timestamptz, p_lines jsonb, p_status text default 'Lunas', p_branch uuid default 'b0000000-0000-0000-0000-000000000004') returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid(); i uuid := gen_random_uuid(); l jsonb; n integer := 0;
begin
  perform set_config('session_replication_role', 'replica', true);
  insert into public.visits(id, branch_id, customer_id, pet_id, created_at) values (v, p_branch, p_cust, (select id from public.pets where customer_id = p_cust order by id limit 1), p_waktu);
  insert into public.invoices(id, visit_id, subtotal, discount, total, paid_status, paid_at, created_at, invoice_no)
    values (i, v, 0, 0, 0, p_status, case when p_status = 'Lunas' then p_waktu end, p_waktu, 'INV-' || substr(i::text, 1, 8));
  for l in select x.value from jsonb_array_elements(p_lines) x loop
    n := n + 1;
    insert into public.invoice_items(invoice_id, deskripsi, qty, harga, jenis, item_id, promo_discount, diskon_persen, created_at)
      values (i, 'Grooming', coalesce((l ->> 'qty')::integer, 1), (l ->> 'harga')::numeric, 'jasa', (l ->> 'item')::uuid, coalesce((l ->> 'pd')::numeric, 0), coalesce((l ->> 'dp')::numeric, 0), p_waktu + n * interval '1 second');
    if l ? 'promo' then
      insert into public.invoice_promo_lines(invoice_id, item_id, promo_id, promo_name, potongan) values (i, (l ->> 'item')::uuid, (l ->> 'promo')::uuid, 'uji', coalesce((l ->> 'pd')::numeric, 0))
        on conflict do nothing;
    end if;
  end loop;
  perform set_config('session_replication_role', 'origin', true);
  return i;
end $$;
-- dokumen petshop
create function pg_temp.dp(p_cust uuid, p_waktu timestamptz, p_lines jsonb, p_final boolean default true, p_branch uuid default 'b0000000-0000-0000-0000-000000000001') returns uuid language plpgsql as $$
declare s uuid := gen_random_uuid(); l jsonb; n integer := 0;
begin
  perform set_config('session_replication_role', 'replica', true);
  insert into public.sales(id, branch_id, customer_id, pet_id, created_at, payments_finalized_at, total)
    values (s, p_branch, p_cust, (select id from public.pets where customer_id = p_cust order by id limit 1), p_waktu, case when p_final then p_waktu end, 0);
  for l in select x.value from jsonb_array_elements(p_lines) x loop
    n := n + 1;
    insert into public.sale_items(sale_id, nama, item_id, qty, harga, promo_discount, promo_id, source_position, created_at)
      values (s, 'Grooming', (l ->> 'item')::uuid, coalesce((l ->> 'qty')::numeric, 1), (l ->> 'harga')::numeric, coalesce((l ->> 'pd')::numeric, 0), (l ->> 'promo')::uuid, n, p_waktu);
  end loop;
  -- (Voucher berdiri sendiri, 8 Des 2026) header subtotal = jumlah kotor baris, seperti struk nyata (lantai 'tidak ada potongan lain pada baris tebus' membaca subtotal - diskon).
  update public.sales set subtotal = (select coalesce(sum(si.qty * si.harga), 0) from public.sale_items si where si.sale_id = s) where id = s;
  perform set_config('session_replication_role', 'origin', true);
  return s;
end $$;
create function pg_temp.rep(p_sql text) returns void language plpgsql as $$
begin
  perform set_config('session_replication_role', 'replica', true);
  execute p_sql;
  perform set_config('session_replication_role', 'origin', true);
end $$;
-- jalan pintas hitung
create function pg_temp.s(p_cust uuid, p_on date default null) returns integer language sql as $$ select (select stempel from clinic_private.lg_kartu(p_cust, coalesce(p_on, clinic_private.lg_hari_ini()))) $$;
create function pg_temp.ev(p_cust uuid, p_jenis text) returns integer language sql as $$ select count(*)::integer from public.loyalti_grooming_event e where e.customer_id = p_cust and e.jenis = p_jenis $$;
create function pg_temp.evs(p_cust uuid, p_jenis text) returns integer language sql as $$ select count(*)::integer from public.loyalti_grooming_event e where e.customer_id = p_cust and e.jenis = p_jenis and clinic_private.lg_sah(e) $$;
create function pg_temp.sync(p_cust uuid) returns integer language sql as $$ select clinic_private.lg_sinkron(p_cust) $$;
-- tanggal helper: baris klinik standar
create function pg_temp.k1(p_cust uuid, p_tgl text, p_item text default '1', p_harga numeric default 60000) returns uuid language sql as $$
  select pg_temp.dk(p_cust, pg_temp.w(p_tgl), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-00000000000' || p_item, 'harga', p_harga))) $$;


-- tanggal relatif hari ini (voucher bertanggal nyata): dokumen klinik n hari lalu pukul 10:00 WIB
create function pg_temp.kd(p_cust uuid, p_ago integer, p_item text default '1', p_harga numeric default 60000) returns uuid language sql as $$
  select pg_temp.dk(p_cust, ((current_date - p_ago)::text || ' 10:00:00+07')::timestamptz, jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-00000000000' || p_item, 'harga', p_harga))) $$;
create function pg_temp.nvc(p_cust uuid) returns integer language sql as $$ select count(*)::integer from public.loyalti_grooming_voucher lv where lv.customer_id = p_cust $$;
create function pg_temp.kodec(p_cust uuid, p_n integer default 1) returns text language sql as $$
  select x.kode from (select lv.kode, row_number() over (order by lv.diterbitkan_at, lv.id) rn from public.loyalti_grooming_voucher lv where lv.customer_id = p_cust) x where x.rn = p_n $$;
create function pg_temp.lv(p_cust uuid, p_n integer default 1) returns public.loyalti_grooming_voucher language sql as $$
  select lv from (select lv, row_number() over (order by lv.diterbitkan_at, lv.id) rn from public.loyalti_grooming_voucher lv where lv.customer_id = p_cust) x where x.rn = p_n $$;
create function pg_temp.bebas(p_cust uuid) returns integer language sql as $$ select (select bebas from clinic_private.lg_kartu(p_cust, clinic_private.lg_hari_ini())) $$;
-- plant dokumen klinik (replica) yang membawa kode: voucher_code + campaign_code
create function pg_temp.kdv(p_cust uuid, p_ago integer, p_camp text, p_lines jsonb) returns uuid language plpgsql as $$
declare i uuid := pg_temp.dk(p_cust, ((current_date - p_ago)::text || ' 11:00:00+07')::timestamptz, p_lines);
begin
  perform pg_temp.rep(format($r$update public.invoices set campaign_code = %L, voucher_code = (select v.code from public.vouchers v join public.campaign_codes cc on cc.voucher_id = v.id where cc.code = %L) where id = %L$r$, p_camp, p_camp, i));
  return i;
end $$;

-- ═════════════ 1. Sebelum aktif: tidak ada perubahan perilaku ═════════════
do $t1$
#variable_conflict use_column
declare ow uuid := 'a0000000-0000-0000-0000-000000000001'; st uuid := 'a0000000-0000-0000-0000-000000000005'; cA uuid := pg_temp.c(1); i uuid; r jsonb; d0 numeric; d1 numeric; n integer;
begin
  perform pg_temp.ok('A01 tabel baru ada', to_regclass('public.loyalti_grooming_setting') is not null and to_regclass('public.loyalti_grooming_event') is not null and to_regclass('public.loyalti_grooming_audit') is not null
     and to_regclass('public.loyalti_grooming_voucher') is not null and to_regclass('public.loyalti_grooming_voucher_stempel') is not null and to_regclass('clinic_private.lg_izin') is not null);
  perform pg_temp.ok('A02 flag loyalti_grooming ada dan MATI', (select enabled from public.promo_release_flags where flag = 'loyalti_grooming') = false);
  perform pg_temp.ok('A03 pengaturan awal: mati, ambang 6, 180 hari, daftar kosong, masa voucher = masa kartu', (select not aktif and ambang = 6 and kedaluwarsa_hari = 180 and cardinality(item_hitung) = 0 and cardinality(item_gratis) = 0 and cardinality(promo_kecuali) = 0 and periode_kecuali = '[]'::jsonb and voucher_hari is null from public.loyalti_grooming_setting));
  perform pg_temp.ok('A04 tanggal mulai bawaan = hari pasang (hari ini WIB)', (select tanggal_mulai from public.loyalti_grooming_setting) = clinic_private.lg_hari_ini());
  perform pg_temp.ok('A05 flag lain tidak berubah (syarat_hasil, below_hpp, promo_picker ada)', (select count(*) from public.promo_release_flags where flag in ('syarat_hasil', 'below_hpp', 'promo_picker')) = 3);
  perform pg_temp.ok('A05b TIDAK ADA tambalan pada tiga penjaga diskon lama (tanpa lg_ / LOYALTI / LG_BOOKED di definisinya)',
     position('lg_' in pg_get_functiondef('clinic_private.discount_explained_cap(uuid,uuid,text,text,numeric,numeric,jsonb,text)'::regprocedure)) = 0
     and position('LOYALTI' in pg_get_functiondef('clinic_private.discount_explained_cap(uuid,uuid,text,text,numeric,numeric,jsonb,text)'::regprocedure)) = 0
     and position('lg_' in pg_get_functiondef('clinic_private.assert_manual_discount(uuid,uuid,jsonb,jsonb)'::regprocedure)) = 0 and position('LG_BOOKED' in pg_get_functiondef('clinic_private.assert_manual_discount(uuid,uuid,jsonb,jsonb)'::regprocedure)) = 0
     and position('lg_' in pg_get_functiondef('public.guard_sale_manual_discount()'::regprocedure)) = 0 and position('LG_BOOKED' in pg_get_functiondef('public.guard_sale_manual_discount()'::regprocedure)) = 0);
  -- sakelar bisnis hidup tapi flag mati
  update public.loyalti_grooming_setting set aktif = true, nilai_min_stempel = greatest(nilai_min_stempel, 1), item_hitung = array['e0000000-0000-0000-0000-000000000001'::uuid], item_gratis = array['e0000000-0000-0000-0000-000000000001'::uuid], tanggal_mulai = '2026-01-01';
  for n in 1..6 loop i := pg_temp.k1(cA, '2026-11-02'); end loop;
  perform pg_temp.ok('A06 aktif=true tapi flag mati: lg_aktif false', clinic_private.lg_aktif() = false);
  perform pg_temp.ok('A07 flag mati: sinkron tidak menulis (6 dokumen lunas, nol event, nol voucher)', pg_temp.sync(cA) = 0 and (select count(*) from public.loyalti_grooming_event) = 0 and (select count(*) from public.loyalti_grooming_voucher) = 0 and (select count(*) from public.vouchers where code like 'LYLV-%') = 0);
  r := pg_temp.j(st, format($f$select public.loyalti_grooming_catat('klinik', %L)::text$f$, i));
  perform pg_temp.ok('A09 flag mati: catat = {aktif:false} dan tidak menulis', r = '{"aktif": false}'::jsonb and (select count(*) from public.loyalti_grooming_event) = 0, r::text);
  r := pg_temp.j(st, format($f$select public.loyalti_grooming_status(%L)::text$f$, cA));
  perform pg_temp.ok('A10 flag mati: status = {aktif:false}', r = '{"aktif": false}'::jsonb, r::text);
  r := pg_temp.j(st, $f$select public.loyalti_grooming_info()::text$f$);
  perform pg_temp.ok('A10b flag mati: info = {aktif:false}', r = '{"aktif": false}'::jsonb, r::text);
  r := pg_temp.j(st, $f$select public.loyalti_grooming_kode('HEMAT10')::text$f$);
  perform pg_temp.ok('A10c kode biasa (bukan loyalti): {loyalti:false}', r = '{"loyalti": false}'::jsonb, r::text);
  d0 := clinic_private.discount_explained_cap('b0000000-0000-0000-0000-000000000004', cA, null, null, 60000, 0, jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000001', 'qty', 1, 'price', 60000)));
  perform pg_temp.ok('A11 flag mati: batas diskon = batas lama (promo 50% milik item = 30000)', d0 = 30000, d0::text);
  update public.promo_release_flags set enabled = true where flag = 'loyalti_grooming';
  update public.loyalti_grooming_setting set aktif = false;
  perform pg_temp.ok('A12 flag hidup tapi sakelar mati: lg_aktif false dan sinkron tidak menulis', clinic_private.lg_aktif() = false and pg_temp.sync(cA) = 0 and (select count(*) from public.loyalti_grooming_event) = 0 and (select count(*) from public.loyalti_grooming_voucher) = 0);
  update public.loyalti_grooming_setting set aktif = true, nilai_min_stempel = 0;
  perform pg_temp.ok('A12b sakelar hidup tapi minimum per stempel 0: program tidak berlaku (tidak menulis)', clinic_private.lg_aktif() = false and pg_temp.sync(cA) = 0 and (select count(*) from public.loyalti_grooming_voucher) = 0);
  update public.loyalti_grooming_setting set nilai_min_stempel = 1;
  perform pg_temp.ok('A14 flag + sakelar + minimum hidup: lg_aktif true', clinic_private.lg_aktif());
  delete from public.invoices where visit_id in (select id from public.visits where customer_id = cA);
  update public.loyalti_grooming_setting set aktif = false, nilai_min_stempel = 0, item_hitung = '{}', item_gratis = '{}';
end $t1$;

-- ═════════════ 2. Pengaturan lewat RPC (Owner) ═════════════
do $t2$
#variable_conflict use_column
declare ow uuid := 'a0000000-0000-0000-0000-000000000001'; r jsonb; v text;
begin
  update public.loyalti_grooming_setting set item_hitung = '{}', item_gratis = '{}', aktif = false;
  r := pg_temp.j(ow, $f$select public.loyalti_grooming_simpan(jsonb_build_object('aktif', true, 'ambang', 6, 'kedaluwarsa_hari', 180, 'tanggal_mulai', '2026-01-01', 'nilai_min_stempel', 1000,
      'item_hitung', jsonb_build_array('e0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000004', 'e0000000-0000-0000-0000-000000000005'),
      'item_gratis', jsonb_build_array('e0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000004'),
      'promo_kecuali', jsonb_build_array('f0000000-0000-0000-0000-000000000001'),
      'periode_kecuali', jsonb_build_array(jsonb_build_object('dari', '2026-12-12', 'sampai', '2026-12-12', 'catatan', 'Grooming B1G1 12 Des'))), 'kunci-uji-0001')::text$f$);
  perform pg_temp.ok('B01 Owner menyimpan pengaturan lengkap', (r -> 'setting' ->> 'aktif')::boolean and (r ->> 'ulang')::boolean = false and jsonb_array_length(r -> 'setting' -> 'item_hitung') = 4, r::text);
  perform pg_temp.ok('B02 audit tercatat satu baris dengan sebelum/sesudah', (select count(*) from public.loyalti_grooming_audit) = 1 and (select sebelum ->> 'aktif' from public.loyalti_grooming_audit) = 'false' and (select sesudah ->> 'aktif' from public.loyalti_grooming_audit) = 'true');
  r := pg_temp.j(ow, $f$select public.loyalti_grooming_simpan(jsonb_build_object('ambang', 2), 'kunci-uji-0001')::text$f$);
  perform pg_temp.ok('B03 kunci permintaan sama: idempoten (ulang=true, tidak mengubah)', (r ->> 'ulang')::boolean and (select ambang from public.loyalti_grooming_setting) = 6 and (select count(*) from public.loyalti_grooming_audit) = 1, r::text);
  perform pg_temp.ok('B04 ADMIN boleh menyimpan', pg_temp.q('a0000000-0000-0000-0000-000000000002', $f$select public.loyalti_grooming_simpan(jsonb_build_object('catatan_tidak_ada', 1), 'kunci-uji-0002')$f$) like 'ERR:P0001:LG_KUNCI%');
  perform pg_temp.ok('B05 ADMIN_UMUM boleh menyimpan', pg_temp.q('a0000000-0000-0000-0000-000000000003', $f$select (public.loyalti_grooming_simpan(jsonb_build_object('ambang', 6), 'kunci-uji-0003') ->> 'ulang')$f$) = 'false');
  perform pg_temp.ok('B06 STAFF ditolak menyimpan', pg_temp.err('a0000000-0000-0000-0000-000000000005', $f$select public.loyalti_grooming_simpan(jsonb_build_object('ambang', 3), 'kunci-uji-0004')$f$, 'LG_AKSES'));
  perform pg_temp.ok('B07 FINANCE ditolak menyimpan', pg_temp.err('a0000000-0000-0000-0000-000000000004', $f$select public.loyalti_grooming_simpan(jsonb_build_object('ambang', 3), 'kunci-uji-0005')$f$, 'LG_AKSES'));
  perform pg_temp.ok('B08 DOCTOR ditolak menyimpan', pg_temp.err('a0000000-0000-0000-0000-000000000007', $f$select public.loyalti_grooming_simpan(jsonb_build_object('ambang', 3), 'kunci-uji-0006')$f$, 'LG_AKSES'));
  perform pg_temp.ok('B09 ADMIN_ONLINE ditolak total', pg_temp.q('a0000000-0000-0000-0000-000000000008', $f$select public.loyalti_grooming_simpan(jsonb_build_object('ambang', 3), 'kunci-uji-0007')$f$) like 'ERR:%');
  perform pg_temp.ok('B10 anon tidak punya hak eksekusi', pg_temp.q(null, $f$select public.loyalti_grooming_simpan(jsonb_build_object('ambang', 3), 'kunci-uji-0008')$f$) like 'ERR:42501%');
  perform pg_temp.ok('B11 ambang 1 ditolak', pg_temp.err(ow, $f$select public.loyalti_grooming_simpan(jsonb_build_object('ambang', 1), 'kunci-uji-0009')$f$, 'LG_AMBANG'));
  perform pg_temp.ok('B12 ambang 101 ditolak', pg_temp.err(ow, $f$select public.loyalti_grooming_simpan(jsonb_build_object('ambang', 101), 'kunci-uji-0010')$f$, 'LG_AMBANG'));
  perform pg_temp.ok('B13 hari kartu 10 ditolak', pg_temp.err(ow, $f$select public.loyalti_grooming_simpan(jsonb_build_object('kedaluwarsa_hari', 10), 'kunci-uji-0011')$f$, 'LG_HARI'));
  perform pg_temp.ok('B14 item bukan Jasa ditolak', pg_temp.err(ow, $f$select public.loyalti_grooming_simpan(jsonb_build_object('item_hitung', jsonb_build_array('e0000000-0000-0000-0000-000000000009'), 'item_gratis', jsonb_build_array()), 'kunci-uji-0012')$f$, 'LG_ITEM'));
  perform pg_temp.ok('B15 item tidak ada ditolak', pg_temp.err(ow, $f$select public.loyalti_grooming_simpan(jsonb_build_object('item_hitung', jsonb_build_array('e0000000-0000-0000-0000-0000000000ff'), 'item_gratis', jsonb_build_array()), 'kunci-uji-0013')$f$, 'LG_ITEM'));
  perform pg_temp.ok('B16 item gratis di luar item dihitung ditolak', pg_temp.err(ow, $f$select public.loyalti_grooming_simpan(jsonb_build_object('item_hitung', jsonb_build_array('e0000000-0000-0000-0000-000000000001'), 'item_gratis', jsonb_build_array('e0000000-0000-0000-0000-000000000002')), 'kunci-uji-0014')$f$, 'LG_ITEM'));
  perform pg_temp.ok('B17 promo tidak ada ditolak', pg_temp.err(ow, $f$select public.loyalti_grooming_simpan(jsonb_build_object('promo_kecuali', jsonb_build_array('f0000000-0000-0000-0000-0000000000ff')), 'kunci-uji-0015')$f$, 'LG_PROMO'));
  perform pg_temp.ok('B18 periode terbalik ditolak', pg_temp.err(ow, $f$select public.loyalti_grooming_simpan(jsonb_build_object('periode_kecuali', jsonb_build_array(jsonb_build_object('dari', '2026-12-12', 'sampai', '2026-12-01'))), 'kunci-uji-0016')$f$, 'LG_PERIODE'));
  perform pg_temp.ok('B19 tanggal mulai di masa depan ditolak', pg_temp.err(ow, $f$select public.loyalti_grooming_simpan(jsonb_build_object('tanggal_mulai', '2099-01-01'), 'kunci-uji-0017')$f$, 'LG_MULAI'));
  perform pg_temp.ok('B20 kolom tak dikenal ditolak', pg_temp.err(ow, $f$select public.loyalti_grooming_simpan(jsonb_build_object('updated_by', 'x'), 'kunci-uji-0018')$f$, 'LG_KUNCI'));
  perform pg_temp.ok('B21 kunci permintaan pendek ditolak', pg_temp.err(ow, $f$select public.loyalti_grooming_simpan(jsonb_build_object('ambang', 6), 'x')$f$, 'LG_KUNCI'));
  perform pg_temp.ok('B22 penolakan tidak mengubah pengaturan maupun audit', (select ambang from public.loyalti_grooming_setting) = 6 and (select count(*) from public.loyalti_grooming_audit) = 2);
  r := pg_temp.j(ow, $f$select public.loyalti_grooming_baca_setting()::text$f$);
  perform pg_temp.ok('B23 baca_setting: berlaku=true, daftar item bernama, kandidat hanya Jasa kategori grooming', (r ->> 'berlaku')::boolean and jsonb_array_length(r -> 'item_hitung') = 4
      and exists (select 1 from jsonb_array_elements(r -> 'kandidat_item') x where x ->> 'kode' = 'GS-K') and not exists (select 1 from jsonb_array_elements(r -> 'kandidat_item') x where x ->> 'kode' = 'OB-1'), left(r::text, 200));
  perform pg_temp.ok('B24 baca_setting: kandidat promo memuat B1G1', exists (select 1 from jsonb_array_elements(r -> 'kandidat_promo') x where x ->> 'nama' = 'Grooming B1G1'));
  perform pg_temp.ok('B25 STAFF tidak boleh baca pengaturan', pg_temp.err('a0000000-0000-0000-0000-000000000005', $f$select public.loyalti_grooming_baca_setting()$f$, 'LG_AKSES'));
  perform pg_temp.ok('B26 audit tidak dapat diubah', pg_temp.sx($f$update public.loyalti_grooming_audit set aksi = 'x'$f$) like 'ERR:42501:LG_JEJAK%');
  perform pg_temp.ok('B27 audit tidak dapat dihapus', pg_temp.sx($f$delete from public.loyalti_grooming_audit$f$) like 'ERR:42501:LG_JEJAK%');
  perform pg_temp.ok('B28 klien tidak punya hak langsung atas tabel (select/insert/update/delete)',
     pg_temp.q('a0000000-0000-0000-0000-000000000001', 'select count(*)::text from public.loyalti_grooming_setting') like 'ERR:42501%'
     and pg_temp.q('a0000000-0000-0000-0000-000000000001', 'select count(*)::text from public.loyalti_grooming_event') like 'ERR:42501%'
     and pg_temp.q('a0000000-0000-0000-0000-000000000001', $f$insert into public.loyalti_grooming_setting(id) values (2)$f$) like 'ERR:42501%'
     and pg_temp.q('a0000000-0000-0000-0000-000000000001', $f$update public.loyalti_grooming_setting set aktif = false$f$) like 'ERR:42501%'
     and pg_temp.q('a0000000-0000-0000-0000-000000000001', 'select count(*)::text from public.loyalti_grooming_audit') like 'ERR:42501%');
  perform pg_temp.ok('B29 fungsi internal tidak bisa dipanggil klien', pg_temp.q('a0000000-0000-0000-0000-000000000001', $f$select clinic_private.lg_sinkron('c1000000-0000-0000-0000-000000000001')::text$f$) like 'ERR:42501%'
     and pg_temp.q('a0000000-0000-0000-0000-000000000001', $f$select clinic_private.lg_terbit('c1000000-0000-0000-0000-000000000001')::text$f$) like 'ERR:42501%'
     and pg_temp.q('a0000000-0000-0000-0000-000000000001', $f$select clinic_private.lg_izin_pasang()::text$f$) like 'ERR:42501%');
  perform pg_temp.ok('B30 hanya satu baris pengaturan (id=1)', pg_temp.sx($f$insert into public.loyalti_grooming_setting(id) values (2)$f$) like 'ERR:%');
  -- masa berlaku voucher (keputusan 3: bawaan sampai akhir masa kartu; angka menimpa)
  r := pg_temp.j(ow, $f$select public.loyalti_grooming_simpan(jsonb_build_object('voucher_hari', 30), 'kunci-uji-0030')::text$f$);
  perform pg_temp.ok('B31 voucher_hari=30 disimpan', (r -> 'setting' ->> 'voucher_hari')::int = 30 and (select voucher_hari from public.loyalti_grooming_setting) = 30, r::text);
  perform pg_temp.ok('B32 voucher_hari 0 ditolak', pg_temp.err(ow, $f$select public.loyalti_grooming_simpan(jsonb_build_object('voucher_hari', 0), 'kunci-uji-0031')$f$, 'LG_VOUCHER_HARI'));
  perform pg_temp.ok('B33 voucher_hari 4000 ditolak', pg_temp.err(ow, $f$select public.loyalti_grooming_simpan(jsonb_build_object('voucher_hari', 4000), 'kunci-uji-0032')$f$, 'LG_VOUCHER_HARI'));
  r := pg_temp.j(ow, $f$select public.loyalti_grooming_simpan(jsonb_build_object('voucher_hari', null), 'kunci-uji-0033')::text$f$);
  perform pg_temp.ok('B34 voucher_hari null mengembalikan ke masa kartu', (select voucher_hari from public.loyalti_grooming_setting) is null, r::text);
  perform pg_temp.ok('B35 baca_setting memuat voucher_hari', (pg_temp.j(ow, $f$select public.loyalti_grooming_baca_setting()::text$f$) ? 'voucher_hari'));
  update public.loyalti_grooming_setting set nilai_min_stempel = 1;
end $t2$;


-- ═════════════ 3. Stempel dan penerbitan voucher (N-1 stempel bebas -> satu voucher) ═════════════
do $t3$
#variable_conflict use_column
declare cA uuid := pg_temp.c(10); cB uuid := pg_temp.c(11); i uuid; n integer; lv public.loyalti_grooming_voucher; lv2 public.loyalti_grooming_voucher; v public.vouchers; cc public.campaign_codes; r jsonb; ne integer;
begin
  for n in 1..4 loop i := pg_temp.kd(cA, 20 - n); end loop;
  perform pg_temp.sync(cA);
  perform pg_temp.ok('C01 4 stempel: belum ada voucher, bebas 4', pg_temp.s(cA) = 4 and pg_temp.nvc(cA) = 0 and pg_temp.bebas(cA) = 4 and pg_temp.ev(cA, 'stempel') = 4);
  i := pg_temp.kd(cA, 15); perform pg_temp.sync(cA);
  perform pg_temp.ok('C02 stempel ke-5 (ambang 6 - 1): TEPAT satu voucher terbit, semua stempel terikat (bebas 0)', pg_temp.s(cA) = 5 and pg_temp.nvc(cA) = 1 and pg_temp.bebas(cA) = 0, 's=' || pg_temp.s(cA) || ' nv=' || pg_temp.nvc(cA));
  lv := pg_temp.lv(cA);
  select * into v from public.vouchers where id = lv.voucher_id; select * into cc from public.campaign_codes where id = lv.campaign_code_id;
  perform pg_temp.ok('C03 kode LYL-XXXX-XXXX (alfabet tanpa 0/O/1/I); kode voucher mentah LYLV-... berbeda dan tidak sama dengan kode kampanye', lv.kode ~ '^LYL-[A-Z2-9]{4}-[A-Z2-9]{4}$' and lv.kode !~ '[01OI]' and v.code ~ '^LYLV-[A-Z2-9]{12}$' and v.code <> lv.kode, lv.kode || ' ' || v.code);
  perform pg_temp.ok('C04 baris voucher: nominal, milik pemilik, aktif, tanpa plafon/minimum, boleh gabung promo, mulai hari ini, nilai = 2 x harga termahal daftar gratis (200000)',
     v.tipe = 'nominal' and v.customer_id = cA and v.is_active and v.max_potongan is null and v.min_belanja = 0 and v.boleh_gabung_promo and v.valid_from = clinic_private.lg_hari_ini() and v.nilai = 200000 and lv.nilai = 200000, to_jsonb(v)::text);
  perform pg_temp.ok('C05 berlaku sampai akhir masa kartu: stempel pertama (19 hari lalu) + 180 hari', lv.berlaku_sampai = current_date - 19 + 180 and v.valid_until = lv.berlaku_sampai and lv.berlaku_dari = clinic_private.lg_hari_ini(), lv.berlaku_sampai::text);
  perform pg_temp.ok('C06 kode kampanye: terikat ke voucher itu, sekali pakai (max_uses=1), aktif', cc.voucher_id = v.id and cc.max_uses = 1 and cc.is_active and cc.code = lv.kode);
  perform pg_temp.ok('C07 lima stempel TERTUA terikat (aktif) pada voucher itu', (select count(*) from public.loyalti_grooming_voucher_stempel s where s.voucher_id = lv.id and s.aktif) = 5);
  ne := (select count(*) from public.loyalti_grooming_event where customer_id = cA);
  perform pg_temp.ok('C08 sinkron berulang idempoten: tidak ada voucher/event baru', pg_temp.sync(cA) = 0 and pg_temp.nvc(cA) = 1 and (select count(*) from public.loyalti_grooming_event where customer_id = cA) = ne and (select count(*) from public.vouchers where customer_id = cA) = 1);
  i := pg_temp.kd(cA, 14); perform pg_temp.sync(cA);
  perform pg_temp.ok('C09 stempel ke-6 tanpa tebus: bebas 1, tidak ada voucher baru', pg_temp.s(cA) = 6 and pg_temp.bebas(cA) = 1 and pg_temp.nvc(cA) = 1);
  for n in 1..3 loop i := pg_temp.kd(cA, 14 - n); end loop; perform pg_temp.sync(cA);
  perform pg_temp.ok('C10 9 stempel: bebas 4, masih satu voucher', pg_temp.s(cA) = 9 and pg_temp.bebas(cA) = 4 and pg_temp.nvc(cA) = 1);
  i := pg_temp.kd(cA, 10); perform pg_temp.sync(cA);
  lv2 := pg_temp.lv(cA, 2);
  perform pg_temp.ok('C11 stempel ke-10: voucher kedua (voucher <= floor(stempel/(ambang-1)) = 2), kode berbeda', pg_temp.nvc(cA) = 2 and lv2.kode is distinct from lv.kode and pg_temp.bebas(cA) = 0, pg_temp.nvc(cA)::text);
  perform pg_temp.ok('C12 sepuluh stempel terikat tepat sekali (satu stempel hanya pada satu voucher aktif)', (select count(*) from public.loyalti_grooming_voucher_stempel where aktif) >= 10 and (select count(distinct event_id) from public.loyalti_grooming_voucher_stempel s join public.loyalti_grooming_voucher v2 on v2.id = s.voucher_id where v2.customer_id = cA and s.aktif) = 10
      and (select count(*) from public.loyalti_grooming_voucher_stempel s join public.loyalti_grooming_voucher v2 on v2.id = s.voucher_id where v2.customer_id = cA and s.aktif) = 10);
  perform pg_temp.ok('C13 kunci penerbitan berbeda per voucher', lv.kunci is distinct from lv2.kunci and lv.kunci like 'terbit:%');
  r := pg_temp.j('a0000000-0000-0000-0000-000000000005', format($f$select public.loyalti_grooming_status(%L)::text$f$, cA));
  perform pg_temp.ok('C14 status (STAFF): dua kode aktif ditampilkan untuk diketik kasir, stempel 10, berhak', jsonb_array_length(r -> 'voucher') = 2 and (r -> 'voucher' -> 0 ->> 'kode') = lv.kode and (r ->> 'stempel')::int = 10 and (r ->> 'berhak')::boolean and (r ->> 'menuju_voucher')::int = 5, r::text);
  r := pg_temp.j('a0000000-0000-0000-0000-000000000005', format($f$select public.loyalti_grooming_status(%L)::text$f$, cB));
  perform pg_temp.ok('C15 pemilik lain tidak terpengaruh (0 voucher, 0 stempel)', jsonb_array_length(r -> 'voucher') = 0 and (r ->> 'stempel')::int = 0 and pg_temp.nvc(cB) = 0, r::text);
  r := pg_temp.j('a0000000-0000-0000-0000-000000000005', format($f$select public.loyalti_grooming_kode(%L)::text$f$, lv.kode));
  perform pg_temp.ok('C16 kode info: loyalti=true, milik pemilik, nilai, item gratis, belum ditebus', (r ->> 'loyalti')::boolean and (r ->> 'customer_id')::uuid = cA and (r ->> 'nilai')::numeric = 200000 and not (r ->> 'ditebus')::boolean and jsonb_array_length(r -> 'item_gratis') = 3 and (r ->> 'voucher_code') like 'LYLV-%', r::text);
  r := pg_temp.j('a0000000-0000-0000-0000-000000000005', format($f$select public.loyalti_grooming_kode(%L)::text$f$, lower(lv.kode)));
  perform pg_temp.ok('C17 kode info tidak peka huruf besar/kecil; kode voucher mentah juga dikenali', (r ->> 'loyalti')::boolean and (pg_temp.j('a0000000-0000-0000-0000-000000000005', format($f$select public.loyalti_grooming_kode(%L)::text$f$, (select v3.code from public.vouchers v3 where v3.id = lv.voucher_id))) ->> 'loyalti')::boolean);
  perform pg_temp.ok('C18 event stempel mencatat cabang, hewan, item, tanggal WIB', exists (select 1 from public.loyalti_grooming_event e where e.customer_id = cA and e.branch_id = 'b0000000-0000-0000-0000-000000000004' and e.pet_id = md5('pet10')::uuid
      and e.item_id = 'e0000000-0000-0000-0000-000000000001' and e.sumber = 'klinik' and e.jenis = 'stempel'));
  perform pg_temp.ok('C19 isi event tidak dapat diubah; tidak dapat dihapus', pg_temp.sx($f$update public.loyalti_grooming_event set jenis = 'abaikan', alasan = 'x' where customer_id = 'c1000000-0000-0000-0000-000000000010'$f$) like 'ERR:42501:LG_JEJAK%'
      and pg_temp.sx($f$delete from public.loyalti_grooming_event where customer_id = 'c1000000-0000-0000-0000-000000000010'$f$) like 'ERR:42501:LG_JEJAK%tidak dapat dihapus%');
  perform pg_temp.ok('C20 voucher loyalti: isi tidak dapat diubah, tidak dapat dihapus, tidak dapat dipulihkan dari batal; ikatan stempel tidak dapat dihapus',
      pg_temp.sx(format($f$update public.loyalti_grooming_voucher set nilai = 1 where id = %L$f$, lv.id)) like 'ERR:42501:LG_JEJAK%'
      and pg_temp.sx(format($f$delete from public.loyalti_grooming_voucher where id = %L$f$, lv.id)) like 'ERR:42501:LG_JEJAK%'
      and pg_temp.sx(format($f$delete from public.loyalti_grooming_voucher_stempel where voucher_id = %L$f$, lv.id)) like 'ERR:42501:LG_JEJAK%'
      and pg_temp.sx(format($f$update public.loyalti_grooming_voucher_stempel set event_id = gen_random_uuid() where voucher_id = %L$f$, lv.id)) like 'ERR:%');
  perform pg_temp.ok('C21 satu stempel tidak dapat terikat pada dua voucher aktif (indeks unik)', pg_temp.sx(format($f$insert into public.loyalti_grooming_voucher_stempel(voucher_id, event_id) select %L, event_id from public.loyalti_grooming_voucher_stempel where voucher_id = %L limit 1$f$, lv2.id, lv.id)) like 'ERR:23505%');
  perform pg_temp.ok('C22 satu voucher tidak dapat ditebus dua kali oleh dokumen yang sama (indeks unik) dan tebus tanpa voucher ditolak untuk sumber non-impor',
      pg_temp.sx(format($f$insert into public.loyalti_grooming_event(customer_id, sumber, dokumen_id, baris_id, unit_ke, tanggal, waktu, jenis, nilai_gratis) values (%L, 'klinik', gen_random_uuid(), gen_random_uuid(), 1, current_date, now(), 'tebus', 1)$f$, cA)) like 'ERR:23514%');
end $t3$;

-- ambang dapat diatur (voucher pada ambang-1 stempel)
do $t3b$
#variable_conflict use_column
declare c1 uuid := pg_temp.c(12); c2 uuid := pg_temp.c(13); i uuid; n integer;
begin
  update public.loyalti_grooming_setting set ambang = 3;
  for n in 1..2 loop i := pg_temp.kd(c1, 30 - n); end loop; perform pg_temp.sync(c1);
  perform pg_temp.ok('C30 ambang 3: dua stempel -> satu voucher', pg_temp.nvc(c1) = 1 and (select ambang_stempel from public.loyalti_grooming_voucher where customer_id = c1) = 3);
  update public.loyalti_grooming_setting set ambang = 2;
  i := pg_temp.kd(c2, 30); perform pg_temp.sync(c2);
  perform pg_temp.ok('C31 ambang 2: satu stempel -> satu voucher', pg_temp.nvc(c2) = 1);
  update public.loyalti_grooming_setting set ambang = 6;
  perform pg_temp.ok('C32 mengubah ambang tidak mengubah voucher yang sudah terbit', (select count(*) from public.loyalti_grooming_voucher where customer_id in (c1, c2)) = 2);
end $t3b$;

-- tanpa item gratis berharga: tidak ada voucher (stempel tetap dihitung)
do $t3c$
#variable_conflict use_column
declare c1 uuid := pg_temp.c(14); i uuid; n integer; g uuid[];
begin
  select item_gratis into g from public.loyalti_grooming_setting;
  update public.loyalti_grooming_setting set item_gratis = '{}';
  for n in 1..5 loop i := pg_temp.kd(c1, 30 - n); end loop; perform pg_temp.sync(c1);
  perform pg_temp.ok('C33 daftar item gratis kosong: stempel dihitung (5) tetapi tidak ada voucher', pg_temp.s(c1) = 5 and pg_temp.nvc(c1) = 0);
  update public.loyalti_grooming_setting set item_gratis = g;
  perform pg_temp.sync(c1);
  perform pg_temp.ok('C34 daftar gratis diisi kemudian: voucher terbit pada sinkron berikut (hak tidak hilang)', pg_temp.nvc(c1) = 1);
end $t3c$;


-- ═════════════ 4. Tebus: penggolong, pemeriksaan, jumlah (dipanggil langsung; komit sungguhan ada di suite e2e) ═════════════
create function pg_temp.dkv(p_cust uuid, p_ago integer, p_camp text, p_lines jsonb, p_sub numeric, p_disc numeric) returns uuid language plpgsql as $$
declare i uuid := pg_temp.kdv(p_cust, p_ago, p_camp, p_lines);
begin perform pg_temp.rep(format($r$update public.invoices set subtotal = %s, discount = %s, total = %s - %s where id = %L$r$, p_sub, p_disc, p_sub, p_disc, i)); return i; end $$;
-- proses dokumen strict sebagai STAFF (peran tanpa izin diskon manual); kembalikan 'ok' atau galat
create function pg_temp.strict(p_doc uuid, p_cust uuid, p_uid text default 'a0000000-0000-0000-0000-000000000005') returns text language plpgsql as $$
declare v_w timestamptz; v_b uuid; v_p uuid;
begin
  select coalesce(i.paid_at, i.created_at), v.branch_id, v.pet_id into v_w, v_b, v_p from public.invoices i join public.visits v on v.id = i.visit_id where i.id = p_doc;
  return pg_temp.qs(p_uid::uuid, format($f$select clinic_private.lg_proses_dok('klinik', %L, %L, %L, %L, %L, true)::text$f$, p_doc, p_cust, v_b, v_p, v_w));
end $$;
create function pg_temp.ln1(p_item text, p_harga numeric, p_qty integer default 1, p_pd numeric default 0) returns jsonb language sql as $$
  select jsonb_build_object('item', 'e0000000-0000-0000-0000-00000000000' || p_item, 'harga', p_harga, 'qty', p_qty, 'pd', p_pd) $$;

do $t4$
#variable_conflict use_column
declare cA uuid := pg_temp.c(20); cB uuid := pg_temp.c(21); i uuid; n integer; lv public.loyalti_grooming_voucher; k text; r text; d uuid; e record; nt integer;
begin
  update public.loyalti_grooming_setting set ambang = 6, voucher_hari = null;
  for n in 1..5 loop i := pg_temp.kd(cA, 40 - n); end loop; perform pg_temp.sync(cA);
  lv := pg_temp.lv(cA); k := lv.kode;
  -- D01 jalan mulus: grooming 60000 (item 1), diskon nota 60000
  d := pg_temp.dkv(cA, 0, k, jsonb_build_array(pg_temp.ln1('1', 60000)), 60000, 60000);
  r := pg_temp.strict(d, cA);
  perform pg_temp.ok('D01 tebus sah: dokumen diproses', r not like 'ERR:%', r);
  select * into e from public.loyalti_grooming_event where dokumen_id = d and jenis = 'tebus';
  perform pg_temp.ok('D02 satu peristiwa tebus: voucher itu, nilai_gratis 60000 (min(200000, harga bersih)), baris itu bukan stempel', e.voucher_id = lv.id and e.nilai_gratis = 60000 and (select count(*) from public.loyalti_grooming_event where dokumen_id = d) = 1, to_jsonb(e)::text);
  perform pg_temp.ok('D03 tebus mengonsumsi lima stempel pendukung: kartu 0', pg_temp.s(cA) = 0 and pg_temp.bebas(cA) = 0 and pg_temp.nvc(cA) = 1, pg_temp.s(cA)::text);
  perform pg_temp.ok('D04 kode info: ditebus=true', (pg_temp.j('a0000000-0000-0000-0000-000000000005', format($f$select public.loyalti_grooming_kode(%L)::text$f$, k)) ->> 'ditebus')::boolean);
  -- D05 pakai ulang pada dokumen lain ditolak
  d := pg_temp.dkv(cA, 0, k, jsonb_build_array(pg_temp.ln1('1', 60000)), 60000, 60000);
  r := pg_temp.strict(d, cA);
  perform pg_temp.ok('D05 pakai ulang kode pada dokumen kedua ditolak (LG_VOUCHER_SUDAH_DIPAKAI)', r like 'ERR:%LG_VOUCHER_SUDAH_DIPAKAI%', r);
  -- D06 dokumen yang sama diproses ulang (idempoten): tidak galat, tidak menambah
  nt := (select count(*) from public.loyalti_grooming_event where jenis = 'tebus' and voucher_id = lv.id);
  d := (select e2.dokumen_id from public.loyalti_grooming_event e2 where e2.voucher_id = lv.id and e2.jenis = 'tebus');
  r := pg_temp.strict(d, cA);
  perform pg_temp.ok('D06 proses ulang dokumen penebus yang sama: idempoten', r not like 'ERR:%' and (select count(*) from public.loyalti_grooming_event where jenis = 'tebus' and voucher_id = lv.id) = nt, r);
end $t4$;

-- pemilihan baris: SATU unit layak TERMURAH (harga bersih), unit lain tetap stempel
do $t4b$
#variable_conflict use_column
declare cA uuid := pg_temp.c(22); i uuid; n integer; lv public.loyalti_grooming_voucher; k text; r text; d uuid; e record;
begin
  for n in 1..5 loop i := pg_temp.kd(cA, 60 - n); end loop; perform pg_temp.sync(cA);
  lv := pg_temp.lv(cA); k := lv.kode;
  -- tiga hewan: item 2 (100000), item 4 (50000), item 1 (60000); diskon nota = 50000 (baris termurah)
  d := pg_temp.dkv(cA, 0, k, jsonb_build_array(pg_temp.ln1('2', 100000), pg_temp.ln1('4', 50000), pg_temp.ln1('1', 60000)), 210000, 50000);
  r := pg_temp.strict(d, cA);
  select * into e from public.loyalti_grooming_event where dokumen_id = d and jenis = 'tebus';
  perform pg_temp.ok('D10 tiga baris grooming: yang digratiskan = baris TERMURAH (item 4, 50000); dua lainnya stempel', r not like 'ERR:%' and e.item_id = 'e0000000-0000-0000-0000-000000000004' and e.nilai_gratis = 50000
     and (select count(*) from public.loyalti_grooming_event where dokumen_id = d and jenis = 'stempel') = 2, r || ' ' || coalesce(e.item_id::text, '-'));
  -- qty 2: satu unit ditebus, satu unit stempel
  k := null;
  perform pg_temp.sync(cA);
  for n in 1..5 loop i := pg_temp.kd(pg_temp.c(23), 60 - n); end loop; perform pg_temp.sync(pg_temp.c(23));
  lv := pg_temp.lv(pg_temp.c(23)); k := lv.kode;
  d := pg_temp.dkv(pg_temp.c(23), 0, k, jsonb_build_array(pg_temp.ln1('4', 50000, 2)), 100000, 50000);
  r := pg_temp.strict(d, pg_temp.c(23));
  perform pg_temp.ok('D11 baris qty 2: SATU unit ditebus (unit 1), unit 2 stempel', r not like 'ERR:%' and (select count(*) from public.loyalti_grooming_event where dokumen_id = d and jenis = 'tebus' and unit_ke = 1) = 1
     and (select count(*) from public.loyalti_grooming_event where dokumen_id = d and jenis = 'stempel' and unit_ke = 2) = 1, r);
  -- promo master 50% pada baris (promo_discount 30000): harga bersih 30000 menjadi dasar
  for n in 1..5 loop i := pg_temp.kd(pg_temp.c(24), 60 - n); end loop; perform pg_temp.sync(pg_temp.c(24));
  lv := pg_temp.lv(pg_temp.c(24)); k := lv.kode;
  d := pg_temp.dkv(pg_temp.c(24), 0, k, jsonb_build_array(pg_temp.ln1('1', 60000, 1, 30000), pg_temp.ln1('4', 50000)), 110000, 60000);
  r := pg_temp.strict(d, pg_temp.c(24));
  select * into e from public.loyalti_grooming_event where dokumen_id = d and jenis = 'tebus';
  perform pg_temp.ok('D12 (voucher berdiri sendiri, 8 Des 2026) baris item 1 membawa promo 30000 -> TIDAK layak ditebus; baris BERSIH item 4 (50000) ditebus penuh 50000 (promo 30000 pada baris lain + voucher 50000 = diskon nota 80000 sah; 60000 juga sah karena lebih kecil dari batas)', r not like 'ERR:%' and e.item_id = 'e0000000-0000-0000-0000-000000000004' and e.nilai_gratis = 50000, r || ' ' || coalesce(e.item_id::text, '-') || ' ' || coalesce(e.nilai_gratis::text, '-'));
  -- baris yang sudah Rp0 karena promo lain tidak layak ditebus
  for n in 1..5 loop i := pg_temp.kd(pg_temp.c(25), 60 - n); end loop; perform pg_temp.sync(pg_temp.c(25));
  lv := pg_temp.lv(pg_temp.c(25)); k := lv.kode;
  d := pg_temp.dkv(pg_temp.c(25), 0, k, jsonb_build_array(pg_temp.ln1('1', 60000, 1, 60000), pg_temp.ln1('4', 50000)), 110000, 110000);
  r := pg_temp.strict(d, pg_temp.c(25), 'a0000000-0000-0000-0000-000000000001');
  select * into e from public.loyalti_grooming_event where dokumen_id = d and jenis = 'tebus';
  perform pg_temp.ok('D13 (OWNER: promo 100% fiktif di luar master) baris yang sudah Rp0 (promo 100%) dilewati: yang ditebus item 4 (50000); baris Rp0 tidak jadi stempel (gratis_lain)', r not like 'ERR:%' and e.item_id = 'e0000000-0000-0000-0000-000000000004' and e.nilai_gratis = 50000
     and exists (select 1 from public.loyalti_grooming_event x where x.dokumen_id = d and x.jenis = 'abaikan' and x.alasan = 'gratis_lain'), r);
end $t4b$;

-- penolakan tebus (strict)
do $t4c$
#variable_conflict use_column
declare cA uuid := pg_temp.c(30); cB uuid := pg_temp.c(31); i uuid; n integer; lv public.loyalti_grooming_voucher; k text; r text; d uuid; v_old numeric; lines jsonb := jsonb_build_array(pg_temp.ln1('1', 60000)); ev1 uuid;
begin
  for n in 1..5 loop i := pg_temp.kd(cA, 70 - n); end loop; perform pg_temp.sync(cA);
  for n in 1..5 loop i := pg_temp.kd(cB, 70 - n); end loop; perform pg_temp.sync(cB);
  lv := pg_temp.lv(cA); k := lv.kode;
  d := pg_temp.dkv(cB, 0, k, lines, 60000, 60000);
  r := pg_temp.strict(d, cB);
  perform pg_temp.ok('D20 kode milik pemilik LAIN ditolak (LG_VOUCHER_BUKAN_MILIK), tidak ada peristiwa tebus', r like 'ERR:%LG_VOUCHER_BUKAN_MILIK%' and (select count(*) from public.loyalti_grooming_event where jenis = 'tebus' and voucher_id = lv.id) = 0, r);
  -- item tidak layak: premium (tidak dihitung), item dihitung-tapi-bukan-gratis (5), obat (tanpa baris)
  d := pg_temp.dkv(cA, 0, k, jsonb_build_array(pg_temp.ln1('3', 200000)), 200000, 60000);
  r := pg_temp.strict(d, cA);
  perform pg_temp.ok('D21 hanya grooming premium (tidak dihitung): ditolak LG_VOUCHER_TANPA_BARIS', r like 'ERR:%LG_VOUCHER_TANPA_BARIS%', r);
  d := pg_temp.dkv(cA, 0, k, jsonb_build_array(pg_temp.ln1('5', 70000)), 70000, 60000);
  r := pg_temp.strict(d, cA);
  perform pg_temp.ok('D22 item dihitung tetapi BUKAN item gratis: ditolak LG_VOUCHER_TANPA_BARIS', r like 'ERR:%LG_VOUCHER_TANPA_BARIS%', r);
  d := pg_temp.dkv(cA, 0, k, jsonb_build_array(pg_temp.ln1('9', 10000)), 10000, 10000);
  r := pg_temp.strict(d, cA);
  perform pg_temp.ok('D23 dokumen tanpa baris grooming (hanya obat): ditolak LG_VOUCHER_TANPA_BARIS', r like 'ERR:%LG_VOUCHER_TANPA_BARIS%', r);
  -- jumlah potongan
  d := pg_temp.dkv(cA, 0, k, lines, 60000, 59000);
  r := pg_temp.strict(d, cA);
  perform pg_temp.ok('D24 diskon nota LEBIH KECIL dari potongan voucher (59000 < 60000): ditolak LG_VOUCHER_POTONGAN_KURANG (voucher tidak boleh dikonsumsi tanpa potongan penuh)', r like 'ERR:%LG_VOUCHER_POTONGAN_KURANG%', r);
  d := pg_temp.dkv(cA, 0, k, jsonb_build_array(pg_temp.ln1('1', 60000), pg_temp.ln1('9', 100000)), 160000, 160000);
  r := pg_temp.strict(d, cA);
  perform pg_temp.ok('D25 nota campuran: diskon nota 160000 (menutup obat 100000 juga) untuk STAFF: ditolak LG_VOUCHER_POTONGAN_LEBIH', r like 'ERR:%LG_VOUCHER_POTONGAN_LEBIH%', r);
  d := pg_temp.dkv(cA, 0, k, lines, 60000, 120000);
  r := pg_temp.strict(d, cA);
  perform pg_temp.ok('D26 diskon header dilipatgandakan (120000 untuk grooming 60000): ditolak LG_VOUCHER_POTONGAN_LEBIH', r like 'ERR:%LG_VOUCHER_POTONGAN_LEBIH%', r);
  d := pg_temp.dkv(cA, 0, k, jsonb_build_array(pg_temp.ln1('1', 60000), pg_temp.ln1('9', 100000)), 160000, 60000);
  r := pg_temp.strict(d, cA);
  perform pg_temp.ok('D27 nota campuran dengan diskon tepat 60000: sah (obat dibayar penuh)', r not like 'ERR:%' and (select nilai_gratis from public.loyalti_grooming_event where dokumen_id = d and jenis = 'tebus') = 60000, r);
  -- bersihkan peristiwa dokumen ini agar uji berikut mulai dari voucher bebas
  perform pg_temp.rep(format($r$update public.invoices set voided_at = now() where id = %L$r$, d));
  perform pg_temp.ok('D28 void dokumen penebus: kode bebas lagi (peristiwa tebus tidak sah, lima stempel kembali terikat)', (select count(*) from public.loyalti_grooming_event e where e.voucher_id = lv.id and e.jenis = 'tebus' and clinic_private.lg_sah(e)) = 0 and (select count(*) from public.loyalti_grooming_voucher where id = lv.id and status = 'aktif') = 1 and pg_temp.s(cA) = 5);
  d := pg_temp.dkv(cA, 0, k, lines, 60000, 60000);
  r := pg_temp.strict(d, cA);
  perform pg_temp.ok('D29 kode dapat ditebus lagi pada dokumen baru setelah dokumen penebus lama di-void', r not like 'ERR:%' and pg_temp.s(cA) = 0, r);
  -- kedaluwarsa
  lv := pg_temp.lv(cB); k := lv.kode;
  perform pg_temp.rep(format($r$update public.loyalti_grooming_voucher set berlaku_sampai = current_date - 1, berlaku_dari = current_date - 30 where id = %L$r$, lv.id));
  d := pg_temp.dkv(cB, 0, k, lines, 60000, 60000);
  r := pg_temp.strict(d, cB);
  perform pg_temp.ok('D30 voucher kedaluwarsa (berlaku_sampai kemarin): ditolak LG_VOUCHER_KEDALUWARSA', r like 'ERR:%LG_VOUCHER_KEDALUWARSA%', r);
  perform pg_temp.rep(format($r$update public.loyalti_grooming_voucher set berlaku_sampai = current_date, berlaku_dari = current_date where id = %L$r$, lv.id));
  d := pg_temp.dkv(cB, 0, k, lines, 60000, 60000);
  r := pg_temp.strict(d, cB);
  perform pg_temp.ok('D31 hari terakhir berlaku (berlaku_sampai = hari ini): sah', r not like 'ERR:%', r);
  perform pg_temp.rep(format($r$update public.invoices set voided_at = now() where id = %L$r$, d));
  perform pg_temp.rep(format($r$update public.loyalti_grooming_voucher set berlaku_dari = current_date + 1, berlaku_sampai = current_date + 5 where id = %L$r$, lv.id));
  d := pg_temp.dkv(cB, 0, k, lines, 60000, 60000);
  r := pg_temp.strict(d, cB);
  perform pg_temp.ok('D32 belum berlaku (berlaku_dari besok): ditolak LG_VOUCHER_KEDALUWARSA', r like 'ERR:%LG_VOUCHER_KEDALUWARSA%', r);
  perform pg_temp.rep(format($r$update public.loyalti_grooming_voucher set berlaku_dari = current_date, berlaku_sampai = current_date + 100 where id = %L$r$, lv.id));
  -- data master voucher diutak-atik (replica = melewati penjaga): terdeteksi saat tebus
  select nilai into v_old from public.vouchers where id = lv.voucher_id;
  perform pg_temp.rep(format($r$update public.vouchers set nilai = 999999 where id = %L$r$, lv.voucher_id));
  r := pg_temp.strict(d, cB);
  perform pg_temp.ok('D33 nilai voucher master tidak sama dengan yang diterbitkan: ditolak LG_VOUCHER_RUSAK', r like 'ERR:%LG_VOUCHER_RUSAK%', r);
  perform pg_temp.rep(format($r$update public.vouchers set nilai = %s, customer_id = %L where id = %L$r$, v_old, cA, lv.voucher_id));
  r := pg_temp.strict(d, cB);
  perform pg_temp.ok('D34 voucher master dipindah ke pelanggan lain: ditolak LG_VOUCHER_RUSAK', r like 'ERR:%LG_VOUCHER_RUSAK%', r);
  perform pg_temp.rep(format($r$update public.vouchers set customer_id = %L, max_potongan = 1000 where id = %L$r$, cB, lv.voucher_id));
  r := pg_temp.strict(d, cB);
  perform pg_temp.ok('D35 plafon dipasang pada voucher master: ditolak LG_VOUCHER_RUSAK', r like 'ERR:%LG_VOUCHER_RUSAK%', r);
  perform pg_temp.rep(format($r$update public.vouchers set max_potongan = null, is_active = false where id = %L$r$, lv.voucher_id));
  r := pg_temp.strict(d, cB);
  perform pg_temp.ok('D36 voucher dinonaktifkan: ditolak LG_VOUCHER_NONAKTIF', r like 'ERR:%LG_VOUCHER_NONAKTIF%', r);
  perform pg_temp.rep(format($r$update public.vouchers set is_active = true where id = %L$r$, lv.voucher_id));
  -- stempel pendukung gugur (void salah satu dokumen stempel)
  perform pg_temp.rep(format($r$update public.invoices set voided_at = now() where id = (select i2.id from public.invoices i2 join public.visits v2 on v2.id = i2.visit_id where v2.customer_id = %L order by i2.created_at limit 1)$r$, cB));
  r := pg_temp.strict(d, cB);
  perform pg_temp.ok('D37 satu stempel pendukung di-void: tebus ditolak LG_VOUCHER_STEMPEL_GUGUR', r like 'ERR:%LG_VOUCHER_STEMPEL_GUGUR%', r);
  -- voucher dibatalkan
  perform pg_temp.rep(format($r$update public.loyalti_grooming_voucher set status = 'batal', batal_at = now(), batal_alasan = 'uji' where id = %L$r$, lv.id));
  perform pg_temp.rep(format($r$update public.loyalti_grooming_voucher_stempel set aktif = false where voucher_id = %L$r$, lv.id));
  r := pg_temp.strict(d, cB);
  perform pg_temp.ok('D38 voucher dibatalkan: ditolak LG_VOUCHER_BATAL', r like 'ERR:%LG_VOUCHER_BATAL%', r);
  -- program mati
  lv := pg_temp.lv(cA);
  update public.loyalti_grooming_setting set aktif = false;
  d := pg_temp.dkv(cA, 0, lv.kode, lines, 60000, 60000);
  r := pg_temp.strict(d, cA);
  perform pg_temp.ok('D39 program mati: tebus ditolak LG_VOUCHER_PROGRAM_MATI', r like 'ERR:%LG_VOUCHER_PROGRAM_MATI%', r);
  update public.loyalti_grooming_setting set aktif = true;
end $t4c$;

-- peran dengan izin diskon manual (OWNER): batas atas tidak berlaku, aturan lain tetap
do $t4d$
#variable_conflict use_column
declare cA uuid := pg_temp.c(32); cB uuid := pg_temp.c(33); i uuid; n integer; lv public.loyalti_grooming_voucher; k text; r text; d uuid; lines jsonb := jsonb_build_array(pg_temp.ln1('1', 60000), pg_temp.ln1('9', 100000));
begin
  for n in 1..5 loop i := pg_temp.kd(cA, 70 - n); end loop; perform pg_temp.sync(cA);
  for n in 1..5 loop i := pg_temp.kd(cB, 70 - n); end loop; perform pg_temp.sync(cB);
  lv := pg_temp.lv(cA); k := lv.kode;
  d := pg_temp.dkv(cA, 0, k, lines, 160000, 100000);
  r := pg_temp.strict(d, cA, 'a0000000-0000-0000-0000-000000000001');
  perform pg_temp.ok('D40 OWNER (izin diskon manual): diskon tambahan di luar program lolos (batas atas tidak diterapkan), tebus tetap tercatat 60000', r not like 'ERR:%' and (select nilai_gratis from public.loyalti_grooming_event where dokumen_id = d and jenis = 'tebus') = 60000, r);
  d := pg_temp.dkv(cB, 0, k, lines, 160000, 100000);
  r := pg_temp.strict(d, cB, 'a0000000-0000-0000-0000-000000000001');
  perform pg_temp.ok('D41 OWNER pada pemilik lain: tetap ditolak (kode bukan milik) — voucher bukan diskon manual', r like 'ERR:%LG_VOUCHER_BUKAN_MILIK%', r);
  for n in 1..5 loop i := pg_temp.kd(pg_temp.c(36), 70 - n); end loop; perform pg_temp.sync(pg_temp.c(36));
  d := pg_temp.dkv(pg_temp.c(36), 0, pg_temp.kodec(pg_temp.c(36)), jsonb_build_array(pg_temp.ln1('9', 10000)), 10000, 10000);
  r := pg_temp.strict(d, pg_temp.c(36), 'a0000000-0000-0000-0000-000000000001');
  perform pg_temp.ok('D42 OWNER tanpa baris grooming: tetap ditolak LG_VOUCHER_TANPA_BARIS', r like 'ERR:%LG_VOUCHER_TANPA_BARIS%', r);
end $t4d$;

-- sinkron malas (dokumen lama, tidak ketat): tebus tidak sah tidak menggagalkan sinkron; dokumen dihitung biasa dan tampak sebagai anomali
do $t4e$
#variable_conflict use_column
declare cA uuid := pg_temp.c(34); cB uuid := pg_temp.c(35); i uuid; n integer; lv public.loyalti_grooming_voucher; k text; d uuid; r jsonb;
begin
  for n in 1..5 loop i := pg_temp.kd(cA, 70 - n); end loop; perform pg_temp.sync(cA);
  for n in 1..2 loop i := pg_temp.kd(cB, 70 - n); end loop; perform pg_temp.sync(cB);
  lv := pg_temp.lv(cA); k := lv.kode;
  d := pg_temp.dkv(cB, 0, k, jsonb_build_array(pg_temp.ln1('1', 60000)), 60000, 60000);
  perform pg_temp.sync(cB);
  perform pg_temp.ok('D50 sinkron malas: dokumen pemilik lain yang membawa kode itu dihitung biasa (stempel), TIDAK ada tebus, sinkron tidak galat', pg_temp.evs(cB, 'tebus') = 0 and pg_temp.ev(cB, 'stempel') = 3 and pg_temp.evs(cA, 'tebus') = 0);
  r := pg_temp.j('a0000000-0000-0000-0000-000000000004', $f$select public.loyalti_grooming_laporan(current_date - 400, current_date)::text$f$);
  perform pg_temp.ok('D51 laporan: anomali kode_tanpa_tebus >= 1 (dokumen aktif membawa kode loyalti tanpa tebus sah)', (r -> 'anomali' ->> 'kode_tanpa_tebus')::int >= 1, (r -> 'anomali')::text);
  perform pg_temp.rep(format($r$update public.invoices set voided_at = now() where id = %L$r$, d));
end $t4e$;


-- ═════════════ 5. Kedaluwarsa kartu (180 hari dari stempel pertama) dan masa berlaku voucher ═════════════
do $t5$
#variable_conflict use_column
declare c1 uuid := pg_temp.c(60); c2 uuid := pg_temp.c(61); c3 uuid := pg_temp.c(62); c4 uuid := pg_temp.c(63); c5 uuid := pg_temp.c(64); c6 uuid := pg_temp.c(65); c7 uuid := pg_temp.c(66); i uuid; n integer; lv public.loyalti_grooming_voucher; r jsonb;
begin
  update public.loyalti_grooming_setting set tanggal_mulai = '2026-01-01', voucher_hari = null, kedaluwarsa_hari = 180;
  -- E01 lima stempel yang kartunya sudah hangus (stempel pertama 200 hari lalu): tidak ada voucher
  for n in 0..4 loop i := pg_temp.kd(c1, 200 - n); end loop; perform pg_temp.sync(c1);
  perform pg_temp.ok('E01 kartu hangus (stempel pertama 200 hari lalu): 0 stempel, tidak ada voucher', pg_temp.s(c1) = 0 and pg_temp.nvc(c1) = 0);
  -- E02 hari ke-180: masih berlaku; voucher berlaku sampai hari ini
  for n in 0..4 loop i := pg_temp.kd(c2, 180 - n); end loop; perform pg_temp.sync(c2);
  lv := pg_temp.lv(c2);
  perform pg_temp.ok('E02 stempel pertama 180 hari lalu (hari ke-180): kartu masih berlaku, voucher terbit dan berlaku s/d HARI INI', pg_temp.s(c2) = 5 and pg_temp.nvc(c2) = 1 and lv.berlaku_sampai = current_date, coalesce(lv.berlaku_sampai::text, '-'));
  -- E03 hari ke-181: hangus
  for n in 0..4 loop i := pg_temp.kd(c3, 181 - n); end loop; perform pg_temp.sync(c3);
  perform pg_temp.ok('E03 stempel pertama 181 hari lalu: kartu hangus (0 stempel, 0 voucher)', pg_temp.s(c3) = 0 and pg_temp.nvc(c3) = 0);
  -- E04 stempel lama hangus lalu kartu baru dibuka grooming berikutnya
  for n in 0..2 loop i := pg_temp.kd(c4, 220 - n); end loop;
  for n in 0..4 loop i := pg_temp.kd(c4, 10 - n); end loop; perform pg_temp.sync(c4);
  lv := pg_temp.lv(c4);
  perform pg_temp.ok('E04 3 stempel lama hangus; 5 stempel kartu baru: voucher terbit, masa berlaku dari stempel pertama KARTU BARU (10 hari lalu + 180)', pg_temp.s(c4) = 5 and pg_temp.nvc(c4) = 1 and lv.berlaku_sampai = current_date - 10 + 180, coalesce(lv.berlaku_sampai::text, '-') || ' s=' || pg_temp.s(c4));
  -- E05 masa berlaku voucher diatur (30 hari sejak terbit)
  update public.loyalti_grooming_setting set voucher_hari = 30;
  for n in 0..4 loop i := pg_temp.kd(c5, 20 - n); end loop; perform pg_temp.sync(c5);
  lv := pg_temp.lv(c5);
  perform pg_temp.ok('E05 voucher_hari=30: berlaku sampai hari ini + 30 (menimpa masa kartu)', lv.berlaku_sampai = current_date + 30 and (select valid_until from public.vouchers where id = lv.voucher_id) = current_date + 30, coalesce(lv.berlaku_sampai::text, '-'));
  update public.loyalti_grooming_setting set voucher_hari = null;
  -- E06 voucher yang kedaluwarsa menahan stempelnya (tidak diterbitkan ulang), tidak tampil di status
  update public.loyalti_grooming_setting set voucher_hari = 1;
  for n in 0..4 loop i := pg_temp.kd(c6, 30 - n); end loop; perform pg_temp.sync(c6);
  update public.loyalti_grooming_setting set voucher_hari = null;
  lv := pg_temp.lv(c6);
  perform pg_temp.rep(format($r$update public.loyalti_grooming_voucher set berlaku_dari = current_date - 5, berlaku_sampai = current_date - 2 where id = %L$r$, lv.id));
  perform pg_temp.sync(c6);
  r := pg_temp.j('a0000000-0000-0000-0000-000000000005', format($f$select public.loyalti_grooming_status(%L)::text$f$, c6));
  perform pg_temp.ok('E06 voucher kedaluwarsa: stempel tetap terikat (tidak diterbitkan ulang), tidak tampil di status, tetap tercatat di laporan', pg_temp.nvc(c6) = 1 and jsonb_array_length(r -> 'voucher') = 0 and pg_temp.bebas(c6) = 0, r::text);
  -- E07 hari kartu dapat diubah (30): kartu c7 dengan stempel pertama 40 hari lalu hangus
  update public.loyalti_grooming_setting set kedaluwarsa_hari = 30;
  for n in 0..4 loop i := pg_temp.kd(c7, 40 - n); end loop; perform pg_temp.sync(c7);
  perform pg_temp.ok('E07 kedaluwarsa_hari=30: stempel pertama 40 hari lalu hangus, tidak ada voucher', pg_temp.s(c7) = 0 and pg_temp.nvc(c7) = 0);
  update public.loyalti_grooming_setting set kedaluwarsa_hari = 180;
  -- E08 tanggal mulai dinaikkan: hanya stempel sesudah tanggal itu dihitung
  update public.loyalti_grooming_setting set tanggal_mulai = current_date - 3;
  for n in 1..5 loop i := pg_temp.kd(pg_temp.c(67), 10 - n); end loop; perform pg_temp.sync(pg_temp.c(67));
  perform pg_temp.ok('E08 tanggal mulai = 3 hari lalu: grooming sebelum itu tidak dicatat dan tidak dihitung', pg_temp.s(pg_temp.c(67)) = 0 and pg_temp.ev(pg_temp.c(67), 'stempel') = 0 and pg_temp.nvc(pg_temp.c(67)) = 0);
  update public.loyalti_grooming_setting set tanggal_mulai = '2026-01-01';
end $t5$;

-- ═════════════ 6. Pengecualian: promo, periode, item, akun tampungan, lunas ═════════════
do $t6$
#variable_conflict use_column
declare c1 uuid := pg_temp.c(70); c2 uuid := pg_temp.c(71); c3 uuid := pg_temp.c(72); c4 uuid := pg_temp.c(73); tamp uuid := '99516b73-4075-4a08-8a10-2c404fe71cac'; i uuid; r jsonb; n integer;
begin
  perform pg_temp.rep($r$update public.promos set valid_from = '2026-11-01', valid_until = '2026-12-31', discount_value = 20 where id = 'f0000000-0000-0000-0000-000000000001'$r$);
  perform pg_temp.rep($r$insert into public.promo_items(promo_id, item_id) values ('f0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001') on conflict do nothing$r$);
  i := pg_temp.dk(c1, pg_temp.w('2026-11-05'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 12000)));
  i := pg_temp.dk(c1, pg_temp.w('2026-11-07'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 30000)));
  perform pg_temp.sync(c1);
  perform pg_temp.ok('F01 B1G1 (diskon 20%, dikenali dari MASTER promo daftar dikecualikan) tidak dihitung; promo biasa 50% tetap 1 stempel', pg_temp.ev(c1, 'stempel') = 1 and (select count(*) from public.loyalti_grooming_event where customer_id = c1 and alasan = 'promo_dikecualikan') = 1);
  -- promo 100% lain pada item gratis: baris Rp0 bukan stempel
  perform pg_temp.rep($r$insert into public.promos(id, name, promo_type, is_active, discount_type, discount_value, valid_from, valid_until) values ('f0000000-0000-0000-0000-000000000003', 'Grooming Basic 100 persen', 'diskon_produk', true, 'percent', 100, '2026-11-01', '2026-12-31')$r$);
  perform pg_temp.rep($r$insert into public.promo_items(promo_id, item_id) values ('f0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000004')$r$);
  i := pg_temp.dk(c2, pg_temp.w('2026-11-05'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000004', 'harga', 50000, 'pd', 50000)));
  perform pg_temp.sync(c2);
  perform pg_temp.ok('F02 baris Rp0 karena promo master 100%: bukan stempel (alasan gratis_lain), tidak menerbitkan voucher', pg_temp.ev(c2, 'stempel') = 0 and (select count(*) from public.loyalti_grooming_event where customer_id = c2 and alasan = 'gratis_lain') = 1 and pg_temp.nvc(c2) = 0);
  perform pg_temp.rep($r$delete from public.promo_items where promo_id = 'f0000000-0000-0000-0000-000000000003'$r$);
  perform pg_temp.rep($r$delete from public.promos where id = 'f0000000-0000-0000-0000-000000000003'$r$);
  -- periode tidak dihitung (12 Des 2026)
  i := pg_temp.k1(c3, '2026-12-12'); perform pg_temp.sync(c3);
  perform pg_temp.ok('F03 grooming pada periode tidak dihitung (12 Des) tidak jadi stempel (alasan periode)', pg_temp.ev(c3, 'stempel') = 0 and (select count(*) from public.loyalti_grooming_event where customer_id = c3 and alasan = 'periode') = 1);
  -- 5 stempel + hari periode: tidak ada stempel ke-6, voucher tetap satu
  for n in 1..5 loop i := pg_temp.k1(c4, '2026-11-0' || n); end loop;
  i := pg_temp.k1(c4, '2026-12-12'); perform pg_temp.sync(c4);
  perform pg_temp.ok('F04 5 stempel + grooming di hari periode: tetap 5 stempel, satu voucher', pg_temp.s(c4, '2026-12-13') = 5 and pg_temp.nvc(c4) = 1 and (select count(*) from public.loyalti_grooming_event where customer_id = c4 and alasan = 'periode') = 1);
  for n in 1..7 loop i := pg_temp.dk(tamp, pg_temp.w('2026-11-0' || n), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000))); end loop;
  perform pg_temp.ok('F05 CS KAMO PUSAT: sinkron tidak mencatat apa pun, tidak ada voucher', pg_temp.sync(tamp) = 0 and (select count(*) from public.loyalti_grooming_event where customer_id = tamp) = 0 and pg_temp.nvc(tamp) = 0);
  perform pg_temp.ok('F06 CS KAMO PUSAT: status {aktif:false}', pg_temp.j('a0000000-0000-0000-0000-000000000005', format($f$select public.loyalti_grooming_status(%L)::text$f$, tamp)) = '{"aktif": false}'::jsonb);
  perform pg_temp.ok('F06b CS KAMO PUSAT: lg_terbit tidak menerbitkan', clinic_private.lg_terbit(tamp) = 0 and pg_temp.nvc(tamp) = 0);
  i := pg_temp.dk(pg_temp.c(74), pg_temp.w('2026-11-05'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000009', 'harga', 10000), jsonb_build_object('harga', 5000)));
  perform pg_temp.ok('F07 obat dan baris tanpa item tidak dihitung', pg_temp.sync(pg_temp.c(74)) = 0 and pg_temp.ev(pg_temp.c(74), 'stempel') = 0);
  i := pg_temp.dk(pg_temp.c(75), pg_temp.w('2026-11-05'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000)), 'Belum Lunas');
  perform pg_temp.ok('F08 invoice Belum Lunas tidak dihitung', pg_temp.sync(pg_temp.c(75)) = 0 and pg_temp.ev(pg_temp.c(75), 'stempel') = 0);
  perform pg_temp.rep(format($r$update public.invoices set paid_status = 'Lunas', paid_at = pg_temp.w('2026-11-06') where id = %L$r$, i));
  perform pg_temp.ok('F09 setelah dibayar lunas (belakangan), sinkron malas mencatatnya', pg_temp.sync(pg_temp.c(75)) = 1 and pg_temp.ev(pg_temp.c(75), 'stempel') = 1);
  -- qty < 1 dan minimum per stempel
  i := pg_temp.dk(pg_temp.c(76), pg_temp.w('2026-11-05'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'qty', 0)));
  perform pg_temp.sync(pg_temp.c(76));
  update public.loyalti_grooming_setting set nilai_min_stempel = 55000;
  i := pg_temp.dk(pg_temp.c(77), pg_temp.w('2026-11-05'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000004', 'harga', 50000), jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000)));
  perform pg_temp.sync(pg_temp.c(77));
  update public.loyalti_grooming_setting set nilai_min_stempel = 1;
  perform pg_temp.ok('F10 minimum per stempel 55000: baris 50000 tidak jadi stempel (di_bawah_minimum), 60000 jadi stempel; qty 0 tidak jadi stempel', pg_temp.ev(pg_temp.c(77), 'stempel') = 1 and (select count(*) from public.loyalti_grooming_event where customer_id = pg_temp.c(77) and alasan = 'di_bawah_minimum') = 1
     and pg_temp.ev(pg_temp.c(76), 'stempel') = 0);
  -- qty 3 = tiga stempel (floor(qty)); 5 stempel dari dua nota (3 + 2) menerbitkan satu voucher
  i := pg_temp.dk(pg_temp.c(78), pg_temp.w('2026-11-05'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'qty', 3)));
  i := pg_temp.dk(pg_temp.c(78), pg_temp.w('2026-11-06'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'qty', 2)));
  perform pg_temp.sync(pg_temp.c(78));
  perform pg_temp.ok('F11 qty 3 + qty 2 = 5 stempel (satu hewan satu hitungan) -> satu voucher', pg_temp.s(pg_temp.c(78)) = 5 and pg_temp.nvc(pg_temp.c(78)) = 1);
  perform pg_temp.rep($r$delete from public.promo_items where promo_id = 'f0000000-0000-0000-0000-000000000001'$r$);
  perform pg_temp.rep($r$update public.promos set valid_from = '2026-12-12', valid_until = '2026-12-12', discount_value = 50 where id = 'f0000000-0000-0000-0000-000000000001'$r$);
end $t6$;


-- ═════════════ 7. Batal / refund: stempel gugur membatalkan voucher yang belum ditebus ═════════════
do $t7$
#variable_conflict use_column
declare c1 uuid := pg_temp.c(80); c2 uuid := pg_temp.c(81); c3 uuid := pg_temp.c(82); c4 uuid := pg_temp.c(83); i uuid; i1 uuid; n integer; lv public.loyalti_grooming_voucher; lv2 public.loyalti_grooming_voucher; ln uuid; s1 uuid; d uuid; r text;
begin
  -- c1: 5 stempel -> voucher; salah satu dokumen stempel di-void -> sinkron membatalkan voucher, stempel sisa bebas lagi
  for n in 1..4 loop i := pg_temp.kd(c1, 20 - n); end loop;
  i1 := pg_temp.kd(c1, 15); perform pg_temp.sync(c1);
  lv := pg_temp.lv(c1);
  perform pg_temp.ok('G01 5 stempel -> 1 voucher aktif', pg_temp.nvc(c1) = 1 and lv.status = 'aktif');
  perform pg_temp.rep(format($r$update public.invoices set voided_at = now() where id = %L$r$, i1));
  perform pg_temp.sync(c1);
  select * into lv from public.loyalti_grooming_voucher where id = lv.id;
  perform pg_temp.ok('G02 dokumen stempel di-void: voucher DIBATALKAN (stempel_gugur), ikatan dilepas, voucher master + kode kampanye dinonaktifkan', lv.status = 'batal' and lv.batal_alasan = 'stempel_gugur'
     and (select count(*) from public.loyalti_grooming_voucher_stempel where voucher_id = lv.id and aktif) = 0 and not (select is_active from public.vouchers where id = lv.voucher_id) and not (select is_active from public.campaign_codes where id = lv.campaign_code_id), lv.status);
  perform pg_temp.ok('G03 empat stempel sah tersisa bebas (bebas 4), tidak ada voucher aktif baru', pg_temp.s(c1) = 4 and pg_temp.bebas(c1) = 4 and pg_temp.nvc(c1) = 1);
  i := pg_temp.kd(c1, 5); perform pg_temp.sync(c1);
  lv2 := pg_temp.lv(c1, 2);
  perform pg_temp.ok('G04 stempel baru: voucher PENGGANTI terbit dengan kode berbeda (yang lama tetap batal)', pg_temp.nvc(c1) = 2 and lv2.kode is distinct from lv.kode and lv2.status = 'aktif' and (select status from public.loyalti_grooming_voucher where id = lv.id) = 'batal');
  perform pg_temp.ok('G05 kode yang dibatalkan tidak dapat ditebus (strict: LG_VOUCHER_BATAL) dan kode kampanye nonaktif ditolak mesin lama', pg_temp.strict(pg_temp.dkv(c1, 0, lv.kode, jsonb_build_array(pg_temp.ln1('1', 60000)), 60000, 60000), c1) like 'ERR:%LG_VOUCHER_BATAL%');
  -- c2: dokumen penebus di-void -> voucher aktif lagi (bukan dibatalkan)
  for n in 1..5 loop i := pg_temp.kd(c2, 20 - n); end loop; perform pg_temp.sync(c2);
  lv := pg_temp.lv(c2);
  d := pg_temp.dkv(c2, 0, lv.kode, jsonb_build_array(pg_temp.ln1('1', 60000)), 60000, 60000);
  r := pg_temp.strict(d, c2);
  perform pg_temp.ok('G06 tebus tercatat; kartu 0', r not like 'ERR:%' and pg_temp.s(c2) = 0, r);
  perform pg_temp.rep(format($r$update public.invoices set voided_at = now() where id = %L$r$, d));
  perform pg_temp.sync(c2);
  perform pg_temp.ok('G07 dokumen penebus di-void: voucher TETAP aktif (tidak dibatalkan), stempel kembali (5), tercatat tebus sah 0', (select status from public.loyalti_grooming_voucher where id = lv.id) = 'aktif' and pg_temp.s(c2) = 5 and pg_temp.evs(c2, 'tebus') = 0 and pg_temp.nvc(c2) = 1);
  -- c3: refund baris klinik (clinic_refund_items) pada stempel -> voucher batal
  for n in 1..4 loop i := pg_temp.kd(c3, 20 - n); end loop;
  i1 := pg_temp.kd(c3, 15); perform pg_temp.sync(c3);
  select ii.id into ln from public.invoice_items ii where ii.invoice_id = i1;
  perform set_config('session_replication_role', 'replica', true);
  insert into public.clinic_refund_items(refund_id, invoice_item_id, deskripsi, jenis, qty, amount, restock) values (gen_random_uuid(), ln, 'Refund uji', 'jasa', 1, 60000, false);
  perform set_config('session_replication_role', 'origin', true);
  perform pg_temp.sync(c3);
  perform pg_temp.ok('G08 baris stempel di-refund: voucher dibatalkan, stempel 4', (select status from public.loyalti_grooming_voucher where customer_id = c3) = 'batal' and pg_temp.s(c3) = 4);
  -- c4: petshop: void struk, retur baris
  for n in 1..4 loop i := pg_temp.dp(c4, ((current_date - 20 + n)::text || ' 10:00:00+07')::timestamptz, jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000))); end loop;
  s1 := pg_temp.dp(c4, ((current_date - 15)::text || ' 10:00:00+07')::timestamptz, jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000)));
  i := pg_temp.dp(c4, ((current_date - 14)::text || ' 10:00:00+07')::timestamptz, jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000)), false);
  perform pg_temp.sync(c4);
  perform pg_temp.ok('G09 petshop: 5 struk final = 5 stempel + voucher; struk belum final tidak dihitung', pg_temp.ev(c4, 'stempel') = 5 and pg_temp.nvc(c4) = 1 and (select count(*) from public.loyalti_grooming_event where customer_id = c4 and sumber = 'petshop') = 5);
  perform pg_temp.rep(format($r$update public.sales set voided_at = now() where id = %L$r$, s1));
  perform pg_temp.sync(c4);
  perform pg_temp.ok('G10 petshop struk batal: voucher dibatalkan, stempel 4', (select status from public.loyalti_grooming_voucher where customer_id = c4) = 'batal' and pg_temp.s(c4) = 4);
  perform pg_temp.rep(format($r$update public.sales set voided_at = null where id = %L$r$, s1));
  select si.id into ln from public.sale_items si where si.sale_id = s1;
  perform set_config('session_replication_role', 'replica', true);
  insert into public.sales_returns(id, no_retur, sale_id, total) values ('d0000000-0000-0000-0000-0000000000a1', 'RT-LG-V1', s1, 60000);
  insert into public.sales_return_items(return_id, nama, qty, source_line_id) values ('d0000000-0000-0000-0000-0000000000a1', 'Grooming', 1, ln);
  perform set_config('session_replication_role', 'origin', true);
  perform pg_temp.ok('G11 petshop retur baris: stempel berkurang (bebas 4 dari 5 sah)', pg_temp.s(c4) = 4);
  perform pg_temp.rep($r$update public.sales_returns set voided_at = now() where id = 'd0000000-0000-0000-0000-0000000000a1'$r$);
  perform pg_temp.ok('G12 retur yang dibatalkan: stempel kembali (5)', pg_temp.s(c4) = 5);
end $t7$;

-- Refund/void stempel yang menopang voucher SUDAH ditebus: dibatasi Owner/Admin, tampak di laporan (keputusan 5)
do $t7b$
#variable_conflict use_column
declare c1 uuid := pg_temp.c(84); i uuid; i1 uuid; n integer; lv public.loyalti_grooming_voucher; d uuid; r text; ln uuid; st uuid := 'a0000000-0000-0000-0000-000000000005'; ow uuid := 'a0000000-0000-0000-0000-000000000001'; ad uuid := 'a0000000-0000-0000-0000-000000000002'; lap jsonb; k integer;
begin
  for n in 1..4 loop i := pg_temp.kd(c1, 30 - n); end loop;
  i1 := pg_temp.kd(c1, 25); perform pg_temp.sync(c1);
  lv := pg_temp.lv(c1);
  d := pg_temp.dkv(c1, 0, lv.kode, jsonb_build_array(pg_temp.ln1('1', 60000)), 60000, 60000);
  r := pg_temp.strict(d, c1);
  perform pg_temp.ok('G20 voucher ditebus (dasar uji pembatasan)', r not like 'ERR:%' and pg_temp.evs(c1, 'tebus') = 1, r);
  r := pg_temp.qs(st, format($f$update public.invoices set voided_at = now() where id = %L returning id::text$f$, i1));
  perform pg_temp.ok('G21 STAFF mem-void dokumen stempel yang menopang voucher ditebus: ditolak LG_STEMPEL_PENDUKUNG', r like 'ERR:%LG_STEMPEL_PENDUKUNG%', r);
  select ii.id into ln from public.invoice_items ii where ii.invoice_id = i1;
  r := pg_temp.qs(st, format($f$insert into public.clinic_refund_items(refund_id, invoice_item_id, deskripsi, jenis, qty, amount, restock) values (gen_random_uuid(), %L, 'Refund uji', 'jasa', 1, 60000, false) returning id::text$f$, ln));
  perform pg_temp.ok('G22 STAFF me-refund baris stempel itu: ditolak LG_STEMPEL_PENDUKUNG', r like 'ERR:%LG_STEMPEL_PENDUKUNG%', r);
  r := pg_temp.qs('a0000000-0000-0000-0000-000000000004', format($f$update public.invoices set voided_at = now() where id = %L returning id::text$f$, i1));
  perform pg_temp.ok('G23 FINANCE juga ditolak (hanya Owner/Admin)', r like 'ERR:%LG_STEMPEL_PENDUKUNG%', r);
  r := pg_temp.qs(ad, format($f$update public.invoices set voided_at = now() where id = %L returning id::text$f$, i1));
  perform pg_temp.ok('G24 ADMIN boleh (voucher tetap ditebus, stempel gugur tampak di laporan sebagai anomali)', r not like 'ERR:%LG_STEMPEL%', r);
  lap := pg_temp.j('a0000000-0000-0000-0000-000000000004', $f$select public.loyalti_grooming_laporan(current_date - 400, current_date)::text$f$);
  perform pg_temp.ok('G25 laporan: anomali stempel_pendukung_batal >= 1 dan baris voucher ditandai anomali_stempel_batal', (lap -> 'anomali' ->> 'stempel_pendukung_batal')::int >= 1
     and exists (select 1 from jsonb_array_elements(lap -> 'voucher_rinci') x where x ->> 'kode' = lv.kode and (x ->> 'anomali_stempel_batal')::boolean and x ->> 'status' = 'ditebus' and x ->> 'jenis' = 'loyalti'), (lap -> 'anomali')::text);
  perform pg_temp.ok('G26 voucher yang SUDAH ditebus tidak dibatalkan sistem walau stempelnya gugur (gratis tetap sah)', (select status from public.loyalti_grooming_voucher where id = lv.id) = 'aktif' and (select count(*) from public.loyalti_grooming_event e where e.voucher_id = lv.id and clinic_private.lg_sah(e)) = 1);
  -- void dokumen PENEBUS oleh STAFF diperbolehkan (membebaskan kode)
  r := pg_temp.qs(st, format($f$update public.invoices set voided_at = now() where id = %L returning id::text$f$, d));
  perform pg_temp.ok('G27 void dokumen PENEBUS bukan dokumen stempel: tidak dibatasi penjaga loyalti', r not like 'ERR:%LG_STEMPEL%', r);
  -- pengguna sistem tanpa JWT: lolos
  perform set_config('request.jwt.claims', '', true); perform set_config('request.jwt.claim.sub', '', true); perform set_config('request.jwt.claim.role', '', true);
  r := pg_temp.sx(format($f$update public.invoices set voided_at = now() where id = %L$f$, i));
  perform pg_temp.ok('G28 tanpa pengguna (jalur sistem/DBA): tidak dibatasi', r is null or r not like 'ERR:%LG_STEMPEL%', coalesce(r, 'ok'));
end $t7b$;

-- ═════════════ 8. Dua pemilik, dua jalur (klinik + petshop satu kartu) ═════════════
do $t8$
#variable_conflict use_column
declare cX uuid := pg_temp.c(90); cY uuid := pg_temp.c(91); i uuid; n integer;
begin
  for n in 1..3 loop i := pg_temp.kd(cX, 20 - n); end loop;
  for n in 1..2 loop i := pg_temp.dp(cX, ((current_date - 10 + n)::text || ' 10:00:00+07')::timestamptz, jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000))); end loop;
  for n in 1..2 loop i := pg_temp.kd(cY, 20 - n); end loop;
  perform pg_temp.sync(cX); perform pg_temp.sync(cY);
  perform pg_temp.ok('H01 klinik 3 + petshop 2 memakai SATU kartu pemilik: 5 stempel, satu voucher', pg_temp.s(cX) = 5 and pg_temp.nvc(cX) = 1);
  perform pg_temp.ok('H02 pemilik lain terpisah: 2 stempel, 0 voucher', pg_temp.s(cY) = 2 and pg_temp.nvc(cY) = 0);
  perform pg_temp.ok('H03 dua hewan dalam satu pembayaran (dua baris) = dua stempel', (select count(*) from public.loyalti_grooming_event where customer_id = cX and sumber = 'petshop') = 2);
end $t8$;


-- ═════════════ 12. Peran, cabang, RPC (V1: catat, info, status, laporan, sinkron massal) ═════════════
do $t12$
#variable_conflict use_column
declare st uuid := 'a0000000-0000-0000-0000-000000000005'; sc uuid := 'a0000000-0000-0000-0000-00000000000a'; ao uuid := 'a0000000-0000-0000-0000-000000000008'; fin uuid := 'a0000000-0000-0000-0000-000000000004'; ow uuid := 'a0000000-0000-0000-0000-000000000001'; fn uuid := 'a0000000-0000-0000-0000-000000000009';
        cx uuid := pg_temp.c(800); cy uuid := pg_temp.c(801); i uuid; n integer; r jsonb; r2 jsonb; d2 uuid; ss uuid;
begin
  update public.promo_release_flags set enabled = true where flag = 'loyalti_grooming';
  update public.loyalti_grooming_setting set aktif = true, nilai_min_stempel = 1;
  for n in 1..5 loop i := pg_temp.kd(cx, 40 - n); end loop;
  r := pg_temp.j(st, format($f$select public.loyalti_grooming_catat('klinik', %L)::text$f$, i));
  perform pg_temp.ok('L01 STAFF (cabang K1 terbuka): catat dokumen ke-5 menyinkron 5 dokumen (1 stempel pada dokumen itu) dan voucher_terbit memuat satu kode', (r ->> 'dokumen_diproses')::int = 5 and (r ->> 'stempel')::int = 1 and jsonb_array_length(r -> 'voucher_terbit') = 1 and (r -> 'voucher_terbit' -> 0 ->> 'kode') = pg_temp.kodec(cx), r::text);
  r := pg_temp.j(st, format($f$select public.loyalti_grooming_catat('klinik', %L)::text$f$, i));
  perform pg_temp.ok('L02 catat dua kali idempoten: 0 dokumen baru, tetap satu voucher', (r ->> 'dokumen_diproses')::int = 0 and pg_temp.nvc(cx) = 1, r::text);
  perform pg_temp.ok('L03 catat dokumen di cabang yang tidak dibuka (staffcab hanya P1): ditolak LG_AKSES', pg_temp.err(sc, format($f$select public.loyalti_grooming_catat('klinik', %L)$f$, i), 'LG_AKSES'));
  perform pg_temp.ok('L04 catat sumber tidak dikenal / dokumen tidak ada: ditolak', pg_temp.err(st, $f$select public.loyalti_grooming_catat('online', gen_random_uuid())$f$, 'LG_SUMBER') and pg_temp.err(st, $f$select public.loyalti_grooming_catat('klinik', gen_random_uuid())$f$, 'LG_DOKUMEN'));
  perform pg_temp.ok('L05 anon, ADMIN_ONLINE, dan akun nonaktif ditolak (catat dan status)', pg_temp.q(null, format($f$select public.loyalti_grooming_status(%L)$f$, cx)) like 'ERR:42501%' and pg_temp.q(ao, format($f$select public.loyalti_grooming_status(%L)$f$, cx)) like 'ERR:%'
     and pg_temp.err(fn, format($f$select public.loyalti_grooming_status(%L)$f$, cx), 'LG_AKSES') and pg_temp.q(ao, format($f$select public.loyalti_grooming_catat('klinik', %L)$f$, i)) like 'ERR:%');
  r := pg_temp.j(st, $f$select public.loyalti_grooming_info()::text$f$);
  perform pg_temp.ok('L06 info ringan: aktif, ambang 6, jumlah item sama dengan pengaturan', (r ->> 'aktif')::boolean and (r ->> 'ambang')::int = 6 and jsonb_array_length(r -> 'item_hitung') = (select cardinality(item_hitung) from public.loyalti_grooming_setting) and jsonb_array_length(r -> 'item_gratis') = (select cardinality(item_gratis) from public.loyalti_grooming_setting), r::text);
  perform pg_temp.ok('L07 info: anon dan ADMIN_ONLINE ditolak', pg_temp.q(null, 'select public.loyalti_grooming_info()') like 'ERR:42501%' and pg_temp.q(ao, 'select public.loyalti_grooming_info()') like 'ERR:%');
  r := pg_temp.j(st, format($f$select public.loyalti_grooming_status(%L)::text$f$, cx));
  perform pg_temp.ok('L08 status: stempel 5, kode aktif satu, riwayat 5, kartu_berakhir terisi, tanpa nomor HP / nama pemilik', (r ->> 'stempel')::int = 5 and jsonb_array_length(r -> 'voucher') = 1 and jsonb_array_length(r -> 'riwayat') = 5 and r ->> 'kartu_berakhir' is not null and r::text !~ '08120000' and r::text !~ 'Pemilik', r::text);
  -- cy: dua dokumen klinik K1 (dibuka st), satu struk P2 (tidak dibuka st maupun staffcab), satu event impor tanpa cabang
  i := pg_temp.kd(cy, 20); i := pg_temp.kd(cy, 19);
  d2 := pg_temp.dp(cy, now() - interval '5 days', jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000)), true, 'b0000000-0000-0000-0000-000000000002');
  insert into public.loyalti_grooming_event(customer_id, sumber, tanggal, waktu, jenis, kunci_impor) values (cy, 'impor', current_date - 25, (current_date - 25)::timestamptz, 'stempel', 'uji-impor-cy-1');
  perform pg_temp.sync(cy);
  r := pg_temp.j(ow, format($f$select public.loyalti_grooming_status(%L)::text$f$, cy));
  perform pg_temp.ok('L09 status OWNER: riwayat penuh (2 klinik + 1 petshop + 1 impor tanpa cabang = 4)', jsonb_array_length(r -> 'riwayat') = 4, r::text);
  r := pg_temp.j(st, format($f$select public.loyalti_grooming_status(%L)::text$f$, cy));
  perform pg_temp.ok('L10 status STAFF (K1+P1): hanya baris cabang yang dibuka (2 klinik); petshop P2 dan impor tanpa cabang TIDAK tampil', jsonb_array_length(r -> 'riwayat') = 2 and (r ->> 'stempel')::int = 4, r::text);
  r := pg_temp.j(sc, format($f$select public.loyalti_grooming_status(%L)::text$f$, cy));
  perform pg_temp.ok('L11 status STAFF cabang P1 saja: tidak melihat baris K1/P2/impor (riwayat kosong), angka stempel tetap tampil', jsonb_array_length(r -> 'riwayat') = 0 and (r ->> 'stempel')::int = 4, r::text);
  r := pg_temp.j(fin, format($f$select public.loyalti_grooming_status(%L)::text$f$, cy));
  perform pg_temp.ok('L12 status FINANCE (semua cabang bawaan): riwayat penuh 4', jsonb_array_length(r -> 'riwayat') = 4, r::text);
  perform pg_temp.rep($r$insert into public.role_capabilities(role, all_branches, create_accounts) values ('FINANCE', false, false) on conflict (role) do update set all_branches = false$r$);
  insert into public.user_branches(user_id, branch_id) values ('a0000000-0000-0000-0000-000000000004', 'b0000000-0000-0000-0000-000000000004') on conflict do nothing;
  r := pg_temp.j(fin, format($f$select public.loyalti_grooming_status(%L)::text$f$, cy));
  perform pg_temp.ok('L13 status FINANCE yang hanya membuka K1: riwayat hanya 2 baris klinik (bukan peran saja yang menentukan)', jsonb_array_length(r -> 'riwayat') = 2, r::text);
  r := pg_temp.j(fin, $f$select public.loyalti_grooming_laporan(current_date - 90, current_date)::text$f$);
  perform pg_temp.ok('L14 laporan FINANCE terbatas K1: hanya baris cabang Klinik Satu', jsonb_array_length(r -> 'per_bulan') >= 1 and not exists (select 1 from jsonb_array_elements(r -> 'per_bulan') x where x ->> 'cabang' is distinct from 'Klinik Satu')
     and not exists (select 1 from jsonb_array_elements(r -> 'voucher_rinci') x where x ->> 'cabang' is not null and x ->> 'cabang' <> 'Klinik Satu'), left(r::text, 300));
  perform pg_temp.ok('L15 laporan FINANCE terbatas: meminta cabang lain ditolak', pg_temp.err(fin, $f$select public.loyalti_grooming_laporan(current_date - 30, current_date, 'b0000000-0000-0000-0000-000000000001')$f$, 'LG_AKSES'));
  perform pg_temp.rep($r$delete from public.role_capabilities where role = 'FINANCE'$r$);
  r := pg_temp.j(ow, $f$select public.loyalti_grooming_laporan(current_date - 90, current_date)::text$f$);
  perform pg_temp.ok('L16 laporan OWNER: memuat baris petshop P2 dan Klinik; tanpa nomor HP', exists (select 1 from jsonb_array_elements(r -> 'per_bulan') x where x ->> 'cabang' = 'Petshop Dua') and exists (select 1 from jsonb_array_elements(r -> 'per_bulan') x where x ->> 'cabang' = 'Klinik Satu') and r::text !~ '0812', left(r::text, 300));
  perform pg_temp.ok('L17 laporan: rentang > 800 hari dan terbalik ditolak (LG_TANGGAL)', pg_temp.err(ow, $f$select public.loyalti_grooming_laporan('2024-01-01', '2026-12-30')$f$, 'LG_TANGGAL') and pg_temp.err(ow, $f$select public.loyalti_grooming_laporan('2026-12-30', '2026-11-01')$f$, 'LG_TANGGAL'));
  perform pg_temp.ok('L18 laporan: ADMIN_ONLINE ditolak', pg_temp.q(ao, $f$select public.loyalti_grooming_laporan(current_date - 30, current_date)$f$) like 'ERR:%');
  perform pg_temp.ok('L19 laporan hanya BACA: fungsi STABLE (tidak boleh menulis)', (select provolatile from pg_proc where oid = 'public.loyalti_grooming_laporan(date, date, uuid)'::regprocedure) = 's' and (select provolatile from pg_proc where oid = 'public.loyalti_grooming_info()'::regprocedure) = 's'
     and (select provolatile from pg_proc where oid = 'public.loyalti_grooming_kode(text)'::regprocedure) = 's' and (select provolatile from pg_proc where oid = 'public.loyalti_grooming_potongan(text, uuid, uuid, jsonb)'::regprocedure) = 's');
  -- laporan: dokumen di-void keluar dari hitungan
  r := pg_temp.j(ow, $f$select public.loyalti_grooming_laporan(current_date - 90, current_date)::text$f$);
  perform pg_temp.rep(format($r$update public.invoices set voided_at = now() where visit_id in (select id from public.visits where customer_id = %L)$r$, cx));
  r2 := pg_temp.j(ow, $f$select public.loyalti_grooming_laporan(current_date - 90, current_date)::text$f$);
  perform pg_temp.ok('L20 laporan: setelah 5 invoice pemilik di-void, jumlah stempel di laporan turun tepat 5', (select coalesce(sum((x ->> 'hitungan')::int), 0) from jsonb_array_elements(r -> 'per_bulan') x) - (select coalesce(sum((x ->> 'hitungan')::int), 0) from jsonb_array_elements(r2 -> 'per_bulan') x) = 5, left(r2::text, 200));
  -- sinkron massal: validasi batas dan batas jumlah pemilik
  perform pg_temp.ok('L21 sinkron massal: batas 0 / 501 / null ditolak (LG_BATAS)', pg_temp.err(ow, 'select public.loyalti_grooming_sinkron_massal(0)', 'LG_BATAS') and pg_temp.err(ow, 'select public.loyalti_grooming_sinkron_massal(501)', 'LG_BATAS') and pg_temp.err(ow, 'select public.loyalti_grooming_sinkron_massal(null)', 'LG_BATAS'));
  for n in 1..3 loop i := pg_temp.kd(pg_temp.c(810 + n), 10); end loop;
  r := pg_temp.j(ow, 'select public.loyalti_grooming_sinkron_massal(1)::text');
  perform pg_temp.ok('L22 sinkron massal(1): TEPAT satu pemilik diproses dan masih ada sisa (batas jumlah per panggilan berlaku)', (r ->> 'pemilik_diproses')::int = 1 and (r ->> 'pemilik_tersisa')::int >= 2, r::text);
  r := pg_temp.j(ow, 'select public.loyalti_grooming_sinkron_massal(500)::text');
  perform pg_temp.ok('L23 sinkron massal(500): menghabiskan sisa (pemilik_tersisa 0)', (r ->> 'pemilik_tersisa')::int = 0, r::text);
end $t12$;

-- ═════════════ 13. Pengaturan: validasi yang mengamankan program (minimum, tanggal mulai, ambang, masa voucher) ═════════════
do $t13$
#variable_conflict use_column
declare ow uuid := 'a0000000-0000-0000-0000-000000000001'; k integer := 0; it text := '["e0000000-0000-0000-0000-000000000001"]'; base text;
begin
  update public.loyalti_grooming_setting set aktif = false, nilai_min_stempel = 0;
  perform pg_temp.ok('N01 aktifkan tanpa nilai minimum per stempel (0): ditolak LG_MINIMUM_WAJIB', pg_temp.err(ow, format($f$select public.loyalti_grooming_simpan(%L::jsonb, 'kunci-uji-n01-aa')$f$, '{"aktif": true, "nilai_min_stempel": 0, "tanggal_mulai": "2026-12-01", "item_hitung": ' || it || ', "item_gratis": ' || it || '}'), 'LG_MINIMUM_WAJIB'));
  perform pg_temp.ok('N02 minimum negatif atau > 100.000.000: ditolak LG_MINIMUM', pg_temp.err(ow, $f$select public.loyalti_grooming_simpan('{"nilai_min_stempel": -1}'::jsonb, 'kunci-uji-n02-aa')$f$, 'LG_MINIMUM') and pg_temp.err(ow, $f$select public.loyalti_grooming_simpan('{"nilai_min_stempel": 100000001}'::jsonb, 'kunci-uji-n02-bb')$f$, 'LG_MINIMUM'));
  perform pg_temp.ok('N03 aktivasi tanpa tanggal mulai eksplisit: ditolak LG_MULAI_WAJIB (tidak ada tanggal bawaan)', pg_temp.err(ow, format($f$select public.loyalti_grooming_simpan(%L::jsonb, 'kunci-uji-n03-aa')$f$, '{"aktif": true, "nilai_min_stempel": 20000, "item_hitung": ' || it || ', "item_gratis": ' || it || '}'), 'LG_MULAI_WAJIB'));
  base := pg_temp.q(ow, format($f$select public.loyalti_grooming_simpan(%L::jsonb, 'kunci-uji-n04-aa')::text$f$, '{"aktif": true, "nilai_min_stempel": 20000, "tanggal_mulai": "2026-01-01", "item_hitung": ' || it || ', "item_gratis": ' || it || '}'));
  perform pg_temp.ok('N04 aktivasi lengkap: berhasil; masa voucher kosong = sampai akhir kartu', base not like 'ERR:%' and (select aktif and voucher_hari is null from public.loyalti_grooming_setting), base);
  perform pg_temp.ok('N05a masa voucher 0 / 3651 ditolak (LG_VOUCHER_HARI)', pg_temp.err(ow, $f$select public.loyalti_grooming_simpan('{"voucher_hari": 0}'::jsonb, 'kunci-uji-n05-aa')$f$, 'LG_VOUCHER_HARI') and pg_temp.err(ow, $f$select public.loyalti_grooming_simpan('{"voucher_hari": 3651}'::jsonb, 'kunci-uji-n05-bb')$f$, 'LG_VOUCHER_HARI'));
  base := pg_temp.q(ow, $f$select public.loyalti_grooming_simpan('{"voucher_hari": 45}'::jsonb, 'kunci-uji-n05-cc')::text$f$);
  perform pg_temp.ok('N05b masa voucher 45 diterima dan tersimpan', base not like 'ERR:%' and (select voucher_hari from public.loyalti_grooming_setting) = 45, base);
  base := pg_temp.q(ow, $f$select public.loyalti_grooming_simpan('{"voucher_hari": null}'::jsonb, 'kunci-uji-n06-aa')::text$f$);
  perform pg_temp.ok('N06a masa voucher dikosongkan lagi (null)', base not like 'ERR:%' and (select voucher_hari is null from public.loyalti_grooming_setting), base);
  perform pg_temp.ok('N06b ambang di luar 2..100 ditolak (LG_AMBANG)', pg_temp.err(ow, $f$select public.loyalti_grooming_simpan('{"ambang": 1}'::jsonb, 'kunci-uji-n06-bb')$f$, 'LG_AMBANG') and pg_temp.err(ow, $f$select public.loyalti_grooming_simpan('{"ambang": 101}'::jsonb, 'kunci-uji-n06-cc')$f$, 'LG_AMBANG'));
  base := pg_temp.q(ow, $f$select public.loyalti_grooming_simpan('{"ambang": 4}'::jsonb, 'kunci-uji-n07-aa')::text$f$);
  perform pg_temp.ok('N07a ambang dapat diubah (4)', base not like 'ERR:%' and (select ambang from public.loyalti_grooming_setting) = 4, base);
  base := pg_temp.q(ow, $f$select public.loyalti_grooming_simpan('{"ambang": 6}'::jsonb, 'kunci-uji-n07-bb')::text$f$);
  perform pg_temp.ok('N07b ambang dikembalikan 6', base not like 'ERR:%' and (select ambang from public.loyalti_grooming_setting) = 6, base);
  -- pulihkan pengaturan standar uji (empat item dihitung, tiga item gratis) untuk bagian berikut
  update public.loyalti_grooming_setting set aktif = true, nilai_min_stempel = 1, tanggal_mulai = '2026-01-01', voucher_hari = null, ambang = 6,
    item_hitung = array['e0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000004', 'e0000000-0000-0000-0000-000000000005']::uuid[],
    item_gratis = array['e0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000004']::uuid[];
end $t13$;

-- ═════════════ 14. Kartu: impor, jendela 180 hari, urutan waktu bayar, sah/tidak sah, promo master ═════════════
do $t14$
#variable_conflict use_column
declare ow uuid := 'a0000000-0000-0000-0000-000000000001'; c1 uuid := pg_temp.c(820); c2 uuid := pg_temp.c(821); c3 uuid := pg_temp.c(822); c4 uuid := pg_temp.c(823); c5 uuid := pg_temp.c(824); c6 uuid := pg_temp.c(825); c7 uuid := pg_temp.c(826);
        tamp uuid := clinic_private.lg_tamp(); g integer; i uuid; s1 uuid; s2 uuid; w1 timestamptz; w2 timestamptz; v1 numeric; ev uuid; lv public.loyalti_grooming_voucher; b uuid; iid uuid;
begin
  -- impor: pembatalan (batal_at) mengeluarkan stempel dari kartu
  for g in 1..4 loop insert into public.loyalti_grooming_event(customer_id, sumber, tanggal, waktu, jenis, kunci_impor) values (c1, 'impor', current_date - 40 + g, (current_date - 40 + g)::timestamptz, 'stempel', 'uji14-c1-' || g); end loop;
  perform pg_temp.ok('P01 impor: 4 stempel impor ikut kartu', pg_temp.s(c1) = 4);
  update public.loyalti_grooming_event set batal_at = now(), batal_alasan = 'impor salah' where kunci_impor = 'uji14-c1-1';
  perform pg_temp.ok('P02 impor yang dibatalkan (batal_at) keluar dari kartu (3 stempel), barisnya tetap ada', pg_temp.s(c1) = 3 and (select count(*) from public.loyalti_grooming_event where customer_id = c1) = 4);
  -- event klinik/petshop SEBELUM tanggal mulai program tidak ikut kartu (walau barisnya ada)
  i := pg_temp.dk(c2, '2025-06-01 10:00:00+07'::timestamptz, jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000)));
  select ii.id into iid from public.invoice_items ii where ii.invoice_id = i;
  insert into public.loyalti_grooming_event(customer_id, sumber, dokumen_id, baris_id, tanggal, waktu, jenis, harga) values (c2, 'klinik', i, iid, '2025-06-01', '2025-06-01 10:00:00+07', 'stempel', 60000);
  perform pg_temp.ok('P03 event klinik bertanggal SEBELUM tanggal mulai program (2026-01-01) tidak ikut kartu; impor tidak terikat tanggal mulai', pg_temp.s(c2) = 0
     and (select count(*) from clinic_private.lg_events_sah(c2)) = 0);
  -- jendela 180 hari: batas tepat di loop (hari ke-180 masih satu kartu, hari ke-181 kartu baru)
  insert into public.loyalti_grooming_event(customer_id, sumber, tanggal, waktu, jenis, kunci_impor) values
    (c3, 'impor', '2026-01-10', '2026-01-10 10:00+07', 'stempel', 'uji14-c3-1'), (c3, 'impor', '2026-07-09', '2026-07-09 10:00+07', 'stempel', 'uji14-c3-2'), (c3, 'impor', '2026-07-10', '2026-07-10 10:00+07', 'stempel', 'uji14-c3-3'),
    (pg_temp.c(827), 'impor', '2026-01-10', '2026-01-10 10:00+07', 'stempel', 'uji14-c3b-1'), (pg_temp.c(827), 'impor', '2026-07-09', '2026-07-09 10:00+07', 'stempel', 'uji14-c3b-2');
  perform pg_temp.ok('P04 stempel di hari ke-181 sejak stempel pertama membuka kartu BARU (hanya 1 stempel tersisa; stempel hari ke-180 sudah hangus bersama kartu lama)', pg_temp.s(c3, '2026-07-10') = 1, pg_temp.s(c3, '2026-07-10')::text);
  perform pg_temp.ok('P04b hari ke-180 sejak stempel pertama MASIH satu kartu (2 stempel), hari ke-181 tanpa stempel baru kartu hangus (0)', pg_temp.s(pg_temp.c(827), '2026-07-09') = 2 and pg_temp.s(pg_temp.c(827), '2026-07-10') = 0);
  -- impor 'tebus' tanpa voucher (hasil impor gratis lama): mengeluarkan ambang-1 = 5 stempel tertua
  for g in 1..6 loop insert into public.loyalti_grooming_event(customer_id, sumber, tanggal, waktu, jenis, kunci_impor) values (c4, 'impor', ('2026-11-0' || g)::date, ('2026-11-0' || g || ' 10:00+07')::timestamptz, 'stempel', 'uji14-c4-' || g); end loop;
  insert into public.loyalti_grooming_event(customer_id, sumber, tanggal, waktu, jenis, nilai_gratis, kunci_impor) values (c4, 'impor', '2026-11-07', '2026-11-07 10:00+07', 'tebus', 60000, 'uji14-c4-t');
  perform pg_temp.ok('P05 impor tebus (tanpa voucher) memakai ambang-1 = 5 stempel tertua: 6 stempel + 1 tebus = sisa 1', pg_temp.s(c4, '2026-11-20') = 1);
  -- CS KAMO PUSAT tidak pernah menerima voucher, bahkan bila penerbit dipanggil langsung dengan 5 stempel impor
  for g in 1..5 loop insert into public.loyalti_grooming_event(customer_id, sumber, tanggal, waktu, jenis, kunci_impor) values (tamp, 'impor', ('2026-11-0' || g)::date, ('2026-11-0' || g || ' 10:00+07')::timestamptz, 'stempel', 'uji14-tamp-' || g) on conflict do nothing; end loop;
  perform pg_temp.ok('P06 CS KAMO PUSAT: penerbit voucher tidak menerbitkan (0 voucher walau 5 stempel)', clinic_private.lg_terbit(tamp) = 0 and pg_temp.nvc(tamp) = 0);
  -- urutan waktu BAYAR petshop (bukan waktu dibuat): struk dibuat belakangan tetapi dibayar 200 hari lalu mendahului
  s1 := pg_temp.dp(c5, now(), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000)));
  s2 := pg_temp.dp(c5, now(), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000)));
  perform pg_temp.rep(format($r$update public.sales set created_at = now() - interval '3 days', payments_finalized_at = now() where id = %L$r$, s1));
  perform pg_temp.rep(format($r$update public.sales set created_at = now() - interval '2 days', payments_finalized_at = now() - interval '200 days' where id = %L$r$, s2));
  perform pg_temp.sync(c5);
  perform pg_temp.ok('P07 petshop diproses menurut waktu BAYAR: struk dibayar 200 hari lalu lebih dulu, kartunya hangus sebelum struk hari ini: kartu = 1 (bukan 2)', pg_temp.s(c5) = 1, pg_temp.s(c5)::text);
  -- waktu event monoton per pemilik: dokumen lama yang diproses belakangan tidak mendahului event terakhir
  i := pg_temp.kd(c6, 1); perform pg_temp.sync(c6);
  s2 := pg_temp.kd(c6, 5); perform pg_temp.sync(c6);
  select e.waktu into w1 from public.loyalti_grooming_event e where e.dokumen_id = i limit 1;
  select e.waktu into w2 from public.loyalti_grooming_event e where e.dokumen_id = s2 limit 1;
  perform pg_temp.ok('P08 waktu event MONOTON: dokumen bertanggal lebih lama yang disinkron belakangan tidak mendahului event sebelumnya', w2 >= w1 and w1 is not null and w2 is not null, w1::text || ' / ' || w2::text);
  -- sah: tagihan klinik belum lunas dan struk petshop belum final tidak pernah dihitung (walau event sudah tercatat)
  i := pg_temp.kd(c7, 3); perform pg_temp.sync(c7);
  select e.id into ev from public.loyalti_grooming_event e where e.dokumen_id = i and e.jenis = 'stempel';
  perform pg_temp.rep(format($r$update public.invoices set paid_status = 'Belum Lunas' where id = %L$r$, i));
  perform pg_temp.ok('P09 event klinik dari tagihan yang tidak lagi lunas TIDAK sah (tidak dihitung)', not clinic_private.lg_sah((select e from public.loyalti_grooming_event e where e.id = ev)));
  perform pg_temp.rep(format($r$update public.invoices set paid_status = 'Lunas' where id = %L$r$, i));
  s1 := pg_temp.dp(c7, now() - interval '3 days', jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000)));
  perform pg_temp.sync(c7);
  select e.id into ev from public.loyalti_grooming_event e where e.dokumen_id = s1 and e.jenis = 'stempel';
  perform pg_temp.rep(format($r$update public.sales set payments_finalized_at = null where id = %L$r$, s1));
  perform pg_temp.ok('P10 event petshop dari struk yang belum final TIDAK sah', ev is not null and not clinic_private.lg_sah((select e from public.loyalti_grooming_event e where e.id = ev)));
end $t14$;

-- ═════════════ 15. Refund/retur baris yang DITEBUS tidak mengembalikan kode; promo master dikenali dari daftar kecuali ═════════════
do $t15$
#variable_conflict use_column
declare c1 uuid := pg_temp.c(830); c2 uuid := pg_temp.c(831); c3 uuid := pg_temp.c(832); c4 uuid := pg_temp.c(833); i uuid; d uuid; n integer; lv public.loyalti_grooming_voucher; iid uuid; sid uuid; ev public.loyalti_grooming_event; r text; kec uuid[]; v1 uuid; v2 uuid; cap numeric;
begin
  -- klinik: baris yang ditebus di-refund: peristiwa tebus TETAP sah (uang tidak kembali = kode tetap terpakai)
  for n in 1..5 loop i := pg_temp.kd(c1, 40 - n); end loop; perform pg_temp.sync(c1);
  lv := pg_temp.lv(c1);
  d := pg_temp.dkv(c1, 0, lv.kode, jsonb_build_array(pg_temp.ln1('1', 60000)), 60000, 60000);
  r := pg_temp.strict(d, c1);
  select * into ev from public.loyalti_grooming_event where dokumen_id = d and jenis = 'tebus';
  perform pg_temp.ok('Q01 dasar: kode ditebus pada dokumen klinik', ev.id is not null and clinic_private.lg_sah(ev), r);
  select ii.id into iid from public.invoice_items ii where ii.invoice_id = d limit 1;
  perform pg_temp.rep(format($r$insert into public.clinic_refund_items(refund_id, invoice_item_id, deskripsi, jenis, qty, amount, restock) values (gen_random_uuid(), %L, 'Refund uji', 'jasa', 1, 60000, false)$r$, iid));
  perform pg_temp.ok('Q02 baris yang DITEBUS di-refund: peristiwa tebus tetap sah (kode tidak kembali)', clinic_private.lg_sah((select e from public.loyalti_grooming_event e where e.id = ev.id)));
  -- petshop: retur baris yang ditebus
  for n in 1..5 loop i := pg_temp.dp(c2, now() - (40 - n || ' days')::interval, jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000))); end loop; perform pg_temp.sync(c2);
  lv := pg_temp.lv(c2);
  perform pg_temp.ok('Q03 petshop: kartu 5 stempel menerbitkan voucher', pg_temp.nvc(c2) = 1);
  i := pg_temp.dp(c2, now(), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000)));
  perform pg_temp.rep(format($r$update public.sales set campaign_code = %L, voucher_code = (select v.code from public.vouchers v where v.id = %L), discount = 60000 where id = %L$r$, lv.kode, lv.voucher_id, i));
  perform clinic_private.lg_proses_dok('petshop', i, c2, 'b0000000-0000-0000-0000-000000000001', null, now(), true);
  select * into ev from public.loyalti_grooming_event where dokumen_id = i and jenis = 'tebus';
  perform pg_temp.ok('Q04 petshop: tebus tercatat', ev.id is not null);
  select si.id into sid from public.sale_items si where si.sale_id = i limit 1;
  perform pg_temp.rep(format($r$insert into public.sales_returns(id, no_retur, sale_id, total) values ('f1000000-0000-0000-0000-000000000001', 'RT-LG-Q', %L, 60000)$r$, i));
  perform pg_temp.rep(format($r$insert into public.sales_return_items(return_id, source_line_id, nama, qty, harga) values ('f1000000-0000-0000-0000-000000000001', %L, 'Grooming', 1, 60000)$r$, sid));
  perform pg_temp.ok('Q05 retur baris yang DITEBUS: peristiwa tebus tetap sah', clinic_private.lg_sah((select e from public.loyalti_grooming_event e where e.id = ev.id)));
  -- promo master: promo_id petshop dalam daftar kecuali menandai baris sebagai dikecualikan WALAU potongan melebihi batas master
  perform pg_temp.rep($r$insert into public.promos(id, name, promo_type, is_active, discount_type, discount_value, valid_from, valid_until) values ('f0000000-0000-0000-0000-000000000013', 'B1G1 uji Q', 'diskon_produk', true, 'percent', 50, current_date - 60, current_date + 60) on conflict do nothing$r$);
  perform pg_temp.rep($r$insert into public.promo_items(promo_id, item_id) values ('f0000000-0000-0000-0000-000000000013', 'e0000000-0000-0000-0000-000000000001') on conflict do nothing$r$);
  select promo_kecuali into kec from public.loyalti_grooming_setting;
  update public.loyalti_grooming_setting set promo_kecuali = kec || array['f0000000-0000-0000-0000-000000000013'::uuid];
  i := pg_temp.dp(c3, now() - interval '2 days', jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 40000, 'promo', 'f0000000-0000-0000-0000-000000000013')));
  perform pg_temp.sync(c3);
  perform pg_temp.ok('Q06 petshop: baris ber-promo_id yang ada di daftar dikecualikan DIKECUALIKAN (potongan 40000 > batas master 30000 tidak mengubahnya)', (select count(*) from public.loyalti_grooming_event where dokumen_id = i and alasan = 'promo_dikecualikan' and jenis = 'abaikan') = 1 and pg_temp.s(c3) = 0);
  -- bukti promo master dibaca dari MASTER walau promo sudah dinonaktifkan sesudahnya (dokumen lama tetap dikecualikan)
  perform pg_temp.rep($r$update public.promos set is_active = false where id = 'f0000000-0000-0000-0000-000000000013'$r$);
  cap := clinic_private.lg_promo_cap('b0000000-0000-0000-0000-000000000004', 'e0000000-0000-0000-0000-000000000001', 1, 60000, current_date, array['f0000000-0000-0000-0000-000000000013'::uuid]);
  perform pg_temp.ok('Q07 promo master yang kemudian DINONAKTIFKAN tetap dikenali untuk dokumen bertanggal berlaku (batas 30000)', cap = 30000, cap::text);
  i := pg_temp.dk(c4, now() - interval '2 days', jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 30000)));
  perform pg_temp.sync(c4);
  perform pg_temp.ok('Q08 klinik: baris berpotongan 30000 yang dibenarkan promo master (dikecualikan, sudah nonaktif) tetap DIKECUALIKAN', (select count(*) from public.loyalti_grooming_event where dokumen_id = i and alasan = 'promo_dikecualikan') = 1 and pg_temp.s(c4) = 0);
  update public.loyalti_grooming_setting set promo_kecuali = kec;
  perform pg_temp.rep($r$delete from public.promo_items where promo_id = 'f0000000-0000-0000-0000-000000000013'$r$);
  perform pg_temp.rep($r$delete from public.promos where id = 'f0000000-0000-0000-0000-000000000013'$r$);
end $t15$;

-- ═════════════ 16. Penggolong: nilai gratis dibatasi nilai voucher; dua voucher loyalti pada satu dokumen ditolak; jejak tabel loyalti ═════════════
do $t16$
#variable_conflict use_column
declare c1 uuid := pg_temp.c(840); c2 uuid := pg_temp.c(841); i uuid; n integer; lv public.loyalti_grooming_voucher; lv2 public.loyalti_grooming_voucher; ln jsonb; v numeric; r text;
begin
  -- nilai gratis = min(nilai voucher, harga bersih unit): harga baris dikirim klien Rp500.000 > nilai voucher Rp200.000
  ln := jsonb_build_array(clinic_private.lg_norm_baris('b0000000-0000-0000-0000-000000000004', current_date, 'e0000000-0000-0000-0000-000000000001', 1, 500000, 0, 0, 0, null, null) || jsonb_build_object('baris', 'uji'));
  select k.nilai_gratis into v from clinic_private.lg_klasifikasi(ln, current_date, true, 200000) k where k.jenis = 'tebus';
  perform pg_temp.ok('R01 harga baris Rp500.000 (dikirim klien) > nilai voucher Rp200.000: nilai gratis TIDAK melebihi nilai voucher (200000)', v = 200000, v::text);
  select k.nilai_gratis into v from clinic_private.lg_klasifikasi(ln, current_date, true, 800000) k where k.jenis = 'tebus';
  perform pg_temp.ok('R02 nilai voucher lebih besar dari harga bersih unit: nilai gratis = harga unit (500000)', v = 500000, v::text);
  -- dua voucher loyalti berbeda pada satu dokumen (voucher mentah A + kode kampanye B)
  for n in 1..5 loop i := pg_temp.kd(c1, 40 - n); end loop; perform pg_temp.sync(c1); lv := pg_temp.lv(c1);
  for n in 1..5 loop i := pg_temp.kd(c2, 40 - n); end loop; perform pg_temp.sync(c2); lv2 := pg_temp.lv(c2);
  i := pg_temp.kd(c1, 0);
  perform pg_temp.rep(format($r$update public.invoices set voucher_code = (select v.code from public.vouchers v where v.id = %L), campaign_code = %L where id = %L$r$, lv.voucher_id, lv2.kode, i));
  r := pg_temp.sx(format($f$select clinic_private.lg_voucher_dok('klinik', %L)$f$, i));
  perform pg_temp.ok('R03b sinkron malas TIDAK diracuni dokumen berkode ganda: dokumen dihitung biasa, tidak ada galat, tidak ada tebus', coalesce(pg_temp.sx(format($f$select clinic_private.lg_sinkron(%L)$f$, c1)), '') not like 'ERR:%' and not exists (select 1 from public.loyalti_grooming_event e where e.dokumen_id = i and e.jenis = 'tebus'), pg_temp.sx(format($f$select clinic_private.lg_sinkron(%L)$f$, c1)));
  perform pg_temp.ok('R03 satu dokumen membawa DUA voucher loyalti berbeda (kode voucher A + kode kampanye B): ditolak LG_VOUCHER_GANDA', r like 'ERR:%LG_VOUCHER_GANDA%', r);
  -- jejak: voucher batal tidak dapat dihidupkan, voucher tidak dapat dihapus, ikatan stempel tidak dapat diaktifkan lagi (bahkan oleh superuser tanpa RLS)
  perform pg_temp.rep(format($r$update public.loyalti_grooming_voucher set status = 'batal', batal_at = now(), batal_alasan = 'uji jejak' where id = %L$r$, lv.id));
  perform pg_temp.rep(format($r$update public.loyalti_grooming_voucher_stempel set aktif = false where voucher_id = %L$r$, lv.id));
  r := pg_temp.sx(format($f$update public.loyalti_grooming_voucher set status = 'aktif' where id = %L$f$, lv.id));
  perform pg_temp.ok('R04 voucher batal tidak dapat dihidupkan kembali (LG_JEJAK)', r like 'ERR:%LG_JEJAK%', r);
  r := pg_temp.sx(format($f$delete from public.loyalti_grooming_voucher where id = %L$f$, lv2.id));
  perform pg_temp.ok('R05 voucher loyalti tidak dapat dihapus (LG_JEJAK: ... tidak dapat dihapus; bukan pesan ubah-isi dari penjaga kedua)', r like 'ERR:%LG_JEJAK: voucher loyalti tidak dapat dihapus%', r);
  r := pg_temp.sx(format($f$update public.loyalti_grooming_voucher_stempel set aktif = true where voucher_id = %L$f$, lv.id));
  perform pg_temp.ok('R06 ikatan stempel yang dinonaktifkan tidak dapat diaktifkan lagi (LG_JEJAK)', r like 'ERR:%LG_JEJAK%', r);
  r := pg_temp.sx(format($f$update public.loyalti_grooming_voucher set kode = 'LYL-ZZZZ-ZZZZ' where id = %L$f$, lv2.id));
  perform pg_temp.ok('R07 isi voucher loyalti (kode) tidak dapat diubah (LG_JEJAK)', r like 'ERR:%LG_JEJAK%', r);
end $t16$;


-- ═════════════ 9. Baris voucher / kode kampanye loyalti terkunci (Owner/Admin sekalipun), tabel mesin lama tidak dapat dipalsukan ═════════════
do $t9$
#variable_conflict use_column
declare ow uuid := 'a0000000-0000-0000-0000-000000000001'; ad uuid := 'a0000000-0000-0000-0000-000000000002'; st uuid := 'a0000000-0000-0000-0000-000000000005'; c1 uuid := pg_temp.c(100); i uuid; n integer; lv public.loyalti_grooming_voucher; r text; vid uuid; cid uuid; nv integer; v0 public.vouchers;
begin
  for n in 1..5 loop i := pg_temp.kd(c1, 30 - n); end loop; perform pg_temp.sync(c1);
  lv := pg_temp.lv(c1); vid := lv.voucher_id; cid := lv.campaign_code_id;
  -- STAFF: tidak dapat membuat / mengubah / menghapus voucher maupun kode kampanye (RLS lama)
  r := pg_temp.q(st, $f$insert into public.vouchers(code, tipe, nilai, customer_id) values ('PALSU1', 'nominal', 1000000, null)$f$);
  perform pg_temp.ok('J01 STAFF tidak dapat menyisipkan voucher (RLS)', r like 'ERR:42501%', r);
  r := pg_temp.q(st, format($f$insert into public.campaign_codes(code, voucher_id, max_uses) values ('LYL-PALS-U123', %L, null)$f$, vid));
  perform pg_temp.ok('J02 STAFF tidak dapat menyisipkan kode kampanye ke voucher loyalti (RLS)', r like 'ERR:42501%', r);
  r := pg_temp.q(st, format($f$update public.vouchers set nilai = 1, customer_id = null where id = %L$f$, vid));
  perform pg_temp.ok('J03 STAFF tidak dapat mengubah voucher loyalti (RLS: nol baris berubah)', (select nilai from public.vouchers where id = vid) = 200000 and (select customer_id from public.vouchers where id = vid) = c1, r);
  perform pg_temp.q(st, format($f$delete from public.campaign_codes where id = %L$f$, cid));
  perform pg_temp.ok('J04 STAFF tidak dapat menghapus kode kampanye loyalti (RLS: baris tetap ada)', exists (select 1 from public.campaign_codes where id = cid));
  -- OWNER (RLS mengizinkan) tetap tidak dapat mengubah baris loyalti: penjaga LG_VOUCHER_TERKUNCI
  r := pg_temp.q(ow, format($f$update public.vouchers set nilai = 999999 where id = %L$f$, vid));
  perform pg_temp.ok('J05 OWNER mengubah nilai voucher loyalti: ditolak LG_VOUCHER_TERKUNCI', r like 'ERR:42501:LG_VOUCHER_TERKUNCI%', r);
  r := pg_temp.q(ow, format($f$update public.vouchers set customer_id = null where id = %L$f$, vid));
  perform pg_temp.ok('J06 OWNER melepas ikatan pemilik voucher loyalti: ditolak', r like 'ERR:42501:LG_VOUCHER_TERKUNCI%', r);
  r := pg_temp.q(ow, format($f$update public.vouchers set valid_until = current_date + 5000 where id = %L$f$, vid));
  perform pg_temp.ok('J07 OWNER memperpanjang masa berlaku voucher loyalti: ditolak', r like 'ERR:42501:LG_VOUCHER_TERKUNCI%', r);
  r := pg_temp.q(ow, format($f$update public.campaign_codes set max_uses = null where id = %L$f$, cid));
  perform pg_temp.ok('J08 OWNER membuang batas sekali-pakai kode kampanye loyalti: ditolak', r like 'ERR:42501:LG_VOUCHER_TERKUNCI%', r);
  r := pg_temp.q(ow, format($f$update public.campaign_codes set code = 'LYL-AAAA-AAAA' where id = %L$f$, cid));
  perform pg_temp.ok('J09 OWNER mengganti kode kampanye loyalti: ditolak', r like 'ERR:42501:LG_VOUCHER_TERKUNCI%', r);
  r := pg_temp.q(ow, format($f$delete from public.vouchers where id = %L$f$, vid));
  perform pg_temp.ok('J10 OWNER menghapus voucher loyalti: ditolak (penjaga, dan FK)', r like 'ERR:%' and exists (select 1 from public.vouchers where id = vid), r);
  r := pg_temp.q(ow, format($f$delete from public.campaign_codes where id = %L$f$, cid));
  perform pg_temp.ok('J11 OWNER menghapus kode kampanye loyalti: ditolak', r like 'ERR:42501:LG_VOUCHER_TERKUNCI%' and exists (select 1 from public.campaign_codes where id = cid), r);
  r := pg_temp.q(ow, format($f$insert into public.campaign_codes(code, voucher_id, max_uses) values ('LYL-ALIAS-001', %L, null)$f$, vid));
  perform pg_temp.ok('J12 OWNER menambah ALIAS kode tak terbatas ke voucher loyalti: ditolak', r like 'ERR:42501:LG_VOUCHER_TERKUNCI%', r);
  r := pg_temp.q(ow, format($f$update public.vouchers set is_active = true, valid_until = current_date + 1 where id = %L$f$, vid));
  perform pg_temp.ok('J13 OWNER mengaktifkan/mengubah sekaligus: ditolak', r like 'ERR:42501:LG_VOUCHER_TERKUNCI%', r);
  -- mesin lama untuk voucher BIASA tetap berfungsi (tidak ada regresi)
  r := pg_temp.q(ow, $f$insert into public.vouchers(code, tipe, nilai) values ('HEMATUJI', 'nominal', 5000) returning id::text$f$);
  perform pg_temp.ok('J14 OWNER membuat voucher biasa: tetap bisa', r not like 'ERR:%', r);
  r := pg_temp.q(ow, $f$update public.vouchers set nilai = 6000 where code = 'HEMATUJI' returning id::text$f$);
  perform pg_temp.ok('J15 OWNER mengubah voucher biasa: tetap bisa', r not like 'ERR:%' and (select nilai from public.vouchers where code = 'HEMATUJI') = 6000, r);
  r := pg_temp.q(ow, $f$insert into public.campaign_codes(code, voucher_id, max_uses) select 'HEMATUJI-A', id, 3 from public.vouchers where code = 'HEMATUJI' returning id::text$f$);
  perform pg_temp.ok('J16 OWNER membuat kode kampanye biasa: tetap bisa', r not like 'ERR:%', r);
  r := pg_temp.q(ow, $f$delete from public.campaign_codes where code = 'HEMATUJI-A' returning id::text$f$);
  r := pg_temp.q(ow, $f$delete from public.vouchers where code = 'HEMATUJI' returning id::text$f$);
  perform pg_temp.ok('J17 OWNER menghapus voucher biasa: tetap bisa', r not like 'ERR:%' and not exists (select 1 from public.vouchers where code = 'HEMATUJI'), r);
  -- menonaktifkan SAJA (penyapu kedaluwarsa / pemilik) diizinkan; sinkron membatalkan voucher itu (dinonaktifkan sengaja)
  r := pg_temp.q(ow, format($f$update public.vouchers set is_active = false where id = %L returning id::text$f$, vid));
  perform pg_temp.ok('J18 OWNER hanya menonaktifkan voucher loyalti (masih berlaku): diizinkan', r not like 'ERR:%' and not (select is_active from public.vouchers where id = vid), r);
  perform pg_temp.sync(c1);
  perform pg_temp.ok('J19 sinkron: voucher yang dinonaktifkan sengaja = batal (dinonaktifkan), kode kampanye ikut nonaktif; stempel bebas lagi sehingga kode PENGGANTI terbit', (select status from public.loyalti_grooming_voucher where id = lv.id) = 'batal' and (select batal_alasan from public.loyalti_grooming_voucher where id = lv.id) = 'dinonaktifkan'
     and pg_temp.nvc(c1) = 2 and not (select is_active from public.campaign_codes where id = cid));
  r := pg_temp.q(ow, format($f$update public.vouchers set is_active = true where id = %L$f$, vid));
  perform pg_temp.ok('J20 mengaktifkan kembali voucher batal: ditolak', r like 'ERR:42501:LG_VOUCHER_TERKUNCI%', r);
  -- penyapu kedaluwarsa otomatis boleh menonaktifkan voucher loyalti yang lewat tanggal
  lv := pg_temp.lv(c1, 2);
  perform pg_temp.rep(format($r$update public.loyalti_grooming_voucher set berlaku_dari = current_date - 9, berlaku_sampai = current_date - 2 where id = %L$r$, lv.id));
  perform pg_temp.rep(format($r$update public.vouchers set valid_from = current_date - 9, valid_until = current_date - 2 where id = %L$r$, lv.voucher_id));
  r := pg_temp.q(st, $f$select public.nonaktifkan_promo_kadaluarsa()::text$f$);
  perform pg_temp.ok('J21 penyapu kedaluwarsa (dipanggil kasir) tidak terhalang penjaga: voucher loyalti kedaluwarsa dinonaktifkan', r not like 'ERR:%' and not (select is_active from public.vouchers where id = lv.voucher_id), r);
  perform pg_temp.ok('J22 klien tidak dapat membaca/menulis tabel loyalti maupun izin', pg_temp.q(st, 'select count(*)::text from public.loyalti_grooming_voucher') like 'ERR:42501%' and pg_temp.q(ow, 'select count(*)::text from public.loyalti_grooming_voucher_stempel') like 'ERR:42501%'
     and pg_temp.q(ow, 'select count(*)::text from clinic_private.lg_izin') like 'ERR:42501%' and pg_temp.q(ow, $f$insert into clinic_private.lg_izin(xid) values ('1')$f$) like 'ERR:42501%');
  perform pg_temp.ok('J23 izin transaksi tidak tersisa sesudah fungsi pemilik selesai', (select count(*) from clinic_private.lg_izin) = 0);
  -- palsu: Owner mencoba menempelkan izin sendiri lewat set_config (GUC) tidak berpengaruh
  r := pg_temp.q(ow, format($f$select set_config('lg.izin', '1', true); update public.vouchers set nilai = 5 where id = %L$f$, (pg_temp.lv(c1, 2)).voucher_id));
  perform pg_temp.ok('J24 GUC buatan klien bukan izin: tetap ditolak', r like 'ERR:%', r);
end $t9$;

-- ═════════════ 10. RPC batalkan, laporan, status ═════════════
do $t10$
#variable_conflict use_column
declare ow uuid := 'a0000000-0000-0000-0000-000000000001'; ad uuid := 'a0000000-0000-0000-0000-000000000002'; st uuid := 'a0000000-0000-0000-0000-000000000005'; fin uuid := 'a0000000-0000-0000-0000-000000000004'; c1 uuid := pg_temp.c(110); c2 uuid := pg_temp.c(111); i uuid; n integer; lv public.loyalti_grooming_voucher; r text; lap jsonb; d uuid; stc uuid := 'a0000000-0000-0000-0000-00000000000a';
begin
  for n in 1..5 loop i := pg_temp.kd(c1, 30 - n); end loop; perform pg_temp.sync(c1);
  for n in 1..5 loop i := pg_temp.kd(c2, 30 - n); end loop; perform pg_temp.sync(c2);
  lv := pg_temp.lv(c1);
  perform pg_temp.ok('K01 STAFF tidak dapat membatalkan voucher loyalti', pg_temp.err(st, format($f$select public.loyalti_grooming_batalkan(%L, 'salah terbit uji', 'batal-uji-0001')$f$, lv.kode), 'LG_AKSES'));
  perform pg_temp.ok('K02 FINANCE tidak dapat membatalkan', pg_temp.err(fin, format($f$select public.loyalti_grooming_batalkan(%L, 'salah terbit uji', 'batal-uji-0002')$f$, lv.kode), 'LG_AKSES'));
  perform pg_temp.ok('K03 alasan wajib', pg_temp.err(ow, format($f$select public.loyalti_grooming_batalkan(%L, 'x', 'batal-uji-0003')$f$, lv.kode), 'LG_ALASAN'));
  perform pg_temp.ok('K04 kode tidak ada ditolak', pg_temp.err(ow, $f$select public.loyalti_grooming_batalkan('LYL-ZZZZ-ZZZZ', 'salah terbit uji', 'batal-uji-0004')$f$, 'LG_VOUCHER_TIDAK_ADA'));
  r := pg_temp.q(ad, format($f$select public.loyalti_grooming_batalkan(%L, 'kode bocor ke orang lain', 'batal-uji-0005')::text$f$, lv.kode));
  perform pg_temp.ok('K05 ADMIN membatalkan: batal, voucher master + kode kampanye nonaktif, audit tercatat', r not like 'ERR:%' and (select status from public.loyalti_grooming_voucher where id = lv.id) = 'batal' and not (select is_active from public.vouchers where id = lv.voucher_id)
     and not (select is_active from public.campaign_codes where id = lv.campaign_code_id) and exists (select 1 from public.loyalti_grooming_audit where request_key = 'batal-uji-0005' and aksi = 'batal_voucher'), r);
  r := pg_temp.q(ad, format($f$select public.loyalti_grooming_batalkan(%L, 'kode bocor ke orang lain', 'batal-uji-0005')::text$f$, lv.kode));
  perform pg_temp.ok('K06 kunci permintaan sama: idempoten (ulang=true)', r like '%"ulang": true%', r);
  r := pg_temp.q(ad, format($f$select public.loyalti_grooming_batalkan(%L, 'kode bocor ke orang lain', 'batal-uji-0006')::text$f$, lv.kode));
  perform pg_temp.ok('K07 batal dua kali: ditolak LG_VOUCHER_BATAL', r like 'ERR:%LG_VOUCHER_BATAL%', r);
  perform pg_temp.sync(c1);
  perform pg_temp.ok('K08 sesudah pembatalan Owner/Admin kode PENGGANTI terbit (stempel bebas lagi; dipakai untuk kode bocor/salah)', pg_temp.nvc(c1) = 2 and (pg_temp.lv(c1, 2)).kode is distinct from lv.kode);
  -- voucher yang sudah ditebus tidak dapat dibatalkan
  lv := pg_temp.lv(c2);
  d := pg_temp.dkv(c2, 0, lv.kode, jsonb_build_array(pg_temp.ln1('1', 60000)), 60000, 60000);
  r := pg_temp.strict(d, c2);
  r := pg_temp.q(ow, format($f$select public.loyalti_grooming_batalkan(%L, 'coba batal sesudah tebus', 'batal-uji-0007')::text$f$, lv.kode));
  perform pg_temp.ok('K09 voucher yang sudah ditebus tidak dapat dibatalkan (LG_VOUCHER_SUDAH_DIPAKAI)', r like 'ERR:%LG_VOUCHER_SUDAH_DIPAKAI%', r);
  -- laporan
  lap := pg_temp.j(fin, $f$select public.loyalti_grooming_laporan(current_date - 400, current_date)::text$f$);
  perform pg_temp.ok('K10 laporan (FINANCE): memuat per_bulan, voucher_rinci bertanda jenis=loyalti dengan status batal/ditebus/aktif, anomali, tanpa nomor HP',
     jsonb_typeof(lap -> 'per_bulan') = 'array' and exists (select 1 from jsonb_array_elements(lap -> 'voucher_rinci') x where x ->> 'jenis' = 'loyalti' and x ->> 'status' = 'ditebus')
     and exists (select 1 from jsonb_array_elements(lap -> 'voucher_rinci') x where x ->> 'status' = 'batal') and lap ? 'anomali' and lap::text !~ '0812[0-9]{4}' and lap::text !~ 'phone', left(lap::text, 300));
  perform pg_temp.ok('K11 laporan: STAFF ditolak', pg_temp.err(st, $f$select public.loyalti_grooming_laporan(current_date - 30, current_date)$f$, 'LG_AKSES'));
  perform pg_temp.ok('K12 laporan: nilai ditebus tercatat (60000) dan voucher_ditebus >= 1', (select coalesce(sum((x ->> 'nilai_ditebus')::numeric), 0) from jsonb_array_elements(lap -> 'per_bulan') x) >= 60000 and (select coalesce(sum((x ->> 'voucher_ditebus')::int), 0) from jsonb_array_elements(lap -> 'per_bulan') x) >= 1);
  perform pg_temp.ok('K13 laporan: rentang > 800 hari ditolak; STAFF cabang terbatas tidak boleh', pg_temp.err(fin, $f$select public.loyalti_grooming_laporan(current_date - 900, current_date)$f$, 'LG_TANGGAL') and pg_temp.err(stc, $f$select public.loyalti_grooming_laporan(current_date - 30, current_date)$f$, 'LG_AKSES'));
  -- status: voucher batal/ditebus tidak tampil
  r := pg_temp.q(st, format($f$select public.loyalti_grooming_status(%L)::text$f$, c2));
  perform pg_temp.ok('K14 status: voucher yang sudah ditebus tidak tampil sebagai kode aktif', (r::jsonb -> 'voucher') = '[]'::jsonb, r);
  r := pg_temp.q(st, format($f$select public.loyalti_grooming_status(%L)::text$f$, c1));
  perform pg_temp.ok('K15 status: hanya kode pengganti yang tampil (kode batal tidak)', jsonb_array_length(r::jsonb -> 'voucher') = 1 and (r::jsonb -> 'voucher' -> 0 ->> 'kode') = (pg_temp.lv(c1, 2)).kode, r);
  -- tombol sinkron massal hanya peran pengelola
  perform pg_temp.ok('K16 sinkron massal: STAFF ditolak, FINANCE boleh', pg_temp.err(st, $f$select public.loyalti_grooming_sinkron_massal(10)$f$, 'LG_AKSES') and pg_temp.q(fin, $f$select public.loyalti_grooming_sinkron_massal(10)::text$f$) not like 'ERR:%', pg_temp.q(fin, $f$select public.loyalti_grooming_sinkron_massal(10)::text$f$));
end $t10$;


-- ═════════════ 10b. RPC jumlah potongan (satu penggolong; dipakai aplikasi agar diskon nota pas) ═════════════
do $t10b$
#variable_conflict use_column
declare ow uuid := 'a0000000-0000-0000-0000-000000000001'; st uuid := 'a0000000-0000-0000-0000-000000000005'; c1 uuid := pg_temp.c(120); i uuid; n integer; lv public.loyalti_grooming_voucher; r text; br uuid;
begin
  for n in 1..5 loop i := pg_temp.kd(c1, 30 - n); end loop; perform pg_temp.sync(c1);
  lv := pg_temp.lv(c1); br := 'b0000000-0000-0000-0000-000000000004';
  r := pg_temp.q(st, format($f$select public.loyalti_grooming_potongan(%L, %L, %L, %L::jsonb)::text$f$, lv.kode, c1, br,
     jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000001', 'qty', 1, 'harga', 60000), jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000002', 'qty', 1, 'harga', 40000))::text));
  perform pg_temp.ok('J30 jumlah potongan: baris layak termurah (40000), bukan nilai voucher 200000 dan bukan seluruh nota', r like '%"potongan": 40000%' and r like '%"loyalti": true%', r);
  r := pg_temp.q(st, format($f$select public.loyalti_grooming_potongan(%L, %L, %L, %L::jsonb)::text$f$, 'HEMATUJI', c1, br, '[]'));
  perform pg_temp.ok('J31 kode biasa: loyalti=false (aplikasi tidak membatasi)', r like '%"loyalti": false%', r);
  r := pg_temp.q(st, format($f$select public.loyalti_grooming_potongan(%L, %L, %L, %L::jsonb)::text$f$, lv.kode, c1, br, '[{"item_id":"e0000000-0000-0000-0000-000000000009","qty":1,"harga":99000}]'));
  perform pg_temp.ok('J32 keranjang tanpa baris layak: potongan 0', r like '%"potongan": 0%', r);
  perform pg_temp.ok('J33 tanpa login ditolak, cabang asing ditolak', pg_temp.q(null, format($f$select public.loyalti_grooming_potongan(%L, %L, %L, '[]')::text$f$, lv.kode, c1, br)) like 'ERR:%' and pg_temp.q(st, format($f$select public.loyalti_grooming_potongan(%L, %L, null, '[]')::text$f$, lv.kode, c1)) like 'ERR:%');
end $t10b$;

-- ═════════════ 11. Akhir: ringkasan ═════════════
select case when ok then 'PASS' else 'FAIL' end || E'\t' || name || case when ok then '' else E'\t' || coalesce(info, '') end from pg_temp.res order by n;
rollback;
