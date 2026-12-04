-- Grooming Loyalti, putaran 6 (review independen ke-5): M1 koreksi/penerimaan ulang, M2 pembayaran campuran, m2 batal penerimaan, m3 baca LYL (RLS + RPC pemilik), m5 pembeda M100/M106.
-- BODY saja: dirangkai runner (scripts/test-grooming-loyalti-postgres.py) = bagian pembantu e2e (sampai 'do $x1$') + berkas ini + keluaran/rollback. Fixture fiktif; satu transaksi; selalu ROLLBACK.
-- Pengguna: 1 OWNER, 2 STAFF, 5 DOCTOR, 6 FINANCE (tanpa izin diskon manual), 7 ADMIN (kebijakan tanpa izin diskon manual), 8 ADMIN_UMUM.

-- ── pembantu putaran 6 ──
-- koreksi tagihan (clinic_edit_invoice) oleh pengguna uid; trigger kendala ditunda dijalankan di dalam sub-blok (galat komit membatalkan koreksi)
create function pg_temp.tedit(uid int, d uuid, key text, sub numeric, disc numeric, lines jsonb, raw text) returns text language plpgsql as $$
declare hdr jsonb;
begin
  begin
    perform pg_temp.as_('fc100000-0000-4000-8000-00000000000' || uid);
    hdr := jsonb_build_object('subtotal', sub, 'discount', disc, 'tax', 0, 'total', sub - disc, 'dp_amount', 0,
      'paid_status', (select case when sub - disc = coalesce((select sum(amount) from public.invoice_payments where invoice_id = d), 0) then 'Lunas' else 'Belum Lunas' end),
      'metode_bayar', (select metode_bayar from public.invoices where id = d), 'voucher_code', raw, 'reason', 'uji koreksi putaran 6');
    perform public.clinic_edit_invoice(d, key, hdr, lines);
    execute 'set constraints all immediate'; execute 'set constraints all deferred';
  exception when others then return 'ERR:' || sqlstate || ':' || sqlerrm; end;
  return 'ok';
end $$;
create function pg_temp.tbatal(uid int, d uuid, key text) returns text language plpgsql as $$
begin
  begin
    perform pg_temp.as_('fc100000-0000-4000-8000-00000000000' || uid);
    perform public.clinic_cancel_invoice_receipt(d, key, 'uji batal penerimaan putaran 6', current_date);
    execute 'set constraints all immediate'; execute 'set constraints all deferred';
  exception when others then return 'ERR:' || sqlstate || ':' || sqlerrm; end;
  return 'ok';
end $$;
create function pg_temp.tbayar(uid int, d uuid, amt numeric, key text) returns text language plpgsql as $$
begin
  begin
    perform pg_temp.as_('fc100000-0000-4000-8000-00000000000' || uid);
    perform public.clinic_receive_invoice_payment(d, current_date, amt, 'Tunai', '110003', null, key);
    execute 'set constraints all immediate'; execute 'set constraints all deferred';
  exception when others then return 'ERR:' || sqlstate || ':' || sqlerrm; end;
  return 'ok';
end $$;
-- pembayaran campuran klinik (clinic_post_split_invoice) oleh pengguna uid; dua bagian sama besar
create function pg_temp.tsplit(uid int, c int, k int, key text, sub numeric, disc numeric, lines jsonb, camp text, raw text) returns text language plpgsql as $$
declare hdr jsonb; tot numeric := sub - disc; h numeric := round((sub - disc) / 2);
begin
  begin
    perform pg_temp.as_('fc100000-0000-4000-8000-00000000000' || uid);
    hdr := jsonb_build_object('tanggal', current_date::text, 'subtotal', sub, 'discount', disc, 'tax', 0, 'total', tot, 'dp_amount', 0, 'dp_date', null,
       'paid_status', 'Lunas', 'metode_bayar', 'Tunai', 'shift_id', 'fc600000-0000-4000-8000-00000000000' || uid, 'voucher_code', raw, 'salesperson_id', null)
       || case when camp is not null then jsonb_build_object('campaign_code', camp) else '{}'::jsonb end;
    perform clinic_post_split_invoice(pg_temp.vz(c, k), key, hdr, lines,
       jsonb_build_array(jsonb_build_object('amount', h, 'method', 'Tunai', 'kas_code', '110003'), jsonb_build_object('amount', tot - h, 'method', 'Transfer', 'kas_code', '1111')));
    execute 'set constraints all immediate'; execute 'set constraints all deferred';
  exception when others then return 'ERR:' || sqlstate || ':' || sqlerrm; end;
  return 'ok';
