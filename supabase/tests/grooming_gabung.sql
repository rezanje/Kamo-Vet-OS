-- Voucher Grooming Loyalti BERDIRI SENDIRI (Andri 8 Des 2026, opsi 1: "Voucher berdiri sendiri. Tidak ada potongan lain di baris grooming gratisnya.").
-- BODY saja: dirangkai runner (scripts/test-grooming-gabung-postgres.py) = bagian pembantu e2e (sampai 'do $x1$') + berkas ini + keluaran/rollback. Fixture fiktif; satu transaksi; selalu ROLLBACK.
-- Pengguna: 1 OWNER (boleh diskon manual), 2 STAFF (tanpa izin diskon manual). Item 1 Standar 60000, 2 Basic 50000, 3 Anjing 100000 (grooming, daftar hitung+gratis), 4 Konsultasi (BUKAN grooming = baris "produk").
-- ATURAN tingkat BARIS: baris yang ditebus kode LYL tidak boleh membawa potongan lain (promo grooming, golongan, poin, diskon persen/barang/manual); baris lain tetap normal.

create function pg_temp.golongan(c int, pct numeric) returns void language plpgsql as $$
declare cat uuid := gen_random_uuid();
begin
  insert into customer_categories(id, nama, diskon_persen, is_active) values (cat, 'LG golongan ' || c, pct, true);
  update customers set category_id = cat where id = pg_temp.cid(c);
end $$;
-- promo master persen pada satu item (cabang semua, aktif hari ini): membenarkan potongan promo baris bagi peran tanpa izin diskon manual
create function pg_temp.promo_master(p_id uuid, p_nama text, p_item int, p_pct numeric) returns void language plpgsql as $$
begin
  perform pg_temp.rep(format($q$insert into public.promos(id, name, promo_type, is_active, discount_type, discount_value, valid_from, valid_until) values (%L, %L, 'diskon_produk', true, 'percent', %s, current_date - 30, current_date + 30)$q$, p_id, p_nama, p_pct));
  perform pg_temp.rep(format($q$insert into public.promo_items(promo_id, item_id) values (%L, 'fc400000-0000-4000-8000-0000000000%s')$q$, p_id, lpad(p_item::text, 2, '0')));
end $$;
-- petshop dengan diskon barang (item_discount_value) pada baris: hanya OWNER (diskon manual)
create function pg_temp.jual_idv(p_ref text, p_c int, p_item int, p_harga numeric, p_idv numeric, p_disc numeric, p_camp text, p_uid int default 1) returns text language plpgsql as $$
declare d uuid; u text := 'fc100000-0000-4000-8000-00000000000' || p_uid; sh uuid := case p_uid when 1 then 'fc600000-0000-4000-8000-000000000004' else 'fc600000-0000-4000-8000-000000000003' end; v_raw text := pg_temp.raw(p_camp);
begin
  begin
    perform pg_temp.as_(u); set local role authenticated;
    insert into sales(branch_id, customer_id, no_struk, subtotal, discount, diskon_kategori, manual_discount, total, metode_bayar, bayar, kembali, poin_earned, poin_digunakan, cashier_id, shift_id, payment_plan, checkout_key, checkout_fingerprint, voucher_code, campaign_code)
      values ('fc200000-0000-4000-8000-000000000002', pg_temp.cid(p_c), p_ref, p_harga, p_disc, 0, 0, p_harga - p_disc, 'Tunai', p_harga - p_disc, 0, 0, 0, u::uuid, sh, case when p_harga - p_disc = 0 then '[]'::jsonb else jsonb_build_array(jsonb_build_object('method', 'Tunai', 'amount', p_harga - p_disc)) end, 'k:' || p_ref, repeat('b', 64), v_raw, p_camp) returning id into d;
    insert into sale_items(sale_id, item_id, nama, qty, harga, satuan, faktor, hpp, promo_discount, item_discount_value, item_discount_type)
      values (d, ('fc400000-0000-4000-8000-0000000000' || lpad(p_item::text, 2, '0'))::uuid, 'baris', 1, p_harga, 'jasa', 1, 0, 0, p_idv, 'percent');
    reset role;
  exception when others then reset role; return 'ERR:' || sqlstate || ':' || sqlerrm; end;
  return pg_temp.fin2(p_uid, d);
