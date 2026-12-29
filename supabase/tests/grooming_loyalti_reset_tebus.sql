-- Reset kartu setelah tebus (migrasi 20261231500000_lg_reset_setelah_tebus.sql). BODY saja: dirangkai oleh scripts/test-lg-reset-tebus-postgres.py dengan prelude (fixture + pembantu)
-- dari supabase/tests/grooming_loyalti.sql (sampai baris '1. Sebelum aktif'). Satu transaksi, selalu ROLLBACK. Semua data fiktif.
-- ATURAN YANG DIUJI (Andri 29 Des 2026: "harusnya dimulai lagi dari 0"): saat voucher loyalti DITEBUS, semua stempel pemilik yang lebih tua dari waktu tebus dan tidak ikut menopang voucher LAIN yang masih aktif
-- DITUTUP (tidak terbawa ke kartu berikutnya). Stempel yang dibayar pada/sesudah waktu transaksi gratis tetap menghitung. Berlaku HANYA untuk tebus baru (penanda reset); tebus lama tidak berubah.
create function pg_temp.hh(p_ago integer, p_hh text) returns timestamptz language sql as $$ select ((current_date - p_ago)::text || ' ' || p_hh || ':00:00+07')::timestamptz $$;
-- satu grooming berbayar (item 1 = 60000 bila tidak ditentukan) pada hari 'ago' jam hh
create function pg_temp.ks(p_cust uuid, p_ago integer, p_hh text, p_item text default '1', p_harga numeric default 60000) returns uuid language sql as $$
  select pg_temp.dk(p_cust, pg_temp.hh(p_ago, p_hh), jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-00000000000' || p_item, 'harga', p_harga))) $$;
create function pg_temp.ln1(p_item text, p_harga numeric, p_qty integer default 1, p_pd numeric default 0) returns jsonb language sql as $$
  select jsonb_build_object('item', 'e0000000-0000-0000-0000-00000000000' || p_item, 'harga', p_harga, 'qty', p_qty, 'pd', p_pd) $$;
-- dokumen penebus: membawa kode voucher ke-p_n milik pemilik; waktu bayar hari 'ago' jam hh
create function pg_temp.tb(p_cust uuid, p_ago integer, p_hh text, p_n integer, p_lines jsonb, p_sub numeric, p_disc numeric) returns uuid language plpgsql as $$
declare i uuid := pg_temp.dk(p_cust, pg_temp.hh(p_ago, p_hh), p_lines); camp text := pg_temp.kodec(p_cust, p_n);
begin
  perform pg_temp.rep(format($r$update public.invoices set campaign_code = %L, voucher_code = (select v.code from public.vouchers v join public.campaign_codes cc on cc.voucher_id = v.id where cc.code = %L), subtotal = %s, discount = %s, total = %s - %s where id = %L$r$,
     camp, camp, p_sub, p_disc, p_sub, p_disc, i));
  return i;
end $$;
-- proses dokumen strict sebagai STAFF; kembalikan 'ok' atau galat
create function pg_temp.strict2(p_doc uuid, p_cust uuid) returns text language plpgsql as $$
declare v_w timestamptz; v_b uuid; v_p uuid;
begin
  select coalesce(i.paid_at, i.created_at), v.branch_id, v.pet_id into v_w, v_b, v_p from public.invoices i join public.visits v on v.id = i.visit_id where i.id = p_doc;
  return pg_temp.qs('a0000000-0000-0000-0000-000000000005'::uuid, format($f$select clinic_private.lg_proses_dok('klinik', %L, %L, %L, %L, %L, true)::text$f$, p_doc, p_cust, v_b, v_p, v_w));
end $$;
-- penanda reset: -1 bila tabel belum ada (RED pada rantai tanpa kandidat tidak boleh mati di sini)
create function pg_temp.nmark(p_cust uuid) returns integer language plpgsql as $$
declare v integer;
begin execute format('select count(*)::integer from public.loyalti_grooming_reset where customer_id = %L', p_cust) into v; return v;
exception when others then return -1; end $$;
create function pg_temp.qb(p_sql text) returns boolean language plpgsql as $$ declare v boolean; begin execute p_sql into v; return coalesce(v, false); exception when others then return false; end $$;
create function pg_temp.sg(p_cust uuid) returns text language sql as $$
  select k.stempel || '/' || k.bebas || '/' || k.tebus_total from clinic_private.lg_segmen_kartu(clinic_private.lg_hari_ini()) k where k.customer_id = p_cust $$;
create function pg_temp.kt(p_cust uuid) returns text language sql as $$
  select k.stempel || '/' || k.bebas || '/' || k.tebus_total from clinic_private.lg_kartu(p_cust, clinic_private.lg_hari_ini()) k $$;

-- program hidup (sama seperti fixture segmen)
update public.promo_release_flags set enabled = true where flag = 'loyalti_grooming';
update public.loyalti_grooming_setting set aktif = true, nilai_min_stempel = 30000, ambang = 6, kedaluwarsa_hari = 180, tanggal_mulai = '2026-01-01', voucher_hari = null,
  item_hitung = array['e0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000004', 'e0000000-0000-0000-0000-000000000005']::uuid[],
  item_gratis = array['e0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000004', 'e0000000-0000-0000-0000-000000000005']::uuid[],
  promo_kecuali = '{}';

-- ═════════════ R1. Mirip Amy: 9 stempel, voucher terbit (5 terikat), tebus; 4 sisa DIBUANG; grooming berbayar sesudahnya mulai dari 1 ═════════════
do $r1$
#variable_conflict use_column
declare cA uuid := pg_temp.c(101); n integer; i uuid; d uuid; r text; st jsonb; lv public.loyalti_grooming_voucher; tw timestamptz;
begin
  for n in 1..9 loop i := pg_temp.ks(cA, 70 - n, '10'); end loop;
  perform pg_temp.sync(cA);
  lv := pg_temp.lv(cA);
  perform pg_temp.ok('R01 fixture: 9 stempel, SATU voucher terbit (5 terikat), 4 stempel bebas (layar lama: 4/5)', pg_temp.s(cA) = 9 and pg_temp.nvc(cA) = 1 and pg_temp.bebas(cA) = 4
    and (select count(*) from public.loyalti_grooming_voucher_stempel s where s.voucher_id = lv.id and s.aktif) = 5, pg_temp.kt(cA));
  d := pg_temp.tb(cA, 0, '11', 1, jsonb_build_array(pg_temp.ln1('1', 60000)), 60000, 60000);
  r := pg_temp.strict2(d, cA);
  perform pg_temp.ok('R02 tebus diproses (voucher, diskon 60000)', r not like 'ERR:%' and (select count(*) from public.loyalti_grooming_event e where e.dokumen_id = d and e.jenis = 'tebus' and e.voucher_id = lv.id) = 1, r);
  perform pg_temp.ok('R03 SESUDAH tebus kartu mulai dari 0: stempel 0, bebas 0 (4 stempel sisa dibuang, tidak terbawa)', pg_temp.kt(cA) = '0/0/1', pg_temp.kt(cA));
  perform pg_temp.ok('R04 kartu versi segmen (satu lintasan semua pemilik) sama: 0/0/1', pg_temp.sg(cA) = '0/0/1', coalesce(pg_temp.sg(cA), 'null'));
  perform pg_temp.ok('R05 satu penanda reset tercatat untuk tebus ini: sebab tebus, pemilik dan voucher sama dengan peristiwanya', pg_temp.nmark(cA) = 1 and pg_temp.qb(format($q$select exists (select 1 from public.loyalti_grooming_reset r join public.loyalti_grooming_event e on e.id = r.tebus_event_id where r.customer_id = %L and r.sebab = 'tebus' and r.customer_id = e.customer_id and r.voucher_id = e.voucher_id and e.dokumen_id = %L)$q$, cA, d)), pg_temp.nmark(cA)::text);
  i := pg_temp.ks(cA, 0, '12'); perform pg_temp.sync(cA);
  perform pg_temp.ok('R06 grooming berbayar SESUDAH tebus menghitung: kartu 1/1', pg_temp.kt(cA) = '1/1/1' and pg_temp.sg(cA) = '1/1/1', pg_temp.kt(cA) || ' ' || coalesce(pg_temp.sg(cA), 'null'));
  st := pg_temp.j('a0000000-0000-0000-0000-000000000005', format($f$select public.loyalti_grooming_status(%L)::text$f$, cA));
  perform pg_temp.ok('R07 layar (RPC status): stempel 1, bebas 1, menuju voucher 4, tidak berhak, ambang 6', (st ->> 'stempel')::integer = 1 and (st ->> 'bebas')::integer = 1 and (st ->> 'menuju_voucher')::integer = 4
    and (st ->> 'berhak')::boolean = false and (st ->> 'ambang')::integer = 6, st::text);
end $r1$;

-- ═════════════ R2. Stempel di dokumen penebus yang SAMA (hewan kedua yang dibayar) menghitung; hewan yang digratiskan tidak ═════════════
do $r2$
#variable_conflict use_column
declare cA uuid := pg_temp.c(102); n integer; i uuid; d uuid; r text;
begin
  for n in 1..7 loop i := pg_temp.ks(cA, 70 - n, '10'); end loop;
  perform pg_temp.sync(cA);
  d := pg_temp.tb(cA, 0, '11', 1, jsonb_build_array(pg_temp.ln1('1', 60000), pg_temp.ln1('2', 100000)), 160000, 60000);
  r := pg_temp.strict2(d, cA);
  perform pg_temp.ok('R10 nota tebus dengan dua hewan: yang termurah gratis, yang kedua DIBAYAR dan mendapat stempel (satu nota)', r not like 'ERR:%'
    and (select count(*) from public.loyalti_grooming_event e where e.dokumen_id = d and e.jenis = 'tebus') = 1 and (select count(*) from public.loyalti_grooming_event e where e.dokumen_id = d and e.jenis = 'stempel') = 1, r);
  perform pg_temp.ok('R11 kartu sesudah tebus = hanya stempel hewan berbayar nota itu (1/1); 2 sisa lama dibuang', pg_temp.kt(cA) = '1/1/1' and pg_temp.sg(cA) = '1/1/1', pg_temp.kt(cA));
end $r2$;
-- urutan baris dibalik: hewan yang DIBAYAR ditulis lebih dulu, jadi stempelnya tercatat SEBELUM peristiwa tebus di nota yang sama
do $r2b$
#variable_conflict use_column
declare cA uuid := pg_temp.c(117); n integer; i uuid; d uuid; r text;
begin
  for n in 1..7 loop i := pg_temp.ks(cA, 70 - n, '10'); end loop;
  perform pg_temp.sync(cA);
  d := pg_temp.tb(cA, 0, '11', 1, jsonb_build_array(pg_temp.ln1('2', 100000), pg_temp.ln1('1', 60000)), 160000, 60000);
  r := pg_temp.strict2(d, cA);
  perform pg_temp.ok('R12 fixture: stempel hewan berbayar tercatat sebelum peristiwa tebus nota yang sama', r not like 'ERR:%' and (select s.created_at < t.created_at from public.loyalti_grooming_event s, public.loyalti_grooming_event t where s.dokumen_id = d and t.dokumen_id = d and s.jenis = 'stempel' and t.jenis = 'tebus'), r);
  perform pg_temp.ok('R13 stempel hewan berbayar di nota gratis TETAP menghitung apa pun urutan barisnya (1/1/1; buku besar dan segmen)', pg_temp.kt(cA) = '1/1/1' and pg_temp.sg(cA) = '1/1/1', pg_temp.kt(cA) || ' ' || coalesce(pg_temp.sg(cA), 'null'));
end $r2b$;

-- ═════════════ R3. Siklus berikutnya: lima stempel baru menerbitkan voucher KEDUA yang hanya mengikat stempel baru ═════════════
do $r3$
#variable_conflict use_column
declare cA uuid := pg_temp.c(103); n integer; i uuid; d uuid; r text; lv2 public.loyalti_grooming_voucher; tw timestamptz;
begin
  for n in 1..8 loop i := pg_temp.ks(cA, 70 - n, '10'); end loop;
  perform pg_temp.sync(cA);
  d := pg_temp.tb(cA, 0, '09', 1, jsonb_build_array(pg_temp.ln1('1', 60000)), 60000, 60000);
  r := pg_temp.strict2(d, cA);
  select e.waktu into tw from public.loyalti_grooming_event e where e.dokumen_id = d and e.jenis = 'tebus';
  for n in 1..4 loop i := pg_temp.ks(cA, 0, (9 + n)::text); end loop; perform pg_temp.sync(cA);
  perform pg_temp.ok('R20 empat stempel baru sesudah tebus: kartu 4/4, belum ada voucher baru (hanya yang sudah ditebus)', pg_temp.kt(cA) = '4/4/1' and pg_temp.nvc(cA) = 1, pg_temp.kt(cA) || ' nv=' || pg_temp.nvc(cA));
  i := pg_temp.ks(cA, 0, '14'); perform pg_temp.sync(cA);
  lv2 := pg_temp.lv(cA, 2);
  perform pg_temp.ok('R21 stempel baru ke-5: voucher KEDUA terbit, bebas 0', pg_temp.nvc(cA) = 2 and lv2.id is not null and pg_temp.bebas(cA) = 0, pg_temp.kt(cA) || ' nv=' || pg_temp.nvc(cA));
  perform pg_temp.ok('R22 voucher kedua mengikat TEPAT lima stempel baru (semua lebih baru dari waktu tebus); stempel lama tidak ikut terikat',
    (select count(*) from public.loyalti_grooming_voucher_stempel s where s.voucher_id = lv2.id and s.aktif) = 5
    and not exists (select 1 from public.loyalti_grooming_voucher_stempel s join public.loyalti_grooming_event e on e.id = s.event_id where s.voucher_id = lv2.id and e.waktu <= tw), pg_temp.kt(cA));
end $r3$;

-- ═════════════ R4. Idempoten: proses ulang dokumen tebus, sinkron berulang ═════════════
do $r4$
#variable_conflict use_column
declare cA uuid := pg_temp.c(104); n integer; i uuid; d uuid; r text; k1 text; ne integer; nm integer;
begin
  for n in 1..9 loop i := pg_temp.ks(cA, 70 - n, '10'); end loop;
  perform pg_temp.sync(cA);
  d := pg_temp.tb(cA, 0, '11', 1, jsonb_build_array(pg_temp.ln1('1', 60000)), 60000, 60000);
  r := pg_temp.strict2(d, cA);
  i := pg_temp.ks(cA, 0, '12'); perform pg_temp.sync(cA);
  k1 := pg_temp.kt(cA); ne := (select count(*) from public.loyalti_grooming_event where customer_id = cA); nm := pg_temp.nmark(cA);
  r := pg_temp.strict2(d, cA);
  perform pg_temp.sync(cA); perform pg_temp.sync(cA);
  perform pg_temp.qs('a0000000-0000-0000-0000-000000000005'::uuid, format($f$select clinic_private.lg_sinkron(%L, %L)::text$f$, cA, d));
  perform pg_temp.ok('R30 proses ulang dokumen tebus + sinkron berulang: kartu, jumlah event, jumlah penanda IDENTIK', k1 = '1/1/1' and pg_temp.kt(cA) = k1 and (select count(*) from public.loyalti_grooming_event where customer_id = cA) = ne and pg_temp.nmark(cA) = nm and nm = 1,
     k1 || ' -> ' || pg_temp.kt(cA) || ' mark=' || pg_temp.nmark(cA));
end $r4$;

-- ═════════════ R5. Void dokumen penebus: stempel kembali (turunan), tebus ulang menutup sisa lagi ═════════════
do $r5$
#variable_conflict use_column
declare cA uuid := pg_temp.c(105); n integer; i uuid; d uuid; d2 uuid; r text;
begin
  for n in 1..9 loop i := pg_temp.ks(cA, 70 - n, '10'); end loop;
  perform pg_temp.sync(cA);
  d := pg_temp.tb(cA, 0, '11', 1, jsonb_build_array(pg_temp.ln1('1', 60000)), 60000, 60000);
  r := pg_temp.strict2(d, cA);
  perform pg_temp.ok('R40 setelah tebus: 0/0/1', pg_temp.kt(cA) = '0/0/1', pg_temp.kt(cA));
  perform pg_temp.rep(format($r$update public.invoices set voided_at = now() where id = %L$r$, d));
  perform pg_temp.ok('R41 void dokumen penebus: kode bebas lagi, 9 stempel kembali (5 terikat + 4 bebas), tidak ada yang hilang', pg_temp.kt(cA) = '9/4/0' and pg_temp.sg(cA) = '9/4/0', pg_temp.kt(cA));
  d2 := pg_temp.tb(cA, 0, '13', 1, jsonb_build_array(pg_temp.ln1('1', 60000)), 60000, 60000);
  r := pg_temp.strict2(d2, cA);
  perform pg_temp.ok('R42 tebus ulang dengan kode yang sama pada dokumen baru: kembali 0/0/1 dan penanda kedua tercatat (satu per peristiwa tebus)', r not like 'ERR:%' and pg_temp.kt(cA) = '0/0/1' and pg_temp.nmark(cA) = 2, r || ' ' || pg_temp.kt(cA) || ' mark=' || pg_temp.nmark(cA));
end $r5$;
do $r5b$
#variable_conflict use_column
declare cA uuid := pg_temp.c(118); n integer; i uuid; d uuid; d2 uuid; r text;
begin
  for n in 1..7 loop i := pg_temp.ks(cA, 70 - n, '10'); end loop;
  perform pg_temp.sync(cA);
  d := pg_temp.tb(cA, 0, '08', 1, jsonb_build_array(pg_temp.ln1('1', 60000)), 60000, 60000);
  r := pg_temp.strict2(d, cA);
  perform pg_temp.rep(format($r$update public.invoices set voided_at = now() where id = %L$r$, d));
  i := pg_temp.ks(cA, 0, '09'); perform pg_temp.sync(cA);
  perform pg_temp.ok('R43 nota gratis di-void lalu satu grooming berbayar: 8 stempel, 3 bebas', pg_temp.kt(cA) = '8/3/0', pg_temp.kt(cA));
  d2 := pg_temp.tb(cA, 0, '10', 1, jsonb_build_array(pg_temp.ln1('1', 60000)), 60000, 60000);
  r := pg_temp.strict2(d2, cA);
  perform pg_temp.ok('R44 kode ditebus lagi di nota LAIN: batas = nota yang baru (bukan nota yang di-void), kartu 0/0/1', r not like 'ERR:%' and pg_temp.kt(cA) = '0/0/1' and pg_temp.sg(cA) = '0/0/1', r || ' ' || pg_temp.kt(cA));
end $r5b$;

-- ═════════════ R6. Dua pemilik independen ═════════════
do $r6$
#variable_conflict use_column
declare cA uuid := pg_temp.c(106); cB uuid := pg_temp.c(107); n integer; i uuid; d uuid; r text; kb text;
begin
  for n in 1..9 loop i := pg_temp.ks(cA, 70 - n, '10'); end loop;
  for n in 1..8 loop i := pg_temp.ks(cB, 70 - n, '10'); end loop;
  perform pg_temp.sync(cA); perform pg_temp.sync(cB);
  kb := pg_temp.kt(cB);
  d := pg_temp.tb(cA, 0, '11', 1, jsonb_build_array(pg_temp.ln1('1', 60000)), 60000, 60000);
  r := pg_temp.strict2(d, cA);
  perform pg_temp.ok('R50 pemilik A menebus: kartu A 0/0/1; kartu pemilik B (8 stempel, 1 voucher belum ditebus) TIDAK berubah', pg_temp.kt(cA) = '0/0/1' and pg_temp.kt(cB) = kb and kb = '8/3/0' and pg_temp.nvc(cB) = 1 and pg_temp.nmark(cB) = 0,
     pg_temp.kt(cA) || ' | ' || pg_temp.kt(cB) || ' mark B=' || pg_temp.nmark(cB));
  perform pg_temp.ok('R51 segmen: kedua kartu sama dengan lg_kartu', pg_temp.sg(cA) = pg_temp.kt(cA) and pg_temp.sg(cB) = pg_temp.kt(cB), pg_temp.sg(cA) || ' ' || pg_temp.sg(cB));
end $r6$;

-- ═════════════ R7. Dua voucher belum ditebus: tebus yang pertama TIDAK membuang stempel penopang voucher kedua ═════════════
do $r7$
#variable_conflict use_column
declare cA uuid := pg_temp.c(108); n integer; i uuid; d uuid; d2 uuid; r text;
begin
  for n in 1..10 loop i := pg_temp.ks(cA, 70 - n, '10'); end loop;
  perform pg_temp.sync(cA);
  perform pg_temp.ok('R60 fixture: 10 stempel, DUA voucher, semua terikat', pg_temp.nvc(cA) = 2 and pg_temp.kt(cA) = '10/0/0', pg_temp.kt(cA));
  d := pg_temp.tb(cA, 0, '11', 1, jsonb_build_array(pg_temp.ln1('1', 60000)), 60000, 60000);
  r := pg_temp.strict2(d, cA);
  perform pg_temp.ok('R61 tebus voucher pertama: lima stempel voucher pertama keluar, lima stempel voucher KEDUA tetap (terikat): 5/0/1, voucher kedua masih dapat ditebus (buku besar dan segmen)', r not like 'ERR:%' and pg_temp.kt(cA) = '5/0/1' and pg_temp.sg(cA) = '5/0/1', r || ' ' || pg_temp.kt(cA) || ' ' || coalesce(pg_temp.sg(cA), 'null'));
  d2 := pg_temp.tb(cA, 0, '12', 2, jsonb_build_array(pg_temp.ln1('1', 60000)), 60000, 60000);
  r := pg_temp.strict2(d2, cA);
  perform pg_temp.ok('R62 tebus voucher kedua: kartu 0/0/2', r not like 'ERR:%' and pg_temp.kt(cA) = '0/0/2' and pg_temp.sg(cA) = '0/0/2' and pg_temp.nmark(cA) = 2, r || ' ' || pg_temp.kt(cA));
end $r7$;

-- ═════════════ R7b. Voucher kedua DIBATALKAN Owner sebelum tebus pertama: stempelnya bebas (tidak lagi penopang aktif) -> ikut tertutup saat tebus ═════════════
do $r7b$
#variable_conflict use_column
declare cA uuid := pg_temp.c(113); n integer; i uuid; d uuid; r text; k2 text; x text;
begin
  for n in 1..10 loop i := pg_temp.ks(cA, 70 - n, '10'); end loop;
  perform pg_temp.sync(cA);
  k2 := pg_temp.kodec(cA, 2);
  x := pg_temp.qs('a0000000-0000-0000-0000-000000000001'::uuid, format($f$select public.loyalti_grooming_batalkan(%L, 'uji batal voucher kedua', 'kunci-reset-0001')::text$f$, k2));
  perform pg_temp.ok('R63a Owner membatalkan voucher kedua: lima stempelnya bebas lagi (10/5/0)', x not like 'ERR:%' and pg_temp.kt(cA) = '10/5/0', x || ' ' || pg_temp.kt(cA));
  d := pg_temp.tb(cA, 0, '11', 1, jsonb_build_array(pg_temp.ln1('1', 60000)), 60000, 60000);
  r := pg_temp.strict2(d, cA);
  perform pg_temp.ok('R63b tebus voucher pertama: stempel bekas voucher yang dibatalkan BUKAN penopang aktif, jadi sisa lama: kartu 0/0/1 (buku besar dan segmen)', r not like 'ERR:%' and pg_temp.kt(cA) = '0/0/1' and pg_temp.sg(cA) = '0/0/1', r || ' ' || pg_temp.kt(cA) || ' ' || coalesce(pg_temp.sg(cA), 'null'));
end $r7b$;

-- ═════════════ R8. Stempel dibatalkan: tidak menghitung, tidak muncul lagi ═════════════
do $r8$
#variable_conflict use_column
declare cA uuid := pg_temp.c(109); n integer; i uuid; d uuid; r text; e1 uuid; e2 uuid;
begin
  for n in 1..8 loop i := pg_temp.ks(cA, 70 - n, '10'); end loop;
  perform pg_temp.sync(cA);
  select e.id into e1 from public.loyalti_grooming_event e where e.customer_id = cA and e.jenis = 'stempel' order by e.waktu desc, e.id limit 1;
  update public.loyalti_grooming_event set batal_at = now(), batal_alasan = 'uji' where id = e1;
  perform pg_temp.ok('R70 stempel sisa dibatalkan sebelum tebus: kartu 7/2/0', pg_temp.kt(cA) = '7/2/0', pg_temp.kt(cA));
  d := pg_temp.tb(cA, 0, '11', 1, jsonb_build_array(pg_temp.ln1('1', 60000)), 60000, 60000);
  r := pg_temp.strict2(d, cA);
  perform pg_temp.ok('R71 setelah tebus: 0/0/1, stempel batal tidak hidup lagi', r not like 'ERR:%' and pg_temp.kt(cA) = '0/0/1', r || ' ' || pg_temp.kt(cA));
  i := pg_temp.ks(cA, 0, '12'); perform pg_temp.sync(cA);
  select e.id into e2 from public.loyalti_grooming_event e where e.customer_id = cA and e.jenis = 'stempel' order by e.waktu desc, e.id limit 1;
  perform pg_temp.ok('R72 stempel baru sesudah tebus: 1/1/1', pg_temp.kt(cA) = '1/1/1', pg_temp.kt(cA));
  update public.loyalti_grooming_event set batal_at = now(), batal_alasan = 'uji' where id = e2;
  perform pg_temp.ok('R73 stempel baru itu dibatalkan: kembali 0/0/1 (stempel lama tertutup tidak hidup lagi)', pg_temp.kt(cA) = '0/0/1' and pg_temp.sg(cA) = '0/0/1', pg_temp.kt(cA));
end $r8$;

-- ═════════════ R9. Tebus LAMA (tanpa penanda) tidak berubah; pembersihan data = menambah penanda ═════════════
do $r9$
#variable_conflict use_column
declare cA uuid := pg_temp.c(110); n integer; i uuid; d uuid; r text; v_off text; te uuid; lvid uuid;
begin
  for n in 1..9 loop i := pg_temp.ks(cA, 70 - n, '10'); end loop;
  perform pg_temp.sync(cA);
  v_off := pg_temp.sx('alter table public.loyalti_grooming_event disable trigger lg_reset_tebus');
  d := pg_temp.tb(cA, 0, '11', 1, jsonb_build_array(pg_temp.ln1('1', 60000)), 60000, 60000);
  r := pg_temp.strict2(d, cA);
  perform pg_temp.sx('alter table public.loyalti_grooming_event enable trigger lg_reset_tebus');
  perform pg_temp.ok('R80 tebus tanpa penanda (menyerupai tebus lama): perilaku LAMA, 4 stempel sisa tetap ada (4/4/1) dan tidak ada penanda', r not like 'ERR:%' and pg_temp.kt(cA) = '4/4/1' and pg_temp.sg(cA) = '4/4/1' and pg_temp.nmark(cA) <= 0,
     coalesce(v_off, 'trigger off') || ' ' || pg_temp.kt(cA) || ' mark=' || pg_temp.nmark(cA));
  select e.id, e.voucher_id into te, lvid from public.loyalti_grooming_event e where e.dokumen_id = d and e.jenis = 'tebus';
  r := pg_temp.sx(format($f$insert into public.loyalti_grooming_reset(customer_id, voucher_id, akar_dok, tebus_event_id, nota, sebab, catatan) select e.customer_id, e.voucher_id, e.dokumen_id, e.id, clinic_private.lg_potret_tutup(e.customer_id, e.voucher_id, e.dokumen_id, e.created_at), 'pembersihan', 'uji' from public.loyalti_grooming_event e where e.id = %L$f$, te));
  perform pg_temp.ok('R81 pembersihan: satu baris penanda untuk tebus lama menutup sisa: 0/0/1 (segmen sama)', r is null and pg_temp.kt(cA) = '0/0/1' and pg_temp.sg(cA) = '0/0/1', coalesce(r, 'ok') || ' ' || pg_temp.kt(cA));
end $r9$;

-- ═════════════ R10. Tebus impor (tanpa voucher) tetap aturan lama ═════════════
do $r10$
#variable_conflict use_column
declare cA uuid := pg_temp.c(111); n integer;
begin
  for n in 1..7 loop
    insert into public.loyalti_grooming_event(customer_id, sumber, unit_ke, tanggal, waktu, jenis, kunci_impor) values (cA, 'impor', 1, (current_date - 100 + n), pg_temp.hh(100 - n, '10'), 'stempel', 'uji-reset-s' || n);
  end loop;
  insert into public.loyalti_grooming_event(customer_id, sumber, unit_ke, tanggal, waktu, jenis, kunci_impor) values (cA, 'impor', 1, (current_date - 90), pg_temp.hh(90, '10'), 'tebus', 'uji-reset-t1');
  perform pg_temp.ok('R90 tebus impor (tanpa voucher): aturan lama, lima stempel tertua keluar, 2 sisa tetap (2/2/1); tidak ada penanda', pg_temp.kt(cA) = '2/2/1' and pg_temp.sg(cA) = '2/2/1' and pg_temp.nmark(cA) <= 0, pg_temp.kt(cA) || ' mark=' || pg_temp.nmark(cA));
end $r10$;

-- ═════════════ R11. Tabel penanda: terkunci dari klien, tidak dapat diubah/dihapus, dipagari Admin Online ═════════════
do $r11$
#variable_conflict use_column
declare v text; te uuid;
begin
  perform pg_temp.ok('R100 tabel loyalti_grooming_reset ada, RLS hidup, klien (authenticated/anon/service_role) tanpa hak apa pun',
    to_regclass('public.loyalti_grooming_reset') is not null
    and coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.loyalti_grooming_reset')), false)
    and not has_table_privilege('authenticated', to_regclass('public.loyalti_grooming_reset'), 'select, insert, update, delete')
    and not has_table_privilege('anon', to_regclass('public.loyalti_grooming_reset'), 'select, insert, update, delete')
    and not has_table_privilege('service_role', to_regclass('public.loyalti_grooming_reset'), 'select, insert, update, delete'), '');
  begin execute 'select tebus_event_id from public.loyalti_grooming_reset limit 1' into te; exception when others then te := null; end;
  v := pg_temp.sx(format($f$update public.loyalti_grooming_reset set catatan = 'ubah' where tebus_event_id = %L$f$, te));
  perform pg_temp.ok('R101 UPDATE penanda ditolak (LG_JEJAK) bahkan untuk superuser', v like 'ERR:42501:LG_JEJAK%', coalesce(v, 'null'));
  v := pg_temp.sx(format($f$delete from public.loyalti_grooming_reset where tebus_event_id = %L$f$, te));
  perform pg_temp.ok('R102 DELETE penanda ditolak (LG_JEJAK)', v like 'ERR:42501:LG_JEJAK%', coalesce(v, 'null'));
  v := pg_temp.q('a0000000-0000-0000-0000-000000000001', 'select count(*)::text from public.loyalti_grooming_reset');
  perform pg_temp.ok('R103 Owner (authenticated) tidak dapat membaca tabel langsung', v like 'ERR:42501%', coalesce(v, 'null'));
  perform pg_temp.ok('R104 pagar Admin Online: pemicu tulis + kebijakan baca ada pada tabel penanda', exists (select 1 from pg_trigger g where g.tgrelid = to_regclass('public.loyalti_grooming_reset') and g.tgname = 'zz_admin_online_write_fence')
    and exists (select 1 from pg_policy p where p.polrelid = to_regclass('public.loyalti_grooming_reset') and p.polname = 'admin_online_fence_r'), '');
  perform pg_temp.ok('R105 hanya tebus ber-voucher punya penanda (tidak ada untuk stempel/abaikan/impor) dan setiap tebus ber-voucher punya tepat satu (per voucher dan nota asal)',
    pg_temp.qb($q$select exists (select 1 from public.loyalti_grooming_reset)$q$)
    and pg_temp.qb($q$select not exists (select 1 from public.loyalti_grooming_reset r join public.loyalti_grooming_event e on e.id = r.tebus_event_id where e.jenis <> 'tebus' or e.voucher_id is null)$q$)
    and pg_temp.qb($q$select not exists (select 1 from public.loyalti_grooming_event e where e.jenis = 'tebus' and e.voucher_id is not null and (select count(*) from public.loyalti_grooming_reset r where r.voucher_id = e.voucher_id and r.akar_dok = clinic_private.lg_akar_dok(e.dokumen_id)) <> 1)$q$), '');
end $r11$;

-- ═════════════ R12. Fungsi: DEFINER, STABLE, search_path kosong, tanpa hak klien; memuat aturan baru; sinyal tak berubah ═════════════
do $r12$
declare f text;
begin
  foreach f in array array['clinic_private.lg_kolam(uuid,date)', 'clinic_private.lg_segmen_kartu(date)'] loop
    perform pg_temp.ok('R110 ' || f || ': DEFINER, STABLE, search_path kosong, tanpa EXECUTE klien/public, memakai lg_tutup',
      coalesce((select p.prosecdef and p.provolatile = 's' and array_to_string(p.proconfig, ',') like '%search_path=""%' and position('lg_tutup(' in p.prosrc) > 0
                and not has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute')
                and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0)
           from pg_proc p where p.oid = to_regprocedure(f)), false));
  end loop;
  foreach f in array array['lg_akar_dok(uuid)', 'lg_dok_hidup(uuid)', 'lg_stempel_mati(public.loyalti_grooming_event)', 'lg_potret_tutup(uuid,uuid,uuid,timestamptz)', 'lg_tutup(uuid)', 'lg_segmen_virtual_sisa()', 'lg_reset_tebus()'] loop
    perform pg_temp.ok('R111 clinic_private.' || f || ': DEFINER, search_path kosong, tanpa EXECUTE klien/public',
      coalesce((select p.prosecdef and array_to_string(p.proconfig, ',') like '%search_path=""%' and not has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')
                and not has_function_privilege('service_role', p.oid, 'execute') and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0)
           from pg_proc p where p.oid = to_regprocedure('clinic_private.' || f)), false));
  end loop;
