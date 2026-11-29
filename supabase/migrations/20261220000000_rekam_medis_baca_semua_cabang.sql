-- Rekam medis tampil di SEMUA cabang untuk semua peran klinik (BACA saja).
--
-- Permintaan Andri (grup KAMO, 28 Nov 2026 19.40 WIB): "rekmed tidak muncul, pokoknya harus muncul di semua cabang.
-- untuk semua role klinik." Sebelumnya DOKTER/STAFF hanya membaca kunjungan cabang penempatannya
-- (user_can_access_branch), STAFF tidak membaca riwayat impor tanpa cabang, dan layar berheader cabang aktif
-- hanya melihat cabang aktif.
--
-- Aturan baru (satu predikat, public.rekam_medis_baca_semua_cabang()):
--   BENAR hanya bila SEMUA syarat terpenuhi:
--   1. transaksi READ ONLY (PostgREST: GET, dan RPC STABLE/IMMUTABLE). Di transaksi baca-tulis predikat selalu salah,
--      jadi tidak ada satu pun penulisan (INSERT/UPDATE/DELETE, langsung maupun lewat tabel anak) yang melebar;
--   2. permintaan membawa header `x-kamo-baca-rekam-medis: 1` (hanya dikirim pembaca layar Rekam Medis), dan
--      TIDAK membawa header cabang operasional (layar lain: antrian, kasir, laporan tetap seperti sebelumnya);
--   3. akun aktif berperan klinik: OWNER, ADMIN, ADMIN_UMUM, DOCTOR, atau STAFF yang punya penempatan di cabang
--      KLINIK/BOTH aktif. FINANCE, ADMIN_ONLINE, STAFF petshop saja, akun nonaktif, anon: tidak berubah.
--   Bila benar, kebijakan BACA visits, medical_records dan inpatient_records meloloskan baris dari cabang mana pun
--   (termasuk riwayat impor tanpa cabang). Tabel anak klinis yang hanya disaring lewat induknya (resep, racikan,
--   persetujuan, catatan rawat inap) ikut terbaca. Tagihan/pembayaran (invoices, invoice_items, invoice_payments),
--   rujukan dan event operasional TIDAK melebar: kebijakannya memakai user_can_access_branch sendiri.
--
-- Yang berubah: 1 fungsi baru + USING (bukan WITH CHECK) dari 3 kebijakan + 1 kebijakan SELECT baru.
--   visits.operational_branch_isolation (RESTRICTIVE ALL): USING = predikat OR USING lama; WITH CHECK tidak berubah.
--   visits.visits_select (PERMISSIVE SELECT): USING = predikat OR USING lama.
--   medical_records.mr_select (PERMISSIVE SELECT): USING = predikat OR USING lama.
--   inpatient_records.rekam_medis_baca_semua_cabang (PERMISSIVE SELECT, baru).
-- Penulisan, fungsi uang/stok, user_can_access_branch, dan kebijakan lain tidak disentuh. Data tidak diubah.
-- Pemeriksaan awal: USING/WITH CHECK yang diganti harus persis bentuk yang diuji (sidik md5), selain itu batal.

do $pre$
declare
  v_sidik text;
begin
  select string_agg(pol.polrelid::regclass::text || '.' || pol.polname || '=' ||
                    md5(coalesce(pg_get_expr(pol.polqual, pol.polrelid), '')) || '/' ||
                    md5(coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), '')), ',' order by pol.polrelid::regclass::text, pol.polname)
    into v_sidik
    from pg_policy pol
   where (pol.polrelid, pol.polname) in (('public.visits'::regclass, 'operational_branch_isolation'),
                                         ('public.visits'::regclass, 'visits_select'),
                                         ('public.medical_records'::regclass, 'mr_select'));
  -- Bentuk sebelum migrasi ini, atau bentuk sesudahnya (migrasi diulang = idempoten).
  if v_sidik is distinct from
       'medical_records.mr_select=458454b0fa6dc0d2e9f572c53ae3f10a/d41d8cd98f00b204e9800998ecf8427e,'
       'visits.operational_branch_isolation=745f409d1d55caabb01232db2b8c956b/1cee933b8ef2af7756a5514efe9c43ba,'
       'visits.visits_select=ba7e58d041d2a73f41dceb6c718e214e/d41d8cd98f00b204e9800998ecf8427e'
     and not exists (select 1 from pg_proc where oid = to_regprocedure('public.rekam_medis_baca_semua_cabang()')) then
    raise exception using errcode = 'P0001',
      message = 'REKAM_MEDIS_SEMUA_CABANG: kebijakan visits/medical_records berbeda dari yang diuji; migrasi dibatalkan',
      detail = coalesce(v_sidik, '(kosong)');
  end if;
  -- Kebijakan BACA permisif untuk authenticated (atau PUBLIC) selain milik migrasi ini: hanya ir_all.
  if (select count(*) from pg_policy where polrelid = 'public.inpatient_records'::regclass
        and polname <> 'rekam_medis_baca_semua_cabang' and polpermissive and polcmd in ('r', '*')
        and ('authenticated'::regrole::oid = any(polroles) or 0::oid = any(polroles))) <> 1
     or not exists (select 1 from pg_policy where polrelid = 'public.inpatient_records'::regclass and polname = 'ir_all'
                      and md5(coalesce(pg_get_expr(polqual, polrelid), '')) = '1cee933b8ef2af7756a5514efe9c43ba') then
    raise exception using errcode = 'P0001',
      message = 'REKAM_MEDIS_SEMUA_CABANG: kebijakan baca inpatient_records berbeda dari yang diuji; migrasi dibatalkan';
  end if;