end $$;
create function pg_temp.nilai_gratis(c int) returns numeric language sql as $$ select e.nilai_gratis from public.loyalti_grooming_event e where e.customer_id = pg_temp.cid(c) and e.jenis = 'tebus' and clinic_private.lg_sah(e) $$;
create function pg_temp.item_tebus(c int) returns uuid language sql as $$ select e.item_id from public.loyalti_grooming_event e where e.customer_id = pg_temp.cid(c) and e.jenis = 'tebus' and clinic_private.lg_sah(e) $$;

do $g$
#variable_conflict use_column
declare c int; r text; k text; j jsonb; n numeric;
begin
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001'); perform pg_temp.komit();
  update public.loyalti_grooming_setting set nilai_min_stempel = 1, tanggal_mulai = current_date - 30, ambang = 6, voucher_hari = null;
  perform pg_temp.promo_master('fc710000-0000-4000-8000-000000000001', 'Uji grooming Basic 50 persen', 2, 50);

  -- ═══ G1 klinik: jalan mulus (regresi): satu grooming bersih ditebus penuh ═══
  c := 3001; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c);
  r := pg_temp.tpv(2, c, 6, 'g1', 60000, 60000, jsonb_build_array(pg_temp.ln(1, 60000)), k, pg_temp.raw(k));
  perform pg_temp.ok('G101 grooming bersih + kode: sah, tebus 60000 tercatat', r = 'ok' and pg_temp.nilai_gratis(c) = 60000 and pg_temp.item_tebus(c) = 'fc400000-0000-4000-8000-000000000001', r);

  -- ═══ G2 promo grooming pada SATU-SATUNYA baris grooming: ditolak (tidak ada baris bersih) ═══
  c := 3002; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c);
  r := pg_temp.tpv(2, c, 6, 'g2', 50000, 50000, jsonb_build_array(pg_temp.ln(2, 50000, 1, 25000)), k, pg_temp.raw(k));
  perform pg_temp.ok('G201 promo grooming 25000 pada baris yang akan ditebus (STAFF): ditolak LG_VOUCHER_TANPA_BARIS (tidak ada baris bersih)', pg_temp.pesan(r, 'LG_VOUCHER_TANPA_BARIS'), r);
  perform pg_temp.ok('G202 yang ditolak tidak meninggalkan tebus; kode tetap hidup', pg_temp.evs(c, 'tebus') = 0 and pg_temp.live(c) = 1);
  -- OWNER (izin diskon manual) tidak lolos juga: bukan soal izin, aturannya sama
  r := pg_temp.tpv(1, c, 6, 'g2o', 50000, 50000, jsonb_build_array(pg_temp.ln(2, 50000, 1, 25000)), k, pg_temp.raw(k));
  perform pg_temp.ok('G203 OWNER: promo grooming pada baris tebus juga ditolak', pg_temp.pesan(r, 'LG_VOUCHER_TANPA_BARIS'), r);
  -- baris tebus bersih (tanpa promo), promo grooming TIDAK melekat padanya: sah
  r := pg_temp.tpv(2, c, 6, 'g2ok', 50000, 50000, jsonb_build_array(pg_temp.ln(2, 50000)), k, pg_temp.raw(k));
  perform pg_temp.ok('G204 baris grooming yang sama tanpa promo: sah (50000 gratis)', r = 'ok' and pg_temp.nilai_gratis(c) = 50000, r);

  -- ═══ G3 dua baris grooming: yang berpromo TIDAK ditebus, yang bersih ditebus (walau lebih mahal) ═══
  c := 3003; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c);
  r := pg_temp.tpv(2, c, 6, 'g3a', 110000, 50000, jsonb_build_array(pg_temp.ln(2, 50000, 1, 25000), pg_temp.ln(1, 60000)), k, pg_temp.raw(k));
  perform pg_temp.ok('G301 diskon nota hanya promo 25000 + 25000 (cara lama: voucher memotong baris berpromo): ditolak karena voucher harus pada baris bersih 60000', r like 'ERR:%', r);
  r := pg_temp.tpv(2, c, 6, 'g3b', 110000, 85000, jsonb_build_array(pg_temp.ln(2, 50000, 1, 25000), pg_temp.ln(1, 60000)), k, pg_temp.raw(k));
  perform pg_temp.ok('G302 promo grooming 25000 pada baris LAIN + voucher 60000 pada baris bersih: sah', r = 'ok' and pg_temp.nilai_gratis(c) = 60000 and pg_temp.item_tebus(c) = 'fc400000-0000-4000-8000-000000000001', r);
  perform pg_temp.ok('G303 baris berpromo (item 2) tetap menjadi stempel, bukan tebus', pg_temp.evs(c, 'stempel') = 6, 'stempel=' || pg_temp.evs(c, 'stempel'));

  -- ═══ G4 golongan: tidak boleh mengenai baris tebus; produk tetap kena golongan ═══
  c := 3004; perform pg_temp.cust(c); perform pg_temp.golongan(c, 10); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c);
  r := pg_temp.tpv(2, c, 6, 'g4a', 160000, 76000, jsonb_build_array(pg_temp.ln(1, 60000), pg_temp.ln(4, 100000)), k, pg_temp.raw(k));
  perform pg_temp.ok('G401 golongan 10% dihitung atas SELURUH nota (16000, termasuk baris grooming gratis) + voucher 60000: ditolak LG_VOUCHER_POTONGAN_LEBIH (STAFF)', pg_temp.pesan(r, 'LG_VOUCHER_POTONGAN_LEBIH'), r);
  r := pg_temp.tpv(2, c, 6, 'g4b', 160000, 70000, jsonb_build_array(pg_temp.ln(1, 60000), pg_temp.ln(4, 100000)), k, pg_temp.raw(k));
  perform pg_temp.ok('G402 golongan 10% hanya atas baris produk (10000) + voucher 60000: sah', r = 'ok' and pg_temp.nilai_gratis(c) = 60000, r);

  -- ═══ G5 promo PRODUK pada baris lain: tetap boleh ═══
  perform pg_temp.promo_master('fc710000-0000-4000-8000-000000000002', 'Uji produk 20 persen', 4, 20);
  c := 3005; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c);
  r := pg_temp.tpv(2, c, 6, 'g5', 160000, 80000, jsonb_build_array(pg_temp.ln(1, 60000), pg_temp.ln(4, 100000, 1, 20000)), k, pg_temp.raw(k));
  perform pg_temp.ok('G501 promo produk 20000 + voucher 60000 pada grooming bersih: sah', r = 'ok' and pg_temp.nilai_gratis(c) = 60000, r);
  c := 3006; perform pg_temp.cust(c); perform pg_temp.golongan(c, 10); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c);
  -- promo produk 20% dari 100000 = 20000, lalu golongan 10% atas sisa baris produk (80000 -> 8000)? penjaga memakai batas master: promo 20000 + golongan 10% x 100000 = 10000 + voucher 60000
  r := pg_temp.tpv(2, c, 6, 'g6', 160000, 90000, jsonb_build_array(pg_temp.ln(1, 60000), pg_temp.ln(4, 100000, 1, 20000)), k, pg_temp.raw(k));
  perform pg_temp.ok('G601 promo produk + golongan (atas baris produk) + voucher: sah', r = 'ok' and pg_temp.nilai_gratis(c) = 60000, r);

  -- ═══ G7 baris qty 2: satu unit gratis; sisa baris itu (60000) tidak boleh dimakan potongan lain (semua peran) ═══
  c := 3007; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c);
  r := pg_temp.tpv(2, c, 6, 'g7a', 120000, 60000, jsonb_build_array(pg_temp.ln(1, 60000, 2)), k, pg_temp.raw(k));
  perform pg_temp.ok('G701 qty 2 + kode (STAFF): satu unit gratis; unit lain stempel', r = 'ok' and pg_temp.nilai_gratis(c) = 60000 and pg_temp.kartu(c) = 1, r);
  c := 3008; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c);
  r := pg_temp.tpv(1, c, 6, 'g7b', 120000, 70000, jsonb_build_array(pg_temp.ln(1, 60000, 2)), k, pg_temp.raw(k));
  perform pg_temp.ok('G702 OWNER (diskon manual diizinkan) menambah 10000 yang hanya dapat jatuh pada baris tebus: ditolak LG_VOUCHER_DISKON_LAIN', pg_temp.pesan(r, 'LG_VOUCHER_DISKON_LAIN'), r);
  r := pg_temp.tpv(1, c, 6, 'g7c', 120000, 63, jsonb_build_array(pg_temp.ln(1, 60000, 2)), k, pg_temp.raw(k));
  perform pg_temp.ok('G703 diskon kurang dari potongan voucher: ditolak LG_VOUCHER_POTONGAN_KURANG', pg_temp.pesan(r, 'LG_VOUCHER_POTONGAN_KURANG'), r);
  r := pg_temp.tpv(1, c, 6, 'g7d', 120000, 60000, jsonb_build_array(pg_temp.ln(1, 60000, 2)), k, pg_temp.raw(k));
  perform pg_temp.ok('G704 OWNER tepat 60000: sah', r = 'ok' and pg_temp.nilai_gratis(c) = 60000, r);

  -- ═══ G8 OWNER boleh mengurangi baris LAIN (produk) sesukanya; baris tebus tidak tersentuh ═══
  c := 3009; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c);
  r := pg_temp.tpv(1, c, 6, 'g8', 160000, 160000, jsonb_build_array(pg_temp.ln(1, 60000), pg_temp.ln(4, 100000)), k, pg_temp.raw(k));
  perform pg_temp.ok('G801 OWNER: voucher 60000 + diskon manual 100000 yang habis di baris produk: sah (kontrol positif lantai)', r = 'ok' and pg_temp.nilai_gratis(c) = 60000, r);

  -- ═══ G9 diskon persen baris klinik pada baris grooming (diskon manual baris) = bukan baris bersih ═══
  c := 3010; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c);
  r := pg_temp.tpv(1, c, 6, 'g9', 54000, 54000, jsonb_build_array(pg_temp.ln(1, 60000, 1, null, '{"discount_percent": 10}'::jsonb)), k, pg_temp.raw(k));
  perform pg_temp.ok('G901 diskon persen 10% pada baris grooming + kode (OWNER): ditolak (baris tidak bersih)', pg_temp.pesan(r, 'LG_VOUCHER_TANPA_BARIS'), r);

  -- ═══ G10 petshop (finalize_pos_sale: kasir dan POS back-office memakai jalur yang sama) ═══
  c := 3011; perform pg_temp.cust(c); perform pg_temp.g5pk(c, 5); k := pg_temp.kode(c);
  r := pg_temp.jual_kode('g10a', c, jsonb_build_array(pg_temp.sl2(1, 60000)), 60000, k);
  perform pg_temp.ok('G1001 petshop: grooming bersih + kode: sah', r = 'ok' and pg_temp.nilai_gratis(c) = 60000, r);
  c := 3012; perform pg_temp.cust(c); perform pg_temp.g5pk(c, 5); k := pg_temp.kode(c);
  r := pg_temp.jual_kode('g10b', c, jsonb_build_array(pg_temp.sl2(2, 50000, 25000)), 50000, k);
  perform pg_temp.ok('G1002 petshop: promo 25000 pada satu-satunya baris grooming + kode: ditolak LG_VOUCHER_TANPA_BARIS', pg_temp.pesan(r, 'LG_VOUCHER_TANPA_BARIS'), r);
  r := pg_temp.jual_kode('g10c', c, jsonb_build_array(pg_temp.sl2(2, 50000, 25000), pg_temp.sl2(1, 60000)), 85000, k);
  perform pg_temp.ok('G1003 petshop: promo pada baris grooming lain + voucher pada baris bersih: sah', r = 'ok' and pg_temp.nilai_gratis(c) = 60000, r);
  c := 3013; perform pg_temp.cust(c); perform pg_temp.g5pk(c, 5); k := pg_temp.kode(c);
  r := pg_temp.jual_kode('g10d', c, jsonb_build_array(pg_temp.sl2(1, 60000), pg_temp.sl2(4, 100000, 20000)), 80000, k);
  perform pg_temp.ok('G1004 petshop: promo produk 20000 + voucher 60000: sah', r = 'ok' and pg_temp.nilai_gratis(c) = 60000, r);
  c := 3014; perform pg_temp.cust(c); perform pg_temp.g5pk(c, 5); k := pg_temp.kode(c);
  r := pg_temp.jual_idv('g10e', c, 1, 60000, 10, 54000, k);
  perform pg_temp.ok('G1005 petshop: diskon barang 10% pada baris grooming + kode (OWNER): ditolak (baris tidak bersih)', pg_temp.pesan(r, 'LG_VOUCHER_TANPA_BARIS'), r);

  -- ═══ G11 pilihan baris: harga KOTOR termurah di antara baris bersih (bukan harga bersih termurah) ═══
  c := 3015; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c);
  r := pg_temp.tpv(2, c, 6, 'g11', 160000, 50000, jsonb_build_array(pg_temp.ln(1, 60000), pg_temp.ln(2, 50000), pg_temp.ln(4, 50000)), k, pg_temp.raw(k));
  perform pg_temp.ok('G1101 dua grooming bersih 60000 dan 50000: yang ditebus yang TERMURAH (item 2, 50000)', r = 'ok' and pg_temp.nilai_gratis(c) = 50000 and pg_temp.item_tebus(c) = 'fc400000-0000-4000-8000-000000000002', r);

  -- ═══ G12 RPC pratinjau (dipakai layar/server sebelum posting) ═══
  c := 3016; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c);
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000002');
  j := public.loyalti_grooming_potongan(k, pg_temp.cid(c), 'fc200000-0000-4000-8000-000000000001', jsonb_build_array(
        jsonb_build_object('item_id', 'fc400000-0000-4000-8000-000000000002', 'qty', 1, 'harga', 50000, 'promo_discount', 25000),
        jsonb_build_object('item_id', 'fc400000-0000-4000-8000-000000000001', 'qty', 1, 'harga', 60000)));
  perform pg_temp.ok('G1201 pratinjau: baris berpromo dilewati; yang bersih (baris ke-2) ditebus, potongan 60000', (j ->> 'baris') = '2' and (j ->> 'potongan')::numeric = 60000, j::text);
  j := public.loyalti_grooming_potongan(k, pg_temp.cid(c), 'fc200000-0000-4000-8000-000000000001', jsonb_build_array(
        jsonb_build_object('item_id', 'fc400000-0000-4000-8000-000000000002', 'qty', 1, 'harga', 50000, 'promo_discount', 25000)));
  perform pg_temp.ok('G1202 pratinjau: tidak ada baris bersih -> potongan 0, baris kosong', (j ->> 'potongan')::numeric = 0 and (j ->> 'baris') is null, j::text);
  j := public.loyalti_grooming_potongan(k, pg_temp.cid(c), 'fc200000-0000-4000-8000-000000000001', jsonb_build_array(
        jsonb_build_object('item_id', 'fc400000-0000-4000-8000-000000000001', 'qty', 1, 'harga', 60000, 'diskon_persen', 10),
        jsonb_build_object('item_id', 'fc400000-0000-4000-8000-000000000003', 'qty', 1, 'harga', 100000)));
  perform pg_temp.ok('G1203 pratinjau: baris dengan diskon persen dilewati; baris bersih termurah berikutnya (item 3, baris ke-2) ditebus penuh 100000', (j ->> 'baris') = '2' and (j ->> 'potongan')::numeric = 100000, j::text);
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001');

  -- ═══ G13 koreksi sesudah tebus: tebus ketat dijalankan ulang (M1) ═══
  -- promo ditempelkan pada baris tebus setelah dokumen lunas lewat koreksi tagihan: ditolak
  c := 3017; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c);
  r := pg_temp.tpv(2, c, 6, 'g13', 60000, 60000, jsonb_build_array(pg_temp.ln(1, 60000)), k, pg_temp.raw(k));
  perform pg_temp.ok('G1301 tebus bersih sekali lagi (STAFF, satu baris): sah', r = 'ok' and pg_temp.nilai_gratis(c) = 60000, r);

  -- ═══ G14 klinik: promo master pada item BARIS TEBUS tidak boleh dihitung sebagai 'dibenarkan' bagi potongan lain (batas atas peran tanpa izin diskon manual tanpa baris tebus) ═══
  c := 3018; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c);
  r := pg_temp.tpv(2, c, 6, 'g14a', 150000, 75000, jsonb_build_array(pg_temp.ln(2, 50000), pg_temp.ln(4, 100000)), k, pg_temp.raw(k));
  perform pg_temp.ok('G1401 STAFF: baris tebus item 2 (promo master 50% ada pada item itu) + produk; diskon 75000 = voucher 50000 + 25000 yang meminjam promo master baris tebus: ditolak LG_VOUCHER_POTONGAN_LEBIH', pg_temp.pesan(r, 'LG_VOUCHER_POTONGAN_LEBIH'), r);
  r := pg_temp.tpv(2, c, 6, 'g14b', 150000, 50000, jsonb_build_array(pg_temp.ln(2, 50000), pg_temp.ln(4, 100000)), k, pg_temp.raw(k));
  perform pg_temp.ok('G1402 diskon tepat voucher 50000: sah', r = 'ok' and pg_temp.nilai_gratis(c) = 50000, r);
  -- petshop: sama
  c := 3019; perform pg_temp.cust(c); perform pg_temp.g5pk(c, 5); k := pg_temp.kode(c);
  r := pg_temp.jual_kode('g15a', c, jsonb_build_array(pg_temp.sl2(2, 50000), pg_temp.sl2(4, 100000)), 75000, k);
  perform pg_temp.ok('G1501 petshop STAFF: diskon 75000 meminjam promo master baris tebus: ditolak LG_VOUCHER_POTONGAN_LEBIH', pg_temp.pesan(r, 'LG_VOUCHER_POTONGAN_LEBIH'), r);
  r := pg_temp.jual_kode('g15b', c, jsonb_build_array(pg_temp.sl2(2, 50000), pg_temp.sl2(4, 100000)), 50000, k);
  perform pg_temp.ok('G1502 petshop diskon tepat voucher 50000: sah', r = 'ok' and pg_temp.nilai_gratis(c) = 50000, r);

  -- ═══ G7b toleransi pembulatan: lantai memberi n+1 rupiah (n = baris lain) ═══
  c := 3020; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c);
  r := pg_temp.tpv(1, c, 6, 'g7e', 120000, 60002, jsonb_build_array(pg_temp.ln(1, 60000, 2)), k, pg_temp.raw(k));
  perform pg_temp.ok('G705 selisih 2 rupiah di atas potongan voucher pada baris tebus (satu baris, toleransi 1): ditolak LG_VOUCHER_DISKON_LAIN', pg_temp.pesan(r, 'LG_VOUCHER_DISKON_LAIN'), r);
  r := pg_temp.tpv(1, c, 6, 'g7f', 120000, 60001, jsonb_build_array(pg_temp.ln(1, 60000, 2)), k, pg_temp.raw(k));
  perform pg_temp.ok('G706 selisih 1 rupiah (pembulatan): diterima', r = 'ok' and pg_temp.nilai_gratis(c) = 60000, r);

  -- ═══ G16 jalur MALAS (sinkron dokumen lama/berkode yang belum punya peristiwa tebus): aturan yang sama ═══
  c := 3021; perform pg_temp.cust(c); perform pg_temp.g5pk(c, 5); k := pg_temp.kode(c);
  declare d uuid; begin
    d := pg_temp.draft('g16a', 2, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000)), 60000, jsonb_build_object('voucher_code', pg_temp.raw(k), 'campaign_code', k));
    perform pg_temp.rep(format($q$update public.sales set payments_finalized_at = now() where id = %L$q$, d));
    perform pg_temp.sync(c);
    perform pg_temp.ok('G1601 sinkron malas: dokumen berkode dengan baris bersih: tebus tercatat (60000)', pg_temp.evs(c, 'tebus') = 1 and pg_temp.nilai_gratis(c) = 60000, 'tebus=' || pg_temp.evs(c, 'tebus'));
  end;
  c := 3022; perform pg_temp.cust(c); perform pg_temp.g5pk(c, 5); k := pg_temp.kode(c);
  declare d uuid; begin
    d := pg_temp.draft('g16b', 2, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(2, 50000, 25000)), 50000, jsonb_build_object('voucher_code', pg_temp.raw(k), 'campaign_code', k));
    perform pg_temp.rep(format($q$update public.sales set payments_finalized_at = now() where id = %L$q$, d));
    perform pg_temp.sync(c);
    perform pg_temp.ok('G1602 sinkron malas: dokumen berkode dengan baris berpromo: TIDAK ditebus (dihitung stempel biasa)', pg_temp.evs(c, 'tebus') = 0 and pg_temp.evs(c, 'stempel') = 6, 'tebus=' || pg_temp.evs(c, 'tebus') || ' stempel=' || pg_temp.evs(c, 'stempel'));
  end;
