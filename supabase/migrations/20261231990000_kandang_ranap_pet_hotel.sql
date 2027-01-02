-- Nomor kandang rawat inap & pet hotel + catat cepat pemantauan rawat inap
-- (permintaan klinik, 31 Des 2026).
-- apply as ONE transaction (tidak ada begin/commit di berkas ini).
--
-- SEMUA ADITIF: dua tabel baru, dua kolom kosong baru, fungsi baru, satu pemicu baru di inpatient_records (hanya saat pasien pulang).
-- Tidak ada fungsi/ACL/kolom lama yang diubah. Penagihan, stok, dan komisi TIDAK disentuh. Tidak ada kandang yang diisi otomatis:
-- daftarnya diisi KAMO dari layar. Pasien yang sedang menginap tetap jalan tanpa nomor kandang.
--
-- MODEL
--   clinic_cages       : daftar kandang per cabang (kode unik per cabang tanpa beda huruf besar/kecil; dinonaktifkan, tidak dihapus)
--   clinic_cage_stays  : riwayat pasien di kandang; keluar_at kosong = masih di sana. Satu pasien paling banyak satu kandang terbuka.
--                        Satu kandang boleh berisi lebih dari satu hewan HANYA bila petugas mengonfirmasi berbagi (mis. dua kucing satu pemilik).
--   inpatient_daily_logs.catat_cepat : tombol yang diketuk; terisi = catatan cepat, bukan laporan harian dokter.
--   inpatient_records.catatan_makan  : petunjuk makan pasien rawat inap (pet hotel memakai rencana check-in).
--   Kedua tabel ber-RLS TANPA hak klien: baca/tulis lewat fungsi SECURITY DEFINER.
--
-- KETERISIAN per hari = kandang yang ditempati (kapan pun pada hari itu, WIB) / kandang yang dipakai pada hari itu. Yang dihitung kandang,
--   bukan hewan, jadi tidak pernah lewat 100%. Dihitung sejak kandang didaftarkan.
--
-- Batal (satu transaksi):
--   drop trigger lepas_kandang_saat_pulang on public.inpatient_records;
--   drop function public.lepas_kandang_saat_pulang(), public.clinic_cage_add(uuid, text[], text), public.clinic_cage_update(uuid, text, text, text, boolean),
--     public.clinic_cage_assign(uuid, uuid, boolean), public.clinic_cage_board(uuid), public.clinic_cage_occupancy(date, date, uuid),
--     public.clinic_inpatient_quick_log(uuid, text[], text, text, uuid, text), public.clinic_inpatient_feeding_note(uuid, text);
--   drop function clinic_private.cage_manager(), clinic_private.cage_code(text), clinic_private.cage_occupants(uuid, uuid);
--   drop table public.clinic_cage_stays, public.clinic_cages;
--   delete from public.activity_log_sources where entity in ('clinic_cages', 'clinic_cage_stays');
--   (kolom catat_cepat dan catatan_makan boleh ditinggal; isinya riwayat)
set local lock_timeout = '5s';

do $check$
begin
  if to_regprocedure('clinic_private.pet_hotel_actor(boolean)') is null or to_regprocedure('clinic_private.pet_hotel_wib(timestamptz)') is null then
    raise exception 'KANDANG_DASAR: Pet Hotel (20261223200000) belum terpasang';
  end if;
end $check$;

-- ───────────── 1. Tabel & kolom ─────────────
create table public.clinic_cages (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id) on delete restrict,
  code text not null check (code = btrim(code) and length(code) between 1 and 20),
  peruntukan text not null default 'semua' check (peruntukan in ('ranap', 'pet_hotel', 'semua')),
  catatan text check (catatan is null or length(catatan) <= 200),
  is_active boolean not null default true,
  aktif_sejak date not null,
  tidak_dipakai datemultirange not null default '{}'::datemultirange,  -- rentang hari kandang tidak dipakai (rusak/dilepas); tidak ikut penyebut
  created_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete restrict,
  updated_at timestamptz
);
comment on table public.clinic_cages is 'Daftar nomor kandang per cabang untuk rawat inap dan pet hotel. Diisi dari layar Atur Kandang; dinonaktifkan, tidak dihapus.';
create unique index clinic_cages_branch_code_uq on public.clinic_cages (branch_id, lower(code));