end $r12$;

-- ═════════════ R13. Dokumen lunas lama yang BELUM tercatat: alur nyata (komit -> sinkron di bawah kunci pemilik) mencatatnya SEBELUM nota penebus, sehingga ikut tertutup ═════════════
do $r13$
#variable_conflict use_column
declare cA uuid := pg_temp.c(112); n integer; i uuid; d uuid; r text; k0 text;
begin
  for n in 1..5 loop i := pg_temp.ks(cA, 70 - n, '10'); end loop;
  perform pg_temp.sync(cA);
  i := pg_temp.ks(cA, 20, '10'); i := pg_temp.ks(cA, 19, '10');
  d := pg_temp.tb(cA, 0, '11', 1, jsonb_build_array(pg_temp.ln1('1', 60000)), 60000, 60000);
  r := pg_temp.qs('a0000000-0000-0000-0000-000000000005'::uuid, format($f$select clinic_private.lg_sinkron(%L, %L)::text$f$, cA, d));
  perform pg_temp.ok('R140 komit nyata: sinkron memproses dua dokumen lama (dibayar SEBELUM tebus) lebih dulu, lalu tebus: kartu 0/0/1 (buku besar dan segmen), tidak ada voucher baru', r not like 'ERR:%' and pg_temp.kt(cA) = '0/0/1' and pg_temp.sg(cA) = '0/0/1' and pg_temp.nvc(cA) = 1,
     r || ' ' || pg_temp.kt(cA) || ' ' || coalesce(pg_temp.sg(cA), 'null') || ' nv=' || pg_temp.nvc(cA));
