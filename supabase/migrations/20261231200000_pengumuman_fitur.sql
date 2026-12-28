-- Pengumuman fitur baru: banner per peran + langkah walkthrough, dibuat admin dari Pengaturan > Pengumuman Fitur.
-- apply as ONE transaction (the Supabase CLI runs this file in one; there is no begin/commit in it).
--
-- Dipasang SEBELUM aplikasinya dirilis (sub-menu baru wajib ada di katalog Akses Grup). Aplikasi lama tidak terpengaruh.
-- Tabel tertutup rapat (tanpa hak langsung); semua baca/tulis lewat empat fungsi di bawah:
--   pengumuman_fitur_saya()          semua akun aktif: pengumuman menyala untuk perannya yang belum ditandai paham
--   pahami_pengumuman_fitur(id)      semua akun aktif: tandai paham untuk akunnya sendiri
--   pengumuman_fitur_daftar()        OWNER/ADMIN/ADMIN_UMUM
--   simpan_pengumuman_fitur(...)     OWNER/ADMIN/ADMIN_UMUM
-- Batal: drop keempat fungsi, kedua tabel, clinic_private.langkah_pengumuman_sah(jsonb), dan baris katalog 'pengaturan.pengumuman'.
set local lock_timeout='5s';

-- Langkah: larik ≤ 12 objek { halaman, sasaran, keterangan }. Halaman hanya jalur di dalam aplikasi.
create function clinic_private.langkah_pengumuman_sah(p jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select case when p is null or jsonb_typeof(p) <> 'array' then false
    else jsonb_array_length(p) <= 12 and not exists (
      select 1 from jsonb_array_elements(p) x
       where case when jsonb_typeof(x) <> 'object' then true
         else coalesce(jsonb_typeof(x -> 'halaman') <> 'string' or jsonb_typeof(x -> 'sasaran') <> 'string' or jsonb_typeof(x -> 'keterangan') <> 'string', true)
           or not (x ->> 'halaman' = '' or x ->> 'halaman' ~ '^/([a-z0-9_-]+(/[a-z0-9_-]+)*)?$') or length(x ->> 'halaman') > 200
           or length(x ->> 'sasaran') > 120
           or length(btrim(x ->> 'keterangan')) not between 1 and 300 end)
      and (jsonb_array_length(p) = 0 or p -> 0 ->> 'halaman' <> '') end
$$;
revoke all on function clinic_private.langkah_pengumuman_sah(jsonb) from public, anon, authenticated, service_role;

create table public.pengumuman_fitur (
  id uuid primary key default gen_random_uuid(),
  judul text not null check (length(btrim(judul)) between 1 and 120),
  isi text not null default '' check (length(isi) <= 400),
  peran text[] not null check (cardinality(peran) between 1 and 6 and array_position(peran, null) is null
    and peran <@ array['OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE', 'DOCTOR', 'STAFF']),
  langkah jsonb not null default '[]'::jsonb check (clinic_private.langkah_pengumuman_sah(langkah)),
  aktif boolean not null default false,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);
create table public.pengumuman_fitur_paham (
  pengumuman_id uuid not null references public.pengumuman_fitur(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  paham_at timestamptz not null default now(),
  primary key (pengumuman_id, user_id)
);
alter table public.pengumuman_fitur enable row level security;
alter table public.pengumuman_fitur_paham enable row level security;
revoke all on public.pengumuman_fitur, public.pengumuman_fitur_paham from public, anon, authenticated, service_role;

create function public.pengumuman_fitur_saya() returns table (id uuid, judul text, isi text, langkah jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id, p.judul, p.isi, p.langkah from public.pengumuman_fitur p
   where p.aktif and clinic_private.master_actor_role() = any (p.peran)
     and not exists (select 1 from public.pengumuman_fitur_paham b where b.pengumuman_id = p.id and b.user_id = auth.uid())
   order by p.created_at desc, p.id limit 20
$$;

create function public.pahami_pengumuman_fitur(p_id uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare v_role text := clinic_private.master_actor_role();
begin
  if not exists (select 1 from public.pengumuman_fitur p where p.id = p_id and v_role = any (p.peran)) then
    raise exception using errcode = '42501', message = 'PENGUMUMAN_AKSES: pengumuman ini tidak ditemukan untuk akunmu.';
  end if;
  insert into public.pengumuman_fitur_paham (pengumuman_id, user_id) values (p_id, auth.uid()) on conflict do nothing;
end $$;

-- jumlah_sasaran = akun aktif berperan sesuai; jumlah_paham = dari akun-akun itu, yang sudah menekan "Udah paham".
create function public.pengumuman_fitur_daftar() returns table (
  id uuid, judul text, isi text, peran text[], langkah jsonb, aktif boolean, created_at timestamptz, jumlah_sasaran integer, jumlah_paham integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(clinic_private.master_actor_role(), '') not in ('OWNER', 'ADMIN', 'ADMIN_UMUM') then
    raise exception using errcode = '42501', message = 'PENGUMUMAN_AKSES: hanya Super Admin/Admin yang bisa mengatur pengumuman.';
  end if;
  return query
    select p.id, p.judul, p.isi, p.peran, p.langkah, p.aktif, p.created_at, count(a.id)::integer, count(b.user_id)::integer
      from public.pengumuman_fitur p
      left join public.profiles a on a.is_active and a.role::text = any (p.peran)
      left join public.pengumuman_fitur_paham b on b.pengumuman_id = p.id and b.user_id = a.id
     group by p.id order by p.created_at desc, p.id;
end $$;

create function public.simpan_pengumuman_fitur(p_id uuid, p_judul text, p_isi text, p_peran text[], p_langkah jsonb, p_aktif boolean) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare v_id uuid;
begin
  if coalesce(clinic_private.master_actor_role(), '') not in ('OWNER', 'ADMIN', 'ADMIN_UMUM') then
    raise exception using errcode = '42501', message = 'PENGUMUMAN_AKSES: hanya Super Admin/Admin yang bisa mengatur pengumuman.';
  end if;
  if p_id is null then
    insert into public.pengumuman_fitur (judul, isi, peran, langkah, aktif, created_by, updated_by)
    values (btrim(p_judul), btrim(coalesce(p_isi, '')), p_peran, p_langkah, coalesce(p_aktif, false), auth.uid(), auth.uid()) returning id into v_id;
  else
    update public.pengumuman_fitur p set judul = btrim(p_judul), isi = btrim(coalesce(p_isi, '')), peran = p_peran, langkah = p_langkah,
      aktif = coalesce(p_aktif, false), updated_at = now(), updated_by = auth.uid() where p.id = p_id returning p.id into v_id;
    if v_id is null then raise exception using errcode = '22023', message = 'PENGUMUMAN_TIDAK_ADA: pengumuman tidak ditemukan.'; end if;
  end if;
  return v_id;
end $$;

revoke all on function public.pengumuman_fitur_saya(), public.pahami_pengumuman_fitur(uuid), public.pengumuman_fitur_daftar(),
  public.simpan_pengumuman_fitur(uuid, text, text, text[], jsonb, boolean) from public, anon, authenticated, service_role;
grant execute on function public.pengumuman_fitur_saya(), public.pahami_pengumuman_fitur(uuid), public.pengumuman_fitur_daftar(),
  public.simpan_pengumuman_fitur(uuid, text, text, text[], jsonb, boolean) to authenticated;

-- Sub-menu Akses Grup. Peran yang menu Pengaturannya sudah dipilih satu-satu tidak otomatis mendapatnya; Owner mencentangnya bila perlu.
insert into role_settings_private.submenu_catalog(id,module_id) values
('pengaturan.pengumuman','pengaturan')
on conflict (id) do nothing;

-- Pengumuman pertama. Perannya = peran yang memang boleh mengisi titik lokasi (atur_lokasi_cabang, 20261226300000).
insert into public.pengumuman_fitur (id, judul, isi, peran, langkah, aktif) values (
  '5f0b6f0e-1226-4a00-8000-000000000001',
  'Titik lokasi cabang sekarang bisa diisi lewat peta',
  'Absen staf dicek dari titik ini. Isi titik tiap cabang di Pengaturan > Cabang & gudang.',
  array['OWNER', 'ADMIN', 'ADMIN_UMUM'],
  jsonb_build_array(
    jsonb_build_object('halaman', '/pengaturan/cabang', 'sasaran', 'Pilih di peta | Pakai lokasi saya sekarang',
      'keterangan', 'Cari nama cabangnya di daftar ini, lalu tekan "Pilih di peta" di baris cabang itu. Kalau kamu lagi ada di cabangnya, tekan "Pakai lokasi saya sekarang" aja.'),
    jsonb_build_object('halaman', '/pengaturan/cabang', 'sasaran', 'Peta titik cabang',
      'keterangan', 'Ketuk posisi klinik di peta, atau geser pin merah sampai pas. Lingkaran hijau itu area absennya. Kalau sudah pas, tekan Lanjut.'),
    jsonb_build_object('halaman', '/pengaturan/cabang', 'sasaran', 'Simpan',
      'keterangan', 'Terakhir, tekan "Simpan" di baris cabang yang sama. Kalau labelnya berubah jadi "Terkunci lokasi", berarti sudah beres.')),
  true);

do $check$
begin
  if has_table_privilege('authenticated', 'public.pengumuman_fitur', 'select') or has_table_privilege('authenticated', 'public.pengumuman_fitur_paham', 'insert') then
    raise exception 'PENGUMUMAN_CHECK: tabel pengumuman masih bisa diakses langsung';
  end if;
end $check$;