create table public.clinic_cage_stays (
  id uuid primary key default gen_random_uuid(),
  cage_id uuid not null references public.clinic_cages(id) on delete restrict,
  stay_id uuid not null references public.inpatient_records(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete restrict,
  berbagi boolean not null default false,          -- petugas mengonfirmasi kandang sudah berisi hewan lain
  masuk_at timestamptz not null default now(),
  keluar_at timestamptz,
  created_by uuid not null references public.profiles(id) on delete restrict,
  closed_by uuid references public.profiles(id) on delete restrict,
  constraint clinic_cage_stays_urut check (keluar_at is null or keluar_at >= masuk_at)
);
comment on table public.clinic_cage_stays is 'Riwayat pasien menempati kandang. keluar_at kosong = masih menempati. Ditutup otomatis saat pasien pulang.';
create unique index clinic_cage_stays_satu_terbuka on public.clinic_cage_stays (stay_id) where keluar_at is null;
create index clinic_cage_stays_kandang_idx on public.clinic_cage_stays (cage_id, masuk_at);

alter table public.clinic_cages enable row level security;
alter table public.clinic_cage_stays enable row level security;
revoke all on table public.clinic_cages, public.clinic_cage_stays from public, anon, authenticated, service_role;

alter table public.inpatient_daily_logs add column catat_cepat text[];
comment on column public.inpatient_daily_logs.catat_cepat is 'Tombol yang diketuk di Catat Cepat. Terisi = catatan cepat paramedis, bukan laporan harian dokter.';
alter table public.inpatient_records add column catatan_makan text
  constraint inpatient_records_catatan_makan_check check (catatan_makan is null or length(catatan_makan) <= 500);

-- ───────────── 2. Pembantu ─────────────
create function clinic_private.cage_manager() returns uuid
language plpgsql security definer set search_path = '' as $fn$
begin
  perform clinic_private.pet_hotel_actor(true);
  if not exists (select 1 from public.profiles where id = auth.uid() and role in ('OWNER', 'ADMIN', 'ADMIN_UMUM')) then
    raise exception using errcode = 'P0001', message = 'KANDANG_IZIN: hanya Owner atau Admin yang bisa mengatur daftar kandang';
  end if;
  return auth.uid();
end $fn$;
revoke all on function clinic_private.cage_manager() from public, anon, authenticated, service_role;

create function clinic_private.cage_code(p_code text) returns text
language sql immutable security invoker set search_path = '' as $fn$
  select btrim(regexp_replace(coalesce(p_code, ''), '\s+', ' ', 'g'))
$fn$;
revoke all on function clinic_private.cage_code(text) from public, anon, authenticated, service_role;

-- Nama hewan yang masih menempati kandang (selain p_kecuali); null = kosong.
create function clinic_private.cage_occupants(p_cage uuid, p_kecuali uuid) returns text
language sql stable security definer set search_path = '' as $fn$
  select string_agg(coalesce(p.name, 'pasien lain'), ', ' order by s.masuk_at)
    from public.clinic_cage_stays s join public.inpatient_records r on r.id = s.stay_id
    join public.visits v on v.id = r.visit_id left join public.pets p on p.id = v.pet_id
   where s.cage_id = p_cage and s.keluar_at is null and s.stay_id is distinct from p_kecuali
$fn$;
revoke all on function clinic_private.cage_occupants(uuid, uuid) from public, anon, authenticated, service_role;

-- ───────────── 3. Atur daftar kandang (Owner/Admin) ─────────────
create function public.clinic_cage_add(p_branch_id uuid, p_codes text[], p_peruntukan text) returns integer
language plpgsql security definer set search_path = '' as $fn$
declare v_user uuid := clinic_private.cage_manager(); v_codes text[]; v_kembar text; v_n integer;
begin
  if not public.user_can_access_branch(p_branch_id) or not exists (select 1 from public.branches where id = p_branch_id and is_active) then
    raise exception using errcode = 'P0001', message = 'ACCESS_DENIED: cabang tidak dapat diakses';
  end if;
  if p_peruntukan is null or p_peruntukan not in ('ranap', 'pet_hotel', 'semua') then
    raise exception using errcode = 'P0001', message = 'KANDANG_INVALID: pilih peruntukan kandang';
  end if;
  select array_agg(clinic_private.cage_code(c)) into v_codes from unnest(coalesce(p_codes, '{}')) c;
  if coalesce(cardinality(v_codes), 0) not between 1 and 100 or exists (select 1 from unnest(v_codes) c where length(c) not between 1 and 20) then
    raise exception using errcode = 'P0001', message = 'KANDANG_INVALID: isi 1 sampai 100 nomor kandang, tiap nomor paling panjang 20 huruf';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('clinic-cages:' || p_branch_id::text, 0));
  select string_agg(distinct x.c, ', ') into v_kembar from (
    select max(c) c from unnest(v_codes) c group by lower(c) having count(*) > 1
    union all select k.code from public.clinic_cages k where k.branch_id = p_branch_id and lower(k.code) in (select lower(c) from unnest(v_codes) c)
  ) x;
  if v_kembar is not null then
    raise exception using errcode = 'P0001', message = 'KANDANG_KEMBAR: nomor ini sudah ada di cabang ini: ' || v_kembar;
  end if;
  insert into public.clinic_cages(branch_id, code, peruntukan, aktif_sejak, created_by)
  select p_branch_id, c, p_peruntukan, clinic_private.pet_hotel_wib(now()), v_user from unnest(v_codes) c;
  get diagnostics v_n = row_count;
  return v_n;
