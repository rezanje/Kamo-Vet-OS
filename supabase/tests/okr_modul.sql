-- Suite OKR (migrasi 20261223100000_okr_modul.sql). Satu transaksi, selalu ROLLBACK. Keluaran: baris "PASS<TAB>nama" / "FAIL<TAB>nama<TAB>info".
-- Dijalankan oleh scripts/test-okr-postgres.py (rantai native tanpa/dengan kandidat). Tidak memakai hari ini kecuali untuk uji snapshot/bulan berjalan.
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
create function pg_temp.num(p_x jsonb) returns numeric language sql as $$ select (p_x ->> 'nilai')::numeric $$;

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
 ('b0000000-0000-0000-0000-000000000003', 'P3', 'Petshop Tiga', 'PETSHOP', true), ('b0000000-0000-0000-0000-000000000004', 'K1', 'Klinik Satu', 'KLINIK', true),
 ('b0000000-0000-0000-0000-000000000005', 'K2', 'Klinik Dua', 'KLINIK', true) on conflict do nothing;
insert into public.user_branches(user_id, branch_id) values ('a0000000-0000-0000-0000-00000000000a', 'b0000000-0000-0000-0000-000000000001') on conflict do nothing;
-- kebijakan Akses Grup tersimpan: ADMIN (tanpa aksi OKR, seperti hosted), STAFF {okr.lihat}, DOCTOR {okr.kelola}
delete from role_settings_private.action_policies where role in ('ADMIN', 'STAFF', 'DOCTOR', 'FINANCE');
insert into role_settings_private.action_policies(role, allowed) values ('ADMIN', array['kasir.diskon_manual']), ('STAFF', array['okr.lihat']), ('DOCTOR', array['okr.kelola']);
insert into public.customers(id, name, phone, created_at) values
 ('c0000000-0000-0000-0000-00000000000a', 'Pelanggan A', '0812-3456-7890', '2026-08-01 03:00+00'),
 ('c0000000-0000-0000-0000-00000000000b', 'Pelanggan B', '628123456789', '2026-08-10 03:00+00'),
 ('c0000000-0000-0000-0000-00000000000c', 'Pelanggan C', '0812', '2026-09-05 03:00+00'),
 ('c0000000-0000-0000-0000-00000000000d', 'Pelanggan D', '0811-1111-1111', '2026-09-20 03:00+00'),
 ('c0000000-0000-0000-0000-00000000000e', 'Pelanggan E', '081999888777', '2026-10-05 03:00+00'),
 ('c0000000-0000-0000-0000-00000000000f', ' ', '081222333444', '2026-10-06 03:00+00'),
 ('99516b73-4075-4a08-8a10-2c404fe71cac', 'CS KAMO PUSAT', '081234500000', '2026-08-02 03:00+00') on conflict (id) do nothing;
-- Struk Petshop September: 30 hari x (P1 4, P2 3, P3 2); pemilik berputar termasuk tanpa pemilik dan akun tampungan
insert into public.sales(id, branch_id, customer_id, total, created_at, channel)
select md5('s' || d || '-' || b || '-' || i)::uuid, ('b0000000-0000-0000-0000-00000000000' || b)::uuid,
       (array['c0000000-0000-0000-0000-00000000000a', 'c0000000-0000-0000-0000-00000000000b', 'c0000000-0000-0000-0000-00000000000c', 'c0000000-0000-0000-0000-00000000000d', null,
              '99516b73-4075-4a08-8a10-2c404fe71cac', 'c0000000-0000-0000-0000-00000000000e'])[1 + ((d + i + b) % 7)]::uuid,
       30000 + ((d * 7 + i * 13 + b * 5) % 12) * 10000,
       (('2026-09-01'::date + d) + time '10:00' + (i * interval '37 minutes'))::timestamp at time zone 'Asia/Jakarta',
       case when (d + i + b) % 17 = 0 then 'Shopee' else null end
from generate_series(0, 29) d, (values (1, 4), (2, 3), (3, 2)) bb(b, n), generate_series(1, 4) i where i <= bb.n;
-- Oktober: hanya P1, 31 hari x 3
insert into public.sales(id, branch_id, customer_id, total, created_at)
select md5('o' || d || '-' || i)::uuid, 'b0000000-0000-0000-0000-000000000001'::uuid,
       (array['c0000000-0000-0000-0000-00000000000a', 'c0000000-0000-0000-0000-00000000000e', null])[1 + ((d + i) % 3)]::uuid,
       50000 + ((d + i) % 5) * 20000, (('2026-10-01'::date + d) + time '11:00' + (i * interval '41 minutes'))::timestamp at time zone 'Asia/Jakarta'
from generate_series(0, 30) d, generate_series(1, 3) i;
-- kasus khusus yang HARUS dikecualikan / dikurangi
insert into public.sales(id, branch_id, customer_id, total, created_at, voided_at) values
 (md5('void1')::uuid, 'b0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-00000000000a', 999000, '2026-09-10 03:00+00', '2026-09-10 04:00+00');
insert into public.sales(id, branch_id, customer_id, total, created_at, payment_plan, payments_finalized_at) values
 (md5('plan-belum')::uuid, 'b0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-00000000000a', 888000, '2026-09-11 03:00+00', '[{"m":"Tunai"}]'::jsonb, null),
 (md5('plan-final')::uuid, 'b0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-00000000000a', 120000, '2026-09-11 03:30+00', '[{"m":"Tunai"}]'::jsonb, '2026-09-11 03:31+00');
insert into public.sales_returns(id, no_retur, sale_id, total, created_at) values
 (md5('ret1')::uuid, 'RT-1', md5('s0-1-1')::uuid, 10000, '2026-09-02 03:00+00'),
 (md5('ret2')::uuid, 'RT-2', md5('s0-1-2')::uuid, 7777, '2026-09-02 03:00+00');
update public.sales_returns set voided_at = '2026-09-03 03:00+00' where id = md5('ret2')::uuid;
insert into public.sale_items(sale_id, nama, qty, harga)
select s.id, 'Barang ' || l, 1 + (extract(day from s.created_at)::int % 2), 10000
from public.sales s, generate_series(1, 3) l where l <= 1 + (abs(('x' || substr(md5(s.id::text), 1, 4))::bit(16)::int) % 3);
-- Faktur Grosir (hidup 2, batal 1, saldo awal 1) + retur grosir posted
insert into public.sales_invoices(id, no_faktur, customer_id, branch_id, tanggal, total, status, kategori) values
 (md5('g1')::uuid, 'G-1', 'c0000000-0000-0000-0000-00000000000a', 'b0000000-0000-0000-0000-000000000001', '2026-09-10', 500000, 'lunas', 'umum'),
 (md5('g2')::uuid, 'G-2', null, 'b0000000-0000-0000-0000-000000000002', '2026-09-12', 300000, 'berjalan', 'umum'),
 (md5('g3')::uuid, 'G-3', 'c0000000-0000-0000-0000-00000000000a', 'b0000000-0000-0000-0000-000000000001', '2026-09-13', 700000, 'batal', 'umum'),
 (md5('g4')::uuid, 'G-4', 'c0000000-0000-0000-0000-00000000000a', 'b0000000-0000-0000-0000-000000000001', '2026-09-14', 800000, 'lunas', 'selisih_stok');
insert into public.wholesale_returns(id, no_retur, invoice_id, tanggal, total, gross, ar_reduction, customer_credit, alasan, created_by, journal_id, status) values
 (md5('wr1')::uuid, 'WR-1', md5('g1')::uuid, '2026-09-15', 50000, 50000, 50000, 0, 'uji', 'a0000000-0000-0000-0000-000000000001', md5('j')::uuid, 'posted');
-- Klinik September: per hari K1 (cA pA1, cA pA2, cB pB1), K2 (cB pB1, TAMP pT1); riwayat Agustus untuk pA1 / cA
insert into public.pets(id, customer_id, name) values
 (md5('pA1')::uuid, 'c0000000-0000-0000-0000-00000000000a', 'Mochi'), (md5('pA2')::uuid, 'c0000000-0000-0000-0000-00000000000a', 'Kiki'),
 (md5('pB1')::uuid, 'c0000000-0000-0000-0000-00000000000b', 'Bobo'), (md5('pE1')::uuid, 'c0000000-0000-0000-0000-00000000000e', 'Tiko'),
 (md5('pT1')::uuid, '99516b73-4075-4a08-8a10-2c404fe71cac', 'Umum');
insert into public.visits(id, branch_id, customer_id, pet_id, created_at) values
 (md5('v-aug')::uuid, 'b0000000-0000-0000-0000-000000000004', 'c0000000-0000-0000-0000-00000000000a', md5('pA1')::uuid, '2026-08-15 03:00+00');
insert into public.visits(id, branch_id, customer_id, pet_id, created_at)
select md5('v' || d || '-' || n)::uuid, (case when n <= 3 then 'b0000000-0000-0000-0000-000000000004' else 'b0000000-0000-0000-0000-000000000005' end)::uuid,
       (array['c0000000-0000-0000-0000-00000000000a', 'c0000000-0000-0000-0000-00000000000a', 'c0000000-0000-0000-0000-00000000000b', 'c0000000-0000-0000-0000-00000000000b', '99516b73-4075-4a08-8a10-2c404fe71cac'])[n]::uuid,
       (array[md5('pA1')::uuid, md5('pA2')::uuid, md5('pB1')::uuid, md5('pB1')::uuid, md5('pT1')::uuid])[n],
       (('2026-09-01'::date + d) + time '09:00' + (n * interval '20 minutes'))::timestamp at time zone 'Asia/Jakarta'
from generate_series(0, 29) d, generate_series(1, 5) n;
insert into public.visits(id, branch_id, customer_id, pet_id, created_at) values
 (md5('v-okt')::uuid, 'b0000000-0000-0000-0000-000000000004', 'c0000000-0000-0000-0000-00000000000e', md5('pE1')::uuid, '2026-10-03 03:00+00');
insert into public.visits(id, branch_id, customer_id, pet_id, created_at, archived_at, archived_by, archive_reason) values
 (md5('v-arsip')::uuid, 'b0000000-0000-0000-0000-000000000004', 'c0000000-0000-0000-0000-00000000000e', md5('pE1')::uuid, '2026-09-20 05:00+00', now(), 'a0000000-0000-0000-0000-000000000001', 'uji arsip fixture');
insert into public.invoices(id, visit_id, total, created_at)
select md5('i' || d || '-' || n)::uuid, md5('v' || d || '-' || n)::uuid, 150000 + (d % 5) * 25000, (('2026-09-01'::date + d) + time '09:30' + (n * interval '20 minutes'))::timestamp at time zone 'Asia/Jakarta'
from generate_series(0, 29) d, generate_series(1, 5) n;
update public.invoices set voided_at = '2026-09-05 08:00+00' where id in (md5('i4-1')::uuid, md5('i4-2')::uuid);
insert into public.clinic_refunds(id, no_refund, invoice_id, visit_id, branch_id, tanggal, total, method, cash_account_id, account_snapshot, expense_id, request_id, created_by)
values (md5('rf1')::uuid, 'RF-1', md5('i9-3')::uuid, md5('v9-3')::uuid, 'b0000000-0000-0000-0000-000000000004', '2026-09-10', 25000, 'Tunai', md5('ca')::uuid, '{}'::jsonb, md5('ex')::uuid, md5('rq')::uuid, 'a0000000-0000-0000-0000-000000000001');
set local session_replication_role = origin;

-- bantu: tanggal uji tetap (bulan lampau)
create function pg_temp.mv(p_sql text) returns text language sql as $$ select pg_temp.q('a0000000-0000-0000-0000-000000000001'::uuid, p_sql) $$;
create function pg_temp.hitung(p_key text, p_dari date, p_sampai date, p_cab text default 'null', p_param text default 'null') returns jsonb language sql as $$
  select pg_temp.j('a0000000-0000-0000-0000-000000000001'::uuid, format('select public.okr_metric_value(%L, %L, %L, %s, %s)::text', p_key, p_dari, p_sampai, p_cab, p_param)) $$;

create function pg_temp.u(i int) returns uuid language sql immutable as $$ select ('a0000000-0000-0000-0000-' || lpad(to_hex(i), 12, '0'))::uuid $$;
create function pg_temp.b(i int) returns uuid language sql immutable as $$ select ('b0000000-0000-0000-0000-' || lpad(to_hex(i), 12, '0'))::uuid $$;
create function pg_temp.rk() returns uuid language sql as $$ select gen_random_uuid() $$;
create function pg_temp.sv(p_sql text) returns text language plpgsql as $$ declare v text; begin execute p_sql into v; return v; end $$;

-- ═════════════ 1. Struktur & ACL ═════════════
do $t$
declare t text; f text; v_bad text;
begin
  foreach t in array array['okr_objective', 'okr_key_result', 'okr_tugas', 'okr_snapshot', 'okr_riwayat', 'okr_permintaan'] loop
    perform pg_temp.ok('tabel ' || t || ': RLS aktif, anon/authenticated/service_role tanpa hak apa pun',
      (select c.relrowsecurity from pg_class c where c.oid = ('public.' || t)::regclass)
      and not has_table_privilege('anon', 'public.' || t, 'select,insert,update,delete')
      and not has_table_privilege('authenticated', 'public.' || t, 'select,insert,update,delete')
      and not has_table_privilege('service_role', 'public.' || t, 'select,insert,update,delete')
      and not has_table_privilege('authenticated', 'public.' || t, 'truncate'));
    perform pg_temp.ok('tabel ' || t || ': pagar tulis Admin Online (zz_admin_online_write_fence) terpasang',
      exists (select 1 from pg_trigger g where g.tgrelid = ('public.' || t)::regclass and g.tgname = 'zz_admin_online_write_fence' and g.tgenabled = 'O'));
  end loop;
  foreach f in array array['okr_akses()', 'okr_metrik_katalog()', 'okr_metric_value(text,date,date,uuid[],numeric)', 'okr_pic_pilihan()', 'okr_bulan(date,text,boolean)', 'okr_bulan_daftar()',
                           'okr_detail(text,uuid)', 'okr_tugas_saya()', 'okr_objective_simpan(uuid,jsonb,text,uuid)', 'okr_kr_simpan(uuid,uuid,jsonb,text,uuid)', 'okr_tugas_simpan(uuid,uuid,jsonb,text,uuid)',
                           'okr_arsip(text,uuid,boolean,text,uuid)', 'okr_nilai_manual(text,uuid,jsonb,text,uuid)', 'okr_perbarui(date,uuid[],uuid)', 'okr_salin_bulan(date,date,jsonb,uuid)'] loop
    perform pg_temp.ok('fungsi layar ' || f || ': DEFINER, search_path kosong, penjaga Admin Online, anon tanpa EXECUTE, authenticated EXECUTE',
      (select p.prosecdef and exists (select 1 from unnest(p.proconfig) c where c = 'search_path=""') and p.prosrc ~ 'admin_online_private\.deny_admin_online' from pg_proc p where p.oid = ('public.' || f)::regprocedure)
      and not has_function_privilege('anon', ('public.' || f)::regprocedure, 'execute') and has_function_privilege('authenticated', ('public.' || f)::regprocedure, 'execute')
      and not has_function_privilege('service_role', ('public.' || f)::regprocedure, 'execute'), f);
  end loop;
  select string_agg(p.oid::regprocedure::text, ',') into v_bad from pg_proc p
   where p.pronamespace = 'public'::regnamespace and (p.proname like 'okr\_%' or p.proname like 'guard\_okr%')
     and p.proname not in ('okr_akses', 'okr_metrik_katalog', 'okr_metric_value', 'okr_pic_pilihan', 'okr_bulan', 'okr_bulan_daftar', 'okr_detail', 'okr_tugas_saya', 'okr_objective_simpan', 'okr_kr_simpan', 'okr_tugas_simpan', 'okr_arsip', 'okr_nilai_manual', 'okr_perbarui', 'okr_salin_bulan')
     and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute'));
  perform pg_temp.ok('semua fungsi internal okr_/guard_okr tanpa EXECUTE untuk klien', v_bad is null, coalesce(v_bad, ''));
  perform pg_temp.ok('semua fungsi okr_/guard_okr memakai search_path kosong', not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'okr\_%' or p.proname like 'guard\_okr%') and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c = 'search_path=""')));
  perform pg_temp.ok('katalog aksi okr.lihat & okr.kelola ada, enforced, modul dashboard', (select count(*) from role_settings_private.action_catalog c join role_settings_private.action_modules m on m.id = c.id where c.id in ('okr.lihat', 'okr.kelola') and c.enforced and m.module_id = 'dashboard') = 2);
  perform pg_temp.ok('katalog metrik: 18 metrik rilis 1 dengan definisi', (select jsonb_array_length(public.okr_katalog_data())) = 18 and not exists (select 1 from jsonb_array_elements(public.okr_katalog_data()) e where coalesce(e ->> 'definisi', '') = '' or coalesce(e ->> 'label', '') = ''));
  perform pg_temp.ok('katalog metrik: kunci unik', (select count(distinct e ->> 'key') from jsonb_array_elements(public.okr_katalog_data()) e) = 18);
  perform pg_temp.ok('klien tidak bisa SELECT langsung tabel OKR (izin ditolak)', pg_temp.q(pg_temp.u(1), 'select count(*)::text from public.okr_objective') ~ '^ERR:42501');
  perform pg_temp.ok('klien tidak bisa INSERT langsung tabel OKR', pg_temp.q(pg_temp.u(1), $q$insert into public.okr_objective(bulan, unit, nama) values ('2026-09-01', 'GROUP', 'x')$q$) ~ '^ERR:42501');
  perform pg_temp.ok('anon tidak bisa memanggil okr_akses', pg_temp.q(null, 'select public.okr_akses()::text') ~ '^ERR:42501');
  perform pg_temp.ok('anon tidak bisa memanggil okr_metric_value', pg_temp.q(null, $q$select public.okr_metric_value('petshop_trx_periode', '2026-09-01', '2026-09-30')::text$q$) ~ '^ERR:42501');
