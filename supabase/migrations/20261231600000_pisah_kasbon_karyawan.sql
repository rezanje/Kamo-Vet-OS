-- Kasbon karyawan dipisah dari selisih closing.
--
--  182001  jadi "Kasbon Selisih Closing": kode tetap, semua jalur otomatis lama tetap ke sini
--          (selisih tutup shift, kurang setoran, beban selisih stok). Nama hanya diganti bila masih nama bawaan.
--  182011  "Kasbon Karyawan": kasbon yang disetujui di HRIS > Pengajuan.
--  182003  Pinjaman Karyawan tidak disentuh.
--
-- cash_advances.akun_piutang mencatat akun yang didebit saat utang lahir, supaya cicilan gaji mengurangi akun yang sama.
-- Kosong = 182001 (semua baris lama dan utang selisih). Tidak ada jurnal atau kasbon lama yang diubah.
-- Pasang SEBELUM aplikasinya: aplikasi lama tetap benar dengan migrasi ini (kasbon baru kosong = 182001).

do $$
declare v_induk uuid;
begin
  select id into v_induk from public.coa_accounts where code = '182000' and is_header;
  if v_induk is null or not exists (select 1 from public.coa_accounts where code = '182001' and is_active and not is_header) then
    raise exception 'PISAH_KASBON: akun 182000 / 182001 tidak sesuai bagan akun';
  end if;
  -- Pengguna bisa saja sudah membuatnya sendiri dengan kode lain; jangan sampai kembar.
  if exists (select 1 from public.coa_accounts where code not in ('182001', '182011') and name ~* '^\s*(kasbon|cashbon)\s+karyawan\s*$') then
    raise exception 'PISAH_KASBON: akun Kasbon Karyawan sudah ada dengan kode lain; periksa dulu';
  end if;

  update public.coa_accounts set name = 'Kasbon Selisih Closing' where code = '182001' and name ~* '^\s*(kasbon|cashbon)\s+karyawan\s*$';
  insert into public.coa_accounts(code, name, type, normal_balance, parent_id, is_header, is_active)
    values ('182011', 'Kasbon Karyawan', 'ASET', 'D', v_induk, false, true) on conflict (code) do nothing;

  -- 182011 yang sudah dibuat manual hanya dipakai bila memang akun kasbon.
  if not exists (select 1 from public.coa_accounts where code = '182011' and type = 'ASET' and normal_balance = 'D' and is_active and not is_header and name ~* 'kasbon|cashbon') then
    raise exception 'PISAH_KASBON: kode 182011 sudah dipakai untuk akun lain; periksa dulu';
  end if;
end $$;

alter table public.cash_advances add column if not exists akun_piutang varchar(6)
  constraint cash_advances_akun_piutang_check check (akun_piutang in ('182001', '182011'));
comment on column public.cash_advances.akun_piutang is
  'Akun piutang yang didebit saat utang ini lahir; cicilan gaji mengkredit akun yang sama. Kosong = 182001 Kasbon Selisih Closing.';

-- HARUS sama dengan KODE_SISTEM di src/lib/coa-sistem.ts (dikunci tes impor-akun).
create or replace function public.coa_import_system_codes() returns text[]
language sql immutable set search_path = '' as $$
  select array['110003','120002','182004','150001','130009','182001','182011','170001','160001','200008','200015','311001','311003','314001','312005',
    '410001','420001','510001','520002','510002','810001','810003','810004','600001','710001','720002','740001','740003','740007','740020',
    '760003','740010','750004','820004','760002','720010','740018']::text[]
$$;
revoke all on function public.coa_import_system_codes() from public, anon, authenticated, service_role;
