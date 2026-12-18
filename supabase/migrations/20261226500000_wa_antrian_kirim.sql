-- Antrian Kirim WA (Andri 18 Des 2026, ACC Reza 17 Des): TIDAK ADA WhatsApp keluar tanpa klik manusia.
-- DB SAJA, BELUM DIPASANG. Tidak mengirim apa pun. Bertumpu pada PR-1 (20261226400000_wa_gerbang_kirim: wa_cek_kirim, STOP).
--
-- Alur: cron/engine hanya MENYIAPKAN baris `draf` (wa_antrian_siapkan, jalur server) -> admin menekan Kirim (satu baris, atau beberapa
-- yang dicentang dengan dialog konfirmasi) = wa_antrian_tekan / wa_antrian_tekan_banyak -> baris `menunggu` dengan jadwal
-- (jeda acak antar pesan per NOMOR, kuota harian per nomor, jam kirim) -> pengirim di VPS memanggil wa_antrian_ambil satu pesan
-- per giliran (service_role saja), mengirim lewat OpenWA, lalu wa_antrian_selesai. Menekan SELALU butuh pengguna (auth.uid() terisi):
-- cron/service_role tidak bisa menekan.
--
-- Semua angka dibaca dari wa_antrian_setting / wa_senders.kuota_harian (bukan angka mati di kode):
--   kuota harian per nomor  bawaan 30, boleh diubah per nomor, batas keras 1..100
--   jeda antar pesan         acak jeda_min..jeda_maks menit, bawaan 4..7; tidak pernah di bawah 4 menit dan rata-rata (min+maks)/2 >= 5
--   jam kirim (WIB)          bawaan 09:00-19:00
--   hentikan semua           saklar darurat; pengirim berhenti mengambil pesan
-- Perubahan angka diaudit (siapa, kapan, nilai lama, nilai baru) di wa_antrian_riwayat_setting; hanya OWNER/ADMIN yang mengubah.
-- Pesan yang melewati kuota hari ini TETAP `menunggu` dan dijadwalkan untuk hari kirim berikutnya.

do $pre$
begin
  if to_regclass('public.wa_senders') is null or to_regclass('public.whatsapp_message_log') is null or to_regclass('public.wa_stop_nomor') is null
     or to_regprocedure('public.wa_cek_kirim(uuid,text,text)') is null or to_regprocedure('public.user_can_access_branch(uuid)') is null
     or to_regprocedure('admin_online_private.deny_admin_online()') is null or to_regclass('public.wa_billing_reminder_items') is null then
    raise exception 'WA_PRECONDITION: PR-1 (wa_gerbang_kirim) dan tabel dasar WA harus ada dulu' using errcode = 'P0001';
  end if;
  if to_regclass('public.wa_outbox') is not null or to_regclass('public.wa_antrian_setting') is not null then
    raise exception 'WA_PRECONDITION: objek Antrian Kirim sudah ada' using errcode = 'P0001';
  end if;
end $pre$;

-- ───────────── 1. pengaturan (satu baris) + kolom pengirim + riwayat perubahan ─────────────
create table public.wa_antrian_setting (
  id boolean primary key default true check (id),
  hentikan_semua boolean not null default false,
  hentikan_oleh uuid, hentikan_pada timestamptz, hentikan_alasan text check (hentikan_alasan is null or length(hentikan_alasan) <= 300),
  kuota_harian_bawaan integer not null default 30 check (kuota_harian_bawaan between 1 and 100),
  jeda_min_menit integer not null default 4 check (jeda_min_menit >= 4),
  jeda_maks_menit integer not null default 7 check (jeda_maks_menit <= 60),
  jam_mulai smallint not null default 9 check (jam_mulai between 0 and 23),
  jam_selesai smallint not null default 19 check (jam_selesai between 1 and 24),
  diubah_oleh uuid, diubah_pada timestamptz not null default now(),
  constraint wa_antrian_jeda_urut check (jeda_maks_menit >= jeda_min_menit),
  constraint wa_antrian_jeda_rata2 check (jeda_min_menit + jeda_maks_menit >= 10),
  constraint wa_antrian_jam_urut check (jam_mulai < jam_selesai)
);
insert into public.wa_antrian_setting(id) values (true);
comment on table public.wa_antrian_setting is 'Angka pembatas Antrian Kirim WA. Diubah hanya lewat wa_antrian_atur / wa_antrian_hentikan / wa_antrian_lanjutkan; setiap perubahan masuk wa_antrian_riwayat_setting.';

alter table public.wa_senders add column kuota_harian integer check (kuota_harian is null or kuota_harian between 1 and 100);
alter table public.wa_senders add column boleh_kirim_lagi_pada timestamptz;
alter table public.wa_senders add column terakhir_lapor_at timestamptz;
comment on column public.wa_senders.kuota_harian is 'Maks pesan per hari untuk nomor ini; kosong = wa_antrian_setting.kuota_harian_bawaan. 1..100.';
comment on column public.wa_senders.boleh_kirim_lagi_pada is 'Diisi pengirim VPS saat mengambil pesan: sebelum waktu ini nomor ini tidak boleh mengirim lagi (jeda acak).';
comment on column public.wa_senders.terakhir_lapor_at is 'Terakhir pengirim VPS melaporkan status nomor ini (denyut). Basi > 10 menit = tidak ada pengirim yang hidup.';

create table public.wa_antrian_riwayat_setting (
  id bigint generated always as identity primary key,
  objek text not null check (objek in ('setting', 'pengirim')),
  sender_id uuid, kolom text not null, nilai_lama text, nilai_baru text,
  oleh uuid default auth.uid(), waktu timestamptz not null default now()
);
comment on table public.wa_antrian_riwayat_setting is 'Jejak perubahan angka pembatas WA (siapa, kapan, lama, baru). Tidak bisa diubah/dihapus. oleh kosong = jalur database/server.';

create function public.wa_antrian_tetap() returns trigger language plpgsql set search_path = '' as $fn$
begin
  raise exception 'WA_ANTRIAN_TETAP: % tidak bisa diubah atau dihapus.', tg_table_name using errcode = 'P0001';