end $r13$;

-- ═════════════ R13b. Waktu bayar SAMA (jam yang sama): yang tercatat SESUDAH tebus menghitung, yang tercatat sebelumnya tertutup ═════════════
do $r13b$
#variable_conflict use_column
declare cA uuid := pg_temp.c(114); n integer; i uuid; d uuid; r text;
begin
  for n in 1..5 loop i := pg_temp.ks(cA, 70 - n, '10'); end loop;
  i := pg_temp.ks(cA, 0, '11'); perform pg_temp.sync(cA);
  perform pg_temp.ok('R145 fixture: 6 stempel (satu pada jam 11 hari ini), voucher terbit', pg_temp.kt(cA) = '6/1/0' and pg_temp.nvc(cA) = 1, pg_temp.kt(cA));
  d := pg_temp.tb(cA, 0, '11', 1, jsonb_build_array(pg_temp.ln1('1', 60000)), 60000, 60000);
  r := pg_temp.strict2(d, cA);
  perform pg_temp.ok('R146 tebus pada jam yang sama dengan stempel yang sudah tercatat: stempel itu tertutup (0/0/1)', r not like 'ERR:%' and pg_temp.kt(cA) = '0/0/1' and pg_temp.sg(cA) = '0/0/1', r || ' ' || pg_temp.kt(cA));
  i := pg_temp.ks(cA, 0, '11');
  perform pg_temp.ok('R146b dokumen lunas jam yang sama yang BELUM dibukukan (stempel virtual di layar Segmen): dihitung untuk kartu baru (1/1/1)', pg_temp.sg(cA) = '1/1/1' and pg_temp.kt(cA) = '0/0/1', coalesce(pg_temp.sg(cA), 'null') || ' ' || pg_temp.kt(cA));
  perform pg_temp.sync(cA);
  perform pg_temp.ok('R147 grooming berbayar jam yang sama tetapi dicatat SESUDAH tebus: menghitung (1/1/1)', pg_temp.kt(cA) = '1/1/1' and pg_temp.sg(cA) = '1/1/1', pg_temp.kt(cA) || ' ' || coalesce(pg_temp.sg(cA), 'null'));
