-- Segmen Grooming: kecepatan pada skala hosted (~16.300 pelanggan, ~17.800 nota petshop, ~2.600 nota klinik, ~4.300 hewan, ~500 event sheet). BODY saja (prelude dari grooming_loyalti.sql). Satu transaksi, ROLLBACK.
-- Keluaran: "PASS/FAIL<TAB>nama<TAB>info" + baris "PERF<TAB>nama<TAB>detik".
-- hosted: jit = off (diperiksa 8 Des 2026); klaster uji mengikutinya supaya waktu tidak tercemar kompilasi JIT
set local jit = off;
create function pg_temp.sge(p_uid uuid, p_args text default '') returns text language sql as $$ select pg_temp.q(p_uid, 'select public.loyalti_grooming_segmen(' || p_args || ')::text') $$;
create temp table perf(name text, detik numeric);
update public.loyalti_grooming_setting set aktif = true, nilai_min_stempel = 30000, ambang = 6, kedaluwarsa_hari = 180, tanggal_mulai = '2026-10-01',
  item_hitung = array['e0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000004', 'e0000000-0000-0000-0000-000000000005']::uuid[],
  item_gratis = array['e0000000-0000-0000-0000-000000000001']::uuid[], promo_kecuali = array['f0000000-0000-0000-0000-000000000002']::uuid[];