end $fn$;

create function public.clinic_cage_update(p_cage_id uuid, p_code text, p_peruntukan text, p_catatan text, p_active boolean) returns void
language plpgsql security definer set search_path = '' as $fn$
declare
  v_user uuid := clinic_private.cage_manager(); k public.clinic_cages%rowtype; v_code text := clinic_private.cage_code(p_code);
  v_catatan text := nullif(btrim(coalesce(p_catatan, '')), ''); v_isi text; v_mulai daterange;
begin
  select * into k from public.clinic_cages where id = p_cage_id for update;
  if not found or not public.user_can_access_branch(k.branch_id) then
    raise exception using errcode = 'P0001', message = 'ACCESS_DENIED: kandang tidak dapat diakses';
  end if;
  if length(v_code) not between 1 and 20 or p_peruntukan is null or p_peruntukan not in ('ranap', 'pet_hotel', 'semua') or p_active is null or length(v_catatan) > 200 then
    raise exception using errcode = 'P0001', message = 'KANDANG_INVALID: isi nomor kandang (paling panjang 20 huruf) dan peruntukannya';
  end if;
  if exists (select 1 from public.clinic_cages x where x.branch_id = k.branch_id and x.id <> k.id and lower(x.code) = lower(v_code)) then
    raise exception using errcode = 'P0001', message = 'KANDANG_KEMBAR: nomor ini sudah ada di cabang ini: ' || v_code;
  end if;
  if k.is_active and not p_active then
    v_isi := clinic_private.cage_occupants(k.id, null);
    if v_isi is not null then
      raise exception using errcode = 'P0001', message = 'KANDANG_TERISI: kandang ' || k.code || ' masih ditempati ' || v_isi || '. Pindahkan dulu sebelum dinonaktifkan';
    end if;
  end if;
  v_mulai := daterange(clinic_private.pet_hotel_wib(now()), null);
  update public.clinic_cages set code = v_code, peruntukan = p_peruntukan, catatan = v_catatan, is_active = p_active,
         tidak_dipakai = case when k.is_active and not p_active then tidak_dipakai + datemultirange(v_mulai)
                              when not k.is_active and p_active then tidak_dipakai - datemultirange(v_mulai) else tidak_dipakai end,
         updated_by = v_user, updated_at = now()
   where id = k.id;
end $fn$;

-- ───────────── 4. Pilih / pindah / kosongkan kandang ─────────────
-- Urutan kunci: rawat inap, lalu kandang. Kandang terisi ditolak kecuali p_berbagi (konfirmasi petugas).
create function public.clinic_cage_assign(p_stay_id uuid, p_cage_id uuid, p_berbagi boolean default false) returns void
language plpgsql security definer set search_path = '' as $fn$
declare
  v_user uuid := clinic_private.pet_hotel_actor(true); r public.inpatient_records%rowtype; k public.clinic_cages%rowtype;
  v_kini public.clinic_cage_stays%rowtype; v_isi text; v_now timestamptz;
