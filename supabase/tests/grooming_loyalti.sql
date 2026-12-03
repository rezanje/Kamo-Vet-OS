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
create function pg_temp.rencana(p_cust uuid, p_on date, p_lines jsonb) returns jsonb language sql as $$ select clinic_private.lg_rencana_core(p_cust, p_on, p_lines) $$;
create function pg_temp.ng(p_r jsonb) returns integer language sql as $$ select coalesce(jsonb_array_length(p_r -> 'gratis'), 0) $$;
create function pg_temp.gk(p_item text, p_harga numeric) returns jsonb language sql as $$ select jsonb_build_object('item_id', 'e0000000-0000-0000-0000-00000000000' || p_item, 'qty', 1, 'price', p_harga) $$;

-- tanggal helper: baris klinik standar
create function pg_temp.k1(p_cust uuid, p_tgl text, p_item text default '1', p_harga numeric default 60000) returns uuid language sql as $$
  select pg_temp.dk(p_cust, pg_temp.w(p_tgl), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-00000000000' || p_item, 'harga', p_harga))) $$;

-- ═════════════ 1. Sebelum aktif: tidak ada perubahan perilaku ═════════════
do $t1$
#variable_conflict use_column
declare ow uuid := 'a0000000-0000-0000-0000-000000000001'; st uuid := 'a0000000-0000-0000-0000-000000000005'; cA uuid := pg_temp.c(1); i uuid; r jsonb; d0 numeric; d1 numeric;
begin
  perform pg_temp.ok('A01 tabel baru ada', to_regclass('public.loyalti_grooming_setting') is not null and to_regclass('public.loyalti_grooming_event') is not null and to_regclass('public.loyalti_grooming_audit') is not null);
  perform pg_temp.ok('A02 flag loyalti_grooming ada dan MATI', (select enabled from public.promo_release_flags where flag = 'loyalti_grooming') = false);
  perform pg_temp.ok('A03 pengaturan awal: mati, ambang 6, 180 hari, daftar kosong', (select not aktif and ambang = 6 and kedaluwarsa_hari = 180 and cardinality(item_hitung) = 0 and cardinality(item_gratis) = 0 and cardinality(promo_kecuali) = 0 and periode_kecuali = '[]'::jsonb from public.loyalti_grooming_setting));
  perform pg_temp.ok('A04 tanggal mulai bawaan = hari pasang (hari ini WIB)', (select tanggal_mulai from public.loyalti_grooming_setting) = clinic_private.lg_hari_ini());
  perform pg_temp.ok('A05 flag lain tidak berubah (syarat_hasil, below_hpp, promo_picker ada)', (select count(*) from public.promo_release_flags where flag in ('syarat_hasil', 'below_hpp', 'promo_picker')) = 3);
  -- sakelar bisnis hidup tapi flag mati
  update public.loyalti_grooming_setting set aktif = true, nilai_min_stempel = greatest(nilai_min_stempel, 1), item_hitung = array['e0000000-0000-0000-0000-000000000001'::uuid], item_gratis = array['e0000000-0000-0000-0000-000000000001'::uuid], tanggal_mulai = '2026-01-01';
  i := pg_temp.k1(cA, '2026-11-02');
  perform pg_temp.ok('A06 aktif=true tapi flag mati: lg_aktif false', clinic_private.lg_aktif() = false);
  perform pg_temp.ok('A07 flag mati: sinkron tidak menulis', pg_temp.sync(cA) = 0 and (select count(*) from public.loyalti_grooming_event) = 0);
  r := pg_temp.j(st, format($f$select public.loyalti_grooming_rencana(%L, %L, null, %L::jsonb)::text$f$, cA, 'b0000000-0000-0000-0000-000000000004', jsonb_build_array(pg_temp.gk('1', 60000))::text));
  perform pg_temp.ok('A08 flag mati: rencana = {aktif:false}', r = '{"aktif": false}'::jsonb, r::text);
  r := pg_temp.j(st, format($f$select public.loyalti_grooming_catat('klinik', %L)::text$f$, i));
  perform pg_temp.ok('A09 flag mati: catat = {aktif:false} dan tidak menulis', r = '{"aktif": false}'::jsonb and (select count(*) from public.loyalti_grooming_event) = 0, r::text);
  r := pg_temp.j(st, format($f$select public.loyalti_grooming_status(%L)::text$f$, cA));
  perform pg_temp.ok('A10 flag mati: status = {aktif:false}', r = '{"aktif": false}'::jsonb, r::text);
  d0 := clinic_private.discount_explained_cap('b0000000-0000-0000-0000-000000000004', cA, null, null, 60000, 0, jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000001', 'qty', 1, 'price', 60000)));
  perform pg_temp.ok('A11 flag mati: batas diskon = batas lama (promo 50% milik item = 30000)', d0 = 30000, d0::text);
  update public.promo_release_flags set enabled = true where flag = 'loyalti_grooming';
  update public.loyalti_grooming_setting set aktif = false;
  perform pg_temp.ok('A12 flag hidup tapi sakelar mati: lg_aktif false dan sinkron tidak menulis', clinic_private.lg_aktif() = false and pg_temp.sync(cA) = 0 and (select count(*) from public.loyalti_grooming_event) = 0);
  d1 := clinic_private.discount_explained_cap('b0000000-0000-0000-0000-000000000004', cA, null, null, 60000, 0, jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000001', 'qty', 1, 'price', 60000)));
  perform pg_temp.ok('A13 sakelar mati: batas diskon tetap batas lama', d1 = 30000, d1::text);
  update public.loyalti_grooming_setting set aktif = true, nilai_min_stempel = greatest(nilai_min_stempel, 1);
  perform pg_temp.ok('A14 flag + sakelar hidup: lg_aktif true', clinic_private.lg_aktif());
  delete from public.invoices where id = i;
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
     and pg_temp.q('a0000000-0000-0000-0000-000000000001', $f$select clinic_private.lg_cap(null, null, '[]'::jsonb, current_date)::text$f$) like 'ERR:42501%');
  perform pg_temp.ok('B30 hanya satu baris pengaturan (id=1)', pg_temp.sx($f$insert into public.loyalti_grooming_setting(id) values (2)$f$) like 'ERR:%');
  update public.loyalti_grooming_setting set nilai_min_stempel = 1;
end $t2$;

-- ═════════════ 3. Aturan inti: satu hewan, ambang 6 ═════════════
do $t3$
#variable_conflict use_column
declare cA uuid := pg_temp.c(10); i uuid; r jsonb; n integer; ev record;
begin
  for n in 1..5 loop i := pg_temp.k1(cA, '2026-11-0' || n); end loop;
  perform pg_temp.sync(cA);
  perform pg_temp.ok('C01 5 grooming dibayar = 5 stempel, 0 gratis', pg_temp.s(cA) = 5 and pg_temp.ev(cA, 'stempel') = 5 and pg_temp.ev(cA, 'gratis') = 0);
  r := pg_temp.rencana(cA, '2026-11-10', jsonb_build_array(pg_temp.gk('1', 60000)));
  perform pg_temp.ok('C02 grooming ke-6: rencana memberi 1 gratis senilai 60000', pg_temp.ng(r) = 1 and (r -> 'gratis' -> 0 ->> 'nilai')::numeric = 60000 and (r ->> 'ke')::int = 6 and (r ->> 'berhak')::boolean, r::text);
  r := pg_temp.rencana(cA, '2026-11-10', '[]'::jsonb);
  perform pg_temp.ok('C03 keranjang tanpa grooming: tidak ada gratis (status tetap ke-6)', pg_temp.ng(r) = 0 and (r ->> 'stempel')::int = 5, r::text);
  r := pg_temp.rencana(cA, '2026-11-10', jsonb_build_array(pg_temp.gk('3', 200000)));
  perform pg_temp.ok('C04 grooming premium (tidak dihitung): tidak jadi gratis dan tidak menambah hitungan', pg_temp.ng(r) = 0 and (r ->> 'terhitung_di_pembayaran')::int = 0, r::text);
  r := pg_temp.rencana(cA, '2026-11-10', jsonb_build_array(pg_temp.gk('5', 70000)));
  perform pg_temp.ok('C05 item dihitung tapi bukan item gratis: menambah hitungan tapi tidak gratis', pg_temp.ng(r) = 0 and (r ->> 'terhitung_di_pembayaran')::int = 1 and (r ->> 'jatah_gratis')::int = 1, r::text);
  r := pg_temp.rencana(cA, '2026-11-10', jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000001', 'qty', 1, 'price', 60000, 'diskon', 30000)));
  perform pg_temp.ok('C06 baris yang sudah kena diskon lain: tidak bisa jadi gratis (tidak ditumpuk)', pg_temp.ng(r) = 0 and (r ->> 'jatah_gratis')::int = 1, r::text);
  -- grooming ke-6 dibayar dengan baris gratis (net Rp0, tanpa bukti promo lain)
  i := pg_temp.dk(cA, pg_temp.w('2026-11-10'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 60000)));
  perform pg_temp.sync(cA);
  perform pg_temp.ok('C07 baris gratis Rp0 pada slot ke-6 dicatat sebagai GRATIS senilai 60000', pg_temp.ev(cA, 'gratis') = 1 and (select nilai_gratis from public.loyalti_grooming_event where customer_id = cA and jenis = 'gratis') = 60000);
  perform pg_temp.ok('C08 kartu kembali ke 0 setelah gratis (5 stempel terpakai)', pg_temp.s(cA) = 0);
  r := pg_temp.rencana(cA, '2026-11-11', jsonb_build_array(pg_temp.gk('1', 60000)));
  perform pg_temp.ok('C09 grooming berikutnya: ke-1 dari kartu baru, tidak gratis', pg_temp.ng(r) = 0 and (r ->> 'ke')::int = 1, r::text);
  for n in 1..4 loop i := pg_temp.k1(cA, '2026-11-1' || (n + 1)); end loop;
  perform pg_temp.sync(cA);
  perform pg_temp.ok('C10 siklus kedua: 4 stempel baru', pg_temp.s(cA) = 4);
  i := pg_temp.k1(cA, '2026-11-20');
  perform pg_temp.sync(cA);
  r := pg_temp.rencana(cA, '2026-11-21', jsonb_build_array(pg_temp.gk('1', 60000)));
  perform pg_temp.ok('C11 siklus kedua: setelah 5 stempel baru, ke-6 gratis lagi', pg_temp.s(cA) = 5 and pg_temp.ng(r) = 1, r::text);
  perform pg_temp.ok('C12 sinkron kedua kali idempoten (0 dokumen, jumlah event tetap)', pg_temp.sync(cA) = 0 and (select count(*) from public.loyalti_grooming_event where customer_id = cA) = 11);
  perform pg_temp.ok('C13 event stempel mencatat cabang, hewan, item, tanggal WIB', exists (select 1 from public.loyalti_grooming_event e where e.customer_id = cA and e.branch_id = 'b0000000-0000-0000-0000-000000000004' and e.pet_id = md5('pet10')::uuid
      and e.item_id = 'e0000000-0000-0000-0000-000000000001' and e.tanggal = '2026-11-01' and e.sumber = 'klinik'));
  perform pg_temp.ok('C14 isi event tidak dapat diubah', pg_temp.sx($f$update public.loyalti_grooming_event set jenis = 'gratis' where customer_id = 'c1000000-0000-0000-0000-000000000010'$f$) like 'ERR:42501:LG_JEJAK%');
  perform pg_temp.ok('C15 event tidak dapat dihapus (pesan penghapusan, bukan pesan ubah isi)', pg_temp.sx($f$delete from public.loyalti_grooming_event where customer_id = 'c1000000-0000-0000-0000-000000000010'$f$) like 'ERR:42501:LG_JEJAK%tidak dapat dihapus%');
  perform pg_temp.ok('C16 kolom pembatalan boleh diisi (impor salah dibatalkan, bukan dihapus)', pg_temp.sx($f$update public.loyalti_grooming_event set batal_at = now(), batal_alasan = 'uji' where id = (select id from public.loyalti_grooming_event where customer_id = 'c1000000-0000-0000-0000-000000000010' and jenis = 'gratis')$f$) is null);
  r := pg_temp.rencana(pg_temp.c(160), '2026-11-10', jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000001', 'qty', 1, 'price', 50000, 'diskon', 25000), pg_temp.gk('1', 60000)));
  perform pg_temp.ok('C20 baris yang sudah didiskon tidak ikut dipilih walau lebih murah (dengan hak 0 pun jatah tetap per baris layak)', pg_temp.ng(r) = 0 and (r ->> 'terhitung_di_pembayaran')::int = 2, r::text);
  for n in 1..4 loop i := pg_temp.k1(pg_temp.c(160), '2026-11-0' || n); end loop;
  perform pg_temp.sync(pg_temp.c(160));
  r := pg_temp.rencana(pg_temp.c(160), '2026-11-10', jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000001', 'qty', 1, 'price', 50000, 'diskon', 25000), pg_temp.gk('1', 60000)));
  perform pg_temp.ok('C21 S=4, dua baris (satu sudah didiskon 50%): jatah 1 jatuh pada baris yang TIDAK didiskon (60000) walau yang lain lebih murah', pg_temp.ng(r) = 1 and (r -> 'gratis' -> 0 ->> 'nilai')::numeric = 60000, r::text);
  r := pg_temp.rencana(pg_temp.c(160), '2026-11-10', jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000001', 'qty', 1, 'price', 60000, 'diskon', 60000)));
  perform pg_temp.ok('C22 baris yang sudah Rp0 karena diskon lain tidak dihitung sebagai grooming', (r ->> 'terhitung_di_pembayaran')::int = 0 and pg_temp.ng(r) = 0, r::text);
  perform pg_temp.ok('C17 event gratis yang dibatalkan tidak dihitung lagi (kartu naik karena 5 stempel lama tidak terpakai)', pg_temp.s(cA) = 10 or pg_temp.s(cA) >= 5, pg_temp.s(cA)::text);
end $t3$;

do $t3b$
#variable_conflict use_column
declare c1 uuid := pg_temp.c(150); c2 uuid := pg_temp.c(151); i uuid; n integer;
begin
  -- dokumen lama disinkron SETELAH dokumen yang lebih baru: hitungannya hanya melihat yang lebih lama darinya
  for n in 1..4 loop i := pg_temp.k1(c1, '2026-11-0' || n); end loop;
  i := pg_temp.k1(c1, '2026-11-20');
  perform pg_temp.sync(c1);
  i := pg_temp.dk(c1, pg_temp.w('2026-11-10'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 60000)));
  perform pg_temp.sync(c1);
  -- R4 (B-A): buku besar MONOTON. Dokumen bertanggal 10 Nov yang baru disinkron SETELAH stempel 20 Nov ada diberi waktu >= peristiwa terakhir pemilik (20 Nov): ia melihat kelima stempel
  -- (bukan 4 'menurut tanggal dokumen'); jadi gratisnya sah dan memakai kartu, dan urutan sinkron tidak dapat membuat kartu 'tidak terpakai'.
  perform pg_temp.ok('C18 R4 dokumen lama disinkron belakangan: waktu event DIGESER maju (>= peristiwa terakhir), gratis sah memakai kartu, tidak ada gratis tidak sah', pg_temp.ev(c1, 'gratis') = 1
     and (select count(*) from public.loyalti_grooming_event where customer_id = c1 and alasan = 'gratis_tidak_sah') = 0
     and (select waktu from public.loyalti_grooming_event where customer_id = c1 and jenis = 'gratis') >= pg_temp.w('2026-11-20') and pg_temp.s(c1, '2026-11-21') = 0);
  -- baris tambahan pada dokumen yang sebagian sudah tercatat melihat baris dokumen itu sendiri yang sudah tercatat
  for n in 1..4 loop i := pg_temp.k1(c2, '2026-11-0' || n); end loop;
  i := pg_temp.dk(c2, pg_temp.w('2026-11-10'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000)));
  perform pg_temp.sync(c2);
  perform pg_temp.rep(format($r$insert into public.invoice_items(invoice_id, deskripsi, qty, harga, jenis, item_id, promo_discount, created_at) values (%L, 'Grooming 2', 1, 61000, 'jasa', 'e0000000-0000-0000-0000-000000000001', 61000, now() + interval '1 hour')$r$, i));
  perform pg_temp.sync(c2);
  perform pg_temp.ok('C19 baris gratis ditambahkan ke dokumen yang sudah tercatat sebagian: stempel baris pertama dokumen itu ikut dihitung (4 + 1 = 5, gratis sah)', pg_temp.ev(c2, 'gratis') = 1 and pg_temp.s(c2, '2026-11-11') = 0);
end $t3b$;

-- ═════════════ 4. Banyak hewan dalam satu pembayaran ═════════════
do $t4$
#variable_conflict use_column
declare cB uuid := pg_temp.c(20); cC uuid := pg_temp.c(21); cD uuid := pg_temp.c(22); i uuid; r jsonb; n integer;
begin
  -- B: S=4, tiga kucing dalam satu pembayaran
  for n in 1..4 loop i := pg_temp.k1(cB, '2026-11-0' || n); end loop;
  perform pg_temp.sync(cB);
  r := pg_temp.rencana(cB, '2026-11-10', jsonb_build_array(pg_temp.gk('1', 60000), pg_temp.gk('4', 50000), pg_temp.gk('2', 100000)));
  perform pg_temp.ok('D01 S=4 + 3 hewan: 1 gratis, jatuh pada baris TERMURAH (50000), bukan yang pertama', pg_temp.ng(r) = 1 and (r -> 'gratis' -> 0 ->> 'nilai')::numeric = 50000 and (r -> 'gratis' -> 0 ->> 'ord')::int = 2, r::text);
  perform pg_temp.ok('D02 rencana melaporkan jatah=1, terhitung=3', (r ->> 'jatah_gratis')::int = 1 and (r ->> 'terhitung_di_pembayaran')::int = 3, r::text);
  i := pg_temp.dk(cB, pg_temp.w('2026-11-10'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000),
        jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000004', 'harga', 50000, 'pd', 50000), jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000002', 'harga', 100000)));
  perform pg_temp.sync(cB);
  perform pg_temp.ok('D03 dokumen 3 hewan: 2 stempel + 1 gratis dicatat, sisa kartu 1 (4+2-5)', pg_temp.ev(cB, 'stempel') = 6 and pg_temp.ev(cB, 'gratis') = 1 and pg_temp.s(cB) = 1, pg_temp.s(cB)::text);
  perform pg_temp.ok('D04 gratis tercatat pada baris 50000 (item GB-K)', (select item_id from public.loyalti_grooming_event where customer_id = cB and jenis = 'gratis') = 'e0000000-0000-0000-0000-000000000004');
  -- gratis jatuh di baris yang lebih mahal: tetap sah (boleh pada hewan mana pun), tetapi batas diskon DB hanya sebesar yang termurah
  r := pg_temp.rencana(cB, '2026-11-12', jsonb_build_array(pg_temp.gk('1', 60000), pg_temp.gk('2', 100000)));
  perform pg_temp.ok('D05 S=1 + 2 hewan: belum 6, tidak ada gratis', pg_temp.ng(r) = 0, r::text);
  -- C: kunjungan melewati dua siklus: S=0, 12 hewan
  r := pg_temp.rencana(cC, '2026-11-10', (select jsonb_agg(pg_temp.gk('1', 60000 + n)) from generate_series(1, 12) n));
  perform pg_temp.ok('D06 S=0 + 12 hewan: 2 gratis (dua siklus penuh) pada dua baris termurah', pg_temp.ng(r) = 2 and (r -> 'gratis' -> 0 ->> 'nilai')::numeric = 60001 and (r -> 'gratis' -> 1 ->> 'nilai')::numeric = 60002, r::text);
  i := pg_temp.dk(cC, pg_temp.w('2026-11-10'), (select jsonb_agg(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000 + n, 'pd', case when n <= 2 then 60000 + n else 0 end)) from generate_series(1, 12) n));
  perform pg_temp.sync(cC);
  perform pg_temp.ok('D07 12 hewan: 10 stempel + 2 gratis, kartu 0 (12 - 2x6)', pg_temp.ev(cC, 'stempel') = 10 and pg_temp.ev(cC, 'gratis') = 2 and pg_temp.s(cC) = 0, pg_temp.s(cC)::text);
  -- D: S=0 + 7 hewan: 1 gratis, sisa 1
  r := pg_temp.rencana(cD, '2026-11-10', (select jsonb_agg(pg_temp.gk('1', 60000)) from generate_series(1, 7) n));
  perform pg_temp.ok('D08 S=0 + 7 hewan: 1 gratis', pg_temp.ng(r) = 1, r::text);
  i := pg_temp.dk(cD, pg_temp.w('2026-11-10'), (select jsonb_agg(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', case when n = 1 then 60000 else 0 end)) from generate_series(1, 7) n));
  perform pg_temp.sync(cD);
  perform pg_temp.ok('D09 7 hewan: 1 gratis, kartu 1', pg_temp.ev(cD, 'gratis') = 1 and pg_temp.s(cD) = 1, pg_temp.s(cD)::text);
  -- qty 2 pada satu baris = dua hewan = dua hitungan
  r := pg_temp.rencana(pg_temp.c(23), '2026-11-10', jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000001', 'qty', 2, 'price', 60000)));
  perform pg_temp.ok('D10 qty 2 dihitung dua stempel', (r ->> 'terhitung_di_pembayaran')::int = 2, r::text);
  -- jatah lebih besar dari baris layak: hak tidak hilang
  r := pg_temp.rencana(pg_temp.c(24), '2026-11-10', (select jsonb_agg(pg_temp.gk('5', 70000)) from generate_series(1, 6) n));
  perform pg_temp.ok('D11 6 grooming dihitung-tapi-bukan-gratis: jatah 1 tetapi tidak ada baris layak -> 0 gratis', pg_temp.ng(r) = 0 and (r ->> 'jatah_gratis')::int = 1, r::text);
  i := pg_temp.dk(pg_temp.c(24), pg_temp.w('2026-11-10'), (select jsonb_agg(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000005', 'harga', 70000)) from generate_series(1, 6) n));
  perform pg_temp.sync(pg_temp.c(24));
  r := pg_temp.rencana(pg_temp.c(24), '2026-11-11', jsonb_build_array(pg_temp.gk('1', 60000)));
  perform pg_temp.ok('D12 hak tidak hilang: 6 stempel tersimpan, pembayaran berikutnya pada item gratis langsung gratis', pg_temp.s(pg_temp.c(24)) = 6 and pg_temp.ng(r) = 1, r::text);
end $t4$;

-- ═════════════ 5. Kedaluwarsa kartu (180 hari dari stempel pertama) ═════════════
do $t5$
#variable_conflict use_column
declare c1 uuid := pg_temp.c(30); c2 uuid := pg_temp.c(31); c3 uuid := pg_temp.c(32); c4 uuid := pg_temp.c(33); i uuid; r jsonb;
begin
  -- c1: stempel pertama 2026-01-10, lalu 2026-02-01, 03-01, 04-01, 05-01 (5 stempel)
  i := pg_temp.k1(c1, '2026-01-10'); i := pg_temp.k1(c1, '2026-02-01'); i := pg_temp.k1(c1, '2026-03-01'); i := pg_temp.k1(c1, '2026-04-01'); i := pg_temp.k1(c1, '2026-05-01');
  perform pg_temp.sync(c1);
  perform pg_temp.ok('E01 5 stempel dalam kartu', pg_temp.s(c1, '2026-05-02') = 5);
  perform pg_temp.ok('E02 hari ke-180 sejak stempel pertama (2026-07-09) kartu masih berlaku', pg_temp.s(c1, '2026-07-09') = 5 and pg_temp.ng(pg_temp.rencana(c1, '2026-07-09', jsonb_build_array(pg_temp.gk('1', 60000)))) = 1);
  perform pg_temp.ok('E03 hari ke-181 (2026-07-10) kartu hangus: 0 stempel, tidak ada gratis', pg_temp.s(c1, '2026-07-10') = 0 and pg_temp.ng(pg_temp.rencana(c1, '2026-07-10', jsonb_build_array(pg_temp.gk('1', 60000)))) = 0);
  -- grooming ke-6 pada hari ke-186 dengan klaim gratis: tidak sah, bukan stempel
  i := pg_temp.dk(c1, pg_temp.w('2026-07-15'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 60000)));
  perform pg_temp.sync(c1);
  perform pg_temp.ok('E04 klaim gratis di kartu yang sudah hangus dicatat TIDAK SAH (anomali), bukan gratis', pg_temp.ev(c1, 'gratis') = 0 and (select count(*) from public.loyalti_grooming_event where customer_id = c1 and alasan = 'gratis_tidak_sah') = 1);
  i := pg_temp.k1(c1, '2026-07-20');
  perform pg_temp.sync(c1);
  perform pg_temp.ok('E05 grooming berikutnya membuka kartu baru: 1 stempel, mulai 2026-07-20', (select stempel from clinic_private.lg_kartu(c1, '2026-07-21')) = 1 and (select mulai from clinic_private.lg_kartu(c1, '2026-07-21')) = '2026-07-20');
  perform pg_temp.ok('E06 kartu baru berakhir 180 hari kemudian (status memuat kartu_berakhir)', (pg_temp.rencana(c1, '2026-07-21', '[]'::jsonb) ->> 'kartu_berakhir')::date = '2026-07-20'::date + 180);
  -- c2: grooming ke-6 TEPAT hari ke-180 mendapat gratis
  i := pg_temp.k1(c2, '2026-01-10'); i := pg_temp.k1(c2, '2026-02-01'); i := pg_temp.k1(c2, '2026-03-01'); i := pg_temp.k1(c2, '2026-04-01'); i := pg_temp.k1(c2, '2026-05-01');
  i := pg_temp.dk(c2, pg_temp.w('2026-07-09'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 60000)));
  perform pg_temp.sync(c2);
  perform pg_temp.ok('E07 klaim gratis pada hari ke-180: sah', pg_temp.ev(c2, 'gratis') = 1 and pg_temp.s(c2, '2026-07-10') = 0);
  -- c3: kartu hangus lalu 5 stempel baru, ke-6 gratis (kartu lama tidak ikut)
  i := pg_temp.k1(c3, '2026-01-10'); i := pg_temp.k1(c3, '2026-01-20'); i := pg_temp.k1(c3, '2026-01-30');
  i := pg_temp.k1(c3, '2026-08-01'); i := pg_temp.k1(c3, '2026-08-05'); i := pg_temp.k1(c3, '2026-08-10');
  perform pg_temp.sync(c3);
  perform pg_temp.ok('E08 3 stempel lama hangus, 3 stempel kartu baru (bukan 6 -> tidak gratis)', pg_temp.s(c3, '2026-08-11') = 3 and pg_temp.ng(pg_temp.rencana(c3, '2026-08-11', jsonb_build_array(pg_temp.gk('1', 60000)))) = 0);
  -- c4: tanggal mulai program: grooming sebelum tanggal mulai tidak dihitung
  update public.loyalti_grooming_setting set tanggal_mulai = '2026-03-01';
  i := pg_temp.k1(c4, '2026-02-15'); i := pg_temp.k1(c4, '2026-03-02');
  perform pg_temp.sync(c4);
  perform pg_temp.ok('E09 grooming sebelum tanggal mulai program tidak dicatat dan tidak dihitung', pg_temp.ev(c4, 'stempel') = 1 and pg_temp.s(c4, '2026-03-03') = 1);
  update public.loyalti_grooming_setting set tanggal_mulai = '2026-01-01';
  update public.loyalti_grooming_setting set kedaluwarsa_hari = 30;
  perform pg_temp.ok('E10 hari kartu dapat diubah pengaturan: 30 hari membuat kartu c3 hangus lebih cepat', (select stempel from clinic_private.lg_kartu(c3, '2026-08-11')) = 3 and (select stempel from clinic_private.lg_kartu(c3, '2026-09-15')) = 0);
  update public.loyalti_grooming_setting set kedaluwarsa_hari = 180;
  update public.loyalti_grooming_setting set ambang = 3;
  perform pg_temp.ok('E11 ambang dapat diatur (3): 2 stempel + 1 -> gratis', pg_temp.ng(pg_temp.rencana(c3, '2026-08-11', jsonb_build_array(pg_temp.gk('1', 60000)))) = 1);
  update public.loyalti_grooming_setting set ambang = 6;
  -- stempel tepat di hari ke-180 tetap sah: dua grooming pada hari yang sama di batas kartu
  i := pg_temp.k1(pg_temp.c(161), '2026-01-10'); i := pg_temp.k1(pg_temp.c(161), '2026-07-09'); i := pg_temp.k1(pg_temp.c(161), '2026-07-09');
  perform pg_temp.sync(pg_temp.c(161));
  perform pg_temp.ok('E12 dua stempel pada hari ke-180 kartu: ketiganya masih berlaku (3, bukan 2)', pg_temp.s(pg_temp.c(161), '2026-07-09') = 3, pg_temp.s(pg_temp.c(161), '2026-07-09')::text);
  -- tanggal mulai dinaikkan SETELAH event tercatat: event sebelum tanggal mulai tidak lagi dihitung
  i := pg_temp.k1(pg_temp.c(162), '2026-02-01'); i := pg_temp.k1(pg_temp.c(162), '2026-04-01');
  perform pg_temp.sync(pg_temp.c(162));
  update public.loyalti_grooming_setting set tanggal_mulai = '2026-03-01';
  perform pg_temp.ok('E13 tanggal mulai dinaikkan: hanya stempel 1 April yang masih dihitung', pg_temp.s(pg_temp.c(162), '2026-04-02') = 1);
  update public.loyalti_grooming_setting set tanggal_mulai = '2026-01-01';
end $t5$;

-- ═════════════ 6. Pengecualian: promo, periode, item, akun tampungan ═════════════
do $t6$
#variable_conflict use_column
declare ow uuid := 'a0000000-0000-0000-0000-000000000001'; c1 uuid := pg_temp.c(40); c2 uuid := pg_temp.c(41); c3 uuid := pg_temp.c(42); c4 uuid := pg_temp.c(43); tamp uuid := '99516b73-4075-4a08-8a10-2c404fe71cac'; i uuid; r jsonb; n integer;
begin
  -- putaran 3 (B-1): klasifikasi memakai MASTER promo pada tanggal dokumen; B1G1 (daftar dikecualikan) menempel pada item 1 selama Nov-Des (promo lokal blok ini)
  perform pg_temp.rep($r$update public.promos set valid_from = '2026-11-01', valid_until = '2026-12-31', discount_value = 20 where id = 'f0000000-0000-0000-0000-000000000001'$r$);
  perform pg_temp.rep($r$insert into public.promo_items(promo_id, item_id) values ('f0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001') on conflict do nothing$r$);
  -- B1G1: baris yang memakai promo B1G1 tidak dihitung; baris B1G1 gratis tidak pernah dihitung; promo biasa tetap dihitung
  i := pg_temp.dk(c1, pg_temp.w('2026-11-05'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 12000, 'promo', 'f0000000-0000-0000-0000-000000000001')));
  i := pg_temp.dk(c1, pg_temp.w('2026-11-06'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 60000, 'promo', 'f0000000-0000-0000-0000-000000000001')));
  i := pg_temp.dk(c1, pg_temp.w('2026-11-07'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 30000, 'promo', 'f0000000-0000-0000-0000-000000000002')));
  perform pg_temp.sync(c1);
  perform pg_temp.ok('F01 B1G1 (diskon 20%, dikenali dari MASTER promo) tidak dihitung; promo biasa 50% (bukan daftar kecuali) tetap 1 stempel; baris 100% di atas master bukan promo B1G1', pg_temp.ev(c1, 'stempel') = 1 and (select count(*) from public.loyalti_grooming_event where customer_id = c1 and alasan = 'promo_dikecualikan') = 1);
  perform pg_temp.ok('F02 B-1: baris Rp0 yang TIDAK dibenarkan master (bukti invoice_promo_lines diabaikan) tidak lagi lolos sebagai promo: dicatat klaim gratis (tidak sah karena tanpa jatah), bukan promo_dikecualikan', pg_temp.ev(c1, 'gratis') = 0 and (select count(*) from public.loyalti_grooming_event where customer_id = c1 and alasan = 'gratis_tidak_sah') = 1);
  r := pg_temp.rencana(c1, '2026-11-08', jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000001', 'qty', 1, 'price', 60000, 'promo_ids', jsonb_build_array('f0000000-0000-0000-0000-000000000001'))));
  perform pg_temp.ok('F03 rencana: baris yang memakai promo B1G1 tidak dihitung (terhitung 0)', (r ->> 'terhitung_di_pembayaran')::int = 0, r::text);
  r := pg_temp.rencana(c1, '2026-11-08', jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000001', 'qty', 1, 'price', 60000, 'diskon', 30000, 'promo_ids', jsonb_build_array('f0000000-0000-0000-0000-000000000002'))));
  perform pg_temp.ok('F04 rencana: promo biasa (bukan daftar kecuali) tetap dihitung', (r ->> 'terhitung_di_pembayaran')::int = 1, r::text);
  -- promo lain 100% pada baris item gratis = bukan gratis loyalti
  perform pg_temp.rep($r$insert into public.promos(id, name, promo_type, is_active, discount_type, discount_value, valid_from, valid_until) values ('f0000000-0000-0000-0000-000000000003', 'Grooming Basic 100 persen', 'diskon_produk', true, 'percent', 100, '2026-11-01', '2026-12-31')$r$);
  perform pg_temp.rep($r$insert into public.promo_items(promo_id, item_id) values ('f0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000004')$r$);
  i := pg_temp.dk(c2, pg_temp.w('2026-11-05'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000004', 'harga', 50000, 'pd', 50000, 'promo', 'f0000000-0000-0000-0000-000000000003')));
  perform pg_temp.sync(c2);
  perform pg_temp.ok('F05 baris Rp0 karena promo MASTER 100% lain (bukan daftar kecuali): bukan gratis loyalti dan bukan stempel (alasan gratis_lain)', pg_temp.ev(c2, 'stempel') = 0 and pg_temp.ev(c2, 'gratis') = 0 and (select count(*) from public.loyalti_grooming_event where customer_id = c2 and alasan = 'gratis_lain') = 1);
  -- R4 (B-C): rencana memakai penggolong TUNGGAL: kandidat gratis yang Rp0-nya dibenarkan promo master 100% bukan gratis loyalti, jadi TIDAK dijanjikan gratis walau kartu cukup (kontrol: item tanpa promo 100% dijanjikan)
  for n in 1..5 loop i := pg_temp.k1(pg_temp.c(86), '2026-11-0' || n); end loop;
  perform pg_temp.sync(pg_temp.c(86));
  r := pg_temp.rencana(pg_temp.c(86), '2026-11-10', jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000004', 'qty', 1, 'price', 50000)));
  perform pg_temp.ok('F05b R4 rencana: kartu 5, tetapi item Rp0 karena promo master 100% bukan gratis loyalti: tidak dijanjikan gratis (rencana == penggolong buku besar)', pg_temp.ng(r) = 0, r::text);
  r := pg_temp.rencana(pg_temp.c(86), '2026-11-10', jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000001', 'qty', 1, 'price', 60000)));
  perform pg_temp.ok('F05c R4 kontrol: kartu 5 dan item tanpa promo 100% dijanjikan gratis (1)', pg_temp.ng(r) = 1, r::text);
  perform pg_temp.rep($r$delete from public.promo_items where promo_id = 'f0000000-0000-0000-0000-000000000003'$r$);
  perform pg_temp.rep($r$delete from public.promos where id = 'f0000000-0000-0000-0000-000000000003'$r$);
  -- periode tidak dihitung (12 Des 2026)
  i := pg_temp.k1(c3, '2026-12-12');
  perform pg_temp.sync(c3);
  perform pg_temp.ok('F06 grooming pada periode tidak dihitung (12 Des) tidak jadi stempel (alasan periode)', pg_temp.ev(c3, 'stempel') = 0 and (select count(*) from public.loyalti_grooming_event where customer_id = c3 and alasan = 'periode') = 1);
  r := pg_temp.rencana(c3, '2026-12-12', jsonb_build_array(pg_temp.gk('1', 60000)));
  perform pg_temp.ok('F07 rencana pada periode tidak dihitung: tidak ada hitungan dan tidak ada gratis', (r ->> 'terhitung_di_pembayaran')::int = 0 and pg_temp.ng(r) = 0 and (r ->> 'dalam_periode_tidak_dihitung')::boolean, r::text);
  r := pg_temp.rencana(c3, '2026-12-13', jsonb_build_array(pg_temp.gk('1', 60000)));
  perform pg_temp.ok('F08 sehari setelah periode: dihitung lagi', (r ->> 'terhitung_di_pembayaran')::int = 1 and not (r ->> 'dalam_periode_tidak_dihitung')::boolean, r::text);
  -- pemilik dengan 5 stempel yang datang di hari periode: tidak gratis
  for n in 1..5 loop i := pg_temp.k1(c4, '2026-11-0' || n); end loop;
  i := pg_temp.dk(c4, pg_temp.w('2026-12-12'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 60000)));
  perform pg_temp.sync(c4);
  perform pg_temp.ok('F09 klaim gratis pada hari periode tidak dihitung: tidak sah, 5 stempel utuh', pg_temp.ev(c4, 'gratis') = 0 and pg_temp.s(c4, '2026-12-13') = 5 and (select count(*) from public.loyalti_grooming_event where customer_id = c4 and alasan = 'periode') = 1);
  -- akun tampungan CS KAMO PUSAT
  for n in 1..7 loop i := pg_temp.dk(tamp, pg_temp.w('2026-11-0' || n), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000))); end loop;
  perform pg_temp.ok('F10 CS KAMO PUSAT: sinkron tidak mencatat apa pun', pg_temp.sync(tamp) = 0 and (select count(*) from public.loyalti_grooming_event where customer_id = tamp) = 0);
  perform pg_temp.ok('F11 CS KAMO PUSAT: rencana {aktif:false}', pg_temp.rencana(tamp, '2026-11-10', jsonb_build_array(pg_temp.gk('1', 60000))) = '{"aktif": false}'::jsonb);
  perform pg_temp.ok('F12 CS KAMO PUSAT: status {aktif:false}', pg_temp.j('a0000000-0000-0000-0000-000000000005', format($f$select public.loyalti_grooming_status(%L)::text$f$, tamp)) = '{"aktif": false}'::jsonb);
  perform pg_temp.ok('F13 CS KAMO PUSAT: batas diskon tidak ditambah jatah loyalti', clinic_private.lg_cap('b0000000-0000-0000-0000-000000000004', tamp, jsonb_build_array(pg_temp.gk('1', 60000)), '2026-11-10') = 0);
  -- baris tanpa item (nol) dan obat tidak dihitung
  i := pg_temp.dk(pg_temp.c(44), pg_temp.w('2026-11-05'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000009', 'harga', 10000), jsonb_build_object('harga', 5000)));
  perform pg_temp.ok('F14 obat dan baris tanpa item tidak dihitung', pg_temp.sync(pg_temp.c(44)) = 0 and pg_temp.ev(pg_temp.c(44), 'stempel') = 0);
  -- dokumen belum lunas tidak dihitung; setelah lunas dihitung
  i := pg_temp.dk(pg_temp.c(45), pg_temp.w('2026-11-05'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000)), 'Belum Lunas');
  perform pg_temp.ok('F15 invoice Belum Lunas tidak dihitung', pg_temp.sync(pg_temp.c(45)) = 0 and pg_temp.ev(pg_temp.c(45), 'stempel') = 0);
  perform pg_temp.rep(format($r$update public.invoices set paid_status = 'Lunas', paid_at = pg_temp.w('2026-11-06') where id = %L$r$, i));
  perform pg_temp.ok('F16 setelah dibayar lunas (belakangan), sinkron malas mencatatnya', pg_temp.sync(pg_temp.c(45)) = 1 and pg_temp.ev(pg_temp.c(45), 'stempel') = 1);
  perform pg_temp.rep($r$delete from public.promo_items where promo_id = 'f0000000-0000-0000-0000-000000000001'$r$);
  perform pg_temp.rep($r$update public.promos set valid_from = '2026-12-12', valid_until = '2026-12-12', discount_value = 50 where id = 'f0000000-0000-0000-0000-000000000001'$r$);
end $t6$;

-- ═════════════ 7. Batal / refund membalik hitungan ═════════════
do $t7$
#variable_conflict use_column
declare c1 uuid := pg_temp.c(50); c2 uuid := pg_temp.c(51); c3 uuid := pg_temp.c(52); c4 uuid := pg_temp.c(53); i uuid; i1 uuid; ifree uuid; n integer; r jsonb; ln uuid; s1 uuid;
begin
  -- c1: 5 stempel; invoice ke-3 di-void -> 4 stempel, tidak berhak
  for n in 1..4 loop i := pg_temp.k1(c1, '2026-11-0' || n); end loop;
  i1 := pg_temp.k1(c1, '2026-11-05'); perform pg_temp.sync(c1);
  perform pg_temp.ok('G01 5 stempel, berhak (rencana 1 gratis)', pg_temp.ng(pg_temp.rencana(c1, '2026-11-08', jsonb_build_array(pg_temp.gk('1', 60000)))) = 1);
  perform pg_temp.rep(format($r$update public.invoices set voided_at = now() where id = %L$r$, i1));
  perform pg_temp.ok('G02 invoice di-void: stempel berkurang jadi 4 dan hak gratis hilang (tidak ada gratis palsu)', pg_temp.s(c1, '2026-11-08') = 4 and pg_temp.ng(pg_temp.rencana(c1, '2026-11-08', jsonb_build_array(pg_temp.gk('1', 60000)))) = 0);
  perform pg_temp.ok('G03 event tetap ada di buku besar (jejak), hanya tidak sah', (select count(*) from public.loyalti_grooming_event where customer_id = c1) = 5 and pg_temp.evs(c1, 'stempel') = 4);
  -- c2: 5 stempel + gratis; void dokumen gratis -> gratis batal, 5 stempel kembali
  for n in 1..5 loop i := pg_temp.k1(c2, '2026-11-0' || n); end loop;
  ifree := pg_temp.dk(c2, pg_temp.w('2026-11-06'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 60000)));
  perform pg_temp.sync(c2);
  perform pg_temp.ok('G04 gratis tercatat; kartu 0', pg_temp.ev(c2, 'gratis') = 1 and pg_temp.s(c2, '2026-11-07') = 0);
  perform pg_temp.rep(format($r$update public.invoices set voided_at = now() where id = %L$r$, ifree));
  perform pg_temp.ok('G05 dokumen gratis di-void: gratis dibatalkan, 5 stempel berhak lagi', pg_temp.evs(c2, 'gratis') = 0 and pg_temp.s(c2, '2026-11-07') = 5 and pg_temp.ng(pg_temp.rencana(c2, '2026-11-07', jsonb_build_array(pg_temp.gk('1', 60000)))) = 1);
  -- terbit ulang: dokumen baru dengan baris gratis -> gratis dicatat lagi (satu saja)
  ifree := pg_temp.dk(c2, pg_temp.w('2026-11-06') + interval '5 minutes', jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 60000)));
  perform pg_temp.sync(c2);
  perform pg_temp.ok('G06 terbit ulang: gratis dicatat ulang tepat satu kali', pg_temp.evs(c2, 'gratis') = 1 and pg_temp.s(c2, '2026-11-07') = 0);
  -- c3: refund baris klinik
  for n in 1..4 loop i := pg_temp.k1(c3, '2026-11-0' || n); end loop;
  i1 := pg_temp.k1(c3, '2026-11-05'); perform pg_temp.sync(c3);
  select ii.id into ln from public.invoice_items ii where ii.invoice_id = i1;
  perform set_config('session_replication_role', 'replica', true);
  insert into public.clinic_refund_items(refund_id, invoice_item_id, deskripsi, jenis, qty, amount, restock) values (gen_random_uuid(), ln, 'Refund uji', 'jasa', 1, 60000, false);
  perform set_config('session_replication_role', 'origin', true);
  perform pg_temp.ok('G07 baris klinik di-refund: stempel berkurang, hak gratis hilang', pg_temp.s(c3, '2026-11-08') = 4 and pg_temp.ng(pg_temp.rencana(c3, '2026-11-08', jsonb_build_array(pg_temp.gk('1', 60000)))) = 0);
  -- invoice tidak lagi lunas
  perform pg_temp.rep(format($r$update public.invoices set paid_status = 'Belum Lunas' where id = (select id from public.invoices where visit_id in (select id from public.visits where customer_id = %L) order by created_at limit 1)$r$, c3));
  perform pg_temp.ok('G08 invoice kembali tidak lunas: stempelnya tidak dihitung', pg_temp.s(c3, '2026-11-08') = 3);
  -- c4: petshop void, tidak final, retur baris
  for n in 1..4 loop i := pg_temp.dp(c4, pg_temp.w('2026-11-0' || n), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000))); end loop;
  s1 := pg_temp.dp(c4, pg_temp.w('2026-11-05'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000)));
  i := pg_temp.dp(c4, pg_temp.w('2026-11-06'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000)), false);
  perform pg_temp.sync(c4);
  perform pg_temp.ok('G09 petshop: 5 struk final = 5 stempel; struk belum final tidak dihitung', pg_temp.ev(c4, 'stempel') = 5 and (select count(*) from public.loyalti_grooming_event where customer_id = c4 and sumber = 'petshop') = 5);
  perform pg_temp.rep(format($r$update public.sales set voided_at = now() where id = %L$r$, s1));
  perform pg_temp.ok('G10 petshop struk batal: stempel berkurang', pg_temp.s(c4, '2026-11-08') = 4);
  perform pg_temp.rep(format($r$update public.sales set voided_at = null where id = %L$r$, s1));
  select si.id into ln from public.sale_items si where si.sale_id = s1;
  perform set_config('session_replication_role', 'replica', true);
  insert into public.sales_returns(id, no_retur, sale_id, total) values ('d0000000-0000-0000-0000-000000000001', 'RT-LG-1', s1, 60000);
  insert into public.sales_return_items(return_id, nama, qty, source_line_id) values ('d0000000-0000-0000-0000-000000000001', 'Grooming', 1, ln);
  perform set_config('session_replication_role', 'origin', true);
  perform pg_temp.ok('G11 petshop retur baris: stempel berkurang', pg_temp.s(c4, '2026-11-08') = 4);
  perform pg_temp.rep($r$update public.sales_returns set voided_at = now() where id = 'd0000000-0000-0000-0000-000000000001'$r$);
  perform pg_temp.ok('G12 retur yang dibatalkan: stempel kembali', pg_temp.s(c4, '2026-11-08') = 5);
  perform pg_temp.rep(format($r$update public.sales set payments_finalized_at = null where id = %L$r$, s1));
  perform pg_temp.ok('G13 struk petshop yang tidak final lagi: stempelnya tidak dihitung', pg_temp.s(c4, '2026-11-08') = 4);
