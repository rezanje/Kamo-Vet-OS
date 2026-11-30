-- OKR & Task Manager di dalam Kamo Vet OS (permintaan Aldi, 30 Nov 2026: "mau pindahin dashboard OKR ke ERP, base datanya kan ada
-- semua di ERP, jadi bisa otomatis kasih progres"). Menggantikan Google Sheet "OKR 2026" + Apps Script "Dashboard OKR & Task Manager".
-- apply as ONE transaction (the Supabase CLI runs this file in one; there is no begin/commit in it).
--
-- Isi (semuanya BARU; tidak ada tabel/fungsi lama yang diubah, tidak ada jurnal/uang/stok yang disentuh):
--   * public.okr_objectives   target OKR bulanan per unit (ALL PETSHOP / ALL KLINIK / GROUP / ...)
--   * public.okr_key_results  key result di bawah satu objective
--   * public.okr_tasks        tugas/aktivitas (PIC, status, tenggat, laporan, tautan bukti) di bawah satu key result
--   * public.okr_log          jejak setiap simpan/hapus (isi lama + isi baru), tidak bisa diubah dari aplikasi
--   * fungsi tulis : okr_simpan(jenis, id, data jsonb) dan okr_hapus(jenis, id) — SECURITY DEFINER, klien tidak punya hak tulis tabel
--   * fungsi bantu : okr_boleh() (dipakai kebijakan RLS)
--   * sub-menu Akses Grup laporan.okr (/laporan/okr)
--   * data awal: 19 objective, 55 key result, 161 tugas dari ekspor sheet "OKR 2026" (DATA_OKR / DATA_KR / DATA_TASKS, Sep–Nov 2026)
--
-- SUMBER ANGKA ("Current Value"): kolom `sumber`. 'manual' = diketik orang (nilai_manual). Selain itu = dihitung aplikasi dari fungsi
-- database dashboard_ringkasan_transaksi (Petshop = Kasir + Online + Grosir; Klinik = invoice klinik) untuk bulan objective itu.
-- Daftar sumber di cek constraint di bawah SAMA dengan SUMBER_OKR di src/lib/okr.ts (dites). Menambah sumber = migrasi baru.
-- Data awal: hanya 4 objective November 2026 (ALL PETSHOP & ALL KLINIK: rata-rata transaksi dan jumlah customer) yang otomatis;
-- angka sheet tetap tersimpan di nilai_manual (bisa dipakai lagi dengan mengganti sumber ke Manual). Sep–Okt dan semua key result = manual.
--
-- SIAPA: akun aktif berperan OWNER / ADMIN / ADMIN_UMUM / FINANCE (sama dengan peran yang melihat omzet di Dashboard) boleh melihat,
-- menambah, mengubah, menghapus. ADMIN_ONLINE ditolak. Aturan ini di database (RLS + fungsi), bukan hanya di layar.
-- Hapus objective / key result yang masih punya anak ditolak (hapus anaknya dulu) — tidak ada hapus berantai diam-diam.
--
-- Batal (satu transaksi; data OKR ikut hilang):
--   drop function public.okr_hapus(text, uuid); drop function public.okr_simpan(text, uuid, jsonb);
--   drop table public.okr_tasks, public.okr_key_results, public.okr_objectives, public.okr_log;
--   drop function public.okr_boleh(); drop function clinic_private.okr_actor();
--   delete from role_settings_private.submenu_catalog where id='laporan.okr';
set local lock_timeout = '5s';

do $pre$
begin
  if to_regclass('public.okr_objectives') is not null or to_regclass('public.okr_key_results') is not null
     or to_regclass('public.okr_tasks') is not null or to_regclass('public.okr_log') is not null then
    raise exception 'OKR_DRIFT: tabel OKR sudah ada; periksa urutan migrasi';
  end if;
  if to_regprocedure('admin_online_private.guard_all()') is null or to_regprocedure('admin_online_private.fence_all()') is null
     or to_regprocedure('admin_online_private.deny_admin_online()') is null
     or to_regclass('role_settings_private.submenu_catalog') is null then
    raise exception 'OKR_DRIFT: prasyarat (pagar Admin Online, katalog sub-menu) tidak ada';
  end if;
end $pre$;

-- ───────────── 1. Sub-menu Akses Grup ─────────────
insert into role_settings_private.submenu_catalog(id,module_id) values
('laporan.okr','laporan')
on conflict (id) do nothing;

-- ───────────── 2. Tabel ─────────────
create table public.okr_objectives (
  id uuid primary key default gen_random_uuid(),
  tahun smallint not null check (tahun between 2020 and 2100),
  bulan smallint not null check (bulan between 1 and 12),
  unit text not null check (length(btrim(unit)) between 1 and 60),
  objective text not null check (length(btrim(objective)) between 1 and 300),
  nilai_awal numeric,
  target numeric,
  nilai_manual numeric,
  sumber text not null default 'manual',
  urutan integer not null default 0,
  kode_lama text unique,
  dibuat_oleh uuid,
  dibuat_pada timestamptz not null default now(),
  diubah_oleh uuid,
  diubah_pada timestamptz not null default now(),
  constraint okr_objectives_sumber_ck check (sumber in (
    'manual',
    'petshop_rata_trx', 'petshop_trx', 'petshop_trx_per_hari', 'petshop_omzet', 'petshop_omzet_per_hari', 'petshop_pelanggan', 'petshop_pelanggan_baru',
    'klinik_rata_trx', 'klinik_trx', 'klinik_trx_per_hari', 'klinik_omzet', 'klinik_omzet_per_hari', 'klinik_pelanggan', 'klinik_pelanggan_baru',
    'klinik_kedatangan', 'klinik_kedatangan_per_hari',
    'grup_rata_trx', 'grup_trx', 'grup_omzet', 'grup_pelanggan', 'grup_pelanggan_baru'))
);
create index okr_objectives_periode_ix on public.okr_objectives (tahun, bulan, urutan);
comment on table public.okr_objectives is 'Target OKR bulanan per unit. Tulis hanya lewat okr_simpan/okr_hapus. sumber<>manual = angka berjalan dihitung dari dashboard_ringkasan_transaksi.';

create table public.okr_key_results (
  id uuid primary key default gen_random_uuid(),
  objective_id uuid not null references public.okr_objectives(id) on delete restrict,
  unit text not null check (length(btrim(unit)) between 1 and 60),
  key_result text not null check (length(btrim(key_result)) between 1 and 400),
  nilai_awal numeric,
  target numeric,
  nilai_manual numeric,
  sumber text not null default 'manual',
  urutan integer not null default 0,
  kode_lama text unique,
  dibuat_oleh uuid,
  dibuat_pada timestamptz not null default now(),
  diubah_oleh uuid,
  diubah_pada timestamptz not null default now(),
  constraint okr_key_results_sumber_ck check (sumber in (
    'manual',
    'petshop_rata_trx', 'petshop_trx', 'petshop_trx_per_hari', 'petshop_omzet', 'petshop_omzet_per_hari', 'petshop_pelanggan', 'petshop_pelanggan_baru',
    'klinik_rata_trx', 'klinik_trx', 'klinik_trx_per_hari', 'klinik_omzet', 'klinik_omzet_per_hari', 'klinik_pelanggan', 'klinik_pelanggan_baru',
    'klinik_kedatangan', 'klinik_kedatangan_per_hari',
    'grup_rata_trx', 'grup_trx', 'grup_omzet', 'grup_pelanggan', 'grup_pelanggan_baru'))
);
create index okr_key_results_objective_ix on public.okr_key_results (objective_id, urutan);
comment on table public.okr_key_results is 'Key result di bawah satu objective (bulan = bulan objective-nya). Tulis hanya lewat okr_simpan/okr_hapus.';

create table public.okr_tasks (
  id uuid primary key default gen_random_uuid(),
  tahun smallint not null check (tahun between 2020 and 2100),
  bulan smallint not null check (bulan between 1 and 12),
  key_result_id uuid references public.okr_key_results(id) on delete restrict,
  -- Kode KR di sheet lama untuk tugas yang KR-nya sudah tidak ada di sheet (jejak saja; key_result_id kosong).
  kode_kr_lama text,
  tugas text not null check (length(btrim(tugas)) between 1 and 500),
  pic text check (pic is null or length(btrim(pic)) between 1 and 60),
  status text not null default 'Belum Dimulai' check (status in ('Belum Dimulai', 'Dalam Proses', 'Selesai', 'Tidak selesai')),
  tenggat date,
  -- Tenggat berulang yang bukan tanggal ("Setiap Senin", "Harian", ...).
  tenggat_teks text check (tenggat_teks is null or length(btrim(tenggat_teks)) between 1 and 100),
  laporan text check (laporan is null or length(laporan) <= 4000),
  tautan text check (tautan is null or (length(tautan) <= 1000 and tautan ~* '^https?://')),
  urutan integer not null default 0,
  kode_lama text unique,
  dibuat_oleh uuid,
  dibuat_pada timestamptz not null default now(),
  diubah_oleh uuid,
  diubah_pada timestamptz not null default now()
);
create index okr_tasks_periode_ix on public.okr_tasks (tahun, bulan, urutan);
create index okr_tasks_kr_ix on public.okr_tasks (key_result_id);
comment on table public.okr_tasks is 'Tugas/aktivitas OKR. Bila key_result_id diisi, tahun/bulan = bulan objective KR-nya (ditegakkan okr_simpan). Tulis hanya lewat okr_simpan/okr_hapus.';

create table public.okr_log (
  id bigint generated always as identity primary key,
  jenis text not null check (jenis in ('objective', 'kr', 'tugas')),
  baris_id uuid not null,
  aksi text not null check (aksi in ('tambah', 'ubah', 'hapus')),
  lama jsonb,
  baru jsonb,
  oleh uuid,
  oleh_nama text,
  pada timestamptz not null default now()
);
create index okr_log_baris_ix on public.okr_log (baris_id, pada);
comment on table public.okr_log is 'Jejak simpan/hapus OKR (isi lama dan baru). Hanya ditulis okr_simpan/okr_hapus; tidak bisa diubah dari aplikasi.';

-- ───────────── 3. Siapa boleh ─────────────
-- Peran pemanggil bila boleh memakai OKR, selain itu null.
create function clinic_private.okr_actor() returns text
language plpgsql stable security definer set search_path = '' as $f$
declare v_role text;
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated' then return null; end if;
  select p.role::text into v_role from public.profiles p where p.id = auth.uid() and p.is_active is true;
  if v_role is null or v_role not in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE') then return null; end if;
  return v_role;
end $f$;
revoke all on function clinic_private.okr_actor() from public, anon, authenticated, service_role;

create function public.okr_boleh() returns boolean
language plpgsql stable security definer set search_path = '' as $f$
begin
  return clinic_private.okr_actor() is not null;
end $f$;
comment on function public.okr_boleh() is 'Boleh melihat/mengubah OKR? Akun aktif OWNER/ADMIN/ADMIN_UMUM/FINANCE.';
revoke all on function public.okr_boleh() from public, anon, service_role;
grant execute on function public.okr_boleh() to authenticated;

-- ───────────── 4. Pagar tabel (RLS: baca saja; tulis lewat fungsi) ─────────────
alter table public.okr_objectives enable row level security;
alter table public.okr_key_results enable row level security;
alter table public.okr_tasks enable row level security;
alter table public.okr_log enable row level security;

create policy okr_objectives_baca on public.okr_objectives for select to authenticated using (public.okr_boleh());
create policy okr_key_results_baca on public.okr_key_results for select to authenticated using (public.okr_boleh());
create policy okr_tasks_baca on public.okr_tasks for select to authenticated using (public.okr_boleh());
create policy okr_log_baca on public.okr_log for select to authenticated using (public.okr_boleh());

revoke all on public.okr_objectives, public.okr_key_results, public.okr_tasks, public.okr_log from public, anon, authenticated, service_role;
grant select on public.okr_objectives, public.okr_key_results, public.okr_tasks, public.okr_log to authenticated;

-- ───────────── 5. Fungsi tulis ─────────────
-- okr_simpan(jenis, id, data): id kosong = tambah, terisi = ubah. Mengembalikan id baris.
--   objective : tahun, bulan, unit, objective, nilai_awal, target, nilai_manual, sumber, urutan
--   kr        : objective_id, unit, key_result, nilai_awal, target, nilai_manual, sumber, urutan
--   tugas     : tahun, bulan, key_result_id, tugas, pic, status, tenggat (YYYY-MM-DD), tenggat_teks, laporan, tautan, urutan
-- Kunci yang tidak dikirim saat ubah = tetap (tidak dikosongkan); kunci yang dikirim bernilai null/"" = dikosongkan.
create function public.okr_simpan(p_jenis text, p_id uuid, p_data jsonb) returns uuid
language plpgsql volatile security definer set search_path = '' as $f$
declare
  v_uid uuid := auth.uid();
  v_nama text;
  v_id uuid;
  v_lama jsonb;
  v_baru jsonb;
  d jsonb := coalesce(p_data, '{}'::jsonb);
  v_tahun integer; v_bulan integer;
  v_obj public.okr_objectives%rowtype;
  v_kr public.okr_key_results%rowtype;
  v_tg public.okr_tasks%rowtype;
begin
  perform admin_online_private.deny_admin_online();
  if clinic_private.okr_actor() is null then
    raise exception using errcode = '42501', message = 'OKR_PERAN: OKR hanya untuk Owner, Admin, Admin Umum, dan Finance.';
  end if;
  if jsonb_typeof(d) <> 'object' then
    raise exception using errcode = '22023', message = 'OKR_DATA: data tidak valid.';
  end if;
  select p.full_name into v_nama from public.profiles p where p.id = v_uid;

  if p_jenis = 'objective' then
    if p_id is not null then
      select * into v_obj from public.okr_objectives where id = p_id for update;
      if not found then raise exception using errcode = 'P0002', message = 'OKR_TIDAK_ADA: objective tidak ditemukan.'; end if;
      v_lama := to_jsonb(v_obj);
    end if;
    if p_id is null or d ? 'tahun' then v_obj.tahun := nullif(btrim(d->>'tahun'), '')::smallint; end if;
    if p_id is null or d ? 'bulan' then v_obj.bulan := nullif(btrim(d->>'bulan'), '')::smallint; end if;
    if p_id is null or d ? 'unit' then v_obj.unit := upper(nullif(btrim(d->>'unit'), '')); end if;
    if p_id is null or d ? 'objective' then v_obj.objective := nullif(btrim(d->>'objective'), ''); end if;
    if p_id is null or d ? 'nilai_awal' then v_obj.nilai_awal := nullif(btrim(d->>'nilai_awal'), '')::numeric; end if;
    if p_id is null or d ? 'target' then v_obj.target := nullif(btrim(d->>'target'), '')::numeric; end if;
    if p_id is null or d ? 'nilai_manual' then v_obj.nilai_manual := nullif(btrim(d->>'nilai_manual'), '')::numeric; end if;
    if p_id is null or d ? 'sumber' then v_obj.sumber := coalesce(nullif(btrim(d->>'sumber'), ''), 'manual'); end if;
    if p_id is null or d ? 'urutan' then v_obj.urutan := coalesce(nullif(btrim(d->>'urutan'), '')::integer, 0); end if;
    if v_obj.tahun is null or v_obj.bulan is null or v_obj.unit is null or v_obj.objective is null then
      raise exception using errcode = '22023', message = 'OKR_WAJIB: tahun, bulan, unit, dan objective wajib diisi.';
    end if;
    if p_id is not null and (v_obj.tahun, v_obj.bulan) is distinct from ((v_lama->>'tahun')::smallint, (v_lama->>'bulan')::smallint)
       and exists (select 1 from public.okr_tasks t join public.okr_key_results k on k.id = t.key_result_id where k.objective_id = p_id) then
      raise exception using errcode = '22023', message = 'OKR_BULAN_TERKUNCI: objective ini sudah punya tugas; bulannya tidak bisa dipindah.';
    end if;
    if p_id is null then
      insert into public.okr_objectives(tahun, bulan, unit, objective, nilai_awal, target, nilai_manual, sumber, urutan, dibuat_oleh, diubah_oleh)
      values (v_obj.tahun, v_obj.bulan, v_obj.unit, v_obj.objective, v_obj.nilai_awal, v_obj.target, v_obj.nilai_manual, v_obj.sumber,
              v_obj.urutan, v_uid, v_uid)
      returning * into v_obj;
    else
      update public.okr_objectives set tahun = v_obj.tahun, bulan = v_obj.bulan, unit = v_obj.unit, objective = v_obj.objective,
        nilai_awal = v_obj.nilai_awal, target = v_obj.target, nilai_manual = v_obj.nilai_manual, sumber = v_obj.sumber, urutan = v_obj.urutan,
        diubah_oleh = v_uid, diubah_pada = now()
      where id = p_id returning * into v_obj;
    end if;
    v_id := v_obj.id; v_baru := to_jsonb(v_obj);

  elsif p_jenis = 'kr' then
    if p_id is not null then
      select * into v_kr from public.okr_key_results where id = p_id for update;
      if not found then raise exception using errcode = 'P0002', message = 'OKR_TIDAK_ADA: key result tidak ditemukan.'; end if;
      v_lama := to_jsonb(v_kr);
    end if;
    if p_id is null or d ? 'objective_id' then v_kr.objective_id := nullif(btrim(d->>'objective_id'), '')::uuid; end if;
    if p_id is null or d ? 'unit' then v_kr.unit := upper(nullif(btrim(d->>'unit'), '')); end if;
    if p_id is null or d ? 'key_result' then v_kr.key_result := nullif(btrim(d->>'key_result'), ''); end if;
    if p_id is null or d ? 'nilai_awal' then v_kr.nilai_awal := nullif(btrim(d->>'nilai_awal'), '')::numeric; end if;
    if p_id is null or d ? 'target' then v_kr.target := nullif(btrim(d->>'target'), '')::numeric; end if;
    if p_id is null or d ? 'nilai_manual' then v_kr.nilai_manual := nullif(btrim(d->>'nilai_manual'), '')::numeric; end if;
    if p_id is null or d ? 'sumber' then v_kr.sumber := coalesce(nullif(btrim(d->>'sumber'), ''), 'manual'); end if;
    if p_id is null or d ? 'urutan' then v_kr.urutan := coalesce(nullif(btrim(d->>'urutan'), '')::integer, 0); end if;
    if v_kr.objective_id is null or v_kr.unit is null or v_kr.key_result is null then
      raise exception using errcode = '22023', message = 'OKR_WAJIB: objective, unit, dan key result wajib diisi.';
    end if;
    select o.tahun, o.bulan into v_tahun, v_bulan from public.okr_objectives o where o.id = v_kr.objective_id;
    if not found then raise exception using errcode = '22023', message = 'OKR_TIDAK_ADA: objective induk tidak ditemukan.'; end if;
    if p_id is not null and v_kr.objective_id is distinct from (v_lama->>'objective_id')::uuid
       and exists (select 1 from public.okr_tasks t where t.key_result_id = p_id and (t.tahun, t.bulan) is distinct from (v_tahun, v_bulan)) then
      raise exception using errcode = '22023', message = 'OKR_BULAN_TERKUNCI: key result ini punya tugas di bulan lain; tidak bisa dipindah ke objective bulan berbeda.';
    end if;
    if p_id is null then
      insert into public.okr_key_results(objective_id, unit, key_result, nilai_awal, target, nilai_manual, sumber, urutan, dibuat_oleh, diubah_oleh)
      values (v_kr.objective_id, v_kr.unit, v_kr.key_result, v_kr.nilai_awal, v_kr.target, v_kr.nilai_manual, v_kr.sumber, v_kr.urutan, v_uid, v_uid)
      returning * into v_kr;
    else
      update public.okr_key_results set objective_id = v_kr.objective_id, unit = v_kr.unit, key_result = v_kr.key_result,
        nilai_awal = v_kr.nilai_awal, target = v_kr.target, nilai_manual = v_kr.nilai_manual, sumber = v_kr.sumber, urutan = v_kr.urutan,
        diubah_oleh = v_uid, diubah_pada = now()
      where id = p_id returning * into v_kr;
    end if;
    v_id := v_kr.id; v_baru := to_jsonb(v_kr);

  elsif p_jenis = 'tugas' then
    if p_id is not null then
      select * into v_tg from public.okr_tasks where id = p_id for update;
      if not found then raise exception using errcode = 'P0002', message = 'OKR_TIDAK_ADA: tugas tidak ditemukan.'; end if;
      v_lama := to_jsonb(v_tg);
    end if;
    if p_id is null or d ? 'tahun' then v_tg.tahun := nullif(btrim(d->>'tahun'), '')::smallint; end if;
    if p_id is null or d ? 'bulan' then v_tg.bulan := nullif(btrim(d->>'bulan'), '')::smallint; end if;
    if p_id is null or d ? 'key_result_id' then v_tg.key_result_id := nullif(btrim(d->>'key_result_id'), '')::uuid; end if;
    if p_id is null or d ? 'tugas' then v_tg.tugas := nullif(btrim(d->>'tugas'), ''); end if;
    if p_id is null or d ? 'pic' then v_tg.pic := nullif(btrim(d->>'pic'), ''); end if;
    if p_id is null or d ? 'status' then v_tg.status := coalesce(nullif(btrim(d->>'status'), ''), 'Belum Dimulai'); end if;
    if p_id is null or d ? 'tenggat' then v_tg.tenggat := nullif(btrim(d->>'tenggat'), '')::date; end if;
    if p_id is null or d ? 'tenggat_teks' then v_tg.tenggat_teks := nullif(btrim(d->>'tenggat_teks'), ''); end if;
    if p_id is null or d ? 'laporan' then v_tg.laporan := nullif(btrim(d->>'laporan'), ''); end if;
    if p_id is null or d ? 'tautan' then v_tg.tautan := nullif(btrim(d->>'tautan'), ''); end if;
    if p_id is null or d ? 'urutan' then v_tg.urutan := coalesce(nullif(btrim(d->>'urutan'), '')::integer, 0); end if;
    if v_tg.key_result_id is not null then
      select o.tahun, o.bulan into v_tahun, v_bulan
      from public.okr_key_results k join public.okr_objectives o on o.id = k.objective_id where k.id = v_tg.key_result_id;
      if not found then raise exception using errcode = '22023', message = 'OKR_TIDAK_ADA: key result induk tidak ditemukan.'; end if;
      -- Bulan tugas mengikuti bulan key result-nya.
      v_tg.tahun := v_tahun; v_tg.bulan := v_bulan;
    end if;
    if v_tg.tahun is null or v_tg.bulan is null or v_tg.tugas is null then
      raise exception using errcode = '22023', message = 'OKR_WAJIB: bulan dan isi tugas wajib diisi.';
    end if;
    if p_id is null then
      insert into public.okr_tasks(tahun, bulan, key_result_id, tugas, pic, status, tenggat, tenggat_teks, laporan, tautan, urutan, dibuat_oleh, diubah_oleh)
      values (v_tg.tahun, v_tg.bulan, v_tg.key_result_id, v_tg.tugas, v_tg.pic, v_tg.status, v_tg.tenggat, v_tg.tenggat_teks, v_tg.laporan,
              v_tg.tautan, v_tg.urutan, v_uid, v_uid)
      returning * into v_tg;
    else
      update public.okr_tasks set tahun = v_tg.tahun, bulan = v_tg.bulan, key_result_id = v_tg.key_result_id, tugas = v_tg.tugas, pic = v_tg.pic,
        status = v_tg.status, tenggat = v_tg.tenggat, tenggat_teks = v_tg.tenggat_teks, laporan = v_tg.laporan, tautan = v_tg.tautan,
        urutan = v_tg.urutan, diubah_oleh = v_uid, diubah_pada = now()
      where id = p_id returning * into v_tg;
    end if;
    v_id := v_tg.id; v_baru := to_jsonb(v_tg);

  else
    raise exception using errcode = '22023', message = 'OKR_JENIS: jenis harus objective, kr, atau tugas.';
  end if;

  insert into public.okr_log(jenis, baris_id, aksi, lama, baru, oleh, oleh_nama)
  values (p_jenis, v_id, case when p_id is null then 'tambah' else 'ubah' end, v_lama, v_baru, v_uid, v_nama);
  return v_id;
exception
  when invalid_text_representation or numeric_value_out_of_range or invalid_datetime_format or datetime_field_overflow then
    raise exception using errcode = '22023', message = 'OKR_FORMAT: ada angka atau tanggal yang formatnya tidak valid.';
  when check_violation then
    raise exception using errcode = '22023', message = 'OKR_ISIAN: ada isian yang tidak valid (panjang teks, pilihan sumber/status, bulan, atau tautan harus diawali http).';
end $f$;
comment on function public.okr_simpan(text, uuid, jsonb) is 'Tambah/ubah objective, key result, atau tugas OKR (jejak di okr_log). Hanya OWNER/ADMIN/ADMIN_UMUM/FINANCE aktif.';
revoke all on function public.okr_simpan(text, uuid, jsonb) from public, anon, service_role;
grant execute on function public.okr_simpan(text, uuid, jsonb) to authenticated;

create function public.okr_hapus(p_jenis text, p_id uuid) returns void
language plpgsql volatile security definer set search_path = '' as $f$
declare
  v_uid uuid := auth.uid();
  v_nama text;
  v_lama jsonb;
begin
  perform admin_online_private.deny_admin_online();
  if clinic_private.okr_actor() is null then
    raise exception using errcode = '42501', message = 'OKR_PERAN: OKR hanya untuk Owner, Admin, Admin Umum, dan Finance.';
  end if;
  if p_id is null then raise exception using errcode = '22023', message = 'OKR_DATA: baris yang dihapus tidak dipilih.'; end if;
  select p.full_name into v_nama from public.profiles p where p.id = v_uid;

  if p_jenis = 'objective' then
    select to_jsonb(o) into v_lama from public.okr_objectives o where o.id = p_id for update;
    if v_lama is null then raise exception using errcode = 'P0002', message = 'OKR_TIDAK_ADA: objective tidak ditemukan.'; end if;
    if exists (select 1 from public.okr_key_results k where k.objective_id = p_id) then
      raise exception using errcode = '23503', message = 'OKR_MASIH_DIPAKAI: objective ini masih punya key result. Hapus atau pindahkan key result-nya dulu.';
    end if;
    delete from public.okr_objectives where id = p_id;
  elsif p_jenis = 'kr' then
    select to_jsonb(k) into v_lama from public.okr_key_results k where k.id = p_id for update;
    if v_lama is null then raise exception using errcode = 'P0002', message = 'OKR_TIDAK_ADA: key result tidak ditemukan.'; end if;
    if exists (select 1 from public.okr_tasks t where t.key_result_id = p_id) then
      raise exception using errcode = '23503', message = 'OKR_MASIH_DIPAKAI: key result ini masih punya tugas. Hapus atau pindahkan tugasnya dulu.';
    end if;
    delete from public.okr_key_results where id = p_id;
  elsif p_jenis = 'tugas' then
    select to_jsonb(t) into v_lama from public.okr_tasks t where t.id = p_id for update;
    if v_lama is null then raise exception using errcode = 'P0002', message = 'OKR_TIDAK_ADA: tugas tidak ditemukan.'; end if;
    delete from public.okr_tasks where id = p_id;
  else
    raise exception using errcode = '22023', message = 'OKR_JENIS: jenis harus objective, kr, atau tugas.';
  end if;

  insert into public.okr_log(jenis, baris_id, aksi, lama, baru, oleh, oleh_nama) values (p_jenis, p_id, 'hapus', v_lama, null, v_uid, v_nama);
end $f$;
comment on function public.okr_hapus(text, uuid) is 'Hapus objective (tanpa key result), key result (tanpa tugas), atau tugas OKR; isi lama disimpan di okr_log.';
revoke all on function public.okr_hapus(text, uuid) from public, anon, service_role;
grant execute on function public.okr_hapus(text, uuid) to authenticated;

-- ───────────── 6. Data awal dari sheet "OKR 2026" (ekspor 30 Nov 2026) ─────────────
-- Dibuat oleh skrip dari DATA_OKR / DATA_KR / DATA_TASKS. kode_lama = ID di sheet (OKR-/KR-/TSK-...), jejak asal data.
-- Dilewati: 1 tugas uji coba ("test", TSK-1792659424241). 18 tugas yang KR-nya (atau tanpa KR, "-") sudah dihapus dari sheet tetap dibawa
-- (key_result_id kosong, kode_kr_lama terisi). PIC dirapikan huruf besarnya ("ANDRI"/"Andri" -> "Andri").
insert into public.okr_objectives(kode_lama, tahun, bulan, unit, objective, nilai_awal, target, nilai_manual, sumber, urutan) values
 ('OKR-1790611802859', 2026, 10, 'ALL PETSHOP', 'Rata - rata transaksi / Customer', 62420, 68500, 62853, 'manual', 1),
 ('OKR-1790611802860', 2026, 10, 'ALL PETSHOP', 'Jumlah Customer / Bulan', 13406, 15550, 12395, 'manual', 2),
 ('OKR-1790611802861', 2026, 10, 'ALL KLINIK', 'Rata - rata transaksi / Customer', 374308, 385000, 385752, 'manual', 3),
 ('OKR-1790611802862', 2026, 10, 'ALL KLINIK', 'Jumlah Customer / Bulan', 2059, 2380, 2164, 'manual', 4),
 ('OKR-1790611802801', 2026, 9, 'ALL PETSHOP', 'Rata - rata transaksi / Customer', 64000, 71000, 70000, 'manual', 5),
 ('OKR-1790611802802', 2026, 9, 'ALL PETSHOP', 'Jumlah Customer / Bulan', 13946, 15550, 14946, 'manual', 6),
 ('OKR-1790611802803', 2026, 9, 'ALL KLINIK', 'Rata - rata transaksi / Customer', 371000, 400000, 380000, 'manual', 7),
 ('OKR-1790611802804', 2026, 9, 'ALL KLINIK', 'Jumlah Customer / Bulan', 2279, 2485, 2480, 'manual', 8),
 ('OKR-1790650764062', 2026, 9, 'GROUP', 'Retensi Karyawan Rasio', 94.4, 98, 97.7, 'manual', 9),
 ('OKR-1790650816796', 2026, 9, 'GROUP', 'Cost Rasio', 50, 60, 55, 'manual', 10),
 ('OKR-1790650859156', 2026, 9, 'GROUP', 'Margin Rasio', 50, 60, 55, 'manual', 11),
 ('OKR-1790650928196', 2026, 9, 'GROUP', 'Pemenuhan Karyawan Rasio', 80, 100, 90, 'manual', 12),
 ('OKR-1790650816712', 2026, 10, 'GROUP', 'Cost Rasio', 601, 610, 608, 'manual', 13),
 ('OKR-1790650859113', 2026, 10, 'GROUP', 'Margin Rasio', 4676, 4850, 4800, 'manual', 14),
 ('OKR-1790650928114', 2026, 10, 'GROUP', 'Pemenuhan Karyawan Rasio', 40, 100, 60, 'manual', 15),
 ('OKR-1793637059882', 2026, 11, 'ALL PETSHOP', 'Rata - rata transaksi / Customer', 62853, 68500, 67734, 'petshop_rata_trx', 16),
 ('OKR-1793637104941', 2026, 11, 'ALL PETSHOP', 'Jumlah Customer / Bulan', 14248, 15672, 13012, 'petshop_trx', 17),
 ('OKR-1793637257026', 2026, 11, 'ALL KLINIK', 'Rata - rata transaksi / Customer', 385752, 405040, 284124, 'klinik_rata_trx', 18),
 ('OKR-1793637283715', 2026, 11, 'ALL KLINIK', 'Jumlah Customer / Bulan', 2164, 2380, 2416, 'klinik_trx', 19);

insert into public.okr_key_results(kode_lama, objective_id, unit, key_result, nilai_awal, target, nilai_manual, sumber, urutan)
select v.kode_lama, o.id, v.unit, v.key_result, v.nilai_awal, v.target, v.nilai_manual, 'manual', v.urutan
from (values
 ('KR-1790765647553', 'OKR-1790611802859', 'ALL PETSHOP', 'Peningkatan Jumlah Grooming All Petshop', 891::numeric, 1050::numeric, 962::numeric, 1),
 ('KR-1790826979436', 'OKR-1790611802859', 'ALL PETSHOP', 'Item per Transaksi (IPT) rata-rata grup petshop', 1.6::numeric, 3::numeric, 1.63::numeric, 2),
 ('KR-1790826979437', 'OKR-1790611802859', 'ALL PETSHOP', 'Jumlah paket bundling terjual', 0::numeric, 270::numeric, 171::numeric, 3),
 ('KR-1790826979438', 'OKR-1790611802859', 'ALL PETSHOP', 'Rata-rata basket 3 cabang terendah (BTKM, TKI, CMS)', 50931::numeric, 62000::numeric, 50304::numeric, 4),
 ('KR-1790826979439', 'OKR-1790611802859', 'ALL PETSHOP', 'Penjualan kategori aksesoris per bulan', 7000000::numeric, 35000000::numeric, 16166500::numeric, 5),
 ('KR-1790826979440', 'OKR-1790611802859', 'ALL PETSHOP', 'Jumlah paket bundling aktif dan tersedia di 9 cabang', 0::numeric, 12::numeric, 14::numeric, 6),
 ('KR-1790826979441', 'OKR-1790611802859', 'ALL PETSHOP', 'Voucher cross clinic minimum belanja yang ditukarkan per bulan', 0::numeric, 600::numeric, 15::numeric, 7),
 ('KR-1790826979442', 'OKR-1790611802860', 'ALL PETSHOP', 'Anggota KAMOLOVA CLUB terdaftar (kumulatif)', 0::numeric, 3000::numeric, 32::numeric, 8),
 ('KR-1790826979443', 'OKR-1790611802860', 'ALL PETSHOP', 'Transaksi petshop hasil pengalihan dari klinik (kode voucher lintas unit)', 0::numeric, 300::numeric, 0::numeric, 9),
 ('KR-1790826979444', 'OKR-1790611802860', 'ALL PETSHOP', 'Transaksi hasil reaktivasi WhatsApp customer sekali datang', 0::numeric, 450::numeric, 0::numeric, 10),
 ('KR-1790826979446', 'OKR-1790611802860', 'ALL PETSHOP', 'Transaksi cabang TKI per bulan', 664::numeric, 1200::numeric, 604::numeric, 11),
 ('KR-1790826979447', 'OKR-1790611802860', 'ALL PETSHOP', 'Cabang dengan Google Business Profile lengkap dan rating minimal 4,8 (kumulatif)', 0::numeric, 9::numeric, 6::numeric, 12),
 ('KR-1790826979448', 'OKR-1790611802860', 'ALL PETSHOP', 'Transaksi gabungan cabang MUAR, BTKM, dan CMS per bulan', 3337::numeric, 3900::numeric, 3431::numeric, 13),
 ('KR-1790826979449', 'OKR-1790611802861', 'ALL KLINIK', 'Persentase konsultasi yang disertai penjualan produk VET', 35::numeric, 60::numeric, 275::numeric, 14),
 ('KR-1790826979450', 'OKR-1790611802861', 'ALL KLINIK', 'Paket Wellness terjual per bulan', 0::numeric, 90::numeric, 2::numeric, 15),
 ('KR-1790826979451', 'OKR-1790611802861', 'ALL KLINIK', 'Rata-rata basket 3 klinik terendah (VET CMS, VET SRKN, VET PDRY)', 250000::numeric, 320000::numeric, 0::numeric, 16),
 ('KR-1790826979453', 'OKR-1790611802862', 'ALL KLINIK', 'Customer baru klinik per bulan', 472::numeric, 500::numeric, 465::numeric, 17),
 ('KR-1790826979454', 'OKR-1790611802862', 'ALL KLINIK', 'Anabul ditangani Vet on the Van (kumulatif)', 0::numeric, 150::numeric, 115::numeric, 18),
 ('KR-1790826979455', 'OKR-1790611802862', 'ALL KLINIK', 'Pasien jatuh tempo vaksin atau kontrol yang difollow-up H-3', 0::numeric, 90::numeric, 0::numeric, 19),
 ('KR-1790826979456', 'OKR-1790611802862', 'ALL KLINIK', 'Transaksi gabungan VET CMS dan VET SRKN per bulan', 272::numeric, 480::numeric, 341::numeric, 20),
 ('KR-1790826979457', 'OKR-1790611802859', 'GROUP', 'Total database customer dengan nama dan nomor WhatsApp (kumulatif)', 6589::numeric, 10000::numeric, 9940::numeric, 21),
 ('KR-1790927841678', 'OKR-1790611802859', 'ALL PETSHOP', 'Tebus Creamy 3 pcs (rata2 100rb +)', 2211::numeric, 2500::numeric, 2672::numeric, 22),
 ('KR-1790928875624', 'OKR-1790611802862', 'ALL KLINIK', 'Penambahan jumlah customer baru dari website', 0::numeric, 50::numeric, 1::numeric, 23),
 ('KR-1791269544029', 'OKR-1790611802862', 'ALL KLINIK', 'Drive to Vet GRANADA', 0::numeric, 50::numeric, 4::numeric, 24),
 ('KR-1791468060880', 'OKR-1790611802860', 'ALL PETSHOP', 'Growth Jumlah Customer Panduraya', 900::numeric, 1300::numeric, 992::numeric, 25),
 ('KR-1793639174477', 'OKR-1793637059882', 'ALL PETSHOP', 'Avg Transaksi Toko di atas Rp 68.500 naik dari 2 menjadi 6 dari 9 toko.', 2::numeric, 6::numeric, 4::numeric, 26),
 ('KR-1793639360227', 'OKR-1793637059882', 'ALL PETSHOP', 'Avg transaksi TKI, BTKM, dan CMS naik minimal 15%', 50159::numeric, 57683::numeric, 57126::numeric, 27),
 ('KR-1793699066819', 'OKR-1793637059882', 'ALL PETSHOP', 'Porsi transaksi Rp 100 rb ke atas', 17.1::numeric, 23::numeric, 20::numeric, 28),
 ('KR-1793699272087', 'OKR-1793637059882', 'ALL PETSHOP', 'Porsi transaksi yang pakai paket atau promo', 21.1::numeric, 30::numeric, 3::numeric, 29),
 ('KR-1793699325367', 'OKR-1793637059882', 'ALL PETSHOP', 'Item per transaksi 1,54 ke 1,80', 1.54::numeric, 1.8::numeric, 1722::numeric, 30),
 ('KR-1793699687735', 'OKR-1793637104941', 'ALL PETSHOP', 'Transaksi per hari, semua petshop', 458::numeric, 518::numeric, 448::numeric, 31),
 ('KR-1793699733656', 'OKR-1793637104941', 'ALL PETSHOP', 'Omzet per hari di minggu 2-3 (tanggal 8-21)', 26400000::numeric, 35500000::numeric, 27882233::numeric, 32),
 ('KR-1793700270183', 'OKR-1793637104941', 'ALL PETSHOP', 'Transaksi di hari event (11.11, Black Friday 27 Nov, gajian 28-29 Nov)', 458::numeric, 700::numeric, 0::numeric, 33),
 ('KR-1793700350635', 'OKR-1793637104941', 'ALL PETSHOP', 'Aksi di Google Business Profile petshop (telepon, rute, klik)', 15::numeric, 20::numeric, 12::numeric, 34),
 ('KR-1793700750357', 'OKR-1793637104941', 'GROUP', 'Grooming BTKM dan MUARA dari 37 ke 60', 37::numeric, 60::numeric, 49::numeric, 35),
 ('KR-1793700994048', 'OKR-1793637059882', 'ALL PETSHOP', 'Penjualan kategori aksesoris per bulan', 16166500::numeric, 20000000::numeric, 15682426::numeric, 36),
 ('KR-1793701904020', 'OKR-1793637283715', 'GROUP', 'Input data konsumen asli diatas 90%', 0::numeric, 90::numeric, 85::numeric, 37),
 ('KR-1793750718328', 'OKR-1793637257026', 'ALL KLINIK', 'Pasien diare/muntah yang dites teskit', 24::numeric, 40::numeric, 22::numeric, 38),
 ('KR-1793750763350', 'OKR-1793637059882', 'ALL KLINIK', 'Operasi steril (kastrasi dan OH)', 29::numeric, 58::numeric, 35::numeric, 39),
 ('KR-1793750791041', 'OKR-1793637283715', 'ALL KLINIK', 'Kunjungan per hari, semua klinik', 70::numeric, 80::numeric, 74::numeric, 40),
 ('KR-1793750818313', 'OKR-1793637283715', 'ALL KLINIK', 'Pasien baru', 465::numeric, 535::numeric, 280::numeric, 41),
 ('KR-1793750838264', 'OKR-1793637059882', 'GROUP', 'Pelanggan lama yang datang lagi setelah dihubungi WA menggunakan kode voucher', 0::numeric, 20::numeric, 22::numeric, 42),
 ('KR-1793750861816', 'OKR-1793637257026', 'ALL KLINIK', 'Kunjungan klinik dari voucher petshop', 0::numeric, 100::numeric, 0::numeric, 43),
 ('KR-1793769927138', 'OKR-1793637257026', 'ALL PETSHOP', 'Avg Transaksi Vet SRKN, Ciawi, & PDRY naik 20%', 260884::numeric, 313061::numeric, 219078::numeric, 44),
 ('KR-1793775064344', 'OKR-1793637283715', 'ALL KLINIK', 'Customer Cabang Pelajar pejuang Bandung 15 - 30 Nov', 0::numeric, 50::numeric, 50::numeric, 45),
 ('KR-1793861966165', 'OKR-1793637104941', 'ALL PETSHOP', 'Konsumen Grooming BTKM dan MUARA tercatat nama dan HP 0% ke 100%', 0::numeric, 120::numeric, 13::numeric, 46),
 ('KR-1793862044449', 'OKR-1793637257026', 'ALL KLINIK', 'Klinik Panduraya: paket wellness mulai terjual', 0::numeric, 15::numeric, 0::numeric, 47),
 ('KR-1793862136075', 'OKR-1793637104941', 'GROUP', 'Voucher (dari petshop) ditukar di klinik Panduraya', 0::numeric, 15::numeric, 0::numeric, 48),
 ('KR-1793862381670', 'OKR-1793637059882', 'ALL PETSHOP', 'Equil terjual di Panduraya', 0::numeric, 10::numeric, 0::numeric, 49),
 ('KR-1793862402655', 'OKR-1793637059882', 'ALL PETSHOP', 'Happy Cat terjual di Panduraya', 0::numeric, 10::numeric, 1::numeric, 50),
 ('KR-1793862438712', 'OKR-1793637059882', 'ALL PETSHOP', 'Omset aksesoris di Panduraya', 1950000::numeric, 3000000::numeric, 2112900::numeric, 51),
 ('KR-1793862584808', 'OKR-1793637059882', 'ALL PETSHOP', 'Bundling terjual di Petshop Muara', 0::numeric, 50::numeric, 8::numeric, 52),
 ('KR-1793935762698', 'OKR-1793637059882', 'ALL PETSHOP', 'Voucher Surken untuk pelanggan lama radius satu kilometer', 0::numeric, 100::numeric, 0::numeric, 53),
 ('KR-1794147875768', 'OKR-1793637283715', 'ALL KLINIK', 'Program Followup pasien grooming Granada (target ekor)', 56::numeric, 150::numeric, 9::numeric, 54),
 ('KR-1794189116443', 'OKR-1793637104941', 'ALL PETSHOP', 'Peningkatan All Grooming 962 - 1050', 962::numeric, 1050::numeric, 957::numeric, 55)
) v(kode_lama, kode_okr, unit, key_result, nilai_awal, target, nilai_manual, urutan)
join public.okr_objectives o on o.kode_lama = v.kode_okr;

insert into public.okr_tasks(kode_lama, tahun, bulan, key_result_id, kode_kr_lama, tugas, pic, status, tenggat, tenggat_teks, laporan, tautan, urutan)
select v.kode_lama, v.tahun, v.bulan, k.id, v.kode_kr, v.tugas, v.pic, v.status, v.tenggat, v.tenggat_teks, v.laporan, v.tautan, v.urutan
from (values
 ('TSK-1790826979542', 2026, 10, 'KR-1790826979446', 'Melakukan kunjungan lapangan ke cabang TKI', 'Faizal', 'Selesai', '2026-08-13'::date, null, null, null, 1),
 ('TSK-1790826979502', 2026, 10, 'KR-1790826979457', 'Menetapkan syarat keikutsertaan berupa mengikuti akun Instagram dan mengisi data', 'Andri', 'Selesai', '2026-08-14'::date, null, null, null, 2),
 ('TSK-1790826979534', 2026, 10, 'KR-1790826979458', 'Menyusun naskah permintaan data yang dikaitkan dengan pendaftaran KAMOLOVA CLUB', 'Faizal', 'Selesai', '2026-10-21'::date, null, null, null, 3),
 ('TSK-1790826979541', 2026, 10, 'KR-1790826979448', 'Menurunkan target OKR ke 9 cabang petshop dan 8 klinik secara proporsional', 'Faizal', 'Selesai', '2026-10-21'::date, null, null, null, 4),
 ('TSK-1790826979470', 2026, 10, 'KR-1790826979443', 'Merancang voucher lintas unit: nilai potongan, syarat belanja minimum, dan masa berlaku 7 hari', 'Andri', 'Selesai', '2026-08-18'::date, null, null, null, 5),
 ('TSK-1790826979471', 2026, 10, 'KR-1790826979443', 'Menetapkan kode unik per cabang klinik untuk keperluan penelusuran', 'Andri', 'Selesai', '2026-08-18'::date, null, null, null, 6),
 ('TSK-1790826979472', 2026, 10, 'KR-1790826979443', 'Memastikan isi voucher bebas dari produk Zona Merah', 'Faizal', 'Selesai', '2026-08-18'::date, null, null, null, 7),
 ('TSK-1790826979543', 2026, 10, 'KR-1790826979446', 'Memetakan kompetitor radius 1 kilometer beserta perbandingan harga lima produk terlaris', 'Faizal', 'Selesai', '2026-08-19'::date, null, null, null, 8),
 ('TSK-1790826979464', 2026, 10, 'KR-1790826979442', 'Menyusun katalog penukaran poin yang seluruhnya berasal dari produk Zona Hijau', 'Andri', 'Selesai', '2026-08-21'::date, null, null, null, 9),
 ('TSK-1790826979488', 2026, 10, 'KR-1790765647553', 'Memverifikasi tidak ada produk Zona Merah dalam paket berdiskon', 'Faizal', 'Selesai', '2026-08-21'::date, null, null, null, 10),
 ('TSK-1790826979495', 2026, 10, 'KR-1790826979457', 'Menetapkan mekanik yang mensyaratkan pendaftaran nomor WhatsApp untuk ikut', 'Andri', 'Selesai', '2026-08-21'::date, null, null, null, 11),
 ('TSK-1790826979562', 2026, 10, 'KR-1790826979441', 'Menetapkan ambang belanja minimum Rp 100.000 dan syarat minimal Rp 25.000 dari Zona Hijau', 'Andri', 'Selesai', '2026-10-21'::date, null, 'Voucher diskon 10% untuk minimal belanja 100k, Khusus customer vaksin bulan Oktober', 'https://drive.google.com/file/d/1F20ic8Y2at0IzvICLqGH_XK4yxOWQI6N/view?usp=drivesdk', 12),
 ('TSK-1790826979563', 2026, 10, 'KR-1790826979441', 'Menetapkan barang hadiah Zona Hijau berharga pokok maksimum Rp 8.550', 'Andri', 'Selesai', '2026-08-21'::date, null, null, null, 13),
 ('TSK-1790826979568', 2026, 10, 'KR-1790826979439', 'Menetapkan 30 nomor barang aksesoris terlaris yang wajib selalu tersedia di 9 cabang', 'Faizal', 'Selesai', '2026-10-14'::date, null, null, null, 14),
 ('TSK-1790826979466', 2026, 10, 'KR-1790826979442', 'Menyosialisasikan program kepada seluruh Kepala Toko dan Admin Klinik melalui sesi daring 60 menit', 'Andri', 'Selesai', '2026-08-24'::date, null, null, null, 15),
 ('TSK-1790826979479', 2026, 10, 'KR-1790826979444', 'Menyusun naskah pesan yang menyebut nama anabul', 'Andri', 'Selesai', '2026-08-24'::date, null, null, null, 16),
 ('TSK-1790826979569', 2026, 10, 'KR-1790826979439', 'Menetapkan titik pemesanan ulang dan stok pengaman untuk 30 nomor barang tersebut', 'Faizal', 'Selesai', '2026-10-14'::date, null, null, null, 17),
 ('TSK-1790826979570', 2026, 10, 'KR-1790826979439', 'Menetapkan tata letak area display aksesoris di jalur menuju kasir', 'Faizal', 'Selesai', '2026-10-14'::date, null, null, null, 18),
 ('TSK-1790826979571', 2026, 10, 'KR-1790826979439', 'Memasukkan minimal tiga aksesoris ke dalam paket bundling', 'Faizal', 'Selesai', '2026-10-14'::date, null, null, null, 19),
 ('TSK-1790826979564', 2026, 10, 'KR-1790826979441', 'Menetapkan kode unik per jalur distribusi dan masa berlaku 14 hari', 'Andri', 'Selesai', '2026-10-14'::date, null, '- Kode Voucher Khusus pembeli Produk premium di garanada
- Kode Voucher Grooming, Konsul  khusus dari CS', null, 20),
 ('TSK-1790826979576', 2026, 10, 'KR-1790826979449', 'Menambahkan kolom rekomendasi produk perawatan di rumah pada lembar terapi', 'Faizal', 'Selesai', '2026-10-14'::date, null, null, null, 21),
 ('TSK-1790826979480', 2026, 10, 'KR-1790826979444', 'Menerbitkan kode voucher unik untuk gelombang pertama', 'Andri', 'Selesai', '2026-08-26'::date, null, null, null, 22),
 ('TSK-1790826979481', 2026, 10, 'KR-1790826979444', 'Mengirim gelombang pertama, sekitar 1.150 kontak', 'Andri', 'Selesai', '2026-08-27'::date, null, null, null, 23),
 ('TSK-1790826979565', 2026, 10, 'KR-1790826979441', 'Mendistribusikan voucher melalui tiga jalur yang ditetapkan', 'Andri', 'Selesai', '2026-10-14'::date, null, 'Jalur VOTV
Jalur CS
Jalur Promo Vaksin', null, 24),
 ('TSK-1790826979566', 2026, 10, 'KR-1790826979441', 'Menetapkan prosedur pencatatan penukaran voucher di kasir', 'Faizal', 'Selesai', '2026-10-14'::date, null, null, null, 25),
 ('TSK-1790826979577', 2026, 10, 'KR-1790826979449', 'Menyusun daftar rekomendasi baku untuk sepuluh keluhan yang paling sering ditemui', 'Faizal', 'Selesai', '2026-10-14'::date, null, null, null, 26),
 ('TSK-1790826979578', 2026, 10, 'KR-1790826979449', 'Menempatkan display produk perawatan di rumah pada ruang tunggu 9 klinik', 'Andri', 'Tidak selesai', '2026-10-14'::date, null, null, null, 27),
 ('TSK-1790826979579', 2026, 10, 'KR-1790826979449', 'Melatih seluruh dokter dan Admin Klinik melalui sesi 60 menit', 'Faizal', 'Selesai', '2026-10-14'::date, null, null, null, 28),
 ('TSK-1790826979572', 2026, 10, 'KR-1790826979439', 'Memasang display aksesoris di 9 cabang', 'Faizal', 'Selesai', '2026-10-14'::date, null, null, null, 29),
 ('TSK-1790826979507', 2026, 10, 'KR-1790826979450', 'Menyusun isi tiga paket dengan nilai di atas Rp 400.000 per paket', 'Faizal', 'Selesai', '2026-10-14'::date, null, null, null, 30),
 ('TSK-1790826979508', 2026, 10, 'KR-1790826979450', 'Menetapkan harga paket dengan marjin dihitung hanya dari komponen produk dan Bahan Medis Habis Pakai', 'Faizal', 'Selesai', '2026-10-14'::date, null, null, null, 31),
 ('TSK-1790826979514', 2026, 10, 'KR-1790826979452', 'Menyusun paket vaksin berseri untuk kucing dan anjing beserta harga paket', 'Andri', 'Selesai', '2026-10-14'::date, null, null, null, 32),
 ('TSK-1790826979509', 2026, 10, 'KR-1790826979450', 'Menyusun prosedur penawaran oleh Admin Klinik pada saat pendaftaran', 'Faizal', 'Selesai', '2026-10-14'::date, null, null, null, 33),
 ('TSK-1790826979510', 2026, 10, 'KR-1790826979450', 'Melatih seluruh Admin Klinik melalui sesi 60 menit', 'Faizal', 'Selesai', '2026-10-14'::date, null, null, null, 34),
 ('TSK-1790826979517', 2026, 10, 'KR-1790826979452', 'Menyusun materi penjelasan satu halaman untuk Admin Klinik', 'Andri', 'Selesai', '2026-10-14'::date, null, null, null, 35),
 ('TSK-1790826979520', 2026, 10, 'KR-1790826979455', 'Menyusun naskah pengingat vaksin dan kontrol yang dikirim tiga hari sebelum jatuh tempo', 'Andri', 'Selesai', '2026-10-14'::date, null, null, null, 36),
 ('TSK-1790826979546', 2026, 10, 'KR-1790826979456', 'Melakukan kunjungan lapangan ke VET CMS dan VET SRKN', 'Faizal', 'Selesai', '2026-09-04'::date, null, null, null, 37),
 ('TSK-1790826979512', 2026, 10, 'KR-1790826979450', 'Memasang materi penjelasan paket di ruang tunggu 9 klinik', 'Andri', 'Selesai', '2026-10-14'::date, null, 'Cetak poster paket wellnes dan di tempatkan di area admin', null, 38),
 ('TSK-1790826979518', 2026, 10, 'KR-1790826979452', 'Melatih Admin Klinik menawarkan paket berseri dan bukan vaksin tunggal', 'Faizal', 'Selesai', '2026-10-14'::date, null, null, null, 39),
 ('TSK-1790826979521', 2026, 10, 'KR-1790826979460', 'Menyusun naskah pengingat pembelian ulang untuk segmen repack dan bulk', 'Andri', 'Selesai', '2026-10-14'::date, null, 'Memfollowup custome rkhusus panduraya mulai dari collect data penjualan setiap user agar kita bisa menyiapkan produk yang biasa di beli', null, 40),
 ('TSK-1790826979482', 2026, 10, 'KR-1790826979444', 'Merekap tingkat penukaran gelombang pertama dan memperbaiki naskah', 'Andri', 'Selesai', '2026-09-09'::date, null, null, null, 41),
 ('TSK-1790826979522', 2026, 10, 'KR-1790826979460', 'Menyusun naskah pengingat pembelian ulang pakan kemasan per ukuran', 'Andri', 'Selesai', '2026-10-14'::date, null, null, null, 42),
 ('TSK-1790826979523', 2026, 10, 'KR-1790826979460', 'Menetapkan batas maksimum dua pesan pemasaran per pelanggan per bulan', 'Andri', 'Tidak selesai', '2026-10-14'::date, null, null, null, 43),
 ('TSK-1790826979539', 2026, 10, 'KR-1790826979436', 'Melatih 9 Kepala Toko mengenai penawaran tambahan dan penanganan keberatan harga', 'Faizal', 'Selesai', '2026-10-14'::date, null, null, null, 44),
 ('TSK-1790826979524', 2026, 10, 'KR-1790826979455', 'Menetapkan penarikan daftar pasien jatuh tempo setiap pagi dari sistem klinik', 'Faizal', 'Tidak selesai', '2026-10-14'::date, null, null, null, 45),
 ('TSK-1790826979525', 2026, 10, 'KR-1790826979455', 'Menetapkan log follow-up Admin Klinik dengan hasil dijawab, tidak dijawab, atau dijadwalkan', 'Faizal', 'Tidak selesai', '2026-10-14'::date, null, null, null, 46),
 ('TSK-1790826979483', 2026, 10, 'KR-1790826979444', 'Mengirim gelombang kedua', 'Andri', 'Selesai', '2026-09-17'::date, null, null, null, 47),
 ('TSK-1790826979559', 2026, 10, 'KR-1790826979447', 'Memasang kode QR permintaan ulasan di meja kasir 9 cabang', 'Andri', 'Selesai', '2026-09-21'::date, null, null, null, 48),
 ('TSK-1790826979500', 2026, 10, 'KR-1790826979445', 'Mengevaluasi gelombang pertama dan menyesuaikan mekanik gelombang kedua', 'Andri', 'Tidak selesai', '2026-10-14'::date, null, null, null, 49),
 ('TSK-1790826979557', 2026, 10, 'KR-1790826979447', 'Melengkapi data profil Google Business Profile 9 cabang', 'Andri', 'Selesai', '2026-09-30'::date, null, null, null, 50),
 ('TSK-1791156282752', 2026, 10, 'KR-1790765647553', 'program loyalti grooming', 'Andri', 'Selesai', '2026-10-04'::date, null, null, null, 51),
 ('TSK-1790826979477', 2026, 10, 'KR-1790826979443', 'Meninjau nilai voucher apabila tingkat penukaran berada di bawah 15 persen', 'Andri', 'Selesai', '2026-10-14'::date, null, 'Penukaran hanya 1%', null, 52),
 ('TSK-1791159971756', 2026, 10, 'KR-1790927841678', 'Request Creamy 3pcs untuk dibagi ke petshop', 'Andri', 'Selesai', '2026-10-05'::date, null, null, null, 53),
 ('TSK-1791160053927', 2026, 10, 'KR-1790927841678', 'Buat inputan promo Creamy 3 pcs', 'Andri', 'Selesai', '2026-10-05'::date, null, null, null, 54),
 ('TSK-1791171397086', 2026, 10, 'KR-1791171344943', 'Buat sistem followup ucapan terimakasih atas kunjungan pasine ke klinik', 'Andri', 'Selesai', '2026-10-05'::date, null, null, null, 55),
 ('TSK-1790765822666', 2026, 10, 'KR-1790765647553', 'Audit dan Nilai Kualitas Grooming All Petshop', 'Faizal', 'Tidak selesai', '2026-10-09'::date, null, null, null, 56),
 ('TSK-1791171477087', 2026, 10, 'KR-1790826979450', 'Meeting dengan dokter untuk checklist dan sosialisasi Paket wellness', 'Faizal', 'Selesai', '2026-10-09'::date, null, null, 'https://drive.google.com/file/d/1oEdOIcYuzqJW_ICz9DiSBU6ikTtetVmE/view?usp=drivesdk', 57),
 ('TSK-1791340131024', 2026, 10, 'KR-1790765647553', 'Brief Karyawan untuk garansi kepuasan grooming wajib di cek saat serah terima', 'Faizal', 'Selesai', '2026-10-09'::date, null, null, null, 58),
 ('TSK-1791468156956', 2026, 10, 'KR-1791468060880', 'Membuat List Produk Baru dari Pesaing dan Kebutuhan Customer', 'Andri', 'Selesai', '2026-10-12'::date, null, null, null, 59),
 ('TSK-1790826979465', 2026, 10, 'KR-1790826979442', 'Mencetak dan mendistribusikan materi Point of Purchase ke 18 titik layanan', 'Andri', 'Tidak selesai', '2026-10-14'::date, null, null, null, 60),
 ('TSK-1790826979487', 2026, 10, 'KR-1790826979440', 'Menyusun 12 paket dengan nilai di atas Rp 71.000 per paket', 'Faizal', 'Selesai', '2026-10-14'::date, null, null, null, 61),
 ('TSK-1790826979489', 2026, 10, 'KR-1790826979437', 'Membuat kartu naskah penawaran ukuran saku untuk kasir', 'Faizal', 'Tidak selesai', '2026-10-14'::date, null, null, null, 62),
 ('TSK-1790826979490', 2026, 10, 'KR-1790826979437', 'Menetapkan tata letak display paket di area kasir 9 cabang', 'Faizal', 'Selesai', '2026-10-14'::date, null, null, null, 63),
 ('TSK-1790826979491', 2026, 10, 'KR-1790826979437', 'Melatih 9 Kepala Toko melalui sesi daring 90 menit', 'Faizal', 'Selesai', '2026-10-14'::date, null, null, null, 64),
 ('TSK-1790826979547', 2026, 10, 'KR-1790826979451', 'Menyusun rencana penambahan keragaman layanan dan jam poli kedua klinik', 'Faizal', 'Tidak selesai', '2026-10-14'::date, null, null, null, 65),
 ('TSK-1790826979573', 2026, 10, 'KR-1790826979439', 'Menghentikan pemesanan ulang 105 nomor barang lambat bergerak', 'Faizal', 'Selesai', '2026-10-14'::date, null, null, null, 66),
 ('TSK-1791468183231', 2026, 10, 'KR-1791468060880', 'Membuat Plan order dan order produk list dari Andri', 'Faizal', 'Selesai', '2026-10-14'::date, null, null, null, 67),
 ('TSK-1790826979484', 2026, 10, 'KR-1790826979444', 'Mengirim gelombang ketiga', 'Andri', 'Selesai', '2026-10-15'::date, null, null, 'https://drive.google.com/file/d/1ffax9igJN3JBYXyg6_9DZ4HfMPfHHoPG/view?usp=drivesdk', 68),
 ('TSK-1790826979503', 2026, 10, 'KR-1790826979454', 'Menyiapkan jadwal dokter dan paramedis per titik tanpa mengurangi kapasitas klinik cabang', 'Faizal', 'Selesai', '2026-10-15'::date, null, null, null, 69),
 ('TSK-1791468219085', 2026, 10, 'KR-1791468060880', 'Menyediakan budget 50jt untuk order list produk ANDRI', 'Nisa', 'Tidak selesai', '2026-10-16'::date, null, null, null, 70),
 ('TSK-1790826979467', 2026, 10, 'KR-1790826979442', 'Menetapkan target perekrutan anggota bulanan per cabang dan menempelkannya di area staf', 'Faizal', 'Selesai', '2026-10-21'::date, null, null, null, 71),
 ('TSK-1790826979473', 2026, 10, 'KR-1790826979443', 'Mencetak dan mendistribusikan voucher ke 9 klinik', 'Andri', 'Selesai', '2026-10-21'::date, null, null, 'https://drive.google.com/file/d/1A6UWf8q4Kye5DtBzYuJFGNySyx763YNg/view?usp=drivesdk', 72),
 ('TSK-1790826979474', 2026, 10, 'KR-1790826979443', 'Melatih Admin Klinik menyerahkan voucher kepada setiap pasien yang selesai konsultasi', 'Faizal', 'Selesai', '2026-10-21'::date, null, null, null, 73),
 ('TSK-1790826979475', 2026, 10, 'KR-1790826979443', 'Menetapkan prosedur pencatatan kode voucher di kasir petshop saat penukaran', 'Faizal', 'Selesai', '2026-10-21'::date, null, null, null, 74),
 ('TSK-1790826979574', 2026, 10, 'KR-1790826979439', 'Menjalankan promo pembersihan stok untuk nomor barang lambat bergerak', 'Andri', 'Tidak selesai', '2026-10-28'::date, null, null, null, 75),
 ('TSK-1790826979533', 2026, 10, null, 'Menerbitkan prosedur pencatatan nama dan nomor WhatsApp untuk setiap transaksi', 'Faizal', 'Selesai', '2026-11-10'::date, null, null, null, 76),
 ('TSK-1790826979485', 2026, 10, 'KR-1790826979460', 'Mengirim gelombang keempat', 'Andri', 'Tidak selesai', '2026-11-12'::date, null, null, null, 77),
 ('TSK-1790826979549', 2026, 10, 'KR-1790826979446', 'Menetapkan keputusan lanjutan atas cabang TKI: melanjutkan investasi atau menggabungkan operasi', 'Faizal', 'Belum Dimulai', '2026-11-30'::date, null, null, null, 78),
 ('TSK-1790826979496', 2026, 10, 'KR-1790826979445', 'Menyampaikan kebutuhan stok kepada Manajer Operasional dan Penjualan', 'Andri', 'Tidak selesai', '2026-10-21'::date, null, null, null, 79),
 ('TSK-1790826979498', 2026, 10, 'KR-1790826979457', 'Mengumpulkan data peserta dan menyerahkannya ke database', 'Andri', 'Selesai', null::date, '2 hari setelah tiap event', null, null, 80),
 ('TSK-1790826979505', 2026, 10, 'KR-1790826979457', 'Menyerahkan data peserta kepada Manajer Operasional dan Penjualan untuk dimasukkan ke database', 'Andri', 'Selesai', null::date, '2 hari setelah tiap titik', null, null, 81),
 ('TSK-1790826979499', 2026, 10, 'KR-1790826979445', 'Menyusun laporan hasil per event: pengunjung, transaksi, omset, dan data terkumpul', 'Andri', 'Belum Dimulai', null::date, '3 hari setelah tiap event', null, null, 82),
 ('TSK-1790826979497', 2026, 10, 'KR-1790826979445', 'Menyiapkan stok dan tenaga tambahan untuk tiap event', 'Faizal', 'Dalam Proses', null::date, '7 hari sebelum tiap event', null, null, 83),
 ('TSK-1790826979560', 2026, 10, 'KR-1790826979447', 'Membalas seluruh ulasan, termasuk ulasan negatif, paling lambat dua kali 24 jam', 'Andri', 'Selesai', null::date, 'Harian', null, null, 84),
 ('TSK-1790826979537', 2026, 10, 'KR-1790826979436', 'Menjalankan briefing pagi 10 menit dan laporan closing sore di 9 cabang', 'Faizal', 'Selesai', '2026-10-14'::date, null, null, null, 85),
 ('TSK-1790826979545', 2026, 10, 'KR-1790826979438', 'Melakukan pendampingan penawaran tambahan di BTKM, TKI, dan CMS, satu hari penuh per cabang', 'Faizal', 'Dalam Proses', null::date, 'Setiap bulan', null, null, 86),
 ('TSK-1790826979561', 2026, 10, 'KR-1790826979445', 'Menyertakan minimal empat konten per bulan yang menampilkan cabang TKI, MUAR, dan BTKM', 'Andri', 'Belum Dimulai', null::date, 'Setiap bulan', null, null, 87),
 ('TSK-1790826979538', 2026, 10, 'KR-1790826979458', 'Melakukan pemeriksaan mendadak ke dua cabang untuk memastikan prosedur berjalan', 'Faizal', 'Dalam Proses', null::date, 'Setiap minggu', null, null, 88),
 ('TSK-1790826979468', 2026, 10, 'KR-1790826979442', 'Mengumumkan peringkat perolehan anggota per cabang di grup WhatsApp manajemen', 'Andri', 'Belum Dimulai', null::date, 'Setiap Senin', null, null, 89),
 ('TSK-1790826979476', 2026, 10, 'KR-1790826979443', 'Merekap tingkat penukaran voucher per klinik', 'Faizal', 'Belum Dimulai', null::date, 'Setiap Senin', null, null, 90),
 ('TSK-1790826979513', 2026, 10, 'KR-1790826979451', 'Merekap penjualan paket per klinik', 'Faizal', 'Dalam Proses', null::date, 'Setiap Senin', null, null, 91),
 ('TSK-1790826979526', 2026, 10, 'KR-1790826979455', 'Merekap kepatuhan follow-up per klinik dan menindaklanjuti klinik di bawah 70 persen', 'Faizal', 'Belum Dimulai', null::date, 'Setiap Senin', null, null, 92),
 ('TSK-1790826979581', 2026, 10, 'KR-1790826979449', 'Merekap tingkat pengisian kolom rekomendasi dan tingkat attachment per klinik', 'Faizal', 'Belum Dimulai', null::date, 'Setiap Senin', null, null, 93),
 ('TSK-1790826979548', 2026, 10, 'KR-1790826979448', 'Meninjau capaian keenam unit terhadap target bulanan', 'Faizal', 'Selesai', '2026-10-21'::date, null, null, null, 94),
 ('TSK-1790826979555', 2026, 10, 'KR-1790826979461', 'Merekap turnover bulanan dan pola alasan keluar', 'Faizal', 'Selesai', '2026-10-21'::date, null, 'https://docs.google.com/spreadsheets/d/1VsVfy_cW7BmDgu4oAV8FZedVuaR4AuHOBL0_rT_6tKE/edit?gid=1221378141#gid=1221378141', null, 95),
 ('TSK-1790826979567', 2026, 10, 'KR-1790826979441', 'Meninjau tingkat penukaran dan pergerakan basket, serta mengusulkan penghentian apabila basket tidak bergerak', 'Andri', 'Tidak selesai', '2026-10-21'::date, null, 'Per cabang		
Cabang	Klaim	Total Belanja
CIAW	3	501.000
GRND	3	576.000
PDRY	2	216.000
CMGG	1	152.000
CMS	1	105.000
VET GRLG	1	357.000
TOTAL	11	1.907.000', null, 96),
 ('TSK-1790826979575', 2026, 10, 'KR-1790826979439', 'Merekap penjualan kategori aksesoris per cabang', 'Faizal', 'Selesai', '2026-10-21'::date, null, null, null, 97),
 ('TSK-1790826979582', 2026, 10, 'KR-1790826979449', 'Meninjau daftar rekomendasi baku berdasarkan keluhan yang paling sering muncul', 'Faizal', 'Selesai', '2026-10-21'::date, null, '311/1925 = 16%', null, 98),
 ('TSK-1790826979556', 2026, 10, 'KR-1790826979445', 'Menyusun kalender konten bulanan berisi 20 konten dengan bauran yang ditetapkan', 'Andri', 'Belum Dimulai', null::date, 'Tanggal 25 setiap bulan', null, null, 99),
 ('TSK-1790826979504', 2026, 10, 'KR-1790826979453', 'Membekali setiap peserta dengan voucher belanja petshop berlaku 7 hari', 'Andri', 'Selesai', null::date, 'Tiap pelaksanaan', null, null, 100),
 ('TSK-1791885453583', 2026, 10, 'KR-1791468060880', 'POP Promosi', 'Andri', 'Selesai', '2026-10-15'::date, null, null, 'https://drive.google.com/file/d/1MtjAZX7AHcvLOsdUJRkl9dlFN-S2cXbi/view?usp=drivesdk', 101),
 ('TSK-1792375854484', 2026, 10, 'KR-1791468060880', 'Bazar Panduraya', 'Andri', 'Selesai', '2026-10-16'::date, null, null, 'https://drive.google.com/file/d/1KvYk0z7cDz62a6RXpHJrHxf-PtYnOn6M/view?usp=drivesdk', 102),
 ('TSK-1792551856816', 2026, 10, 'KR-1790826979450', 'Membuat marketing Kit Wellness', 'Andri', 'Tidak selesai', '2026-10-28'::date, null, null, null, 103),
 ('TSK-1792730348233', 2026, 10, 'KR-1790765647553', 'Buat Voucher Khusus pembelian produk premium', 'Andri', 'Selesai', '2026-10-01'::date, null, null, null, 105),
 ('TSK-1793153177789', 2026, 10, 'KR-1791269544029', 'Iklan program diskon konsultasi granada', 'Andri', 'Selesai', '2026-10-28'::date, null, null, null, 106),
 ('TSK-1793153335985', 2026, 10, 'KR-1791269544029', 'Iklan program diskon konsultasi granada', 'Andri', 'Selesai', '2026-10-28'::date, null, null, null, 107),
 ('TSK-1793700607807', 2026, 11, 'KR-1793699066819', 'Hadiah belanja Rp 100 rb ke atas (misalnya free ANC Creamy), info dipasang di kasir dan rak', 'Andri', 'Selesai', '2026-11-07'::date, null, 'Baru di infokan ke cabang Panduray saja', null, 108),
 ('TSK-1793700644615', 2026, 11, 'KR-1793699272087', 'Bikin paket bundling pasir + makanan kering dan makanan + snack di tiap toko', 'Andri', 'Selesai', '2026-11-07'::date, null, 'Bundling sudha tersdia di semua toko', null, 109),
 ('TSK-1793700668086', 2026, 11, 'KR-1793699272087', 'Pasang POP paket di rak dan kasir', 'Andri', 'Selesai', '2026-11-10'::date, null, 'Pricelist paket sudah di pasang', null, 110),
 ('TSK-1793700846824', 2026, 11, 'KR-1793700270183', 'Promo 11.11 dan materinya', 'Andri', 'Selesai', '2026-11-10'::date, null, 'proo B1G1 selesai', null, 111),
 ('TSK-1793701473893', 2026, 11, 'KR-1793700750357', 'Promo buy1 get1 tgl 11 November, Pastikan tim toko tidak ada yang libur', 'Faizal', 'Selesai', '2026-11-09'::date, null, null, null, 112),
 ('TSK-1793751509391', 2026, 11, 'KR-1794189116443', 'POP Promosi Promo grooming B1G1', 'Andri', 'Selesai', '2026-11-04'::date, null, null, null, 113),
 ('TSK-1793751547062', 2026, 11, 'KR-1794189116443', 'Video Reels UGC untuk promo grooming B1G1', 'Andri', 'Selesai', '2026-11-07'::date, null, 'Masih proses editing oleh staff creative', null, 114),
 ('TSK-1793758699133', 2026, 11, 'KR-1793699066819', 'Menyampaikan ke auditor chandra untuk audit setiap transkasi mendekati 100k, untuk di tawarkan upselling', 'Andri', 'Selesai', '2026-11-07'::date, null, 'sudah brief chandra ketika meeting monthly 05 November 2026', null, 115),
 ('TSK-1793758917658', 2026, 11, 'KR-1793639174477', 'Brief chandra agar kasir menawarkan 1 produk tambahan di setiap transaksi (pouch, snack, pasir)', 'Andri', 'Selesai', '2026-11-06'::date, null, null, null, 116),
 ('TSK-1793759845770', 2026, 11, 'KR-1793699687735', 'Struk klinik dapat voucher belanja petshop', 'Andri', 'Selesai', '2026-11-07'::date, null, null, null, 117),
 ('TSK-1793759928575', 2026, 11, 'KR-1793699733656', 'Promo minggu lesu 8-21 Nov: paket bundling dan hadiah belanja minimal Rp 100 rb', 'Andri', 'Selesai', '2026-11-07'::date, null, 'Promo baru berlaku di cabang Granada untuk diskon mingguan', null, 118),
 ('TSK-1793759963706', 2026, 11, 'KR-1793699733656', 'Broadcast WA promo minggu lesu ke pembeli yang tercatat', 'Andri', 'Tidak selesai', '2026-11-06'::date, null, null, null, 119),
 ('TSK-1793759992792', 2026, 11, 'KR-1793699733656', 'Cek omzet harian minggu 2-3 per toko tiap Senin, toko yang di bawah target ditambah promo', 'Andri', 'Selesai', '2026-11-09'::date, null, 'Omzet 15 hari	449.211.360
Omzet per hari Minggu 1	32.307.643
Omzet per hari Minggu 2	27.882.233
Perubahan omzet per hari	-13,7%
Transaksi per hari M1 ke M2	452 ke 410
Diskon terhadap omzet M1 ke M2	2,9% ke 4,2%
Cabang turun	8 dari 9
Kekurangan gabungan per hari	4.523.555
Kekurangan gabungan per 30 hari	135.706.650', null, 120),
 ('TSK-1793760128649', 2026, 11, 'KR-1793700270183', 'Broadcast WA H-1 setiap event', 'Andri', 'Selesai', '2026-11-10'::date, null, null, null, 121),
 ('TSK-1793760169699', 2026, 11, 'KR-1793700350635', 'Posting GBP tiap outlet 2 kali seminggu: foto promo, stok baru, jam buka', 'Andri', 'Belum Dimulai', null::date, null, null, null, 122),
 ('TSK-1793761022534', 2026, 11, 'KR-1794189116443', 'Promo Customer baru Grooming free suntik vitamin Panduraya', 'Andri', 'Selesai', '2026-11-04'::date, null, 'Belum ada yang claim', null, 123),
 ('TSK-1793761137004', 2026, 11, 'KR-1794189116443', 'Belanja produk doggy 100k, voucher diskon grooming 50%', 'Andri', 'Selesai', '2026-11-07'::date, null, 'poster sudha di', null, 124),
 ('TSK-1793761214950', 2026, 11, 'KR-1794189116443', 'diskon grooming doggy 25% khusus paisen baru. (Surken)', 'Andri', 'Selesai', '2026-11-05'::date, null, null, null, 125),
 ('TSK-1793762366411', 2026, 11, 'KR-1793700750357', 'Voucher Diskon grooming 50% khusus pasien pulang ranap', 'Andri', 'Selesai', '2026-11-07'::date, null, 'Voucher sudah disebar', null, 126),
 ('TSK-1793765284074', 2026, 11, 'KR-1793701904020', 'week 1 Evaluasi minimal 2x seminggu setiap toko yang data konsumen asli di bawah 80%', 'Faizal', 'Selesai', '2026-11-09'::date, null, null, null, 127),
 ('TSK-1793765532713', 2026, 11, 'KR-1793701904020', 'Briefing Panduan komunikasi meminta data konsumen untuk forntliner', 'Faizal', 'Selesai', '2026-11-02'::date, null, null, null, 128),
 ('TSK-1793770236495', 2026, 11, 'KR-1793769927138', 'Buat analisis komposisi transaksi SRKN, PDRY, dan CIAW dengan CMGG', 'Faizal', 'Selesai', '2026-11-14'::date, null, 'https://docs.google.com/spreadsheets/d/1VnOL2OfO1cs2Znro1Dod2KgkGTQRlujpOH3U0h7IK3g/edit?gid=177989555#gid=177989555', null, 129),
 ('TSK-1793770297603', 2026, 11, 'KR-1793639174477', 'Buat analisis PDRY: apa yang membuat rata-ratanya jauh di atas toko lain', 'Faizal', 'Selesai', '2026-11-14'::date, null, 'https://docs.google.com/spreadsheets/d/1VnOL2OfO1cs2Znro1Dod2KgkGTQRlujpOH3U0h7IK3g/edit?gid=827040117#gid=827040117', null, 130),
 ('TSK-1793774291512', 2026, 11, 'KR-1793639360227', 'Training sharing season dengan kepala toko yang AVG Transaksinya besar', 'Faizal', 'Selesai', '2026-11-25'::date, null, null, null, 131),
 ('TSK-1793774635573', 2026, 11, 'KR-1793639360227', 'Melakukan pendampingan penawaran tambahan di BTKM, TKI, dan CMS, satu hari penuh per cabang', 'Faizal', 'Tidak selesai', '2026-11-23'::date, null, null, null, 132),
 ('TSK-1793774821179', 2026, 11, 'KR-1793769927138', 'Membuat analisis Top Dokter dengan avg transaksi terbesar', 'Faizal', 'Selesai', '2026-11-14'::date, null, 'https://docs.google.com/spreadsheets/d/1VnOL2OfO1cs2Znro1Dod2KgkGTQRlujpOH3U0h7IK3g/edit?gid=827040117#gid=827040117', null, 133),
 ('TSK-1793774868128', 2026, 11, 'KR-1793769927138', 'Training sharing season dengan pembicara top dokter yang average paling besar', 'Faizal', 'Tidak selesai', '2026-11-23'::date, null, null, null, 134),
 ('TSK-1793775112808', 2026, 11, 'KR-1793775064344', 'Persiapan Manpower, jadwal, dan alat untuk kebutuhan operasional di Soft opening tanggal 15 Nov Klinik Pelajar pejuang', 'Faizal', 'Selesai', '2026-11-12'::date, null, null, null, 135),
 ('TSK-1793775149113', 2026, 11, 'KR-1793775064344', 'List ceklis perlengkapan cabang baru 95% terpenuhi', 'Faizal', 'Selesai', '2026-11-11'::date, null, null, null, 136),
 ('TSK-1793775211426', 2026, 11, 'KR-1793775064344', 'Persiapan Manpower, jadwal, dan alat untuk kebutuhan operasional di Grand opening Klinik Pelajar pejuang 29 Nov', 'Faizal', 'Selesai', '2026-11-22'::date, null, null, null, 137),
 ('TSK-1793775441977', 2026, 11, 'KR-1793700750357', 'Audit dan Nilai Kualitas Grooming All Petshop', 'Faizal', 'Dalam Proses', '2026-11-30'::date, null, null, null, 138),
 ('TSK-1793781953464', 2026, 11, 'KR-1793769927138', 'Training upselling, Bundling, FU untuk frontliner klinik', 'Faizal', 'Selesai', '2026-11-09'::date, null, null, null, 139),
 ('TSK-1793782347186', 2026, 11, 'KR-1794189116443', 'Poster Promo Grooming khusus pasien Ranap disetiap klinik', 'Andri', 'Selesai', '2026-11-05'::date, null, 'Proses cetak', null, 140),
 ('TSK-1793785822046', 2026, 11, 'KR-1793699325367', 'Melatih 9 Kepala Toko mengenai penawaran tambahan dan penanganan keberatan harga', 'Faizal', 'Selesai', '2026-11-16'::date, null, null, null, 141),
 ('TSK-1793786035425', 2026, 11, 'KR-1793699733656', 'Briefing persiapan toko (cek stock, TF item, Belanja stock toko langsung, Manpower, dll)', 'Faizal', 'Selesai', '2026-11-20'::date, null, null, null, 142),
 ('TSK-1793786382495', 2026, 11, 'KR-1793750791041', 'Membuat ceklis kunjungan klinik (FU, Kebersihan, cek alat, complain, dll)', 'Faizal', 'Tidak selesai', '2026-11-14'::date, null, null, null, 143),
 ('TSK-1793786511425', 2026, 11, 'KR-1793750818313', 'Cek kinerja Admin klinik dan lakukan evaluasi seminggu 1x', 'Faizal', 'Dalam Proses', '2026-11-30'::date, null, null, null, 144),
 ('TSK-1793834602284', 2026, 11, 'KR-1793639174477', 'Evaluasi Omset petshop bulan sebelumnya yang mengalami penurunan', 'Faizal', 'Selesai', '2026-11-07'::date, null, null, null, 145),
 ('TSK-1793834783112', 2026, 11, 'KR-1793750791041', 'Evaluasi omset klinik yang mengalami penurunan pada bulan sebelumnya', 'Faizal', 'Selesai', '2026-11-07'::date, null, 'GRLG & GRD sudah evaluasi
Ciawi belum', null, 146),
 ('TSK-1793840189942', 2026, 11, 'KR-1793700994048', 'PO aksesoris online minimal seminggu 1x', 'Faizal', 'Dalam Proses', '2026-11-30'::date, null, null, null, 147),
 ('TSK-1793935820526', 2026, 11, 'KR-1793935762698', 'Menyebarkan brosur berisikan voucher ke konsumen radius 1km', 'Faizal', 'Tidak selesai', '2026-11-14'::date, null, null, null, 148),
 ('TSK-1793935884839', 2026, 11, 'KR-1793935762698', 'Request marketing kit untuk promosi free ongkir dibawah 1km SRKN', 'Faizal', 'Selesai', '2026-11-09'::date, null, null, null, 149),
 ('TSK-1793968498096', 2026, 11, 'KR-1793862584808', 'Buat inputan bundling khusus muara', 'Andri', 'Selesai', '2026-11-06'::date, null, null, null, 150),
 ('TSK-1793968527862', 2026, 11, 'KR-1793699272087', 'Buat pricelist bundling dan memastikan terpasang di area kasir', 'Andri', 'Selesai', '2026-11-06'::date, null, null, null, 151),
 ('TSK-1794148453491', 2026, 11, 'KR-1794147875768', 'Buat target followup harian granada unutk CS', 'Andri', 'Selesai', '2026-11-07'::date, null, 'Target 150 konsumen per hari
target interaksi 30
target 5 ekor per hari', null, 152),
 ('TSK-1794149102801', 2026, 11, 'KR-1793700750357', 'Inputan promo bundling grooming + Detick BTKM', 'Andri', 'Selesai', '2026-11-07'::date, null, null, null, 153),
 ('TSK-1794149663222', 2026, 11, 'KR-1793861966165', 'Input konsumen grooming di SHEET KAMO GROOMING', 'Andri', 'Selesai', '2026-11-07'::date, null, '- Muara udah 7 ekor grooming ga ada yang disimpan di sheet grooming https://docs.google.com/spreadsheets/d/1ofASLNtG85nCm4aCYLykl5P3rg8uKD7OUWQDtuyyT7Y/edit?gid=764931801#gid=764931801', null, 154),
 ('TSK-1794192205479', 2026, 11, 'KR-1793862402655', 'Buat Promo New Produk Happy Cat', 'Andri', 'Tidak selesai', '2026-11-11'::date, null, null, null, 155),
 ('TSK-1794192261363', 2026, 11, 'KR-1793862381670', 'Buat Promo Equil lengkap beserta inputannya', 'Andri', 'Selesai', '2026-11-06'::date, null, null, null, 156),
 ('TSK-1794376293141', 2026, 11, 'KR-1793750818313', 'Buat banner drh dian dan scan promo klinik granada', 'Andri', 'Selesai', '2026-11-16'::date, null, null, null, 157),
 ('TSK-1795359239488', 2026, 11, 'KR-1793775064344', 'Sebar brosur dari tim marketing di sekitar buddy pet', 'Faizal', 'Selesai', '2026-11-22'::date, null, null, null, 158),
 ('TSK-1795360380407', 2026, 11, 'KR-1794189116443', 'Evaluasi Husen groomer SRKN', 'Faizal', 'Selesai', '2026-11-22'::date, null, null, null, 159),
 ('TSK-1795360432329', 2026, 11, 'KR-1794189116443', 'FU Customer groomer oleh Husen SRKN', 'Faizal', 'Selesai', '2026-11-22'::date, null, null, null, 160),
 ('TSK-1795360539968', 2026, 11, 'KR-1793862381670', 'Menetapkan SMD dari Equil di PDRY', 'Faizal', 'Selesai', '2026-11-27'::date, null, null, null, 161),
 ('TSK-1795397445141', 2026, 11, 'KR-1794189116443', 'Promo Grooming Panduraya B1G1', 'Andri', 'Selesai', '2026-11-17'::date, null, null, null, 162)
) v(kode_lama, tahun, bulan, kode_kr, tugas, pic, status, tenggat, tenggat_teks, laporan, tautan, urutan)
left join public.okr_key_results k on k.kode_lama = v.kode_kr;

do $cek$
declare v_o integer; v_k integer; v_t integer; v_tk integer;
begin
  select count(*) into v_o from public.okr_objectives where kode_lama is not null;
  select count(*) into v_k from public.okr_key_results where kode_lama is not null;
  select count(*) into v_t from public.okr_tasks where kode_lama is not null;
  select count(*) into v_tk from public.okr_tasks where kode_lama is not null and key_result_id is null;
  if v_o <> 19 or v_k <> 55 or v_t <> 161 or v_tk <> 18 then
    raise exception 'OKR_SEED: jumlah data awal tidak cocok (objective %, key result %, tugas %, tugas tanpa KR %)', v_o, v_k, v_t, v_tk;
  end if;
end $cek$;

select admin_online_private.guard_all();
select admin_online_private.fence_all();