end $$;
create function pg_temp.rpcj(p_sql text) returns jsonb language plpgsql as $$ declare j jsonb; begin execute p_sql into j; return j; exception when others then return jsonb_build_object('_err', sqlstate || ':' || sqlerrm); end $$;
create function pg_temp.kp(p_cust uuid, p_kode text) returns jsonb language sql as $$ select pg_temp.rpcj(format('select public.loyalti_grooming_kode_pemilik(%L::uuid, %L::text)', p_cust, p_kode)) $$;
create function pg_temp.alen(j jsonb) returns integer language sql as $$ select case when jsonb_typeof(j) = 'array' then jsonb_array_length(j) else -1 end $$;
create function pg_temp.void_dalam_txn(p_key text, c int, raw text, camp text, lines jsonb) returns void language plpgsql as $$
declare d uuid;
begin
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001');
  d := clinic_post_invoice(pg_temp.vz(c, 7), p_key, jsonb_build_object('tanggal', current_date::text, 'subtotal', 60000, 'discount', 60000, 'tax', 0, 'total', 0, 'dp_amount', 0, 'dp_date', null,
      'paid_status', 'Belum Lunas', 'metode_bayar', 'Tunai', 'shift_id', 'fc600000-0000-4000-8000-000000000001', 'voucher_code', raw, 'campaign_code', camp, 'salesperson_id', null), lines);
  perform set_config('session_replication_role', 'replica', true); update public.invoices set voided_at = now() where id = d; perform set_config('session_replication_role', 'origin', true);   -- void langsung (jalur resmi menolak nota berkode kampanye)
end $$;
create function pg_temp.docof(p_kode text) returns uuid language sql as $$ select i.id from public.invoices i where i.campaign_code = p_kode and i.voided_at is null order by i.created_at desc limit 1 $$;
create function pg_temp.berhak(c int) returns boolean language sql as $$ select (public.loyalti_grooming_status(pg_temp.cid(c)) ->> 'berhak')::boolean $$;
create function pg_temp.tebus_hidup(p_dok uuid) returns integer language sql as $$ select count(*)::int from public.loyalti_grooming_event e where e.dokumen_id = p_dok and e.jenis = 'tebus' and e.batal_at is null $$;