set local session_replication_role = replica;
insert into public.customers(id, name, phone) select ('c2000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'Pelanggan ' || g, '0812' || lpad(g::text, 8, '0') from generate_series(1, 16300) g;
insert into public.pets(id, customer_id, name, species) select md5('pp' || g)::uuid, ('c2000000-0000-0000-0000-' || lpad(((g * 3) % 16300 + 1)::text, 12, '0'))::uuid, 'Hewan ' || g,
  (array['Kucing', 'kucing', 'Anjing', null, 'Warna Bulu'])[1 + g % 5] from generate_series(1, 4300) g;
insert into public.pets(id, customer_id, name, species) select md5('pv' || g)::uuid, ('c2000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'Kunjungan ' || g, null from generate_series(1, 8200) g;
-- 17.800 nota petshop (setengah pelanggan aktif), tersebar 40 hari, total acak; 2 baris barang; ~4% memuat grooming 60.000
insert into public.sales(id, branch_id, customer_id, created_at, payments_finalized_at, total)
  select ('d2000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, (array['b0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002'])[1 + g % 2]::uuid,
         ('c2000000-0000-0000-0000-' || lpad((1 + (g * 7919) % 8200)::text, 12, '0'))::uuid, now() - (g % 40) * interval '1 day', now() - (g % 40) * interval '1 day', 20000 + (g % 50) * 1000
    from generate_series(1, 17800) g;
insert into public.sale_items(sale_id, nama, item_id, qty, harga, source_position, created_at)
  select ('d2000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'Barang', 'e0000000-0000-0000-0000-000000000009', 1 + g % 3, 10000, n, now() from generate_series(1, 17800) g, generate_series(1, 2) n;
insert into public.sale_items(sale_id, nama, item_id, qty, harga, source_position, created_at)
  select ('d2000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'Grooming', 'e0000000-0000-0000-0000-000000000001', 1, 60000, 3, now() from generate_series(1, 17800) g where g % 25 = 0;
-- 2.600 kunjungan + nota klinik lunas; ~25% memuat grooming
insert into public.visits(id, branch_id, customer_id, pet_id, created_at)
  select ('e2000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, (array['b0000000-0000-0000-0000-000000000004', 'b0000000-0000-0000-0000-000000000005'])[1 + g % 2]::uuid,
         ('c2000000-0000-0000-0000-' || lpad((1 + (g * 104729) % 8200)::text, 12, '0'))::uuid, md5('pv' || (1 + (g * 104729) % 8200))::uuid, now() - (g % 40) * interval '1 day' from generate_series(1, 2600) g;
insert into public.invoices(id, visit_id, subtotal, discount, total, paid_status, paid_at, created_at, invoice_no)
  select ('f2000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, ('e2000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 0, 0, 100000 + g, 'Lunas', now() - (g % 40) * interval '1 day', now() - (g % 40) * interval '1 day', 'PF-' || g from generate_series(1, 2600) g;
insert into public.invoice_items(invoice_id, deskripsi, qty, harga, jenis, item_id, created_at)
  select ('f2000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'Grooming', 1, 60000, 'jasa', 'e0000000-0000-0000-0000-000000000001', now() from generate_series(1, 2600) g where g % 4 = 0;
insert into public.invoice_items(invoice_id, deskripsi, qty, harga, jenis, item_id, created_at)
  select ('f2000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'Obat', 1, 10000, 'obat', 'e0000000-0000-0000-0000-000000000009', now() from generate_series(1, 2600) g;
insert into public.loyalti_grooming_event(customer_id, sumber, tanggal, waktu, jenis, kunci_impor)
  select ('c2000000-0000-0000-0000-' || lpad((8300 + g % 350)::text, 12, '0'))::uuid, 'impor', current_date - 40 - (g % 20), (current_date - 40 - (g % 20))::timestamptz, 'stempel', 'perf-' || g from generate_series(1, 500) g;
set local session_replication_role = origin;
analyze public.customers; analyze public.sales; analyze public.sale_items; analyze public.invoices; analyze public.invoice_items; analyze public.visits; analyze public.pets; analyze public.loyalti_grooming_event;

do $p$
declare ow uuid := 'a0000000-0000-0000-0000-000000000001'; fi uuid := 'a0000000-0000-0000-0000-000000000004'; t timestamptz; d numeric; p jsonb; aktif integer; w0 bigint; w1 bigint; txt text; best numeric := 1e9; worst numeric := 0; i integer;
begin
  perform pg_temp.ok('P01 skala: pelanggan >= 16.300, nota petshop >= 17.800, nota klinik >= 2.600', (select count(*) from public.customers) >= 16300 and (select count(*) from public.sales) >= 17800 and (select count(*) from public.invoices) >= 2600);
  select count(distinct c) into aktif from (select s.customer_id c from public.sales s where s.voided_at is null and s.payments_finalized_at is not null union select v.customer_id from public.invoices i join public.visits v on v.id = i.visit_id where i.voided_at is null and i.paid_status = 'Lunas') z where c <> '99516b73-4075-4a08-8a10-2c404fe71cac';
  w0 := (select coalesce(sum(pg_stat_get_xact_tuples_inserted(c.oid) + pg_stat_get_xact_tuples_updated(c.oid) + pg_stat_get_xact_tuples_deleted(c.oid)), 0) from pg_class c where c.relkind = 'r' and c.relnamespace in ('public'::regnamespace, 'clinic_private'::regnamespace));
  for i in 1..3 loop
    t := clock_timestamp(); txt := pg_temp.sge(ow, 'p_per => 50'); d := extract(epoch from clock_timestamp() - t);
    best := least(best, d); worst := greatest(worst, d);
  end loop;
  insert into perf values ('layar default (50 baris), 3 kali: terbaik', best), ('layar default: terburuk', worst);
  perform pg_temp.ok('P02 jawaban layar sah pada skala penuh dan angka sama dengan hitungan langsung', txt not like 'ERR:%' and (txt::jsonb #>> '{ringkasan,pelanggan_aktif}')::integer = aktif and (txt::jsonb #>> '{ringkasan,pelanggan_semua}')::integer >= 16300, left(txt, 200));
  t := clock_timestamp(); txt := pg_temp.sge(ow, $$p_segmen => 'belum_pernah', p_unit => 'petshop', p_halaman => 3, p_urut => 'belanja'$$); d := extract(epoch from clock_timestamp() - t);
  insert into perf values ('belum_pernah + petshop + halaman 3 + urut belanja', d);
  perform pg_temp.ok('P03 saringan berat sah', txt not like 'ERR:%' and jsonb_array_length(txt::jsonb -> 'baris') = 50);
  t := clock_timestamp(); txt := pg_temp.sge(ow, $$p_ekspor => true$$); d := extract(epoch from clock_timestamp() - t);
  insert into perf values ('unduhan semua pelanggan (20.000 baris maks)', d);
  perform pg_temp.ok('P04 unduhan semua: 16.300 baris', txt not like 'ERR:%' and jsonb_array_length(txt::jsonb -> 'baris') = 16300, length(txt)::text);
  t := clock_timestamp(); txt := pg_temp.sge(fi, 'p_segmen => ''berhak'''); d := extract(epoch from clock_timestamp() - t);
  insert into perf values ('Finance segmen berhak', d);
  w1 := (select coalesce(sum(pg_stat_get_xact_tuples_inserted(c.oid) + pg_stat_get_xact_tuples_updated(c.oid) + pg_stat_get_xact_tuples_deleted(c.oid)), 0) from pg_class c where c.relkind = 'r' and c.relnamespace in ('public'::regnamespace, 'clinic_private'::regnamespace));
  perform pg_temp.ok('P05 semua pemanggilan skala penuh tidak menulis apa pun', w0 = w1, w0 || ' -> ' || w1);
  perform pg_temp.ok('P06 layar default selesai < 8 detik (batas statement_timeout hosted) pada klaster berbagi', worst < 8, worst::text);
end $p$;
select 'PERF' || E'\t' || name || E'\t' || round(detik, 2) from perf;
select case when ok then 'PASS' else 'FAIL' end || E'\t' || name || case when ok then '' else E'\t' || coalesce(info, '') end from pg_temp.res order by n;
rollback;
