-- Pet Hotel: jadwal feeding, catat Visit (feeding/monitoring/bermain/jalan/mandi/obat) dengan foto/video, galeri, eskalasi sakit, laporan.
-- (permintaan Andri, 1 Des 2026: "untuk pet hotel itu ada visit untuk feeding dan dokumentasi ... mirip ranap").
-- apply as ONE transaction (the Supabase CLI runs this file in one; there is no begin/commit in it).
--
-- Di atas rawat inap tipe pet_hotel (20261028120000). SEMUA ADITIF: tabel baru + fungsi baru + bucket privat baru + kebijakan storage baru.
-- Tidak ada kolom/fungsi/ACL lama yang diubah. Penagihan TIDAK disentuh (invoices, invoice_items, prescription_items, harga tetap).
--
-- ASUMSI (belum dikonfirmasi Andri): "Visit" pet hotel = satu sesi perawatan yang dicatat paramedis/petugas (bukan visit dokter, bukan item tagihan);
--   penanda Rp0 "Pet Hotel ... (Visit 1)/(Visit 2)" di tagihan tetap dimasukkan staf seperti sekarang; foto/video dibagikan ke pemilik hanya
--   lewat tautan privat berumur pendek yang dikirim staf (tidak otomatis).
--
-- MODEL
--   pet_hotel_plan        : rencana check-in per tamu (makanan, jam feeding, obat rutin, barang titipan, kontak darurat, perilaku/alergi)
--   pet_hotel_session     : satu sesi yang dicatat (jadwal 'slot' atau di luar jadwal); status selesai|dilewati; kunci anti-dobel
--   pet_hotel_media       : foto/video per sesi (hanya metadata + jalur storage; berkas di bucket privat pet-hotel-media)
--   pet_hotel_edits       : snapshot sebelum tiap perubahan (hanya ditambah)
--   pet_hotel_share       : catatan tiap pembagian ke pemilik (hanya ditambah)
--   pet_hotel_escalation  : pindah ke rawat inap sakit (satu kali, hanya ditambah)
--   Tabel punya RLS aktif TANPA hak klien: semua baca/tulis lewat fungsi SECURITY DEFINER (search_path kosong, tanpa anon, Admin Online ditolak).
--   Jadwal TIDAK disimpan: slot dihitung dari rencana (clinic_private.pet_hotel_slots); baris sesi baru ada setelah dicatat/dilewati.
--   Cabang: user_can_access_branch (sama dengan ranap). Tulis: modul klinik (inpatient_clinic_module_access) + stay tipe pet_hotel + belum pulang.
--
-- Batal (satu transaksi; tabel/fungsi baru saja, tidak ada data lama yang terpengaruh):
--   drop function public.pet_hotel_checkin_save(uuid, jsonb, text, text), public.pet_hotel_session_save(uuid, date, smallint, jsonb, jsonb, text),
--     public.pet_hotel_session_edit(uuid, jsonb, text, text), public.pet_hotel_media_add(uuid, jsonb), public.pet_hotel_media_hide(uuid, text),
--     public.pet_hotel_share_record(uuid, uuid[], integer, text), public.pet_hotel_escalate(uuid, text, text),
--     public.pet_hotel_board(uuid, date, timestamptz), public.pet_hotel_stay_detail(uuid, timestamptz), public.pet_hotel_report(date, date, uuid, timestamptz);
--   drop policy pet_hotel_media_baca on storage.objects; drop policy pet_hotel_media_tulis on storage.objects; drop policy pet_hotel_media_hapus on storage.objects;
--   drop function public.pet_hotel_berkas_boleh_baca(text, text), public.pet_hotel_berkas_boleh_tulis(text), public.pet_hotel_berkas_boleh_hapus(text, text);
--   drop function clinic_private.pet_hotel_media_masuk(public.pet_hotel_session, jsonb);
--   delete from public.activity_log_sources where entity in ('pet_hotel_plan', 'pet_hotel_session', 'pet_hotel_media');
--   delete from role_settings_private.submenu_catalog where id = 'klinik.pet-hotel';
--   drop table public.pet_hotel_share, public.pet_hotel_escalation, public.pet_hotel_edits, public.pet_hotel_media, public.pet_hotel_session, public.pet_hotel_plan;
--   drop function public.guard_pet_hotel_append_only(), public.guard_pet_hotel_session(), public.guard_pet_hotel_media();
--   drop function clinic_private.pet_hotel_objek_ada(text), clinic_private.pet_hotel_stay(uuid, text), clinic_private.pet_hotel_actor(boolean),
--     clinic_private.pet_hotel_slots(uuid, date, date), clinic_private.pet_hotel_wib(timestamptz), clinic_private.pet_hotel_jam_ok(text[]), clinic_private.pet_hotel_cfg();
--   (bucket boleh ditinggal; kalau perlu: delete from storage.objects where bucket_id = 'pet-hotel-media'; delete from storage.buckets where id = 'pet-hotel-media';)
set local lock_timeout = '5s';

do $check$
begin
  if to_regclass('public.inpatient_records') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'inpatient_records' and column_name = 'stay_type') then
    raise exception 'PET_HOTEL_DASAR: rawat inap bertipe (20261028120000) belum terpasang';
  end if;
  if to_regprocedure('admin_online_private.deny_admin_online()') is null or to_regprocedure('public.inpatient_clinic_module_access()') is null
     or to_regprocedure('public.clinic_staff_name(uuid,uuid,text)') is null then
    raise exception 'PET_HOTEL_DASAR: fungsi dasar (Admin Online / modul klinik / nama petugas) belum terpasang';
  end if;
end $check$;

-- ───────────── 0b. Katalog Akses Grup: sub-menu Pet Hotel di modul Klinik (dipasang SEBELUM aplikasi dideploy; bawaannya semua sub-menu boleh) ─────────────
insert into role_settings_private.submenu_catalog(id, module_id) values
('klinik.pet-hotel','klinik')
on conflict (id) do nothing;

-- ───────────── 1. Satu tempat untuk angka ─────────────
create function clinic_private.pet_hotel_cfg() returns jsonb
language sql immutable security invoker set search_path = '' as $fn$
  select jsonb_build_object(
    'slot_maks', 6,                 -- jam feeding per hari
    'terlewat_menit', 60,           -- slot lewat sekian menit tanpa catatan = Terlewat
    'mundur_hari', 2,               -- catatan boleh diisi mundur paling jauh sekian hari
    'media_maks', 6,                -- foto/video per sesi
    'video_maks', 2,                -- video per sesi
    'foto_maks_byte', 5242880,      -- 5 MB per foto (browser mengompres dulu)
    'video_maks_byte', 26214400,    -- 25 MB per video
    'bagi_maks', 6,                 -- berkas per pembagian
    'bagi_hari', jsonb_build_array(1, 3, 7),
    'rentang_laporan_maks', 93
  )
$fn$;
revoke all on function clinic_private.pet_hotel_cfg() from public, anon, authenticated, service_role;

create function clinic_private.pet_hotel_wib(p_ts timestamptz) returns date
language sql immutable security invoker set search_path = '' as $fn$
  select (p_ts at time zone 'Asia/Jakarta')::date
$fn$;
revoke all on function clinic_private.pet_hotel_wib(timestamptz) from public, anon, authenticated, service_role;

-- Jam feeding: 0..6 jam 'HH:MM' (00:00-23:59), tidak kembar, urut naik.
create function clinic_private.pet_hotel_jam_ok(p_jam text[]) returns boolean
language sql immutable security invoker set search_path = '' as $fn$
  select p_jam is not null and cardinality(p_jam) <= 6
     and not exists (select 1 from unnest(p_jam) j where j is null or j !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
     and (select coalesce(bool_and(a.j < a.nxt), true) from (select j, lead(j) over (order by o) nxt from unnest(p_jam) with ordinality as t(j, o)) a where a.nxt is not null)
$fn$;
revoke all on function clinic_private.pet_hotel_jam_ok(text[]) from public, anon, authenticated, service_role;

-- ───────────── 2. Tabel ─────────────
create table public.pet_hotel_plan (
  id uuid primary key default gen_random_uuid(),
  stay_id uuid not null unique references public.inpatient_records(id) on delete restrict,
  branch_id uuid not null references public.branches(id),
  tgl_masuk date not null,
  rencana_keluar date,
  makanan_dari text not null check (makanan_dari in ('pemilik', 'klinik')),
  merek text check (merek is null or length(merek) <= 120),
  porsi text check (porsi is null or length(porsi) <= 120),
  feeding_jam text[] not null default '{}' check (clinic_private.pet_hotel_jam_ok(feeding_jam)),
  obat_rutin text check (obat_rutin is null or length(obat_rutin) <= 1000),
  barang_titipan jsonb not null default '[]'::jsonb check (jsonb_typeof(barang_titipan) = 'array' and jsonb_array_length(barang_titipan) <= 30),
  barang_catatan text check (barang_catatan is null or length(barang_catatan) <= 1000),
  kontak_darurat_nama text check (kontak_darurat_nama is null or length(kontak_darurat_nama) <= 120),
  kontak_darurat_hp text check (kontak_darurat_hp is null or kontak_darurat_hp ~ '^[0-9+][0-9 ()-]{5,19}$'),
  perilaku text check (perilaku is null or length(perilaku) <= 1000),
  alergi text check (alergi is null or length(alergi) <= 1000),
  berakhir_at timestamptz,
  revision integer not null default 1,
  last_request_key text not null check (length(last_request_key) between 8 and 100),
  last_request_hash text not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_by uuid,
  updated_at timestamptz,
  constraint pet_hotel_plan_rencana check (rencana_keluar is null or rencana_keluar >= tgl_masuk)
);
comment on table public.pet_hotel_plan is 'Rencana check-in pet hotel per rawat inap (makanan, jam feeding, barang titipan, kontak darurat). Jadwal harian dihitung dari sini; tidak disimpan per hari.';
create index pet_hotel_plan_cabang_idx on public.pet_hotel_plan (branch_id);

create table public.pet_hotel_session (
  id uuid primary key default gen_random_uuid(),
  stay_id uuid not null references public.inpatient_records(id) on delete restrict,
  branch_id uuid not null references public.branches(id),
  tanggal date not null,
  slot smallint check (slot is null or slot between 1 and 6),
  jam_rencana time,
  status text not null default 'selesai' check (status in ('selesai', 'dilewati')),
  jenis text not null default 'feeding' check (jenis in ('feeding', 'monitoring', 'bermain', 'jalan', 'mandi', 'obat')),
  waktu timestamptz not null,
  porsi text check (porsi is null or length(porsi) <= 120),
  makan_habis text check (makan_habis is null or makan_habis in ('habis', 'sebagian', 'tidak')),
  minum text check (minum is null or minum in ('normal', 'sedikit', 'tidak')),
  bab text check (bab is null or bab in ('normal', 'lembek', 'diare', 'tidak')),
  bak text check (bak is null or bak in ('normal', 'sedikit', 'tidak')),
  kondisi text check (kondisi is null or kondisi in ('baik', 'lesu', 'muntah', 'diare', 'lainnya')),
  catatan text check (catatan is null or length(catatan) <= 1000),
  paramedic_id uuid references public.employees(id) on delete restrict,
  paramedic_name text,
  request_key text not null unique check (length(request_key) between 8 and 100),
  request_hash text not null,
  recorded_by uuid not null,
  recorded_at timestamptz not null default now(),
  revision integer not null default 1,
  constraint pet_hotel_session_slot_jam check ((slot is null) = (jam_rencana is null)),
  constraint pet_hotel_session_slot_feeding check (slot is null or jenis = 'feeding'),
  constraint pet_hotel_session_dilewati_alasan check (status <> 'dilewati' or (catatan is not null and length(btrim(catatan)) >= 3)),
  constraint pet_hotel_session_selesai_lengkap check (status = 'dilewati' or (kondisi is not null and paramedic_id is not null))
);
comment on table public.pet_hotel_session is 'Satu Visit pet hotel (feeding/monitoring/...) yang dicatat petugas, atau slot jadwal yang dilewati dengan alasan. Perubahan hanya lewat pet_hotel_session_edit (snapshot di pet_hotel_edits).';
create unique index pet_hotel_session_slot_uq on public.pet_hotel_session (stay_id, tanggal, slot) where slot is not null;
create index pet_hotel_session_stay_idx on public.pet_hotel_session (stay_id, tanggal, waktu);
create index pet_hotel_session_cabang_idx on public.pet_hotel_session (branch_id, tanggal);

create table public.pet_hotel_media (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.pet_hotel_session(id) on delete restrict,
  stay_id uuid not null references public.inpatient_records(id) on delete restrict,
  branch_id uuid not null references public.branches(id),
  storage_path text not null unique check (length(storage_path) <= 200),
  media_type text not null check (media_type in ('foto', 'video')),
  mime text not null check (mime in ('image/jpeg', 'image/png', 'video/mp4', 'video/quicktime', 'video/webm')),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 26214400),
  uploaded_by uuid not null,
  created_at timestamptz not null default now(),
  hidden_at timestamptz,
  hidden_by uuid,
  hidden_reason text check (hidden_reason is null or length(hidden_reason) between 3 and 500),
  constraint pet_hotel_media_tipe_mime check ((media_type = 'foto' and mime in ('image/jpeg', 'image/png')) or (media_type = 'video' and mime in ('video/mp4', 'video/quicktime', 'video/webm'))),
  constraint pet_hotel_media_foto_ukuran check (media_type = 'video' or size_bytes <= 5242880),
  constraint pet_hotel_media_sembunyi check ((hidden_at is null) = (hidden_by is null) and (hidden_at is null) = (hidden_reason is null))
);
comment on table public.pet_hotel_media is 'Metadata foto/video sesi pet hotel (berkas ada di bucket privat pet-hotel-media). Tidak ada URL publik; disembunyikan, tidak dihapus.';
create index pet_hotel_media_session_idx on public.pet_hotel_media (session_id);
create index pet_hotel_media_stay_idx on public.pet_hotel_media (stay_id, created_at);

