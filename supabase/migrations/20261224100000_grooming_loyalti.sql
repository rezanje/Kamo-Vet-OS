-- GROOMING LOYALTI via KODE VOUCHER (Andri 3 Des 2026: "Gratisnya harus menggunakan diskon kode voucher").
-- Tiap grooming milik OWNER yang sama (hewan mana pun) menambah satu STEMPEL. Ketika stempel BEBAS pemilik mencapai (ambang - 1) (5 untuk ambang 6), sistem MENERBITKAN satu voucher sekali pakai
-- (kode LYL-XXXX-XXXX) terikat pada pemilik; grooming ke-6 gratis ditebus dengan MENGETIK kode itu di kolom voucher/kampanye yang sudah ada. Tiga fungsi penjaga diskon lama TIDAK ditambal (voucher sudah
-- 'dapat dijelaskan' oleh discount_explained_cap); aturan tambahan ditegakkan oleh trigger BARU.
-- Apply as ONE transaction (file ini sengaja tanpa begin/commit sendiri). Semua objek baru kecuali: (a) satu CHECK constraint (promo_release_flags_flag_check) diperlebar satu nilai,
-- (b) satu baris flag (loyalti_grooming, MATI) dan satu baris pengaturan (MATI, daftar item KOSONG), (c) trigger baru pada tabel lama (vouchers, campaign_codes, invoices, sales, visits, clinic_refund_items, sales_return_items).
-- Tidak ada fungsi lama yang diubah. Tidak ada pengisian data lama. Rilis ini TIDAK mengimpor apa pun.
--
-- ATURAN (lihat DESIGN-VOUCHER.md):
--  * stempel = satu grooming (satu hewan) pada dokumen lunas yang tidak batal; kartu dibuka stempel pertama dan hangus setelah kedaluwarsa_hari;
--  * terbit: di dalam transaksi pembayaran (trigger kendala ditunda), di bawah kunci pemilik, idempoten (kunci unik per himpunan stempel; satu stempel hanya boleh terikat pada satu voucher aktif);
--  * tebus: dokumen yang membawa kode (voucher_code / campaign_code) diperiksa SATU KALI saat komit: pemilik dokumen = pemilik voucher, masih berlaku, belum dipakai, stempel pendukung masih sah,
--    ada baris grooming layak (item daftar gratis, bersih > 0); yang digratiskan = SATU unit baris layak TERMURAH; potongan = min(nilai voucher, harga bersih unit itu);
--    potongan nota harus memuat potongan itu dan (untuk peran tanpa izin diskon manual) tidak melebihi batas yang dibenarkan master + potongan itu;
--  * tebus mengonsumsi stempel pendukung dalam transaksi yang SAMA (peristiwa 'tebus' di buku besar); baris yang ditebus bukan stempel;
--  * void dokumen penebus membebaskan kode; refund/void baris stempel yang menopang voucher yang SUDAH ditebus dibatasi Owner/Admin dan tampak di laporan.
--  * putaran 6: nota penebus yang DIKOREKSI / dibayar ulang diperiksa tebusnya lagi (ketat) setiap kali menjadi Lunas; event tebus yatim ditandai batal; nota berkode boleh dibuat lewat pembayaran campuran
--    (kode harus Lunas saat KOMIT); batal penerimaan (Lunas -> bukan Lunas) memakai penjaga stempel pendukung; kode LYL dibaca per pemilik lewat RPC (RLS membatasi baca langsung); tidak ada jalur yang MENUNGGU baris kode.
-- ROLLBACK: lihat ROLLBACK.sql (membuang semua objek baru; tidak ada fungsi lama yang perlu dipulihkan).
set local lock_timeout = '5s';

-- ───────────────────────── 0. Pagar prasyarat (gagal tertutup) ─────────────────────────
do $guard$
declare v_nama text;
begin
  if to_regclass('public.loyalti_grooming_setting') is not null or to_regprocedure('public.loyalti_grooming_status(uuid)') is not null then
    raise exception 'LG_PRECONDITION: objek grooming loyalti sudah ada; periksa urutan migrasi';
  end if;
  if to_regclass('public.invoices') is null or to_regclass('public.invoice_items') is null or to_regclass('public.visits') is null or to_regclass('public.sales') is null
     or to_regclass('public.sale_items') is null or to_regclass('public.clinic_refund_items') is null or to_regclass('public.vouchers') is null or to_regclass('public.campaign_codes') is null
     or to_regclass('public.sales_return_items') is null or to_regclass('public.sales_returns') is null or to_regclass('public.customers') is null
     or to_regclass('public.promo_release_flags') is null or to_regclass('public.promos') is null or to_regclass('public.items') is null or to_regclass('public.branches') is null
     or to_regprocedure('public.promo_release_enabled(text)') is null or to_regprocedure('public.is_promo_manager()') is null or to_regprocedure('public.manual_discount_allowed()') is null
     or to_regprocedure('public.user_can_access_branch(uuid)') is null or to_regprocedure('admin_online_private.deny_admin_online()') is null
     or to_regprocedure('admin_online_private.guard_all()') is null or to_regprocedure('admin_online_private.fence_all()') is null
     or to_regprocedure('clinic_private.discount_explained_cap(uuid,uuid,text,text,numeric,numeric,jsonb,text)') is null then
    raise exception 'LG_PRECONDITION: prasyarat tidak lengkap; periksa urutan migrasi';
  end if;
  -- Pagar flag: migrasi ini MEMPERLEBAR satu CHECK (daftar flag). Bila migrasi lain lebih dulu menambah flag sendiri, definisi sekarang berbeda dari yang diharapkan: berhenti (fail-closed)
  -- daripada diam-diam membuang flag orang lain dari daftar yang diizinkan.
  if (select pg_get_constraintdef(k.oid) from pg_constraint k where k.conrelid = 'public.promo_release_flags'::regclass and k.conname = 'promo_release_flags_flag_check')
       is distinct from $c$CHECK ((flag = ANY (ARRAY['syarat_hasil'::text, 'below_hpp'::text, 'promo_picker'::text])))$c$ then
    raise exception 'LG_PRECONDITION_FLAG: daftar flag di promo_release_flags_flag_check bukan (syarat_hasil, below_hpp, promo_picker); ada migrasi lain yang menambah flag? Migrasi dihentikan agar flag itu tidak terhapus';
  end if;
  select c.name into v_nama from public.customers c where c.id = '99516b73-4075-4a08-8a10-2c404fe71cac'::uuid;
  if found and v_nama is distinct from 'CS KAMO PUSAT' then
    raise exception 'LG_TAMPUNGAN: id akun tampungan 99516b73-... kini bernama "%" (bukan CS KAMO PUSAT); migrasi dihentikan', v_nama;
  end if;
end $guard$;

-- ───────────────────────── 1. Flag rilis (bawaan MATI) ─────────────────────────
alter table public.promo_release_flags drop constraint promo_release_flags_flag_check;
alter table public.promo_release_flags add constraint promo_release_flags_flag_check
  check (flag in ('syarat_hasil', 'below_hpp', 'promo_picker', 'loyalti_grooming'));
insert into public.promo_release_flags(flag, enabled) values ('loyalti_grooming', false);

-- ───────────────────────── 2. Tabel (dicabut dari klien; hanya fungsi di bawah yang menyentuhnya) ─────────────────────────
create table public.loyalti_grooming_setting (
  id smallint primary key default 1 check (id = 1),
  aktif boolean not null default false,
  ambang integer not null default 6 check (ambang between 2 and 100),
  kedaluwarsa_hari integer not null default 180 check (kedaluwarsa_hari between 30 and 3650),
  tanggal_mulai date not null default ((now() at time zone 'Asia/Jakarta')::date),
  item_hitung uuid[] not null default '{}',
  item_gratis uuid[] not null default '{}',
  promo_kecuali uuid[] not null default '{}',
  periode_kecuali jsonb not null default '[]'::jsonb check (jsonb_typeof(periode_kecuali) = 'array'),
  nilai_min_stempel numeric(15, 2) not null default 0 check (nilai_min_stempel >= 0 and nilai_min_stempel <= 100000000),
  -- Keputusan 3 (Andri belum menjawab; bawaan): voucher berlaku sampai akhir jendela kartu; angka ini menimpa: berlaku N hari sejak terbit.
  voucher_hari integer check (voucher_hari is null or voucher_hari between 1 and 3650),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into public.loyalti_grooming_setting(id) values (1);

-- Voucher loyalti: satu baris per voucher yang diterbitkan sistem. Baris voucher/kode kampanye sungguhan ada di public.vouchers / public.campaign_codes (mesin voucher yang sudah ada).
create table public.loyalti_grooming_voucher (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null,   -- tanpa FK ke customers (urutan kunci; lihat M-4 review 3)
  voucher_id uuid not null unique references public.vouchers(id) on delete restrict,
  campaign_code_id uuid not null unique references public.campaign_codes(id) on delete restrict,
  kode text not null unique check (kode ~ '^LYL-[A-Z2-9]{4}-[A-Z2-9]{4}$'),
  status text not null default 'aktif' check (status in ('aktif', 'batal')),
  nilai numeric(15, 2) not null check (nilai > 0),
  berlaku_dari date not null,
  berlaku_sampai date not null,
  ambang_stempel integer not null check (ambang_stempel >= 1),
  kunci text not null unique,
  branch_id uuid references public.branches(id),
  dokumen_id uuid,
  diterbitkan_at timestamptz not null default clock_timestamp(),
  batal_at timestamptz, batal_alasan text, batal_oleh uuid,
  check (berlaku_sampai >= berlaku_dari),
  check (status = 'aktif' or batal_at is not null)
);
create index loyalti_grooming_voucher_cust_idx on public.loyalti_grooming_voucher (customer_id);

create table public.loyalti_grooming_event (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null,
  sumber text not null check (sumber in ('klinik', 'petshop', 'impor')),
  dokumen_id uuid,
  baris_id uuid,
  unit_ke integer not null default 1 check (unit_ke between 1 and 50),
  branch_id uuid references public.branches(id),
  pet_id uuid,
  item_id uuid,
  tanggal date not null,
  waktu timestamptz not null,
  jenis text not null check (jenis in ('stempel', 'tebus', 'abaikan')),
  alasan text,
  harga numeric(15, 2) not null default 0 check (harga >= 0),
  nilai_gratis numeric(15, 2) not null default 0 check (nilai_gratis >= 0),
  voucher_id uuid references public.loyalti_grooming_voucher(id) on delete restrict,   -- hanya untuk 'tebus'
  kunci_impor text,
  batal_at timestamptz,
  batal_oleh uuid,
  batal_alasan text,
  dibuat_oleh uuid,
  created_at timestamptz not null default clock_timestamp(),
  check (sumber = 'impor' or (dokumen_id is not null and baris_id is not null)),
  check (jenis = 'tebus' or nilai_gratis = 0),
  check (jenis <> 'abaikan' or alasan is not null),
  check (jenis <> 'tebus' or sumber = 'impor' or voucher_id is not null),
  check (voucher_id is null or jenis = 'tebus')
);
create unique index loyalti_grooming_event_baris_unik on public.loyalti_grooming_event (sumber, baris_id, unit_ke) where baris_id is not null;
create unique index loyalti_grooming_event_impor_unik on public.loyalti_grooming_event (kunci_impor) where kunci_impor is not null;
-- satu voucher hanya boleh ditebus SEKALI per dokumen (pemakaian lintas dokumen dijaga kunci baris voucher di lg_tebus_cek)
create unique index loyalti_grooming_event_tebus_dok_unik on public.loyalti_grooming_event (voucher_id, dokumen_id) where jenis = 'tebus' and batal_at is null;
create index loyalti_grooming_event_cust_idx on public.loyalti_grooming_event (customer_id, waktu);
create index loyalti_grooming_event_dok_idx on public.loyalti_grooming_event (dokumen_id);
create index loyalti_grooming_event_tgl_idx on public.loyalti_grooming_event (tanggal, branch_id);
create index loyalti_grooming_event_voucher_idx on public.loyalti_grooming_event (voucher_id) where voucher_id is not null;

-- Stempel yang terikat pada voucher (N-1 stempel TERTUA yang bebas pada saat terbit). Satu stempel hanya boleh terikat pada SATU voucher aktif.
create table public.loyalti_grooming_voucher_stempel (
  voucher_id uuid not null references public.loyalti_grooming_voucher(id) on delete restrict,
  event_id uuid not null references public.loyalti_grooming_event(id) on delete restrict,
  aktif boolean not null default true,
  primary key (voucher_id, event_id)
);
create unique index loyalti_grooming_voucher_stempel_unik on public.loyalti_grooming_voucher_stempel (event_id) where aktif;

create table public.loyalti_grooming_audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor uuid,
  aksi text not null,
  request_key text unique,
  sebelum jsonb,
  sesudah jsonb
);

alter table public.loyalti_grooming_setting enable row level security;
alter table public.loyalti_grooming_event enable row level security;
alter table public.loyalti_grooming_audit enable row level security;
alter table public.loyalti_grooming_voucher enable row level security;
alter table public.loyalti_grooming_voucher_stempel enable row level security;
revoke all on public.loyalti_grooming_setting, public.loyalti_grooming_event, public.loyalti_grooming_audit, public.loyalti_grooming_voucher, public.loyalti_grooming_voucher_stempel from public, anon, authenticated, service_role;

-- Izin transaksi (permit): hanya fungsi pemilik (SECURITY DEFINER) yang menulisnya; tabel tidak punya hak klien. Dipakai penjaga baris voucher/kode kampanye loyalti.
create table clinic_private.lg_izin (xid text primary key, at timestamptz not null default clock_timestamp());
revoke all on clinic_private.lg_izin from public, anon, authenticated, service_role;

-- Jejak buku besar: event tidak boleh dihapus dan hanya kolom pembatalan yang boleh berubah (impor yang salah dibatalkan, bukan dihapus).
create function public.guard_loyalti_grooming_event() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'LG_JEJAK: buku besar grooming loyalti tidak dapat dihapus; batalkan barisnya.' using errcode = '42501';
  end if;
  if (to_jsonb(new) - 'batal_at' - 'batal_oleh' - 'batal_alasan') is distinct from (to_jsonb(old) - 'batal_at' - 'batal_oleh' - 'batal_alasan') then
    raise exception 'LG_JEJAK: isi buku besar grooming loyalti tidak dapat diubah.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.guard_loyalti_grooming_event() from public, anon, authenticated, service_role;
create trigger guard_loyalti_grooming_event before update or delete on public.loyalti_grooming_event
  for each row execute function public.guard_loyalti_grooming_event();

create function public.guard_loyalti_grooming_audit() returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'LG_JEJAK: riwayat pengaturan grooming loyalti tidak dapat diubah atau dihapus.' using errcode = '42501';
end $$;
revoke all on function public.guard_loyalti_grooming_audit() from public, anon, authenticated, service_role;
create trigger guard_loyalti_grooming_audit before update or delete on public.loyalti_grooming_audit
  for each row execute function public.guard_loyalti_grooming_audit();