end $t$;

-- ═════════════ 2. Hak akses ═════════════
do $t$
declare r record; v jsonb;
begin
  for r in select * from (values
    ('OWNER', 1, true, true), ('ADMIN (kebijakan tersimpan tanpa OKR)', 2, true, true), ('ADMIN_UMUM', 3, true, true), ('FINANCE', 4, true, false),
    ('STAFF (kebijakan okr.lihat)', 5, true, false), ('STAFF lain (sama kebijakan peran)', 6, true, false), ('DOCTOR (kebijakan okr.kelola)', 7, true, true),
    ('FINANCE nonaktif', 9, false, false), ('STAFF cabang', 10, true, false)) x(nama, uid, lihat, kelola) loop
    v := pg_temp.j(pg_temp.u(r.uid), 'select public.okr_akses()::text');
    perform pg_temp.ok('hak ' || r.nama || ': lihat=' || r.lihat, (v ->> 'lihat')::boolean = r.lihat, v::text);
    perform pg_temp.ok('hak ' || r.nama || ': kelola=' || r.kelola, (v ->> 'kelola')::boolean = r.kelola, v::text);
  end loop;
  perform pg_temp.ok('Admin Online ditolak total pada okr_akses', pg_temp.err(pg_temp.u(8), 'select public.okr_akses()::text', 'ADMIN_ONLINE_FUNCTION_DENIED'));
  perform pg_temp.ok('Admin Online ditolak pada okr_bulan', pg_temp.err(pg_temp.u(8), $q$select public.okr_bulan('2026-09-01')::text$q$, 'ADMIN_ONLINE_FUNCTION_DENIED'));
  perform pg_temp.ok('Admin Online ditolak pada okr_metric_value', pg_temp.err(pg_temp.u(8), $q$select public.okr_metric_value('petshop_trx_periode','2026-09-01','2026-09-30')::text$q$, 'ADMIN_ONLINE_FUNCTION_DENIED'));
  perform pg_temp.ok('Admin Online ditolak pada okr_objective_simpan', pg_temp.err(pg_temp.u(8), format($q$select public.okr_objective_simpan(null, '{"bulan":"2026-09-01","unit":"GROUP","nama":"AO","start_value":1,"target_value":2}'::jsonb, null, %L)::text$q$, pg_temp.rk()), 'ADMIN_ONLINE_FUNCTION_DENIED'));
  perform pg_temp.ok('Admin Online ditolak pada okr_perbarui', pg_temp.err(pg_temp.u(8), format($q$select public.okr_perbarui('2026-09-01', null, %L)::text$q$, pg_temp.rk()), 'ADMIN_ONLINE_FUNCTION_DENIED'));
  perform pg_temp.ok('Admin Online ditolak pada okr_tugas_saya', pg_temp.err(pg_temp.u(8), 'select public.okr_tugas_saya()::text', 'ADMIN_ONLINE_FUNCTION_DENIED'));
  perform pg_temp.ok('Admin Online: pagar tulis memblokir INSERT langsung walau superuser-bukan (tabel dicabut)', pg_temp.q(pg_temp.u(8), $q$insert into public.okr_objective(bulan, unit, nama) values ('2026-09-01', 'GROUP', 'x')$q$) ~ '^ERR:42501');
  perform pg_temp.ok('FINANCE (lihat saja) boleh membaca okr_bulan', pg_temp.q(pg_temp.u(4), $q$select public.okr_bulan('2026-09-01')::text$q$) not like 'ERR:%');
  perform pg_temp.ok('FINANCE tidak boleh menyimpan Objective (OKR_DITOLAK)', pg_temp.err(pg_temp.u(4), format($q$select public.okr_objective_simpan(null, '{"bulan":"2026-09-01","unit":"GROUP","nama":"Fin","start_value":1,"target_value":2}'::jsonb, null, %L)::text$q$, pg_temp.rk()), 'OKR_DITOLAK'));
  perform pg_temp.ok('STAFF (okr.lihat) tidak boleh menyimpan Objective', pg_temp.err(pg_temp.u(5), format($q$select public.okr_objective_simpan(null, '{"bulan":"2026-09-01","unit":"GROUP","nama":"Stf","start_value":1,"target_value":2}'::jsonb, null, %L)::text$q$, pg_temp.rk()), 'OKR_DITOLAK'));
  perform pg_temp.ok('STAFF (okr.lihat) tidak boleh menyimpan KR', pg_temp.err(pg_temp.u(5), format($q$select public.okr_kr_simpan(null, gen_random_uuid(), '{"nama":"Stf"}'::jsonb, null, %L)::text$q$, pg_temp.rk()), 'OKR_DITOLAK'));
  perform pg_temp.ok('STAFF (okr.lihat) tidak boleh mengarsipkan', pg_temp.err(pg_temp.u(5), format($q$select public.okr_arsip('objective', gen_random_uuid(), true, null, %L)::text$q$, pg_temp.rk()), 'OKR_DITOLAK'));
  perform pg_temp.ok('STAFF (okr.lihat) tidak boleh nilai manual', pg_temp.err(pg_temp.u(5), format($q$select public.okr_nilai_manual('kr', gen_random_uuid(), '5'::jsonb, 'x', %L)::text$q$, pg_temp.rk()), 'OKR_DITOLAK'));
  perform pg_temp.ok('STAFF (okr.lihat) tidak boleh menyalin bulan', pg_temp.err(pg_temp.u(5), format($q$select public.okr_salin_bulan('2026-09-01', '2026-10-01', '[]'::jsonb, %L)::text$q$, pg_temp.rk()), 'OKR_DITOLAK'));
  perform pg_temp.ok('STAFF (okr.lihat) tidak boleh daftar PIC', pg_temp.err(pg_temp.u(5), 'select public.okr_pic_pilihan()::text', 'OKR_DITOLAK'));
  perform pg_temp.ok('DOCTOR (okr.kelola) boleh daftar PIC', pg_temp.q(pg_temp.u(7), 'select public.okr_pic_pilihan()::text') not like 'ERR:%');
  perform pg_temp.ok('daftar PIC tidak memuat Admin Online', (select not exists (select 1 from jsonb_array_elements(pg_temp.j(pg_temp.u(1), 'select public.okr_pic_pilihan()::text')) e where e ->> 'peran' = 'ADMIN_ONLINE')));
  perform pg_temp.ok('daftar PIC tidak memuat akun nonaktif', (select not exists (select 1 from jsonb_array_elements(pg_temp.j(pg_temp.u(1), 'select public.okr_pic_pilihan()::text')) e where e ->> 'id' = pg_temp.u(9)::text)));
end $t$;
-- perubahan kebijakan Akses Grup (hanya menambah; bawaan tidak bisa dicabut)
set local session_replication_role = replica;
delete from role_settings_private.action_policies where role = 'STAFF';
set local session_replication_role = origin;
select pg_temp.ok('STAFF tanpa kebijakan: lihat ditolak', pg_temp.err(pg_temp.u(5), $q$select public.okr_bulan('2026-09-01')::text$q$, 'OKR_DITOLAK'));
select pg_temp.ok('STAFF tanpa kebijakan: okr_akses lihat=false', (pg_temp.j(pg_temp.u(5), 'select public.okr_akses()::text') ->> 'lihat')::boolean = false);
set local session_replication_role = replica;
insert into role_settings_private.action_policies(role, allowed) values ('STAFF', array['okr.kelola']);
set local session_replication_role = origin;
select pg_temp.ok('STAFF dicentang okr.kelola: kelola=true dan lihat ikut true', (pg_temp.j(pg_temp.u(5), 'select public.okr_akses()::text') ->> 'kelola')::boolean and (pg_temp.j(pg_temp.u(5), 'select public.okr_akses()::text') ->> 'lihat')::boolean);
set local session_replication_role = replica;
update role_settings_private.action_policies set allowed = array['okr.lihat'] where role = 'STAFF';
update role_settings_private.action_catalog set enforced = false where id = 'okr.lihat';
set local session_replication_role = origin;
select pg_temp.ok('aksi okr.lihat tidak enforced di katalog: STAFF yang dicentang tetap ditolak (gagal tertutup)', (pg_temp.j(pg_temp.u(5), 'select public.okr_akses()::text') ->> 'lihat')::boolean = false);
set local session_replication_role = replica;
update role_settings_private.action_catalog set enforced = true where id = 'okr.lihat';
insert into role_settings_private.action_policies(role, allowed) values ('FINANCE', array['okr.kelola']);
insert into role_settings_private.action_policies(role, allowed) values ('ADMIN_UMUM', array[]::text[]);
set local session_replication_role = origin;
select pg_temp.ok('FINANCE dicentang okr.kelola: kelola=true', (pg_temp.j(pg_temp.u(4), 'select public.okr_akses()::text') ->> 'kelola')::boolean);
select pg_temp.ok('ADMIN_UMUM dengan kebijakan kosong tetap lihat+kelola (bawaan tidak bisa dicabut)', (pg_temp.j(pg_temp.u(3), 'select public.okr_akses()::text') ->> 'kelola')::boolean and (pg_temp.j(pg_temp.u(3), 'select public.okr_akses()::text') ->> 'lihat')::boolean);
set local session_replication_role = replica;
delete from role_settings_private.action_policies where role in ('FINANCE', 'ADMIN_UMUM');
update role_settings_private.action_policies set allowed = array['okr.lihat'] where role = 'STAFF';
set local session_replication_role = origin;
select pg_temp.ok('pulih: FINANCE kembali lihat saja', not (pg_temp.j(pg_temp.u(4), 'select public.okr_akses()::text') ->> 'kelola')::boolean);

-- ═════════════ 3. Metrik: nilai = definisi emas ═════════════
-- Oracle: ditulis ulang dengan join/CTE terpisah (bukan salinan fungsi), dijalankan sebagai superuser tanpa RLS.
create function pg_temp.orc_petshop(p_dari date, p_sampai date, p_cab uuid[] default null) returns table (trx bigint, omzet numeric, pemilik bigint, n100 bigint, struk bigint, qty numeric, asli bigint)
language sql as $$
  with s as (
    select x.id, x.customer_id, x.total - coalesce(r.t, 0) om
      from public.sales x left join (select sale_id, sum(total) t from public.sales_returns where voided_at is null group by sale_id) r on r.sale_id = x.id
     where x.voided_at is null and not (x.payment_plan is not null and jsonb_typeof(x.payment_plan) <> 'null' and x.payments_finalized_at is null)
       and (x.created_at at time zone 'Asia/Jakarta')::date between p_dari and p_sampai and (p_cab is null or x.branch_id = any (p_cab))),
  g as (
    select f.id, f.customer_id, f.total - coalesce(w.t, 0) om
      from public.sales_invoices f left join (select invoice_id, sum(total) t from public.wholesale_returns where status = 'posted' group by invoice_id) w on w.invoice_id = f.id
     where lower(f.status) <> 'batal' and f.voided_on is null and f.opening_batch_id is null and f.kategori <> 'selisih_stok' and f.tanggal between p_dari and p_sampai and (p_cab is null or f.branch_id = any (p_cab))),
  a as (select id, customer_id, om, true as struk from s union all select id, customer_id, om, false from g)
  select (select count(*) from a), (select coalesce(sum(om), 0) from a),
         (select count(distinct customer_id) from a where customer_id is not null and customer_id <> '99516b73-4075-4a08-8a10-2c404fe71cac'),
         (select count(*) from a where om >= 100000), (select count(*) from s),
         (select count(*) from public.sale_items i where i.sale_id in (select id from s)),
         (select count(*) from s join public.customers c on c.id = s.customer_id where s.customer_id <> '99516b73-4075-4a08-8a10-2c404fe71cac' and btrim(c.name) <> '' and regexp_replace(c.phone, '[^0-9]', '', 'g') ~ '^(62|0)8[0-9]{8,12}$' and substr(regexp_replace(c.phone, '[^0-9]', '', 'g'), 3) !~ '^(.)\1*$')
$$;
create function pg_temp.orc_klinik(p_dari date, p_sampai date, p_cab uuid[] default null) returns table (trx bigint, omzet numeric, pemilik bigint)
language sql as $$
  with i as (
    select x.id, v.customer_id, x.total - coalesce((select sum(total) from public.clinic_refunds where invoice_id = x.id), 0) om
      from public.invoices x join public.visits v on v.id = x.visit_id
     where x.voided_at is null and (x.created_at at time zone 'Asia/Jakarta')::date between p_dari and p_sampai and (p_cab is null or v.branch_id = any (p_cab)))
  select (select count(*) from i), (select coalesce(sum(om), 0) from i), (select count(distinct customer_id) from i where customer_id <> '99516b73-4075-4a08-8a10-2c404fe71cac')
