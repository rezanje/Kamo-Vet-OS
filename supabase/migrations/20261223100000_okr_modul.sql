-- OKR di VetOS (Andri 1 Des 2026): pindahkan Google Sheet "OKR 2026" (Objective -> Key Result -> Tugas, PIC, periode bulanan, progres harian)
-- ke VetOS, dengan nilai Key Result yang terisi otomatis dari data sistem bila terukur. RILIS 1 = tabel + fungsi metrik (17 metrik) + fungsi layar + hak akses.
-- Apply as ONE transaction (file ini sengaja tanpa begin/commit sendiri). SEMUA objek baru (aditif): tidak ada tabel/fungsi/kebijakan lama yang diubah;
-- satu-satunya baris data lama yang ditambah = 2 baris katalog Akses Grup (okr.lihat, okr.kelola).
--
-- TAFSIRAN (dinyatakan di laporan supaya Andri bisa mengubah)
--  1. Hak: aksi Akses Grup "okr.lihat" dan "okr.kelola" (izin khusus). Bawaan SELALU boleh: lihat = OWNER/ADMIN/ADMIN_UMUM/FINANCE; kelola = OWNER/ADMIN/ADMIN_UMUM
--     (tidak bergantung kebijakan tersimpan: ADMIN di hosted sudah punya kebijakan tersimpan tanpa aksi baru). Peran lain (STAFF, DOCTOR, dan kelola untuk FINANCE)
--     hanya bila dicentang eksplisit di Akses Grup; kelola otomatis ikut boleh lihat. Bawaan tidak bisa dicabut dari layar (hanya menambah). ADMIN_ONLINE ditolak total (pagar #549). PIC boleh mengubah status + report TUGAS miliknya sendiri (butuh okr.lihat).
--  2. Semua perubahan lewat fungsi SECURITY DEFINER (tabel dicabut dari klien, RLS tanpa kebijakan). Setiap perubahan Objective/KR/Tugas dicatat di okr_riwayat
--     (siapa, kapan, kolom, nilai lama -> baru, alasan) oleh pemicu, jadi tidak ada jalur tanpa jejak. Tidak ada hapus permanen: arsip (bisa dipulihkan).
--  3. Perubahan target/awal TIDAK mengubah snapshot harian yang lalu (snapshot menyimpan awal/target saat itu; baris lampau dibekukan).
--  4. Nilai otomatis = fungsi okr_hitung_metrik (definisi di okr_metrik_katalog). Customer = PER STRUK/INVOICE (definisi sheet); per pemilik tampil berdampingan.
--     Akun tampungan CS KAMO PUSAT (id 99516b73-...) tidak dihitung sebagai pelanggan (sama kartu Dashboard, migrasi 20261221200000).
--  5. Nilai manual boleh menimpa nilai otomatis (badge "ditimpa manual", catatan wajib); hapus nilai manual = kembali otomatis.
--  6. "Perbarui dari data sistem" menulis snapshot hari ini (idempoten per KR per hari); hanya untuk akun yang melihat SEMUA cabang aktif (agar angka bersama tidak parsial).
--
-- ROLLBACK (sebelum ada data OKR sungguhan): drop semua fungsi public.okr_* dan public.guard_okr_*; drop table okr_permintaan, okr_riwayat, okr_snapshot, okr_tugas,
--   okr_key_result, okr_objective; delete dari role_settings_private.action_modules / action_catalog id in ('okr.lihat','okr.kelola'). Sesudah ada data: JANGAN drop; arsipkan.
set local lock_timeout = '5s';

-- ───────────────────────── 0. Pagar prasyarat (gagal tertutup) ─────────────────────────
do $guard$
declare v_nama text;
begin
  if to_regclass('public.okr_objective') is not null or to_regprocedure('public.okr_akses()') is not null then
    raise exception 'OKR_PRECONDITION: objek OKR sudah ada; periksa urutan migrasi';
  end if;
  if to_regclass('public.branches') is null or to_regclass('public.profiles') is null or to_regclass('public.sales') is null or to_regclass('public.sale_items') is null
     or to_regclass('public.sales_returns') is null or to_regclass('public.invoices') is null or to_regclass('public.visits') is null
     or to_regclass('public.clinic_refunds') is null or to_regclass('public.sales_invoices') is null or to_regclass('public.wholesale_returns') is null
     or to_regclass('public.customers') is null
     or to_regclass('role_settings_private.action_catalog') is null or to_regclass('role_settings_private.action_modules') is null
     or to_regclass('role_settings_private.action_policies') is null
     or to_regprocedure('public.user_can_access_branch(uuid)') is null
     or to_regprocedure('admin_online_private.deny_admin_online()') is null
     or to_regprocedure('admin_online_private.guard_all()') is null or to_regprocedure('admin_online_private.fence_all()') is null then
    raise exception 'OKR_PRECONDITION: prasyarat tidak lengkap; periksa urutan migrasi';
  end if;
  select c.name into v_nama from public.customers c where c.id = '99516b73-4075-4a08-8a10-2c404fe71cac'::uuid;
  if found and v_nama is distinct from 'CS KAMO PUSAT' then
    raise exception 'OKR_TAMPUNGAN: id akun tampungan 99516b73-... kini bernama "%" (bukan CS KAMO PUSAT); migrasi dihentikan', v_nama;
  end if;
end $guard$;

-- ───────────────────────── 0b. Izin Akses Grup (izin khusus; bawaan lihat: Owner/Admin/Admin Umum/Finance, kelola: Owner/Admin/Admin Umum) ─────────────────────────
insert into role_settings_private.action_catalog(id, label, "group", enforced)
select 'okr.lihat', 'OKR — buka halaman OKR dan lihat Objective, Key Result, tugas (Owner, Admin, Admin Umum, Finance selalu boleh; centang untuk peran lain)', 'OKR', true
union all select 'okr.kelola', 'OKR — tambah/ubah/arsipkan Objective, Key Result, tugas, target, sumber nilai (Owner, Admin, Admin Umum selalu boleh; centang untuk peran lain)', 'OKR', true
on conflict (id) do nothing;
insert into role_settings_private.action_modules(id, module_id)
select a, 'dashboard' from unnest(array['okr.lihat','okr.kelola']) a
on conflict (id) do nothing;

-- ───────────────────────── 1. Tabel (dicabut dari klien; hanya fungsi di bawah yang menyentuhnya) ─────────────────────────
create table public.okr_objective (
  id uuid primary key default gen_random_uuid(),
  bulan date not null check (bulan = date_trunc('month', bulan)::date),
  unit text not null check (unit in ('ALL_PETSHOP', 'ALL_KLINIK', 'GROUP')),
  cabang_id uuid references public.branches(id),
  nama text not null check (char_length(btrim(nama)) between 2 and 200),
  urutan integer not null default 0,
  satuan text not null default 'angka' check (satuan in ('angka', 'rupiah', 'persen', 'ekor', 'transaksi', 'pelanggan', 'paket', 'kali')),
  arah text not null default 'naik' check (arah in ('naik', 'turun')),
  jenis text not null default 'level' check (jenis in ('level', 'kumulatif')),
  start_value numeric,
  target_value numeric,
  metric_key text check (metric_key is null or metric_key ~ '^[a-z][a-z0-9_]{2,60}$'),
  metric_cabang_ids uuid[],
  metric_param numeric,
  periode_dari date,
  periode_sampai date,
  metric_rencana text,
  manual_value numeric,
  manual_note text check (manual_note is null or char_length(manual_note) <= 500),
  manual_by uuid,
  manual_at timestamptz,
  pic_user_id uuid references public.profiles(id),
  pic_label text check (pic_label is null or char_length(pic_label) <= 120),
  archived_at timestamptz,
  archived_by uuid,
  archive_reason text check (archive_reason is null or char_length(archive_reason) <= 500),
  source text not null default 'app' check (source in ('app', 'sheet-import', 'salin')),
  source_id text,
  request_key uuid,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null default 0,
  check (periode_dari is null or periode_sampai is null or periode_sampai >= periode_dari),
  check ((archived_at is null) = (archived_by is null) or source = 'sheet-import')
);
create unique index okr_objective_source_id on public.okr_objective (source_id) where source_id is not null;
create index okr_objective_bulan on public.okr_objective (bulan, unit, urutan);

create table public.okr_key_result (
  id uuid primary key default gen_random_uuid(),
  objective_id uuid not null references public.okr_objective(id),
  bulan date not null check (bulan = date_trunc('month', bulan)::date),
  nama text not null check (char_length(btrim(nama)) between 2 and 300),
  urutan integer not null default 0,
  satuan text not null default 'angka' check (satuan in ('angka', 'rupiah', 'persen', 'ekor', 'transaksi', 'pelanggan', 'paket', 'kali')),
  arah text not null default 'naik' check (arah in ('naik', 'turun')),
  jenis text not null default 'level' check (jenis in ('level', 'kumulatif')),
  start_value numeric,
  target_value numeric,
  metric_key text check (metric_key is null or metric_key ~ '^[a-z][a-z0-9_]{2,60}$'),
  metric_cabang_ids uuid[],
  metric_param numeric,
  periode_dari date,
  periode_sampai date,
  metric_rencana text,
  manual_value numeric,
  manual_note text check (manual_note is null or char_length(manual_note) <= 500),
  manual_by uuid,
  manual_at timestamptz,
  pic_user_id uuid references public.profiles(id),
  pic_label text check (pic_label is null or char_length(pic_label) <= 120),
  archived_at timestamptz,
  archived_by uuid,
  archive_reason text check (archive_reason is null or char_length(archive_reason) <= 500),
  source text not null default 'app' check (source in ('app', 'sheet-import', 'salin')),
  source_id text,
  request_key uuid,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null default 0,
  check (periode_dari is null or periode_sampai is null or periode_sampai >= periode_dari),
  check ((archived_at is null) = (archived_by is null) or source = 'sheet-import')
);
create unique index okr_key_result_source_id on public.okr_key_result (source_id) where source_id is not null;
create index okr_key_result_obj on public.okr_key_result (objective_id, urutan);
create index okr_key_result_bulan on public.okr_key_result (bulan);

create table public.okr_tugas (
  id uuid primary key default gen_random_uuid(),
  kr_id uuid not null references public.okr_key_result(id),
  judul text not null check (char_length(btrim(judul)) between 2 and 500),
  pic_user_id uuid references public.profiles(id),
  pic_label text check (pic_label is null or char_length(pic_label) <= 120),
  status text not null default 'Belum' check (status in ('Belum', 'Berjalan', 'Selesai', 'Tertunda')),
  deadline date,
  report text check (report is null or char_length(report) <= 4000),
  nilai_aktivitas numeric,
  archived_at timestamptz,
  archived_by uuid,
  archive_reason text check (archive_reason is null or char_length(archive_reason) <= 500),
  source text not null default 'app' check (source in ('app', 'sheet-import', 'salin')),
  source_id text,
  request_key uuid,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null default 0,
  check ((archived_at is null) = (archived_by is null) or source = 'sheet-import')
);
create unique index okr_tugas_source_id on public.okr_tugas (source_id) where source_id is not null;
create index okr_tugas_kr on public.okr_tugas (kr_id);
create index okr_tugas_pic on public.okr_tugas (pic_user_id) where pic_user_id is not null;

-- Snapshot harian: nilai efektif (otomatis/manual/ditimpa) + awal/target PADA SAAT ITU (target yang diubah kemudian tidak menulis ulang masa lalu).
create table public.okr_snapshot (
  id bigint generated always as identity primary key,
  objective_id uuid references public.okr_objective(id),
  kr_id uuid references public.okr_key_result(id),
  tanggal date not null,
  nilai numeric not null,
  nilai_otomatis numeric,
  sumber text not null check (sumber in ('otomatis', 'manual', 'ditimpa')),
  start_saat_itu numeric,
  target_saat_itu numeric,
  dibuat_oleh uuid,
  dibuat_pada timestamptz not null default clock_timestamp(),
  check (num_nonnulls(objective_id, kr_id) = 1)
);
create unique index okr_snapshot_kr_hari on public.okr_snapshot (kr_id, tanggal) where kr_id is not null;
create unique index okr_snapshot_obj_hari on public.okr_snapshot (objective_id, tanggal) where objective_id is not null;

-- Jejak perubahan (hanya tambah): diisi oleh pemicu AFTER pada tiga tabel di atas.
create table public.okr_riwayat (
  id bigint generated always as identity primary key,
  objek text not null check (objek in ('objective', 'kr', 'tugas')),
  objek_id uuid not null,
  bulan date,
  aksi text not null,
  kolom text,
  nilai_lama text,
  nilai_baru text,
  alasan text,
  actor_id uuid,
  actor_role text,
  at timestamptz not null default clock_timestamp()
);
create index okr_riwayat_objek on public.okr_riwayat (objek, objek_id, id);

create table public.okr_permintaan (
  actor_id uuid not null,
  request_key uuid not null,
  jenis text not null,
  payload jsonb not null,
  hasil jsonb not null,
  created_at timestamptz not null default now(),
  primary key (actor_id, request_key)
);

do $rls$
declare t text;
begin
  foreach t in array array['okr_objective', 'okr_key_result', 'okr_tugas', 'okr_snapshot', 'okr_riwayat', 'okr_permintaan'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
  end loop;
end $rls$;

-- ───────────────────────── 2. Penjaga (berlaku untuk SEMUA penulis, termasuk fungsi) ─────────────────────────
-- Hapus hanya lewat rollback impor (bendera sesi yang diset operator database, bukan klien).
create function public.guard_okr_jejak() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' and coalesce(current_setting('okr.izin_hapus_impor', true), '') = 'ya' then return old; end if;
  if tg_op = 'TRUNCATE' and coalesce(current_setting('okr.izin_hapus_impor', true), '') = 'ya' then return null; end if;
  raise exception 'OKR_JEJAK: jejak OKR tidak dapat diubah atau dihapus.' using errcode = '42501';
end $$;
revoke all on function public.guard_okr_jejak() from public, anon, authenticated, service_role;
create trigger okr_riwayat_jejak before update or delete on public.okr_riwayat for each row execute function public.guard_okr_jejak();
create trigger okr_riwayat_jejak_truncate before truncate on public.okr_riwayat for each statement execute function public.guard_okr_jejak();
create trigger okr_permintaan_jejak before update or delete on public.okr_permintaan for each row execute function public.guard_okr_jejak();
create trigger okr_permintaan_jejak_truncate before truncate on public.okr_permintaan for each statement execute function public.guard_okr_jejak();

-- Snapshot: baris hari-hari lampau dibeku; hari ini boleh diperbarui (idempoten); hapus hanya lewat rollback impor.
create function public.guard_okr_snapshot() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' and coalesce(current_setting('okr.izin_hapus_impor', true), '') = 'ya' then return old; end if;
  if tg_op = 'TRUNCATE' and coalesce(current_setting('okr.izin_hapus_impor', true), '') = 'ya' then return null; end if;
  if tg_op = 'UPDATE' then
    if old.tanggal < (now() at time zone 'Asia/Jakarta')::date then
      raise exception 'OKR_SNAPSHOT_BEKU: snapshot tanggal % sudah beku dan tidak dapat diubah.', old.tanggal using errcode = '42501';
    end if;
    if new.tanggal is distinct from old.tanggal or new.kr_id is distinct from old.kr_id or new.objective_id is distinct from old.objective_id then
      raise exception 'OKR_SNAPSHOT_BEKU: kunci snapshot tidak dapat diubah.' using errcode = '42501';
    end if;
    return new;
  end if;
  raise exception 'OKR_SNAPSHOT_BEKU: snapshot tidak dapat dihapus.' using errcode = '42501';
end $$;
revoke all on function public.guard_okr_snapshot() from public, anon, authenticated, service_role;
create trigger okr_snapshot_guard before update or delete on public.okr_snapshot for each row execute function public.guard_okr_snapshot();
create trigger okr_snapshot_guard_truncate before truncate on public.okr_snapshot for each statement execute function public.guard_okr_snapshot();

-- Objective/KR/Tugas: tidak dapat dihapus (arsip saja); bulan/unit/sumber/pembuat tidak berubah; KR sebulan dengan Objective-nya.
create function public.guard_okr_item() returns trigger
language plpgsql set search_path = '' as $$
declare v_bulan date;
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    if coalesce(current_setting('okr.izin_hapus_impor', true), '') = 'ya' then return case when tg_op = 'DELETE' then old else null end; end if;
    raise exception 'OKR_JEJAK: OKR tidak dapat dihapus permanen; arsipkan.' using errcode = '42501';
  end if;
  if tg_table_name = 'okr_key_result' then
    select o.bulan into v_bulan from public.okr_objective o where o.id = new.objective_id;
    if v_bulan is distinct from new.bulan then raise exception 'OKR_BULAN: bulan Key Result harus sama dengan bulan Objective-nya.' using errcode = '22023'; end if;
  end if;
  if tg_op = 'UPDATE' then
    if tg_table_name = 'okr_objective' then
      if new.bulan is distinct from old.bulan then raise exception 'OKR_BULAN: bulan tidak dapat dipindah; salin ke bulan baru.' using errcode = '22023'; end if;
      if new.unit is distinct from old.unit then raise exception 'OKR_UNIT: unit Objective tidak dapat diubah.' using errcode = '22023'; end if;
    elsif tg_table_name = 'okr_key_result' then
      if new.bulan is distinct from old.bulan then raise exception 'OKR_BULAN: bulan tidak dapat dipindah; salin ke bulan baru.' using errcode = '22023'; end if;
      if new.objective_id is distinct from old.objective_id then raise exception 'OKR_INDUK: Key Result tidak dapat dipindah ke Objective lain.' using errcode = '22023'; end if;
    else
      if new.kr_id is distinct from old.kr_id then raise exception 'OKR_INDUK: tugas tidak dapat dipindah ke Key Result lain.' using errcode = '22023'; end if;
    end if;
    if new.source is distinct from old.source or new.source_id is distinct from old.source_id or new.created_by is distinct from old.created_by
       or new.created_at is distinct from old.created_at or new.request_key is distinct from old.request_key then
      raise exception 'OKR_JEJAK: asal data (sumber, pembuat, kunci permintaan) tidak dapat diubah.' using errcode = '42501';
    end if;
    new.updated_at := now();
    new.revision := old.revision + 1;
  end if;
  return new;
end $$;
revoke all on function public.guard_okr_item() from public, anon, authenticated, service_role;
create trigger okr_objective_guard before insert or update or delete on public.okr_objective for each row execute function public.guard_okr_item();
create trigger okr_objective_guard_truncate before truncate on public.okr_objective for each statement execute function public.guard_okr_item();
create trigger okr_key_result_guard before insert or update or delete on public.okr_key_result for each row execute function public.guard_okr_item();
create trigger okr_key_result_guard_truncate before truncate on public.okr_key_result for each statement execute function public.guard_okr_item();
create trigger okr_tugas_guard before insert or update or delete on public.okr_tugas for each row execute function public.guard_okr_item();
create trigger okr_tugas_guard_truncate before truncate on public.okr_tugas for each statement execute function public.guard_okr_item();

-- Pencatat riwayat: tiap kolom yang berubah = satu baris (lama -> baru, alasan dari set_config okr.alasan, aksi dari okr.aksi).
create function public.guard_okr_riwayat() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_objek text := case tg_table_name when 'okr_objective' then 'objective' when 'okr_key_result' then 'kr' else 'tugas' end;
  v_bulan date;
  v_alasan text := nullif(btrim(coalesce(current_setting('okr.alasan', true), '')), '');
  v_aksi text := nullif(btrim(coalesce(current_setting('okr.aksi', true), '')), '');
  v_role text;
  k text; v_lama jsonb; v_baru jsonb;
begin
  select p.role::text into v_role from public.profiles p where p.id = auth.uid();
  if tg_table_name = 'okr_objective' then v_bulan := new.bulan;
  elsif tg_table_name = 'okr_key_result' then v_bulan := new.bulan;
  else select kr.bulan into v_bulan from public.okr_key_result kr where kr.id = new.kr_id; end if;
  if tg_op = 'INSERT' then
    insert into public.okr_riwayat(objek, objek_id, bulan, aksi, kolom, nilai_lama, nilai_baru, alasan, actor_id, actor_role)
    values (v_objek, new.id, v_bulan, coalesce(v_aksi, 'buat'), null, null, left(coalesce(to_jsonb(new) ->> 'nama', to_jsonb(new) ->> 'judul'), 300), v_alasan, auth.uid(), v_role);
    return null;
  end if;
  v_lama := to_jsonb(old); v_baru := to_jsonb(new);
  for k in select jsonb_object_keys(v_baru) loop
    continue when k in ('updated_at', 'revision');
    if v_lama -> k is distinct from v_baru -> k then
      insert into public.okr_riwayat(objek, objek_id, bulan, aksi, kolom, nilai_lama, nilai_baru, alasan, actor_id, actor_role)
      values (v_objek, new.id, v_bulan,
              coalesce(v_aksi, case when k = 'archived_at' then (case when new.archived_at is null then 'pulihkan' else 'arsip' end)
                                    when k in ('manual_value', 'manual_note') then 'nilai_manual'
                                    when k in ('metric_key', 'metric_cabang_ids', 'metric_param', 'periode_dari', 'periode_sampai') then 'sumber'
                                    else 'ubah' end),
              k, left(v_lama ->> k, 500), left(v_baru ->> k, 500), v_alasan, auth.uid(), v_role);
    end if;
  end loop;
  return null;
end $$;
revoke all on function public.guard_okr_riwayat() from public, anon, authenticated, service_role;
create trigger okr_objective_riwayat after insert or update on public.okr_objective for each row execute function public.guard_okr_riwayat();
create trigger okr_key_result_riwayat after insert or update on public.okr_key_result for each row execute function public.guard_okr_riwayat();
create trigger okr_tugas_riwayat after insert or update on public.okr_tugas for each row execute function public.guard_okr_riwayat();

-- ───────────────────────── 3. Pembantu internal (tidak ada EXECUTE untuk klien) ─────────────────────────
create function public.okr_tampungan() returns uuid[]
language sql immutable set search_path = '' as $$ select array['99516b73-4075-4a08-8a10-2c404fe71cac']::uuid[] $$;
revoke all on function public.okr_tampungan() from public, anon, authenticated, service_role;

create function public.okr_peran() returns text
language sql stable security definer set search_path = '' as $$
  select p.role::text from public.profiles p
   where p.id = auth.uid() and p.is_active and auth.role() = 'authenticated' and p.role::text <> 'ADMIN_ONLINE'
$$;
revoke all on function public.okr_peran() from public, anon, authenticated, service_role;

create function public.okr_boleh(p_aksi text) returns boolean
language plpgsql stable security definer set search_path = '' as $f$
declare v_role text; v_allowed text[];
begin
  if p_aksi is null or p_aksi not in ('okr.lihat', 'okr.kelola') then return false; end if;
  v_role := public.okr_peran();
  if v_role is null then return false; end if;
  -- Bawaan SELALU boleh (tidak bergantung pada kebijakan tersimpan; di hosted ADMIN sudah punya kebijakan tersimpan yang tidak memuat aksi baru):
  -- OWNER, ADMIN, ADMIN_UMUM = lihat + kelola; FINANCE = lihat. Peran lain (dan kelola untuk FINANCE) hanya bila DICENTANG di Akses Grup.
  if v_role in ('OWNER', 'ADMIN', 'ADMIN_UMUM') then return true; end if;
  if v_role = 'FINANCE' and p_aksi = 'okr.lihat' then return true; end if;
  begin
    if not exists (select 1 from role_settings_private.action_catalog where id = p_aksi and enforced) then return false; end if;
    select a.allowed into v_allowed from role_settings_private.action_policies a where a.role = v_role::public.user_role;
    if not found then return false; end if;
  exception when others then return false;
  end;
  if p_aksi = 'okr.kelola' then return 'okr.kelola' = any (v_allowed); end if;
  return 'okr.lihat' = any (v_allowed) or 'okr.kelola' = any (v_allowed);
end $f$;
revoke all on function public.okr_boleh(text) from public, anon, authenticated, service_role;

create function public.okr_wajib(p_aksi text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  perform admin_online_private.deny_admin_online();
  if not public.okr_boleh(p_aksi) then
    raise exception 'OKR_DITOLAK: akun ini tidak punya hak % (atur di Pengaturan > Akses Grup).', p_aksi using errcode = '42501';
  end if;
end $$;
revoke all on function public.okr_wajib(text) from public, anon, authenticated, service_role;

create function public.okr_ulang(p_key uuid, p_jenis text, p_payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_prior public.okr_permintaan%rowtype;
begin
  if p_key is null then raise exception 'OKR_KUNCI: muat ulang halaman lalu coba lagi.' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('okr:req:' || auth.uid()::text || ':' || p_key::text, 0));
  select * into v_prior from public.okr_permintaan where actor_id = auth.uid() and request_key = p_key;
  if not found then return null; end if;
  if v_prior.jenis is distinct from p_jenis or v_prior.payload is distinct from p_payload then
    raise exception 'OKR_KUNCI_DIPAKAI: permintaan ini sudah dipakai dengan isi berbeda. Muat ulang halaman.' using errcode = '22023';
  end if;
  return v_prior.hasil || jsonb_build_object('ulang', true);
end $$;
revoke all on function public.okr_ulang(uuid, text, jsonb) from public, anon, authenticated, service_role;

create function public.okr_simpan_permintaan(p_key uuid, p_jenis text, p_payload jsonb, p_hasil jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.okr_permintaan(actor_id, request_key, jenis, payload, hasil) values (auth.uid(), p_key, p_jenis, p_payload, p_hasil);
end $$;
revoke all on function public.okr_simpan_permintaan(uuid, text, jsonb, jsonb) from public, anon, authenticated, service_role;

-- Cabang yang boleh dibaca pemanggil (sekali per cabang, logika RLS), dibatasi daftar p_cabang bila diisi.
create function public.okr_cabang_boleh(p_cabang uuid[]) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(b.id), '{}'::uuid[]) from public.branches b
   where public.user_can_access_branch(b.id) and (p_cabang is null or cardinality(p_cabang) = 0 or b.id = any (p_cabang))
$$;
revoke all on function public.okr_cabang_boleh(uuid[]) from public, anon, authenticated, service_role;

-- Nomor HP "asli": angka saja, berawalan 08 / 628, 10-13 digit, bukan satu digit yang sama berulang sesudah awalan (mis. 0811111111111).
create function public.okr_hp_valid(p_hp text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(
    regexp_replace(coalesce(p_hp, ''), '[^0-9]', '', 'g') ~ '^(62|0)8[0-9]{8,12}$'
    and substr(regexp_replace(coalesce(p_hp, ''), '[^0-9]', '', 'g'), 3) !~ '^(.)\1*$', false)
$$;
revoke all on function public.okr_hp_valid(text) from public, anon, authenticated, service_role;

-- Matematika progres (murni). level: (sekarang-awal)/(target-awal); kumulatif naik: sekarang/target (seperti tab bulanan sheet). Mentah dibulatkan 2 desimal.
create function public.okr_progres_mentah(p_start numeric, p_target numeric, p_nilai numeric, p_arah text, p_jenis text) returns numeric
language sql immutable set search_path = '' as $$
  select case
    when p_nilai is null or p_target is null then null
    when p_jenis = 'kumulatif' and p_arah = 'naik' then case when p_target = 0 then null else round(p_nilai / p_target * 100, 2) end
    else case when p_start is null or p_start = p_target then null else round((p_nilai - p_start) / (p_target - p_start) * 100, 2) end
  end
$$;
revoke all on function public.okr_progres_mentah(numeric, numeric, numeric, text, text) from public, anon, authenticated, service_role;

create function public.okr_progres_tampil(p_mentah numeric) returns numeric
language sql immutable set search_path = '' as $$ select case when p_mentah is null then null else least(100, greatest(0, p_mentah)) end $$;
revoke all on function public.okr_progres_tampil(numeric) from public, anon, authenticated, service_role;

-- Hari yang sudah berjalan di bulan itu: 0 sebelum bulan mulai, jumlah hari bulan bila bulan lewat, selain itu tanggal hari ini.
create function public.okr_hari_berjalan(p_bulan date, p_hari date) returns integer
language sql immutable set search_path = '' as $$
  select case when p_hari < p_bulan then 0
              when p_hari >= (p_bulan + interval '1 month')::date then ((p_bulan + interval '1 month')::date - p_bulan)
              else (p_hari - p_bulan + 1) end
$$;
revoke all on function public.okr_hari_berjalan(date, date) from public, anon, authenticated, service_role;

-- "Target On Going" (seharusnya hari ini): kumulatif naik = target x hari/jumlah hari; selain itu awal + (target-awal) x hari/jumlah hari.
create function public.okr_target_berjalan(p_start numeric, p_target numeric, p_arah text, p_jenis text, p_bulan date, p_hari date) returns numeric
language sql immutable set search_path = '' as $$
  select case
    when p_target is null then null
    when p_jenis = 'kumulatif' and p_arah = 'naik'
      then round(p_target * public.okr_hari_berjalan(p_bulan, p_hari)::numeric / ((p_bulan + interval '1 month')::date - p_bulan), 2)
    when p_start is null then null
    else round(p_start + (p_target - p_start) * public.okr_hari_berjalan(p_bulan, p_hari)::numeric / ((p_bulan + interval '1 month')::date - p_bulan), 2)
  end
$$;
revoke all on function public.okr_target_berjalan(numeric, numeric, text, text, date, date) from public, anon, authenticated, service_role;

-- Warna status: abu = belum ada nilai / belum dapat dihitung / bulan belum mulai; hijau = progres >= seharusnya; kuning >= 80% seharusnya; merah di bawahnya.
create function public.okr_status_warna(p_mentah numeric, p_bulan date, p_hari date) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_mentah is null then 'abu'
    when public.okr_hari_berjalan(p_bulan, p_hari) = 0 then 'abu'
    else (case
      when p_mentah >= 100.0 * public.okr_hari_berjalan(p_bulan, p_hari) / ((p_bulan + interval '1 month')::date - p_bulan) then 'hijau'
      when p_mentah >= 80.0 * (100.0 * public.okr_hari_berjalan(p_bulan, p_hari) / ((p_bulan + interval '1 month')::date - p_bulan)) / 100 then 'kuning'
      else 'merah' end)
  end
$$;
revoke all on function public.okr_status_warna(numeric, date, date) from public, anon, authenticated, service_role;

-- ───────────────────────── 4. Katalog metrik + penghitung (baca-saja; hak baca = cabang yang boleh diakses pemanggil) ─────────────────────────
create function public.okr_katalog_data() returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_agg(jsonb_build_object('key', k, 'label', l, 'satuan', s, 'jenis', j, 'unit', u, 'cabang', c, 'param', p, 'definisi', d, 'rilis', r) order by u, k)
  from (values
    ('petshop_trx_periode', 'Transaksi Petshop (jumlah struk/faktur)', 'transaksi', 'kumulatif', 'PETSHOP', true, null::text,
     'Jumlah dokumen Petshop dalam periode = struk Kasir (POS) + Online + faktur Grosir, tidak batal. Sama dengan Dashboard "Ringkasan Transaksi" (Petshop). Customer di sheet = per struk, bukan per pemilik.', 1),
    ('petshop_trx_per_hari', 'Transaksi Petshop per hari', 'transaksi', 'level', 'PETSHOP', true, null,
     'Jumlah dokumen Petshop dibagi jumlah hari dalam periode berjalan (awal sampai tanggal akhir/hari ini).', 1),
    ('petshop_omzet_periode', 'Omzet Petshop', 'rupiah', 'kumulatif', 'PETSHOP', true, null,
     'Total omzet dokumen Petshop dikurangi retur (retur struk dan retur grosir yang tidak batal), sama dengan Dashboard.', 1),
    ('petshop_omzet_per_hari', 'Omzet Petshop per hari', 'rupiah', 'level', 'PETSHOP', true, null,
     'Omzet Petshop dibagi jumlah hari dalam periode berjalan.', 1),
    ('petshop_rata_transaksi', 'Rata-rata transaksi Petshop (per struk)', 'rupiah', 'level', 'PETSHOP', true, null,
     'Omzet Petshop dibagi jumlah dokumen Petshop (per struk, bukan per pemilik). Bisa dibatasi ke beberapa cabang, mis. TKI+BTKM+CMS.', 1),
    ('petshop_customer_pemilik', 'Pelanggan Petshop (pemilik unik)', 'pelanggan', 'kumulatif', 'PETSHOP', true, null,
     'Jumlah pemilik unik (customer_id) yang punya dokumen Petshop; tanpa pemilik dan akun tampungan CS KAMO PUSAT tidak dihitung. Ini BUKAN angka "customer" sheet (yang per struk).', 1),
    ('petshop_porsi_100rb', 'Porsi transaksi Petshop Rp100.000 ke atas', 'persen', 'level', 'PETSHOP', true, null,
     'Persen dokumen Petshop yang omzet bersihnya >= Rp100.000 dari seluruh dokumen Petshop dalam periode.', 1),
    ('petshop_ipt', 'Item per transaksi (IPT) Petshop', 'angka', 'level', 'PETSHOP', true, null,
     'Jumlah BARIS barang (sale_items, bukan jumlah unit) dibagi jumlah struk Kasir/Online; faktur Grosir tidak masuk (tidak punya baris kasir). Definisi ini yang mendekati angka sheet (1,54 - 1,72).', 1),
    ('petshop_data_konsumen_asli_persen', 'Struk Petshop dengan data konsumen asli', 'persen', 'level', 'PETSHOP', true, null,
     'Persen struk Kasir/Online yang terhubung ke kartu pelanggan dengan nama terisi dan nomor HP valid (08.../628..., 10-13 digit, bukan angka berulang); akun tampungan tidak dihitung asli.', 1),
    ('klinik_trx_periode', 'Transaksi Klinik (jumlah invoice)', 'transaksi', 'kumulatif', 'KLINIK', true, null,
     'Jumlah invoice klinik tidak batal dalam periode (per invoice = per kunjungan/hewan), sama dengan Dashboard (Klinik). Customer klinik di sheet = per invoice.', 1),
    ('klinik_omzet_periode', 'Omzet Klinik', 'rupiah', 'kumulatif', 'KLINIK', true, null,
     'Total invoice klinik dikurangi refund klinik, sama dengan Dashboard.', 1),
    ('klinik_rata_transaksi', 'Rata-rata transaksi Klinik (per invoice)', 'rupiah', 'level', 'KLINIK', true, null,
     'Omzet Klinik dibagi jumlah invoice klinik. Bisa dibatasi ke beberapa cabang klinik.', 1),
    ('klinik_customer_pemilik', 'Pelanggan Klinik (pemilik unik)', 'pelanggan', 'kumulatif', 'KLINIK', true, null,
     'Jumlah pemilik unik yang punya invoice klinik; tanpa pemilik dan akun tampungan tidak dihitung.', 1),
    ('klinik_kedatangan_periode', 'Kedatangan Klinik (pemilik+cabang+hari)', 'angka', 'kumulatif', 'KLINIK', true, null,
     'Kunjungan klinik (tidak diarsip) digabung per pemilik + cabang + hari (rombongan = 1 kedatangan); kunjungan tanpa pemilik dan akun tampungan dihitung satu per satu. Sama dengan Dashboard.', 1),
    ('klinik_kedatangan_per_hari', 'Kunjungan Klinik per hari (kedatangan)', 'angka', 'level', 'KLINIK', true, null,
     'Kedatangan klinik dibagi jumlah hari dalam periode berjalan.', 1),
    ('klinik_pasien_baru', 'Pasien baru Klinik (hewan baru)', 'ekor', 'kumulatif', 'KLINIK', true, null,
     'Jumlah hewan (pasien) yang kunjungan PERTAMA-nya (semua riwayat kunjungan yang boleh dibaca, tidak diarsip) jatuh dalam periode; dengan filter cabang = cabang kunjungan pertama. PERINGATAN: riwayat kunjungan sebelum 1 Nov 2026 di VetOS hanya sebagian (sekitar 450 kunjungan/bulan), jadi angka Nov-Des 2026 melebihi kenyataan; layak dipakai setelah riwayat cukup.', 1),
    ('klinik_customer_baru', 'Customer baru Klinik (pemilik baru)', 'pelanggan', 'kumulatif', 'KLINIK', true, null,
     'Jumlah pemilik yang kunjungan klinik pertamanya jatuh dalam periode (tanpa pemilik dan akun tampungan tidak dihitung).', 1),
    ('database_customer_total', 'Total database customer dengan nama dan HP (kumulatif)', 'pelanggan', 'kumulatif', 'GROUP', false, null,
     'Jumlah kartu pelanggan dibuat sampai tanggal akhir dengan nama terisi dan nomor HP valid (08.../628...); akun tampungan dikecualikan. Seluruh perusahaan (kartu pelanggan tidak punya cabang).', 1)
  ) t(k, l, s, j, u, c, p, d, r)
$$;
revoke all on function public.okr_katalog_data() from public, anon, authenticated, service_role;

create function public.okr_metrik_ada(p_key text) returns boolean
language sql immutable set search_path = '' as $$
  select exists (select 1 from jsonb_array_elements(public.okr_katalog_data()) e where e ->> 'key' = p_key)
$$;
revoke all on function public.okr_metrik_ada(text) from public, anon, authenticated, service_role;

-- Dokumen Petshop (definisi persis dok0 Dashboard): struk POS/Online selesai, faktur Grosir hidup. Omzet bersih = total - retur.
create function public.okr_dok_petshop(p_dari date, p_sampai date, p_cabang uuid[])
returns table (kanal text, dok_id uuid, customer_id uuid, branch_id uuid, tanggal date, omzet numeric, baris numeric)
language plpgsql stable security definer set search_path = '' as $$
declare v_boleh uuid[]; v_mulai timestamptz; v_akhir timestamptz;
begin
  v_boleh := public.okr_cabang_boleh(p_cabang);
  v_mulai := p_dari::timestamp at time zone 'Asia/Jakarta';
  v_akhir := (p_sampai + 1)::timestamp at time zone 'Asia/Jakarta' - interval '1 microsecond';
  return query
  select (case when coalesce(s.channel, '') = '' then 'POS' else 'Online' end)::text, s.id, s.customer_id, s.branch_id,
         (s.created_at at time zone 'Asia/Jakarta')::date,
         (coalesce(s.total, 0) - coalesce(r.jumlah, 0))::numeric, coalesce(q.jumlah, 0)::numeric
  from public.sales s
  left join lateral (select sum(coalesce(x.total, 0)) as jumlah from public.sales_returns x where x.sale_id = s.id and x.voided_at is null) r on true
  left join lateral (select count(*) as jumlah from public.sale_items si where si.sale_id = s.id) q on true
  where s.created_at >= v_mulai and s.created_at <= v_akhir
    and s.branch_id = any (v_boleh)
    and s.voided_at is null
    and (s.payment_plan is null or jsonb_typeof(s.payment_plan) = 'null' or s.payments_finalized_at is not null)
  union all
  select 'Grosir'::text, f.id, f.customer_id, f.branch_id, f.tanggal,
         (coalesce(f.total, 0) - coalesce(rg.jumlah, 0))::numeric, 0::numeric
  from public.sales_invoices f
  left join lateral (select sum(coalesce(x.total, 0)) as jumlah from public.wholesale_returns x where x.invoice_id = f.id and x.status = 'posted') rg on true
  where exists (select 1 from public.profiles pr where pr.id = (select auth.uid()) and pr.is_active is true)
    and f.tanggal >= p_dari and f.tanggal <= p_sampai
    and f.branch_id = any (v_boleh)
    and lower(btrim(coalesce(f.status, ''))) <> 'batal'
    and f.voided_on is null
    and f.opening_batch_id is null
    and coalesce(f.kategori, 'umum') <> 'selisih_stok'
    and not exists (select 1 from public.sales_invoices g where g.replaces_invoice_id = f.id and g.tanggal >= p_dari and g.tanggal <= p_sampai and g.branch_id = any (v_boleh));
end $$;
revoke all on function public.okr_dok_petshop(date, date, uuid[]) from public, anon, authenticated, service_role;

create function public.okr_dok_klinik(p_dari date, p_sampai date, p_cabang uuid[])
returns table (dok_id uuid, customer_id uuid, branch_id uuid, tanggal date, omzet numeric)
language plpgsql stable security definer set search_path = '' as $$
declare v_boleh uuid[]; v_null_ok boolean; v_mulai timestamptz; v_akhir timestamptz;
begin
  v_boleh := public.okr_cabang_boleh(p_cabang);
  v_null_ok := coalesce(public.user_can_access_branch(null::uuid), false) and (p_cabang is null or cardinality(p_cabang) = 0);
  v_mulai := p_dari::timestamp at time zone 'Asia/Jakarta';
  v_akhir := (p_sampai + 1)::timestamp at time zone 'Asia/Jakarta' - interval '1 microsecond';
  return query
  select i.id, v.customer_id, v.branch_id, (i.created_at at time zone 'Asia/Jakarta')::date,
         (coalesce(i.total, 0) - coalesce(rf.jumlah, 0))::numeric
  from public.invoices i
  join public.visits v on v.id = i.visit_id
  left join lateral (select sum(coalesce(x.total, 0)) as jumlah from public.clinic_refunds x where x.invoice_id = i.id) rf on true
  where i.voided_at is null
    and i.created_at >= v_mulai and i.created_at <= v_akhir
    and (v.branch_id = any (v_boleh) or (v.branch_id is null and v_null_ok));
end $$;
revoke all on function public.okr_dok_klinik(date, date, uuid[]) from public, anon, authenticated, service_role;

-- Penghitung utama. Hasil: nilai (null bila tak terhitung), ada_data (false = belum ada data sama sekali di periode/cabang), pembilang/penyebut, hari, catatan.
create function public.okr_hitung_metrik(p_key text, p_dari date, p_sampai date, p_cabang uuid[] default null, p_param numeric default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_tamp uuid[] := public.okr_tampungan();
  v_hari integer;
  v_boleh uuid[]; v_semua uuid[]; v_null_ok boolean;
  v_mulai timestamptz; v_akhir timestamptz;
  v_n numeric; v_om numeric; v_a numeric; v_b numeric; v_100 numeric; v_own numeric; v_qty numeric; v_struk numeric; v_asli numeric;
  v_nilai numeric; v_ada boolean; v_pemb numeric; v_peny numeric; v_cat text;
  v_semua_cab boolean := (p_cabang is null or cardinality(p_cabang) = 0);
begin
  if p_dari is null or p_sampai is null or p_dari > p_sampai or p_sampai - p_dari > 400 then
    raise exception 'OKR_PERIODE: tanggal awal/akhir wajib diisi, urut, dan paling lama 400 hari' using errcode = '22023';
  end if;
  if not public.okr_metrik_ada(p_key) then
    raise exception 'OKR_METRIK: metrik % tidak ada di katalog.', p_key using errcode = '22023';
  end if;
  v_hari := p_sampai - p_dari + 1;
  v_mulai := p_dari::timestamp at time zone 'Asia/Jakarta';
  v_akhir := (p_sampai + 1)::timestamp at time zone 'Asia/Jakarta' - interval '1 microsecond';
  v_boleh := public.okr_cabang_boleh(p_cabang);
  v_semua := public.okr_cabang_boleh(null);
  v_null_ok := coalesce(public.user_can_access_branch(null::uuid), false) and v_semua_cab;

  if p_key in ('petshop_trx_periode', 'petshop_trx_per_hari', 'petshop_omzet_periode', 'petshop_omzet_per_hari', 'petshop_rata_transaksi',
               'petshop_customer_pemilik', 'petshop_porsi_100rb', 'petshop_ipt', 'petshop_data_konsumen_asli_persen') then
    select count(*), coalesce(sum(d.omzet), 0),
           count(*) filter (where d.omzet >= 100000),
           count(distinct d.customer_id) filter (where d.customer_id is not null and not (d.customer_id = any (v_tamp))),
           coalesce(sum(d.baris) filter (where d.kanal <> 'Grosir'), 0),
           count(*) filter (where d.kanal <> 'Grosir'),
           count(*) filter (where d.kanal <> 'Grosir' and d.customer_id is not null and not (d.customer_id = any (v_tamp))
                              and nullif(btrim(coalesce(c.name, '')), '') is not null and public.okr_hp_valid(c.phone))
      into v_n, v_om, v_100, v_own, v_qty, v_struk, v_asli
    from public.okr_dok_petshop(p_dari, p_sampai, p_cabang) d
    left join public.customers c on c.id = d.customer_id;
    v_ada := v_n > 0;
    if p_key = 'petshop_trx_periode' then v_nilai := v_n; v_pemb := v_n;
    elsif p_key = 'petshop_trx_per_hari' then v_nilai := round(v_n / v_hari, 2); v_pemb := v_n; v_peny := v_hari;
    elsif p_key = 'petshop_omzet_periode' then v_nilai := v_om; v_pemb := v_om;
    elsif p_key = 'petshop_omzet_per_hari' then v_nilai := round(v_om / v_hari, 0); v_pemb := v_om; v_peny := v_hari;
    elsif p_key = 'petshop_rata_transaksi' then v_nilai := case when v_n > 0 then round(v_om / v_n, 0) end; v_pemb := v_om; v_peny := v_n;
    elsif p_key = 'petshop_customer_pemilik' then v_nilai := v_own; v_pemb := v_own;
    elsif p_key = 'petshop_porsi_100rb' then v_nilai := case when v_n > 0 then round(v_100 * 100 / v_n, 2) end; v_pemb := v_100; v_peny := v_n;
    elsif p_key = 'petshop_ipt' then v_nilai := case when v_struk > 0 then round(v_qty / v_struk, 3) end; v_pemb := v_qty; v_peny := v_struk; v_ada := v_struk > 0;
    else v_nilai := case when v_struk > 0 then round(v_asli * 100 / v_struk, 2) end; v_pemb := v_asli; v_peny := v_struk; v_ada := v_struk > 0;
    end if;
  elsif p_key in ('klinik_trx_periode', 'klinik_omzet_periode', 'klinik_rata_transaksi', 'klinik_customer_pemilik') then
    select count(*), coalesce(sum(d.omzet), 0),
           count(distinct d.customer_id) filter (where d.customer_id is not null and not (d.customer_id = any (v_tamp)))
      into v_n, v_om, v_b
    from public.okr_dok_klinik(p_dari, p_sampai, p_cabang) d;
    v_ada := v_n > 0;
    case p_key
      when 'klinik_trx_periode' then v_nilai := v_n; v_pemb := v_n;
      when 'klinik_omzet_periode' then v_nilai := v_om; v_pemb := v_om;
      when 'klinik_rata_transaksi' then v_nilai := case when v_n > 0 then round(v_om / v_n, 0) end; v_pemb := v_om; v_peny := v_n;
      else v_nilai := v_b; v_pemb := v_b;
    end case;
  elsif p_key in ('klinik_kedatangan_periode', 'klinik_kedatangan_per_hari') then
    select (count(distinct (k.pemilik, k.cabang, k.hari)) filter (where k.pemilik is not null) + count(*) filter (where k.pemilik is null)), count(*)
      into v_n, v_a
    from (select case when v.customer_id = any (v_tamp) then null else v.customer_id end as pemilik,
                 coalesce(v.branch_id, '00000000-0000-0000-0000-000000000000'::uuid) as cabang,
                 (v.created_at at time zone 'Asia/Jakarta')::date as hari
            from public.visits v
           where v.archived_at is null and v.created_at >= v_mulai and v.created_at <= v_akhir
             and (v.branch_id = any (v_boleh) or (v.branch_id is null and v_null_ok))) k;
    v_ada := v_a > 0;
    v_nilai := case p_key when 'klinik_kedatangan_periode' then v_n else round(v_n / v_hari, 2) end;
    v_pemb := v_n; v_peny := case when p_key = 'klinik_kedatangan_per_hari' then v_hari end;
  elsif p_key in ('klinik_pasien_baru', 'klinik_customer_baru') then
    select count(*) filter (where p_key = 'klinik_pasien_baru' and x.pet_id is not null)
         + count(distinct x.customer_id) filter (where p_key = 'klinik_customer_baru' and x.customer_id is not null and not (x.customer_id = any (v_tamp)))
      into v_n
    from (select distinct on (case when p_key = 'klinik_pasien_baru' then v.pet_id else v.customer_id end)
                 v.pet_id, v.customer_id, v.created_at, v.branch_id
            from public.visits v
           where v.archived_at is null
             and case when p_key = 'klinik_pasien_baru' then v.pet_id is not null else v.customer_id is not null end
             and (v.branch_id = any (v_semua) or (v.branch_id is null and coalesce(public.user_can_access_branch(null::uuid), false)))
           order by case when p_key = 'klinik_pasien_baru' then v.pet_id else v.customer_id end, v.created_at, v.id) x
    where x.created_at >= v_mulai and x.created_at <= v_akhir
      and (v_semua_cab or x.branch_id = any (v_boleh));
    select count(*) into v_a from public.visits v
     where v.archived_at is null and v.created_at >= v_mulai and v.created_at <= v_akhir and (v.branch_id = any (v_boleh) or (v.branch_id is null and v_null_ok));
    v_ada := v_a > 0; v_nilai := v_n; v_pemb := v_n;
  elsif p_key = 'database_customer_total' then
    select count(*) into v_n from public.customers c
     where c.created_at < (p_sampai + 1)::timestamp at time zone 'Asia/Jakarta'
       and not (c.id = any (v_tamp))
       and nullif(btrim(coalesce(c.name, '')), '') is not null and public.okr_hp_valid(c.phone);
    v_ada := v_n > 0; v_nilai := v_n; v_pemb := v_n;
    v_cat := 'Seluruh perusahaan (kartu pelanggan tidak punya cabang); filter cabang diabaikan.';
  else
    raise exception 'OKR_METRIK: metrik % belum dihitung oleh fungsi ini.', p_key using errcode = '22023';
  end if;
  return jsonb_build_object('key', p_key, 'nilai', v_nilai, 'ada_data', coalesce(v_ada, false) and v_nilai is not null,
                            'pembilang', v_pemb, 'penyebut', v_peny, 'hari', v_hari, 'catatan', v_cat);
end $$;
revoke all on function public.okr_hitung_metrik(text, date, date, uuid[], numeric) from public, anon, authenticated, service_role;

-- ───────────────────────── 5. Fungsi untuk layar (SECURITY DEFINER; bentuk hasil menurut peran) ─────────────────────────
create function public.okr_akses() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform admin_online_private.deny_admin_online();
  return jsonb_build_object('lihat', public.okr_boleh('okr.lihat'), 'kelola', public.okr_boleh('okr.kelola'), 'peran', public.okr_peran());
end $$;
revoke all on function public.okr_akses() from public, anon, service_role;
grant execute on function public.okr_akses() to authenticated;

create function public.okr_metrik_katalog() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform admin_online_private.deny_admin_online();
  perform public.okr_wajib('okr.lihat');
  return public.okr_katalog_data();
end $$;
revoke all on function public.okr_metrik_katalog() from public, anon, service_role;
grant execute on function public.okr_metrik_katalog() to authenticated;

create function public.okr_metric_value(p_metric_key text, p_dari date, p_sampai date, p_cabang uuid[] default null, p_param numeric default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform admin_online_private.deny_admin_online();
  perform public.okr_wajib('okr.lihat');
  return public.okr_hitung_metrik(p_metric_key, p_dari, p_sampai, p_cabang, p_param);
end $$;
revoke all on function public.okr_metric_value(text, date, date, uuid[], numeric) from public, anon, service_role;
grant execute on function public.okr_metric_value(text, date, date, uuid[], numeric) to authenticated;

-- Pilihan PIC (profil aktif): hanya yang boleh mengelola.
create function public.okr_pic_pilihan() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform admin_online_private.deny_admin_online();
  perform public.okr_wajib('okr.kelola');
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'nama', coalesce(nullif(btrim(p.full_name), ''), 'Pengguna'), 'peran', p.role::text) order by p.full_name)
                   from public.profiles p where p.is_active and p.role::text <> 'ADMIN_ONLINE'), '[]'::jsonb);
end $$;
revoke all on function public.okr_pic_pilihan() from public, anon, service_role;
grant execute on function public.okr_pic_pilihan() to authenticated;

-- Normalisasi + validasi isi Objective/KR dari JSON (kunci yang tidak ada = tidak diubah). Mengembalikan jsonb kunci -> nilai teks/angka yang sudah bersih.
create function public.okr_num(p_val jsonb, p_nama text) returns numeric
language plpgsql immutable set search_path = '' as $$
declare v numeric;
begin
  if p_val is null or jsonb_typeof(p_val) = 'null' then return null; end if;
  if jsonb_typeof(p_val) = 'number' then v := (p_val #>> '{}')::numeric;
  elsif jsonb_typeof(p_val) = 'string' and btrim(p_val #>> '{}') ~ '^-?[0-9]+(\.[0-9]+)?$' then v := btrim(p_val #>> '{}')::numeric;
  elsif jsonb_typeof(p_val) = 'string' and btrim(p_val #>> '{}') = '' then return null;
  else raise exception 'OKR_ANGKA: % harus berupa angka.', p_nama using errcode = '22023'; end if;
  if abs(v) > 1000000000000 then raise exception 'OKR_ANGKA: % terlalu besar.', p_nama using errcode = '22023'; end if;
  return v;
end $$;
revoke all on function public.okr_num(jsonb, text) from public, anon, authenticated, service_role;

create function public.okr_cek_nilai(p_start numeric, p_target numeric, p_arah text) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_target is null then raise exception 'OKR_TARGET: target wajib diisi.' using errcode = '22023'; end if;
  if p_start is null then raise exception 'OKR_AWAL: nilai awal wajib diisi.' using errcode = '22023'; end if;
  if p_target = p_start then raise exception 'OKR_TARGET: target harus berbeda dari nilai awal.' using errcode = '22023'; end if;
  if p_arah = 'naik' and p_target < p_start then raise exception 'OKR_ARAH: arah "naik lebih baik" tetapi target lebih kecil dari nilai awal.' using errcode = '22023'; end if;
  if p_arah = 'turun' and p_target > p_start then raise exception 'OKR_ARAH: arah "turun lebih baik" tetapi target lebih besar dari nilai awal.' using errcode = '22023'; end if;
end $$;
revoke all on function public.okr_cek_nilai(numeric, numeric, text) from public, anon, authenticated, service_role;

-- Snapshot: satu baris per item per hari (tanggal WIB); memperbarui baris hari ini (idempoten), baris lampau beku (pemicu).
create function public.okr_tulis_snapshot(p_tipe text, p_id uuid, p_nilai numeric, p_otomatis numeric, p_sumber text, p_start numeric, p_target numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare v_hari date := (now() at time zone 'Asia/Jakarta')::date;
begin
  if p_nilai is null then return; end if;
  if p_tipe = 'kr' then
    insert into public.okr_snapshot(kr_id, tanggal, nilai, nilai_otomatis, sumber, start_saat_itu, target_saat_itu, dibuat_oleh)
    values (p_id, v_hari, p_nilai, p_otomatis, p_sumber, p_start, p_target, auth.uid())
    on conflict (kr_id, tanggal) where kr_id is not null
    do update set nilai = excluded.nilai, nilai_otomatis = excluded.nilai_otomatis, sumber = excluded.sumber,
                  start_saat_itu = excluded.start_saat_itu, target_saat_itu = excluded.target_saat_itu, dibuat_oleh = excluded.dibuat_oleh, dibuat_pada = clock_timestamp();
  else
    insert into public.okr_snapshot(objective_id, tanggal, nilai, nilai_otomatis, sumber, start_saat_itu, target_saat_itu, dibuat_oleh)
    values (p_id, v_hari, p_nilai, p_otomatis, p_sumber, p_start, p_target, auth.uid())
    on conflict (objective_id, tanggal) where objective_id is not null
    do update set nilai = excluded.nilai, nilai_otomatis = excluded.nilai_otomatis, sumber = excluded.sumber,
                  start_saat_itu = excluded.start_saat_itu, target_saat_itu = excluded.target_saat_itu, dibuat_oleh = excluded.dibuat_oleh, dibuat_pada = clock_timestamp();
  end if;
end $$;
revoke all on function public.okr_tulis_snapshot(text, uuid, numeric, numeric, text, numeric, numeric) from public, anon, authenticated, service_role;

-- Satu Objective/KR menjadi JSON layar (nilai efektif, sumber, progres, seharusnya hari ini, warna, sparkline).
create function public.okr_item_json(p_tipe text, p_row jsonb, p_hari date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_id uuid := (p_row ->> 'id')::uuid;
  v_bulan date := (p_row ->> 'bulan')::date;
  v_start numeric := (p_row ->> 'start_value')::numeric;
  v_target numeric := (p_row ->> 'target_value')::numeric;
  v_manual numeric := (p_row ->> 'manual_value')::numeric;
  v_arah text := p_row ->> 'arah';
  v_jenis text := p_row ->> 'jenis';
  v_key text := p_row ->> 'metric_key';
  v_oto numeric; v_tgl date; v_nilai numeric; v_sumber text; v_mentah numeric; v_spark jsonb; v_tugas jsonb;
begin
  select s.nilai_otomatis, s.tanggal into v_oto, v_tgl
    from public.okr_snapshot s where (case when p_tipe = 'kr' then s.kr_id else s.objective_id end) = v_id order by s.tanggal desc limit 1;
  if v_manual is not null then v_nilai := v_manual; v_sumber := case when v_key is null then 'manual' else 'ditimpa' end;
  elsif v_key is not null then v_nilai := v_oto; v_sumber := 'otomatis';
  else v_nilai := null; v_sumber := 'manual'; end if;
  v_mentah := public.okr_progres_mentah(v_start, v_target, v_nilai, v_arah, v_jenis);
  select coalesce(jsonb_agg(jsonb_build_object('t', x.tanggal, 'v', x.nilai) order by x.tanggal), '[]'::jsonb) into v_spark
    from (select s.tanggal, s.nilai from public.okr_snapshot s where (case when p_tipe = 'kr' then s.kr_id else s.objective_id end) = v_id order by s.tanggal desc limit 31) x;
  if p_tipe = 'kr' then
    select jsonb_build_object('total', count(*), 'selesai', count(*) filter (where t.status = 'Selesai')) into v_tugas
      from public.okr_tugas t where t.kr_id = v_id and t.archived_at is null;
  end if;
  return p_row - 'request_key' - 'created_by' || jsonb_build_object(
    'tipe', p_tipe, 'nilai', v_nilai, 'sumber', v_sumber, 'nilai_otomatis', v_oto, 'tanggal_nilai', v_tgl,
    'progres_mentah', v_mentah, 'progres', public.okr_progres_tampil(v_mentah),
    'target_berjalan', public.okr_target_berjalan(v_start, v_target, v_arah, v_jenis, v_bulan, p_hari),
    'warna', public.okr_status_warna(v_mentah, v_bulan, p_hari),
    'tren', v_spark, 'tugas', v_tugas,
    'arsip', (p_row ->> 'archived_at') is not null);
end $$;
revoke all on function public.okr_item_json(text, jsonb, date) from public, anon, authenticated, service_role;

create function public.okr_bulan(p_bulan date, p_unit text default null, p_arsip boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_b date; v_hari date := (now() at time zone 'Asia/Jakarta')::date; v_hasil jsonb;
begin
  perform admin_online_private.deny_admin_online();
  perform public.okr_wajib('okr.lihat');
  if p_bulan is null then raise exception 'OKR_BULAN: bulan wajib diisi.' using errcode = '22023'; end if;
  if p_unit is not null and p_unit not in ('ALL_PETSHOP', 'ALL_KLINIK', 'GROUP') then raise exception 'OKR_UNIT: unit tidak dikenal.' using errcode = '22023'; end if;
  v_b := date_trunc('month', p_bulan)::date;
  select jsonb_build_object(
    'bulan', v_b, 'hari_ini', v_hari, 'hari_berjalan', public.okr_hari_berjalan(v_b, v_hari),
    'hari_bulan', ((v_b + interval '1 month')::date - v_b),
    'objectives', coalesce(jsonb_agg(public.okr_item_json('objective', to_jsonb(o), v_hari) || jsonb_build_object('krs', (
        select coalesce(jsonb_agg(public.okr_item_json('kr', to_jsonb(k), v_hari) order by k.urutan, k.nama), '[]'::jsonb)
        from public.okr_key_result k where k.objective_id = o.id and (p_arsip or k.archived_at is null)))
      order by case o.unit when 'ALL_PETSHOP' then 1 when 'ALL_KLINIK' then 2 else 3 end, o.urutan, o.nama), '[]'::jsonb))
  into v_hasil
  from public.okr_objective o
  where o.bulan = v_b and (p_unit is null or o.unit = p_unit) and (p_arsip or o.archived_at is null);
  return v_hasil;
end $$;
revoke all on function public.okr_bulan(date, text, boolean) from public, anon, service_role;
grant execute on function public.okr_bulan(date, text, boolean) to authenticated;

create function public.okr_bulan_daftar() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform admin_online_private.deny_admin_online();
  perform public.okr_wajib('okr.lihat');
  return coalesce((select jsonb_agg(jsonb_build_object('bulan', x.bulan, 'objective', x.n_obj, 'kr', x.n_kr) order by x.bulan desc)
    from (select o.bulan, count(distinct o.id) n_obj, count(k.id) n_kr from public.okr_objective o
          left join public.okr_key_result k on k.objective_id = o.id and k.archived_at is null
          where o.archived_at is null group by o.bulan) x), '[]'::jsonb);
end $$;
revoke all on function public.okr_bulan_daftar() from public, anon, service_role;
grant execute on function public.okr_bulan_daftar() to authenticated;

-- Detail satu Objective/KR: item + tugas + jejak perubahan + snapshot.
create function public.okr_detail(p_tipe text, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_row jsonb; v_hari date := (now() at time zone 'Asia/Jakarta')::date; v_kr uuid;
begin
  perform admin_online_private.deny_admin_online();
  perform public.okr_wajib('okr.lihat');
  if p_tipe = 'kr' then select to_jsonb(k) into v_row from public.okr_key_result k where k.id = p_id;
  elsif p_tipe = 'objective' then select to_jsonb(o) into v_row from public.okr_objective o where o.id = p_id;
  else raise exception 'OKR_TIPE: tipe harus objective atau kr.' using errcode = '22023'; end if;
  if v_row is null then raise exception 'OKR_TIDAK_ADA: data tidak ditemukan.' using errcode = '22023'; end if;
  return jsonb_build_object(
    'item', public.okr_item_json(p_tipe, v_row, v_hari),
    'objective', case when p_tipe = 'kr' then (select jsonb_build_object('id', o.id, 'nama', o.nama, 'unit', o.unit, 'bulan', o.bulan, 'arsip', o.archived_at is not null)
                                               from public.okr_objective o where o.id = (v_row ->> 'objective_id')::uuid) end,
    'tugas', case when p_tipe = 'kr' then coalesce((select jsonb_agg(to_jsonb(t) - 'request_key' - 'created_by' order by (t.archived_at is not null), t.deadline nulls last, t.created_at)
                                                    from public.okr_tugas t where t.kr_id = p_id), '[]'::jsonb) end,
    'snapshot', coalesce((select jsonb_agg(jsonb_build_object('tanggal', s.tanggal, 'nilai', s.nilai, 'otomatis', s.nilai_otomatis, 'sumber', s.sumber, 'start', s.start_saat_itu, 'target', s.target_saat_itu) order by s.tanggal)
                          from public.okr_snapshot s where (case when p_tipe = 'kr' then s.kr_id else s.objective_id end) = p_id), '[]'::jsonb),
    'riwayat', coalesce((select jsonb_agg((to_jsonb(h) - 'actor_id') || jsonb_build_object('actor_nama', (select coalesce(nullif(btrim(p.full_name), ''), 'Pengguna') from public.profiles p where p.id = h.actor_id)) order by h.id desc)
                         from (select r.* from public.okr_riwayat r
                                where (r.objek = (case when p_tipe = 'kr' then 'kr' else 'objective' end) and r.objek_id = p_id)
                                   or (p_tipe = 'kr' and r.objek = 'tugas' and r.objek_id in (select t.id from public.okr_tugas t where t.kr_id = p_id))
                                order by r.id desc limit 150) h), '[]'::jsonb));
end $$;
revoke all on function public.okr_detail(text, uuid) from public, anon, service_role;
grant execute on function public.okr_detail(text, uuid) to authenticated;

-- Tugas milik saya (PIC): semua tugas aktif yang PIC-nya akun ini.
create function public.okr_tugas_saya() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform admin_online_private.deny_admin_online();
  perform public.okr_wajib('okr.lihat');
  return coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'kr_id', t.kr_id, 'kr', k.nama, 'bulan', k.bulan, 'judul', t.judul, 'status', t.status, 'deadline', t.deadline, 'report', t.report)
                          order by t.deadline nulls last)
                   from public.okr_tugas t join public.okr_key_result k on k.id = t.kr_id join public.okr_objective o on o.id = k.objective_id
                   where t.pic_user_id = auth.uid() and t.archived_at is null and k.archived_at is null and o.archived_at is null), '[]'::jsonb);
end $$;
revoke all on function public.okr_tugas_saya() from public, anon, service_role;
grant execute on function public.okr_tugas_saya() to authenticated;

-- ───────────────────────── 6. Fungsi tulis (hanya kelola; PIC: status/report tugas sendiri) ─────────────────────────
-- Satu penyimpan untuk Objective dan Key Result (kolom bersama). p_data: kunci yang ada = diubah (null = kosongkan), yang tidak ada = tetap.
create function public.okr_simpan_item(p_tipe text, p_id uuid, p_induk uuid, p_data jsonb, p_alasan text, p_request_key uuid) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '8s' as $$
declare
  v_payload jsonb; v_prior jsonb; v_old jsonb; v_new jsonb; v_hasil jsonb; v_uid uuid := auth.uid();
  v_ok text[] := array['nama', 'urutan', 'satuan', 'arah', 'jenis', 'start_value', 'target_value', 'metric_key', 'metric_cabang_ids', 'metric_param', 'periode_dari', 'periode_sampai', 'metric_rencana', 'pic_user_id', 'pic_label'];
  k text; v_cat jsonb; v_bulan date; v_unit text; v_obj public.okr_objective%rowtype;
  v_nama text; v_satuan text; v_arah text; v_jenis text; v_start numeric; v_target numeric; v_mkey text; v_mcab uuid[]; v_mparam numeric;
  v_pdari date; v_psampai date; v_pic uuid; v_piclabel text; v_urut integer; v_rencana text; v_cabang uuid; v_idbaru uuid := gen_random_uuid();
  v_n integer;
begin
  perform admin_online_private.deny_admin_online();
  perform public.okr_wajib('okr.kelola');
  if p_tipe not in ('objective', 'kr') then raise exception 'OKR_TIPE: tipe harus objective atau kr.' using errcode = '22023'; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then raise exception 'OKR_DATA: isi harus berupa objek JSON.' using errcode = '22023'; end if;
  if p_tipe = 'objective' then v_ok := v_ok || array['cabang_id', 'bulan', 'unit']; end if;
  for k in select jsonb_object_keys(p_data) loop
    if not (k = any (v_ok)) then raise exception 'OKR_KUNCI: kolom "%" tidak dikenal atau tidak boleh diisi dari layar.', k using errcode = '22023'; end if;
  end loop;
  if p_alasan is not null and char_length(p_alasan) > 500 then raise exception 'OKR_ALASAN: alasan paling panjang 500 karakter.' using errcode = '22023'; end if;
  v_payload := jsonb_build_object('tipe', p_tipe, 'id', p_id, 'induk', p_induk, 'data', p_data, 'alasan', p_alasan);
  v_prior := public.okr_ulang(p_request_key, 'simpan_' || p_tipe, v_payload);
  if v_prior is not null then return v_prior; end if;

  if p_id is not null then
    if p_tipe = 'kr' then select to_jsonb(x) into v_old from public.okr_key_result x where x.id = p_id for update;
    else select to_jsonb(x) into v_old from public.okr_objective x where x.id = p_id for update; end if;
    if v_old is null then raise exception 'OKR_TIDAK_ADA: data tidak ditemukan.' using errcode = '22023'; end if;
    if (v_old ->> 'archived_at') is not null then raise exception 'OKR_ARSIP: data sudah diarsipkan; pulihkan dulu sebelum mengubah.' using errcode = '22023'; end if;
    if p_data ? 'bulan' or p_data ? 'unit' then raise exception 'OKR_BULAN: bulan dan unit tidak dapat diubah; salin ke bulan baru.' using errcode = '22023'; end if;
  else
    if p_tipe = 'objective' then
      if not (p_data ? 'bulan') or not (p_data ? 'unit') then raise exception 'OKR_DATA: bulan dan unit wajib untuk Objective baru.' using errcode = '22023'; end if;
      v_old := jsonb_build_object('bulan', null, 'unit', null);
    else
      if p_induk is null then raise exception 'OKR_INDUK: Objective induk wajib untuk Key Result baru.' using errcode = '22023'; end if;
      select * into v_obj from public.okr_objective o where o.id = p_induk for share;
      if not found then raise exception 'OKR_INDUK: Objective tidak ditemukan.' using errcode = '22023'; end if;
      if v_obj.archived_at is not null then raise exception 'OKR_ARSIP: Objective sudah diarsipkan.' using errcode = '22023'; end if;
      v_old := jsonb_build_object('objective_id', v_obj.id, 'bulan', v_obj.bulan);
    end if;
    v_old := v_old || jsonb_build_object('satuan', 'angka', 'arah', 'naik', 'jenis', 'level', 'urutan', 0);
  end if;
  v_new := v_old || p_data;

  v_nama := nullif(btrim(coalesce(v_new ->> 'nama', '')), '');
  if v_nama is null or char_length(v_nama) < 2 or char_length(v_nama) > (case when p_tipe = 'kr' then 300 else 200 end) then
    raise exception 'OKR_NAMA: nama wajib diisi (2 sampai % karakter).', (case when p_tipe = 'kr' then 300 else 200 end) using errcode = '22023'; end if;
  v_mkey := nullif(btrim(coalesce(v_new ->> 'metric_key', '')), '');
  if v_mkey is not null and not public.okr_metrik_ada(v_mkey) then raise exception 'OKR_METRIK: metrik "%" tidak ada di katalog.', v_mkey using errcode = '22023'; end if;
  select e into v_cat from jsonb_array_elements(public.okr_katalog_data()) e where e ->> 'key' = v_mkey;
  -- Bawaan satuan/jenis dari katalog bila membuat baru dan tidak diisi.
  v_satuan := coalesce(nullif(v_new ->> 'satuan', ''), 'angka'); v_jenis := coalesce(nullif(v_new ->> 'jenis', ''), 'level');
  if p_id is null and v_cat is not null then
    if not (p_data ? 'satuan') then v_satuan := v_cat ->> 'satuan'; end if;
    if not (p_data ? 'jenis') then v_jenis := v_cat ->> 'jenis'; end if;
  end if;
  v_arah := coalesce(nullif(v_new ->> 'arah', ''), 'naik');
  if v_satuan not in ('angka', 'rupiah', 'persen', 'ekor', 'transaksi', 'pelanggan', 'paket', 'kali') then raise exception 'OKR_SATUAN: satuan "%" tidak dikenal.', v_satuan using errcode = '22023'; end if;
  if v_arah not in ('naik', 'turun') then raise exception 'OKR_ARAH: arah harus naik atau turun.' using errcode = '22023'; end if;
  if v_jenis not in ('level', 'kumulatif') then raise exception 'OKR_JENIS: jenis harus level atau kumulatif.' using errcode = '22023'; end if;
  v_start := public.okr_num(v_new -> 'start_value', 'nilai awal'); v_target := public.okr_num(v_new -> 'target_value', 'target');
  perform public.okr_cek_nilai(v_start, v_target, v_arah);
  v_mparam := public.okr_num(v_new -> 'metric_param', 'parameter metrik');
  v_urut := coalesce(nullif(v_new ->> 'urutan', '')::integer, 0);
  v_rencana := nullif(left(btrim(coalesce(v_new ->> 'metric_rencana', '')), 80), '');
  -- Cabang metrik: daftar id cabang yang ada.
  if v_new ? 'metric_cabang_ids' and jsonb_typeof(v_new -> 'metric_cabang_ids') = 'array' and jsonb_array_length(v_new -> 'metric_cabang_ids') > 0 then
    select array_agg(distinct x::uuid) into v_mcab from jsonb_array_elements_text(v_new -> 'metric_cabang_ids') x;
    select count(*) into v_n from public.branches b where b.id = any (v_mcab);
    if v_n <> cardinality(v_mcab) then raise exception 'OKR_CABANG: ada cabang pada metrik yang tidak dikenal.' using errcode = '22023'; end if;
  elsif v_new ? 'metric_cabang_ids' and jsonb_typeof(v_new -> 'metric_cabang_ids') not in ('array', 'null') then
    raise exception 'OKR_CABANG: daftar cabang harus berupa array.' using errcode = '22023';
  else v_mcab := null; end if;
  v_pdari := nullif(v_new ->> 'periode_dari', '')::date; v_psampai := nullif(v_new ->> 'periode_sampai', '')::date;
  v_bulan := coalesce(nullif(v_new ->> 'bulan', '')::date, null);
  if p_tipe = 'objective' then v_bulan := date_trunc('month', v_bulan)::date; v_unit := v_new ->> 'unit';
    if v_unit not in ('ALL_PETSHOP', 'ALL_KLINIK', 'GROUP') then raise exception 'OKR_UNIT: unit harus ALL_PETSHOP, ALL_KLINIK atau GROUP.' using errcode = '22023'; end if;
    v_cabang := nullif(v_new ->> 'cabang_id', '')::uuid;
    if v_cabang is not null and not exists (select 1 from public.branches b where b.id = v_cabang) then raise exception 'OKR_CABANG: cabang tidak dikenal.' using errcode = '22023'; end if;
  end if;
  if (v_pdari is null) <> (v_psampai is null) then raise exception 'OKR_PERIODE: isi kedua tanggal periode metrik atau kosongkan keduanya.' using errcode = '22023'; end if;
  if v_pdari is not null then
    if v_psampai < v_pdari then raise exception 'OKR_PERIODE: tanggal akhir periode sebelum tanggal awal.' using errcode = '22023'; end if;
    if v_pdari < coalesce(v_bulan, (v_new ->> 'bulan')::date) or v_psampai >= (coalesce(v_bulan, (v_new ->> 'bulan')::date) + interval '1 month')::date then
      raise exception 'OKR_PERIODE: periode metrik harus berada di dalam bulan Objective.' using errcode = '22023'; end if;
  end if;
  if v_mkey is null then v_mcab := null; v_mparam := null; v_pdari := null; v_psampai := null; end if;
  v_pic := nullif(v_new ->> 'pic_user_id', '')::uuid; v_piclabel := nullif(left(btrim(coalesce(v_new ->> 'pic_label', '')), 120), '');
  if v_pic is not null then
    if not exists (select 1 from public.profiles pr where pr.id = v_pic and pr.is_active and pr.role::text <> 'ADMIN_ONLINE') then
      raise exception 'OKR_PIC: akun PIC tidak aktif atau tidak ditemukan.' using errcode = '22023'; end if;
    if v_piclabel is null then select coalesce(nullif(btrim(pr.full_name), ''), 'Pengguna') into v_piclabel from public.profiles pr where pr.id = v_pic; end if;
  end if;

  perform set_config('okr.alasan', coalesce(p_alasan, ''), true);
  perform set_config('okr.aksi', '', true);
  if p_id is null then
    if p_tipe = 'objective' then
      insert into public.okr_objective(id, bulan, unit, cabang_id, nama, urutan, satuan, arah, jenis, start_value, target_value, metric_key, metric_cabang_ids, metric_param,
                                       periode_dari, periode_sampai, metric_rencana, pic_user_id, pic_label, source, request_key, created_by)
      values (v_idbaru, v_bulan, v_unit, v_cabang, v_nama, v_urut, v_satuan, v_arah, v_jenis, v_start, v_target, v_mkey, v_mcab, v_mparam,
              v_pdari, v_psampai, v_rencana, v_pic, v_piclabel, 'app', p_request_key, v_uid);
    else
      insert into public.okr_key_result(id, objective_id, bulan, nama, urutan, satuan, arah, jenis, start_value, target_value, metric_key, metric_cabang_ids, metric_param,
                                        periode_dari, periode_sampai, metric_rencana, pic_user_id, pic_label, source, request_key, created_by)
      values (v_idbaru, v_obj.id, v_obj.bulan, v_nama, v_urut, v_satuan, v_arah, v_jenis, v_start, v_target, v_mkey, v_mcab, v_mparam,
              v_pdari, v_psampai, v_rencana, v_pic, v_piclabel, 'app', p_request_key, v_uid);
    end if;
    v_hasil := jsonb_build_object('id', v_idbaru, 'revision', 0);
  else
    if p_tipe = 'objective' then
      update public.okr_objective set cabang_id = v_cabang, nama = v_nama, urutan = v_urut, satuan = v_satuan, arah = v_arah, jenis = v_jenis, start_value = v_start, target_value = v_target,
             metric_key = v_mkey, metric_cabang_ids = v_mcab, metric_param = v_mparam, periode_dari = v_pdari, periode_sampai = v_psampai, metric_rencana = v_rencana,
             pic_user_id = v_pic, pic_label = v_piclabel where id = p_id;
    else
      update public.okr_key_result set nama = v_nama, urutan = v_urut, satuan = v_satuan, arah = v_arah, jenis = v_jenis, start_value = v_start, target_value = v_target,
             metric_key = v_mkey, metric_cabang_ids = v_mcab, metric_param = v_mparam, periode_dari = v_pdari, periode_sampai = v_psampai, metric_rencana = v_rencana,
             pic_user_id = v_pic, pic_label = v_piclabel where id = p_id;
    end if;
    v_hasil := jsonb_build_object('id', p_id, 'revision', coalesce((v_old ->> 'revision')::integer, 0) + 1);
  end if;
  perform set_config('okr.alasan', '', true);
  perform public.okr_simpan_permintaan(p_request_key, 'simpan_' || p_tipe, v_payload, v_hasil);
  return v_hasil;
end $$;
revoke all on function public.okr_simpan_item(text, uuid, uuid, jsonb, text, uuid) from public, anon, authenticated, service_role;

create function public.okr_objective_simpan(p_id uuid, p_data jsonb, p_alasan text, p_request_key uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform admin_online_private.deny_admin_online();
  return public.okr_simpan_item('objective', p_id, null, p_data, p_alasan, p_request_key);
end $$;
revoke all on function public.okr_objective_simpan(uuid, jsonb, text, uuid) from public, anon, service_role;
grant execute on function public.okr_objective_simpan(uuid, jsonb, text, uuid) to authenticated;

create function public.okr_kr_simpan(p_id uuid, p_objective_id uuid, p_data jsonb, p_alasan text, p_request_key uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform admin_online_private.deny_admin_online();
  return public.okr_simpan_item('kr', p_id, p_objective_id, p_data, p_alasan, p_request_key);
end $$;
revoke all on function public.okr_kr_simpan(uuid, uuid, jsonb, text, uuid) from public, anon, service_role;
grant execute on function public.okr_kr_simpan(uuid, uuid, jsonb, text, uuid) to authenticated;

-- Tugas: kelola = semua kolom; PIC (okr.lihat, pic_user_id = akun ini) hanya status dan report tugasnya sendiri.
create function public.okr_tugas_simpan(p_id uuid, p_kr_id uuid, p_data jsonb, p_alasan text, p_request_key uuid) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '8s' as $$
declare
  v_payload jsonb; v_prior jsonb; v_old jsonb; v_new jsonb; v_hasil jsonb; k text; v_kelola boolean; v_t public.okr_tugas%rowtype;
  v_ok text[] := array['judul', 'pic_user_id', 'pic_label', 'status', 'deadline', 'report', 'nilai_aktivitas'];
  v_judul text; v_status text; v_pic uuid; v_piclabel text; v_deadline date; v_report text; v_nilai numeric; v_idbaru uuid := gen_random_uuid(); v_kr public.okr_key_result%rowtype;
begin
  perform admin_online_private.deny_admin_online();
  perform public.okr_wajib('okr.lihat');
  v_kelola := public.okr_boleh('okr.kelola');
  if p_data is null or jsonb_typeof(p_data) <> 'object' then raise exception 'OKR_DATA: isi harus berupa objek JSON.' using errcode = '22023'; end if;
  for k in select jsonb_object_keys(p_data) loop
    if not (k = any (v_ok)) then raise exception 'OKR_KUNCI: kolom "%" tidak dikenal.', k using errcode = '22023'; end if;
  end loop;
  if p_alasan is not null and char_length(p_alasan) > 500 then raise exception 'OKR_ALASAN: alasan paling panjang 500 karakter.' using errcode = '22023'; end if;
  v_payload := jsonb_build_object('id', p_id, 'kr', p_kr_id, 'data', p_data, 'alasan', p_alasan);
  v_prior := public.okr_ulang(p_request_key, 'simpan_tugas', v_payload);
  if v_prior is not null then return v_prior; end if;
  if p_id is null then
    if not v_kelola then raise exception 'OKR_DITOLAK: menambah tugas butuh hak okr.kelola.' using errcode = '42501'; end if;
    select * into v_kr from public.okr_key_result x where x.id = p_kr_id for share;
    if not found then raise exception 'OKR_INDUK: Key Result tidak ditemukan.' using errcode = '22023'; end if;
    if v_kr.archived_at is not null then raise exception 'OKR_ARSIP: Key Result sudah diarsipkan.' using errcode = '22023'; end if;
    v_new := jsonb_build_object('status', 'Belum') || p_data;
  else
    select * into v_t from public.okr_tugas x where x.id = p_id for update;
    if not found then raise exception 'OKR_TIDAK_ADA: tugas tidak ditemukan.' using errcode = '22023'; end if;
    if v_t.archived_at is not null then raise exception 'OKR_ARSIP: tugas sudah diarsipkan; pulihkan dulu.' using errcode = '22023'; end if;
    if not v_kelola then
      if v_t.pic_user_id is distinct from auth.uid() then
        raise exception 'OKR_DITOLAK: hanya PIC tugas ini (atau pemegang hak okr.kelola) yang boleh mengubahnya.' using errcode = '42501'; end if;
      for k in select jsonb_object_keys(p_data) loop
        if k not in ('status', 'report') then raise exception 'OKR_DITOLAK: PIC hanya boleh mengubah status dan report tugasnya.' using errcode = '42501'; end if;
      end loop;
    end if;
    v_new := to_jsonb(v_t) || p_data;
  end if;
  v_judul := nullif(btrim(coalesce(v_new ->> 'judul', '')), '');
  if v_judul is null or char_length(v_judul) < 2 or char_length(v_judul) > 500 then raise exception 'OKR_NAMA: judul tugas wajib diisi (2 sampai 500 karakter).' using errcode = '22023'; end if;
  v_status := coalesce(nullif(v_new ->> 'status', ''), 'Belum');
  if v_status not in ('Belum', 'Berjalan', 'Selesai', 'Tertunda') then raise exception 'OKR_STATUS: status harus Belum, Berjalan, Selesai atau Tertunda.' using errcode = '22023'; end if;
  v_deadline := nullif(v_new ->> 'deadline', '')::date;
  v_report := nullif(btrim(coalesce(v_new ->> 'report', '')), '');
  if v_report is not null and char_length(v_report) > 4000 then raise exception 'OKR_REPORT: report paling panjang 4000 karakter.' using errcode = '22023'; end if;
  v_nilai := public.okr_num(v_new -> 'nilai_aktivitas', 'nilai aktivitas');
  v_pic := nullif(v_new ->> 'pic_user_id', '')::uuid; v_piclabel := nullif(left(btrim(coalesce(v_new ->> 'pic_label', '')), 120), '');
  if v_pic is not null then
    if not exists (select 1 from public.profiles pr where pr.id = v_pic and pr.is_active and pr.role::text <> 'ADMIN_ONLINE') then
      raise exception 'OKR_PIC: akun PIC tidak aktif atau tidak ditemukan.' using errcode = '22023'; end if;
    if v_piclabel is null then select coalesce(nullif(btrim(pr.full_name), ''), 'Pengguna') into v_piclabel from public.profiles pr where pr.id = v_pic; end if;
  end if;
  perform set_config('okr.alasan', coalesce(p_alasan, ''), true);
  perform set_config('okr.aksi', '', true);
  if p_id is null then
    insert into public.okr_tugas(id, kr_id, judul, pic_user_id, pic_label, status, deadline, report, nilai_aktivitas, source, request_key, created_by)
    values (v_idbaru, p_kr_id, v_judul, v_pic, v_piclabel, v_status, v_deadline, v_report, v_nilai, 'app', p_request_key, auth.uid());
    v_hasil := jsonb_build_object('id', v_idbaru, 'revision', 0);
  else
    update public.okr_tugas set judul = v_judul, pic_user_id = v_pic, pic_label = v_piclabel, status = v_status, deadline = v_deadline, report = v_report, nilai_aktivitas = v_nilai where id = p_id;
    v_hasil := jsonb_build_object('id', p_id, 'revision', v_t.revision + 1);
  end if;
  perform set_config('okr.alasan', '', true);
  perform public.okr_simpan_permintaan(p_request_key, 'simpan_tugas', v_payload, v_hasil);
  return v_hasil;
end $$;
revoke all on function public.okr_tugas_simpan(uuid, uuid, jsonb, text, uuid) from public, anon, service_role;
grant execute on function public.okr_tugas_simpan(uuid, uuid, jsonb, text, uuid) to authenticated;

-- Arsip / pulihkan (tidak ada hapus permanen).
create function public.okr_arsip(p_tipe text, p_id uuid, p_arsip boolean, p_alasan text, p_request_key uuid) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '8s' as $$
declare v_payload jsonb; v_prior jsonb; v_hasil jsonb; v_ada boolean; v_uid uuid := auth.uid();
begin
  perform admin_online_private.deny_admin_online();
  perform public.okr_wajib('okr.kelola');
  if p_tipe not in ('objective', 'kr', 'tugas') then raise exception 'OKR_TIPE: tipe harus objective, kr atau tugas.' using errcode = '22023'; end if;
  if p_arsip is null then raise exception 'OKR_DATA: pilihan arsip/pulihkan wajib.' using errcode = '22023'; end if;
  if p_alasan is not null and char_length(p_alasan) > 500 then raise exception 'OKR_ALASAN: alasan paling panjang 500 karakter.' using errcode = '22023'; end if;
  v_payload := jsonb_build_object('tipe', p_tipe, 'id', p_id, 'arsip', p_arsip, 'alasan', p_alasan);
  v_prior := public.okr_ulang(p_request_key, 'arsip', v_payload);
  if v_prior is not null then return v_prior; end if;
  perform set_config('okr.alasan', coalesce(p_alasan, ''), true);
  perform set_config('okr.aksi', '', true);
  if p_tipe = 'objective' then
    select true into v_ada from public.okr_objective where id = p_id for update;
    if v_ada is null then raise exception 'OKR_TIDAK_ADA: data tidak ditemukan.' using errcode = '22023'; end if;
    update public.okr_objective set archived_at = case when p_arsip then now() end, archived_by = case when p_arsip then v_uid end,
           archive_reason = case when p_arsip then nullif(left(btrim(coalesce(p_alasan, '')), 500), '') end where id = p_id and (archived_at is not null) is distinct from p_arsip;
  elsif p_tipe = 'kr' then
    select true into v_ada from public.okr_key_result where id = p_id for update;
    if v_ada is null then raise exception 'OKR_TIDAK_ADA: data tidak ditemukan.' using errcode = '22023'; end if;
    if not p_arsip and exists (select 1 from public.okr_key_result k join public.okr_objective o on o.id = k.objective_id where k.id = p_id and o.archived_at is not null) then
      raise exception 'OKR_ARSIP: Objective induk masih diarsipkan; pulihkan Objective dulu.' using errcode = '22023'; end if;
    update public.okr_key_result set archived_at = case when p_arsip then now() end, archived_by = case when p_arsip then v_uid end,
           archive_reason = case when p_arsip then nullif(left(btrim(coalesce(p_alasan, '')), 500), '') end where id = p_id and (archived_at is not null) is distinct from p_arsip;
  else
    select true into v_ada from public.okr_tugas where id = p_id for update;
    if v_ada is null then raise exception 'OKR_TIDAK_ADA: data tidak ditemukan.' using errcode = '22023'; end if;
    if not p_arsip and exists (select 1 from public.okr_tugas t join public.okr_key_result k on k.id = t.kr_id where t.id = p_id and k.archived_at is not null) then
      raise exception 'OKR_ARSIP: Key Result induk masih diarsipkan; pulihkan Key Result dulu.' using errcode = '22023'; end if;
    update public.okr_tugas set archived_at = case when p_arsip then now() end, archived_by = case when p_arsip then v_uid end,
           archive_reason = case when p_arsip then nullif(left(btrim(coalesce(p_alasan, '')), 500), '') end where id = p_id and (archived_at is not null) is distinct from p_arsip;
  end if;
  perform set_config('okr.alasan', '', true);
  v_hasil := jsonb_build_object('id', p_id, 'arsip', p_arsip);
  perform public.okr_simpan_permintaan(p_request_key, 'arsip', v_payload, v_hasil);
  return v_hasil;
end $$;
revoke all on function public.okr_arsip(text, uuid, boolean, text, uuid) from public, anon, service_role;
grant execute on function public.okr_arsip(text, uuid, boolean, text, uuid) to authenticated;

-- Nilai manual: untuk KR manual, atau MENIMPA nilai otomatis (catatan wajib). p_nilai null = hapus (kembali otomatis / kosong).
create function public.okr_nilai_manual(p_tipe text, p_id uuid, p_nilai jsonb, p_catatan text, p_request_key uuid) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '8s' as $$
declare
  v_payload jsonb; v_prior jsonb; v_hasil jsonb; v_row jsonb; v_nilai numeric; v_key text; v_oto numeric; v_start numeric; v_target numeric; v_catatan text;
begin
  perform admin_online_private.deny_admin_online();
  perform public.okr_wajib('okr.kelola');
  if p_tipe not in ('objective', 'kr') then raise exception 'OKR_TIPE: tipe harus objective atau kr.' using errcode = '22023'; end if;
  v_nilai := public.okr_num(p_nilai, 'nilai manual');
  v_catatan := nullif(btrim(coalesce(p_catatan, '')), '');
  if v_catatan is not null and char_length(v_catatan) > 500 then raise exception 'OKR_CATATAN: catatan paling panjang 500 karakter.' using errcode = '22023'; end if;
  v_payload := jsonb_build_object('tipe', p_tipe, 'id', p_id, 'nilai', p_nilai, 'catatan', p_catatan);
  v_prior := public.okr_ulang(p_request_key, 'nilai_manual', v_payload);
  if v_prior is not null then return v_prior; end if;
  if p_tipe = 'kr' then select to_jsonb(x) into v_row from public.okr_key_result x where x.id = p_id for update;
  else select to_jsonb(x) into v_row from public.okr_objective x where x.id = p_id for update; end if;
  if v_row is null then raise exception 'OKR_TIDAK_ADA: data tidak ditemukan.' using errcode = '22023'; end if;
  if (v_row ->> 'archived_at') is not null then raise exception 'OKR_ARSIP: data sudah diarsipkan; pulihkan dulu.' using errcode = '22023'; end if;
  v_key := v_row ->> 'metric_key'; v_start := (v_row ->> 'start_value')::numeric; v_target := (v_row ->> 'target_value')::numeric;
  if v_nilai is not null and v_key is not null and v_catatan is null then
    raise exception 'OKR_CATATAN: menimpa nilai otomatis wajib disertai catatan alasan.' using errcode = '22023'; end if;
  perform set_config('okr.alasan', coalesce(v_catatan, ''), true);
  perform set_config('okr.aksi', '', true);
  if p_tipe = 'kr' then
    update public.okr_key_result set manual_value = v_nilai, manual_note = case when v_nilai is null then null else v_catatan end,
           manual_by = case when v_nilai is null then null else auth.uid() end, manual_at = case when v_nilai is null then null else now() end where id = p_id;
    select s.nilai_otomatis into v_oto from public.okr_snapshot s where s.kr_id = p_id order by s.tanggal desc limit 1;
  else
    update public.okr_objective set manual_value = v_nilai, manual_note = case when v_nilai is null then null else v_catatan end,
           manual_by = case when v_nilai is null then null else auth.uid() end, manual_at = case when v_nilai is null then null else now() end where id = p_id;
    select s.nilai_otomatis into v_oto from public.okr_snapshot s where s.objective_id = p_id order by s.tanggal desc limit 1;
  end if;
  if v_nilai is not null then
    perform public.okr_tulis_snapshot(p_tipe, p_id, v_nilai, v_oto, case when v_key is null then 'manual' else 'ditimpa' end, v_start, v_target);
  end if;
  perform set_config('okr.alasan', '', true);
  v_hasil := jsonb_build_object('id', p_id, 'nilai', v_nilai, 'sumber', case when v_nilai is null then (case when v_key is null then 'kosong' else 'otomatis' end) when v_key is null then 'manual' else 'ditimpa' end);
  perform public.okr_simpan_permintaan(p_request_key, 'nilai_manual', v_payload, v_hasil);
  return v_hasil;
end $$;
revoke all on function public.okr_nilai_manual(text, uuid, jsonb, text, uuid) from public, anon, service_role;
grant execute on function public.okr_nilai_manual(text, uuid, jsonb, text, uuid) to authenticated;

-- Perbarui dari data sistem: snapshot hari ini untuk Objective/KR bulan itu (idempoten per hari). p_ids = hanya item itu (dipakai layar per potongan agar tiap panggilan singkat).
create function public.okr_perbarui(p_bulan date, p_ids uuid[], p_request_key uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_b date; v_hari date := (now() at time zone 'Asia/Jakarta')::date; v_payload jsonb; v_prior jsonb; v_hasil jsonb;
  r record; v_res jsonb; v_dari date; v_sampai date; v_oto numeric; v_eff numeric; v_sumber text; v_ok integer := 0; v_lewat integer := 0; v_kosong integer := 0;
begin
  perform admin_online_private.deny_admin_online();
  perform public.okr_wajib('okr.lihat');
  if p_bulan is null then raise exception 'OKR_BULAN: bulan wajib diisi.' using errcode = '22023'; end if;
  v_b := date_trunc('month', p_bulan)::date;
  if exists (select 1 from public.branches b where b.is_active and not public.user_can_access_branch(b.id)) then
    raise exception 'OKR_CABANG_PARSIAL: perbarui dari data sistem hanya untuk akun yang boleh melihat semua cabang aktif (supaya angka bersama tidak parsial).' using errcode = '42501';
  end if;
  v_payload := jsonb_build_object('bulan', v_b, 'ids', p_ids, 'hari', v_hari);
  v_prior := public.okr_ulang(p_request_key, 'perbarui', v_payload);
  if v_prior is not null then return v_prior; end if;
  for r in
    select 'objective'::text tipe, o.id, o.bulan, o.metric_key, o.metric_cabang_ids, o.metric_param, o.periode_dari, o.periode_sampai, o.manual_value, o.start_value, o.target_value
      from public.okr_objective o where o.bulan = v_b and o.archived_at is null and (p_ids is null or o.id = any (p_ids))
    union all
    select 'kr', k.id, k.bulan, k.metric_key, k.metric_cabang_ids, k.metric_param, k.periode_dari, k.periode_sampai, k.manual_value, k.start_value, k.target_value
      from public.okr_key_result k join public.okr_objective o on o.id = k.objective_id
     where k.bulan = v_b and k.archived_at is null and o.archived_at is null and (p_ids is null or k.id = any (p_ids))
  loop
    v_oto := null;
    if r.metric_key is not null then
      v_dari := coalesce(r.periode_dari, r.bulan);
      v_sampai := least(coalesce(r.periode_sampai, ((r.bulan + interval '1 month')::date - 1)), v_hari);
      if v_sampai < v_dari then v_lewat := v_lewat + 1; continue; end if;
      v_res := public.okr_hitung_metrik(r.metric_key, v_dari, v_sampai, r.metric_cabang_ids, r.metric_param);
      if coalesce((v_res ->> 'ada_data')::boolean, false) then v_oto := (v_res ->> 'nilai')::numeric; end if;
    end if;
    if r.manual_value is not null then v_eff := r.manual_value; v_sumber := case when r.metric_key is null then 'manual' else 'ditimpa' end;
    elsif v_oto is not null then v_eff := v_oto; v_sumber := 'otomatis';
    else v_eff := null; end if;
    if v_eff is null then v_kosong := v_kosong + 1; continue; end if;
    perform public.okr_tulis_snapshot(r.tipe, r.id, v_eff, v_oto, v_sumber, r.start_value, r.target_value);
    v_ok := v_ok + 1;
  end loop;
  v_hasil := jsonb_build_object('tanggal', v_hari, 'diperbarui', v_ok, 'belum_ada_data', v_kosong, 'dilewati', v_lewat);
  perform public.okr_simpan_permintaan(p_request_key, 'perbarui', v_payload, v_hasil);
  return v_hasil;
end $$;
revoke all on function public.okr_perbarui(date, uuid[], uuid) from public, anon, service_role;
grant execute on function public.okr_perbarui(date, uuid[], uuid) to authenticated;

-- Salin dari bulan lalu: p_items = [{objective_id, start_value, target_value, krs:[{kr_id, start_value, target_value, tugas}]}]. Target baru ditentukan pengguna sebelum disimpan.
-- Nilai manual TIDAK ikut; konfigurasi metrik ikut; tugas yang belum Selesai ikut (status Belum, tanpa deadline/report). Idempoten per sumber (salin:<id>:<bulan>).
create function public.okr_salin_bulan(p_dari date, p_ke date, p_items jsonb, p_request_key uuid) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '8s' as $$
declare
  v_dari date; v_ke date; v_payload jsonb; v_prior jsonb; v_hasil jsonb; it jsonb; kr jsonb; o public.okr_objective%rowtype; k public.okr_key_result%rowtype;
  v_oid uuid; v_kid uuid; v_s numeric; v_t numeric; v_no integer := 0; v_nk integer := 0; v_nt integer := 0; v_ada integer := 0; t public.okr_tugas%rowtype; v_sid text;
begin
  perform admin_online_private.deny_admin_online();
  perform public.okr_wajib('okr.kelola');
  if p_dari is null or p_ke is null then raise exception 'OKR_BULAN: bulan asal dan tujuan wajib diisi.' using errcode = '22023'; end if;
  v_dari := date_trunc('month', p_dari)::date; v_ke := date_trunc('month', p_ke)::date;
  if v_dari = v_ke then raise exception 'OKR_BULAN: bulan tujuan harus berbeda dari bulan asal.' using errcode = '22023'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'OKR_DATA: pilih minimal satu Objective untuk disalin.' using errcode = '22023'; end if;
  v_payload := jsonb_build_object('dari', v_dari, 'ke', v_ke, 'items', p_items);
  v_prior := public.okr_ulang(p_request_key, 'salin', v_payload);
  if v_prior is not null then return v_prior; end if;
  perform set_config('okr.alasan', 'salin dari ' || to_char(v_dari, 'YYYY-MM'), true);
  perform set_config('okr.aksi', 'salin', true);
  for it in select * from jsonb_array_elements(p_items) loop
    select * into o from public.okr_objective x where x.id = (it ->> 'objective_id')::uuid and x.bulan = v_dari and x.archived_at is null;
    if not found then raise exception 'OKR_SALIN: Objective % bukan milik bulan asal atau sudah diarsipkan.', it ->> 'objective_id' using errcode = '22023'; end if;
    v_s := public.okr_num(it -> 'start_value', 'nilai awal'); v_t := public.okr_num(it -> 'target_value', 'target');
    perform public.okr_cek_nilai(v_s, v_t, o.arah);
    v_sid := 'salin:' || o.id::text || ':' || to_char(v_ke, 'YYYY-MM');
    select id into v_oid from public.okr_objective where source_id = v_sid;
    if v_oid is null then
      v_oid := gen_random_uuid();
      insert into public.okr_objective(id, bulan, unit, cabang_id, nama, urutan, satuan, arah, jenis, start_value, target_value, metric_key, metric_cabang_ids, metric_param,
                                       periode_dari, periode_sampai, metric_rencana, pic_user_id, pic_label, source, source_id, request_key, created_by)
      values (v_oid, v_ke, o.unit, o.cabang_id, o.nama, o.urutan, o.satuan, o.arah, o.jenis, v_s, v_t, o.metric_key, o.metric_cabang_ids, o.metric_param,
              null, null, o.metric_rencana, o.pic_user_id, o.pic_label, 'salin', v_sid, p_request_key, auth.uid());
      v_no := v_no + 1;
    else v_ada := v_ada + 1; end if;
    for kr in select * from jsonb_array_elements(coalesce(it -> 'krs', '[]'::jsonb)) loop
      select * into k from public.okr_key_result x where x.id = (kr ->> 'kr_id')::uuid and x.objective_id = o.id and x.archived_at is null;
      if not found then raise exception 'OKR_SALIN: Key Result % bukan milik Objective itu atau sudah diarsipkan.', kr ->> 'kr_id' using errcode = '22023'; end if;
      v_s := public.okr_num(kr -> 'start_value', 'nilai awal'); v_t := public.okr_num(kr -> 'target_value', 'target');
      perform public.okr_cek_nilai(v_s, v_t, k.arah);
      v_sid := 'salin:' || k.id::text || ':' || to_char(v_ke, 'YYYY-MM');
      select id into v_kid from public.okr_key_result where source_id = v_sid;
      if v_kid is null then
        v_kid := gen_random_uuid();
        insert into public.okr_key_result(id, objective_id, bulan, nama, urutan, satuan, arah, jenis, start_value, target_value, metric_key, metric_cabang_ids, metric_param,
                                          periode_dari, periode_sampai, metric_rencana, pic_user_id, pic_label, source, source_id, request_key, created_by)
        values (v_kid, v_oid, v_ke, k.nama, k.urutan, k.satuan, k.arah, k.jenis, v_s, v_t, k.metric_key, k.metric_cabang_ids, k.metric_param,
                null, null, k.metric_rencana, k.pic_user_id, k.pic_label, 'salin', v_sid, p_request_key, auth.uid());
        v_nk := v_nk + 1;
        if coalesce((kr ->> 'tugas')::boolean, false) then
          for t in select * from public.okr_tugas x where x.kr_id = k.id and x.archived_at is null and x.status <> 'Selesai' loop
            insert into public.okr_tugas(kr_id, judul, pic_user_id, pic_label, status, source, source_id, request_key, created_by)
            values (v_kid, t.judul, t.pic_user_id, t.pic_label, 'Belum', 'salin', 'salin:' || t.id::text || ':' || to_char(v_ke, 'YYYY-MM'), p_request_key, auth.uid());
            v_nt := v_nt + 1;
          end loop;
        end if;
      else v_ada := v_ada + 1; end if;
    end loop;
  end loop;
  perform set_config('okr.alasan', '', true); perform set_config('okr.aksi', '', true);
  v_hasil := jsonb_build_object('bulan', v_ke, 'objective', v_no, 'kr', v_nk, 'tugas', v_nt, 'sudah_ada', v_ada);
  perform public.okr_simpan_permintaan(p_request_key, 'salin', v_payload, v_hasil);
  return v_hasil;
end $$;
revoke all on function public.okr_salin_bulan(date, date, jsonb, uuid) from public, anon, service_role;
grant execute on function public.okr_salin_bulan(date, date, jsonb, uuid) to authenticated;

-- ───────────────────────── 7. Pemeriksaan pemasangan ─────────────────────────
do $check$
declare t text; f text;
begin
  if not exists (select 1 from role_settings_private.action_catalog where id = 'okr.lihat' and enforced) or not exists (select 1 from role_settings_private.action_catalog where id = 'okr.kelola' and enforced)
     or (select count(*) from role_settings_private.action_modules where id in ('okr.lihat', 'okr.kelola')) <> 2 then
    raise exception 'OKR_CHECK: katalog aksi Akses Grup belum lengkap'; end if;
  foreach t in array array['okr_objective', 'okr_key_result', 'okr_tugas', 'okr_snapshot', 'okr_riwayat', 'okr_permintaan'] loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then raise exception 'OKR_CHECK: RLS % mati', t; end if;
    if has_table_privilege('authenticated', 'public.' || t, 'select') or has_table_privilege('anon', 'public.' || t, 'select')
       or has_table_privilege('authenticated', 'public.' || t, 'insert') or has_table_privilege('service_role', 'public.' || t, 'select') then
      raise exception 'OKR_CHECK: klien masih punya hak langsung atas %', t; end if;
  end loop;
  foreach f in array array['okr_boleh(text)', 'okr_hitung_metrik(text,date,date,uuid[],numeric)', 'okr_simpan_item(text,uuid,uuid,jsonb,text,uuid)', 'okr_tulis_snapshot(text,uuid,numeric,numeric,text,numeric,numeric)', 'okr_dok_petshop(date,date,uuid[])'] loop
    if has_function_privilege('authenticated', ('public.' || f)::regprocedure, 'execute') or has_function_privilege('anon', ('public.' || f)::regprocedure, 'execute') then
      raise exception 'OKR_CHECK: fungsi internal % dapat dipanggil klien', f; end if;
  end loop;
  if position('okr.kelola' in pg_get_functiondef('public.okr_arsip(text,uuid,boolean,text,uuid)'::regprocedure)) = 0 then raise exception 'OKR_CHECK: arsip tidak memeriksa hak kelola'; end if;
end $check$;

-- Pagar Admin Online (#549): fungsi SECURITY DEFINER baru diberi penjaga deny_admin_online() dan tabel baru diberi pagar baca/tulis. Idempotent.
select admin_online_private.guard_all();
select admin_online_private.fence_all();
