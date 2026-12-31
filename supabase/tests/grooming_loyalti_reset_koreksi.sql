-- Reset kartu setelah tebus, bagian KOREKSI NOTA (review independen PR #745): batal penerimaan, bayar ulang, koreksi baris, terbit ulang, void, petshop. Semua lewat RPC / posting NYATA.
-- BODY saja: dirangkai oleh scripts/test-lg-reset-tebus-postgres.py = pembantu e2e + pembantu putaran 6 (sampai 'do $r1$') + berkas ini. Satu transaksi, selalu ROLLBACK. Data fiktif.
-- Bentuk kartu: stempel/bebas/tebus_total, lalu vt = voucher yang masih bisa ditebus, vn = semua voucher yang pernah terbit. Setiap pembacaan juga membandingkan lg_segmen_kartu dengan lg_kartu.
create function pg_temp.kt(c int) returns text language sql as $$
  select k.a || case when k.a = coalesce(k.b, '-') then '' else ' SEGMEN BEDA ' || coalesce(k.b, '-') end || ' vt=' || pg_temp.live(c) || ' vn=' || pg_temp.nv(c)
    from (select (select x.stempel || '/' || x.bebas || '/' || x.tebus_total from clinic_private.lg_kartu(pg_temp.cid(c), clinic_private.lg_hari_ini()) x) as a,
                 (select x.stempel || '/' || x.bebas || '/' || x.tebus_total from clinic_private.lg_segmen_kartu(clinic_private.lg_hari_ini()) x where x.customer_id = pg_temp.cid(c)) as b) k $$;
create function pg_temp.st(c int) returns void language plpgsql as $$ begin perform pg_temp.as_('fc100000-0000-4000-8000-000000000001'); perform public.loyalti_grooming_status(pg_temp.cid(c)); end $$;   -- membuka layar = sinkron
create function pg_temp.bay(c int, k int) returns void language plpgsql as $$ declare r text := pg_temp.tpk(2, c, k, 'kor-' || c || '-' || k, 60000, 0, jsonb_build_array(pg_temp.ln(1, 60000))); begin if r <> 'ok' then raise exception 'bay: %', r; end if; end $$;
create function pg_temp.dokv(c int, k int) returns uuid language sql as $$ select i.id from public.invoices i where i.visit_id = pg_temp.vz(c, k) and i.voided_at is null order by i.created_at desc limit 1 $$;
create function pg_temp.satu() returns jsonb language sql as $$ select jsonb_build_array(pg_temp.ln(1, 60000)) $$;
create function pg_temp.dua() returns jsonb language sql as $$ select jsonb_build_array(pg_temp.ln(1, 60000), pg_temp.ln(3, 100000)) $$;
-- nota gratis: satu hewan digratiskan (60000), hewan kedua DIBAYAR 100000
create function pg_temp.tebus2(c int, k int, p_kode text) returns text language sql as $$ select pg_temp.tpv(2, c, k, 'kor2-' || c || '-' || k, 160000, 60000, pg_temp.dua(), p_kode, pg_temp.raw(p_kode)) $$;
create function pg_temp.terbit_ulang(d uuid, key text) returns text language plpgsql as $$
begin
  begin perform pg_temp.as_('fc100000-0000-4000-8000-000000000001'); perform public.clinic_void_reissue_invoice(d, key, 'uji terbit ulang'); perform pg_temp.komit();
  exception when others then return 'ERR:' || sqlstate || ':' || sqlerrm; end;
  return 'ok';
end $$;
create function pg_temp.void_dok(d uuid) returns void language plpgsql as $$ begin perform pg_temp.rep(format('update public.invoices set voided_at = now() where id = %L', d)); end $$;
create function pg_temp.nmark(c int) returns integer language plpgsql as $$ declare v integer; begin execute format('select count(*)::integer from public.loyalti_grooming_reset where customer_id = %L', pg_temp.cid(c)) into v; return v; exception when others then return -1; end $$;
create function pg_temp.sx(p text) returns text language plpgsql as $$ begin execute p; return null; exception when others then return 'ERR:' || sqlstate || ':' || sqlerrm; end $$;
create function pg_temp.cek(p_name text, c int, p_mau text, p_r text default '') returns void language sql as $$ select pg_temp.ok(p_name || ' [' || p_mau || ']', p_r !~ 'ERR' and pg_temp.kt(c) = p_mau, pg_temp.kt(c) || ' ' || p_r) $$;

do $$ begin
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000001'); perform pg_temp.komit();
  update public.loyalti_grooming_setting set nilai_min_stempel = 1, tanggal_mulai = current_date - 30, ambang = 6, voucher_hari = null;
end $$;

-- ═════════════ K1. Temuan 1: V1 ditebus, lalu nota penopang V2 dikoreksi: hak voucher kedua tidak pernah hilang ═════════════
do $k1$ declare c int; r text; d uuid;
begin
  c := 7101; perform pg_temp.cust(c); perform pg_temp.g5k(c, 10); r := pg_temp.tebus(2, c, 11, 'k1a', pg_temp.kode(c, 1));
  perform pg_temp.cek('K101 dua voucher, V1 ditebus: V2 utuh', c, '5/0/1 vt=1 vn=2', r);
  d := pg_temp.dokv(c, 10); r := pg_temp.tbatal(1, d, 'k1a-batal-01'); perform pg_temp.st(c);
  perform pg_temp.cek('K102 penerimaan nota ke-10 dibatalkan: empat stempel V2 lain tetap di kartu', c, '4/4/1 vt=0 vn=2', r);
  r := pg_temp.tbayar(1, d, 60000, 'k1a-bayar-01'); perform pg_temp.st(c);
  perform pg_temp.cek('K103 nota ke-10 dibayar ulang: voucher pengganti V2 terbit', c, '5/0/1 vt=1 vn=3', r);
  r := pg_temp.tebus(2, c, 12, 'k1a-t2', pg_temp.kode(c, 3));
  perform pg_temp.cek('K104 voucher pengganti itu benar-benar dapat ditebus', c, '0/0/2 vt=0 vn=3', r);

  c := 7102; perform pg_temp.cust(c); perform pg_temp.g5k(c, 10); r := pg_temp.tebus(2, c, 11, 'k1b', pg_temp.kode(c, 1)); d := pg_temp.dokv(c, 10);
  r := r || pg_temp.tbatal(1, d, 'k1b-batal-01') || pg_temp.tedit(1, d, 'k1b-edit-01', 60000, 0, pg_temp.satu(), null) || pg_temp.tbayar(1, d, 60000, 'k1b-bayar-01'); perform pg_temp.st(c);
  perform pg_temp.cek('K110 baris nota penopang V2 dikoreksi: voucher pengganti terbit', c, '5/0/1 vt=1 vn=3', r);
  r := pg_temp.terbit_ulang(pg_temp.dokv(c, 9), 'k1b-ulang-01'); perform pg_temp.st(c);
  perform pg_temp.cek('K111 nota penopang lain diterbitkan ulang: tetap satu voucher', c, '5/0/1 vt=1 vn=4', r);

  c := 7103; perform pg_temp.cust(c); perform pg_temp.g5k(c, 10); r := pg_temp.tebus(2, c, 11, 'k1c', pg_temp.kode(c, 1)); perform pg_temp.void_dok(pg_temp.dokv(c, 10)); perform pg_temp.st(c);
  perform pg_temp.cek('K120 nota penopang V2 di-void sesudah tebus: V2 batal, empat stempel lain tetap menghitung', c, '4/4/1 vt=0 vn=2', r);
  perform pg_temp.bay(c, 12);
  perform pg_temp.cek('K121 satu grooming berbayar lagi: voucher pengganti terbit', c, '5/0/1 vt=1 vn=3');

  c := 7104; perform pg_temp.cust(c); perform pg_temp.g5k(c, 10); r := pg_temp.tebus(2, c, 11, 'k1d', pg_temp.kode(c, 1)); perform pg_temp.as_('fc100000-0000-4000-8000-000000000001');
  perform public.loyalti_grooming_batalkan(pg_temp.kode(c, 2), 'uji batal oleh Owner', 'k1d-batalkan-0001');
  perform pg_temp.cek('K130 Owner membatalkan V2 sesudah tebus: lima stempelnya bebas (sama seperti aturan lama), tidak hangus', c, '5/5/1 vt=0 vn=2', r);
end $k1$;

-- ═════════════ K1b. Nota penopang V2 sedang dikoreksi TEPAT saat V1 ditebus: hasil sama, baik layar sempat dibuka maupun tidak ═════════════
do $k1b$ declare c int; r text; d uuid; buka boolean; n int := 0;
begin
  foreach buka in array array[false, true] loop
    c := 7111 + n; perform pg_temp.cust(c); perform pg_temp.g5k(c, 10); d := pg_temp.dokv(c, 10); r := pg_temp.tbatal(1, d, 'k1x-batal-' || c); if buka then perform pg_temp.st(c); end if;
    r := r || pg_temp.tebus(2, c, 11, 'k1x' || c, pg_temp.kode(c, 1)); perform pg_temp.st(c);
    perform pg_temp.cek('K140 penerimaan nota penopang V2 batal SEBELUM V1 ditebus (layar dibuka: ' || buka || '): empat stempel V2 dijaga', c, '4/4/1 vt=0 vn=2', r);
    r := pg_temp.tbayar(1, d, 60000, 'k1x-bayar-' || c); perform pg_temp.st(c);
    perform pg_temp.cek('K141 dibayar ulang sesudah V1 ditebus (layar dibuka: ' || buka || '): voucher pengganti terbit', c, '5/0/1 vt=1 vn=3', r);
    c := 7121 + n; perform pg_temp.cust(c); perform pg_temp.g5k(c, 10); perform pg_temp.void_dok(pg_temp.dokv(c, 10)); if buka then perform pg_temp.st(c); end if;
    r := pg_temp.tebus(2, c, 11, 'k1y' || c, pg_temp.kode(c, 1)); perform pg_temp.st(c);
    perform pg_temp.cek('K142 nota penopang V2 sudah di-VOID sebelum V1 ditebus (layar dibuka: ' || buka || '): V2 memang gugur, sisanya kartu lama', c, '0/0/1 vt=0 vn=2', r);
    n := n + 1;
  end loop;
  -- V2 gugur sementara, stempelnya sudah dipakai voucher pengganti V3; V3 ditebus: tidak ada jatah ganda untuk V2
  c := 7131; perform pg_temp.cust(c); perform pg_temp.g5k(c, 10); r := pg_temp.tebus(2, c, 11, 'k1z1', pg_temp.kode(c, 1)); d := pg_temp.dokv(c, 10); r := r || pg_temp.tbatal(1, d, 'k1z-batal-01'); perform pg_temp.st(c); perform pg_temp.bay(c, 12);
  perform pg_temp.cek('K150 V2 gugur sementara + satu stempel baru: V3 terbit dari empat stempel yang sama', c, '5/0/1 vt=1 vn=3', r);
  r := pg_temp.tebus(2, c, 13, 'k1z2', pg_temp.kode(c, 3)) || pg_temp.tbayar(1, d, 60000, 'k1z-bayar-01'); perform pg_temp.st(c);
  perform pg_temp.cek('K151 V3 ditebus lalu nota ke-10 dibayar ulang: nota lama tetap tertutup', c, '0/0/2 vt=0 vn=3', r);
  -- voucher sudah gugur karena nota yang di-void walau nota lain masih menunggu dibayar ulang: tidak dijaga
  c := 7132; perform pg_temp.cust(c); perform pg_temp.g5k(c, 10); r := pg_temp.tbatal(1, pg_temp.dokv(c, 10), 'k1w-batal-01'); perform pg_temp.void_dok(pg_temp.dokv(c, 9)); perform pg_temp.st(c);
  r := r || pg_temp.tebus(2, c, 11, 'k1w', pg_temp.kode(c, 1)); perform pg_temp.st(c);
  perform pg_temp.cek('K152 V2 gugur permanen (satu nota void) walau nota lain menunggu bayar ulang: kartu lama tertutup', c, '0/0/1 vt=0 vn=2', r);
  -- baris penopang V2 sudah di-REFUND (klinik) / diretur (petshop) sebelum V1 ditebus, layar belum dibuka: V2 gugur permanen, bukan sedang dikoreksi
  c := 7133; perform pg_temp.cust(c); perform pg_temp.g5k(c, 10);
  perform pg_temp.rep(format($q$insert into public.clinic_refund_items(refund_id, invoice_item_id, deskripsi, jenis, qty, amount, restock) select gen_random_uuid(), ii.id, 'Refund uji', 'jasa', 1, 60000, false from public.invoice_items ii where ii.invoice_id = %L$q$, pg_temp.dokv(c, 10)));
  r := pg_temp.tebus(2, c, 11, 'k1r', pg_temp.kode(c, 1)); perform pg_temp.st(c);
  perform pg_temp.cek('K153 baris penopang V2 di-refund sebelum V1 ditebus: kartu lama tertutup', c, '0/0/1 vt=0 vn=2', r);
  c := 7134; perform pg_temp.cust(c); perform pg_temp.g5k(c, 9); r := pg_temp.tsk('k1s-10', 2, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000)), 0);
  perform pg_temp.rep($q$insert into public.sales_returns(id, no_retur, sale_id, total) select 'f7134000-0000-4000-8000-000000000001', 'RT-K154', s.id, 60000 from public.sales s where s.no_struk = 'k1s-10'$q$);
  perform pg_temp.rep($q$insert into public.sales_return_items(return_id, source_line_id, nama, qty, harga) select 'f7134000-0000-4000-8000-000000000001', si.id, 'Grooming', 1, 60000 from public.sale_items si join public.sales s on s.id = si.sale_id where s.no_struk = 'k1s-10'$q$);
  r := r || pg_temp.tebus(2, c, 11, 'k1s', pg_temp.kode(c, 1)); perform pg_temp.st(c);
  perform pg_temp.cek('K154 struk petshop penopang V2 diretur sebelum V1 ditebus: kartu lama tertutup', c, '0/0/1 vt=0 vn=2', r);
