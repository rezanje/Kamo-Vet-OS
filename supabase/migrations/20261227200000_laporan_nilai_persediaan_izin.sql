-- Laporan Nilai Persediaan FIFO (HPP) mengikuti pengaturan peran — saklar eksplisit, INERT BY DEFAULT.
-- Apply as ONE transaction (the Supabase CLI runs this file in one; there is no begin/commit in it).
--
-- Latar (Andri, 23 Des 2026): akun Fitria (ADMIN, Kepala Gudang) tidak melihat laporan Nilai Persediaan FIFO.
-- Keputusan Andri: "aksesnya tetap harus sesuai dengan ROLE. kalau kita set role tersebut bisa buka akses berarti memang bisa lihat".
--
-- Mengapa saklar baru (bukan modul/sub-menu): ADMIN, ADMIN_UMUM, DOCTOR sudah lolos pemeriksaan modul/sub-menu untuk
-- /laporan/nilai-persediaan (ADMIN sudah mencentang sub-menu "Nilai persediaan"; DOCTOR/ADMIN_UMUM bawaannya semua modul).
-- Hanya daftar peran di kode aplikasi yang menutupnya. Membuang daftar itu = HPP terbuka ke puluhan akun saat deploy.
--
-- Isi (hanya data katalog + SATU fungsi baca; tidak ada tabel/kolom/kebijakan yang diubah, tidak ada baris kebijakan peran yang ditulis):
--   * Izin khusus Akses Grup 'laporan.lihat_nilai_persediaan' (bawaan MATI untuk semua peran selain OWNER dan FINANCE).
--   * public.hpp_nilai_persediaan_allowed(): OWNER dan FINANCE selalu true (perilaku lama); peran lain true HANYA bila kebijakan tindakan
--     tersimpan peran itu memuat izinnya. Tanpa kebijakan tersimpan = false. Galat apa pun = false. Mengembalikan boolean, tidak menulis.
--   Yang DIPERTAHANKAN tertutup (fungsi database lama tidak disentuh): report_compound_ingredients (HPP & Margin Racikan),
--   read_opname_price_report / read_opname_price_recap (Hasil Stok Opname) tetap OWNER/FINANCE.
--
-- Dampak saat dipasang: NOL untuk semua peran (tidak ada kebijakan yang memuat izin baru; ADMIN sudah punya kebijakan tindakan tersimpan
-- yang tidak memuatnya). Owner menyalakannya per peran di Pengaturan > Akses Grup.
--
-- Batal (satu transaksi, setelah memastikan tidak ada kebijakan yang menyebutnya):
--   drop function public.hpp_nilai_persediaan_allowed();
--   delete from role_settings_private.action_modules where id = 'laporan.lihat_nilai_persediaan';
--   delete from role_settings_private.action_catalog where id = 'laporan.lihat_nilai_persediaan';
set local lock_timeout = '5s';

-- ───────────── 0. Pagar prasyarat (gagal tertutup) ─────────────
do $guard$
begin
  if to_regclass('role_settings_private.action_catalog') is null or to_regclass('role_settings_private.action_modules') is null
     or to_regclass('role_settings_private.action_policies') is null or to_regclass('public.profiles') is null
     or to_regprocedure('admin_online_private.guard_all()') is null then
    raise exception 'HPP_IZIN_PRECONDITION: prasyarat Akses Grup tidak lengkap; periksa urutan migrasi';
  end if;
end $guard$;

-- ───────────── 1. Izin Akses Grup (izin khusus, bawaan MATI) ─────────────
insert into role_settings_private.action_catalog(id, label, "group", enforced) values
  ('laporan.lihat_nilai_persediaan',
   'Laporan Nilai Persediaan FIFO (nilai HPP stok) — Owner dan Finance selalu boleh; centang untuk peran lain. Peran itu juga harus punya menu Laporan > Nilai persediaan. HPP & Margin Racikan dan Hasil Stok Opname tetap hanya Owner/Finance',
   'Laporan', true)
on conflict (id) do nothing;
insert into role_settings_private.action_modules(id, module_id) values ('laporan.lihat_nilai_persediaan', 'laporan')
on conflict (id) do nothing;

-- ───────────── 2. Pemeriksa (baca saja) ─────────────
create or replace function public.hpp_nilai_persediaan_allowed() returns boolean
language plpgsql stable security definer set search_path = '' as $f$
declare v_role public.user_role; v_allowed text[];
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated' then return false; end if;
  select role into v_role from public.profiles where id = auth.uid() and is_active;
  if v_role is null then return false; end if;
  -- Perilaku lama, tidak bergantung pada tabel kebijakan (galat/penguncian kebijakan tidak bisa menolak mereka).
  if v_role in ('OWNER', 'FINANCE') then return true; end if;
  begin
    if not exists (select 1 from role_settings_private.action_catalog where id = 'laporan.lihat_nilai_persediaan' and enforced) then return false; end if;
    select a.allowed into v_allowed from role_settings_private.action_policies a where a.role = v_role;
    -- Tanpa kebijakan tersimpan: bawaan TIDAK (nilai HPP; Owner mencentang izinnya per peran).
    if not found then return false; end if;
    return coalesce('laporan.lihat_nilai_persediaan' = any (v_allowed), false);
  exception when others then return false;
  end;
end $f$;
comment on function public.hpp_nilai_persediaan_allowed() is 'Boleh melihat laporan Nilai Persediaan FIFO? OWNER/FINANCE selalu; peran lain hanya bila izin laporan.lihat_nilai_persediaan dicentang Owner di Akses Grup. Hanya baca.';
revoke all on function public.hpp_nilai_persediaan_allowed() from public, anon, service_role;
grant execute on function public.hpp_nilai_persediaan_allowed() to authenticated;

-- ───────────── 3. Pemeriksaan pemasangan ─────────────
do $check$
begin
  if not exists (select 1 from role_settings_private.action_catalog where id = 'laporan.lihat_nilai_persediaan' and enforced)
     or not exists (select 1 from role_settings_private.action_modules where id = 'laporan.lihat_nilai_persediaan' and module_id = 'laporan') then
    raise exception 'HPP_IZIN_CHECK: katalog aksi belum lengkap'; end if;
  if has_function_privilege('anon', 'public.hpp_nilai_persediaan_allowed()', 'execute') then
    raise exception 'HPP_IZIN_CHECK: anon dapat memanggil pemeriksa'; end if;
  -- INERT: tidak boleh ada peran selain OWNER/FINANCE yang sudah memuat izin baru ini.
  if exists (select 1 from role_settings_private.action_policies where 'laporan.lihat_nilai_persediaan' = any (allowed)) then
    raise exception 'HPP_IZIN_CHECK: ada kebijakan peran yang sudah memuat izin baru (harus kosong saat dipasang)'; end if;
end $check$;

-- Pagar Admin Online (#549): fungsi SECURITY DEFINER baru diberi penjaga deny_admin_online(). Idempotent.
select admin_online_private.guard_all();