create table public.pet_hotel_edits (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('plan', 'session')),
  ref_id uuid not null,
  stay_id uuid not null references public.inpatient_records(id) on delete restrict,
  branch_id uuid not null references public.branches(id),
  before jsonb not null,
  alasan text not null check (length(btrim(alasan)) between 3 and 500),
  request_key text not null unique check (length(request_key) between 8 and 100),
  edited_by uuid not null,
  edited_at timestamptz not null default now()
);
comment on table public.pet_hotel_edits is 'Snapshot SEBELUM tiap perubahan rencana/sesi pet hotel. Hanya ditambah.';
create index pet_hotel_edits_ref_idx on public.pet_hotel_edits (ref_id, edited_at);

create table public.pet_hotel_share (
  id uuid primary key default gen_random_uuid(),
  stay_id uuid not null references public.inpatient_records(id) on delete restrict,
  branch_id uuid not null references public.branches(id),
  media_ids uuid[] not null check (cardinality(media_ids) between 1 and 6),
  hari smallint not null check (hari in (1, 3, 7)),
  expires_at timestamptz not null,
  request_key text not null unique check (length(request_key) between 8 and 100),
  created_by uuid not null,
  created_at timestamptz not null default now()
);
comment on table public.pet_hotel_share is 'Catatan tiap pembagian foto/video ke pemilik (tautan privat berumur 1/3/7 hari yang dikirim staf). Hanya ditambah.';
create index pet_hotel_share_stay_idx on public.pet_hotel_share (stay_id, created_at);

create table public.pet_hotel_escalation (
  id uuid primary key default gen_random_uuid(),
  stay_id uuid not null unique references public.inpatient_records(id) on delete restrict,
  branch_id uuid not null references public.branches(id),
  alasan text not null check (length(btrim(alasan)) between 3 and 500),
  request_key text not null unique check (length(request_key) between 8 and 100),
  created_by uuid not null,
  created_at timestamptz not null default now()
);
comment on table public.pet_hotel_escalation is 'Pet hotel dipindah menjadi rawat inap sakit (rawat inap yang sama; riwayat tetap). Satu kali per rawat inap.';

alter table public.pet_hotel_plan enable row level security;
alter table public.pet_hotel_session enable row level security;
alter table public.pet_hotel_media enable row level security;
alter table public.pet_hotel_edits enable row level security;
alter table public.pet_hotel_share enable row level security;
alter table public.pet_hotel_escalation enable row level security;
-- Tanpa kebijakan dan tanpa hak tabel untuk klien: semua baca/tulis lewat fungsi SECURITY DEFINER (gerbang peran + cabang).
revoke all on table public.pet_hotel_plan, public.pet_hotel_session, public.pet_hotel_media, public.pet_hotel_edits, public.pet_hotel_share, public.pet_hotel_escalation
  from public, anon, authenticated, service_role;

-- ───────────── 3. Penjaga: riwayat hanya bertambah ─────────────
create function public.guard_pet_hotel_append_only() returns trigger
language plpgsql security invoker set search_path = '' as $fn$
begin
  raise exception using errcode = '42501', message = 'PET_HOTEL_TETAP: ' || tg_table_name || ' hanya bisa ditambah, tidak bisa diubah atau dihapus.';
end $fn$;
revoke all on function public.guard_pet_hotel_append_only() from public, anon, authenticated, service_role;
create trigger pet_hotel_edits_append_only before update or delete on public.pet_hotel_edits for each row execute function public.guard_pet_hotel_append_only();
create trigger pet_hotel_edits_no_truncate before truncate on public.pet_hotel_edits for each statement execute function public.guard_pet_hotel_append_only();
create trigger pet_hotel_share_append_only before update or delete on public.pet_hotel_share for each row execute function public.guard_pet_hotel_append_only();
create trigger pet_hotel_share_no_truncate before truncate on public.pet_hotel_share for each statement execute function public.guard_pet_hotel_append_only();
create trigger pet_hotel_escalation_append_only before update or delete on public.pet_hotel_escalation for each row execute function public.guard_pet_hotel_append_only();
create trigger pet_hotel_escalation_no_truncate before truncate on public.pet_hotel_escalation for each statement execute function public.guard_pet_hotel_append_only();

-- Sesi: tidak pernah dihapus; identitas (stay, cabang, tanggal, slot, kunci, pencatat) tidak berubah.
create function public.guard_pet_hotel_session() returns trigger
language plpgsql security invoker set search_path = '' as $fn$
begin
  if tg_op = 'DELETE' or tg_op = 'TRUNCATE' then
    raise exception using errcode = '42501', message = 'PET_HOTEL_TETAP: sesi pet hotel tidak bisa dihapus.';
  end if;
  if new.stay_id is distinct from old.stay_id or new.branch_id is distinct from old.branch_id or new.tanggal is distinct from old.tanggal
     or new.slot is distinct from old.slot or new.jam_rencana is distinct from old.jam_rencana or new.request_key is distinct from old.request_key
     or new.request_hash is distinct from old.request_hash or new.recorded_by is distinct from old.recorded_by or new.recorded_at is distinct from old.recorded_at then
    raise exception using errcode = '42501', message = 'PET_HOTEL_TETAP: identitas sesi (cabang, tanggal, slot, pencatat) tidak bisa diubah.';
  end if;
  return new;
end $fn$;
revoke all on function public.guard_pet_hotel_session() from public, anon, authenticated, service_role;
create trigger pet_hotel_session_guard before update or delete on public.pet_hotel_session for each row execute function public.guard_pet_hotel_session();
create trigger pet_hotel_session_no_truncate before truncate on public.pet_hotel_session for each statement execute function public.guard_pet_hotel_session();

-- Media: tidak pernah dihapus; hanya kolom "sembunyi" yang boleh diisi (sekali).
create function public.guard_pet_hotel_media() returns trigger
language plpgsql security invoker set search_path = '' as $fn$
begin
  if tg_op = 'DELETE' or tg_op = 'TRUNCATE' then
    raise exception using errcode = '42501', message = 'PET_HOTEL_TETAP: foto/video pet hotel tidak bisa dihapus (hanya disembunyikan).';
  end if;
  if new.id is distinct from old.id or new.session_id is distinct from old.session_id or new.stay_id is distinct from old.stay_id or new.branch_id is distinct from old.branch_id
     or new.storage_path is distinct from old.storage_path or new.media_type is distinct from old.media_type or new.mime is distinct from old.mime
     or new.size_bytes is distinct from old.size_bytes or new.uploaded_by is distinct from old.uploaded_by or new.created_at is distinct from old.created_at
     or (old.hidden_at is not null and (new.hidden_at is distinct from old.hidden_at or new.hidden_by is distinct from old.hidden_by or new.hidden_reason is distinct from old.hidden_reason)) then
    raise exception using errcode = '42501', message = 'PET_HOTEL_TETAP: metadata foto/video tidak bisa diubah (hanya disembunyikan sekali).';
  end if;
  return new;
end $fn$;
revoke all on function public.guard_pet_hotel_media() from public, anon, authenticated, service_role;
create trigger pet_hotel_media_guard before update or delete on public.pet_hotel_media for each row execute function public.guard_pet_hotel_media();
create trigger pet_hotel_media_no_truncate before truncate on public.pet_hotel_media for each statement execute function public.guard_pet_hotel_media();

