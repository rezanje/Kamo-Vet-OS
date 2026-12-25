-- WA Engine: pagar keselamatan sebelum ada pesan keluar (audit 16 Des 2026, celah tinggi; keputusan Reza 17 Des).
-- DB SAJA, BELUM DIPASANG. Tidak mengirim apa pun, tidak mengubah baris yang ada.
--
--  1. Hak struk kasir: kebijakan wa_log_write hanya mengizinkan OWNER/ADMIN/ADMIN_UMUM/FINANCE, jadi kasir (STAFF) dan dokter
--     (DOCTOR) ditolak saat mencatat struk/WA duka dan pengiriman batal. Perbaikan TANPA melebarkan hak: kebijakan INSERT
--     terpisah, hanya baris struk ('receipt') / WA duka ('rip_condolence'), status 'queued', cabang sendiri, dibuat oleh dirinya;
--     perubahan status memakai fungsi wa_log_tandai (satu arah queued -> sent/failed, baris sendiri). Selain itu tetap ditolak.
--  2. STOP / berhenti: tabel wa_stop_nomor (per nomor, permanen) + fungsi wa_cek_kirim yang dibaca SEMUA jalur kirim
--     (pengingat, tagihan, struk, WA duka). Membaca juga followup_izin (STOP Pipeline) dan izin_wajib untuk pengingat.
--  3. WA duka rawat inap: saklar wa_engine_settings.rip_enabled (bawaan MATI), jenis log 'rip_condolence', kunci anti-ganda rip:<id>.

do $pre$
declare v_def text;
begin
  if to_regclass('public.whatsapp_message_log') is null or to_regclass('public.wa_engine_settings') is null
     or to_regclass('public.followup_izin') is null or to_regclass('public.followup_setting') is null
     or to_regprocedure('public.user_can_access_branch(uuid)') is null
     or to_regprocedure('clinic_private.fu_set_izin(uuid,text,text,text)') is null
     or to_regprocedure('admin_online_private.deny_admin_online()') is null then
    raise exception 'WA_PRECONDITION: tabel/fungsi dasar WA atau Pipeline belum ada' using errcode = 'P0001';
  end if;
  select pg_get_constraintdef(c.oid) into v_def from pg_constraint c
   where c.conrelid = 'public.whatsapp_message_log'::regclass and c.conname = 'whatsapp_message_log_trigger_key_check';
  if v_def is null or v_def !~ 'billing_reminder' or v_def ~ 'rip_condolence' or v_def !~ 'receipt' or v_def !~ 'pet_birthday' then
    raise exception 'WA_PRECONDITION: batasan trigger_key tidak seperti yang diharapkan: %', coalesce(v_def, '(tidak ada)') using errcode = 'P0001';
  end if;
end $pre$;

-- ───────────── 1. kolom + saklar + jenis log ─────────────
alter table public.whatsapp_message_log add column if not exists dibuat_oleh uuid default auth.uid();
alter table public.wa_engine_settings add column if not exists rip_enabled boolean not null default false;
comment on column public.wa_engine_settings.rip_enabled is 'Saklar WA duka rawat inap. Bawaan MATI; tanpa saklar ini tidak ada WA duka yang dikirim.';

alter table public.whatsapp_message_log drop constraint if exists whatsapp_message_log_trigger_key_check;
alter table public.whatsapp_message_log add constraint whatsapp_message_log_trigger_key_check check (trigger_key in (
  'post_grooming', 'post_treatment', 'vaccination_due', 'vaccination_overdue',
  'lapsed', 'owner_birthday', 'pet_birthday', 'receipt', 'billing_reminder', 'rip_condolence'
));

-- ───────────── 2. STOP per nomor ─────────────
create table public.wa_stop_nomor (
  nomor text primary key check (nomor ~ '^628[0-9]{7,12}$'),
  customer_id uuid,
  sumber text not null check (length(btrim(sumber)) between 2 and 80),
  catatan text check (catatan is null or length(catatan) <= 300),
  oleh uuid default auth.uid(),
  waktu timestamptz not null default now()
);
comment on table public.wa_stop_nomor is 'Nomor yang minta berhenti (STOP). Permanen: tidak bisa diubah/dihapus. Dibaca semua jalur kirim lewat wa_cek_kirim.';

create function public.wa_stop_tetap() returns trigger language plpgsql set search_path = '' as $fn$
begin
  raise exception 'WA_STOP_PERMANEN: daftar STOP tidak bisa diubah atau dihapus.' using errcode = 'P0001';
end $fn$;
create trigger wa_stop_nomor_tetap before update or delete on public.wa_stop_nomor for each row execute function public.wa_stop_tetap();
create trigger wa_stop_nomor_tr before truncate on public.wa_stop_nomor for each statement execute function public.wa_stop_tetap();

