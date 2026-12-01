-- Suite OKR (migrasi 20261222400000_okr_modul.sql). Satu transaksi, selalu ROLLBACK. Keluaran: baris "PASS<TAB>nama" / "FAIL<TAB>nama<TAB>info".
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
 (md5('v-arsip')::uuid, 'b0000000-0000-0000-0000-000000000004', 'c0000000-0000-0000-0000-00000000000b', md5('pB1')::uuid, '2026-09-20 05:00+00', now(), 'a0000000-0000-0000-0000-000000000001', 'uji arsip fixture');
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
