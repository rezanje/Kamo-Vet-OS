-- Pipeline Follow-up: kecepatan pada skala hosted (~16.300 pelanggan, ~17.800 nota petshop, ~2.600 nota klinik). BODY saja (prelude dari grooming_loyalti.sql). Satu transaksi, ROLLBACK.
-- Keluaran: "PASS/FAIL<TAB>nama<TAB>info" + baris "PERF<TAB>nama<TAB>detik".
set local jit = off;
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


create function pg_temp.fx(p_who text, p_fn text, p_args text default '') returns text language sql as $$ select pg_temp.q(('a0000000-0000-0000-0000-' || case p_who when 'owner' then '000000000001' when 'staff1' then '000000000005' when 'admu' then '000000000003' end)::uuid, 'select public.' || p_fn || '(' || p_args || ')::text') $$;
update public.followup_setting set aktif = true;
insert into public.followup_cabang(cabang_id, situs) values ('b0000000-0000-0000-0000-000000000004', 'K1'), ('b0000000-0000-0000-0000-000000000001', 'P1');
insert into public.followup_petugas(user_id, aktif) values ('a0000000-0000-0000-0000-000000000005', true);
do $p$
declare t timestamptz; d numeric; txt text; w0 bigint; w1 bigint; n1 integer; n2 integer; k1 text := 'b0000000-0000-0000-0000-000000000004'; p1 text := 'b0000000-0000-0000-0000-000000000001'; cnt bigint; worst numeric := 0; i integer;
begin
  perform pg_temp.ok('P01 skala: pelanggan >= 16.300, nota petshop >= 17.800, nota klinik >= 2.600', (select count(*) from public.customers) >= 16300 and (select count(*) from public.sales) >= 17800 and (select count(*) from public.invoices) >= 2600);
  t := clock_timestamp(); perform count(*) from clinic_private.fu_kandidat(current_date); d := extract(epoch from clock_timestamp() - t);
  insert into perf values ('hitung semua kandidat (internal, 16.300 pelanggan)', d);
  perform pg_temp.ok('P02 hitung kandidat (internal) < 30 detik', d < 30, d::text);
  t := clock_timestamp(); txt := pg_temp.fx('owner', 'followup_buat_kasus', format('null, %L::uuid, 3000, true', k1)); d := extract(epoch from clock_timestamp() - t);
  insert into perf values ('uji-coba buat kasus K1 (sebagai Owner lewat role authenticated)', d);
  perform pg_temp.ok('P03 uji-coba buat kasus K1 sah dan selesai < 60 detik (batas fungsi 120 detik; hosted Owner lewat aplikasi)', txt not like 'ERR:%' and d < 60, left(txt, 200) || ' ' || d::text);
  t := clock_timestamp(); txt := pg_temp.fx('owner', 'followup_buat_kasus', format('null, %L::uuid, 3000', k1)); d := extract(epoch from clock_timestamp() - t);
  insert into perf values ('buat kasus K1 (asli)', d);
  perform pg_temp.ok('P04 buat kasus K1 asli sah', txt not like 'ERR:%' and (txt::jsonb ->> 'dibuat')::int > 100, left(txt, 200));
  t := clock_timestamp(); txt := pg_temp.fx('owner', 'followup_buat_kasus', format('null, %L::uuid, 3000', p1)); d := extract(epoch from clock_timestamp() - t);
  insert into perf values ('buat kasus P1 (asli)', d);
  perform pg_temp.ok('P05 buat kasus P1 asli sah', txt not like 'ERR:%' and (txt::jsonb ->> 'dibuat')::int > 100, left(txt, 200));
  t := clock_timestamp(); txt := pg_temp.fx('owner', 'followup_buat_kasus', format('null, %L::uuid, 3000', k1)); d := extract(epoch from clock_timestamp() - t);
  insert into perf values ('buat kasus K1 kedua kali (idempoten)', d);
  perform pg_temp.ok('P06 idempoten pada skala penuh: kedua kali 0 kasus', txt not like 'ERR:%' and (txt::jsonb ->> 'dibuat')::int = 0, left(txt, 200));
  select count(*) into cnt from public.followup_kasus;
  insert into perf values ('jumlah kasus terbentuk (K1+P1)', cnt);
  perform pg_temp.q('a0000000-0000-0000-0000-000000000001'::uuid, format('select public.followup_tugaskan(array(select id from public.followup_kasus where cabang_id = %L and not is_kontrol limit 500), %L::uuid)::text', k1, 'a0000000-0000-0000-0000-000000000005'));
  w0 := (select coalesce(sum(pg_stat_get_xact_tuples_inserted(c.oid) + pg_stat_get_xact_tuples_updated(c.oid) + pg_stat_get_xact_tuples_deleted(c.oid)), 0) from pg_class c where c.relkind = 'r' and c.relnamespace in ('public'::regnamespace, 'clinic_private'::regnamespace) and c.relname not like 'followup\_%');
  for i in 1..3 loop
    t := clock_timestamp(); txt := pg_temp.fx('staff1', 'followup_daftar_kerja', 'p_per => 50'); d := extract(epoch from clock_timestamp() - t); worst := greatest(worst, d);
  end loop;
  insert into perf values ('daftar kerja petugas (50 baris, terburuk dari 3)', worst);
  perform pg_temp.ok('P07 daftar kerja petugas sah (50 baris) dan < 8 detik (batas statement_timeout hosted)', txt not like 'ERR:%' and jsonb_array_length(txt::jsonb -> 'baris') = 50 and worst < 8, left(txt, 150) || ' ' || worst::text);
  t := clock_timestamp(); txt := pg_temp.fx('owner', 'followup_daftar_kerja', 'p_per => 100, p_kontrol => ''semua'', p_status => ''semua'''); d := extract(epoch from clock_timestamp() - t);
  insert into perf values ('daftar kerja Owner semua cabang (100 baris)', d);
  perform pg_temp.ok('P08 daftar Owner < 8 detik', txt not like 'ERR:%' and d < 8, d::text);
  t := clock_timestamp(); txt := pg_temp.fx('owner', 'followup_ringkasan'); d := extract(epoch from clock_timestamp() - t);
  insert into perf values ('ringkasan manajer semua kasus', d);
  perform pg_temp.ok('P09 ringkasan sah dan < 30 detik', txt not like 'ERR:%' and d < 30, left(txt, 150) || ' ' || d::text);
  t := clock_timestamp(); txt := pg_temp.fx('owner', 'followup_sinkron_datang'); d := extract(epoch from clock_timestamp() - t);
  insert into perf values ('sinkron Datang', d);
  perform pg_temp.ok('P10 sinkron sah (tidak ada yang dihubungi, 0 berubah)', txt not like 'ERR:%' and (txt::jsonb ->> 'datang_baru') = '0', left(txt, 150));
  t := clock_timestamp(); txt := pg_temp.fx('owner', 'followup_ekspor', 'null, null, ''semua'''); d := extract(epoch from clock_timestamp() - t);
  insert into perf values ('ekspor semua kasus (maks 5000)', d);
  perform pg_temp.ok('P11 ekspor sah, <= 5000 baris', txt not like 'ERR:%' and (txt::jsonb ->> 'jumlah')::int <= 5000 and (txt::jsonb ->> 'jumlah')::int = cnt, left(txt, 100));
  w1 := (select coalesce(sum(pg_stat_get_xact_tuples_inserted(c.oid) + pg_stat_get_xact_tuples_updated(c.oid) + pg_stat_get_xact_tuples_deleted(c.oid)), 0) from pg_class c where c.relkind = 'r' and c.relnamespace in ('public'::regnamespace, 'clinic_private'::regnamespace) and c.relname not like 'followup\_%');
  perform pg_temp.ok('P12 semua pemanggilan pipeline pada skala penuh tidak menulis ke tabel LAMA (hanya followup_*)', w0 = w1, w0 || ' -> ' || w1);
end $p$;
select 'PERF' || E'\t' || name || E'\t' || round(detik, 2) from perf;
select case when ok then 'PASS' else 'FAIL' end || E'\t' || name || case when ok then '' else E'\t' || coalesce(info, '') end from pg_temp.res order by n;
rollback;
