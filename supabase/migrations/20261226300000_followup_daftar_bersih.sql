-- Pipeline Follow-up: DAFTAR BERSIH. Andri (Owner), 17 Des 2026: "GO daftar bersih".
-- Masalah: kasus yang sudah dihubungi (Dihubungi / Tertarik-Janji) ikut menumpuk di "Perlu dikerjakan", dan tidak ada cara menutup kasus yang sudah ditangani.
-- Isi migrasi (hanya fungsi; TIDAK ada tabel/kolom/status baru, tidak ada data yang diubah saat dipasang):
--   1. clinic_private.fu_menunggu(...): aturan "sedang menunggu" (murni, tanpa baca tabel).
--        Dihubungi            : menunggu sampai jeda kontak (followup_setting.jeda_hari, bawaan 7 hari) sejak kejadian terakhir (kontak/balasan), lalu otomatis kembali ke Perlu dikerjakan.
--        Tertarik/Janji + janji: menunggu sampai hari janji (termasuk hari itu); lewat hari janji kembali ke Perlu dikerjakan. Janji yang sudah lewat sebelum balasan terbaru tidak dipakai.
--        Tertarik/Janji tanpa janji (tertarik, nanti): jeda yang sama dari kejadian terakhir.
--        Kejadian baru (kontak/balasan dicatat) = jam menunggu dihitung ulang dari kejadian itu. Terdeteksi dan Ditugaskan TIDAK PERNAH menunggu.
--   2. followup_daftar_kerja: saringan status baru 'perlu' dan 'menunggu' (+ penghitung 'perlu'/'menunggu', baris memuat 'menunggu'); 'aktif' (semua yang masih terbuka) tetap sama.
--        'hari_ini' dan 'per_segmen' kini hanya menghitung yang perlu dikerjakan (tidak termasuk yang sedang menunggu). Semua kunci lama tetap ada.
--   3. followup_tutup_kasus(kasus[], alasan, catatan): tutup kasus terbuka. Alasan: sudah_datang | tidak_berminat | nomor_salah | sudah_ditangani | lainnya (catatan wajib).
--        Hak = sama dengan Catat hasil (Owner/Admin Umum semua kasus; petugas hanya kasus yang ditugaskan padanya). Kelompok kontrol dan kasus yang sudah tertutup dilewati (bukan galat).
--        tidak_berminat/nomor_salah -> status Ditolak (sama dengan Catat hasil, tunda_tolak_hari); sudah_datang/sudah_ditangani/lainnya -> status Ditutup (tunda_datang_hari / tunda_tutup_hari / tunda_tutup_hari).
--        'sudah_datang' memakai status Ditutup, BUKAN Datang: status Datang tetap hanya dari bukti transaksi (sinkron datang) supaya angka corong tidak tercemar klaim manual.
--        Pelanggan tidak dibuatkan kasus baru selama tunda_sampai; kasus tertutup tetap ada di riwayat/laporan. Siapa dan kapan: satu baris audit 'tutup_kasus' per kasus.
-- TIDAK diubah: Catat hasil, tabel, trigger, izin/STOP, ekspor, ringkasan. Batal: lihat ROLLBACK.sql (mengembalikan followup_daftar_kerja lama dan membuang 2 fungsi baru).

do $pre$
declare v_src text; v_md5 text;
begin
  if to_regclass('public.followup_kasus') is null or to_regclass('public.followup_kontak') is null or to_regclass('public.followup_audit') is null or to_regclass('public.followup_setting') is null then
    raise exception 'FU_PRECONDITION: tabel Pipeline Follow-up belum ada (pasang migrasi followup_pipeline dulu)'; end if;
  if to_regprocedure('clinic_private.fu_gerbang(text[])') is null or to_regprocedure('clinic_private.fu_boleh_kerja(uuid)') is null or to_regprocedure('clinic_private.fu_audit(text,uuid,uuid,uuid,jsonb)') is null
     or to_regprocedure('clinic_private.fu_hari()') is null or to_regprocedure('admin_online_private.deny_admin_online()') is null then
    raise exception 'FU_PRECONDITION: fungsi dasar Pipeline Follow-up tidak lengkap'; end if;
  if to_regprocedure('public.followup_tutup_kasus(uuid[],text,text)') is not null or to_regprocedure('clinic_private.fu_menunggu(text,date,timestamptz,integer,date)') is not null then
    raise exception 'FU_PRECONDITION: Daftar bersih sudah terpasang'; end if;
  select p.prosrc into v_src from pg_proc p where p.oid = to_regprocedure('public.followup_daftar_kerja(uuid,text,text,boolean,text,integer,integer)');
  if v_src is null then raise exception 'FU_PRECONDITION: public.followup_daftar_kerja belum ada'; end if;
  v_md5 := md5(v_src);
  if v_md5 <> '609b5781bed73773e29f3a5248c6adab' then
    raise exception 'FU_PRECONDITION: isi followup_daftar_kerja berubah dari yang diharapkan (md5 %)', v_md5; end if;
