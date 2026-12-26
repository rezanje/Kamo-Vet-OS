-- Payroll ala GajiHub (permintaan Reza, 25 Des 2026). Arsip: docs/2026-12-25-payroll-gajihub.md.
--
-- Seluruhnya TAMBAHAN: tidak ada tabel/kolom lama yang diubah artinya, tidak ada baris yang diisi.
-- Selama payroll_config kosong, hitungan slip bulanan persis seperti sebelumnya.
-- Buku induk gaji bulanan tetap `payrolls` (jurnal, kasbon, reimburse, pagar komisi grosir).
-- Akses mengikuti 20261027030000: OWNER mengelola, FINANCE membaca, peran lain tidak melihat.

-- ── 1. Definisi slip gaji = template slip yang sudah ada (H02) ──
alter table public.payslip_templates
  add column if not exists periode_tipe text not null default 'tetap' check (periode_tipe in ('tetap', 'tidak_tetap')),
  add column if not exists jangka text not null default '1_bulanan' check (jangka in ('1_bulanan', '2_mingguan', '1_mingguan', 'per_hari')),
  add column if not exists tanggal_mulai smallint not null default 1 check (tanggal_mulai between 1 and 28),
  add column if not exists cutoff_hari smallint check (cutoff_hari between 1 and 31),
  add column if not exists isi_otomatis text check (isi_otomatis in ('thr', 'tunjangan_cuti')),
  add column if not exists is_active boolean not null default true;
alter table public.payslip_templates
  add constraint payslip_templates_isi_otomatis_tidak_tetap check (isi_otomatis is null or periode_tipe = 'tidak_tetap');
comment on column public.payslip_templates.tanggal_mulai is
  'Periode bulan X: 1 = tanggal 1 s/d akhir bulan; n>1 = tanggal n bulan sebelumnya s/d n-1 bulan X.';

-- Slip tetap karyawan tidak boleh menunjuk slip tidak tetap (THR/bonus dibuat per periode lewat payroll_runs).
create or replace function public.guard_slip_tetap_karyawan() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'employee_payslip_templates' then
    if exists (select 1 from public.payslip_templates t where t.id = new.template_id and t.periode_tipe <> 'tetap') then
      raise exception 'PAYROLL_SLIP_TIDAK_TETAP: slip tidak tetap tidak bisa dipasang sebagai slip bulanan karyawan';
    end if;
  elsif new.periode_tipe <> 'tetap'
    and exists (select 1 from public.employee_payslip_templates e where e.template_id = new.id) then
    raise exception 'PAYROLL_SLIP_DIPAKAI: slip masih dipakai karyawan sebagai slip bulanan';
  end if;
  return new;
end $$;
revoke all on function public.guard_slip_tetap_karyawan() from public, anon, authenticated, service_role;
create trigger payroll_slip_tetap_guard before insert or update on public.employee_payslip_templates
  for each row execute function public.guard_slip_tetap_karyawan();
create trigger payroll_slip_tetap_guard before update on public.payslip_templates
  for each row execute function public.guard_slip_tetap_karyawan();

-- ── 2. Komponen gaji: tipe hitung + kena pajak ──
alter table public.salary_components
  add column if not exists tipe_komponen text not null default 'tetap'
    check (tipe_komponen in ('tetap', 'manual', 'output_tetap', 'output_berjenjang', 'output', 'kehadiran')),
  add column if not exists kena_pajak boolean,
  add column if not exists aturan jsonb not null default '{}'::jsonb check (jsonb_typeof(aturan) = 'object');
alter table public.salary_components
  add constraint salary_components_tipe_dasar check (tipe_komponen = 'tetap' or calculation_basis = 'fixed');
comment on column public.salary_components.kena_pajak is
  'Null = bawaan: tunjangan menambah bruto PPh, potongan tidak mengurangi bruto.';