end $fn$;
create trigger wa_antrian_riwayat_tetap before update or delete on public.wa_antrian_riwayat_setting for each row execute function public.wa_antrian_tetap();
create trigger wa_antrian_riwayat_tr before truncate on public.wa_antrian_riwayat_setting for each statement execute function public.wa_antrian_tetap();

-- audit perubahan setting (apa pun jalurnya)
create function public.wa_antrian_audit_setting() returns trigger language plpgsql security definer set search_path = '' as $fn$
declare k text; o jsonb := to_jsonb(old); n jsonb := to_jsonb(new);
begin
  for k in select key from jsonb_each(n) where key not in ('diubah_oleh', 'diubah_pada') loop
    if o->k is distinct from n->k then
      insert into public.wa_antrian_riwayat_setting(objek, kolom, nilai_lama, nilai_baru, oleh) values ('setting', k, o->>k, n->>k, auth.uid());
    end if;
  end loop;
  return new;
end $fn$;
create trigger wa_antrian_setting_audit after update on public.wa_antrian_setting for each row execute function public.wa_antrian_audit_setting();

-- kolom milik server di wa_senders: klien tidak boleh menulis jeda/denyut; kuota hanya OWNER/ADMIN; kuota diaudit
create function public.wa_senders_jaga() returns trigger language plpgsql set search_path = '' as $fn$
begin
  if tg_op = 'INSERT' then
    if current_user in ('authenticated', 'anon') and (new.boleh_kirim_lagi_pada is not null or new.terakhir_lapor_at is not null or new.kuota_harian is not null) then
      raise exception 'WA_KOLOM_SERVER: jeda, denyut, dan kuota nomor tidak diisi dari layar ini.' using errcode = 'P0001'; end if;
    return new;
  end if;
  if current_user in ('authenticated', 'anon') then
    if new.boleh_kirim_lagi_pada is distinct from old.boleh_kirim_lagi_pada or new.terakhir_lapor_at is distinct from old.terakhir_lapor_at then
      raise exception 'WA_KOLOM_SERVER: jeda kirim dan denyut nomor hanya diisi pengirim di server.' using errcode = 'P0001'; end if;
    if new.kuota_harian is distinct from old.kuota_harian and not exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active and p.role in ('OWNER', 'ADMIN')) then
      raise exception 'WA_KUOTA_PERAN: kuota harian nomor hanya diubah Owner atau Admin.' using errcode = 'P0001'; end if;
  end if;
  return new;
end $fn$;
create trigger a00_wa_senders_jaga before insert or update on public.wa_senders for each row execute function public.wa_senders_jaga();

create function public.wa_senders_audit_kuota() returns trigger language plpgsql security definer set search_path = '' as $fn$
begin
  if new.kuota_harian is distinct from old.kuota_harian then
    insert into public.wa_antrian_riwayat_setting(objek, sender_id, kolom, nilai_lama, nilai_baru, oleh) values ('pengirim', new.id, 'kuota_harian', old.kuota_harian::text, new.kuota_harian::text, auth.uid());
  end if;
  return new;
end $fn$;
create trigger a02_wa_senders_audit_kuota after update on public.wa_senders for each row execute function public.wa_senders_audit_kuota();

-- ───────────── 2. antrian ─────────────
create table public.wa_outbox (
  id uuid primary key default gen_random_uuid(),
  jalur text not null check (jalur in ('retensi', 'tagihan', 'struk', 'duka')),
  trigger_key varchar(32) not null check (trigger_key in ('post_grooming', 'post_treatment', 'vaccination_due', 'vaccination_overdue', 'lapsed', 'owner_birthday', 'pet_birthday', 'receipt', 'billing_reminder', 'rip_condolence')),
  customer_id uuid references public.customers(id) on delete set null,
  pet_id uuid references public.pets(id) on delete set null,
  branch_id uuid references public.branches(id) on delete set null,
  phone text not null check (phone ~ '^628[0-9]{7,12}$'),
  message text not null check (length(message) between 1 and 4000),
  idempotency_key varchar(180) not null unique,
  tagihan jsonb check (tagihan is null or jsonb_typeof(tagihan) = 'array'),
  status text not null default 'draf' check (status in ('draf', 'menunggu', 'mengirim', 'dikirim', 'gagal', 'dibatalkan')),
  berlaku_sampai date not null,
  dibuat_pada timestamptz not null default now(), dibuat_oleh uuid default auth.uid(),
  ditekan_oleh uuid, ditekan_pada timestamptz,
  sender_id uuid references public.wa_senders(id) on delete set null, sender_session_id varchar(64),
  dijadwalkan_pada timestamptz,
  mulai_kirim_pada timestamptz, selesai_pada timestamptz,
  provider_message_id varchar(120), error text check (error is null or length(error) <= 500),
  hasil_tidak_pasti boolean not null default false,
  dibatalkan_oleh uuid, dibatalkan_pada timestamptz, alasan_batal text check (alasan_batal is null or length(alasan_batal) <= 300),
  log_id uuid references public.whatsapp_message_log(id) on delete set null,
  percobaan integer not null default 0,
  constraint wa_outbox_ditekan check (status in ('draf', 'dibatalkan') or (ditekan_oleh is not null and ditekan_pada is not null and dijadwalkan_pada is not null)),
  constraint wa_outbox_batal check ((status = 'dibatalkan') = (dibatalkan_pada is not null)),
  constraint wa_outbox_selesai check ((status in ('dikirim', 'gagal')) = (selesai_pada is not null) or status = 'dibatalkan'),
  constraint wa_outbox_mulai check (status not in ('mengirim', 'dikirim') or mulai_kirim_pada is not null)
);
create index wa_outbox_status_idx on public.wa_outbox(status, dijadwalkan_pada);
create index wa_outbox_sender_idx on public.wa_outbox(sender_id, dijadwalkan_pada) where status in ('menunggu', 'mengirim', 'dikirim');
create index wa_outbox_cabang_idx on public.wa_outbox(branch_id, status);
comment on table public.wa_outbox is 'Antrian Kirim WA. Ditulis hanya lewat fungsi wa_antrian_*; draf dibuat cron/engine, hanya klik manusia yang membuatnya menunggu; hanya pengirim VPS (service_role) yang mengambil.';

