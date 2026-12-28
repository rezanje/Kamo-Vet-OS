-- FINANCE bisa melihat dan MEMBAYAR gaji. Menghitung, mengoreksi, dan mengatur gaji tetap OWNER. Arsip: docs/2026-12-25-payroll-gajihub.md.
--
-- Hak tulis tabel payroll tidak dilebarkan sama sekali: FINANCE hanya bisa mengunci slip lewat dua fungsi di bawah,
-- yang tidak menerima angka baru. Hak baca FINANCE (private.can_read_hris_money) sudah ada sejak 20261027030000.
set local lock_timeout = '3s';

-- 1. Slip bulanan: penjaga peran saja yang berubah, isi fungsi lain persis 20261228210000.
do $patch$
declare v text := pg_get_functiondef('public.bayar_slip_gaji(text,text,date,text,jsonb,jsonb,uuid[],jsonb)'::regprocedure);
  v_lama constant text := 'if not (select private.is_hris_owner()) then raise exception ''PAYROLL_AKSES: hanya pemilik usaha yang bisa membayar gaji''';
begin
  if (length(v) - length(replace(v, v_lama, ''))) <> length(v_lama) then raise exception 'FINANCE_PAYROLL_ANCHOR: penjaga bayar_slip_gaji tidak ditemukan'; end if;
  execute replace(v, v_lama, 'if (select private.can_read_hris_money()) is not true then raise exception ''PAYROLL_AKSES: hanya Owner dan Finance yang bisa membayar gaji''');
end $patch$;

-- 2. Slip tidak tetap (THR/bonus): dikunci hanya kalau jurnal pembayarannya sudah tercatat dengan nilai yang sama.
create or replace function public.kunci_slip_khusus(p_run uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_status text; v_total numeric; v_debit numeric; v_kredit numeric; v_n integer;
begin
  if (select private.can_read_hris_money()) is not true then raise exception 'PAYROLL_AKSES: hanya Owner dan Finance yang bisa membayar gaji' using errcode = '42501'; end if;
  select r.status into v_status from public.payroll_runs r where r.id = p_run for update;
  if not found then raise exception 'PAYROLL_DATA: slip tidak ditemukan'; end if;
  if v_status = 'final' then raise exception 'PAYROLL_FINAL: slip ini sudah dibayar'; end if;
  perform 1 from public.payroll_run_slips s where s.run_id = p_run order by s.id for update;
  select coalesce(sum(s.total), 0) into v_total from public.payroll_run_slips s where s.run_id = p_run;
  select count(distinct e.id), coalesce(sum(l.debit), 0), coalesce(sum(l.credit), 0) into v_n, v_debit, v_kredit
    from public.journal_entries e join public.journal_lines l on l.entry_id = e.id where e.source = 'payroll' and e.source_ref = 'run:' || p_run;
  if v_n <> 1 or v_total <= 0 or v_debit <> v_total or v_kredit <> v_total then
    raise exception 'PAYROLL_JURNAL: jurnal pembayaran belum cocok dengan isi slip. Muat ulang lalu periksa lagi';
  end if;
  update public.payroll_runs r set status = 'final', disahkan_at = now(), disahkan_by = auth.uid() where r.id = p_run;
end $$;
revoke all on function public.kunci_slip_khusus(uuid) from public, anon, authenticated, service_role;
grant execute on function public.kunci_slip_khusus(uuid) to authenticated;

-- 3. Menu HRIS untuk FINANCE, dibatasi ke Slip Gaji. Penjaga Akses Grup dimatikan hanya di dalam transaksi ini (pola 20261130100100).
--    Peran tanpa baris = memakai bawaan, jadi bawaannya ikut ditulis supaya menu lamanya tidak hilang.
alter table public.role_modules disable trigger role_settings_atomic_guard;
insert into public.role_modules (role, module_id)
  select 'FINANCE', m from unnest(array['dashboard', 'buku-besar', 'kas-bank', 'aset-tetap', 'pajak', 'laporan']) m
  where not exists (select 1 from public.role_modules where role = 'FINANCE');
do $menu$
begin
  -- Kalau Owner sudah pernah mengatur HRIS untuk FINANCE, pilihannya dihormati.
  if not exists (select 1 from public.role_modules where role = 'FINANCE' and module_id = 'hris') then
    insert into public.role_modules (role, module_id) values ('FINANCE', 'hris');
    alter table role_settings_private.submenu_policies disable trigger submenu_policy_guard;
    insert into role_settings_private.submenu_policies (role, module_id, allowed) values ('FINANCE', 'hris', array['hris.penggajian'])
      on conflict (role, module_id) do update set allowed = excluded.allowed;
    alter table role_settings_private.submenu_policies enable trigger submenu_policy_guard;
  end if;
end $menu$;
alter table public.role_modules enable trigger role_settings_atomic_guard;

do $check$
begin
  if exists (select 1 from pg_trigger where tgname in ('role_settings_atomic_guard', 'submenu_policy_guard') and tgenabled <> 'O') then
    raise exception 'FINANCE_PAYROLL_CHECK: penjaga Akses Grup tidak menyala';
  end if;
end $check$;