-- ───────────── 4. Pembantu: gerbang, jadwal, objek storage ─────────────
-- Pelaku: pengguna aktif, bukan Admin Online; tulis butuh modul klinik (sama dengan masuk rawat inap bertipe).
create function clinic_private.pet_hotel_actor(p_tulis boolean) returns uuid
language plpgsql security definer set search_path = '' as $fn$
begin
  perform admin_online_private.deny_admin_online();
  if coalesce(auth.role(), '') <> 'authenticated' or auth.uid() is null
     or not exists (select 1 from public.profiles where id = auth.uid() and is_active) then
    raise exception using errcode = 'P0001', message = 'ACCESS_DENIED: pengguna tidak aktif atau tidak terautentikasi';
  end if;
  if p_tulis and not public.inpatient_clinic_module_access() then
    raise exception using errcode = 'P0001', message = 'ACCESS_DENIED: peran ini tidak memiliki akses modul klinik';
  end if;
  return auth.uid();
end $fn$;
revoke all on function clinic_private.pet_hotel_actor(boolean) from public, anon, authenticated, service_role;

-- Rawat inap + gerbang menurut mode:
--   'tulis' : modul klinik, cabang, tipe pet_hotel, belum pulang (kunci baris)
--   'bagi'  : modul klinik, cabang, tamu pet hotel (tipe pet_hotel ATAU punya rencana, termasuk yang sudah pulang/eskalasi)
--   'baca'  : cabang, tamu pet hotel (tipe pet_hotel atau punya rencana)
create function clinic_private.pet_hotel_stay(p_stay uuid, p_mode text) returns public.inpatient_records
language plpgsql security definer set search_path = '' as $fn$
declare r public.inpatient_records%rowtype;
begin
  perform clinic_private.pet_hotel_actor(p_mode in ('tulis', 'bagi'));
  if p_mode = 'tulis' then
    select * into r from public.inpatient_records where id = p_stay for update;
  else
    select * into r from public.inpatient_records where id = p_stay;
  end if;
  if not found or not public.user_can_access_branch(r.branch_id) then
    raise exception using errcode = 'P0001', message = 'ACCESS_DENIED: rawat inap tidak dapat diakses';
  end if;
  if p_mode = 'tulis' then
    if r.stay_type is distinct from 'pet_hotel' then
      raise exception using errcode = 'P0001', message = 'PET_HOTEL_TIPE: hanya untuk rawat inap bertipe Pet hotel';
    end if;
    if r.discharged_at is not null then
      raise exception using errcode = 'P0001', message = 'PET_HOTEL_SELESAI: tamu sudah check-out; catatan baru tidak bisa ditambah';
    end if;
  elsif r.stay_type is distinct from 'pet_hotel' and not exists (select 1 from public.pet_hotel_plan p where p.stay_id = r.id) then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_TIPE: bukan tamu pet hotel';
  end if;
  return r;
end $fn$;
revoke all on function clinic_private.pet_hotel_stay(uuid, text) from public, anon, authenticated, service_role;

-- Slot jadwal untuk rentang tanggal (WIB). Slot sebelum jam masuk dan sesudah jam pulang/eskalasi tidak direncanakan.
create function clinic_private.pet_hotel_slots(p_stay uuid, p_dari date, p_sampai date)
returns table (tanggal date, slot smallint, jam time, planned_at timestamptz)
language sql stable security definer set search_path = '' as $fn$
  select d.d::date, (j.o)::smallint, j.t::time, ((d.d::date + j.t::time) at time zone 'Asia/Jakarta')
    from public.pet_hotel_plan p
    join public.inpatient_records r on r.id = p.stay_id
    cross join lateral generate_series((greatest(p_dari, p.tgl_masuk, clinic_private.pet_hotel_wib(r.admitted_at)))::timestamp,
                                       (least(p_sampai, coalesce(clinic_private.pet_hotel_wib(r.discharged_at), p_sampai), coalesce(clinic_private.pet_hotel_wib(p.berakhir_at), p_sampai)))::timestamp,
                                       interval '1 day') as d(d)
    cross join lateral unnest(p.feeding_jam) with ordinality as j(t, o)
   where p.stay_id = p_stay
     and p_sampai - p_dari <= 93
     and ((d.d::date + j.t::time) at time zone 'Asia/Jakarta') >= r.admitted_at
     and (r.discharged_at is null or ((d.d::date + j.t::time) at time zone 'Asia/Jakarta') <= r.discharged_at)
     and (p.berakhir_at is null or ((d.d::date + j.t::time) at time zone 'Asia/Jakarta') <= p.berakhir_at)
$fn$;
revoke all on function clinic_private.pet_hotel_slots(uuid, date, date) from public, anon, authenticated, service_role;

-- Objek storage ada dan milik pemanggil (hanya Supabase asli: butuh kolom owner_id; selain itu dilewati seperti pola komplain).
create function clinic_private.pet_hotel_objek_ada(p_path text) returns boolean
language plpgsql stable security definer set search_path = '' as $fn$
declare v boolean;
begin
  if to_regclass('storage.objects') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'objects' and column_name = 'owner_id') then
    return true;
  end if;
  execute 'select exists (select 1 from storage.objects o where o.bucket_id = $1 and o.name = $2 and coalesce(o.owner_id, o.owner::text) = $3)'
    into v using 'pet-hotel-media', p_path, auth.uid()::text;
  return coalesce(v, false);
end $fn$;
revoke all on function clinic_private.pet_hotel_objek_ada(text) from public, anon, authenticated, service_role;

-- Masukkan metadata media untuk satu sesi (dipanggil dari fungsi simpan/tambah; gerbang sudah lewat).
create function clinic_private.pet_hotel_media_masuk(p_sesi public.pet_hotel_session, p_media jsonb) returns integer
language plpgsql security definer set search_path = '' as $fn$
declare
  v_cfg jsonb := clinic_private.pet_hotel_cfg();
  m jsonb; v_path text; v_tipe text; v_mime text; v_size bigint; v_n integer := 0; v_ada integer; v_video integer;
begin
  if p_media is null or jsonb_typeof(p_media) = 'null' then return 0; end if;
  if jsonb_typeof(p_media) <> 'array' then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_MEDIA: daftar foto/video tidak valid';
  end if;
  if p_sesi.status = 'dilewati' and jsonb_array_length(p_media) > 0 then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_MEDIA: slot yang dilewati tidak bisa diberi foto/video';
  end if;
  select count(*), count(*) filter (where media_type = 'video') into v_ada, v_video
    from public.pet_hotel_media where session_id = p_sesi.id and hidden_at is null;
  if v_ada + jsonb_array_length(p_media) > (v_cfg ->> 'media_maks')::int then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_MEDIA: paling banyak ' || (v_cfg ->> 'media_maks') || ' foto/video per sesi';
  end if;
  for m in select value from jsonb_array_elements(p_media) loop
    if jsonb_typeof(m) <> 'object' then
      raise exception using errcode = 'P0001', message = 'PET_HOTEL_MEDIA: isian foto/video tidak valid';
    end if;
    v_path := m ->> 'path'; v_tipe := m ->> 'type'; v_mime := lower(coalesce(m ->> 'mime', ''));
    begin v_size := (m ->> 'size')::bigint; exception when others then v_size := null; end;
    if v_tipe not in ('foto', 'video') or v_size is null or v_size <= 0 then
      raise exception using errcode = 'P0001', message = 'PET_HOTEL_MEDIA: jenis atau ukuran berkas tidak valid';
    end if;
    if v_path is null or v_path !~ ('^' || p_sesi.branch_id::text || '/' || p_sesi.stay_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|mp4|mov|webm)$') then
      raise exception using errcode = 'P0001', message = 'PET_HOTEL_MEDIA: jalur berkas tidak sah untuk tamu ini';
    end if;
    if not ((v_tipe = 'foto' and v_mime in ('image/jpeg', 'image/png') and v_size <= (v_cfg ->> 'foto_maks_byte')::bigint)
         or (v_tipe = 'video' and v_mime in ('video/mp4', 'video/quicktime', 'video/webm') and v_size <= (v_cfg ->> 'video_maks_byte')::bigint)) then
      raise exception using errcode = 'P0001', message = 'PET_HOTEL_MEDIA: jenis berkas tidak diizinkan atau terlalu besar (foto <= 5 MB, video <= 25 MB)';
    end if;
    if v_tipe = 'video' then
      v_video := v_video + 1;
      if v_video > (v_cfg ->> 'video_maks')::int then
        raise exception using errcode = 'P0001', message = 'PET_HOTEL_MEDIA: paling banyak ' || (v_cfg ->> 'video_maks') || ' video per sesi';
      end if;
    end if;
    if not clinic_private.pet_hotel_objek_ada(v_path) then
      raise exception using errcode = 'P0001', message = 'PET_HOTEL_MEDIA_MILIK: berkas harus diunggah oleh akun ini lewat layar catat visit (berkas tidak ditemukan atau milik akun lain)';
    end if;
    begin
      insert into public.pet_hotel_media(session_id, stay_id, branch_id, storage_path, media_type, mime, size_bytes, uploaded_by)
      values (p_sesi.id, p_sesi.stay_id, p_sesi.branch_id, v_path, v_tipe, v_mime, v_size, auth.uid());
    exception when unique_violation then
      raise exception using errcode = 'P0001', message = 'PET_HOTEL_MEDIA: berkas ini sudah terlampir pada sesi lain';
    end;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $fn$;
revoke all on function clinic_private.pet_hotel_media_masuk(public.pet_hotel_session, jsonb) from public, anon, authenticated, service_role;

-- ───────────── 5. Check-in (rencana) ─────────────
create function public.pet_hotel_checkin_save(p_stay_id uuid, p_plan jsonb, p_alasan text, p_request_key text) returns uuid
language plpgsql security definer set search_path = '' as $fn$
declare
  r public.inpatient_records%rowtype;
  v_key text := nullif(btrim(p_request_key), '');
  v_alasan text := nullif(btrim(p_alasan), '');
  v_hash text;
  v_old public.pet_hotel_plan%rowtype;
  v_id uuid;
  v_jam text[];
  v_dari text; v_tgl date; v_keluar date; v_titip jsonb; v_hp text; v_masuk date;
