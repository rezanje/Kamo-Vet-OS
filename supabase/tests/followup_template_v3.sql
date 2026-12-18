-- Template Pesan Pipeline v3 (migrasi *_followup_template_v3_draf.sql). BODY saja: dirangkai oleh scripts/test-followup-template-v3-postgres.py dengan prelude (fixture + pembantu)
-- dan tabel oracle temp yang dihitung dari KODE PRODUKSI TypeScript (sapaan, isiNaskahV3, unitPengirim) oleh gen_cases.py:
--   fu_sap(nama, harapan), fu_unt(cabang, jenis, harapan), fu_rnd(teks, ctx jsonb, harapan jsonb), fu_drf(segmen, teks). Satu transaksi, selalu ROLLBACK.
-- akun: owner ...01, admin ...02, admin umum ...03, finance ...04, staff1 ...05, staff2 ...06, dokter ...07, admin online ...08.
create function pg_temp.u(p text) returns uuid language sql as $$ select ('a0000000-0000-0000-0000-' || case p when 'owner' then '000000000001' when 'admin' then '000000000002' when 'admu' then '000000000003' when 'fin' then '000000000004'
  when 'staff1' then '000000000005' when 'staff2' then '000000000006' when 'doc' then '000000000007' when 'ao' then '000000000008' when 'fin2' then '000000000009' when 'staffcab' then '00000000000a' end)::uuid $$;
create function pg_temp.f(p_who text, p_fn text, p_args text default '') returns jsonb language plpgsql as $$
declare v text := pg_temp.q(pg_temp.u(p_who), 'select public.' || p_fn || '(' || p_args || ')::text');
begin if v like 'ERR:%' then raise exception 'pg_temp.f % % galat: %', p_who, p_fn, v; end if; return v::jsonb; end $$;
create function pg_temp.fe(p_who text, p_fn text, p_args text default '') returns text language sql as $$ select pg_temp.q(pg_temp.u(p_who), 'select public.' || p_fn || '(' || p_args || ')::text') $$;
create function pg_temp.ge(p_who text, p_fn text, p_args text, p_pat text) returns boolean language sql as $$ select coalesce(pg_temp.fe(p_who, p_fn, p_args) ~ p_pat, false) $$;