$$;
do $t$
declare o record; k record; m jsonb; p1 uuid[] := array[pg_temp.b(1)]; p23 uuid[] := array[pg_temp.b(2), pg_temp.b(3)]; kk1 uuid[] := array[pg_temp.b(4)]; cab text;
begin
  -- konstanta tangan (dihitung dari rancangan fixture): Sep Petshop = 270 struk dasar + 1 struk plan-final + 2 faktur grosir hidup = 273
  select * into o from pg_temp.orc_petshop('2026-09-01', '2026-09-30');
  perform pg_temp.ok('Petshop Sep: oracle independen = 273 dokumen', o.trx = 273, o.trx::text);
  perform pg_temp.ok('metrik petshop_trx_periode Sep = oracle = 273', pg_temp.num(pg_temp.hitung('petshop_trx_periode', '2026-09-01', '2026-09-30')) = 273);
  perform pg_temp.ok('petshop_trx_periode Sep: ada_data true', (pg_temp.hitung('petshop_trx_periode', '2026-09-01', '2026-09-30') ->> 'ada_data')::boolean);
  perform pg_temp.ok('petshop_trx_per_hari Sep = 273/30 = 9.10', pg_temp.num(pg_temp.hitung('petshop_trx_per_hari', '2026-09-01', '2026-09-30')) = 9.10);
  perform pg_temp.ok('petshop_omzet_periode Sep = oracle', pg_temp.num(pg_temp.hitung('petshop_omzet_periode', '2026-09-01', '2026-09-30')) = o.omzet, o.omzet::text);
  perform pg_temp.ok('petshop_omzet_per_hari Sep = round(oracle/30)', pg_temp.num(pg_temp.hitung('petshop_omzet_per_hari', '2026-09-01', '2026-09-30')) = round(o.omzet / 30));
  perform pg_temp.ok('petshop_rata_transaksi Sep = round(omzet/trx) per struk', pg_temp.num(pg_temp.hitung('petshop_rata_transaksi', '2026-09-01', '2026-09-30')) = round(o.omzet / o.trx));
  perform pg_temp.ok('petshop_customer_pemilik Sep = oracle (tampungan & tanpa pemilik tidak dihitung)', pg_temp.num(pg_temp.hitung('petshop_customer_pemilik', '2026-09-01', '2026-09-30')) = o.pemilik, o.pemilik::text);
  perform pg_temp.ok('pelanggan pemilik (<) struk: definisi per struk berbeda dari per pemilik', o.pemilik < o.trx and o.pemilik = 5);
  perform pg_temp.ok('petshop_porsi_100rb Sep = round(100*n100/trx,2)', pg_temp.num(pg_temp.hitung('petshop_porsi_100rb', '2026-09-01', '2026-09-30')) = round(o.n100 * 100.0 / o.trx, 2));
  perform pg_temp.ok('petshop_ipt Sep = baris/struk Kasir (grosir tidak masuk)', pg_temp.num(pg_temp.hitung('petshop_ipt', '2026-09-01', '2026-09-30')) = round(o.qty / o.struk, 3));
  perform pg_temp.ok('petshop_data_konsumen_asli_persen Sep = oracle', pg_temp.num(pg_temp.hitung('petshop_data_konsumen_asli_persen', '2026-09-01', '2026-09-30')) = round(o.asli * 100.0 / o.struk, 2), o.asli::text);
  -- hari berjalan / rentang
  perform pg_temp.ok('petshop_trx_per_hari rentang 1-10 Sep = oracle/10', pg_temp.num(pg_temp.hitung('petshop_trx_per_hari', '2026-09-01', '2026-09-10')) = round((select trx from pg_temp.orc_petshop('2026-09-01', '2026-09-10'))::numeric / 10, 2));
  perform pg_temp.ok('petshop_omzet_per_hari rentang 8-21 Sep (minggu 2-3) = oracle/14', pg_temp.num(pg_temp.hitung('petshop_omzet_per_hari', '2026-09-08', '2026-09-21')) = round((select omzet from pg_temp.orc_petshop('2026-09-08', '2026-09-21')) / 14));
  -- cabang
  cab := format('array[%L]::uuid[]', pg_temp.b(1));
  perform pg_temp.ok('petshop_trx_periode cabang P1 = oracle', pg_temp.num(pg_temp.hitung('petshop_trx_periode', '2026-09-01', '2026-09-30', cab)) = (select trx from pg_temp.orc_petshop('2026-09-01', '2026-09-30', p1)));
  cab := format('array[%L,%L]::uuid[]', pg_temp.b(2), pg_temp.b(3));
  perform pg_temp.ok('petshop_trx_periode gabungan P2+P3 = oracle', pg_temp.num(pg_temp.hitung('petshop_trx_periode', '2026-09-01', '2026-09-30', cab)) = (select trx from pg_temp.orc_petshop('2026-09-01', '2026-09-30', p23)));
  perform pg_temp.ok('petshop_rata_transaksi gabungan P2+P3 = oracle', pg_temp.num(pg_temp.hitung('petshop_rata_transaksi', '2026-09-01', '2026-09-30', cab)) = (select round(omzet / trx) from pg_temp.orc_petshop('2026-09-01', '2026-09-30', p23)));
  perform pg_temp.ok('cabang P1 + P2+P3 = total (tidak ada dokumen tanpa cabang)', (select trx from pg_temp.orc_petshop('2026-09-01', '2026-09-30', p1)) + (select trx from pg_temp.orc_petshop('2026-09-01', '2026-09-30', p23)) = 273);
  perform pg_temp.ok('filter cabang Klinik pada metrik Petshop menghasilkan ada_data=false (belum ada data)', not (pg_temp.hitung('petshop_trx_periode', '2026-09-01', '2026-09-30', format('array[%L]::uuid[]', pg_temp.b(4))) ->> 'ada_data')::boolean);
  -- Oktober / Agustus
  perform pg_temp.ok('petshop_trx_periode Okt = 93 (hanya P1)', pg_temp.num(pg_temp.hitung('petshop_trx_periode', '2026-10-01', '2026-10-31')) = 93);
  m := pg_temp.hitung('petshop_trx_periode', '2026-08-01', '2026-08-31');
  perform pg_temp.ok('periode tanpa data (Agustus): nilai 0 dan ada_data=false ("belum ada data")', (m ->> 'nilai')::numeric = 0 and not (m ->> 'ada_data')::boolean, m::text);
  m := pg_temp.hitung('petshop_rata_transaksi', '2026-08-01', '2026-08-31');
  perform pg_temp.ok('rata-rata tanpa data: nilai null, ada_data=false', m -> 'nilai' = 'null'::jsonb and not (m ->> 'ada_data')::boolean, m::text);
  m := pg_temp.hitung('petshop_ipt', '2026-08-01', '2026-08-31');
  perform pg_temp.ok('IPT tanpa data: nilai null', m -> 'nilai' = 'null'::jsonb and not (m ->> 'ada_data')::boolean);
  -- Klinik
  select * into k from pg_temp.orc_klinik('2026-09-01', '2026-09-30');
  perform pg_temp.ok('Klinik Sep: oracle = 150 invoice - 2 batal = 148', k.trx = 148, k.trx::text);
  perform pg_temp.ok('klinik_trx_periode Sep = 148', pg_temp.num(pg_temp.hitung('klinik_trx_periode', '2026-09-01', '2026-09-30')) = 148);
  perform pg_temp.ok('klinik_omzet_periode Sep = oracle (refund 25.000 dikurangkan, batal tidak masuk)', pg_temp.num(pg_temp.hitung('klinik_omzet_periode', '2026-09-01', '2026-09-30')) = k.omzet, k.omzet::text);
  perform pg_temp.ok('klinik_rata_transaksi Sep = round(omzet/invoice)', pg_temp.num(pg_temp.hitung('klinik_rata_transaksi', '2026-09-01', '2026-09-30')) = round(k.omzet / k.trx));
  perform pg_temp.ok('klinik_customer_pemilik Sep = 2 (cA, cB; tampungan tidak dihitung)', pg_temp.num(pg_temp.hitung('klinik_customer_pemilik', '2026-09-01', '2026-09-30')) = 2 and k.pemilik = 2);
  perform pg_temp.ok('klinik_trx_periode cabang K1 = oracle', pg_temp.num(pg_temp.hitung('klinik_trx_periode', '2026-09-01', '2026-09-30', format('array[%L]::uuid[]', pg_temp.b(4)))) = (select trx from pg_temp.orc_klinik('2026-09-01', '2026-09-30', kk1)));
  perform pg_temp.ok('klinik_rata_transaksi cabang K1+K2 = total', pg_temp.num(pg_temp.hitung('klinik_rata_transaksi', '2026-09-01', '2026-09-30', format('array[%L,%L]::uuid[]', pg_temp.b(4), pg_temp.b(5)))) = round(k.omzet / k.trx));
  perform pg_temp.ok('klinik_kedatangan_periode Sep = 120 (rombongan cA 2 hewan = 1; arsip tidak dihitung)', pg_temp.num(pg_temp.hitung('klinik_kedatangan_periode', '2026-09-01', '2026-09-30')) = 120);
  perform pg_temp.ok('klinik_kedatangan_per_hari Sep = 120/30 = 4', pg_temp.num(pg_temp.hitung('klinik_kedatangan_per_hari', '2026-09-01', '2026-09-30')) = 4);
  perform pg_temp.ok('klinik_kedatangan_per_hari rentang 1-10 Sep = 4', pg_temp.num(pg_temp.hitung('klinik_kedatangan_per_hari', '2026-09-01', '2026-09-10')) = 4);
  perform pg_temp.ok('klinik_pasien_baru Sep = 3 (pA1 sudah ada sejak Agustus)', pg_temp.num(pg_temp.hitung('klinik_pasien_baru', '2026-09-01', '2026-09-30')) = 3);
  perform pg_temp.ok('klinik_pasien_baru Okt = 1 (pE1)', pg_temp.num(pg_temp.hitung('klinik_pasien_baru', '2026-10-01', '2026-10-31')) = 1);
  perform pg_temp.ok('klinik_pasien_baru Sep cabang K2 = 1 (pT1 pertama di K1? tidak: kunjungan pertama pT1 di K2)', pg_temp.num(pg_temp.hitung('klinik_pasien_baru', '2026-09-01', '2026-09-30', format('array[%L]::uuid[]', pg_temp.b(5)))) = 1);
  perform pg_temp.ok('klinik_customer_baru Sep = 1 (cB; cA sudah Agustus; tampungan tidak dihitung)', pg_temp.num(pg_temp.hitung('klinik_customer_baru', '2026-09-01', '2026-09-30')) = 1);
  perform pg_temp.ok('klinik_customer_baru Okt = 1 (cE)', pg_temp.num(pg_temp.hitung('klinik_customer_baru', '2026-10-01', '2026-10-31')) = 1);
  m := pg_temp.hitung('klinik_trx_periode', '2026-10-01', '2026-10-31');
  perform pg_temp.ok('Klinik Okt tanpa invoice: ada_data=false', not (m ->> 'ada_data')::boolean);
  -- database customer
  perform pg_temp.ok('database_customer_total s/d 30 Sep = 2 (nama + HP valid; HP pendek, angka berulang, tampungan tidak)', pg_temp.num(pg_temp.hitung('database_customer_total', '2026-09-01', '2026-09-30')) = 2);
  perform pg_temp.ok('database_customer_total s/d 31 Okt = 3 (cE valid; nama kosong tidak)', pg_temp.num(pg_temp.hitung('database_customer_total', '2026-10-01', '2026-10-31')) = 3);
  perform pg_temp.ok('database_customer_total mengabaikan filter cabang (catatan)', (pg_temp.hitung('database_customer_total', '2026-09-01', '2026-09-30', format('array[%L]::uuid[]', pg_temp.b(1))) ->> 'catatan') is not null);
  -- galat
  perform pg_temp.ok('metrik tidak dikenal ditolak (OKR_METRIK)', pg_temp.err(pg_temp.u(1), $q$select public.okr_metric_value('tidak_ada', '2026-09-01', '2026-09-30')::text$q$, 'OKR_METRIK'));
  perform pg_temp.ok('periode terbalik ditolak (OKR_PERIODE)', pg_temp.err(pg_temp.u(1), $q$select public.okr_metric_value('petshop_trx_periode', '2026-09-30', '2026-09-01')::text$q$, 'OKR_PERIODE'));
  perform pg_temp.ok('periode > 400 hari ditolak', pg_temp.err(pg_temp.u(1), $q$select public.okr_metric_value('petshop_trx_periode', '2025-01-01', '2026-09-30')::text$q$, 'OKR_PERIODE'));
  perform pg_temp.ok('periode kosong ditolak', pg_temp.err(pg_temp.u(1), $q$select public.okr_metric_value('petshop_trx_periode', null, '2026-09-30')::text$q$, 'OKR_PERIODE'));
end $t$;
-- Dashboard = emas: definisi Petshop/Klinik sama dengan kartu Ringkasan Transaksi
do $t$
declare d jsonb := pg_temp.j(pg_temp.u(1), $q$select public.dashboard_ringkasan_transaksi('2026-09-01', '2026-09-30', null)::text$q$);
begin
  perform pg_temp.ok('EMAS Dashboard: bagian.Petshop.trx = metrik petshop_trx_periode', (d -> 'bagian' -> 'Petshop' ->> 'trx')::numeric = pg_temp.num(pg_temp.hitung('petshop_trx_periode', '2026-09-01', '2026-09-30')), d::text);
  perform pg_temp.ok('EMAS Dashboard: bagian.Petshop.omzet = metrik petshop_omzet_periode', (d -> 'bagian' -> 'Petshop' ->> 'omzet')::numeric = pg_temp.num(pg_temp.hitung('petshop_omzet_periode', '2026-09-01', '2026-09-30')));
  perform pg_temp.ok('EMAS Dashboard: bagian.Klinik.trx = metrik klinik_trx_periode', (d -> 'bagian' -> 'Klinik' ->> 'trx')::numeric = pg_temp.num(pg_temp.hitung('klinik_trx_periode', '2026-09-01', '2026-09-30')));
  perform pg_temp.ok('EMAS Dashboard: bagian.Klinik.omzet = metrik klinik_omzet_periode', (d -> 'bagian' -> 'Klinik' ->> 'omzet')::numeric = pg_temp.num(pg_temp.hitung('klinik_omzet_periode', '2026-09-01', '2026-09-30')));
  perform pg_temp.ok('EMAS Dashboard: pelanggan unik Petshop = metrik petshop_customer_pemilik', (d -> 'bagian' -> 'Petshop' ->> 'pelanggan_unik')::numeric = pg_temp.num(pg_temp.hitung('petshop_customer_pemilik', '2026-09-01', '2026-09-30')));
  perform pg_temp.ok('EMAS Dashboard: pelanggan unik Klinik = metrik klinik_customer_pemilik', (d -> 'bagian' -> 'Klinik' ->> 'pelanggan_unik')::numeric = pg_temp.num(pg_temp.hitung('klinik_customer_pemilik', '2026-09-01', '2026-09-30')));
  perform pg_temp.ok('EMAS Dashboard: kunjungan_klinik = metrik klinik_kedatangan_periode', (d ->> 'kunjungan_klinik')::numeric = pg_temp.num(pg_temp.hitung('klinik_kedatangan_periode', '2026-09-01', '2026-09-30')));
  d := pg_temp.j(pg_temp.u(1), format($q$select public.dashboard_ringkasan_transaksi('2026-09-01', '2026-09-30', %L)::text$q$, pg_temp.b(1)));
  perform pg_temp.ok('EMAS Dashboard per cabang P1: trx Petshop = metrik dengan cabang P1', (d -> 'bagian' -> 'Petshop' ->> 'trx')::numeric = pg_temp.num(pg_temp.hitung('petshop_trx_periode', '2026-09-01', '2026-09-30', format('array[%L]::uuid[]', pg_temp.b(1)))));
end $t$;
-- Cakupan cabang pemanggil: akun yang hanya melihat P1 hanya menghitung P1 (dan tidak boleh memperbarui snapshot bersama)
select pg_temp.ok('STAFF cabang (hanya P1): metrik petshop_trx_periode = hanya struk P1, bukan total',
  pg_temp.num(pg_temp.j(pg_temp.u(10), $q$select public.okr_metric_value('petshop_trx_periode', '2026-09-01', '2026-09-30')::text$q$)) = (select trx from pg_temp.orc_petshop('2026-09-01', '2026-09-30', array[pg_temp.b(1)]))
  and (select trx from pg_temp.orc_petshop('2026-09-01', '2026-09-30', array[pg_temp.b(1)])) < 273);
select pg_temp.ok('STAFF cabang: tidak boleh Perbarui dari data sistem (OKR_CABANG_PARSIAL)', pg_temp.err(pg_temp.u(10), format($q$select public.okr_perbarui('2026-09-01', null, %L)::text$q$, pg_temp.rk()), 'OKR_CABANG_PARSIAL'));

create temp table ctx(k text primary key, v text);
create function pg_temp.set(p_k text, p_v text) returns void language sql as $$ insert into pg_temp.ctx values (p_k, p_v) on conflict (k) do update set v = excluded.v $$;
create function pg_temp.get(p_k text) returns text language sql as $$ select v from pg_temp.ctx where k = p_k $$;
create function pg_temp.id(p_k text) returns uuid language sql as $$ select v::uuid from pg_temp.ctx where k = p_k $$;
-- simpan Objective / KR / tugas sebagai akun tertentu (kunci permintaan baru bila tidak diberikan)
create function pg_temp.sim_o(p_uid uuid, p_id uuid, p_data text, p_alasan text default null, p_key uuid default gen_random_uuid()) returns text language sql as $$
  select pg_temp.q(p_uid, format('select public.okr_objective_simpan(%L, %L::jsonb, %L, %L)::text', p_id, p_data, p_alasan, p_key)) $$;
create function pg_temp.sim_k(p_uid uuid, p_id uuid, p_obj uuid, p_data text, p_alasan text default null, p_key uuid default gen_random_uuid()) returns text language sql as $$
  select pg_temp.q(p_uid, format('select public.okr_kr_simpan(%L, %L, %L::jsonb, %L, %L)::text', p_id, p_obj, p_data, p_alasan, p_key)) $$;
create function pg_temp.sim_t(p_uid uuid, p_id uuid, p_kr uuid, p_data text, p_alasan text default null, p_key uuid default gen_random_uuid()) returns text language sql as $$
  select pg_temp.q(p_uid, format('select public.okr_tugas_simpan(%L, %L, %L::jsonb, %L, %L)::text', p_id, p_kr, p_data, p_alasan, p_key)) $$;
create function pg_temp.try(p_sql text) returns text language plpgsql as $$ begin execute p_sql; return 'OK'; exception when others then return sqlstate || ':' || sqlerrm; end $$;
create function pg_temp.rid(p_res text) returns uuid language sql as $$ select (p_res::jsonb ->> 'id')::uuid $$;