begin
  r := clinic_private.pet_hotel_stay(p_stay_id, 'tulis');
  if v_key is null or length(v_key) < 8 or length(v_key) > 100 or jsonb_typeof(p_plan) is distinct from 'object' then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_INVALID: formulir check-in tidak lengkap; muat ulang halaman';
  end if;
  v_masuk := clinic_private.pet_hotel_wib(r.admitted_at);
  v_hash := md5(jsonb_build_object('stay', p_stay_id, 'plan', p_plan)::text);

  v_dari := nullif(btrim(p_plan ->> 'makanan_dari'), '');
  if v_dari is null or v_dari not in ('pemilik', 'klinik') then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_INVALID: pilih makanan dari pemilik atau dari klinik';
  end if;
  begin v_tgl := coalesce(nullif(p_plan ->> 'tgl_masuk', '')::date, v_masuk); exception when others then v_tgl := null; end;
  if v_tgl is null or v_tgl < v_masuk - 1 or v_tgl > v_masuk + 30 then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_INVALID: tanggal masuk tidak wajar (harus dekat tanggal masuk rawat inap)';
  end if;
  begin v_keluar := nullif(p_plan ->> 'rencana_keluar', '')::date; exception when others then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_INVALID: rencana keluar bukan tanggal';
  end;
  if v_keluar is not null and (v_keluar < v_tgl or v_keluar > v_tgl + 365) then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_INVALID: rencana keluar tidak boleh sebelum tanggal masuk';
  end if;
  if jsonb_typeof(p_plan -> 'feeding_jam') is distinct from 'array' then v_jam := '{}';
  else select coalesce(array_agg(x order by x), '{}') into v_jam from jsonb_array_elements_text(p_plan -> 'feeding_jam') x;
       if cardinality(v_jam) <> jsonb_array_length(p_plan -> 'feeding_jam') then
         raise exception using errcode = 'P0001', message = 'PET_HOTEL_INVALID: jam feeding kembar';
       end if;
  end if;
  if not clinic_private.pet_hotel_jam_ok(v_jam) then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_INVALID: jam feeding harus HH:MM, tidak kembar, paling banyak 6 per hari';
  end if;
  v_titip := coalesce(p_plan -> 'barang_titipan', '[]'::jsonb);
  if jsonb_typeof(v_titip) <> 'array' or jsonb_array_length(v_titip) > 30
     or exists (select 1 from jsonb_array_elements(v_titip) e where jsonb_typeof(e) <> 'object' or nullif(btrim(e ->> 'nama'), '') is null or length(e ->> 'nama') > 120
                or length(coalesce(e ->> 'jumlah', '')) > 30 or length(coalesce(e ->> 'catatan', '')) > 300) then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_INVALID: daftar barang titipan tidak valid (nama wajib, paling banyak 30 barang)';
  end if;
  v_titip := (select coalesce(jsonb_agg(jsonb_build_object('nama', btrim(e ->> 'nama'), 'jumlah', nullif(btrim(e ->> 'jumlah'), ''), 'catatan', nullif(btrim(e ->> 'catatan'), ''))), '[]'::jsonb) from jsonb_array_elements(v_titip) e);
  v_hp := nullif(btrim(p_plan ->> 'kontak_darurat_hp'), '');
  if v_hp is not null and v_hp !~ '^[0-9+][0-9 ()-]{5,19}$' then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_INVALID: nomor kontak darurat tidak valid';
  end if;

  select * into v_old from public.pet_hotel_plan where stay_id = p_stay_id for update;
  if found and v_old.last_request_key = v_key then
    if v_old.last_request_hash is distinct from v_hash then
      raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT: kunci check-in dipakai untuk data berbeda';
    end if;
    return v_old.id;
  end if;

  if not found then
    insert into public.pet_hotel_plan(stay_id, branch_id, tgl_masuk, rencana_keluar, makanan_dari, merek, porsi, feeding_jam, obat_rutin, barang_titipan, barang_catatan,
                                      kontak_darurat_nama, kontak_darurat_hp, perilaku, alergi, last_request_key, last_request_hash, created_by)
    values (p_stay_id, r.branch_id, v_tgl, v_keluar, v_dari, nullif(btrim(p_plan ->> 'merek'), ''), nullif(btrim(p_plan ->> 'porsi'), ''), v_jam,
            nullif(btrim(p_plan ->> 'obat_rutin'), ''), v_titip, nullif(btrim(p_plan ->> 'barang_catatan'), ''),
            nullif(btrim(p_plan ->> 'kontak_darurat_nama'), ''), v_hp, nullif(btrim(p_plan ->> 'perilaku'), ''), nullif(btrim(p_plan ->> 'alergi'), ''),
            v_key, v_hash, auth.uid())
    returning id into v_id;
    return v_id;
  end if;

  -- Ubah: alasan wajib; snapshot sebelum diubah.
  if v_alasan is null or length(v_alasan) < 3 then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_ALASAN: rencana check-in sudah ada; isi alasan perubahan (minimal 3 huruf)';
  end if;
  begin
    insert into public.pet_hotel_edits(kind, ref_id, stay_id, branch_id, before, alasan, request_key, edited_by)
    values ('plan', v_old.id, v_old.stay_id, v_old.branch_id, to_jsonb(v_old), v_alasan, v_key, auth.uid());
  exception when unique_violation then
    raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT: kunci perubahan check-in sudah dipakai';
  end;
  update public.pet_hotel_plan set tgl_masuk = v_tgl, rencana_keluar = v_keluar, makanan_dari = v_dari, merek = nullif(btrim(p_plan ->> 'merek'), ''),
    porsi = nullif(btrim(p_plan ->> 'porsi'), ''), feeding_jam = v_jam, obat_rutin = nullif(btrim(p_plan ->> 'obat_rutin'), ''), barang_titipan = v_titip,
    barang_catatan = nullif(btrim(p_plan ->> 'barang_catatan'), ''), kontak_darurat_nama = nullif(btrim(p_plan ->> 'kontak_darurat_nama'), ''),
    kontak_darurat_hp = v_hp, perilaku = nullif(btrim(p_plan ->> 'perilaku'), ''), alergi = nullif(btrim(p_plan ->> 'alergi'), ''),
    revision = revision + 1, last_request_key = v_key, last_request_hash = v_hash, updated_by = auth.uid(), updated_at = now()
  where id = v_old.id;
  return v_old.id;
end $fn$;
comment on function public.pet_hotel_checkin_save(uuid, jsonb, text, text) is 'Simpan rencana check-in pet hotel (buat, atau ubah dengan alasan + snapshot). Gerbang: modul klinik, cabang, tipe pet_hotel, belum pulang.';
revoke all on function public.pet_hotel_checkin_save(uuid, jsonb, text, text) from public, anon, service_role;
grant execute on function public.pet_hotel_checkin_save(uuid, jsonb, text, text) to authenticated;

-- ───────────── 6. Catat Visit ─────────────
create function public.pet_hotel_session_save(p_stay_id uuid, p_tanggal date, p_slot smallint, p_session jsonb, p_media jsonb, p_request_key text) returns uuid
language plpgsql security definer set search_path = '' as $fn$
declare
  r public.inpatient_records%rowtype;
  v_cfg jsonb := clinic_private.pet_hotel_cfg();
  v_key text := nullif(btrim(p_request_key), '');
  v_hash text;
  v_old public.pet_hotel_session%rowtype;
  v_status text; v_jenis text; v_waktu timestamptz; v_jam time; v_plan public.pet_hotel_plan%rowtype;
  v_makan text; v_minum text; v_bab text; v_bak text; v_kondisi text; v_catatan text; v_porsi text;
  v_para uuid; v_para_nama text; v_sesi public.pet_hotel_session%rowtype;
  v_hari_ini date := clinic_private.pet_hotel_wib(now());
begin
  r := clinic_private.pet_hotel_stay(p_stay_id, 'tulis');
  if v_key is null or length(v_key) < 8 or length(v_key) > 100 or p_tanggal is null or jsonb_typeof(p_session) is distinct from 'object' then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_INVALID: formulir visit tidak lengkap; muat ulang halaman';
  end if;
  v_hash := md5(jsonb_build_object('stay', p_stay_id, 'tanggal', p_tanggal, 'slot', p_slot, 'session', p_session, 'media', coalesce(p_media, '[]'::jsonb))::text);
  select * into v_old from public.pet_hotel_session where request_key = v_key;
  if found then
    if v_old.stay_id is distinct from p_stay_id or v_old.recorded_by is distinct from auth.uid() or v_old.request_hash is distinct from v_hash then
      raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT: kunci visit dipakai untuk data berbeda';
    end if;
    return v_old.id;
  end if;

  if p_tanggal > v_hari_ini then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_TANGGAL: visit tidak bisa dicatat untuk hari yang belum tiba';
  end if;
  if p_tanggal < v_hari_ini - (v_cfg ->> 'mundur_hari')::int or p_tanggal < clinic_private.pet_hotel_wib(r.admitted_at) then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_TANGGAL: tanggal terlalu lama atau sebelum tamu masuk (paling jauh ' || (v_cfg ->> 'mundur_hari') || ' hari ke belakang)';
  end if;

  v_status := coalesce(nullif(btrim(p_session ->> 'status'), ''), 'selesai');
  v_jenis := coalesce(nullif(btrim(p_session ->> 'jenis'), ''), 'feeding');
  if v_status not in ('selesai', 'dilewati') or v_jenis not in ('feeding', 'monitoring', 'bermain', 'jalan', 'mandi', 'obat') then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_INVALID: status atau jenis visit tidak valid';
  end if;
  v_makan := nullif(btrim(p_session ->> 'makan_habis'), '');  v_minum := nullif(btrim(p_session ->> 'minum'), '');
  v_bab := nullif(btrim(p_session ->> 'bab'), '');  v_bak := nullif(btrim(p_session ->> 'bak'), '');
  v_kondisi := nullif(btrim(p_session ->> 'kondisi'), '');  v_catatan := nullif(btrim(p_session ->> 'catatan'), '');
  v_porsi := nullif(btrim(p_session ->> 'porsi'), '');
  if (v_makan is not null and v_makan not in ('habis', 'sebagian', 'tidak')) or (v_minum is not null and v_minum not in ('normal', 'sedikit', 'tidak'))
     or (v_bab is not null and v_bab not in ('normal', 'lembek', 'diare', 'tidak')) or (v_bak is not null and v_bak not in ('normal', 'sedikit', 'tidak'))
     or (v_kondisi is not null and v_kondisi not in ('baik', 'lesu', 'muntah', 'diare', 'lainnya'))
     or length(coalesce(v_catatan, '')) > 1000 or length(coalesce(v_porsi, '')) > 120 then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_INVALID: isian visit di luar pilihan (makan, minum, BAB, BAK, kondisi) atau terlalu panjang';
  end if;
  if v_status = 'dilewati' then
    if v_catatan is null or length(v_catatan) < 3 then
      raise exception using errcode = 'P0001', message = 'PET_HOTEL_ALASAN: slot yang dilewati wajib diberi alasan (minimal 3 huruf)';
    end if;
    if p_slot is null then
      raise exception using errcode = 'P0001', message = 'PET_HOTEL_INVALID: hanya slot jadwal yang bisa dilewati';
    end if;
  elsif v_kondisi is null then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_INVALID: pilih kondisi tamu';
  end if;

  if p_slot is not null then
    select * into v_plan from public.pet_hotel_plan where stay_id = p_stay_id;
    if not found or p_slot < 1 or p_slot > cardinality(v_plan.feeding_jam) or v_jenis <> 'feeding'
       or not exists (select 1 from clinic_private.pet_hotel_slots(p_stay_id, p_tanggal, p_tanggal) s where s.slot = p_slot) then
      raise exception using errcode = 'P0001', message = 'PET_HOTEL_SLOT: slot itu tidak ada pada jadwal feeding tamu ini (jenis harus feeding)';
    end if;
    v_jam := v_plan.feeding_jam[p_slot]::time;
  end if;

  begin v_waktu := coalesce(nullif(p_session ->> 'waktu', '')::timestamptz, now()); exception when others then v_waktu := null; end;
  if v_waktu is null or v_waktu > now() + interval '5 minutes' or v_waktu < r.admitted_at - interval '5 minutes'
     or clinic_private.pet_hotel_wib(v_waktu) <> p_tanggal then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_WAKTU: waktu visit tidak wajar (tidak boleh di masa depan, sebelum masuk, atau di luar tanggal yang dipilih)';
  end if;

  if v_status = 'selesai' then
    begin v_para := nullif(p_session ->> 'paramedic_id', '')::uuid; exception when others then v_para := null; end;
    if v_para is null then
      raise exception using errcode = 'P0001', message = 'PET_HOTEL_INVALID: pilih paramedis/petugas yang mencatat';
    end if;
    v_para_nama := public.clinic_staff_name(v_para, r.branch_id, 'paramedic');
  end if;

  begin
    insert into public.pet_hotel_session(stay_id, branch_id, tanggal, slot, jam_rencana, status, jenis, waktu, porsi, makan_habis, minum, bab, bak, kondisi, catatan,
                                          paramedic_id, paramedic_name, request_key, request_hash, recorded_by)
    values (p_stay_id, r.branch_id, p_tanggal, p_slot, v_jam, v_status, v_jenis, v_waktu, v_porsi, v_makan, v_minum, v_bab, v_bak, v_kondisi, v_catatan,
            v_para, v_para_nama, v_key, v_hash, auth.uid())
    returning * into v_sesi;
  exception when unique_violation then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_SLOT_TERISI: slot itu sudah dicatat (muat ulang papan)';
  end;
  perform clinic_private.pet_hotel_media_masuk(v_sesi, p_media);
  return v_sesi.id;