-- kunci kolom + transisi sah (berlaku untuk semua penulis); tidak bisa dihapus
create function public.wa_outbox_jaga() returns trigger language plpgsql set search_path = '' as $fn$
begin
  if tg_op = 'DELETE' then raise exception 'WA_ANTRIAN_TETAP: antrian tidak bisa dihapus; batalkan saja.' using errcode = 'P0001'; end if;
  -- aksi kunci asing (pelanggan/hewan/cabang/nomor/riwayat dihapus -> kolom jadi kosong) berjalan di kedalaman pemicu > 1: biarkan lewat
  if pg_trigger_depth() > 1 then return new; end if;
  if new.id is distinct from old.id or new.jalur is distinct from old.jalur or new.trigger_key is distinct from old.trigger_key
     or new.customer_id is distinct from old.customer_id or new.pet_id is distinct from old.pet_id or new.branch_id is distinct from old.branch_id
     or new.phone is distinct from old.phone or new.message is distinct from old.message or new.idempotency_key is distinct from old.idempotency_key
     or new.tagihan is distinct from old.tagihan or new.dibuat_pada is distinct from old.dibuat_pada or new.dibuat_oleh is distinct from old.dibuat_oleh
     or new.berlaku_sampai is distinct from old.berlaku_sampai then
    raise exception 'WA_ANTRIAN_ISI: isi, nomor, dan kunci pesan tidak bisa diubah setelah disiapkan.' using errcode = 'P0001';
  end if;
  if new.status is distinct from old.status and not (
       (old.status = 'draf' and new.status in ('menunggu', 'dibatalkan'))
    or (old.status = 'menunggu' and new.status in ('mengirim', 'dibatalkan'))
    or (old.status = 'mengirim' and new.status in ('dikirim', 'gagal'))) then
    raise exception 'WA_ANTRIAN_STATUS: perpindahan status % -> % tidak diizinkan.', old.status, new.status using errcode = 'P0001';
  end if;
  if new.status = old.status and old.status in ('dikirim', 'gagal', 'dibatalkan') then
    raise exception 'WA_ANTRIAN_STATUS: status % sudah final.', old.status using errcode = 'P0001';
  end if;
  return new;
end $fn$;
create trigger a00_wa_outbox_jaga before update or delete on public.wa_outbox for each row execute function public.wa_outbox_jaga();
create trigger a00_wa_outbox_tr before truncate on public.wa_outbox for each statement execute function public.wa_antrian_tetap();

-- ───────────── 3. hak tabel ─────────────
create function public.wa_antrian_boleh_kelola(p_branch uuid, p_jalur text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active and (
       p.role in ('OWNER', 'ADMIN_UMUM')
    or (p.role = 'ADMIN' and (p_branch is null or public.user_can_access_branch(p_branch)))
    or (p.role = 'FINANCE' and p_jalur = 'tagihan'))) $$;
create function public.wa_antrian_peran_baca() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active and p.role in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE')) $$;

alter table public.wa_antrian_setting enable row level security;
alter table public.wa_antrian_riwayat_setting enable row level security;
alter table public.wa_outbox enable row level security;
revoke all on table public.wa_antrian_setting, public.wa_antrian_riwayat_setting, public.wa_outbox from public, anon, authenticated;
revoke all on sequence public.wa_antrian_riwayat_setting_id_seq from public, anon, authenticated;
grant select on table public.wa_antrian_setting, public.wa_antrian_riwayat_setting, public.wa_outbox to authenticated;
create policy wa_antrian_setting_read on public.wa_antrian_setting for select to authenticated using (public.wa_antrian_peran_baca());
create policy wa_antrian_riwayat_read on public.wa_antrian_riwayat_setting for select to authenticated using (public.wa_antrian_peran_baca());
create policy wa_outbox_read on public.wa_outbox for select to authenticated using (public.wa_antrian_boleh_kelola(branch_id, jalur));
do $f$ declare t text; begin
  foreach t in array array['wa_antrian_setting', 'wa_antrian_riwayat_setting', 'wa_outbox'] loop
    execute format('create policy admin_online_fence_r on public.%I as restrictive for select to authenticated using (not (select admin_online_private.is_admin_online()))', t);
    execute format('create trigger zz_admin_online_write_fence before insert or update or delete or truncate on public.%I for each statement execute function admin_online_private.write_fence()', t);
  end loop;
end $f$;
insert into public.activity_log_sources (entity,module_id,scope_kind,identity_keys,branch_columns,scope_parents,parent_entity,parent_key,metadata_only) values
 ('wa_antrian_setting','pengaturan','all',array['id'],'{}','[]',null,null,true),
 ('wa_outbox','pengaturan','refs',array['id'],array['branch_id'],'[]',null,null,true) on conflict do nothing;
create trigger a01_activity_change after insert or update on public.wa_antrian_setting for each row execute function public.capture_activity_log();
create trigger a01_activity_change after insert or update on public.wa_outbox for each row execute function public.capture_activity_log();

-- ───────────── 4. pembantu internal (tanpa hak panggil) ─────────────
create function clinic_private.wa_acak_jeda() returns interval language sql volatile security definer set search_path = '' as $$
  select make_interval(secs => 60 * (s.jeda_min_menit + random() * (s.jeda_maks_menit - s.jeda_min_menit))) from public.wa_antrian_setting s $$;

create function clinic_private.wa_kuota(p_sender uuid) returns integer language sql stable security definer set search_path = '' as $$
  select coalesce((select w.kuota_harian from public.wa_senders w where w.id = p_sender), s.kuota_harian_bawaan) from public.wa_antrian_setting s $$;

-- nomor pengirim untuk satu cabang: nomor cabang (aktif + tersambung) lalu pusat; tidak ada = null
create function clinic_private.wa_pilih_pengirim(p_branch uuid) returns uuid language sql stable security definer set search_path = '' as $$
  select w.id from public.wa_senders w where w.is_active and w.session_id is not null and w.status = 'ready' and (w.branch_id = p_branch or w.branch_id is null)
   order by (w.branch_id is null), w.id limit 1 $$;