end $k1b$;

-- ═════════════ K2. Temuan 2: nota GRATIS diterbitkan ulang / dikoreksi: stempel berbayar sesudahnya dan hewan kedua tidak hilang ═════════════
do $k2$ declare c int; r text; k text; d uuid;
begin
  c := 7201; perform pg_temp.cust(c); perform pg_temp.g5k(c, 7); k := pg_temp.kode(c); r := pg_temp.tebus2(c, 8, k); perform pg_temp.bay(c, 9); perform pg_temp.bay(c, 10);
  perform pg_temp.cek('K201 tebus di nota dua hewan + dua grooming berbayar', c, '3/3/1 vt=0 vn=1', r);
  r := pg_temp.terbit_ulang(pg_temp.dokv(c, 8), 'k2-ulang-0001'); perform pg_temp.st(c);
  perform pg_temp.cek('K202 nota gratis diterbitkan ulang: kartu tidak berubah', c, '3/3/1 vt=0 vn=1', r);
  r := pg_temp.tedit(1, pg_temp.dokv(c, 8), 'k2-edit-0001', 160000, 60000, pg_temp.dua(), pg_temp.raw(k)); perform pg_temp.st(c);
  perform pg_temp.cek('K203 nota pengganti dikoreksi: kartu tidak berubah', c, '3/3/1 vt=0 vn=1', r);
  r := pg_temp.terbit_ulang(pg_temp.dokv(c, 8), 'k2-ulang-0002'); perform pg_temp.st(c);
  perform pg_temp.cek('K204 diterbitkan ulang KEDUA kali (rantai dua lapis): kartu tidak berubah', c, '3/3/1 vt=0 vn=1', r);
  perform pg_temp.ok('K205 tetap SATU penanda untuk tebus ini', pg_temp.nmark(c) = 1, pg_temp.nmark(c)::text);
  perform pg_temp.bay(c, 11); perform pg_temp.bay(c, 12);
  perform pg_temp.cek('K206 dua grooming lagi (lima stempel baru): voucher berikutnya terbit', c, '5/0/1 vt=1 vn=2');
  perform pg_temp.void_dok(pg_temp.dokv(c, 8)); perform pg_temp.st(c);
  perform pg_temp.cek('K207 nota gratis terakhir benar-benar di-void: kode bebas, tujuh stempel lama kembali; voucher yang ditopang hewan kedua nota itu diganti', c, '11/1/0 vt=2 vn=3');
end $k2$;