begin
  select * into r from public.inpatient_records where id = p_stay_id for update;
  if not found or not public.user_can_access_branch(r.branch_id) then
    raise exception using errcode = 'P0001', message = 'ACCESS_DENIED: rawat inap tidak dapat diakses';
  end if;
  if r.discharged_at is not null then
    raise exception using errcode = 'P0001', message = 'KANDANG_PULANG: pasien sudah pulang';
  end if;
  select * into v_kini from public.clinic_cage_stays where stay_id = r.id and keluar_at is null;
  if v_kini.cage_id is not distinct from p_cage_id then return; end if;   -- ketuk dua kali = tidak berubah
  if p_cage_id is not null then
    select * into k from public.clinic_cages where id = p_cage_id for update;
    if not found or k.branch_id is distinct from r.branch_id then
      raise exception using errcode = 'P0001', message = 'KANDANG_INVALID: kandang tidak ada di cabang pasien';
    end if;
    if not k.is_active then
      raise exception using errcode = 'P0001', message = 'KANDANG_NONAKTIF: kandang ' || k.code || ' sedang tidak dipakai';
    end if;
    v_isi := clinic_private.cage_occupants(k.id, r.id);
    if v_isi is not null and p_berbagi is not true then
      raise exception using errcode = 'P0001', message = 'KANDANG_TERISI: kandang ' || k.code || ' sedang ditempati ' || v_isi || '. Pilih kandang lain, atau centang berbagi kandang';
    end if;
  end if;
  v_now := greatest(clock_timestamp(), v_kini.masuk_at);
  if v_kini.id is not null then
    update public.clinic_cage_stays set keluar_at = v_now, closed_by = v_user where id = v_kini.id;
  end if;
  if p_cage_id is not null then
    insert into public.clinic_cage_stays(cage_id, stay_id, branch_id, berbagi, masuk_at, created_by)
    values (k.id, r.id, r.branch_id, v_isi is not null, v_now, v_user);
  end if;
end $fn$;

-- Pasien pulang lewat jalur mana pun (sembuh, pulang paksa, RIP): kandangnya otomatis kosong.
create function public.lepas_kandang_saat_pulang() returns trigger
language plpgsql security definer set search_path = '' as $fn$
begin
  update public.clinic_cage_stays set keluar_at = greatest(new.discharged_at, masuk_at), closed_by = auth.uid()
   where stay_id = new.id and keluar_at is null;
  return null;
end $fn$;
revoke all on function public.lepas_kandang_saat_pulang() from public, anon, authenticated, service_role;
create trigger lepas_kandang_saat_pulang after update of discharged_at on public.inpatient_records
  for each row when (old.discharged_at is null and new.discharged_at is not null) execute function public.lepas_kandang_saat_pulang();

-- ───────────── 5. Papan kandang & keterisian ─────────────
create function public.clinic_cage_board(p_branch_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare v_kandang jsonb; v_tanpa jsonb;
begin
  perform clinic_private.pet_hotel_actor(false);
  if p_branch_id is not null and not public.user_can_access_branch(p_branch_id) then
    raise exception using errcode = 'P0001', message = 'ACCESS_DENIED: cabang tidak dapat diakses';
  end if;
  with cab as materialized (
    select b.id, b.name from public.branches b where (p_branch_id is null or b.id = p_branch_id) and public.user_can_access_branch(b.id)
  ), inap as materialized (
    select r.id, r.branch_id, r.stay_type, r.admitted_at, s.cage_id, s.masuk_at,
           jsonb_build_object('stay_id', r.id, 'branch_id', r.branch_id, 'branch_name', cab.name, 'stay_type', r.stay_type, 'condition_status', r.condition_status,
             'admitted_at', r.admitted_at, 'masuk_at', s.masuk_at, 'pet_name', p.name, 'species', p.species, 'owner_name', c.name) as data
      from public.inpatient_records r join cab on cab.id = r.branch_id
      join public.visits v on v.id = r.visit_id left join public.pets p on p.id = v.pet_id left join public.customers c on c.id = v.customer_id
      left join public.clinic_cage_stays s on s.stay_id = r.id and s.keluar_at is null
     where r.discharged_at is null
  )
  select (select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'branch_id', k.branch_id, 'branch_name', cab.name, 'code', k.code, 'peruntukan', k.peruntukan,
                   'catatan', k.catatan, 'is_active', k.is_active,
                   'penghuni', coalesce((select jsonb_agg(i.data order by i.masuk_at) from inap i where i.cage_id = k.id), '[]'::jsonb)) order by cab.name, k.code), '[]'::jsonb)
            from public.clinic_cages k join cab on cab.id = k.branch_id),
         (select coalesce(jsonb_agg(i.data order by i.admitted_at), '[]'::jsonb) from inap i where i.cage_id is null)
    into v_kandang, v_tanpa;
  return jsonb_build_object('kandang', v_kandang, 'tanpa_kandang', v_tanpa);