-- ═════════════ R1 (M1): koreksi / penerimaan ulang nota penebus: pemeriksaan tebus ketat dijalankan lagi ═════════════
do $r1$
#variable_conflict use_column
declare c int; k text; raw text; r text; d uuid; nd uuid; n int; lines jsonb := jsonb_build_array(pg_temp.ln(1, 60000), pg_temp.ln(2, 50000));
begin
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001'); perform pg_temp.komit();
  update public.loyalti_grooming_setting set nilai_min_stempel = 1, tanggal_mulai = current_date - 30, ambang = 6, voucher_hari = null;

  -- R1a: reproduksi reviewer (atk2c E1): Owner batalkan penerimaan -> FINANCE menaikkan diskon ke seluruh nota -> HARUS ditolak
  c := 6001; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c); raw := pg_temp.raw(k);
  r := pg_temp.tpv(2, c, 6, 'r6a-tb', 110000, 50000, lines, k, raw); d := pg_temp.docof(k);
  perform pg_temp.ok('R101 tebus awal sah (nota 110000, diskon 50000)', r = 'ok' and pg_temp.evs(c, 'tebus') = 1 and pg_temp.live(c) = 0, r);
  r := pg_temp.tbatal(1, d, 'r6a-cancel-0001');
  perform pg_temp.ok('R102 Owner membatalkan penerimaan nota penebus: ok, nota Belum Lunas', r = 'ok' and (select paid_status from public.invoices where id = d) = 'Belum Lunas', r);
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001');
  perform pg_temp.ok('R103 voucher yang kodenya masih dibawa nota (belum lunas) TIDAK tampil berhak/hidup (bukan voucher hantu)',
    pg_temp.berhak(c) is false and jsonb_array_length(public.loyalti_grooming_status(pg_temp.cid(c)) -> 'voucher') = 0 and (public.loyalti_grooming_kode(k) ->> 'ditebus')::boolean is true, public.loyalti_grooming_status(pg_temp.cid(c))::text);
  r := pg_temp.tedit(6, d, 'r6a-edit-0001', 110000, 110000, lines, raw);
  perform pg_temp.ok('R104 FINANCE (tanpa izin diskon manual) menaikkan diskon ke Rp110.000 lewat koreksi: DITOLAK LG_VOUCHER_POTONGAN_LEBIH', pg_temp.pesan(r, 'LG_VOUCHER_POTONGAN_LEBIH'), r);
  perform pg_temp.ok('R105 sesudah penolakan: nota tetap Belum Lunas dengan diskon 50000, tidak ada tebus sah, tidak ada stempel dari baris gratis',
    (select paid_status || discount::text from public.invoices where id = d) = 'Belum Lunas50000.00' and pg_temp.evs(c, 'tebus') = 0 and pg_temp.evs(c, 'stempel') = 5, (select paid_status || discount::text from public.invoices where id = d));
  -- koreksi yang sah: diskon sama dengan potongan voucher, lalu dibayar ulang
  r := pg_temp.tedit(1, d, 'r6a-edit-0002', 110000, 50000, lines, raw);
  perform pg_temp.ok('R106 Owner mengoreksi dengan diskon sama (50000, baris sama id baru): ok', r = 'ok', r);
  r := pg_temp.tbayar(1, d, 60000, 'r6a-pay-0001');
  perform pg_temp.ok('R107 bayar ulang: tebus DIVERIFIKASI ULANG dan sah: tepat satu tebus hidup, nilai gratis 50000, orphan lama ditandai batal',
    r = 'ok' and pg_temp.tebus_hidup(d) = 1 and pg_temp.evs(c, 'tebus') = 1
    and (select sum(nilai_gratis) from public.loyalti_grooming_event e where e.dokumen_id = d and e.jenis = 'tebus' and e.batal_at is null) = 50000
    and (select count(*) from public.loyalti_grooming_event e where e.dokumen_id = d and e.jenis = 'tebus' and e.batal_at is not null and e.batal_alasan is not null) >= 1, r || ' hidup=' || pg_temp.tebus_hidup(d));
  perform pg_temp.ok('R108 baris gratis BUKAN stempel (stempel sah = 5 lama + 1 baris lain = 6, bukan 7); voucher tidak hidup lagi',
    pg_temp.evs(c, 'stempel') = 6 and pg_temp.live(c) = 0 and pg_temp.berhak(c) is false, 'stempel=' || pg_temp.evs(c, 'stempel') || ' live=' || pg_temp.live(c));
  r := pg_temp.tpv(2, c, 7, 'r6a-reuse', 110000, 50000, lines, k, raw);
  perform pg_temp.ok('R109 kode yang sama dipakai lagi di nota lain: ditolak', r like 'ERR:%', r);

  -- R1b: koreksi FINANCE menaikkan diskon ke 100000 (sisa tagihan 10000) -> penerimaan sisa oleh FINANCE ditolak di komit
  c := 6002; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c); raw := pg_temp.raw(k);
  r := pg_temp.tpv(2, c, 6, 'r6b-tb', 110000, 50000, lines, k, raw); d := pg_temp.docof(k);
  perform pg_temp.tbatal(1, d, 'r6b-cancel-0001');
  r := pg_temp.tedit(6, d, 'r6b-edit-0001', 110000, 100000, lines, raw);
  perform pg_temp.ok('R110 FINANCE mengoreksi diskon ke 100000 (belum lunas, sisa 10000): koreksi sendiri belum lunas', r = 'ok' and (select paid_status from public.invoices where id = d) = 'Belum Lunas', r);
  r := pg_temp.tbayar(6, d, 10000, 'r6b-pay-0001');
  perform pg_temp.ok('R111 FINANCE menerima sisa 10000 sehingga Lunas: DITOLAK LG_VOUCHER_POTONGAN_LEBIH (pemeriksaan jumlah ketat jalan lagi)', pg_temp.pesan(r, 'LG_VOUCHER_POTONGAN_LEBIH'), r);
  perform pg_temp.ok('R112 tidak ada pembayaran 10000 yang tersisa, nota tetap belum lunas, tidak ada tebus sah', (select count(*) from public.invoice_payments where invoice_id = d and amount = 10000) = 0
    and (select paid_status from public.invoices where id = d) = 'Belum Lunas' and pg_temp.evs(c, 'tebus') = 0, '');

  -- R1c: diskon dikoreksi di bawah potongan voucher (Owner) -> ditolak saat lunas ulang
  c := 6003; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c); raw := pg_temp.raw(k);
  r := pg_temp.tpv(2, c, 6, 'r6c-tb', 110000, 50000, lines, k, raw); d := pg_temp.docof(k);
  perform pg_temp.tbatal(1, d, 'r6c-cancel-0001');
  r := pg_temp.tedit(1, d, 'r6c-edit-0001', 110000, 20000, lines, raw);
  perform pg_temp.ok('R113 Owner mengoreksi diskon 20000 (lebih kecil dari potongan voucher 50000): koreksi belum lunas diterima', r = 'ok', r);
  r := pg_temp.tbayar(1, d, 90000, 'r6c-pay-0001');
  perform pg_temp.ok('R114 lunas ulang dengan diskon di bawah potongan voucher: ditolak LG_VOUCHER_POTONGAN_KURANG', pg_temp.pesan(r, 'LG_VOUCHER_POTONGAN_KURANG'), r);

  -- R1d: Owner (izin diskon manual) boleh menambah diskon di atas voucher; potongan voucher tercatat tetap hanya 50000
  c := 6004; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c); raw := pg_temp.raw(k);
  r := pg_temp.tpv(2, c, 6, 'r6d-tb', 110000, 50000, lines, k, raw); d := pg_temp.docof(k);
  perform pg_temp.tbatal(1, d, 'r6d-cancel-0001');
  r := pg_temp.tedit(1, d, 'r6d-edit-0001', 110000, 70000, lines, raw);
  r := r || '/' || pg_temp.tbayar(1, d, 40000, 'r6d-pay-0001');
  perform pg_temp.ok('R115 Owner (izin diskon manual) mengoreksi diskon 70000 lalu melunasi: ok; nilai gratis tercatat = potongan voucher 50000',
    r = 'ok/ok' and (select sum(nilai_gratis) from public.loyalti_grooming_event e where e.dokumen_id = d and e.jenis = 'tebus' and e.batal_at is null) = 50000, r);

  -- R1e: terbit ulang (nota Lunas + correction_pending) lalu koreksi BARIS tanpa mengubah status Lunas: pemeriksaan ketat tetap jalan (pemicu koreksi)
  c := 6005; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c); raw := pg_temp.raw(k);
  r := pg_temp.tpv(2, c, 6, 'r6e-tb', 110000, 50000, lines, k, raw); d := pg_temp.docof(k);
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001');
  nd := public.clinic_void_reissue_invoice(d, 'r6e-reissue-0001', 'uji terbit ulang putaran 6'); perform pg_temp.komit();
  perform pg_temp.ok('R116 terbit ulang nota berkode: nota baru Lunas + correction_pending, tebus sah pindah ke nota baru',
    (select paid_status || correction_pending::text from public.invoices where id = nd) = 'Lunastrue' and pg_temp.tebus_hidup(nd) = 1 and pg_temp.evs(c, 'tebus') = 1, (select paid_status || correction_pending::text from public.invoices where id = nd));
  -- baris grooming 50000 diganti item non-grooming bernilai sama: subtotal sama, status tetap Lunas; potongan voucher kini harus jatuh pada baris 60000 (nilai 60000 > diskon 50000)
  r := pg_temp.tedit(6, nd, 'r6e-edit-0001', 110000, 50000, jsonb_build_array(pg_temp.ln(1, 60000), pg_temp.ln(4, 50000)), raw);
  perform pg_temp.ok('R117 FINANCE mengganti baris gratis dengan item non-grooming pada nota Lunas+correction_pending: DITOLAK (penggolong tunggal menolak, LG_VOUCHER_)', pg_temp.pesan(r, 'LG_VOUCHER_'), r);
  r := pg_temp.tedit(6, nd, 'r6e-edit-0002', 110000, 50000, lines, raw);
  perform pg_temp.ok('R118 koreksi baris tanpa perubahan bermakna (baris sama): diterima; tebus tetap tepat satu hidup, tanpa tebus yatim hidup; stempel sah 6',
    r = 'ok' and pg_temp.tebus_hidup(nd) = 1 and pg_temp.evs(c, 'tebus') = 1 and pg_temp.evs(c, 'stempel') = 6 and pg_temp.live(c) = 0, r || ' hidup=' || pg_temp.tebus_hidup(nd) || ' stempel=' || pg_temp.evs(c, 'stempel'));
  -- R1e2: batal penerimaan lalu bayar ulang TANPA mengubah baris: tebus yang sah dinilai ulang dan DIPERTAHANKAN (id sama), tidak digulirkan / tidak ada tebus batal
  c := 6107; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c); raw := pg_temp.raw(k);
  r := pg_temp.tpv(2, c, 6, 'r6e2-tb', 110000, 50000, lines, k, raw); d := pg_temp.docof(k);
  perform set_config('r6.tid', (select e.id::text from public.loyalti_grooming_event e where e.dokumen_id = d and e.jenis = 'tebus' and e.batal_at is null), true);
  perform pg_temp.tbatal(1, d, 'r6e2-cancel-0001');
  r := pg_temp.tbayar(1, d, 60000, 'r6e2-pay-0001');
  perform pg_temp.ok('R119b bayar ulang tanpa koreksi: ok; tebus sah yang sama (id sama) dipertahankan, tidak ada tebus batal pada nota ini (membedakan tanda-batal-semua)',
    r = 'ok' and (select count(*) from public.loyalti_grooming_event e where e.dokumen_id = d and e.jenis = 'tebus' and e.batal_at is not null) = 0
    and (select e.id::text from public.loyalti_grooming_event e where e.dokumen_id = d and e.jenis = 'tebus' and e.batal_at is null) = current_setting('r6.tid'), r);
  -- R1f: sesudah batal penerimaan, Owner MEMBATALKAN voucher (boleh: tebus tidak sah selagi nota belum lunas), lalu nota dilunasi lagi TANPA koreksi: tebus diverifikasi lagi -> ditolak LG_VOUCHER_BATAL
  c := 6006; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c); raw := pg_temp.raw(k);
  r := pg_temp.tpv(2, c, 6, 'r6f-tb', 110000, 50000, lines, k, raw); d := pg_temp.docof(k);
  perform pg_temp.tbatal(1, d, 'r6f-cancel-0001');
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001');
  r := pg_temp.try('select public.loyalti_grooming_batalkan(' || quote_literal(k) || ', ''uji batal voucher setelah batal penerimaan'', ''r6f-batalv-0001'')');
  perform pg_temp.ok('R119 Owner membatalkan voucher yang nota penebusnya sedang belum lunas (boleh)', r = 'ok', r);
  r := pg_temp.tbayar(1, d, 60000, 'r6f-pay-0001');
  perform pg_temp.ok('R120 nota dilunasi lagi tanpa koreksi: tebus DIVERIFIKASI ULANG (bukan dianggap sudah pernah): ditolak LG_VOUCHER_BATAL; nota tetap belum lunas', pg_temp.pesan(r, 'LG_VOUCHER_BATAL') and (select paid_status from public.invoices where id = d) = 'Belum Lunas', r);

  -- R1g: jalur malas (sinkron dari status, tanpa pemicu komit): nota dikoreksi dan dibayar ulang saat pemicu komit dimatikan; tebus yatim TIDAK boleh membuat baris gratis menjadi stempel
  c := 6007; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c); raw := pg_temp.raw(k);
  r := pg_temp.tpv(2, c, 6, 'r6g-tb', 110000, 50000, lines, k, raw); d := pg_temp.docof(k);
  perform pg_temp.tbatal(1, d, 'r6g-cancel-0001');
  alter table public.invoices disable trigger lg_komit_klinik_upd;
  r := pg_temp.tedit(1, d, 'r6g-edit-0001', 110000, 50000, lines, raw);
  r := r || '/' || pg_temp.tbayar(1, d, 60000, 'r6g-pay-0001');
  alter table public.invoices enable trigger lg_komit_klinik_upd;
  perform pg_temp.ok('R121 fixture jalur malas: koreksi + bayar ulang tanpa pemicu komit: ok dan belum ada tebus sah', r = 'ok/ok' and pg_temp.evs(c, 'tebus') = 0, r || ' tebus=' || pg_temp.evs(c, 'tebus'));
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001');
  perform pg_temp.sync(c);
  perform pg_temp.ok('R122 sinkron malas: tebus yatim tidak menghalangi; tebus dinilai ulang dan sah (satu tebus hidup, baris gratis bukan stempel: stempel sah 6)',
    pg_temp.tebus_hidup(d) = 1 and pg_temp.evs(c, 'tebus') = 1 and pg_temp.evs(c, 'stempel') = 6, 'hidup=' || pg_temp.tebus_hidup(d) || ' tebus=' || pg_temp.evs(c, 'tebus') || ' stempel=' || pg_temp.evs(c, 'stempel'));