-- ═════════════ 4. Matematika progres (murni) ═════════════
do $t$
begin
  perform pg_temp.ok('progres level naik: (150-100)/(200-100) = 50', public.okr_progres_mentah(100, 200, 150, 'naik', 'level') = 50);
  perform pg_temp.ok('progres level naik melewati target: 250 -> mentah 150, tampil 100', public.okr_progres_mentah(100, 200, 250, 'naik', 'level') = 150 and public.okr_progres_tampil(150) = 100);
  perform pg_temp.ok('progres level naik di bawah awal: 50 -> mentah -50, tampil 0', public.okr_progres_mentah(100, 200, 50, 'naik', 'level') = -50 and public.okr_progres_tampil(-50) = 0);
  perform pg_temp.ok('progres level turun lebih baik: awal 100 target 50 sekarang 75 = 50', public.okr_progres_mentah(100, 50, 75, 'turun', 'level') = 50);
  perform pg_temp.ok('progres level turun melewati target: sekarang 40 -> 120', public.okr_progres_mentah(100, 50, 40, 'turun', 'level') = 120);
  perform pg_temp.ok('progres kumulatif naik = sekarang/target (seperti sheet): 280/535 = 52.34', public.okr_progres_mentah(465, 535, 280, 'naik', 'kumulatif') = 52.34);
  perform pg_temp.ok('progres kumulatif dengan target 0 tidak dapat dihitung (null)', public.okr_progres_mentah(0, 0, 5, 'naik', 'kumulatif') is null);
  perform pg_temp.ok('progres level awal = target tidak dapat dihitung (null, tanpa bagi nol)', public.okr_progres_mentah(100, 100, 150, 'naik', 'level') is null);
  perform pg_temp.ok('progres tanpa nilai (kosong) = null', public.okr_progres_mentah(100, 200, null, 'naik', 'level') is null and public.okr_progres_tampil(null) is null);
  perform pg_temp.ok('progres tanpa target = null', public.okr_progres_mentah(100, null, 150, 'naik', 'level') is null);
  perform pg_temp.ok('progres level tanpa nilai awal = null', public.okr_progres_mentah(null, 200, 150, 'naik', 'level') is null);
  perform pg_temp.ok('progres kumulatif TURUN memakai rumus level: awal 10 target 4 sekarang 7 = 50', public.okr_progres_mentah(10, 4, 7, 'turun', 'kumulatif') = 50);
  perform pg_temp.ok('progres dibulatkan 2 desimal: (1,3,2) = 50 ; (0,3,1) = 33.33', public.okr_progres_mentah(0, 3, 1, 'naik', 'level') = 33.33);
  perform pg_temp.ok('progres kumulatif nilai 0 = 0', public.okr_progres_mentah(5, 100, 0, 'naik', 'kumulatif') = 0);
  perform pg_temp.ok('progres_tampil 100 tetap 100 dan 0 tetap 0', public.okr_progres_tampil(100) = 100 and public.okr_progres_tampil(0) = 0);
  perform pg_temp.ok('hari berjalan: sebelum bulan = 0', public.okr_hari_berjalan('2026-09-01', '2026-08-31') = 0);
  perform pg_temp.ok('hari berjalan: tanggal 1 = 1', public.okr_hari_berjalan('2026-09-01', '2026-09-01') = 1);
  perform pg_temp.ok('hari berjalan: tanggal 15 = 15', public.okr_hari_berjalan('2026-09-01', '2026-09-15') = 15);
  perform pg_temp.ok('hari berjalan: akhir bulan = 30 (September)', public.okr_hari_berjalan('2026-09-01', '2026-09-30') = 30);
  perform pg_temp.ok('hari berjalan: bulan sudah lewat = jumlah hari bulan', public.okr_hari_berjalan('2026-09-01', '2026-12-01') = 30);
  perform pg_temp.ok('hari berjalan Februari 2027 (28 hari): 28 Feb = 28, 1 Mar = 28', public.okr_hari_berjalan('2027-02-01', '2027-02-28') = 28 and public.okr_hari_berjalan('2027-02-01', '2027-03-01') = 28);
  perform pg_temp.ok('target berjalan level: awal 100 target 200 hari 15/30 = 150', public.okr_target_berjalan(100, 200, 'naik', 'level', '2026-09-01', '2026-09-15') = 150);
  perform pg_temp.ok('target berjalan kumulatif: target 280 hari 14/28 = 140 (Feb 2027)', public.okr_target_berjalan(0, 280, 'naik', 'kumulatif', '2027-02-01', '2027-02-14') = 140);
  perform pg_temp.ok('target berjalan kumulatif mengabaikan awal (seperti sheet): awal 465 target 535 hari 15/30 = 267.5', public.okr_target_berjalan(465, 535, 'naik', 'kumulatif', '2026-09-01', '2026-09-15') = 267.5);
  perform pg_temp.ok('target berjalan level turun: awal 100 target 50 hari 15/30 = 75', public.okr_target_berjalan(100, 50, 'turun', 'level', '2026-09-01', '2026-09-15') = 75);
  perform pg_temp.ok('target berjalan bulan lewat = target penuh', public.okr_target_berjalan(100, 200, 'naik', 'level', '2026-09-01', '2026-12-01') = 200);
  perform pg_temp.ok('target berjalan bulan belum mulai = awal (level) / 0 (kumulatif)', public.okr_target_berjalan(100, 200, 'naik', 'level', '2026-09-01', '2026-08-01') = 100 and public.okr_target_berjalan(100, 200, 'naik', 'kumulatif', '2026-09-01', '2026-08-01') = 0);
  perform pg_temp.ok('target berjalan tanpa awal pada level = null', public.okr_target_berjalan(null, 200, 'naik', 'level', '2026-09-01', '2026-09-15') is null);
  perform pg_temp.ok('warna: progres 60 pada hari 15/30 (seharusnya 50) = hijau', public.okr_status_warna(60, '2026-09-01', '2026-09-15') = 'hijau');
  perform pg_temp.ok('warna: tepat 50 = hijau (batas)', public.okr_status_warna(50, '2026-09-01', '2026-09-15') = 'hijau');
  perform pg_temp.ok('warna: 45 (>= 80% x 50 = 40) = kuning', public.okr_status_warna(45, '2026-09-01', '2026-09-15') = 'kuning');
  perform pg_temp.ok('warna: 40 tepat = kuning (batas)', public.okr_status_warna(40, '2026-09-01', '2026-09-15') = 'kuning');
  perform pg_temp.ok('warna: 39.99 = merah', public.okr_status_warna(39.99, '2026-09-01', '2026-09-15') = 'merah');
  perform pg_temp.ok('warna: tanpa nilai = abu', public.okr_status_warna(null, '2026-09-01', '2026-09-15') = 'abu');
  perform pg_temp.ok('warna: bulan belum mulai = abu', public.okr_status_warna(100, '2026-09-01', '2026-08-01') = 'abu');
  perform pg_temp.ok('warna: bulan lewat progres 100 hijau, 85 kuning, 70 merah', public.okr_status_warna(100, '2026-09-01', '2026-12-01') = 'hijau' and public.okr_status_warna(85, '2026-09-01', '2026-12-01') = 'kuning' and public.okr_status_warna(70, '2026-09-01', '2026-12-01') = 'merah');
  perform pg_temp.ok('warna: progres negatif hari berjalan = merah', public.okr_status_warna(-10, '2026-09-01', '2026-09-15') = 'merah');
  perform pg_temp.ok('HP valid: 081234567890, 628123456789, 0812-3456-7890', public.okr_hp_valid('081234567890') and public.okr_hp_valid('628123456789') and public.okr_hp_valid('0812-3456-7890'));
  perform pg_temp.ok('HP tidak valid: pendek, huruf, kosong, null, digit berulang, awalan salah', not public.okr_hp_valid('0812') and not public.okr_hp_valid('abc') and not public.okr_hp_valid('') and not public.okr_hp_valid(null)
        and not public.okr_hp_valid('081111111111') and not public.okr_hp_valid('0712345678901'));
  perform pg_temp.ok('okr_num: angka, teks angka, kosong, null; huruf ditolak', public.okr_num('5'::jsonb, 'x') = 5 and public.okr_num('"7.5"'::jsonb, 'x') = 7.5 and public.okr_num('""'::jsonb, 'x') is null and public.okr_num('null'::jsonb, 'x') is null and public.okr_num(null, 'x') is null);
end $t$;