-- Voucher loyalti: isi tetap; hanya status/pembatalan yang boleh berubah (status hanya 'aktif' -> 'batal'); tidak dapat dihapus.
create function public.guard_loyalti_grooming_voucher() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'LG_JEJAK: voucher loyalti tidak dapat dihapus; batalkan.' using errcode = '42501';
  end if;
  if (to_jsonb(new) - 'status' - 'batal_at' - 'batal_oleh' - 'batal_alasan') is distinct from (to_jsonb(old) - 'status' - 'batal_at' - 'batal_oleh' - 'batal_alasan')
     or (old.status = 'batal' and new.status <> 'batal') then
    raise exception 'LG_JEJAK: isi voucher loyalti tidak dapat diubah.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.guard_loyalti_grooming_voucher() from public, anon, authenticated, service_role;
create trigger guard_loyalti_grooming_voucher before update or delete on public.loyalti_grooming_voucher
  for each row execute function public.guard_loyalti_grooming_voucher();

create function public.guard_loyalti_grooming_voucher_stempel() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' or (to_jsonb(new) - 'aktif') is distinct from (to_jsonb(old) - 'aktif') or (old.aktif = false and new.aktif) then
    raise exception 'LG_JEJAK: ikatan stempel-voucher tidak dapat dihapus atau diubah selain dinonaktifkan.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.guard_loyalti_grooming_voucher_stempel() from public, anon, authenticated, service_role;
create trigger guard_loyalti_grooming_voucher_stempel before update or delete on public.loyalti_grooming_voucher_stempel
  for each row execute function public.guard_loyalti_grooming_voucher_stempel();

-- ───────────────────────── 3. Fungsi internal (clinic_private; tidak dapat dipanggil klien) ─────────────────────────
create function clinic_private.lg_tamp() returns uuid language sql immutable set search_path = '' as $$
  select '99516b73-4075-4a08-8a10-2c404fe71cac'::uuid $$;

create function clinic_private.lg_hari_ini() returns date language sql stable set search_path = '' as $$
  select (now() at time zone 'Asia/Jakarta')::date $$;

-- Program BERLAKU bila flag hidup, sakelar hidup DAN nilai minimum per stempel > 0.
create function clinic_private.lg_aktif() returns boolean language sql stable security definer set search_path = '' as $$
  select public.promo_release_enabled('loyalti_grooming') and coalesce((select s.aktif and s.nilai_min_stempel > 0 from public.loyalti_grooming_setting s where s.id = 1), false) $$;

create function clinic_private.lg_peran() returns text language sql stable security definer set search_path = '' as $$
  select p.role::text from public.profiles p where p.id = auth.uid() and p.is_active $$;

create function clinic_private.lg_dalam_periode(p_tanggal date) returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select bool_or(p_tanggal between (e.value ->> 'dari')::date and (e.value ->> 'sampai')::date)
                   from public.loyalti_grooming_setting s, jsonb_array_elements(s.periode_kecuali) e where s.id = 1), false) $$;

-- Apakah pengguna punya akses ke SEMUA cabang (logika sama dengan public.user_can_access_branch, tanpa header cabang operasional).
create function clinic_private.lg_semua_cabang() returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select p.role = 'OWNER' or coalesce(c.all_branches, p.role in ('ADMIN', 'ADMIN_UMUM', 'FINANCE'))
                     from public.profiles p left join public.role_capabilities c on c.role = p.role where p.id = auth.uid() and p.is_active), false) $$;

-- Izin transaksi untuk penulisan baris voucher/kode kampanye loyalti oleh fungsi pemilik (dihapus lagi segera sesudah menulis).
create function clinic_private.lg_izin_pasang() returns void language sql volatile security definer set search_path = '' as $$
  insert into clinic_private.lg_izin(xid) values (pg_current_xact_id()::text) on conflict (xid) do nothing $$;
create function clinic_private.lg_izin_hapus() returns void language sql volatile security definer set search_path = '' as $$
  delete from clinic_private.lg_izin where xid = pg_current_xact_id()::text $$;

-- Teks acak (alfabet tanpa 0/O/1/I) dari bita acak kuat gen_random_uuid (hanya bita yang seragam: bukan bita versi/varian).
create function clinic_private.lg_acak(p_n integer) returns text language sql volatile set search_path = '' as $$
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + (get_byte(r.b, i.i) % 32), 1), '' order by i.n)
    from (select decode(replace(gen_random_uuid()::text, '-', ''), 'hex') as b) r, unnest(array[0, 1, 2, 3, 4, 5, 10, 11, 12, 13, 14, 15]) with ordinality as i(i, n)
   where i.n <= p_n $$;

-- Potongan yang DIBENARKAN promo master pada satu baris (salinan promo_line_cap + penyaring daftar promo opsional). Dipakai penandaan 'promo dikecualikan' (B1G1) dari MASTER pada tanggal dokumen;
-- bukti invoice_promo_lines (STAFF dapat menulisnya) TIDAK dipercaya.
create function clinic_private.lg_promo_cap(p_branch uuid, p_item uuid, p_qty numeric, p_price numeric, p_on date, p_only uuid[] default null) returns numeric
language sql stable security definer set search_path = '' as $$
 select coalesce(max(least(p_qty * p_price, case
   when p.discount_type = 'percent' then p_qty * p_price * coalesce(p.discount_value, 0) / 100
   when p.discount_type = 'nominal' and p.rule ->> 'discount_mode' = 'package_total' then coalesce(p.discount_value, 0) * ceil(p_qty / greatest(coalesce(p.min_qty, 1), 1))
   when p.discount_type = 'nominal' then p_qty * least(coalesce(p.discount_value, 0), p_price)
   else 0 end)), 0)
 from public.promos p join public.promo_items pi on pi.promo_id = p.id
 where pi.item_id = p_item and (p_only is null or p.id = any (p_only))
   and (p.valid_from is null or p.valid_from <= p_on) and (p.valid_until is null or p.valid_until >= p_on)
   and (p.branch_ids is null or cardinality(p.branch_ids) = 0 or p_branch = any (p.branch_ids)) $$;

-- Apakah event masih sah: belum dibatalkan dan dokumen asalnya masih lunas/tidak batal. Event 'stempel' gugur bila barisnya di-refund/diretur. Event 'tebus' TIDAK gugur karena refund/retur barisnya
-- (uang tidak kembali); ia gugur bila SELURUH dokumen di-void / tidak lagi lunas (kode bebas lagi).
create function clinic_private.lg_sah(e public.loyalti_grooming_event) returns boolean language sql stable security definer set search_path = '' as $$
  select e.batal_at is null and case e.sumber
    when 'klinik' then exists (select 1 from public.invoices i join public.invoice_items ii on ii.invoice_id = i.id
        where i.id = e.dokumen_id and ii.id = e.baris_id and i.voided_at is null and i.paid_status = 'Lunas'
          and (e.jenis <> 'stempel' or not exists (select 1 from public.clinic_refund_items ri where ri.invoice_item_id = e.baris_id)))
    when 'petshop' then exists (select 1 from public.sales s join public.sale_items si on si.sale_id = s.id
        where s.id = e.dokumen_id and si.id = e.baris_id and s.voided_at is null and s.payments_finalized_at is not null
          and (e.jenis <> 'stempel' or not exists (select 1 from public.sales_return_items r join public.sales_returns sr on sr.id = r.return_id
                          where r.source_line_id = e.baris_id and sr.voided_at is null)))
    else true end $$;

-- Voucher yang kodenya MASIH dibawa dokumen yang tidak void (mis. nota penebus yang penerimaannya dibatalkan, belum lunas lagi): bukan voucher bebas. Kecocokan persis (nilai tersimpan = kode kampanye / kode mentah).
create function clinic_private.lg_dibawa_dok(p_lv public.loyalti_grooming_voucher) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.invoices i where i.voided_at is null and (i.campaign_code = p_lv.kode or i.voucher_code = (select v.code from public.vouchers v where v.id = p_lv.voucher_id)))
      or exists (select 1 from public.sales s where s.voided_at is null and (s.campaign_code = p_lv.kode or s.voucher_code = (select v.code from public.vouchers v where v.id = p_lv.voucher_id))) $$;

create function clinic_private.lg_events_sah(p_customer uuid)
returns setof public.loyalti_grooming_event language sql stable security definer set search_path = '' as $$
  select e.* from public.loyalti_grooming_event e
   where e.customer_id = p_customer and e.jenis in ('stempel', 'tebus')
     and (e.sumber = 'impor' or e.tanggal >= (select s.tanggal_mulai from public.loyalti_grooming_setting s where s.id = 1))
     and clinic_private.lg_sah(e) $$;

-- KOLAM stempel pemilik (simulasi atas event sah, berurutan menurut waktu): stempel pertama membuka kartu; lewat kedaluwarsa_hari semua stempel hangus;
-- 'tebus' mengeluarkan stempel yang terikat pada voucher itu (impor lama tanpa voucher: N-1 stempel tertua). terikat = terikat (ikatan aktif) pada voucher yang belum ditebus.
create function clinic_private.lg_kolam(p_customer uuid, p_on date)
returns table(n integer, event_id uuid, tanggal date, terikat boolean) language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare st public.loyalti_grooming_setting; ids uuid[] := '{}'; tgl date[] := '{}'; e record; k integer;
begin
  select * into st from public.loyalti_grooming_setting where id = 1;
  for e in select x.* from clinic_private.lg_events_sah(p_customer) x order by x.waktu, (x.jenis <> 'stempel'), x.created_at, x.id loop
    if cardinality(tgl) > 0 and e.tanggal > tgl[1] + st.kedaluwarsa_hari then ids := '{}'; tgl := '{}'; end if;
    if e.jenis = 'stempel' then
      ids := ids || e.id; tgl := tgl || e.tanggal;
    elsif e.voucher_id is not null then
      select coalesce(array_agg(a.i order by a.o), '{}'::uuid[]), coalesce(array_agg(a.d order by a.o), '{}'::date[]) into ids, tgl
        from unnest(ids, tgl) with ordinality as a(i, d, o)
       where not exists (select 1 from public.loyalti_grooming_voucher_stempel s where s.voucher_id = e.voucher_id and s.event_id = a.i);
    else
      k := st.ambang - 1;
      if cardinality(ids) <= k then ids := '{}'; tgl := '{}'; else ids := ids[k + 1:cardinality(ids)]; tgl := tgl[k + 1:cardinality(tgl)]; end if;
    end if;
  end loop;
  if cardinality(tgl) > 0 and p_on > tgl[1] + st.kedaluwarsa_hari then ids := '{}'; tgl := '{}'; end if;
  return query
    select a.o::integer, a.i, a.d,
           exists (select 1 from public.loyalti_grooming_voucher_stempel s where s.event_id = a.i and s.aktif)
      from unnest(ids, tgl) with ordinality as a(i, d, o) order by a.o;
end $$;

create function clinic_private.lg_kartu(p_customer uuid, p_on date)
returns table(stempel integer, bebas integer, mulai date, tebus_total integer) language sql stable security definer set search_path = '' as $$
  select (select count(*)::integer from clinic_private.lg_kolam(p_customer, p_on)),
         (select count(*)::integer from clinic_private.lg_kolam(p_customer, p_on) k where not k.terikat),
         (select min(k.tanggal) from clinic_private.lg_kolam(p_customer, p_on) k),
         (select count(*)::integer from clinic_private.lg_events_sah(p_customer) x where x.jenis = 'tebus') $$;

-- Satu baris dokumen -> bentuk baku {item, qty, harga, pd (potongan promo), dlain (potongan lain: persen klinik / diskon barang petshop), net, kecuali}.
create function clinic_private.lg_norm_baris(p_branch uuid, p_tgl date, p_item uuid, p_qty numeric, p_harga numeric, p_dp numeric, p_pd numeric, p_idv numeric, p_idt text, p_pid uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare st public.loyalti_grooming_setting; v_gross numeric := coalesce(p_qty, 0) * coalesce(p_harga, 0); v_pd numeric := coalesce(p_pd, 0); v_idv numeric := coalesce(p_idv, 0);
        v_dlain numeric; v_prom numeric; v_net numeric; v_kec boolean;
begin
  select * into st from public.loyalti_grooming_setting where id = 1;
  if v_idv > 0 then   -- petshop: diskon bawaan barang menggantikan promo_discount
    v_dlain := least(v_gross, case when p_idt = 'percent' then round(v_gross * v_idv / 100) else v_idv end); v_prom := 0;
  else                -- klinik: diskon persen baris + promo_discount
    v_dlain := v_gross * coalesce(p_dp, 0) / 100.0; v_prom := v_pd;
  end if;
  v_net := v_gross - v_dlain - v_prom;
  v_kec := (p_pid is not null and p_pid = any (st.promo_kecuali))
           or (v_idv = 0 and v_prom > 0.005 and cardinality(st.promo_kecuali) > 0 and clinic_private.lg_promo_cap(p_branch, p_item, p_qty, p_harga, p_tgl, st.promo_kecuali) >= v_prom - 0.005);
  return jsonb_build_object('item', p_item, 'qty', p_qty, 'harga', p_harga, 'pd', v_prom, 'dlain', v_dlain, 'net', v_net, 'kecuali', v_kec);
end $$;

-- PENGGOLONG TUNGGAL: baris baku -> per UNIT (satu hewan): 'stempel' | 'abaikan' | 'tebus'. Hanya baris dengan item di daftar item_hitung. Bila p_tebus: SATU unit layak TERMURAH
-- (item daftar gratis, qty >= 1, harga > 0, harga bersih per unit > 0; urutan seri: urutan baris lalu unit) menjadi 'tebus' dengan nilai_gratis = min(nilai voucher, harga bersih unit itu).
create function clinic_private.lg_klasifikasi(p_lines jsonb, p_tgl date, p_tebus boolean default false, p_nilai numeric default 0)
returns table(ord integer, baris text, item uuid, unit integer, harga numeric, jenis text, alasan text, nilai_gratis numeric)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare st public.loyalti_grooming_setting; v_periode boolean;
begin
  select * into st from public.loyalti_grooming_setting where id = 1;
  v_periode := clinic_private.lg_dalam_periode(p_tgl);
  return query
  with b as (
    select coalesce((l.value ->> 'ord')::integer, l.ord::integer) as bord, l.value ->> 'baris' as bbaris, (l.value ->> 'item')::uuid as bitem,
           (l.value ->> 'harga')::numeric as bharga, (l.value ->> 'qty')::numeric as bqty, (l.value ->> 'net')::numeric as bnet,
           coalesce((l.value ->> 'kecuali')::boolean, false) as bkec, least(20, floor(coalesce((l.value ->> 'qty')::numeric, 0)))::integer as bq
      from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) with ordinality as l(value, ord)
     where (l.value ->> 'item')::uuid = any (st.item_hitung)),
  u as (
    select b.*, g.unit as uunit, case when b.bq >= 1 then b.bnet / b.bqty else 0 end as unet
      from b cross join lateral generate_series(1, greatest(1, b.bq)) as g(unit)),
  pilih as (
    select u.bord as pord, u.uunit as punit from u
     where p_tebus and u.bq >= 1 and u.bitem = any (st.item_gratis) and u.bharga > 0 and u.unet > 0.005
     order by u.unet, u.bord, u.uunit limit 1)
  select u.bord, u.bbaris, u.bitem, u.uunit, u.bharga,
         case when p.pord is not null then 'tebus'
              when v_periode or u.bkec or u.bq < 1 then 'abaikan'
              when u.bnet > 0.005 and u.unet >= st.nilai_min_stempel then 'stempel'
              else 'abaikan' end,
         case when p.pord is not null then null
              when v_periode then 'periode' when u.bkec then 'promo_dikecualikan' when u.bq < 1 then 'qty_di_bawah_1'
              when u.bnet > 0.005 then case when u.unet >= st.nilai_min_stempel then null else 'di_bawah_minimum' end
              else 'gratis_lain' end,
         case when p.pord is not null then round(least(p_nilai, u.unet), 2) else 0::numeric end
    from u left join pilih p on p.pord = u.bord and p.punit = u.uunit
   order by u.bord, u.uunit;
