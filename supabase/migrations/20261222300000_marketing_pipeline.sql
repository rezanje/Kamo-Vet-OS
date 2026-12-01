-- CRM Pipeline bertahap (permintaan Andri, 1 Des 2026: "GO pipeline CRM bertahap").
-- apply as ONE transaction (the Supabase CLI runs this file in one; there is no begin/commit in it).
--
-- Di atas Follow up pelanggan (20261121100000): tiap pelanggan yang sudah dihubungi bergerak lewat tahap yang kelihatan, dengan riwayat,
-- tanggal tindak lanjut (supaya tidak menumpuk diam-diam), papan per tahap, dan "Datang" yang terdeteksi OTOMATIS dari transaksi.
--
-- TAHAP (usulan bawaan; nama & angka ada di satu tempat: clinic_private.marketing_pipeline_tahap / marketing_pipeline_cfg):
--   Baru (virtual: kandidat di 4 daftar, tidak disimpan) -> Dihubungi -> Menjawab (Tertarik / Nanti) -> Booking (tanggal booking wajib)
--   -> Datang (OTOMATIS dari transaksi, tidak disimpan) -> Selesai.  Tutup-kalah: Tidak berminat, Nomor salah, Tidak menjawab (3x Tidak diangkat).
--
-- SEMUA ADITIF. Tidak ada kolom/hasil/fungsi/ACL lama yang diubah:
--   * public.marketing_pipeline_event  : tabel peristiwa tahap (hanya ditambah; update/delete ditolak). Tahap sekarang = peristiwa terakhir.
--   * trigger AFTER INSERT pada marketing_followup_log : tiap kontak yang dicatat lewat marketing_log_contact (TIDAK diubah) otomatis
--     membuat peristiwa tahap. Masa tunggu 7/14/30 hari dan senyap 90 hari tetap dihitung dari log lama oleh marketing_followup_daftar.
--   * public.marketing_pipeline_{daftar,hitung,tindak,riwayat,move}  : fungsi baru (gerbang = marketing_followup_allowed(), cabang seperti fungsi saudara).
--
-- ATURAN "Datang" (sama dengan Dashboard Marketing / hasil_followup): satuan pelanggan (hewan boleh beda); transaksi = struk POS/online selesai,
--   invoice klinik tidak batal, faktur grosir hidup; akun tampungan CS KAMO PUSAT (99516b73-...) tidak pernah dianggap pelanggan;
--   Datang = transaksi PERTAMA sesudah WAKTU kontak pertama episode, dan tanggal transaksi (WIB) <= tanggal kontak pertama + N hari (N bawaan 30; 7/14/30).
--   Transaksi sebelum kontak dan yang dibatalkan tidak dihitung. Selesai otomatis 14 hari sesudah tanggal Datang.
--
-- Batal (satu transaksi; tabel baru kosong/tambahan saja, tidak ada data lama yang terpengaruh):
--   drop trigger marketing_followup_log_pipeline on public.marketing_followup_log;
--   drop function public.marketing_pipeline_move(uuid, text, date, date, text, uuid, text, date);
--   drop function public.marketing_pipeline_riwayat(uuid, integer, date);
--   drop function public.marketing_pipeline_tindak(uuid, boolean, uuid, integer, integer, integer, date);
--   drop function public.marketing_pipeline_hitung(uuid, boolean, text, uuid, date, date, integer, date);
--   drop function public.marketing_pipeline_daftar(uuid, boolean, text, uuid, date, date, text, text, integer, integer, date);
--   drop function clinic_private.marketing_pipeline_kini(integer, date, uuid);
--   drop function clinic_private.marketing_pipeline_datang(uuid[], timestamptz[], integer);
--   drop function clinic_private.marketing_pipeline_trg();  drop function clinic_private.marketing_pipeline_apply_log(public.marketing_followup_log);
--   drop table public.marketing_pipeline_event;  drop function public.guard_marketing_pipeline_event();
--   drop function clinic_private.marketing_pipeline_tampungan();  drop function clinic_private.marketing_pipeline_cfg();
--   drop function clinic_private.marketing_pipeline_tahap(text);
set local lock_timeout = '5s';

do $check$
declare v_nama text;
begin
  select c.name into v_nama from public.customers c where c.id = '99516b73-4075-4a08-8a10-2c404fe71cac'::uuid;
  if found and v_nama is distinct from 'CS KAMO PUSAT' then
    raise exception 'MARKETING_PIPELINE_TAMPUNGAN: id akun tampungan 99516b73-... kini bernama "%" (bukan CS KAMO PUSAT); migrasi dihentikan', v_nama;
  end if;
  if to_regclass('public.marketing_followup_log') is null or to_regprocedure('public.marketing_log_contact(uuid,uuid,text,uuid,text,text,uuid)') is null then
    raise exception 'MARKETING_PIPELINE_DASAR: Follow up pelanggan (20261121100000) belum terpasang';
  end if;
end $check$;

-- ───────────── 1. Satu tempat untuk nama tahap dan angka (ganti di sini, bukan di banyak fungsi) ─────────────
create function clinic_private.marketing_pipeline_tahap(p_daftar text) returns text[]
language sql immutable security invoker set search_path = '' as $fn$
  select case p_daftar
    when 'simpan' then array['Dihubungi', 'Menjawab', 'Booking', 'Selesai', 'Tidak berminat', 'Nomor salah', 'Tidak menjawab']
    when 'dari'   then array['Baru', 'Dihubungi', 'Menjawab', 'Booking', 'Datang', 'Selesai', 'Tidak berminat', 'Nomor salah', 'Tidak menjawab']
    when 'buka'   then array['Dihubungi', 'Menjawab', 'Booking']
    when 'akhir'  then array['Selesai', 'Tidak berminat', 'Nomor salah', 'Tidak menjawab']
    when 'tampil' then array['Dihubungi', 'Menjawab', 'Booking', 'Datang', 'Selesai', 'Tidak berminat', 'Nomor salah', 'Tidak menjawab']
  end
$fn$;
revoke all on function clinic_private.marketing_pipeline_tahap(text) from public, anon, authenticated, service_role;