-- jadwal berikut untuk satu nomor: setelah pesan terjadwal terakhir + jeda acak, di dalam jam kirim, tidak melewati kuota hari itu
create function clinic_private.wa_jadwal_berikut(p_sender uuid) returns timestamptz language plpgsql volatile security definer set search_path = '' as $fn$
declare s public.wa_antrian_setting%rowtype; w public.wa_senders%rowtype; v_t timestamptz; v_last timestamptz; v_d date; v_open timestamptz; v_close timestamptz; v_cap integer; v_n integer; v_i integer := 0;
begin
  select * into s from public.wa_antrian_setting; select * into w from public.wa_senders where id = p_sender;
  v_cap := coalesce(w.kuota_harian, s.kuota_harian_bawaan);
  select max(o.dijadwalkan_pada) into v_last from public.wa_outbox o where o.sender_id = p_sender and o.status in ('menunggu', 'mengirim');
  v_t := greatest(now(), coalesce(w.boleh_kirim_lagi_pada, now()), coalesce(v_last + clinic_private.wa_acak_jeda(), now()));
  loop
    v_i := v_i + 1; if v_i > 60 then raise exception 'WA_JADWAL: tidak ada slot kirim dalam 60 hari ke depan; periksa pengaturan jam/kuota.' using errcode = 'P0001'; end if;
    v_d := (v_t at time zone 'Asia/Jakarta')::date;
    v_open := (v_d + make_interval(hours => s.jam_mulai)) at time zone 'Asia/Jakarta';
    v_close := (v_d + make_interval(hours => s.jam_selesai)) at time zone 'Asia/Jakarta';
    if v_t < v_open then v_t := v_open; end if;
    if v_t >= v_close then v_t := ((v_d + 1) + make_interval(hours => s.jam_mulai)) at time zone 'Asia/Jakarta'; continue; end if;
    select count(*) into v_n from public.wa_outbox o where o.sender_id = p_sender and o.status in ('menunggu', 'mengirim', 'dikirim')
       and (o.dijadwalkan_pada at time zone 'Asia/Jakarta')::date = v_d;
    if v_n >= v_cap then v_t := ((v_d + 1) + make_interval(hours => s.jam_mulai)) at time zone 'Asia/Jakarta'; continue; end if;
    exit;
  end loop;
  return v_t;
end $fn$;

create function clinic_private.wa_server_saja() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform admin_online_private.deny_admin_online();
  if auth.uid() is not null or coalesce(current_setting('role', true), '') in ('authenticated', 'anon') then
    raise exception 'ACCESS_DENIED: hanya jalur server pengirim.' using errcode = '42501'; end if;
end $fn$;

-- ───────────── 5. menyiapkan draf (cron / engine) ─────────────
create function public.wa_antrian_siapkan(p_items jsonb) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare it jsonb; v_no text; v_jalur text; v_branch uuid; v_cust uuid; v_g jsonb; v_dibuat int := 0; v_dup int := 0; v_tahan int := 0; v_exp int; v_n int;
begin
  perform admin_online_private.deny_admin_online();
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'WA_ITEM: daftar pesan harus berupa array' using errcode = 'P0001'; end if;
  if jsonb_array_length(p_items) > 500 then raise exception 'WA_ITEM: maksimal 500 pesan per panggilan' using errcode = 'P0001'; end if;
  if auth.uid() is null then
    if coalesce(current_setting('role', true), '') in ('authenticated', 'anon') then raise exception 'ACCESS_DENIED' using errcode = '42501'; end if;
  elsif not exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active and p.role in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE')) then
    raise exception 'ACCESS_DENIED' using errcode = '42501';
  end if;
  update public.wa_outbox set status = 'dibatalkan', dibatalkan_pada = now(), alasan_batal = 'kedaluwarsa'
   where status = 'draf' and berlaku_sampai < (now() at time zone 'Asia/Jakarta')::date;
  get diagnostics v_exp = row_count;
  for it in select * from jsonb_array_elements(p_items) loop
    v_jalur := it->>'jalur'; v_branch := nullif(it->>'branch_id', '')::uuid; v_cust := nullif(it->>'customer_id', '')::uuid;
    if auth.uid() is not null and not public.wa_antrian_boleh_kelola(v_branch, v_jalur) then raise exception 'ACCESS_DENIED' using errcode = '42501'; end if;
    v_no := public.wa_nomor_norm(it->>'phone');
    if v_no is null then v_tahan := v_tahan + 1; continue; end if;
    v_g := public.wa_cek_kirim(v_cust, v_no, v_jalur);
    if (v_g->>'boleh')::boolean is not true then v_tahan := v_tahan + 1; continue; end if;
    insert into public.wa_outbox(jalur, trigger_key, customer_id, pet_id, branch_id, phone, message, idempotency_key, tagihan, berlaku_sampai)
      values (v_jalur, it->>'trigger_key', v_cust, nullif(it->>'pet_id', '')::uuid, v_branch, v_no, it->>'message', it->>'idempotency_key', it->'tagihan',
              coalesce(nullif(it->>'berlaku_sampai', '')::date, (now() at time zone 'Asia/Jakarta')::date + 2))
      on conflict (idempotency_key) do nothing;
    get diagnostics v_n = row_count;
    if v_n > 0 then v_dibuat := v_dibuat + 1; else v_dup := v_dup + 1; end if;
  end loop;
  return jsonb_build_object('dibuat', v_dibuat, 'duplikat', v_dup, 'ditahan', v_tahan, 'kedaluwarsa', v_exp);
end $fn$;