end $$;

-- Voucher loyalti yang dibawa dokumen (voucher_code ATAU campaign_code). null bila tidak ada. Dua voucher loyalti berbeda pada satu dokumen = galat.
create function clinic_private.lg_voucher_dok(p_sumber text, p_dok uuid) returns public.loyalti_grooming_voucher
language plpgsql stable security definer set search_path = '' as $$
declare v_vc text; v_cc text; v_n integer; r public.loyalti_grooming_voucher;
begin
  if p_sumber = 'klinik' then select i.voucher_code, i.campaign_code into v_vc, v_cc from public.invoices i where i.id = p_dok;
  else select s.voucher_code, s.campaign_code into v_vc, v_cc from public.sales s where s.id = p_dok; end if;
  if v_vc is null and v_cc is null then return null; end if;
  select count(*) into v_n from public.loyalti_grooming_voucher lv
   where lv.voucher_id in (select v.id from public.vouchers v where upper(btrim(v.code)) = upper(btrim(v_vc)))
      or lv.campaign_code_id in (select c.id from public.campaign_codes c where upper(c.code) = upper(btrim(v_cc)));
  if v_n = 0 then return null; end if;
  if v_n > 1 then raise exception 'LG_VOUCHER_GANDA: satu dokumen tidak boleh membawa dua voucher loyalti' using errcode = 'P0001'; end if;
  select lv.* into r from public.loyalti_grooming_voucher lv
   where lv.voucher_id in (select v.id from public.vouchers v where upper(btrim(v.code)) = upper(btrim(v_vc)))
      or lv.campaign_code_id in (select c.id from public.campaign_codes c where upper(c.code) = upper(btrim(v_cc)));
  return r;
end $$;

-- Pemeriksaan tebus (SEMUA peran; voucher bukan diskon manual): program hidup, voucher aktif, milik pemilik dokumen, utuh, berlaku pada tanggal bayar, stempel pendukung sah, belum ditebus dokumen lain.
-- Mengunci baris voucher (serial untuk tebus ganda); dipanggil di dalam kunci pemilik.
create function clinic_private.lg_tebus_cek(p_lv public.loyalti_grooming_voucher, p_customer uuid, p_waktu timestamptz, p_dok uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare v_lv public.loyalti_grooming_voucher; v public.vouchers; v_tgl date := (p_waktu at time zone 'Asia/Jakarta')::date;
begin
  if not clinic_private.lg_aktif() then raise exception 'LG_VOUCHER_PROGRAM_MATI: program grooming loyalti sedang tidak aktif; kode voucher loyalti tidak dapat dipakai.' using errcode = 'P0001'; end if;
  select * into v_lv from public.loyalti_grooming_voucher where id = p_lv.id for update;
  if v_lv.status <> 'aktif' then raise exception 'LG_VOUCHER_BATAL: voucher loyalti % sudah dibatalkan (%).', v_lv.kode, coalesce(v_lv.batal_alasan, '-') using errcode = 'P0001'; end if;
  if v_lv.customer_id is distinct from p_customer then raise exception 'LG_VOUCHER_BUKAN_MILIK: voucher loyalti % bukan milik pemilik tagihan ini.', v_lv.kode using errcode = 'P0001'; end if;
  select * into v from public.vouchers where id = v_lv.voucher_id;
  if not found or v.tipe <> 'nominal' or v.nilai <> v_lv.nilai or v.customer_id is distinct from v_lv.customer_id or v.max_potongan is not null or coalesce(v.min_belanja, 0) <> 0 then
    raise exception 'LG_VOUCHER_RUSAK: data voucher loyalti % tidak sama dengan yang diterbitkan sistem.', v_lv.kode using errcode = 'P0001';
  end if;
  if not v.is_active then raise exception 'LG_VOUCHER_NONAKTIF: voucher loyalti % sedang dinonaktifkan.', v_lv.kode using errcode = 'P0001'; end if;
  if v_tgl < v_lv.berlaku_dari or v_tgl > v_lv.berlaku_sampai then
    raise exception 'LG_VOUCHER_KEDALUWARSA: voucher loyalti % berlaku % s/d % (tanggal bayar %).', v_lv.kode, v_lv.berlaku_dari, v_lv.berlaku_sampai, v_tgl using errcode = 'P0001';
  end if;
  if exists (select 1 from public.loyalti_grooming_voucher_stempel s join public.loyalti_grooming_event e on e.id = s.event_id where s.voucher_id = v_lv.id and not clinic_private.lg_sah(e)) then
    raise exception 'LG_VOUCHER_STEMPEL_GUGUR: stempel pendukung voucher loyalti % sudah tidak sah (dokumen dibatalkan/di-refund).', v_lv.kode using errcode = 'P0001';
  end if;
  if exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = v_lv.id and t.jenis = 'tebus' and t.dokumen_id is distinct from p_dok and clinic_private.lg_sah(t)) then
    raise exception 'LG_VOUCHER_SUDAH_DIPAKAI: voucher loyalti % sudah ditebus (satu kali pakai).', v_lv.kode using errcode = 'P0001';
  end if;
end $$;

-- Pemeriksaan JUMLAH potongan nota (p_dv = potongan voucher yang dihitung penggolong = min(nilai, harga bersih unit termurah yang layak)).
--  bawah: diskon nota harus memuat p_dv (voucher benar-benar dipotongkan);
--  atas (peran TANPA izin diskon manual): diskon nota <= batas master dengan voucher DIGANTI p_dv (batas lama memberi nilai voucher penuh) + toleransi pembulatan yang sama dengan penjaga lama (jumlah baris + 1).
create function clinic_private.lg_tebus_nilai_cek(p_lv public.loyalti_grooming_voucher, p_sumber text, p_dok uuid, p_customer uuid, p_branch uuid, p_dv numeric) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare v_h numeric; v_sub numeric; v_vc text; v_cc text; v_lines jsonb; v_n integer; v_cap numeric; v_poin numeric;
begin
  if p_sumber = 'klinik' then
    select i.discount, i.subtotal, i.voucher_code, i.campaign_code into v_h, v_sub, v_vc, v_cc from public.invoices i where i.id = p_dok;
    select coalesce(jsonb_agg(jsonb_build_object('item_id', ii.item_id, 'qty', ii.qty, 'price', ii.harga, 'claim', null, 'package_item_id', ii.package_item_id, 'kind', ii.jenis)), '[]'::jsonb), count(*)
      into v_lines, v_n from public.invoice_items ii where ii.invoice_id = p_dok;
    v_poin := coalesce((select c.points from public.customers c where c.id = p_customer), 0);
  else
    select s.discount, s.subtotal, s.voucher_code, s.campaign_code, coalesce(s.poin_digunakan, 0) into v_h, v_sub, v_vc, v_cc, v_poin from public.sales s where s.id = p_dok;
    select coalesce(jsonb_agg(jsonb_build_object('item_id', l.item_id, 'qty', l.qty, 'price', l.harga,
             'claim', case when l.promo_claim_id is not null or coalesce(l.quantity_pool_claim, false) then least(coalesce(l.promo_discount, 0), l.qty * l.harga)
                           when coalesce(l.item_discount_value, 0) > 0 then ceil(l.qty * l.harga * l.item_discount_value / 100) else null end)), '[]'::jsonb), count(*)
      into v_lines, v_n from public.sale_items l where l.sale_id = p_dok;
  end if;
  v_h := coalesce(v_h, 0);
  if v_h < p_dv - v_n - 1 then
    raise exception 'LG_VOUCHER_POTONGAN_KURANG: diskon nota Rp% lebih kecil dari potongan voucher loyalti % (Rp%).', round(v_h), p_lv.kode, round(p_dv) using errcode = 'P0001';
  end if;
  if auth.uid() is not null and not public.manual_discount_allowed() then
    v_cap := clinic_private.discount_explained_cap(p_branch, p_customer, v_vc, v_cc, coalesce(v_sub, 0), v_poin, v_lines, case when p_sumber = 'klinik' then 'all' else 'noncategory' end);
    if v_h > v_cap - p_lv.nilai + p_dv + v_n + 1 then
      raise exception 'LG_VOUCHER_POTONGAN_LEBIH: diskon nota Rp% melebihi yang dibenarkan (batas Rp% dengan potongan voucher loyalti % hanya Rp%).', round(v_h), round(v_cap - p_lv.nilai + p_dv), p_lv.kode, round(p_dv) using errcode = 'P0001';
    end if;
  end if;
end $$;

-- Satu dokumen: klasifikasi tiap baris grooming terhitung (penggolong TUNGGAL), tebus kode loyalti bila ada, dan catat event (idempoten per (sumber, baris, unit)).
-- p_ketat (hanya dari trigger komit): pelanggaran tebus = galat (seluruh transaksi batal). Tidak ketat (sinkron malas dokumen lama): tebus yang tidak sah diabaikan (dokumen dihitung biasa; tampak di laporan).
-- Waktu event MONOTON per pemilik: v_w = max(waktu bayar dokumen, waktu event terakhir pemilik). Tanggal event = tanggal WIB dari v_w.
create function clinic_private.lg_proses_dok(p_sumber text, p_dok uuid, p_customer uuid, p_branch uuid, p_pet uuid, p_waktu timestamptz, p_ketat boolean default false) returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare st public.loyalti_grooming_setting; v_w timestamptz; v_tgl date; v_lines jsonb; v_k jsonb; v_ins integer := 0; v_lv public.loyalti_grooming_voucher; v_tebus boolean := false; v_dv numeric;
begin
  select * into st from public.loyalti_grooming_setting where id = 1;
  -- Dokumen yang membawa DUA voucher loyalti (mustahil lewat jalur resmi: komit menolak) tidak boleh meracuni sinkron malas: pada jalur tidak ketat dokumen dihitung biasa.
  begin
    v_lv := clinic_private.lg_voucher_dok(p_sumber, p_dok);
  exception when others then
    if p_ketat then raise; end if;
    v_lv := null;
  end;
  -- Putaran 6 (M1): yang menghalangi pemeriksaan hanya tebus yang MASIH SAH. Event tebus yatim (baris tagihan sudah diganti oleh koreksi, atau tagihan sempat dibatalkan penerimaannya) TIDAK boleh melewatkan
  -- pemeriksaan; pada jalur ketat (setiap kali dokumen berkode menjadi Lunas) pemeriksaan tebus + jumlah SELALU dijalankan lagi (tebus sah milik dokumen ini sendiri lolos: idempoten).
  if v_lv.id is not null and (p_ketat or not exists (select 1 from public.loyalti_grooming_event t where t.dokumen_id = p_dok and t.jenis = 'tebus' and clinic_private.lg_sah(t))) then
    if p_ketat then
      perform clinic_private.lg_tebus_cek(v_lv, p_customer, p_waktu, p_dok);
      v_tebus := true;
    else
      begin perform clinic_private.lg_tebus_cek(v_lv, p_customer, p_waktu, p_dok); v_tebus := true;
      exception when others then v_tebus := false; end;
    end if;
  end if;
  v_w := greatest(p_waktu, coalesce((select max(e.waktu) from public.loyalti_grooming_event e where e.customer_id = p_customer), '-infinity'::timestamptz));
  v_tgl := (v_w at time zone 'Asia/Jakarta')::date;
  if p_sumber = 'klinik' then
    select coalesce(jsonb_agg(clinic_private.lg_norm_baris(p_branch, v_tgl, ii.item_id, ii.qty, ii.harga, ii.diskon_persen, ii.promo_discount, null, null, null)
                              || jsonb_build_object('baris', ii.id) order by ii.created_at, ii.id), '[]'::jsonb) into v_lines
      from public.invoice_items ii where ii.invoice_id = p_dok and ii.item_id = any (st.item_hitung);
  else
    select coalesce(jsonb_agg(clinic_private.lg_norm_baris(p_branch, v_tgl, si.item_id, si.qty, si.harga, null, si.promo_discount, si.item_discount_value, si.item_discount_type, si.promo_id)
                              || jsonb_build_object('baris', si.id) order by si.source_position nulls last, si.created_at, si.id), '[]'::jsonb) into v_lines
      from public.sale_items si where si.sale_id = p_dok and si.item_id = any (st.item_hitung);
  end if;
  if jsonb_array_length(v_lines) = 0 then
    if v_tebus and p_ketat then raise exception 'LG_VOUCHER_TANPA_BARIS: dokumen ini tidak memuat baris grooming yang layak untuk voucher loyalti %.', v_lv.kode using errcode = 'P0001'; end if;
    return 0;
  end if;
  select coalesce(jsonb_agg(to_jsonb(k)), '[]'::jsonb) into v_k from clinic_private.lg_klasifikasi(v_lines, v_tgl, v_tebus, coalesce(v_lv.nilai, 0)) k;
  if v_tebus then
    select (x ->> 'nilai_gratis')::numeric into v_dv from jsonb_array_elements(v_k) x where x ->> 'jenis' = 'tebus';
    if v_dv is null then
      if p_ketat then raise exception 'LG_VOUCHER_TANPA_BARIS: dokumen ini tidak memuat baris grooming yang layak (item daftar gratis, harga bersih > 0) untuk voucher loyalti %.', v_lv.kode using errcode = 'P0001'; end if;
      v_tebus := false;
    elsif p_ketat then
      perform clinic_private.lg_tebus_nilai_cek(v_lv, p_sumber, p_dok, p_customer, p_branch, v_dv);
    else
      begin perform clinic_private.lg_tebus_nilai_cek(v_lv, p_sumber, p_dok, p_customer, p_branch, v_dv);
      exception when others then
        v_tebus := false;
        select coalesce(jsonb_agg(to_jsonb(k)), '[]'::jsonb) into v_k from clinic_private.lg_klasifikasi(v_lines, v_tgl, false, 0) k;
      end;
    end if;
  end if;
  -- Tebus yatim milik dokumen ini (tidak lagi sah) ditandai batal sebelum menulis ulang: indeks unik (voucher, dokumen) hanya memuat yang tidak batal, dan buku besar tidak menyimpan tebus hantu.
  update public.loyalti_grooming_event ey set batal_at = clock_timestamp(), batal_oleh = auth.uid(), batal_alasan = 'tagihan dikoreksi / dibayar ulang: baris yang ditebus sudah tidak ada'
   where ey.dokumen_id = p_dok and ey.jenis = 'tebus' and ey.batal_at is null and not clinic_private.lg_sah(ey);
  insert into public.loyalti_grooming_event(customer_id, sumber, dokumen_id, baris_id, unit_ke, branch_id, pet_id, item_id, tanggal, waktu, jenis, alasan, harga, nilai_gratis, voucher_id, dibuat_oleh)
  select p_customer, p_sumber, p_dok, k.baris::uuid, k.unit, p_branch, p_pet, k.item, v_tgl, v_w, k.jenis, k.alasan, k.harga, k.nilai_gratis, case when k.jenis = 'tebus' then v_lv.id end, auth.uid()
    from jsonb_to_recordset(v_k) as k(ord integer, baris text, item uuid, unit integer, harga numeric, jenis text, alasan text, nilai_gratis numeric)
  on conflict (sumber, baris_id, unit_ke) where baris_id is not null do nothing;
  get diagnostics v_ins = row_count;
  return v_ins;
