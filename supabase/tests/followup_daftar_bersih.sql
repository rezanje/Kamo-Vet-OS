-- Pipeline Follow-up: DAFTAR BERSIH (migrasi *_followup_daftar_bersih.sql). BODY saja: dirangkai oleh scripts/test-followup-daftar-bersih-postgres.py dengan prelude (fixture + pembantu dari
-- supabase/tests/grooming_loyalti.sql). Satu transaksi, selalu ROLLBACK. Semua data fiktif.
-- akun: owner ...01, admin (pusat) ...02, admin umum ...03, finance ...04, staff1 ...05 (K1+P1, petugas), staff2 ...06 (bukan petugas), dokter ...07, admin online ...08, staffcab ...0a (P1 saja, petugas)
create function pg_temp.u(p text) returns uuid language sql as $$ select ('a0000000-0000-0000-0000-' || case p when 'owner' then '000000000001' when 'admin' then '000000000002' when 'admu' then '000000000003' when 'fin' then '000000000004'
  when 'staff1' then '000000000005' when 'staff2' then '000000000006' when 'doc' then '000000000007' when 'ao' then '000000000008' when 'fin2' then '000000000009' when 'staffcab' then '00000000000a' end)::uuid $$;
create function pg_temp.cu(n integer) returns uuid language sql as $$ select ('c1000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.f(p_who text, p_fn text, p_args text default '') returns jsonb language plpgsql as $$
declare v text := pg_temp.q(pg_temp.u(p_who), 'select public.' || p_fn || '(' || p_args || ')::text');
begin if v like 'ERR:%' then raise exception 'pg_temp.f % % galat: %', p_who, p_fn, v; end if; return v::jsonb; end $$;
create function pg_temp.fe(p_who text, p_fn text, p_args text default '') returns text language sql as $$ select pg_temp.q(pg_temp.u(p_who), 'select public.' || p_fn || '(' || p_args || ')::text') $$;
create function pg_temp.ge(p_who text, p_fn text, p_args text, p_pat text) returns boolean language sql as $$ select coalesce(pg_temp.fe(p_who, p_fn, p_args) ~ p_pat, false) $$;
-- kasus ber-nomor pelanggan n
create function pg_temp.kid(n integer) returns uuid language sql as $$ select k.id from public.followup_kasus k where k.customer_id = pg_temp.cu(n) order by k.dibuat_pada desc, k.id limit 1 $$;
create function pg_temp.kst(n integer) returns text language sql as $$ select k.status from public.followup_kasus k where k.customer_id = pg_temp.cu(n) order by k.dibuat_pada desc, k.id limit 1 $$;
-- tanam satu kasus (superuser): status, petugas, kontrol, kejadian terakhir `p_ago` hari lalu, janji
create function pg_temp.pk(p_n integer, p_status text, p_tugas text default null, p_kontrol boolean default false, p_ago numeric default null, p_janji date default null, p_cab uuid default 'b0000000-0000-0000-0000-000000000004') returns uuid language plpgsql as $$
declare v_id uuid := gen_random_uuid(); v_kontak boolean := p_status in ('Dihubungi', 'Tertarik/Janji', 'Datang');
begin
  perform pg_temp.c(p_n);
  insert into public.followup_kasus(id, customer_id, segmen, cabang_id, status, ditugaskan_ke, ditugaskan_pada, is_kontrol, jatuh_tempo, gelombang, jumlah_kontak, kontak_pertama_at, kontak_terakhir_at, janji_tanggal, tunda_sampai, ditutup_alasan)
  values (v_id, pg_temp.cu(p_n), 'G8', p_cab, p_status, case when p_tugas is null then null else pg_temp.u(p_tugas) end, case when p_tugas is null then null else now() end, p_kontrol, current_date, 'uji',
          case when v_kontak then 1 else 0 end, case when v_kontak then now() - coalesce(p_ago, 1) * interval '1 day' end, case when v_kontak then now() - coalesce(p_ago, 1) * interval '1 day' end, p_janji,
          case when p_status in ('Ditolak', 'Ditutup') then current_date + 30 end, case when p_status in ('Ditolak', 'Ditutup') then 'uji' end);
  if v_kontak then
    -- kejadian terakhir: kontak (Dihubungi) atau balasan (Tertarik/Janji); Tertarik/Janji juga punya kontak pertama sehari sebelumnya
    if p_status = 'Tertarik/Janji' then
      insert into public.followup_kontak(kasus_id, customer_id, cabang_id, jenis, saluran, hasil, janji_tanggal, oleh, waktu, request_key)
        values (v_id, pg_temp.cu(p_n), p_cab, 'kontak', 'manual_wa', 'terkirim', null, pg_temp.u('owner'), now() - (coalesce(p_ago, 1) + 1) * interval '1 day', gen_random_uuid());
      insert into public.followup_kontak(kasus_id, customer_id, cabang_id, jenis, saluran, hasil, janji_tanggal, oleh, waktu, request_key)
        values (v_id, pg_temp.cu(p_n), p_cab, 'balasan', 'manual_wa', case when p_janji is not null then 'janji_datang' else 'tertarik' end, p_janji, pg_temp.u('owner'), now() - coalesce(p_ago, 1) * interval '1 day', gen_random_uuid());
    else
      insert into public.followup_kontak(kasus_id, customer_id, cabang_id, jenis, saluran, hasil, janji_tanggal, oleh, waktu, request_key)
        values (v_id, pg_temp.cu(p_n), p_cab, 'kontak', 'manual_wa', 'terkirim', null, pg_temp.u('owner'), now() - coalesce(p_ago, 1) * interval '1 day', gen_random_uuid());
    end if;
  end if;
  return v_id;
end $$;
-- daftar nomor pelanggan (urut) pada saringan status, sebagai akun
create function pg_temp.lst(p_who text, p_status text, p_extra text default '') returns text language sql as $$
  select coalesce(string_agg(x::text, ',' order by x), '') from (select regexp_replace(b ->> 'nama', '\D', '', 'g')::int x
    from jsonb_array_elements(pg_temp.f(p_who, 'followup_daftar_kerja', format('p_status => %L, p_per => 100', p_status) || p_extra) -> 'baris') b) q $$;
-- n ada di daftar kata "a,b,c"
create function pg_temp.ada(p_list text, p_n integer) returns boolean language sql as $$ select (',' || p_list || ',') like ('%,' || p_n || ',%') $$;
create function pg_temp.dig() returns text language sql as $$
  select md5(concat_ws('|', (select count(*)::text || coalesce(sum(total), 0)::text from public.sales), (select count(*)::text || coalesce(sum(total), 0)::text from public.invoices), (select count(*)::text from public.sale_items),
     (select count(*)::text from public.visits), (select count(*)::text || md5(string_agg(c.id::text || c.name || coalesce(c.phone, ''), ',' order by c.id)) from public.customers c), (select count(*)::text from public.journal_entries),
     (select count(*)::text from public.loyalti_grooming_event), (select count(*)::text from public.loyalti_grooming_voucher), (select count(*)::text from public.whatsapp_message_log), (select count(*)::text from public.items))) $$;

-- ═════════ M. Aturan menunggu (fungsi murni; tabel nilai) ═════════
do $m$
declare r record; v boolean; bad text := ''; n integer := 0;
begin
  perform set_config('session_replication_role', 'origin', true);
  perform pg_temp.ok('M00 fu_menunggu ada, murni (IMMUTABLE), search_path kosong, TIDAK dapat dipanggil klien (authenticated/anon/service_role)',
    coalesce((select p.provolatile = 'i' and array_to_string(p.proconfig, ',') like '%search_path=""%' and not has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute')
       from pg_proc p where p.oid = to_regprocedure('clinic_private.fu_menunggu(text,date,timestamptz,integer,date)')), false));
  for r in select * from (values
    ('Terdeteksi', null::date, '2026-12-16 10:00+07'::timestamptz, 7, '2026-12-17'::date, false), ('Ditugaskan', null, '2026-12-16 10:00+07', 7, '2026-12-17', false),
    ('Datang', null, '2026-12-16 10:00+07', 7, '2026-12-17', false), ('Ulang', null, '2026-12-16 10:00+07', 7, '2026-12-17', false), ('Ditolak', null, '2026-12-16 10:00+07', 7, '2026-12-17', false), ('Ditutup', null, '2026-12-16 10:00+07', 7, '2026-12-17', false),
    ('Dihubungi', null, '2026-12-11 10:00+07', 7, '2026-12-17', true),      -- hari ke-6: masih menunggu
    ('Dihubungi', null, '2026-12-10 10:00+07', 7, '2026-12-17', false),     -- hari ke-7: boleh dihubungi lagi -> kembali
    ('Dihubungi', null, '2026-12-17 08:00+07', 7, '2026-12-17', true),      -- baru saja
    ('Dihubungi', '2026-12-30', '2026-12-01 10:00+07', 7, '2026-12-17', false),  -- janji diabaikan untuk Dihubungi
    ('Tertarik/Janji', '2026-12-17', '2026-12-15 10:00+07', 7, '2026-12-17', true),   -- hari janji: masih menunggu
    ('Tertarik/Janji', '2026-12-16', '2026-12-15 10:00+07', 7, '2026-12-17', false),  -- janji lewat: kembali
    ('Tertarik/Janji', '2026-12-14', '2026-12-16 10:00+07', 7, '2026-12-17', true),   -- janji lama, balasan baru (nanti): jeda dari balasan
    ('Tertarik/Janji', '2026-12-17', '2026-12-17 09:00+07', 7, '2026-12-19', false),  -- janji = hari balasan: janji berlaku, sudah lewat
    ('Tertarik/Janji', null, '2026-12-16 10:00+07', 7, '2026-12-17', true), ('Tertarik/Janji', null, '2026-12-09 10:00+07', 7, '2026-12-17', false),
    ('Tertarik/Janji', '2026-12-20', null, 7, '2026-12-17', false), ('Dihubungi', null, null, 7, '2026-12-17', false),
    ('Dihubungi', null, '2026-12-16 10:00+07', null, '2026-12-17', false), ('Dihubungi', null, '2026-12-16 10:00+07', 7, null, false),
    ('Dihubungi', null, '2026-12-16 10:00+07', 3, '2026-12-18', true), ('Dihubungi', null, '2026-12-16 10:00+07', 3, '2026-12-19', false),   -- jeda mengikuti pengaturan
    ('Dihubungi', null, '2026-12-10 20:00+00', 7, '2026-12-17', true)       -- 11 Des 03.00 WIB: tanggal WIB (bukan UTC) menentukan
  ) t(st, jj, tr, jd, hr, ex) loop
    perform set_config('TimeZone', 'UTC', true);   -- sesi UTC: bukan zona Jakarta (tanggal harus dihitung eksplisit WIB)
    v := clinic_private.fu_menunggu(r.st, r.jj, r.tr, r.jd, r.hr);
    perform set_config('TimeZone', 'Asia/Jakarta', true);
    n := n + 1;
    if v is distinct from r.ex then bad := bad || format('[%s/%s/%s/%s/%s -> %s harusnya %s] ', r.st, r.jj, r.tr, r.jd, r.hr, v, r.ex); end if;
  end loop;
  perform pg_temp.ok('M01 aturan menunggu: ' || n || ' kasus tepi (hari ke-6/7, hari janji, janji lewat, janji lama + balasan baru, jeda mengikuti pengaturan, nol/NULL, zona WIB) semuanya benar', n = 23 and bad = '', bad);
end $m$;

-- ═════════ S. Persiapan: flag dinyalakan, petugas, kasus tanam ═════════
select pg_temp.rep($r$ insert into public.followup_petugas(user_id, aktif, catatan) values ('a0000000-0000-0000-0000-000000000005', true, 'uji'), ('a0000000-0000-0000-0000-00000000000a', true, 'uji') $r$);
select pg_temp.rep($r$ insert into public.followup_cabang(cabang_id, situs) values ('b0000000-0000-0000-0000-000000000004', 'Situs Uji'), ('b0000000-0000-0000-0000-000000000001', 'Situs Uji') $r$);
do $s$
begin
  perform set_config('session_replication_role', 'origin', true);
  perform pg_temp.f('owner', 'followup_atur', 'true');
  perform pg_temp.ok('S00 prasyarat uji: flag aktif, K1 cabang pilot, jeda 7 hari, tunda bawaan 14/90/30', (select aktif and jeda_hari = 7 and tunda_datang_hari = 14 and tunda_tolak_hari = 90 and tunda_tutup_hari = 30 from public.followup_setting where id = 1)
    and exists (select 1 from public.followup_cabang where cabang_id = 'b0000000-0000-0000-0000-000000000004' and aktif),
    (select row_to_json(x)::text from public.followup_setting x where id = 1) || ' / ' || coalesce((select string_agg(cabang_id || ':' || aktif, ',') from public.followup_cabang), 'tanpa cabang'));
  perform pg_temp.pk(1, 'Terdeteksi'); perform pg_temp.pk(2, 'Ditugaskan', 'staff1');
  perform pg_temp.pk(3, 'Dihubungi', null, false, 2); perform pg_temp.pk(4, 'Dihubungi', null, false, 8); perform pg_temp.pk(5, 'Dihubungi', null, false, 7); perform pg_temp.pk(6, 'Dihubungi', null, false, 6);
  perform pg_temp.pk(7, 'Tertarik/Janji', null, false, 1, current_date + 1); perform pg_temp.pk(8, 'Tertarik/Janji', null, false, 1, current_date); perform pg_temp.pk(9, 'Tertarik/Janji', null, false, 3, current_date - 1);
  perform pg_temp.pk(10, 'Tertarik/Janji', null, false, 3); perform pg_temp.pk(11, 'Tertarik/Janji', null, false, 1, current_date - 5); perform pg_temp.pk(12, 'Tertarik/Janji', null, false, 8);
  perform pg_temp.pk(13, 'Datang', null, false, 3); perform pg_temp.pk(14, 'Ditolak'); perform pg_temp.pk(15, 'Ditutup'); perform pg_temp.pk(16, 'Terdeteksi', null, true);
end $s$;

-- ═════════ L. Daftar kerja: Perlu dikerjakan / Sedang menunggu ═════════
do $l$
declare v jsonb; ids2 text; r text; k4 uuid := pg_temp.kid(4);
begin
  perform pg_temp.ok('L01 saringan "perlu" = Terdeteksi + Ditugaskan + kasus yang kembali (jeda lewat / janji lewat); kontrol tidak ikut', pg_temp.lst('owner', 'perlu') = '1,2,4,5,9,12', pg_temp.lst('owner', 'perlu'));
  perform pg_temp.ok('L02 saringan "menunggu" = dihubungi/tertarik yang masih dalam jeda atau janji belum lewat', pg_temp.lst('owner', 'menunggu') = '3,6,7,8,10,11', pg_temp.lst('owner', 'menunggu'));
  perform pg_temp.ok('L03 "aktif" TIDAK berubah (semua yang masih terbuka = perlu + menunggu), "semua" memuat yang tertutup, saringan status satuan tetap bekerja',
    pg_temp.lst('owner', 'aktif') = '1,2,3,4,5,6,7,8,9,10,11,12' and pg_temp.lst('owner', 'semua') = '1,2,3,4,5,6,7,8,9,10,11,12,13,14,15' and pg_temp.lst('owner', 'Dihubungi') = '3,4,5,6' and pg_temp.lst('owner', 'Tertarik/Janji') = '7,8,9,10,11,12'
    and pg_temp.lst('owner', 'Ditutup') = '15' and pg_temp.lst('owner', 'Terdeteksi') = '1', concat_ws(' | ', pg_temp.lst('owner', 'aktif'), pg_temp.lst('owner', 'Dihubungi')));
  v := pg_temp.f('owner', 'followup_daftar_kerja', 'p_per => 1');
  perform pg_temp.ok('L04 penghitung: perlu 6, menunggu 6; kunci lama tetap ada dan tidak berubah (terdeteksi 1, ditugaskan 1, dihubungi 4, tertarik_janji 6, datang 1, ditolak 1, ditutup 1)',
    (v -> 'penghitung' ->> 'perlu') = '6' and (v -> 'penghitung' ->> 'menunggu') = '6' and (v -> 'penghitung' ->> 'terdeteksi') = '1' and (v -> 'penghitung' ->> 'ditugaskan') = '1' and (v -> 'penghitung' ->> 'dihubungi') = '4'
    and (v -> 'penghitung' ->> 'tertarik_janji') = '6' and (v -> 'penghitung' ->> 'datang') = '1' and (v -> 'penghitung' ->> 'ulang') = '0' and (v -> 'penghitung' ->> 'ditolak') = '1' and (v -> 'penghitung' ->> 'ditutup') = '1', (v -> 'penghitung')::text);
  perform pg_temp.ok('L05 total halaman mengikuti saringan: perlu 6, menunggu 6, aktif 12', (pg_temp.f('owner', 'followup_daftar_kerja', 'p_status => ''perlu''') ->> 'total') = '6' and (pg_temp.f('owner', 'followup_daftar_kerja', 'p_status => ''menunggu''') ->> 'total') = '6'
    and (pg_temp.f('owner', 'followup_daftar_kerja', 'p_status => ''aktif''') ->> 'total') = '12');
  perform pg_temp.ok('L06 tiap baris membawa penanda menunggu yang cocok dengan tab-nya', not exists (select 1 from jsonb_array_elements(pg_temp.f('owner', 'followup_daftar_kerja', 'p_status => ''perlu''') -> 'baris') b where (b ->> 'menunggu') <> 'false')
    and not exists (select 1 from jsonb_array_elements(pg_temp.f('owner', 'followup_daftar_kerja', 'p_status => ''menunggu''') -> 'baris') b where (b ->> 'menunggu') <> 'true'));
  perform pg_temp.ok('L07 hari_ini hanya menghitung yang perlu (semua kasus jatuh tempo hari ini: 6, bukan 12); per_segmen = yang perlu (G8: 6)', (v -> 'penghitung' ->> 'hari_ini') = '6' and (v -> 'per_segmen' ->> 'G8') = '6', (v -> 'penghitung' ->> 'hari_ini') || ' / ' || (v -> 'per_segmen')::text);
  perform pg_temp.ok('L08 milik_saya tetap menghitung semua kasus terbuka milik petugas (tidak berubah)', (pg_temp.f('staff1', 'followup_daftar_kerja', 'p_per => 1') -> 'penghitung' ->> 'milik_saya') = '1');
  -- halaman: dua baris per halaman menutupi himpunan "perlu" tepat sekali
  select string_agg(x::text, ',' order by x), count(*) into ids2 from (select regexp_replace(b ->> 'nama', '\D', '', 'g')::int x from generate_series(1, 4) g, lateral jsonb_array_elements(pg_temp.f('owner', 'followup_daftar_kerja', format('p_status => ''perlu'', p_per => 2, p_halaman => %s', g)) -> 'baris') b) q;
  perform pg_temp.ok('L09 halaman (2 per halaman) menutupi "perlu" tepat sekali, tanpa tumpang tindih', ids2 = '1,2,4,5,9,12', ids2);
  perform pg_temp.ok('L10 status tidak dikenal ditolak FU_PARAM; "perlu"/"menunggu" boleh untuk petugas (cabangnya); petugas tanpa akses cabang itu tidak melihat apa pun', pg_temp.ge('owner', 'followup_daftar_kerja', 'p_status => ''lain''', 'FU_PARAM')
    and pg_temp.lst('staff1', 'perlu') = '1,2,4,5,9,12' and pg_temp.lst('staffcab', 'perlu') = '' and pg_temp.lst('staffcab', 'menunggu') = '', pg_temp.lst('staff1', 'perlu') || ' | ' || pg_temp.lst('staffcab', 'perlu'));
  perform pg_temp.ok('L11 kelompok kontrol hanya terlihat Owner/Admin Umum saat diminta; tidak ikut "perlu"/"menunggu" bawaan', pg_temp.lst('owner', 'perlu', ', p_kontrol => ''saja''') = '16' and pg_temp.lst('staff1', 'perlu', ', p_kontrol => ''saja''') = '1,2,4,5,9,12');
  -- kejadian baru memindahkan kasus: kontak baru pada kasus 4 (kembali sejak 8 hari) -> menunggu lagi
  r := pg_temp.fe('owner', 'followup_catat_kontak', format('%L::uuid, ''manual_wa'', ''terkirim''', k4));
  perform pg_temp.ok('L12 kontak baru dicatat pada kasus yang sudah kembali (4): kasus pindah ke menunggu; perlu menyusut, menunggu bertambah', r !~ '^ERR' and pg_temp.lst('owner', 'menunggu') = '3,4,6,7,8,10,11' and pg_temp.lst('owner', 'perlu') = '1,2,5,9,12', r || ' | ' || pg_temp.lst('owner', 'menunggu'));
  -- balasan pada kasus 3 (Dihubungi): Tertarik/Janji dengan janji 10 hari lagi -> tetap menunggu (hingga hari janji)
  r := pg_temp.fe('owner', 'followup_catat_kontak', format('%L::uuid, ''manual_wa'', ''janji_datang'', ''balasan'', null, %L::date', pg_temp.kid(3), current_date + 10));
  perform pg_temp.ok('L13 balasan janji datang pada kasus 3: status Tertarik/Janji; janji 10 hari lagi -> tetap menunggu (sampai hari janji)', r !~ '^ERR' and pg_temp.kst(3) = 'Tertarik/Janji' and pg_temp.ada(pg_temp.lst('owner', 'menunggu'), 3), r);
  -- waktu berjalan: kontak kasus 6 digeser 3 hari lebih lama (6 -> 9 hari): kembali ke perlu
  perform pg_temp.rep(format($r$ update public.followup_kontak set waktu = waktu - interval '3 days' where kasus_id = %L $r$, pg_temp.kid(6)));
  perform pg_temp.ok('L14 waktu berjalan (tanpa kejadian baru): kasus 6 melewati jeda -> otomatis kembali ke "perlu"', pg_temp.ada(pg_temp.lst('owner', 'perlu'), 6) and not pg_temp.ada(pg_temp.lst('owner', 'menunggu'), 6), pg_temp.lst('owner', 'perlu'));
  perform pg_temp.rep(format($r$ update public.followup_kontak set waktu = waktu - interval '3 days' where kasus_id = %L $r$, pg_temp.kid(8)));
  perform pg_temp.rep(format($r$ update public.followup_kasus set janji_tanggal = current_date - 1 where id = %L $r$, pg_temp.kid(7)));
  perform pg_temp.ok('L15 hari janji lewat (kasus 7 janji kemarin) -> kembali ke "perlu"; kasus 8 (janji hari ini) tetap menunggu', pg_temp.ada(pg_temp.lst('owner', 'perlu'), 7) and pg_temp.ada(pg_temp.lst('owner', 'menunggu'), 8) and not pg_temp.ada(pg_temp.lst('owner', 'menunggu'), 7));
  perform pg_temp.ok('L16 fungsi daftar tetap hanya-baca: STABLE, tidak menulis (tidak ada audit tutup_kasus oleh pembacaan)', (select provolatile = 's' from pg_proc where oid = 'public.followup_daftar_kerja(uuid,text,text,boolean,text,integer,integer)'::regprocedure)
    and (select count(*) from public.followup_audit where aksi = 'tutup_kasus') = 0);
end $l$;

-- ═════════ T. Tutup kasus ═════════
do $t$
declare v jsonb; s0 text; d0 text; a0 integer; kc0 integer;
begin
  perform pg_temp.pk(21, 'Terdeteksi'); perform pg_temp.pk(22, 'Terdeteksi'); perform pg_temp.pk(23, 'Dihubungi', null, false, 2); perform pg_temp.pk(24, 'Tertarik/Janji', null, false, 1, current_date + 3);
  perform pg_temp.pk(25, 'Terdeteksi'); perform pg_temp.pk(26, 'Terdeteksi', null, true); perform pg_temp.pk(27, 'Ditutup'); perform pg_temp.pk(28, 'Ditugaskan', 'staff1'); perform pg_temp.pk(29, 'Terdeteksi');
  perform pg_temp.pk(30, 'Ditugaskan', 'staffcab', false, null, null, 'b0000000-0000-0000-0000-000000000001'); perform pg_temp.pk(31, 'Terdeteksi', null, false, null, null, 'b0000000-0000-0000-0000-000000000001'); perform pg_temp.pk(32, 'Datang', null, false, 3);
  perform pg_temp.pk(33, 'Terdeteksi'); perform pg_temp.pk(34, 'Terdeteksi'); perform pg_temp.pk(35, 'Dihubungi', 'staff1', false, 2);
  -- ── hak dan parameter ──
  perform pg_temp.ok('T01 hak: Admin pusat, Finance, Staff bukan petugas, Dokter bukan petugas ditolak FU_AKSES; Admin Online ditolak ADMIN_ONLINE_FUNCTION_DENIED; anon tanpa hak EXECUTE (42501)',
    (select bool_and(pg_temp.ge(w, 'followup_tutup_kasus', format('array[%L]::uuid[], ''lainnya'', ''uji''', pg_temp.kid(21)), 'FU_AKSES')) from unnest(array['admin', 'fin', 'staff2', 'doc']) w)
    and pg_temp.ge('ao', 'followup_tutup_kasus', format('array[%L]::uuid[], ''lainnya'', ''uji''', pg_temp.kid(21)), 'ADMIN_ONLINE_FUNCTION_DENIED')
    and pg_temp.q(null, format('select public.followup_tutup_kasus(array[%L]::uuid[], ''lainnya'', ''uji'')::text', pg_temp.kid(21))) ~ 'ERR:42501' and pg_temp.kst(21) = 'Terdeteksi');
  perform pg_temp.ok('T02 parameter: kosong, NULL, >500, alasan tidak dikenal/NULL, Lainnya tanpa catatan atau catatan pendek, catatan >300 huruf -> FU_PARAM; tidak ada yang berubah', pg_temp.ge('owner', 'followup_tutup_kasus', '''{}''::uuid[], ''sudah_datang''', 'FU_PARAM')
    and pg_temp.ge('owner', 'followup_tutup_kasus', 'null::uuid[], ''sudah_datang''', 'FU_PARAM')
    and pg_temp.ge('owner', 'followup_tutup_kasus', '(select array_agg(gen_random_uuid()) from generate_series(1, 501)), ''sudah_datang''', 'FU_PARAM')
    and pg_temp.ge('owner', 'followup_tutup_kasus', format('array[%L]::uuid[], ''bebas''', pg_temp.kid(21)), 'FU_PARAM') and pg_temp.ge('owner', 'followup_tutup_kasus', format('array[%L]::uuid[], null', pg_temp.kid(21)), 'FU_PARAM')
    and pg_temp.ge('owner', 'followup_tutup_kasus', format('array[%L]::uuid[], ''lainnya''', pg_temp.kid(21)), 'FU_PARAM: alasan Lainnya wajib diberi catatan') and pg_temp.ge('owner', 'followup_tutup_kasus', format('array[%L]::uuid[], ''lainnya'', ''  ab ''', pg_temp.kid(21)), 'FU_PARAM: alasan Lainnya')
    and pg_temp.ge('owner', 'followup_tutup_kasus', format('array[%L]::uuid[], ''sudah_datang'', repeat(''x'', 301)', pg_temp.kid(21)), 'FU_PARAM: catatan maks 300')
    and pg_temp.kst(21) = 'Terdeteksi' and (select count(*) from public.followup_audit where aksi = 'tutup_kasus') = 0);
  -- ── Owner menutup per alasan ──
  s0 := (select md5(string_agg(row(k.*)::text, '|' order by k.id)) from public.followup_kasus k where k.customer_id not in (pg_temp.cu(21), pg_temp.cu(22), pg_temp.cu(23), pg_temp.cu(24), pg_temp.cu(25)));
  d0 := pg_temp.dig(); a0 := (select count(*) from public.followup_audit); kc0 := (select count(*) from public.followup_kontak);
  v := pg_temp.f('owner', 'followup_tutup_kasus', format('array[%L]::uuid[], ''sudah_ditangani''', pg_temp.kid(21)));
  perform pg_temp.ok('T03 sudah_ditangani (Terdeteksi, belum ditugaskan): Owner menutup -> status Ditutup, alasan tercatat, tunda 30 hari; berhasil 1, dilewati 0', (v ->> 'berhasil') = '1' and (v ->> 'dilewati') = '0' and pg_temp.kst(21) = 'Ditutup'
    and (select ditutup_alasan = 'sudah_ditangani' and tunda_sampai = current_date + 30 from public.followup_kasus where id = pg_temp.kid(21)), v::text);
  perform pg_temp.f('owner', 'followup_tutup_kasus', format('array[%L]::uuid[], ''sudah_datang''', pg_temp.kid(22)));
  perform pg_temp.f('owner', 'followup_tutup_kasus', format('array[%L]::uuid[], ''tidak_berminat''', pg_temp.kid(23)));
  perform pg_temp.f('owner', 'followup_tutup_kasus', format('array[%L]::uuid[], ''nomor_salah'', ''nomor 0812 tidak aktif''', pg_temp.kid(24)));
  perform pg_temp.f('owner', 'followup_tutup_kasus', format('array[%L]::uuid[], ''lainnya'', ''  pelanggan pindah kota  ''', pg_temp.kid(25)));
  perform pg_temp.ok('T04 pemetaan alasan -> status/tunda: sudah_datang Ditutup +14; tidak_berminat Ditolak +90 (dari Dihubungi); nomor_salah Ditolak +90 (dari Tertarik/Janji); lainnya Ditutup +30; sudah_datang BUKAN status Datang',
    (select status = 'Ditutup' and ditutup_alasan = 'sudah_datang' and tunda_sampai = current_date + 14 and datang_at is null from public.followup_kasus where id = pg_temp.kid(22))
    and (select status = 'Ditolak' and ditutup_alasan = 'tidak_berminat' and tunda_sampai = current_date + 90 from public.followup_kasus where id = pg_temp.kid(23))
    and (select status = 'Ditolak' and ditutup_alasan = 'nomor_salah' and tunda_sampai = current_date + 90 from public.followup_kasus where id = pg_temp.kid(24))
    and (select status = 'Ditutup' and ditutup_alasan = 'lainnya' and tunda_sampai = current_date + 30 from public.followup_kasus where id = pg_temp.kid(25)));
  perform pg_temp.ok('T05 audit: tepat satu baris tutup_kasus per kasus (5), pelaku Owner, peran, waktu, alasan, status lama -> baru, catatan (dipangkas), tunda_sampai',
    (select count(*) from public.followup_audit where aksi = 'tutup_kasus') = 5 and (select count(*) from public.followup_audit where aksi = 'tutup_kasus' and user_id = pg_temp.u('owner') and peran is not null and waktu is not null and kasus_id is not null and customer_id is not null and cabang_id is not null) = 5
    and exists (select 1 from public.followup_audit a where a.aksi = 'tutup_kasus' and a.kasus_id = pg_temp.kid(23) and a.rincian ->> 'alasan' = 'tidak_berminat' and a.rincian ->> 'status_lama' = 'Dihubungi' and a.rincian ->> 'status_baru' = 'Ditolak' and (a.rincian ->> 'tunda_sampai')::date = current_date + 90 and a.rincian -> 'catatan' = 'null'::jsonb)
    and exists (select 1 from public.followup_audit a where a.aksi = 'tutup_kasus' and a.kasus_id = pg_temp.kid(25) and a.rincian ->> 'catatan' = 'pelanggan pindah kota' and a.rincian ->> 'status_baru' = 'Ditutup')
    and exists (select 1 from public.followup_audit a where a.aksi = 'tutup_kasus' and a.kasus_id = pg_temp.kid(24) and a.rincian ->> 'status_lama' = 'Tertarik/Janji' and a.rincian ->> 'catatan' = 'nomor 0812 tidak aktif'));
  perform pg_temp.ok('T06 tanpa efek samping: kasus lain, tabel uang/pelanggan/loyalti/WA, followup_kontak (tidak ada kontak palsu) tidak berubah; hanya 5 audit baru',
    s0 = (select md5(string_agg(row(k.*)::text, '|' order by k.id)) from public.followup_kasus k where k.customer_id not in (pg_temp.cu(21), pg_temp.cu(22), pg_temp.cu(23), pg_temp.cu(24), pg_temp.cu(25))) and d0 = pg_temp.dig()
    and kc0 = (select count(*) from public.followup_kontak) and (select count(*) from public.followup_audit) = a0 + 5);
  perform pg_temp.ok('T07 kasus tertutup keluar dari "perlu"/"menunggu"/"aktif" tetapi tetap ada di "semua" dan saringan statusnya; kasus tidak hilang',
    pg_temp.lst('owner', 'perlu') !~ '(^|,)(21|22|23|24|25)(,|$)' and pg_temp.lst('owner', 'menunggu') !~ '(^|,)(23|24)(,|$)' and pg_temp.lst('owner', 'aktif') !~ '(^|,)(21|22|23|24|25)(,|$)'
    and pg_temp.ada(pg_temp.lst('owner', 'Ditutup'), 21) and pg_temp.ada(pg_temp.lst('owner', 'Ditolak'), 23) and pg_temp.ada(pg_temp.lst('owner', 'semua'), 25) and (select count(*) from public.followup_kasus where customer_id between pg_temp.cu(21) and pg_temp.cu(25)) = 5);
  -- ── dilewati: kontrol, sudah tertutup/Datang, tidak dikenal, kembar ──
  a0 := (select count(*) from public.followup_audit);
  v := pg_temp.f('owner', 'followup_tutup_kasus', format('array[%L, %L, %L, %L, %L, %L]::uuid[], ''sudah_ditangani''', pg_temp.kid(26), pg_temp.kid(27), pg_temp.kid(32), gen_random_uuid(), pg_temp.kid(33), pg_temp.kid(33)));
  perform pg_temp.ok('T08 dilewati (bukan galat): kontrol (26), sudah Ditutup (27), sudah Datang (32), id tidak dikenal, dan id kembar dihitung sekali; hanya 33 ditutup: berhasil 1, dilewati 4',
    (v ->> 'berhasil') = '1' and (v ->> 'dilewati') = '4' and pg_temp.kst(26) = 'Terdeteksi' and pg_temp.kst(27) = 'Ditutup' and pg_temp.kst(32) = 'Datang' and pg_temp.kst(33) = 'Ditutup' and (select count(*) from public.followup_audit) = a0 + 1, v::text);
  perform pg_temp.ok('T09 kasus yang sudah tertutup tidak ditimpa: alasan lama (uji) dan tunda lama tetap; kasus kontrol tidak tersentuh', (select ditutup_alasan = 'uji' and tunda_sampai = current_date + 30 from public.followup_kasus where id = pg_temp.kid(27))
    and (select ditutup_alasan is null and tunda_sampai is null from public.followup_kasus where id = pg_temp.kid(26)));
  -- ── petugas: hanya kasus yang ditugaskan padanya ──
  a0 := (select count(*) from public.followup_audit);
  v := pg_temp.f('staff1', 'followup_tutup_kasus', format('array[%L, %L, %L, %L]::uuid[], ''tidak_berminat''', pg_temp.kid(28), pg_temp.kid(29), pg_temp.kid(30), pg_temp.kid(35)));
  perform pg_temp.ok('T10 petugas (staff1) menutup kasus miliknya (28, 35) tetapi kasus belum ditugaskan (29) dan milik petugas lain (30) DILEWATI; audit mencatat staff1', (v ->> 'berhasil') = '2' and (v ->> 'dilewati') = '2' and pg_temp.kst(28) = 'Ditolak' and pg_temp.kst(35) = 'Ditolak'
    and pg_temp.kst(29) = 'Terdeteksi' and pg_temp.kst(30) = 'Ditugaskan' and (select count(*) from public.followup_audit where aksi = 'tutup_kasus' and user_id = pg_temp.u('staff1')) = 2 and (select count(*) from public.followup_audit) = a0 + 2, v::text);
  v := pg_temp.f('staffcab', 'followup_tutup_kasus', format('array[%L]::uuid[], ''nomor_salah''', pg_temp.kid(28)));
  perform pg_temp.ok('T11 petugas lain tidak dapat menyentuh kasus yang bukan miliknya: dilewati', (v ->> 'berhasil') = '0' and (v ->> 'dilewati') = '1');
  v := pg_temp.f('staffcab', 'followup_tutup_kasus', format('array[%L, %L]::uuid[], ''sudah_ditangani''', pg_temp.kid(29), pg_temp.kid(30)));
  perform pg_temp.ok('T12 petugas cabang P1 (staffcab) menutup kasus miliknya (30) saja; kasus K1 (29) dilewati', (v ->> 'berhasil') = '1' and (v ->> 'dilewati') = '1' and pg_temp.kst(30) = 'Ditutup' and pg_temp.kst(29) = 'Terdeteksi', v::text);
  v := pg_temp.f('admu', 'followup_tutup_kasus', format('array[%L, %L]::uuid[], ''sudah_ditangani''', pg_temp.kid(29), pg_temp.kid(31)));
  perform pg_temp.ok('T13 Admin Umum menutup kasus di cabang mana pun walau belum ditugaskan (29 di K1, 31 di P1)', (v ->> 'berhasil') = '2' and pg_temp.kst(29) = 'Ditutup' and pg_temp.kst(31) = 'Ditutup'
    and exists (select 1 from public.followup_audit where aksi = 'tutup_kasus' and user_id = pg_temp.u('admu') and kasus_id = pg_temp.kid(31)), v::text);
  -- ── sesudah tertutup: pekerjaan lain ditolak ──
  perform pg_temp.ok('T14 kasus tertutup tidak bisa dicatat/diambil lagi (FU_KASUS_TUTUP); tugaskan melewatinya', pg_temp.ge('owner', 'followup_catat_kontak', format('%L::uuid, ''manual_wa'', ''terkirim''', pg_temp.kid(21)), 'FU_KASUS_TUTUP')
    and pg_temp.ge('staff1', 'followup_ambil', format('%L::uuid', pg_temp.kid(21)), 'FU_KASUS_TUTUP')
    and (pg_temp.f('owner', 'followup_tugaskan', format('array[%L]::uuid[], %L::uuid', pg_temp.kid(21), pg_temp.u('staff1'))) ->> 'dilewati') = '1');
  perform pg_temp.ok('T15 Catat hasil lama masih jalan untuk kasus terbuka (34 -> Dihubungi) dan tidak menyentuh kolom penutupan', pg_temp.fe('owner', 'followup_catat_kontak', format('%L::uuid, ''manual_wa'', ''terkirim''', pg_temp.kid(34))) !~ '^ERR' and pg_temp.kst(34) = 'Dihubungi'
    and (select ditutup_alasan is null and tunda_sampai is null from public.followup_kasus where id = pg_temp.kid(34)));
  -- ── pelanggan tidak dibuatkan kasus baru selama tunda ──
  perform pg_temp.ok('T16 semua kasus yang ditutup lewat fungsi ini memegang tunda_sampai di masa depan dan status Ditutup/Ditolak (tunda dipakai fu_pilih agar pelanggan tidak langsung dibuatkan kasus baru)', (select count(*) from public.followup_audit where aksi = 'tutup_kasus') >= 10
    and not exists (select 1 from public.followup_audit a join public.followup_kasus k on k.id = a.kasus_id where a.aksi = 'tutup_kasus' and (k.tunda_sampai is null or k.tunda_sampai <= current_date or k.status not in ('Ditutup', 'Ditolak'))));
  perform pg_temp.ok('T17 fungsi tutup: SECURITY DEFINER, VOLATILE, search_path kosong, hak authenticated saja (anon/service_role/PUBLIC tidak), memanggil penjaga Admin Online + fu_gerbang + fu_boleh_kerja + fu_wajib_aktif; mengunci baris berurutan',
    (select p.prosecdef and p.provolatile = 'v' and array_to_string(p.proconfig, ',') like '%search_path=""%' and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute')
            and not exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0) and position('admin_online_private.deny_admin_online()' in p.prosrc) > 0 and position('fu_gerbang(array[''owner'', ''admin_umum'', ''petugas''])' in p.prosrc) > 0
            and position('clinic_private.fu_boleh_kerja(k.id)' in p.prosrc) > 0 and position('fu_wajib_aktif()' in p.prosrc) > 0 and position('order by x.id' in p.prosrc) > 0 and position('for update' in p.prosrc) > 0
       from pg_proc p where p.oid = 'public.followup_tutup_kasus(uuid[],text,text)'::regprocedure));
  perform pg_temp.ok('T18 flag rilis MATI: tutup kasus ditolak FU_NONAKTIF (mengikuti semua fungsi pekerja)', (pg_temp.f('owner', 'followup_atur', 'false') ->> 'aktif') = 'false' and pg_temp.ge('owner', 'followup_tutup_kasus', format('array[%L]::uuid[], ''sudah_ditangani''', pg_temp.kid(34)), 'FU_NONAKTIF')
    and (pg_temp.f('owner', 'followup_atur', 'true') ->> 'aktif') = 'true');