end $r13b$;

-- ═════════════ R15. Nota penebus DIKOREKSI belakangan (baris nota diganti; peristiwa tebus ditulis ulang): stempel yang dibayar di antara tebus dan koreksi TIDAK hilang ═════════════
do $r15$
#variable_conflict use_column
declare cA uuid := pg_temp.c(115); n integer; i uuid; d uuid; r text; b1 timestamptz; nb integer;
begin
  for n in 1..8 loop i := pg_temp.ks(cA, 70 - n, '10'); end loop;
  perform pg_temp.sync(cA);
  d := pg_temp.tb(cA, 0, '08', 1, jsonb_build_array(pg_temp.ln1('1', 60000)), 60000, 60000);
  r := pg_temp.strict2(d, cA);
  select e.created_at into b1 from public.loyalti_grooming_event e where e.dokumen_id = d and e.jenis = 'tebus';
  i := pg_temp.ks(cA, 0, '09'); i := pg_temp.ks(cA, 0, '10'); perform pg_temp.sync(cA);
  perform pg_temp.ok('R160 fixture: 3 sisa lama tertutup, dua grooming berbayar sesudah tebus (2/2/1)', r not like 'ERR:%' and pg_temp.kt(cA) = '2/2/1', r || ' ' || pg_temp.kt(cA));
  perform pg_temp.rep(format($r$update public.invoice_items set id = gen_random_uuid() where invoice_id = %L$r$, d));   -- koreksi tagihan: baris yang sama, id baru
  r := pg_temp.strict2(d, cA);
  perform pg_temp.ok('R161 koreksi: peristiwa tebus lama ditandai batal, yang baru sah (dua peristiwa, satu hidup)', r not like 'ERR:%'
    and (select count(*) from public.loyalti_grooming_event e where e.dokumen_id = d and e.jenis = 'tebus') = 2 and (select count(*) from public.loyalti_grooming_event e where e.dokumen_id = d and e.jenis = 'tebus' and e.batal_at is null and e.created_at > b1) = 1, r);
  perform pg_temp.ok('R162 dua grooming berbayar sesudah tebus asli TETAP menghitung setelah nota gratis dikoreksi, sisa lama tetap tertutup (2/2/1; buku besar dan segmen)', pg_temp.kt(cA) = '2/2/1' and pg_temp.sg(cA) = '2/2/1', pg_temp.kt(cA) || ' ' || coalesce(pg_temp.sg(cA), 'null'));