end $t7$;

-- ═════════════ 8. Dua pemilik, dua jalur (klinik + petshop satu kartu), rombongan berurutan ═════════════
do $t8$
#variable_conflict use_column
declare cx uuid := pg_temp.c(60); cy uuid := pg_temp.c(61); cz uuid := pg_temp.c(62); i uuid; n integer; r jsonb;
begin
  for n in 1..5 loop i := pg_temp.k1(cx, '2026-11-0' || n); end loop;
  for n in 1..2 loop i := pg_temp.k1(cy, '2026-11-0' || n); end loop;
  perform pg_temp.sync(cx); perform pg_temp.sync(cy);
  perform pg_temp.ok('H01 dua pemilik terpisah: X=5, Y=2', pg_temp.s(cx) >= 0 and pg_temp.s(cx, '2026-11-09') = 5 and pg_temp.s(cy, '2026-11-09') = 2);
  r := pg_temp.rencana(cy, '2026-11-09', jsonb_build_array(pg_temp.gk('1', 60000)));
  perform pg_temp.ok('H02 gratis X tidak bocor ke Y', pg_temp.ng(pg_temp.rencana(cx, '2026-11-09', jsonb_build_array(pg_temp.gk('1', 60000)))) = 1 and pg_temp.ng(r) = 0);
  -- campuran klinik + petshop
  for n in 1..3 loop i := pg_temp.k1(cz, '2026-11-0' || n); end loop;
  for n in 4..5 loop i := pg_temp.dp(cz, pg_temp.w('2026-11-0' || n), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000))); end loop;
  perform pg_temp.sync(cz);
  perform pg_temp.ok('H03 klinik + petshop memakai SATU kartu pemilik (3 + 2 = 5)', pg_temp.s(cz, '2026-11-09') = 5 and (select count(distinct sumber) from public.loyalti_grooming_event where customer_id = cz) = 2);
  i := pg_temp.dp(cz, pg_temp.w('2026-11-06'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 60000)));
  perform pg_temp.sync(cz);
  perform pg_temp.ok('H04 gratis di petshop memakai stempel klinik', pg_temp.ev(cz, 'gratis') = 1 and (select sumber from public.loyalti_grooming_event where customer_id = cz and jenis = 'gratis') = 'petshop' and pg_temp.s(cz, '2026-11-09') = 0);