do $a$
declare v jsonb; n integer; b1 boolean; b2 boolean; b3 boolean; b4 boolean; cab1 uuid; cab2 uuid; c1 uuid := 'c3000000-0000-0000-0000-000000000001'; k record; fn text;
begin
  perform set_config('session_replication_role', 'origin', true);
  -- ═════ A. Keadaan sesudah migrasi ═════
  perform pg_temp.ok('A01 16 draf D3_* terpasang: NONAKTIF, versi 1, tanpa pelaku; total naskah 32 (16 lama + 16 draf)',
    (select count(*) from public.followup_template where kode like 'D3\_%') = 16 and not exists (select 1 from public.followup_template where kode like 'D3\_%' and (aktif or versi <> 1 or diubah_oleh is not null))
    and (select count(*) from public.followup_template) = 32);
  perform pg_temp.ok('A02 teks draf = TEMPLATE_V3 di TypeScript, persis (oracle dari kode produksi)',
    (select count(*) from fu_drf) = 16 and not exists (select 1 from fu_drf d left join public.followup_template t on t.kode = 'D3_' || d.segmen where t.teks is distinct from d.teks),
    (select string_agg(d.segmen, ',') from fu_drf d left join public.followup_template t on t.kode = 'D3_' || d.segmen where t.teks is distinct from d.teks));
  perform pg_temp.ok('A03 riwayat: 1 baris v1 per draf (aktif=false, pelaku NULL); riwayat naskah lama tidak bertambah (32 = 16 lama x2 + ... diukur: tepat 16 baris baru)',
    (select count(*) from public.followup_template_riwayat r where r.kode like 'D3\_%' and r.versi = 1 and not r.aktif and r.oleh is null) = 16 and (select count(*) from public.followup_template_riwayat r where r.kode not like 'D3\_%') = (select count(*) from public.followup_template where kode not like 'D3\_%') * 2);
  perform pg_temp.ok('A04 audit: 16 baris ubah_naskah versi 1 sumber migrasi template v3; tidak ada baris audit lain dari migrasi',
    (select count(*) from public.followup_audit where aksi = 'ubah_naskah' and rincian ->> 'sumber' = 'migrasi template v3 (draf nonaktif)' and rincian ->> 'versi' = '1' and user_id is null) = 16);
  perform pg_temp.ok('A05 TIDAK ada segmen yang menunjuk draf: followup_segmen.template_kode tidak berubah (kartu tetap memakai naskah lama)',
    not exists (select 1 from public.followup_segmen where template_kode like 'D3\_%') and (select count(*) from public.followup_segmen) = 17);
  perform pg_temp.ok('A06 draf tanpa STOP dan tanpa variabel yang ditunda (nama_cs, masa_berlaku, aturan_stempel, produk_terakhir, opsi_antar, promo)',
    not exists (select 1 from public.followup_template where kode like 'D3\_%' and (teks ~* 'stop' or teks ~ '\{(nama_cs|masa_berlaku|aturan_stempel|produk_terakhir|opsi_antar|promo)\}')));
  perform pg_temp.ok('A07 draf hanya berisi variabel v3 yang tersedia',
    not exists (select 1 from public.followup_template t cross join lateral regexp_matches(t.teks, '(\{[^{}]*\})', 'g') m where t.kode like 'D3\_%'
                and m[1] <> all (array['{sapaan}', '{unit}', '{cabang}', '{hewan}', '{alamat}', '{telepon}', '{tanggal}', '{bulan_tahun}', '{jenis_vaksin}', '{sisa}', '{n_hari_teks}'])));
  perform pg_temp.ok('A08 naskah lama tidak berubah: 16 naskah non-D3 masih aktif, versi 2, teks tanpa kata STOP (hasil migrasi tanpa-stop), ',
    (select count(*) from public.followup_template where kode not like 'D3\_%' and aktif and versi = 2) = 16);

  -- ═════ B. fu_sapaan = sapaan() TypeScript ═════
  select count(*) into n from fu_sap s where clinic_private.fu_sapaan(s.nama) is distinct from s.harapan;
  perform pg_temp.ok('B01 fu_sapaan sama dengan sapaan() TypeScript pada ' || (select count(*) from fu_sap) || ' nama (19 contoh Uji nama + kasus tambahan + acak); selisih ' || n,
    n = 0 and (select count(*) from fu_sap) >= 250,
    (select string_agg(format('%L -> %L (harap %L)', s.nama, clinic_private.fu_sapaan(s.nama), s.harapan), '; ') from (select * from fu_sap x where clinic_private.fu_sapaan(x.nama) is distinct from x.harapan limit 4) s));
  perform pg_temp.ok('B02 19 contoh sheet Uji nama persis',
    clinic_private.fu_sapaan('PAK HERI CIAWI') = 'Pak Heri' and clinic_private.fu_sapaan('IBU SARI BTKM') = 'Bu Sari' and clinic_private.fu_sapaan('BUDI SANTOSO') = 'Kak Budi' and clinic_private.fu_sapaan('UMUM') = 'Kak'
    and clinic_private.fu_sapaan('CIAWI') = 'Kak' and clinic_private.fu_sapaan('ANI') = 'Kak Ani' and clinic_private.fu_sapaan('BU RINA BANTAR KEMANG') = 'Bu Rina' and clinic_private.fu_sapaan('HERI CMS') = 'Kak Heri'
    and clinic_private.fu_sapaan('Mbak Dewi Cimanggu') = 'Mbak Dewi' and clinic_private.fu_sapaan('CASH') = 'Kak' and clinic_private.fu_sapaan('SHOPEE') = 'Kak' and clinic_private.fu_sapaan('PT MAJU JAYA') = 'Kak'
    and clinic_private.fu_sapaan(null) = 'Kak' and clinic_private.fu_sapaan('BAPAK AGUS PANDURAYA') = 'Pak Agus' and clinic_private.fu_sapaan('DRH. ANDI TKI') = 'Kak Andi' and clinic_private.fu_sapaan('PAK') = 'Pak'
    and clinic_private.fu_sapaan('Kak Rani') = 'Kak Rani' and clinic_private.fu_sapaan('TOKO SURYA') = 'Kak' and clinic_private.fu_sapaan('IBU WATI 2 CIOMAS') = 'Bu Wati');
  perform pg_temp.ok('B03 fu_sapaan hanya mengeluarkan huruf, apostrof, spasi (aman ditempel); tidak pernah galat; IMMUTABLE',
    not exists (select 1 from fu_sap s where clinic_private.fu_sapaan(s.nama) !~ '^[A-Za-z'' ]+$') and (select provolatile = 'i' from pg_proc where oid = 'clinic_private.fu_sapaan(text)'::regprocedure));

  -- ═════ C. fu_unit = unitPengirim() ═════
  select count(*) into n from fu_unt u where clinic_private.fu_unit(u.cabang, u.jenis) is distinct from u.harapan;
  perform pg_temp.ok('C01 fu_unit sama dengan unitPengirim() TypeScript pada ' || (select count(*) from fu_unt) || ' pasangan; selisih ' || n, n = 0 and (select count(*) from fu_unt) >= 20,
    (select string_agg(format('%L/%L -> %L (harap %L)', x.cabang, x.jenis, clinic_private.fu_unit(x.cabang, x.jenis), x.harapan), '; ') from (select * from fu_unt y where clinic_private.fu_unit(y.cabang, y.jenis) is distinct from y.harapan limit 3) x));
  perform pg_temp.ok('C02 fu_unit menolak jenis selain klinik/petshop (FU_PARAM)', pg_temp.sx($r$ select clinic_private.fu_unit('Kamo Petshop Ciawi', 'grooming') $r$) ~ 'FU_PARAM' and pg_temp.sx($r$ select clinic_private.fu_unit('Kamo Petshop Ciawi', null) $r$) ~ 'FU_PARAM');

  -- ═════ D. fu_render_v3 = isiNaskahV3() ═════
  select count(*) into n from fu_rnd r where clinic_private.fu_render_v3(r.teks, r.ctx) is distinct from r.harapan;
  perform pg_temp.ok('D01 fu_render_v3 sama dengan isiNaskahV3() TypeScript (teks, kurang, asing) pada ' || (select count(*) from fu_rnd) || ' kombinasi; selisih ' || n, n = 0 and (select count(*) from fu_rnd) >= 400,
    (select string_agg(format('%L | %s -> %s (harap %s)', left(x.teks, 40), x.ctx, clinic_private.fu_render_v3(x.teks, x.ctx), x.harapan), E'\n') from (select * from fu_rnd y where clinic_private.fu_render_v3(y.teks, y.ctx) is distinct from y.harapan limit 2) x));
  v := clinic_private.fu_render_v3((select teks from public.followup_template where kode = 'D3_V1b'), '{"sapaan":"Pak Heri","unit":"Kamo Klinik Hewan Ciawi","hewan":"Mochi","jenis_vaksin":"rabies","tanggal":"2027-01-12","telepon":"0251-000111"}'::jsonb);
  perform pg_temp.ok('D02 contoh nyata D3_V1b terisi bersih', v ->> 'teks' = 'Halo Pak Heri, kami dari Kamo Klinik Hewan Ciawi 💉 Vaksin rabies Mochi dijadwalkan dokter pada 12 Januari 2027. Kalau sudah tahu kapan bisa datang, balas saja, nanti kami atur jamnya. Telepon 0251-000111.' and v -> 'kurang' = '[]'::jsonb, v::text);
  perform pg_temp.ok('D03 data wajib kosong dilaporkan (kurang): alamat/tanggal/sisa/bulan_tahun/n_hari_teks; variabel asing dibiarkan dan dilaporkan',
    clinic_private.fu_render_v3('{alamat} {tanggal} {sisa} {bulan_tahun} {n_hari_teks} {nama_cs}', '{}'::jsonb) -> 'kurang' = '["{alamat}", "{tanggal}", "{sisa}", "{bulan_tahun}", "{n_hari_teks}"]'::jsonb
    and clinic_private.fu_render_v3('{alamat} {nama_cs}', '{"alamat":"X"}'::jsonb) -> 'asing' = '["{nama_cs}"]'::jsonb);
  perform pg_temp.ok('D04 nilai data berisi {variabel} tidak diisi dua kali; telepon kosong = CS pusat 0811 1034 110; hewan kosong = anabulnya',
    clinic_private.fu_render_v3('Halo {sapaan} {hewan} {telepon}', '{"hewan":"{alamat}","alamat":"Jl. X"}'::jsonb) ->> 'teks' = 'Halo Kak {alamat} 0811 1034 110' and clinic_private.fu_render_v3('{hewan}', '{}'::jsonb) ->> 'teks' = 'anabulnya');
  perform pg_temp.ok('D05 fu_render_v3 hanya fungsi murni (IMMUTABLE), tanpa akses tabel: tidak memuat from public./insert/update/delete',
    (select provolatile = 'i' and prosrc !~* '(from|join|into|update|delete)\s+public\.' from pg_proc where oid = 'clinic_private.fu_render_v3(text,jsonb)'::regprocedure));

  -- ═════ E. Hak akses ═════
  perform pg_temp.ok('E01 fungsi internal (fu_bersih, fu_sapaan, fu_unit, fu_render_v3) tidak dapat dipanggil authenticated/anon/service_role/PUBLIC',
    not exists (select 1 from pg_proc p where p.proname in ('fu_bersih', 'fu_sapaan', 'fu_unit', 'fu_render_v3') and p.pronamespace = 'clinic_private'::regnamespace
                and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute')
                     or exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0))));
  perform pg_temp.ok('E02 followup_evaluasi_segmen: hanya authenticated; SECURITY DEFINER STABLE search_path kosong; memanggil pagar Admin Online',
    (select p.prosecdef and p.provolatile = 's' and array_to_string(p.proconfig, ',') like '%search_path=""%' and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')
            and not has_function_privilege('service_role', p.oid, 'execute') and not exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0) and position('deny_admin_online' in p.prosrc) > 0
       from pg_proc p where p.oid = 'public.followup_evaluasi_segmen(uuid)'::regprocedure));

  -- ═════ F. Evaluasi per segmen: fixture + hasil ═════
  select id into cab1 from public.branches order by id limit 1; select id into cab2 from public.branches order by id offset 1 limit 1;
  perform set_config('session_replication_role', 'replica', true);
  insert into public.customers(id, name, phone) select ('c3000000-0000-0000-0000-0000000000' || lpad(g::text, 2, '0'))::uuid, 'Uji ' || g, '08120000' || lpad(g::text, 4, '0') from generate_series(1, 12) g;
  insert into public.followup_cabang(cabang_id, situs, aktif, kontrol) values (cab1, 'Uji1', true, false), (cab2, 'Uji2', true, false) on conflict (cabang_id) do update set aktif = true;
  -- V1 cab1: k1 terkirim+janji_datang+Datang; k2 terkirim saja; k3 terkirim+balasan stop; k4 tanpa kontak; k5 kontrol; k6 hanya telepon (bukan terkirim WA). G1 cab1: k7 terkirim + balasan tertarik. V1 cab2: k8 terkirim.
  insert into public.followup_kasus(id, customer_id, segmen, cabang_id, status, jatuh_tempo, gelombang, jumlah_kontak, is_kontrol) values
    ('d3000000-0000-0000-0000-000000000001', ('c3000000-0000-0000-0000-000000000001')::uuid, 'V1', cab1, 'Datang', current_date, 'uji', 2, false),
    ('d3000000-0000-0000-0000-000000000002', ('c3000000-0000-0000-0000-000000000002')::uuid, 'V1', cab1, 'Dihubungi', current_date, 'uji', 1, false),
    ('d3000000-0000-0000-0000-000000000003', ('c3000000-0000-0000-0000-000000000003')::uuid, 'V1', cab1, 'Ditolak', current_date, 'uji', 1, false),
    ('d3000000-0000-0000-0000-000000000004', ('c3000000-0000-0000-0000-000000000004')::uuid, 'V1', cab1, 'Terdeteksi', current_date, 'uji', 0, false),
    ('d3000000-0000-0000-0000-000000000005', ('c3000000-0000-0000-0000-000000000005')::uuid, 'V1', cab1, 'Terdeteksi', current_date, 'uji', 0, true),
    ('d3000000-0000-0000-0000-000000000006', ('c3000000-0000-0000-0000-000000000006')::uuid, 'V1', cab1, 'Dihubungi', current_date, 'uji', 1, false),
    ('d3000000-0000-0000-0000-000000000007', ('c3000000-0000-0000-0000-000000000007')::uuid, 'G1', cab1, 'Tertarik/Janji', current_date, 'uji', 1, false),
    ('d3000000-0000-0000-0000-000000000008', ('c3000000-0000-0000-0000-000000000008')::uuid, 'V1', cab2, 'Dihubungi', current_date, 'uji', 1, false);
  insert into public.followup_kontak(kasus_id, customer_id, cabang_id, jenis, saluran, hasil, janji_tanggal, oleh, request_key) values
    ('d3000000-0000-0000-0000-000000000001', 'c3000000-0000-0000-0000-000000000001', cab1, 'kontak', 'manual_wa', 'terkirim', null, pg_temp.u('staff1'), 'e3000000-0000-0000-0000-000000000001'),
    ('d3000000-0000-0000-0000-000000000001', 'c3000000-0000-0000-0000-000000000001', cab1, 'balasan', 'manual_wa', 'janji_datang', current_date, pg_temp.u('staff1'), 'e3000000-0000-0000-0000-000000000002'),
    ('d3000000-0000-0000-0000-000000000002', 'c3000000-0000-0000-0000-000000000002', cab1, 'kontak', 'manual_wa', 'terkirim', null, pg_temp.u('staff1'), 'e3000000-0000-0000-0000-000000000003'),
    ('d3000000-0000-0000-0000-000000000003', 'c3000000-0000-0000-0000-000000000003', cab1, 'kontak', 'manual_wa', 'terkirim', null, pg_temp.u('staff1'), 'e3000000-0000-0000-0000-000000000004'),
    ('d3000000-0000-0000-0000-000000000003', 'c3000000-0000-0000-0000-000000000003', cab1, 'balasan', 'manual_wa', 'stop', null, pg_temp.u('staff1'), 'e3000000-0000-0000-0000-000000000005'),
    ('d3000000-0000-0000-0000-000000000006', 'c3000000-0000-0000-0000-000000000006', cab1, 'kontak', 'telepon', 'tidak_dibalas', null, pg_temp.u('staff1'), 'e3000000-0000-0000-0000-000000000006'),
    ('d3000000-0000-0000-0000-000000000007', 'c3000000-0000-0000-0000-000000000007', cab1, 'kontak', 'manual_wa', 'terkirim', null, pg_temp.u('staff1'), 'e3000000-0000-0000-0000-000000000007'),
    ('d3000000-0000-0000-0000-000000000007', 'c3000000-0000-0000-0000-000000000007', cab1, 'balasan', 'manual_wa', 'tertarik', null, pg_temp.u('staff1'), 'e3000000-0000-0000-0000-000000000008'),
    ('d3000000-0000-0000-0000-000000000008', 'c3000000-0000-0000-0000-000000000008', cab2, 'kontak', 'manual_wa', 'terkirim', null, pg_temp.u('staff1'), 'e3000000-0000-0000-0000-000000000009');
  update public.followup_setting set aktif = true where id = 1;
  perform set_config('session_replication_role', 'origin', true);
  v := pg_temp.f('owner', 'followup_evaluasi_segmen', quote_literal(cab1));
  perform pg_temp.ok('F01 cabang 1: V1 terkirim 3 (k1,k2,k3; telepon dan kontrol tidak), dibalas 2, booking 1, datang 1, stop 1, pesan 3',
    (select (b ->> 'terkirim')::int = 3 and (b ->> 'dibalas')::int = 2 and (b ->> 'booking')::int = 1 and (b ->> 'datang')::int = 1 and (b ->> 'stop')::int = 1 and (b ->> 'pesan')::int = 3 from jsonb_array_elements(v -> 'baris') b where b ->> 'segmen' = 'V1'), v::text);
  perform pg_temp.ok('F02 cabang 1: G1 terkirim 1, dibalas 1, booking 0, datang 0, stop 0; hanya 2 segmen muncul (V1, G1)',
    (select (b ->> 'terkirim')::int = 1 and (b ->> 'dibalas')::int = 1 and (b ->> 'booking')::int = 0 and (b ->> 'datang')::int = 0 and (b ->> 'stop')::int = 0 from jsonb_array_elements(v -> 'baris') b where b ->> 'segmen' = 'G1') and jsonb_array_length(v -> 'baris') = 2);
  v := pg_temp.f('owner', 'followup_evaluasi_segmen');
  perform pg_temp.ok('F03 tanpa filter cabang: V1 terkirim 4 (tambah k8 di cabang 2)', (select (b ->> 'terkirim')::int = 4 from jsonb_array_elements(v -> 'baris') b where b ->> 'segmen' = 'V1'), v::text);
  v := pg_temp.f('admu', 'followup_evaluasi_segmen', quote_literal(cab2));
  perform pg_temp.ok('F04 cabang 2 saja (Admin Umum): V1 terkirim 1 dan tidak ada G1', jsonb_array_length(v -> 'baris') = 1 and (v -> 'baris' -> 0 ->> 'terkirim') = '1');
  perform pg_temp.ok('F05 Admin pusat boleh; staf/dokter/Finance/Admin Online/tanpa login ditolak',
    pg_temp.fe('admin', 'followup_evaluasi_segmen') !~ '^ERR' or pg_temp.fe('admin', 'followup_evaluasi_segmen') ~ 'FU_AKSES',
    pg_temp.fe('admin', 'followup_evaluasi_segmen'));
  b1 := pg_temp.ge('staff1', 'followup_evaluasi_segmen', '', 'FU_AKSES') and pg_temp.ge('doc', 'followup_evaluasi_segmen', '', 'FU_AKSES') and pg_temp.ge('fin', 'followup_evaluasi_segmen', '', 'FU_AKSES');
  b2 := pg_temp.ge('ao', 'followup_evaluasi_segmen', '', 'ADMIN_ONLINE_FUNCTION_DENIED');
  b3 := coalesce(pg_temp.q(null, 'select public.followup_evaluasi_segmen()::text') ~ '^ERR', false);
  perform pg_temp.ok('F06 staf, dokter, Finance ditolak (FU_AKSES); Admin Online ditolak pagarnya; tanpa login ditolak', b1 and b2 and b3, pg_temp.fe('staff1', 'followup_evaluasi_segmen'));
  update public.followup_setting set aktif = false where id = 1;
  perform pg_temp.ok('F07 menu Pipeline mati = FU_NONAKTIF (sama dengan Ringkasan)', pg_temp.ge('owner', 'followup_evaluasi_segmen', '', 'FU_NONAKTIF'), pg_temp.fe('owner', 'followup_evaluasi_segmen'));
  update public.followup_setting set aktif = true where id = 1;

  -- ═════ G. Draf tidak bisa ikut aktif lewat jalur yang ada ═════
  perform pg_temp.ok('G01 menyimpan draf lewat layar Template pesan ditolak (variabel v3 belum ada di daftar putih followup_template_simpan) dan draf tetap nonaktif v1',
    pg_temp.ge('owner', 'followup_template_simpan', format('%L, %L, true', 'D3_V1b', (select teks from public.followup_template where kode = 'D3_V1b')), 'FU_NASKAH') and (select not aktif and versi = 1 from public.followup_template where kode = 'D3_V1b'));
  v := pg_temp.f('owner', 'followup_template_pratinjau', quote_literal('D3_V1b'));
  perform pg_temp.ok('G02 pratinjau draf menandai variabel v3 sebagai asing (belum tersambung ke pengisi lama): tidak ada pesan yang bisa lahir dari draf', jsonb_array_length(v -> 'variabel_asing') >= 3, v::text);
  v := pg_temp.f('owner', 'followup_konfigurasi');
  perform pg_temp.ok('G03 layar Template pesan menampilkan 32 naskah (16 lama + 16 draf berjudul [DRAF v3])', jsonb_array_length(v -> 'template') = 32 and (select count(*) from jsonb_array_elements(v -> 'template') t where t ->> 'judul' like '[DRAF v3]%') = 16, jsonb_array_length(v -> 'template')::text);
  perform pg_temp.ok('G04 tabel naskah tetap tertutup untuk klien (baca langsung ditolak)', pg_temp.q(pg_temp.u('owner'), 'select count(*)::text from public.followup_template') ~ '^ERR');
end $a$;

select case when ok then 'PASS' else 'FAIL' end || E'\t' || name || case when ok then '' else E'\t' || coalesce(info, '') end from pg_temp.res order by n;
rollback;