end $r15$;

-- ═════════════ R16. Stempel BARU sesudah tebus dan voucher KEDUA yang sudah terbit sebelumnya: void penebus mengembalikan semuanya, kode kedua tetap dapat ditebus ═════════════
do $r16$
#variable_conflict use_column
declare cA uuid := pg_temp.c(116); n integer; i uuid; d uuid; d2 uuid; r text; k2 text;
begin
  for n in 1..12 loop i := pg_temp.ks(cA, 70 - n, '10'); end loop;
  perform pg_temp.sync(cA); k2 := pg_temp.kodec(cA, 2);
  d := pg_temp.tb(cA, 0, '08', 1, jsonb_build_array(pg_temp.ln1('1', 60000)), 60000, 60000);
  r := pg_temp.strict2(d, cA);
  perform pg_temp.ok('R170 12 stempel, dua voucher; tebus pertama: 2 sisa bebas tertutup, lima penopang voucher kedua tetap (5/0/1), kode kedua masih aktif', r not like 'ERR:%' and pg_temp.kt(cA) = '5/0/1' and pg_temp.sg(cA) = '5/0/1' and (pg_temp.lv(cA, 2)).status = 'aktif', r || ' ' || pg_temp.kt(cA));
  i := pg_temp.ks(cA, 0, '09'); perform pg_temp.sync(cA);
  perform pg_temp.ok('R171 grooming berbayar sesudahnya: bebas 1, total 6, tidak ada voucher ketiga', pg_temp.kt(cA) = '6/1/1' and pg_temp.nvc(cA) = 2, pg_temp.kt(cA));
  perform pg_temp.rep(format($r$update public.invoices set voided_at = now() where id = %L$r$, d));
  perform pg_temp.sync(cA);
  perform pg_temp.ok('R172 void nota penebus: semua 13 stempel kembali (3 bebas), tidak ada voucher ketiga, kode pertama dan kedua aktif', pg_temp.kt(cA) = '13/3/0' and pg_temp.sg(cA) = '13/3/0' and pg_temp.nvc(cA) = 2
    and (pg_temp.lv(cA, 1)).status = 'aktif' and (pg_temp.lv(cA, 2)).status = 'aktif', pg_temp.kt(cA));
  d2 := pg_temp.tb(cA, 0, '12', 2, jsonb_build_array(pg_temp.ln1('1', 60000)), 60000, 60000);
  r := pg_temp.strict2(d2, cA);
  perform pg_temp.ok('R173 kode KEDUA dapat ditebus; kode pertama (bebas lagi) tetap ditopang lima stempelnya: 5/0/1', r not like 'ERR:%' and pg_temp.kt(cA) = '5/0/1' and pg_temp.sg(cA) = '5/0/1', r || ' ' || pg_temp.kt(cA));
end $r16$;

-- ═════════════ R14. Kesetaraan lg_kartu (buku besar) dan lg_segmen_kartu (satu lintasan) untuk SEMUA pemilik uji ═════════════
do $r14$
declare n integer;
begin
  select count(*) into n from clinic_private.lg_segmen_kartu(clinic_private.lg_hari_ini()) s cross join lateral clinic_private.lg_kartu(s.customer_id, clinic_private.lg_hari_ini()) k
   where s.customer_id between pg_temp.c(101) and pg_temp.c(118) and (s.stempel, s.bebas, s.tebus_total) is distinct from (k.stempel, k.bebas, k.tebus_total);
  perform pg_temp.ok('R150 untuk semua pemilik uji (18) kartu segmen = kartu buku besar (stempel, bebas, tebus_total)', n = 0 and (select count(*) from clinic_private.lg_segmen_kartu(clinic_private.lg_hari_ini()) s where s.customer_id between pg_temp.c(101) and pg_temp.c(118)) = 18, n::text);
end $r14$;

-- ═════════════ Z. Ringkasan ═════════════
select case when ok then 'PASS' else 'FAIL' end || E'\t' || name || case when ok then '' else E'\t' || coalesce(info, '') end from pg_temp.res order by n;
rollback;