end $$;

-- Batalkan voucher yang stempel pendukungnya gugur (refund/void) atau yang dinonaktifkan sengaja selagi masih berlaku, kecuali yang SUDAH ditebus. Stempel yang tersisa bebas lagi.
create function clinic_private.lg_rekonsiliasi(p_customer uuid) returns integer language plpgsql volatile security definer set search_path = '' as $$
declare r record; v_n integer := 0; v_gugur boolean;
begin
  for r in
    select lv.id, lv.voucher_id, lv.campaign_code_id,
           exists (select 1 from public.loyalti_grooming_voucher_stempel s join public.loyalti_grooming_event e on e.id = s.event_id where s.voucher_id = lv.id and not clinic_private.lg_sah(e)) as gugur
      from public.loyalti_grooming_voucher lv
     where lv.customer_id = p_customer and lv.status = 'aktif'
       and not exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t))
       and (exists (select 1 from public.loyalti_grooming_voucher_stempel s join public.loyalti_grooming_event e on e.id = s.event_id where s.voucher_id = lv.id and not clinic_private.lg_sah(e))
            or (lv.berlaku_sampai >= clinic_private.lg_hari_ini() and not exists (select 1 from public.vouchers v where v.id = lv.voucher_id and v.is_active)))
     order by lv.id for update of lv
  loop
    v_gugur := r.gugur;
    -- m1 (putaran 6): baris kode yang sedang dipegang transaksi lain (kasir yang sedang menebus kode ini; mesin kode lama hanya mengunci baris campaign_codes, bukan vouchers) DILEWATI, tidak ditunggu (menunggu di bawah kunci pemilik = deadlock).
    perform 1 from public.campaign_codes cc where cc.id = r.campaign_code_id for update skip locked;
    if not found then continue; end if;
    perform clinic_private.lg_izin_pasang();
    update public.loyalti_grooming_voucher set status = 'batal', batal_at = clock_timestamp(), batal_alasan = case when v_gugur then 'stempel_gugur' else 'dinonaktifkan' end where id = r.id;
    update public.loyalti_grooming_voucher_stempel set aktif = false where voucher_id = r.id and aktif;
    update public.vouchers set is_active = false where id = r.voucher_id and is_active;
    update public.campaign_codes set is_active = false where id = r.campaign_code_id and is_active;
    perform clinic_private.lg_izin_hapus();
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- TERBIT: selama stempel BEBAS pemilik >= ambang-1, terbitkan satu voucher (mengikat N-1 stempel bebas TERTUA). Dipanggil di bawah kunci pemilik. Idempoten: kunci unik per himpunan stempel dan
-- satu stempel hanya dapat terikat pada satu voucher aktif (indeks unik); tanpa daftar item gratis berharga tidak ada voucher.
create function clinic_private.lg_terbit(p_customer uuid) returns integer language plpgsql volatile security definer set search_path = '' as $$
declare st public.loyalti_grooming_setting; v_hari date := clinic_private.lg_hari_ini(); v_bebas uuid[]; v_ids uuid[]; v_anchor date; v_need integer; v_n integer := 0; v_guard integer := 0;
        v_nilai numeric; v_vid uuid; v_cid uuid; v_kode text; v_raw text; v_lv uuid; v_try integer; v_sampai date; v_kunci text; v_cab uuid; v_dok uuid; v_pre text;
begin
  if p_customer is null or p_customer = clinic_private.lg_tamp() or not clinic_private.lg_aktif() then return 0; end if;
  select * into st from public.loyalti_grooming_setting where id = 1;
  v_need := st.ambang - 1;
  select coalesce(max(i.sell_price), 0) into v_nilai from public.items i where i.id = any (st.item_gratis);
  if v_nilai <= 0 then return 0; end if;
  v_nilai := least(100000000, ceil(v_nilai * 2 / 1000) * 1000);   -- batas atas liabilitas per voucher; potongan sebenarnya = min(nilai, harga bersih grooming termurah di nota)
  loop
    v_guard := v_guard + 1;
    exit when v_guard > 50;
    select coalesce(array_agg(k.event_id order by k.n) filter (where not k.terikat), '{}'::uuid[]), min(k.tanggal) into v_bebas, v_anchor from clinic_private.lg_kolam(p_customer, v_hari) k;
    exit when cardinality(v_bebas) < v_need;
    v_ids := v_bebas[1:v_need];
    v_pre := 'terbit:' || p_customer::text || ':' || md5((select string_agg(x::text, ',' order by x) from unnest(v_ids) x));
    v_kunci := v_pre || ':' || ((select count(*) from public.loyalti_grooming_voucher lv where lv.kunci like v_pre || ':%') + 1)::text;
    v_sampai := greatest(v_hari, case when st.voucher_hari is null then v_anchor + st.kedaluwarsa_hari else v_hari + st.voucher_hari end);
    for v_try in 1..10 loop
      v_kode := 'LYL-' || clinic_private.lg_acak(4) || '-' || clinic_private.lg_acak(4);
      v_raw := 'LYLV-' || clinic_private.lg_acak(12);
      begin
        insert into public.vouchers(code, tipe, nilai, is_active, valid_from, valid_until, max_potongan, min_belanja, boleh_gabung_promo, customer_id)
          values (v_raw, 'nominal', v_nilai, true, v_hari, v_sampai, null, 0, true, p_customer) returning id into v_vid;
        insert into public.campaign_codes(code, voucher_id, max_uses, is_active, note) values (v_kode, v_vid, 1, true, 'Voucher loyalti grooming (otomatis)') returning id into v_cid;
        exit;
      exception when unique_violation then
        v_vid := null; v_cid := null;
        if v_try = 10 then raise; end if;
      end;
    end loop;
    select e.branch_id, e.dokumen_id into v_cab, v_dok from public.loyalti_grooming_event e where e.id = v_ids[cardinality(v_ids)];
    insert into public.loyalti_grooming_voucher(customer_id, voucher_id, campaign_code_id, kode, nilai, berlaku_dari, berlaku_sampai, ambang_stempel, kunci, branch_id, dokumen_id)
      values (p_customer, v_vid, v_cid, v_kode, v_nilai, v_hari, v_sampai, st.ambang, v_kunci, v_cab, v_dok) returning id into v_lv;
    insert into public.loyalti_grooming_voucher_stempel(voucher_id, event_id) select v_lv, x from unnest(v_ids) x;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- Sinkron: semua dokumen lunas pelanggan ini yang punya baris grooming terhitung dan belum tercatat, berurutan menurut waktu BAYAR (petshop: payments_finalized_at, bukan created_at); dokumen p_ketat
-- (yang sedang dikomit) selalu diproses ketat. Lalu rekonsiliasi voucher dan terbit. Satu-satunya kunci loyalti: advisory per pemilik (pernyataan pertama yang menyentuh buku besar).
create function clinic_private.lg_sinkron(p_customer uuid, p_ketat uuid default null) returns integer language plpgsql volatile security definer set search_path = '' as $$
declare st public.loyalti_grooming_setting; d record; v_n integer := 0;
begin
  if p_customer is null or p_customer = clinic_private.lg_tamp() or not clinic_private.lg_aktif() then return 0; end if;
  select * into st from public.loyalti_grooming_setting where id = 1;
  -- URUTAN KUNCI (ditemukan uji balapan V1; disederhanakan putaran 6, m1): mesin kode kampanye lama mengunci baris campaign_codes (FOR UPDATE) SAAT dokumen berkode disimpan, lalu trigger komit meminta kunci
  -- pemilik di akhir. Dulu semua jalur mengunci SEMUA baris kode pemilik lebih dulu (urut id), tetapi jalur komit sudah memegang SATU baris kode (milik kode yang dipakai) dan baru kemudian meminta baris lain
  -- yang lebih rendah: saling menunggu dengan sinkron/status (deadlock 40P01). Aturan baru: jalur yang sudah memegang kunci pemilik TIDAK PERNAH menunggu baris kode; rekonsiliasi memakai FOR UPDATE SKIP LOCKED
  -- (baris yang sedang dipegang transaksi lain dilewati, dievaluasi lagi pada sinkron berikutnya; tebus yang sedang berjalan memeriksa dirinya sendiri di bawah kunci pemilik), pembatalan Owner mengunci HANYA baris
  -- kode vouchernya sebelum kunci pemilik. Baris pelanggan tetap LEBIH DULU (FOR KEY SHARE): finalize_pos_sale mengunci baris pelanggan (FOR UPDATE) dan meminta kunci pemilik baru saat komit, sedangkan
  -- penerbitan voucher di sini memasukkan baris vouchers (FK customer_id -> customers meminta KEY SHARE). Urutan: baris pelanggan -> (baris kode milik jalur sendiri) -> kunci pemilik; tidak ada tunggu baris kode di bawah kunci pemilik.
  perform 1 from public.customers cu where cu.id = p_customer for key share;
  perform pg_advisory_xact_lock(hashtextextended('lg:' || p_customer::text, 0));
  for d in
    select 'klinik'::text as kind, i.id as doc, v.branch_id, v.pet_id, coalesce(i.paid_at, i.created_at) as waktu
      from public.invoices i join public.visits v on v.id = i.visit_id
     where v.customer_id = p_customer and i.voided_at is null and i.paid_status = 'Lunas'
       and (coalesce(i.paid_at, i.created_at) at time zone 'Asia/Jakarta')::date >= st.tanggal_mulai
       and (i.id = p_ketat or exists (select 1 from public.invoice_items ii where ii.invoice_id = i.id and ii.item_id = any (st.item_hitung)
                    and not exists (select 1 from public.loyalti_grooming_event e where e.sumber = 'klinik' and e.baris_id = ii.id)))
    union all
    select 'petshop'::text, s.id, s.branch_id, s.pet_id, s.payments_finalized_at
      from public.sales s
     where s.customer_id = p_customer and s.voided_at is null and s.payments_finalized_at is not null
       and (s.payments_finalized_at at time zone 'Asia/Jakarta')::date >= st.tanggal_mulai
       and (s.id = p_ketat or exists (select 1 from public.sale_items si where si.sale_id = s.id and si.item_id = any (st.item_hitung)
                    and not exists (select 1 from public.loyalti_grooming_event e where e.sumber = 'petshop' and e.baris_id = si.id)))
    order by waktu, doc
  loop
    perform clinic_private.lg_proses_dok(d.kind, d.doc, p_customer, d.branch_id, d.pet_id, d.waktu, d.doc = p_ketat);
    v_n := v_n + 1;
  end loop;
  perform clinic_private.lg_rekonsiliasi(p_customer);
  perform clinic_private.lg_terbit(p_customer);
  return v_n;
end $$;

-- Buku besar + tebus dicatat DI DALAM transaksi pembayaran. Trigger kendala DITUNDA pada invoices/sales: dijalankan saat COMMIT transaksi yang membuat dokumen LUNAS (semua baris sudah ada).
--  * dokumen membawa kode voucher loyalti: pemeriksaan tebus KETAT (galat = seluruh transaksi batal), berlaku walau program/flag sedang mati (program mati = tebus ditolak);
--  * selain itu: flag/sakelar mati = tidak melakukan apa pun (tidak menulis, tidak galat); hidup = sinkron stempel pemilik + terbit.
create function clinic_private.lg_komit() returns trigger language plpgsql volatile security definer set search_path = '' as $$
declare v_cust uuid; v_ada boolean; v_lv public.loyalti_grooming_voucher;
begin
  if tg_argv[0] = 'klinik' then
    if new.voucher_code is null and new.campaign_code is null and not clinic_private.lg_aktif() then return null; end if;
    select v.customer_id into v_cust from public.visits v where v.id = new.visit_id;
  else
    if new.voucher_code is null and new.campaign_code is null and not clinic_private.lg_aktif() then return null; end if;
    v_cust := new.customer_id;
  end if;
  v_lv := clinic_private.lg_voucher_dok(tg_argv[0], new.id);
  if v_lv.id is not null then
    if v_cust is distinct from v_lv.customer_id then
      raise exception 'LG_VOUCHER_BUKAN_MILIK: voucher loyalti % bukan milik pemilik tagihan ini.', v_lv.kode using errcode = 'P0001';
    end if;
    if not clinic_private.lg_aktif() then
      raise exception 'LG_VOUCHER_PROGRAM_MATI: program grooming loyalti sedang tidak aktif; kode voucher loyalti tidak dapat dipakai.' using errcode = 'P0001';
    end if;
    perform clinic_private.lg_sinkron(v_cust, new.id);
    return null;
  end if;
  if not clinic_private.lg_aktif() then return null; end if;
  if tg_argv[0] = 'klinik' then
    select exists (select 1 from public.invoice_items ii, public.loyalti_grooming_setting s where ii.invoice_id = new.id and s.id = 1 and ii.item_id = any (s.item_hitung)) into v_ada;
  else
    select exists (select 1 from public.sale_items si, public.loyalti_grooming_setting s where si.sale_id = new.id and s.id = 1 and si.item_id = any (s.item_hitung)) into v_ada;
  end if;
  if v_cust is null or v_cust = clinic_private.lg_tamp() or not v_ada then return null; end if;
  perform clinic_private.lg_sinkron(v_cust);
  return null;
end $$;

-- Kode loyalti tidak boleh DIPASANG belakangan pada dokumen yang sudah ada. Tagihan klinik dengan kode loyalti harus LUNAS pada saat KOMIT (lg_harus_lunas, di bawah): kode tidak boleh menggantung pada tagihan DP.
-- (Putaran 6, M2: dulu diperiksa saat INSERT, sehingga pembayaran campuran - yang menyimpan tagihan Belum Lunas dulu lalu menerima bagian-bagian pembayaran dalam transaksi yang sama - SELALU ditolak.)
create function clinic_private.lg_kode_penjaga() returns trigger language plpgsql volatile security definer set search_path = '' as $$
declare v_lv public.loyalti_grooming_voucher; v_vc text; v_cc text;
begin
  v_vc := new.voucher_code; v_cc := new.campaign_code;
  if v_vc is null and v_cc is null then return new; end if;
  if tg_op = 'UPDATE' and v_vc is not distinct from old.voucher_code and v_cc is not distinct from old.campaign_code then return new; end if;
  select lv.* into v_lv from public.loyalti_grooming_voucher lv
   where lv.voucher_id in (select v.id from public.vouchers v where upper(btrim(v.code)) = upper(btrim(v_vc)))
      or lv.campaign_code_id in (select c.id from public.campaign_codes c where upper(c.code) = upper(btrim(v_cc))) limit 1;
  if v_lv.id is null then return new; end if;
  if tg_op = 'UPDATE' then
    raise exception 'LG_VOUCHER_TIDAK_DIPASANG: voucher loyalti % tidak dapat dipasang pada dokumen yang sudah ada.', v_lv.kode using errcode = 'P0001';
  end if;
  return new;