alter table public.wa_stop_nomor enable row level security;
revoke all on table public.wa_stop_nomor from public, anon, authenticated;
grant select on table public.wa_stop_nomor to authenticated;
create policy wa_stop_nomor_read on public.wa_stop_nomor for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active and p.role in ('OWNER','ADMIN','ADMIN_UMUM','FINANCE')));
create policy admin_online_fence_r on public.wa_stop_nomor as restrictive for select to authenticated using (not (select admin_online_private.is_admin_online()));
create trigger zz_admin_online_write_fence before insert or update or delete or truncate on public.wa_stop_nomor for each statement execute function admin_online_private.write_fence();

insert into public.activity_log_sources (entity,module_id,scope_kind,identity_keys,branch_columns,scope_parents,parent_entity,parent_key,metadata_only)
values ('wa_stop_nomor','pengaturan','all',array['nomor'],'{}','[]',null,null,true) on conflict do nothing;
create trigger a01_activity_change after insert on public.wa_stop_nomor for each row execute function public.capture_activity_log();

-- 08xx / +62xx / 62xx -> 62xx; null bila bukan nomor HP Indonesia (sama dengan nomorWa di src/lib/wa-provider.ts).
create function public.wa_nomor_norm(p text) returns text language sql immutable set search_path = '' as $$
  select case when d ~ '^628[0-9]{7,12}$' then d end
    from (select regexp_replace(regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g'), '^0', '62') d) x $$;

-- Pemanggil sah: pengguna aktif, atau jalur server (service_role / tanpa jwt dan bukan klien authenticated/anon).
create function public.wa_pemanggil_sah() returns boolean language sql stable security definer set search_path = '' as $$
  select case when auth.uid() is null then coalesce(current_setting('role', true), '') not in ('authenticated', 'anon')
         else exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active) end $$;

-- ───────────── 3. gerbang kirim: dibaca SEMUA jalur sebelum mencatat/mengirim ─────────────
create function public.wa_cek_kirim(p_customer uuid, p_phone text, p_jalur text) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v_no text; v_izin_wajib boolean; v_izin text;
begin
  perform admin_online_private.deny_admin_online();
  if not public.wa_pemanggil_sah() then raise exception 'ACCESS_DENIED' using errcode = '42501'; end if;
  if p_jalur is null or p_jalur not in ('retensi', 'tagihan', 'struk', 'duka') then raise exception 'WA_JALUR: jalur tidak dikenal' using errcode = 'P0001'; end if;
  v_no := public.wa_nomor_norm(p_phone);
  if v_no is null then return jsonb_build_object('boleh', false, 'kode', 'NOMOR_TIDAK_VALID'); end if;
  if exists (select 1 from public.wa_stop_nomor s where s.nomor = v_no) then return jsonb_build_object('boleh', false, 'kode', 'STOP_NOMOR'); end if;
  if p_customer is not null and exists (select 1 from public.followup_izin z where z.customer_id = p_customer and z.status = 'stop') then
    return jsonb_build_object('boleh', false, 'kode', 'STOP_PELANGGAN'); end if;
  if exists (select 1 from public.followup_izin z join public.customers c on c.id = z.customer_id
              where z.status = 'stop' and public.wa_nomor_norm(c.phone) = v_no) then
    return jsonb_build_object('boleh', false, 'kode', 'STOP_PELANGGAN'); end if;
  if p_jalur = 'retensi' then
    select s.izin_wajib into v_izin_wajib from public.followup_setting s order by s.id limit 1;
    if coalesce(v_izin_wajib, false) then
      select z.status into v_izin from public.followup_izin z where z.customer_id = p_customer;
      if v_izin is distinct from 'izin' then return jsonb_build_object('boleh', false, 'kode', 'BELUM_IZIN'); end if;
    end if;
  end if;
  return jsonb_build_object('boleh', true, 'kode', 'OK');
end $fn$;

-- Catat STOP (balasan pelanggan di HP pengirim). Siapa pun yang memegang HP cabang boleh mencatat (STAFF ikut), tidak bisa dibatalkan.
create function public.wa_catat_stop(p_phone text, p_customer uuid, p_sumber text, p_catatan text) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare v_no text; v_n integer := 0; c record; v_baru boolean;
begin
  perform admin_online_private.deny_admin_online();
  if auth.uid() is null or not exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active and p.role in ('OWNER','ADMIN','ADMIN_UMUM','FINANCE','STAFF')) then
    raise exception 'ACCESS_DENIED' using errcode = '42501'; end if;
  v_no := public.wa_nomor_norm(p_phone);
  if v_no is null then raise exception 'WA_NOMOR: nomor HP tidak valid' using errcode = 'P0001'; end if;
  insert into public.wa_stop_nomor(nomor, customer_id, sumber, catatan, oleh)
    values (v_no, p_customer, coalesce(nullif(btrim(p_sumber), ''), 'manual'), nullif(btrim(coalesce(p_catatan, '')), ''), auth.uid()) on conflict (nomor) do nothing;
  get diagnostics v_n = row_count; v_baru := v_n > 0; v_n := 0;
  -- pelanggan yang memakai nomor ini ikut berstatus STOP di Pipeline (menutup kasus terbuka)
  for c in select cu.id from public.customers cu where public.wa_nomor_norm(cu.phone) = v_no or cu.id = p_customer limit 20 loop
    perform clinic_private.fu_set_izin(c.id, 'stop', 'wa_stop', p_catatan); v_n := v_n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'baru', v_baru, 'pelanggan', v_n);