end $fn$;
comment on function public.pet_hotel_session_save(uuid, date, smallint, jsonb, jsonb, text) is 'Catat satu Visit pet hotel (slot jadwal atau di luar jadwal; atau lewati slot dengan alasan) beserta metadata foto/video, atomik dan idempoten.';
revoke all on function public.pet_hotel_session_save(uuid, date, smallint, jsonb, jsonb, text) from public, anon, service_role;
grant execute on function public.pet_hotel_session_save(uuid, date, smallint, jsonb, jsonb, text) to authenticated;

create function public.pet_hotel_session_edit(p_session_id uuid, p_patch jsonb, p_alasan text, p_request_key text) returns uuid
language plpgsql security definer set search_path = '' as $fn$
declare
  s public.pet_hotel_session%rowtype;
  r public.inpatient_records%rowtype;
  v_key text := nullif(btrim(p_request_key), '');
  v_alasan text := nullif(btrim(p_alasan), '');
  v_stay uuid;
  n public.pet_hotel_session%rowtype;
  v_waktu timestamptz; v_para uuid; v_para_nama text;
begin
  select stay_id into v_stay from public.pet_hotel_session where id = p_session_id;
  if v_stay is null then
    perform clinic_private.pet_hotel_actor(true);
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_TIDAK_ADA: visit tidak ditemukan';
  end if;
  r := clinic_private.pet_hotel_stay(v_stay, 'tulis');
  select * into s from public.pet_hotel_session where id = p_session_id for update;
  if v_key is null or length(v_key) < 8 or length(v_key) > 100 or jsonb_typeof(p_patch) is distinct from 'object' then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_INVALID: formulir koreksi tidak lengkap';
  end if;
  if exists (select 1 from public.pet_hotel_edits where request_key = v_key) then
    if exists (select 1 from public.pet_hotel_edits where request_key = v_key and ref_id = p_session_id) then return s.id; end if;
    raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT: kunci koreksi dipakai untuk data berbeda';
  end if;
  if v_alasan is null or length(v_alasan) < 3 then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_ALASAN: isi alasan koreksi (minimal 3 huruf)';
  end if;
  if exists (select 1 from jsonb_object_keys(p_patch) k where k not in ('status', 'jenis', 'waktu', 'porsi', 'makan_habis', 'minum', 'bab', 'bak', 'kondisi', 'catatan', 'paramedic_id')) then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_INVALID: bagian yang dikoreksi tidak dikenal';
  end if;
  n := jsonb_populate_record(s, p_patch);
  if p_patch ? 'waktu' then
    v_waktu := n.waktu;
    if v_waktu is null or v_waktu > now() + interval '5 minutes' or v_waktu < r.admitted_at - interval '5 minutes' or clinic_private.pet_hotel_wib(v_waktu) <> s.tanggal then
      raise exception using errcode = 'P0001', message = 'PET_HOTEL_WAKTU: waktu visit tidak wajar (di luar tanggal visit)';
    end if;
  end if;
  if n.status not in ('selesai', 'dilewati') or n.jenis not in ('feeding', 'monitoring', 'bermain', 'jalan', 'mandi', 'obat') then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_INVALID: status atau jenis visit tidak valid';
  end if;
  if s.slot is not null and n.jenis <> 'feeding' then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_INVALID: visit pada slot jadwal harus berjenis feeding';
  end if;
  if (n.makan_habis is not null and n.makan_habis not in ('habis', 'sebagian', 'tidak')) or (n.minum is not null and n.minum not in ('normal', 'sedikit', 'tidak'))
     or (n.bab is not null and n.bab not in ('normal', 'lembek', 'diare', 'tidak')) or (n.bak is not null and n.bak not in ('normal', 'sedikit', 'tidak'))
     or (n.kondisi is not null and n.kondisi not in ('baik', 'lesu', 'muntah', 'diare', 'lainnya'))
     or length(coalesce(n.catatan, '')) > 1000 or length(coalesce(n.porsi, '')) > 120 then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_INVALID: isian visit di luar pilihan (makan, minum, BAB, BAK, kondisi) atau terlalu panjang';
  end if;
  if n.status = 'selesai' then
    v_para := n.paramedic_id;
    if v_para is null or n.kondisi is null then
      raise exception using errcode = 'P0001', message = 'PET_HOTEL_INVALID: visit selesai wajib punya kondisi dan paramedis';
    end if;
    if v_para is distinct from s.paramedic_id then v_para_nama := public.clinic_staff_name(v_para, s.branch_id, 'paramedic'); else v_para_nama := s.paramedic_name; end if;
  else
    if s.slot is null then
      raise exception using errcode = 'P0001', message = 'PET_HOTEL_INVALID: hanya slot jadwal yang bisa berstatus dilewati';
    end if;
    if length(btrim(coalesce(n.catatan, ''))) < 3 then
      raise exception using errcode = 'P0001', message = 'PET_HOTEL_ALASAN: slot yang dilewati wajib diberi alasan (minimal 3 huruf) di catatan';
    end if;
    v_para := null; v_para_nama := null;
    if exists (select 1 from public.pet_hotel_media where session_id = s.id and hidden_at is null) then
      raise exception using errcode = 'P0001', message = 'PET_HOTEL_MEDIA: visit yang punya foto/video tidak bisa dijadikan dilewati';
    end if;
  end if;
  insert into public.pet_hotel_edits(kind, ref_id, stay_id, branch_id, before, alasan, request_key, edited_by)
  values ('session', s.id, s.stay_id, s.branch_id, to_jsonb(s), v_alasan, v_key, auth.uid());
  update public.pet_hotel_session set status = n.status, jenis = n.jenis, waktu = n.waktu, porsi = nullif(btrim(n.porsi), ''), makan_habis = n.makan_habis, minum = n.minum, bab = n.bab,
    bak = n.bak, kondisi = n.kondisi, catatan = nullif(btrim(n.catatan), ''), paramedic_id = v_para, paramedic_name = v_para_nama, revision = revision + 1
  where id = s.id;
  return s.id;
end $fn$;
comment on function public.pet_hotel_session_edit(uuid, jsonb, text, text) is 'Koreksi visit pet hotel: alasan wajib, snapshot sebelum diubah di pet_hotel_edits (hanya ditambah).';
revoke all on function public.pet_hotel_session_edit(uuid, jsonb, text, text) from public, anon, service_role;
grant execute on function public.pet_hotel_session_edit(uuid, jsonb, text, text) to authenticated;

create function public.pet_hotel_media_add(p_session_id uuid, p_media jsonb) returns integer
language plpgsql security definer set search_path = '' as $fn$
declare s public.pet_hotel_session%rowtype; v_stay uuid;
begin
  select stay_id into v_stay from public.pet_hotel_session where id = p_session_id;
  if v_stay is null then
    perform clinic_private.pet_hotel_actor(true);
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_TIDAK_ADA: visit tidak ditemukan';
  end if;
  perform clinic_private.pet_hotel_stay(v_stay, 'tulis');
  select * into s from public.pet_hotel_session where id = p_session_id for update;
  return clinic_private.pet_hotel_media_masuk(s, p_media);
end $fn$;
comment on function public.pet_hotel_media_add(uuid, jsonb) is 'Tambah foto/video ke visit yang sudah dicatat (batas 6 per visit, 2 video).';
revoke all on function public.pet_hotel_media_add(uuid, jsonb) from public, anon, service_role;
grant execute on function public.pet_hotel_media_add(uuid, jsonb) to authenticated;

create function public.pet_hotel_media_hide(p_media_id uuid, p_alasan text) returns boolean
language plpgsql security definer set search_path = '' as $fn$
declare m public.pet_hotel_media%rowtype; v_alasan text := nullif(btrim(p_alasan), '');
begin
  select * into m from public.pet_hotel_media where id = p_media_id;
  if not found then
    perform clinic_private.pet_hotel_actor(true);
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_TIDAK_ADA: foto/video tidak ditemukan';
  end if;
  perform clinic_private.pet_hotel_stay(m.stay_id, 'tulis');
  if v_alasan is null or length(v_alasan) < 3 or length(v_alasan) > 500 then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_ALASAN: isi alasan menyembunyikan (3 sampai 500 huruf)';
  end if;
  if m.hidden_at is not null then return false; end if;
  update public.pet_hotel_media set hidden_at = now(), hidden_by = auth.uid(), hidden_reason = v_alasan where id = m.id;
  return true;
end $fn$;
comment on function public.pet_hotel_media_hide(uuid, text) is 'Sembunyikan foto/video (alasan wajib); berkas dan metadata tetap tersimpan.';
revoke all on function public.pet_hotel_media_hide(uuid, text) from public, anon, service_role;
grant execute on function public.pet_hotel_media_hide(uuid, text) to authenticated;