end $r1$;

-- ═════════════ R2 (M2): pembayaran campuran klinik dengan kode loyalti ═════════════
do $r2$
#variable_conflict use_column
declare c int; k text; raw text; r text; d uuid; n int; lines jsonb := jsonb_build_array(pg_temp.ln(1, 60000), pg_temp.ln(2, 60000));
begin
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001'); perform pg_temp.komit();
  update public.loyalti_grooming_setting set nilai_min_stempel = 1, tanggal_mulai = current_date - 30, ambang = 6, voucher_hari = null;
  -- S1: split dengan kode, diskon = potongan voucher (60000), STAFF
  c := 6101; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c); raw := pg_temp.raw(k);
  r := pg_temp.tsplit(2, c, 6, 'r6s-1', 120000, 60000, lines, k, raw); d := pg_temp.docof(k);
  perform pg_temp.ok('R201 pembayaran campuran (Tunai + Transfer) dengan kode loyalti oleh STAFF: BERHASIL', r = 'ok' and d is not null, r);
  perform pg_temp.ok('R202 hasil: nota Lunas, dua bagian pembayaran, tebus tepat satu (nilai 60000), voucher tidak hidup, baris gratis bukan stempel',
    (select paid_status from public.invoices where id = d) = 'Lunas' and (select count(*) from public.invoice_payments where invoice_id = d and amount > 0) = 2
    and pg_temp.tebus_hidup(d) = 1 and pg_temp.evs(c, 'tebus') = 1 and pg_temp.live(c) = 0 and pg_temp.evs(c, 'stempel') = 6,
    (select paid_status from public.invoices where id = d) || ' tebus=' || pg_temp.evs(c, 'tebus') || ' stempel=' || pg_temp.evs(c, 'stempel'));
  r := pg_temp.tsplit(2, c, 7, 'r6s-2', 120000, 60000, lines, k, raw);
  perform pg_temp.ok('R203 kode yang sama dipakai lagi lewat pembayaran campuran: ditolak; tidak ada nota baru', r like 'ERR:%' and (select count(*) from public.invoices where campaign_code = k) = 1, r);
  -- S2: diskon terlalu besar oleh STAFF
  c := 6102; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c); raw := pg_temp.raw(k);
  r := pg_temp.tsplit(2, c, 6, 'r6s-3', 120000, 110000, lines, k, raw);
  perform pg_temp.ok('R204 pembayaran campuran dengan diskon hampir seluruh nota (110000, potongan voucher hanya 60000) oleh STAFF: ditolak LG_VOUCHER_POTONGAN_LEBIH', pg_temp.pesan(r, 'LG_VOUCHER_POTONGAN_LEBIH'), r);
  perform pg_temp.ok('R205 penolakan tidak meninggalkan nota/pembayaran/tebus', (select count(*) from public.invoices where campaign_code = k) = 0 and pg_temp.evs(c, 'tebus') = 0 and pg_temp.live(c) = 1, '');
  r := pg_temp.tsplit(2, c, 6, 'r6s-3b', 120000, 40000, lines, k, raw);
  perform pg_temp.ok('R206 pembayaran campuran dengan diskon KURANG dari potongan voucher: ditolak LG_VOUCHER_POTONGAN_KURANG', pg_temp.pesan(r, 'LG_VOUCHER_POTONGAN_KURANG'), r);
  -- S3: kode milik pemilik lain
  c := 6103; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5);
  r := pg_temp.tsplit(2, c, 6, 'r6s-4', 120000, 60000, lines, pg_temp.kode(6102), pg_temp.raw(pg_temp.kode(6102)));
  perform pg_temp.ok('R207 pembayaran campuran memakai kode pemilik lain: ditolak LG_VOUCHER_BUKAN_MILIK', pg_temp.pesan(r, 'LG_VOUCHER_BUKAN_MILIK'), r);
  -- S4: tanpa kode tetap berjalan (stempel)
  r := pg_temp.tsplit(2, c, 7, 'r6s-5', 120000, 0, lines, null, null);
  perform pg_temp.ok('R208 pembayaran campuran TANPA kode tetap berjalan dan mencatat stempel', r = 'ok' and pg_temp.evs(c, 'stempel') >= 5, r);
  -- S5: tagihan Belum Lunas / DP dengan kode tetap ditolak (kode tidak boleh menggantung), kini diperiksa saat komit
  c := 6104; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c); raw := pg_temp.raw(k);
  r := pg_temp.try2(format($q$select clinic_post_invoice(pg_temp.vz(%s, 7), %L, jsonb_build_object('tanggal', current_date::text, 'subtotal', 60000, 'discount', 60000, 'tax', 0, 'total', 0, 'dp_amount', 0, 'dp_date', null,
      'paid_status', 'Belum Lunas', 'metode_bayar', 'Tunai', 'shift_id', 'fc600000-0000-4000-8000-000000000002', 'voucher_code', %L, 'campaign_code', %L, 'salesperson_id', null), %L::jsonb)$q$,
      c, 'r6s-7', raw, k, jsonb_build_array(pg_temp.ln(1, 60000))::text));
  perform pg_temp.ok('R209 nota Belum Lunas membawa kode loyalti (bukan campuran): ditolak LG_VOUCHER_HARUS_LUNAS saat komit; tidak ada nota berkode tersisa', pg_temp.pesan(r, 'LG_VOUCHER_HARUS_LUNAS') and (select count(*) from public.invoices where campaign_code = k) = 0, r);
  -- S6: tagihan belum lunas berkode yang di-void di transaksi yang SAMA tidak menghalangi komit (kode bebas lagi)
  c := 6105; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c); raw := pg_temp.raw(k);
  r := pg_temp.try2(format($q$select pg_temp.void_dalam_txn(%L, %s, %L, %L, %L::jsonb)$q$, 'r6s-8', c, raw, k, jsonb_build_array(pg_temp.ln(1, 60000))::text));
  perform pg_temp.ok('R210 tagihan belum lunas berkode yang di-void di transaksi yang sama: komit lolos (tidak ada tagihan berkode hidup)', r = 'ok' and (select count(*) from public.invoices where campaign_code = k and voided_at is null) = 0, r);