-- ───────────── 6. klik manusia: Kirim (satu atau beberapa baris) ─────────────
-- Inti: memproses baris draf berurutan (dibuat_pada, id). Hasil per baris; satu baris gagal tidak menggagalkan yang lain.
create function clinic_private.wa_tekan_inti(p_ids uuid[]) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare o public.wa_outbox%rowtype; v_hasil jsonb := '[]'::jsonb; v_s uuid; v_t timestamptz; v_g jsonb; v_row jsonb;
begin
  if (select hentikan_semua from public.wa_antrian_setting) then
    raise exception 'WA_DIHENTIKAN: pengiriman WA sedang dihentikan oleh admin. Lanjutkan dulu di Antrian Kirim.' using errcode = 'P0001'; end if;
  for o in select * from public.wa_outbox where id = any(p_ids) order by dibuat_pada, id for update loop
    v_row := jsonb_build_object('id', o.id);
    if not public.wa_antrian_boleh_kelola(o.branch_id, o.jalur) then v_hasil := v_hasil || (v_row || '{"ok":false,"kode":"AKSES"}'::jsonb); continue; end if;
    if o.status <> 'draf' then v_hasil := v_hasil || (v_row || jsonb_build_object('ok', false, 'kode', 'STATUS', 'status', o.status)); continue; end if;
    if o.berlaku_sampai < (now() at time zone 'Asia/Jakarta')::date then
      update public.wa_outbox set status = 'dibatalkan', dibatalkan_pada = now(), alasan_batal = 'kedaluwarsa' where id = o.id;
      v_hasil := v_hasil || (v_row || '{"ok":false,"kode":"KEDALUWARSA"}'::jsonb); continue; end if;
    v_g := public.wa_cek_kirim(o.customer_id, o.phone, o.jalur);
    if (v_g->>'boleh')::boolean is not true then
      update public.wa_outbox set status = 'dibatalkan', dibatalkan_pada = now(), alasan_batal = 'ditahan gerbang: ' || coalesce(v_g->>'kode', '?') where id = o.id;
      v_hasil := v_hasil || (v_row || jsonb_build_object('ok', false, 'kode', v_g->>'kode')); continue; end if;
    v_s := clinic_private.wa_pilih_pengirim(o.branch_id);
    if v_s is null then v_hasil := v_hasil || (v_row || '{"ok":false,"kode":"TANPA_PENGIRIM"}'::jsonb); continue; end if;
    perform pg_advisory_xact_lock(hashtextextended('wa_pengirim:' || v_s::text, 0));
    v_t := clinic_private.wa_jadwal_berikut(v_s);
    update public.wa_outbox set status = 'menunggu', ditekan_oleh = auth.uid(), ditekan_pada = now(), sender_id = v_s,
      sender_session_id = (select w.session_id from public.wa_senders w where w.id = v_s), dijadwalkan_pada = v_t where id = o.id;
    v_hasil := v_hasil || (v_row || jsonb_build_object('ok', true, 'kode', 'OK', 'pengirim', v_s, 'dijadwalkan_pada', v_t));
  end loop;
  return jsonb_build_object('hasil', v_hasil);
end $fn$;

create function public.wa_antrian_tekan_banyak(p_ids uuid[], p_jumlah integer) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare v_n integer;
begin
  perform admin_online_private.deny_admin_online();
  if auth.uid() is null or not exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active) then
    raise exception 'WA_HARUS_MANUSIA: pesan hanya bisa dikirim lewat klik pengguna yang masuk; cron/server tidak bisa menekan.' using errcode = '42501'; end if;
  select count(distinct x) into v_n from unnest(p_ids) x;
  if v_n = 0 or v_n > 100 then raise exception 'WA_JUMLAH: pilih 1 sampai 100 pesan' using errcode = 'P0001'; end if;
  if p_jumlah is distinct from v_n then raise exception 'WA_JUMLAH: jumlah yang dikonfirmasi (%) berbeda dengan yang dipilih (%). Muat ulang lalu coba lagi.', p_jumlah, v_n using errcode = 'P0001'; end if;
  return clinic_private.wa_tekan_inti(p_ids);
end $fn$;

create function public.wa_antrian_tekan(p_id uuid) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare v jsonb;
begin
  perform admin_online_private.deny_admin_online();
  if auth.uid() is null or not exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active) then
    raise exception 'WA_HARUS_MANUSIA: pesan hanya bisa dikirim lewat klik pengguna yang masuk; cron/server tidak bisa menekan.' using errcode = '42501'; end if;
  v := clinic_private.wa_tekan_inti(array[p_id]);
  return coalesce(v->'hasil'->0, '{"ok":false,"kode":"TIDAK_ADA"}'::jsonb);
end $fn$;

-- Pratinjau untuk dialog konfirmasi: kode SAMA dengan menekan, dijalankan di sub-transaksi yang dibatalkan (tidak ada yang tersimpan).
create function public.wa_antrian_pratinjau(p_ids uuid[]) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare v jsonb; v_out jsonb; v_det text;
begin
  perform admin_online_private.deny_admin_online();
  if auth.uid() is null or not public.wa_antrian_peran_baca() then raise exception 'ACCESS_DENIED' using errcode = '42501'; end if;
  if coalesce(cardinality(p_ids), 0) = 0 or cardinality(p_ids) > 100 then raise exception 'WA_JUMLAH: pilih 1 sampai 100 pesan' using errcode = 'P0001'; end if;
  begin
    v := clinic_private.wa_tekan_inti(p_ids);
    raise exception 'WA_PRATINJAU' using errcode = 'WA901', detail = v::text;
  exception when sqlstate 'WA901' then
    get stacked diagnostics v_det = pg_exception_detail;
    v_out := v_det::jsonb;
  end;
  return (
    select jsonb_build_object(
      'jumlah_ok', count(*) filter (where (r->>'ok')::boolean),
      'jumlah_ditolak', count(*) filter (where not (r->>'ok')::boolean),
      'ditolak', coalesce(jsonb_agg(jsonb_build_object('id', r->>'id', 'kode', r->>'kode')) filter (where not (r->>'ok')::boolean), '[]'::jsonb),
      'pengirim', coalesce((select jsonb_agg(jsonb_build_object('pengirim', g.pengirim, 'nomor', w.phone, 'nama', w.session_name, 'jumlah', g.n, 'pertama', g.t0, 'terakhir', g.t1,
                 'besok_atau_nanti', g.besok, 'kuota', clinic_private.wa_kuota(g.pengirim)))
         from (select (r2->>'pengirim')::uuid pengirim, count(*) n, min((r2->>'dijadwalkan_pada')::timestamptz) t0, max((r2->>'dijadwalkan_pada')::timestamptz) t1,
                      count(*) filter (where ((r2->>'dijadwalkan_pada')::timestamptz at time zone 'Asia/Jakarta')::date > (now() at time zone 'Asia/Jakarta')::date) besok
                 from jsonb_array_elements(v_out->'hasil') r2 where (r2->>'ok')::boolean group by 1) g join public.wa_senders w on w.id = g.pengirim), '[]'::jsonb))
    from jsonb_array_elements(v_out->'hasil') r);
