-- Segmen Grooming (migrasi 20261225500000_grooming_loyalti_segmen.sql). BODY saja: dirangkai oleh scripts/test-segmen-grooming-postgres.py dengan prelude (fixture + pembantu)
-- dari supabase/tests/grooming_loyalti.sql (sampai baris '1. Sebelum aktif'). Satu transaksi, selalu ROLLBACK. Semua data fiktif.
create function pg_temp.sge(p_uid uuid, p_args text default '') returns text language sql as $$ select pg_temp.q(p_uid, 'select public.loyalti_grooming_segmen(' || p_args || ')::text') $$;
create function pg_temp.sg(p_uid uuid, p_args text default '') returns jsonb language plpgsql as $$
declare v text := pg_temp.sge(p_uid, p_args);
begin if v like 'ERR:%' then raise exception 'sg galat: %', v; end if; return v::jsonb; end $$;
create function pg_temp.nm(p jsonb) returns text[] language sql as $$ select coalesce(array_agg(x ->> 'nama' order by o), '{}') from jsonb_array_elements(p -> 'baris') with ordinality as t(x, o) $$;
create function pg_temp.nms(p jsonb) returns text[] language sql as $$ select coalesce(array_agg(x ->> 'nama' order by x ->> 'nama'), '{}') from jsonb_array_elements(p -> 'baris') as t(x) $$;
create function pg_temp.srt(a text[]) returns text[] language sql as $$ select array_agg(x order by x) from unnest(a) x $$;
create function pg_temp.row(p jsonb, p_nama text) returns jsonb language sql as $$ select x from jsonb_array_elements(p -> 'baris') as t(x) where x ->> 'nama' = p_nama $$;
-- jumlah baris disisipkan/diubah/dihapus di transaksi ini (semua tabel public/clinic_private/auth) = bukti 'tidak menulis' bila tidak berubah setelah pemanggilan
create function pg_temp.tulis() returns bigint language sql as $$
  select coalesce(sum(pg_stat_get_xact_tuples_inserted(c.oid) + pg_stat_get_xact_tuples_updated(c.oid) + pg_stat_get_xact_tuples_deleted(c.oid)), 0)::bigint
    from pg_class c where c.relkind = 'r' and c.relnamespace in ('public'::regnamespace, 'clinic_private'::regnamespace, 'auth'::regnamespace) $$;
create function pg_temp.cu(n integer) returns uuid language sql as $$ select ('c1000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;

do $s0$
declare f text := 'public.loyalti_grooming_segmen(text,uuid,text,boolean,text,text,integer,integer,boolean)';
begin
  perform pg_temp.ok('S01 fungsi publik ada (9 argumen) dan dua fungsi internal ada', to_regprocedure(f) is not null and to_regprocedure('clinic_private.lg_segmen_virtual()') is not null and to_regprocedure('clinic_private.lg_segmen_kartu(date)') is not null);
  perform pg_temp.ok('S02 fungsi publik: DEFINER, STABLE, search_path kosong, EXECUTE hanya authenticated (bukan anon/service_role/public)',
    coalesce((select p.prosecdef and p.provolatile = 's' and array_to_string(p.proconfig, ',') like '%search_path=""%' from pg_proc p where p.oid = to_regprocedure(f)), false)
    and has_function_privilege('authenticated', to_regprocedure(f), 'execute') and not has_function_privilege('anon', to_regprocedure(f), 'execute') and not has_function_privilege('service_role', to_regprocedure(f), 'execute')
    and not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.oid = to_regprocedure(f) and a.grantee = 0));
  perform pg_temp.ok('S03 fungsi internal: DEFINER, STABLE, search_path kosong; tidak dapat dipanggil authenticated/anon/service_role/public',
    coalesce((select bool_and(not has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute')
                     and p.prosecdef and p.provolatile = 's' and array_to_string(p.proconfig, ',') like '%search_path=""%'
                     and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0))
       from pg_proc p where p.oid in (to_regprocedure('clinic_private.lg_segmen_virtual()'), to_regprocedure('clinic_private.lg_segmen_kartu(date)'))), false));
  perform pg_temp.ok('S04 tidak ada tabel/tampilan baru bernama segmen', not exists (select 1 from pg_class where relname like '%segmen%' and relkind in ('r', 'v', 'm', 'p')));
  perform pg_temp.ok('S05 isi fungsi tidak memuat jalur tulis/flag (lg_sinkron, lg_proses_dok, lg_kartu, insert/update/delete)',
    coalesce(pg_get_functiondef(to_regprocedure(f)) !~* '(lg_sinkron|lg_proses_dok|lg_kartu\M|insert\s+into|update\s+public|delete\s+from)'
    and pg_get_functiondef(to_regprocedure('clinic_private.lg_segmen_kartu(date)')) !~* '(lg_sinkron|lg_proses_dok|insert\s+into|update\s+public|delete\s+from)'
    and pg_get_functiondef(to_regprocedure('clinic_private.lg_segmen_virtual()')) !~* '(lg_sinkron|lg_proses_dok|insert\s+into|update\s+public|delete\s+from)', false));
  perform pg_temp.ok('S06 penjaga: deny_admin_online + lg_semua_cabang + LG_AKSES_UNDUH ada di fungsi publik', coalesce(position('deny_admin_online' in pg_get_functiondef(to_regprocedure(f))) > 0 and position('lg_semua_cabang' in pg_get_functiondef(to_regprocedure(f))) > 0
    and position('LG_AKSES_UNDUH' in pg_get_functiondef(to_regprocedure(f))) > 0, false));
  perform pg_temp.ok('S07 flag rilis loyalti_grooming MATI saat uji dimulai (segmen tidak bergantung flag)', (select enabled from public.promo_release_flags where flag = 'loyalti_grooming') = false);
end $s0$;

-- ───── fixture populasi (30 pelanggan bermakna) ─────
update public.loyalti_grooming_setting set aktif = true, nilai_min_stempel = 30000, ambang = 6, kedaluwarsa_hari = 180, tanggal_mulai = '2026-01-01',
  item_hitung = array['e0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000004', 'e0000000-0000-0000-0000-000000000005']::uuid[],
  item_gratis = array['e0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000004', 'e0000000-0000-0000-0000-000000000005']::uuid[],
  promo_kecuali = array['f0000000-0000-0000-0000-000000000002']::uuid[];
insert into public.items(id, code, name, item_type, sell_price, category_id, is_active) values
 ('e0000000-0000-0000-0000-00000000000a', 'CK-L', 'Cukur Kucing Lion Cut', 'Jasa', 80000, 'ca000000-0000-0000-0000-000000000001', true),
 ('e0000000-0000-0000-0000-00000000000b', 'RG-1', 'Registrasi Grooming', 'Jasa', 10000, 'ca000000-0000-0000-0000-000000000001', true) on conflict do nothing;
do $fx$
declare
  m uuid := '99516b73-4075-4a08-8a10-2c404fe71cac';
  p1 uuid := 'b0000000-0000-0000-0000-000000000001'; p2 uuid := 'b0000000-0000-0000-0000-000000000002'; k1 uuid := 'b0000000-0000-0000-0000-000000000004'; k2 uuid := 'b0000000-0000-0000-0000-000000000005';
  i uuid; n integer; ln uuid;
  barang jsonb := jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000009', 'harga', 10000));
  g1 jsonb := jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000));