end
$pre$;

create or replace function public.rekam_medis_baca_semua_cabang()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
-- Predikat BACA lintas cabang khusus layar Rekam Medis (20261220000000). Lihat kepala migrasi.
declare
  v_header jsonb;
begin
  -- 1. Hanya transaksi baca-saja: di transaksi baca-tulis tidak ada pelebaran apa pun (penulisan tetap per cabang).
  if coalesce(current_setting('transaction_read_only', true), 'off') <> 'on' then
    return false;
  end if;
  -- 2. Hanya pembaca Rekam Medis (header khusus) dan tanpa header cabang operasional.
  v_header := nullif(current_setting('request.headers', true), '')::jsonb;
  if v_header is null or coalesce(v_header->>'x-kamo-baca-rekam-medis', '') <> '1' then
    return false;
  end if;
  if nullif(v_header->>'x-kamo-operational-branch', '') is not null then
    return false;
  end if;
  -- 3. Akun aktif berperan klinik.
  return exists (
    select 1
      from public.profiles p
     where p.id = auth.uid()
       and p.is_active
       and (p.role in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'DOCTOR')
            or (p.role = 'STAFF'
                and exists (select 1
                              from public.user_branches ub
                              join public.branches b on b.id = ub.branch_id
                             where ub.user_id = p.id
                               and b.type in ('KLINIK', 'BOTH')
                               and b.is_active)))
  );
end
$$;

revoke all on function public.rekam_medis_baca_semua_cabang() from public, anon;
grant execute on function public.rekam_medis_baca_semua_cabang() to authenticated, service_role;

alter policy operational_branch_isolation on public.visits
  using ((select public.rekam_medis_baca_semua_cabang())
         or ((branch_id is null) and (legacy_source_key is not null) and (select public.dokter_aktif_baca_impor()))
         or public.user_can_access_branch(branch_id));

alter policy visits_select on public.visits
  using ((select public.rekam_medis_baca_semua_cabang())
         or ((legacy_source_key is not null) and (select public.can_read_legacy_medical_history()))
         or public.user_can_access_branch(branch_id));

alter policy mr_select on public.medical_records
  using ((select public.rekam_medis_baca_semua_cabang())
         or exists (select 1 from public.visits v
                     where v.id = medical_records.visit_id
                       and (((v.legacy_source_key is not null) and (select public.can_read_legacy_medical_history()))
                            or public.user_can_access_branch(v.branch_id))));

drop policy if exists rekam_medis_baca_semua_cabang on public.inpatient_records;
create policy rekam_medis_baca_semua_cabang on public.inpatient_records
  as permissive for select to authenticated
  using ((select public.rekam_medis_baca_semua_cabang()));

do $post$
declare
  v_fn oid := to_regprocedure('public.rekam_medis_baca_semua_cabang()');
begin
  if v_fn is null
     or not (select prosecdef from pg_proc where oid = v_fn)
     or (select provolatile from pg_proc where oid = v_fn) <> 's'
     or (select proconfig from pg_proc where oid = v_fn) is distinct from array['search_path=""']
     or has_function_privilege('anon', v_fn, 'execute')
     or not has_function_privilege('authenticated', v_fn, 'execute') then
    raise exception 'REKAM_MEDIS_SEMUA_CABANG: atribut/ACL fungsi predikat tidak sesuai';
  end if;
  -- WITH CHECK kebijakan visits yang diubah tidak boleh ikut berubah (penulisan tetap per cabang).
  if (select md5(coalesce(pg_get_expr(polwithcheck, polrelid), '')) from pg_policy
       where polrelid = 'public.visits'::regclass and polname = 'operational_branch_isolation') <> '1cee933b8ef2af7756a5514efe9c43ba' then
    raise exception 'REKAM_MEDIS_SEMUA_CABANG: WITH CHECK visits berubah';
  end if;
  -- Setiap USING yang diubah diawali predikat (initplan sekali per pernyataan) dan masih memuat aturan lamanya.
  if (select count(*) from pg_policy pol
       where (pol.polrelid, pol.polname) in (('public.visits'::regclass, 'operational_branch_isolation'),
                                             ('public.visits'::regclass, 'visits_select'),
                                             ('public.medical_records'::regclass, 'mr_select'),
                                             ('public.inpatient_records'::regclass, 'rekam_medis_baca_semua_cabang'))
         and pg_get_expr(pol.polqual, pol.polrelid) like '%rekam_medis_baca_semua_cabang()%') <> 4 then
    raise exception 'REKAM_MEDIS_SEMUA_CABANG: kebijakan baca belum memakai predikat';
  end if;
  if (select count(*) from pg_policy pol
       where pol.polrelid in ('public.visits'::regclass, 'public.medical_records'::regclass)
         and pol.polname in ('operational_branch_isolation', 'visits_select', 'mr_select')
         and pg_get_expr(pol.polqual, pol.polrelid) like '%user_can_access_branch(%') <> 3 then
    raise exception 'REKAM_MEDIS_SEMUA_CABANG: aturan cabang lama hilang dari kebijakan';
  end if;
  if (select polcmd from pg_policy where polrelid = 'public.inpatient_records'::regclass and polname = 'rekam_medis_baca_semua_cabang') <> 'r' then
    raise exception 'REKAM_MEDIS_SEMUA_CABANG: kebijakan inpatient_records bukan SELECT';
  end if;
end
$post$;

notify pgrst, 'reload schema';