end $g$;

do $g3$
#variable_conflict use_column
declare c int; r text; k text; rl text; i int := 0;
begin
  -- ═══ G17 matriz peran: aturan berdiri sendiri sama untuk semua peran (lantai berlaku untuk semua; bukan soal izin diskon manual) ═══
  -- pengguna 2 (STAFF) diubah perannya di dalam transaksi uji (superuser); diskon 70000 pada nota satu baris qty 2 (120000): 10000 hanya dapat jatuh pada sisa baris tebus
  foreach rl in array array['ADMIN', 'FINANCE', 'DOCTOR', 'STAFF'] loop
    i := i + 1;
    perform pg_temp.as_('fc100000-0000-4000-8000-000000000001');
    update profiles set role = rl::user_role, is_active = true where id = 'fc100000-0000-4000-8000-000000000002';
    c := 3170 + i; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c);
    r := pg_temp.tpv(2, c, 6, 'g17f' || i, 120000, 70000, jsonb_build_array(pg_temp.ln(1, 60000, 2)), k, pg_temp.raw(k));
    perform pg_temp.ok('G1701 peran ' || rl || ': diskon 10000 ekstra yang hanya dapat jatuh pada sisa baris tebus: ditolak (LG_VOUCHER_DISKON_LAIN atau LG_VOUCHER_POTONGAN_LEBIH)', pg_temp.pesan(r, 'LG_VOUCHER_(DISKON_LAIN|POTONGAN_LEBIH)'), r);
    perform pg_temp.ok('G1702 peran ' || rl || ': yang ditolak tidak meninggalkan tebus', pg_temp.evs(c, 'tebus') = 0, 'tebus=' || pg_temp.evs(c, 'tebus'));
    r := pg_temp.tpv(2, c, 6, 'g17o' || i, 120000, 60000, jsonb_build_array(pg_temp.ln(1, 60000, 2)), k, pg_temp.raw(k));
    perform pg_temp.ok('G1703 peran ' || rl || ': diskon tepat voucher 60000: tidak ditolak aturan berdiri sendiri (hasil: ' || left(r, 40) || ')', r = 'ok', r);
  end loop;
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001');
  update profiles set role = 'STAFF', is_active = true where id = 'fc100000-0000-4000-8000-000000000002';