end $pre$;

set local lock_timeout = '8s';

-- ───────────────────────── 1. Aturan menunggu (murni) ─────────────────────────
create function clinic_private.fu_menunggu(p_status text, p_janji date, p_terakhir timestamptz, p_jeda integer, p_hari date) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(
    p_status in ('Dihubungi', 'Tertarik/Janji') and p_terakhir is not null and p_jeda is not null and p_hari is not null
    and case when p_status = 'Tertarik/Janji' and p_janji is not null and p_janji >= (p_terakhir at time zone 'Asia/Jakarta')::date
             then p_janji >= p_hari
             else (p_terakhir at time zone 'Asia/Jakarta')::date + p_jeda > p_hari end, false)
$$;

-- ───────────────────────── 2. Daftar kerja: saringan perlu / menunggu ─────────────────────────
create or replace function public.followup_daftar_kerja(p_cabang uuid default null, p_segmen text default null, p_status text default 'aktif', p_saya boolean default false,
                                             p_kontrol text default 'tanpa', p_halaman integer default 1, p_per integer default 50) returns jsonb
language plpgsql stable security definer set search_path = '' set statement_timeout = '60s' as $fn$
declare v_level text; v_manajer boolean; v_hari date := clinic_private.fu_hari(); v_cab uuid[]; v_aktif text[] := array['Terdeteksi', 'Ditugaskan', 'Dihubungi', 'Tertarik/Janji']; v_kontrol text;
        v_off integer; v_hasil jsonb; s public.followup_setting;