-- ── 3. Pengaturan (satu baris per tab) + riwayat ──
create table public.payroll_config (
  kunci text primary key check (kunci in ('thr', 'tunjangan_cuti', 'lembur', 'prorata', 'pajak', 'bpjs', 'pembulatan', 'pesangon')),
  nilai jsonb not null check (jsonb_typeof(nilai) = 'object'),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
create table public.payroll_config_history (
  id uuid primary key default gen_random_uuid(),
  kunci text not null,
  nilai_lama jsonb,
  nilai_baru jsonb,
  changed_by uuid default auth.uid(),
  changed_at timestamptz not null default now()
);
create index payroll_config_history_kunci_idx on public.payroll_config_history(kunci, changed_at desc);
create or replace function public.record_payroll_config_history() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.nilai is not distinct from old.nilai then return new; end if;
  insert into public.payroll_config_history(kunci, nilai_lama, nilai_baru)
  values (coalesce(new.kunci, old.kunci), case when tg_op <> 'INSERT' then old.nilai end, case when tg_op <> 'DELETE' then new.nilai end);
  return coalesce(new, old);
end $$;
revoke all on function public.record_payroll_config_history() from public, anon, authenticated, service_role;
create trigger payroll_config_history after insert or update or delete on public.payroll_config
  for each row execute function public.record_payroll_config_history();

-- ── 4. Data payroll per karyawan (rekening, PTKP, BPJS, tanggal berhenti) ──
create table public.employee_payroll_profiles (
  employee_id uuid primary key references public.employees(id) on delete cascade,
  bank_nama varchar(60),
  bank_rekening varchar(40),
  bank_atas_nama varchar(100),
  ptkp text check (ptkp in ('TK/0', 'TK/1', 'TK/2', 'TK/3', 'K/0', 'K/1', 'K/2', 'K/3')),
  wp_luar_negeri boolean not null default false,
  ikut_kesehatan boolean not null default true,
  ikut_ketenagakerjaan boolean not null default true,
  ikut_pensiun boolean not null default true,
  -- Pengali BPJS per karyawan: provinsi UMP dan basis lainnya (id di payroll_config bpjs). Null = bawaan perusahaan.
  bpjs_ump_provinsi varchar(60),
  bpjs_basis_lain varchar(60),
  tgl_berhenti date,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
-- Kenaikan gaji di tengah periode: gaji lama berlaku s/d sehari sebelum `berlaku`.
create table public.payroll_salary_changes (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  berlaku date not null,
  gaji_lama numeric(15,2) not null check (gaji_lama >= 0),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (employee_id, berlaku)
);

-- ── 5. Isian per slip bulanan (bertahan saat Generate/Hitung ulang) ──
create table public.payroll_overrides (
  id uuid primary key default gen_random_uuid(),
  periode varchar(7) not null check (periode ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  employee_id uuid not null references public.employees(id) on delete cascade,
  kunci text not null check (length(kunci) between 1 and 80),
  pengali numeric(14,4) check (pengali >= 0),
  nominal numeric(15,2) check (nominal >= 0),
  catatan text check (length(catatan) <= 300),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  unique (periode, employee_id, kunci),
  check (pengali is not null or nominal is not null or catatan is not null)
);
create table public.payroll_manual_lines (
  id uuid primary key default gen_random_uuid(),
  periode varchar(7) not null check (periode ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  employee_id uuid not null references public.employees(id) on delete cascade,
  tipe text not null check (tipe in ('tunjangan', 'potongan')),
  nama varchar(80) not null check (length(btrim(nama)) > 0),
  nominal numeric(15,2) not null check (nominal > 0),
  kena_pajak boolean not null default false,
  catatan text check (length(catatan) <= 300),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index payroll_manual_lines_periode_idx on public.payroll_manual_lines(periode, employee_id);

alter table public.payrolls
  add column if not exists pph21 numeric(15,2) not null default 0,
  add column if not exists bpjs_karyawan numeric(15,2) not null default 0,
  add column if not exists bpjs_kes_perusahaan numeric(15,2) not null default 0,
  add column if not exists bpjs_tk_perusahaan numeric(15,2) not null default 0,
  -- Pecah slip: bagian yang dibayar tunai; sisanya ditransfer. Tidak mengubah total.
  add column if not exists dibayar_tunai numeric(15,2) not null default 0 check (dibayar_tunai >= 0),
  add column if not exists rincian_hitung jsonb not null default '{}'::jsonb check (jsonb_typeof(rincian_hitung) = 'object');

-- Slip yang sudah disahkan terkunci: isiannya tidak boleh berubah lagi.
create or replace function public.guard_isian_slip_final() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  if exists (select 1 from public.payrolls p where p.periode = r.periode and p.employee_id = r.employee_id and p.status = 'final')
    or (tg_op = 'UPDATE' and exists (select 1 from public.payrolls p where p.periode = old.periode and p.employee_id = old.employee_id and p.status = 'final')) then
    raise exception 'PAYROLL_FINAL: slip periode ini sudah dibayar dan terkunci';
  end if;
  return r;
end $$;
revoke all on function public.guard_isian_slip_final() from public, anon, authenticated, service_role;
create trigger payroll_final_guard before insert or update or delete on public.payroll_overrides
  for each row execute function public.guard_isian_slip_final();
create trigger payroll_final_guard before insert or update or delete on public.payroll_manual_lines
  for each row execute function public.guard_isian_slip_final();

-- ── 6. Slip tidak tetap (THR, bonus, tunjangan cuti) ──
create table public.payroll_runs (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references public.payslip_templates(id) on delete restrict,
  nama varchar(80) not null,
  awal date not null,
  akhir date not null check (akhir >= awal),
  periode varchar(7) not null check (periode ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  status text not null default 'draft' check (status in ('draft', 'final')),
  disahkan_at timestamptz,
  disahkan_by uuid,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (template_id, awal, akhir)
);
create index payroll_runs_periode_idx on public.payroll_runs(periode);
create table public.payroll_run_slips (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.payroll_runs(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete restrict,
  baris jsonb not null default '[]'::jsonb check (jsonb_typeof(baris) = 'array'),
  bruto_pajak numeric(15,2) not null default 0,
  total numeric(15,2) not null default 0 check (total >= 0),
  dibayar_tunai numeric(15,2) not null default 0 check (dibayar_tunai >= 0),
  catatan text check (length(catatan) <= 300),
  created_at timestamptz not null default now(),
  unique (run_id, employee_id)
);
create index payroll_run_slips_employee_idx on public.payroll_run_slips(employee_id);
create or replace function public.guard_payroll_run_final() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'payroll_runs' then
    if old.status = 'final' then raise exception 'PAYROLL_FINAL: slip ini sudah dibayar dan terkunci'; end if;
  else
    -- FOR SHARE: pengesahan (UPDATE induk) dan perubahan isi tidak bisa saling menyalip.
    if (select r.status from public.payroll_runs r
        where r.id = case when tg_op = 'DELETE' then old.run_id else new.run_id end for share) = 'final' then
      raise exception 'PAYROLL_FINAL: slip ini sudah dibayar dan terkunci';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
revoke all on function public.guard_payroll_run_final() from public, anon, authenticated, service_role;
create trigger payroll_run_final_guard before update or delete on public.payroll_runs
  for each row execute function public.guard_payroll_run_final();
create trigger payroll_run_final_guard before insert or update or delete on public.payroll_run_slips
  for each row execute function public.guard_payroll_run_final();

-- ── 7. Lampiran slip (bucket privat, maks. 10 MB) ──
create table public.payroll_attachments (
  id uuid primary key default gen_random_uuid(),
  payroll_id uuid references public.payrolls(id) on delete cascade,
  run_slip_id uuid references public.payroll_run_slips(id) on delete cascade,
  path text not null unique,
  nama varchar(160) not null,
  ukuran integer not null check (ukuran between 1 and 10485760),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  check (num_nonnulls(payroll_id, run_slip_id) = 1)
);
create index payroll_attachments_payroll_idx on public.payroll_attachments(payroll_id);
create index payroll_attachments_run_slip_idx on public.payroll_attachments(run_slip_id);
insert into storage.buckets(id, name, public) select 'payroll-lampiran', 'payroll-lampiran', false
on conflict (id) do update set public = false;
do $bucket$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'buckets' and column_name = 'file_size_limit') then
    execute 'update storage.buckets set file_size_limit = 10485760 where id = ''payroll-lampiran''';
  end if;
end $bucket$;
create policy payroll_lampiran_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'payroll-lampiran' and (select private.is_hris_owner()));
create policy payroll_lampiran_select on storage.objects for select to authenticated
  using (bucket_id = 'payroll-lampiran' and (select private.can_read_hris_money()));
create policy payroll_lampiran_delete on storage.objects for delete to authenticated
  using (bucket_id = 'payroll-lampiran' and (select private.is_hris_owner()));

-- ── 8. Akses ──
do $$
declare t text;
begin
  foreach t in array array['payroll_config', 'employee_payroll_profiles', 'payroll_salary_changes', 'payroll_overrides',
    'payroll_manual_lines', 'payroll_runs', 'payroll_run_slips', 'payroll_attachments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for all to authenticated using ((select private.is_hris_owner())) with check ((select private.is_hris_owner()))', t || '_owner_all', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select private.can_read_hris_money()))', t || '_select_finance', t);
  end loop;
end $$;
alter table public.payroll_config_history enable row level security;
revoke all on public.payroll_config_history from anon, authenticated;
grant select on public.payroll_config_history to authenticated;
create policy payroll_config_history_select on public.payroll_config_history
  for select to authenticated using ((select private.can_read_hris_money()));

-- Log Aktivitas: jejak siapa/kapan saja (tanpa nominal), hanya terbaca OWNER. Pengaturan punya riwayat sendiri di atas.
insert into public.activity_log_sources(entity, module_id, scope_kind, parent_entity, parent_key, identity_keys, scope_parents, metadata_only, reader_roles) values
  ('employee_payroll_profiles', 'hris', 'refs', 'employees', 'employee_id', array['employee_id'], '[{"key": "employee_id", "entity": "employees"}]', true, array['OWNER']),
  ('payroll_salary_changes', 'hris', 'refs', 'employees', 'employee_id', array['id'], '[{"key": "employee_id", "entity": "employees"}]', true, array['OWNER']),
  ('payroll_overrides', 'hris', 'refs', 'employees', 'employee_id', array['id'], '[{"key": "employee_id", "entity": "employees"}]', true, array['OWNER']),
  ('payroll_manual_lines', 'hris', 'refs', 'employees', 'employee_id', array['id'], '[{"key": "employee_id", "entity": "employees"}]', true, array['OWNER']),
  ('payroll_run_slips', 'hris', 'refs', 'employees', 'employee_id', array['id'], '[{"key": "employee_id", "entity": "employees"}]', true, array['OWNER']);
insert into public.activity_log_sources(entity, module_id, label_key, scope_kind, metadata_only, reader_roles) values
  ('payroll_runs', 'hris', 'nama', 'global', true, array['OWNER']),
  ('payroll_attachments', 'hris', 'nama', 'global', true, array['OWNER']);
do $jejak$
declare t text;
begin
  foreach t in array array['employee_payroll_profiles', 'payroll_salary_changes', 'payroll_overrides', 'payroll_manual_lines', 'payroll_runs', 'payroll_run_slips', 'payroll_attachments'] loop
    execute format('create trigger a01_activity_change after insert or update on public.%I for each row execute function public.capture_activity_log()', t);
    execute format('create trigger a01_activity_delete before delete on public.%I for each row execute function public.capture_activity_log()', t);
  end loop;
  -- Pagar Admin Online, sama dengan tabel lain.
  foreach t in array array['payroll_config', 'payroll_config_history', 'employee_payroll_profiles', 'payroll_salary_changes', 'payroll_overrides', 'payroll_manual_lines', 'payroll_runs', 'payroll_run_slips', 'payroll_attachments'] loop
    execute format('create trigger zz_admin_online_write_fence before insert or update or delete or truncate on public.%I for each statement execute function admin_online_private.write_fence()', t);
    execute format('create policy admin_online_fence_r on public.%I as restrictive for select to authenticated using (not (select admin_online_private.is_admin_online()))', t);
  end loop;
end $jejak$;