create function clinic_private.marketing_pipeline_cfg() returns jsonb
language sql immutable security invoker set search_path = '' as $fn$
  select jsonb_build_object(
    'maks_percobaan', 3,        -- Tidak diangkat sebanyak ini di tahap Dihubungi -> Tidak menjawab
    'tindak_tertarik', 2,       -- tindak lanjut bawaan (hari) sesudah Tertarik
    'tindak_nanti', 7,          -- ... sesudah Nanti
    'tindak_ulang', 2,          -- ... sesudah Tidak diangkat (coba lagi)
    'datang_hari', 30,          -- jendela Datang bawaan (7/14/30 sama dengan Dashboard Marketing)
    'selesai_otomatis', 14,     -- hari sesudah tanggal Datang -> Selesai otomatis
    'booking_maks_hari', 60,    -- tanggal booking paling jauh sekian hari ke depan
    'tindak_maks_hari', 180     -- tanggal tindak lanjut paling jauh sekian hari ke depan
  )
$fn$;
revoke all on function clinic_private.marketing_pipeline_cfg() from public, anon, authenticated, service_role;

create function clinic_private.marketing_pipeline_tampungan() returns uuid[]
language sql immutable security invoker set search_path = '' as $fn$
  select array['99516b73-4075-4a08-8a10-2c404fe71cac']::uuid[]
$fn$;
revoke all on function clinic_private.marketing_pipeline_tampungan() from public, anon, authenticated, service_role;

-- ───────────── 2. Riwayat tahap (hanya bisa ditambah) ─────────────
create table public.marketing_pipeline_event (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  customer_id uuid not null,
  pet_id uuid,
  log_id uuid references public.marketing_followup_log(id),
  jenis text not null check (jenis in ('lama_tidak_balik', 'grooming', 'followup_klinik', 'baru_belum_balik')),
  branch_id uuid references public.branches(id),
  from_stage text not null check (from_stage = any (clinic_private.marketing_pipeline_tahap('dari'))),
  to_stage text not null check (to_stage = any (clinic_private.marketing_pipeline_tahap('simpan'))),
  hasil text check (hasil is null or hasil in ('Tertarik', 'Tidak diangkat', 'Nanti', 'Tidak berminat', 'Nomor salah')),
  percobaan integer check (percobaan is null or percobaan between 1 and 99),
  tanggal_booking date,
  next_action_date date,
  catatan text check (catatan is null or length(catatan) <= 500),
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  request_key uuid not null unique,
  constraint mpe_booking_wajib_tanggal check (to_stage <> 'Booking' or tanggal_booking is not null),
  constraint mpe_tanggal_hanya_booking check (to_stage = 'Booking' or tanggal_booking is null),
  constraint mpe_akhir_tanpa_tindak check (to_stage <> all (clinic_private.marketing_pipeline_tahap('akhir')) or next_action_date is null),
  constraint mpe_episode_dari_kontak check (from_stage <> 'Baru' or log_id is not null)
);
comment on table public.marketing_pipeline_event is 'Riwayat tahap pipeline CRM (Dihubungi/Menjawab/Booking/Selesai/tutup). Hanya ditambah; tahap sekarang = peristiwa terakhir (seq). Datang tidak disimpan: dihitung dari transaksi saat dibaca. Episode baru = from_stage Baru.';
-- customer_id / pet_id sengaja tanpa kunci asing (jejak; tidak boleh menghalangi penggabungan/penghapusan data pelanggan), sama dengan marketing_followup_log.
create index marketing_pipeline_event_cust_idx on public.marketing_pipeline_event (customer_id, seq desc);
create index marketing_pipeline_event_cabang_idx on public.marketing_pipeline_event (branch_id);
create unique index marketing_pipeline_event_log_uq on public.marketing_pipeline_event (log_id) where log_id is not null;

alter table public.marketing_pipeline_event enable row level security;
-- Tanpa kebijakan dan tanpa hak tabel untuk klien: semua baca/tulis lewat fungsi berikut (SECURITY DEFINER dengan gerbang izin + cabang).
revoke all on table public.marketing_pipeline_event from public, anon, authenticated, service_role;

create function public.guard_marketing_pipeline_event() returns trigger
language plpgsql security invoker set search_path = '' as $fn$
begin
  raise exception using errcode = '42501', message = 'MARKETING_PIPELINE_TETAP: riwayat tahap tidak bisa diubah atau dihapus.';
end $fn$;
revoke all on function public.guard_marketing_pipeline_event() from public, anon, authenticated, service_role;
create trigger marketing_pipeline_event_append_only before update or delete on public.marketing_pipeline_event
  for each row execute function public.guard_marketing_pipeline_event();
create trigger marketing_pipeline_event_no_truncate before truncate on public.marketing_pipeline_event
  for each statement execute function public.guard_marketing_pipeline_event();

-- ───────────── 3. Datang otomatis (transaksi pertama sesudah kontak) ─────────────
create function clinic_private.marketing_pipeline_datang(p_cust uuid[], p_mulai timestamptz[], p_hari integer)
returns table (customer_id uuid, ts timestamptz, tgl date, kanal text)
language plpgsql stable security definer set search_path = '' as $fn$
#variable_conflict use_column
begin
  return query
  with m as (
    select u.cid, u.mulai
      from unnest(coalesce(p_cust, '{}'::uuid[]), coalesce(p_mulai, '{}'::timestamptz[])) as u(cid, mulai)
     where u.cid <> all (clinic_private.marketing_pipeline_tampungan())
  ), d as (
    select m.cid, s.created_at as ts, 'Petshop'::text as kanal
      from m join public.sales s on s.customer_id = m.cid
     where s.voided_at is null and s.created_at > m.mulai
       and (s.payment_plan is null or jsonb_typeof(s.payment_plan) = 'null' or s.payments_finalized_at is not null)
    union all
    select m.cid, i.created_at, 'Klinik'::text
      from m join public.visits v on v.customer_id = m.cid join public.invoices i on i.visit_id = v.id
     where i.voided_at is null and i.created_at > m.mulai
    union all
    select m.cid, (f.tanggal::timestamp at time zone 'Asia/Jakarta'), 'Grosir'::text
      from m join public.sales_invoices f on f.customer_id = m.cid
     where (f.tanggal::timestamp at time zone 'Asia/Jakarta') > m.mulai
       and lower(btrim(coalesce(f.status, ''))) <> 'batal' and f.voided_on is null and f.opening_batch_id is null
       and coalesce(f.kategori, 'umum') <> 'selisih_stok'
       and not exists (select 1 from public.sales_invoices g where g.replaces_invoice_id = f.id)
  )
  select distinct on (d.cid) d.cid, d.ts, (d.ts at time zone 'Asia/Jakarta')::date, d.kanal
    from d join m on m.cid = d.cid
   where (d.ts at time zone 'Asia/Jakarta')::date <= (m.mulai at time zone 'Asia/Jakarta')::date + p_hari
   order by d.cid, d.ts;