begin
  perform admin_online_private.deny_admin_online();
  v_level := clinic_private.fu_gerbang(array['owner', 'admin_umum', 'admin_pusat', 'petugas']);
  perform clinic_private.fu_wajib_aktif();
  v_manajer := v_level in ('owner', 'admin_umum', 'admin_pusat');
  if p_status is null or p_status not in ('aktif', 'perlu', 'menunggu', 'semua', 'Terdeteksi', 'Ditugaskan', 'Dihubungi', 'Tertarik/Janji', 'Datang', 'Ulang', 'Ditolak', 'Ditutup') then raise exception 'FU_PARAM: status tidak dikenal' using errcode = 'P0001'; end if;
  if p_kontrol is null or p_kontrol not in ('tanpa', 'saja', 'semua') then raise exception 'FU_PARAM: filter kontrol tidak dikenal' using errcode = 'P0001'; end if;
  if p_segmen is not null and not exists (select 1 from public.followup_segmen g where g.kode = p_segmen) then raise exception 'FU_PARAM: segmen tidak dikenal' using errcode = 'P0001'; end if;
  if p_halaman is null or p_halaman < 1 or p_halaman > 10000 or p_per is null or p_per < 1 or p_per > 100 then raise exception 'FU_PARAM: halaman/jumlah per halaman tidak valid (maks 100)' using errcode = 'P0001'; end if;
  v_kontrol := case when v_manajer then p_kontrol else 'tanpa' end;
  select * into s from public.followup_setting where id = 1;
  select coalesce(array_agg(b.id), '{}') into v_cab from public.branches b where (v_manajer or public.user_can_access_branch(b.id)) and exists (select 1 from public.followup_cabang fc where fc.cabang_id = b.id);
  if p_cabang is not null and not (p_cabang = any (v_cab)) then raise exception 'FU_AKSES_CABANG: cabang itu tidak boleh Anda akses' using errcode = '42501'; end if;
  v_off := (p_halaman - 1) * p_per;
  with f as (
    select k.*, clinic_private.fu_menunggu(k.status, k.janji_tanggal,
                                           case when k.status in ('Dihubungi', 'Tertarik/Janji') then (select max(c.waktu) from public.followup_kontak c where c.kasus_id = k.id) end,
                                           s.jeda_hari, v_hari) as tunggu
      from public.followup_kasus k
     where k.cabang_id = any (v_cab) and (p_cabang is null or k.cabang_id = p_cabang) and (p_segmen is null or k.segmen = p_segmen)
       and (case v_kontrol when 'tanpa' then not k.is_kontrol when 'saja' then k.is_kontrol else true end)
       and (not coalesce(p_saya, false) or k.ditugaskan_ke = auth.uid())),
  sel as (select f.* from f where case p_status when 'aktif' then f.status = any (v_aktif) when 'perlu' then f.status = any (v_aktif) and not f.tunggu when 'menunggu' then f.tunggu when 'semua' then true else f.status = p_status end),
  hal as (select x.*, row_number() over (order by g.prioritas, x.jatuh_tempo, x.id) as rn from sel x join public.followup_segmen g on g.kode = x.segmen),
  pg as (select h.* from hal h where h.rn > v_off and h.rn <= v_off + p_per)
  select jsonb_build_object(
    'hari', v_hari, 'level', v_level, 'total', (select count(*) from sel),
    'penghitung', jsonb_build_object(
      'terdeteksi', (select count(*) from f where f.status = 'Terdeteksi'), 'ditugaskan', (select count(*) from f where f.status = 'Ditugaskan'),
      'perlu', (select count(*) from f where f.status = any (v_aktif) and not f.tunggu), 'menunggu', (select count(*) from f where f.tunggu),
      'dihubungi', (select count(*) from f where f.status = 'Dihubungi'), 'tertarik_janji', (select count(*) from f where f.status = 'Tertarik/Janji'),
      'datang', (select count(*) from f where f.status = 'Datang'), 'ulang', (select count(*) from f where f.status = 'Ulang'),
      'ditolak', (select count(*) from f where f.status = 'Ditolak'), 'ditutup', (select count(*) from f where f.status = 'Ditutup'),
      'hari_ini', (select count(*) from f where f.status = any (v_aktif) and not f.tunggu and f.jatuh_tempo <= v_hari), 'milik_saya', (select count(*) from f where f.status = any (v_aktif) and f.ditugaskan_ke = auth.uid())),
    'per_segmen', (select coalesce(jsonb_object_agg(x.segmen, x.n), '{}'::jsonb) from (select f.segmen, count(*) n from f where f.status = any (v_aktif) and not f.tunggu group by f.segmen) x),
    'baris', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'customer_id', p.customer_id, 'nama', c.name, 'hp', clinic_private.fu_mask(c.phone), 'hewan', p.hewan, 'segmen', p.segmen, 'segmen_nama', g.nama, 'tujuan', g.tujuan, 'perkiraan', p.perkiraan,
        'alasan', p.alasan, 'cabang_id', p.cabang_id, 'cabang', b.name, 'status', p.status, 'menunggu', p.tunggu,
        'status_efektif', case when p.status in ('Dihubungi', 'Tertarik/Janji') and p.kontak_pertama_at is not null and exists (select 1 from clinic_private.fu_datang_kasus(p.customer_id, p.kontak_pertama_at, s.jendela_datang_hari)) then 'Datang' else p.status end,
        'ditugaskan_ke', p.ditugaskan_ke, 'ditugaskan_nama', (select pr.full_name from public.profiles pr where pr.id = p.ditugaskan_ke), 'milik_saya', coalesce(p.ditugaskan_ke = auth.uid(), false),
        'is_kontrol', case when v_manajer then p.is_kontrol else null end, 'jatuh_tempo', p.jatuh_tempo, 'jumlah_kontak', p.jumlah_kontak, 'kontak_terakhir_at', p.kontak_terakhir_at, 'janji_tanggal', p.janji_tanggal,
        'izin', coalesce((select z.status from public.followup_izin z where z.customer_id = p.customer_id), 'belum_ada'),
        'siap', clinic_private.fu_cek(p.id, 'manual_wa', 'kontak', now())) order by p.rn)
      from pg p join public.customers c on c.id = p.customer_id join public.followup_segmen g on g.kode = p.segmen join public.branches b on b.id = p.cabang_id), '[]'::jsonb))
  into v_hasil;
  return v_hasil;
end $fn$;;