end $fn$;

create function public.wa_antrian_batal(p_id uuid, p_alasan text) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare o public.wa_outbox%rowtype;
begin
  perform admin_online_private.deny_admin_online();
  if auth.uid() is null then raise exception 'ACCESS_DENIED' using errcode = '42501'; end if;
  select * into o from public.wa_outbox where id = p_id for update;
  if not found or not public.wa_antrian_boleh_kelola(o.branch_id, o.jalur) then raise exception 'ACCESS_DENIED' using errcode = '42501'; end if;
  if o.status not in ('draf', 'menunggu') then raise exception 'WA_STATUS: pesan berstatus % tidak bisa dibatalkan.', o.status using errcode = 'P0001'; end if;
  update public.wa_outbox set status = 'dibatalkan', dibatalkan_oleh = auth.uid(), dibatalkan_pada = now(), alasan_batal = left(coalesce(nullif(btrim(p_alasan), ''), 'dibatalkan admin'), 300) where id = p_id;
  return jsonb_build_object('ok', true);
end $fn$;

-- Hentikan semua / lanjutkan (saklar darurat)
create function public.wa_antrian_hentikan(p_alasan text) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
begin
  perform admin_online_private.deny_admin_online();
  if auth.uid() is null or not exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active and p.role in ('OWNER', 'ADMIN', 'ADMIN_UMUM')) then raise exception 'ACCESS_DENIED' using errcode = '42501'; end if;
  update public.wa_antrian_setting set hentikan_semua = true, hentikan_oleh = auth.uid(), hentikan_pada = now(), hentikan_alasan = left(nullif(btrim(coalesce(p_alasan, '')), ''), 300), diubah_oleh = auth.uid(), diubah_pada = now();
  return jsonb_build_object('ok', true);
end $fn$;
create function public.wa_antrian_lanjutkan() returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
begin
  perform admin_online_private.deny_admin_online();
  if auth.uid() is null or not exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active and p.role in ('OWNER', 'ADMIN')) then raise exception 'ACCESS_DENIED' using errcode = '42501'; end if;
  update public.wa_antrian_setting set hentikan_semua = false, hentikan_oleh = null, hentikan_pada = null, hentikan_alasan = null, diubah_oleh = auth.uid(), diubah_pada = now();
  return jsonb_build_object('ok', true);
end $fn$;

-- Ubah angka pembatas (Owner/Admin). Kunci tak dikenal ditolak; semua perubahan atomik dan diaudit.
create function public.wa_antrian_atur(p_perubahan jsonb) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare k text; s public.wa_antrian_setting%rowtype;
begin
  perform admin_online_private.deny_admin_online();
  if auth.uid() is null or not exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active and p.role in ('OWNER', 'ADMIN')) then raise exception 'ACCESS_DENIED' using errcode = '42501'; end if;
  if jsonb_typeof(p_perubahan) is distinct from 'object' or p_perubahan = '{}'::jsonb then raise exception 'WA_ATUR: tidak ada perubahan' using errcode = 'P0001'; end if;
  for k in select jsonb_object_keys(p_perubahan) loop
    if k not in ('kuota_harian_bawaan', 'jeda_min_menit', 'jeda_maks_menit', 'jam_mulai', 'jam_selesai') then raise exception 'WA_ATUR: pengaturan % tidak dikenal', k using errcode = 'P0001'; end if;
    if jsonb_typeof(p_perubahan->k) is distinct from 'number' then raise exception 'WA_ATUR: % harus berupa angka bulat', k using errcode = 'P0001'; end if;
  end loop;
  select * into s from public.wa_antrian_setting for update;
  update public.wa_antrian_setting set
    kuota_harian_bawaan = coalesce((p_perubahan->>'kuota_harian_bawaan')::integer, kuota_harian_bawaan),
    jeda_min_menit = coalesce((p_perubahan->>'jeda_min_menit')::integer, jeda_min_menit),
    jeda_maks_menit = coalesce((p_perubahan->>'jeda_maks_menit')::integer, jeda_maks_menit),
    jam_mulai = coalesce((p_perubahan->>'jam_mulai')::smallint, jam_mulai),
    jam_selesai = coalesce((p_perubahan->>'jam_selesai')::smallint, jam_selesai),
    diubah_oleh = auth.uid(), diubah_pada = now();
  return jsonb_build_object('ok', true);
exception when check_violation or invalid_text_representation or numeric_value_out_of_range then
  raise exception 'WA_ATUR: nilai di luar batas (kuota 1-100, jeda minimal 4 menit dan rata-rata minimal 5 menit, jam mulai < jam selesai)' using errcode = 'P0001';
end $fn$;

create function public.wa_pengirim_atur_kuota(p_sender uuid, p_kuota integer) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
begin
  perform admin_online_private.deny_admin_online();
  if auth.uid() is null or not exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active and p.role in ('OWNER', 'ADMIN')) then raise exception 'ACCESS_DENIED' using errcode = '42501'; end if;
  if p_kuota is not null and p_kuota not between 1 and 100 then raise exception 'WA_ATUR: kuota harian harus 1 sampai 100' using errcode = 'P0001'; end if;
  update public.wa_senders set kuota_harian = p_kuota, updated_at = now(), updated_by = auth.uid() where id = p_sender;
  if not found then raise exception 'WA_ATUR: nomor pengirim tidak ditemukan' using errcode = 'P0001'; end if;
  return jsonb_build_object('ok', true);
end $fn$;