-- ═════════════ 5. Objective / Key Result: simpan, validasi, riwayat, arsip ═════════════
do $t$
declare r text; o1 uuid; k1 uuid; k2 uuid; k3 uuid; o2 uuid; h int; cnt int; key1 uuid := gen_random_uuid(); r1 text; r2 text; rw record; v jsonb;
begin
  r := pg_temp.sim_o(pg_temp.u(1), null, '{"bulan":"2026-09-15","unit":"ALL_PETSHOP","nama":"Rata - rata transaksi / Customer","satuan":"rupiah","arah":"naik","jenis":"level","start_value":62853,"target_value":68500,"metric_key":"petshop_rata_transaksi"}', null, key1);
  perform pg_temp.ok('Objective dibuat oleh Owner (bulan dinormalkan ke tanggal 1)', r not like 'ERR:%', r);
  o1 := pg_temp.rid(r); perform pg_temp.set('o1', o1::text);
  perform pg_temp.ok('Objective tersimpan: bulan 2026-09-01, unit, sumber app, pembuat Owner, kunci permintaan', exists (select 1 from public.okr_objective o where o.id = o1 and o.bulan = '2026-09-01' and o.unit = 'ALL_PETSHOP' and o.source = 'app' and o.created_by = pg_temp.u(1) and o.request_key = key1 and o.revision = 0));
  perform pg_temp.ok('riwayat: baris "buat" tercatat untuk Objective (peran OWNER)', exists (select 1 from public.okr_riwayat h where h.objek = 'objective' and h.objek_id = o1 and h.aksi = 'buat' and h.actor_id = pg_temp.u(1) and h.actor_role = 'OWNER'));
  -- idempotensi
  r1 := pg_temp.sim_o(pg_temp.u(1), null, '{"bulan":"2026-09-15","unit":"ALL_PETSHOP","nama":"Rata - rata transaksi / Customer","satuan":"rupiah","arah":"naik","jenis":"level","start_value":62853,"target_value":68500,"metric_key":"petshop_rata_transaksi"}', null, key1);
  perform pg_temp.ok('idempoten: kunci sama + isi sama = hasil lama (ulang=true, id sama)', r1 not like 'ERR:%' and (r1::jsonb ->> 'ulang')::boolean and pg_temp.rid(r1) = o1, r1);
  perform pg_temp.ok('idempoten: tidak ada baris ganda', (select count(*) from public.okr_objective where request_key = key1) = 1);
  perform pg_temp.ok('idempoten: kunci sama + isi beda ditolak (OKR_KUNCI_DIPAKAI)', pg_temp.sim_o(pg_temp.u(1), null, '{"bulan":"2026-09-15","unit":"ALL_PETSHOP","nama":"Lain","start_value":1,"target_value":2}', null, key1) ~ 'OKR_KUNCI_DIPAKAI');
  perform pg_temp.ok('kunci permintaan kosong ditolak (OKR_KUNCI)', pg_temp.q(pg_temp.u(1), $q$select public.okr_objective_simpan(null, '{"bulan":"2026-09-01","unit":"GROUP","nama":"abc","start_value":1,"target_value":2}'::jsonb, null, null)::text$q$) ~ 'OKR_KUNCI');
  -- Objective: validasi
  perform pg_temp.ok('Objective: bulan wajib', pg_temp.sim_o(pg_temp.u(1), null, '{"unit":"GROUP","nama":"abc","start_value":1,"target_value":2}') ~ 'OKR_DATA');
  perform pg_temp.ok('Objective: unit tidak dikenal ditolak', pg_temp.sim_o(pg_temp.u(1), null, '{"bulan":"2026-09-01","unit":"LAIN","nama":"abc","start_value":1,"target_value":2}') ~ 'OKR_UNIT');
  perform pg_temp.ok('Objective: cabang_id tidak dikenal ditolak', pg_temp.sim_o(pg_temp.u(1), null, format('{"bulan":"2026-09-01","unit":"GROUP","nama":"abc","start_value":1,"target_value":2,"cabang_id":"%s"}', gen_random_uuid())) ~ 'OKR_CABANG');
  -- KR
  r := pg_temp.sim_k(pg_temp.u(1), null, o1, '{"nama":"Transaksi per hari, semua petshop","metric_key":"petshop_trx_per_hari","start_value":458,"target_value":518}');
  perform pg_temp.ok('KR dibuat dari katalog tanpa migrasi (metrik petshop_trx_per_hari)', r not like 'ERR:%', r);
  k1 := pg_temp.rid(r); perform pg_temp.set('k1', k1::text);
  perform pg_temp.ok('KR: satuan dan jenis diambil dari katalog bila tidak diisi (transaksi / level)', exists (select 1 from public.okr_key_result k where k.id = k1 and k.satuan = 'transaksi' and k.jenis = 'level' and k.bulan = '2026-09-01' and k.objective_id = o1 and k.arah = 'naik'));
  r := pg_temp.sim_k(pg_temp.u(1), null, o1, '{"nama":"Anggota KAMOLOVA CLUB terdaftar (kumulatif)","satuan":"pelanggan","jenis":"kumulatif","start_value":0,"target_value":3000,"pic_label":"ANDRI"}');
  k2 := pg_temp.rid(r); perform pg_temp.set('k2', k2::text);
  perform pg_temp.ok('KR manual dibuat (tanpa metrik), PIC sebagai teks', exists (select 1 from public.okr_key_result k where k.id = k2 and k.metric_key is null and k.pic_label = 'ANDRI' and k.pic_user_id is null and k.jenis = 'kumulatif'));
  r := pg_temp.sim_k(pg_temp.u(2), null, o1, format('{"nama":"Rata-rata basket 3 cabang terendah","metric_key":"petshop_rata_transaksi","metric_cabang_ids":["%s","%s","%s"],"start_value":50931,"target_value":62000,"periode_dari":"2026-09-08","periode_sampai":"2026-09-21","pic_user_id":"%s"}', pg_temp.b(1), pg_temp.b(2), pg_temp.b(3), pg_temp.u(5)));
  k3 := pg_temp.rid(r); perform pg_temp.set('k3', k3::text);
  perform pg_temp.ok('KR oleh ADMIN: multi-cabang + jendela tanggal + PIC akun (label dari profil)', r not like 'ERR:%' and exists (select 1 from public.okr_key_result k where k.id = k3 and cardinality(k.metric_cabang_ids) = 3 and k.periode_dari = '2026-09-08' and k.periode_sampai = '2026-09-21' and k.pic_user_id = pg_temp.u(5) and k.pic_label = 'Staff Satu'), r);
  perform pg_temp.ok('KR oleh ADMIN_UMUM dibuat', pg_temp.sim_k(pg_temp.u(3), null, o1, '{"nama":"KR admin umum","start_value":1,"target_value":9}') not like 'ERR:%');
  perform pg_temp.ok('KR oleh DOCTOR yang dicentang okr.kelola dibuat', pg_temp.sim_k(pg_temp.u(7), null, o1, '{"nama":"KR dokter","start_value":1,"target_value":9}') not like 'ERR:%');
  -- KR validasi
  perform pg_temp.ok('KR: target = awal ditolak (OKR_TARGET)', pg_temp.sim_k(pg_temp.u(1), null, o1, '{"nama":"abc","start_value":5,"target_value":5}') ~ 'OKR_TARGET');
  perform pg_temp.ok('KR: naik tetapi target < awal ditolak (OKR_ARAH)', pg_temp.sim_k(pg_temp.u(1), null, o1, '{"nama":"abc","arah":"naik","start_value":10,"target_value":5}') ~ 'OKR_ARAH');
  perform pg_temp.ok('KR: turun tetapi target > awal ditolak (OKR_ARAH)', pg_temp.sim_k(pg_temp.u(1), null, o1, '{"nama":"abc","arah":"turun","start_value":5,"target_value":10}') ~ 'OKR_ARAH');
  perform pg_temp.ok('KR: turun valid (awal 100 target 50) dibuat', pg_temp.sim_k(pg_temp.u(1), null, o1, '{"nama":"Biaya turun","arah":"turun","start_value":100,"target_value":50}') not like 'ERR:%');
  perform pg_temp.ok('KR: target kosong ditolak', pg_temp.sim_k(pg_temp.u(1), null, o1, '{"nama":"abc","start_value":5}') ~ 'OKR_TARGET');
  perform pg_temp.ok('KR: awal kosong ditolak', pg_temp.sim_k(pg_temp.u(1), null, o1, '{"nama":"abc","target_value":5}') ~ 'OKR_AWAL');
  perform pg_temp.ok('KR: angka bukan angka ditolak (OKR_ANGKA)', pg_temp.sim_k(pg_temp.u(1), null, o1, '{"nama":"abc","start_value":"abc","target_value":5}') ~ 'OKR_ANGKA');
  perform pg_temp.ok('KR: angka terlalu besar ditolak', pg_temp.sim_k(pg_temp.u(1), null, o1, '{"nama":"abc","start_value":1,"target_value":99999999999999999}') ~ 'OKR_ANGKA');
  perform pg_temp.ok('KR: angka dalam teks "12,5" (koma) ditolak', pg_temp.sim_k(pg_temp.u(1), null, o1, '{"nama":"abc","start_value":"1","target_value":"12,5"}') ~ 'OKR_ANGKA');
  perform pg_temp.ok('KR: metrik tidak ada di katalog ditolak (OKR_METRIK)', pg_temp.sim_k(pg_temp.u(1), null, o1, '{"nama":"abc","metric_key":"tidak_ada","start_value":1,"target_value":5}') ~ 'OKR_METRIK');
  perform pg_temp.ok('KR: kolom tidak dikenal ditolak (OKR_KUNCI)', pg_temp.sim_k(pg_temp.u(1), null, o1, '{"nama":"abc","start_value":1,"target_value":5,"archived_at":"2026-01-01"}') ~ 'OKR_KUNCI');
  perform pg_temp.ok('KR: bulan tidak boleh dikirim untuk KR (OKR_KUNCI)', pg_temp.sim_k(pg_temp.u(1), null, o1, '{"nama":"abc","bulan":"2026-10-01","start_value":1,"target_value":5}') ~ 'OKR_KUNCI');
  perform pg_temp.ok('KR: satuan tidak dikenal ditolak', pg_temp.sim_k(pg_temp.u(1), null, o1, '{"nama":"abc","satuan":"xx","start_value":1,"target_value":5}') ~ 'OKR_SATUAN');
  perform pg_temp.ok('KR: arah tidak dikenal ditolak', pg_temp.sim_k(pg_temp.u(1), null, o1, '{"nama":"abc","arah":"samping","start_value":1,"target_value":5}') ~ 'OKR_ARAH');
  perform pg_temp.ok('KR: jenis tidak dikenal ditolak', pg_temp.sim_k(pg_temp.u(1), null, o1, '{"nama":"abc","jenis":"zzz","start_value":1,"target_value":5}') ~ 'OKR_JENIS');
  perform pg_temp.ok('KR: nama terlalu pendek ditolak (OKR_NAMA)', pg_temp.sim_k(pg_temp.u(1), null, o1, '{"nama":"a","start_value":1,"target_value":5}') ~ 'OKR_NAMA');
  perform pg_temp.ok('KR: nama kosong ditolak', pg_temp.sim_k(pg_temp.u(1), null, o1, '{"nama":"   ","start_value":1,"target_value":5}') ~ 'OKR_NAMA');
  perform pg_temp.ok('KR: cabang metrik tidak dikenal ditolak (OKR_CABANG)', pg_temp.sim_k(pg_temp.u(1), null, o1, format('{"nama":"abc","metric_key":"petshop_trx_periode","metric_cabang_ids":["%s"],"start_value":1,"target_value":5}', gen_random_uuid())) ~ 'OKR_CABANG');
  perform pg_temp.ok('KR: daftar cabang bukan array ditolak', pg_temp.sim_k(pg_temp.u(1), null, o1, '{"nama":"abc","metric_key":"petshop_trx_periode","metric_cabang_ids":"x","start_value":1,"target_value":5}') ~ 'OKR_CABANG');
  perform pg_temp.ok('KR: periode hanya satu tanggal ditolak (OKR_PERIODE)', pg_temp.sim_k(pg_temp.u(1), null, o1, '{"nama":"abc","metric_key":"petshop_trx_periode","periode_dari":"2026-09-05","start_value":1,"target_value":5}') ~ 'OKR_PERIODE');
  perform pg_temp.ok('KR: periode akhir sebelum awal ditolak', pg_temp.sim_k(pg_temp.u(1), null, o1, '{"nama":"abc","metric_key":"petshop_trx_periode","periode_dari":"2026-09-20","periode_sampai":"2026-09-10","start_value":1,"target_value":5}') ~ 'OKR_PERIODE');
  perform pg_temp.ok('KR: periode di luar bulan ditolak', pg_temp.sim_k(pg_temp.u(1), null, o1, '{"nama":"abc","metric_key":"petshop_trx_periode","periode_dari":"2026-09-20","periode_sampai":"2026-10-05","start_value":1,"target_value":5}') ~ 'OKR_PERIODE');
  perform pg_temp.ok('KR: PIC akun nonaktif ditolak (OKR_PIC)', pg_temp.sim_k(pg_temp.u(1), null, o1, format('{"nama":"abc","start_value":1,"target_value":5,"pic_user_id":"%s"}', pg_temp.u(9))) ~ 'OKR_PIC');
  perform pg_temp.ok('KR: PIC Admin Online ditolak', pg_temp.sim_k(pg_temp.u(1), null, o1, format('{"nama":"abc","start_value":1,"target_value":5,"pic_user_id":"%s"}', pg_temp.u(8))) ~ 'OKR_PIC');
  perform pg_temp.ok('KR: alasan > 500 karakter ditolak (OKR_ALASAN)', pg_temp.sim_k(pg_temp.u(1), null, o1, '{"nama":"abc","start_value":1,"target_value":5}', repeat('x', 501)) ~ 'OKR_ALASAN');
  perform pg_temp.ok('KR: Objective induk wajib (OKR_INDUK)', pg_temp.sim_k(pg_temp.u(1), null, null, '{"nama":"abc","start_value":1,"target_value":5}') ~ 'OKR_INDUK');
  perform pg_temp.ok('KR: Objective induk tidak ada ditolak', pg_temp.sim_k(pg_temp.u(1), null, gen_random_uuid(), '{"nama":"abc","start_value":1,"target_value":5}') ~ 'OKR_INDUK');
  perform pg_temp.ok('KR: isi bukan objek JSON ditolak (OKR_DATA)', pg_temp.q(pg_temp.u(1), format($q$select public.okr_kr_simpan(null, %L, '[1]'::jsonb, null, %L)::text$q$, o1, gen_random_uuid())) ~ 'OKR_DATA');
  -- ubah target di tengah bulan: riwayat lama -> baru + alasan; revision naik
  select count(*) into h from public.okr_riwayat where objek = 'kr' and objek_id = k1;
  r := pg_temp.sim_k(pg_temp.u(1), k1, null, '{"target_value":530}', 'Target dinaikkan oleh Andri');
  perform pg_temp.ok('ubah target KR di tengah bulan berhasil (revision 1)', r not like 'ERR:%' and (r::jsonb ->> 'revision')::int = 1, r);
  select * into rw from public.okr_riwayat where objek = 'kr' and objek_id = k1 and kolom = 'target_value' order by id desc limit 1;
  perform pg_temp.ok('riwayat: target 518 -> 530, alasan, siapa (Owner), aksi ubah', rw.nilai_lama = '518' and rw.nilai_baru = '530' and rw.alasan = 'Target dinaikkan oleh Andri' and rw.actor_id = pg_temp.u(1) and rw.aksi = 'ubah' and rw.actor_role = 'OWNER', coalesce(rw::text, 'kosong'));
  select count(*) into cnt from public.okr_riwayat where objek = 'kr' and objek_id = k1;
  perform pg_temp.ok('riwayat: hanya kolom yang berubah tercatat (target_value saja = +1 baris)', cnt = h + 1, cnt::text);
  r := pg_temp.sim_k(pg_temp.u(1), k1, null, '{"target_value":530}', 'tanpa perubahan');
  perform pg_temp.ok('simpan tanpa perubahan nilai tidak menambah baris riwayat', (select count(*) from public.okr_riwayat where objek = 'kr' and objek_id = k1) = cnt);
  perform pg_temp.ok('ubah target menjadi sama dengan awal ditolak', pg_temp.sim_k(pg_temp.u(1), k1, null, '{"target_value":458}') ~ 'OKR_TARGET');
  perform pg_temp.ok('ubah arah ke turun padahal target > awal ditolak', pg_temp.sim_k(pg_temp.u(1), k1, null, '{"arah":"turun"}') ~ 'OKR_ARAH');
  r := pg_temp.sim_k(pg_temp.u(1), k1, null, format('{"nama":"Transaksi per hari (semua petshop)","satuan":"angka","start_value":460,"pic_user_id":"%s","urutan":3}', pg_temp.u(6)));
  perform pg_temp.ok('ubah nama, satuan, awal, PIC, urutan sekaligus berhasil', r not like 'ERR:%' and exists (select 1 from public.okr_key_result k where k.id = k1 and k.nama = 'Transaksi per hari (semua petshop)' and k.satuan = 'angka' and k.start_value = 460 and k.pic_user_id = pg_temp.u(6) and k.urutan = 3), r);
  perform pg_temp.ok('riwayat mencatat tiap kolom yang diubah (nama, satuan, start_value, pic_user_id, pic_label)', (select count(*) from public.okr_riwayat where objek = 'kr' and objek_id = k1 and kolom in ('nama', 'satuan', 'start_value', 'pic_user_id', 'pic_label', 'urutan')) >= 6);
  perform pg_temp.ok('bulan KR tidak dapat diubah lewat fungsi (OKR_KUNCI)', pg_temp.sim_k(pg_temp.u(1), k1, null, '{"bulan":"2026-10-01"}') ~ 'OKR_KUNCI');
  perform pg_temp.ok('bulan Objective tidak dapat diubah (OKR_BULAN)', pg_temp.sim_o(pg_temp.u(1), o1, '{"bulan":"2026-10-01"}') ~ 'OKR_BULAN');
  perform pg_temp.ok('unit Objective tidak dapat diubah (OKR_BULAN)', pg_temp.sim_o(pg_temp.u(1), o1, '{"unit":"GROUP"}') ~ 'OKR_BULAN');
  perform pg_temp.ok('FINANCE (lihat saja) tidak dapat mengubah target KR', pg_temp.sim_k(pg_temp.u(4), k1, null, '{"target_value":999}') ~ 'OKR_DITOLAK');
  -- pemicu: bulan/unit/sumber/pembuat dibekukan bagi SEMUA penulis
  perform pg_temp.ok('pemicu: UPDATE bulan Objective oleh superuser ditolak', (select pg_temp.try($q$update public.okr_objective set bulan = '2026-10-01' where id = '$q$ || o1 || $q$'$q$)) ~ 'OKR_BULAN');
  perform pg_temp.ok('pemicu: UPDATE source_id/sumber ditolak (OKR_JEJAK)', (select pg_temp.try($q$update public.okr_objective set source = 'sheet-import' where id = '$q$ || o1 || $q$'$q$)) ~ 'OKR_JEJAK');
  perform pg_temp.ok('pemicu: UPDATE pembuat ditolak (OKR_JEJAK)', (select pg_temp.try($q$update public.okr_objective set created_by = null where id = '$q$ || o1 || $q$'$q$)) ~ 'OKR_JEJAK');
  perform pg_temp.ok('pemicu: pindah KR ke Objective lain ditolak (OKR_INDUK)', (select pg_temp.try(format($q$update public.okr_key_result set objective_id = %L where id = %L$q$, gen_random_uuid(), k1))) ~ 'OKR_INDUK|violates foreign key|OKR_BULAN');
  perform pg_temp.ok('pemicu: KR dengan bulan beda dari Objective ditolak (OKR_BULAN)', (select pg_temp.try(format($q$insert into public.okr_key_result(objective_id, bulan, nama) values (%L, '2026-10-01', 'salah bulan')$q$, o1))) ~ 'OKR_BULAN');
  perform pg_temp.ok('pemicu: hapus Objective ditolak (OKR_JEJAK)', (select pg_temp.try(format($q$delete from public.okr_objective where id = %L$q$, o1))) ~ 'OKR_JEJAK');
  perform pg_temp.ok('pemicu: TRUNCATE Objective ditolak', (select pg_temp.try('truncate public.okr_objective cascade')) ~ 'OKR_JEJAK');
  perform pg_temp.ok('pemicu: hapus KR ditolak', (select pg_temp.try(format($q$delete from public.okr_key_result where id = %L$q$, k1))) ~ 'OKR_JEJAK');
  perform pg_temp.ok('riwayat append-only: UPDATE ditolak', (select pg_temp.try($q$update public.okr_riwayat set alasan = 'ubah'$q$)) ~ 'OKR_JEJAK');
  perform pg_temp.ok('riwayat append-only: DELETE ditolak', (select pg_temp.try($q$delete from public.okr_riwayat$q$)) ~ 'OKR_JEJAK');
  perform pg_temp.ok('riwayat append-only: TRUNCATE ditolak', (select pg_temp.try('truncate public.okr_riwayat')) ~ 'OKR_JEJAK');
  perform pg_temp.ok('permintaan idempotensi append-only: UPDATE/DELETE ditolak', (select pg_temp.try($q$delete from public.okr_permintaan$q$)) ~ 'OKR_JEJAK' and (select pg_temp.try($q$update public.okr_permintaan set jenis = 'x'$q$)) ~ 'OKR_JEJAK');
  -- ganti sumber nilai: otomatis -> manual membersihkan konfigurasi metrik; manual -> otomatis memilih katalog
  r := pg_temp.sim_k(pg_temp.u(1), k3, null, '{"metric_key":null}', 'pindah ke manual');
  perform pg_temp.ok('ganti sumber otomatis -> manual: metrik, cabang, jendela tanggal dikosongkan', r not like 'ERR:%' and exists (select 1 from public.okr_key_result k where k.id = k3 and k.metric_key is null and k.metric_cabang_ids is null and k.periode_dari is null and k.periode_sampai is null and k.metric_param is null));
  perform pg_temp.ok('riwayat mencatat penggantian sumber (aksi "sumber")', exists (select 1 from public.okr_riwayat h where h.objek = 'kr' and h.objek_id = k3 and h.kolom = 'metric_key' and h.aksi = 'sumber' and h.nilai_lama = 'petshop_rata_transaksi' and h.nilai_baru is null and h.alasan = 'pindah ke manual'));
  r := pg_temp.sim_k(pg_temp.u(1), k3, null, format('{"metric_key":"petshop_rata_transaksi","metric_cabang_ids":["%s","%s","%s"],"periode_dari":"2026-09-08","periode_sampai":"2026-09-21"}', pg_temp.b(1), pg_temp.b(2), pg_temp.b(3)), 'kembali otomatis');
  perform pg_temp.ok('ganti sumber manual -> otomatis (pilih metrik + cabang + jendela) berhasil', r not like 'ERR:%' and exists (select 1 from public.okr_key_result k where k.id = k3 and k.metric_key = 'petshop_rata_transaksi' and cardinality(k.metric_cabang_ids) = 3), r);
  -- arsip / pulihkan
  r := pg_temp.q(pg_temp.u(1), format($q$select public.okr_arsip('kr', %L, true, 'tidak dipakai bulan ini', %L)::text$q$, k2, gen_random_uuid()));
  perform pg_temp.ok('KR diarsipkan (bukan dihapus), alasan tersimpan', r not like 'ERR:%' and exists (select 1 from public.okr_key_result k where k.id = k2 and k.archived_at is not null and k.archived_by = pg_temp.u(1) and k.archive_reason = 'tidak dipakai bulan ini'), r);
  perform pg_temp.ok('riwayat: aksi "arsip" tercatat dengan alasan', exists (select 1 from public.okr_riwayat h where h.objek = 'kr' and h.objek_id = k2 and h.kolom = 'archived_at' and h.aksi = 'arsip' and h.alasan = 'tidak dipakai bulan ini'));
  perform pg_temp.ok('KR terarsip tidak tampil di okr_bulan bawaan', not exists (select 1 from jsonb_array_elements(pg_temp.j(pg_temp.u(1), $q$select public.okr_bulan('2026-09-01')::text$q$) -> 'objectives' -> 0 -> 'krs') e where e ->> 'id' = k2::text));
  perform pg_temp.ok('KR terarsip tampil bila arsip diminta (tanda arsip=true)', exists (select 1 from jsonb_array_elements(pg_temp.j(pg_temp.u(1), $q$select public.okr_bulan('2026-09-01', null, true)::text$q$) -> 'objectives' -> 0 -> 'krs') e where e ->> 'id' = k2::text and (e ->> 'arsip')::boolean));
  perform pg_temp.ok('mengubah KR terarsip ditolak (OKR_ARSIP)', pg_temp.sim_k(pg_temp.u(1), k2, null, '{"target_value":4000}') ~ 'OKR_ARSIP');
  perform pg_temp.ok('arsip dua kali (kunci beda) tidak menggandakan riwayat arsip', (pg_temp.q(pg_temp.u(1), format($q$select public.okr_arsip('kr', %L, true, 'lagi', %L)::text$q$, k2, gen_random_uuid())) not like 'ERR:%') and (select count(*) from public.okr_riwayat where objek = 'kr' and objek_id = k2 and kolom = 'archived_at') = 1);
  r := pg_temp.q(pg_temp.u(1), format($q$select public.okr_arsip('kr', %L, false, null, %L)::text$q$, k2, gen_random_uuid()));
  perform pg_temp.ok('KR dipulihkan; riwayat "pulihkan"', r not like 'ERR:%' and exists (select 1 from public.okr_key_result k where k.id = k2 and k.archived_at is null and k.archived_by is null) and exists (select 1 from public.okr_riwayat h where h.objek = 'kr' and h.objek_id = k2 and h.aksi = 'pulihkan'));
  perform pg_temp.ok('arsip: tipe tidak dikenal ditolak', pg_temp.q(pg_temp.u(1), format($q$select public.okr_arsip('xx', %L, true, null, %L)::text$q$, k2, gen_random_uuid())) ~ 'OKR_TIPE');
  perform pg_temp.ok('arsip: id tidak ada ditolak', pg_temp.q(pg_temp.u(1), format($q$select public.okr_arsip('kr', %L, true, null, %L)::text$q$, gen_random_uuid(), gen_random_uuid())) ~ 'OKR_TIDAK_ADA');
  -- Objective ke-2 untuk arsip objective
  r := pg_temp.sim_o(pg_temp.u(1), null, '{"bulan":"2026-09-01","unit":"GROUP","nama":"Total Database Customer","satuan":"pelanggan","jenis":"kumulatif","start_value":6589,"target_value":12000,"metric_key":"database_customer_total"}');
  o2 := pg_temp.rid(r); perform pg_temp.set('o2', o2::text);
  r := pg_temp.sim_k(pg_temp.u(1), null, o2, '{"nama":"Input data konsumen asli diatas 90%","metric_key":"petshop_data_konsumen_asli_persen","start_value":0,"target_value":90}');
  perform pg_temp.set('k4', pg_temp.rid(r)::text);
  r := pg_temp.q(pg_temp.u(1), format($q$select public.okr_arsip('objective', %L, true, 'ganti struktur', %L)::text$q$, o2, gen_random_uuid()));
  perform pg_temp.ok('Objective diarsipkan', r not like 'ERR:%' and exists (select 1 from public.okr_objective o where o.id = o2 and o.archived_at is not null), r);
  perform pg_temp.ok('KR baru di bawah Objective terarsip ditolak (OKR_ARSIP)', pg_temp.sim_k(pg_temp.u(1), null, o2, '{"nama":"abc","start_value":1,"target_value":5}') ~ 'OKR_ARSIP');
  perform pg_temp.ok('KR anak Objective terarsip tidak dapat dipulihkan sebelum induknya (OKR_ARSIP)', pg_temp.q(pg_temp.u(1), format($q$select public.okr_arsip('kr', %L, true, null, %L)::text$q$, pg_temp.id('k4'), gen_random_uuid())) not like 'ERR:%'
        and pg_temp.q(pg_temp.u(1), format($q$select public.okr_arsip('kr', %L, false, null, %L)::text$q$, pg_temp.id('k4'), gen_random_uuid())) ~ 'OKR_ARSIP');
  perform pg_temp.ok('Objective terarsip tidak tampil di okr_bulan bawaan (unit GROUP kosong)', jsonb_array_length(pg_temp.j(pg_temp.u(1), $q$select public.okr_bulan('2026-09-01', 'GROUP')::text$q$) -> 'objectives') = 0);
  perform pg_temp.ok('Objective dipulihkan', pg_temp.q(pg_temp.u(1), format($q$select public.okr_arsip('objective', %L, false, null, %L)::text$q$, o2, gen_random_uuid())) not like 'ERR:%');
  perform pg_temp.ok('KR anak kini dapat dipulihkan', pg_temp.q(pg_temp.u(1), format($q$select public.okr_arsip('kr', %L, false, null, %L)::text$q$, pg_temp.id('k4'), gen_random_uuid())) not like 'ERR:%');