end $r2$;

-- ═════════════ R3 (m2): batal penerimaan oleh peran berizin atas tagihan stempel pendukung voucher TERTEBUS ═════════════
do $r3$
#variable_conflict use_column
declare c int; k text; raw text; r text; d1 uuid; d2 uuid; dt uuid; lines jsonb := jsonb_build_array(pg_temp.ln(1, 60000), pg_temp.ln(2, 50000));
begin
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001'); perform pg_temp.komit();
  update public.loyalti_grooming_setting set nilai_min_stempel = 1, tanggal_mulai = current_date - 30, ambang = 6, voucher_hari = null;
  perform pg_temp.rep($q$insert into role_settings_private.action_policies(role, allowed) values ('FINANCE', array['klinik.batalkan_penerimaan']) on conflict (role) do update set allowed = excluded.allowed$q$);
  c := 6201; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c); raw := pg_temp.raw(k);
  r := pg_temp.tpv(2, c, 6, 'r6p-tb', 110000, 50000, lines, k, raw); dt := pg_temp.docof(k);
  d1 := (select i.id from public.invoices i where i.visit_id = pg_temp.vz(c, 1));
  d2 := (select i.id from public.invoices i where i.visit_id = pg_temp.vz(c, 2));
  perform pg_temp.ok('R301 fixture: tebus sah, dokumen stempel 1 menopang voucher yang sudah ditebus', r = 'ok' and pg_temp.evs(c, 'tebus') = 1, r);
  r := pg_temp.tbatal(6, d1, 'r6p-fin-0001');
  perform pg_temp.ok('R302 FINANCE berizin membatalkan penerimaan nota stempel pendukung voucher TERTEBUS: DITOLAK LG_STEMPEL_PENDUKUNG', pg_temp.pesan(r, 'LG_STEMPEL_PENDUKUNG'), r);
  perform pg_temp.ok('R303 nota itu tetap Lunas dan stempelnya masih sah', (select paid_status from public.invoices where id = d1) = 'Lunas' and pg_temp.evs(c, 'stempel') = 6, 'stempel=' || pg_temp.evs(c, 'stempel'));
  r := pg_temp.tbatal(1, d1, 'r6p-own-0001');
  perform pg_temp.ok('R304 Owner boleh (kontrol): batal penerimaan nota stempel pendukung diterima dan tampak sebagai anomali di laporan', r = 'ok'
    and (public.loyalti_grooming_laporan(current_date - 1, current_date + 1) -> 'anomali' ->> 'stempel_pendukung_batal')::int >= 1, r);
  -- stempel yang TIDAK menopang voucher ditebus: peran berizin tetap boleh
  c := 6202; perform pg_temp.cust(c); perform pg_temp.g5k(c, 3); d1 := (select i.id from public.invoices i where i.visit_id = pg_temp.vz(c, 1));
  r := pg_temp.tbatal(6, d1, 'r6p-fin-0002');
  perform pg_temp.ok('R305 FINANCE berizin membatalkan penerimaan nota stempel yang TIDAK menopang voucher ditebus: tetap diterima', r = 'ok', r);