-- Ringkasan untuk layar: kuota terpakai/tersisa per nomor + saklar darurat
create function public.wa_antrian_ringkasan() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v_hari date := (now() at time zone 'Asia/Jakarta')::date;
begin
  perform admin_online_private.deny_admin_online();
  if not public.wa_antrian_peran_baca() then raise exception 'ACCESS_DENIED' using errcode = '42501'; end if;
  return jsonb_build_object(
    'setting', (select to_jsonb(s) - 'id' from public.wa_antrian_setting s),
    'pengirim', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'branch_id', w.branch_id, 'nama', w.session_name, 'nomor', w.phone, 'status', w.status, 'aktif', w.is_active,
        'kuota', clinic_private.wa_kuota(w.id), 'kuota_sendiri', w.kuota_harian,
        'terkirim_hari_ini', (select count(*) from public.wa_outbox o where o.sender_id = w.id and o.status = 'dikirim' and (o.selesai_pada at time zone 'Asia/Jakarta')::date = v_hari),
        'terjadwal_hari_ini', (select count(*) from public.wa_outbox o where o.sender_id = w.id and o.status in ('menunggu', 'mengirim', 'dikirim') and (o.dijadwalkan_pada at time zone 'Asia/Jakarta')::date = v_hari),
        'menunggu', (select count(*) from public.wa_outbox o where o.sender_id = w.id and o.status = 'menunggu'),
        'jadwal_berikut', (select min(o.dijadwalkan_pada) from public.wa_outbox o where o.sender_id = w.id and o.status = 'menunggu'),
        'lapor_terakhir', w.terakhir_lapor_at) order by w.branch_id nulls first, w.id) from public.wa_senders w), '[]'::jsonb));
end $fn$;

-- Pemantauan nomor putus (laporan harian): nomor aktif yang tidak 'ready' atau tidak dilaporkan pengirim > 15 menit PADAHAL ada pesan menunggu
create function public.wa_nomor_putus() returns table(sender_id uuid, branch_id uuid, nama text, nomor text, status text, lapor_terakhir timestamptz, alasan text, menunggu bigint)
  language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform admin_online_private.deny_admin_online();
  if auth.uid() is null then
    if coalesce(current_setting('role', true), '') in ('authenticated', 'anon') then raise exception 'ACCESS_DENIED' using errcode = '42501'; end if;
  elsif not public.wa_antrian_peran_baca() then raise exception 'ACCESS_DENIED' using errcode = '42501'; end if;
  return query
    select w.id, w.branch_id, w.session_name::text, w.phone::text, w.status::text, w.terakhir_lapor_at,
           case when w.status <> 'ready' then 'Nomor tidak tersambung (status ' || w.status || ')' else 'Pengirim di server tidak melapor > 15 menit' end,
           (select count(*) from public.wa_outbox o where o.sender_id = w.id and o.status = 'menunggu')
      from public.wa_senders w
     where w.is_active and w.session_id is not null
       and (w.status <> 'ready' or (w.terakhir_lapor_at is not null and w.terakhir_lapor_at < now() - interval '15 minutes')
            or (w.terakhir_lapor_at is null and exists (select 1 from public.wa_outbox o where o.sender_id = w.id and o.status = 'menunggu')))
     order by w.branch_id nulls first, w.id;
end $fn$;

-- ───────────── 7. pengirim VPS (service_role saja) ─────────────
create function public.wa_pengirim_lapor(p_session text, p_status text, p_error text) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
begin
  perform clinic_private.wa_server_saja();
  update public.wa_senders set status = left(coalesce(nullif(btrim(p_status), ''), 'tidak_diketahui'), 24), last_error = left(p_error, 300), checked_at = now(), terakhir_lapor_at = now(), updated_at = now()
   where session_id = p_session;
  return jsonb_build_object('ok', found);
end $fn$;

-- Ambil SATU pesan yang jatuh tempo. Syarat (dibaca dari pengaturan): tidak dihentikan, dalam jam kirim, nomor aktif+tersambung+dilaporkan segar,
-- jeda sejak pesan terakhir nomor itu lewat, tidak ada pesan lain yang sedang dikirim di nomor itu, kuota hari ini belum habis, STOP dicek ulang.
create function public.wa_antrian_ambil(p_pekerja text) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare s public.wa_antrian_setting%rowtype; o public.wa_outbox%rowtype; w public.wa_senders%rowtype; v_wib timestamp := now() at time zone 'Asia/Jakarta'; v_g jsonb; v_log uuid; v_hari date := (now() at time zone 'Asia/Jakarta')::date;
begin
  perform clinic_private.wa_server_saja();
  update public.wa_outbox set status = 'gagal', selesai_pada = now(), hasil_tidak_pasti = true, error = 'Hasil tidak pasti: pengirim berhenti di tengah kirim. Periksa riwayat chat di HP pengirim; TIDAK dikirim ulang otomatis.'
   where status = 'mengirim' and mulai_kirim_pada < now() - interval '15 minutes';
  select * into s from public.wa_antrian_setting;
  if s.hentikan_semua then return jsonb_build_object('kosong', true, 'alasan', 'DIHENTIKAN'); end if;
  if v_wib::time < make_time(s.jam_mulai, 0, 0) or (s.jam_selesai < 24 and v_wib::time >= make_time(s.jam_selesai, 0, 0)) then return jsonb_build_object('kosong', true, 'alasan', 'DI_LUAR_JAM'); end if;
  for o in select x.* from public.wa_outbox x join public.wa_senders ws on ws.id = x.sender_id
     where x.status = 'menunggu' and x.dijadwalkan_pada <= now() and ws.is_active and ws.session_id is not null and ws.status = 'ready' and ws.terakhir_lapor_at > now() - interval '10 minutes'
       and coalesce(ws.boleh_kirim_lagi_pada, now()) <= now()
       and not exists (select 1 from public.wa_outbox y where y.sender_id = x.sender_id and y.status = 'mengirim')
     order by x.dijadwalkan_pada, x.id for update of x skip locked loop
    perform pg_advisory_xact_lock(hashtextextended('wa_pengirim:' || o.sender_id::text, 0));
    select * into w from public.wa_senders where id = o.sender_id for update;
    if coalesce(w.boleh_kirim_lagi_pada, now()) > now() or exists (select 1 from public.wa_outbox y where y.sender_id = o.sender_id and y.status = 'mengirim') then continue; end if;
    if (select count(*) from public.wa_outbox y where y.sender_id = o.sender_id and y.status in ('mengirim', 'dikirim', 'gagal') and (y.mulai_kirim_pada at time zone 'Asia/Jakarta')::date = v_hari)
         >= coalesce(w.kuota_harian, s.kuota_harian_bawaan) then continue; end if;
    v_g := public.wa_cek_kirim(o.customer_id, o.phone, o.jalur);
    if (v_g->>'boleh')::boolean is not true then
      update public.wa_outbox set status = 'dibatalkan', dibatalkan_pada = now(), alasan_batal = 'ditahan gerbang: ' || coalesce(v_g->>'kode', '?') where id = o.id; continue; end if;
    insert into public.whatsapp_message_log(customer_id, pet_id, branch_id, trigger_key, idempotency_key, phone, message, status, provider, sender_session_id)
      values (o.customer_id, o.pet_id, o.branch_id, o.trigger_key, o.idempotency_key, o.phone, o.message, 'queued', 'openwa', w.session_id)
      on conflict (idempotency_key) do nothing returning id into v_log;
    if v_log is null then
      update public.wa_outbox set status = 'mengirim', mulai_kirim_pada = now(), percobaan = percobaan + 1 where id = o.id;
      update public.wa_outbox set status = 'gagal', selesai_pada = now(), error = 'Kunci pesan sudah ada di riwayat WA; tidak dikirim ulang.' where id = o.id; continue; end if;
    if o.jalur = 'tagihan' and o.tagihan is not null then
      insert into public.wa_billing_reminder_items(log_id, customer_id, branch_id, source, ref_id, ref_no, sisa, reminded_on)
        select v_log, o.customer_id, o.branch_id, t->>'source', (t->>'ref_id')::uuid, t->>'ref_no', (t->>'sisa')::numeric, v_hari from jsonb_array_elements(o.tagihan) t;
    end if;
    update public.wa_outbox set status = 'mengirim', mulai_kirim_pada = now(), percobaan = percobaan + 1, log_id = v_log, sender_session_id = w.session_id where id = o.id;
    update public.wa_senders set boleh_kirim_lagi_pada = now() + clinic_private.wa_acak_jeda() where id = w.id;
    return jsonb_build_object('kosong', false, 'id', o.id, 'session_id', w.session_id, 'phone', o.phone, 'message', o.message, 'idempotency_key', o.idempotency_key, 'jalur', o.jalur, 'log_id', v_log);
  end loop;
  return jsonb_build_object('kosong', true, 'alasan', 'TIDAK_ADA_YANG_JATUH_TEMPO');