end $t$;

-- ═════════ X. Tidak ada yang lain berubah ═════════
do $x$
begin
  perform pg_temp.ok('X01 tidak ada tabel/kolom/status baru: followup_kasus tetap 28 kolom dan 8 status',
    (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'followup_kasus') = 28
    and coalesce((select bool_or(pg_get_constraintdef(c.oid) like '%Terdeteksi%Ditugaskan%Dihubungi%Tertarik/Janji%Datang%Ulang%Ditolak%Ditutup%') from pg_constraint c where c.conrelid = 'public.followup_kasus'::regclass and c.contype = 'c' and pg_get_constraintdef(c.oid) like '%Terdeteksi%'), false),
    (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'followup_kasus')::text || ' kolom');
  perform pg_temp.ok('X02 fungsi publik followup_*: hak tetap authenticated saja; fungsi internal fu_*: tidak dapat dipanggil klien (termasuk yang baru)', not exists (select 1 from pg_proc p where p.pronamespace = 'clinic_private'::regnamespace and p.proname like 'fu\_%' and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute')))
    and not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'followup\_%' and p.prokind = 'f' and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute') or not has_function_privilege('authenticated', p.oid, 'execute'))));
end $x$;

-- ═════════ Z. Ringkasan ═════════
select case when ok then 'PASS' else 'FAIL' end || E'\t' || name || case when ok then '' else E'\t' || coalesce(info, '') end from pg_temp.res order by n;
rollback;