-- ───────────── 7. Bagikan ke pemilik (hanya mencatat; staf yang menekan Kirim) ─────────────
create function public.pet_hotel_share_record(p_stay_id uuid, p_media_ids uuid[], p_hari integer, p_request_key text) returns jsonb
language plpgsql security definer set search_path = '' as $fn$
declare
  r public.inpatient_records%rowtype;
  v_cfg jsonb := clinic_private.pet_hotel_cfg();
  v_key text := nullif(btrim(p_request_key), '');
  v_old public.pet_hotel_share%rowtype;
  v_ids uuid[];
  v_exp timestamptz;
  v_id uuid;
begin
  r := clinic_private.pet_hotel_stay(p_stay_id, 'bagi');
  if v_key is null or length(v_key) < 8 or length(v_key) > 100 or p_media_ids is null or cardinality(p_media_ids) < 1
     or cardinality(p_media_ids) > (v_cfg ->> 'bagi_maks')::int or p_hari is null or not (v_cfg -> 'bagi_hari') @> to_jsonb(p_hari) then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_INVALID: pilih 1-6 foto/video dan masa berlaku 1, 3, atau 7 hari';
  end if;
  select array_agg(distinct x order by x) into v_ids from unnest(p_media_ids) x;
  select * into v_old from public.pet_hotel_share where request_key = v_key;
  if found then
    if v_old.stay_id is distinct from p_stay_id or v_old.created_by is distinct from auth.uid() or v_old.media_ids is distinct from v_ids or v_old.hari is distinct from p_hari then
      raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT: kunci pembagian dipakai untuk data berbeda';
    end if;
    return jsonb_build_object('id', v_old.id, 'expires_at', v_old.expires_at, 'already_applied', true);
  end if;
  if (select count(*) from public.pet_hotel_media m where m.id = any (v_ids) and m.stay_id = p_stay_id and m.hidden_at is null) <> cardinality(v_ids) then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_MEDIA: ada foto/video yang bukan milik tamu ini atau sudah disembunyikan';
  end if;
  v_exp := now() + make_interval(days => p_hari);
  insert into public.pet_hotel_share(stay_id, branch_id, media_ids, hari, expires_at, request_key, created_by)
  values (p_stay_id, r.branch_id, v_ids, p_hari, v_exp, v_key, auth.uid()) returning id into v_id;
  return jsonb_build_object('id', v_id, 'expires_at', v_exp, 'already_applied', false);
end $fn$;
comment on function public.pet_hotel_share_record(uuid, uuid[], integer, text) is 'Catat pembagian foto/video ke pemilik (1/3/7 hari). Tidak mengirim apa pun; tautan dibuat server aplikasi dan dikirim staf lewat WhatsApp.';
revoke all on function public.pet_hotel_share_record(uuid, uuid[], integer, text) from public, anon, service_role;
grant execute on function public.pet_hotel_share_record(uuid, uuid[], integer, text) to authenticated;

-- ───────────── 8. Eskalasi: pindah ke rawat inap sakit (rawat inap yang sama) ─────────────
create function public.pet_hotel_escalate(p_stay_id uuid, p_alasan text, p_request_key text) returns uuid
language plpgsql security definer set search_path = '' as $fn$
declare
  r public.inpatient_records%rowtype;
  v_key text := nullif(btrim(p_request_key), '');
  v_alasan text := nullif(btrim(p_alasan), '');
  v_old public.pet_hotel_escalation%rowtype;
  v_id uuid;
begin
  -- Gerbang peran + cabang dulu (tamu pet hotel atau yang sudah dipindah), supaya ulangan kunci yang sama sesudah berhasil tetap dijawab.
  r := clinic_private.pet_hotel_stay(p_stay_id, 'bagi');
  if not exists (select 1 from public.profiles where id = auth.uid() and role in ('DOCTOR', 'OWNER', 'ADMIN', 'ADMIN_UMUM')) then
    raise exception using errcode = 'P0001', message = 'ACCESS_DENIED: pindah ke rawat inap sakit hanya oleh dokter, admin, atau owner';
  end if;
  if v_key is null or length(v_key) < 8 or length(v_key) > 100 or v_alasan is null or length(v_alasan) < 3 or length(v_alasan) > 500 then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_ALASAN: isi alasan pindah (3 sampai 500 huruf) dan muat ulang halaman';
  end if;
  select * into v_old from public.pet_hotel_escalation where request_key = v_key;
  if found then
    if v_old.stay_id is distinct from p_stay_id then
      raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT: kunci pindah dipakai untuk data berbeda';
    end if;
    return v_old.id;
  end if;
  r := clinic_private.pet_hotel_stay(p_stay_id, 'tulis');     -- kunci baris + wajib masih pet hotel dan belum pulang
  insert into public.pet_hotel_escalation(stay_id, branch_id, alasan, request_key, created_by) values (p_stay_id, r.branch_id, v_alasan, v_key, auth.uid()) returning id into v_id;
  update public.inpatient_records set stay_type = 'sakit' where id = p_stay_id;
  update public.pet_hotel_plan set berakhir_at = now() where stay_id = p_stay_id and berakhir_at is null;
  insert into public.inpatient_status_log(inpatient_record_id, previous_status, new_status, changed_by, notes)
  values (p_stay_id, r.condition_status, r.condition_status, auth.uid(), 'Pindah dari Pet hotel ke rawat inap sakit: ' || v_alasan);
  return v_id;
end $fn$;
comment on function public.pet_hotel_escalate(uuid, text, text) is 'Pet hotel menjadi rawat inap sakit pada rawat inap yang sama (riwayat, catatan, foto tetap); jadwal feeding berhenti; tercatat di status log. Dokter/admin/owner.';
revoke all on function public.pet_hotel_escalate(uuid, text, text) from public, anon, service_role;
grant execute on function public.pet_hotel_escalate(uuid, text, text) to authenticated;

-- ───────────── 9. Baca: papan hari ini, detail tamu, laporan ─────────────
create function public.pet_hotel_board(p_branch uuid default null, p_tanggal date default null, p_asof timestamptz default now()) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare
  v_tgl date;
  v_grace integer := (clinic_private.pet_hotel_cfg() ->> 'terlewat_menit')::int;
  v_tamu jsonb; v_ring jsonb;
begin
  perform clinic_private.pet_hotel_actor(false);
  if p_asof is null then p_asof := now(); end if;
  v_tgl := coalesce(p_tanggal, clinic_private.pet_hotel_wib(p_asof));
  if p_branch is not null and not public.user_can_access_branch(p_branch) then
    raise exception using errcode = 'P0001', message = 'ACCESS_DENIED: cabang tidak dapat diakses';
  end if;
  with st as (
    select r.id, r.branch_id, r.admitted_at, r.discharged_at, r.condition_status, r.stay_type, v.pet_id, v.customer_id
      from public.inpatient_records r join public.visits v on v.id = r.visit_id
     where (r.stay_type = 'pet_hotel' or exists (select 1 from public.pet_hotel_plan x where x.stay_id = r.id and x.berakhir_at is not null and v_tgl < clinic_private.pet_hotel_wib(x.berakhir_at)))
       and public.user_can_access_branch(r.branch_id) and (p_branch is null or r.branch_id = p_branch)
       and clinic_private.pet_hotel_wib(r.admitted_at) <= v_tgl and (r.discharged_at is null or clinic_private.pet_hotel_wib(r.discharged_at) >= v_tgl)
  ), sl as (
    select st.id as stay_id, s.slot, s.jam, s.planned_at, ss.id as session_id, ss.status as sstatus, ss.waktu,
           case when ss.id is not null then ss.status
                when s.planned_at + make_interval(mins => v_grace) < p_asof then 'terlewat'
                else 'belum' end as status
      from st cross join lateral clinic_private.pet_hotel_slots(st.id, v_tgl, v_tgl) s
      left join public.pet_hotel_session ss on ss.stay_id = st.id and ss.tanggal = s.tanggal and ss.slot = s.slot
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'stay_id', st.id, 'branch_id', st.branch_id, 'branch_name', b.name, 'pet_name', p.name, 'species', p.species, 'owner_name', c.name,
      'admitted_at', st.admitted_at, 'discharged_at', st.discharged_at, 'condition_status', st.condition_status, 'stay_type', st.stay_type,
      'ada_rencana', pl.id is not null, 'rencana_keluar', pl.rencana_keluar, 'makanan_dari', pl.makanan_dari, 'merek', pl.merek, 'porsi', pl.porsi,
      'feeding_jam', to_jsonb(coalesce(pl.feeding_jam, '{}')), 'alergi_ada', nullif(btrim(coalesce(pl.alergi, '')), '') is not null,
      'sesi_tambahan', (select count(*) from public.pet_hotel_session x where x.stay_id = st.id and x.tanggal = v_tgl and x.slot is null),
      'foto', (select count(*) from public.pet_hotel_media m join public.pet_hotel_session x on x.id = m.session_id where m.stay_id = st.id and x.tanggal = v_tgl and m.hidden_at is null),
      'slots', coalesce((select jsonb_agg(jsonb_build_object('slot', sl.slot, 'jam', to_char(sl.jam, 'HH24:MI'), 'planned_at', sl.planned_at, 'status', sl.status,
                                                           'session_id', sl.session_id, 'waktu', sl.waktu) order by sl.slot) from sl where sl.stay_id = st.id), '[]'::jsonb)
    ) order by b.name, p.name), '[]'::jsonb)
    into v_tamu
    from st join public.branches b on b.id = st.branch_id
    left join public.pets p on p.id = st.pet_id left join public.customers c on c.id = st.customer_id
    left join public.pet_hotel_plan pl on pl.stay_id = st.id;
  with st as (
    select r.id from public.inpatient_records r
     where (r.stay_type = 'pet_hotel' or exists (select 1 from public.pet_hotel_plan x where x.stay_id = r.id and x.berakhir_at is not null and v_tgl < clinic_private.pet_hotel_wib(x.berakhir_at)))
       and public.user_can_access_branch(r.branch_id) and (p_branch is null or r.branch_id = p_branch)
       and clinic_private.pet_hotel_wib(r.admitted_at) <= v_tgl and (r.discharged_at is null or clinic_private.pet_hotel_wib(r.discharged_at) >= v_tgl)
  ), sl as (
    select s.planned_at, ss.status as sstatus,
           case when ss.id is not null then ss.status when s.planned_at + make_interval(mins => v_grace) < p_asof then 'terlewat' else 'belum' end as status
      from st cross join lateral clinic_private.pet_hotel_slots(st.id, v_tgl, v_tgl) s
      left join public.pet_hotel_session ss on ss.stay_id = st.id and ss.tanggal = s.tanggal and ss.slot = s.slot
  )
  select jsonb_build_object('tamu', (select count(*) from st), 'slot_total', count(*), 'selesai', count(*) filter (where status = 'selesai'),
           'dilewati', count(*) filter (where status = 'dilewati'), 'terlewat', count(*) filter (where status = 'terlewat'), 'belum', count(*) filter (where status = 'belum'),
           'jatuh_tempo', count(*) filter (where planned_at <= p_asof),
           'selesai_jatuh_tempo', count(*) filter (where status = 'selesai' and planned_at <= p_asof),
           'kepatuhan_pct', case when count(*) filter (where planned_at <= p_asof) = 0 then null
                                 else round(100.0 * count(*) filter (where status = 'selesai' and planned_at <= p_asof) / count(*) filter (where planned_at <= p_asof)) end)
    into v_ring from sl;
  return jsonb_build_object('tanggal', v_tgl, 'asof', p_asof, 'terlewat_menit', v_grace, 'tamu', v_tamu, 'ringkas', v_ring);