end $fn$;

create function public.wa_antrian_selesai(p_id uuid, p_ok boolean, p_pasti boolean, p_error text, p_message_id text) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare o public.wa_outbox%rowtype;
begin
  perform clinic_private.wa_server_saja();
  select * into o from public.wa_outbox where id = p_id for update;
  if not found or o.status <> 'mengirim' then raise exception 'WA_STATUS: pesan tidak sedang dikirim' using errcode = 'P0001'; end if;
  if p_ok then
    update public.wa_outbox set status = 'dikirim', selesai_pada = now(), provider_message_id = left(p_message_id, 120) where id = p_id;
    update public.whatsapp_message_log set status = 'sent', sent_at = now(), provider_message_id = left(p_message_id, 120) where id = o.log_id and status = 'queued';
  else
    update public.wa_outbox set status = 'gagal', selesai_pada = now(), hasil_tidak_pasti = not coalesce(p_pasti, false), error = left(coalesce(nullif(btrim(p_error), ''), 'Gagal kirim'), 500) where id = p_id;
    update public.whatsapp_message_log set status = 'failed', error = left(coalesce(nullif(btrim(p_error), ''), 'Gagal kirim'), 500) where id = o.log_id and status = 'queued';
  end if;
  return jsonb_build_object('ok', true);
end $fn$;

-- ───────────── 8. hak panggil ─────────────
revoke all on function public.wa_antrian_tetap(), public.wa_antrian_audit_setting(), public.wa_senders_jaga(), public.wa_senders_audit_kuota(), public.wa_outbox_jaga(),
  public.wa_antrian_boleh_kelola(uuid, text), public.wa_antrian_peran_baca(),
  public.wa_antrian_siapkan(jsonb), public.wa_antrian_tekan_banyak(uuid[], integer), public.wa_antrian_tekan(uuid), public.wa_antrian_pratinjau(uuid[]), public.wa_antrian_batal(uuid, text),
  public.wa_antrian_hentikan(text), public.wa_antrian_lanjutkan(), public.wa_antrian_atur(jsonb), public.wa_pengirim_atur_kuota(uuid, integer),
  public.wa_antrian_ringkasan(), public.wa_nomor_putus(), public.wa_pengirim_lapor(text, text, text), public.wa_antrian_ambil(text), public.wa_antrian_selesai(uuid, boolean, boolean, text, text)
  from public, anon, authenticated, service_role;
revoke all on function clinic_private.wa_acak_jeda(), clinic_private.wa_kuota(uuid), clinic_private.wa_pilih_pengirim(uuid), clinic_private.wa_jadwal_berikut(uuid),
  clinic_private.wa_server_saja(), clinic_private.wa_tekan_inti(uuid[]) from public, anon, authenticated, service_role;
-- layar (pengguna masuk)
grant execute on function public.wa_antrian_tekan_banyak(uuid[], integer), public.wa_antrian_tekan(uuid), public.wa_antrian_pratinjau(uuid[]), public.wa_antrian_batal(uuid, text),
  public.wa_antrian_hentikan(text), public.wa_antrian_lanjutkan(), public.wa_antrian_atur(jsonb), public.wa_pengirim_atur_kuota(uuid, integer), public.wa_antrian_ringkasan() to authenticated;
-- RLS memakai dua fungsi ini
grant execute on function public.wa_antrian_boleh_kelola(uuid, text), public.wa_antrian_peran_baca() to authenticated;
-- cron/engine dan pemantauan: pengguna admin + server
grant execute on function public.wa_antrian_siapkan(jsonb), public.wa_nomor_putus() to authenticated, service_role;
-- pengirim VPS: hanya service_role
grant execute on function public.wa_pengirim_lapor(text, text, text), public.wa_antrian_ambil(text), public.wa_antrian_selesai(uuid, boolean, boolean, text, text) to service_role;