end $$;

-- Pemeriksaan KOMIT (kendala ditunda, hanya tagihan klinik yang dibuat belum lunas dan membawa kode): bila pada saat komit tagihan itu belum Lunas, seluruh transaksi batal.
-- Pembayaran campuran (clinic_post_split_invoice) lolos karena bagian-bagian pembayarannya membuat tagihan Lunas di transaksi yang sama; pemeriksaan tebus ketat berjalan lewat pemicu komit saat Lunas.
create function clinic_private.lg_harus_lunas() returns trigger language plpgsql volatile security definer set search_path = '' as $$
declare v_st text; v_void timestamptz; v_lv public.loyalti_grooming_voucher;
begin
  select i.paid_status, i.voided_at into v_st, v_void from public.invoices i where i.id = new.id;
  if not found or v_void is not null or v_st = 'Lunas' then return null; end if;
  v_lv := clinic_private.lg_voucher_dok('klinik', new.id);
  if v_lv.id is not null then
    raise exception 'LG_VOUCHER_HARUS_LUNAS: voucher loyalti % hanya untuk tagihan yang dibayar lunas pada saat disimpan (tidak boleh menggantung pada tagihan belum lunas/DP).', v_lv.kode using errcode = 'P0001';
  end if;
  return null;
end $$;

-- Pemilik kunjungan tidak boleh dipindah setelah tagihannya tercatat di kartu loyalti (tidak ada alur sah yang memindahkannya). Sebelum memeriksa, pemilik LAMA disinkron.
create function clinic_private.lg_pemilik_kunci() returns trigger language plpgsql volatile security definer set search_path = '' as $$
begin
  if old.customer_id is null then return new; end if;
  if clinic_private.lg_aktif() then perform clinic_private.lg_sinkron(old.customer_id); end if;
  if exists (select 1 from public.loyalti_grooming_event e join public.invoices i on i.id = e.dokumen_id where e.sumber = 'klinik' and i.visit_id = old.id) then
    raise exception 'LG_PEMILIK_TERKUNCI: pemilik kunjungan ini tidak dapat diganti karena tagihannya sudah tercatat di kartu loyalti grooming; batalkan (void) tagihan dulu.' using errcode = '42501';
  end if;
  return new;
end $$;

-- Baris voucher/kode kampanye loyalti terkunci: klien (Owner/Admin sekalipun) tidak dapat mengubah, menghapus, atau menambah alias kode; yang boleh hanya MENONAKTIFKAN (penyapu kedaluwarsa, pemilik)
-- dan penulisan oleh fungsi pemilik di atas (izin transaksi).
create function clinic_private.lg_voucher_baris() returns trigger language plpgsql volatile security definer set search_path = '' as $$
declare v_row jsonb; v_old jsonb; v_lv boolean;
begin
  if exists (select 1 from clinic_private.lg_izin z where z.xid = pg_current_xact_id()::text) then return case when tg_op = 'DELETE' then old else new end; end if;
  v_row := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  if tg_table_name = 'vouchers' then
    v_lv := exists (select 1 from public.loyalti_grooming_voucher x where x.voucher_id = (v_row ->> 'id')::uuid);
  else
    v_lv := (tg_op <> 'INSERT' and exists (select 1 from public.loyalti_grooming_voucher x where x.campaign_code_id = (v_row ->> 'id')::uuid))
            or exists (select 1 from public.loyalti_grooming_voucher x where x.voucher_id = (v_row ->> 'voucher_id')::uuid);
  end if;
  if not v_lv then return case when tg_op = 'DELETE' then old else new end; end if;
  if tg_op = 'UPDATE' then
    v_old := to_jsonb(old) - 'is_active' - 'updated_at';
    if v_old = (to_jsonb(new) - 'is_active' - 'updated_at') and (to_jsonb(new) ->> 'is_active')::boolean is not true then return new; end if;
  end if;
  raise exception 'LG_VOUCHER_TERKUNCI: voucher/kode loyalti grooming dibuat dan dikelola sistem; tidak dapat diubah, dihapus, atau diberi alias lewat layar. Batalkan lewat menu loyalti.' using errcode = '42501';
end $$;

-- Refund/void/BATAL PENERIMAAN (paid_status Lunas -> bukan Lunas; putaran 6, m2) yang menjatuhkan stempel PENDUKUNG voucher yang SUDAH ditebus dibatasi Owner/Admin (keputusan 5); sistem (tanpa pengguna) lolos. Tampak di laporan sebagai anomali.
create function clinic_private.lg_batal_penjaga() returns trigger language plpgsql volatile security definer set search_path = '' as $$
declare v_doc uuid; v_baris uuid; v_ada boolean; v_row jsonb := to_jsonb(new);
begin
  if auth.uid() is null or clinic_private.lg_peran() in ('OWNER', 'ADMIN') then return new; end if;
  if tg_argv[1] = 'dok' then v_doc := (v_row ->> 'id')::uuid;
  else v_baris := case when tg_argv[0] = 'klinik' then (v_row ->> 'invoice_item_id')::uuid else (v_row ->> 'source_line_id')::uuid end; end if;
  if v_doc is null and v_baris is null then return new; end if;
  select exists (select 1 from public.loyalti_grooming_event e
      join public.loyalti_grooming_voucher_stempel s on s.event_id = e.id and s.aktif
      join public.loyalti_grooming_voucher lv on lv.id = s.voucher_id
     where e.jenis = 'stempel' and e.sumber = tg_argv[0] and ((v_doc is not null and e.dokumen_id = v_doc) or (v_baris is not null and e.baris_id = v_baris))
       and exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t))) into v_ada;
  if v_ada then
    raise exception 'LG_STEMPEL_PENDUKUNG: grooming ini menopang voucher loyalti yang sudah ditebus; void/refund/batal penerimaan hanya boleh oleh Owner atau Admin.' using errcode = '42501';
  end if;
  return new;
end $$;

revoke all on function clinic_private.lg_tamp(), clinic_private.lg_hari_ini(), clinic_private.lg_aktif(), clinic_private.lg_peran(), clinic_private.lg_dalam_periode(date),
  clinic_private.lg_semua_cabang(), clinic_private.lg_promo_cap(uuid, uuid, numeric, numeric, date, uuid[]), clinic_private.lg_izin_pasang(), clinic_private.lg_izin_hapus(), clinic_private.lg_acak(integer),
  clinic_private.lg_sah(public.loyalti_grooming_event), clinic_private.lg_events_sah(uuid), clinic_private.lg_kolam(uuid, date), clinic_private.lg_kartu(uuid, date),
  clinic_private.lg_norm_baris(uuid, date, uuid, numeric, numeric, numeric, numeric, numeric, text, uuid), clinic_private.lg_klasifikasi(jsonb, date, boolean, numeric),
  clinic_private.lg_voucher_dok(text, uuid), clinic_private.lg_tebus_cek(public.loyalti_grooming_voucher, uuid, timestamptz, uuid),
  clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher, text, uuid, uuid, uuid, numeric), clinic_private.lg_proses_dok(text, uuid, uuid, uuid, uuid, timestamptz, boolean),
  clinic_private.lg_rekonsiliasi(uuid), clinic_private.lg_terbit(uuid), clinic_private.lg_sinkron(uuid, uuid), clinic_private.lg_komit(), clinic_private.lg_kode_penjaga(),
  clinic_private.lg_pemilik_kunci(), clinic_private.lg_voucher_baris(), clinic_private.lg_batal_penjaga(), clinic_private.lg_harus_lunas(), clinic_private.lg_dibawa_dok(public.loyalti_grooming_voucher) from public, anon, authenticated, service_role;

-- ───────────────────────── 4. RPC publik ─────────────────────────
-- 4a. Catat dokumen yang baru disimpan (membaca dokumen dari database; idempoten). Mengembalikan voucher yang baru terbit karena dokumen ini (untuk pesan ke kasir).
create function public.loyalti_grooming_catat(p_sumber text, p_dokumen uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_cust uuid; v_branch uuid; v_n integer; v_has jsonb;
begin
  perform admin_online_private.deny_admin_online();
  if auth.uid() is null or clinic_private.lg_peran() is null then raise exception 'LG_AKSES: perlu login akun aktif' using errcode = '42501'; end if;
  if p_sumber not in ('klinik', 'petshop') or p_dokumen is null then raise exception 'LG_SUMBER: sumber dokumen tidak dikenal' using errcode = 'P0001'; end if;
  if p_sumber = 'klinik' then
    select v.customer_id, v.branch_id into v_cust, v_branch from public.invoices i join public.visits v on v.id = i.visit_id where i.id = p_dokumen;
  else
    select s.customer_id, s.branch_id into v_cust, v_branch from public.sales s where s.id = p_dokumen;
  end if;
  if not found then raise exception 'LG_DOKUMEN: dokumen tidak ditemukan' using errcode = 'P0001'; end if;
  if v_branch is null or not public.user_can_access_branch(v_branch) then raise exception 'LG_AKSES: tidak boleh membuka cabang dokumen ini' using errcode = '42501'; end if;
  if not clinic_private.lg_aktif() or v_cust is null then return jsonb_build_object('aktif', false); end if;
  v_n := clinic_private.lg_sinkron(v_cust);
  select jsonb_build_object('aktif', true, 'dokumen_diproses', v_n,
      'stempel', count(*) filter (where e.jenis = 'stempel'), 'tebus', count(*) filter (where e.jenis = 'tebus'), 'diabaikan', count(*) filter (where e.jenis = 'abaikan'),
      'voucher_terbit', (select coalesce(jsonb_agg(jsonb_build_object('kode', lv.kode, 'berlaku_sampai', lv.berlaku_sampai) order by lv.diterbitkan_at), '[]'::jsonb) from public.loyalti_grooming_voucher lv where lv.dokumen_id = p_dokumen))
    into v_has from public.loyalti_grooming_event e where e.dokumen_id = p_dokumen;
  return v_has;
end $$;

-- 4b. Status kartu satu pemilik (chip kasir/klinik dan kartu pelanggan): stempel, kode aktif.
create function public.loyalti_grooming_status(p_customer uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare st public.loyalti_grooming_setting; k record; v_riwayat jsonb; v_penuh boolean; v_voucher jsonb;
begin
  perform admin_online_private.deny_admin_online();
  if auth.uid() is null or clinic_private.lg_peran() is null then raise exception 'LG_AKSES: perlu login akun aktif' using errcode = '42501'; end if;
  if not clinic_private.lg_aktif() or p_customer is null or p_customer = clinic_private.lg_tamp() then return jsonb_build_object('aktif', false); end if;
  v_penuh := clinic_private.lg_peran() in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE') and clinic_private.lg_semua_cabang();
  perform clinic_private.lg_sinkron(p_customer);
  select * into st from public.loyalti_grooming_setting where id = 1;
  select * into k from clinic_private.lg_kartu(p_customer, clinic_private.lg_hari_ini());
  select coalesce(jsonb_agg(jsonb_build_object('kode', lv.kode, 'berlaku_dari', lv.berlaku_dari, 'berlaku_sampai', lv.berlaku_sampai, 'nilai', lv.nilai) order by lv.berlaku_sampai, lv.diterbitkan_at), '[]'::jsonb) into v_voucher
    from public.loyalti_grooming_voucher lv
   where lv.customer_id = p_customer and lv.status = 'aktif' and lv.berlaku_sampai >= clinic_private.lg_hari_ini()
     and not exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t))
     and not clinic_private.lg_dibawa_dok(lv);
  select coalesce(jsonb_agg(jsonb_build_object('tanggal', r.tanggal, 'jenis', r.jenis, 'sumber', r.sumber, 'cabang', b.name, 'item', it.name, 'nilai_gratis', r.nilai_gratis) order by r.waktu desc), '[]'::jsonb) into v_riwayat
    from (select x.* from clinic_private.lg_events_sah(p_customer) x
           where v_penuh or (x.branch_id is not null and public.user_can_access_branch(x.branch_id))
           order by x.waktu desc, x.id desc limit 12) r
    left join public.branches b on b.id = r.branch_id left join public.items it on it.id = r.item_id;
  return jsonb_build_object('aktif', true, 'ambang', st.ambang, 'stempel', k.stempel, 'bebas', k.bebas, 'menuju_voucher', greatest(st.ambang - 1 - k.bebas, 0), 'berhak', jsonb_array_length(v_voucher) > 0,
    'kartu_mulai', k.mulai, 'kartu_berakhir', case when k.mulai is null then null else k.mulai + st.kedaluwarsa_hari end, 'tebus_total', k.tebus_total, 'voucher', v_voucher, 'riwayat', v_riwayat);
end $$;

-- 4c. Info ringan untuk layar kasir/klinik (aktif? ambang? item mana yang dihitung/gratis) supaya layar hanya memanggil status bila keranjang memuat item program.
create function public.loyalti_grooming_info() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare st public.loyalti_grooming_setting;
begin
  perform admin_online_private.deny_admin_online();
  if auth.uid() is null or clinic_private.lg_peran() is null then raise exception 'LG_AKSES: perlu login akun aktif' using errcode = '42501'; end if;
  if not clinic_private.lg_aktif() then return jsonb_build_object('aktif', false); end if;
  select * into st from public.loyalti_grooming_setting where id = 1;
  return jsonb_build_object('aktif', true, 'ambang', st.ambang, 'item_hitung', to_jsonb(st.item_hitung), 'item_gratis', to_jsonb(st.item_gratis));
end $$;

-- 4d. Apakah kode yang diketik adalah kode voucher loyalti? (kode kampanye LYL-... ATAU kode voucher mentahnya). Dipakai aplikasi untuk menghitung potongan dengan dasar baris grooming termurah.
-- Tidak bergantung pada flag (kode yang sudah terbit tetap dikenali). Hanya info; penegakan ada di trigger komit.
create function public.loyalti_grooming_kode(p_kode text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare lv public.loyalti_grooming_voucher; v_vc text; st public.loyalti_grooming_setting; v_ditebus boolean; v_kode text := upper(btrim(coalesce(p_kode, '')));
begin
  perform admin_online_private.deny_admin_online();
  if auth.uid() is null or clinic_private.lg_peran() is null then raise exception 'LG_AKSES: perlu login akun aktif' using errcode = '42501'; end if;
  select x.* into lv from public.loyalti_grooming_voucher x
   where x.kode = v_kode or x.voucher_id in (select v.id from public.vouchers v where upper(btrim(v.code)) = v_kode) limit 1;
  if lv.id is null then return jsonb_build_object('loyalti', false); end if;
  select * into st from public.loyalti_grooming_setting where id = 1;
  select v.code into v_vc from public.vouchers v where v.id = lv.voucher_id;
  v_ditebus := exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t)) or clinic_private.lg_dibawa_dok(lv);
  return jsonb_build_object('loyalti', true, 'kode', lv.kode, 'voucher_code', v_vc, 'customer_id', lv.customer_id, 'nilai', lv.nilai, 'status', lv.status, 'ditebus', v_ditebus,
    'berlaku_dari', lv.berlaku_dari, 'berlaku_sampai', lv.berlaku_sampai, 'item_gratis', to_jsonb(st.item_gratis), 'aktif', clinic_private.lg_aktif());