-- ═════════════ K3. Temuan 3: nota LAMA yang sudah tertutup dikoreksi / dibayar ulang / diterbitkan ulang: tidak hidup lagi ═════════════
do $k3$ declare c int; r text; d uuid; i int;
begin
  c := 7301; perform pg_temp.cust(c); perform pg_temp.g5k(c, 9); r := pg_temp.tebus(2, c, 10, 'k3a', pg_temp.kode(c));
  for i in 6..9 loop d := pg_temp.dokv(c, i); r := r || pg_temp.tbatal(1, d, 'k3-batal-0' || i) || pg_temp.tedit(1, d, 'k3-edit-0' || i, 60000, 0, pg_temp.satu(), null) || pg_temp.tbayar(1, d, 60000, 'k3-bayar-0' || i); perform pg_temp.st(c); end loop;
  perform pg_temp.cek('K301 empat nota lama dikoreksi: kartu tetap 0', c, '0/0/1 vt=0 vn=1', r);
  r := pg_temp.terbit_ulang(pg_temp.dokv(c, 7), 'k3-ulang-0007'); perform pg_temp.st(c);
  perform pg_temp.cek('K302 nota lama diterbitkan ulang: kartu tetap 0', c, '0/0/1 vt=0 vn=1', r);
  d := pg_temp.dokv(c, 8); r := pg_temp.tbatal(1, d, 'k3-batal-28') || pg_temp.tedit(1, d, 'k3-edit-28', 160000, 0, pg_temp.dua(), null) || pg_temp.tbayar(1, d, 160000, 'k3-bayar-28'); perform pg_temp.st(c);
  perform pg_temp.cek('K303 nota lama dikoreksi menjadi dua grooming: tetap kartu lama', c, '0/0/1 vt=0 vn=1', r);
  d := pg_temp.dokv(c, 2); r := pg_temp.tbatal(1, d, 'k3-batal-02') || pg_temp.tedit(1, d, 'k3-edit-02', 60000, 0, pg_temp.satu(), null) || pg_temp.tbayar(1, d, 60000, 'k3-bayar-02'); perform pg_temp.st(c);
  perform pg_temp.cek('K304 nota penopang voucher yang SUDAH ditebus dikoreksi: stempelnya tidak muncul sebagai stempel baru', c, '0/0/1 vt=0 vn=1', r);
  perform pg_temp.bay(c, 11);
  perform pg_temp.cek('K305 grooming berbayar baru tetap menghitung', c, '1/1/1 vt=0 vn=1');
  -- dua stempel di satu nota: satu menopang V2, satu sisa bebas
  c := 7302; perform pg_temp.cust(c); perform pg_temp.g5k(c, 9); r := pg_temp.tpk(2, c, 10, 'k3b-dua', 160000, 0, pg_temp.dua());
  perform pg_temp.cek('K310 nota ke-10 berisi dua grooming: satu menopang V2, satu bebas', c, '11/1/0 vt=2 vn=2', r);
  r := pg_temp.tebus(2, c, 11, 'k3b', pg_temp.kode(c, 1)); perform pg_temp.cek('K311 V1 ditebus: yang bebas tertutup, penopang V2 tetap', c, '5/0/1 vt=1 vn=2', r);
  d := pg_temp.dokv(c, 10); r := pg_temp.tbatal(1, d, 'k3b-batal-01') || pg_temp.tedit(1, d, 'k3b-edit-01', 160000, 0, pg_temp.dua(), null) || pg_temp.tbayar(1, d, 160000, 'k3b-bayar-01'); perform pg_temp.st(c);
  perform pg_temp.cek('K312 nota ke-10 dikoreksi: jatahnya tetap SATU stempel (bukan dua)', c, '5/0/1 vt=1 vn=3', r);
end $k3$;

-- ═════════════ K4. Temuan 4: penerimaan nota GRATIS dibatalkan, dibuka, dibayar ulang: stempel lama tidak hidup, tidak ada voucher baru ═════════════
do $k4$ declare c int; r text; k text; d uuid;
begin
  c := 7401; perform pg_temp.cust(c); perform pg_temp.g5k(c, 9); k := pg_temp.kode(c); r := pg_temp.tebus2(c, 10, k); perform pg_temp.bay(c, 11); d := pg_temp.dokv(c, 10);
  perform pg_temp.cek('K401 tebus + satu berbayar', c, '2/2/1 vt=0 vn=1', r);
  r := pg_temp.tbatal(1, d, 'k4-batal-01'); perform pg_temp.st(c);
  perform pg_temp.cek('K402 penerimaan nota gratis dibatalkan: empat sisa lama TETAP tertutup, tidak ada voucher baru', c, '6/1/0 vt=1 vn=1', r);
  r := pg_temp.tbayar(1, d, 100000, 'k4-bayar-01'); perform pg_temp.st(c);
  perform pg_temp.cek('K403 dibayar ulang: persis seperti semula', c, '2/2/1 vt=0 vn=1', r);
  r := pg_temp.tbatal(1, d, 'k4-batal-02') || pg_temp.tedit(1, d, 'k4-edit-02', 160000, 60000, pg_temp.dua(), pg_temp.raw(k)); perform pg_temp.st(c);
  perform pg_temp.cek('K404 sedang dikoreksi (baris sudah diganti, belum dibayar): sisa lama tetap tertutup', c, '6/1/0 vt=1 vn=1', r);
  r := pg_temp.tbayar(1, d, 100000, 'k4-bayar-02'); perform pg_temp.st(c);
  perform pg_temp.cek('K405 koreksi selesai dibayar: persis seperti semula', c, '2/2/1 vt=0 vn=1', r);
  c := 7402; perform pg_temp.cust(c); perform pg_temp.g5k(c, 9); r := pg_temp.tebus2(c, 10, pg_temp.kode(c)); perform pg_temp.bay(c, 11);
  r := r || pg_temp.terbit_ulang(pg_temp.dokv(c, 10), 'k4-ulang-01'); d := pg_temp.dokv(c, 10); r := r || pg_temp.tbatal(1, d, 'k4-batal-03');
  perform pg_temp.ok('K406 kode tidak bisa dilepas dari nota gratis (juga nota penggantinya) lewat koreksi', r = 'okokok' and pg_temp.tedit(1, d, 'k4-edit-03', 160000, 0, pg_temp.dua(), null) like 'ERR:%KODE_KAMPANYE%', r);
end $k4$;

-- ═════════════ K5. Petshop: nota gratis petshop juga menutup kartu lama; campur dengan klinik ═════════════
do $k5$ declare c int; r text;
begin
  c := 7501; perform pg_temp.cust(c); perform pg_temp.g5pk(c, 8); r := pg_temp.jual_kode('k5t', c, jsonb_build_array(pg_temp.sl2(1, 60000), pg_temp.sl2(3, 100000)), 60000, pg_temp.kode(c));
  perform pg_temp.cek('K501 tebus di petshop (dua hewan, satu dibayar): tiga sisa lama tertutup', c, '1/1/1 vt=0 vn=1', r);
  r := pg_temp.tsk('k5b', 2, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000)), 0); perform pg_temp.bay(c, 9);
  perform pg_temp.cek('K502 satu petshop dan satu klinik sesudahnya menghitung', c, '3/3/1 vt=0 vn=1', r);
  perform pg_temp.ok('K503 satu penanda untuk tebus petshop', pg_temp.nmark(c) = 1, pg_temp.nmark(c)::text);
  perform pg_temp.rep(format('update public.sales set voided_at = now() where campaign_code = %L', pg_temp.kode(c))); perform pg_temp.st(c);
  perform pg_temp.cek('K504 struk gratis petshop di-void: delapan stempel lama kembali', c, '10/0/0 vt=2 vn=2');
end $k5$;