end $fn$;
comment on function public.pet_hotel_board(uuid, date, timestamptz) is 'Papan Pet Hotel: tamu pada tanggal itu (per cabang yang boleh diakses), slot feeding Belum/Selesai/Dilewati/Terlewat, kepatuhan. Tanpa nomor HP.';
revoke all on function public.pet_hotel_board(uuid, date, timestamptz) from public, anon, service_role;
grant execute on function public.pet_hotel_board(uuid, date, timestamptz) to authenticated;

create function public.pet_hotel_stay_detail(p_stay_id uuid, p_asof timestamptz default now()) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare
  r public.inpatient_records%rowtype;
  v_grace integer := (clinic_private.pet_hotel_cfg() ->> 'terlewat_menit')::int;
  v_plan jsonb; v_sesi jsonb; v_slots jsonb; v_esk jsonb; v_edit jsonb; v_bagi jsonb; v_stay jsonb; v_akhir date;
begin
  r := clinic_private.pet_hotel_stay(p_stay_id, 'baca');
  if p_asof is null then p_asof := now(); end if;
  select jsonb_build_object('id', r.id, 'branch_id', r.branch_id, 'branch_name', b.name, 'visit_id', r.visit_id, 'stay_type', r.stay_type, 'condition_status', r.condition_status,
           'admitted_at', r.admitted_at, 'discharged_at', r.discharged_at, 'pet_name', p.name, 'species', p.species, 'breed', p.breed, 'owner_name', c.name,
           'doctor_name', r.doctor_name)
    into v_stay
    from public.visits v join public.branches b on b.id = r.branch_id left join public.pets p on p.id = v.pet_id left join public.customers c on c.id = v.customer_id
   where v.id = r.visit_id;
  select to_jsonb(x) - 'last_request_key' - 'last_request_hash' into v_plan from public.pet_hotel_plan x where x.stay_id = r.id;
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'tanggal', s.tanggal, 'slot', s.slot, 'jam_rencana', to_char(s.jam_rencana, 'HH24:MI'), 'status', s.status, 'jenis', s.jenis,
           'waktu', s.waktu, 'porsi', s.porsi, 'makan_habis', s.makan_habis, 'minum', s.minum, 'bab', s.bab, 'bak', s.bak, 'kondisi', s.kondisi, 'catatan', s.catatan,
           'paramedic_id', s.paramedic_id, 'paramedic_name', s.paramedic_name, 'revision', s.revision, 'recorded_at', s.recorded_at,
           'recorded_by_name', (select pr.full_name from public.profiles pr where pr.id = s.recorded_by),
           'media', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'path', m.storage_path, 'type', m.media_type, 'mime', m.mime, 'size', m.size_bytes,
                                                                  'hidden', m.hidden_at is not null, 'hidden_reason', m.hidden_reason, 'created_at', m.created_at) order by m.created_at)
                                from public.pet_hotel_media m where m.session_id = s.id), '[]'::jsonb)
         ) order by s.tanggal, s.waktu), '[]'::jsonb)
    into v_sesi from public.pet_hotel_session s where s.stay_id = r.id;
  v_akhir := least(clinic_private.pet_hotel_wib(p_asof), coalesce(clinic_private.pet_hotel_wib(r.discharged_at), clinic_private.pet_hotel_wib(p_asof)));
  select coalesce(jsonb_agg(jsonb_build_object('tanggal', s.tanggal, 'slot', s.slot, 'jam', to_char(s.jam, 'HH24:MI'), 'planned_at', s.planned_at, 'session_id', ss.id,
           'status', case when ss.id is not null then ss.status when s.planned_at + make_interval(mins => v_grace) < p_asof then 'terlewat' else 'belum' end) order by s.tanggal, s.slot), '[]'::jsonb)
    into v_slots
    from clinic_private.pet_hotel_slots(r.id, greatest(clinic_private.pet_hotel_wib(r.admitted_at), v_akhir - 60), v_akhir) s
    left join public.pet_hotel_session ss on ss.stay_id = r.id and ss.tanggal = s.tanggal and ss.slot = s.slot;
  select to_jsonb(e) - 'request_key' into v_esk from public.pet_hotel_escalation e where e.stay_id = r.id;
  select coalesce(jsonb_agg(jsonb_build_object('kind', e.kind, 'ref_id', e.ref_id, 'alasan', e.alasan, 'edited_at', e.edited_at,
           'edited_by_name', (select pr.full_name from public.profiles pr where pr.id = e.edited_by)) order by e.edited_at), '[]'::jsonb)
    into v_edit from public.pet_hotel_edits e where e.stay_id = r.id;
  select coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'media_ids', to_jsonb(h.media_ids), 'hari', h.hari, 'expires_at', h.expires_at, 'created_at', h.created_at,
           'created_by_name', (select pr.full_name from public.profiles pr where pr.id = h.created_by)) order by h.created_at), '[]'::jsonb)
    into v_bagi from public.pet_hotel_share h where h.stay_id = r.id;
  return jsonb_build_object('stay', v_stay, 'plan', v_plan, 'sesi', v_sesi, 'slots', v_slots, 'eskalasi', v_esk, 'perubahan', v_edit, 'bagi', v_bagi, 'asof', p_asof, 'terlewat_menit', v_grace);
end $fn$;
comment on function public.pet_hotel_stay_detail(uuid, timestamptz) is 'Detail satu tamu pet hotel: rencana, sesi + media (metadata), slot 60 hari terakhir, eskalasi, riwayat perubahan, pembagian. Tanpa nomor HP.';
revoke all on function public.pet_hotel_stay_detail(uuid, timestamptz) from public, anon, service_role;
grant execute on function public.pet_hotel_stay_detail(uuid, timestamptz) to authenticated;

create function public.pet_hotel_report(p_dari date, p_sampai date, p_branch uuid default null, p_asof timestamptz default now()) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare
  v_grace integer := (clinic_private.pet_hotel_cfg() ->> 'terlewat_menit')::int;
  v_maks integer := (clinic_private.pet_hotel_cfg() ->> 'rentang_laporan_maks')::int;
  v_hari_ini date; v_out jsonb;
begin
  perform clinic_private.pet_hotel_actor(false);
  if p_asof is null then p_asof := now(); end if;
  v_hari_ini := clinic_private.pet_hotel_wib(p_asof);
  if p_dari is null or p_sampai is null or p_sampai < p_dari or p_sampai - p_dari >= v_maks then
    raise exception using errcode = 'P0001', message = 'PET_HOTEL_RENTANG: pilih rentang tanggal (paling lama ' || v_maks || ' hari)';
  end if;
  if p_branch is not null and not public.user_can_access_branch(p_branch) then
    raise exception using errcode = 'P0001', message = 'ACCESS_DENIED: cabang tidak dapat diakses';
  end if;
  with st as (
    select r.id, r.branch_id, r.admitted_at, r.discharged_at from public.inpatient_records r
     where (r.stay_type = 'pet_hotel' or exists (select 1 from public.pet_hotel_plan x where x.stay_id = r.id))
       and public.user_can_access_branch(r.branch_id) and (p_branch is null or r.branch_id = p_branch)
       and clinic_private.pet_hotel_wib(r.admitted_at) <= p_sampai and (r.discharged_at is null or clinic_private.pet_hotel_wib(r.discharged_at) >= p_dari)
  ), sl as (
    select st.branch_id, s.planned_at, ss.id as sid, ss.status as sstatus
      from st cross join lateral clinic_private.pet_hotel_slots(st.id, p_dari, p_sampai) s
      left join public.pet_hotel_session ss on ss.stay_id = st.id and ss.tanggal = s.tanggal and ss.slot = s.slot
  ), per as (
    select branch_id, count(*) filter (where planned_at <= p_asof) as jatuh_tempo,
           count(*) filter (where planned_at <= p_asof and sstatus = 'selesai') as selesai,
           count(*) filter (where planned_at <= p_asof and sstatus = 'dilewati') as dilewati,
           count(*) filter (where planned_at <= p_asof and sid is null) as tanpa_catatan
      from sl group by branch_id
  ), tamu as (
    select branch_id, count(*) as tamu,
           sum(greatest(0, least(p_sampai, coalesce(clinic_private.pet_hotel_wib(discharged_at), v_hari_ini)) - greatest(p_dari, clinic_private.pet_hotel_wib(admitted_at)) + 1)) as hari_inap
      from st group by branch_id
  ), sesi as (
    select s.branch_id, count(*) filter (where s.slot is null) as tambahan, count(*) as total,
           coalesce(sum((select count(*) from public.pet_hotel_media m where m.session_id = s.id and m.hidden_at is null)), 0) as media
      from public.pet_hotel_session s where s.tanggal between p_dari and p_sampai and s.stay_id in (select id from st) group by s.branch_id
  ), cab as (
    select coalesce(jsonb_agg(jsonb_build_object('branch_id', b.id, 'branch_name', b.name, 'tamu', t.tamu, 'hari_inap', t.hari_inap,
             'jatuh_tempo', coalesce(p.jatuh_tempo, 0), 'selesai', coalesce(p.selesai, 0), 'dilewati', coalesce(p.dilewati, 0), 'tanpa_catatan', coalesce(p.tanpa_catatan, 0),
             'kepatuhan_pct', case when coalesce(p.jatuh_tempo, 0) = 0 then null else round(100.0 * p.selesai / p.jatuh_tempo) end,
             'sesi_total', coalesce(x.total, 0), 'sesi_tambahan', coalesce(x.tambahan, 0), 'media', coalesce(x.media, 0)) order by b.name), '[]'::jsonb) as j
      from tamu t join public.branches b on b.id = t.branch_id left join per p on p.branch_id = t.branch_id left join sesi x on x.branch_id = t.branch_id
  ), hari as (
    select coalesce(jsonb_agg(jsonb_build_object('tanggal', d.d::date,
             'hunian', (select count(*) from st where clinic_private.pet_hotel_wib(st.admitted_at) <= d.d::date
                          and d.d::date <= coalesce(clinic_private.pet_hotel_wib(st.discharged_at), v_hari_ini))) order by d.d), '[]'::jsonb) as j
      from generate_series(p_dari::timestamp, p_sampai::timestamp, interval '1 day') as d(d)
  )
  select jsonb_build_object('dari', p_dari, 'sampai', p_sampai, 'asof', p_asof, 'terlewat_menit', v_grace, 'per_cabang', (select j from cab), 'per_hari', (select j from hari))
    into v_out;
  return v_out;