end $$;

-- 4d1. Baca kode loyalti milik SATU pelanggan (putaran 6, m3): layar kasir/klinik/POS tidak lagi boleh membaca tabel vouchers/campaign_codes untuk kode LYL (RLS membatasi baca langsung pada Owner, Admin, Admin Umum, Finance).
-- p_kode kosong = daftar kode AKTIF pemilik itu (untuk layar); p_kode terisi = satu kode (kode kampanye LYL-... ATAU voucher mentah LYLV-...) YANG MILIK pelanggan itu (status apa pun; pesan penolakan tetap dari aturan voucher biasa).
-- Bentuk keluaran = baris yang dibaca TS dari kedua tabel itu: [{voucher: {...kolom voucher...}, kampanye: {code, voucher_code, promo_id, is_active, max_uses}}]. Kode pelanggan lain TIDAK pernah ikut.
create function public.loyalti_grooming_kode_pemilik(p_customer uuid, p_kode text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_kode text := upper(btrim(coalesce(p_kode, '')));
begin
  perform admin_online_private.deny_admin_online();
  if auth.uid() is null or clinic_private.lg_peran() is null then raise exception 'LG_AKSES: perlu login akun aktif' using errcode = '42501'; end if;
  if p_customer is null then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'voucher', jsonb_build_object('id', v.id, 'code', v.code, 'tipe', v.tipe, 'nilai', v.nilai, 'is_active', v.is_active, 'valid_from', v.valid_from, 'valid_until', v.valid_until,
         'max_potongan', v.max_potongan, 'min_belanja', v.min_belanja, 'boleh_gabung_promo', v.boleh_gabung_promo, 'customer_id', v.customer_id, 'category_id', v.category_id),
      'kampanye', jsonb_build_object('code', cc.code, 'voucher_code', v.code, 'promo_id', cc.promo_id, 'is_active', cc.is_active, 'max_uses', cc.max_uses)) order by cc.code)
    from public.loyalti_grooming_voucher lv join public.vouchers v on v.id = lv.voucher_id join public.campaign_codes cc on cc.id = lv.campaign_code_id
   where lv.customer_id = p_customer
     and ((v_kode = '' and lv.status = 'aktif' and v.is_active and cc.is_active) or (v_kode <> '' and (upper(cc.code) = v_kode or upper(btrim(v.code)) = v_kode)))), '[]'::jsonb);
end $$;

-- 4d2. JUMLAH potongan kode loyalti untuk keranjang ini (aplikasi memakainya agar diskon nota PAS dengan yang diwajibkan trigger komit; satu penggolong: lg_norm_baris + lg_klasifikasi).
-- p_lines: [{item_id, qty, harga, diskon_persen, promo_discount, item_discount_value, item_discount_type, promo_id}]. Hanya info, tidak menulis, tidak mengunci; penegakan tetap di trigger komit.
create function public.loyalti_grooming_potongan(p_kode text, p_customer uuid, p_branch uuid, p_lines jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare lv public.loyalti_grooming_voucher; st public.loyalti_grooming_setting; v_kode text := upper(btrim(coalesce(p_kode, ''))); v_lines jsonb; v_dv numeric;
begin
  perform admin_online_private.deny_admin_online();
  if auth.uid() is null or clinic_private.lg_peran() is null then raise exception 'LG_AKSES: perlu login akun aktif' using errcode = '42501'; end if;
  if p_branch is null or not public.user_can_access_branch(p_branch) then raise exception 'LG_AKSES: tidak boleh membuka cabang ini' using errcode = '42501'; end if;
  if jsonb_typeof(coalesce(p_lines, 'null'::jsonb)) <> 'array' or jsonb_array_length(p_lines) > 200 then raise exception 'LG_BARIS: baris keranjang tidak valid' using errcode = 'P0001'; end if;
  select x.* into lv from public.loyalti_grooming_voucher x
   where x.kode = v_kode or x.voucher_id in (select v.id from public.vouchers v where upper(btrim(v.code)) = v_kode) limit 1;
  if lv.id is null then return jsonb_build_object('loyalti', false); end if;
  select * into st from public.loyalti_grooming_setting where id = 1;
  select coalesce(jsonb_agg(clinic_private.lg_norm_baris(p_branch, clinic_private.lg_hari_ini(), (l.value ->> 'item_id')::uuid, (l.value ->> 'qty')::numeric, (l.value ->> 'harga')::numeric,
           (l.value ->> 'diskon_persen')::numeric, (l.value ->> 'promo_discount')::numeric, (l.value ->> 'item_discount_value')::numeric, l.value ->> 'item_discount_type', (l.value ->> 'promo_id')::uuid)
           || jsonb_build_object('baris', l.ord) order by l.ord), '[]'::jsonb) into v_lines
    from jsonb_array_elements(p_lines) with ordinality as l(value, ord) where (l.value ->> 'item_id')::uuid = any (st.item_hitung);
  select (x ->> 'nilai_gratis')::numeric into v_dv from clinic_private.lg_klasifikasi(v_lines, clinic_private.lg_hari_ini(), true, lv.nilai) k, lateral to_jsonb(k) x where x ->> 'jenis' = 'tebus';
  return jsonb_build_object('loyalti', true, 'kode', lv.kode, 'customer_id', lv.customer_id, 'potongan', coalesce(v_dv, 0), 'baris', (select x ->> 'baris' from clinic_private.lg_klasifikasi(v_lines, clinic_private.lg_hari_ini(), true, lv.nilai) k, lateral to_jsonb(k) x where x ->> 'jenis' = 'tebus' limit 1));
end $$;

-- 4e. Batalkan voucher loyalti (Owner / Admin). Voucher yang SUDAH ditebus tidak dapat dibatalkan (batalkan dokumennya lewat void).
create function public.loyalti_grooming_batalkan(p_kode text, p_alasan text, p_request_key text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare lv public.loyalti_grooming_voucher; v_prev jsonb; v_kode text := upper(btrim(coalesce(p_kode, '')));
begin
  perform admin_online_private.deny_admin_online();
  if auth.uid() is null or clinic_private.lg_peran() not in ('OWNER', 'ADMIN') then raise exception 'LG_AKSES: membatalkan voucher loyalti hanya untuk Owner atau Admin' using errcode = '42501'; end if;
  if p_request_key is null or length(btrim(p_request_key)) < 8 or length(p_request_key) > 120 then raise exception 'LG_KUNCI: kunci permintaan tidak valid' using errcode = 'P0001'; end if;
  if p_alasan is null or length(btrim(p_alasan)) < 5 or length(p_alasan) > 300 then raise exception 'LG_ALASAN: alasan pembatalan wajib (5-300 karakter)' using errcode = 'P0001'; end if;
  select a.sesudah into v_prev from public.loyalti_grooming_audit a where a.request_key = p_request_key;
  if found then return jsonb_build_object('ulang', true, 'voucher', v_prev); end if;
  select x.* into lv from public.loyalti_grooming_voucher x where x.kode = v_kode;
  if lv.id is null then raise exception 'LG_VOUCHER_TIDAK_ADA: kode voucher loyalti tidak ditemukan' using errcode = 'P0001'; end if;
  perform 1 from public.campaign_codes cc where cc.id = lv.campaign_code_id for update;   -- urutan kunci (m1): HANYA baris kode voucher ini, sebelum kunci pemilik; tidak menunggu baris kode lain (lihat lg_sinkron)
  perform pg_advisory_xact_lock(hashtextextended('lg:' || lv.customer_id::text, 0));
  select x.* into lv from public.loyalti_grooming_voucher x where x.id = lv.id for update;
  if lv.status = 'batal' then raise exception 'LG_VOUCHER_BATAL: voucher sudah dibatalkan' using errcode = 'P0001'; end if;
  if exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t)) then
    raise exception 'LG_VOUCHER_SUDAH_DIPAKAI: voucher sudah ditebus; batalkan dokumen penebusnya (void), bukan voucher' using errcode = 'P0001';
  end if;
  perform clinic_private.lg_izin_pasang();
  update public.loyalti_grooming_voucher set status = 'batal', batal_at = clock_timestamp(), batal_oleh = auth.uid(), batal_alasan = left(btrim(p_alasan), 300) where id = lv.id;
  update public.loyalti_grooming_voucher_stempel set aktif = false where voucher_id = lv.id and aktif;
  update public.vouchers set is_active = false where id = lv.voucher_id and is_active;
  update public.campaign_codes set is_active = false where id = lv.campaign_code_id and is_active;
  perform clinic_private.lg_izin_hapus();
  insert into public.loyalti_grooming_audit(actor, aksi, request_key, sebelum, sesudah)
    values (auth.uid(), 'batal_voucher', p_request_key, jsonb_build_object('kode', lv.kode, 'status', lv.status), jsonb_build_object('kode', lv.kode, 'status', 'batal', 'alasan', left(btrim(p_alasan), 300)));
  return jsonb_build_object('ulang', false, 'voucher', jsonb_build_object('kode', lv.kode, 'status', 'batal'));
end $$;

-- 4f. Pengaturan (hanya Owner / Admin / Admin Umum).
create function public.loyalti_grooming_baca_setting() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare st public.loyalti_grooming_setting; v_flag boolean;
begin
  perform admin_online_private.deny_admin_online();
  if auth.uid() is null or not public.is_promo_manager() then raise exception 'LG_AKSES: pengaturan grooming loyalti hanya untuk Owner, Admin, Admin Umum' using errcode = '42501'; end if;
  select * into st from public.loyalti_grooming_setting where id = 1;
  v_flag := public.promo_release_enabled('loyalti_grooming');
  return jsonb_build_object('flag_rilis', v_flag, 'aktif', st.aktif, 'berlaku', v_flag and st.aktif, 'ambang', st.ambang, 'kedaluwarsa_hari', st.kedaluwarsa_hari, 'tanggal_mulai', st.tanggal_mulai,
    'voucher_hari', st.voucher_hari, 'periode_kecuali', st.periode_kecuali, 'nilai_min_stempel', st.nilai_min_stempel, 'updated_at', st.updated_at,
    'item_hitung', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'kode', i.code, 'nama', i.name, 'harga', i.sell_price) order by i.name), '[]'::jsonb) from public.items i where i.id = any (st.item_hitung)),
    'item_gratis', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'kode', i.code, 'nama', i.name, 'harga', i.sell_price) order by i.name), '[]'::jsonb) from public.items i where i.id = any (st.item_gratis)),
    'promo_kecuali', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'nama', p.name, 'dari', p.valid_from, 'sampai', p.valid_until, 'aktif', p.is_active) order by p.name), '[]'::jsonb) from public.promos p where p.id = any (st.promo_kecuali)),
    'kandidat_item', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'kode', i.code, 'nama', i.name, 'harga', i.sell_price, 'kategori', c.name) order by c.name, i.name), '[]'::jsonb)
                       from public.items i join public.item_categories c on c.id = i.category_id where i.item_type = 'Jasa' and i.is_active and c.name in ('ANJING', 'KUCING', 'GROOMING')),
    'kandidat_promo', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'nama', p.name, 'dari', p.valid_from, 'sampai', p.valid_until, 'aktif', p.is_active) order by p.name, p.valid_from), '[]'::jsonb)
                       from public.promos p where p.name ilike '%groom%' or p.name ilike '%b1g1%' or p.id = any (st.promo_kecuali)),
    'riwayat', (select coalesce(jsonb_agg(jsonb_build_object('at', a.at, 'aksi', a.aksi, 'oleh', (select pr.full_name from public.profiles pr where pr.id = a.actor), 'sebelum', a.sebelum, 'sesudah', a.sesudah) order by a.at desc), '[]'::jsonb)
                from (select * from public.loyalti_grooming_audit order by at desc limit 20) a));
end $$;