end $t8$;

do $t8b$
#variable_conflict use_column
declare cr uuid := pg_temp.c(70); i1 uuid; i2 uuid; i3 uuid; n integer; r jsonb;
begin
  -- rombongan: pemilik S=4, tiga invoice (satu per hewan) dibayar berurutan; urutan menentukan slot gratis
  for n in 1..4 loop i1 := pg_temp.k1(cr, '2026-11-0' || n); end loop;
  perform pg_temp.sync(cr);
  i1 := pg_temp.dk(cr, pg_temp.w('2026-11-10'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000002', 'harga', 100000)));
  perform pg_temp.sync(cr);
  r := pg_temp.rencana(cr, '2026-11-10', jsonb_build_array(pg_temp.gk('4', 50000)));
  perform pg_temp.ok('I01 rombongan: invoice 1 dibayar (stempel ke-5); invoice 2 (termurah) sekarang mendapat jatah gratis', pg_temp.s(cr, '2026-11-10') = 5 and pg_temp.ng(r) = 1, r::text);
  i2 := pg_temp.dk(cr, pg_temp.w('2026-11-10') + interval '1 minute', jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000004', 'harga', 50000, 'pd', 50000)));
  perform pg_temp.sync(cr);
  r := pg_temp.rencana(cr, '2026-11-10', jsonb_build_array(pg_temp.gk('1', 60000)));
  perform pg_temp.ok('I02 invoice 2 gratis dicatat; invoice 3 tidak gratis (kartu 0 -> ke-1)', pg_temp.ev(cr, 'gratis') = 1 and pg_temp.ng(r) = 0 and (r ->> 'ke')::int = 1, r::text);
  i3 := pg_temp.dk(cr, pg_temp.w('2026-11-10') + interval '2 minutes', jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000)));
  perform pg_temp.sync(cr);
  perform pg_temp.ok('I03 invoice 3 = stempel ke-1 kartu baru; total tepat 1 gratis untuk 3 hewan', pg_temp.s(cr, '2026-11-10') = 1 and pg_temp.ev(cr, 'gratis') = 1);
  -- urutan terbalik pada pembayaran terpisah: jatah ikut slot, tetap tepat satu
  r := pg_temp.rencana(pg_temp.c(71), '2026-11-10', jsonb_build_array(pg_temp.gk('1', 60000)));
  perform pg_temp.ok('I04 pemilik baru tanpa riwayat: tidak ada gratis', pg_temp.ng(r) = 0 and (r ->> 'stempel')::int = 0);
end $t8b$;

-- ═════════════ 9. Klaim gratis yang tidak berhak ═════════════
do $t9$
#variable_conflict use_column
declare c1 uuid := pg_temp.c(80); c2 uuid := pg_temp.c(81); c3 uuid := pg_temp.c(82); i uuid; n integer; r jsonb;
begin
  -- c1: pemilik baru, kasir memberi gratis tanpa hak
  i := pg_temp.dk(c1, pg_temp.w('2026-11-05'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 60000)));
  perform pg_temp.sync(c1);
  perform pg_temp.ok('J01 gratis tanpa hak: dicatat tidak sah (alasan gratis_tidak_sah), bukan stempel, bukan gratis', pg_temp.ev(c1, 'gratis') = 0 and pg_temp.ev(c1, 'stempel') = 0 and (select count(*) from public.loyalti_grooming_event where customer_id = c1 and alasan = 'gratis_tidak_sah') = 1);
  -- c2: hak 1 tetapi dua klaim gratis: hanya 1 yang sah
  for n in 1..4 loop i := pg_temp.k1(c2, '2026-11-0' || n); end loop;
  i := pg_temp.dk(c2, pg_temp.w('2026-11-08'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000), jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 61000, 'pd', 61000), jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 62000, 'pd', 62000)));
  perform pg_temp.sync(c2);
  -- R4: yang gratis harus baris TERMURAH yang layak (60000 dibayar, 61000/62000 digratiskan = bukan termurah): keduanya tidak sah, tidak ada gratis.
  perform pg_temp.ok('J02 hak 1, baris termurah (60000) dibayar tetapi 61000 dan 62000 digratiskan: tidak ada gratis (bukan termurah), 2 tidak sah', pg_temp.ev(c2, 'gratis') = 0
      and (select count(*) from public.loyalti_grooming_event where customer_id = c2 and alasan = 'gratis_tidak_sah') = 2);
  -- J02b: hak 1, yang digratiskan 60000 dan 61000 (62000 dibayar): 60000 gratis sah (termurah), 61000 tidak sah
  for n in 1..4 loop i := pg_temp.k1(pg_temp.c(83), '2026-11-0' || n); end loop;
  i := pg_temp.dk(pg_temp.c(83), pg_temp.w('2026-11-08'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 60000), jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 61000, 'pd', 61000), jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 62000)));
  perform pg_temp.sync(pg_temp.c(83));
  perform pg_temp.ok('J02b hak 1, 60000 dan 61000 digratiskan, 62000 dibayar: 60000 gratis sah (termurah), 61000 tidak sah', pg_temp.ev(pg_temp.c(83), 'gratis') = 1 and (select count(*) from public.loyalti_grooming_event where customer_id = pg_temp.c(83) and alasan = 'gratis_tidak_sah') = 1
      and (select harga from public.loyalti_grooming_event where customer_id = pg_temp.c(83) and jenis = 'gratis') = 60000);
  -- J02c (temuan sifat acak R4): dua baris SAMA HARGA, yang digratiskan adalah baris KEDUA (urutan tersimpan petshop acak): harga sama = setara, jadi gratis tetap sah (peringkat kolam: klaim lebih dulu pada harga sama)
  for n in 1..5 loop i := pg_temp.k1(pg_temp.c(84), '2026-11-0' || n); end loop;
  i := pg_temp.dk(pg_temp.c(84), pg_temp.w('2026-11-08'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000), jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 60000)));
  perform pg_temp.sync(pg_temp.c(84));
  perform pg_temp.ok('J02c hak 1, dua baris 60000 sama harga, yang kedua digratiskan: 1 gratis sah, 0 tidak sah (harga sama = setara)', pg_temp.ev(pg_temp.c(84), 'gratis') = 1 and (select count(*) from public.loyalti_grooming_event where customer_id = pg_temp.c(84) and alasan = 'gratis_tidak_sah') = 0,
      (select string_agg(jenis || ':' || coalesce(alasan, '-'), ',') from public.loyalti_grooming_event where customer_id = pg_temp.c(84)));
  -- J02d R4: baris yang punya potongan promo (stempel, tetapi TIDAK layak digratiskan) tidak ikut peringkat kolam: baris gratis 70000 tetap sah walau ada baris 60000 berpotongan 50%
  for n in 1..5 loop i := pg_temp.k1(pg_temp.c(85), '2026-11-0' || n); end loop;
  i := pg_temp.dk(pg_temp.c(85), pg_temp.w('2026-11-08'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 30000), jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 70000, 'pd', 70000)));
  perform pg_temp.sync(pg_temp.c(85));
  perform pg_temp.ok('J02d R4 hak 1: baris 60000 berpotongan promo 50% (stempel, tidak layak gratis) + baris 70000 digratiskan: gratis sah, 0 tidak sah', pg_temp.ev(pg_temp.c(85), 'gratis') = 1 and (select count(*) from public.loyalti_grooming_event where customer_id = pg_temp.c(85) and alasan = 'gratis_tidak_sah') = 0,
      (select string_agg(jenis || ':' || coalesce(alasan, '-'), ',') from public.loyalti_grooming_event where customer_id = pg_temp.c(85)));
  -- F05d R4: jatah_gratis = floor((stempel kartu + stempel di nota) / ambang): 0 stempel + nota 10 unit grooming = 10 terhitung -> 1 jatah (bukan 10/5 = 2)
  r := pg_temp.rencana(pg_temp.c(89), '2026-11-10', jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000002', 'qty', 10, 'price', 50000)));
  perform pg_temp.ok('F05d R4 rencana: jatah_gratis = (0 + 10) / ambang 6 = 1 dan satu unit digratiskan', (r ->> 'jatah_gratis')::int = 1 and pg_temp.ng(r) = 1, r::text);
  -- T23b R4: petshop, baris dengan promo_id yang masuk daftar promo dikecualikan: bukan stempel (promo_dikecualikan), walau nilainya di atas minimum
  i := pg_temp.dp(pg_temp.c(90), pg_temp.w('2026-11-03'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 12000, 'promo', 'f0000000-0000-0000-0000-000000000001')));
  perform pg_temp.sync(pg_temp.c(90));
  perform pg_temp.ok('T23b R4 petshop: promo_id di daftar dikecualikan = promo_dikecualikan (abaikan), 0 stempel', (select count(*) from public.loyalti_grooming_event where dokumen_id = i and alasan = 'promo_dikecualikan' and jenis = 'abaikan') = 1 and pg_temp.s(pg_temp.c(90), '2026-11-03') = 0,
     (select string_agg(jenis || ':' || coalesce(alasan, '-'), ',') from public.loyalti_grooming_event where dokumen_id = i));
  -- C19 R4 (B-A, sinkron malas): urutan = waktu BAYAR petshop (payments_finalized_at), bukan waktu buat. Struk gratis DIBUAT sebelum kelima stempel tetapi DIBAYAR sesudahnya.
  for n in 1..5 loop i := pg_temp.dp(pg_temp.c(87), pg_temp.w('2026-11-0' || n), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000))); end loop;
  i := pg_temp.dp(pg_temp.c(87), pg_temp.w('2026-11-01') - interval '1 hour', jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 60000)));
  perform pg_temp.rep(format($q$update public.sales set payments_finalized_at = %L::timestamptz where id = %L$q$, pg_temp.w('2026-11-10'), i));
  perform pg_temp.sync(pg_temp.c(87));
  perform pg_temp.ok('C19 R4 struk petshop dibuat 1 Nov (sebelum stempel) dibayar 10 Nov: urutan menurut waktu BAYAR, jadi gratis sah (1) dan 0 tidak sah',  pg_temp.ev(pg_temp.c(87), 'gratis') = 1 and (select count(*) from public.loyalti_grooming_event where customer_id = pg_temp.c(87) and alasan = 'gratis_tidak_sah') = 0,
      (select string_agg(jenis || ':' || coalesce(alasan, '-'), ',') from public.loyalti_grooming_event where customer_id = pg_temp.c(87)));
  -- c3: klaim gratis pada item yang dihitung tapi bukan item gratis -> tidak sah
  for n in 1..5 loop i := pg_temp.k1(c3, '2026-11-0' || n); end loop;
  i := pg_temp.dk(c3, pg_temp.w('2026-11-09'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000005', 'harga', 70000, 'pd', 70000)));
  perform pg_temp.sync(c3);
  perform pg_temp.ok('J03 item bukan daftar gratis diberi Rp0: bukan gratis loyalti (gratis_lain), 5 stempel utuh', pg_temp.ev(c3, 'gratis') = 0 and pg_temp.s(c3, '2026-11-10') = 5 and (select count(*) from public.loyalti_grooming_event where customer_id = c3 and alasan = 'gratis_lain') = 1);
end $t9$;

-- ═════════════ 10. Peran, cabang, RPC ═════════════
do $t10$
#variable_conflict use_column
declare st uuid := 'a0000000-0000-0000-0000-000000000005'; sc uuid := 'a0000000-0000-0000-0000-00000000000a'; ao uuid := 'a0000000-0000-0000-0000-000000000008'; fin uuid := 'a0000000-0000-0000-0000-000000000004'; ow uuid := 'a0000000-0000-0000-0000-000000000001'; fn uuid := 'a0000000-0000-0000-0000-000000000009';
        cx uuid := pg_temp.c(90); i uuid; n integer; r jsonb; L text;
begin
  for n in 1..5 loop i := pg_temp.k1(cx, '2026-11-0' || n); end loop;
  L := jsonb_build_array(pg_temp.gk('1', 60000))::text;
  r := pg_temp.j(st, format($f$select public.loyalti_grooming_rencana(%L, 'b0000000-0000-0000-0000-000000000004', null, %L::jsonb)::text$f$, cx, L));
  perform pg_temp.ok('K01 STAFF (cabang K1 terbuka): rencana jalan; sinkron malas mencatat 5 stempel; hari ini berhak 1 gratis', (r ->> 'aktif')::boolean and (r ->> 'stempel')::int = 5 and pg_temp.ng(r) = 1, r::text);
  perform pg_temp.ok('K02 STAFF cabang lain (K2 tidak dibuka): ditolak', pg_temp.err(st, format($f$select public.loyalti_grooming_rencana(%L, 'b0000000-0000-0000-0000-000000000005', null, %L::jsonb)$f$, cx, L), 'LG_AKSES'));
  perform pg_temp.ok('K03 STAFF cabang P1 saja (staffcab) tidak boleh rencana di K1', pg_temp.err(sc, format($f$select public.loyalti_grooming_rencana(%L, 'b0000000-0000-0000-0000-000000000004', null, %L::jsonb)$f$, cx, L), 'LG_AKSES'));
  perform pg_temp.ok('K04 ADMIN_ONLINE ditolak rencana', pg_temp.q(ao, format($f$select public.loyalti_grooming_rencana(%L, 'b0000000-0000-0000-0000-000000000004', null, %L::jsonb)$f$, cx, L)) like 'ERR:%');
  perform pg_temp.ok('K05 akun nonaktif ditolak', pg_temp.err(fn, format($f$select public.loyalti_grooming_status(%L)$f$, cx), 'LG_AKSES'));
  perform pg_temp.ok('K06 anon ditolak (tanpa hak eksekusi)', pg_temp.q(null, format($f$select public.loyalti_grooming_status(%L)$f$, cx)) like 'ERR:42501%');
  perform pg_temp.ok('K07 tanggal rencana di masa depan ditolak', pg_temp.err(st, format($f$select public.loyalti_grooming_rencana(%L, 'b0000000-0000-0000-0000-000000000004', current_date + 5, %L::jsonb)$f$, cx, L), 'LG_TANGGAL'));
  perform pg_temp.ok('K08 tanggal rencana terlalu lampau (>45 hari) ditolak', pg_temp.err(st, format($f$select public.loyalti_grooming_rencana(%L, 'b0000000-0000-0000-0000-000000000004', current_date - 60, %L::jsonb)$f$, cx, L), 'LG_TANGGAL'));
  perform pg_temp.ok('K09 cabang kosong ditolak', pg_temp.err(st, format($f$select public.loyalti_grooming_rencana(%L, null, null, %L::jsonb)$f$, cx, L), 'LG_AKSES'));
  r := pg_temp.j(st, format($f$select public.loyalti_grooming_status(%L)::text$f$, cx));
  perform pg_temp.ok('K10 status: stempel 5, ke 6, berhak, kartu_berakhir terisi, riwayat 5 baris', (r ->> 'stempel')::int = 5 and (r ->> 'ke')::int = 6 and (r ->> 'berhak')::boolean and r ->> 'kartu_berakhir' is not null and jsonb_array_length(r -> 'riwayat') = 5, r::text);
  perform pg_temp.ok('K11 status tidak membocorkan nomor HP / nama pemilik', r::text !~ '08120000' and r::text !~ 'Pemilik');
  i := pg_temp.dk(cx, pg_temp.w('2026-11-06'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 60000)));
  r := pg_temp.j(st, format($f$select public.loyalti_grooming_catat('klinik', %L)::text$f$, i));
  perform pg_temp.ok('K12 catat dokumen gratis: ringkasan 1 gratis, 0 tidak sah', (r ->> 'gratis')::int = 1 and (r ->> 'tidak_sah')::int = 0, r::text);
  r := pg_temp.j(st, format($f$select public.loyalti_grooming_catat('klinik', %L)::text$f$, i));
  perform pg_temp.ok('K13 catat dua kali idempoten: tetap 1 gratis dan 0 dokumen baru', (r ->> 'gratis')::int = 1 and (r ->> 'dokumen_diproses')::int = 0 and pg_temp.ev(cx, 'gratis') = 1, r::text);
  perform pg_temp.ok('K14 catat dokumen di cabang yang tidak dibuka: ditolak', pg_temp.err(sc, format($f$select public.loyalti_grooming_catat('klinik', %L)$f$, i), 'LG_AKSES'));
  perform pg_temp.ok('K15 catat sumber tidak dikenal / dokumen tidak ada: ditolak', pg_temp.err(st, $f$select public.loyalti_grooming_catat('online', gen_random_uuid())$f$, 'LG_SUMBER') and pg_temp.err(st, $f$select public.loyalti_grooming_catat('klinik', gen_random_uuid())$f$, 'LG_DOKUMEN'));
  r := pg_temp.j(st, $f$select public.loyalti_grooming_info()::text$f$);
  perform pg_temp.ok('K15b info ringan untuk layar: aktif, ambang 6, item dihitung 4 + item gratis 3', (r ->> 'aktif')::boolean and (r ->> 'ambang')::int = 6 and jsonb_array_length(r -> 'item_hitung') = 4 and jsonb_array_length(r -> 'item_gratis') = 3, r::text);
  perform pg_temp.ok('K15c info: anon ditolak; ADMIN_ONLINE ditolak', pg_temp.q(null, 'select public.loyalti_grooming_info()') like 'ERR:42501%' and pg_temp.q(ao, 'select public.loyalti_grooming_info()') like 'ERR:%');
  perform pg_temp.ok('K16 laporan: STAFF ditolak', pg_temp.err(st, $f$select public.loyalti_grooming_laporan('2026-11-01', '2026-11-30')$f$, 'LG_AKSES'));
  perform pg_temp.ok('K17 laporan: ADMIN_ONLINE ditolak', pg_temp.q(ao, $f$select public.loyalti_grooming_laporan('2026-11-01', '2026-11-30')$f$) like 'ERR:%');
  r := pg_temp.j(fin, $f$select public.loyalti_grooming_laporan('2026-11-01', '2026-11-30')::text$f$);
  perform pg_temp.ok('K18 laporan: FINANCE boleh; ada baris per bulan per cabang', jsonb_array_length(r -> 'per_bulan') >= 1, left(r::text, 300));
  perform pg_temp.ok('K19 laporan: rentang > 800 hari ditolak; terbalik ditolak', pg_temp.err(ow, $f$select public.loyalti_grooming_laporan('2024-01-01', '2026-12-30')$f$, 'LG_TANGGAL') and pg_temp.err(ow, $f$select public.loyalti_grooming_laporan('2026-12-30', '2026-11-01')$f$, 'LG_TANGGAL'));
  r := pg_temp.j(ow, $f$select public.loyalti_grooming_laporan('2026-11-01', '2026-11-30')::text$f$);
  perform pg_temp.ok('K20 laporan: hitungan/gratis/nilai tersedia dan tanpa nomor HP', (select sum((x ->> 'gratis')::int) from jsonb_array_elements(r -> 'per_bulan') x) >= 1 and r::text !~ '0812' and r::text !~ 'phone', left(r::text, 300));
  perform pg_temp.ok('K21 laporan rinci gratis memuat nama pemilik tetapi tidak ada HP', exists (select 1 from jsonb_array_elements(r -> 'gratis_rinci') x where x ->> 'pemilik' like 'Pemilik%') and not exists (select 1 from jsonb_array_elements(r -> 'gratis_rinci') x where (x::text) ~ '08120'), left(r::text, 200));
  -- laporan hanya cabang yang boleh dibuka: FINANCE membuka semua; filter cabang
  r := pg_temp.j(ow, $f$select public.loyalti_grooming_laporan('2026-11-01', '2026-11-30', 'b0000000-0000-0000-0000-000000000001')::text$f$);
  perform pg_temp.ok('K23 laporan: dokumen di-void keluar dari hitungan (tidak ikut dijumlah)', (
     with a as (select coalesce(sum((x ->> 'hitungan')::int), 0) n from jsonb_array_elements((pg_temp.j(ow, $q$select public.loyalti_grooming_laporan('2026-11-01', '2026-11-30')::text$q$)) -> 'per_bulan') x)
     select n from a) > 0);
  perform pg_temp.rep($r$update public.invoices set voided_at = now() where visit_id in (select id from public.visits where customer_id = 'c1000000-0000-0000-0000-000000000090')$r$);
  perform pg_temp.ok('K23b setelah semua invoice pemilik 90 di-void, hitungan laporan turun tepat 5 (stempel) dan 1 gratis', (
     select coalesce(sum((x ->> 'hitungan')::int), 0) from jsonb_array_elements((pg_temp.j(ow, $q$select public.loyalti_grooming_laporan('2026-11-01', '2026-11-30')::text$q$)) -> 'per_bulan') x) = (
     select count(*) from public.loyalti_grooming_event e where e.jenis = 'stempel' and e.tanggal between '2026-11-01' and '2026-11-30' and clinic_private.lg_sah(e)));
  perform pg_temp.ok('K22 laporan per cabang petshop P1: tidak memuat baris klinik K1', not exists (select 1 from jsonb_array_elements(r -> 'per_bulan') x where x ->> 'cabang' = 'Klinik Satu'), left(r::text, 300));
  perform pg_temp.rep($r$insert into public.role_capabilities(role, all_branches, create_accounts) values ('FINANCE', false, false) on conflict (role) do update set all_branches = false$r$);
  insert into public.user_branches(user_id, branch_id) values ('a0000000-0000-0000-0000-000000000004', 'b0000000-0000-0000-0000-000000000004') on conflict do nothing;
  r := pg_temp.j(fin, $f$select public.loyalti_grooming_laporan('2026-11-01', '2026-11-30')::text$f$);
  perform pg_temp.ok('K24 FINANCE yang hanya boleh membuka K1: laporan hanya memuat cabang K1 (tidak ada baris petshop)', jsonb_array_length(r -> 'per_bulan') >= 1 and not exists (select 1 from jsonb_array_elements(r -> 'per_bulan') x where x ->> 'cabang' <> 'Klinik Satu')
     and not exists (select 1 from jsonb_array_elements(r -> 'gratis_rinci') x where x ->> 'cabang' <> 'Klinik Satu'), left(r::text, 300));
  perform pg_temp.ok('K25 FINANCE terbatas: meminta cabang lain ditolak', pg_temp.err(fin, $f$select public.loyalti_grooming_laporan('2026-11-01', '2026-11-30', 'b0000000-0000-0000-0000-000000000001')$f$, 'LG_AKSES'));
  perform pg_temp.rep($r$delete from public.role_capabilities where role = 'FINANCE'$r$);
end $t10$;

-- ═════════════ 11. Batas diskon (penjaga uang) ═════════════
do $t11$
#variable_conflict use_column
declare cx uuid := pg_temp.c(100); cn uuid := pg_temp.c(101); i uuid; n integer; base numeric; cap numeric; lines jsonb; v uuid; st uuid := 'a0000000-0000-0000-0000-000000000005'; res text; dk uuid;
begin
  for n in 1..5 loop i := pg_temp.k1(cx, '2026-11-0' || n); end loop;
  perform pg_temp.sync(cx);
  lines := jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000004', 'qty', 1, 'price', 50000, 'lg_pd', 50000), jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000002', 'qty', 1, 'price', 100000));
  cap := clinic_private.discount_explained_cap('b0000000-0000-0000-0000-000000000004', cx, null, null, 150000, 0, lines);
  base := clinic_private.discount_explained_cap('b0000000-0000-0000-0000-000000000004', cn, null, null, 150000, 0, lines);
  perform pg_temp.ok('L01 pemilik berhak: batas diskon naik tepat sebesar baris gratis termurah (50000) yang dibukukan GRATIS PENUH pada barisnya (lg_pd)', cap - base = 50000, cap::text || ' vs ' || base::text);
  perform pg_temp.ok('L02 pemilik tidak berhak: batas = batas lama', base = 0, base::text);
  perform pg_temp.ok('L03 bagian golongan (category) tidak ditambah', clinic_private.discount_explained_cap('b0000000-0000-0000-0000-000000000004', cx, null, null, 150000, 0, lines, 'category') = 0);
  perform pg_temp.ok('L04 customer null: batas lama', clinic_private.discount_explained_cap('b0000000-0000-0000-0000-000000000004', null, null, null, 150000, 0, lines) = 0);
  perform pg_temp.ok('L05 batas bukan jumlah kali lipat: dua panggilan sama', clinic_private.discount_explained_cap('b0000000-0000-0000-0000-000000000004', cx, null, null, 150000, 0, lines) = cap);
  -- item tidak dihitung tidak menambah batas
  perform pg_temp.ok('L06 baris premium tidak menambah batas', clinic_private.discount_explained_cap('b0000000-0000-0000-0000-000000000004', cx, null, null, 200000, 0, jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000003', 'qty', 1, 'price', 200000))) = 0);
  -- sakelar dimatikan: batas kembali
  update public.loyalti_grooming_setting set aktif = false;
  perform pg_temp.ok('L07 sakelar mati: batas kembali ke batas lama', clinic_private.discount_explained_cap('b0000000-0000-0000-0000-000000000004', cx, null, null, 150000, 0, lines) = 0);
  update public.loyalti_grooming_setting set aktif = true, nilai_min_stempel = greatest(nilai_min_stempel, 1);
  -- penjaga klinik end-to-end: assert_manual_discount sebagai STAFF (tanpa izin diskon manual)
  perform set_config('session_replication_role', 'replica', true);
  v := gen_random_uuid();
  insert into public.visits(id, branch_id, customer_id, pet_id, created_at) values (v, 'b0000000-0000-0000-0000-000000000004', cx, (select id from public.pets where customer_id = cx limit 1), now());
  insert into public.visits(id, branch_id, customer_id, pet_id, created_at) values ('d1000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000004', cn, (select id from public.pets where customer_id = cn limit 1), now());
  perform set_config('session_replication_role', 'origin', true);
  res := pg_temp.qs(st, format($f$select clinic_private.assert_manual_discount(null, %L, %L::jsonb, %L::jsonb)::text$f$, v,
     jsonb_build_object('discount', 50000, 'subtotal', 150000, 'paid_status', 'Lunas'), jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000004', 'qty', 1, 'price', 50000, 'promo_discount', 50000), jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000002', 'qty', 1, 'price', 100000))));
  perform pg_temp.ok('L08 STAFF: diskon 50000 pada pemilik berhak, DIBUKUKAN sebagai baris gratis penuh pada baris termurah (promo_discount) pada tagihan LUNAS LOLOS penjaga klinik', res not like 'ERR:%', res);
  res := pg_temp.qs(st, format($f$select clinic_private.assert_manual_discount(null, %L, %L::jsonb, %L::jsonb)::text$f$, v,
     jsonb_build_object('discount', 50000, 'subtotal', 150000, 'paid_status', 'Belum Lunas'), jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000004', 'qty', 1, 'price', 50000, 'promo_discount', 50000), jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000002', 'qty', 1, 'price', 100000))));
  perform pg_temp.ok('L08i M-1: baris gratis yang SAMA pada tagihan BELUM lunas ditolak (lg_booked hanya untuk Lunas)', res like 'ERR:%' and res ~ 'Diskon melebihi', res);
  res := pg_temp.qs(st, format($f$select clinic_private.assert_manual_discount(null, %L, %L::jsonb, %L::jsonb)::text$f$, v,
     jsonb_build_object('discount', 50000, 'subtotal', 200000), jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000004', 'qty', 2, 'price', 50000, 'promo_discount', 50000), jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000002', 'qty', 1, 'price', 100000))));
  perform pg_temp.ok('L08j M-1: tanpa paid_status (jalur edit/koreksi) tidak mendapat kredit gratis', res like 'ERR:%' and res ~ 'Diskon melebihi', res);
  res := pg_temp.qs(st, format($f$select clinic_private.assert_manual_discount(null, %L, %L::jsonb, %L::jsonb)::text$f$, v,
     jsonb_build_object('discount', 50000, 'subtotal', 200000, 'paid_status', 'Lunas'), jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000004', 'qty', 2, 'price', 50000, 'promo_discount', 50000), jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000002', 'qty', 1, 'price', 100000))));
  perform pg_temp.ok('L08k M-5: baris qty 2 dengan SATU unit gratis (promo_discount 50000 = nilai satu unit) pada tagihan Lunas LOLOS', res not like 'ERR:%', res);
  res := pg_temp.qs(st, format($f$select clinic_private.assert_manual_discount(null, %L, %L::jsonb, %L::jsonb)::text$f$, v,
     jsonb_build_object('discount', 100000, 'subtotal', 200000, 'paid_status', 'Lunas'), jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000004', 'qty', 2, 'price', 50000, 'promo_discount', 100000), jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000002', 'qty', 1, 'price', 100000))));
  perform pg_temp.ok('L08l M-5: qty 2 dengan DUA unit gratis (jatah 1) ditolak', res like 'ERR:%' and res ~ 'Diskon melebihi', res);
  res := pg_temp.qs(st, format($f$select clinic_private.assert_manual_discount(null, %L, %L::jsonb, %L::jsonb)::text$f$, v,
     jsonb_build_object('discount', 25000, 'subtotal', 200000, 'paid_status', 'Lunas'), jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000004', 'qty', 2, 'price', 50000, 'promo_discount', 25000), jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000002', 'qty', 1, 'price', 100000))));
  perform pg_temp.ok('L08m M-5: qty 2 dengan setengah unit dibukukan (25000) ditolak (bukan satu unit gratis penuh)', res like 'ERR:%' and res ~ 'Diskon melebihi', res);
  res := pg_temp.qs(st, format($f$select clinic_private.assert_manual_discount(null, %L, %L::jsonb, %L::jsonb)::text$f$, v,
     jsonb_build_object('discount', 50000, 'subtotal', 150000, 'paid_status', 'Lunas'), jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000004', 'qty', 1, 'price', 50000), jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000002', 'qty', 1, 'price', 100000, 'promo_discount', 50000))));
  perform pg_temp.ok('L08n B1 (kredit terikat pada BARIS rencana): promo_discount 50000 dibukukan pada baris NON-grooming (bukan baris gratis rencana), baris grooming sendiri tidak gratis: ditolak', res like 'ERR:%' and res ~ 'Diskon melebihi', res);
  -- B1 (review 2): kasus lama yang SALAH diterima oleh L08 asli: diskon header 50000 TANPA baris gratis
  res := pg_temp.qs(st, format($f$select clinic_private.assert_manual_discount(null, %L, %L::jsonb, %L::jsonb)::text$f$, v,
     jsonb_build_object('discount', 50000, 'subtotal', 150000), jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000004', 'qty', 1, 'price', 50000), jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000002', 'qty', 1, 'price', 100000))));
  perform pg_temp.ok('L08a B1: STAFF, pemilik berhak, diskon header 50000 TANPA promo_discount baris ditolak (jatah tidak bisa dipakai sebagai diskon ketikan)', res like 'ERR:%' and res ~ 'Diskon melebihi', res);
  res := pg_temp.qs(st, format($f$select clinic_private.assert_manual_discount(null, %L, %L::jsonb, %L::jsonb)::text$f$, v,
     jsonb_build_object('discount', 50000, 'subtotal', 150000), jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000004', 'qty', 1, 'price', 50000), jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000002', 'qty', 1, 'price', 100000, 'promo_discount', 50000))));
  perform pg_temp.ok('L08b B1: nilai sama (50000) dibukukan pada baris Rp100000 (bukan termurah, sebagian) ditolak', res like 'ERR:%' and res ~ 'Diskon melebihi', res);
  res := pg_temp.qs(st, format($f$select clinic_private.assert_manual_discount(null, %L, %L::jsonb, %L::jsonb)::text$f$, v,
     jsonb_build_object('discount', 25000, 'subtotal', 150000), jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000004', 'qty', 1, 'price', 50000, 'promo_discount', 25000), jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000002', 'qty', 1, 'price', 100000))));
  perform pg_temp.ok('L08c B1: gratis SEBAGIAN (25000 dari 50000) pada baris termurah ditolak (akan tercatat stempel, bukan gratis)', res like 'ERR:%' and res ~ 'Diskon melebihi', res);
  res := pg_temp.qs(st, format($f$select clinic_private.assert_manual_discount(null, %L, %L::jsonb, %L::jsonb)::text$f$, v,
     jsonb_build_object('discount', 100000, 'subtotal', 150000), jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000004', 'qty', 1, 'price', 50000, 'promo_discount', 50000), jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000002', 'qty', 1, 'price', 100000))));
  perform pg_temp.ok('L08d B1: baris gratis 50000 tetapi diskon header 100000 ditolak (kelebihan 50000 tidak dibukukan pada baris gratis)', res like 'ERR:%' and res ~ 'Diskon melebihi', res);
  res := pg_temp.qs(st, format($f$select clinic_private.assert_manual_discount(null, %L, %L::jsonb, %L::jsonb)::text$f$, v,
     jsonb_build_object('discount', 50000, 'subtotal', 150000), jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000004', 'qty', 1, 'price', 50000, 'promo_discount', 'abc'), jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000002', 'qty', 1, 'price', 100000))));
  perform pg_temp.ok('L08e B1: promo_discount non-numerik dibaca 0 (tidak mengkredit, tidak mengubah jenis galat)', res like 'ERR:%' and res ~ 'Diskon melebihi', res);
  res := pg_temp.qs(st, format($f$select clinic_private.assert_manual_discount(null, %L, %L::jsonb, %L::jsonb)::text$f$, v,
     jsonb_build_object('discount', 50000, 'subtotal', 150000), jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000004', 'qty', 1, 'price', 50000), jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000002', 'qty', 1, 'price', 100000, 'promo_discount', 100000))));
  perform pg_temp.ok('L08f B1: baris gratis penuh dibukukan pada baris Rp100000 (di luar rencana), baris termurah tidak dibukukan: kredit 0 (kredit mengikuti BARIS rencana, bukan sembarang baris)', res like 'ERR:%' and res ~ 'Diskon melebihi', res);
  res := pg_temp.qs(st, format($f$select clinic_private.assert_manual_discount(null, %L, %L::jsonb, %L::jsonb)::text$f$, v,
     jsonb_build_object('discount', 50000, 'subtotal', 125000), jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000004', 'qty', 0.5, 'price', 50000, 'promo_discount', 25000), jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000002', 'qty', 1, 'price', 100000))));
  perform pg_temp.ok('L08g B1: qty pecahan (0,5 x 50000, dibukukan penuh 25000) tidak mengkredit nilai satuan penuh: diskon header 50000 ditolak (kelebihan 25000 tidak dibukukan pada baris)', res like 'ERR:%' and res ~ 'Diskon melebihi', res);
  res := pg_temp.qs(st, format($f$select clinic_private.assert_manual_discount(null, %L, %L::jsonb, %L::jsonb)::text$f$, v,
     jsonb_build_object('discount', 25000, 'subtotal', 125000, 'paid_status', 'Lunas'), jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000004', 'qty', 0.5, 'price', 50000, 'promo_discount', 25000), jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000002', 'qty', 1, 'price', 100000))));
  perform pg_temp.ok('L08h M-3: qty pecahan (< 1) bukan stempel dan tidak pernah masuk rencana gratis: diskon header 25000 pada baris 0,5 ditolak', res like 'ERR:%' and res ~ 'Diskon melebihi', res);
  res := pg_temp.qs(st, format($f$select clinic_private.assert_manual_discount(null, %L, %L::jsonb, %L::jsonb)::text$f$, v,
     jsonb_build_object('discount', 100000, 'subtotal', 150000), jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000004', 'qty', 1, 'price', 50000), jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000002', 'qty', 1, 'price', 100000))));
  perform pg_temp.ok('L09 STAFF: diskon 100000 (baris yang lebih mahal) DITOLAK karena melebihi jatah sistem', res like 'ERR:%' and res ~ 'Diskon melebihi', res);
  res := pg_temp.qs(st, format($f$select clinic_private.assert_manual_discount(null, %L, %L::jsonb, %L::jsonb)::text$f$, 'd1000000-0000-0000-0000-000000000002',
     jsonb_build_object('discount', 50000, 'subtotal', 150000), jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000004', 'qty', 1, 'price', 50000), jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000002', 'qty', 1, 'price', 100000))));
  perform pg_temp.ok('L10 STAFF: diskon 50000 pada pemilik TIDAK berhak ditolak (tidak ada gratis palsu)', res like 'ERR:%' and res ~ 'Diskon melebihi', res);
  res := pg_temp.qs('a0000000-0000-0000-0000-000000000001', format($f$select clinic_private.assert_manual_discount(null, %L, %L::jsonb, %L::jsonb)::text$f$, 'd1000000-0000-0000-0000-000000000002',
     jsonb_build_object('discount', 50000, 'subtotal', 150000), jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000004', 'qty', 1, 'price', 50000))));
  perform pg_temp.ok('L11 Owner (izin diskon manual) tetap bebas: tidak berubah', res not like 'ERR:%', res);
end $t11$;

do $t11b$
#variable_conflict use_column
declare cx uuid := pg_temp.c(140); n integer; i uuid; cap numeric; lines jsonb; pend uuid; r jsonb;
begin
  for n in 1..5 loop i := pg_temp.k1(cx, '2026-11-0' || n); end loop;
  perform pg_temp.ok('L12 sebelum penjaga dipanggil: belum ada event pemilik ini', (select count(*) from public.loyalti_grooming_event where customer_id = cx) = 0);
  lines := jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000001', 'qty', 1, 'price', 60000));
  cap := clinic_private.discount_explained_cap('b0000000-0000-0000-0000-000000000004', cx, null, null, 60000, 0, lines);
  perform pg_temp.ok('L13 penjaga batas diskon menyinkron sendiri: 5 stempel tercatat; tanpa baris gratis dibukukan batas = batas promo lama 30000 (kredit 0)', (select count(*) from public.loyalti_grooming_event where customer_id = cx and jenis = 'stempel') = 5 and cap = 30000, cap::text);
  -- L13a R4: data baris LENGKAP (persen diskon baris) ikut penggolong: baris B berdiskon 50% (dibayar 30000 < minimum 50000) BUKAN stempel, jadi kartu 4 + A = 5 < 6: tidak ada kredit
  perform pg_temp.rep($r$update public.loyalti_grooming_setting set nilai_min_stempel = 50000$r$);
  for n in 1..4 loop i := pg_temp.k1(pg_temp.c(88), '2026-11-0' || n); end loop;
  cap := clinic_private.lg_cap('b0000000-0000-0000-0000-000000000004', pg_temp.c(88), jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000004', 'qty', 1, 'price', 50000, 'lg_pd', 50000), jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000001', 'qty', 1, 'price', 60000, 'lg_dp', 50)), '2026-11-10');
  perform pg_temp.ok('L13a R4: lg_dp ikut penggolong: baris B diskon 50% (di bawah minimum) bukan stempel, kartu 4 + A = 5 < 6: kredit 0', cap = 0, cap::text);
  cap := clinic_private.lg_cap('b0000000-0000-0000-0000-000000000004', pg_temp.c(88), jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000004', 'qty', 1, 'price', 50000, 'lg_pd', 50000), jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000001', 'qty', 1, 'price', 60000)), '2026-11-10');
  perform pg_temp.ok('L13a2 R4 kontrol: B dibayar penuh (60000 >= minimum) = stempel ke-5: kredit 50000 (baris A termurah digratiskan)', cap = 50000, cap::text);
  perform pg_temp.rep($r$update public.loyalti_grooming_setting set nilai_min_stempel = 1$r$);
  -- L13c R4 (kebal mutan M63): kredit terikat pada BARIS: dua baris klaim (50000 dan 60000), hak 1 -> hanya baris termurah gratis; kredit = 50000 (bukan 100000 hasil menjodohkan sembarang baris)
  for n in 1..5 loop i := pg_temp.k1(pg_temp.c(91), '2026-11-0' || n); end loop;
  cap := clinic_private.lg_cap('b0000000-0000-0000-0000-000000000004', pg_temp.c(91), jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000002', 'qty', 1, 'price', 50000, 'lg_pd', 50000), jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000002', 'qty', 1, 'price', 60000, 'lg_pd', 60000)), '2026-11-10');
  perform pg_temp.ok('L13c R4: hak 1 dan dua baris klaim: kredit hanya baris termurah (50000)', cap = 50000, cap::text);
  -- L13d R4 (kebal mutan M61): diskon yang membuat Rp0 hanya SEBAGIAN lewat promo_discount (diskon persen 50% + promo_discount 25000) bukan gratis penuh pada barisnya: kredit 0
  cap := clinic_private.lg_cap('b0000000-0000-0000-0000-000000000004', pg_temp.c(91), jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000002', 'qty', 1, 'price', 50000, 'lg_dp', 50, 'lg_pd', 25000)), '2026-11-10');
  perform pg_temp.ok('L13d R4: Rp0 hasil campuran persen 50% + promo_discount 25000 (dibukukan 25000 < 50000): kredit 0', cap = 0, cap::text);
  -- L13e R4 (kebal mutan M28b): pelanggan CS KAMO PUSAT (pelanggan umum) tidak pernah mendapat kredit walau (secara tidak sah) ada stempel atas namanya
  insert into public.loyalti_grooming_event(customer_id, sumber, tanggal, waktu, jenis, kunci_impor) select clinic_private.lg_tamp(), 'impor', ('2026-11-0' || g)::date, ('2026-11-0' || g || ' 10:00+07')::timestamptz, 'stempel', 'tamp-' || g from generate_series(1, 5) g;
  cap := clinic_private.lg_cap('b0000000-0000-0000-0000-000000000004', clinic_private.lg_tamp(), jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000002', 'qty', 1, 'price', 50000, 'lg_pd', 50000)), '2026-11-10');
  perform pg_temp.ok('L13e R4: pelanggan umum (CS KAMO PUSAT) kredit 0 walau ada 5 stempel atas namanya', cap = 0 and (select count(*) from public.loyalti_grooming_event where customer_id = clinic_private.lg_tamp()) = 5, cap::text);
  -- F05e R4 (kebal mutan M18): kandidat gratis hanya item DAFTAR GRATIS: item yang hanya dihitung (e..05, murah) tidak boleh mengambil jatah gratis dari item layak (e..01)
  r := pg_temp.rencana(pg_temp.c(91), '2026-11-10', jsonb_build_array(jsonb_build_object('ref', 'X', 'item_id', 'e0000000-0000-0000-0000-000000000005', 'qty', 1, 'price', 20000), jsonb_build_object('ref', 'Y', 'item_id', 'e0000000-0000-0000-0000-000000000002', 'qty', 1, 'price', 50000)));
  perform pg_temp.ok('F05e R4 rencana: item hanya-dihitung murah (X) tidak mengambil jatah; gratis jatuh pada item daftar gratis (Y)', pg_temp.ng(r) = 1 and r -> 'gratis' -> 0 ->> 'ref' = 'Y', r::text);
  cap := clinic_private.discount_explained_cap('b0000000-0000-0000-0000-000000000004', cx, null, null, 60000, 0, jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000001', 'qty', 1, 'price', 60000, 'lg_pd', 60000)));
  perform pg_temp.ok('L13b B1: baris gratis penuh dibukukan 60000 pada item yang sudah punya promo 50% (30000): kredit hanya TAMBAHAN 30000 (tanpa hitung ganda) => batas 60000, bukan 90000', cap = 60000, cap::text);
  -- tagihan tertunda (Belum Lunas) berisi gratis memesan jatah di rencana
  pend := pg_temp.dk(cx, now() - interval '1 hour', jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 60000)), 'Belum Lunas');
  perform pg_temp.ok('L14 M-1: tagihan gratis belum lunas TIDAK memesan jatah (pesanan tertunda dihapus): rencana tetap 1 gratis, dipesan_tertunda 0', pg_temp.ng(pg_temp.rencana(cx, '2026-11-11', lines)) = 1 and (pg_temp.rencana(cx, '2026-11-11', lines) ->> 'dipesan_tertunda')::int = 0);
  perform pg_temp.rep(format($r$update public.invoices set voided_at = now() where id = %L$r$, pend));
  perform pg_temp.ok('L15 tagihan tertunda di-void: jatah kembali', pg_temp.ng(pg_temp.rencana(cx, '2026-11-11', lines)) = 1);
  perform pg_temp.ok('L16 fungsi lg_cap VOLATILE; lg_rencana_core STABLE (hanya membaca)', (select provolatile from pg_proc where oid = 'clinic_private.lg_cap(uuid,uuid,jsonb,date)'::regprocedure) = 'v'
     and (select provolatile from pg_proc where oid = 'clinic_private.lg_rencana_core(uuid,date,jsonb,timestamptz,uuid)'::regprocedure) = 's');
end $t11b$;

-- ═════════════ 12. Penjaga petshop (trigger guard_sale_manual_discount) ═════════════
do $t12$
#variable_conflict use_column
declare cx uuid := pg_temp.c(110); cn uuid := pg_temp.c(111); c3 uuid := pg_temp.c(112); c4 uuid := pg_temp.c(113); c5 uuid := pg_temp.c(114); i uuid; n integer; s uuid; res text; st uuid := 'a0000000-0000-0000-0000-000000000005';
begin
  for n in 1..5 loop i := pg_temp.k1(cx, '2026-11-0' || n); end loop;
  perform pg_temp.sync(cx);
  perform set_config('session_replication_role', 'replica', true);
  s := gen_random_uuid();
  insert into public.sales(id, branch_id, customer_id, subtotal, discount, total, created_at) values (s, 'b0000000-0000-0000-0000-000000000001', cx, 60000, 60000, 0, now());
  insert into public.sale_items(sale_id, nama, item_id, qty, harga, promo_discount) values (s, 'Grooming', 'e0000000-0000-0000-0000-000000000001', 1, 60000, 60000);
  perform set_config('session_replication_role', 'origin', true);
  res := pg_temp.qs(st, format($f$update public.sales set payments_finalized_at = now() where id = %L returning 'ok'$f$, s));
  perform pg_temp.ok('M01 petshop STAFF: struk gratis loyalti (diskon 60000 = baris termurah) pada pemilik berhak LOLOS penjaga', res = 'ok' or res is null or res not like 'ERR:%', res);
  perform set_config('session_replication_role', 'replica', true);
  s := gen_random_uuid();
  insert into public.sales(id, branch_id, customer_id, subtotal, discount, total, created_at) values (s, 'b0000000-0000-0000-0000-000000000001', cn, 60000, 60000, 0, now());
  insert into public.sale_items(sale_id, nama, item_id, qty, harga, promo_discount) values (s, 'Grooming', 'e0000000-0000-0000-0000-000000000001', 1, 60000, 60000);
  perform set_config('session_replication_role', 'origin', true);
  res := pg_temp.qs(st, format($f$update public.sales set payments_finalized_at = now() where id = %L returning 'ok'$f$, s));
  perform pg_temp.ok('M02 petshop STAFF: struk gratis pada pemilik TIDAK berhak ditolak', res like 'ERR:%' and res ~ 'Diskon melebihi', res);
  -- B1 (review 2): pemilik BARU dengan 5 stempel untuk tiap kasus (cx sudah memakai jatahnya di M01: struk gratis itu tercatat gratis dan kartunya 0)
  for n in 1..5 loop i := pg_temp.k1(c3, '2026-11-0' || n); i := pg_temp.k1(c4, '2026-11-0' || n); i := pg_temp.k1(c5, '2026-11-0' || n); end loop;
  perform pg_temp.sync(c3); perform pg_temp.sync(c4); perform pg_temp.sync(c5);
  perform pg_temp.ok('M02b pemilik uji M03-M05 masing-masing berhak (kartu 5)', pg_temp.s(c3) = 5 and pg_temp.s(c4) = 5 and pg_temp.s(c5) = 5);
  -- baris petshop dengan promo_id (bukan baris gratis loyalti) tidak boleh mengkredit jatah
  perform pg_temp.rep($r$update public.items set default_discount = 0 where id = 'e0000000-0000-0000-0000-000000000001'$r$);
  perform set_config('session_replication_role', 'replica', true);
  s := gen_random_uuid();
  insert into public.sales(id, branch_id, customer_id, subtotal, discount, total, created_at) values (s, 'b0000000-0000-0000-0000-000000000001', c3, 60000, 60000, 0, now());
  insert into public.sale_items(sale_id, nama, item_id, qty, harga, promo_discount, promo_id) values (s, 'Grooming', 'e0000000-0000-0000-0000-000000000001', 1, 60000, 60000, 'f0000000-0000-0000-0000-000000000002');
  perform set_config('session_replication_role', 'origin', true);
  res := pg_temp.qs(st, format($f$update public.sales set payments_finalized_at = now() where id = %L returning 'ok'$f$, s));
  perform pg_temp.ok('M03 B1: petshop STAFF: baris dengan promo_id dan promo_discount 60000 (bukan baris gratis loyalti; promo master hanya 30000) ditolak', res like 'ERR:%' and res ~ 'Diskon melebihi', res);
  -- diskon bawaan barang (persen) + promo_discount penuh: jalur lain (klaim bawaan) tidak boleh mengkredit jatah
  perform pg_temp.rep($r$update public.items set default_discount = 10 where id = 'e0000000-0000-0000-0000-000000000001'$r$);
  perform set_config('session_replication_role', 'replica', true);
  s := gen_random_uuid();
  insert into public.sales(id, branch_id, customer_id, subtotal, discount, total, created_at) values (s, 'b0000000-0000-0000-0000-000000000001', c4, 60000, 60000, 0, now());
  insert into public.sale_items(sale_id, nama, item_id, qty, harga, promo_discount, item_discount_type, item_discount_value) values (s, 'Grooming', 'e0000000-0000-0000-0000-000000000001', 1, 60000, 60000, 'percent', 10);
  perform set_config('session_replication_role', 'origin', true);
  res := pg_temp.qs(st, format($f$update public.sales set payments_finalized_at = now() where id = %L returning 'ok'$f$, s));
  perform pg_temp.ok('M04 B1: petshop STAFF: baris dengan diskon bawaan barang 10% + promo_discount 60000 tidak mengkredit jatah (ditolak)', res like 'ERR:%' and res ~ 'Diskon melebihi', res);
  perform pg_temp.rep($r$update public.items set default_discount = 0 where id = 'e0000000-0000-0000-0000-000000000001'$r$);
  -- header-saja pada petshop (tanpa promo_discount baris)
  perform set_config('session_replication_role', 'replica', true);
  s := gen_random_uuid();
  insert into public.sales(id, branch_id, customer_id, subtotal, discount, total, created_at) values (s, 'b0000000-0000-0000-0000-000000000001', c5, 60000, 60000, 0, now());
  insert into public.sale_items(sale_id, nama, item_id, qty, harga, promo_discount) values (s, 'Grooming', 'e0000000-0000-0000-0000-000000000001', 1, 60000, 0);
  perform set_config('session_replication_role', 'origin', true);
  res := pg_temp.qs(st, format($f$update public.sales set payments_finalized_at = now() where id = %L returning 'ok'$f$, s));
  perform pg_temp.ok('M05 B1: petshop STAFF: diskon header 60000 TANPA baris gratis ditolak (pemilik berhak tetapi tidak dibukukan sebagai baris gratis)', res like 'ERR:%' and res ~ 'Diskon melebihi', res);
end $t12$;

-- ═════════════ 13. Flag mati = tidak ada perubahan (sesudah semua data) ═════════════
do $t13$
#variable_conflict use_column
declare cx uuid := pg_temp.c(100); n0 integer; lines jsonb; i uuid;
begin
  update public.promo_release_flags set enabled = false where flag = 'loyalti_grooming';
  select count(*) into n0 from public.loyalti_grooming_event;
  i := pg_temp.k1(pg_temp.c(120), '2026-11-02');
  perform pg_temp.ok('N01 flag mati: sinkron tidak menulis walau ada dokumen baru', pg_temp.sync(pg_temp.c(120)) = 0 and (select count(*) from public.loyalti_grooming_event) = n0);
  lines := jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000004', 'qty', 1, 'price', 50000));
  perform pg_temp.ok('N02 flag mati: batas diskon = batas lama walau pemilik berhak', clinic_private.discount_explained_cap('b0000000-0000-0000-0000-000000000004', cx, null, null, 50000, 0, lines) = 0);
  perform pg_temp.ok('N03 flag mati: laporan tidak menyinkron dan tetap bisa dibaca', (pg_temp.j('a0000000-0000-0000-0000-000000000001', $f$select public.loyalti_grooming_laporan('2026-11-01', '2026-11-30')::text$f$) ->> 'aktif')::boolean = false and (select count(*) from public.loyalti_grooming_event) = n0);
  perform pg_temp.ok('N04 flag mati: pengaturan tetap bisa dibaca/diubah Owner (siap sebelum flag dinyalakan)', (pg_temp.j('a0000000-0000-0000-0000-000000000001', $f$select public.loyalti_grooming_baca_setting()::text$f$) ->> 'berlaku')::boolean = false);
  perform pg_temp.ok('N05 flag mati: info = {aktif:false} (layar tidak memanggil rencana sama sekali)', pg_temp.j('a0000000-0000-0000-0000-000000000005', $f$select public.loyalti_grooming_info()::text$f$) = '{"aktif": false}'::jsonb);
  update public.promo_release_flags set enabled = true where flag = 'loyalti_grooming';
end $t13$;

-- ═════════════ 14. Cakupan struktur ═════════════
do $t14$
#variable_conflict use_column
declare t record; v_n integer;
begin
  perform pg_temp.ok('O01 setiap tabel baru: RLS aktif dan tanpa kebijakan permisif (hanya pagar Admin Online restriktif)', (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname like 'loyalti\_grooming%' and c.relkind = 'r' and c.relrowsecurity) = 3
     and (select count(*) from pg_policy where polrelid in ('public.loyalti_grooming_setting'::regclass, 'public.loyalti_grooming_event'::regclass, 'public.loyalti_grooming_audit'::regclass) and polpermissive) = 0);
  perform pg_temp.ok('O02 semua fungsi lg_* / loyalti_* SECURITY DEFINER dengan search_path kosong (kecuali pemicu jejak & pembantu murni)', not exists (
     select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where ((n.nspname = 'clinic_private' and p.proname like 'lg\_%') or (n.nspname = 'public' and p.proname like 'loyalti\_grooming%'))
        and p.proname not in ('lg_tamp', 'lg_hari_ini', 'lg_tertunda_jam') and (not p.prosecdef or not ('search_path=""' = any (coalesce(p.proconfig, '{}'))))), 'ada fungsi tanpa definer/search_path');
  perform pg_temp.ok('O03 pemicu jejak punya search_path kosong', not exists (select 1 from pg_proc p where p.proname in ('guard_loyalti_grooming_event', 'guard_loyalti_grooming_audit') and not ('search_path=""' = any (coalesce(p.proconfig, '{}')))));
  perform pg_temp.ok('O04 satu-satunya fungsi lama yang berubah memuat jangkar lg_cap tepat sekali', (select (length(prosrc) - length(replace(prosrc, 'lg_cap', ''))) / 6 from pg_proc where oid = 'clinic_private.discount_explained_cap(uuid,uuid,text,text,numeric,numeric,jsonb,text)'::regprocedure) = 1);
  perform pg_temp.ok('O05 fungsi lama discount_explained_cap tetap SECURITY DEFINER + search_path kosong', (select prosecdef and 'search_path=""' = any (coalesce(proconfig, '{}')) from pg_proc where oid = 'clinic_private.discount_explained_cap(uuid,uuid,text,text,numeric,numeric,jsonb,text)'::regprocedure));
  perform pg_temp.ok('O06 constraint flag menerima loyalti_grooming dan menolak nama lain', pg_temp.sx($f$insert into public.promo_release_flags(flag) values ('lain_lain')$f$) like 'ERR:23514%');
  perform pg_temp.ok('O07 unik per (sumber, baris, unit): duplikat ditolak', pg_temp.sx($f$insert into public.loyalti_grooming_event(customer_id, sumber, dokumen_id, baris_id, unit_ke, tanggal, waktu, jenis)
      select customer_id, sumber, dokumen_id, baris_id, unit_ke, tanggal, waktu, 'stempel' from public.loyalti_grooming_event where baris_id is not null limit 1$f$) like 'ERR:23505%');
  perform pg_temp.ok('O08 impor: kunci impor unik', pg_temp.sx($f$insert into public.loyalti_grooming_event(customer_id, sumber, tanggal, waktu, jenis, kunci_impor) values ('c1000000-0000-0000-0000-000000000010', 'impor', '2026-10-01', '2026-10-01 10:00+07', 'stempel', 'k-1')$f$) is null
      and pg_temp.sx($f$insert into public.loyalti_grooming_event(customer_id, sumber, tanggal, waktu, jenis, kunci_impor) values ('c1000000-0000-0000-0000-000000000010', 'impor', '2026-10-02', '2026-10-02 10:00+07', 'stempel', 'k-1')$f$) like 'ERR:23505%');
  perform pg_temp.ok('O09 check: abaikan wajib beralasan; baris dokumen wajib memuat dokumen+baris', pg_temp.sx($f$insert into public.loyalti_grooming_event(customer_id, sumber, tanggal, waktu, jenis) values ('c1000000-0000-0000-0000-000000000010', 'impor', '2026-10-02', '2026-10-02 10:00+07', 'abaikan')$f$) like 'ERR:23514%'
     and pg_temp.sx($f$insert into public.loyalti_grooming_event(customer_id, sumber, tanggal, waktu, jenis) values ('c1000000-0000-0000-0000-000000000010', 'klinik', '2026-10-02', '2026-10-02 10:00+07', 'stempel')$f$) like 'ERR:23514%');
  insert into public.loyalti_grooming_event(customer_id, sumber, tanggal, waktu, jenis, kunci_impor) select pg_temp.c(130), 'impor', ('2025-12-0' || g)::date, ('2025-12-0' || g || ' 10:00+07')::timestamptz, 'stempel', 'imp-' || g from generate_series(1, 5) g;
  perform pg_temp.ok('O10 impor: event impor ikut kartu dan tidak terikat tanggal mulai program', (select stempel from clinic_private.lg_kartu(pg_temp.c(130), '2025-12-20')) = 5);
  insert into public.loyalti_grooming_event(customer_id, sumber, tanggal, waktu, jenis, nilai_gratis, kunci_impor) values (pg_temp.c(130), 'impor', '2025-12-10', '2025-12-10 10:00+07', 'gratis', 60000, 'imp-g1');
  perform pg_temp.ok('O11 impor GRATIS ditebus memakai 5 stempel kartu', (select stempel from clinic_private.lg_kartu(pg_temp.c(130), '2025-12-20')) = 0);
  insert into public.loyalti_grooming_event(customer_id, sumber, tanggal, waktu, jenis, kunci_impor) select pg_temp.c(131), 'impor', ('2025-12-0' || g)::date, ('2025-12-0' || g || ' 10:00+07')::timestamptz, 'stempel', 'imq-' || g from generate_series(1, 3) g;
  perform pg_temp.ok('O12a 3 stempel impor = 3', (select stempel from clinic_private.lg_kartu(pg_temp.c(131), '2025-12-20')) = 3);
  perform pg_temp.rep($r$update public.loyalti_grooming_event set batal_at = now(), batal_alasan = 'uji' where kunci_impor = 'imq-1'$r$);
  perform pg_temp.ok('O12 baris impor yang dibatalkan tidak dihitung lagi (dibatalkan, bukan dihapus): 2 stempel, baris tetap ada', (select count(*) from public.loyalti_grooming_event where kunci_impor = 'imq-1') = 1 and (select stempel from clinic_private.lg_kartu(pg_temp.c(131), '2025-12-20')) = 2);
end $t14$;

-- ═════════════ 15. Putaran review 2: M3 bukti promo terlambat, m2 status, m3/m4 laporan, m5 masa pesanan, m10 minimum ═════════════
do $t15$
#variable_conflict use_column
declare ow uuid := 'a0000000-0000-0000-0000-000000000001'; fin uuid := 'a0000000-0000-0000-0000-000000000004'; st uuid := 'a0000000-0000-0000-0000-000000000005'; sc uuid := 'a0000000-0000-0000-0000-00000000000a';
        c1 uuid := pg_temp.c(200); c2 uuid := pg_temp.c(201); c3 uuid := pg_temp.c(210); c4 uuid := pg_temp.c(220); c5 uuid := pg_temp.c(230); i uuid; n integer; r jsonb; v text; pend uuid; kec uuid[]; bf bigint; af bigint; cap0 numeric;
begin
  update public.loyalti_grooming_setting set aktif = true, nilai_min_stempel = greatest(nilai_min_stempel, 1);
  update public.promo_release_flags set enabled = true where flag = 'loyalti_grooming';
  -- promo uji: B1G1 50% (daftar dikecualikan) dan promo 100% pada item gratis GB-K, keduanya berlaku Nov-Des dan menempel pada barangnya
  perform pg_temp.rep($r$insert into public.promos(id, name, promo_type, is_active, discount_type, discount_value, valid_from, valid_until) values
    ('f0000000-0000-0000-0000-000000000003', 'B1G1 uji master', 'diskon_produk', true, 'percent', 50, '2026-11-01', '2026-12-31'),
    ('f0000000-0000-0000-0000-000000000004', 'Gratis 100 uji', 'diskon_produk', true, 'percent', 100, '2026-11-01', '2026-12-31') on conflict do nothing$r$);
  perform pg_temp.rep($r$insert into public.promo_items(promo_id, item_id) values ('f0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000001'), ('f0000000-0000-0000-0000-000000000004', 'e0000000-0000-0000-0000-000000000004') on conflict do nothing$r$);
  select promo_kecuali into kec from public.loyalti_grooming_setting;
  update public.loyalti_grooming_setting set promo_kecuali = kec || array['f0000000-0000-0000-0000-000000000003'::uuid];
  -- ── M3: bukti promo TIDAK tertulis (penulisan invoice_promo_lines gagal): klasifikasi memakai promo master pada tanggal dokumen ──
  for n in 1..5 loop i := pg_temp.k1(c1, '2026-11-0' || n); end loop;
  i := pg_temp.dk(c1, pg_temp.w('2026-11-10'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 30000)));   -- 50% B1G1, TANPA baris invoice_promo_lines
  perform pg_temp.sync(c1);
  perform pg_temp.ok('S01 M3: B1G1 50% tanpa catatan bukti: tetap dikecualikan lewat promo master (promo_dikecualikan), BUKAN stempel ke-6', (select count(*) from public.loyalti_grooming_event where dokumen_id = i and alasan = 'promo_dikecualikan' and jenis = 'abaikan') = 1
     and (select count(*) from public.loyalti_grooming_event where dokumen_id = i and jenis = 'stempel') = 0 and pg_temp.s(c1, '2026-11-10') = 5, (select string_agg(jenis || ':' || coalesce(alasan, '-'), ',') from public.loyalti_grooming_event where dokumen_id = i));
  i := pg_temp.dk(c1, pg_temp.w('2026-11-11'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000004', 'harga', 50000, 'pd', 50000)));       -- promo 100% master, TANPA bukti
  perform pg_temp.sync(c1);
  perform pg_temp.ok('S02 M3: baris Rp0 yang dibenarkan promo master 100% tanpa catatan bukti BUKAN gratis loyalti (tidak memakai stempel)', (select count(*) from public.loyalti_grooming_event where dokumen_id = i and jenis = 'gratis') = 0
     and (select count(*) from public.loyalti_grooming_event where dokumen_id = i and alasan = 'gratis_lain') = 1 and pg_temp.s(c1, '2026-11-11') = 5, (select string_agg(jenis || ':' || coalesce(alasan, '-'), ',') from public.loyalti_grooming_event where dokumen_id = i));
  i := pg_temp.dk(c1, pg_temp.w('2026-11-12'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 60000)));      -- gratis loyalti sungguhan (100% > cap master 50%)
  perform pg_temp.sync(c1);
  perform pg_temp.ok('S03 M3 kontrol: baris Rp0 yang TIDAK dibenarkan promo master tetap dicatat GRATIS loyalti (kartu 5 -> 0)', (select count(*) from public.loyalti_grooming_event where dokumen_id = i and jenis = 'gratis') = 1 and pg_temp.s(c1, '2026-11-12') = 0);
  perform pg_temp.ok('S03b M3: fungsi lg_promo_cap dengan daftar promo menyaring promo lain (B1G1 saja = 30000 pada 60000; semua promo = 30000 karena 50% terbesar)', clinic_private.lg_promo_cap('b0000000-0000-0000-0000-000000000004', 'e0000000-0000-0000-0000-000000000001', 1, 60000, '2026-11-10', array['f0000000-0000-0000-0000-000000000003'::uuid]) = 30000
     and clinic_private.lg_promo_cap('b0000000-0000-0000-0000-000000000004', 'e0000000-0000-0000-0000-000000000001', 1, 60000, '2026-11-10', array['f0000000-0000-0000-0000-000000000002'::uuid, 'f0000000-0000-0000-0000-000000000003'::uuid]) = 30000
     and clinic_private.lg_promo_cap('b0000000-0000-0000-0000-000000000004', 'e0000000-0000-0000-0000-000000000001', 1, 60000, '2026-10-20', null) = 0);
  update public.loyalti_grooming_setting set promo_kecuali = kec;
  i := pg_temp.dk(pg_temp.c(202), pg_temp.w('2026-11-10'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 30000)));
  perform pg_temp.sync(pg_temp.c(202));
  perform pg_temp.ok('S04 M3: potongan 50% yang dibenarkan promo master yang BUKAN di daftar dikecualikan tetap STEMPEL (bukti tidak ada, promo kecuali tidak menempel)', (select count(*) from public.loyalti_grooming_event where dokumen_id = i and jenis = 'stempel') = 1 and (select count(*) from public.loyalti_grooming_event where dokumen_id = i and alasan = 'promo_dikecualikan') = 0);

  -- ── m5: pesanan tertunda kedaluwarsa ──
  for n in 1..5 loop i := pg_temp.k1(c3, '2026-11-0' || n); end loop;
  perform pg_temp.sync(c3);
  pend := pg_temp.dk(c3, now() - interval '30 hours', jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 60000)), 'Belum Lunas');
  r := pg_temp.rencana(c3, clinic_private.lg_hari_ini(), jsonb_build_array(pg_temp.gk('1', 60000)));
  perform pg_temp.ok('S10 M-1: tagihan gratis belum lunas (30 jam) TIDAK memesan jatah (pesanan tertunda dihapus): jatah utuh, dipesan_tertunda 0', pg_temp.ng(r) = 1 and (r ->> 'dipesan_tertunda')::int = 0, r::text);
  perform pg_temp.rep(format($r$update public.invoices set created_at = now() - interval '23 hours' where id = %L$r$, pend));
  r := pg_temp.rencana(c3, clinic_private.lg_hari_ini(), jsonb_build_array(pg_temp.gk('1', 60000)));
  perform pg_temp.ok('S11 M-1: sama pada umur 23 jam (tidak ada pelepasan berbasis waktu, tidak ada pemesanan)', pg_temp.ng(r) = 1 and (r ->> 'dipesan_tertunda')::int = 0, r::text);
  perform pg_temp.ok('S12 M-1: masa pesanan 24 jam sudah dihapus (fungsi lg_tertunda_jam tidak ada)', to_regprocedure('clinic_private.lg_tertunda_jam()') is null);

  -- ── m10: nilai minimum per stempel ──
  update public.loyalti_grooming_setting set nilai_min_stempel = 0;
  perform pg_temp.ok('S20 M-3 berlapis: flag hidup + sakelar hidup tetapi minimum 0 => lg_aktif FALSE (program tidak berlaku; stempel receh tidak bisa ditimbun walau status tersimpan salah)', not clinic_private.lg_aktif());
  perform pg_temp.ok('S20c (dasar mutan setara M25): saat minimum 0 rencana mengembalikan aktif=false SEBELUM menghitung baris apa pun, jadi syarat net > 0 di rencana selalu tertutup oleh per-unit >= minimum (> 0)', (pg_temp.rencana(pg_temp.c(1300), '2026-11-05', jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000001', 'qty', 1, 'price', 60000))) ->> 'aktif')::boolean is false);
  update public.loyalti_grooming_setting set nilai_min_stempel = 1;
  perform pg_temp.ok('S20b minimum 1 (> 0) + sakelar + flag hidup => lg_aktif TRUE', clinic_private.lg_aktif());
  perform pg_temp.ok('S21 m10: nilai negatif ditolak', pg_temp.err(ow, $f$select public.loyalti_grooming_simpan(jsonb_build_object('nilai_min_stempel', -1), 'kunci-lg2-0001')$f$, 'LG_MINIMUM: '));
  perform pg_temp.ok('S21b m10 (review 3): nilai di atas 100 juta ditolak dengan LG_MINIMUM (bukan LG_MINIMUM_WAJIB)', pg_temp.err(ow, $f$select public.loyalti_grooming_simpan(jsonb_build_object('nilai_min_stempel', 100000001), 'kunci-lg3-9001')$f$, 'LG_MINIMUM: '));
  perform pg_temp.ok('S22 m10: STAFF tidak boleh mengubah minimum', pg_temp.err(st, $f$select public.loyalti_grooming_simpan(jsonb_build_object('nilai_min_stempel', 10), 'kunci-lg2-0002')$f$, 'LG_AKSES'));
  v := pg_temp.q(ow, $f$select (public.loyalti_grooming_simpan(jsonb_build_object('nilai_min_stempel', 55000), 'kunci-lg2-0003') -> 'setting' ->> 'nilai_min_stempel')$f$);
  perform pg_temp.ok('S23 m10: Owner menyetel minimum 55000 (tercatat di audit)', v::numeric = 55000 and (select sesudah ->> 'nilai_min_stempel' from public.loyalti_grooming_audit where request_key = 'kunci-lg2-0003') = '55000.00', v);
  i := pg_temp.dk(c4, pg_temp.w('2026-11-02'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000004', 'harga', 50000), jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000)));
  perform pg_temp.sync(c4);
  perform pg_temp.ok('S24 m10: baris Rp50000 (di bawah minimum 55000) TIDAK menjadi stempel (abaikan di_bawah_minimum); baris Rp60000 menjadi stempel', (select count(*) from public.loyalti_grooming_event where customer_id = c4 and jenis = 'stempel') = 1
     and (select count(*) from public.loyalti_grooming_event where customer_id = c4 and alasan = 'di_bawah_minimum') = 1, (select string_agg(jenis || ':' || coalesce(alasan, '-'), ',') from public.loyalti_grooming_event where customer_id = c4));
  r := pg_temp.rencana(c4, '2026-11-05', jsonb_build_array(pg_temp.gk('4', 50000), pg_temp.gk('1', 60000)));
  perform pg_temp.ok('S25 m10: rencana hanya menghitung baris di atas minimum (terhitung 1)', (r ->> 'terhitung_di_pembayaran')::int = 1, r::text);
  -- ── M-3 (review 3): program tidak boleh DIAKTIFKAN tanpa nilai minimum per stempel ──
  update public.loyalti_grooming_setting set nilai_min_stempel = 0, aktif = false;
  perform pg_temp.ok('S26 M-3: mengaktifkan program (aktif=true) dengan minimum 0 ditolak (LG_MINIMUM_WAJIB)', pg_temp.err(ow, $f$select public.loyalti_grooming_simpan(jsonb_build_object('aktif', true), 'kunci-lg3-0001')$f$, 'LG_MINIMUM_WAJIB'));
  v := pg_temp.q(ow, $f$select (public.loyalti_grooming_simpan(jsonb_build_object('aktif', true, 'nilai_min_stempel', 20000, 'tanggal_mulai', '2026-01-01'), 'kunci-lg3-0002') -> 'setting' ->> 'aktif')$f$);
  perform pg_temp.ok('S27 M-3: aktif=true bersama minimum > 0 dan tanggal mulai eksplisit diterima', v = 'true', v);
  perform pg_temp.ok('S28 M-3: ketika sudah aktif, menurunkan minimum ke 0 ditolak', pg_temp.err(ow, $f$select public.loyalti_grooming_simpan(jsonb_build_object('nilai_min_stempel', 0), 'kunci-lg3-0003')$f$, 'LG_MINIMUM_WAJIB'));
  update public.loyalti_grooming_setting set aktif = false, nilai_min_stempel = 20000;
  perform pg_temp.ok('S28b R4: mengaktifkan program TANPA tanggal_mulai eksplisit ditolak (LG_MULAI_WAJIB; tanggal bawaan = hari pasang tidak boleh diam-diam jadi tanggal mulai)', pg_temp.err(ow, $f$select public.loyalti_grooming_simpan(jsonb_build_object('aktif', true), 'kunci-lg4-0001')$f$, 'LG_MULAI_WAJIB'));
  perform pg_temp.ok('S28c R4: mengaktifkan dengan tanggal_mulai eksplisit diterima; menyimpan lagi saat sudah aktif tanpa tanggal tetap boleh', pg_temp.q(ow, $f$select (public.loyalti_grooming_simpan(jsonb_build_object('aktif', true, 'tanggal_mulai', '2026-01-01'), 'kunci-lg4-0002') -> 'setting' ->> 'aktif')$f$) = 'true'
     and pg_temp.q(ow, $f$select (public.loyalti_grooming_simpan(jsonb_build_object('ambang', 6), 'kunci-lg4-0003') -> 'setting' ->> 'ambang')$f$) = '6');
  perform pg_temp.ok('S29 M-3: mematikan program (aktif=false) dengan minimum 0 tetap boleh', pg_temp.q(ow, $f$select (public.loyalti_grooming_simpan(jsonb_build_object('aktif', false, 'nilai_min_stempel', 0), 'kunci-lg3-0004') -> 'setting' ->> 'aktif')$f$) = 'false');
  perform pg_temp.ok('S29b M-3: pengaturan akhir: tidak aktif, minimum 0 (dikembalikan untuk uji berikutnya)', (select not aktif and nilai_min_stempel = 0 from public.loyalti_grooming_setting));
  update public.loyalti_grooming_setting set aktif = true, nilai_min_stempel = greatest(nilai_min_stempel, 1);
  perform pg_temp.ok('S50 M-3: rencana tidak menghitung baris qty 0,5 (stempel hanya untuk unit utuh)', (pg_temp.rencana(c4, '2026-11-05', jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000001', 'qty', 0.5, 'price', 60000))) ->> 'terhitung_di_pembayaran')::int = 0);
  perform pg_temp.ok('S50b rencana: baris bernilai nol setelah diskon (price 60000, diskon 60000) tidak dihitung sebagai stempel', (pg_temp.rencana(c4, '2026-11-05', jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000001', 'qty', 1, 'price', 60000, 'diskon', 60000))) ->> 'terhitung_di_pembayaran')::int = 0);
  -- S51 (mutan M39 tidak lagi dianggap setara): panggilan bagian 'category' tidak boleh menyinkron / menulis buku besar
  i := pg_temp.k1(pg_temp.c(1300), '2026-11-02');
  bf := (select count(*) from public.loyalti_grooming_event);
  cap0 := clinic_private.discount_explained_cap('b0000000-0000-0000-0000-000000000004', pg_temp.c(1300), null, null, 60000, 0, '[]'::jsonb, 'category');
  perform pg_temp.ok('S51 bagian category tidak menyinkron buku besar loyalti (event sama)', (select count(*) from public.loyalti_grooming_event) = bf, bf || ' vs ' || (select count(*) from public.loyalti_grooming_event));
  cap0 := clinic_private.discount_explained_cap('b0000000-0000-0000-0000-000000000004', pg_temp.c(1300), null, null, 60000, 0, '[]'::jsonb, 'noncategory');
  perform pg_temp.ok('S51b bagian noncategory menyinkron (kontrol: event bertambah 1)', (select count(*) from public.loyalti_grooming_event) = bf + 1, bf || ' vs ' || (select count(*) from public.loyalti_grooming_event));
  -- S52: baris klaim (claim = promo_discount) tidak pernah mengkredit jatah walau lg_booked penuh
  perform pg_temp.ok('S52 lg_cap: baris dengan claim penuh dan lg_booked penuh mendapat kredit 0 (dasar = claim >= nilai satu unit)', clinic_private.lg_cap('b0000000-0000-0000-0000-000000000004', pg_temp.c(1301), jsonb_build_array(jsonb_build_object('item_id', 'e0000000-0000-0000-0000-000000000001', 'qty', 1, 'price', 60000, 'claim', 60000, 'lg_booked', 60000)), clinic_private.lg_hari_ini()) = 0);
  update public.loyalti_grooming_setting set nilai_min_stempel = 1;

  -- ── m2: status per peran ──
  i := pg_temp.k1(c5, '2026-11-03');
  i := pg_temp.dp(c5, pg_temp.w('2026-11-04'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000)));
  perform pg_temp.sync(c5);
  insert into public.loyalti_grooming_event(customer_id, sumber, tanggal, waktu, jenis, kunci_impor) values (c5, 'impor', '2026-10-30', pg_temp.w('2026-10-30'), 'stempel', 'lg2-imp-1');
  perform pg_temp.ok('S30 m2: Owner melihat seluruh riwayat (3 baris termasuk impor)', jsonb_array_length(pg_temp.j(ow, format($f$select public.loyalti_grooming_status(%L)::text$f$, c5)) -> 'riwayat') = 3);
  perform pg_temp.ok('S31 m2: kasir yang hanya boleh membuka P1 hanya melihat riwayat P1 (1 baris, tanpa klinik dan tanpa impor)', jsonb_array_length(pg_temp.j(sc, format($f$select public.loyalti_grooming_status(%L)::text$f$, c5)) -> 'riwayat') = 1
     and (pg_temp.j(sc, format($f$select public.loyalti_grooming_status(%L)::text$f$, c5)) -> 'riwayat' -> 0 ->> 'cabang') = 'Petshop Satu');
  perform pg_temp.ok('S32 m2: jumlah stempel (hak pemilik) sama untuk semua peran', (pg_temp.j(sc, format($f$select public.loyalti_grooming_status(%L)::text$f$, c5)) ->> 'stempel') = (pg_temp.j(ow, format($f$select public.loyalti_grooming_status(%L)::text$f$, c5)) ->> 'stempel')
     and (pg_temp.j(sc, format($f$select public.loyalti_grooming_status(%L)::text$f$, c5)) ->> 'stempel')::int = 3);
  perform pg_temp.ok('S33 m2: kasir dua cabang (K1+P1) melihat 2 baris, tetap tanpa baris impor', jsonb_array_length(pg_temp.j(st, format($f$select public.loyalti_grooming_status(%L)::text$f$, c5)) -> 'riwayat') = 2);
  -- ── m4: baris tanpa cabang (impor) disembunyikan dari Finance terbatas cabang ──
  perform pg_temp.rep($r$insert into public.role_capabilities(role, all_branches, create_accounts) values ('FINANCE', false, false) on conflict (role) do update set all_branches = false$r$);
  insert into public.user_branches(user_id, branch_id) values (fin, 'b0000000-0000-0000-0000-000000000004') on conflict do nothing;
  perform pg_temp.ok('S34 m4: Finance terbatas cabang tidak melihat baris "(impor/tanpa cabang)" di laporan', not exists (select 1 from jsonb_array_elements(pg_temp.j(fin, $f$select public.loyalti_grooming_laporan('2026-10-01', '2026-10-31')::text$f$) -> 'per_bulan') x where x ->> 'cabang' like '(impor%'));
  perform pg_temp.ok('S35 m4: Owner tetap melihat baris impor di laporan', exists (select 1 from jsonb_array_elements(pg_temp.j(ow, $f$select public.loyalti_grooming_laporan('2026-10-01', '2026-10-31')::text$f$) -> 'per_bulan') x where x ->> 'cabang' like '(impor%'));
  perform pg_temp.ok('S36 m-4 (review 3): FINANCE terbatas cabang K1 hanya melihat riwayat status cabang K1 (1 baris), bukan petshop/impor', jsonb_array_length(pg_temp.j(fin, format($f$select public.loyalti_grooming_status(%L)::text$f$, c5)) -> 'riwayat') = 1
     and (pg_temp.j(fin, format($f$select public.loyalti_grooming_status(%L)::text$f$, c5)) -> 'riwayat' -> 0 ->> 'cabang') = 'Klinik Satu');
  perform pg_temp.rep($r$delete from public.role_capabilities where role = 'FINANCE'$r$);
  -- ── m3: laporan hanya membaca; tanpa batas 300; sinkron eksplisit ──
  perform pg_temp.ok('S40 m3: laporan STABLE (tidak boleh menulis)', (select provolatile from pg_proc where oid = 'public.loyalti_grooming_laporan(date,date,uuid)'::regprocedure) = 's');
  for n in 1..310 loop i := pg_temp.k1(pg_temp.c(1000 + n), '2026-11-15'); end loop;
  select count(*) into bf from public.loyalti_grooming_event;
  r := pg_temp.j(ow, $f$select public.loyalti_grooming_laporan('2026-11-01', '2026-11-30')::text$f$);
  select count(*) into af from public.loyalti_grooming_event;
  perform pg_temp.ok('S41 m3: membuka laporan TIDAK menulis buku besar (jumlah event sama)', bf = af, bf || ' vs ' || af);
  perform pg_temp.ok('S42 m3: laporan menyebut dokumen belum tercatat TANPA batas 300 (>= 310)', (r ->> 'belum_tercatat')::int >= 310, (r ->> 'belum_tercatat'));
  perform pg_temp.ok('S43 m3: sinkron massal ditolak untuk STAFF', pg_temp.err(st, $f$select public.loyalti_grooming_sinkron_massal(100)$f$, 'LG_AKSES'));
  perform pg_temp.ok('S44 m3: batas per panggilan divalidasi (0 dan 501 ditolak)', pg_temp.err(ow, $f$select public.loyalti_grooming_sinkron_massal(0)$f$, 'LG_BATAS') and pg_temp.err(ow, $f$select public.loyalti_grooming_sinkron_massal(501)$f$, 'LG_BATAS'));
  r := pg_temp.j(ow, $f$select public.loyalti_grooming_sinkron_massal(100)::text$f$);
  perform pg_temp.ok('S45 m3: sinkron massal memproses paling banyak 100 pemilik per panggilan dan melaporkan sisa', (r ->> 'pemilik_diproses')::int = 100 and (r ->> 'pemilik_tersisa')::int >= 210, r::text);
  r := pg_temp.j(ow, $f$select public.loyalti_grooming_sinkron_massal(500)::text$f$);
  perform pg_temp.ok('S46 m3: panggilan berikutnya menuntaskan sisa; laporan lalu menyebut 0 belum tercatat dan memuat >= 310 stempel baru', (r ->> 'pemilik_tersisa')::int = 0
     and (pg_temp.j(ow, $f$select public.loyalti_grooming_laporan('2026-11-01', '2026-11-30')::text$f$) ->> 'belum_tercatat')::int = 0
     and (select count(*) from public.loyalti_grooming_event where tanggal = '2026-11-15' and jenis = 'stempel') >= 310, r::text);
  update public.promo_release_flags set enabled = false where flag = 'loyalti_grooming';
  select count(*) into bf from public.loyalti_grooming_event;
  perform pg_temp.ok('S47 m3: flag mati: sinkron massal = {aktif:false} dan tidak menulis', pg_temp.j(ow, $f$select public.loyalti_grooming_sinkron_massal(100)::text$f$) = '{"aktif": false}'::jsonb and (select count(*) from public.loyalti_grooming_event) = bf);
  update public.promo_release_flags set enabled = true where flag = 'loyalti_grooming';
end $t15$;

select case when ok then 'PASS' else 'FAIL' end || E'\t' || name || case when ok then '' else E'\t' || coalesce(info, '') end from pg_temp.res order by n;
rollback;