end $fn$;

-- ───────────── 4. hak struk kasir / WA duka dokter: hanya MENCATAT baris sendiri ─────────────
create policy wa_log_insert_kasir on public.whatsapp_message_log for insert to authenticated
  with check (
    exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active and p.role in ('STAFF', 'DOCTOR'))
    and trigger_key in ('receipt', 'rip_condolence') and status = 'queued'
    and branch_id is not null and public.user_can_access_branch(branch_id)
    and dibuat_oleh = auth.uid() and sent_at is null and error is null and provider_message_id is null and provider is null and sender_session_id is null);

-- insert ... returning (cara klien menyimpan baris) butuh hak BACA atas baris itu: kasir/dokter hanya membaca baris struk/duka buatannya sendiri.
create policy wa_log_read_kasir on public.whatsapp_message_log for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active and p.role in ('STAFF', 'DOCTOR'))
    and trigger_key in ('receipt', 'rip_condolence') and dibuat_oleh = auth.uid() and branch_id is not null and public.user_can_access_branch(branch_id));

-- Satu arah: queued -> sent/failed pada baris struk/duka milik sendiri (atau jalur server). Tidak bisa mengubah isi/nomor/cabang.
create function public.wa_log_tandai(p_log uuid, p_status text, p_error text, p_provider text, p_message_id text, p_session text) returns void language plpgsql volatile security definer set search_path = '' as $fn$
declare r public.whatsapp_message_log%rowtype;
begin
  perform admin_online_private.deny_admin_online();
  if not public.wa_pemanggil_sah() then raise exception 'ACCESS_DENIED' using errcode = '42501'; end if;
  if p_status not in ('sent', 'failed') then raise exception 'WA_LOG_STATUS: status harus sent atau failed' using errcode = 'P0001'; end if;
  if p_provider is not null and p_provider not in ('openwa', 'fonnte') then raise exception 'WA_LOG_STATUS: pengirim tidak dikenal' using errcode = 'P0001'; end if;
  select * into r from public.whatsapp_message_log where id = p_log for update;
  if not found or r.trigger_key not in ('receipt', 'rip_condolence') then raise exception 'WA_LOG_TIDAK_ADA: baris riwayat tidak ditemukan' using errcode = 'P0001'; end if;
  if auth.uid() is not null and (r.dibuat_oleh is distinct from auth.uid() or r.branch_id is null or not public.user_can_access_branch(r.branch_id)) then
    raise exception 'ACCESS_DENIED' using errcode = '42501'; end if;
  if r.status <> 'queued' then raise exception 'WA_LOG_SUDAH_FINAL: status riwayat sudah % dan tidak bisa diubah', r.status using errcode = 'P0001'; end if;
  update public.whatsapp_message_log set status = p_status, sent_at = case when p_status = 'sent' then now() end,
    error = case when p_status = 'failed' then left(coalesce(nullif(btrim(p_error), ''), 'Gagal kirim'), 500) end,
    provider = p_provider, provider_message_id = left(p_message_id, 120), sender_session_id = left(p_session, 64) where id = p_log;
end $fn$;

revoke all on function public.wa_nomor_norm(text), public.wa_pemanggil_sah(), public.wa_cek_kirim(uuid, text, text), public.wa_catat_stop(text, uuid, text, text),
  public.wa_log_tandai(uuid, text, text, text, text, text), public.wa_stop_tetap() from public, anon;
grant execute on function public.wa_nomor_norm(text) to authenticated, service_role;
grant execute on function public.wa_cek_kirim(uuid, text, text), public.wa_catat_stop(text, uuid, text, text), public.wa_log_tandai(uuid, text, text, text, text, text) to authenticated, service_role;
revoke all on function public.wa_pemanggil_sah(), public.wa_stop_tetap() from authenticated, service_role;