create function public.loyalti_grooming_simpan(p_data jsonb, p_request_key text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare st public.loyalti_grooming_setting; v_old jsonb; v_new jsonb; k text; v_prev jsonb; v_hit uuid[]; v_gr uuid[]; v_pk uuid[]; v_per jsonb; e jsonb; v_n integer; v_aktif boolean; v_amb integer; v_hari integer; v_mulai date; v_min numeric; v_vh integer;
begin
  perform admin_online_private.deny_admin_online();
  if auth.uid() is null or not public.is_promo_manager() then raise exception 'LG_AKSES: pengaturan grooming loyalti hanya untuk Owner, Admin, Admin Umum' using errcode = '42501'; end if;
  if p_request_key is null or length(btrim(p_request_key)) < 8 or length(p_request_key) > 120 then raise exception 'LG_KUNCI: kunci permintaan tidak valid' using errcode = 'P0001'; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then raise exception 'LG_DATA: data pengaturan tidak valid' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtextextended('lg-setting', 0));
  select a.sesudah into v_prev from public.loyalti_grooming_audit a where a.request_key = p_request_key;
  if found then return jsonb_build_object('ulang', true, 'setting', v_prev); end if;
  for k in select jsonb_object_keys(p_data) loop
    if k not in ('aktif', 'ambang', 'kedaluwarsa_hari', 'tanggal_mulai', 'item_hitung', 'item_gratis', 'promo_kecuali', 'periode_kecuali', 'nilai_min_stempel', 'voucher_hari') then
      raise exception 'LG_KUNCI: kolom "%" tidak dikenal', k using errcode = 'P0001';
    end if;
  end loop;
  select * into st from public.loyalti_grooming_setting where id = 1 for update;
  v_old := to_jsonb(st) - 'updated_at' - 'updated_by';
  begin
    v_aktif := case when p_data ? 'aktif' then (p_data ->> 'aktif')::boolean else st.aktif end;
    v_amb := case when p_data ? 'ambang' then (p_data ->> 'ambang')::integer else st.ambang end;
    v_hari := case when p_data ? 'kedaluwarsa_hari' then (p_data ->> 'kedaluwarsa_hari')::integer else st.kedaluwarsa_hari end;
    v_mulai := case when p_data ? 'tanggal_mulai' then (p_data ->> 'tanggal_mulai')::date else st.tanggal_mulai end;
    v_min := case when p_data ? 'nilai_min_stempel' then (p_data ->> 'nilai_min_stempel')::numeric else st.nilai_min_stempel end;
    v_vh := case when p_data ? 'voucher_hari' then (p_data ->> 'voucher_hari')::integer else st.voucher_hari end;
  exception when others then
    raise exception 'LG_DATA: nilai pengaturan tidak valid (%)', sqlerrm using errcode = 'P0001';
  end;
  if v_amb is null or v_amb not between 2 and 100 then raise exception 'LG_AMBANG: ambang harus 2 sampai 100' using errcode = 'P0001'; end if;
  if v_hari is null or v_hari not between 30 and 3650 then raise exception 'LG_HARI: masa kartu harus 30 sampai 3650 hari' using errcode = 'P0001'; end if;
  if v_vh is not null and v_vh not between 1 and 3650 then raise exception 'LG_VOUCHER_HARI: masa berlaku voucher harus 1 sampai 3650 hari (kosong = sampai akhir masa kartu)' using errcode = 'P0001'; end if;
  if v_mulai is null or v_mulai > clinic_private.lg_hari_ini() + 1 then raise exception 'LG_MULAI: tanggal mulai tidak boleh di masa depan' using errcode = 'P0001'; end if;
  if v_aktif is null then raise exception 'LG_DATA: sakelar aktif tidak valid' using errcode = 'P0001'; end if;
  if v_min is null or v_min < 0 or v_min > 100000000 then raise exception 'LG_MINIMUM: nilai minimum per stempel harus 0 sampai 100000000' using errcode = 'P0001'; end if;
  -- tanpa minimum, stempel dapat ditimbun dengan baris bernilai receh; program tidak boleh aktif (atau tetap aktif) dengan minimum 0.
  if v_aktif and round(v_min, 2) <= 0 then raise exception 'LG_MINIMUM_WAJIB: nilai minimum per stempel (Rp) wajib lebih dari 0 agar program boleh aktif' using errcode = 'P0001'; end if;
  -- tanggal mulai harus DIKIRIM EKSPLISIT saat program diaktifkan (bawaan = hari pasang migrasi; tidak boleh jadi tanggal mulai diam-diam).
  if v_aktif and not st.aktif and not (p_data ? 'tanggal_mulai') then raise exception 'LG_MULAI_WAJIB: tanggal mulai program wajib diisi saat mengaktifkan (tidak ada tanggal bawaan)' using errcode = 'P0001'; end if;
  v_hit := case when p_data ? 'item_hitung' then coalesce((select array_agg(distinct x::uuid) from jsonb_array_elements_text(p_data -> 'item_hitung') x), '{}') else st.item_hitung end;
  v_gr := case when p_data ? 'item_gratis' then coalesce((select array_agg(distinct x::uuid) from jsonb_array_elements_text(p_data -> 'item_gratis') x), '{}') else st.item_gratis end;
  v_pk := case when p_data ? 'promo_kecuali' then coalesce((select array_agg(distinct x::uuid) from jsonb_array_elements_text(p_data -> 'promo_kecuali') x), '{}') else st.promo_kecuali end;
  if cardinality(v_hit) > 100 or cardinality(v_gr) > 100 or cardinality(v_pk) > 100 then raise exception 'LG_DAFTAR: daftar terlalu panjang (maks 100)' using errcode = 'P0001'; end if;
  select count(*) into v_n from public.items i where i.id = any (v_hit || v_gr) and i.item_type = 'Jasa';
  if v_n <> cardinality(array(select distinct x from unnest(v_hit || v_gr) x)) then raise exception 'LG_ITEM: semua item harus ada dan berjenis Jasa' using errcode = 'P0001'; end if;
  if exists (select 1 from unnest(v_gr) g where not (g = any (v_hit))) then raise exception 'LG_ITEM: item gratis harus termasuk item yang dihitung' using errcode = 'P0001'; end if;
  select count(*) into v_n from public.promos p where p.id = any (v_pk);
  if v_n <> cardinality(v_pk) then raise exception 'LG_PROMO: ada promo dikecualikan yang tidak ditemukan' using errcode = 'P0001'; end if;
  v_per := case when p_data ? 'periode_kecuali' then p_data -> 'periode_kecuali' else st.periode_kecuali end;
  if jsonb_typeof(v_per) <> 'array' or jsonb_array_length(v_per) > 50 then raise exception 'LG_PERIODE: periode tidak valid (maks 50)' using errcode = 'P0001'; end if;
  begin
    v_per := coalesce((select jsonb_agg(jsonb_build_object('dari', (x.value ->> 'dari')::date, 'sampai', (x.value ->> 'sampai')::date, 'catatan', left(coalesce(x.value ->> 'catatan', ''), 200)) order by (x.value ->> 'dari')::date)
                       from jsonb_array_elements(v_per) x), '[]'::jsonb);
  exception when others then
    raise exception 'LG_PERIODE: tanggal periode tidak valid' using errcode = 'P0001';
  end;
  for e in select x.value from jsonb_array_elements(v_per) x loop
    if (e ->> 'sampai')::date < (e ->> 'dari')::date or (e ->> 'sampai')::date - (e ->> 'dari')::date > 400 then raise exception 'LG_PERIODE: tiap periode harus dari <= sampai dan maksimal 400 hari' using errcode = 'P0001'; end if;
  end loop;
  update public.loyalti_grooming_setting set aktif = v_aktif, ambang = v_amb, kedaluwarsa_hari = v_hari, tanggal_mulai = v_mulai, voucher_hari = v_vh,
         item_hitung = v_hit, item_gratis = v_gr, promo_kecuali = v_pk, periode_kecuali = v_per, nilai_min_stempel = round(v_min, 2), updated_at = now(), updated_by = auth.uid() where id = 1;
  select to_jsonb(s) - 'updated_at' - 'updated_by' into v_new from public.loyalti_grooming_setting s where s.id = 1;
  insert into public.loyalti_grooming_audit(actor, aksi, request_key, sebelum, sesudah) values (auth.uid(), 'simpan', p_request_key, v_old, v_new);
  return jsonb_build_object('ulang', false, 'setting', v_new);
end $$;

-- 4g. Laporan (Owner, Admin, Admin Umum, Finance; per cabang yang boleh dibuka). Tanpa nomor HP. HANYA MEMBACA. Kode LYL ditandai 'loyalti'. Anomali: stempel pendukung voucher yang sudah ditebus gugur,
-- dan dokumen aktif yang membawa kode loyalti tanpa tebus sah. Dokumen lunas yang belum tercatat dilaporkan sebagai 'belum_tercatat' dan dicatat lewat tombol Sinkronkan.
create function public.loyalti_grooming_laporan(p_dari date, p_sampai date, p_cabang uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_role text; v_per jsonb; v_det jsonb; v_belum integer := 0; v_semua boolean; v_anom jsonb;
begin
  perform admin_online_private.deny_admin_online();
  v_role := clinic_private.lg_peran();
  if auth.uid() is null or v_role is null or v_role not in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE') then raise exception 'LG_AKSES: laporan grooming loyalti hanya untuk Owner, Admin, Admin Umum, Finance' using errcode = '42501'; end if;
  if p_dari is null or p_sampai is null or p_sampai < p_dari or p_sampai - p_dari > 800 then raise exception 'LG_TANGGAL: rentang tanggal tidak valid (maks 800 hari)' using errcode = 'P0001'; end if;
  if p_cabang is not null and not public.user_can_access_branch(p_cabang) then raise exception 'LG_AKSES: tidak boleh membuka cabang ini' using errcode = '42501'; end if;
  v_semua := clinic_private.lg_semua_cabang();
  if clinic_private.lg_aktif() then
    select count(*)::integer into v_belum from (
        select i.id from public.invoices i join public.visits v on v.id = i.visit_id, public.loyalti_grooming_setting st
         where st.id = 1 and v.customer_id is not null and v.customer_id <> clinic_private.lg_tamp() and i.voided_at is null and i.paid_status = 'Lunas'
           and (coalesce(i.paid_at, i.created_at) at time zone 'Asia/Jakarta')::date >= greatest(st.tanggal_mulai, p_dari - 1)
           and (p_cabang is null or v.branch_id = p_cabang) and public.user_can_access_branch(v.branch_id)
           and exists (select 1 from public.invoice_items ii where ii.invoice_id = i.id and ii.item_id = any (st.item_hitung)
                        and not exists (select 1 from public.loyalti_grooming_event e where e.sumber = 'klinik' and e.baris_id = ii.id))
        union all
        select s.id from public.sales s, public.loyalti_grooming_setting st
         where st.id = 1 and s.customer_id is not null and s.customer_id <> clinic_private.lg_tamp() and s.voided_at is null and s.payments_finalized_at is not null
           and (s.payments_finalized_at at time zone 'Asia/Jakarta')::date >= greatest(st.tanggal_mulai, p_dari - 1)
           and (p_cabang is null or s.branch_id = p_cabang) and public.user_can_access_branch(s.branch_id)
           and exists (select 1 from public.sale_items si where si.sale_id = s.id and si.item_id = any (st.item_hitung)
                        and not exists (select 1 from public.loyalti_grooming_event e where e.sumber = 'petshop' and e.baris_id = si.id))) d;
  end if;
  select coalesce(jsonb_agg(r order by r.bulan, r.cabang), '[]'::jsonb) into v_per from (
    select to_char(e.tanggal, 'YYYY-MM') as bulan, coalesce(b.name, '(impor/tanpa cabang)') as cabang,
           count(*) filter (where e.jenis = 'stempel') as hitungan, count(*) filter (where e.jenis = 'tebus') as voucher_ditebus, coalesce(sum(e.nilai_gratis), 0) as nilai_ditebus,
           count(*) filter (where e.alasan = 'promo_dikecualikan') as promo_dikecualikan, count(*) filter (where e.alasan = 'periode') as periode_tidak_dihitung,
           (select count(*) from public.loyalti_grooming_voucher lv where to_char(lv.berlaku_dari, 'YYYY-MM') = to_char(e.tanggal, 'YYYY-MM') and lv.branch_id is not distinct from e.branch_id) as voucher_terbit
      from public.loyalti_grooming_event e left join public.branches b on b.id = e.branch_id
     where e.tanggal between p_dari and p_sampai and clinic_private.lg_sah(e)
       and (p_cabang is null or e.branch_id = p_cabang) and (case when e.branch_id is null then v_semua else public.user_can_access_branch(e.branch_id) end)
     group by 1, 2, e.tanggal, e.branch_id) r;
  select coalesce(jsonb_agg(d order by d.terbit, d.kode), '[]'::jsonb) into v_det from (
    select lv.kode, 'loyalti'::text as jenis, c2.name as pemilik, lv.berlaku_dari as terbit, lv.berlaku_sampai, lv.nilai, coalesce(b.name, '(tanpa cabang)') as cabang,
           case when lv.status = 'batal' then 'batal'
                when exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t)) then 'ditebus'
                when lv.berlaku_sampai < clinic_private.lg_hari_ini() then 'kedaluwarsa' else 'aktif' end as status,
           (select max(t.tanggal) from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t)) as ditebus_tanggal,
           (select coalesce(sum(t.nilai_gratis), 0) from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t)) as nilai_ditebus,
           (exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t))
            and exists (select 1 from public.loyalti_grooming_voucher_stempel s join public.loyalti_grooming_event e on e.id = s.event_id where s.voucher_id = lv.id and not clinic_private.lg_sah(e))) as anomali_stempel_batal
      from public.loyalti_grooming_voucher lv left join public.customers c2 on c2.id = lv.customer_id left join public.branches b on b.id = lv.branch_id
     where lv.berlaku_dari between p_dari and p_sampai and (p_cabang is null or lv.branch_id = p_cabang)
       and (case when lv.branch_id is null then v_semua else public.user_can_access_branch(lv.branch_id) end)
     order by lv.berlaku_dari, lv.kode limit 2000) d;
  select jsonb_build_object(
      'stempel_pendukung_batal', (select count(*) from public.loyalti_grooming_voucher lv
          where exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t))
            and exists (select 1 from public.loyalti_grooming_voucher_stempel s join public.loyalti_grooming_event e on e.id = s.event_id where s.voucher_id = lv.id and not clinic_private.lg_sah(e))
            and (case when lv.branch_id is null then v_semua else public.user_can_access_branch(lv.branch_id) end)),
      'kode_tanpa_tebus', (select count(*) from (
          select i.id from public.invoices i join public.visits v on v.id = i.visit_id
           where i.voided_at is null and i.paid_status = 'Lunas' and (i.campaign_code like 'LYL-%' or i.voucher_code like 'LYLV-%') and public.user_can_access_branch(v.branch_id)
             and not exists (select 1 from public.loyalti_grooming_event t where t.dokumen_id = i.id and t.jenis = 'tebus' and clinic_private.lg_sah(t))
          union all
          select s.id from public.sales s
           where s.voided_at is null and s.payments_finalized_at is not null and (s.campaign_code like 'LYL-%' or s.voucher_code like 'LYLV-%') and public.user_can_access_branch(s.branch_id)
             and not exists (select 1 from public.loyalti_grooming_event t where t.dokumen_id = s.id and t.jenis = 'tebus' and clinic_private.lg_sah(t))) z)) into v_anom;
  return jsonb_build_object('aktif', clinic_private.lg_aktif(), 'per_bulan', v_per, 'voucher_rinci', v_det, 'anomali', v_anom, 'belum_tercatat', v_belum);
end $$;

-- Tombol Sinkronkan (Owner/Admin/Admin Umum/Finance): mencatat dokumen lunas yang belum tercatat, sebanyak p_maks pemilik per panggilan (berulang sampai 0). Eksplisit, bukan efek samping membuka laporan.
create function public.loyalti_grooming_sinkron_massal(p_maks integer default 100) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_role text; c record; v_n integer := 0; v_sisa integer;
begin
  perform admin_online_private.deny_admin_online();
  v_role := clinic_private.lg_peran();
  if auth.uid() is null or v_role is null or v_role not in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE') then raise exception 'LG_AKSES: sinkron grooming loyalti hanya untuk Owner, Admin, Admin Umum, Finance' using errcode = '42501'; end if;
  if p_maks is null or p_maks < 1 or p_maks > 500 then raise exception 'LG_BATAS: jumlah pemilik per panggilan harus 1 sampai 500' using errcode = 'P0001'; end if;
  if not clinic_private.lg_aktif() then return jsonb_build_object('aktif', false); end if;
  for c in select x.cid from (
      select distinct v.customer_id cid from public.invoices i join public.visits v on v.id = i.visit_id, public.loyalti_grooming_setting st
       where st.id = 1 and v.customer_id is not null and v.customer_id <> clinic_private.lg_tamp() and i.voided_at is null and i.paid_status = 'Lunas' and public.user_can_access_branch(v.branch_id)
         and (coalesce(i.paid_at, i.created_at) at time zone 'Asia/Jakarta')::date >= st.tanggal_mulai
         and exists (select 1 from public.invoice_items ii where ii.invoice_id = i.id and ii.item_id = any (st.item_hitung)
                      and not exists (select 1 from public.loyalti_grooming_event e where e.sumber = 'klinik' and e.baris_id = ii.id))
      union
      select distinct s.customer_id from public.sales s, public.loyalti_grooming_setting st
       where st.id = 1 and s.customer_id is not null and s.customer_id <> clinic_private.lg_tamp() and s.voided_at is null and s.payments_finalized_at is not null and public.user_can_access_branch(s.branch_id)
         and (s.payments_finalized_at at time zone 'Asia/Jakarta')::date >= st.tanggal_mulai
         and exists (select 1 from public.sale_items si where si.sale_id = s.id and si.item_id = any (st.item_hitung)
                      and not exists (select 1 from public.loyalti_grooming_event e where e.sumber = 'petshop' and e.baris_id = si.id))) x
     order by 1 limit p_maks loop
    perform clinic_private.lg_sinkron(c.cid);
    v_n := v_n + 1;
  end loop;
  select count(*)::integer into v_sisa from (
      select distinct v.customer_id from public.invoices i join public.visits v on v.id = i.visit_id, public.loyalti_grooming_setting st
       where st.id = 1 and v.customer_id is not null and v.customer_id <> clinic_private.lg_tamp() and i.voided_at is null and i.paid_status = 'Lunas' and public.user_can_access_branch(v.branch_id)
         and (coalesce(i.paid_at, i.created_at) at time zone 'Asia/Jakarta')::date >= st.tanggal_mulai
         and exists (select 1 from public.invoice_items ii where ii.invoice_id = i.id and ii.item_id = any (st.item_hitung)
                      and not exists (select 1 from public.loyalti_grooming_event e where e.sumber = 'klinik' and e.baris_id = ii.id))
      union
      select distinct s.customer_id from public.sales s, public.loyalti_grooming_setting st
       where st.id = 1 and s.customer_id is not null and s.customer_id <> clinic_private.lg_tamp() and s.voided_at is null and s.payments_finalized_at is not null and public.user_can_access_branch(s.branch_id)
         and (s.payments_finalized_at at time zone 'Asia/Jakarta')::date >= st.tanggal_mulai
         and exists (select 1 from public.sale_items si where si.sale_id = s.id and si.item_id = any (st.item_hitung)
                      and not exists (select 1 from public.loyalti_grooming_event e where e.sumber = 'petshop' and e.baris_id = si.id))) z;
  return jsonb_build_object('aktif', true, 'pemilik_diproses', v_n, 'pemilik_tersisa', v_sisa);