end $fn$;
comment on function public.pet_hotel_report(date, date, uuid, timestamptz) is 'Laporan pet hotel: tamu & hari inap per cabang, hunian per hari, kepatuhan feeding (slot yang sudah jatuh tempo: selesai vs rencana), sesi tambahan, foto/video.';
revoke all on function public.pet_hotel_report(date, date, uuid, timestamptz) from public, anon, service_role;
grant execute on function public.pet_hotel_report(date, date, uuid, timestamptz) to authenticated;

-- ───────────── 10. Bucket privat + kebijakan storage ─────────────
insert into storage.buckets(id, name, public) select 'pet-hotel-media', 'pet-hotel-media', false
on conflict (id) do update set public = false;
do $bucket$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'buckets' and column_name = 'file_size_limit') then
    execute 'update storage.buckets set file_size_limit = 26214400 where id = ''pet-hotel-media''';
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'buckets' and column_name = 'allowed_mime_types') then
    execute 'update storage.buckets set allowed_mime_types = array[''image/jpeg'', ''image/png'', ''video/mp4'', ''video/quicktime'', ''video/webm''] where id = ''pet-hotel-media''';
  end if;
end $bucket$;

-- Jalur sah: <cabang>/<rawat inap>/<uuid>.<jpg|jpeg|png|mp4|mov|webm>
create function public.pet_hotel_berkas_boleh_tulis(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $fn$
declare v_m text[]; r public.inpatient_records%rowtype;
begin
  if (select admin_online_private.is_admin_online()) or auth.uid() is null or not exists (select 1 from public.profiles where id = auth.uid() and is_active)
     or not public.inpatient_clinic_module_access() then return false; end if;
  v_m := regexp_match(coalesce(p_name, ''), '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|mp4|mov|webm)$');
  if v_m is null then return false; end if;
  select * into r from public.inpatient_records where id = v_m[2]::uuid;
  return found and r.branch_id = v_m[1]::uuid and r.stay_type = 'pet_hotel' and r.discharged_at is null and public.user_can_access_branch(r.branch_id);
end $fn$;
comment on function public.pet_hotel_berkas_boleh_tulis(text) is 'Kebijakan storage pet-hotel-media: unggah hanya ke jalur <cabang>/<rawat inap>/<uuid>.<ext> milik tamu pet hotel aktif di cabang yang boleh diakses.';
revoke all on function public.pet_hotel_berkas_boleh_tulis(text) from public, anon, service_role;
grant execute on function public.pet_hotel_berkas_boleh_tulis(text) to authenticated;

create function public.pet_hotel_berkas_boleh_baca(p_name text, p_owner text) returns boolean
language plpgsql stable security definer set search_path = '' as $fn$
declare m public.pet_hotel_media%rowtype;
begin
  if (select admin_online_private.is_admin_online()) or auth.uid() is null or not exists (select 1 from public.profiles where id = auth.uid() and is_active) then return false; end if;
  select * into m from public.pet_hotel_media where storage_path = p_name;
  if found then return public.user_can_access_branch(m.branch_id); end if;
  return p_owner is not null and p_owner = auth.uid()::text;
end $fn$;
comment on function public.pet_hotel_berkas_boleh_baca(text, text) is 'Kebijakan storage pet-hotel-media: berkas terdaftar dibaca yang boleh mengakses cabangnya; berkas belum terdaftar hanya oleh pengunggahnya.';
revoke all on function public.pet_hotel_berkas_boleh_baca(text, text) from public, anon, service_role;
grant execute on function public.pet_hotel_berkas_boleh_baca(text, text) to authenticated;

create function public.pet_hotel_berkas_boleh_hapus(p_name text, p_owner text) returns boolean
language plpgsql stable security definer set search_path = '' as $fn$
begin
  if (select admin_online_private.is_admin_online()) or auth.uid() is null or not exists (select 1 from public.profiles where id = auth.uid() and is_active) then return false; end if;
  if exists (select 1 from public.pet_hotel_media where storage_path = p_name) then return false; end if;
  return p_owner is not null and p_owner = auth.uid()::text;
end $fn$;
comment on function public.pet_hotel_berkas_boleh_hapus(text, text) is 'Kebijakan storage pet-hotel-media: hapus hanya unggahan sendiri yang belum terdaftar (berkas terdaftar tidak bisa dihapus).';
revoke all on function public.pet_hotel_berkas_boleh_hapus(text, text) from public, anon, service_role;
grant execute on function public.pet_hotel_berkas_boleh_hapus(text, text) to authenticated;

do $storage$
begin
  if to_regclass('storage.objects') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'objects' and column_name = 'owner_id') then
    raise notice 'PET_HOTEL: storage.objects tanpa kolom owner_id (bukan Supabase): kebijakan storage dilewati';
    return;
  end if;
  execute $p$create policy pet_hotel_media_tulis on storage.objects for insert to authenticated
    with check (bucket_id = 'pet-hotel-media' and public.pet_hotel_berkas_boleh_tulis(name))$p$;
  execute $p$create policy pet_hotel_media_baca on storage.objects for select to authenticated
    using (bucket_id = 'pet-hotel-media' and public.pet_hotel_berkas_boleh_baca(name, coalesce(owner_id, owner::text)))$p$;
  execute $p$create policy pet_hotel_media_hapus on storage.objects for delete to authenticated
    using (bucket_id = 'pet-hotel-media' and public.pet_hotel_berkas_boleh_hapus(name, coalesce(owner_id, owner::text)))$p$;
end $storage$;

-- ───────────── 11. Registri log aktivitas (metadata saja; teks bebas tidak disalin) ─────────────
insert into public.activity_log_sources
 (entity, module_id, label_key, value_keys, scope_kind, parent_entity, parent_key, identity_keys, branch_columns, scope_parents, metadata_only, reader_roles)
values
 ('pet_hotel_plan', 'klinik', null, '{}', 'refs', 'inpatient_records', 'stay_id', array['id'], array['branch_id'],
  '[{"entity":"inpatient_records","key":"stay_id"}]'::jsonb, true, array['OWNER', 'ADMIN']),
 ('pet_hotel_session', 'klinik', null, '{}', 'refs', 'inpatient_records', 'stay_id', array['id'], array['branch_id'],
  '[{"entity":"inpatient_records","key":"stay_id"}]'::jsonb, true, array['OWNER', 'ADMIN']),
 ('pet_hotel_media', 'klinik', null, '{}', 'refs', 'inpatient_records', 'stay_id', array['id'], array['branch_id'],
  '[{"entity":"inpatient_records","key":"stay_id"},{"entity":"pet_hotel_session","key":"session_id"}]'::jsonb, true, array['OWNER', 'ADMIN'])
on conflict (entity) do nothing;
do $audit$
declare t text;
begin
  foreach t in array array['pet_hotel_plan', 'pet_hotel_session', 'pet_hotel_media'] loop
    execute format('create or replace trigger a01_activity_change after insert or update on public.%I for each row execute function public.capture_activity_log()', t);
    execute format('create or replace trigger a01_activity_delete before delete on public.%I for each row execute function public.capture_activity_log()', t);
  end loop;
end $audit$;

-- ───────────── 12. Pagar Admin Online (jalankan ulang) ─────────────
select admin_online_private.guard_all();
select admin_online_private.fence_all();
notify pgrst, 'reload schema';

-- ───────────── 13. Pemeriksaan pasang: gagal = seluruh migrasi batal ─────────────
do $check$
declare f record; t text;
begin
  foreach t in array array['pet_hotel_plan', 'pet_hotel_session', 'pet_hotel_media', 'pet_hotel_edits', 'pet_hotel_share', 'pet_hotel_escalation'] loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then raise exception 'PET_HOTEL: RLS % belum aktif', t; end if;
    if has_table_privilege('authenticated', 'public.' || t, 'select') or has_table_privilege('anon', 'public.' || t, 'select')
       or has_table_privilege('authenticated', 'public.' || t, 'insert') or has_table_privilege('authenticated', 'public.' || t, 'update') or has_table_privilege('authenticated', 'public.' || t, 'delete') then
      raise exception 'PET_HOTEL: tabel % tidak boleh diakses langsung oleh klien', t;
    end if;
  end loop;
  for f in select p.oid, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace
            and p.proname in ('pet_hotel_checkin_save', 'pet_hotel_session_save', 'pet_hotel_session_edit', 'pet_hotel_media_add', 'pet_hotel_media_hide', 'pet_hotel_share_record',
                              'pet_hotel_escalate', 'pet_hotel_board', 'pet_hotel_stay_detail', 'pet_hotel_report', 'pet_hotel_berkas_boleh_baca', 'pet_hotel_berkas_boleh_tulis', 'pet_hotel_berkas_boleh_hapus') loop
    if has_function_privilege('anon', f.oid, 'execute') or has_function_privilege('service_role', f.oid, 'execute') or not has_function_privilege('authenticated', f.oid, 'execute') then
      raise exception 'PET_HOTEL_ACL: hak eksekusi % salah', f.proname; end if;
    if not exists (select 1 from pg_proc p where p.oid = f.oid and p.prosecdef and coalesce(p.proconfig, '{}') @> array['search_path=""']) then
      raise exception 'PET_HOTEL_SECDEF: % harus SECURITY DEFINER dengan search_path kosong', f.proname; end if;
  end loop;
  if (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname like 'pet\_hotel\_%') <> 13 then
    raise exception 'PET_HOTEL_FUNGSI: tiga belas fungsi publik harus ada';
  end if;
  if not exists (select 1 from storage.buckets where id = 'pet-hotel-media' and not public) then raise exception 'PET_HOTEL: bucket pet-hotel-media harus privat'; end if;
  if to_regclass('storage.objects') is not null
     and exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'objects' and column_name = 'owner_id') then
    if (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname in ('pet_hotel_media_tulis', 'pet_hotel_media_baca', 'pet_hotel_media_hapus')) <> 3 then
      raise exception 'PET_HOTEL_KEBIJAKAN: tiga kebijakan storage harus ada'; end if;
  end if;
  if (select count(*) from public.activity_log_sources where entity like 'pet\_hotel\_%') <> 3 then raise exception 'PET_HOTEL: registri log aktivitas tidak lengkap'; end if;
  if not exists (select 1 from role_settings_private.submenu_catalog where id = 'klinik.pet-hotel' and module_id = 'klinik') then raise exception 'PET_HOTEL: katalog sub-menu belum ada'; end if;
end $check$;