-- ═════════════ K6. Tebus LAMA (sebelum migrasi, tanpa penanda): mengoreksi atau menerbitkan ulang nota gratisnya sesudah migrasi tidak mengubah aturannya ═════════════
do $k6$ declare c int; r text; k text; d uuid;
begin
  c := 7601; perform pg_temp.cust(c); perform pg_temp.g5k(c, 7); k := pg_temp.kode(c); perform pg_temp.sx('alter table public.loyalti_grooming_event disable trigger lg_reset_tebus');
  r := pg_temp.tebus2(c, 8, k); perform pg_temp.sx('alter table public.loyalti_grooming_event enable trigger lg_reset_tebus');
  perform pg_temp.cek('K601 tebus lama: dua sisa masih terbawa', c, '3/3/1 vt=0 vn=1', r);
  d := pg_temp.dokv(c, 8); r := pg_temp.tbatal(1, d, 'k6-batal-01') || pg_temp.tedit(1, d, 'k6-edit-01', 160000, 60000, pg_temp.dua(), pg_temp.raw(k)) || pg_temp.tbayar(1, d, 100000, 'k6-bayar-01') || pg_temp.terbit_ulang(d, 'k6-ulang-01'); perform pg_temp.st(c);
  perform pg_temp.cek('K602 nota gratis lama dikoreksi lalu diterbitkan ulang: kartu tidak berubah', c, '3/3/1 vt=0 vn=1', r);
  perform pg_temp.ok('K603 tetap tanpa penanda', pg_temp.nmark(c) <= 0, pg_temp.nmark(c)::text);
  -- pembersihan data lama: potret dengan batas = waktu tebus asli; grooming yang dibayar sesudah tebus itu tetap menghitung
  c := 7602; perform pg_temp.cust(c); perform pg_temp.g5k(c, 7); perform pg_temp.sx('alter table public.loyalti_grooming_event disable trigger lg_reset_tebus');
  r := pg_temp.tebus(2, c, 8, 'k6b', pg_temp.kode(c)); perform pg_temp.sx('alter table public.loyalti_grooming_event enable trigger lg_reset_tebus'); perform pg_temp.bay(c, 9);
  r := r || coalesce(pg_temp.sx(format($q$insert into public.loyalti_grooming_reset(customer_id, voucher_id, akar_dok, tebus_event_id, nota, sebab) select e.customer_id, e.voucher_id, e.dokumen_id, e.id,
     clinic_private.lg_potret_tutup(e.customer_id, e.voucher_id, e.dokumen_id, e.created_at), 'pembersihan' from public.loyalti_grooming_event e where e.customer_id = %L and e.jenis = 'tebus'$q$, pg_temp.cid(c))), 'ok');
  perform pg_temp.cek('K604 potret susulan: dua sisa sebelum tebus tertutup, grooming sesudah tebus tetap', c, '1/1/1 vt=0 vn=1', r);
  -- V1 ditebus SEBELUM migrasi (tanpa penanda), V2 ditebus sesudahnya: koreksi nota penopang V1 tidak memunculkan stempel
  c := 7603; perform pg_temp.cust(c); perform pg_temp.g5k(c, 10); perform pg_temp.sx('alter table public.loyalti_grooming_event disable trigger lg_reset_tebus');
  r := pg_temp.tebus(2, c, 11, 'k6c', pg_temp.kode(c, 1)); perform pg_temp.sx('alter table public.loyalti_grooming_event enable trigger lg_reset_tebus'); r := r || pg_temp.tebus(2, c, 12, 'k6d', pg_temp.kode(c, 2));
  d := pg_temp.dokv(c, 3); r := r || pg_temp.tbatal(1, d, 'k6c-batal-01') || pg_temp.tedit(1, d, 'k6c-edit-01', 60000, 0, pg_temp.satu(), null) || pg_temp.tbayar(1, d, 60000, 'k6c-bayar-01'); perform pg_temp.st(c);
  perform pg_temp.cek('K605 tebus lama lalu tebus baru, nota penopang tebus lama dikoreksi: kartu tetap 0', c, '0/0/2 vt=0 vn=2', r);
end $k6$;

-- ═════════════ K7. Dua voucher ditebus, lalu nota gratis PERTAMA di-void: hak voucher pertama kembali dan tahan koreksi; sisa lama tetap tertutup oleh tebus kedua ═════════════
do $k7$ declare c int; r text; d uuid;
begin
  c := 7701; perform pg_temp.cust(c); perform pg_temp.g5k(c, 12); r := pg_temp.tebus(2, c, 13, 'k7a', pg_temp.kode(c, 1)) || pg_temp.tebus(2, c, 14, 'k7b', pg_temp.kode(c, 2));
  perform pg_temp.cek('K701 dua voucher ditebus', c, '0/0/2 vt=0 vn=2', r);
  perform pg_temp.void_dok(pg_temp.dokv(c, 13)); perform pg_temp.st(c);
  perform pg_temp.cek('K702 nota gratis pertama di-void: V1 bisa ditebus lagi dengan lima stempelnya', c, '5/0/1 vt=1 vn=2');
  d := pg_temp.dokv(c, 3); r := pg_temp.tbatal(1, d, 'k7-batal-01') || pg_temp.tedit(1, d, 'k7-edit-01', 60000, 0, pg_temp.satu(), null) || pg_temp.tbayar(1, d, 60000, 'k7-bayar-01'); perform pg_temp.st(c);
  perform pg_temp.cek('K703 nota penopang V1 dikoreksi sesudah itu: voucher pengganti terbit', c, '5/0/1 vt=1 vn=3', r);
  -- nota penopang V1 di-void Owner sesudah V1 ditebus; V2 ditebus; barulah nota gratis pertama di-void: V1 gugur, tetapi empat stempel lainnya tidak hangus
  c := 7702; perform pg_temp.cust(c); perform pg_temp.g5k(c, 12); r := pg_temp.tebus(2, c, 13, 'k7c', pg_temp.kode(c, 1)); perform pg_temp.void_dok(pg_temp.dokv(c, 3));
  r := r || pg_temp.tebus(2, c, 14, 'k7d', pg_temp.kode(c, 2)); perform pg_temp.void_dok(pg_temp.dokv(c, 13)); perform pg_temp.st(c);
  perform pg_temp.cek('K704 V1 kembali dengan satu penopang void: empat stempelnya tetap di kartu, sisa lama tetap tertutup', c, '4/4/1 vt=0 vn=2', r);
end $k7$;

-- ═════════════ K8. Layar Segmen sebelum dibukukan (stempel virtual) sama dengan sesudah dibukukan ═════════════
do $k8$ declare c int; r text; v text;
begin
  c := 7801; perform pg_temp.cust(c); perform pg_temp.g5k(c, 11); r := pg_temp.tebus(2, c, 12, 'k8a', pg_temp.kode(c, 1));
  perform pg_temp.rep(format('update public.invoice_items set id = gen_random_uuid() where invoice_id in (%L, %L)', pg_temp.dokv(c, 11), pg_temp.dokv(c, 10)));   -- baris diganti, belum sinkron
  select x.stempel || '/' || x.bebas || '/' || x.tebus_total into v from clinic_private.lg_segmen_kartu(clinic_private.lg_hari_ini()) x where x.customer_id = pg_temp.cid(c);
  perform pg_temp.ok('K801 sebelum dibukukan: nota tertutup tidak muncul, nota penopang V2 dihitung satu (5/1/1)', r = 'ok' and v = '5/1/1', coalesce(v, 'null') || ' ' || r);
  perform pg_temp.st(c); perform pg_temp.cek('K802 sesudah dibukukan', c, '5/0/1 vt=1 vn=3');
  perform pg_temp.rep(format($q$insert into public.invoice_items(invoice_id, deskripsi, qty, harga, jenis, item_id) values (%L, 'baris tambahan', 1, 60000, 'jasa', 'fc400000-0000-4000-8000-000000000001')$q$, pg_temp.dokv(c, 9)));
  select x.stempel || '/' || x.bebas || '/' || x.tebus_total into v from clinic_private.lg_segmen_kartu(clinic_private.lg_hari_ini()) x where x.customer_id = pg_temp.cid(c);
  perform pg_temp.ok('K803 baris tambahan di nota penopang yang jatahnya sudah terpakai: tidak muncul sebagai stempel virtual (5/0/1)', v = '5/0/1', coalesce(v, 'null'));
end $k8$;

-- ═════════════ K10. "Ubah transaksi" petshop (RPC edit_posted_pos_sale): struk pengganti ber-id BARU, terhubung lewat sale_edits, dan tetap tergolong struk asalnya ═════════════
create function pg_temp.srk(ref text) returns uuid language sql as $$ select s.id from public.sales s where (s.no_struk = ref or s.no_struk ~ ('^' || ref || '-U[0-9]+$')) and s.voided_at is null order by s.created_at desc limit 1 $$;
-- memanggil RPC sebagai role authenticated (izin nyata), lalu 'komit'
create function pg_temp.rpc(p_sql text, uid int default 1) returns text language plpgsql as $$
begin
  begin perform pg_temp.as_('fc100000-0000-4000-8000-00000000000' || uid); set local role authenticated; execute p_sql; reset role; perform pg_temp.komit();
  exception when others then reset role; return 'ERR:' || sqlstate || ':' || left(sqlerrm, 200); end;
  return 'ok';