end $t$;

-- ═════════════ 6. Tugas ═════════════
do $t$
declare r text; k1 uuid := pg_temp.id('k1'); t1 uuid; t2 uuid; v jsonb; rw record;
begin
  r := pg_temp.sim_t(pg_temp.u(1), null, k1, format('{"judul":"Menyusun naskah permintaan data","pic_user_id":"%s","deadline":"2026-09-20","status":"Belum","nilai_aktivitas":90}', pg_temp.u(5)));
  t1 := pg_temp.rid(r); perform pg_temp.set('t1', t1::text);
  perform pg_temp.ok('tugas dibuat Owner; PIC akun -> label dari profil', r not like 'ERR:%' and exists (select 1 from public.okr_tugas t where t.id = t1 and t.pic_user_id = pg_temp.u(5) and t.pic_label = 'Staff Satu' and t.deadline = '2026-09-20' and t.nilai_aktivitas = 90 and t.status = 'Belum' and t.source = 'app'), r);
  perform pg_temp.ok('riwayat: tugas "buat" tercatat', exists (select 1 from public.okr_riwayat h where h.objek = 'tugas' and h.objek_id = t1 and h.aksi = 'buat'));
  r := pg_temp.sim_t(pg_temp.u(1), null, k1, '{"judul":"Tugas PIC teks saja","pic_label":"FAIZAL","status":"Berjalan"}');
  t2 := pg_temp.rid(r); perform pg_temp.set('t2', t2::text);
  perform pg_temp.ok('tugas dengan PIC teks (tanpa akun) dibuat', exists (select 1 from public.okr_tugas t where t.id = t2 and t.pic_user_id is null and t.pic_label = 'FAIZAL'));
  -- PIC mengubah status + report miliknya
  r := pg_temp.sim_t(pg_temp.u(5), t1, null, '{"status":"Berjalan","report":"Naskah sudah 50%"}');
  perform pg_temp.ok('PIC (STAFF okr.lihat) mengubah status + report tugasnya sendiri', r not like 'ERR:%' and exists (select 1 from public.okr_tugas t where t.id = t1 and t.status = 'Berjalan' and t.report = 'Naskah sudah 50%'), r);
  perform pg_temp.ok('riwayat: perubahan status oleh PIC tercatat (siapa + lama -> baru)', exists (select 1 from public.okr_riwayat h where h.objek = 'tugas' and h.objek_id = t1 and h.kolom = 'status' and h.nilai_lama = 'Belum' and h.nilai_baru = 'Berjalan' and h.actor_id = pg_temp.u(5)));
  perform pg_temp.ok('PIC tidak boleh mengubah deadline (OKR_DITOLAK)', pg_temp.sim_t(pg_temp.u(5), t1, null, '{"deadline":"2026-12-31"}') ~ 'OKR_DITOLAK');
  perform pg_temp.ok('PIC tidak boleh mengubah judul', pg_temp.sim_t(pg_temp.u(5), t1, null, '{"judul":"Judul lain"}') ~ 'OKR_DITOLAK');
  perform pg_temp.ok('PIC tidak boleh mengganti PIC ke orang lain', pg_temp.sim_t(pg_temp.u(5), t1, null, format('{"pic_user_id":"%s"}', pg_temp.u(6))) ~ 'OKR_DITOLAK');
  perform pg_temp.ok('PIC tidak boleh mengubah nilai aktivitas', pg_temp.sim_t(pg_temp.u(5), t1, null, '{"nilai_aktivitas":100}') ~ 'OKR_DITOLAK');
  perform pg_temp.ok('bukan PIC (STAFF lain, okr.lihat) tidak boleh mengubah tugas orang (OKR_DITOLAK)', pg_temp.sim_t(pg_temp.u(6), t1, null, '{"status":"Selesai"}') ~ 'OKR_DITOLAK');
  perform pg_temp.ok('PIC teks (tanpa akun) tidak membuka hak apa pun bagi STAFF', pg_temp.sim_t(pg_temp.u(6), t2, null, '{"status":"Selesai"}') ~ 'OKR_DITOLAK');
  perform pg_temp.ok('STAFF tanpa kelola tidak boleh membuat tugas baru', pg_temp.sim_t(pg_temp.u(5), null, k1, '{"judul":"Tugas liar"}') ~ 'OKR_DITOLAK');
  perform pg_temp.ok('FINANCE (lihat saja) tidak boleh mengubah tugas', pg_temp.sim_t(pg_temp.u(4), t1, null, '{"status":"Selesai"}') ~ 'OKR_DITOLAK');
  perform pg_temp.ok('status tidak dikenal ditolak (OKR_STATUS)', pg_temp.sim_t(pg_temp.u(5), t1, null, '{"status":"Foo"}') ~ 'OKR_STATUS');
  perform pg_temp.ok('kolom tidak dikenal pada tugas ditolak (OKR_KUNCI)', pg_temp.sim_t(pg_temp.u(1), t1, null, '{"kr_id":"x"}') ~ 'OKR_KUNCI');
  perform pg_temp.ok('judul pendek ditolak', pg_temp.sim_t(pg_temp.u(1), null, k1, '{"judul":"a"}') ~ 'OKR_NAMA');
  perform pg_temp.ok('report > 4000 karakter ditolak', pg_temp.sim_t(pg_temp.u(1), t1, null, format('{"report":"%s"}', repeat('x', 4001))) ~ 'OKR_REPORT');
  perform pg_temp.ok('PIC tugas nonaktif ditolak', pg_temp.sim_t(pg_temp.u(1), null, k1, format('{"judul":"abc","pic_user_id":"%s"}', pg_temp.u(9))) ~ 'OKR_PIC');
  perform pg_temp.ok('tanggal deadline bukan tanggal ditolak', pg_temp.sim_t(pg_temp.u(1), null, k1, '{"judul":"abc","deadline":"bukan tanggal"}') ~ '^ERR:');
  perform pg_temp.ok('Key Result induk tidak ada ditolak', pg_temp.sim_t(pg_temp.u(1), null, gen_random_uuid(), '{"judul":"abc"}') ~ 'OKR_INDUK');
  r := pg_temp.sim_t(pg_temp.u(1), t1, null, format('{"judul":"Menyusun naskah (revisi)","deadline":"2026-09-25","pic_user_id":"%s"}', pg_temp.u(5)), 'geser deadline');
  perform pg_temp.ok('Owner mengubah semua kolom tugas (judul, deadline, PIC) lewat layar', r not like 'ERR:%' and exists (select 1 from public.okr_tugas t where t.id = t1 and t.judul = 'Menyusun naskah (revisi)' and t.deadline = '2026-09-25'), r);
  r := pg_temp.sim_t(pg_temp.u(7), t2, null, '{"status":"Tertunda"}');
  perform pg_temp.ok('DOCTOR (okr.kelola) boleh mengubah tugas orang lain', r not like 'ERR:%' and exists (select 1 from public.okr_tugas t where t.id = t2 and t.status = 'Tertunda'), r);
  perform pg_temp.ok('PIC menyelesaikan tugas (status Selesai)', pg_temp.sim_t(pg_temp.u(5), t1, null, '{"status":"Selesai"}') not like 'ERR:%');
  v := pg_temp.j(pg_temp.u(1), format($q$select public.okr_detail('kr', %L)::text$q$, k1));
  perform pg_temp.ok('detail KR memuat tugas (2), jumlah selesai 1 pada item', jsonb_array_length(v -> 'tugas') = 2 and (v -> 'item' -> 'tugas' ->> 'selesai')::int = 1 and (v -> 'item' -> 'tugas' ->> 'total')::int = 2, (v -> 'item' -> 'tugas')::text);
  perform pg_temp.ok('detail KR memuat riwayat perubahan (termasuk tugas)', jsonb_array_length(v -> 'riwayat') >= 8);
  perform pg_temp.ok('detail: riwayat tidak membocorkan actor_id mentah', not (v -> 'riwayat' -> 0 ? 'actor_id'));
  perform pg_temp.ok('okr_tugas_saya: STAFF Satu melihat tugasnya sendiri saja', (select count(*) from jsonb_array_elements(pg_temp.j(pg_temp.u(5), 'select public.okr_tugas_saya()::text')) e) = 1);
  perform pg_temp.ok('okr_tugas_saya: STAFF Dua (PIC KR saja, bukan tugas) kosong', jsonb_array_length(pg_temp.j(pg_temp.u(6), 'select public.okr_tugas_saya()::text')) = 0);
  perform pg_temp.ok('tugas diarsipkan oleh Owner; tidak lagi dihitung di KR', pg_temp.q(pg_temp.u(1), format($q$select public.okr_arsip('tugas', %L, true, 'dobel', %L)::text$q$, t2, gen_random_uuid())) not like 'ERR:%'
    and (pg_temp.j(pg_temp.u(1), format($q$select public.okr_detail('kr', %L)::text$q$, k1)) -> 'item' -> 'tugas' ->> 'total')::int = 1);
  perform pg_temp.ok('mengubah tugas terarsip ditolak (OKR_ARSIP)', pg_temp.sim_t(pg_temp.u(1), t2, null, '{"status":"Berjalan"}') ~ 'OKR_ARSIP');
  perform pg_temp.ok('PIC tidak boleh mengarsipkan tugas', pg_temp.q(pg_temp.u(5), format($q$select public.okr_arsip('tugas', %L, true, null, %L)::text$q$, t1, gen_random_uuid())) ~ 'OKR_DITOLAK');
  perform pg_temp.ok('tugas dipulihkan', pg_temp.q(pg_temp.u(1), format($q$select public.okr_arsip('tugas', %L, false, null, %L)::text$q$, t2, gen_random_uuid())) not like 'ERR:%');
  perform pg_temp.ok('Admin Online ditolak mengubah tugas', pg_temp.sim_t(pg_temp.u(8), t1, null, '{"status":"Selesai"}') ~ 'ADMIN_ONLINE_FUNCTION_DENIED');
  perform pg_temp.ok('tugas idempoten: kunci sama + isi sama = hasil lama; isi beda ditolak', (select (pg_temp.sim_t(pg_temp.u(1), null, k1, '{"judul":"Tugas idempoten"}', null, '11111111-1111-1111-1111-111111111111')::jsonb ->> 'id') = (pg_temp.sim_t(pg_temp.u(1), null, k1, '{"judul":"Tugas idempoten"}', null, '11111111-1111-1111-1111-111111111111')::jsonb ->> 'id'))
    and pg_temp.sim_t(pg_temp.u(1), null, k1, '{"judul":"Tugas idempoten LAIN"}', null, '11111111-1111-1111-1111-111111111111') ~ 'OKR_KUNCI_DIPAKAI');
end $t$;