end $fn$;
revoke all on function clinic_private.marketing_pipeline_datang(uuid[], timestamptz[], integer) from public, anon, authenticated, service_role;

-- Keadaan sekarang tiap pelanggan: peristiwa terakhir + awal episode + Datang (dihitung) -> tahap efektif.
create function clinic_private.marketing_pipeline_kini(p_hari integer, p_hari_ini date, p_customer uuid default null)
returns table (
  customer_id uuid, pet_id uuid, jenis text, branch_id uuid, tahap_simpan text, tahap text, hasil text, percobaan integer,
  tanggal_booking date, next_action_date date, catatan text, oleh uuid, terakhir_at timestamptz, mulai_at timestamptz,
  mulai_oleh uuid, datang_at timestamptz, datang_tgl date, kontak integer
)
language plpgsql stable security definer set search_path = '' as $fn$
#variable_conflict use_column
declare
  v_selesai integer := (clinic_private.marketing_pipeline_cfg() ->> 'selesai_otomatis')::integer;
begin
  return query
  with lst as (
    select distinct on (e.customer_id) e.*
      from public.marketing_pipeline_event e
     where p_customer is null or e.customer_id = p_customer
     order by e.customer_id, e.seq desc
  ), st as (
    select distinct on (e.customer_id) e.customer_id as cid, e.created_at as mulai_at, e.created_by as mulai_oleh, e.seq as mulai_seq
      from public.marketing_pipeline_event e
     where e.from_stage = 'Baru' and (p_customer is null or e.customer_id = p_customer)
     order by e.customer_id, e.seq desc
  ), l2 as (
    select l.*, s.mulai_at, s.mulai_oleh, s.mulai_seq from lst l join st s on s.cid = l.customer_id
  ), kt as (
    select e.customer_id as cid, count(*)::integer as n
      from public.marketing_pipeline_event e join l2 on l2.customer_id = e.customer_id and e.seq >= l2.mulai_seq
     where e.log_id is not null group by e.customer_id
  ), arr as (
    select array_agg(l2.customer_id order by l2.customer_id) as c, array_agg(l2.mulai_at order by l2.customer_id) as m
      from l2 where l2.to_stage <> 'Selesai'
  ), dt as (
    select x.* from arr, clinic_private.marketing_pipeline_datang(arr.c, arr.m, p_hari) x
  )
  select l2.customer_id, l2.pet_id, l2.jenis, l2.branch_id, l2.to_stage,
         case when l2.to_stage = 'Selesai' then 'Selesai'
              when dt.customer_id is not null then case when dt.tgl + v_selesai <= p_hari_ini then 'Selesai' else 'Datang' end
              else l2.to_stage end,
         l2.hasil, l2.percobaan, l2.tanggal_booking, l2.next_action_date, l2.catatan, l2.created_by, l2.created_at,
         l2.mulai_at, l2.mulai_oleh, dt.ts, dt.tgl, coalesce(kt.n, 0)
    from l2
    left join dt on dt.customer_id = l2.customer_id
    left join kt on kt.cid = l2.customer_id;
end $fn$;
revoke all on function clinic_private.marketing_pipeline_kini(integer, date, uuid) from public, anon, authenticated, service_role;

-- ───────────── 4. Kontak yang dicatat -> peristiwa tahap (trigger; marketing_log_contact tidak berubah) ─────────────
create function clinic_private.marketing_pipeline_apply_log(p_log public.marketing_followup_log) returns uuid
language plpgsql volatile security definer set search_path = '' as $fn$
#variable_conflict use_column
declare
  cfg jsonb := clinic_private.marketing_pipeline_cfg();
  v_tgl date := (p_log.created_at at time zone 'Asia/Jakarta')::date;
  cur public.marketing_pipeline_event;
  k record;
  v_baru boolean; v_from text; v_to text; v_perc integer; v_next date; v_book date; v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('marketing-pipeline:' || p_log.customer_id::text, 0));
  select * into cur from public.marketing_pipeline_event e where e.customer_id = p_log.customer_id order by e.seq desc limit 1;
  v_baru := not found or cur.to_stage = any (clinic_private.marketing_pipeline_tahap('akhir'));
  if not v_baru then
    -- episode yang pelanggannya sudah Datang SEBELUM kontak ini dianggap tuntas: kontak ini membuka episode baru
    select kn.datang_at into k from clinic_private.marketing_pipeline_kini((cfg ->> 'datang_hari')::integer, v_tgl, p_log.customer_id) kn;
    if found and k.datang_at is not null and k.datang_at < p_log.created_at then v_baru := true; end if;
  end if;
  v_from := case when v_baru then 'Baru' else cur.to_stage end;

  if p_log.hasil = 'Tertarik' then
    if not v_baru and cur.to_stage = 'Booking' and cur.tanggal_booking >= v_tgl then
      v_to := 'Booking'; v_book := cur.tanggal_booking; v_next := cur.next_action_date;
    else
      v_to := 'Menjawab'; v_next := v_tgl + (cfg ->> 'tindak_tertarik')::integer;
    end if;
  elsif p_log.hasil = 'Nanti' then
    v_to := 'Menjawab'; v_next := v_tgl + (cfg ->> 'tindak_nanti')::integer;
  elsif p_log.hasil = 'Tidak diangkat' then
    v_perc := case when v_baru then 1 else coalesce(cur.percobaan, 0) + 1 end;
    if v_baru then
      v_to := 'Dihubungi'; v_next := v_tgl + (cfg ->> 'tindak_ulang')::integer;
    elsif cur.to_stage = 'Dihubungi' then
      if v_perc >= (cfg ->> 'maks_percobaan')::integer then v_to := 'Tidak menjawab';
      else v_to := 'Dihubungi'; v_next := v_tgl + (cfg ->> 'tindak_ulang')::integer; end if;
    elsif cur.to_stage = 'Booking' then
      v_to := 'Booking'; v_book := cur.tanggal_booking; v_next := cur.next_action_date;
    else
      v_to := cur.to_stage; v_next := v_tgl + (cfg ->> 'tindak_ulang')::integer;
    end if;
  elsif p_log.hasil = 'Tidak berminat' then
    v_to := 'Tidak berminat';
  elsif p_log.hasil = 'Nomor salah' then
    v_to := 'Nomor salah';
  end if;

  insert into public.marketing_pipeline_event(customer_id, pet_id, log_id, jenis, branch_id, from_stage, to_stage, hasil, percobaan,
                                              tanggal_booking, next_action_date, catatan, created_by, created_at, request_key)
  values (p_log.customer_id, p_log.pet_id, p_log.id, p_log.jenis, p_log.branch_id, v_from, v_to, p_log.hasil, v_perc,
          v_book, v_next, p_log.catatan, p_log.created_by, p_log.created_at, md5('pipeline-log:' || p_log.request_key::text)::uuid)
  returning id into v_id;
  return v_id;