end $$;
create function pg_temp.pl(i int, h numeric) returns jsonb language sql as $$ select jsonb_build_object('item_id', 'fc400000-0000-4000-8000-0000000000' || lpad(i::text, 2, '0'), 'nama', 'Grooming', 'qty', 1, 'harga', h, 'satuan', 'jasa', 'faktor', 1) $$;
create function pg_temp.psatu() returns jsonb language sql as $$ select jsonb_build_array(pg_temp.pl(1, 60000)) $$;
create function pg_temp.pdua() returns jsonb language sql as $$ select jsonb_build_array(pg_temp.pl(1, 60000), pg_temp.pl(3, 100000)) $$;
create function pg_temp.ubah(d uuid, key text, disc numeric, lines jsonb) returns text language plpgsql as $$
declare sub numeric := (select sum((x ->> 'qty')::numeric * (x ->> 'harga')::numeric) from jsonb_array_elements(lines) x); tot numeric := sub - disc;
begin
  return pg_temp.rpc(format('select public.edit_posted_pos_sale(%L::uuid, %s, %L, %L, %L::jsonb)', d, (select s.revision from public.sales s where s.id = d), key, 'uji ubah transaksi',
    jsonb_build_object('header', jsonb_build_object('subtotal', sub, 'discount', disc, 'diskon_kategori', 0, 'total', tot, 'merchant_fee_total', 0, 'metode_bayar', 'Tunai', 'bayar', tot, 'kembali', 0,
      'payment_plan', case when tot = 0 then '[]'::jsonb else jsonb_build_array(jsonb_build_object('method', 'Tunai', 'amount', tot)) end, 'poin_earned', 0), 'lines', lines)::text));
end $$;
create function pg_temp.pbatal(d uuid, key text) returns text language sql as $$ select pg_temp.rpc(format('select public.cancel_pos_sale_receipt(%L::uuid, %s, %L, %L, null)', d, (select s.revision from public.sales s where s.id = d), key, 'uji batal penerimaan')) $$;
create function pg_temp.pbayar(d uuid, amt numeric, key text) returns text language sql as $$ select pg_temp.rpc(format('select public.receive_pos_sale_payment(%L::uuid, %s, %L, %L::jsonb, null, null)', d, (select s.revision from public.sales s where s.id = d), key, jsonb_build_array(jsonb_build_object('method', 'Tunai', 'amount', amt)))) $$;
create function pg_temp.pvoid(d uuid, key text) returns text language sql as $$ select pg_temp.rpc(format('select public.cancel_posted_sale(%L::uuid, %s, %L, %L)', d, (select s.revision from public.sales s where s.id = d), key, 'uji pembatalan resmi')) $$;
create function pg_temp.jual(ref text, c int) returns text language sql as $$ select pg_temp.tsk(ref, 2, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000)), 0) $$;
create function pg_temp.retur(d uuid, baris int, key text) returns text language sql as $$ select pg_temp.rpc(format('select public.post_sales_return_with_payout(%L::uuid, %L, %L::jsonb, %L::jsonb)', d, key, jsonb_build_object('tanggal', clinic_private.lg_hari_ini(), 'dari', 'kasir', 'refund_method', 'Tunai')::text,
  (select jsonb_build_array(jsonb_build_object('source_line_id', si.id, 'item_id', si.item_id, 'qty', 1, 'satuan', 'jasa', 'kondisi', 'baik')) from public.sale_items si where si.sale_id = d and si.item_id = ('fc400000-0000-4000-8000-0000000000' || lpad(baris::text, 2, '0'))::uuid)::text)) $$;