end $r3$;

-- ═════════════ R4 (m3): kode LYL tidak terbaca semua pengguna login ═════════════
do $r4$
#variable_conflict use_column
declare c int; k text; raw text; r jsonb; n_v int; n_c int; v_staff_v int; v_staff_c int; v_doc_v int; v_own_v int; v_own_c int; v_fin int; v_adm int; v_gen_v int; v_gen_c int; x text;
begin
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001'); perform pg_temp.komit();
  update public.loyalti_grooming_setting set nilai_min_stempel = 1, tanggal_mulai = current_date - 30, ambang = 6, voucher_hari = null;
  c := 6301; perform pg_temp.cust(c); perform pg_temp.g5k(c, 5); k := pg_temp.kode(c); raw := pg_temp.raw(k);
  perform pg_temp.cust(6302); perform pg_temp.g5k(6302, 5);
  -- voucher + kode kampanye BIASA (bukan loyalti): tetap terbaca semua
  perform pg_temp.rep($q$insert into public.vouchers(id, code, tipe, nilai, is_active, valid_from, valid_until) values ('fe000000-0000-4000-8000-000000000001', 'UMUMR6', 'nominal', 1000, true, current_date, current_date + 5)$q$);
  perform pg_temp.rep($q$insert into public.campaign_codes(code, voucher_id, max_uses, is_active) values ('KMPR6', 'fe000000-0000-4000-8000-000000000001', 5, true)$q$);
  -- sebagai peran tertentu, baca langsung tabel (RLS nyata)
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000002'); set local role authenticated;
  select count(*) into v_staff_v from public.vouchers where code like 'LYLV-%'; select count(*) into v_staff_c from public.campaign_codes where code like 'LYL-%';
  select count(*) into v_gen_v from public.vouchers where code = 'UMUMR6'; select count(*) into v_gen_c from public.campaign_codes where code = 'KMPR6';
  reset role;
  perform pg_temp.ok('R401 STAFF membaca langsung tabel vouchers/campaign_codes: kode LYL tidak terlihat sama sekali (0 baris)', v_staff_v = 0 and v_staff_c = 0, v_staff_v || '/' || v_staff_c);
  perform pg_temp.ok('R402 voucher/kode kampanye BIASA tetap terbaca STAFF', v_gen_v = 1 and v_gen_c = 1, v_gen_v || '/' || v_gen_c);
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000005'); set local role authenticated;
  select count(*) into v_doc_v from public.vouchers where code like 'LYLV-%'; reset role;
  perform pg_temp.ok('R403 DOCTOR juga tidak melihat voucher LYL', v_doc_v = 0, v_doc_v::text);
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001'); set local role authenticated;
  select count(*) into v_own_v from public.vouchers where code like 'LYLV-%'; select count(*) into v_own_c from public.campaign_codes where code like 'LYL-%'; reset role;
  perform pg_temp.ok('R404 OWNER tetap melihat semua voucher/kode LYL (halaman voucher, kampanye, laporan)', v_own_v >= 2 and v_own_c >= 2, v_own_v || '/' || v_own_c);
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000006'); set local role authenticated; select count(*) into v_fin from public.campaign_codes where code like 'LYL-%'; reset role;
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000008'); set local role authenticated; select count(*) into v_adm from public.vouchers where code like 'LYLV-%'; reset role;
  perform pg_temp.ok('R405 FINANCE dan ADMIN_UMUM (peran laporan/pengelola) tetap melihat kode LYL', v_fin >= 2 and v_adm >= 2, v_fin || '/' || v_adm);
  -- akun pengelola yang DINONAKTIFKAN tidak lagi melihat kode LYL (kebijakan memeriksa is_active)
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001'); update public.profiles set is_active = false where id = 'fc100000-0000-4000-8000-000000000006';
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000006'); set local role authenticated; select count(*) into v_fin from public.campaign_codes where code like 'LYL-%'; select count(*) + v_fin into v_fin from public.vouchers where code like 'LYLV-%'; reset role;
  perform pg_temp.ok('R405b FINANCE yang dinonaktifkan: tidak melihat satu pun kode/voucher LYL (0 baris)', v_fin = 0, v_fin::text);
  update public.profiles set is_active = true where id = 'fc100000-0000-4000-8000-000000000006';
  -- pembacaan per pemilik lewat RPC (dipakai layar kasir/klinik): hanya milik pelanggan yang dipilih
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000002');
  r := pg_temp.kp(pg_temp.cid(c), null);
  perform pg_temp.ok('R406 RPC kode pemilik (STAFF): hanya kode aktif milik pelanggan yang dipilih, lengkap (voucher + kode kampanye)',
    pg_temp.alen(r) = 1 and r -> 0 -> 'kampanye' ->> 'code' = k and r -> 0 -> 'voucher' ->> 'code' = raw and (r -> 0 -> 'voucher' ->> 'customer_id')::uuid = pg_temp.cid(c), r::text);
  r := pg_temp.kp(pg_temp.cid(c), pg_temp.kode(6302));
  perform pg_temp.ok('R407 RPC dengan kode milik pelanggan LAIN dan pelanggan saya: kosong (tidak bocor lintas pemilik)', pg_temp.alen(r) = 0, r::text);
  r := pg_temp.kp(pg_temp.cid(c), lower(raw));
  perform pg_temp.ok('R408 RPC mencari satu kode (voucher mentah, huruf kecil) milik pemilik ini: ditemukan', pg_temp.alen(r) = 1 and r -> 0 -> 'kampanye' ->> 'code' = k, r::text);
  perform pg_temp.ok('R409 RPC tidak dapat dipanggil anon dan tanpa login ditolak',
    to_regprocedure('public.loyalti_grooming_kode_pemilik(uuid,text)') is not null and not has_function_privilege('anon', to_regprocedure('public.loyalti_grooming_kode_pemilik(uuid,text)'), 'execute') and has_function_privilege('authenticated', to_regprocedure('public.loyalti_grooming_kode_pemilik(uuid,text)'), 'execute')
    and pg_temp.kp(pg_temp.cid(c), null) ? '_err' is false, '');
  perform set_config('request.jwt.claim.sub', '', true); perform set_config('request.jwt.claims', '', true);
  x := pg_temp.kp(pg_temp.cid(c), null) ->> '_err';
  perform pg_temp.ok('R410 tanpa login: RPC ditolak LG_AKSES', x like '%LG_AKSES%', x);
  -- voucher yang dibatalkan: tidak ada di daftar layar, tetapi pencarian kode tetap menemukannya (aturan voucher biasa memberi pesan 'tidak aktif')
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001');
  x := pg_temp.try('select public.loyalti_grooming_batalkan(' || quote_literal(pg_temp.kode(6302)) || ', ''uji voucher batal di daftar'', ''r6r-batalv-0001'')');
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000002');
  r := pg_temp.kp(pg_temp.cid(6302), null);
  perform pg_temp.ok('R412 voucher yang sudah dibatalkan tidak ikut daftar kode aktif pemilik', x = 'ok' and pg_temp.alen(r) = 0, x || ' ' || r::text);
  r := pg_temp.kp(pg_temp.cid(6302), pg_temp.kode(6302));
  perform pg_temp.ok('R413 pencarian satu kode tetap menemukan voucher yang dibatalkan (tidak aktif), supaya pesan penolakannya jelas', pg_temp.alen(r) = 1 and (r -> 0 -> 'voucher' ->> 'is_active')::boolean is false, r::text);
  -- tebus lewat kode yang dibaca dari RPC tetap bekerja (kode kampanye + voucher mentah dari RPC dipakai klinik)
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000002');
  x := pg_temp.tebus(2, c, 6, 'r6r-tb', k);
  perform pg_temp.ok('R411 STAFF menebus kode yang dibacanya lewat RPC (tebus nyata tetap jalan di bawah RLS baru)', x = 'ok' and pg_temp.evs(c, 'tebus') = 1, x);
