-- Titik lokasi absen cabang (lat, lng, radius_m) hanya boleh diubah Super Admin (OWNER) dan pengelola (ADMIN, ADMIN_UMUM)
-- — aturan disetujui Reza 16 Des 2026. Staf biasa tidak boleh.
--
-- Layar Pengaturan → Cabang sudah membatasi peran, tetapi policy branches_update (0088) memakai USING/CHECK true,
-- sehingga akun login mana pun bisa memindahkan titik lokasi lewat Data API (mis. memindahkan titik ke rumah agar
-- absen dari rumah lolos). Migrasi ini menutup jalan itu, pola sama dengan identitas cabang (20261213050000):
--   * pemicu a00_guard_branch_location_edit menolak perubahan lat/lng/radius_m langsung dari authenticated/anon;
--   * public.atur_lokasi_cabang() = satu-satunya jalan menulis (OWNER/ADMIN/ADMIN_UMUM aktif), divalidasi di database.
--
-- Pasang SEBELUM aplikasi: aplikasi lama menulis langsung (setelah migrasi ditolak dengan pesan jelas), aplikasi baru
-- memanggil fungsi.
-- Rollback: drop trigger a00_guard_branch_location_edit on public.branches;
--   drop function public.guard_branch_location_direct_edit(); drop function public.atur_lokasi_cabang(uuid,double precision,double precision,integer);

create function public.guard_branch_location_direct_edit() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon')
     and (new.lat is distinct from old.lat or new.lng is distinct from old.lng or new.radius_m is distinct from old.radius_m) then
    raise exception 'LOKASI_CABANG_AKSES: titik lokasi absen cabang hanya bisa diubah lewat Pengaturan > Cabang oleh Super Admin/Admin.'
      using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.guard_branch_location_direct_edit() from public, anon, authenticated, service_role;
create trigger a00_guard_branch_location_edit before update on public.branches
  for each row execute function public.guard_branch_location_direct_edit();

create function public.atur_lokasi_cabang(p_id uuid, p_lat double precision, p_lng double precision, p_radius integer)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare v_role text := clinic_private.master_actor_role();
begin
  if v_role is null or v_role not in ('OWNER', 'ADMIN', 'ADMIN_UMUM') then
    raise exception using errcode = '42501',
      message = 'LOKASI_CABANG_AKSES: hanya Super Admin/Admin yang bisa mengubah titik lokasi absen cabang.';
  end if;
  if p_radius is null or p_radius not between 1 and 5000 then
    raise exception using errcode = '22023', message = 'LOKASI_CABANG_RADIUS: radius 1 sampai 5000 meter.';
  end if;
  if (p_lat is null) <> (p_lng is null) then
    raise exception using errcode = '22023', message = 'LOKASI_CABANG_TITIK: isi lintang dan bujur sekaligus, atau kosongkan keduanya.';
  end if;
  if p_lat is not null and (p_lat not between -90 and 90 or p_lng not between -180 and 180 or (p_lat = 0 and p_lng = 0)) then
    raise exception using errcode = '22023', message = 'LOKASI_CABANG_TITIK: titik lokasi tidak valid.';
  end if;
  update public.branches set lat = p_lat, lng = p_lng, radius_m = p_radius where id = p_id;
  if not found then raise exception using errcode = '22023', message = 'LOKASI_CABANG_TIDAK_ADA: cabang tidak ditemukan.'; end if;
end $$;
revoke all on function public.atur_lokasi_cabang(uuid, double precision, double precision, integer) from public, anon, service_role;
grant execute on function public.atur_lokasi_cabang(uuid, double precision, double precision, integer) to authenticated;

do $check$
begin
  if (select count(*) from pg_trigger where tgrelid = 'public.branches'::regclass and tgname = 'a00_guard_branch_location_edit' and not tgisinternal) <> 1 then
    raise exception 'Lokasi cabang: pemicu penjaga belum terpasang';
  end if;
end $check$;