do $k10$ declare c int; r text; k text; i int;
begin
  -- struk GRATIS diubah
  c := 8001; perform pg_temp.cust(c); perform pg_temp.g5pk(c, 7); k := pg_temp.kode(c); r := pg_temp.jual_kode('k10a', c, jsonb_build_array(pg_temp.sl2(1, 60000), pg_temp.sl2(3, 100000)), 60000, k) || pg_temp.jual('k10a-2', c); perform pg_temp.bay(c, 9);
  perform pg_temp.cek('K1001 tebus petshop dua hewan + satu petshop + satu klinik berbayar', c, '3/3/1 vt=0 vn=1', r);
  r := pg_temp.ubah(pg_temp.srk('k10a'), 'k10a-ubah-1', 60000, pg_temp.pdua()); perform pg_temp.st(c);
  perform pg_temp.cek('K1002 struk gratis petshop diubah (isi sama): stempel berbayar tidak hilang', c, '3/3/1 vt=0 vn=1', r);
  r := pg_temp.ubah(pg_temp.srk('k10a'), 'k10a-ubah-2', 60000, pg_temp.pdua()) || pg_temp.ubah(pg_temp.srk('k10a'), 'k10a-ubah-3', 60000, pg_temp.pdua()); perform pg_temp.st(c);
  perform pg_temp.cek('K1003 diubah tiga kali (rantai tiga lapis): kartu tidak berubah', c, '3/3/1 vt=0 vn=1', r);
  perform pg_temp.ok('K1004 tetap SATU penanda untuk tebus ini', pg_temp.nmark(c) = 1, pg_temp.nmark(c)::text);
  r := pg_temp.ubah(pg_temp.srk('k10a'), 'k10a-ubah-4', 60000, pg_temp.pdua() || jsonb_build_array(pg_temp.pl(3, 100000))); perform pg_temp.st(c);
  perform pg_temp.cek('K1005 struk gratis ditambah hewan ketiga berbayar: bertambah satu stempel', c, '4/4/1 vt=0 vn=1', r);
  r := pg_temp.pvoid(pg_temp.srk('k10a'), 'k10a-void-1');
  perform pg_temp.ok('K1006 pembatalan resmi struk gratis hasil ubah tetap ditolak (kode terpakai)', r like 'ERR:%voucher atau promo%', r);
  perform pg_temp.rep(format('update public.sales set voided_at = now() where id = %L', pg_temp.srk('k10a'))); perform pg_temp.st(c);
  perform pg_temp.cek('K1007 struk gratis terakhir di-void: penutupan lepas, tujuh stempel lama dan kode kembali', c, '9/4/0 vt=1 vn=1');

  -- struk LAMA yang sudah tertutup diubah
  c := 8002; perform pg_temp.cust(c); perform pg_temp.g5pk(c, 9); r := pg_temp.jual_kode('k10b', c, jsonb_build_array(pg_temp.sl2(1, 60000)), 60000, pg_temp.kode(c));
  for i in 6..9 loop r := r || pg_temp.ubah(pg_temp.srk('g5pk-' || c || '-' || i), 'k10b-ubah-' || i, 0, pg_temp.psatu()); perform pg_temp.st(c); end loop;
  perform pg_temp.cek('K1010 empat struk lama diubah (isi sama): kartu tetap 0', c, '0/0/1 vt=0 vn=1', r);
  r := pg_temp.ubah(pg_temp.srk('g5pk-' || c || '-7'), 'k10b-ubah-27', 0, pg_temp.pdua()); perform pg_temp.st(c);
  perform pg_temp.cek('K1011 struk lama diubah lagi menjadi dua grooming: tetap kartu lama', c, '0/0/1 vt=0 vn=1', r);
  r := pg_temp.jual('k10b-baru', c); perform pg_temp.cek('K1012 grooming berbayar baru menghitung', c, '1/1/1 vt=0 vn=1', r);
  r := pg_temp.ubah(pg_temp.srk('k10b-baru'), 'k10b-ubah-30', 0, pg_temp.psatu()); perform pg_temp.st(c);
  perform pg_temp.cek('K1013 struk baru itu diubah: tetap satu', c, '1/1/1 vt=0 vn=1', r);
  -- penopang voucher yang SUDAH ditebus diubah, lalu struk gratisnya diubah (boleh ditolak aturan lama; kartu tidak boleh berubah)
  r := pg_temp.ubah(pg_temp.srk('g5pk-' || c || '-2'), 'k10b-ubah-02', 0, pg_temp.psatu()); perform pg_temp.st(c);
  perform pg_temp.cek('K1014 struk penopang voucher yang sudah ditebus diubah: tidak muncul sebagai stempel baru', c, '1/1/1 vt=0 vn=1', r);
  r := pg_temp.ubah(pg_temp.srk('k10b'), 'k10b-ubah-99', 60000, pg_temp.psatu()); perform pg_temp.st(c);
  perform pg_temp.ok('K1015 sesudah itu struk gratisnya diubah: berhasil atau ditolak LG_VOUCHER, kartu tetap', (r = 'ok' or r like 'ERR:%LG_VOUCHER%') and pg_temp.kt(c) = '1/1/1 vt=0 vn=1', pg_temp.kt(c) || ' ' || r);

  -- struk penopang voucher KEDUA diubah: sesudah tebus, sebelum tebus, dan dua-duanya
  c := 8003; perform pg_temp.cust(c); perform pg_temp.g5pk(c, 10); r := pg_temp.jual_kode('k10c', c, jsonb_build_array(pg_temp.sl2(1, 60000)), 60000, pg_temp.kode(c, 1)) || pg_temp.ubah(pg_temp.srk('g5pk-' || c || '-10'), 'k10c-ubah-1', 0, pg_temp.psatu()); perform pg_temp.st(c);
  perform pg_temp.cek('K1020 penopang V2 diubah sesudah V1 ditebus: voucher pengganti terbit', c, '5/0/1 vt=1 vn=3', r);
  r := pg_temp.ubah(pg_temp.srk('g5pk-' || c || '-10'), 'k10c-ubah-2', 0, pg_temp.pdua()); perform pg_temp.st(c);
  perform pg_temp.cek('K1021 diubah lagi menjadi dua grooming: jatahnya tetap SATU stempel', c, '5/0/1 vt=1 vn=4', r);
  r := pg_temp.jual_kode('k10c-2', c, jsonb_build_array(pg_temp.sl2(1, 60000)), 60000, pg_temp.kode(c, 4)); perform pg_temp.cek('K1022 voucher pengganti itu dapat ditebus', c, '0/0/2 vt=0 vn=4', r);
  c := 8004; perform pg_temp.cust(c); perform pg_temp.g5pk(c, 11); r := pg_temp.ubah(pg_temp.srk('g5pk-' || c || '-10'), 'k10d-ubah-1', 0, pg_temp.psatu()) || pg_temp.ubah(pg_temp.srk('g5pk-' || c || '-6'), 'k10d-ubah-2', 0, pg_temp.psatu());
  r := r || pg_temp.jual_kode('k10d', c, jsonb_build_array(pg_temp.sl2(1, 60000)), 60000, pg_temp.kode(c, 1)); perform pg_temp.st(c);
  perform pg_temp.cek('K1023 struk diubah SEBELUM V1 ditebus: V2 dijaga, satu sisa tertutup', c, '5/0/1 vt=1 vn=' || pg_temp.nv(c), r);
  for i in 6..11 loop r := pg_temp.ubah(pg_temp.srk('g5pk-' || c || '-' || i), 'k10d-ubah-9' || i, 0, pg_temp.psatu()); perform pg_temp.st(c); perform pg_temp.cek('K1024 lalu struk ke-' || i || ' diubah (lagi) sesudah tebus: kartu tetap', c, '5/0/1 vt=1 vn=' || pg_temp.nv(c), r); end loop;
  -- struk hasil ubah benar-benar dibatalkan lewat pembatalan resmi: hanya stempel itu yang gugur
  r := pg_temp.pvoid(coalesce((select e.dokumen_id from public.loyalti_grooming_voucher_stempel s join public.loyalti_grooming_event e on e.id = s.event_id where s.aktif and e.customer_id = pg_temp.cid(c) and e.dokumen_id in (select x.new_sale_id from public.sale_edits x)
      and not exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = s.voucher_id and t.jenis = 'tebus') limit 1), gen_random_uuid()), 'k10d-void'); perform pg_temp.st(c);
  perform pg_temp.cek('K1025 struk penopang V2 hasil ubah DIBATALKAN resmi: empat stempel lain tetap menghitung', c, '4/4/1 vt=0 vn=' || pg_temp.nv(c), r);
  r := pg_temp.jual('k10d-baru', c); perform pg_temp.cek('K1026 satu grooming berbayar lagi: voucher pengganti terbit', c, '5/0/1 vt=1 vn=' || pg_temp.nv(c), r);

  -- tebus LAMA tanpa penanda: struk gratisnya diubah sesudah migrasi -> tetap aturan lama, tanpa penanda
  c := 8005; perform pg_temp.cust(c); perform pg_temp.g5pk(c, 7); perform pg_temp.sx('alter table public.loyalti_grooming_event disable trigger lg_reset_tebus');
  r := pg_temp.jual_kode('k10e', c, jsonb_build_array(pg_temp.sl2(1, 60000), pg_temp.sl2(3, 100000)), 60000, pg_temp.kode(c)); perform pg_temp.sx('alter table public.loyalti_grooming_event enable trigger lg_reset_tebus');
  r := r || pg_temp.ubah(pg_temp.srk('k10e'), 'k10e-ubah-1', 60000, pg_temp.pdua()); perform pg_temp.st(c);
  perform pg_temp.cek('K1030 tebus petshop lama, struk gratisnya diubah: kartu tidak berubah', c, '3/3/1 vt=0 vn=1', r);
  perform pg_temp.ok('K1031 tetap tanpa penanda', pg_temp.nmark(c) = 0, pg_temp.nmark(c)::text);
  -- pembersihan susulan pada struk gratis yang sudah pernah diubah: batas = tebus pertama di struk asal
  r := pg_temp.jual('k10e-baru', c) || coalesce(pg_temp.sx(format($q$insert into public.loyalti_grooming_reset(customer_id, voucher_id, akar_dok, tebus_event_id, nota, sebab) select e.customer_id, e.voucher_id, clinic_private.lg_akar_dok(e.dokumen_id), e.id,
     clinic_private.lg_potret_tutup(e.customer_id, e.voucher_id, clinic_private.lg_akar_dok(e.dokumen_id), (select min(x.created_at) from public.loyalti_grooming_event x where x.voucher_id = e.voucher_id and x.jenis = 'tebus')), 'pembersihan'
     from public.loyalti_grooming_event e where e.customer_id = %L and e.jenis = 'tebus' and clinic_private.lg_sah(e)$q$, pg_temp.cid(c))), 'ok');
  perform pg_temp.cek('K1032 potret susulan untuk tebus itu: dua sisa lama tertutup, hewan kedua dan grooming sesudahnya tetap', c, '2/2/1 vt=0 vn=1', r);
end $k10$;