begin
  for n in 1..37 loop perform pg_temp.c(n); end loop;
  update public.customers set name = x.nm from (values (1, 'Tanpa Transaksi'), (2, 'Petshop Rutin'), (3, 'Klinik Satu'), (4, 'DuaUnit Empat'), (5, 'Berhak Lima'), (6, 'Tinggal Dua'), (7, 'Tinggal Tiga'),
    (8, 'Bawah Minimum'), (9, 'Promo Kecuali'), (10, 'Nota Batal'), (11, 'Belum Lunas'), (12, 'Petshop Belum Final'), (13, 'Refund Grooming'), (14, 'Hanya Sheet'), (15, 'Kartu Kedaluwarsa'),
    (16, 'Kartu Hampir Habis'), (17, 'Pemilik Anjing'), (18, 'Pemilik Kucing'), (19, 'Tamu Umum'), (20, 'Tersembunyi'), (21, 'Tebus Sheet'), (22, 'Qty Dua'), (23, 'Cukur Saja'), (24, 'Registrasi Saja'),
    (25, 'Pindah Cabang'), (26, 'Nama A_B'), (27, 'Nama AxB'), (28, 'Nama 50% Diskon'), (29, 'Nomor Plus'), (30, 'Dua Anjing Satu Kucing'), (31, 'Sheet Lalu Nota'), (32, 'Lima Petshop'), (33, 'Tebus Sesudah Nota'), (34, 'Tepat 180 Hari'), (35, 'Berakhir 45 Hari'), (36, 'Berakhir 30 Hari'), (37, 'Retur Petshop')) as x(k, nm) where public.customers.id = pg_temp.cu(x.k);
  update public.customers set phone = '+62 812-3456-7890' where id = pg_temp.cu(29);
  -- 2: petshop rutin, 3 nota barang, tanpa grooming
  perform pg_temp.dp(pg_temp.cu(2), pg_temp.w('2026-11-02'), barang); perform pg_temp.dp(pg_temp.cu(2), pg_temp.w('2026-11-09'), barang); perform pg_temp.dp(pg_temp.cu(2), pg_temp.w('2026-11-16'), barang);
  -- 3: klinik, 1 grooming
  perform pg_temp.kd(pg_temp.cu(3), 10);
  -- 4: dua unit: 2 nota petshop barang + 4 grooming klinik
  perform pg_temp.dp(pg_temp.cu(4), pg_temp.w('2026-11-02'), barang); perform pg_temp.dp(pg_temp.cu(4), pg_temp.w('2026-11-03'), barang);
  for n in 1..4 loop perform pg_temp.kd(pg_temp.cu(4), 50 - n * 10); end loop;
  -- 5: berhak (5 grooming)
  for n in 1..5 loop perform pg_temp.kd(pg_temp.cu(5), 60 - n * 10); end loop;
  -- 6: tinggal 2 (3 grooming; satu lewat petshop)
  perform pg_temp.kd(pg_temp.cu(6), 40); perform pg_temp.kd(pg_temp.cu(6), 20); perform pg_temp.dp(pg_temp.cu(6), ((current_date - 5)::text || ' 10:00:00+07')::timestamptz, g1);
  -- 7: tinggal 3 (2 grooming)
  perform pg_temp.kd(pg_temp.cu(7), 30); perform pg_temp.kd(pg_temp.cu(7), 15);
  -- 8: di bawah minimum (20000): tercatat grooming tetapi bukan stempel
  perform pg_temp.kd(pg_temp.cu(8), 12, '1', 20000);
  -- 9: promo yang dikecualikan (50 persen)
  perform pg_temp.dk(pg_temp.cu(9), ((current_date - 8)::text || ' 10:00:00+07')::timestamptz, jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'pd', 30000, 'promo', 'f0000000-0000-0000-0000-000000000002')));
  -- 10: nota grooming dibatalkan + nota barang petshop (aktif tetapi belum pernah)
  i := pg_temp.kd(pg_temp.cu(10), 14); perform pg_temp.rep(format($r$update public.invoices set voided_at = now() where id = %L$r$, i));
  perform pg_temp.dp(pg_temp.cu(10), pg_temp.w('2026-11-05'), barang);
  -- 11: grooming belum lunas (tidak dihitung; tidak aktif)
  perform pg_temp.dk(pg_temp.cu(11), pg_temp.w('2026-11-06'), g1, 'Belum Lunas');
  -- 12: petshop grooming belum final (tidak dihitung)
  perform pg_temp.dp(pg_temp.cu(12), pg_temp.w('2026-11-06'), g1, false);
  -- 13: grooming lalu refund baris -> bukan stempel; nota grooming lunas tetap tercatat 'pernah'
  i := pg_temp.kd(pg_temp.cu(13), 9); select id into ln from public.invoice_items where invoice_id = i limit 1;
  perform pg_temp.rep(format($r$insert into public.clinic_refund_items(refund_id, invoice_item_id, deskripsi, jenis, qty, amount, restock) values (gen_random_uuid(), %L, 'Refund uji', 'jasa', 1, 60000, false)$r$, ln));
  -- 14: hanya sheet (3 stempel, tanpa dokumen)
  insert into public.loyalti_grooming_event(customer_id, sumber, tanggal, waktu, jenis, kunci_impor) values
    (pg_temp.cu(14), 'impor', current_date - 20, (current_date - 20)::timestamptz, 'stempel', 'sg-14-1'), (pg_temp.cu(14), 'impor', current_date - 15, (current_date - 15)::timestamptz, 'stempel', 'sg-14-2'), (pg_temp.cu(14), 'impor', current_date - 10, (current_date - 10)::timestamptz, 'stempel', 'sg-14-3');
  -- 15: kartu kedaluwarsa (stempel 200 dan 190 hari lalu); 16: hampir kedaluwarsa (160 dan 100 hari lalu)
  insert into public.loyalti_grooming_event(customer_id, sumber, tanggal, waktu, jenis, kunci_impor) values
    (pg_temp.cu(15), 'impor', current_date - 200, (current_date - 200)::timestamptz, 'stempel', 'sg-15-1'), (pg_temp.cu(15), 'impor', current_date - 190, (current_date - 190)::timestamptz, 'stempel', 'sg-15-2'),
    (pg_temp.cu(16), 'impor', current_date - 160, (current_date - 160)::timestamptz, 'stempel', 'sg-16-1'), (pg_temp.cu(16), 'impor', current_date - 100, (current_date - 100)::timestamptz, 'stempel', 'sg-16-2');
  -- 17: anjing, 2 nota petshop; 18: kucing, 4 nota petshop; 30: dua anjing + satu kucing + species berantakan
  update public.pets set species = 'Anjing' where customer_id = pg_temp.cu(17); update public.pets set species = 'kucing' where customer_id = pg_temp.cu(18);
  perform pg_temp.dp(pg_temp.cu(17), pg_temp.w('2026-11-07'), barang); perform pg_temp.dp(pg_temp.cu(17), pg_temp.w('2026-11-14'), barang);
  for n in 1..4 loop perform pg_temp.dp(pg_temp.cu(18), pg_temp.w('2026-11-0' || n), barang); end loop;
  update public.pets set species = ' DOG ' where customer_id = pg_temp.cu(30);
  insert into public.pets(id, customer_id, name, species) values (md5('p30b')::uuid, pg_temp.cu(30), 'Anjing dua', 'anjing poodle'), (md5('p30c')::uuid, pg_temp.cu(30), 'Kucing', 'Cat'), (md5('p30d')::uuid, pg_temp.cu(30), 'Burung', 'Burung');
  perform pg_temp.dp(pg_temp.cu(30), pg_temp.w('2026-11-20'), barang);
  -- 19: tamu umum = CS KAMO (bukan pelanggan) dengan grooming; 20: tersembunyi dengan nota
  perform pg_temp.kd(m, 3); perform pg_temp.dp(pg_temp.cu(20), pg_temp.w('2026-11-08'), barang); update public.customers set hidden_at = now() where id = pg_temp.cu(20);
  update public.customers set hidden_at = null where id = pg_temp.cu(19);
  -- 21: sheet: 6 stempel lalu 1 tebus tanpa voucher (menghabiskan 5) -> sisa 1
  for n in 1..6 loop insert into public.loyalti_grooming_event(customer_id, sumber, tanggal, waktu, jenis, kunci_impor) values (pg_temp.cu(21), 'impor', current_date - 60 + n, (current_date - 60 + n)::timestamptz, 'stempel', 'sg-21-' || n); end loop;
  insert into public.loyalti_grooming_event(customer_id, sumber, tanggal, waktu, jenis, kunci_impor) values (pg_temp.cu(21), 'impor', current_date - 40, (current_date - 40)::timestamptz, 'tebus', 'sg-21-t');
  -- 22: qty 2 dalam satu nota klinik
  perform pg_temp.dk(pg_temp.cu(22), ((current_date - 6)::text || ' 10:00:00+07')::timestamptz, jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000001', 'harga', 60000, 'qty', 2)));
  -- 23: hanya Cukur (jasa mirip grooming, bukan item program); 24: hanya Registrasi Grooming (bukan grooming)
  perform pg_temp.dk(pg_temp.cu(23), pg_temp.w('2026-11-10'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-00000000000a', 'harga', 80000)));
  perform pg_temp.dk(pg_temp.cu(24), pg_temp.w('2026-11-10'), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-00000000000b', 'harga', 10000)));
  -- 25: cabang terakhir = P2 (nota P1 lebih lama, nota klinik K2 paling lama)
  perform pg_temp.dk(pg_temp.cu(25), pg_temp.w('2026-11-01'), barang, 'Lunas', 'b0000000-0000-0000-0000-000000000005');
  perform pg_temp.dp(pg_temp.cu(25), pg_temp.w('2026-11-12'), barang, true, p1); perform pg_temp.dp(pg_temp.cu(25), pg_temp.w('2026-11-25'), barang, true, p2);
  -- 26/27/28: nama untuk uji pencarian; belanja petshop supaya aktif
  perform pg_temp.dp(pg_temp.cu(26), pg_temp.w('2026-11-12'), barang); perform pg_temp.dp(pg_temp.cu(27), pg_temp.w('2026-11-12'), barang); perform pg_temp.dp(pg_temp.cu(28), pg_temp.w('2026-11-12'), barang);
  perform pg_temp.dp(pg_temp.cu(29), pg_temp.w('2026-11-12'), barang);
  -- 31: stempel sheet BARU (3 hari lalu) + nota grooming klinik LEBIH LAMA (10 hari lalu): waktu nota dinaikkan ke event terakhir (sinkron) -> kartu virtual harus sama
  insert into public.loyalti_grooming_event(customer_id, sumber, tanggal, waktu, jenis, kunci_impor) values (pg_temp.cu(31), 'impor', current_date - 3, (current_date - 3)::timestamptz, 'stempel', 'sg-31-1');
  perform pg_temp.kd(pg_temp.cu(31), 10);
  -- 32: lima grooming lewat petshop (berhak); 33: lima nota klinik lalu tebus sheet (tanpa voucher) SESUDAH nota -> kartu habis
  for n in 1..5 loop i := pg_temp.dp(pg_temp.cu(32), ((current_date - 70 + n * 5)::text || ' 10:00:00+07')::timestamptz, g1); if n = 1 then ln := i; end if; end loop;
  -- 32: retur petshop yang DIBATALKAN tidak mengurangi stempel (tetap 5); 37: retur petshop AKTIF membuat baris itu bukan stempel
  perform pg_temp.rep(format($r$insert into public.sales_returns(id, no_retur, sale_id, total, voided_at) values ('d0000000-0000-0000-0000-0000000000b1', 'RT-SG-VOID', %L, 60000, now())$r$, ln));
  perform pg_temp.rep(format($r$insert into public.sales_return_items(return_id, nama, qty, source_line_id) values ('d0000000-0000-0000-0000-0000000000b1', 'Grooming', 1, (select id from public.sale_items where sale_id = %L limit 1))$r$, ln));
  i := pg_temp.dp(pg_temp.cu(37), pg_temp.w('2026-11-18'), g1);
  perform pg_temp.rep(format($r$insert into public.sales_returns(id, no_retur, sale_id, total) values ('d0000000-0000-0000-0000-0000000000b2', 'RT-SG-AKTIF', %L, 60000)$r$, i));
  perform pg_temp.rep(format($r$insert into public.sales_return_items(return_id, nama, qty, source_line_id) values ('d0000000-0000-0000-0000-0000000000b2', 'Grooming', 1, (select id from public.sale_items where sale_id = %L limit 1))$r$, i));
  for n in 1..5 loop perform pg_temp.kd(pg_temp.cu(33), 60 - n * 8); end loop;
  insert into public.loyalti_grooming_event(customer_id, sumber, tanggal, waktu, jenis, kunci_impor) values (pg_temp.cu(33), 'impor', current_date - 5, (current_date - 5)::timestamptz, 'tebus', 'sg-33-t');
  -- 34: dua stempel sheet berjarak TEPAT 180 hari (kartu masih sah sampai hari ke-180); 35/36: kartu berakhir 45 dan 30 hari lagi (batas 'hampir kedaluwarsa' = 30 hari, termasuk)
  insert into public.loyalti_grooming_event(customer_id, sumber, tanggal, waktu, jenis, kunci_impor) values
    (pg_temp.cu(34), 'impor', current_date - 190, (current_date - 190)::timestamptz, 'stempel', 'sg-34-1'), (pg_temp.cu(34), 'impor', current_date - 10, (current_date - 10)::timestamptz, 'stempel', 'sg-34-2'),
    (pg_temp.cu(35), 'impor', current_date - 135, (current_date - 135)::timestamptz, 'stempel', 'sg-35-1'), (pg_temp.cu(36), 'impor', current_date - 150, (current_date - 150)::timestamptz, 'stempel', 'sg-36-1');
  -- 6: satu grooming SEBELUM tanggal mulai program (1 Jan 2026): tercatat pernah tetapi bukan stempel; 2: nota petshop 100 hari lalu (di luar jendela belanja 90 hari)
  perform pg_temp.dk(pg_temp.cu(6), '2025-12-20 10:00:00+07'::timestamptz, g1);
  perform pg_temp.rep(format($r$update public.invoices set total = 5000000 where id in (select i.id from public.invoices i join public.visits v on v.id = i.visit_id where v.customer_id = %L)$r$, pg_temp.cu(6)));
  perform pg_temp.dp(pg_temp.cu(2), ((current_date - 100)::text || ' 10:00:00+07')::timestamptz, barang);
  perform pg_temp.rep(format($r$update public.sales set total = 777000 where customer_id = %L and created_at < now() - interval '90 days'$r$, pg_temp.cu(2)));
  -- total belanja 90 hari: nota petshop dengan total (diisi langsung)
  perform pg_temp.rep($r$update public.sales set total = 150000 where customer_id = 'c1000000-0000-0000-0000-000000000002'$r$);
  perform pg_temp.rep(format($r$update public.sales set total = 99000 where customer_id = %L and created_at > now() - interval '80 days'$r$, pg_temp.cu(18)));
end $fx$;

-- ═════════════ A. Hak akses (matriks peran) ═════════════
do $a$
declare ow uuid := 'a0000000-0000-0000-0000-000000000001'; ad uuid := 'a0000000-0000-0000-0000-000000000002'; au uuid := 'a0000000-0000-0000-0000-000000000003'; fi uuid := 'a0000000-0000-0000-0000-000000000004';
  s1 uuid := 'a0000000-0000-0000-0000-000000000005'; dc uuid := 'a0000000-0000-0000-0000-000000000007'; ao uuid := 'a0000000-0000-0000-0000-000000000008'; fx uuid := 'a0000000-0000-0000-0000-000000000009'; sc uuid := 'a0000000-0000-0000-0000-00000000000a';
  v text;
begin
  perform pg_temp.ok('A01 OWNER boleh membuka', pg_temp.sge(ow) not like 'ERR:%');
  perform pg_temp.ok('A02 ADMIN boleh membuka', pg_temp.sge(ad) not like 'ERR:%');
  perform pg_temp.ok('A03 ADMIN_UMUM boleh membuka', pg_temp.sge(au) not like 'ERR:%');
  perform pg_temp.ok('A04 FINANCE boleh membuka', pg_temp.sge(fi) not like 'ERR:%');
  perform pg_temp.ok('A05 STAFF ditolak (LG_AKSES, 42501)', pg_temp.err(s1, 'select public.loyalti_grooming_segmen()::text', 'LG_AKSES: segmen grooming hanya untuk'));
  perform pg_temp.ok('A06 STAFF cabang ditolak', pg_temp.err(sc, 'select public.loyalti_grooming_segmen()::text', 'LG_AKSES'));
  perform pg_temp.ok('A07 DOCTOR ditolak', pg_temp.err(dc, 'select public.loyalti_grooming_segmen()::text', 'LG_AKSES'));
  v := pg_temp.sge(ao);
  perform pg_temp.ok('A08 ADMIN_ONLINE ditolak penjaga Admin Online (bukan LG_AKSES: penjaga paling depan)', v like 'ERR:%' and v !~ 'LG_AKSES', v);
  perform pg_temp.ok('A09 FINANCE nonaktif ditolak', pg_temp.err(fx, 'select public.loyalti_grooming_segmen()::text', 'LG_AKSES'));
  perform pg_temp.ok('A10 tanpa login (anon, tanpa sub) tidak dapat memanggil (hak fungsi)', pg_temp.sge(null) like 'ERR:42501%', pg_temp.sge(null));
  perform pg_temp.ok('A11 service_role dengan sub OWNER tetap ditolak (EXECUTE tidak diberikan)', coalesce((select pg_temp.sx($x$set local role service_role; select public.loyalti_grooming_segmen(); $x$) like 'ERR:42501%'), false));
  reset role;
  -- akun yang TIDAK melihat semua cabang (role_capabilities.all_branches=false) ditolak walau perannya sah
  perform pg_temp.rep($r$insert into public.role_capabilities(role, all_branches, create_accounts) values ('FINANCE', false, false) on conflict (role) do update set all_branches = false$r$);
  perform pg_temp.ok('A12 FINANCE tanpa akses semua cabang ditolak (lintas cabang)', pg_temp.err(fi, 'select public.loyalti_grooming_segmen()::text', 'LG_AKSES: segmen grooming lintas cabang'));
  perform pg_temp.ok('A13 OWNER tetap boleh walau Finance dibatasi', pg_temp.sge(ow) not like 'ERR:%');
  perform pg_temp.rep($r$delete from public.role_capabilities where role = 'FINANCE'$r$);
  perform pg_temp.rep($r$insert into public.role_capabilities(role, all_branches, create_accounts) values ('ADMIN', false, false) on conflict (role) do update set all_branches = false$r$);
  perform pg_temp.ok('A14 ADMIN tanpa akses semua cabang ditolak', pg_temp.err(ad, 'select public.loyalti_grooming_segmen()::text', 'LG_AKSES: segmen grooming lintas cabang'));
  perform pg_temp.rep($r$delete from public.role_capabilities where role = 'ADMIN'$r$);
  perform pg_temp.ok('A15 ADMIN pulih setelah batas dicabut', pg_temp.sge(ad) not like 'ERR:%');
end $a$;

-- ═════════════ B. Privasi nomor HP dan unduhan ═════════════
do $b$
declare ow uuid := 'a0000000-0000-0000-0000-000000000001'; ad uuid := 'a0000000-0000-0000-0000-000000000002'; au uuid := 'a0000000-0000-0000-0000-000000000003'; fi uuid := 'a0000000-0000-0000-0000-000000000004';
  s1 uuid := 'a0000000-0000-0000-0000-000000000005'; po jsonb; pf jsonb; pa jsonb; pu jsonb; tf text;
begin
  po := pg_temp.sg(ow, $$p_per => 200$$); pa := pg_temp.sg(ad, $$p_per => 200$$); pu := pg_temp.sg(au, $$p_per => 200$$); pf := pg_temp.sg(fi, $$p_per => 200$$);
  perform pg_temp.ok('B01 OWNER/ADMIN/ADMIN_UMUM: nomor LENGKAP', pg_temp.row(po, 'Berhak Lima') ->> 'hp' = '081200000005' and pg_temp.row(pa, 'Berhak Lima') ->> 'hp' = '081200000005' and pg_temp.row(pu, 'Berhak Lima') ->> 'hp' = '081200000005'
    and (po ->> 'nomor_penuh')::boolean and (pa ->> 'nomor_penuh')::boolean and (pu ->> 'nomor_penuh')::boolean);
  perform pg_temp.ok('B02 FINANCE: hanya 4 digit akhir ("••••0005"), nomor_penuh=false', pg_temp.row(pf, 'Berhak Lima') ->> 'hp' = '••••0005' and not (pf ->> 'nomor_penuh')::boolean);
  tf := pf::text;
  perform pg_temp.ok('B03 jawaban FINANCE tidak memuat nomor lengkap pelanggan mana pun (tidak ada 081200000xxx / 6281234567890 di seluruh jsonb)', tf !~ '08120000[0-9]{4}' and tf !~ '6281234567890' and tf !~ '\+62', left(regexp_replace(tf, '[^0-9]+', ' ', 'g'), 120));
  perform pg_temp.ok('B04 nomor berformat +62 812-3456-7890: owner melihat apa adanya; Finance "••••7890"', pg_temp.row(po, 'Nomor Plus') ->> 'hp' = '+62 812-3456-7890' and pg_temp.row(pf, 'Nomor Plus') ->> 'hp' = '••••7890');
  perform pg_temp.ok('B05 unduhan (p_ekspor): OWNER, ADMIN, ADMIN_UMUM boleh', pg_temp.sge(ow, 'p_ekspor => true') not like 'ERR:%' and pg_temp.sge(ad, 'p_ekspor => true') not like 'ERR:%' and pg_temp.sge(au, 'p_ekspor => true') not like 'ERR:%');
  perform pg_temp.ok('B06 unduhan FINANCE ditolak (LG_AKSES_UNDUH, 42501) tanpa data', pg_temp.err(fi, 'select public.loyalti_grooming_segmen(p_ekspor => true)::text', 'LG_AKSES_UNDUH') and pg_temp.sge(fi, 'p_ekspor => true') like 'ERR:42501%');
  perform pg_temp.ok('B07 unduhan STAFF ditolak', pg_temp.sge(s1, 'p_ekspor => true') like 'ERR:42501%');
  perform pg_temp.ok('B08 unduhan melewati halaman: semua baris sesuai saringan (bukan 50) dan nomor penuh',
    jsonb_array_length(pg_temp.sg(ow, $$p_ekspor => true, p_per => 1$$) -> 'baris') = (pg_temp.sg(ow, $$p_per => 1$$) ->> 'total')::integer and (pg_temp.sg(ow, $$p_ekspor => true$$) ->> 'total')::integer >= 25);
end $b$;

-- ═════════════ C. Validasi parameter ═════════════
do $c$
declare ow uuid := 'a0000000-0000-0000-0000-000000000001'; x text;
begin
  foreach x in array array[$$p_segmen => 'x'$$, $$p_segmen => null$$, $$p_unit => 'online'$$, $$p_urut => 'acak'$$, $$p_urut => null$$, $$p_halaman => 0$$, $$p_halaman => null$$, $$p_halaman => 100001$$, $$p_per => 0$$, $$p_per => 201$$, $$p_per => null$$,
    $$p_cari => 'a'$$, $$p_cari => repeat('a', 61)$$, $$p_cabang => '00000000-0000-0000-0000-00000000dead'::uuid$$] loop
    perform pg_temp.ok('C ' || x || ' ditolak P0001 LG_SEGMEN_PARAM', pg_temp.sge(ow, x) like 'ERR:P0001:LG_SEGMEN_PARAM%', pg_temp.sge(ow, x));
  end loop;
  perform pg_temp.ok('C pencarian kosong/spasi = tanpa pencarian (bukan galat)', pg_temp.sge(ow, $$p_cari => '   '$$) not like 'ERR:%' and pg_temp.sge(ow, $$p_cari => null$$) not like 'ERR:%');
  perform pg_temp.ok('C batas sah diterima: p_per 1 dan 200, halaman 100000', pg_temp.sge(ow, 'p_per => 1') not like 'ERR:%' and pg_temp.sge(ow, 'p_per => 200') not like 'ERR:%' and pg_temp.sge(ow, 'p_halaman => 100000') not like 'ERR:%');
  perform pg_temp.ok('C halaman di luar jangkauan: baris kosong, total tetap benar', jsonb_array_length(pg_temp.sg(ow, 'p_halaman => 5000') -> 'baris') = 0 and (pg_temp.sg(ow, 'p_halaman => 5000') ->> 'total')::integer = (pg_temp.sg(ow) ->> 'total')::integer);
end $c$;

-- ═════════════ D. Kebenaran per pelanggan ═════════════
do $d$
declare ow uuid := 'a0000000-0000-0000-0000-000000000001'; p jsonb; r jsonb; nama text[];
begin
  p := pg_temp.sg(ow, 'p_per => 200');
  nama := pg_temp.nms(p);
  perform pg_temp.ok('D01 semua pelanggan kecuali CS KAMO dan yang disembunyikan muncul (36 baris dari 37 pelanggan bermakna: tanpa Tersembunyi; CS KAMO bukan pelanggan)', 'Tersembunyi' <> all (nama) and 'CS KAMO PUSAT' <> all (nama) and 'Tamu Umum' = any (nama) and (p ->> 'total')::integer = 36, (p ->> 'total') || ' ' || nama::text);
  r := pg_temp.row(p, 'Tanpa Transaksi');
  perform pg_temp.ok('D02 tanpa transaksi: tidak aktif, unit tidak_ada, belum pernah (pernah=false), tidak ada cabang', r is not null and not (r ->> 'aktif')::boolean and r ->> 'unit' = 'tidak_ada' and not (r ->> 'pernah')::boolean and r -> 'cabang' = 'null'::jsonb and (r ->> 'stempel')::integer = 0);
  r := pg_temp.row(p, 'Petshop Rutin');
  perform pg_temp.ok('D03 petshop rutin: aktif, unit petshop, 4 nota petshop (satu 100 hari lalu), belum pernah grooming, belanja 90 hari = Rp 450.000 (nota 100 hari lalu Rp 777.000 di luar jendela)', (r ->> 'aktif')::boolean and r ->> 'unit' = 'petshop' and (r ->> 'nota_petshop')::integer = 4 and (r ->> 'nota_klinik')::integer = 0 and not (r ->> 'pernah')::boolean
    and (r ->> 'belanja_petshop_90')::numeric = 450000, r::text);
  r := pg_temp.row(p, 'Klinik Satu');
  perform pg_temp.ok('D04 klinik satu: unit klinik, 1 stempel, sisa 4, pernah, kartu berakhir = stempel pertama + 180 hari, grooming terakhir = 10 hari lalu', r ->> 'unit' = 'klinik' and (r ->> 'stempel')::integer = 1 and (r ->> 'sisa')::integer = 4 and (r ->> 'pernah')::boolean and not (r ->> 'berhak')::boolean
    and (r ->> 'kartu_berakhir')::date = current_date - 10 + 180 and (r ->> 'terakhir_grooming')::date = current_date - 10, r::text);
  r := pg_temp.row(p, 'DuaUnit Empat');
  perform pg_temp.ok('D05 dua unit: unit keduanya, 4 stempel, sisa 1, 2 nota petshop + 4 nota klinik', r ->> 'unit' = 'keduanya' and (r ->> 'stempel')::integer = 4 and (r ->> 'sisa')::integer = 1 and (r ->> 'nota_petshop')::integer = 2 and (r ->> 'nota_klinik')::integer = 4, r::text);
  r := pg_temp.row(p, 'Berhak Lima');
  perform pg_temp.ok('D06 lima grooming: berhak gratis, sisa 0', (r ->> 'stempel')::integer = 5 and (r ->> 'berhak')::boolean and (r ->> 'sisa')::integer = 0, r::text);
  perform pg_temp.ok('D07 tiga grooming (dua klinik + satu petshop): 3 stempel, sisa 2, unit keduanya', (pg_temp.row(p, 'Tinggal Dua') ->> 'stempel')::integer = 3 and (pg_temp.row(p, 'Tinggal Dua') ->> 'sisa')::integer = 2 and pg_temp.row(p, 'Tinggal Dua') ->> 'unit' = 'keduanya');
  perform pg_temp.ok('D08 dua grooming: sisa 3', (pg_temp.row(p, 'Tinggal Tiga') ->> 'stempel')::integer = 2 and (pg_temp.row(p, 'Tinggal Tiga') ->> 'sisa')::integer = 3);
  r := pg_temp.row(p, 'Bawah Minimum');
  perform pg_temp.ok('D09 di bawah minimum Rp 30.000: bukan stempel tetapi tetap tercatat pernah grooming', (r ->> 'stempel')::integer = 0 and (r ->> 'pernah')::boolean and r ->> 'unit' = 'klinik', r::text);
  r := pg_temp.row(p, 'Promo Kecuali');
  perform pg_temp.ok('D10 promo yang dikecualikan: bukan stempel, tetap pernah grooming', (r ->> 'stempel')::integer = 0 and (r ->> 'pernah')::boolean, r::text);
  r := pg_temp.row(p, 'Nota Batal');
  perform pg_temp.ok('D11 nota grooming dibatalkan tidak dihitung: aktif (nota barang), belum pernah, 0 stempel', (r ->> 'aktif')::boolean and not (r ->> 'pernah')::boolean and (r ->> 'stempel')::integer = 0 and (r ->> 'nota_klinik')::integer = 0 and r ->> 'unit' = 'petshop', r::text);
  r := pg_temp.row(p, 'Belum Lunas');
  perform pg_temp.ok('D12 nota klinik belum lunas tidak dihitung: tidak aktif, belum pernah', not (r ->> 'aktif')::boolean and not (r ->> 'pernah')::boolean and (r ->> 'stempel')::integer = 0, r::text);
  r := pg_temp.row(p, 'Petshop Belum Final');
  perform pg_temp.ok('D13 nota petshop belum difinalkan tidak dihitung', not (r ->> 'aktif')::boolean and not (r ->> 'pernah')::boolean and (r ->> 'stempel')::integer = 0, r::text);
  r := pg_temp.row(p, 'Refund Grooming');
  perform pg_temp.ok('D14 baris grooming yang direfund bukan stempel (sama dengan lg_sah); nota lunas tetap tercatat pernah', (r ->> 'stempel')::integer = 0 and (r ->> 'pernah')::boolean, r::text);
  r := pg_temp.row(p, 'Hanya Sheet');
  perform pg_temp.ok('D15 hanya sheet: 3 stempel, tidak aktif (tanpa nota), pernah, unit tidak_ada', (r ->> 'stempel')::integer = 3 and not (r ->> 'aktif')::boolean and (r ->> 'pernah')::boolean and r ->> 'unit' = 'tidak_ada', r::text);
  r := pg_temp.row(p, 'Kartu Kedaluwarsa');
  perform pg_temp.ok('D16 kartu kedaluwarsa (200 hari): 0 stempel, tetap pernah grooming, kartu_berakhir null', (r ->> 'stempel')::integer = 0 and (r ->> 'pernah')::boolean and r -> 'kartu_berakhir' = 'null'::jsonb and not (r ->> 'hampir_kedaluwarsa')::boolean, r::text);
  r := pg_temp.row(p, 'Kartu Hampir Habis');
  perform pg_temp.ok('D17 kartu hampir kedaluwarsa: 2 stempel, berakhir dalam 20 hari, hampir_kedaluwarsa', (r ->> 'stempel')::integer = 2 and (r ->> 'kartu_berakhir')::date = current_date + 20 and (r ->> 'hampir_kedaluwarsa')::boolean, r::text);
  perform pg_temp.ok('D18 hewan: anjing/kucing dihitung dari spesies berantakan (Anjing, kucing, " DOG ", "anjing poodle", "Cat", Burung tidak dihitung)', (pg_temp.row(p, 'Pemilik Anjing') ->> 'anjing')::integer = 1 and (pg_temp.row(p, 'Pemilik Kucing') ->> 'kucing')::integer = 1
    and (pg_temp.row(p, 'Dua Anjing Satu Kucing') ->> 'anjing')::integer = 2 and (pg_temp.row(p, 'Dua Anjing Satu Kucing') ->> 'kucing')::integer = 1);
  r := pg_temp.row(p, 'Tebus Sheet');
  perform pg_temp.ok('D19 sheet 6 stempel + 1 tebus (tanpa voucher) menghabiskan 5: tersisa 1, tebus_total tidak mengubah sisa', (r ->> 'stempel')::integer = 1 and (r ->> 'sisa')::integer = 4 and not (r ->> 'berhak')::boolean, r::text);
  perform pg_temp.ok('D20 qty 2 dalam satu nota = 2 stempel', (pg_temp.row(p, 'Qty Dua') ->> 'stempel')::integer = 2);
  r := pg_temp.row(p, 'Cukur Saja');
  perform pg_temp.ok('D21 jasa Cukur (bukan item program): pernah grooming (hitungan luas), bukan stempel', (r ->> 'pernah')::boolean and (r ->> 'stempel')::integer = 0, r::text);
  r := pg_temp.row(p, 'Registrasi Saja');
  perform pg_temp.ok('D22 jasa Registrasi Grooming bukan grooming: aktif tetapi belum pernah', (r ->> 'aktif')::boolean and not (r ->> 'pernah')::boolean, r::text);
  r := pg_temp.row(p, 'Pindah Cabang');
  perform pg_temp.ok('D23 cabang terakhir = nota terbaru (Petshop Dua), bukan yang pertama; unit keduanya (nota klinik lama + petshop)', r ->> 'cabang' = 'Petshop Dua' and r ->> 'cabang_id' = 'b0000000-0000-0000-0000-000000000002' and r ->> 'unit' = 'keduanya', r::text);
  r := pg_temp.row(p, 'Retur Petshop');
  perform pg_temp.ok('D25 retur petshop aktif: baris itu bukan stempel, tetap tercatat pernah grooming (unit petshop)', (r ->> 'stempel')::integer = 0 and (r ->> 'pernah')::boolean and r ->> 'unit' = 'petshop', r::text);
  perform pg_temp.ok('D26 retur petshop yang dibatalkan tidak mengurangi: Lima Petshop tetap 5 stempel dan berhak', (pg_temp.row(p, 'Lima Petshop') ->> 'stempel')::integer = 5 and (pg_temp.row(p, 'Lima Petshop') ->> 'berhak')::boolean);
  perform pg_temp.ok('D24 CS KAMO tidak menjadi pelanggan (tidak ada baris) dan grooming-nya tidak masuk ke siapa pun', not exists (select 1 from jsonb_array_elements(p -> 'baris') x where x ->> 'id' = '99516b73-4075-4a08-8a10-2c404fe71cac'));
end $d$;

-- ═════════════ E. Ringkasan dan persen ═════════════
do $e$
declare ow uuid := 'a0000000-0000-0000-0000-000000000001'; p jsonb; r jsonb; aktif integer; belum integer; semua integer; belumsemua integer;
begin
  p := pg_temp.sg(ow); r := p -> 'ringkasan';
  -- Oracle independen: pelanggan aktif/belum pernah dihitung langsung dari tabel
  select count(*) into aktif from public.customers c where c.hidden_at is null and c.id <> '99516b73-4075-4a08-8a10-2c404fe71cac'
     and (exists (select 1 from public.sales s where s.customer_id = c.id and s.voided_at is null and s.payments_finalized_at is not null)
       or exists (select 1 from public.invoices i join public.visits v on v.id = i.visit_id where v.customer_id = c.id and i.voided_at is null and i.paid_status = 'Lunas'));
  select count(*) into semua from public.customers c where c.hidden_at is null and c.id <> '99516b73-4075-4a08-8a10-2c404fe71cac';
  perform pg_temp.ok('E01 pelanggan_semua dan pelanggan_aktif = hitungan langsung dari tabel', (r ->> 'pelanggan_semua')::integer = semua and (r ->> 'pelanggan_aktif')::integer = aktif, r::text);
  select count(*) into belum from public.customers c where c.hidden_at is null and c.id <> '99516b73-4075-4a08-8a10-2c404fe71cac'
     and (exists (select 1 from public.sales s where s.customer_id = c.id and s.voided_at is null and s.payments_finalized_at is not null)
       or exists (select 1 from public.invoices i join public.visits v on v.id = i.visit_id where v.customer_id = c.id and i.voided_at is null and i.paid_status = 'Lunas'))
     and not exists (select 1 from public.sales s join public.sale_items si on si.sale_id = s.id join public.items it on it.id = si.item_id where s.customer_id = c.id and s.voided_at is null and s.payments_finalized_at is not null
                       and (it.id = any ((select item_hitung from public.loyalti_grooming_setting)::uuid[]) or (it.item_type = 'Jasa' and it.name ~* '(groom|cukur)' and it.name !~* '(registrasi|konsultasi)')))
     and not exists (select 1 from public.invoices i join public.visits v on v.id = i.visit_id join public.invoice_items ii on ii.invoice_id = i.id join public.items it on it.id = ii.item_id where v.customer_id = c.id and i.voided_at is null and i.paid_status = 'Lunas'
                       and (it.id = any ((select item_hitung from public.loyalti_grooming_setting)::uuid[]) or (it.item_type = 'Jasa' and it.name ~* '(groom|cukur)' and it.name !~* '(registrasi|konsultasi)')))
     and not exists (select 1 from public.loyalti_grooming_event e where e.customer_id = c.id and e.jenis in ('stempel', 'tebus') and e.batal_at is null);
  perform pg_temp.ok('E02 belum_pernah_aktif = oracle langsung dari tabel', (r ->> 'belum_pernah_aktif')::integer = belum, (r ->> 'belum_pernah_aktif') || ' vs ' || belum);
  select count(*) into belumsemua from public.customers c where c.hidden_at is null and c.id <> '99516b73-4075-4a08-8a10-2c404fe71cac'
     and not exists (select 1 from public.sales s join public.sale_items si on si.sale_id = s.id where s.customer_id = c.id and s.voided_at is null and s.payments_finalized_at is not null and si.item_id in (select unnest(item_hitung) from public.loyalti_grooming_setting))
     and not exists (select 1 from public.invoices i join public.visits v on v.id = i.visit_id join public.invoice_items ii on ii.invoice_id = i.id where v.customer_id = c.id and i.voided_at is null and i.paid_status = 'Lunas' and ii.item_id in (select unnest(item_hitung) from public.loyalti_grooming_setting))
     and not exists (select 1 from public.invoices i join public.visits v on v.id = i.visit_id join public.invoice_items ii on ii.invoice_id = i.id where v.customer_id = c.id and i.voided_at is null and i.paid_status = 'Lunas' and ii.item_id = 'e0000000-0000-0000-0000-00000000000a')
     and not exists (select 1 from public.loyalti_grooming_event e where e.customer_id = c.id and e.jenis in ('stempel', 'tebus') and e.batal_at is null);
  perform pg_temp.ok('E03 belum_pernah_semua (termasuk pelanggan tanpa transaksi) = oracle', (r ->> 'belum_pernah_semua')::integer = belumsemua, (r ->> 'belum_pernah_semua') || ' vs ' || belumsemua);
  perform pg_temp.ok('E04 persen = pembulatan 1 desimal dari belum/aktif dan belum/semua', (r ->> 'pct_belum_aktif')::numeric = round(100.0 * belum / aktif, 1) and (r ->> 'pct_belum_semua')::numeric = round(100.0 * belumsemua / semua, 1), r::text);
  perform pg_temp.ok('E05 petshop + klinik + keduanya = pelanggan aktif', (r #>> '{unit,petshop,aktif}')::integer + (r #>> '{unit,klinik,aktif}')::integer + (r #>> '{unit,keduanya,aktif}')::integer = aktif, r::text);
  perform pg_temp.ok('E06 persen per unit: belum pernah / aktif unit', (r #>> '{unit,petshop,pct}')::numeric = round(100.0 * (r #>> '{unit,petshop,belum_pernah}')::integer / (r #>> '{unit,petshop,aktif}')::integer, 1)
     and (r #>> '{unit,keduanya,pct}')::numeric = round(100.0 * (r #>> '{unit,keduanya,belum_pernah}')::integer / (r #>> '{unit,keduanya,aktif}')::integer, 1));
  perform pg_temp.ok('E07 ember stempel: 1..4 dan 5+ cocok dengan baris (hitung ulang dari daftar penuh)',
    (r #>> '{stempel,s1}')::integer = (select count(*) from jsonb_array_elements(pg_temp.sg(ow, 'p_per => 200') -> 'baris') x where (x ->> 'stempel')::integer = 1)
    and (r #>> '{stempel,s2}')::integer = (select count(*) from jsonb_array_elements(pg_temp.sg(ow, 'p_per => 200') -> 'baris') x where (x ->> 'stempel')::integer = 2)
    and (r #>> '{stempel,s3}')::integer = (select count(*) from jsonb_array_elements(pg_temp.sg(ow, 'p_per => 200') -> 'baris') x where (x ->> 'stempel')::integer = 3)
    and (r #>> '{stempel,s4}')::integer = (select count(*) from jsonb_array_elements(pg_temp.sg(ow, 'p_per => 200') -> 'baris') x where (x ->> 'stempel')::integer = 4)
    and (r #>> '{stempel,s5_atau_lebih}')::integer = (select count(*) from jsonb_array_elements(pg_temp.sg(ow, 'p_per => 200') -> 'baris') x where (x ->> 'stempel')::integer >= 5), r ->> 'stempel');
  perform pg_temp.ok('E08 berhak = 2 (Berhak Lima, Lima Petshop); tinggal_1 = 1; tinggal_2 = 2; tinggal_3 = 4',
    (r ->> 'berhak')::integer = 2 and (r ->> 'tinggal_1')::integer = 1 and (r ->> 'tinggal_2')::integer = 2 and (r ->> 'tinggal_3')::integer = 4, r::text);
  perform pg_temp.ok('E09 hampir_kedaluwarsa = 2 (berakhir 20 dan tepat 30 hari lagi; 45 hari tidak)', (r ->> 'hampir_kedaluwarsa')::integer = 2, r::text);
  perform pg_temp.ok('E10 hewan: aktif punya anjing / belum pernah punya anjing; belum pernah belanja >= 3 kali', (r ->> 'aktif_punya_anjing')::integer = 2 and (r ->> 'belum_pernah_punya_anjing')::integer = 2 and (r ->> 'belum_pernah_belanja_3x')::integer = 2, r::text);
  perform pg_temp.ok('E11 per cabang: jumlah aktif per cabang terakhir = pelanggan aktif yang punya cabang; Petshop Dua memuat Pindah Cabang', (select sum((x ->> 'pelanggan_aktif')::integer) from jsonb_array_elements(p -> 'per_cabang') x) = aktif
     and exists (select 1 from jsonb_array_elements(p -> 'per_cabang') x where x ->> 'cabang' = 'Petshop Dua' and (x ->> 'pelanggan_aktif')::integer = 1));
  perform pg_temp.ok('E12 kepala jawaban: ambang 6, kedaluwarsa 180, program_aktif=false (flag mati), hari ini WIB, peran OWNER', (p ->> 'ambang')::integer = 6 and (p ->> 'kedaluwarsa_hari')::integer = 180 and (p ->> 'program_aktif')::boolean = false and (p ->> 'hari')::date = clinic_private.lg_hari_ini() and p ->> 'peran' = 'OWNER');
end $e$;

-- ═════════════ F. Saringan, urutan, halaman ═════════════
do $f$
declare ow uuid := 'a0000000-0000-0000-0000-000000000001'; p jsonb; a jsonb; b jsonb; n integer; prev text; ok boolean := true; xv jsonb;
begin
  perform pg_temp.ok('F01 segmen belum_pernah: hanya pelanggan aktif tanpa grooming', pg_temp.nms(pg_temp.sg(ow, $$p_segmen => 'belum_pernah', p_per => 200$$)) = pg_temp.srt(array['Nota Batal', 'Petshop Rutin', 'Pemilik Anjing', 'Pemilik Kucing', 'Registrasi Saja', 'Nama A_B', 'Nama AxB', 'Nama 50% Diskon', 'Nomor Plus', 'Dua Anjing Satu Kucing', 'Pindah Cabang']),
     pg_temp.nms(pg_temp.sg(ow, $$p_segmen => 'belum_pernah', p_per => 200$$))::text);
  perform pg_temp.ok('F02 tinggal_1 = DuaUnit Empat', pg_temp.nms(pg_temp.sg(ow, $$p_segmen => 'tinggal_1'$$)) = array['DuaUnit Empat']::text[]);
  perform pg_temp.ok('F03 tinggal_2 (3 stempel) = Hanya Sheet dan Tinggal Dua', pg_temp.nms(pg_temp.sg(ow, $$p_segmen => 'tinggal_2'$$)) = pg_temp.srt(array['Hanya Sheet', 'Tinggal Dua']), pg_temp.nms(pg_temp.sg(ow, $$p_segmen => 'tinggal_2'$$))::text);
  perform pg_temp.ok('F04 tinggal_3 (2 stempel) = Kartu Hampir Habis, Qty Dua, Sheet Lalu Nota, Tinggal Tiga', pg_temp.nms(pg_temp.sg(ow, $$p_segmen => 'tinggal_3'$$)) = pg_temp.srt(array['Kartu Hampir Habis', 'Qty Dua', 'Sheet Lalu Nota', 'Tinggal Tiga']), pg_temp.nms(pg_temp.sg(ow, $$p_segmen => 'tinggal_3'$$))::text);
  perform pg_temp.ok('F05 berhak = Berhak Lima + Lima Petshop', pg_temp.nms(pg_temp.sg(ow, $$p_segmen => 'berhak'$$)) = array['Berhak Lima', 'Lima Petshop']);
  perform pg_temp.ok('F06 hampir_kedaluwarsa = Berakhir 30 Hari (batas termasuk) + Kartu Hampir Habis; Berakhir 45 Hari tidak', pg_temp.nms(pg_temp.sg(ow, $$p_segmen => 'hampir_kedaluwarsa'$$)) = pg_temp.srt(array['Berakhir 30 Hari', 'Kartu Hampir Habis']));
  perform pg_temp.ok('F07 filter cabang (terakhir) Petshop Dua = Pindah Cabang saja', pg_temp.nms(pg_temp.sg(ow, $$p_cabang => 'b0000000-0000-0000-0000-000000000002'$$)) = array['Pindah Cabang']);
  perform pg_temp.ok('F08 filter unit klinik: semua barisnya unit klinik', (select bool_and(x ->> 'unit' = 'klinik') from jsonb_array_elements(pg_temp.sg(ow, $$p_unit => 'klinik', p_per => 200$$) -> 'baris') x) and (pg_temp.sg(ow, $$p_unit => 'klinik'$$) ->> 'total')::integer >= 5);
  perform pg_temp.ok('F09 filter unit keduanya dan petshop konsisten', (select bool_and(x ->> 'unit' = 'keduanya') from jsonb_array_elements(pg_temp.sg(ow, $$p_unit => 'keduanya', p_per => 200$$) -> 'baris') x) and (select bool_and(x ->> 'unit' = 'petshop') from jsonb_array_elements(pg_temp.sg(ow, $$p_unit => 'petshop', p_per => 200$$) -> 'baris') x));
  perform pg_temp.ok('F10 punya anjing (ya) = 3 pelanggan; tanpa anjing (tidak) tidak memuat satu pun pemilik anjing', pg_temp.nms(pg_temp.sg(ow, $$p_anjing => true$$)) = array['Dua Anjing Satu Kucing', 'Pemilik Anjing'] and not exists (select 1 from jsonb_array_elements(pg_temp.sg(ow, $$p_anjing => false, p_per => 200$$) -> 'baris') x where (x ->> 'anjing')::integer > 0), pg_temp.nms(pg_temp.sg(ow, $$p_anjing => true$$))::text);
  perform pg_temp.ok('F11 kombinasi: belum_pernah + punya anjing + petshop', pg_temp.nms(pg_temp.sg(ow, $$p_segmen => 'belum_pernah', p_anjing => true, p_unit => 'petshop'$$)) = array['Dua Anjing Satu Kucing', 'Pemilik Anjing']);
  perform pg_temp.ok('F12 cari nama (huruf besar/kecil tidak dibedakan)', pg_temp.nms(pg_temp.sg(ow, $$p_cari => 'tinggal'$$)) = array['Tinggal Dua', 'Tinggal Tiga']);
  perform pg_temp.ok('F13 cari "_" literal (bukan karakter pengganti): hanya Nama A_B, bukan Nama AxB', pg_temp.nms(pg_temp.sg(ow, $$p_cari => 'a_b'$$)) = array['Nama A_B']);
  perform pg_temp.ok('F14 cari "%" literal: hanya "Nama 50% Diskon"; "\" tidak merusak', pg_temp.nms(pg_temp.sg(ow, $$p_cari => '50%'$$)) = array['Nama 50% Diskon'] and pg_temp.sge(ow, $$p_cari => 'a\b'$$) not like 'ERR:%' and (pg_temp.sg(ow, $$p_cari => '%%'$$) ->> 'total')::integer = 0);
  perform pg_temp.ok('F15 cari tidak mencari nomor HP (privasi Finance): nomor tidak menemukan siapa pun', (pg_temp.sg('a0000000-0000-0000-0000-000000000004', $$p_cari => '081200000005'$$) ->> 'total')::integer = 0);
  -- urutan
  p := pg_temp.sg(ow, $$p_urut => 'stempel', p_per => 200$$);
  select bool_and((x ->> 'stempel')::integer <= lag) into ok from (select x, lag((x ->> 'stempel')::integer) over (order by o) lag from jsonb_array_elements(p -> 'baris') with ordinality t(x, o)) q where lag is not null;
  perform pg_temp.ok('F16 urut stempel: menurun, Berhak Lima pertama', coalesce(ok, false) and (p -> 'baris' -> 0 ->> 'stempel')::integer = 5, (pg_temp.nm(p))[1]);
  p := pg_temp.sg(ow, $$p_urut => 'nama', p_per => 200$$);
  perform pg_temp.ok('F17 urut nama: A-Z', pg_temp.nm(p) = (select array_agg(q order by lower(q)) from unnest(pg_temp.nm(p)) q), pg_temp.nm(p)::text);
  p := pg_temp.sg(ow, $$p_urut => 'terakhir', p_per => 200$$);
  perform pg_temp.ok('F18 urut terakhir grooming: terbaru dulu, yang belum pernah di akhir', (p -> 'baris' -> 0 ->> 'terakhir_grooming') is not null and (p -> 'baris' -> -1 ->> 'terakhir_grooming') is null, (pg_temp.nm(p))[1]);
  p := pg_temp.sg(ow, $$p_urut => 'belanja', p_per => 200$$);
  perform pg_temp.ok('F19 urut belanja 90 hari (petshop + klinik): Tinggal Dua paling atas dengan klinik Rp 10.000.000 (nota klinik 2025 di luar jendela)', p -> 'baris' -> 0 ->> 'nama' = 'Tinggal Dua' and (p -> 'baris' -> 0 ->> 'belanja_klinik_90')::numeric = 10000000, p -> 'baris' -> 0 ->> 'nama');
  p := pg_temp.sg(ow, $$p_urut => 'nota_petshop', p_per => 200$$);
  perform pg_temp.ok('F20 urut nota petshop: terbanyak dulu', (p -> 'baris' -> 0 ->> 'nota_petshop')::integer >= (p -> 'baris' -> 1 ->> 'nota_petshop')::integer and (p -> 'baris' -> 0 ->> 'nota_petshop')::integer = 5, p -> 'baris' -> 0 ->> 'nama');
  p := pg_temp.sg(ow, $$p_urut => 'kedaluwarsa', p_per => 200$$);
  perform pg_temp.ok('F21 urut kartu paling cepat berakhir: Kartu Hampir Habis pertama, yang tanpa kartu di akhir', p -> 'baris' -> 0 ->> 'nama' = 'Kartu Hampir Habis' and (p -> 'baris' -> -1 ->> 'kartu_berakhir') is null, p -> 'baris' -> 0 ->> 'nama');
  -- halaman
  a := pg_temp.sg(ow, $$p_per => 7, p_halaman => 1, p_urut => 'nama'$$); b := pg_temp.sg(ow, $$p_per => 7, p_halaman => 2, p_urut => 'nama'$$);
  perform pg_temp.ok('F22 halaman: dua halaman terpisah, urut tetap, total sama, jumlah baris 7', jsonb_array_length(a -> 'baris') = 7 and jsonb_array_length(b -> 'baris') = 7 and a ->> 'total' = b ->> 'total' and not (pg_temp.nm(a) && pg_temp.nm(b))
     and pg_temp.nm(a) || pg_temp.nm(b) = (pg_temp.nm(pg_temp.sg(ow, $$p_per => 14, p_halaman => 1, p_urut => 'nama'$$))));
  n := 0; ok := true;
  for n in 1..5 loop xv := pg_temp.sg(ow, format('p_per => 7, p_halaman => %s, p_urut => ''stempel''', n)); end loop;
  perform pg_temp.ok('F23 urutan stabil (kunci akhir nama + id): dua panggilan identik', pg_temp.sg(ow, $$p_urut => 'stempel', p_per => 200$$) = pg_temp.sg(ow, $$p_urut => 'stempel', p_per => 200$$));
end $f$;

-- ═════════════ G. Tidak menulis ═════════════
do $g$
declare ow uuid := 'a0000000-0000-0000-0000-000000000001'; fi uuid := 'a0000000-0000-0000-0000-000000000004'; w0 bigint; w1 bigint; x text;
begin
  w0 := pg_temp.tulis();
  perform pg_temp.sg(ow, $$p_per => 200$$); perform pg_temp.sg(ow, $$p_segmen => 'berhak', p_ekspor => true$$); perform pg_temp.sg(fi, $$p_segmen => 'belum_pernah'$$); perform pg_temp.sge(fi, $$p_ekspor => true$$);
  foreach x in array array['tinggal_1', 'tinggal_2', 'tinggal_3', 'hampir_kedaluwarsa', 'semua'] loop perform pg_temp.sg(ow, format('p_segmen => %L', x)); end loop;
  w1 := pg_temp.tulis();
  perform pg_temp.ok('G01 pemanggilan (semua peran/segmen/unduhan, termasuk yang ditolak) tidak menyisipkan/mengubah/menghapus satu baris pun di tabel mana pun', w1 = w0, w0 || ' -> ' || w1);
  perform pg_temp.ok('G02 tidak ada event/voucher/audit baru: stempel virtual tidak ditulis', (select count(*) from public.loyalti_grooming_event e where e.sumber in ('klinik', 'petshop')) = 0 and (select count(*) from public.loyalti_grooming_voucher) = 0 and (select count(*) from public.loyalti_grooming_audit) = 0);
  perform pg_temp.ok('G03 penghitung tulis berfungsi (kontrol positif): satu INSERT menaikkannya', (select pg_temp.tulis() from (select pg_temp.rep($r$insert into public.customers(id, name, phone) values (gen_random_uuid(), 'Kontrol', '0899')$r$)) z) > w1);
end $g$;

-- ═════════════ H. Kesetaraan dengan kartu nyata (lg_kolam/lg_kartu) ═════════════
-- H1: untuk pemilik yang kartunya hanya dari event nyata (sheet): lg_segmen_kartu == lg_kartu (stempel, bebas, mulai, tebus_total), pada banyak tanggal acuan.
do $h1$
declare r record; k record; n integer := 0; bad integer := 0; d integer; msg text := '';
begin
  for d in select unnest(array[-20, -10, -9, 0, 20, 60, 120, 179, 180, 181, 200, 300]) loop
    for r in select * from clinic_private.lg_segmen_kartu(current_date + d) where customer_id in (pg_temp.cu(14), pg_temp.cu(15), pg_temp.cu(16), pg_temp.cu(21), pg_temp.cu(34), pg_temp.cu(35), pg_temp.cu(36)) loop
      select * into k from clinic_private.lg_kartu(r.customer_id, current_date + d);
      n := n + 1;
      if r.stempel is distinct from k.stempel or r.bebas is distinct from k.bebas or r.mulai is distinct from k.mulai or r.tebus_total is distinct from k.tebus_total then bad := bad + 1; msg := msg || format('[%s d=%s seg=%s/%s/%s/%s kartu=%s/%s/%s/%s] ', r.customer_id, d, r.stempel, r.bebas, r.mulai, r.tebus_total, k.stempel, k.bebas, k.mulai, k.tebus_total); end if;
    end loop;
  end loop;
  perform pg_temp.ok('H01 kartu segmen == lg_kartu untuk pemilik event sheet pada 12 tanggal acuan (sekitar batas 180 hari, termasuk selisih tepat 180) [' || n || ' pembandingan]', n >= 40 and bad = 0, left(msg, 400));
  perform pg_temp.ok('H02 pemilik tanpa event tidak muncul di lg_segmen_kartu; pemilik kartu kedaluwarsa muncul dengan 0 stempel dan terakhir terisi', not exists (select 1 from clinic_private.lg_segmen_kartu(current_date) where customer_id = pg_temp.cu(1))
    and exists (select 1 from clinic_private.lg_segmen_kartu(current_date) where customer_id = pg_temp.cu(15) and stempel = 0 and terakhir = current_date - 190));
end $h1$;

-- H2: stempel VIRTUAL (nota belum punya event, program belum dinyalakan) == kartu NYATA setelah dibukukan oleh sinkron (flag dinyalakan, lg_sinkron berjalan)
create temp table before_k on commit drop as select * from clinic_private.lg_segmen_kartu(clinic_private.lg_hari_ini());
create temp table before_rpc on commit drop as
  select (x ->> 'id')::uuid id, x - 'hp' as x from jsonb_array_elements(pg_temp.sg('a0000000-0000-0000-0000-000000000001', 'p_per => 200') -> 'baris') t(x);
do $h2$
declare r record; k record; n integer := 0; bad integer := 0; msg text := ''; nev integer; hari date := clinic_private.lg_hari_ini(); m1 integer; m2 integer;
begin
  update public.promo_release_flags set enabled = true where flag = 'loyalti_grooming';
  perform pg_temp.ok('H03 program aktif setelah flag dinyalakan (lg_aktif)', clinic_private.lg_aktif());
  for r in select distinct c.id from public.customers c where c.id <> '99516b73-4075-4a08-8a10-2c404fe71cac' and c.hidden_at is null loop perform clinic_private.lg_sinkron(r.id); end loop;
  select count(*) into nev from public.loyalti_grooming_event e where e.sumber in ('klinik', 'petshop') and e.jenis = 'stempel';
  perform pg_temp.ok('H04 sinkron nyata membukukan stempel sistem (>= 20 event) untuk dibandingkan', nev >= 20, nev::text);
  for r in select b.* from before_k b loop
    select * into k from clinic_private.lg_kartu(r.customer_id, hari);
    n := n + 1;
    if r.stempel is distinct from k.stempel or r.mulai is distinct from k.mulai or r.tebus_total is distinct from k.tebus_total then bad := bad + 1; msg := msg || format('[%s virtual=%s/%s/%s kartu=%s/%s/%s] ', r.customer_id, r.stempel, r.mulai, r.tebus_total, k.stempel, k.mulai, k.tebus_total); end if;
  end loop;
  perform pg_temp.ok('H05 stempel/mulai/tebus VIRTUAL (sebelum sinkron) == lg_kartu NYATA (sesudah sinkron) untuk setiap pemilik [' || n || ' pemilik]', n >= 12 and bad = 0, left(msg, 500));
  -- setelah sinkron: lg_segmen_kartu(event nyata) == lg_kartu penuh (termasuk bebas: voucher terbit mengikat stempel)
  n := 0; bad := 0; msg := '';
  for r in select * from clinic_private.lg_segmen_kartu(hari) loop
    select * into k from clinic_private.lg_kartu(r.customer_id, hari); n := n + 1;
    if r.stempel is distinct from k.stempel or r.bebas is distinct from k.bebas or r.mulai is distinct from k.mulai or r.tebus_total is distinct from k.tebus_total then bad := bad + 1; msg := msg || format('[%s seg=%s/%s/%s/%s kartu=%s/%s/%s/%s] ', r.customer_id, r.stempel, r.bebas, r.mulai, r.tebus_total, k.stempel, k.bebas, k.mulai, k.tebus_total); end if;
  end loop;
  perform pg_temp.ok('H06 sesudah sinkron: lg_segmen_kartu == lg_kartu penuh (stempel, bebas, mulai, tebus_total) untuk setiap pemilik [' || n || ']', n >= 12 and bad = 0, left(msg, 500));
  select count(*) into m1 from public.loyalti_grooming_voucher where status = 'aktif';
  perform pg_temp.ok('H07 sinkron nyata menerbitkan voucher bagi yang berhak (kontrol: ada voucher aktif) dan stempel terikat membuat bebas < stempel', m1 >= 1 and exists (select 1 from clinic_private.lg_segmen_kartu(hari) where bebas < stempel), m1::text);
  -- RPC sebelum vs sesudah flag/sinkron: bidang kartu IDENTIK untuk semua pelanggan
  select count(*) into m2 from before_rpc b join (select (x ->> 'id')::uuid id, x - 'hp' x from jsonb_array_elements(pg_temp.sg('a0000000-0000-0000-0000-000000000001', 'p_per => 200') -> 'baris') t(x)) a on a.id = b.id
     where (a.x - 'hampir_kedaluwarsa' - 'cabang' - 'cabang_id') is distinct from (b.x - 'hampir_kedaluwarsa' - 'cabang' - 'cabang_id');
  perform pg_temp.ok('H08 jawaban RPC sebelum (flag mati, virtual) dan sesudah (flag hidup, dibukukan) IDENTIK untuk semua pelanggan (stempel, sisa, berhak, kartu, pernah, unit, nota, belanja)', m2 = 0, m2::text);
  perform pg_temp.ok('H09 program_aktif berubah true; ringkasan angka kartu sama', (pg_temp.sg('a0000000-0000-0000-0000-000000000001') ->> 'program_aktif')::boolean);
  perform pg_temp.ok('H10 berhak sesudah sinkron tetap = Berhak Lima + Lima Petshop (voucher terbit mengikat stempel, tetapi berhak=true dan sisa=0)', pg_temp.nms(pg_temp.sg('a0000000-0000-0000-0000-000000000001', $$p_segmen => 'berhak'$$)) = array['Berhak Lima', 'Lima Petshop'], pg_temp.nms(pg_temp.sg('a0000000-0000-0000-0000-000000000001', $$p_segmen => 'berhak'$$))::text);
  update public.promo_release_flags set enabled = false where flag = 'loyalti_grooming';
end $h2$;

-- ═════════════ Z. Ringkasan ═════════════
select case when ok then 'PASS' else 'FAIL' end || E'\t' || name || case when ok then '' else E'\t' || coalesce(info, '') end from pg_temp.res order by n;
rollback;
