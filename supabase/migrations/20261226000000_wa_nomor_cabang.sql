-- Nomor WA pengirim per cabang lewat OpenWA (Reza, 14 Des 2026).
-- Tujuan: 20-an cabang punya nomor WhatsApp masing-masing; uji satu cabang dulu, layar sambung (barcode) sudah siap untuk semua.
--
-- Satu baris = satu nomor pengirim. branch_id NULL = nomor PUSAT, dipakai cabang yang belum punya nomor sendiri
-- (atau nomornya sedang tidak tersambung). Satu baris per cabang dan satu baris pusat (indeks unik di bawah).
-- session_id = id sesi OpenWA (bukan rahasia; kunci API tetap di env Vercel). phone/status = salinan terakhir dari OpenWA.
-- Bawaan: tabel KOSONG. Tidak ada cabang yang tersambung sampai admin memindai barcode dari Pengaturan → WA Engine → Nomor WA.

create table if not exists public.wa_senders (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid references public.branches(id) on delete cascade,
  session_id varchar(64) check (session_id is null or length(btrim(session_id)) between 1 and 64),
  session_name varchar(50) check (session_name is null or session_name ~ '^[a-zA-Z0-9-]{3,50}$'),
  phone varchar(20) check (phone is null or phone ~ '^[0-9]{6,20}$'),
  status varchar(24) not null default 'belum' check (length(status) between 1 and 24),
  is_active boolean not null default true,
  last_error varchar(300),
  checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
create unique index if not exists wa_senders_scope_uidx on public.wa_senders ((coalesce(branch_id::text, 'pusat')));
create unique index if not exists wa_senders_session_uidx on public.wa_senders (session_id) where session_id is not null;

-- Riwayat: sesi OpenWA yang benar-benar mengirim (nomor cabang / pusat), untuk melacak keluhan pelanggan.
alter table public.whatsapp_message_log add column if not exists sender_session_id varchar(64);

alter table public.wa_senders enable row level security;
drop policy if exists wa_senders_read on public.wa_senders;
drop policy if exists wa_senders_write on public.wa_senders;
-- Baca: semua pengguna aktif. Kasir/dokter mengirim struk & WA duka dari cabangnya, jadi pemilihan nomor pengirim harus bisa
-- membaca baris ini. Isinya hanya id sesi + nomor klinik (bukan rahasia).
create policy wa_senders_read on public.wa_senders for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active));
-- Ubah: hanya Owner/Admin/Admin Umum (sama dengan pengaturan WA Engine).
create policy wa_senders_write on public.wa_senders for all to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active and p.role in ('OWNER','ADMIN','ADMIN_UMUM')))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active and p.role in ('OWNER','ADMIN','ADMIN_UMUM')));
grant select, insert, update, delete on public.wa_senders to authenticated;

insert into public.activity_log_sources
 (entity,module_id,scope_kind,identity_keys,branch_columns,scope_parents,parent_entity,parent_key,metadata_only)
values
 ('wa_senders','pengaturan','all',array['id'],'{}','[]',null,null,true)
on conflict do nothing;

drop trigger if exists a01_activity_change on public.wa_senders;
drop trigger if exists a01_activity_delete on public.wa_senders;
create trigger a01_activity_change after insert or update on public.wa_senders for each row execute function public.capture_activity_log();
create trigger a01_activity_delete before delete on public.wa_senders for each row execute function public.capture_activity_log();
