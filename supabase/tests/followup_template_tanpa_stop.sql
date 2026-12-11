-- Naskah Pipeline Follow-up tanpa kewajiban STOP (migrasi *_followup_template_tanpa_stop.sql). BODY saja: dirangkai oleh scripts/test-followup-tanpa-stop-postgres.py dengan
-- prelude (fixture + pembantu dari supabase/tests/grooming_loyalti.sql) dan tabel oracle temp fu_exp (naskah lama/baru dihitung di luar SQL migrasi dari berkas followup_pipeline). Satu transaksi, selalu ROLLBACK.
-- akun: owner ...01, admin ...02, admin umum ...03, finance ...04, staff1 ...05, staff2 ...06, dokter ...07, admin online ...08, finance nonaktif ...09.
create function pg_temp.u(p text) returns uuid language sql as $$ select ('a0000000-0000-0000-0000-' || case p when 'owner' then '000000000001' when 'admin' then '000000000002' when 'admu' then '000000000003' when 'fin' then '000000000004'
  when 'staff1' then '000000000005' when 'staff2' then '000000000006' when 'doc' then '000000000007' when 'ao' then '000000000008' when 'fin2' then '000000000009' when 'staffcab' then '00000000000a' end)::uuid $$;
create function pg_temp.f(p_who text, p_fn text, p_args text default '') returns jsonb language plpgsql as $$
declare v text := pg_temp.q(pg_temp.u(p_who), 'select public.' || p_fn || '(' || p_args || ')::text');
begin if v like 'ERR:%' then raise exception 'pg_temp.f % % galat: %', p_who, p_fn, v; end if; return v::jsonb; end $$;
-- seperti f() tetapi galat menghasilkan NULL (suite tidak berhenti; asersi yang bergantung pada hasilnya GAGAL satu per satu pada baris dasar / RED)
create function pg_temp.fj(p_who text, p_fn text, p_args text default '') returns jsonb language plpgsql as $$
declare v text := pg_temp.q(pg_temp.u(p_who), 'select public.' || p_fn || '(' || p_args || ')::text');
begin if v like 'ERR:%' then return null; end if; return v::jsonb; end $$;
create function pg_temp.fe(p_who text, p_fn text, p_args text default '') returns text language sql as $$ select pg_temp.q(pg_temp.u(p_who), 'select public.' || p_fn || '(' || p_args || ')::text') $$;
create function pg_temp.ge(p_who text, p_fn text, p_args text, p_pat text) returns boolean language sql as $$ select coalesce(pg_temp.fe(p_who, p_fn, p_args) ~ p_pat, false) $$;