-- ═════════════ K11. Jalur lain pada dokumen ber-tebus, semua lewat RPC nyata: batal penerimaan petshop, retur/refund, batalkan lalu jual lagi ═════════════
do $k11$ declare c int; r text; d uuid;
begin
  -- batal penerimaan + bayar ulang petshop: id struk tetap
  c := 8101; perform pg_temp.cust(c); perform pg_temp.g5pk(c, 12); r := pg_temp.jual_kode('k11a', c, jsonb_build_array(pg_temp.sl2(1, 60000), pg_temp.sl2(3, 100000)), 60000, pg_temp.kode(c, 1));
  perform pg_temp.cek('K1101 dua voucher + dua sisa, V1 ditebus di petshop (hewan kedua dibayar)', c, '6/1/1 vt=1 vn=2', r);
  d := pg_temp.srk('k11a'); r := pg_temp.pbatal(d, 'k11a-b1'); perform pg_temp.st(c); r := r || pg_temp.pbayar(d, 100000, 'k11a-p1'); perform pg_temp.st(c);
  perform pg_temp.cek('K1102 penerimaan struk gratis dibatalkan lalu dibayar ulang: persis semula', c, '6/1/1 vt=1 vn=' || pg_temp.nv(c), r);
  d := pg_temp.srk('g5pk-' || c || '-12'); r := pg_temp.pbatal(d, 'k11a-b2') || pg_temp.pbayar(d, 60000, 'k11a-p2'); perform pg_temp.st(c);
  perform pg_temp.cek('K1103 struk lama tertutup dibatalkan penerimaannya lalu dibayar ulang: tetap tertutup', c, '6/1/1 vt=1 vn=' || pg_temp.nv(c), r);
  -- retur resmi (uang kembali): struk tertutup, struk hasil ubah, penopang V2, hewan kedua di struk gratis
  r := pg_temp.retur(pg_temp.srk('g5pk-' || c || '-11'), 1, 'k11a-r1'); perform pg_temp.st(c);
  perform pg_temp.cek('K1104 struk lama tertutup diretur: kartu tidak berubah', c, '6/1/1 vt=1 vn=' || pg_temp.nv(c), r);
  r := pg_temp.ubah(pg_temp.srk('g5pk-' || c || '-8'), 'k11a-u1', 0, pg_temp.psatu()) || pg_temp.retur(pg_temp.srk('g5pk-' || c || '-8'), 1, 'k11a-r2'); perform pg_temp.st(c);
  perform pg_temp.cek('K1105 penopang V2 diubah lalu diretur: empat stempel V2 dan hewan kedua tinggal, voucher terbit lagi dari kelimanya', c, '5/0/1 vt=1 vn=' || pg_temp.nv(c), r);
  r := pg_temp.retur(pg_temp.srk('k11a'), 3, 'k11a-r3'); perform pg_temp.st(c);
  perform pg_temp.cek('K1106 hewan kedua di struk gratis diretur: hanya stempelnya yang gugur', c, '4/4/1 vt=0 vn=' || pg_temp.nv(c), r);
  -- struk penopang V2 (hasil ubah) sedang dibatalkan penerimaannya TEPAT saat V1 ditebus, lalu dibayar ulang. Petshop: batal penerimaan tidak mengosongkan payments_finalized_at, jadi buku besar loyalti tidak berubah (aturan lama)
  c := 8105; perform pg_temp.cust(c); perform pg_temp.g5pk(c, 10); r := pg_temp.ubah(pg_temp.srk('g5pk-' || c || '-10'), 'k11e-u1', 0, pg_temp.psatu()); d := pg_temp.srk('g5pk-' || c || '-10'); r := r || pg_temp.pbatal(d, 'k11e-b1'); perform pg_temp.st(c);
  r := r || pg_temp.jual_kode('k11e', c, jsonb_build_array(pg_temp.sl2(1, 60000)), 60000, pg_temp.kode(c, 1)); perform pg_temp.st(c);
  perform pg_temp.cek('K1107 penerimaan struk penopang V2 (hasil ubah) batal SEBELUM V1 ditebus: V2 utuh', c, '5/0/1 vt=1 vn=3', r);
  r := pg_temp.pbayar(d, 60000, 'k11e-p1'); perform pg_temp.st(c); perform pg_temp.cek('K1108 dibayar ulang sesudah V1 ditebus: tetap', c, '5/0/1 vt=1 vn=3', r);
  -- pembatalan resmi struk tertutup lalu dijual lagi dari nol = struk baru (batas yang dicatat di README)
  c := 8102; perform pg_temp.cust(c); perform pg_temp.g5pk(c, 7); r := pg_temp.jual_kode('k11b', c, jsonb_build_array(pg_temp.sl2(1, 60000)), 60000, pg_temp.kode(c)) || pg_temp.pvoid(pg_temp.srk('g5pk-' || c || '-7'), 'k11b-v1'); perform pg_temp.st(c);
  perform pg_temp.cek('K1110 struk tertutup dibatalkan resmi: kartu tetap 0', c, '0/0/1 vt=0 vn=1', r);
  r := pg_temp.jual('k11b-lagi', c); perform pg_temp.cek('K1111 dijual lagi dari nol (bukan Ubah transaksi): dihitung sebagai grooming baru', c, '1/1/1 vt=0 vn=1', r);
  insert into public.payment_account_map(metode, branch_id, cash_account_id) values ('Tunai', 'fc200000-0000-4000-8000-000000000001', 'fc500000-0000-4000-8000-000000000001') on conflict do nothing;
  -- klinik: tarik uang resmi (refund) pada nota tertutup dan nota penopang; pembatalan nota resmi
  c := 8103; perform pg_temp.cust(c); perform pg_temp.g5k(c, 11); r := pg_temp.tebus(2, c, 12, 'k11c', pg_temp.kode(c, 1));
  perform pg_temp.cek('K1120 klinik: dua voucher + satu sisa, V1 ditebus', c, '5/0/1 vt=1 vn=2', r);
  r := pg_temp.rpc(format('select public.post_clinic_refund(%L::uuid, %L, %L::jsonb, %L::jsonb)', pg_temp.dokv(c, 11), 'k11c-r1', jsonb_build_object('tanggal', clinic_private.lg_hari_ini(), 'refund_method', 'Tunai')::text, (select jsonb_build_array(jsonb_build_object('invoice_item_id', ii.id, 'qty', 1)) from public.invoice_items ii where ii.invoice_id = pg_temp.dokv(c, 11))::text)); perform pg_temp.st(c);
  perform pg_temp.cek('K1121 refund resmi nota tertutup: kartu tidak berubah', c, '5/0/1 vt=1 vn=2', r);
  r := pg_temp.terbit_ulang(pg_temp.dokv(c, 10), 'k11c-u1') || pg_temp.tbatal(1, pg_temp.dokv(c, 9), 'k11c-b1-0001') ; d := pg_temp.dokv(c, 9);
  perform pg_temp.rep($q$update public.cashier_shifts set status = 'closed' where id in ('fc600000-0000-4000-8000-000000000001', 'fc600000-0000-4000-8000-000000000002')$q$);
  r := r || pg_temp.rpc(format('select public.clinic_void_invoice(%L::uuid, %L, %L)', d, 'k11c-v1-0001', 'uji pembatalan resmi'));
  perform pg_temp.rep($q$update public.cashier_shifts set status = 'open' where id in ('fc600000-0000-4000-8000-000000000001', 'fc600000-0000-4000-8000-000000000002')$q$); perform pg_temp.st(c);
  perform pg_temp.cek('K1122 satu penopang V2 diterbitkan ulang, satu lagi dibatalkan resmi: empat stempel tetap', c, '4/4/1 vt=0 vn=' || pg_temp.nv(c), r);
  -- koreksi tindakan setelah bayar (satu tombol): id nota tetap
  c := 8104; perform pg_temp.cust(c); perform pg_temp.g5k(c, 6); r := pg_temp.tpk(1, c, 7, 'k11d-7', 60000, 0, pg_temp.satu()) || pg_temp.tebus(2, c, 8, 'k11d', pg_temp.kode(c, 1)); d := pg_temp.dokv(c, 7);
  r := r || pg_temp.rpc(format('select public.clinic_correct_paid_invoice(%L::uuid, %L::jsonb, %L::jsonb, %L, %L)', d, (select jsonb_build_array(jsonb_build_object('invoice_item_id', ii.id)) from public.invoice_items ii where ii.invoice_id = d)::text,
    jsonb_build_array(jsonb_build_object('item_id', 'fc400000-0000-4000-8000-000000000003', 'qty', 1, 'price', 100000))::text, 'uji koreksi tindakan', 'k11d-k1-0001')); perform pg_temp.st(c);
  perform pg_temp.cek('K1130 nota tertutup dikoreksi tindakannya setelah bayar: tetap tertutup', c, '0/0/1 vt=0 vn=1', r);
end $k11$;