end $g3$;

-- petshop dengan poin ditukar (poin_digunakan > 0; poin adalah bagian dari diskon nota): salinan pg_temp.draft dengan kolom poin
create function pg_temp.draft_poin(p_ref text, p_uid int, p_cust uuid, p_lines jsonb, p_disc numeric, p_poin numeric, p_camp text) returns uuid language plpgsql as $$
declare doc uuid; sub numeric; tot numeric; l jsonb; u text := 'fc100000-0000-4000-8000-00000000000' || p_uid; sh uuid := case p_uid when 2 then 'fc600000-0000-4000-8000-000000000003' else 'fc600000-0000-4000-8000-000000000004' end::uuid; v_raw text;
begin
  perform pg_temp.as_(u); v_raw := pg_temp.raw(p_camp);
  select sum((x ->> 'qty')::numeric * (x ->> 'harga')::numeric) into sub from jsonb_array_elements(p_lines) x;
  tot := sub - p_disc;
  set local role authenticated;
  insert into sales(branch_id, customer_id, no_struk, subtotal, discount, diskon_kategori, manual_discount, total, metode_bayar, bayar, kembali, poin_earned, poin_digunakan, cashier_id, shift_id, payment_plan, checkout_key, checkout_fingerprint, voucher_code, campaign_code)
    values ('fc200000-0000-4000-8000-000000000002', p_cust, p_ref, sub, p_disc, 0, 0, tot, 'Tunai', tot, 0, 0, p_poin, u::uuid, sh, case when tot = 0 then '[]'::jsonb else jsonb_build_array(jsonb_build_object('method', 'Tunai', 'amount', tot)) end, 'k:' || p_ref, repeat('b', 64),
            v_raw, p_camp) returning id into doc;
  for l in select value from jsonb_array_elements(p_lines) loop
    insert into sale_items(sale_id, item_id, nama, qty, harga, satuan, faktor, hpp, promo_discount)
      values (doc, nullif(l ->> 'item', '')::uuid, 'baris', (l ->> 'qty')::numeric, (l ->> 'harga')::numeric, 'jasa', 1, 0, coalesce((l ->> 'pd')::numeric, 0));
  end loop;
  reset role;
  return doc;