end $$;

revoke all on function public.loyalti_grooming_catat(text, uuid), public.loyalti_grooming_status(uuid), public.loyalti_grooming_kode(text), public.loyalti_grooming_potongan(text, uuid, uuid, jsonb), public.loyalti_grooming_batalkan(text, text, text),
  public.loyalti_grooming_baca_setting(), public.loyalti_grooming_simpan(jsonb, text), public.loyalti_grooming_laporan(date, date, uuid), public.loyalti_grooming_info(), public.loyalti_grooming_sinkron_massal(integer), public.loyalti_grooming_kode_pemilik(uuid, text) from public, anon, service_role;
grant execute on function public.loyalti_grooming_catat(text, uuid), public.loyalti_grooming_status(uuid), public.loyalti_grooming_kode(text), public.loyalti_grooming_potongan(text, uuid, uuid, jsonb), public.loyalti_grooming_batalkan(text, text, text), public.loyalti_grooming_info(),
  public.loyalti_grooming_baca_setting(), public.loyalti_grooming_simpan(jsonb, text), public.loyalti_grooming_laporan(date, date, uuid), public.loyalti_grooming_sinkron_massal(integer), public.loyalti_grooming_kode_pemilik(uuid, text) to authenticated;

-- ───────────────────────── 5. Trigger baru pada tabel lama (tidak ada fungsi lama yang diubah) ─────────────────────────
-- Dipicu saat dokumen menjadi LUNAS (INSERT langsung lunas, atau UPDATE paid_status/payments_finalized_at menjadi lunas); dijalankan saat COMMIT (semua baris dokumen sudah ada).
create constraint trigger lg_komit_klinik_ins after insert on public.invoices deferrable initially deferred for each row
  when (new.paid_status = 'Lunas' and new.voided_at is null) execute function clinic_private.lg_komit('klinik');
create constraint trigger lg_komit_klinik_upd after update of paid_status on public.invoices deferrable initially deferred for each row
  when (new.paid_status = 'Lunas' and new.voided_at is null and old.paid_status is distinct from new.paid_status) execute function clinic_private.lg_komit('klinik');
create constraint trigger lg_komit_petshop_ins after insert on public.sales deferrable initially deferred for each row
  when (new.payments_finalized_at is not null and new.voided_at is null) execute function clinic_private.lg_komit('petshop');
create constraint trigger lg_komit_petshop_upd after update of payments_finalized_at on public.sales deferrable initially deferred for each row
  when (new.payments_finalized_at is not null and new.voided_at is null and old.payments_finalized_at is null) execute function clinic_private.lg_komit('petshop');
-- Putaran 6: (M1) koreksi tagihan Lunas+correction_pending (hasil terbit ulang) yang TETAP Lunas: baris diganti tanpa perubahan paid_status, jadi pemicu 'upd' tidak jalan; pemicu ini menjalankan pemeriksaan ketat saat koreksi selesai.
create constraint trigger lg_komit_klinik_edit after update of correction_pending on public.invoices deferrable initially deferred for each row
  when (old.correction_pending and not new.correction_pending and new.paid_status = 'Lunas' and old.paid_status = 'Lunas' and new.voided_at is null) execute function clinic_private.lg_komit('klinik');
-- (M2) kode loyalti pada tagihan klinik yang dibuat belum lunas: harus Lunas saat komit.
create constraint trigger lg_harus_lunas_klinik after insert on public.invoices deferrable initially deferred for each row
  when (new.paid_status is distinct from 'Lunas' and (new.voucher_code is not null or new.campaign_code is not null)) execute function clinic_private.lg_harus_lunas();
-- (m2) batal penerimaan: Lunas -> bukan Lunas menjatuhkan stempel pendukung voucher yang sudah ditebus: hanya Owner/Admin.
create trigger lg_batal_klinik_bayar before update of paid_status on public.invoices for each row
  when (old.paid_status = 'Lunas' and new.paid_status is distinct from 'Lunas') execute function clinic_private.lg_batal_penjaga('klinik', 'dok');
create trigger lg_pemilik_kunci before update of customer_id on public.visits for each row
  when (old.customer_id is distinct from new.customer_id) execute function clinic_private.lg_pemilik_kunci();
create trigger lg_kode_klinik before insert or update of voucher_code, campaign_code on public.invoices for each row execute function clinic_private.lg_kode_penjaga('klinik');
create trigger lg_kode_petshop before insert or update of voucher_code, campaign_code on public.sales for each row execute function clinic_private.lg_kode_penjaga('petshop');
create trigger lg_voucher_baris before update or delete on public.vouchers for each row execute function clinic_private.lg_voucher_baris();
create trigger lg_voucher_baris before insert or update or delete on public.campaign_codes for each row execute function clinic_private.lg_voucher_baris();
create trigger lg_batal_klinik_void before update of voided_at on public.invoices for each row when (old.voided_at is null and new.voided_at is not null) execute function clinic_private.lg_batal_penjaga('klinik', 'dok');
create trigger lg_batal_petshop_void before update of voided_at on public.sales for each row when (old.voided_at is null and new.voided_at is not null) execute function clinic_private.lg_batal_penjaga('petshop', 'dok');
create trigger lg_batal_klinik_refund before insert on public.clinic_refund_items for each row execute function clinic_private.lg_batal_penjaga('klinik', 'baris');
create trigger lg_batal_petshop_retur before insert on public.sales_return_items for each row execute function clinic_private.lg_batal_penjaga('petshop', 'baris');

-- m3 (putaran 6): kode LYL tidak boleh terbaca semua pengguna login lewat select langsung. Kebijakan RESTRICTIVE (menambah syarat pada kebijakan baca lama 'true'): baris LYL hanya untuk Owner, Admin, Admin Umum, Finance
-- (halaman voucher/kampanye/laporan). Layar kasir/klinik/POS membaca kode pemilik terpilih lewat public.loyalti_grooming_kode_pemilik. Fungsi database SECURITY DEFINER (mesin kode kampanye lama, trigger komit) tidak terpengaruh.
create policy lg_lyl_baca_vouchers on public.vouchers as restrictive for select to authenticated
  using (code not like 'LYLV-%' or exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active and p.role::text in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE')));
create policy lg_lyl_baca_campaign_codes on public.campaign_codes as restrictive for select to authenticated
  using (code not like 'LYL-%' or exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active and p.role::text in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE')));

-- ───────────────────────── 6. Pemeriksaan pemasangan ─────────────────────────
do $check$
declare t text; f text;
begin
  foreach t in array array['loyalti_grooming_setting', 'loyalti_grooming_event', 'loyalti_grooming_audit', 'loyalti_grooming_voucher', 'loyalti_grooming_voucher_stempel'] loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then raise exception 'LG_CHECK: RLS % mati', t; end if;
    if has_table_privilege('authenticated', 'public.' || t, 'select') or has_table_privilege('anon', 'public.' || t, 'select')
       or has_table_privilege('authenticated', 'public.' || t, 'insert') or has_table_privilege('service_role', 'public.' || t, 'select') then
      raise exception 'LG_CHECK: klien masih punya hak langsung atas %', t; end if;
  end loop;
  if has_table_privilege('authenticated', 'clinic_private.lg_izin', 'select') or has_table_privilege('authenticated', 'clinic_private.lg_izin', 'insert') then raise exception 'LG_CHECK: tabel izin dapat diakses klien'; end if;
  foreach f in array array['clinic_private.lg_aktif()', 'clinic_private.lg_sinkron(uuid,uuid)', 'clinic_private.lg_kartu(uuid,date)', 'clinic_private.lg_kolam(uuid,date)', 'clinic_private.lg_proses_dok(text,uuid,uuid,uuid,uuid,timestamptz,boolean)',
      'clinic_private.lg_promo_cap(uuid,uuid,numeric,numeric,date,uuid[])', 'clinic_private.lg_semua_cabang()', 'clinic_private.lg_klasifikasi(jsonb,date,boolean,numeric)',
      'clinic_private.lg_norm_baris(uuid,date,uuid,numeric,numeric,numeric,numeric,numeric,text,uuid)', 'clinic_private.lg_komit()', 'clinic_private.lg_pemilik_kunci()', 'clinic_private.lg_terbit(uuid)',
      'clinic_private.lg_rekonsiliasi(uuid)', 'clinic_private.lg_tebus_cek(public.loyalti_grooming_voucher,uuid,timestamptz,uuid)', 'clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher,text,uuid,uuid,uuid,numeric)',
      'clinic_private.lg_voucher_dok(text,uuid)', 'clinic_private.lg_kode_penjaga()', 'clinic_private.lg_voucher_baris()', 'clinic_private.lg_batal_penjaga()', 'clinic_private.lg_izin_pasang()', 'clinic_private.lg_izin_hapus()', 'clinic_private.lg_harus_lunas()',
      'clinic_private.lg_dibawa_dok(public.loyalti_grooming_voucher)'] loop
    if has_function_privilege('authenticated', f::regprocedure, 'execute') or has_function_privilege('anon', f::regprocedure, 'execute') then
      raise exception 'LG_CHECK: fungsi internal % dapat dipanggil klien', f; end if;
  end loop;
  foreach f in array array['public.loyalti_grooming_catat(text,uuid)', 'public.loyalti_grooming_status(uuid)', 'public.loyalti_grooming_kode(text)', 'public.loyalti_grooming_potongan(text,uuid,uuid,jsonb)', 'public.loyalti_grooming_batalkan(text,text,text)', 'public.loyalti_grooming_baca_setting()',
      'public.loyalti_grooming_simpan(jsonb,text)', 'public.loyalti_grooming_laporan(date,date,uuid)', 'public.loyalti_grooming_info()', 'public.loyalti_grooming_sinkron_massal(integer)', 'public.loyalti_grooming_kode_pemilik(uuid,text)'] loop
    if has_function_privilege('anon', f::regprocedure, 'execute') or not has_function_privilege('authenticated', f::regprocedure, 'execute') then
      raise exception 'LG_CHECK: hak fungsi publik % salah', f; end if;
    if position('deny_admin_online' in pg_get_functiondef(f::regprocedure)) = 0 then raise exception 'LG_CHECK: % tanpa penjaga admin online', f; end if;
  end loop;
  if (select count(*) from pg_trigger where tgname in ('lg_komit_klinik_ins', 'lg_komit_klinik_upd', 'lg_komit_petshop_ins', 'lg_komit_petshop_upd', 'lg_komit_klinik_edit', 'lg_harus_lunas_klinik') and tgdeferrable and tginitdeferred and not tgisinternal) <> 6
     or (select count(*) from pg_trigger where tgname = 'lg_pemilik_kunci' and tgrelid = 'public.visits'::regclass) <> 1
     or (select count(*) from pg_trigger where tgname in ('lg_kode_klinik', 'lg_kode_petshop', 'lg_voucher_baris', 'lg_batal_klinik_void', 'lg_batal_petshop_void', 'lg_batal_klinik_refund', 'lg_batal_petshop_retur', 'lg_batal_klinik_bayar') and not tgisinternal) <> 9 then
    raise exception 'LG_CHECK: trigger pencatatan dalam transaksi / penjaga voucher belum terpasang'; end if;
  if position('LG_VOUCHER_TERKUNCI' in pg_get_functiondef('clinic_private.lg_voucher_baris()'::regprocedure)) = 0 or position('lg_izin' in pg_get_functiondef('clinic_private.lg_voucher_baris()'::regprocedure)) = 0 then
    raise exception 'LG_CHECK: penjaga baris voucher tidak lengkap'; end if;
  if (select count(*) from pg_policy where polname in ('lg_lyl_baca_vouchers', 'lg_lyl_baca_campaign_codes') and not polpermissive and polcmd = 'r') <> 2 then raise exception 'LG_CHECK: kebijakan baca kode LYL belum terpasang'; end if;
  if (select enabled from public.promo_release_flags where flag = 'loyalti_grooming') is distinct from false then raise exception 'LG_CHECK: flag loyalti_grooming harus MATI saat pasang'; end if;
  if (select count(*) from public.loyalti_grooming_setting) <> 1 or exists (select 1 from public.loyalti_grooming_setting s where s.aktif or cardinality(s.item_hitung) + cardinality(s.item_gratis) + cardinality(s.promo_kecuali) > 0 or s.ambang <> 6 or s.kedaluwarsa_hari <> 180 or s.nilai_min_stempel <> 0 or s.voucher_hari is not null) then
    raise exception 'LG_CHECK: pengaturan awal salah (harus MATI, ambang 6, 180 hari, daftar kosong, masa voucher = masa kartu)'; end if;
  if exists (select 1 from public.loyalti_grooming_event) or exists (select 1 from public.loyalti_grooming_audit) or exists (select 1 from public.loyalti_grooming_voucher) then raise exception 'LG_CHECK: tabel data harus kosong saat pasang'; end if;
end $check$;

-- Katalog sub-menu Akses Grup (dua halaman baru). Hanya menambah baris katalog; tidak ada kebijakan peran yang berubah.
-- Peran tanpa kebijakan sub-menu otomatis bisa membuka; peran yang sub-menunya dipilih satu-satu tidak otomatis mendapat akses.
-- Batal: delete from role_settings_private.submenu_catalog where id in ('pengaturan.grooming-loyalti','laporan.grooming-loyalti');
insert into role_settings_private.submenu_catalog(id,module_id) values
('pengaturan.grooming-loyalti','pengaturan'),
('laporan.grooming-loyalti','laporan')
on conflict (id) do nothing;

-- Pagar Admin Online (#549): fungsi SECURITY DEFINER baru diberi penjaga deny_admin_online() dan tabel baru diberi pagar baca/tulis. Idempotent.
select admin_online_private.guard_all();
select admin_online_private.fence_all();
