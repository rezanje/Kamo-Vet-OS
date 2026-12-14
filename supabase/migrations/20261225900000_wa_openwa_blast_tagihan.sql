-- WA otomatis pindah ke OpenWA + blast pengingat tagihan (29 Nov 2026).
--
-- Keputusan Reza (Nje): pengirim WA KAMO pindah dari Fonnte ke OpenWA (self-host di VPS, mesin whatsapp-web.js); Fonnte tetap
-- cadangan. Pemilihan pengirim lewat env (WA_PROVIDER, OPENWA_URL, OPENWA_API_KEY, ...), bukan lewat database.
--
-- Migrasi ini HANYA menyiapkan tempat; semuanya MATI dan KOSONG sampai Nje mengisinya:
--  * whatsapp_message_log: kolom `provider` (openwa/fonnte) + pemicu baru 'billing_reminder'.
--  * wa_billing_settings (satu baris): saklar (bawaan MATI), template pesan, aturan (umur tagihan minimal, ulang tiap N hari,
--    maksimal N kali per tagihan, hari kirim, nominal minimal, sumber tagihan). Semua aturan & template NULL = belum diisi;
--    pengiriman menolak berjalan selama ada yang kosong.
--  * wa_billing_accounts: rekening tujuan bayar per cabang (bank, nomor, atas nama, catatan). Kosong.
--  * wa_billing_reminder_items: tagihan mana saja yang disebut di tiap pesan (dasar hitung "ulang tiap N hari" & "maksimal N kali").
-- Hak: baca OWNER/ADMIN/ADMIN_UMUM/FINANCE; ubah OWNER/ADMIN/ADMIN_UMUM/FINANCE. Pengiriman terjadwal memakai service role.
-- Log aktivitas: hanya metadata (tanpa nomor rekening, template, nomor HP).

alter table public.whatsapp_message_log add column if not exists provider varchar(16)
 check (provider is null or provider in ('openwa','fonnte'));
alter table public.whatsapp_message_log drop constraint if exists whatsapp_message_log_trigger_key_check;
alter table public.whatsapp_message_log add constraint whatsapp_message_log_trigger_key_check check (trigger_key in (
  'post_grooming', 'post_treatment', 'vaccination_due', 'vaccination_overdue',
  'lapsed', 'owner_birthday', 'pet_birthday', 'receipt', 'billing_reminder'
));

create table if not exists public.wa_billing_settings (
  id boolean primary key default true check (id),
  is_enabled boolean not null default false,
  template text check (template is null or length(template) between 10 and 2000),
  min_days_overdue integer check (min_days_overdue is null or min_days_overdue between 0 and 3650),
  repeat_every_days integer check (repeat_every_days is null or repeat_every_days between 1 and 365),
  max_reminders integer check (max_reminders is null or max_reminders between 1 and 100),
  send_weekdays smallint[] check (send_weekdays is null or (cardinality(send_weekdays) between 1 and 7 and send_weekdays <@ array[1,2,3,4,5,6,7]::smallint[])),
  min_amount numeric(14,2) check (min_amount is null or min_amount >= 0),
  include_clinic boolean not null default true,
  include_inpatient boolean not null default true,
  include_reseller boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);
insert into public.wa_billing_settings(id) values (true) on conflict (id) do nothing;

create table if not exists public.wa_billing_accounts (
  branch_id uuid primary key references public.branches(id) on delete cascade,
  bank varchar(60) not null check (length(btrim(bank)) between 2 and 60),
  account_no varchar(40) not null check (account_no ~ '^[0-9 .-]{5,40}$'),
  account_name varchar(120) not null check (length(btrim(account_name)) between 2 and 120),
  note varchar(300),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);

create table if not exists public.wa_billing_reminder_items (
  id uuid primary key default gen_random_uuid(),
  log_id uuid not null references public.whatsapp_message_log(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete set null,
  branch_id uuid references public.branches(id) on delete set null,
  source varchar(16) not null check (source in ('klinik','ranap','reseller')),
  ref_id uuid not null,
  ref_no varchar(60),
  sisa numeric(14,2) not null check (sisa > 0),
  reminded_on date not null,
  created_at timestamptz not null default now(),
  unique (log_id, source, ref_id)
);
create index if not exists wa_billing_reminder_items_ref_idx on public.wa_billing_reminder_items(source, ref_id, reminded_on desc);

alter table public.wa_billing_settings enable row level security;
alter table public.wa_billing_accounts enable row level security;
alter table public.wa_billing_reminder_items enable row level security;

do $$declare t text;begin
 foreach t in array array['wa_billing_settings','wa_billing_accounts','wa_billing_reminder_items'] loop
  execute format('drop policy if exists %I on public.%I', t||'_read', t);
  execute format('drop policy if exists %I on public.%I', t||'_write', t);
  execute format($p$create policy %I on public.%I for select to authenticated using (exists (select 1 from public.profiles p
    where p.id = auth.uid() and p.is_active and p.role in ('OWNER','ADMIN','ADMIN_UMUM','FINANCE')))$p$, t||'_read', t);
  execute format($p$create policy %I on public.%I for all to authenticated using (exists (select 1 from public.profiles p
    where p.id = auth.uid() and p.is_active and p.role in ('OWNER','ADMIN','ADMIN_UMUM','FINANCE')))
    with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active and p.role in ('OWNER','ADMIN','ADMIN_UMUM','FINANCE')))$p$, t||'_write', t);
 end loop;
end$$;
-- Riwayat WA: Admin Umum & Finance ikut membaca/menulis (halaman blast tagihan dan WA Engine memang terbuka untuk mereka).
drop policy if exists wa_log_read on public.whatsapp_message_log;
drop policy if exists wa_log_write on public.whatsapp_message_log;
create policy wa_log_read on public.whatsapp_message_log for select to authenticated
  using (exists (select 1 from public.profiles where id = auth.uid() and is_active and role in ('OWNER','ADMIN','ADMIN_UMUM','FINANCE')));
create policy wa_log_write on public.whatsapp_message_log for all to authenticated
  using (exists (select 1 from public.profiles where id = auth.uid() and is_active and role in ('OWNER','ADMIN','ADMIN_UMUM','FINANCE')))
  with check (exists (select 1 from public.profiles where id = auth.uid() and is_active and role in ('OWNER','ADMIN','ADMIN_UMUM','FINANCE')));
grant select, insert, update, delete on public.wa_billing_settings, public.wa_billing_accounts, public.wa_billing_reminder_items to authenticated;

insert into public.activity_log_sources
 (entity,module_id,scope_kind,identity_keys,branch_columns,scope_parents,parent_entity,parent_key,metadata_only)
values
 ('wa_billing_settings','pengaturan','all',array['id'],'{}','[]',null,null,true),
 ('wa_billing_accounts','pengaturan','refs',array['branch_id'],array['branch_id'],'[]',null,null,true),
 ('wa_billing_reminder_items','pengaturan','refs',array['id'],array['branch_id'],'[]',null,null,true)
on conflict do nothing;

do $$declare t text;begin
 foreach t in array array['wa_billing_settings','wa_billing_accounts','wa_billing_reminder_items'] loop
  execute format('drop trigger if exists a01_activity_change on public.%I', t);
  execute format('drop trigger if exists a01_activity_delete on public.%I', t);
  execute format('create trigger a01_activity_change after insert or update on public.%I for each row execute function public.capture_activity_log()',t);
  execute format('create trigger a01_activity_delete before delete on public.%I for each row execute function public.capture_activity_log()',t);
 end loop;
end$$;