end $fn$;
revoke all on function clinic_private.marketing_pipeline_apply_log(public.marketing_followup_log) from public, anon, authenticated, service_role;

create function clinic_private.marketing_pipeline_trg() returns trigger
language plpgsql security definer set search_path = '' as $fn$
begin
  perform clinic_private.marketing_pipeline_apply_log(new);
  return null;
end $fn$;
revoke all on function clinic_private.marketing_pipeline_trg() from public, anon, authenticated, service_role;
create trigger marketing_followup_log_pipeline after insert on public.marketing_followup_log
  for each row execute function clinic_private.marketing_pipeline_trg();

-- ───────────── 5. Papan: kartu per tahap ─────────────
create function public.marketing_pipeline_daftar(
  p_cabang uuid default null, p_cabang_kosong boolean default false, p_jenis text default null, p_staf uuid default null,
  p_dari date default null, p_sampai date default null, p_tahap text default null, p_cari text default null,
  p_hari integer default 30, p_limit integer default 100, p_hari_ini date default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
#variable_conflict use_column
declare
  v_hari date := coalesce(p_hari_ini, (now() at time zone 'Asia/Jakarta')::date);
  v_vis uuid[]; v_null_ok boolean; v_out jsonb;
  v_cari text := nullif(btrim(coalesce(p_cari, '')), ''); v_like text;
begin
  perform admin_online_private.deny_admin_online();
  if not public.marketing_followup_allowed() then
    raise exception using errcode = '42501', message = 'MARKETING_DITOLAK: hanya Owner atau peran yang diberi akses Follow up pelanggan.';
  end if;
  if p_hari is null or p_hari not in (7, 14, 30) then
    raise exception using errcode = '22023', message = 'MARKETING_PIPELINE_HARI: pilih 7, 14 atau 30 hari.';
  end if;
  if p_jenis is not null and p_jenis not in ('lama_tidak_balik', 'grooming', 'followup_klinik', 'baru_belum_balik') then
    raise exception using errcode = '22023', message = 'MARKETING_JENIS: jenis daftar tidak dikenal.';
  end if;
  if p_tahap is not null and p_tahap <> all (clinic_private.marketing_pipeline_tahap('tampil')) then
    raise exception using errcode = '22023', message = 'MARKETING_PIPELINE_TAHAP: tahap tidak dikenal.';
  end if;
  if p_limit is null or p_limit < 0 or p_limit > 500 then
    raise exception using errcode = '22023', message = 'MARKETING_BATAS: 0 sampai 500 baris per tahap.';
  end if;
  if p_dari is not null and p_sampai is not null and p_dari > p_sampai then
    raise exception using errcode = '22023', message = 'MARKETING_PIPELINE_PERIODE: tanggal awal melebihi tanggal akhir.';
  end if;
  if v_cari is not null and length(v_cari) > 60 then
    raise exception using errcode = '22023', message = 'MARKETING_CARI: maksimal 60 huruf.';
  end if;
  if v_cari is not null then v_like := '%' || replace(replace(replace(v_cari, '\', '\\'), '%', '\%'), '_', '\_') || '%'; end if;
  select coalesce(array_agg(b.id), '{}') into v_vis from public.branches b where public.user_can_access_branch(b.id);
  v_null_ok := coalesce(public.user_can_access_branch(null::uuid), false);

  with k as (
    select x.*, c.name as nama
      from clinic_private.marketing_pipeline_kini(p_hari, v_hari) x
      join public.customers c on c.id = x.customer_id
     where c.hidden_at is null and ((x.branch_id is null and v_null_ok) or x.branch_id = any (v_vis))
  ), f0 as (
    select k.* from k
     where (p_jenis is null or k.jenis = p_jenis) and (p_staf is null or k.oleh = p_staf)
       and (p_dari is null or (k.mulai_at at time zone 'Asia/Jakarta')::date >= p_dari)
       and (p_sampai is null or (k.mulai_at at time zone 'Asia/Jakarta')::date <= p_sampai)
       and (v_like is null or k.nama ilike v_like escape '\')
  ), fc as (
    select f0.* from f0
     where (p_cabang is null and not p_cabang_kosong) or (p_cabang is not null and f0.branch_id = p_cabang) or (p_cabang_kosong and f0.branch_id is null)
  ), rk as (
    select fc.*, row_number() over (partition by fc.tahap order by (fc.next_action_date is null), fc.next_action_date, fc.terakhir_at desc, fc.customer_id) as rn
      from fc where p_tahap is null or fc.tahap = p_tahap
  ), top as (
    select * from rk where rn <= p_limit
  ), rows_json as (
    select coalesce(jsonb_agg(jsonb_build_object(
             'customer_id', t.customer_id, 'pet_id', t.pet_id, 'nama', t.nama, 'hewan', coalesce(hw.nama, '[]'::jsonb),
             'cabang_id', t.branch_id, 'cabang', b.name, 'jenis', t.jenis, 'tahap', t.tahap, 'tahap_simpan', t.tahap_simpan,
             'hasil', t.hasil, 'percobaan', t.percobaan, 'tanggal_booking', t.tanggal_booking, 'tindak_lanjut', t.next_action_date,
             'terlambat_hari', case when t.tahap = any (clinic_private.marketing_pipeline_tahap('buka')) and t.next_action_date is not null
                                    then v_hari - t.next_action_date end,
             'terakhir_at', t.terakhir_at, 'mulai_at', t.mulai_at, 'oleh_id', t.oleh, 'oleh', pr.full_name,
             'datang_at', t.datang_at, 'kontak', t.kontak, 'catatan', t.catatan
           ) order by t.tahap, t.rn), '[]'::jsonb) as baris
      from top t
      left join public.branches b on b.id = t.branch_id
      left join public.profiles pr on pr.id = t.oleh
      left join lateral (
        select jsonb_agg(q.name order by q.nr) as nama
          from (select p.name, row_number() over (order by (case when p.id is not distinct from t.pet_id then 0 else 1 end), p.created_at, p.id) as nr
                  from public.pets p
                 where p.customer_id = t.customer_id
                   and coalesce(p.status, '') !~* '\m(mati|meninggal|deceased|pindah|nonaktif|non-aktif|tidak aktif|hilang)\M') q
         where q.nr <= case when t.pet_id is null then 2 else 1 end
      ) hw on true
  )
  select jsonb_build_object(
    'hari_ini', v_hari, 'jendela', p_hari,
    'total', (select count(*) from fc),
    'tahap', jsonb_build_object(
       'Dihubungi', (select count(*) from fc where tahap = 'Dihubungi'), 'Menjawab', (select count(*) from fc where tahap = 'Menjawab'),
       'Booking', (select count(*) from fc where tahap = 'Booking'), 'Datang', (select count(*) from fc where tahap = 'Datang'),
       'Selesai', (select count(*) from fc where tahap = 'Selesai'), 'Tidak berminat', (select count(*) from fc where tahap = 'Tidak berminat'),
       'Nomor salah', (select count(*) from fc where tahap = 'Nomor salah'), 'Tidak menjawab', (select count(*) from fc where tahap = 'Tidak menjawab')),
    'terlambat', (select count(*) from fc where tahap = any (clinic_private.marketing_pipeline_tahap('buka')) and next_action_date < v_hari),
    'hari_ini_n', (select count(*) from fc where tahap = any (clinic_private.marketing_pipeline_tahap('buka')) and next_action_date = v_hari),
    'ditampilkan', (select count(*) from top),
    'cabang', coalesce((select jsonb_agg(jsonb_build_object('id', z.branch_id, 'nama', b.name, 'jumlah', z.n) order by b.name nulls last)
                          from (select branch_id, count(*) as n from k group by branch_id) z left join public.branches b on b.id = z.branch_id), '[]'::jsonb),
    'staf', coalesce((select jsonb_agg(jsonb_build_object('id', z.oleh, 'nama', pr.full_name, 'jumlah', z.n) order by pr.full_name nulls last)
                        from (select oleh, count(*) as n from k group by oleh) z left join public.profiles pr on pr.id = z.oleh), '[]'::jsonb),
    'baris', (select baris from rows_json)
  ) into v_out;
  return v_out;
end $fn$;
comment on function public.marketing_pipeline_daftar(uuid, boolean, text, uuid, date, date, text, text, integer, integer, date)
  is 'Hanya baca. Papan pipeline CRM: kartu per tahap + jumlah per tahap, terlambat, hari ini. Tanpa nomor HP. Owner atau akses Follow up pelanggan; baris dibatasi cabang.';
revoke all on function public.marketing_pipeline_daftar(uuid, boolean, text, uuid, date, date, text, text, integer, integer, date) from public, anon, service_role;
grant execute on function public.marketing_pipeline_daftar(uuid, boolean, text, uuid, date, date, text, text, integer, integer, date) to authenticated;

create function public.marketing_pipeline_hitung(
  p_cabang uuid default null, p_cabang_kosong boolean default false, p_jenis text default null, p_staf uuid default null,
  p_dari date default null, p_sampai date default null, p_hari integer default 30, p_hari_ini date default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare d jsonb;
begin
  perform admin_online_private.deny_admin_online();
  d := public.marketing_pipeline_daftar(p_cabang, p_cabang_kosong, p_jenis, p_staf, p_dari, p_sampai, null, null, p_hari, 0, p_hari_ini);
  return jsonb_build_object('hari_ini', d -> 'hari_ini', 'jendela', d -> 'jendela', 'total', d -> 'total', 'tahap', d -> 'tahap',
                            'terlambat', d -> 'terlambat', 'hari_ini_n', d -> 'hari_ini_n');
end $fn$;
comment on function public.marketing_pipeline_hitung(uuid, boolean, text, uuid, date, date, integer, date) is 'Hanya baca. Jumlah pelanggan per tahap pipeline (+ terlambat, hari ini).';
revoke all on function public.marketing_pipeline_hitung(uuid, boolean, text, uuid, date, date, integer, date) from public, anon, service_role;
grant execute on function public.marketing_pipeline_hitung(uuid, boolean, text, uuid, date, date, integer, date) to authenticated;

-- ───────────── 6. Tindak lanjut hari ini / terlambat (supaya tidak menumpuk diam-diam) ─────────────
create function public.marketing_pipeline_tindak(
  p_cabang uuid default null, p_cabang_kosong boolean default false, p_staf uuid default null, p_depan integer default 0,
  p_limit integer default 200, p_hari integer default 30, p_hari_ini date default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
#variable_conflict use_column
declare
  v_hari date := coalesce(p_hari_ini, (now() at time zone 'Asia/Jakarta')::date);
  v_vis uuid[]; v_null_ok boolean; v_out jsonb;
begin
  perform admin_online_private.deny_admin_online();
  if not public.marketing_followup_allowed() then
    raise exception using errcode = '42501', message = 'MARKETING_DITOLAK: hanya Owner atau peran yang diberi akses Follow up pelanggan.';
  end if;
  if p_hari is null or p_hari not in (7, 14, 30) then
    raise exception using errcode = '22023', message = 'MARKETING_PIPELINE_HARI: pilih 7, 14 atau 30 hari.';
  end if;
  if p_depan is null or p_depan < 0 or p_depan > 14 then
    raise exception using errcode = '22023', message = 'MARKETING_DEPAN: 0 sampai 14 hari ke depan.';
  end if;
  if p_limit is null or p_limit < 0 or p_limit > 500 then
    raise exception using errcode = '22023', message = 'MARKETING_BATAS: 0 sampai 500 baris.';
  end if;
  select coalesce(array_agg(b.id), '{}') into v_vis from public.branches b where public.user_can_access_branch(b.id);
  v_null_ok := coalesce(public.user_can_access_branch(null::uuid), false);

  with k as (
    select x.*, c.name as nama, c.phone as hp
      from clinic_private.marketing_pipeline_kini(p_hari, v_hari) x
      join public.customers c on c.id = x.customer_id
     where c.hidden_at is null and ((x.branch_id is null and v_null_ok) or x.branch_id = any (v_vis))
       and x.tahap = any (clinic_private.marketing_pipeline_tahap('buka')) and x.next_action_date is not null
       and x.next_action_date <= v_hari + p_depan
       and (p_staf is null or x.oleh = p_staf)
       and ((p_cabang is null and not p_cabang_kosong) or (p_cabang is not null and x.branch_id = p_cabang) or (p_cabang_kosong and x.branch_id is null))
  ), top as (
    select k.*, row_number() over (order by k.next_action_date, k.nama, k.customer_id) as rn from k
  )
  select jsonb_build_object(
    'hari_ini', v_hari,
    'total', (select count(*) from k),
    'terlambat', (select count(*) from k where next_action_date < v_hari),
    'hari_ini_n', (select count(*) from k where next_action_date = v_hari),
    'akan_datang', (select count(*) from k where next_action_date > v_hari),
    'baris', coalesce((select jsonb_agg(jsonb_build_object(
        'customer_id', t.customer_id, 'pet_id', t.pet_id, 'nama', t.nama, 'hp', t.hp, 'wa', public.marketing_normalisasi_hp(t.hp),
        'cabang_id', t.branch_id, 'cabang', b.name, 'jenis', t.jenis, 'tahap', t.tahap, 'hasil', t.hasil, 'percobaan', t.percobaan,
        'tanggal_booking', t.tanggal_booking, 'tindak_lanjut', t.next_action_date, 'terlambat_hari', v_hari - t.next_action_date,
        'terakhir_at', t.terakhir_at, 'oleh_id', t.oleh, 'oleh', pr.full_name, 'catatan', t.catatan) order by t.rn)
        from top t left join public.branches b on b.id = t.branch_id left join public.profiles pr on pr.id = t.oleh
       where t.rn <= p_limit), '[]'::jsonb)
  ) into v_out;
  return v_out;
end $fn$;
comment on function public.marketing_pipeline_tindak(uuid, boolean, uuid, integer, integer, integer, date)
  is 'Hanya baca. Daftar kerja: tindak lanjut jatuh tempo hari ini atau terlambat (terlama dulu). Memuat nomor HP seperti tab Hari ini di halaman Follow up.';
revoke all on function public.marketing_pipeline_tindak(uuid, boolean, uuid, integer, integer, integer, date) from public, anon, service_role;
grant execute on function public.marketing_pipeline_tindak(uuid, boolean, uuid, integer, integer, integer, date) to authenticated;

-- ───────────── 7. Linimasa satu pelanggan ─────────────
create function public.marketing_pipeline_riwayat(p_customer_id uuid, p_hari integer default 30, p_hari_ini date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
#variable_conflict use_column
declare
  v_hari date := coalesce(p_hari_ini, (now() at time zone 'Asia/Jakarta')::date);
  v_nama text; kn record; v_baris jsonb;
begin
  perform admin_online_private.deny_admin_online();
  if not public.marketing_followup_allowed() then
    raise exception using errcode = '42501', message = 'MARKETING_DITOLAK: hanya Owner atau peran yang diberi akses Follow up pelanggan.';
  end if;
  if p_hari is null or p_hari not in (7, 14, 30) then
    raise exception using errcode = '22023', message = 'MARKETING_PIPELINE_HARI: pilih 7, 14 atau 30 hari.';
  end if;
  select c.name into v_nama from public.customers c where c.id = p_customer_id;
  if p_customer_id is null or not found then
    raise exception using errcode = '22023', message = 'MARKETING_PELANGGAN: pelanggan tidak ditemukan.';
  end if;
  select * into kn from clinic_private.marketing_pipeline_kini(p_hari, v_hari, p_customer_id) x;
  if found and not public.user_can_access_branch(kn.branch_id) then
    raise exception using errcode = '42501', message = 'MARKETING_CABANG_DITOLAK: cabang ini tidak boleh Anda akses.';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', e.id, 'at', e.created_at, 'dari', e.from_stage, 'ke', e.to_stage, 'hasil', e.hasil, 'percobaan', e.percobaan,
           'tanggal_booking', e.tanggal_booking, 'tindak_lanjut', e.next_action_date, 'catatan', e.catatan, 'jenis', e.jenis,
           'oleh', pr.full_name, 'dari_kontak', e.log_id is not null, 'episode_baru', e.from_stage = 'Baru') order by e.seq), '[]'::jsonb)
    into v_baris
    from public.marketing_pipeline_event e left join public.profiles pr on pr.id = e.created_by
   where e.customer_id = p_customer_id;
  return jsonb_build_object(
    'hari_ini', v_hari, 'customer_id', p_customer_id, 'nama', v_nama,
    'tahap', case when kn.customer_id is null then null else kn.tahap end,
    'tahap_simpan', case when kn.customer_id is null then null else kn.tahap_simpan end,
    'tindak_lanjut', case when kn.customer_id is null then null else kn.next_action_date end,
    'terlambat_hari', case when kn.customer_id is not null and kn.tahap = any (clinic_private.marketing_pipeline_tahap('buka')) and kn.next_action_date is not null
                           then v_hari - kn.next_action_date end,
    'datang', case when kn.customer_id is not null and kn.datang_at is not null then jsonb_build_object('at', kn.datang_at, 'tanggal', kn.datang_tgl) end,
    'baris', v_baris);
end $fn$;
comment on function public.marketing_pipeline_riwayat(uuid, integer, date) is 'Hanya baca. Linimasa tahap satu pelanggan (semua episode) + tahap sekarang. Tanpa nomor HP.';
revoke all on function public.marketing_pipeline_riwayat(uuid, integer, date) from public, anon, service_role;
grant execute on function public.marketing_pipeline_riwayat(uuid, integer, date) to authenticated;

-- ───────────── 8. Pindah tahap ─────────────
create function public.marketing_pipeline_move(
  p_customer_id uuid, p_ke text, p_tanggal_booking date, p_tindak_lanjut date, p_catatan text, p_request_key uuid,
  p_hasil text default null, p_hari_ini date default null
) returns jsonb
language plpgsql volatile security definer set search_path = '' set lock_timeout = '5s' as $fn$
#variable_conflict use_column
declare
  cfg jsonb := clinic_private.marketing_pipeline_cfg();
  v_hari date := coalesce(p_hari_ini, (now() at time zone 'Asia/Jakarta')::date);
  v_actor uuid := auth.uid();
  v_catatan text; v_dup public.marketing_pipeline_event; v_log public.marketing_followup_log; v_cur record;
  v_boleh text[]; v_next date; v_res jsonb; v_id uuid; v_at timestamptz;
begin
  perform admin_online_private.deny_admin_online();
  if not public.marketing_followup_allowed() then
    raise exception using errcode = '42501', message = 'MARKETING_DITOLAK: hanya Owner atau peran yang diberi akses Follow up pelanggan.';
  end if;
  if p_request_key is null then raise exception using errcode = '22023', message = 'MARKETING_KUNCI: muat ulang halaman lalu coba lagi.'; end if;
  if p_ke is null or p_ke not in ('Menjawab', 'Booking', 'Selesai', 'Tidak berminat', 'Nomor salah', 'Tidak menjawab') then
    raise exception using errcode = '22023', message = 'MARKETING_PIPELINE_TAHAP: tahap tujuan tidak dikenal.';
  end if;
  if p_hasil is not null and not (p_ke = 'Menjawab' and p_hasil in ('Tertarik', 'Nanti')) then
    raise exception using errcode = '22023', message = 'MARKETING_PIPELINE_HASIL: hasil hanya Tertarik atau Nanti dan hanya untuk tahap Menjawab.';
  end if;
  v_catatan := nullif(btrim(coalesce(p_catatan, '')), '');
  if v_catatan is not null and length(v_catatan) > 500 then
    raise exception using errcode = '22023', message = 'MARKETING_CATATAN: catatan maksimal 500 huruf.';
  end if;
  if p_customer_id is null or not exists (select 1 from public.customers where id = p_customer_id) then
    raise exception using errcode = '22023', message = 'MARKETING_PELANGGAN: pelanggan tidak ditemukan.';
  end if;
  if p_ke = 'Booking' then
    if p_tanggal_booking is null then
      raise exception using errcode = '22023', message = 'MARKETING_PIPELINE_BOOKING_TANGGAL: tanggal booking wajib diisi.';
    end if;
    if p_tanggal_booking < v_hari or p_tanggal_booking > v_hari + (cfg ->> 'booking_maks_hari')::integer then
      raise exception using errcode = '22023', message = 'MARKETING_PIPELINE_BOOKING_RENTANG: tanggal booking harus hari ini sampai ' || (cfg ->> 'booking_maks_hari') || ' hari ke depan.';
    end if;
    if p_tindak_lanjut is not null then
      raise exception using errcode = '22023', message = 'MARKETING_PIPELINE_TINDAK_BOOKING: tanggal tindak lanjut Booking mengikuti tanggal booking.';
    end if;
    v_next := p_tanggal_booking;
  elsif p_tanggal_booking is not null then
    raise exception using errcode = '22023', message = 'MARKETING_PIPELINE_BOOKING_HANYA: tanggal booking hanya untuk tahap Booking.';
  elsif p_ke = 'Menjawab' then
    if p_hasil = 'Nanti' and p_tindak_lanjut is null then
      raise exception using errcode = '22023', message = 'MARKETING_PIPELINE_TINDAK_WAJIB: hasil Nanti wajib punya tanggal tindak lanjut.';
    end if;
    if p_tindak_lanjut is not null and (p_tindak_lanjut < v_hari or p_tindak_lanjut > v_hari + (cfg ->> 'tindak_maks_hari')::integer) then
      raise exception using errcode = '22023', message = 'MARKETING_PIPELINE_TINDAK_RENTANG: tanggal tindak lanjut harus hari ini sampai ' || (cfg ->> 'tindak_maks_hari') || ' hari ke depan.';
    end if;
    v_next := coalesce(p_tindak_lanjut, v_hari + case when p_hasil = 'Nanti' then (cfg ->> 'tindak_nanti')::integer else (cfg ->> 'tindak_tertarik')::integer end);
  elsif p_tindak_lanjut is not null then
    raise exception using errcode = '22023', message = 'MARKETING_PIPELINE_TINDAK_HANYA: tanggal tindak lanjut hanya untuk tahap Menjawab.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('marketing-log:' || p_request_key::text, 0));
  select * into v_dup from public.marketing_pipeline_event where request_key = p_request_key;
  if found then
    if v_dup.customer_id <> p_customer_id or v_dup.to_stage <> p_ke or v_dup.tanggal_booking is distinct from p_tanggal_booking
       or (p_tindak_lanjut is not null and v_dup.next_action_date is distinct from p_tindak_lanjut)
       or v_dup.hasil is distinct from p_hasil or v_dup.catatan is distinct from v_catatan or v_dup.created_by is distinct from v_actor then
      raise exception using errcode = '22023', message = 'MARKETING_KUNCI_DIPAKAI: permintaan ini sudah dipakai dengan isi berbeda. Muat ulang halaman.';
    end if;
    return jsonb_build_object('id', v_dup.id, 'tahap', v_dup.to_stage, 'already_applied', true);
  end if;
  select * into v_log from public.marketing_followup_log where request_key = p_request_key;
  if found then
    if p_ke not in ('Tidak berminat', 'Nomor salah') or v_log.customer_id <> p_customer_id or v_log.hasil <> p_ke
       or v_log.catatan is distinct from v_catatan or v_log.created_by is distinct from v_actor then
      raise exception using errcode = '22023', message = 'MARKETING_KUNCI_DIPAKAI: permintaan ini sudah dipakai dengan isi berbeda. Muat ulang halaman.';
    end if;
    select e.id into v_id from public.marketing_pipeline_event e where e.log_id = v_log.id;
    return jsonb_build_object('id', v_id, 'tahap', p_ke, 'already_applied', true);
  end if;

  perform pg_advisory_xact_lock(hashtextextended('marketing-pipeline:' || p_customer_id::text, 0));
  select * into v_cur from clinic_private.marketing_pipeline_kini((cfg ->> 'datang_hari')::integer, v_hari, p_customer_id) x;
  if not found then
    raise exception using errcode = '22023', message = 'MARKETING_PIPELINE_BELUM_ADA: pelanggan ini belum ada di pipeline. Catat kontak (Sudah dihubungi) dulu.';
  end if;
  if not public.user_can_access_branch(v_cur.branch_id) then
    raise exception using errcode = '42501', message = 'MARKETING_CABANG_DITOLAK: cabang ini tidak boleh Anda akses.';
  end if;
  v_boleh := case v_cur.tahap
    when 'Dihubungi' then array['Menjawab', 'Booking', 'Tidak berminat', 'Nomor salah', 'Tidak menjawab']
    when 'Menjawab'  then array['Menjawab', 'Booking', 'Tidak berminat', 'Nomor salah', 'Tidak menjawab']
    when 'Booking'   then array['Booking', 'Menjawab', 'Tidak berminat', 'Tidak menjawab']
    when 'Datang'    then array['Selesai']
    else array[]::text[]
  end;
  if v_cur.tahap = any (clinic_private.marketing_pipeline_tahap('akhir')) then
    raise exception using errcode = '22023', message = 'MARKETING_PIPELINE_TUTUP: kasus ini sudah ditutup (' || v_cur.tahap || '). Catat kontak baru untuk membukanya lagi.';
  end if;
  if p_ke <> all (v_boleh) then
    raise exception using errcode = '22023', message = 'MARKETING_PIPELINE_TRANSISI: dari ' || v_cur.tahap || ' tidak bisa langsung ke ' || p_ke || '.';
  end if;

  if p_ke in ('Tidak berminat', 'Nomor salah') then
    -- lewat jalur kontak yang sama supaya diam 90 hari (marketing_followup_daftar) tetap berlaku; trigger membuat peristiwanya
    v_res := public.marketing_log_contact(p_customer_id, v_cur.pet_id, v_cur.jenis, v_cur.branch_id, p_ke, v_catatan, p_request_key);
    select e.id into v_id from public.marketing_pipeline_event e where e.log_id = (v_res ->> 'id')::uuid;
    if v_id is null then
      raise exception using errcode = 'XX000', message = 'MARKETING_PIPELINE_PERISTIWA: peristiwa tahap tidak terbentuk dari catatan kontak.';
    end if;
    return jsonb_build_object('id', v_id, 'tahap', p_ke, 'already_applied', coalesce((v_res ->> 'already_applied')::boolean, false));
  end if;

  insert into public.marketing_pipeline_event(customer_id, pet_id, log_id, jenis, branch_id, from_stage, to_stage, hasil, percobaan,
                                              tanggal_booking, next_action_date, catatan, created_by, request_key)
  values (p_customer_id, v_cur.pet_id, null, v_cur.jenis, v_cur.branch_id, v_cur.tahap, p_ke, p_hasil,
          case when p_ke = 'Tidak menjawab' then v_cur.percobaan end, p_tanggal_booking, v_next, v_catatan, v_actor, p_request_key)
  returning id, created_at into v_id, v_at;
  return jsonb_build_object('id', v_id, 'tahap', p_ke, 'already_applied', false, 'created_at', v_at);
end $fn$;
comment on function public.marketing_pipeline_move(uuid, text, date, date, text, uuid, text, date)
  is 'Pindah tahap pipeline (Menjawab/Booking/Selesai/Tidak berminat/Nomor salah/Tidak menjawab). Aturan transisi di fungsi; Booking wajib tanggal; Nanti wajib tanggal tindak lanjut; kunci anti-dobel.';
revoke all on function public.marketing_pipeline_move(uuid, text, date, date, text, uuid, text, date) from public, anon, service_role;
grant execute on function public.marketing_pipeline_move(uuid, text, date, date, text, uuid, text, date) to authenticated;

-- ───────────── 9. Pasang: kontak lama (bila ada) dimasukkan ke pipeline dengan fungsi yang sama ─────────────
do $backfill$
declare l public.marketing_followup_log;
begin
  for l in select * from public.marketing_followup_log x order by x.created_at, x.id loop
    if not exists (select 1 from public.marketing_pipeline_event e where e.log_id = l.id) then
      perform clinic_private.marketing_pipeline_apply_log(l);
    end if;
  end loop;
end $backfill$;

-- ───────────── 10. Pemeriksaan pasang ─────────────
do $check$
begin
  if (select count(*) from pg_trigger where tgrelid = 'public.marketing_pipeline_event'::regclass and tgname in ('marketing_pipeline_event_append_only', 'marketing_pipeline_event_no_truncate')) <> 2 then
    raise exception 'marketing_pipeline: penjaga riwayat belum terpasang';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.marketing_pipeline_event'::regclass) then
    raise exception 'marketing_pipeline: RLS belum aktif';
  end if;
  if (select count(*) from pg_trigger where tgrelid = 'public.marketing_followup_log'::regclass and tgname = 'marketing_followup_log_pipeline') <> 1 then
    raise exception 'marketing_pipeline: trigger kontak belum terpasang';
  end if;
  if has_table_privilege('authenticated', 'public.marketing_pipeline_event', 'select') or has_table_privilege('anon', 'public.marketing_pipeline_event', 'select') then
    raise exception 'marketing_pipeline: tabel peristiwa tidak boleh dibaca langsung oleh klien';
  end if;
  if (select count(*) from public.marketing_followup_log) <> (select count(*) from public.marketing_pipeline_event where log_id is not null) then
    raise exception 'marketing_pipeline: setiap catatan kontak harus punya satu peristiwa tahap';
  end if;
end $check$;