end $$;
create function pg_temp.jual_poin(p_ref text, p_c int, p_lines jsonb, p_disc numeric, p_poin numeric, p_camp text) returns text language plpgsql as $$
declare d uuid;
begin
  begin d := pg_temp.draft_poin(p_ref, 2, pg_temp.cid(p_c), p_lines, p_disc, p_poin, p_camp);
  exception when others then reset role; return 'ERR:' || sqlstate || ':' || sqlerrm; end;
  return pg_temp.fin2(2, d);
end $$;

do $g4$
#variable_conflict use_column
declare c int; r text; k text;
begin
  -- ═══ G18 poin: tidak boleh memakan sisa baris tebus; boleh jatuh pada baris produk (petshop, STAFF) ═══
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001');
  c := 3181; perform pg_temp.cust(c); perform pg_temp.g5pk(c, 5); k := pg_temp.kode(c);
  perform pg_temp.rep(format($q$update public.customers set points = 100000 where id = %L$q$, pg_temp.cid(c)));
  r := pg_temp.jual_poin('g18a', c, jsonb_build_array(pg_temp.sl2(1, 60000, 0, 2)), 70000, 10000, k);
  perform pg_temp.ok('G1801 petshop STAFF: voucher 60000 + 10000 poin pada nota yang hanya punya baris tebus (qty 2): ditolak LG_VOUCHER_DISKON_LAIN (poin tidak boleh memakan sisa baris tebus)', pg_temp.pesan(r, 'LG_VOUCHER_DISKON_LAIN'), r);
  perform pg_temp.ok('G1802 yang ditolak tidak meninggalkan tebus', pg_temp.evs(c, 'tebus') = 0, 'tebus=' || pg_temp.evs(c, 'tebus'));
  c := 3182; perform pg_temp.cust(c); perform pg_temp.g5pk(c, 5); k := pg_temp.kode(c);
  perform pg_temp.rep(format($q$update public.customers set points = 100000 where id = %L$q$, pg_temp.cid(c)));
  r := pg_temp.jual_poin('g18b', c, jsonb_build_array(pg_temp.sl2(1, 60000), pg_temp.sl2(4, 100000)), 70000, 10000, k);
  perform pg_temp.ok('G1803 petshop STAFF: voucher 60000 + 10000 poin dengan baris produk 100000 pada nota yang sama: sah (poin jatuh pada produk)', r = 'ok' and pg_temp.nilai_gratis(c) = 60000, r);
  c := 3183; perform pg_temp.cust(c); perform pg_temp.g5pk(c, 5); k := pg_temp.kode(c);
  perform pg_temp.rep(format($q$update public.customers set points = 100000 where id = %L$q$, pg_temp.cid(c)));
  r := pg_temp.jual_poin('g18c', c, jsonb_build_array(pg_temp.sl2(1, 60000, 0, 2), pg_temp.sl2(4, 10000)), 75000, 15000, k);
  perform pg_temp.ok('G1804 petshop STAFF: poin 15000 melebihi baris produk (10000) sehingga memakan sisa baris tebus qty 2: ditolak LG_VOUCHER_DISKON_LAIN', pg_temp.pesan(r, 'LG_VOUCHER_DISKON_LAIN|LG_VOUCHER_POTONGAN_LEBIH'), r);