-- @ACAK@
-- ═════════════ K9. Sifat acak: siklus koreksi LENGKAP (batal+bayar ulang / koreksi baris / terbit ulang) pada nota mana pun tidak mengubah kartu dan jumlah voucher yang bisa ditebus ═════════════
do $k9$
#variable_conflict use_variable
declare c int; i int; n int; k text; r text; tunda boolean; a text; b text; d uuid; op int; bad text := ''; nok int := 0; nskip int := 0; gratis boolean; rw text; jl jsonb; tot numeric; dc numeric; jenis int[] := array[0, 0, 0, 0]; ring text := '';
begin
  perform setseed(0.27182);
  for c in 7901..7908 loop
    perform pg_temp.cust(c); n := 5 + (c % 8); perform pg_temp.g5k(c, n); r := pg_temp.tebus2(c, n + 1, pg_temp.kode(c, 1)); if r <> 'ok' then bad := bad || r; end if;
    for i in 1..(c % 4) loop perform pg_temp.bay(c, n + 1 + i); end loop;
    if pg_temp.live(c) > 0 and c % 2 = 0 then
      k := (select lv.kode from public.loyalti_grooming_voucher lv where lv.customer_id = pg_temp.cid(c) and lv.status = 'aktif' and not exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus') limit 1);
      r := pg_temp.tebus2(c, 20, k); if r <> 'ok' then bad := bad || r; end if; perform pg_temp.bay(c, 21);
    end if;
    ring := ring || ' ' || pg_temp.kt(c);
  end loop;
  for i in 1..110 loop
    c := 7901 + floor(random() * 8)::int; op := floor(random() * 3)::int;
    -- 80 langkah pertama: nota apa pun kecuali penopang voucher yang sudah ditebus (sesudah itu nota gratisnya memang tidak bisa dibayar ulang: LG_VOUCHER_STEMPEL_GUGUR, aturan lama); 30 terakhir: nota apa pun kecuali nota gratis
    select q.id, q.voucher_code is not null, q.voucher_code, q.correction_pending into d, gratis, rw, tunda from public.invoices q join public.visits v on v.id = q.visit_id
     where v.customer_id = pg_temp.cid(c) and q.voided_at is null and case when i <= 80 then not exists (select 1 from public.loyalti_grooming_event e join public.loyalti_grooming_voucher_stempel s on s.event_id = e.id
             join public.loyalti_grooming_event t on t.voucher_id = s.voucher_id and t.jenis = 'tebus' and clinic_private.lg_sah(t) where e.dokumen_id = q.id) else q.voucher_code is null end
     order by md5(q.id::text || i::text) limit 1;
    if d is null then nskip := nskip + 1; continue; end if;
    a := split_part(pg_temp.kt(c), ' vn=', 1); jl := case when gratis then pg_temp.dua() else pg_temp.satu() end; tot := case when gratis then 160000 else 60000 end; dc := case when gratis then 60000 else 0 end;
    if op = 0 and tunda then op := 1; end if;   -- nota hasil terbit ulang harus dikoreksi dulu sebelum menerima bayar lagi
    if op = 2 then r := pg_temp.terbit_ulang(d, 'k9-u-' || i || '-0001');
    else
      r := pg_temp.tbatal(1, d, 'k9-b-' || i || '-0001');
      if r = 'ok' then
        if i % 2 = 0 then perform pg_temp.st(c); end if;
        if op = 1 then r := pg_temp.tedit(1, d, 'k9-e-' || i || '-0001', tot, dc, jl, rw); end if;
        if r = 'ok' then r := pg_temp.tbayar(1, d, tot - dc, 'k9-p-' || i || '-0001'); end if;
        if r <> 'ok' then bad := bad || ' [langkah ' || i || ' pemilik ' || c || ' macet: ' || left(r, 90) || ']'; end if;
      end if;
    end if;
    if r <> 'ok' then nskip := nskip + 1; continue; end if;
    nok := nok + 1; jenis[op + 1] := jenis[op + 1] + 1; if gratis then jenis[4] := jenis[4] + 1; end if;
    perform pg_temp.st(c); b := split_part(pg_temp.kt(c), ' vn=', 1);
    if a <> b then bad := bad || ' [langkah ' || i || ' pemilik ' || c || ' op ' || op || case when gratis then ' nota gratis' else '' end || ': ' || a || ' -> ' || b || ']'; end if;
  end loop;
  perform pg_temp.ok('K901 sifat acak: setiap siklus koreksi lengkap netral untuk kartu dan voucher', bad = '', left(bad, 900));
  perform pg_temp.ok('K902 sifat acak tidak kosong: >= 60 siklus berhasil, ketiga jenis dan nota gratis ikut terkena', nok >= 60 and jenis[1] >= 10 and jenis[2] >= 10 and jenis[3] >= 10 and jenis[4] >= 8, 'ok=' || nok || ' lewati=' || nskip || ' jenis=' || jenis::text || ring);
end $k9$;
-- ═════════════ K12. Sifat acak petshop: "Ubah transaksi" (isi sama) dan batal+bayar ulang pada struk mana pun, berkali-kali, tidak mengubah kartu dan jumlah voucher yang bisa ditebus ═════════════
do $k12$
declare c int; i int; r text; a text; b text; d uuid; op int; bad text := ''; nok int := 0; nskip int := 0; jenis int[] := array[0, 0, 0, 0]; gratis boolean; dalam int; maksdalam int := 0; tot numeric; ring text := '';
begin
  perform setseed(0.31415);
  for c in 8201..8206 loop
    perform pg_temp.cust(c); perform pg_temp.g5pk(c, 5 + (c % 7));
    r := pg_temp.jual_kode('k12-' || c, c, jsonb_build_array(pg_temp.sl2(1, 60000), pg_temp.sl2(3, 100000)), 60000, pg_temp.kode(c, 1)); if r <> 'ok' then bad := bad || r; end if;
    for i in 1..(c % 4) loop r := pg_temp.jual('k12n-' || c || '-' || i, c); if r <> 'ok' then bad := bad || r; end if; end loop;
    if c % 2 = 0 then perform pg_temp.bay(c, 20); end if;
    ring := ring || ' ' || pg_temp.kt(c);
  end loop;
  for i in 1..90 loop
    c := 8201 + floor(random() * 6)::int; op := floor(random() * 5)::int;
    select q.id, q.voucher_code is not null, q.total into d, gratis, tot from public.sales q
     where q.customer_id = pg_temp.cid(c) and q.voided_at is null and (op = 4 or not exists (select 1 from public.pos_receipt_cancellations x where x.sale_id = q.id))
       and not exists (select 1 from public.loyalti_grooming_event e join public.loyalti_grooming_voucher_stempel s on s.event_id = e.id join public.loyalti_grooming_event t on t.voucher_id = s.voucher_id and t.jenis = 'tebus' and clinic_private.lg_sah(t) where e.dokumen_id = q.id)
     order by q.voucher_code is not null and i % 3 = 0 desc, md5(q.id::text || i::text) limit 1;
    if d is null then nskip := nskip + 1; continue; end if;
    a := split_part(pg_temp.kt(c), ' vn=', 1);
    if op = 4 then r := pg_temp.pbatal(d, 'k12-b-' || i); if r = 'ok' then if i % 2 = 0 then perform pg_temp.st(c); end if; r := pg_temp.pbayar(d, tot, 'k12-p-' || i); end if;
      if r <> 'ok' then bad := bad || ' [langkah ' || i || ' macet: ' || left(r, 90) || ']'; end if;
    else r := pg_temp.ubah(d, 'k12-u-' || i, case when gratis then 60000 else 0 end, case when gratis then pg_temp.pdua() else pg_temp.psatu() end); if r <> 'ok' then bad := bad || ' [ubah ' || i || ': ' || left(r, 90) || ']'; end if; end if;
    if r <> 'ok' then nskip := nskip + 1; continue; end if;
    nok := nok + 1; jenis[case when op = 4 then 2 else 1 end] := jenis[case when op = 4 then 2 else 1 end] + 1; if gratis then jenis[3] := jenis[3] + 1; end if;
    select max(coalesce(substring(q.no_struk from '-U([0-9]+)$')::int, 0)) into dalam from public.sales q where q.customer_id = pg_temp.cid(c); maksdalam := greatest(maksdalam, dalam);
    perform pg_temp.st(c); b := split_part(pg_temp.kt(c), ' vn=', 1);
    if a <> b then bad := bad || ' [langkah ' || i || ' pemilik ' || c || case when op = 4 then ' batal+bayar' else ' ubah' end || case when gratis then ' struk gratis' else '' end || ': ' || a || ' -> ' || b || ']'; end if;
  end loop;
  perform pg_temp.ok('K1201 sifat acak petshop: setiap ubah transaksi / batal + bayar ulang netral untuk kartu dan voucher', bad = '', left(bad, 900));
  perform pg_temp.ok('K1202 sifat acak petshop tidak kosong: >= 60 berhasil, kedua jenis, struk gratis, dan rantai >= 2 lapis ikut terkena', nok >= 60 and jenis[1] >= 30 and jenis[2] >= 5 and jenis[3] >= 5 and maksdalam >= 2, 'ok=' || nok || ' lewati=' || nskip || ' jenis=' || jenis::text || ' lapis=' || maksdalam || ring);
end $k12$;
-- @/ACAK@

select case when ok then 'PASS' else 'FAIL' end || E'\t' || name || case when ok then '' else E'\t' || coalesce(info, '') end from pg_temp.res order by n;
rollback;