do $a$
declare v jsonb; v2 jsonb; vt text; b1 boolean; b2 boolean; b3 boolean;
begin
  perform set_config('session_replication_role', 'origin', true);  -- prelude menyalakan replica untuk fixture; trigger jejak harus aktif di sini
  -- ═════ A. Keadaan sesudah migrasi (naskah bawaan masih asli) ═════
  perform pg_temp.ok('T01 followup_template_simpan: isi fungsi tidak memuat STOP sama sekali; tetap SECURITY DEFINER, VOLATILE, search_path kosong; hak hanya authenticated (anon/service_role/PUBLIC tidak)',
    (select p.prosrc !~* 'STOP' and p.prosecdef and p.provolatile = 'v' and array_to_string(p.proconfig, ',') like '%search_path=""%'
            and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute')
            and not exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0)
       from pg_proc p where p.oid = 'public.followup_template_simpan(text,text,boolean)'::regprocedure));
  perform pg_temp.ok('T01b pemeriksaan lain tetap ada di isi fungsi: pagar Admin Online, Owner/Admin Umum, kode dikenal, 30-1200 huruf, daftar variabel, versi+1, riwayat, audit',
    (select position('admin_online_private.deny_admin_online()' in p.prosrc) > 0 and position('fu_gerbang(array[''owner'', ''admin_umum''])' in p.prosrc) > 0 and position('naskah % tidak dikenal' in p.prosrc) > 0
            and position('naskah 30 sampai 1200 huruf' in p.prosrc) > 0 and position('variabel % tidak dikenal' in p.prosrc) > 0 and position('versi = versi + 1' in p.prosrc) > 0
            and position('insert into public.followup_template_riwayat' in p.prosrc) > 0 and position('fu_audit(''ubah_naskah''' in p.prosrc) > 0
       from pg_proc p where p.oid = 'public.followup_template_simpan(text,text,boolean)'::regprocedure));
  perform pg_temp.ok('T02 16 naskah bawaan = naskah lama dikurangi kalimat STOP, PERSIS (oracle dihitung di luar SQL migrasi dari berkas followup_pipeline)',
    (select count(*) from fu_exp) = 16 and (select count(*) from public.followup_template) = 16
    and not exists (select 1 from fu_exp e left join public.followup_template t on t.kode = e.kode where t.teks is distinct from e.teks_baru),
    (select string_agg(e.kode, ',') from fu_exp e left join public.followup_template t on t.kode = e.kode where t.teks is distinct from e.teks_baru));
  perform pg_temp.ok('T02b tidak ada naskah yang memuat STOP, "Balas STOP", spasi/tanda baca ganda atau spasi di ujung; semua berakhir titik, tanda tanya atau kurung tutup',
    not exists (select 1 from public.followup_template t where t.teks ~* 'STOP' or t.teks ~ 'Balas STOP' or t.teks ~ '\s$' or t.teks ~ '^\s' or t.teks ~ '  ' or t.teks !~ '[.?)]$'));
  perform pg_temp.ok('T03 tiap naskah: versi 2; riwayat tepat 2 baris (v1 = naskah lama dengan STOP, v2 = naskah baru), pelaku NULL (sistem); aktif tidak berubah',
    not exists (select 1 from public.followup_template t where t.versi <> 2 or t.diubah_oleh is not null or not t.aktif)
    and (select count(*) from public.followup_template_riwayat) = 32
    and not exists (select 1 from fu_exp e where not exists (select 1 from public.followup_template_riwayat r where r.kode = e.kode and r.versi = 1 and r.teks = e.teks_lama and r.oleh is null and r.aktif)
                                             or not exists (select 1 from public.followup_template_riwayat r where r.kode = e.kode and r.versi = 2 and r.teks = e.teks_baru and r.oleh is null and r.aktif)
                                             or (select count(*) from public.followup_template_riwayat r where r.kode = e.kode) <> 2));
  perform pg_temp.ok('T04 audit: 16 baris ubah_naskah (1 per naskah, versi 2, sumber migrasi, pelaku NULL); tidak ada baris audit lain dari migrasi',
    (select count(*) from public.followup_audit where aksi = 'ubah_naskah') = 16 and (select count(distinct rincian ->> 'kode') from public.followup_audit where aksi = 'ubah_naskah' and user_id is null and rincian ->> 'versi' = '2' and rincian ->> 'sumber' like 'migrasi %') = 16
    and (select count(*) from public.followup_audit) = 16);
  perform pg_temp.ok('T05 placeholder tidak berubah: himpunan {variabel} (urut + jumlah) tiap naskah sama dengan naskah lama',
    not exists (select 1 from fu_exp e where (select coalesce(array_agg(m[1] order by m[1]), '{}') from regexp_matches(e.teks_lama, '(\{[^{}]*\})', 'g') m)
                                         is distinct from (select coalesce(array_agg(m[1] order by m[1]), '{}') from regexp_matches(e.teks_baru, '(\{[^{}]*\})', 'g') m)));
  perform pg_temp.ok('T05b kata lain tidak berubah: naskah baru = awalan persis naskah lama (hanya ekor kalimat STOP yang hilang)',
    not exists (select 1 from fu_exp e where left(e.teks_lama, length(e.teks_baru)) <> e.teks_baru or substr(e.teks_lama, length(e.teks_baru) + 1) <> ' Balas STOP bila tidak ingin menerima pesan.'));
  perform pg_temp.ok('T06 kolom lain tidak berubah: segmen, judul, catatan tiap naskah sama dengan benih',
    not exists (select 1 from fu_exp e join public.followup_template t on t.kode = e.kode where t.segmen is distinct from e.segmen or t.judul is distinct from e.judul or t.catatan is distinct from e.catatan));
  vt := pg_temp.fe('owner', 'followup_template_lama');
  v := pg_temp.f('owner', 'followup_template_lama');
  perform pg_temp.ok('T07 halaman lama (followup_template_lama): 4 jenis memakai naskah baru tanpa STOP; placeholder utuh', (v ->> 'lama_tidak_balik') = (select teks_baru from fu_exp where kode = 'L_LAMA') and (v ->> 'grooming') = (select teks_baru from fu_exp where kode = 'L_GROOMING')
    and (v ->> 'followup_klinik') = (select teks_baru from fu_exp where kode = 'L_KLINIK') and (v ->> 'baru_belum_balik') = (select teks_baru from fu_exp where kode = 'L_BARU') and vt !~* 'STOP', left(vt, 200));
  v := pg_temp.f('admu', 'followup_konfigurasi');
  perform pg_temp.ok('T08 konfigurasi (layar Template pesan) menampilkan 16 naskah versi 2 tanpa STOP', jsonb_array_length(v -> 'template') = 16 and not exists (select 1 from jsonb_array_elements(v -> 'template') t where (t ->> 'versi') <> '2' or (t ->> 'teks') ~* 'STOP'));
  v := pg_temp.f('admu', 'followup_template_riwayat_daftar', '''G2G3''');
  perform pg_temp.ok('T09 riwayat G2G3 dapat dibaca: v2 (tanpa STOP) di atas v1 (dengan STOP), pelaku kosong', jsonb_array_length(v -> 'baris') = 2 and (v -> 'baris' -> 0 ->> 'versi') = '2' and (v -> 'baris' -> 0 ->> 'teks') !~* 'STOP' and (v -> 'baris' -> 1 ->> 'teks') ~ 'Balas STOP'
    and (v -> 'baris' -> 0 -> 'oleh') = 'null'::jsonb);
  v := pg_temp.f('admu', 'followup_template_pratinjau', '''G2G3''');
  perform pg_temp.ok('T10 pratinjau naskah baru: tanpa variabel tersisa, tanpa variabel asing, tanpa STOP; kunci ada_stop tetap dikembalikan (kompatibel dengan aplikasi lama) bernilai false',
    (v ->> 'teks') !~* 'STOP' and (v ->> 'teks') !~ '[{}]' and jsonb_array_length(v -> 'variabel_asing') = 0 and v ? 'ada_stop' and (v ->> 'ada_stop') = 'false' and (v ->> 'contoh') = 'true', v::text);

  -- ═════ B. Menyimpan tanpa baris STOP kini boleh; semua penjaga lain tetap ═════
  vt := 'Halo Kak {nama}, kami dari {cabang} 🐾 Stempel grooming {nama_hewan} sudah penuh. Mau kami bantu pilih jadwalnya? Telepon {telepon}.';
  v := pg_temp.fj('admu', 'followup_template_simpan', format('''G1'', %L', vt));
  perform pg_temp.ok('T11 Admin Umum menyimpan naskah TANPA STOP: berhasil, versi 3, naskah tersimpan, riwayat v3 (pelaku Admin Umum), audit ubah_naskah oleh Admin Umum',
    (v ->> 'ok') = 'true' and (v ->> 'versi') = '3' and (select teks from public.followup_template where kode = 'G1') = vt and exists (select 1 from public.followup_template_riwayat where kode = 'G1' and versi = 3 and teks = vt and oleh = pg_temp.u('admu'))
    and (select count(*) from public.followup_template_riwayat where kode = 'G1') = 3 and exists (select 1 from public.followup_audit where aksi = 'ubah_naskah' and user_id = pg_temp.u('admu') and rincian ->> 'kode' = 'G1' and rincian ->> 'versi' = '3'), v::text);
  v := pg_temp.fj('owner', 'followup_template_simpan', format('''G1'', %L', vt || ' Balas STOP bila tidak ingin menerima pesan.'));
  perform pg_temp.ok('T12 naskah yang MASIH memuat kalimat STOP tetap boleh disimpan (kompatibel: tidak dilarang, hanya tidak diwajibkan)', (v ->> 'versi') = '4' and (select teks from public.followup_template where kode = 'G1') like '%Balas STOP bila tidak ingin menerima pesan.', v::text);
  v := pg_temp.fj('owner', 'followup_template_simpan', format('''G1'', %L', '   ' || vt || '   '));
  perform pg_temp.ok('T13 spasi di ujung dipangkas seperti sebelumnya (btrim); versi 5', (v ->> 'versi') = '5' and (select teks from public.followup_template where kode = 'G1') = vt, v::text);
  v := pg_temp.fj('admu', 'followup_template_simpan', format('''G1'', %L, false', vt));
  b1 := (select not aktif from public.followup_template where kode = 'G1');
  v2 := pg_temp.fj('admu', 'followup_template_simpan', format('''G1'', %L', vt));
  b2 := (select aktif from public.followup_template where kode = 'G1');
  perform pg_temp.ok('T14 parameter aktif bekerja: false menonaktifkan (versi 6); tanpa parameter (default true) mengaktifkan lagi (versi 7)', (v ->> 'versi') = '6' and b1 and (v2 ->> 'versi') = '7' and b2, v::text || ' ' || v2::text);
  b1 := pg_temp.ge('admu', 'followup_template_simpan', format('''G1'', %L', repeat('a', 29)), 'FU_NASKAH: naskah 30 sampai 1200 huruf') and pg_temp.ge('admu', 'followup_template_simpan', format('''G1'', %L', repeat('c', 1201)), 'FU_NASKAH: naskah 30 sampai 1200 huruf')
    and pg_temp.ge('admu', 'followup_template_simpan', format('''G1'', %L', repeat(' ', 60)), 'FU_NASKAH: naskah 30 sampai 1200 huruf') and pg_temp.ge('admu', 'followup_template_simpan', '''G1'', null', 'FU_NASKAH: naskah 30 sampai 1200 huruf');
  perform pg_temp.ok('T15 pembatas panjang tetap: 29 huruf ditolak, 1201 ditolak, hanya spasi ditolak, NULL ditolak (FU_NASKAH); naskah dan versi tidak berubah',
    b1 and (select teks from public.followup_template where kode = 'G1') = vt and (select versi from public.followup_template where kode = 'G1') = 7);
  perform pg_temp.ok('T15b batas tepat: 30 huruf diterima (versi 8), 1200 huruf diterima (versi 9)',
    (pg_temp.fj('admu', 'followup_template_simpan', format('''G1'', %L', repeat('a', 30))) ->> 'versi') = '8' and (pg_temp.fj('admu', 'followup_template_simpan', format('''G1'', %L', repeat('b', 1200))) ->> 'versi') = '9');
  v := pg_temp.fj('owner', 'followup_template_simpan', format('''G1'', %L', vt));
  b1 := pg_temp.ge('admu', 'followup_template_simpan', '''G1'', ''Halo Kak {nama}, ini pesan dengan {harga} yang tidak dikenal oleh sistem ya''', 'FU_NASKAH: variabel \{harga\} tidak dikenal')
    and pg_temp.ge('admu', 'followup_template_simpan', '''G1'', ''Halo Kak {nama}, ini pesan dengan kurung kosong {} yang tidak dikenal ya ok''', 'FU_NASKAH: variabel \{\} tidak dikenal')
    and pg_temp.ge('admu', 'followup_template_simpan', '''G1'', ''Halo Kak {nama}, ini pesan dengan {nama_hewan_x} yang tidak dikenal ya ok''', 'FU_NASKAH: variabel');
  perform pg_temp.ok('T16 daftar putih variabel tetap: variabel asing, {} kosong, {nama_hewan_x} ditolak (FU_NASKAH), naskah tidak berubah', b1 and (select teks from public.followup_template where kode = 'G1') = vt, v::text);
  perform pg_temp.ok('T16b semua 13 variabel sah diterima', pg_temp.fe('admu', 'followup_template_simpan', format('''G1'', %L', 'Halo {nama} {nama_pelanggan} {nama_hewan} {cabang} {alamat} {telepon} {jumlah_stempel} {sisa} {n_hari} {tanggal} {bulan_tahun} {petugas} {promo}')) !~ '^ERR');
  v := pg_temp.fj('owner', 'followup_template_simpan', format('''G1'', %L', vt));
  b1 := pg_temp.ge('admu', 'followup_template_simpan', format('''ZZ'', %L', vt), 'FU_PARAM: naskah ZZ tidak dikenal');
  perform pg_temp.ok('T17 kode naskah asing ditolak (FU_PARAM); naskah tersimpan tidak berubah', b1 and (select teks from public.followup_template where kode = 'G1') = vt, v::text);
  b1 := pg_temp.ge('admin', 'followup_template_simpan', format('''G1'', %L', vt || ' x'), 'FU_AKSES') and pg_temp.ge('staff1', 'followup_template_simpan', format('''G1'', %L', vt || ' x'), 'FU_AKSES') and pg_temp.ge('doc', 'followup_template_simpan', format('''G1'', %L', vt || ' x'), 'FU_AKSES')
    and pg_temp.ge('fin', 'followup_template_simpan', format('''G1'', %L', vt || ' x'), 'FU_AKSES') and pg_temp.ge('fin2', 'followup_template_simpan', format('''G1'', %L', vt || ' x'), 'FU_AKSES');
  b2 := pg_temp.ge('ao', 'followup_template_simpan', format('''G1'', %L', vt || ' x'), 'ADMIN_ONLINE_FUNCTION_DENIED');
  b3 := coalesce(pg_temp.q(null, format('select public.followup_template_simpan(''G1'', %L)::text', vt || ' x')) ~ '^ERR', false);
  perform pg_temp.ok('T18 hak akses tetap: Admin pusat, petugas, dokter, Finance, Finance nonaktif ditolak (FU_AKSES), Admin Online ditolak pagarnya, tanpa login ditolak; naskah tidak berubah',
    b1 and b2 and b3 and (select teks from public.followup_template where kode = 'G1') = vt and (select versi from public.followup_template where kode = 'G1') = 12);
  perform pg_temp.ok('T19 tabel naskah tetap tertutup untuk klien: baca dan tulis langsung ditolak', pg_temp.q(pg_temp.u('admu'), $q$ select count(*)::text from public.followup_template $q$) ~ '^ERR' and pg_temp.q(pg_temp.u('owner'), $q$ update public.followup_template set teks = 'x' $q$) ~ '^ERR');
  perform pg_temp.ok('T20 riwayat dan audit tetap hanya-tambah: update/delete riwayat dan delete audit ditolak (FU_JEJAK_TETAP)', pg_temp.sx($r$ update public.followup_template_riwayat set teks = 'x' where kode = 'G1' $r$) ~ 'FU_JEJAK_TETAP' and pg_temp.sx($r$ delete from public.followup_template_riwayat where kode = 'G1' $r$) ~ 'FU_JEJAK_TETAP'
    and pg_temp.sx($r$ delete from public.followup_audit $r$) ~ 'FU_JEJAK_TETAP');
end $a$;

select case when ok then 'PASS' else 'FAIL' end || E'\t' || name || case when ok then '' else E'\t' || coalesce(info, '') end from pg_temp.res order by n;
rollback;