end $fn$;
comment on function public.clinic_cage_board(uuid) is 'Kandang per cabang yang boleh diakses + penghuninya sekarang + pasien menginap yang belum punya kandang. Tanpa nomor HP.';

create function public.clinic_cage_occupancy(p_dari date, p_sampai date, p_branch_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare v_sampai date := least(p_sampai, clinic_private.pet_hotel_wib(now())); v_hasil jsonb;
begin
  perform clinic_private.pet_hotel_actor(false);
  if p_branch_id is not null and not public.user_can_access_branch(p_branch_id) then
    raise exception using errcode = 'P0001', message = 'ACCESS_DENIED: cabang tidak dapat diakses';
  end if;
  if p_dari is null or p_sampai is null or p_dari > p_sampai or p_sampai - p_dari > 92 then
    raise exception using errcode = 'P0001', message = 'KANDANG_RENTANG: pilih rentang tanggal paling lama 93 hari';
  end if;
  with k as materialized (
    select c.id, c.branch_id, b.name as branch_name, c.aktif_sejak, c.tidak_dipakai from public.clinic_cages c join public.branches b on b.id = c.branch_id
     where (p_branch_id is null or c.branch_id = p_branch_id) and public.user_can_access_branch(c.branch_id)
  ), hari as (
    select d::date as tgl, d::timestamp at time zone 'Asia/Jakarta' as mulai, (d + interval '1 day')::timestamp at time zone 'Asia/Jakarta' as akhir
      from generate_series(p_dari::timestamp, v_sampai::timestamp, interval '1 day') d
  ), sel as (
    select h.tgl, k.branch_id, k.branch_name,
           exists (select 1 from public.clinic_cage_stays s where s.cage_id = k.id and s.masuk_at < h.akhir and (s.keluar_at is null or s.keluar_at > h.mulai)) as terisi
      from hari h join k on k.aktif_sejak <= h.tgl and not (k.tidak_dipakai @> h.tgl)
  )
  select jsonb_build_object(
    'per_hari', (select coalesce(jsonb_agg(jsonb_build_object('tanggal', x.tgl, 'tersedia', x.n, 'terisi', x.t) order by x.tgl), '[]'::jsonb)
                   from (select tgl, count(*) n, count(*) filter (where terisi) t from sel group by tgl) x),
    'per_cabang', (select coalesce(jsonb_agg(jsonb_build_object('branch_id', x.branch_id, 'branch_name', x.branch_name, 'tersedia', x.n, 'terisi', x.t) order by x.branch_name), '[]'::jsonb)
                   from (select branch_id, branch_name, count(*) n, count(*) filter (where terisi) t from sel group by branch_id, branch_name) x)) into v_hasil;
  return v_hasil;
end $fn$;
comment on function public.clinic_cage_occupancy(date, date, uuid) is 'Keterisian: hari-kandang terisi / hari-kandang tersedia, per hari dan per cabang (WIB).';

-- ───────────── 6. Catat cepat pemantauan rawat inap ─────────────
-- Satu simpan = satu baris di catatan harian yang sudah ada, jadi tren, serah terima, dan koreksi memakai alur lama.
-- Obat di sini hanya catatan: stok, tagihan, dan jam dosis tetap lewat Obat Khusus.
create function public.clinic_inpatient_quick_log(p_stay_id uuid, p_taps text[], p_catatan text, p_foto_url text, p_paramedic_id uuid, p_request_key text) returns uuid
language plpgsql security definer set search_path = '' as $fn$
declare
  v_user uuid := clinic_private.pet_hotel_actor(true); r public.inpatient_records%rowtype; v_ada public.inpatient_daily_logs%rowtype;
  v_key text := nullif(btrim(p_request_key), ''); v_catatan text := nullif(btrim(coalesce(p_catatan, '')), ''); v_foto text := nullif(btrim(coalesce(p_foto_url, '')), '');
  v_taps text[]; v_hash text; v_id uuid; v_teks text; v_makan text; v_minum text; v_bab text; v_pipis text;
begin
  select * into r from public.inpatient_records where id = p_stay_id for update;
  if not found or not public.user_can_access_branch(r.branch_id) then
    raise exception using errcode = 'P0001', message = 'ACCESS_DENIED: rawat inap tidak dapat diakses';
  end if;
  if r.stay_type = 'pet_hotel' then
    raise exception using errcode = 'P0001', message = 'CATAT_CEPAT_TIPE: tamu pet hotel dicatat lewat Catat Visit Pet Hotel';
  end if;
  if r.discharged_at is not null then
    raise exception using errcode = 'P0001', message = 'KANDANG_PULANG: pasien sudah pulang';
  end if;
  if v_key is null or length(v_key) not between 8 and 90 or length(v_catatan) > 1000 or length(v_foto) > 1000 or coalesce(cardinality(p_taps), 0) > 20 then
    raise exception using errcode = 'P0001', message = 'CATAT_CEPAT_INVALID: muat ulang halaman lalu coba lagi';
  end if;
  v_key := 'catat-cepat:' || v_key;
  -- kode tombol, urutan, tulisan, kelompok (satu pilihan per kelompok), nilai pantau. Nilai pantau memakai padanan yang sudah dipakai
  -- layar lama (lib/monitoring-inap.ts): 'keras' = Sedang, dipakai untuk BAB lembek; tulisan aslinya ada di condition_note.
  with t(kode, urut, label, grup, nilai) as (values
    ('makan_habis', 1, 'Makan habis', 'makan', 'habis'), ('makan_sisa', 2, 'Makan sisa', 'makan', 'sebagian'), ('makan_tidak', 3, 'Tidak mau makan', 'makan', 'tidak mau'),
    ('minum', 4, 'Minum', 'minum', 'normal'), ('minum_tidak', 5, 'Tidak mau minum', 'minum', 'tidak mau'), ('obat', 6, 'Obat diberikan', null, null),
    ('bab_normal', 7, 'BAB normal', 'bab', 'normal'), ('bab_lembek', 8, 'BAB lembek', 'bab', 'keras'), ('bab_cair', 9, 'BAB cair', 'bab', 'cair'),
    ('pipis', 10, 'Pipis', 'pipis', 'normal'), ('muntah', 11, 'Muntah', null, null), ('aktif', 12, 'Aktif', 'gerak', null), ('lemas', 13, 'Lemas', 'gerak', null),
    ('tidur', 14, 'Tidur nyenyak', null, null), ('kandang_bersih', 15, 'Kandang dibersihkan', null, null)
  ), pilih as (select distinct u.k as kode, t.urut, t.label, t.grup, t.nilai from unnest(p_taps) u(k) left join t on t.kode = u.k)
  select array_agg(kode order by urut), string_agg(label, ' · ' order by urut), max(nilai) filter (where grup = 'makan'), max(nilai) filter (where grup = 'minum'),
         max(nilai) filter (where grup = 'bab'), max(nilai) filter (where grup = 'pipis')
    into v_taps, v_teks, v_makan, v_minum, v_bab, v_pipis from pilih
  having bool_and(urut is not null) and count(grup) = count(distinct grup);
  if v_taps is null and coalesce(cardinality(p_taps), 0) > 0 then
    raise exception using errcode = 'P0001', message = 'CATAT_CEPAT_INVALID: pilihan tombol tidak cocok satu sama lain';
  end if;
  if v_taps is null and v_catatan is null and v_foto is null then
    raise exception using errcode = 'P0001', message = 'CATAT_CEPAT_KOSONG: ketuk minimal satu tombol, tulis catatan, atau lampirkan foto';
  end if;
  v_hash := md5(jsonb_build_object('stay', p_stay_id, 'taps', v_taps, 'catatan', v_catatan, 'foto', v_foto, 'paramedic', p_paramedic_id)::text);
  select * into v_ada from public.inpatient_daily_logs where submission_key = v_key;
  if found then
    if v_ada.submitted_by is distinct from v_user or v_ada.submission_hash is distinct from v_hash then
      raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT: catatan ini sudah tersimpan. Muat ulang halaman untuk mencatat lagi';
    end if;
    return v_ada.id;
  end if;
  insert into public.inpatient_daily_logs(inpatient_record_id, log_kind, log_date, condition_note, tindakan, keterangan, makan, minum, bab, pipis, foto_url,
    paramedic_id, created_by, catat_cepat, submission_key, submission_hash, submitted_by)
  values (r.id, 'monitoring', clinic_private.pet_hotel_wib(now()), coalesce(v_teks, case when v_foto is null then 'Catatan pemantauan' else 'Foto pemantauan' end),
    case when 'obat' = any(v_taps) then 'Obat diberikan' end, v_catatan, v_makan, v_minum, v_bab, v_pipis, v_foto,
    p_paramedic_id, v_user, coalesce(v_taps, '{}'), v_key, v_hash, v_user)
  returning id into v_id;
  return v_id;
end $fn$;

create function public.clinic_inpatient_feeding_note(p_stay_id uuid, p_catatan text) returns void
language plpgsql security definer set search_path = '' as $fn$
declare r public.inpatient_records%rowtype; v_catatan text := nullif(btrim(coalesce(p_catatan, '')), '');
begin
  perform clinic_private.pet_hotel_actor(true);
  select * into r from public.inpatient_records where id = p_stay_id for update;
  if not found or not public.user_can_access_branch(r.branch_id) then
    raise exception using errcode = 'P0001', message = 'ACCESS_DENIED: rawat inap tidak dapat diakses';
  end if;
  if r.discharged_at is not null then
    raise exception using errcode = 'P0001', message = 'KANDANG_PULANG: pasien sudah pulang';
  end if;
  if length(v_catatan) > 500 then
    raise exception using errcode = 'P0001', message = 'CATAT_CEPAT_INVALID: catatan makan paling panjang 500 huruf';
  end if;
  update public.inpatient_records set catatan_makan = v_catatan where id = r.id;
end $fn$;

-- ───────────── 7. Hak jalan, log aktivitas, pagar Admin Online ─────────────
do $acl$
declare f regprocedure;
begin
  for f in select oid::regprocedure from pg_proc where pronamespace = 'public'::regnamespace
            and proname in ('clinic_cage_add', 'clinic_cage_update', 'clinic_cage_assign', 'clinic_cage_board', 'clinic_cage_occupancy', 'clinic_inpatient_quick_log', 'clinic_inpatient_feeding_note') loop
    execute format('revoke all on function %s from public, anon, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $acl$;

insert into public.activity_log_sources
 (entity, module_id, label_key, value_keys, scope_kind, parent_entity, parent_key, identity_keys, branch_columns, scope_parents, metadata_only, reader_roles)
values
 ('clinic_cages', 'klinik', null, '{}', 'direct', null, null, array['id'], array['branch_id'], '[]'::jsonb, true, array['OWNER', 'ADMIN']),
 ('clinic_cage_stays', 'klinik', null, '{}', 'refs', 'inpatient_records', 'stay_id', array['id'], array['branch_id'],
  '[{"entity":"inpatient_records","key":"stay_id"}]'::jsonb, true, array['OWNER', 'ADMIN'])
on conflict (entity) do nothing;
do $audit$
declare t text;
begin
  foreach t in array array['clinic_cages', 'clinic_cage_stays'] loop
    execute format('create trigger a01_activity_change after insert or update on public.%I for each row execute function public.capture_activity_log()', t);
    execute format('create trigger a01_activity_delete before delete on public.%I for each row execute function public.capture_activity_log()', t);
  end loop;
end $audit$;

select admin_online_private.guard_all();
select admin_online_private.fence_all();
notify pgrst, 'reload schema';

-- ───────────── 8. Pemeriksaan pasang: gagal = seluruh migrasi batal ─────────────
do $check$
declare t text; n integer;
begin
  foreach t in array array['clinic_cages', 'clinic_cage_stays'] loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) or has_table_privilege('authenticated', 'public.' || t, 'select, insert, update, delete')
       or has_table_privilege('anon', 'public.' || t, 'select, insert, update, delete') then
      raise exception 'KANDANG: tabel % tidak boleh diakses langsung oleh klien', t;
    end if;
  end loop;
  select count(*) into n from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef and coalesce(p.proconfig, '{}') @> array['search_path=""']
     and p.proname in ('clinic_cage_add', 'clinic_cage_update', 'clinic_cage_assign', 'clinic_cage_board', 'clinic_cage_occupancy', 'clinic_inpatient_quick_log', 'clinic_inpatient_feeding_note')
     and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute');
  if n <> 7 then raise exception 'KANDANG_ACL: tujuh fungsi harus SECURITY DEFINER dan hanya untuk authenticated (dapat %)', n; end if;
end $check$;