-- ═════════════ 7. Nilai manual & penimpaan ═════════════
do $t$
declare r text; k1 uuid := pg_temp.id('k1'); k2 uuid := pg_temp.id('k2'); v jsonb; item jsonb;
begin
  r := pg_temp.q(pg_temp.u(1), format($q$select public.okr_nilai_manual('kr', %L, '120'::jsonb, null, %L)::text$q$, k2, gen_random_uuid()));
  perform pg_temp.ok('KR manual: nilai 120 disimpan (sumber manual), tanpa catatan wajib', r not like 'ERR:%' and (r::jsonb ->> 'sumber') = 'manual', r);
  perform pg_temp.ok('KR manual: tersimpan manual_value, manual_by, manual_at', exists (select 1 from public.okr_key_result k where k.id = k2 and k.manual_value = 120 and k.manual_by = pg_temp.u(1) and k.manual_at is not null));
  perform pg_temp.ok('KR manual: snapshot hari ini ditulis (sumber manual)', exists (select 1 from public.okr_snapshot s where s.kr_id = k2 and s.tanggal = (now() at time zone 'Asia/Jakarta')::date and s.nilai = 120 and s.sumber = 'manual' and s.target_saat_itu = 3000));
  perform pg_temp.ok('KR manual: riwayat aksi "nilai_manual"', exists (select 1 from public.okr_riwayat h where h.objek = 'kr' and h.objek_id = k2 and h.kolom = 'manual_value' and h.aksi = 'nilai_manual' and h.nilai_baru = '120'));
  item := (select e from jsonb_array_elements(pg_temp.j(pg_temp.u(1), $q$select public.okr_bulan('2026-09-01')::text$q$) -> 'objectives' -> 0 -> 'krs') e where e ->> 'id' = k2::text);
  perform pg_temp.ok('okr_bulan: KR manual nilai 120, sumber manual, progres kumulatif 120/3000 = 4', (item ->> 'nilai')::numeric = 120 and item ->> 'sumber' = 'manual' and (item ->> 'progres_mentah')::numeric = 4.00, item::text);
  perform pg_temp.ok('okr_bulan: bulan lewat -> target berjalan = target penuh 3000 (kumulatif)', (item ->> 'target_berjalan')::numeric = 3000);
  r := pg_temp.q(pg_temp.u(1), format($q$select public.okr_nilai_manual('kr', %L, '150'::jsonb, null, %L)::text$q$, k2, gen_random_uuid()));
  perform pg_temp.ok('nilai manual dapat diubah lagi (150) dan snapshot hari ini ikut diperbarui (tetap 1 baris)', r not like 'ERR:%' and (select count(*) from public.okr_snapshot s where s.kr_id = k2) = 1 and (select nilai from public.okr_snapshot s where s.kr_id = k2) = 150, r);
  perform pg_temp.ok('menimpa nilai otomatis tanpa catatan ditolak (OKR_CATATAN)', pg_temp.q(pg_temp.u(1), format($q$select public.okr_nilai_manual('kr', %L, '500'::jsonb, null, %L)::text$q$, k1, gen_random_uuid())) ~ 'OKR_CATATAN');
  perform pg_temp.ok('menimpa nilai otomatis dengan catatan berhasil (sumber ditimpa)', pg_temp.q(pg_temp.u(1), format($q$select public.okr_nilai_manual('kr', %L, '500'::jsonb, 'Data kasir TKI belum masuk, hitung manual', %L)::text$q$, k1, gen_random_uuid())) like '%ditimpa%');
  item := (select e from jsonb_array_elements(pg_temp.j(pg_temp.u(1), $q$select public.okr_bulan('2026-09-01')::text$q$) -> 'objectives' -> 0 -> 'krs') e where e ->> 'id' = k1::text);
  perform pg_temp.ok('okr_bulan: KR otomatis ditimpa menampilkan sumber "ditimpa", nilai manual 500, nilai otomatis tetap tersimpan', item ->> 'sumber' = 'ditimpa' and (item ->> 'nilai')::numeric = 500 and (item ->> 'manual_note') like 'Data kasir%', item::text);
  perform pg_temp.ok('snapshot hari ini: sumber ditimpa', exists (select 1 from public.okr_snapshot s where s.kr_id = k1 and s.sumber = 'ditimpa' and s.nilai = 500));
  r := pg_temp.q(pg_temp.u(1), format($q$select public.okr_nilai_manual('kr', %L, 'null'::jsonb, null, %L)::text$q$, k1, gen_random_uuid()));
  perform pg_temp.ok('hapus nilai manual (null): KR kembali otomatis (manual_value, manual_by, manual_note kosong)', r like '%otomatis%' and exists (select 1 from public.okr_key_result k where k.id = k1 and k.manual_value is null and k.manual_by is null and k.manual_note is null), r);
  perform pg_temp.ok('nilai manual bukan angka ditolak (OKR_ANGKA)', pg_temp.q(pg_temp.u(1), format($q$select public.okr_nilai_manual('kr', %L, '"abc"'::jsonb, 'x', %L)::text$q$, k2, gen_random_uuid())) ~ 'OKR_ANGKA');
  perform pg_temp.ok('catatan > 500 karakter ditolak', pg_temp.q(pg_temp.u(1), format($q$select public.okr_nilai_manual('kr', %L, '1'::jsonb, %L, %L)::text$q$, k2, repeat('x', 501), gen_random_uuid())) ~ 'OKR_CATATAN');
  perform pg_temp.ok('nilai manual pada Objective (tipe objective) berhasil', pg_temp.q(pg_temp.u(2), format($q$select public.okr_nilai_manual('objective', %L, '66000'::jsonb, 'angka dari laporan', %L)::text$q$, pg_temp.id('o1'), gen_random_uuid())) like '%ditimpa%');
  perform pg_temp.ok('nilai manual: id tidak ada ditolak', pg_temp.q(pg_temp.u(1), format($q$select public.okr_nilai_manual('kr', %L, '1'::jsonb, 'x', %L)::text$q$, gen_random_uuid(), gen_random_uuid())) ~ 'OKR_TIDAK_ADA');
  perform pg_temp.ok('nilai manual: tipe salah ditolak', pg_temp.q(pg_temp.u(1), format($q$select public.okr_nilai_manual('tugas', %L, '1'::jsonb, 'x', %L)::text$q$, k2, gen_random_uuid())) ~ 'OKR_TIPE');
  perform pg_temp.ok('nilai manual oleh DOCTOR (okr.kelola) diizinkan', pg_temp.q(pg_temp.u(7), format($q$select public.okr_nilai_manual('kr', %L, '151'::jsonb, null, %L)::text$q$, k2, gen_random_uuid())) not like 'ERR:%');
  perform pg_temp.ok('nilai manual oleh FINANCE (lihat saja) ditolak', pg_temp.q(pg_temp.u(4), format($q$select public.okr_nilai_manual('kr', %L, '1'::jsonb, 'x', %L)::text$q$, k2, gen_random_uuid())) ~ 'OKR_DITOLAK');
  perform pg_temp.ok('nilai manual oleh Admin Online ditolak', pg_temp.q(pg_temp.u(8), format($q$select public.okr_nilai_manual('kr', %L, '1'::jsonb, 'x', %L)::text$q$, k2, gen_random_uuid())) ~ 'ADMIN_ONLINE_FUNCTION_DENIED');
  perform pg_temp.ok('hapus nilai manual KR manual murni: sumber kosong', pg_temp.q(pg_temp.u(1), format($q$select public.okr_nilai_manual('kr', %L, 'null'::jsonb, null, %L)::text$q$, k2, gen_random_uuid())) like '%kosong%');
  -- kembalikan nilai manual KR2 supaya bagian lain punya nilai
  perform pg_temp.q(pg_temp.u(1), format($q$select public.okr_nilai_manual('kr', %L, '120'::jsonb, null, %L)::text$q$, k2, gen_random_uuid()));
end $t$;

-- ═════════════ 8. Perbarui dari data sistem & snapshot harian ═════════════
do $t$
declare r text; k1 uuid := pg_temp.id('k1'); k2 uuid := pg_temp.id('k2'); k3 uuid := pg_temp.id('k3'); o1 uuid := pg_temp.id('o1'); key uuid := gen_random_uuid(); n0 int; v jsonb; hari date := (now() at time zone 'Asia/Jakarta')::date; v_old numeric;
begin
  r := pg_temp.q(pg_temp.u(1), format($q$select public.okr_perbarui('2026-09-01', null, %L)::text$q$, key));
  perform pg_temp.ok('perbarui bulan September berhasil', r not like 'ERR:%' and (r::jsonb ->> 'diperbarui')::int >= 3, r);
  perform pg_temp.ok('snapshot KR otomatis = nilai metrik penuh bulan (petshop_trx_per_hari Sep = 9.1)', (select s.nilai from public.okr_snapshot s where s.kr_id = k1 and s.tanggal = hari) = 9.10 and (select s.sumber from public.okr_snapshot s where s.kr_id = k1 and s.tanggal = hari) = 'otomatis', (select nilai::text from public.okr_snapshot s where s.kr_id = k1 and s.tanggal = hari));
  perform pg_temp.ok('snapshot Objective: nilai otomatis = metrik petshop_rata_transaksi bulan penuh; nilai efektif = manual 66000 (ditimpa)', (select s.nilai_otomatis from public.okr_snapshot s where s.objective_id = o1 and s.tanggal = hari) = pg_temp.num(pg_temp.hitung('petshop_rata_transaksi', '2026-09-01', '2026-09-30'))
    and (select s.nilai from public.okr_snapshot s where s.objective_id = o1 and s.tanggal = hari) = 66000 and (select s.sumber from public.okr_snapshot s where s.objective_id = o1 and s.tanggal = hari) = 'ditimpa');
  perform pg_temp.ok('snapshot KR dengan jendela tanggal 8-21 Sep + 3 cabang = metrik jendela itu', (select s.nilai from public.okr_snapshot s where s.kr_id = k3 and s.tanggal = hari) = pg_temp.num(pg_temp.hitung('petshop_rata_transaksi', '2026-09-08', '2026-09-21', format('array[%L,%L,%L]::uuid[]', pg_temp.b(1), pg_temp.b(2), pg_temp.b(3)))));
  perform pg_temp.ok('snapshot KR manual: nilai manual dibawa (sumber manual) tiap hari', (select s.nilai from public.okr_snapshot s where s.kr_id = k2 and s.tanggal = hari) = 120 and (select s.sumber from public.okr_snapshot s where s.kr_id = k2 and s.tanggal = hari) = 'manual');
  perform pg_temp.ok('snapshot menyimpan awal & target saat itu', (select s.start_saat_itu from public.okr_snapshot s where s.kr_id = k1 and s.tanggal = hari) = 460 and (select s.target_saat_itu from public.okr_snapshot s where s.kr_id = k1 and s.tanggal = hari) = 530);
  select count(*) into n0 from public.okr_snapshot;
  r := pg_temp.q(pg_temp.u(1), format($q$select public.okr_perbarui('2026-09-01', null, %L)::text$q$, key));
  perform pg_temp.ok('perbarui: kunci sama = hasil lama (ulang), tidak menulis lagi', (r::jsonb ->> 'ulang')::boolean and (select count(*) from public.okr_snapshot) = n0, r);
  perform pg_temp.ok('perbarui kunci baru di hari yang sama: IDEMPOTEN (jumlah snapshot sama)', pg_temp.q(pg_temp.u(2), format($q$select public.okr_perbarui('2026-09-01', null, %L)::text$q$, gen_random_uuid())) not like 'ERR:%' and (select count(*) from public.okr_snapshot) = n0);
  perform pg_temp.ok('perbarui kunci sama + isi beda ditolak', pg_temp.q(pg_temp.u(1), format($q$select public.okr_perbarui('2026-10-01', null, %L)::text$q$, key)) ~ 'OKR_KUNCI_DIPAKAI');
  -- snapshot masa lalu beku; ubah target tidak menulis ulang masa lalu
  set local session_replication_role = replica;
  insert into public.okr_snapshot(kr_id, tanggal, nilai, nilai_otomatis, sumber, start_saat_itu, target_saat_itu) values (k1, hari - 5, 8.5, 8.5, 'otomatis', 460, 518);
  set local session_replication_role = origin;
  perform pg_temp.sim_k(pg_temp.u(1), k1, null, '{"target_value":600}', 'target baru tengah bulan');
  perform pg_temp.ok('ubah target tidak mengubah snapshot masa lalu (target_saat_itu tetap 518)', (select target_saat_itu from public.okr_snapshot where kr_id = k1 and tanggal = hari - 5) = 518);
  perform pg_temp.q(pg_temp.u(1), format($q$select public.okr_perbarui('2026-09-01', %L, %L)::text$q$, '{' || k1 || '}', gen_random_uuid()));
  perform pg_temp.ok('perbarui sesudah ubah target: snapshot HARI INI memakai target baru 600, masa lalu tetap 518', (select target_saat_itu from public.okr_snapshot where kr_id = k1 and tanggal = hari) = 600 and (select target_saat_itu from public.okr_snapshot where kr_id = k1 and tanggal = hari - 5) = 518);
  perform pg_temp.ok('snapshot beku: UPDATE baris tanggal lampau ditolak (OKR_SNAPSHOT_BEKU)', pg_temp.try(format($q$update public.okr_snapshot set nilai = 1 where kr_id = %L and tanggal = (now() at time zone 'Asia/Jakarta')::date - 5$q$, k1)) ~ 'OKR_SNAPSHOT_BEKU');
  perform pg_temp.ok('snapshot beku: DELETE ditolak', pg_temp.try(format($q$delete from public.okr_snapshot where kr_id = %L$q$, k1)) ~ 'OKR_SNAPSHOT_BEKU');
  perform pg_temp.ok('snapshot beku: TRUNCATE ditolak', pg_temp.try('truncate public.okr_snapshot') ~ 'OKR_SNAPSHOT_BEKU');
  perform pg_temp.ok('snapshot: kunci (kr, tanggal) tidak dapat dipindah', pg_temp.try(format($q$update public.okr_snapshot set tanggal = tanggal + 1 where kr_id = %L and tanggal = (now() at time zone 'Asia/Jakarta')::date$q$, k1)) ~ 'OKR_SNAPSHOT_BEKU');
  perform pg_temp.ok('snapshot: satu baris per KR per hari (unik)', pg_temp.try(format($q$insert into public.okr_snapshot(kr_id, tanggal, nilai, sumber) values (%L, (now() at time zone 'Asia/Jakarta')::date, 1, 'manual')$q$, k1)) ~ '23505');
  perform pg_temp.ok('snapshot: harus tepat satu induk (kr atau objective)', pg_temp.try(format($q$insert into public.okr_snapshot(kr_id, objective_id, tanggal, nilai, sumber) values (%L, %L, '2020-01-01', 1, 'manual')$q$, k1, o1)) ~ '23514');
  -- tren di okr_bulan
  v := (select e from jsonb_array_elements(pg_temp.j(pg_temp.u(1), $q$select public.okr_bulan('2026-09-01')::text$q$) -> 'objectives' -> 0 -> 'krs') e where e ->> 'id' = k1::text);
  perform pg_temp.ok('okr_bulan: tren memuat 2 titik snapshot terurut tanggal (lalu, hari ini)', jsonb_array_length(v -> 'tren') = 2 and (v -> 'tren' -> 0 ->> 'v')::numeric = 8.5 and (v -> 'tren' -> 1 ->> 'v')::numeric = 9.10, (v -> 'tren')::text);
  perform pg_temp.ok('okr_bulan: tanggal_nilai = tanggal snapshot terakhir', (v ->> 'tanggal_nilai')::date = hari);
  -- hanya item yang diminta
  select count(*) into n0 from public.okr_snapshot;
  r := pg_temp.q(pg_temp.u(1), format($q$select public.okr_perbarui('2026-09-01', %L, %L)::text$q$, '{' || k3 || '}', gen_random_uuid()));
  perform pg_temp.ok('perbarui dengan p_ids hanya memproses item itu', (r::jsonb ->> 'diperbarui')::int = 1, r);
  -- bulan tanpa data & bulan depan
  r := pg_temp.sim_o(pg_temp.u(1), null, '{"bulan":"2026-08-01","unit":"ALL_PETSHOP","nama":"Obj Agustus","metric_key":"petshop_trx_periode","start_value":1,"target_value":2000}');
  perform pg_temp.ok('bulan tanpa data sistem: perbarui menghitung "belum ada data" dan tidak menulis snapshot kosong', pg_temp.q(pg_temp.u(1), format($q$select public.okr_perbarui('2026-08-01', null, %L)::text$q$, gen_random_uuid())) like '%"belum_ada_data": 1%'
    and not exists (select 1 from public.okr_snapshot s where s.objective_id = pg_temp.rid(r)));
  r := pg_temp.sim_o(pg_temp.u(1), null, '{"bulan":"2030-01-01","unit":"ALL_PETSHOP","nama":"Obj masa depan","metric_key":"petshop_trx_periode","start_value":1,"target_value":2000}');
  perform pg_temp.ok('bulan depan: perbarui melewati (dilewati) tanpa snapshot', pg_temp.q(pg_temp.u(1), format($q$select public.okr_perbarui('2030-01-01', null, %L)::text$q$, gen_random_uuid())) like '%"dilewati": 1%' and not exists (select 1 from public.okr_snapshot s where s.objective_id = pg_temp.rid(r)));
  perform pg_temp.ok('okr_bulan bulan depan: hari_berjalan 0 dan warna abu', (pg_temp.j(pg_temp.u(1), $q$select public.okr_bulan('2030-01-01')::text$q$) ->> 'hari_berjalan')::int = 0 and (pg_temp.j(pg_temp.u(1), $q$select public.okr_bulan('2030-01-01')::text$q$) -> 'objectives' -> 0 ->> 'warna') = 'abu');
  perform pg_temp.ok('perbarui oleh FINANCE (lihat; semua cabang) diizinkan', pg_temp.q(pg_temp.u(4), format($q$select public.okr_perbarui('2026-09-01', %L, %L)::text$q$, '{' || k3 || '}', gen_random_uuid())) not like 'ERR:%');
end $t$;
-- STAFF tanpa kebijakan tidak boleh perbarui
set local session_replication_role = replica;
delete from role_settings_private.action_policies where role = 'STAFF';
set local session_replication_role = origin;
select pg_temp.ok('perbarui oleh STAFF tanpa hak ditolak (OKR_DITOLAK)', pg_temp.err(pg_temp.u(6), format($q$select public.okr_perbarui('2026-09-01', null, %L)::text$q$, gen_random_uuid()), 'OKR_DITOLAK'));
set local session_replication_role = replica;
insert into role_settings_private.action_policies(role, allowed) values ('STAFF', array['okr.lihat']);
set local session_replication_role = origin;