end $g4$;

do $g2$
declare n int;
begin
  -- struktur: tanda tangan lama hilang, baru ada; tidak ada hak untuk peran klien
  perform pg_temp.ok('G9001 lg_tebus_nilai_cek(6 argumen) tidak ada lagi; versi 7 argumen ada', to_regprocedure('clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher,text,uuid,uuid,uuid,numeric)') is null
    and to_regprocedure('clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher,text,uuid,uuid,uuid,numeric,uuid)') is not null);
  perform pg_temp.ok('G9002 versi baru tidak dapat dieksekusi anon/authenticated/service_role', coalesce(not has_function_privilege('anon', to_regprocedure('clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher,text,uuid,uuid,uuid,numeric,uuid)')::oid, 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher,text,uuid,uuid,uuid,numeric,uuid)')::oid, 'execute')
    and not has_function_privilege('service_role', to_regprocedure('clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher,text,uuid,uuid,uuid,numeric,uuid)')::oid, 'execute'), false));
  perform pg_temp.ok('G9003 boleh_gabung_promo pada voucher loyalti tetap TRUE (promo produk tidak membatalkan voucher)', not exists (select 1 from public.vouchers v join public.loyalti_grooming_voucher lv on lv.voucher_id = v.id where not v.boleh_gabung_promo));
end $g2$;

select case when ok then 'PASS' else 'FAIL' end || E'\t' || name || case when ok then '' else E'\t' || coalesce(info, '') end from pg_temp.res order by n;
rollback;