end $r4$;

-- ═════════════ R5 (m5): pembeda mutan setara M106 (kunci pemilik) dan M100 (FK customers) ═════════════
do $r5$
#variable_conflict use_column
declare c int := 6401; n int;
begin
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001'); perform pg_temp.komit();
  update public.loyalti_grooming_setting set nilai_min_stempel = 1, tanggal_mulai = current_date - 30, ambang = 6, voucher_hari = null;
  perform pg_temp.cust(c); perform pg_temp.g5k(c, 2);
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001');
  perform public.loyalti_grooming_status(pg_temp.cid(c));
  select count(*) into n from pg_locks where pid = pg_backend_pid() and locktype = 'advisory' and granted and ((classid::bigint << 32) | (objid::bigint & 4294967295)) = hashtextextended('lg:' || pg_temp.cid(c)::text, 0);
  perform pg_temp.ok('R501 sinkron (lewat status) MEMEGANG kunci pemilik (advisory lg:<pelanggan>) sampai akhir transaksi: terlihat di pg_locks (membedakan M106)', n = 1, n::text);
  select count(*) into n from pg_locks where pid = pg_backend_pid() and locktype = 'advisory' and granted and ((classid::bigint << 32) | (objid::bigint & 4294967295)) = hashtextextended('lg:' || pg_temp.cid(c + 1)::text, 0);
  perform pg_temp.ok('R502 kontrol: kunci milik pelanggan lain tidak dipegang', n = 0, n::text);
  select count(*) into n from pg_constraint k where k.contype = 'f' and k.confrelid = 'public.customers'::regclass and k.conrelid in ('public.loyalti_grooming_event'::regclass, 'public.loyalti_grooming_voucher'::regclass, 'public.loyalti_grooming_voucher_stempel'::regclass);
  perform pg_temp.ok('R503 aturan rancangan M-4: buku besar/voucher loyalti TIDAK punya FK ke customers (membedakan M100: FK itu menambah kunci baris pelanggan pada setiap tulis)', n = 0, n::text);
end $r5$;

-- ═════════════ R6: struktur (trigger putaran 6 terpasang, fungsi/RLS) ═════════════
do $r6$
declare n int;
begin
  select count(*) into n from pg_trigger where tgname in ('lg_komit_klinik_edit', 'lg_batal_klinik_bayar', 'lg_harus_lunas_klinik') and not tgisinternal;
  perform pg_temp.ok('R601 trigger putaran 6 terpasang (koreksi, batal penerimaan, harus lunas saat komit)', n = 3, n::text);
  select count(*) into n from pg_policy where polname in ('lg_lyl_baca_vouchers', 'lg_lyl_baca_campaign_codes') and not polpermissive and polcmd = 'r' and polrelid in ('public.vouchers'::regclass, 'public.campaign_codes'::regclass);
  perform pg_temp.ok('R602 dua kebijakan RLS RESTRICTIVE baca (vouchers, campaign_codes) terpasang', n = 2, n::text);
end $r6$;

select case when ok then 'PASS' else 'FAIL' end || E'\t' || name || case when ok then '' else E'\t' || coalesce(info, '') end from pg_temp.res order by n;
rollback;