-- ───────────────────────── 3. Tutup kasus ─────────────────────────
create function public.followup_tutup_kasus(p_kasus uuid[], p_alasan text, p_catatan text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $fn$
declare s public.followup_setting; k public.followup_kasus; v_hari date := clinic_private.fu_hari(); v_n integer := 0; v_minta integer; v_status text; v_tunda integer; v_cat text;
begin
  perform admin_online_private.deny_admin_online();
  perform clinic_private.fu_gerbang(array['owner', 'admin_umum', 'petugas']);
  perform clinic_private.fu_wajib_aktif();
  if p_kasus is null or cardinality(p_kasus) = 0 or cardinality(p_kasus) > 500 then raise exception 'FU_PARAM: pilih 1 sampai 500 kasus' using errcode = 'P0001'; end if;
  if p_alasan is null or p_alasan not in ('sudah_datang', 'tidak_berminat', 'nomor_salah', 'sudah_ditangani', 'lainnya') then raise exception 'FU_PARAM: alasan penutupan tidak dikenal' using errcode = 'P0001'; end if;
  v_cat := nullif(btrim(coalesce(p_catatan, '')), '');
  if v_cat is not null and length(v_cat) > 300 then raise exception 'FU_PARAM: catatan maks 300 huruf' using errcode = 'P0001'; end if;
  if p_alasan = 'lainnya' and (v_cat is null or length(v_cat) < 3) then raise exception 'FU_PARAM: alasan Lainnya wajib diberi catatan' using errcode = 'P0001'; end if;
  select * into s from public.followup_setting where id = 1;
  v_status := case when p_alasan in ('tidak_berminat', 'nomor_salah') then 'Ditolak' else 'Ditutup' end;
  v_tunda := case p_alasan when 'sudah_datang' then s.tunda_datang_hari when 'tidak_berminat' then s.tunda_tolak_hari when 'nomor_salah' then s.tunda_tolak_hari else s.tunda_tutup_hari end;
  select count(distinct x) into v_minta from unnest(p_kasus) x;
  for k in select x.* from public.followup_kasus x where x.id = any (p_kasus) order by x.id for update loop
    if k.is_kontrol or k.status not in ('Terdeteksi', 'Ditugaskan', 'Dihubungi', 'Tertarik/Janji') or not clinic_private.fu_boleh_kerja(k.id) then continue; end if;
    update public.followup_kasus set status = v_status, ditutup_alasan = p_alasan, tunda_sampai = v_hari + v_tunda where id = k.id;
    perform clinic_private.fu_audit('tutup_kasus', k.id, k.customer_id, k.cabang_id, jsonb_build_object('alasan', p_alasan, 'catatan', v_cat, 'status_lama', k.status, 'status_baru', v_status, 'tunda_sampai', v_hari + v_tunda));
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'berhasil', v_n, 'dilewati', v_minta - v_n);
end $fn$;

revoke all on function clinic_private.fu_menunggu(text, date, timestamptz, integer, date) from public, anon, authenticated, service_role;
revoke all on function public.followup_tutup_kasus(uuid[], text, text) from public, anon, service_role;
grant execute on function public.followup_tutup_kasus(uuid[], text, text) to authenticated;
revoke all on function public.followup_daftar_kerja(uuid, text, text, boolean, text, integer, integer) from public, anon, service_role;
grant execute on function public.followup_daftar_kerja(uuid, text, text, boolean, text, integer, integer) to authenticated;

do $check$
declare f constant regprocedure := 'public.followup_tutup_kasus(uuid[],text,text)'::regprocedure; g constant regprocedure := 'public.followup_daftar_kerja(uuid,text,text,boolean,text,integer,integer)'::regprocedure;
begin
  if has_function_privilege('anon', f, 'execute') or has_function_privilege('service_role', f, 'execute') or not has_function_privilege('authenticated', f, 'execute')
     or has_function_privilege('anon', g, 'execute') or has_function_privilege('service_role', g, 'execute') or not has_function_privilege('authenticated', g, 'execute') then
    raise exception 'FU_CHECK: hak fungsi publik salah'; end if;
  if has_function_privilege('authenticated', 'clinic_private.fu_menunggu(text,date,timestamptz,integer,date)'::regprocedure, 'execute') or has_function_privilege('anon', 'clinic_private.fu_menunggu(text,date,timestamptz,integer,date)'::regprocedure, 'execute') then
    raise exception 'FU_CHECK: fu_menunggu dapat dipanggil klien'; end if;
  if not exists (select 1 from pg_proc p where p.oid = f and p.prosecdef and p.provolatile = 'v' and array_to_string(p.proconfig, ',') like '%search_path=""%')
     or not exists (select 1 from pg_proc p where p.oid = g and p.prosecdef and p.provolatile = 's' and array_to_string(p.proconfig, ',') like '%search_path=""%') then
    raise exception 'FU_CHECK: SECURITY DEFINER / VOLATILE-STABLE / search_path salah'; end if;
  if position('deny_admin_online' in pg_get_functiondef(f)) = 0 or position('deny_admin_online' in pg_get_functiondef(g)) = 0 or position('fu_boleh_kerja' in pg_get_functiondef(f)) = 0 or position('fu_wajib_aktif' in pg_get_functiondef(f)) = 0 then
    raise exception 'FU_CHECK: penjaga hilang'; end if;
  if pg_get_functiondef(g) ~* '\m(insert\s+into|update\s+public|delete\s+from)' then raise exception 'FU_CHECK: daftar kerja tidak boleh menulis'; end if;
end $check$;