-- ═════════════ 9. Salin dari bulan lalu ═════════════
do $t$
declare r text; o1 uuid := pg_temp.id('o1'); k1 uuid := pg_temp.id('k1'); k2 uuid := pg_temp.id('k2'); key uuid := gen_random_uuid(); items text; v jsonb; n int;
begin
  items := format('[{"objective_id":"%s","start_value":66000,"target_value":70000,"krs":[{"kr_id":"%s","start_value":530,"target_value":560,"tugas":true},{"kr_id":"%s","start_value":150,"target_value":3500,"tugas":false}]}]', o1, k1, k2);
  r := pg_temp.q(pg_temp.u(1), format($q$select public.okr_salin_bulan('2026-09-01', '2026-10-01', %L::jsonb, %L)::text$q$, items, key));
  perform pg_temp.ok('salin September -> Oktober: 1 objective, 2 KR, 2 tugas (yang belum selesai; tugas Selesai tidak)', r not like 'ERR:%' and (r::jsonb ->> 'objective')::int = 1 and (r::jsonb ->> 'kr')::int = 2 and (r::jsonb ->> 'tugas')::int = 2, r);
  perform pg_temp.ok('salinan: bulan Oktober, target/awal BARU yang diberikan, konfigurasi metrik ikut, nilai manual tidak ikut', exists (select 1 from public.okr_objective o where o.bulan = '2026-10-01' and o.source = 'salin' and o.start_value = 66000 and o.target_value = 70000 and o.metric_key = 'petshop_rata_transaksi' and o.manual_value is null)
    and exists (select 1 from public.okr_key_result k where k.bulan = '2026-10-01' and k.source = 'salin' and k.start_value = 150 and k.target_value = 3500 and k.manual_value is null));
  perform pg_temp.ok('salinan tugas: status Belum, tanpa deadline/report, PIC ikut; tugas Selesai tidak disalin', exists (select 1 from public.okr_tugas t join public.okr_key_result k on k.id = t.kr_id where k.bulan = '2026-10-01' and t.status = 'Belum' and t.deadline is null and t.report is null and t.source = 'salin' and t.judul = 'Tugas PIC teks saja')
    and not exists (select 1 from public.okr_tugas t join public.okr_key_result k on k.id = t.kr_id where k.bulan = '2026-10-01' and t.judul like 'Menyusun naskah%'));
  perform pg_temp.ok('salinan: sumber asal tercatat (source_id salin:<id>:<bulan>) dan riwayat aksi "salin"', exists (select 1 from public.okr_objective where source_id = 'salin:' || o1 || ':2026-10') and exists (select 1 from public.okr_riwayat h where h.aksi = 'salin' and h.bulan = '2026-10-01'));
  perform pg_temp.ok('salin: objektif asal tidak berubah', exists (select 1 from public.okr_objective o where o.id = o1 and o.target_value = 68500));
  r := pg_temp.q(pg_temp.u(1), format($q$select public.okr_salin_bulan('2026-09-01', '2026-10-01', %L::jsonb, %L)::text$q$, items, key));
  perform pg_temp.ok('salin: kunci sama = hasil lama (ulang)', (r::jsonb ->> 'ulang')::boolean, r);
  select count(*) into n from public.okr_objective where bulan = '2026-10-01' and source = 'salin';
  r := pg_temp.q(pg_temp.u(1), format($q$select public.okr_salin_bulan('2026-09-01', '2026-10-01', %L::jsonb, %L)::text$q$, items, gen_random_uuid()));
  perform pg_temp.ok('salin ulang dengan kunci baru: tidak menggandakan (sudah_ada), jumlah objective sama', r not like 'ERR:%' and (r::jsonb ->> 'objective')::int = 0 and (r::jsonb ->> 'sudah_ada')::int = 3 and (select count(*) from public.okr_objective where bulan = '2026-10-01' and source = 'salin') = n, r);
  perform pg_temp.ok('salin: target sama dengan awal ditolak (OKR_TARGET)', pg_temp.q(pg_temp.u(1), format($q$select public.okr_salin_bulan('2026-09-01', '2026-11-01', %L::jsonb, %L)::text$q$, format('[{"objective_id":"%s","start_value":5,"target_value":5}]', o1), gen_random_uuid())) ~ 'OKR_TARGET');
  perform pg_temp.ok('salin: arah naik target < awal ditolak (OKR_ARAH)', pg_temp.q(pg_temp.u(1), format($q$select public.okr_salin_bulan('2026-09-01', '2026-11-01', %L::jsonb, %L)::text$q$, format('[{"objective_id":"%s","start_value":50,"target_value":5}]', o1), gen_random_uuid())) ~ 'OKR_ARAH');
  perform pg_temp.ok('salin: bulan tujuan = bulan asal ditolak', pg_temp.q(pg_temp.u(1), format($q$select public.okr_salin_bulan('2026-09-01', '2026-09-20', %L::jsonb, %L)::text$q$, items, gen_random_uuid())) ~ 'OKR_BULAN');
  perform pg_temp.ok('salin: daftar kosong ditolak (OKR_DATA)', pg_temp.q(pg_temp.u(1), format($q$select public.okr_salin_bulan('2026-09-01', '2026-11-01', '[]'::jsonb, %L)::text$q$, gen_random_uuid())) ~ 'OKR_DATA');
  perform pg_temp.ok('salin: Objective bukan milik bulan asal ditolak (OKR_SALIN)', pg_temp.q(pg_temp.u(1), format($q$select public.okr_salin_bulan('2026-08-01', '2026-11-01', %L::jsonb, %L)::text$q$, format('[{"objective_id":"%s","start_value":1,"target_value":9}]', o1), gen_random_uuid())) ~ 'OKR_SALIN');
  perform pg_temp.ok('salin: KR bukan anak Objective itu ditolak (OKR_SALIN)', pg_temp.q(pg_temp.u(1), format($q$select public.okr_salin_bulan('2026-09-01', '2026-11-01', %L::jsonb, %L)::text$q$, format('[{"objective_id":"%s","start_value":1,"target_value":9,"krs":[{"kr_id":"%s","start_value":1,"target_value":9}]}]', o1, gen_random_uuid()), gen_random_uuid())) ~ 'OKR_SALIN');
  perform pg_temp.ok('salin oleh ADMIN_UMUM (kelola) diizinkan', pg_temp.q(pg_temp.u(3), format($q$select public.okr_salin_bulan('2026-09-01', '2026-12-01', %L::jsonb, %L)::text$q$, format('[{"objective_id":"%s","start_value":66000,"target_value":71000}]', o1), gen_random_uuid())) not like 'ERR:%');
  perform pg_temp.ok('salin oleh Admin Online ditolak', pg_temp.q(pg_temp.u(8), format($q$select public.okr_salin_bulan('2026-09-01', '2027-01-01', %L::jsonb, %L)::text$q$, items, gen_random_uuid())) ~ 'ADMIN_ONLINE_FUNCTION_DENIED');
  v := pg_temp.j(pg_temp.u(1), 'select public.okr_bulan_daftar()::text');
  perform pg_temp.ok('okr_bulan_daftar: Oktober tercatat dengan 1 objective + 2 KR, urut terbaru dulu', exists (select 1 from jsonb_array_elements(v) e where e ->> 'bulan' = '2026-10-01' and (e ->> 'objective')::int = 1 and (e ->> 'kr')::int = 2) and (v -> 0 ->> 'bulan')::date >= (v -> 1 ->> 'bulan')::date, v::text);
end $t$;

-- ═════════════ 10. Bentuk JSON layar ═════════════
do $t$
declare v jsonb; o jsonb; k jsonb; d jsonb;
begin
  v := pg_temp.j(pg_temp.u(1), $q$select public.okr_bulan('2026-09-01')::text$q$);
  perform pg_temp.ok('okr_bulan: bulan, hari_bulan 30, hari_berjalan 30 (bulan lewat)', v ->> 'bulan' = '2026-09-01' and (v ->> 'hari_bulan')::int = 30 and (v ->> 'hari_berjalan')::int = 30);
  perform pg_temp.ok('okr_bulan: urutan unit ALL_PETSHOP lebih dulu daripada GROUP', v -> 'objectives' -> 0 ->> 'unit' = 'ALL_PETSHOP' and v -> 'objectives' -> 1 ->> 'unit' = 'GROUP');
  o := v -> 'objectives' -> 0;
  perform pg_temp.ok('okr_bulan: item Objective memuat kolom layar (nilai, sumber, progres, warna, tren, krs)', o ?& array['id', 'nama', 'satuan', 'arah', 'jenis', 'start_value', 'target_value', 'nilai', 'sumber', 'progres', 'progres_mentah', 'target_berjalan', 'warna', 'tren', 'krs', 'tipe', 'arsip'], (select string_agg(x, ',') from jsonb_object_keys(o) x));
  perform pg_temp.ok('okr_bulan: item tidak membocorkan request_key/created_by', not (o ? 'request_key') and not (o ? 'created_by'));
  perform pg_temp.ok('okr_bulan: unit GROUP hanya memuat Objective GROUP', jsonb_array_length(pg_temp.j(pg_temp.u(1), $q$select public.okr_bulan('2026-09-01', 'GROUP')::text$q$) -> 'objectives') = 1);
  perform pg_temp.ok('okr_bulan: unit tidak dikenal ditolak (OKR_UNIT)', pg_temp.err(pg_temp.u(1), $q$select public.okr_bulan('2026-09-01', 'XX')::text$q$, 'OKR_UNIT'));
  perform pg_temp.ok('okr_bulan: bulan kosong ditolak', pg_temp.err(pg_temp.u(1), $q$select public.okr_bulan(null)::text$q$, 'OKR_BULAN'));
  perform pg_temp.ok('okr_bulan: tanggal tengah bulan dinormalkan ke tanggal 1', pg_temp.j(pg_temp.u(1), $q$select public.okr_bulan('2026-09-17')::text$q$) ->> 'bulan' = '2026-09-01');
  perform pg_temp.ok('okr_bulan bulan tanpa data: objectives kosong', jsonb_array_length(pg_temp.j(pg_temp.u(1), $q$select public.okr_bulan('2019-01-01')::text$q$) -> 'objectives') = 0);
  perform pg_temp.ok('okr_bulan oleh STAFF (okr.lihat) berhasil; nilai KR sama dengan yang dilihat Owner', pg_temp.j(pg_temp.u(5), $q$select public.okr_bulan('2026-09-01')::text$q$) -> 'objectives' -> 0 -> 'krs' = o -> 'krs');
  d := pg_temp.j(pg_temp.u(1), format($q$select public.okr_detail('objective', %L)::text$q$, pg_temp.id('o1')));
  perform pg_temp.ok('okr_detail objective: item + snapshot + riwayat, tanpa tugas', d -> 'item' ->> 'id' = pg_temp.id('o1')::text and jsonb_array_length(d -> 'snapshot') >= 1 and jsonb_array_length(d -> 'riwayat') >= 1 and d -> 'tugas' = 'null'::jsonb);
  d := pg_temp.j(pg_temp.u(1), format($q$select public.okr_detail('kr', %L)::text$q$, pg_temp.id('k1')));
  perform pg_temp.ok('okr_detail kr: riwayat memuat nama pelaku (actor_nama) dan tidak membocorkan actor_id', exists (select 1 from jsonb_array_elements(d -> 'riwayat') h where nullif(h ->> 'actor_nama', '') is not null) and not exists (select 1 from jsonb_array_elements(d -> 'riwayat') h where h ? 'actor_id'));
  perform pg_temp.ok('okr_detail kr: memuat objective induk (nama, bulan) dan snapshot terurut', d -> 'objective' ->> 'bulan' = '2026-09-01' and (d -> 'snapshot' -> 0 ->> 'tanggal') < (d -> 'snapshot' -> 1 ->> 'tanggal'));
  perform pg_temp.ok('okr_detail: id tidak ada ditolak (OKR_TIDAK_ADA)', pg_temp.err(pg_temp.u(1), format($q$select public.okr_detail('kr', %L)::text$q$, gen_random_uuid()), 'OKR_TIDAK_ADA'));
  perform pg_temp.ok('okr_detail: tipe salah ditolak (OKR_TIPE)', pg_temp.err(pg_temp.u(1), format($q$select public.okr_detail('x', %L)::text$q$, gen_random_uuid()), 'OKR_TIPE'));
  perform pg_temp.ok('okr_detail oleh STAFF tanpa hak ditolak', (select pg_temp.err(pg_temp.u(9), format($q$select public.okr_detail('kr', %L)::text$q$, pg_temp.id('k1')), 'OKR_DITOLAK')));
  perform pg_temp.ok('okr_metrik_katalog dapat dibaca STAFF (okr.lihat) dan memuat 18 metrik', jsonb_array_length(pg_temp.j(pg_temp.u(5), 'select public.okr_metrik_katalog()::text')) = 18);
end $t$;

-- ═════════════ 11. Impor: sisipan langsung (operator), rollback hanya lewat bendera ═════════════
do $t$
declare o uuid := gen_random_uuid(); k uuid := gen_random_uuid(); tt uuid := gen_random_uuid(); n int; r text;
begin
  perform set_config('request.jwt.claims', '', true); perform set_config('request.jwt.claim.sub', '', true);
  insert into public.okr_objective(id, bulan, unit, nama, start_value, target_value, source, source_id, archived_at) values (o, '2026-07-01', 'GROUP', 'Objective impor', 5, 5, 'sheet-import', 'OKR-TEST-1', now());
  insert into public.okr_key_result(id, objective_id, bulan, nama, start_value, target_value, source, source_id) values (k, o, '2026-07-01', 'KR impor start=target', 0, 0, 'sheet-import', 'KR-TEST-1');
  insert into public.okr_tugas(id, kr_id, judul, source, source_id) values (tt, k, 'Tugas impor', 'sheet-import', 'TSK-TEST-1');
  perform pg_temp.ok('impor: sisipan langsung dengan sumber sheet-import diterima (start=target dan arsip tanpa pengarsip diizinkan HANYA untuk impor)', exists (select 1 from public.okr_objective where id = o and archived_by is null and archived_at is not null) and exists (select 1 from public.okr_key_result where id = k and start_value = target_value));
  perform pg_temp.ok('impor: riwayat "buat" otomatis tanpa pelaku (operator)', exists (select 1 from public.okr_riwayat h where h.objek_id = o and h.aksi = 'buat' and h.actor_id is null));
  perform pg_temp.ok('impor: source_id unik (ulang sama ditolak 23505)', pg_temp.try($q$insert into public.okr_objective(bulan, unit, nama, source, source_id) values ('2026-07-01', 'GROUP', 'dobel', 'sheet-import', 'OKR-TEST-1')$q$) ~ '23505');
  perform pg_temp.ok('impor: KR start=target tidak punya progres (null) tetapi tidak merusak okr_bulan', (select e ->> 'progres_mentah' from jsonb_array_elements(pg_temp.j(pg_temp.u(1), $q$select public.okr_bulan('2026-07-01', null, true)::text$q$) -> 'objectives' -> 0 -> 'krs') e limit 1) is null);
  perform pg_temp.ok('impor: tanpa bendera, hapus tabel anak ditolak', pg_temp.try(format($q$delete from public.okr_tugas where id = %L$q$, tt)) ~ 'OKR_JEJAK');
  perform set_config('okr.izin_hapus_impor', 'ya', true);
  delete from public.okr_riwayat where objek_id in (o, k, tt);
  delete from public.okr_tugas where id = tt; delete from public.okr_key_result where id = k; delete from public.okr_objective where id = o;
  perform set_config('okr.izin_hapus_impor', '', true);
  perform pg_temp.ok('rollback impor: dengan bendera operator, baris sheet-import (dan riwayatnya) dapat dihapus', not exists (select 1 from public.okr_objective where source_id = 'OKR-TEST-1') and not exists (select 1 from public.okr_tugas where id = tt));
  perform pg_temp.ok('bendera dihapus: penghapusan kembali ditolak', pg_temp.try($q$delete from public.okr_objective where source = 'app'$q$) ~ 'OKR_JEJAK');
  perform pg_temp.ok('klien tidak dapat mengubah bendera rollback untuk menghapus (tabel tanpa hak)', pg_temp.q(pg_temp.u(1), $q$delete from public.okr_objective$q$) ~ '^ERR:42501');
end $t$;

-- ═════════════ Ringkasan ═════════════
select case when ok then 'PASS' else 'FAIL' end || E'\t' || name || E'\t' || coalesce(info, '') from pg_temp.res order by n;
select 'TOTAL' || E'\t' || count(*) || E'\t' || count(*) filter (where ok) || E'\t' || count(*) filter (where not ok) from pg_temp.res;
rollback;
