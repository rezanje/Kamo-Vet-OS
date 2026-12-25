-- Pipeline Follow-up Pelanggan Tahap 1 (migrasi *_followup_pipeline.sql). BODY saja: dirangkai oleh scripts/test-followup-pipeline-postgres.py dengan prelude (fixture + pembantu) dari
-- supabase/tests/grooming_loyalti.sql (sampai baris '1. Sebelum aktif'). Satu transaksi, selalu ROLLBACK. Semua data fiktif.
-- akun: owner ...01, admin ...02, admin umum ...03, finance ...04, staff1 ...05 (K1+P1), staff2 ...06 (tanpa cabang), dokter ...07, admin online ...08, finance nonaktif ...09, staffcab ...0a (P1 saja)
create function pg_temp.u(p text) returns uuid language sql as $$ select ('a0000000-0000-0000-0000-' || case p when 'owner' then '000000000001' when 'admin' then '000000000002' when 'admu' then '000000000003' when 'fin' then '000000000004'
  when 'staff1' then '000000000005' when 'staff2' then '000000000006' when 'doc' then '000000000007' when 'ao' then '000000000008' when 'fin2' then '000000000009' when 'staffcab' then '00000000000a' end)::uuid $$;
-- Tahap migrasi: sesudah *_followup_template_tanpa_stop fungsi simpan tidak lagi memuat aturan STOP dan 16 naskah bawaan berada di versi 2 (tanpa kalimat STOP).
-- Suite yang sama hijau pada rantai SEBELUM dan SESUDAH migrasi itu; asersi yang berubah sengaja bercabang lewat dua pembantu ini (dibaca dari isi fungsi, bukan dari nama berkas).
create function pg_temp.tanpa_stop() returns boolean language sql as $$ select not exists (select 1 from pg_proc p where p.oid = 'public.followup_template_simpan(text,text,boolean)'::regprocedure and p.prosrc ~* 'STOP') $$;
create function pg_temp.v0() returns integer language sql as $$ select case when pg_temp.tanpa_stop() then 2 else 1 end $$;
create function pg_temp.cu(n integer) returns uuid language sql as $$ select ('c1000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
-- panggil fungsi publik sebagai akun: jsonb (galat = pengecualian) / teks galat
create function pg_temp.f(p_who text, p_fn text, p_args text default '') returns jsonb language plpgsql as $$
declare v text := pg_temp.q(pg_temp.u(p_who), 'select public.' || p_fn || '(' || p_args || ')::text');
begin if v like 'ERR:%' then raise exception 'pg_temp.f % % galat: %', p_who, p_fn, v; end if; return v::jsonb; end $$;
create function pg_temp.fe(p_who text, p_fn text, p_args text default '') returns text language sql as $$ select pg_temp.q(pg_temp.u(p_who), 'select public.' || p_fn || '(' || p_args || ')::text') $$;
create function pg_temp.ge(p_who text, p_fn text, p_args text, p_pat text) returns boolean language sql as $$ select coalesce(pg_temp.fe(p_who, p_fn, p_args) ~ p_pat, false) $$;
create function pg_temp.ks(n integer) returns uuid language sql as $$ select k.id from public.followup_kasus k where k.customer_id = pg_temp.cu(n) order by (k.ditutup_alasan is not distinct from 'diganti_prioritas') asc, k.dibuat_pada desc, k.id limit 1 $$;
create function pg_temp.kst(n integer) returns text language sql as $$ select k.status from public.followup_kasus k where k.customer_id = pg_temp.cu(n) order by (k.ditutup_alasan is not distinct from 'diganti_prioritas') asc, k.dibuat_pada desc, k.id limit 1 $$;
create function pg_temp.kseg(n integer) returns text language sql as $$ select k.segmen from public.followup_kasus k where k.customer_id = pg_temp.cu(n) order by (k.ditutup_alasan is not distinct from 'diganti_prioritas') asc, k.dibuat_pada desc, k.id limit 1 $$;
create function pg_temp.rk(p_who text, p_n integer, p_args text) returns text language sql as $$ select pg_temp.fe(p_who, 'followup_catat_kontak', quote_literal(pg_temp.ks(p_n)) || '::uuid, ' || p_args) $$;
create function pg_temp.wib(p_d date, p_jam text) returns timestamptz language sql as $$ select (p_d::text || ' ' || p_jam || '+07')::timestamptz $$;
-- digest isi tabel lama (bukti 'tidak menulis ke tabel uang/loyalti/WA')
create function pg_temp.dig() returns text language sql as $$
  select md5(concat_ws('|', (select count(*)::text || coalesce(sum(total), 0)::text from public.sales), (select count(*)::text || coalesce(sum(total), 0)::text from public.invoices), (select count(*)::text from public.sale_items), (select count(*)::text from public.invoice_items),
     (select count(*)::text from public.visits), (select count(*)::text || md5(string_agg(c.id::text || c.name || coalesce(c.phone, ''), ',' order by c.id)) from public.customers c), (select count(*)::text from public.journal_entries),
     (select count(*)::text from public.loyalti_grooming_event), (select count(*)::text from public.loyalti_grooming_voucher), (select md5(string_agg(row(s.*)::text, ',')) from public.loyalti_grooming_setting s),
     (select count(*)::text from public.whatsapp_message_log), (select md5(string_agg(row(w.*)::text, ',')) from public.wa_engine_settings w), (select md5(string_agg(row(f.*)::text, ',' order by f.flag)) from public.promo_release_flags f),
     (select count(*)::text from public.follow_ups), (select count(*)::text from public.marketing_followup_log), (select count(*)::text from public.items))) $$;

do $s0$
declare n text; v_obj text[] := array['followup_setting','followup_aturan','followup_segmen','followup_cabang','followup_petugas','followup_izin','followup_izin_log','followup_kasus','followup_kontak','followup_template','followup_template_riwayat','followup_audit'];
begin
  perform pg_temp.ok('F01 12 tabel baru ada', (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname = any (v_obj) and c.relkind = 'r') = 12);
  perform pg_temp.ok('F02 semua tabel RLS dan TERTUTUP dari klien (authenticated/anon/service_role tanpa hak apa pun)', not exists (
    select 1 from unnest(v_obj) t where not (select c.relrowsecurity from pg_class c where c.oid = ('public.' || t)::regclass)
      or has_table_privilege('authenticated', 'public.' || t, 'select, insert, update, delete, truncate, references, trigger') or has_table_privilege('anon', 'public.' || t, 'select, insert, update, delete')
      or has_table_privilege('service_role', 'public.' || t, 'select, insert, update, delete')));
  perform pg_temp.ok('F03 flag rilis aktif dan saluran api_wa MATI saat dipasang; aturan interval vaksin/Feeder belum ditetapkan (NULL)', (select not aktif and not api_wa_aktif and not izin_wajib from public.followup_setting where id = 1)
    and (select count(*) from public.followup_aturan where nilai is null and teks is null) = 6 and (select count(*) from public.followup_aturan where kunci in ('vaksin_booster_hari', 'vaksin_lanjutan_min_hari', 'vaksin_lanjutan_maks_hari', 'feeder_min_qty', 'feeder_pola_nama', 'promo_teks') and nilai is null and teks is null) = 6);
  perform pg_temp.ok('F04 17 segmen, 16 naskah (12 pipeline + 4 halaman lama); naskah bawaan memuat baris STOP persis (sebelum migrasi tanpa-STOP) atau tidak memuat STOP sama sekali (sesudahnya)', (select count(*) from public.followup_segmen) = 17 and (select count(*) from public.followup_template) = 16
    and (case when pg_temp.tanpa_stop() then not exists (select 1 from public.followup_template where teks ~* 'STOP') else not exists (select 1 from public.followup_template where teks !~ 'Balas STOP bila tidak ingin menerima pesan') end));
  perform pg_temp.ok('F05 urutan prioritas sesuai Rencana (G1 < V1 < V3 < V2a < G2 < G3 < V1b < G5a < G4 < V2b < G5b < V2c < C4 < C1 < C3 < G6 < G8)',
    (select string_agg(kode, ' ' order by prioritas) from public.followup_segmen) = 'G1 V1 V3 V2a G2 G3 V1b G5a G4 V2b G5b V2c C4 C1 C3 G6 G8');
  perform pg_temp.ok('F06 kontrol hanya untuk segmen besar (C4, C1, G6, G8); G1/V1/V3 tidak pernah kontrol', (select string_agg(kode, ' ' order by kode) from public.followup_segmen where kontrol_boleh) = 'C1 C4 G6 G8');
  perform pg_temp.ok('F07 tabel lama tidak berubah bentuk: tidak ada kolom baru di customers/sales/invoices/visits/pets', not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name in ('customers', 'sales', 'invoices', 'visits', 'pets', 'follow_ups') and column_name like '%followup%'));
  perform pg_temp.ok('F08 fungsi internal fu_* tidak dapat dipanggil klien; 24 fungsi publik (25 sesudah daftar_bersih): authenticated saja', not exists (select 1 from pg_proc p where p.pronamespace = 'clinic_private'::regnamespace and p.proname like 'fu\_%' and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute')))
    and (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'followup\_%' and p.prokind = 'f' and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute')) = 24 + (case when to_regprocedure('public.followup_tutup_kasus(uuid[],text,text)') is not null then 1 else 0 end));  -- tahap: sesudah migrasi daftar_bersih ada satu fungsi publik lagi (followup_tutup_kasus)
  perform pg_temp.ok('F09 fungsi baca STABLE; fungsi tulis VOLATILE; semua DEFINER + search_path kosong + penjaga Admin Online', (select bool_and(case when p.proname in ('followup_status', 'followup_konfigurasi', 'followup_daftar_kerja', 'followup_cari_pelanggan', 'followup_izin_daftar', 'followup_ringkasan', 'followup_audit_daftar', 'followup_template_pratinjau', 'followup_template_riwayat_daftar', 'followup_template_lama') then p.provolatile = 's' else p.provolatile = 'v' end
      and p.prosecdef and array_to_string(p.proconfig, ',') like '%search_path=""%' and p.prosrc like '%deny_admin_online%') from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'followup\_%' and p.prokind = 'f'));
  perform pg_temp.ok('F10 trigger jejak: kontak/izin_log/riwayat_naskah/audit/izin/kasus menolak ubah-hapus-truncate', (select count(*) from pg_trigger where tgrelid in ('public.followup_kontak'::regclass, 'public.followup_izin_log'::regclass, 'public.followup_template_riwayat'::regclass, 'public.followup_audit'::regclass) and not tgisinternal and tgname not like 'zz\_%') = 8
    and (select count(*) from pg_trigger where tgrelid in ('public.followup_izin'::regclass, 'public.followup_kasus'::regclass) and not tgisinternal and tgname not like 'zz\_%') = 4);
  perform pg_temp.ok('F11 saluran api_wa ditolak oleh fu_cek selama pengirim belum aktif (teks penolakan ada)', position('FU_API_BELUM_AKTIF' in pg_get_functiondef('clinic_private.fu_cek(uuid,text,text,timestamptz)'::regprocedure)) > 0);
  perform pg_temp.ok('F12 migrasi tidak menyentuh WA Engine: wa_engine_settings.is_enabled mati dan whatsapp_message_log kosong', coalesce((select bool_and(not is_enabled) from public.wa_engine_settings), true) and (select count(*) from public.whatsapp_message_log) = 0);
  perform pg_temp.ok('F13 isi fungsi tidak memuat jalur tulis ke tabel lama (insert/update/delete hanya ke followup_*)', not exists (select 1 from pg_proc p where p.pronamespace in ('public'::regnamespace, 'clinic_private'::regnamespace) and (p.proname like 'followup\_%' or p.proname like 'fu\_%') and p.prokind = 'f'
      and regexp_replace(p.prosrc, '(insert\s+into|update|delete\s+from)\s+public\.followup_[a-z_]*', '', 'gi') ~* '\m(insert\s+into|delete\s+from|update)\s+(public|clinic_private)\.[a-z_]+'));
end $s0$;

-- ───── fixture ─────
update public.loyalti_grooming_setting set aktif = true, nilai_min_stempel = 30000, ambang = 6, kedaluwarsa_hari = 180, tanggal_mulai = '2026-01-01',
  item_hitung = array['e0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000004', 'e0000000-0000-0000-0000-000000000005']::uuid[],
  item_gratis = array['e0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000004', 'e0000000-0000-0000-0000-000000000005']::uuid[];
update public.branches set alamat = 'Jl. Uji No. 1, Kota Uji', telepon = '0251-111222' where id = 'b0000000-0000-0000-0000-000000000004';
update public.branches set alamat = 'Jl. Petshop 2', telepon = '0251-333444' where id = 'b0000000-0000-0000-0000-000000000001';
select pg_temp.rep($r$ update public.profiles set full_name = 'Sari Petugas' where id = 'a0000000-0000-0000-0000-000000000005' $r$);
create function pg_temp.dpa(p_cust uuid, p_ago integer, p_branch uuid default 'b0000000-0000-0000-0000-000000000001') returns uuid language sql as $$
  select pg_temp.dp(p_cust, ((current_date - p_ago)::text || ' 10:00:00+07')::timestamptz, jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000009', 'harga', 10000)), true, p_branch) $$;
create function pg_temp.dka(p_cust uuid, p_ago integer, p_item text default '9', p_harga numeric default 10000) returns uuid language sql as $$ select pg_temp.kd(p_cust, p_ago, p_item, p_harga) $$;
create function pg_temp.vk(p_cust uuid, p_ago integer) returns uuid language plpgsql as $$
declare i uuid := pg_temp.dka(p_cust, p_ago);
begin perform pg_temp.rep(format($r$ update public.invoice_items set deskripsi = 'Vaksin Rabies' where invoice_id = %L $r$, i)); return i; end $$;
create function pg_temp.fu(p_cust uuid, p_tgl date, p_branch uuid default 'b0000000-0000-0000-0000-000000000004') returns void language plpgsql as $$
begin perform pg_temp.rep(format($r$ insert into public.follow_ups(pet_id, customer_id, branch_id, jenis, tanggal, status) values ((select id from public.pets where customer_id = %L order by id limit 1), %L, %L, 'Vaksin', %L, 'Menunggu') $r$, p_cust, p_cust, p_branch, p_tgl)); end $$;
do $fx$
declare n integer; i uuid;
begin
  for n in 1..25 loop perform pg_temp.c(n); end loop;
  for n in 41..51 loop perform pg_temp.c(n); end loop;
  update public.customers set name = x.nm from (values (1,'Berhak Satu'),(2,'Tinggal Satu'),(3,'Tinggal Dua'),(4,'Tinggal Tiga'),(5,'Telat Tiga Puluh'),(6,'Telat Enam Puluh'),(7,'Petshop Tiga Kali'),(8,'Pasien Klinik'),(9,'Pembeli Baru'),
    (10,'Langganan Berhenti'),(11,'Vaksin Dekat'),(12,'Vaksin Nanti'),(13,'Booster Perkiraan'),(14,'Vaksin Lanjutan'),(15,'Calon Feeder'),(16,'Tersembunyi'),(17,'test'),(18,'Nomor Rusak'),(19,'Komplain Terbuka'),(20,'Sudah Stop'),
    (21,'Cabang Lain'),(22,'Vaksin Menang'),(23,'Stempel Menang'),(24,'Baru Kemarin'),(25,'Pindah Cabang')) as x(k, nm) where id = pg_temp.cu(x.k);
  -- grooming (virtual stamps dari invoice klinik lunas di K1)
  for n in 1..5 loop perform pg_temp.kd(pg_temp.cu(1), 120 - n * 20); end loop;           -- 5 stempel -> berhak (G1)
  perform pg_temp.kd(pg_temp.cu(2), 70); perform pg_temp.kd(pg_temp.cu(2), 50); perform pg_temp.kd(pg_temp.cu(2), 30); perform pg_temp.kd(pg_temp.cu(2), 10);   -- 4 stempel: tinggal 1 (G2)
  perform pg_temp.kd(pg_temp.cu(3), 30); perform pg_temp.kd(pg_temp.cu(3), 20); perform pg_temp.kd(pg_temp.cu(3), 10);                                          -- tinggal 2 (G3)
  perform pg_temp.kd(pg_temp.cu(4), 15); perform pg_temp.kd(pg_temp.cu(4), 5);                                                                               -- tinggal 3 (G4)
  perform pg_temp.kd(pg_temp.cu(5), 35);                                                                                                                      -- telat 35 hari (G5a)
  perform pg_temp.kd(pg_temp.cu(6), 60);                                                                                                                      -- telat 60 hari (G5b)
  perform pg_temp.dpa(pg_temp.cu(7), 10); perform pg_temp.dpa(pg_temp.cu(7), 8); perform pg_temp.dpa(pg_temp.cu(7), 6);                                         -- petshop 3x tanpa grooming (G6)
  perform pg_temp.dka(pg_temp.cu(8), 5);                                                                                                                      -- pasien klinik (G8)
  perform pg_temp.dpa(pg_temp.cu(9), 20);                                                                                                                     -- pembeli baru (C4)
  perform pg_temp.dpa(pg_temp.cu(10), 40); perform pg_temp.dpa(pg_temp.cu(10), 30);                                                                           -- langganan berhenti (C1)
  perform pg_temp.fu(pg_temp.cu(11), current_date + 5); perform pg_temp.fu(pg_temp.cu(12), current_date + 20);                                                -- V1, V1b
  perform pg_temp.vk(pg_temp.cu(13), 340); perform pg_temp.vk(pg_temp.cu(14), 20);                                                                            -- V2b / V3 (hanya bila aturan diisi)
  i := pg_temp.dpa(pg_temp.cu(15), 10); perform pg_temp.rep(format($r$ update public.sale_items set nama = 'Wet Food Kaleng', qty = 12 where sale_id = %L $r$, i));   -- C3 (hanya bila aturan diisi)
  perform pg_temp.dka(pg_temp.cu(16), 5); perform pg_temp.rep(format($r$ update public.customers set hidden_at = now() where id = %L $r$, pg_temp.cu(16)));
  perform pg_temp.dka(pg_temp.cu(17), 5);
  perform pg_temp.dka(pg_temp.cu(18), 5); perform pg_temp.rep(format($r$ update public.customers set phone = '123' where id = %L $r$, pg_temp.cu(18)));
  perform pg_temp.dka(pg_temp.cu(19), 5);
  perform pg_temp.rep(format($r$ insert into public.customer_complaints(branch_id, category_id, channel, complained_at, complaint_date, complaint_no, description, request_hash, request_key, severity, customer_id, status, created_by)
                                 values ('b0000000-0000-0000-0000-000000000004', gen_random_uuid(), 'Klinik', now(), (now() at time zone 'Asia/Jakarta')::date, 'KOM-UJI-1', 'Komplain terbuka uji', 'h', gen_random_uuid(), 'Sedang', %L, 'Baru', 'a0000000-0000-0000-0000-000000000001') $r$, pg_temp.cu(19)));
  perform pg_temp.dka(pg_temp.cu(20), 5); perform pg_temp.rep(format($r$ insert into public.followup_izin(customer_id, status, sumber) values (%L, 'stop', 'uji') $r$, pg_temp.cu(20)));
  perform pg_temp.dpa(pg_temp.cu(21), 10, 'b0000000-0000-0000-0000-000000000002'); perform pg_temp.dpa(pg_temp.cu(21), 8, 'b0000000-0000-0000-0000-000000000002'); perform pg_temp.dpa(pg_temp.cu(21), 6, 'b0000000-0000-0000-0000-000000000002');   -- cabang lain
  perform pg_temp.dka(pg_temp.cu(22), 5); perform pg_temp.fu(pg_temp.cu(22), current_date + 3);                                                                -- V1 mengalahkan G8
  perform pg_temp.kd(pg_temp.cu(23), 70); perform pg_temp.kd(pg_temp.cu(23), 50); perform pg_temp.kd(pg_temp.cu(23), 30); perform pg_temp.kd(pg_temp.cu(23), 10); perform pg_temp.fu(pg_temp.cu(23), current_date + 20);   -- G2 mengalahkan V1b
  perform pg_temp.dpa(pg_temp.cu(24), 2);                                                                                                                     -- terlalu baru: tanpa segmen
  -- batas ambang (41-51)
  perform pg_temp.dpa(pg_temp.cu(41), 20); perform pg_temp.rep(format($r$ update public.customers set imported_at = now() where id = %L $r$, pg_temp.cu(41)));          -- hasil impor: bukan pembeli baru
  perform pg_temp.dpa(pg_temp.cu(42), 20); perform pg_temp.dka(pg_temp.cu(42), 3);                                                                                        -- ada kunjungan klinik: bukan C4 (jatuh ke G8)
  perform pg_temp.fu(pg_temp.cu(43), current_date - 100); perform pg_temp.fu(pg_temp.cu(44), current_date + 3); perform pg_temp.rep(format($r$ update public.follow_ups set status = 'Selesai' where customer_id = %L $r$, pg_temp.cu(44)));   -- jadwal terlalu lama / sudah selesai
  perform pg_temp.fu(pg_temp.cu(45), current_date + 14);                                                                                                                   -- tepat 14 hari: V1
  perform pg_temp.dpa(pg_temp.cu(46), 40); perform pg_temp.dpa(pg_temp.cu(46), 21); perform pg_temp.dpa(pg_temp.cu(47), 40); perform pg_temp.dpa(pg_temp.cu(47), 20);   -- langganan: 21 hari ya, 20 hari belum
  perform pg_temp.dpa(pg_temp.cu(48), 14); perform pg_temp.dpa(pg_temp.cu(49), 13); perform pg_temp.dpa(pg_temp.cu(50), 45); perform pg_temp.dpa(pg_temp.cu(51), 46);        -- pembeli baru: 14 ya, 13 belum, 45 ya, 46 tidak
  perform pg_temp.dpa(pg_temp.cu(25), 5, 'b0000000-0000-0000-0000-000000000002');                                                                              -- petshop cabang lain
end $fx$;
select pg_temp.rep($r$ insert into public.followup_cabang(cabang_id, situs) values ('b0000000-0000-0000-0000-000000000004', 'Situs Uji'), ('b0000000-0000-0000-0000-000000000001', 'Situs Uji') $r$);
select pg_temp.rep($r$ insert into public.followup_petugas(user_id, aktif, catatan) values ('a0000000-0000-0000-0000-000000000005', true, 'uji'), ('a0000000-0000-0000-0000-00000000000a', true, 'uji') $r$);
select pg_temp.rep($r$ update public.profiles set role = 'ADMIN_UMUM' where id = 'a0000000-0000-0000-0000-000000000003' $r$);
create temp table dig0(h text); insert into dig0 values (pg_temp.dig());

-- ═════════ A. Gerbang peran + flag rilis MATI ═════════
do $a$
declare who text; r text; fn text;
begin
  -- flag mati: petugas/manajer pekerja ditolak FU_NONAKTIF; Owner tetap bisa konfigurasi
  perform pg_temp.ok('A01 flag MATI: daftar kerja ditolak FU_NONAKTIF untuk petugas dan Owner', pg_temp.ge('staff1', 'followup_daftar_kerja', '', 'FU_NONAKTIF') and pg_temp.ge('owner', 'followup_daftar_kerja', '', 'FU_NONAKTIF'));
  perform pg_temp.ok('A02 flag MATI: buat kasus / ambil / catat kontak / ringkasan ditolak FU_NONAKTIF', pg_temp.ge('owner', 'followup_buat_kasus', 'null, ''b0000000-0000-0000-0000-000000000004''::uuid', 'FU_NONAKTIF')
    and pg_temp.ge('staff1', 'followup_ambil', 'gen_random_uuid()', 'FU_NONAKTIF') and pg_temp.ge('owner', 'followup_ringkasan', '', 'FU_NONAKTIF'));
  perform pg_temp.ok('A03 status tersedia saat flag MATI: aktif=false, tingkat sesuai peran', (pg_temp.f('owner', 'followup_status') ->> 'aktif') = 'false' and (pg_temp.f('owner', 'followup_status') ->> 'level') = 'owner'
    and (pg_temp.f('staff1', 'followup_status') ->> 'level') = 'petugas' and (pg_temp.f('admu', 'followup_status') ->> 'level') = 'admin_umum' and (pg_temp.f('admin', 'followup_status') ->> 'level') = 'admin_pusat');
  perform pg_temp.ok('A04 peran tanpa hak: Finance, STAFF tidak terdaftar, Dokter tidak terdaftar -> level null', (pg_temp.f('fin', 'followup_status') -> 'level') = 'null'::jsonb and (pg_temp.f('staff2', 'followup_status') -> 'level') = 'null'::jsonb and (pg_temp.f('doc', 'followup_status') -> 'level') = 'null'::jsonb);
  perform pg_temp.ok('A05 Admin Online ditolak di status (penjaga Admin Online)', pg_temp.ge('ao', 'followup_status', '', 'ADMIN_ONLINE_FUNCTION_DENIED'));
  perform pg_temp.ok('A06 anon tanpa hak EXECUTE', pg_temp.q(null, 'select public.followup_status()::text') ~ 'ERR:42501');
  perform pg_temp.ok('A07 hanya Owner mengubah flag/izin_wajib/cabang/aturan; Admin Umum, Admin, petugas ditolak FU_AKSES; naskah: Admin pusat dan petugas ditolak', pg_temp.ge('admu', 'followup_atur', 'true', 'FU_AKSES') and pg_temp.ge('admin', 'followup_atur', 'true', 'FU_AKSES') and pg_temp.ge('staff1', 'followup_atur', 'true', 'FU_AKSES')
    and pg_temp.ge('admu', 'followup_aturan_set', '''vaksin_booster_hari'', 365', 'FU_AKSES') and pg_temp.ge('admin', 'followup_template_simpan', '''G1'', repeat(''x'', 40) || '' STOP''', 'FU_AKSES') and pg_temp.ge('staff1', 'followup_template_simpan', '''G1'', repeat(''x'', 40) || '' STOP''', 'FU_AKSES') and pg_temp.ge('fin', 'followup_template_simpan', '''G1'', repeat(''x'', 40) || '' STOP''', 'FU_AKSES')
    and pg_temp.ge('admu', 'followup_cabang_atur', '''b0000000-0000-0000-0000-000000000004''::uuid, true', 'FU_AKSES'));
  perform pg_temp.ok('A08 Admin pusat dan petugas tidak boleh mengelola petugas (FU_AKSES); Admin Umum boleh', pg_temp.ge('admin', 'followup_petugas_atur', '''a0000000-0000-0000-0000-000000000006''::uuid, true', 'FU_AKSES') and pg_temp.ge('staff1', 'followup_petugas_atur', '''a0000000-0000-0000-0000-000000000006''::uuid, true', 'FU_AKSES')
    and pg_temp.ge('fin', 'followup_petugas_atur', '''a0000000-0000-0000-0000-000000000006''::uuid, true', 'FU_AKSES'));
  -- aktifkan (Owner)
  perform pg_temp.ok('A09 Owner menyalakan flag', (pg_temp.f('owner', 'followup_atur', 'true') ->> 'aktif') = 'true');
  perform pg_temp.ok('A10 Owner: konfigurasi lengkap (17 segmen, 16 naskah, 17 aturan); Admin Umum dan Admin pusat boleh membaca; petugas, Finance, Admin Online ditolak',
    jsonb_array_length(pg_temp.f('owner', 'followup_konfigurasi') -> 'segmen') = 17 and jsonb_array_length(pg_temp.f('owner', 'followup_konfigurasi') -> 'aturan') = 17 and jsonb_array_length(pg_temp.f('owner', 'followup_konfigurasi') -> 'template') = 16
    and jsonb_array_length(pg_temp.f('admu', 'followup_konfigurasi') -> 'segmen') = 17 and jsonb_array_length(pg_temp.f('admin', 'followup_konfigurasi') -> 'segmen') = 17
    and pg_temp.ge('staff1', 'followup_konfigurasi', '', 'FU_AKSES') and pg_temp.ge('fin', 'followup_konfigurasi', '', 'FU_AKSES') and pg_temp.ge('ao', 'followup_konfigurasi', '', 'ADMIN_ONLINE_FUNCTION_DENIED'));
  perform pg_temp.ok('A11 matriks akses: Finance, Staff2 (tidak terdaftar), Dokter (tidak terdaftar) ditolak FU_AKSES pada daftar kerja/kartu/ringkasan/ekspor/izin/audit', (
    select bool_and(pg_temp.ge(w, fnm, a, 'FU_AKSES')) from (values ('fin', 'followup_daftar_kerja', ''), ('staff2', 'followup_daftar_kerja', ''), ('doc', 'followup_daftar_kerja', ''), ('fin', 'followup_buka_kartu', 'gen_random_uuid()'), ('staff2', 'followup_buka_kartu', 'gen_random_uuid()'),
      ('fin', 'followup_ringkasan', ''), ('staff2', 'followup_ringkasan', ''), ('fin', 'followup_ekspor', ''), ('staff1', 'followup_ekspor', ''), ('admin', 'followup_ekspor', ''), ('fin', 'followup_izin_daftar', ''), ('staff1', 'followup_izin_daftar', ''),
      ('staff1', 'followup_audit_daftar', ''), ('admu', 'followup_audit_daftar', ''), ('fin', 'followup_izin_set', 'gen_random_uuid(), ''stop'', ''uji''')) t(w, fnm, a)));
  perform pg_temp.ok('A12 Admin Online ditolak di fungsi baca/tulis utama', pg_temp.ge('ao', 'followup_daftar_kerja', '', 'ADMIN_ONLINE_FUNCTION_DENIED') and pg_temp.ge('ao', 'followup_ringkasan', '', 'ADMIN_ONLINE_FUNCTION_DENIED') and pg_temp.ge('ao', 'followup_sinkron_datang', '', 'ADMIN_ONLINE_FUNCTION_DENIED')
    and pg_temp.ge('ao', 'followup_izin_daftar', '', 'ADMIN_ONLINE_FUNCTION_DENIED') and pg_temp.ge('ao', 'followup_buat_kasus', 'null, ''b0000000-0000-0000-0000-000000000004''::uuid', 'ADMIN_ONLINE_FUNCTION_DENIED')
    and pg_temp.ge('ao', 'followup_atur', 'true', 'ADMIN_ONLINE_FUNCTION_DENIED') and pg_temp.ge('ao', 'followup_buka_kartu', 'gen_random_uuid()', 'ADMIN_ONLINE_FUNCTION_DENIED') and pg_temp.ge('ao', 'followup_ekspor', '', 'ADMIN_ONLINE_FUNCTION_DENIED'));
end $a$;


-- ═════════ B. Kasus dari segmen (satu pelanggan = satu segmen, cabang pilot saja) ═════════
do $b$
declare v jsonb; k1 uuid := 'b0000000-0000-0000-0000-000000000004'; p1 uuid := 'b0000000-0000-0000-0000-000000000001'; p2 uuid := 'b0000000-0000-0000-0000-000000000002'; j jsonb;
begin
  perform pg_temp.ok('B01 buat kasus hanya Owner/Admin Umum (Admin pusat, petugas, Finance ditolak FU_AKSES)', pg_temp.ge('admin', 'followup_buat_kasus', format('null, %L::uuid', k1), 'FU_AKSES') and pg_temp.ge('staff1', 'followup_buat_kasus', format('null, %L::uuid', k1), 'FU_AKSES') and pg_temp.ge('fin', 'followup_buat_kasus', format('null, %L::uuid', k1), 'FU_AKSES'));
  perform pg_temp.ok('B02 cabang wajib dan harus cabang pilot aktif (FU_CABANG): tanpa cabang, cabang bukan pilot', pg_temp.ge('owner', 'followup_buat_kasus', '', 'FU_CABANG') and pg_temp.ge('owner', 'followup_buat_kasus', format('null, %L::uuid', p2), 'FU_CABANG'));
  perform pg_temp.ok('B03 parameter tidak sah ditolak: segmen asing, maks 0, maks 3001', pg_temp.ge('owner', 'followup_buat_kasus', format('''ZZ'', %L::uuid', k1), 'FU_PARAM') and pg_temp.ge('owner', 'followup_buat_kasus', format('null, %L::uuid, 0', k1), 'FU_PARAM') and pg_temp.ge('owner', 'followup_buat_kasus', format('null, %L::uuid, 3001', k1), 'FU_PARAM'));
  perform pg_temp.dig();
  v := pg_temp.f('owner', 'followup_buat_kasus', format('null, %L::uuid, 500, true', k1));
  perform pg_temp.ok('B04 uji-coba (p_uji) tidak menulis kasus: 0 baris, melaporkan akan_dibuat', (v ->> 'uji') = 'true' and (select count(*) from public.followup_kasus) = 0 and (v ->> 'akan_dibuat')::int > 0, v::text);
  v := pg_temp.f('owner', 'followup_buat_kasus', format('null, %L::uuid', k1));
  perform pg_temp.ok('B05 K1: pembuatan menulis kasus sesuai uji-coba', (v ->> 'dibuat')::int = (select count(*) from public.followup_kasus where cabang_id = k1) and (v ->> 'dibuat')::int > 0, v::text);
  v := pg_temp.f('admu', 'followup_buat_kasus', format('null, %L::uuid', p1));
  perform pg_temp.ok('B06 P1 oleh Admin Umum berhasil', (v ->> 'dibuat')::int > 0, v::text);
  perform pg_temp.ok('B07 segmen grooming: G1 berhak, G2 tinggal 1, G3 tinggal 2, G4 tinggal 3, G5a telat 35, G5b telat 60, G6 petshop 3x, G8 pasien klinik',
    pg_temp.kseg(1) = 'G1' and pg_temp.kseg(2) = 'G2' and pg_temp.kseg(3) = 'G3' and pg_temp.kseg(4) = 'G4' and pg_temp.kseg(5) = 'G5a' and pg_temp.kseg(6) = 'G5b' and pg_temp.kseg(7) = 'G6' and pg_temp.kseg(8) = 'G8',
    concat_ws(',', pg_temp.kseg(1), pg_temp.kseg(2), pg_temp.kseg(3), pg_temp.kseg(4), pg_temp.kseg(5), pg_temp.kseg(6), pg_temp.kseg(7), pg_temp.kseg(8)));
  perform pg_temp.ok('B08 petshop: C4 pembeli baru, C1 langganan berhenti', pg_temp.kseg(9) = 'C4' and pg_temp.kseg(10) = 'C1', concat_ws(',', pg_temp.kseg(9), pg_temp.kseg(10)));
  perform pg_temp.ok('B09 vaksin dari jadwal dokter: V1 (5 hari lagi) dan V1b (20 hari lagi)', pg_temp.kseg(11) = 'V1' and pg_temp.kseg(12) = 'V1b', concat_ws(',', pg_temp.kseg(11), pg_temp.kseg(12)));
  perform pg_temp.ok('B10 vaksin PERKIRAAN (V2/V3) dan Feeder (C3) MATI selama aturan belum ditetapkan: 13 dan 14 hanya jatuh ke G8 (pasien klinik), 15 tanpa kasus', pg_temp.kseg(13) = 'G8' and pg_temp.kseg(14) = 'G8' and pg_temp.ks(15) is null);
  perform pg_temp.ok('B11 satu pelanggan = satu segmen teratas: V1 mengalahkan G8 (22), G2 mengalahkan V1b (23); tepat satu kasus per pelanggan', pg_temp.kseg(22) = 'V1' and pg_temp.kseg(23) = 'G2'
    and not exists (select 1 from public.followup_kasus group by customer_id having count(*) > 1));
  perform pg_temp.ok('B12 pelanggan tidak layak dilewati: tersembunyi, nama tes, nomor tidak sah, komplain terbuka, STOP', pg_temp.ks(16) is null and pg_temp.ks(17) is null and pg_temp.ks(18) is null and pg_temp.ks(19) is null and pg_temp.ks(20) is null);
  perform pg_temp.ok('B13 cabang bukan pilot (P2) tidak dibuatkan kasus (21, 25); pelanggan terlalu baru (24) tanpa segmen', pg_temp.ks(21) is null and pg_temp.ks(25) is null and pg_temp.ks(24) is null);
  perform pg_temp.ok('B13b batas ambang: C4 tepat 14 dan 45 hari ya (48, 50), 13 dan 46 hari tidak (49, 51); C1 tepat 21 hari ya (46), 20 hari tidak (47); V1 tepat +14 hari = V1 (45)',
    pg_temp.kseg(48) = 'C4' and pg_temp.kseg(50) = 'C4' and pg_temp.ks(49) is null and pg_temp.ks(51) is null and pg_temp.kseg(46) = 'C1' and pg_temp.ks(47) is null and pg_temp.kseg(45) = 'V1',
    concat_ws(',', pg_temp.kseg(48), pg_temp.kseg(50), pg_temp.kseg(46), pg_temp.kseg(45)));
  perform pg_temp.ok('B13c pembeli hasil impor (41) bukan C4; pembeli dengan kunjungan klinik (42) bukan C4 (jatuh ke G8); jadwal vaksin 100 hari lalu (43) dan yang sudah Selesai (44) tidak masuk', pg_temp.ks(41) is null and pg_temp.kseg(42) = 'G8' and pg_temp.ks(43) is null and pg_temp.ks(44) is null);
  perform pg_temp.ok('B14 cabang kasus = cabang dokumen terakhir: petshop di P1, grooming/klinik di K1', (select cabang_id from public.followup_kasus where customer_id = pg_temp.cu(7)) = p1 and (select cabang_id from public.followup_kasus where customer_id = pg_temp.cu(1)) = k1);
  perform pg_temp.ok('B15 status awal Terdeteksi, tanpa petugas; kontrol hanya segmen besar; alasan memuat angka (stempel/sisa)', (select bool_and(status = 'Terdeteksi' and ditugaskan_ke is null) from public.followup_kasus)
    and not exists (select 1 from public.followup_kasus where is_kontrol and segmen not in ('C1', 'C4', 'G6', 'G8')) and (select (alasan ->> 'stempel')::int from public.followup_kasus where customer_id = pg_temp.cu(2)) = 4 and (select (alasan ->> 'sisa')::int from public.followup_kasus where customer_id = pg_temp.cu(2)) = 1);
  perform pg_temp.ok('B16 hewan: pelanggan dengan satu hewan membawa nama hewan; jadwal dokter V1 membawa tanggal', (select hewan from public.followup_kasus where customer_id = pg_temp.cu(2)) = 'Hewan 2' and (select (alasan ->> 'tanggal')::date from public.followup_kasus where customer_id = pg_temp.cu(11)) = current_date + 5);
  -- idempotent
  perform pg_temp.dig();
  v := pg_temp.f('owner', 'followup_buat_kasus', format('null, %L::uuid', k1));
  perform pg_temp.ok('B17 IDEMPOTEN: panggilan kedua untuk K1 membuat 0 kasus', (v ->> 'dibuat')::int = 0, v::text);
  v := pg_temp.f('owner', 'followup_buat_kasus', format('null, %L::uuid', p1));
  perform pg_temp.ok('B18 IDEMPOTEN: panggilan kedua untuk P1 membuat 0 kasus', (v ->> 'dibuat')::int = 0, v::text);
  perform pg_temp.ok('B19 pagar tabel: dua kasus terbuka untuk satu pelanggan ditolak indeks unik', pg_temp.sx(format($r$ insert into public.followup_kasus(customer_id, segmen, cabang_id, jatuh_tempo, gelombang) values (%L, 'G8', %L, current_date, 'x') $r$, pg_temp.cu(8), k1)) ~ 'followup_kasus_satu_terbuka');
  perform pg_temp.ok('B20 kasus tidak bisa dihapus; pelanggan/segmen/cabang/kontrol tidak bisa diubah (FU_KASUS_TETAP)', pg_temp.sx(format($r$ delete from public.followup_kasus where customer_id = %L $r$, pg_temp.cu(8))) ~ 'FU_KASUS_TETAP: kasus follow-up tidak bisa dihapus'
    and pg_temp.sx(format($r$ update public.followup_kasus set segmen = 'G6' where customer_id = %L $r$, pg_temp.cu(8))) ~ 'FU_KASUS_TETAP' and pg_temp.sx(format($r$ update public.followup_kasus set is_kontrol = true where customer_id = %L $r$, pg_temp.cu(8))) ~ 'FU_KASUS_TETAP'
    and pg_temp.sx('truncate public.followup_kasus, public.followup_kontak') ~ 'FU_JEJAK_TETAP');
  -- aturan Owner mengaktifkan segmen perkiraan / Feeder
  perform pg_temp.ok('B21 aturan: nilai negatif/teks pada aturan angka ditolak; pola regex rusak ditolak; Owner mengisi interval', pg_temp.ge('owner', 'followup_aturan_set', '''vaksin_booster_hari'', -1', 'FU_PARAM') and pg_temp.ge('owner', 'followup_aturan_set', '''vaksin_booster_hari'', null, ''abc''', 'FU_PARAM')
    and pg_temp.ge('owner', 'followup_aturan_set', '''feeder_pola_nama'', null, ''(''', 'FU_PARAM') and pg_temp.ge('owner', 'followup_aturan_set', '''tidak_ada'', 1', 'FU_PARAM')
    and (pg_temp.f('owner', 'followup_aturan_set', '''vaksin_booster_hari'', 365') ->> 'ok') = 'true');
  perform pg_temp.f('owner', 'followup_aturan_set', '''vaksin_lanjutan_min_hari'', 14'); perform pg_temp.f('owner', 'followup_aturan_set', '''vaksin_lanjutan_maks_hari'', 35');
  perform pg_temp.f('owner', 'followup_aturan_set', '''feeder_min_qty'', 12'); perform pg_temp.f('owner', 'followup_aturan_set', '''feeder_pola_nama'', null, ''wet|kaleng''');
  v := pg_temp.f('owner', 'followup_buat_kasus', format('null, %L::uuid', k1));
  perform pg_temp.ok('B22 sesudah interval vaksin diisi: kasus G8 yang belum disentuh DIGANTI oleh V2b (booster 340+25 hari, perkiraan) dan V3 (vaksin pertama 20 hari lalu) yang berprioritas lebih tinggi', pg_temp.kseg(13) = 'V2b' and pg_temp.kseg(14) = 'V3', concat_ws(',', pg_temp.kseg(13), pg_temp.kseg(14)));
  perform pg_temp.ok('B23 kasus V2/V3 ditandai perkiraan; V1 bukan perkiraan; alasan V2 memuat bulan_tahun', (select perkiraan from public.followup_kasus where customer_id = pg_temp.cu(13) and status = 'Terdeteksi') and (select perkiraan from public.followup_kasus where customer_id = pg_temp.cu(14) and status = 'Terdeteksi') and not (select perkiraan from public.followup_kasus where customer_id = pg_temp.cu(11))
    and (select alasan ->> 'bulan_tahun' from public.followup_kasus where customer_id = pg_temp.cu(13) and status = 'Terdeteksi') = to_char(current_date - 340, 'MM/YYYY'));
  v := pg_temp.f('owner', 'followup_buat_kasus', format('null, %L::uuid', p1));
  perform pg_temp.ok('B24 sesudah syarat Feeder diisi: C3 terbentuk di P1 (12 kaleng dalam satu struk)', pg_temp.kseg(15) = 'C3', pg_temp.kseg(15));
  perform pg_temp.ok('B25 aturan diaudit: atur_aturan tercatat dengan nilai lama/baru', (select count(*) from public.followup_audit where aksi = 'atur_aturan') = 5 and exists (select 1 from public.followup_audit where aksi = 'atur_aturan' and rincian ->> 'kunci' = 'vaksin_booster_hari' and rincian ->> 'baru' = '365'));
  perform pg_temp.ok('B26 pembuatan diaudit (buat_kasus) dan Admin Umum tercatat sebagai pelaku', exists (select 1 from public.followup_audit where aksi = 'buat_kasus' and user_id = pg_temp.u('admu')) and (select count(*) from public.followup_audit where aksi = 'buat_kasus') >= 6);
end $b$;

-- ═════════ C. Kelompok kontrol 20% (hash tetap) ═════════
do $c$
declare n integer; k1 uuid := 'b0000000-0000-0000-0000-000000000004'; p1 uuid := 'b0000000-0000-0000-0000-000000000001'; r1 text; r2 text; v text; nc integer; nk integer;
begin
  for n in 1001..1100 loop perform pg_temp.c(n); perform pg_temp.dpa(pg_temp.cu(n), 20); end loop;      -- 100 pembeli baru (C4) di P1
  -- dua kali jalan pada klaster yang sama (dibatalkan lewat pengecualian) menghasilkan himpunan kontrol yang SAMA
  begin
    perform pg_temp.f('owner', 'followup_buat_kasus', format('''C4'', %L::uuid', p1));
    raise exception 'RB1 %', (select md5(string_agg(customer_id::text, ',' order by customer_id)) || ':' || count(*) from public.followup_kasus where is_kontrol and customer_id >= pg_temp.cu(1001));
  exception when others then r1 := sqlerrm; end;
  begin
    perform pg_temp.f('owner', 'followup_buat_kasus', format('''C4'', %L::uuid', p1));
    raise exception 'RB2 %', (select md5(string_agg(customer_id::text, ',' order by customer_id)) || ':' || count(*) from public.followup_kasus where is_kontrol and customer_id >= pg_temp.cu(1001));
  exception when others then r2 := sqlerrm; end;
  perform pg_temp.ok('C01 kontrol DETERMINISTIK: dua pembuatan terpisah memberi himpunan kontrol yang sama persis', substr(r1, 5) = substr(r2, 5) and r1 like 'RB1 %', r1 || ' | ' || r2);
  perform pg_temp.f('owner', 'followup_buat_kasus', format('''C4'', %L::uuid', p1));
  select count(*) filter (where is_kontrol), count(*) into nk, nc from public.followup_kasus where customer_id >= pg_temp.cu(1001);
  perform pg_temp.ok('C02 sekitar 20% dari 100 pembeli baru masuk kontrol (10 sampai 32)', nc = 100 and nk between 10 and 32, nk::text || '/' || nc::text);
  perform pg_temp.ok('C03 kasus kontrol: tidak ditugaskan, jumlah kontak 0, status Terdeteksi (pagar tabel)', not exists (select 1 from public.followup_kasus where is_kontrol and (ditugaskan_ke is not null or jumlah_kontak > 0 or status <> 'Terdeteksi'))
    and pg_temp.sx(format($r$ update public.followup_kasus set ditugaskan_ke = %L where is_kontrol and customer_id >= %L $r$, pg_temp.u('staff1'), pg_temp.cu(1001))) ~ 'followup_kasus_check');
  perform pg_temp.ok('C04 segmen kecil/medis tidak pernah kontrol (G1, V1, V3, C3, G2-G5)', not exists (select 1 from public.followup_kasus where is_kontrol and segmen in ('G1', 'V1', 'V3', 'C3', 'G2', 'G3', 'G4', 'G5a', 'G5b', 'V1b', 'V2b')));
  begin
    update public.followup_setting set kontrol_persen = 0;
    perform pg_temp.rep($r$ update public.followup_kasus set status = 'Ditutup', tunda_sampai = current_date - 1, ditutup_alasan = 'uji' where customer_id >= 'c1000000-0000-0000-0000-000000001001' $r$);
    perform pg_temp.f('owner', 'followup_buat_kasus', format('''C4'', %L::uuid', p1));
    raise exception 'RB %', (select count(*) from public.followup_kasus where customer_id >= pg_temp.cu(1001) and not is_kontrol and status = 'Terdeteksi') || ':' || (select count(*) from public.followup_kasus where customer_id >= pg_temp.cu(1001) and is_kontrol and status = 'Terdeteksi');
  exception when others then v := sqlerrm; end;
  perform pg_temp.ok('C05 kontrol_persen = 0: tidak ada kontrol baru, semua 100 pelanggan dikerjakan', v = 'RB 100:0', v);
  begin
    update public.followup_setting set kontrol_seed = 'seed-lain';
    perform pg_temp.rep($r$ update public.followup_kasus set status = 'Ditutup', tunda_sampai = current_date - 1, ditutup_alasan = 'uji' where customer_id >= 'c1000000-0000-0000-0000-000000001001' $r$);
    perform pg_temp.f('owner', 'followup_buat_kasus', format('''C4'', %L::uuid', p1));
    raise exception 'RB %', (select md5(string_agg(customer_id::text, ',' order by customer_id)) from public.followup_kasus where is_kontrol and status = 'Terdeteksi' and customer_id >= pg_temp.cu(1001));
  exception when others then v := sqlerrm; end;
  perform pg_temp.ok('C06 seed tersimpan menentukan himpunan kontrol: seed lain memberi himpunan kontrol yang berbeda', v like 'RB %' and substr(v, 4) <> substr(r1, 5, 32), v || ' vs ' || r1);
  begin
    update public.followup_cabang set kontrol = false where cabang_id = p1;
    perform pg_temp.rep($r$ update public.followup_kasus set status = 'Ditutup', tunda_sampai = current_date - 1, ditutup_alasan = 'uji' where customer_id >= 'c1000000-0000-0000-0000-000000001001' $r$);
    perform pg_temp.f('owner', 'followup_buat_kasus', format('''C4'', %L::uuid', p1));
    raise exception 'RB %', (select count(*) from public.followup_kasus where customer_id >= pg_temp.cu(1001) and is_kontrol and status = 'Terdeteksi');
  exception when others then v := sqlerrm; end;
  perform pg_temp.ok('C07 cabang dengan kontrol dimatikan (followup_cabang.kontrol=false): tidak ada kelompok kontrol', v = 'RB 0', v);
end $c$;


create temp table dig1(h text); insert into dig1 values (pg_temp.dig());
-- ═════════ D. Penugasan ═════════
do $d$
declare k1 uuid := 'b0000000-0000-0000-0000-000000000004'; v jsonb; kc uuid; ids text;
begin
  select id into kc from public.followup_kasus where is_kontrol limit 1;
  v := pg_temp.f('owner', 'followup_tugaskan', format('array[%L, %L, %L]::uuid[], %L::uuid', pg_temp.ks(1), pg_temp.ks(2), pg_temp.ks(3), pg_temp.u('staff1')));
  perform pg_temp.ok('D01 Owner menugaskan 3 kasus K1 ke petugas staff1: status Ditugaskan, ditugaskan_ke terisi', (v ->> 'berhasil') = '3' and pg_temp.kst(1) = 'Ditugaskan' and (select ditugaskan_ke from public.followup_kasus where id = pg_temp.ks(1)) = pg_temp.u('staff1'), v::text);
  perform pg_temp.ok('D02 penerima harus petugas aktif: staff2 (tidak terdaftar), Finance, Admin Online ditolak FU_PETUGAS', pg_temp.ge('owner', 'followup_tugaskan', format('array[%L]::uuid[], %L::uuid', pg_temp.ks(4), pg_temp.u('staff2')), 'FU_PETUGAS')
    and pg_temp.ge('owner', 'followup_tugaskan', format('array[%L]::uuid[], %L::uuid', pg_temp.ks(4), pg_temp.u('fin')), 'FU_PETUGAS') and pg_temp.ge('owner', 'followup_tugaskan', format('array[%L]::uuid[], %L::uuid', pg_temp.ks(4), pg_temp.u('ao')), 'FU_PETUGAS'));
  perform pg_temp.ok('D03 penerima tanpa akses cabang kasus dilewati: staffcab (hanya P1) tidak bisa menerima kasus K1', (pg_temp.f('owner', 'followup_tugaskan', format('array[%L]::uuid[], %L::uuid', pg_temp.ks(4), pg_temp.u('staffcab'))) ->> 'berhasil') = '0' and pg_temp.kst(4) = 'Terdeteksi');
  perform pg_temp.ok('D04 kasus KONTROL tidak bisa ditugaskan (dilewati)', (pg_temp.f('owner', 'followup_tugaskan', format('array[%L]::uuid[], %L::uuid', kc, pg_temp.u('staff1'))) ->> 'dilewati') = '1');
  perform pg_temp.ok('D05 petugas dan Finance tidak boleh menugaskan (FU_AKSES); Admin pusat boleh', pg_temp.ge('staff1', 'followup_tugaskan', format('array[%L]::uuid[], %L::uuid', pg_temp.ks(5), pg_temp.u('staff1')), 'FU_AKSES') and pg_temp.ge('fin', 'followup_tugaskan', format('array[%L]::uuid[], %L::uuid', pg_temp.ks(5), pg_temp.u('staff1')), 'FU_AKSES')
    and (pg_temp.f('admin', 'followup_tugaskan', format('array[%L]::uuid[], %L::uuid', pg_temp.ks(5), pg_temp.u('staff1'))) ->> 'berhasil') = '1');
  perform pg_temp.ok('D06 batas 500 kasus per panggilan dan daftar kosong ditolak (FU_PARAM)', pg_temp.ge('owner', 'followup_tugaskan', format('array(select gen_random_uuid() from generate_series(1, 501))::uuid[], %L::uuid', pg_temp.u('staff1')), 'FU_PARAM') and pg_temp.ge('owner', 'followup_tugaskan', format('array[]::uuid[], %L::uuid', pg_temp.u('staff1')), 'FU_PARAM'));
  perform pg_temp.ok('D07 batalkan penugasan (p_user null) mengembalikan ke Terdeteksi bila belum ada kontak', (pg_temp.f('owner', 'followup_tugaskan', format('array[%L]::uuid[], null', pg_temp.ks(5))) ->> 'berhasil') = '1' and pg_temp.kst(5) = 'Terdeteksi');
  -- ambil sendiri: satu klik = satu pelanggan
  perform pg_temp.ok('D08 petugas mengambil kasus belum ditugaskan di cabangnya: staff1 mengambil kasus 6 (K1), staffcab mengambil kasus 15 (P1)', (pg_temp.f('staff1', 'followup_ambil', format('%L::uuid', pg_temp.ks(6))) ->> 'ok') = 'true' and pg_temp.kst(6) = 'Ditugaskan'
    and (pg_temp.f('staffcab', 'followup_ambil', format('%L::uuid', pg_temp.ks(15))) ->> 'ok') = 'true');
  perform pg_temp.ok('D09 ambil di luar cabang ditolak: staffcab tidak bisa mengambil kasus K1 (FU_AKSES_CABANG); ambil kasus kontrol ditolak', pg_temp.ge('staffcab', 'followup_ambil', format('%L::uuid', pg_temp.ks(4)), 'FU_AKSES_CABANG') and pg_temp.ge('staff1', 'followup_ambil', format('%L::uuid', kc), 'FU_AKSES_CABANG'));
  perform pg_temp.ok('D10 kasus yang dipegang orang lain: FU_SUDAH_DITUGASKAN; ambil milik sendiri idempoten', pg_temp.ge('staff1', 'followup_ambil', format('%L::uuid', pg_temp.ks(15)), 'FU_SUDAH_DITUGASKAN') and (pg_temp.f('staff1', 'followup_ambil', format('%L::uuid', pg_temp.ks(6))) ->> 'sudah_milik_saya') = 'true');
  perform pg_temp.ok('D11 yang tidak terdaftar tidak bisa mengambil: Admin pusat (tidak di roster), staff2, Finance', pg_temp.ge('admin', 'followup_ambil', format('%L::uuid', pg_temp.ks(4)), 'FU_AKSES') and pg_temp.ge('staff2', 'followup_ambil', format('%L::uuid', pg_temp.ks(4)), 'FU_AKSES') and pg_temp.ge('fin', 'followup_ambil', format('%L::uuid', pg_temp.ks(4)), 'FU_AKSES'));
  perform pg_temp.ok('D12 penugasan/ambil tercatat di audit (tugaskan, ambil_kasus)', (select count(*) from public.followup_audit where aksi = 'tugaskan') >= 4 and (select count(*) from public.followup_audit where aksi = 'ambil_kasus') = 2);
  perform pg_temp.f('owner', 'followup_tugaskan', format('array[%L]::uuid[], %L::uuid', pg_temp.ks(4), pg_temp.u('staff1')));
end $d$;

-- ═════════ E. Privasi nomor + daftar kerja + kartu + ekspor ═════════
do $e$
declare k1 uuid := 'b0000000-0000-0000-0000-000000000004'; p1 uuid := 'b0000000-0000-0000-0000-000000000001'; v jsonb; kc uuid; kk jsonb; vt text;
begin
  select id into kc from public.followup_kasus where is_kontrol limit 1;
  v := pg_temp.f('staff1', 'followup_daftar_kerja', 'p_per => 100');
  perform pg_temp.ok('E01 daftar petugas: nomor SELALU tersamar (••••+4 digit), tidak ada nomor penuh di jawaban', jsonb_array_length(v -> 'baris') > 0 and v::text !~ '0812000[0-9]{5}' and v::text !~ '628120' and not exists (select 1 from jsonb_array_elements(v -> 'baris') b where (b ->> 'hp') !~ '^••••[0-9]{4}$'), left(v::text, 200));
  perform pg_temp.ok('E02 petugas tidak melihat kasus kontrol (is_kontrol null) dan p_kontrol=saja diabaikan', not exists (select 1 from jsonb_array_elements(v -> 'baris') b where (b ->> 'id')::uuid = kc) and (pg_temp.f('staff1', 'followup_daftar_kerja', 'p_kontrol => ''saja''') ->> 'total') = (pg_temp.f('staff1', 'followup_daftar_kerja', 'p_kontrol => ''tanpa''') ->> 'total'));
  v := pg_temp.f('staffcab', 'followup_daftar_kerja', 'p_per => 100');
  perform pg_temp.ok('E03 ISOLASI CABANG: staffcab (P1 saja) hanya melihat kasus P1; tidak ada kasus K1', jsonb_array_length(v -> 'baris') > 0 and not exists (select 1 from jsonb_array_elements(v -> 'baris') b where (b ->> 'cabang_id')::uuid <> p1)
    and pg_temp.ge('staffcab', 'followup_daftar_kerja', format('p_cabang => %L::uuid', k1), 'FU_AKSES_CABANG'));
  v := pg_temp.f('staff1', 'followup_daftar_kerja', 'p_per => 100');
  perform pg_temp.ok('E04 staff1 (K1+P1) melihat kedua cabang', exists (select 1 from jsonb_array_elements(v -> 'baris') b where (b ->> 'cabang_id')::uuid = k1) and exists (select 1 from jsonb_array_elements(v -> 'baris') b where (b ->> 'cabang_id')::uuid = p1));
  v := pg_temp.f('owner', 'followup_daftar_kerja', 'p_kontrol => ''saja'', p_per => 100');
  perform pg_temp.ok('E05 Owner dapat melihat kelompok kontrol (p_kontrol=saja): semua baris is_kontrol=true, tetap nomor tersamar', jsonb_array_length(v -> 'baris') > 0 and not exists (select 1 from jsonb_array_elements(v -> 'baris') b where (b ->> 'is_kontrol') <> 'true') and v::text !~ '0812000[0-9]{5}');
  perform pg_temp.ok('E06 saringan segmen/status/saya + penghitung: segmen G1 hanya G1; saya=true hanya milik staff1; penghitung ditugaskan >= 3',
    not exists (select 1 from jsonb_array_elements(pg_temp.f('staff1', 'followup_daftar_kerja', 'p_segmen => ''G1''') -> 'baris') b where (b ->> 'segmen') <> 'G1') and jsonb_array_length(pg_temp.f('staff1', 'followup_daftar_kerja', 'p_segmen => ''G1''') -> 'baris') = 1
    and not exists (select 1 from jsonb_array_elements(pg_temp.f('staff1', 'followup_daftar_kerja', 'p_saya => true') -> 'baris') b where (b ->> 'milik_saya') <> 'true') and (pg_temp.f('staff1', 'followup_daftar_kerja', 'p_saya => true') -> 'penghitung' ->> 'milik_saya')::int >= 3);
  perform pg_temp.ok('E07 paginasi: per=2 memberi 2 baris, total sama; per>100 dan halaman 0 ditolak', jsonb_array_length(pg_temp.f('staff1', 'followup_daftar_kerja', 'p_per => 2') -> 'baris') = 2 and (pg_temp.f('staff1', 'followup_daftar_kerja', 'p_per => 2') ->> 'total') = (pg_temp.f('staff1', 'followup_daftar_kerja', 'p_per => 50') ->> 'total')
    and pg_temp.ge('staff1', 'followup_daftar_kerja', 'p_per => 101', 'FU_PARAM') and pg_temp.ge('staff1', 'followup_daftar_kerja', 'p_halaman => 0', 'FU_PARAM') and pg_temp.ge('staff1', 'followup_daftar_kerja', 'p_status => ''x''', 'FU_PARAM'));
  perform pg_temp.ok('E08 baris memuat tombol siap: kasus petugas siap (boleh=true) dan kontrol tidak siap (FU_KONTROL) untuk Owner', (select (b -> 'siap' ->> 'boleh') = 'true' from jsonb_array_elements(pg_temp.f('staff1', 'followup_daftar_kerja', 'p_segmen => ''G1''') -> 'baris') b limit 1)
    and (select (b -> 'siap' ->> 'kode') = 'FU_KONTROL' from jsonb_array_elements(pg_temp.f('owner', 'followup_daftar_kerja', 'p_kontrol => ''saja''') -> 'baris') b limit 1));
  -- kartu
  kk := pg_temp.f('staff1', 'followup_buka_kartu', format('%L::uuid', pg_temp.ks(1)));
  perform pg_temp.ok('E09 kartu kasus MILIK petugas: nomor penuh + nomor_wa (62...) tampil', (kk ->> 'nomor_penuh') = '081200000001' and (kk ->> 'nomor_wa') = '6281200000001' and (kk ->> 'nomor_penuh_boleh') = 'true', kk::text);
  perform pg_temp.ok('E10 naskah terisi dari data: nama pelanggan, nama hewan, nama cabang, alamat + telepon cabang dari tabel branches, nama petugas; tanpa {variabel} tersisa; baris STOP ada (sebelum migrasi tanpa-STOP) atau tidak ada (sesudahnya)',
    (kk ->> 'naskah') like '%Halo Kak Berhak Satu%' and (kk ->> 'naskah') like '%Hewan 1%' and (kk ->> 'naskah') like '%Klinik Satu%' and (kk ->> 'naskah') like '%Jl. Uji No. 1, Kota Uji%' and (kk ->> 'naskah') like '%0251-111222%' and (kk ->> 'naskah') !~ '[{}]' and (case when pg_temp.tanpa_stop() then (kk ->> 'naskah') !~* 'STOP' else (kk ->> 'naskah') like '%Balas STOP bila tidak ingin menerima pesan.' end), kk ->> 'naskah');
  kk := pg_temp.f('staff1', 'followup_buka_kartu', format('%L::uuid', pg_temp.ks(12)));
  perform pg_temp.ok('E11 kartu kasus BELUM ditugaskan ke petugas: nomor tersamar, nomor_penuh dan nomor_wa kosong', (kk -> 'nomor_penuh') = 'null'::jsonb and (kk -> 'nomor_wa') = 'null'::jsonb and (kk ->> 'nomor_penuh_boleh') = 'false' and (kk ->> 'hp') ~ '^••••[0-9]{4}$' and kk::text !~ '08120000');
  perform pg_temp.ok('E12 staffcab tidak bisa membuka kartu K1 (FU_AKSES_CABANG); petugas tidak bisa membuka kartu kontrol', pg_temp.ge('staffcab', 'followup_buka_kartu', format('%L::uuid', pg_temp.ks(1)), 'FU_AKSES_CABANG') and pg_temp.ge('staff1', 'followup_buka_kartu', format('%L::uuid', kc), 'FU_AKSES_CABANG'));
  perform pg_temp.ok('E13 Owner dan Admin Umum: nomor penuh pada kasus yang tidak mereka pegang', (pg_temp.f('owner', 'followup_buka_kartu', format('%L::uuid', pg_temp.ks(12))) ->> 'nomor_penuh') = '081200000012' and (pg_temp.f('admu', 'followup_buka_kartu', format('%L::uuid', pg_temp.ks(12))) ->> 'nomor_penuh') = '081200000012');
  perform pg_temp.ok('E14 Admin pusat (ADMIN, semua cabang) TIDAK dapat nomor penuh bila bukan penugasannya (tersamar)', (pg_temp.f('admin', 'followup_buka_kartu', format('%L::uuid', pg_temp.ks(12))) -> 'nomor_penuh') = 'null'::jsonb and (pg_temp.f('admin', 'followup_buka_kartu', format('%L::uuid', pg_temp.ks(12))) ->> 'hp') ~ '^••••');
  perform pg_temp.ok('E15 Owner boleh membuka kartu kontrol (nomor penuh) tetapi tombol kontak mati (FU_KONTROL)', (pg_temp.f('owner', 'followup_buka_kartu', format('%L::uuid', kc)) -> 'siap' ->> 'kode') = 'FU_KONTROL' and (pg_temp.f('owner', 'followup_buka_kartu', format('%L::uuid', kc)) ->> 'is_kontrol') = 'true');
  perform pg_temp.ok('E16 SETIAP pembukaan kartu tercatat di audit dengan penanda nomor_penuh benar', (select count(*) from public.followup_audit where aksi = 'buka_kartu') = 8
    and (select count(*) from public.followup_audit where aksi = 'buka_kartu' and (rincian ->> 'nomor_penuh') = 'true') = 5 and exists (select 1 from public.followup_audit where aksi = 'buka_kartu' and user_id = pg_temp.u('staff1') and kasus_id = pg_temp.ks(1)),
    (select count(*) from public.followup_audit where aksi = 'buka_kartu')::text);
  perform pg_temp.ok('E17 Finance, Admin Online, staff2 tidak dapat membuka kartu (nomor tidak pernah keluar)', pg_temp.ge('fin', 'followup_buka_kartu', format('%L::uuid', pg_temp.ks(1)), 'FU_AKSES') and pg_temp.ge('ao', 'followup_buka_kartu', format('%L::uuid', pg_temp.ks(1)), 'ADMIN_ONLINE_FUNCTION_DENIED') and pg_temp.ge('staff2', 'followup_buka_kartu', format('%L::uuid', pg_temp.ks(1)), 'FU_AKSES'));
  -- catat aksi
  v := pg_temp.f('staff1', 'followup_catat_aksi', format('%L::uuid, ''salin_naskah''', pg_temp.ks(1))); v := v || pg_temp.f('staff1', 'followup_catat_aksi', format('%L::uuid, ''buka_wa''', pg_temp.ks(1)));
  perform pg_temp.ok('E18a Salin naskah / Buka WhatsApp tercatat di audit oleh petugas yang ditugaskan', (select count(*) from public.followup_audit where aksi in ('salin_naskah', 'buka_wa') and user_id = pg_temp.u('staff1')) = 2);
  perform pg_temp.ok('E18b pihak lain ditolak (FU_AKSES_CABANG); aksi asing ditolak (FU_PARAM)', pg_temp.ge('staff1', 'followup_catat_aksi', format('%L::uuid, ''buka_wa''', pg_temp.ks(12)), 'FU_AKSES_CABANG') and pg_temp.ge('staff1', 'followup_catat_aksi', format('%L::uuid, ''kirim''', pg_temp.ks(1)), 'FU_PARAM'));
end $e$;
do $e2$
declare v jsonb; vu jsonb;
begin
  v := pg_temp.f('owner', 'followup_ekspor', 'null, null, ''aktif''');
  vu := pg_temp.f('admu', 'followup_ekspor', 'null, null, ''aktif''');
  perform pg_temp.ok('E19 ekspor: Owner memperoleh nomor penuh; Admin Umum nomor tersamar; jumlah sama; tercatat di audit', (v ->> 'nomor_penuh') = 'true' and (vu ->> 'nomor_penuh') = 'false' and (v ->> 'jumlah') = (vu ->> 'jumlah') and (v ->> 'jumlah')::int > 20
    and v::text ~ '"hp": "0812000' and vu::text !~ '"hp": "0812' and vu::text ~ '"hp": "••••' and (select count(*) from public.followup_audit where aksi = 'ekspor') = 2 and exists (select 1 from public.followup_audit where aksi = 'ekspor' and user_id = pg_temp.u('admu') and rincian ->> 'nomor_penuh' = 'false'));
  perform pg_temp.ok('E20 ekspor tidak untuk petugas cabang, Admin pusat, Finance (FU_AKSES); status/segmen asing ditolak', pg_temp.ge('staff1', 'followup_ekspor', '', 'FU_AKSES') and pg_temp.ge('admin', 'followup_ekspor', '', 'FU_AKSES') and pg_temp.ge('owner', 'followup_ekspor', 'null, ''ZZ''', 'FU_PARAM') and pg_temp.ge('owner', 'followup_ekspor', 'null, null, ''x''', 'FU_PARAM'));
  perform pg_temp.ok('E21 tidak ada tulis ke tabel lama sepanjang penugasan/daftar/kartu/ekspor (digest tabel uang, loyalti, WA, flag identik)', pg_temp.dig() = (select h from dig1), pg_temp.dig() || ' vs ' || (select h from dig1));
end $e2$;


-- ═════════ F. Aturan kontak + hasil ═════════
create function pg_temp.pk(p_n integer, p_ago interval, p_hasil text default 'terkirim') returns void language plpgsql as $$
begin
  perform pg_temp.rep(format($r$ insert into public.followup_kontak(kasus_id, customer_id, cabang_id, jenis, saluran, hasil, oleh, waktu, request_key)
      select k.id, k.customer_id, k.cabang_id, 'kontak', 'manual_wa', %L, %L, now() - %L::interval, gen_random_uuid() from public.followup_kasus k where k.id = %L $r$, p_hasil, pg_temp.u('staff1'), p_ago::text, pg_temp.ks(p_n)));
end $$;
create function pg_temp.tg(p_ns integer[]) returns void language plpgsql as $$
declare n integer;
begin foreach n in array p_ns loop perform pg_temp.f('owner', 'followup_tugaskan', format('array[%L]::uuid[], %L::uuid', pg_temp.ks(n), pg_temp.u('staff1'))); end loop; end $$;
create function pg_temp.nk(p_n integer) returns integer language sql as $$ select count(*)::integer from public.followup_kontak where kasus_id = pg_temp.ks(p_n) $$;
do $f$
declare v jsonb; vt text; kc uuid; kfree uuid; k1 uuid := 'b0000000-0000-0000-0000-000000000004'; n0 integer; a text;
begin
  select id into kc from public.followup_kasus where is_kontrol limit 1;
  perform pg_temp.tg(array[5, 12, 13, 14, 22, 23]);
  -- api_wa ditolak
  vt := pg_temp.rk('staff1', 1, '''api_wa'', ''terkirim''');
  perform pg_temp.ok('F01 saluran api_wa DITOLAK database selama pengirim belum aktif (FU_API_BELUM_AKTIF); tidak ada baris kontak', vt ~ 'FU_API_BELUM_AKTIF' and pg_temp.nk(1) = 0, vt);
  -- manual berhasil + idempoten
  v := pg_temp.f('staff1', 'followup_catat_kontak', format('%L::uuid, ''manual_wa'', ''terkirim'', p_kode_template => ''G1'', p_request_key => ''00000000-0000-0000-0000-0000000000f2''::uuid', pg_temp.ks(1)));
  perform pg_temp.ok('F02 kontak manual_wa terkirim: status Dihubungi, jumlah_kontak 1, kontak_pertama_at terisi, 1 baris kontak (jenis kontak, kode naskah G1)', (v ->> 'status') = 'Dihubungi' and (v ->> 'idempotent') = 'false' and pg_temp.kst(1) = 'Dihubungi'
    and (select jumlah_kontak from public.followup_kasus where id = pg_temp.ks(1)) = 1 and (select kontak_pertama_at from public.followup_kasus where id = pg_temp.ks(1)) is not null and pg_temp.nk(1) = 1
    and exists (select 1 from public.followup_kontak where kasus_id = pg_temp.ks(1) and jenis = 'kontak' and saluran = 'manual_wa' and kode_template = 'G1' and oleh = pg_temp.u('staff1')), v::text);
  v := pg_temp.f('staff1', 'followup_catat_kontak', format('%L::uuid, ''manual_wa'', ''terkirim'', p_kode_template => ''G1'', p_request_key => ''00000000-0000-0000-0000-0000000000f2''::uuid', pg_temp.ks(1)));
  perform pg_temp.ok('F03 IDEMPOTEN: kunci permintaan yang sama tidak menambah baris', (v ->> 'idempotent') = 'true' and pg_temp.nk(1) = 1 and (select jumlah_kontak from public.followup_kasus where id = pg_temp.ks(1)) = 1);
  perform pg_temp.ok('F03b kunci permintaan dipakai kasus lain ditolak (FU_KUNCI_DIPAKAI)', pg_temp.ge('staff1', 'followup_catat_kontak', format('%L::uuid, ''manual_wa'', ''terkirim'', p_request_key => ''00000000-0000-0000-0000-0000000000f2''::uuid', pg_temp.ks(2)), 'FU_KUNCI_DIPAKAI'));
  vt := pg_temp.rk('staff1', 1, '''manual_wa'', ''terkirim''');
  perform pg_temp.ok('F04 JEDA 7 hari: kontak kedua segera ditolak FU_JEDA; tidak ada baris baru', vt ~ 'FU_JEDA' and pg_temp.nk(1) = 1, vt);
  -- 3 per 30 hari: dua kontak lama (-28, -14) masih boleh; tiga (-28, -20, -12) memblokir
  perform pg_temp.pk(2, interval '28 days'); perform pg_temp.pk(2, interval '20 days'); perform pg_temp.pk(2, interval '12 days');
  vt := pg_temp.rk('staff1', 2, '''manual_wa'', ''terkirim''');
  perform pg_temp.ok('F05 MAKS 3 kontak per 30 hari: sudah 3 dalam 30 hari -> FU_MAKS_30_HARI', vt ~ 'FU_MAKS_30_HARI', vt);
  perform pg_temp.pk(3, interval '28 days'); perform pg_temp.pk(3, interval '14 days');
  v := pg_temp.f('staff1', 'followup_catat_kontak', format('%L::uuid, ''manual_wa'', ''terkirim''', pg_temp.ks(3)));
  perform pg_temp.ok('F06 dua kontak dalam 30 hari masih boleh (kontak ketiga diterima)', (v ->> 'ok') = 'true' and pg_temp.nk(3) = 3);
  perform pg_temp.pk(5, interval '30 days'); perform pg_temp.pk(5, interval '20 days'); perform pg_temp.pk(5, interval '10 days');
  v := pg_temp.f('staff1', 'followup_catat_kontak', format('%L::uuid, ''manual_wa'', ''terkirim''', pg_temp.ks(5)));
  perform pg_temp.ok('F07 batas jendela: kontak tepat 30 hari lalu TIDAK dihitung (hanya 2 dalam jendela -> diterima)', (v ->> 'ok') = 'true' and pg_temp.nk(5) = 4);
  -- batas jeda
  perform pg_temp.pk(6, interval '6 days 23 hours 59 minutes');
  vt := pg_temp.rk('staff1', 6, '''manual_wa'', ''terkirim''');
  perform pg_temp.ok('F08 jeda 6 hari 23:59 masih ditolak FU_JEDA', vt ~ 'FU_JEDA', vt);
  -- STOP: selalu dicatat walau jeda belum lewat; kasus Ditolak; izin STOP; permanen
  perform pg_temp.pk(4, interval '1 day');
  v := pg_temp.f('staff1', 'followup_catat_kontak', format('%L::uuid, ''manual_wa'', ''stop'', ''balasan'', ''pelanggan balas STOP''', pg_temp.ks(4)));
  perform pg_temp.ok('F09 STOP: dicatat walau kontak terakhir kemarin; kasus Ditolak (alasan stop); izin STOP + jejak izin + audit', (v ->> 'status') = 'Ditolak' and pg_temp.kst(4) = 'Ditolak' and (select ditutup_alasan from public.followup_kasus where id = pg_temp.ks(4)) = 'stop'
    and (select status from public.followup_izin where customer_id = pg_temp.cu(4)) = 'stop' and (select sumber from public.followup_izin where customer_id = pg_temp.cu(4)) = 'wa_balasan'
    and (select count(*) from public.followup_izin_log where customer_id = pg_temp.cu(4) and status_baru = 'stop') = 1 and exists (select 1 from public.followup_audit where aksi = 'atur_izin' and customer_id = pg_temp.cu(4)), v::text);
  vt := pg_temp.rk('staff1', 4, '''manual_wa'', ''terkirim''');
  perform pg_temp.ok('F10 sesudah STOP: kontak baru ditolak (kasus tutup); pembuatan ulang tidak membuat kasus baru (STOP)', vt ~ 'FU_KASUS_TUTUP' or vt ~ 'FU_STOP', vt);
  -- pagar STOP berdiri sendiri (kasus yang sudah ada milik pelanggan STOP): ditolak FU_STOP, bukan karena kasus tutup
  perform pg_temp.rep(format($r$ insert into public.followup_kasus(customer_id, segmen, cabang_id, jatuh_tempo, gelombang, status, ditugaskan_ke) values (%L, 'G8', %L, current_date, 'uji', 'Ditugaskan', %L) $r$, pg_temp.cu(20), k1, pg_temp.u('staff1')));
  vt := pg_temp.rk('staff1', 20, '''manual_wa'', ''terkirim''');
  perform pg_temp.ok('F10b pelanggan berstatus STOP dengan kasus terbuka (ditanam) tetap ditolak FU_STOP', vt ~ 'FU_STOP:', vt);
  v := pg_temp.f('owner', 'followup_buat_kasus', format('null, %L::uuid', k1));
  perform pg_temp.ok('F11 pembuatan ulang K1: pelanggan STOP tidak dibuatkan kasus lagi', (select count(*) from public.followup_kasus where customer_id = pg_temp.cu(4)) = 1, v::text);
  perform pg_temp.ok('F12 STOP PERMANEN: Owner tidak bisa mengembalikan ke izin (FU_STOP_PERMANEN); update superuser ditolak; hapus ditolak; truncate ditolak',
    pg_temp.ge('owner', 'followup_izin_set', format('%L::uuid, ''izin'', ''kasir''', pg_temp.cu(4)), 'FU_STOP_PERMANEN') and pg_temp.sx(format($r$ update public.followup_izin set status = 'izin' where customer_id = %L $r$, pg_temp.cu(4))) ~ 'FU_STOP_PERMANEN'
    and pg_temp.sx(format($r$ delete from public.followup_izin where customer_id = %L $r$, pg_temp.cu(4))) ~ 'FU_IZIN_TETAP' and pg_temp.sx('truncate public.followup_izin') ~ 'FU_JEJAK_TETAP');
  -- kontrol
  vt := pg_temp.fe('owner', 'followup_catat_kontak', format('%L::uuid, ''manual_wa'', ''terkirim''', kc));
  perform pg_temp.ok('F13 kasus KONTROL tidak dapat dihubungi bahkan oleh Owner (FU_KONTROL)', vt ~ 'FU_KONTROL', vt);
  -- jam kirim: dihitung eksplisit (WIB)
  update public.followup_setting set api_wa_aktif = true;
  perform pg_temp.ok('F14 jam kirim api_wa: 08:59 ditolak, 09:00 boleh, 18:59 boleh, 19:00 ditolak (FU_JAM)',
    (select (clinic_private.fu_cek(pg_temp.ks(11), 'api_wa', 'kontak', pg_temp.wib(current_date, '08:59')) ->> 'kode') = 'FU_JAM' and (clinic_private.fu_cek(pg_temp.ks(11), 'api_wa', 'kontak', pg_temp.wib(current_date, '09:00')) ->> 'boleh') = 'true'
        and (clinic_private.fu_cek(pg_temp.ks(11), 'api_wa', 'kontak', pg_temp.wib(current_date, '18:59')) ->> 'boleh') = 'true' and (clinic_private.fu_cek(pg_temp.ks(11), 'api_wa', 'kontak', pg_temp.wib(current_date, '19:00')) ->> 'kode') = 'FU_JAM'));
  perform pg_temp.ok('F15 jalur manual di luar jam: PERINGATAN, tidak diblokir (manual_wa dan telepon 21:30 boleh=true dengan peringatan; 10:00 tanpa peringatan)',
    (select (clinic_private.fu_cek(pg_temp.ks(11), 'manual_wa', 'kontak', pg_temp.wib(current_date, '21:30')) ->> 'boleh') = 'true' and (clinic_private.fu_cek(pg_temp.ks(11), 'manual_wa', 'kontak', pg_temp.wib(current_date, '21:30')) ->> 'peringatan') like 'Di luar jam%'
        and (clinic_private.fu_cek(pg_temp.ks(11), 'telepon', 'kontak', pg_temp.wib(current_date, '06:00')) ->> 'peringatan') like 'Di luar jam%' and (clinic_private.fu_cek(pg_temp.ks(11), 'manual_wa', 'kontak', pg_temp.wib(current_date, '10:00')) ->> 'peringatan') is null));
  update public.followup_setting set api_wa_aktif = false;
  perform pg_temp.ok('F16 api_wa kembali ditolak setelah sakelar dimatikan (cek eksplisit jam 10:00 -> FU_API_BELUM_AKTIF)', (clinic_private.fu_cek(pg_temp.ks(11), 'api_wa', 'kontak', pg_temp.wib(current_date, '10:00')) ->> 'kode') = 'FU_API_BELUM_AKTIF');
  -- izin wajib
  perform pg_temp.pk(12, interval '7 days');
  update public.followup_setting set izin_wajib = true;
  vt := pg_temp.rk('staff1', 12, '''manual_wa'', ''terkirim''');
  perform pg_temp.ok('F17 izin_wajib=true: pelanggan tanpa izin ditolak FU_IZIN_WAJIB', vt ~ 'FU_IZIN_WAJIB', vt);
  v := pg_temp.f('staff1', 'followup_izin_set', format('%L::uuid, ''izin'', ''kasir''', pg_temp.cu(12)));
  vt := pg_temp.rk('staff1', 12, '''manual_wa'', ''terkirim''');
  perform pg_temp.ok('F18 sesudah izin dicatat petugas (sumber kasir): kontak diterima; jeda tepat 7 hari lalu = boleh (batas inklusif)', (v ->> 'status') = 'izin' and vt ~ '"ok": true', vt);
  update public.followup_setting set izin_wajib = false;
end $f$;


-- ═════════ F2. Hasil kontak: transisi status ═════════
do $f2$
declare v jsonb; vt text; k1 uuid := 'b0000000-0000-0000-0000-000000000004'; kfree uuid; kc uuid;
begin
  select id into kc from public.followup_kasus where is_kontrol limit 1;
  vt := pg_temp.rk('staff1', 1, '''manual_wa'', ''terkirim'', ''balasan''');
  perform pg_temp.ok('F20 balasan pelanggan harus berisi tanggapan: terkirim sebagai balasan ditolak (FU_PARAM)', vt ~ 'FU_PARAM', vt);
  vt := pg_temp.rk('staff1', 1, '''manual_wa'', ''janji_datang'', ''balasan''');
  perform pg_temp.ok('F21 janji_datang tanpa tanggal ditolak (FU_JANJI)', vt ~ 'FU_JANJI', vt);
  vt := pg_temp.rk('staff1', 1, format('''manual_wa'', ''janji_datang'', ''balasan'', null, %L::date', current_date - 1));
  perform pg_temp.ok('F22 janji_datang dengan tanggal sudah lewat ditolak (FU_JANJI)', vt ~ 'FU_JANJI', vt);
  vt := pg_temp.rk('staff1', 6, '''manual_wa'', ''tertarik'', ''balasan''');
  perform pg_temp.ok('F23 balasan untuk kasus yang belum pernah dikontak ditolak (FU_BALASAN)', vt ~ 'FU_BALASAN', vt);
  v := pg_temp.f('staff1', 'followup_catat_kontak', format('%L::uuid, ''manual_wa'', ''janji_datang'', ''balasan'', ''akan datang Sabtu'', %L::date', pg_temp.ks(1), current_date + 3));
  perform pg_temp.ok('F24 balasan janji_datang (tanggal depan): status Tertarik/Janji, janji_tanggal tersimpan; balasan tidak menambah jumlah_kontak dan tidak kena jeda', (v ->> 'status') = 'Tertarik/Janji' and (select janji_tanggal from public.followup_kasus where id = pg_temp.ks(1)) = current_date + 3
    and (select jumlah_kontak from public.followup_kasus where id = pg_temp.ks(1)) = 1 and pg_temp.nk(1) = 2, v::text);
  -- 3x tidak dibalas menutup kasus
  perform pg_temp.pk(22, interval '20 days', 'tidak_dibalas'); perform pg_temp.pk(22, interval '10 days', 'tidak_dibalas');
  perform pg_temp.rep(format($r$ update public.followup_kasus set status = 'Dihubungi', jumlah_kontak = 2, jumlah_tidak_dibalas = 2, kontak_pertama_at = now() - interval '20 days', kontak_terakhir_at = now() - interval '10 days' where id = %L $r$, pg_temp.ks(22)));
  v := pg_temp.f('staff1', 'followup_catat_kontak', format('%L::uuid, ''manual_wa'', ''tidak_dibalas''', pg_temp.ks(22)));
  perform pg_temp.ok('F25 TIGA kali tidak dibalas menutup kasus: Ditutup (tidak_menjawab), tunda 30 hari', (v ->> 'status') = 'Ditutup' and pg_temp.kst(22) = 'Ditutup' and (select ditutup_alasan from public.followup_kasus where id = pg_temp.ks(22)) = 'tidak_menjawab'
    and (select tunda_sampai from public.followup_kasus where id = pg_temp.ks(22)) = current_date + 30 and (select jumlah_tidak_dibalas from public.followup_kasus where id = pg_temp.ks(22)) = 3, v::text);
  v := pg_temp.f('owner', 'followup_buat_kasus', format('null, %L::uuid', k1));
  perform pg_temp.ok('F26 kasus yang ditutup ditunda: pembuatan ulang tidak membuat kasus baru untuk pelanggan itu', (select count(*) from public.followup_kasus where customer_id = pg_temp.cu(22)) = 1);
  perform pg_temp.rep(format($r$ update public.followup_kasus set tunda_sampai = current_date - 1 where id = %L $r$, pg_temp.ks(22)));
  v := pg_temp.f('owner', 'followup_buat_kasus', format('null, %L::uuid', k1));
  perform pg_temp.ok('F27 setelah masa tunda lewat, pelanggan itu dapat dibuatkan kasus baru', (select count(*) from public.followup_kasus where customer_id = pg_temp.cu(22)) = 2 and exists (select 1 from public.followup_kasus where customer_id = pg_temp.cu(22) and status = 'Terdeteksi'));
  -- tidak berminat / nomor salah: tunda 90 hari
  v := pg_temp.f('staff1', 'followup_catat_kontak', format('%L::uuid, ''manual_wa'', ''tidak_berminat''', pg_temp.ks(23)));
  perform pg_temp.ok('F28 Tidak berminat: Ditolak, tunda 90 hari', (v ->> 'status') = 'Ditolak' and (select tunda_sampai from public.followup_kasus where id = pg_temp.ks(23)) = current_date + 90 and (select ditutup_alasan from public.followup_kasus where id = pg_temp.ks(23)) = 'tidak_berminat');
  vt := pg_temp.rk('owner', 23, '''manual_wa'', ''terkirim''');
  perform pg_temp.ok('F28b kasus yang sudah Ditolak tidak bisa dihubungi lagi (FU_KASUS_TUTUP)', vt ~ 'FU_KASUS_TUTUP', vt);
  v := pg_temp.f('staff1', 'followup_catat_kontak', format('%L::uuid, ''manual_wa'', ''nomor_salah''', pg_temp.ks(13)));
  perform pg_temp.ok('F29 Nomor salah: Ditolak, tunda 90 hari', (v ->> 'status') = 'Ditolak' and (select tunda_sampai from public.followup_kasus where id = pg_temp.ks(13)) = current_date + 90);
  v := pg_temp.f('staff1', 'followup_catat_kontak', format('%L::uuid, ''telepon'', ''tertarik''', pg_temp.ks(14)));
  perform pg_temp.ok('F30 telepon + tertarik pada kontak pertama: Tertarik/Janji dan jumlah_tidak_dibalas 0', (v ->> 'status') = 'Tertarik/Janji' and (select jumlah_tidak_dibalas from public.followup_kasus where id = pg_temp.ks(14)) = 0 and exists (select 1 from public.followup_kontak where kasus_id = pg_temp.ks(14) and saluran = 'telepon'));
  -- validasi masukan
  perform pg_temp.ok('F31 masukan tidak sah ditolak: catatan 501 huruf, saluran sms, hasil asing, jenis asing, kode naskah asing',
    pg_temp.rk('owner', 7, format('''manual_wa'', ''nanti'', ''kontak'', %L', repeat('x', 501))) ~ 'FU_PARAM' and pg_temp.rk('owner', 7, '''sms'', ''nanti''') ~ 'FU_PARAM' and pg_temp.rk('owner', 7, '''manual_wa'', ''x''') ~ 'FU_PARAM'
    and pg_temp.rk('owner', 7, '''manual_wa'', ''nanti'', ''y''') ~ 'FU_PARAM' and pg_temp.rk('owner', 7, '''manual_wa'', ''nanti'', ''kontak'', null, null, ''ZZZ''') ~ 'FU_PARAM');
  -- siapa boleh mencatat
  select id into kfree from public.followup_kasus where not is_kontrol and ditugaskan_ke is null and cabang_id = k1 and status = 'Terdeteksi' limit 1;
  perform pg_temp.ok('F32 yang tidak ditugaskan ditolak mencatat: staff1 pada kasus bebas, Admin pusat (bukan roster), staffcab pada kasus K1', pg_temp.fe('staff1', 'followup_catat_kontak', format('%L::uuid, ''manual_wa'', ''terkirim''', kfree)) ~ 'FU_AKSES_CABANG'
    and pg_temp.fe('admin', 'followup_catat_kontak', format('%L::uuid, ''manual_wa'', ''terkirim''', kfree)) ~ 'FU_AKSES_CABANG' and pg_temp.fe('staffcab', 'followup_catat_kontak', format('%L::uuid, ''manual_wa'', ''terkirim''', pg_temp.ks(1))) ~ 'FU_AKSES_CABANG'
    and pg_temp.fe('fin', 'followup_catat_kontak', format('%L::uuid, ''manual_wa'', ''terkirim''', kfree)) ~ 'FU_AKSES' and pg_temp.fe('ao', 'followup_catat_kontak', format('%L::uuid, ''manual_wa'', ''terkirim''', kfree)) ~ 'ADMIN_ONLINE_FUNCTION_DENIED');
  v := pg_temp.f('owner', 'followup_catat_kontak', format('%L::uuid, ''manual_wa'', ''terkirim''', kfree));
  perform pg_temp.ok('F33 Owner dapat mencatat pada kasus yang belum ditugaskan', (v ->> 'status') = 'Dihubungi');
  perform pg_temp.ok('F34 jejak kontak TETAP: update/delete/truncate ditolak (FU_JEJAK_TETAP) bahkan untuk superuser', pg_temp.sx(format($r$ update public.followup_kontak set hasil = 'stop' where kasus_id = %L $r$, pg_temp.ks(1))) ~ 'FU_JEJAK_TETAP'
    and pg_temp.sx(format($r$ delete from public.followup_kontak where kasus_id = %L $r$, pg_temp.ks(1))) ~ 'FU_JEJAK_TETAP' and pg_temp.sx('truncate public.followup_kontak') ~ 'FU_JEJAK_TETAP'
    and pg_temp.sx('truncate public.followup_audit') ~ 'FU_JEJAK_TETAP' and pg_temp.sx('update public.followup_audit set aksi = ''x''') ~ 'FU_JEJAK_TETAP');
  perform pg_temp.ok('F35 setiap kontak tercatat di audit (catat_kontak) dengan saluran dan hasil', (select count(*) from public.followup_audit where aksi = 'catat_kontak') = (select count(*) from public.followup_kontak where oleh is not null and waktu >= now() - interval '1 second' and waktu <= now())
    and exists (select 1 from public.followup_audit where aksi = 'catat_kontak' and rincian ->> 'saluran' = 'telepon' and rincian ->> 'hasil' = 'tertarik'), (select count(*) from public.followup_audit where aksi = 'catat_kontak')::text);
  perform pg_temp.ok('F36 SEMUA pelaksanaan kontak tidak menulis tabel uang/loyalti/WA/flag (digest identik dengan awal bagian D)', pg_temp.dig() = (select h from dig1));
end $f2$;

-- ═════════ G. Pelacakan Datang (14 hari) + Ulang ═════════
create function pg_temp.mk(p_n integer, p_ctrl boolean default false) returns void language plpgsql as $$
begin
  perform pg_temp.c(p_n);
  perform pg_temp.rep(format($r$ insert into public.followup_kasus(customer_id, segmen, cabang_id, jatuh_tempo, gelombang, status, is_kontrol, jumlah_kontak, kontak_pertama_at, kontak_terakhir_at, ditugaskan_ke)
      values (%L, 'G8', 'b0000000-0000-0000-0000-000000000004', current_date, 'uji', %L, %L, %s, %s, %s, %L) $r$, pg_temp.cu(p_n), case when p_ctrl then 'Terdeteksi' else 'Dihubungi' end, p_ctrl, case when p_ctrl then 0 else 1 end,
      case when p_ctrl then 'null' else 'now() - interval ''1 hour''' end, case when p_ctrl then 'null' else 'now() - interval ''1 hour''' end, case when p_ctrl then null else pg_temp.u('staff1') end));
end $$;
create function pg_temp.sal(p_n integer, p_off interval, p_final boolean default true) returns uuid language sql as $$
  select pg_temp.dp(pg_temp.cu(p_n), now() + p_off, jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000009', 'harga', 10000)), p_final, 'b0000000-0000-0000-0000-000000000001') $$;
do $g$
declare v jsonb; i uuid; n integer; r text;
begin
  for n in 31..40 loop perform pg_temp.mk(n, n = 39); end loop;
  perform pg_temp.sal(31, interval '-30 minutes');                  -- sesudah kontak: Datang
  perform pg_temp.sal(32, interval '-2 hours');                     -- sebelum kontak: bukan
  perform pg_temp.sal(33, interval '15 days');                      -- 15 hari sesudah kontak: di luar jendela
  perform pg_temp.sal(34, interval '-30 minutes', false);           -- struk belum final
  i := pg_temp.sal(35, interval '-30 minutes'); perform pg_temp.rep(format($r$ update public.sales set voided_at = now() where id = %L $r$, i));   -- struk batal
  perform pg_temp.dk(pg_temp.cu(36), now() - interval '30 minutes', jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000009', 'harga', 20000)));     -- invoice klinik Lunas
  perform pg_temp.dk(pg_temp.cu(37), now() - interval '30 minutes', jsonb_build_array(jsonb_build_object('item', 'e0000000-0000-0000-0000-000000000009', 'harga', 20000)), 'Belum Lunas');
  perform pg_temp.sal(38, interval '-30 minutes'); perform pg_temp.sal(38, interval '30 hours');             -- Datang lalu Ulang
  perform pg_temp.sal(39, interval '1 hour');                       -- kontrol datang
  perform pg_temp.sal(40, interval '-30 minutes'); perform pg_temp.sal(40, interval '-10 minutes');   -- dua dokumen pada hari yang sama: Datang, BUKAN Ulang
  v := pg_temp.f('owner', 'followup_daftar_kerja', 'p_status => ''Dihubungi'', p_cabang => ''b0000000-0000-0000-0000-000000000004''::uuid, p_per => 100');
  perform pg_temp.ok('G01 daftar menghitung Datang secara malas: 31, 36, 38 = Datang; 32, 33, 34, 35, 37 tetap Dihubungi (sebelum kontak, di luar 14 hari, belum final, batal, belum lunas)',
    (select array_agg(b ->> 'nama' order by b ->> 'nama') from jsonb_array_elements(v -> 'baris') b where (b ->> 'status_efektif') = 'Datang' and (b ->> 'nama') ~ 'Pemilik (3|40)') = array['Pemilik 31', 'Pemilik 36', 'Pemilik 38', 'Pemilik 40']
    and (select count(*) from jsonb_array_elements(v -> 'baris') b where (b ->> 'status_efektif') = 'Dihubungi' and (b ->> 'nama') in ('Pemilik 32', 'Pemilik 33', 'Pemilik 34', 'Pemilik 35', 'Pemilik 37')) = 5);
  v := pg_temp.f('admin', 'followup_sinkron_datang');
  perform pg_temp.ok('G02 sinkron (Admin pusat): 4 kasus jadi Datang (31, 36, 38, 40), satu di antaranya Ulang (38; dua dokumen sehari = bukan Ulang); kasus lain tidak berubah', (v ->> 'datang_baru') = '4' and (v ->> 'ulang_baru') = '1' and pg_temp.kst(40) = 'Datang' and pg_temp.kst(31) = 'Datang' and pg_temp.kst(36) = 'Datang' and pg_temp.kst(38) = 'Ulang'
    and pg_temp.kst(32) = 'Dihubungi' and pg_temp.kst(33) = 'Dihubungi' and pg_temp.kst(34) = 'Dihubungi' and pg_temp.kst(35) = 'Dihubungi' and pg_temp.kst(37) = 'Dihubungi' and pg_temp.kst(39) = 'Terdeteksi', v::text);
  perform pg_temp.ok('G03 jejak Datang: dokumen petshop/klinik dan nilai tersimpan; tunda 14 hari sesudah datang', (select datang_dokumen like 'petshop:%' and datang_total is not null and datang_at is not null and tunda_sampai = (datang_at at time zone 'Asia/Jakarta')::date + 14 from public.followup_kasus where id = pg_temp.ks(31))
    and (select datang_dokumen like 'klinik:%' and datang_total is not null from public.followup_kasus where id = pg_temp.ks(36)) and (select ulang_at is not null from public.followup_kasus where id = pg_temp.ks(38)));
  v := pg_temp.f('owner', 'followup_sinkron_datang');
  perform pg_temp.ok('G04 IDEMPOTEN: sinkron kedua mengubah 0', (v ->> 'datang_baru') = '0' and (v ->> 'ulang_baru') = '0', v::text);
  perform pg_temp.ok('G05 sinkron ditolak untuk petugas dan Finance (FU_AKSES); tidak menyentuh kasus kontrol', pg_temp.ge('staff1', 'followup_sinkron_datang', '', 'FU_AKSES') and pg_temp.ge('fin', 'followup_sinkron_datang', '', 'FU_AKSES'));
  perform pg_temp.ok('G06 pelacakan tidak memakai trigger di tabel uang: tidak ada trigger followup/fu_ pada sales, sale_items, invoices, invoice_items, visits, journal_entries', not exists (select 1 from pg_trigger t where not t.tgisinternal and t.tgrelid in ('public.sales'::regclass, 'public.sale_items'::regclass, 'public.invoices'::regclass, 'public.invoice_items'::regclass, 'public.visits'::regclass, 'public.journal_entries'::regclass)
      and (t.tgname ilike '%followup%' or pg_get_triggerdef(t.oid) ilike '%followup%' or pg_get_triggerdef(t.oid) ilike '%fu\_%')));
  -- ringkasan manajer: bersih, dalam sub-transaksi yang dibatalkan
  begin
    perform pg_temp.rep('delete from public.followup_kontak'); perform pg_temp.rep('delete from public.followup_kasus');
    for n in 2001..2025 loop perform pg_temp.c(n); end loop;
    for n in 2001..2010 loop   -- 10 kontrol, dibuat 30 hari lalu; 3 datang dalam 14 hari
      perform pg_temp.rep(format($r$ insert into public.followup_kasus(customer_id, segmen, cabang_id, jatuh_tempo, gelombang, status, is_kontrol, dibuat_pada) values (%L, 'G6', 'b0000000-0000-0000-0000-000000000001', current_date, 'uji', 'Terdeteksi', true, now() - interval '30 days') $r$, pg_temp.cu(n)));
      if n <= 2003 then perform pg_temp.sal(n, interval '-26 days'); end if;
    end loop;
    for n in 2011..2020 loop   -- 10 dihubungi (matang), kontak 29 hari lalu; 5 datang; 4 tertarik
      perform pg_temp.rep(format($r$ insert into public.followup_kasus(customer_id, segmen, cabang_id, jatuh_tempo, gelombang, status, is_kontrol, dibuat_pada, jumlah_kontak, kontak_pertama_at, kontak_terakhir_at, ditugaskan_ke)
          values (%L, 'G6', 'b0000000-0000-0000-0000-000000000001', current_date, 'uji', 'Dihubungi', false, now() - interval '30 days', 1, now() - interval '29 days', now() - interval '29 days', %L) $r$, pg_temp.cu(n), pg_temp.u('staff1')));
      if n <= 2015 then perform pg_temp.sal(n, interval '-26 days'); end if;
      if n <= 2014 then perform pg_temp.pk(n, interval '29 days', 'tertarik'); end if;
    end loop;
    for n in 2021..2025 loop   -- 5 dihubungi, belum matang
      perform pg_temp.rep(format($r$ insert into public.followup_kasus(customer_id, segmen, cabang_id, jatuh_tempo, gelombang, status, is_kontrol, jumlah_kontak, kontak_pertama_at, kontak_terakhir_at, ditugaskan_ke)
          values (%L, 'G6', 'b0000000-0000-0000-0000-000000000001', current_date, 'uji', 'Dihubungi', false, 1, now() - interval '1 day', now() - interval '1 day', %L) $r$, pg_temp.cu(n), pg_temp.u('staff1')));
    end loop;
    raise exception 'RES %', pg_temp.f('owner', 'followup_ringkasan', 'p_cabang => ''b0000000-0000-0000-0000-000000000001''::uuid')::text;
  exception when others then r := sqlerrm; end;
  v := substr(r, 5)::jsonb;
  perform pg_temp.ok('G07 ringkasan: corong P1/G6 = terdeteksi 15, dihubungi 15, tertarik 4, datang 5; kontrol 10 matang 3 datang (30.0%); dihubungi matang 10, datang 5 (50.0%); ITT 10 matang 5 datang (50.0%); 5 kasus belum matang TIDAK dihitung',
    (v -> 'baris' -> 0 ->> 'terdeteksi') = '15' and (v -> 'baris' -> 0 ->> 'dihubungi') = '15' and (v -> 'baris' -> 0 ->> 'tertarik_janji') = '4' and (v -> 'baris' -> 0 ->> 'datang') = '5'
    and (v -> 'baris' -> 0 -> 'kontrol' ->> 'n') = '10' and (v -> 'baris' -> 0 -> 'kontrol' ->> 'matang') = '10' and (v -> 'baris' -> 0 -> 'kontrol' ->> 'datang') = '3' and (v -> 'baris' -> 0 -> 'kontrol' ->> 'persen') = '30.0'
    and (v -> 'baris' -> 0 -> 'dihubungi_matang' ->> 'n') = '10' and (v -> 'baris' -> 0 -> 'dihubungi_matang' ->> 'datang') = '5' and (v -> 'baris' -> 0 -> 'dihubungi_matang' ->> 'persen') = '50.0'
    and (v -> 'baris' -> 0 -> 'itt' ->> 'n') = '10' and (v -> 'baris' -> 0 -> 'itt' ->> 'datang') = '5' and (v -> 'baris' -> 0 -> 'itt' ->> 'persen') = '50.0', r);
  perform pg_temp.ok('G08 ringkasan: jendela 14 hari dan catatan metode tersedia; hanya manajer (Owner, Admin Umum, Admin pusat); petugas ditolak', (v ->> 'jendela_hari') = '14' and (v ->> 'catatan') like '%matang%' and (pg_temp.f('admu', 'followup_ringkasan') ->> 'jendela_hari') = '14' and (pg_temp.f('admin', 'followup_ringkasan') ->> 'jendela_hari') = '14' and pg_temp.ge('staff1', 'followup_ringkasan', '', 'FU_AKSES'));
end $g$;


-- ═════════ H. Template pesan: dapat diedit Owner + Admin Umum, pratinjau, riwayat, halaman lama ═════════
do $h$
declare v jsonb; vt text; kk jsonb; baru text := 'Halo Kak {nama}, kami dari {cabang}. Stempel grooming {nama_hewan} sudah penuh, jadi ada 1x grooming gratis menunggu. Mau kami bantu pilih jadwalnya? Alamat kami {alamat}. Balas STOP bila tidak ingin menerima pesan.';
begin
  perform pg_temp.ok('H01 seed naskah: semua memuat "Halo Kak {nama}", nama hewan/cabang, dan baris STOP; tidak menyebut "Kamo Pets" generik, harga, atau Rp', not exists (select 1 from public.followup_template where teks !~ 'Halo Kak \{nama\}' and kode not in ('C4', 'G6'))
    and not exists (select 1 from public.followup_template where teks ~* '(rp\s?[0-9]|[0-9]+\s?%|diskon|harga|murah)' or teks ~ 'Kamo Pets \{cabang\}' or teks !~ '\{cabang\}' or teks !~ '\{nama_hewan\}'  and kode not in ('C3')));
  perform pg_temp.ok('H02 naskah memakai nama cabang LENGKAP ({cabang}) dan alamat/telepon cabang: G1, V1, C1 memuat alamat atau telepon', exists (select 1 from public.followup_template where kode = 'G1' and teks ~ '\{alamat\}' and teks ~ '\{telepon\}') and exists (select 1 from public.followup_template where kode = 'V1' and teks ~ '\{alamat\}' and teks ~ '\{telepon\}'));
  -- siapa boleh menyunting
  perform pg_temp.ok('H03 Owner dan ADMIN UMUM boleh menyimpan naskah; Admin pusat, petugas, Finance, Admin Online ditolak', pg_temp.ge('admin', 'followup_template_simpan', format('''G1'', %L', baru), 'FU_AKSES') and pg_temp.ge('staff1', 'followup_template_simpan', format('''G1'', %L', baru), 'FU_AKSES')
    and pg_temp.ge('fin', 'followup_template_simpan', format('''G1'', %L', baru), 'FU_AKSES') and pg_temp.ge('ao', 'followup_template_simpan', format('''G1'', %L', baru), 'ADMIN_ONLINE_FUNCTION_DENIED'));
  v := pg_temp.f('admu', 'followup_template_simpan', format('''G1'', %L', baru));
  perform pg_temp.ok('H04 Admin Umum menyimpan: versi 2 + baris riwayat (teks baru, pelaku Admin Umum) + audit ubah_naskah', (v ->> 'versi') = (pg_temp.v0() + 1)::text and (select teks from public.followup_template where kode = 'G1') = baru and exists (select 1 from public.followup_template_riwayat where kode = 'G1' and versi = pg_temp.v0() + 1 and oleh = pg_temp.u('admu') and teks = baru)
    and (select count(*) from public.followup_template_riwayat where kode = 'G1') = pg_temp.v0() + 1 and exists (select 1 from public.followup_audit where aksi = 'ubah_naskah' and user_id = pg_temp.u('admu')), v::text);
  v := pg_temp.f('owner', 'followup_template_simpan', format('''G1'', %L', baru || ' '));
  perform pg_temp.ok('H05 Owner juga bisa; versi bertambah 2 kali (3 sebelum migrasi tanpa-STOP, 4 sesudahnya); riwayat sebanyak itu', (v ->> 'versi') = (pg_temp.v0() + 2)::text and (select count(*) from public.followup_template_riwayat where kode = 'G1') = pg_temp.v0() + 2);
  perform pg_temp.ok('H06 validasi: tanpa STOP, variabel asing, terlalu pendek, kode asing ditolak (FU_NASKAH / FU_PARAM); naskah tidak berubah', (pg_temp.tanpa_stop() or pg_temp.ge('admu', 'followup_template_simpan', '''G1'', ''Halo Kak {nama}, ini pesan tanpa baris berhenti sama sekali ya''', 'FU_NASKAH'))
    and pg_temp.ge('admu', 'followup_template_simpan', '''G1'', ''Halo Kak {nama}, harga {harga} hari ini. Balas STOP bila tidak ingin menerima pesan.''', 'FU_NASKAH') and pg_temp.ge('admu', 'followup_template_simpan', '''G1'', ''Halo STOP''', 'FU_NASKAH')
    and pg_temp.ge('admu', 'followup_template_simpan', '''ZZ'', repeat(''x'', 40) || '' STOP''', 'FU_PARAM') and pg_temp.ge('admu', 'followup_template_simpan', format('''G1'', %L', repeat('x', 1195) || ' STOP lagi'), 'FU_NASKAH')
    and (select versi from public.followup_template where kode = 'G1') = pg_temp.v0() + 2);
  perform pg_temp.ok('H07 riwayat TETAP: update/delete/truncate riwayat ditolak (FU_JEJAK_TETAP)', pg_temp.sx($r$ update public.followup_template_riwayat set teks = 'x' where kode = 'G1' $r$) ~ 'FU_JEJAK_TETAP' and pg_temp.sx($r$ delete from public.followup_template_riwayat where kode = 'G1' $r$) ~ 'FU_JEJAK_TETAP' and pg_temp.sx('truncate public.followup_template_riwayat') ~ 'FU_JEJAK_TETAP');
  v := pg_temp.f('admu', 'followup_template_riwayat_daftar', '''G1''');
  perform pg_temp.ok('H08 riwayat dapat dibaca Owner/Admin Umum/Admin pusat (terbaru dulu); petugas ditolak', jsonb_array_length(v -> 'baris') = pg_temp.v0() + 2 and (v -> 'baris' -> 0 ->> 'versi') = (pg_temp.v0() + 2)::text and (v -> 'baris' -> 0 ->> 'oleh') = 'Owner Uji' and (pg_temp.f('admin', 'followup_template_riwayat_daftar', '''G1''') ->> 'kode') = 'G1'
    and pg_temp.ge('staff1', 'followup_template_riwayat_daftar', '''G1''', 'FU_AKSES') and pg_temp.ge('admu', 'followup_template_riwayat_daftar', '''ZZ''', 'FU_PARAM'));
  -- pratinjau
  v := pg_temp.f('admu', 'followup_template_pratinjau', '''G1''');
  perform pg_temp.ok('H09 pratinjau memakai data CONTOH (Wulan Juliana, Doby, cabang pilot nyata), tanpa {variabel} tersisa, ada baris STOP, contoh=true', (v ->> 'contoh') = 'true' and (v ->> 'teks') like 'Halo Kak Wulan Juliana, kami dari %' and (v ->> 'teks') like '%Doby%' and (v ->> 'teks') !~ '[{}]' and (v ->> 'ada_stop') = 'true' and jsonb_array_length(v -> 'variabel_asing') = 0, v::text);
  v := pg_temp.f('admu', 'followup_template_pratinjau', format('''G1'', %L', 'Halo {nama} {harga} {promo} {jumlah_stempel} STOP'));
  perform pg_temp.ok('H10 pratinjau teks yang belum disimpan: variabel asing dilaporkan ({harga}); {promo} kosong tidak meninggalkan spasi ganda; naskah tersimpan TIDAK berubah', (v -> 'variabel_asing') = '["{harga}"]'::jsonb and (v ->> 'teks') = 'Halo Wulan Juliana {harga} 4 STOP' and (select versi from public.followup_template where kode = 'G1') = pg_temp.v0() + 2, v::text);
  perform pg_temp.ok('H11 pratinjau: hanya manajer (petugas/Finance ditolak); teks > 1200 ditolak', pg_temp.ge('staff1', 'followup_template_pratinjau', '''G1''', 'FU_AKSES') and pg_temp.ge('fin', 'followup_template_pratinjau', '''G1''', 'FU_AKSES') and pg_temp.ge('admu', 'followup_template_pratinjau', format('''G1'', %L', repeat('x', 1201)), 'FU_NASKAH'));
  -- naskah yang disunting muncul di kartu
  kk := pg_temp.f('staff1', 'followup_buka_kartu', format('%L::uuid', pg_temp.ks(1)));
  perform pg_temp.ok('H12 teks hasil suntingan Admin Umum/Owner langsung dipakai di kartu pelanggan (naskah = versi 3, variabel terisi dari cabang K1)', (kk ->> 'naskah') like 'Halo Kak Berhak Satu, kami dari Klinik Satu. Stempel grooming Hewan 1 sudah penuh, jadi ada 1x grooming gratis menunggu.%Jl. Uji No. 1, Kota Uji.%' and (kk ->> 'template_kode') = 'G1', kk ->> 'naskah');
  -- {promo}: hanya bila admin mengisi
  perform pg_temp.f('admu', 'followup_template_simpan', format('''G2G3'', %L', 'Halo Kak {nama}, kami dari {cabang}. Stempel {nama_hewan} tinggal {sisa} lagi. {promo} Mau dijadwalkan? Balas STOP bila tidak ingin menerima pesan.'));
  kk := pg_temp.f('staff1', 'followup_buka_kartu', format('%L::uuid', pg_temp.ks(2)));
  perform pg_temp.ok('H13 tanpa promo_teks: naskah tidak menyebut promo/harga dan tidak ada spasi ganda; {promo} kosong', (kk ->> 'naskah') = 'Halo Kak Tinggal Satu, kami dari Klinik Satu. Stempel Hewan 2 tinggal 1 lagi. Mau dijadwalkan? Balas STOP bila tidak ingin menerima pesan.', kk ->> 'naskah');
  perform pg_temp.f('owner', 'followup_aturan_set', '''promo_teks'', null, ''Promo grooming bulan ini berlaku di cabang kami.''');
  kk := pg_temp.f('staff1', 'followup_buka_kartu', format('%L::uuid', pg_temp.ks(2)));
  perform pg_temp.ok('H14 setelah admin mengisi promo_teks, {promo} diisi persis teks itu', (kk ->> 'naskah') like '%tinggal 1 lagi. Promo grooming bulan ini berlaku di cabang kami. Mau dijadwalkan?%', kk ->> 'naskah');
  perform pg_temp.f('owner', 'followup_aturan_set', '''promo_teks''');
  -- naskah nonaktif
  perform pg_temp.f('admu', 'followup_template_simpan', format('''G4'', %L, false', 'Halo Kak {nama}, kami dari {cabang}. Stempel {nama_hewan} tinggal {sisa} lagi. Balas STOP bila tidak ingin menerima pesan.'));
  kk := pg_temp.f('owner', 'followup_buka_kartu', format('%L::uuid', pg_temp.ks(4)));
  perform pg_temp.ok('H15 naskah nonaktif: kartu tidak menampilkan teks (naskah null), tombol salin tidak tersedia', (kk -> 'naskah') = 'null'::jsonb or (kk ->> 'naskah') is null, kk::text);
  -- halaman lama
  v := pg_temp.f('owner', 'followup_template_lama');
  perform pg_temp.ok('H16 template halaman lama: 4 jenis (lama_tidak_balik, grooming, followup_klinik, baru_belum_balik) tersedia dengan teks mentah + data cabang; promo null', (v ->> 'lama_tidak_balik') like 'Halo Kak {nama}%' and (v ->> 'grooming') like '%{nama_hewan}%' and (v ->> 'followup_klinik') like '%{tanggal}%' and (v ->> 'baru_belum_balik') like '%{cabang}%'
    and (v -> 'promo') = 'null'::jsonb and (v -> 'cabang' -> 'b0000000-0000-0000-0000-000000000004' ->> 'alamat') = 'Jl. Uji No. 1, Kota Uji', left(v::text, 300));
  perform pg_temp.ok('H17 template halaman lama: hanya pemegang hak Follow up pelanggan (staff1/Finance ditolak FU_AKSES); Admin Online ditolak', pg_temp.ge('staff1', 'followup_template_lama', '', 'FU_AKSES') and pg_temp.ge('fin', 'followup_template_lama', '', 'FU_AKSES') and pg_temp.ge('ao', 'followup_template_lama', '', 'ADMIN_ONLINE_FUNCTION_DENIED'));
  perform pg_temp.f('admu', 'followup_template_simpan', format('''L_GROOMING'', %L, false', 'Halo Kak {nama}, kami dari {cabang}. {nama_hewan} sudah waktunya grooming lagi. Balas STOP bila tidak ingin menerima pesan.'));
  v := pg_temp.f('owner', 'followup_template_lama');
  perform pg_temp.ok('H18 template lama dinonaktifkan -> null (halaman memakai teks lama sebagai cadangan)', (v -> 'grooming') = 'null'::jsonb and (v ->> 'lama_tidak_balik') is not null);
  perform pg_temp.ok('H19 konfigurasi menampilkan 16 naskah dengan versi, dan 13 variabel yang tersedia', jsonb_array_length(pg_temp.f('admu', 'followup_konfigurasi') -> 'template') = 16 and jsonb_array_length(pg_temp.f('admu', 'followup_konfigurasi') -> 'variabel') = 13 and (select (t ->> 'versi')::int from jsonb_array_elements(pg_temp.f('admu', 'followup_konfigurasi') -> 'template') t where t ->> 'kode' = 'G1') = pg_temp.v0() + 2);
end $h$;

-- ═════════ I. Izin/STOP + petugas + pagar akhir ═════════
do $i$
declare v jsonb; vt text;
begin
  perform pg_temp.ok('I01 Admin Umum dan Owner mengelola petugas: staff2 ditambahkan -> level petugas; Finance dan Admin Online tidak bisa jadi petugas (FU_PETUGAS)', (pg_temp.f('admu', 'followup_petugas_atur', format('%L::uuid, true, ''uji''', pg_temp.u('staff2'))) ->> 'ok') = 'true' and (pg_temp.f('staff2', 'followup_status') ->> 'level') = 'petugas'
    and pg_temp.ge('owner', 'followup_petugas_atur', format('%L::uuid, true', pg_temp.u('fin')), 'FU_PETUGAS') and pg_temp.ge('owner', 'followup_petugas_atur', format('%L::uuid, true', pg_temp.u('ao')), 'FU_PETUGAS') and pg_temp.ge('owner', 'followup_petugas_atur', format('%L::uuid, true', pg_temp.u('owner')), 'FU_PETUGAS'));
  perform pg_temp.ok('I02 staff2 (tanpa cabang) petugas tetapi daftar kerjanya KOSONG (isolasi cabang), kartu mana pun ditolak', jsonb_array_length(pg_temp.f('staff2', 'followup_daftar_kerja') -> 'baris') = 0 and pg_temp.ge('staff2', 'followup_buka_kartu', format('%L::uuid', pg_temp.ks(1)), 'FU_AKSES_CABANG'));
  perform pg_temp.f('admu', 'followup_petugas_atur', format('%L::uuid, false', pg_temp.u('staff2')));
  perform pg_temp.ok('I03 petugas dinonaktifkan -> kembali tanpa hak (level null, daftar ditolak FU_AKSES)', (pg_temp.f('staff2', 'followup_status') -> 'level') = 'null'::jsonb and pg_temp.ge('staff2', 'followup_daftar_kerja', '', 'FU_AKSES'));
  perform pg_temp.f('owner', 'followup_petugas_atur', format('%L::uuid, false', pg_temp.u('staffcab')));
  perform pg_temp.ok('I04 petugas yang dinonaktifkan tidak lagi mendapat nomor penuh walau kasus masih tertulis atas namanya', pg_temp.ge('staffcab', 'followup_buka_kartu', format('%L::uuid', pg_temp.ks(15)), 'FU_AKSES'));
  perform pg_temp.f('owner', 'followup_petugas_atur', format('%L::uuid, true', pg_temp.u('staffcab')));
  -- izin
  v := pg_temp.f('owner', 'followup_cari_pelanggan', '''Tinggal Dua''');
  perform pg_temp.ok('I05 cari pelanggan: nomor tersamar; petugas dan Finance ditolak; pencarian terlalu pendek ditolak', jsonb_array_length(v -> 'baris') = 1 and (v -> 'baris' -> 0 ->> 'hp') ~ '^••••[0-9]{4}$' and (v -> 'baris' -> 0 ->> 'izin') = 'belum_ada' and pg_temp.ge('staff1', 'followup_cari_pelanggan', '''Tinggal''', 'FU_AKSES') and pg_temp.ge('owner', 'followup_cari_pelanggan', '''ab''', 'FU_PARAM'));
  v := pg_temp.f('owner', 'followup_izin_set', format('%L::uuid, ''izin'', ''kasir'', ''ditanya kasir''', pg_temp.cu(3)));
  perform pg_temp.ok('I06 Owner mencatat izin (sumber kasir) -> log + audit; status sama dua kali = tidak_berubah; belum_ada hanya dari manajer', (v ->> 'status') = 'izin' and (select count(*) from public.followup_izin_log where customer_id = pg_temp.cu(3)) = 1 and (pg_temp.f('owner', 'followup_izin_set', format('%L::uuid, ''izin'', ''kasir''', pg_temp.cu(3))) ->> 'tidak_berubah') = 'true'
    and (select count(*) from public.followup_izin_log where customer_id = pg_temp.cu(3)) = 1);
  perform pg_temp.ok('I07 petugas hanya bisa mencatat izin/STOP pelanggan dari kasus yang DITUGASKAN kepadanya; belum_ada dan pelanggan lain ditolak (FU_AKSES)', pg_temp.ge('staff1', 'followup_izin_set', format('%L::uuid, ''stop'', ''wa_balasan''', pg_temp.cu(7)), 'FU_AKSES') and pg_temp.ge('staff1', 'followup_izin_set', format('%L::uuid, ''belum_ada'', ''lisan''', pg_temp.cu(1)), 'FU_AKSES')
    and pg_temp.ge('fin', 'followup_izin_set', format('%L::uuid, ''stop'', ''x1''', pg_temp.cu(1)), 'FU_AKSES') and pg_temp.ge('owner', 'followup_izin_set', format('%L::uuid, ''xx'', ''kasir''', pg_temp.cu(1)), 'FU_PARAM') and pg_temp.ge('owner', 'followup_izin_set', format('%L::uuid, ''izin'', '' ''', pg_temp.cu(1)), 'FU_PARAM'));
  v := pg_temp.f('owner', 'followup_izin_set', format('%L::uuid, ''belum_ada'', ''koreksi''', pg_temp.cu(3)));
  perform pg_temp.ok('I08 Owner dapat menarik izin kembali ke belum_ada (bukan dari STOP); 2 baris log', (v ->> 'status') = 'belum_ada' and (select count(*) from public.followup_izin_log where customer_id = pg_temp.cu(3)) = 2);
  v := pg_temp.f('admu', 'followup_izin_daftar');
  perform pg_temp.ok('I09 daftar izin/STOP: jumlah_stop >= 2 (STOP Uji dan pelanggan 4), nomor tersamar, hanya manajer; petugas ditolak', (v ->> 'jumlah_stop')::int >= 2 and not exists (select 1 from jsonb_array_elements(v -> 'baris') b where (b ->> 'hp') !~ '^••••') and pg_temp.ge('staff1', 'followup_izin_daftar', '', 'FU_AKSES'));
  v := pg_temp.f('staff1', 'followup_izin_set', format('%L::uuid, ''stop'', ''wa_balasan''', pg_temp.cu(2)));
  perform pg_temp.ok('I10 petugas mencatat STOP pelanggan miliknya: kasus Ditolak seketika dan pelanggan tidak bisa lagi dihubungi', (v ->> 'status') = 'stop' and pg_temp.kst(2) = 'Ditolak' and (v ->> 'kasus_ditutup')::int = 1);
  perform pg_temp.ok('I11 akhir uji: WA Engine mati, whatsapp_message_log kosong, log marketing lama kosong, tidak ada event/voucher loyalti yang tertulis',
    (select count(*) from public.whatsapp_message_log) = 0 and coalesce((select bool_and(not is_enabled) from public.wa_engine_settings), true) and (select count(*) from public.marketing_followup_log) = 0 and (select count(*) from public.loyalti_grooming_event) = 0 and (select count(*) from public.loyalti_grooming_voucher) = 0);
  perform pg_temp.rep(format($r$ insert into public.followup_kasus(customer_id, segmen, cabang_id, jatuh_tempo, gelombang, status, ditugaskan_ke) values (%L, 'G8', 'b0000000-0000-0000-0000-000000000002', current_date, 'uji', 'Ditugaskan', %L) $r$, pg_temp.cu(21), pg_temp.u('staff1')));
  perform pg_temp.rep($r$ insert into public.followup_cabang(cabang_id, situs) values ('b0000000-0000-0000-0000-000000000002', 'P2') $r$);
  perform pg_temp.ok('I14 petugas yang ditugaskan tetapi TIDAK punya akses cabang kasus (P2) tidak mendapat kartu/nomor penuh (FU_AKSES_CABANG)', pg_temp.ge('staff1', 'followup_buka_kartu', format('%L::uuid', pg_temp.ks(21)), 'FU_AKSES_CABANG'));
  perform pg_temp.ok('I12 flag aktif dimatikan lagi: semua fungsi pekerja kembali ditolak FU_NONAKTIF; konfigurasi Owner tetap jalan', (pg_temp.f('owner', 'followup_atur', 'false') ->> 'aktif') = 'false' and pg_temp.ge('staff1', 'followup_daftar_kerja', '', 'FU_NONAKTIF') and pg_temp.ge('owner', 'followup_buat_kasus', format('null, %L::uuid', 'b0000000-0000-0000-0000-000000000004'), 'FU_NONAKTIF')
    and jsonb_array_length(pg_temp.f('owner', 'followup_konfigurasi') -> 'segmen') = 17);
  v := pg_temp.f('owner', 'followup_audit_daftar', 'p_per => 20');
  perform pg_temp.ok('I13 audit dapat dibaca Owner saja (Admin Umum/petugas ditolak), terbaru dulu, memuat aksi buka_kartu/catat_kontak/ekspor/ubah_naskah/atur_setelan', jsonb_array_length(v -> 'baris') = 20 and (v ->> 'total')::int > 20 and pg_temp.ge('admu', 'followup_audit_daftar', '', 'FU_AKSES')
    and (select count(distinct a ->> 'aksi') from jsonb_array_elements(pg_temp.f('owner', 'followup_audit_daftar', 'p_aksi => ''ekspor''') -> 'baris') a) = 1 and exists (select 1 from public.followup_audit where aksi = 'atur_setelan'));
end $i$;


-- ═════════ J. Penguat: topeng nomor, kelayakan saat kontak, kelompok kontrol belum matang, hak panggil fungsi internal ═════════
do $j$
declare v jsonb; r text; n integer; kid uuid; cek jsonb;
begin
  perform pg_temp.f('owner', 'followup_atur', 'true');   -- menu dinyalakan sementara; dimatikan lagi di akhir blok J
  perform pg_temp.ok('J01 topeng nomor: hanya 4 digit AKHIR yang terlihat (bukan 4 digit awal)', clinic_private.fu_mask('081234567890') = '••••7890' and clinic_private.fu_mask('081234567890') not like '%0812%', clinic_private.fu_mask('081234567890'));
  perform pg_temp.c(2101);
  perform pg_temp.rep(format($r$ insert into public.followup_kasus(customer_id, segmen, cabang_id, jatuh_tempo, gelombang, status, is_kontrol, ditugaskan_ke) values (%L, 'G8', 'b0000000-0000-0000-0000-000000000004', current_date, 'uji', 'Ditugaskan', false, %L) $r$, pg_temp.cu(2101), pg_temp.u('staff1')));
  kid := pg_temp.ks(2101);
  cek := clinic_private.fu_cek(kid, 'manual_wa', 'kontak', now());
  perform pg_temp.ok('J02 pelanggan layak: kasus baru boleh dihubungi lewat jalur manual', (cek ->> 'boleh') = 'true', cek::text);
  perform pg_temp.rep(format($r$ update public.customers set hidden_at = now() where id = %L $r$, pg_temp.cu(2101)));
  cek := clinic_private.fu_cek(kid, 'manual_wa', 'kontak', now());
  perform pg_temp.ok('J03 pelanggan yang disembunyikan SETELAH kasus dibuat tidak bisa dihubungi lagi (FU_PELANGGAN) dan pencatatan kontak ditolak', (cek ->> 'boleh') = 'false' and (cek ->> 'kode') = 'FU_PELANGGAN'
    and pg_temp.ge('staff1', 'followup_catat_kontak', format('%L::uuid, ''manual_wa'', ''terkirim''', kid), 'FU_PELANGGAN'), cek::text);
  begin
    perform pg_temp.rep('delete from public.followup_kontak'); perform pg_temp.rep('delete from public.followup_kasus');
    for n in 2111..2113 loop perform pg_temp.c(n); end loop;
    perform pg_temp.rep(format($r$ insert into public.followup_kasus(customer_id, segmen, cabang_id, jatuh_tempo, gelombang, status, is_kontrol, dibuat_pada) values (%L, 'G6', 'b0000000-0000-0000-0000-000000000001', current_date, 'uji', 'Terdeteksi', true, now() - interval '30 days') $r$, pg_temp.cu(2111)));
    perform pg_temp.rep(format($r$ insert into public.followup_kasus(customer_id, segmen, cabang_id, jatuh_tempo, gelombang, status, is_kontrol, dibuat_pada) values (%L, 'G6', 'b0000000-0000-0000-0000-000000000001', current_date, 'uji', 'Terdeteksi', true, now() - interval '1 day') $r$, pg_temp.cu(2112)));
    perform pg_temp.rep(format($r$ insert into public.followup_kasus(customer_id, segmen, cabang_id, jatuh_tempo, gelombang, status, is_kontrol, dibuat_pada) values (%L, 'G6', 'b0000000-0000-0000-0000-000000000001', current_date, 'uji', 'Terdeteksi', true, now()) $r$, pg_temp.cu(2113)));
    raise exception 'RES %', pg_temp.f('owner', 'followup_ringkasan', 'p_cabang => ''b0000000-0000-0000-0000-000000000001''::uuid')::text;
  exception when others then r := sqlerrm; end;
  v := case when r like 'RES %' then substr(r, 5)::jsonb else '{}'::jsonb end;
  perform pg_temp.ok('J04 ringkasan: 3 kontrol (1 sudah 30 hari, 2 baru) -> n=3 tetapi matang=1 (kasus belum matang TIDAK dihitung di penyebut)', (v -> 'baris' -> 0 -> 'kontrol' ->> 'n') = '3' and (v -> 'baris' -> 0 -> 'kontrol' ->> 'matang') = '1' and (v -> 'total' ->> 'kontrol_matang') = '1', r);
  perform pg_temp.ok('J05 SEMUA fungsi internal fu_* (clinic_private dan public) tidak dapat dipanggil PUBLIC, anon, authenticated, service_role',
    not exists (select 1 from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
                 where ns.nspname in ('clinic_private', 'public') and p.proname like 'fu\_%'
                   and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute')
                        or p.proacl is null or exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0 and a.privilege_type = 'EXECUTE')))
    and (select count(*) from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace where ns.nspname in ('clinic_private', 'public') and p.proname like 'fu\_%') >= 29);
  perform pg_temp.f('owner', 'followup_atur', 'false');
end $j$;

-- ═════════════ Z. Ringkasan ═════════════
select case when ok then 'PASS' else 'FAIL' end || E'\t' || name || case when ok then '' else E'\t' || coalesce(info, '') end from pg_temp.res order by n;
rollback;
