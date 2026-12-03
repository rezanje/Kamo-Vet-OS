-- GROOMING LOYALTI (Andri 3 Des 2026): tiap grooming ke-N milik OWNER yang sama (hewan mana pun) GRATIS. Ambang bisa diatur (bawaan 6); kartu berlaku 180 hari sejak STEMPEL PERTAMA (bisa diatur).
-- Apply as ONE transaction (file ini sengaja tanpa begin/commit sendiri). Semua objek baru kecuali: (a) satu CHECK constraint (promo_release_flags_flag_check) diperlebar satu nilai,
-- (b) satu fungsi lama ditambal berjangkar (clinic_private.discount_explained_cap: ditambah batas gratis loyalti), (c) satu baris flag (loyalti_grooming, MATI) dan satu baris pengaturan (MATI, daftar item KOSONG).
-- Tidak ada pengisian data lama. Rilis ini TIDAK mengimpor apa pun.
-- PUTARAN REVIEW 2: batas gratis kini terikat pada BARIS gratis pada tiga penjaga diskon, bukan sekadar nilai diskon nota; klasifikasi tidak lagi bergantung pada bukti promo yang ditulis terlambat.
-- PUTARAN REVIEW 4 (akar masalah: izin gratis dihitung dari kartu saat otorisasi, buku besar ditulis belakangan dengan aturan/waktu lain): (1) SATU penggolong (lg_norm_baris + lg_klasifikasi) dipakai rencana, penjaga diskon
--   dan buku besar; (2) buku besar dicatat DI DALAM transaksi pembayaran (trigger kendala ditunda) dan gratis tidak sah membatalkan transaksi bagi peran tanpa izin diskon manual; (3) waktu buku besar monoton per pemilik,
--   struk petshop memakai waktu BAYAR; (4) pemilik kunjungan terkunci setelah tercatat; (5) gratis_tidak_sah tetap memakai stempel kartu; (6) urutan kunci seragam (baris pelanggan, lalu kunci loyalti).
--
-- ATURAN (lihat DESIGN.md): stempel = satu grooming (satu hewan) pada dokumen lunas yang tidak batal; kartu dibuka stempel pertama dan hangus setelah kedaluwarsa_hari;
-- jumlah gratis dalam satu pembayaran F = floor((S+m)/N) (S stempel di kartu, m grooming terhitung di pembayaran itu); yang gratis = F baris termurah dari daftar item gratis tanpa promo lain;
-- tiap gratis memakai N-1 stempel tertua. Status kartu dihitung ulang dari buku besar (event yang dokumennya masih lunas dan tidak batal/refund), jadi batal/refund otomatis mengurangi hitungan.
-- Dokumen disinkron OLEH DATABASE dari data tersimpan (bukan angka klien); sinkron malas membuat panggilan 'catat' yang gagal tidak menghilangkan hitungan.
--
-- ROLLBACK (sebelum ada data nyata): drop function public.loyalti_grooming_*, clinic_private.lg_*, public.guard_loyalti_grooming_event; drop table loyalti_grooming_event/audit/setting;
--   delete from promo_release_flags where flag='loyalti_grooming'; kembalikan check constraint flag; pulihkan discount_explained_cap dari ROLLBACK.sql (definisi hosted sebelum migrasi).
set local lock_timeout = '5s';

-- ───────────────────────── 0. Pagar prasyarat (gagal tertutup) ─────────────────────────
do $guard$
declare v_nama text;
begin
  if to_regclass('public.loyalti_grooming_setting') is not null or to_regprocedure('public.loyalti_grooming_status(uuid)') is not null then
    raise exception 'LG_PRECONDITION: objek grooming loyalti sudah ada; periksa urutan migrasi';
  end if;
  if to_regclass('public.invoices') is null or to_regclass('public.invoice_items') is null or to_regclass('public.visits') is null or to_regclass('public.sales') is null
     or to_regclass('public.sale_items') is null or to_regclass('public.invoice_promo_lines') is null or to_regclass('public.clinic_refund_items') is null
     or to_regclass('public.sales_return_items') is null or to_regclass('public.sales_returns') is null or to_regclass('public.customers') is null
     or to_regclass('public.promo_release_flags') is null or to_regclass('public.promos') is null or to_regclass('public.items') is null or to_regclass('public.branches') is null
     or to_regprocedure('public.promo_release_enabled(text)') is null or to_regprocedure('public.is_promo_manager()') is null
     or to_regprocedure('public.user_can_access_branch(uuid)') is null or to_regprocedure('admin_online_private.deny_admin_online()') is null
     or to_regprocedure('admin_online_private.guard_all()') is null or to_regprocedure('admin_online_private.fence_all()') is null
     or to_regprocedure('clinic_private.discount_explained_cap(uuid,uuid,text,text,numeric,numeric,jsonb,text)') is null then
    raise exception 'LG_PRECONDITION: prasyarat tidak lengkap; periksa urutan migrasi';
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
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into public.loyalti_grooming_setting(id) values (1);

create table public.loyalti_grooming_event (
  id uuid primary key default gen_random_uuid(),
  -- M-4 (review 3): TANPA foreign key ke customers. FK membuat INSERT event mengambil kunci key-share pada baris pelanggan SESUDAH kunci advisory pemilik, sedangkan
  -- finalize_pos_sale memegang baris pelanggan FOR UPDATE lebih dulu lalu meminta kunci advisory: urutan terbalik = deadlock. Tanpa FK satu-satunya kunci loyalti adalah advisory per pemilik.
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
  jenis text not null check (jenis in ('stempel', 'gratis', 'abaikan')),
  alasan text,
  harga numeric(15, 2) not null default 0 check (harga >= 0),
  nilai_gratis numeric(15, 2) not null default 0 check (nilai_gratis >= 0),
  kunci_impor text,
  batal_at timestamptz,
  batal_oleh uuid,
  batal_alasan text,
  dibuat_oleh uuid,
  created_at timestamptz not null default clock_timestamp(),
  check (sumber = 'impor' or (dokumen_id is not null and baris_id is not null)),
  check (jenis <> 'gratis' or nilai_gratis >= 0),
  check (jenis = 'gratis' or nilai_gratis = 0),
  check (jenis <> 'abaikan' or alasan is not null)
);
create unique index loyalti_grooming_event_baris_unik on public.loyalti_grooming_event (sumber, baris_id, unit_ke) where baris_id is not null;
create unique index loyalti_grooming_event_impor_unik on public.loyalti_grooming_event (kunci_impor) where kunci_impor is not null;
create index loyalti_grooming_event_cust_idx on public.loyalti_grooming_event (customer_id, waktu);
create index loyalti_grooming_event_dok_idx on public.loyalti_grooming_event (dokumen_id);
create index loyalti_grooming_event_tgl_idx on public.loyalti_grooming_event (tanggal, branch_id);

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
revoke all on public.loyalti_grooming_setting, public.loyalti_grooming_event, public.loyalti_grooming_audit from public, anon, authenticated, service_role;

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

-- ───────────────────────── 3. Fungsi internal (clinic_private; tidak dapat dipanggil klien) ─────────────────────────
create function clinic_private.lg_tamp() returns uuid language sql immutable set search_path = '' as $$
  select '99516b73-4075-4a08-8a10-2c404fe71cac'::uuid $$;

create function clinic_private.lg_hari_ini() returns date language sql stable set search_path = '' as $$
  select (now() at time zone 'Asia/Jakarta')::date $$;

-- M-3 (review 3, pertahanan berlapis): program hanya BERLAKU bila flag hidup, sakelar hidup DAN nilai minimum per stempel > 0 (loyalti_grooming_simpan juga menolak mengaktifkan tanpa minimum).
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

-- Potongan yang DIBENARKAN promo master pada satu baris (salinan promo_line_cap + penyaring daftar promo opsional). Dipakai klasifikasi tanpa bergantung pada
-- bukti promo (invoice_promo_lines) yang ditulis aplikasi SESUDAH posting. B-1 (review 3): bukti itu bisa ditulis STAFF dengan promo_id sembarang, jadi TIDAK dipercaya sama sekali;
-- klasifikasi hanya memakai master promo pada TANGGAL DOKUMEN (is_active sekarang tidak dipakai: promo yang kini dinonaktifkan tetapi berlaku pada tanggal itu tetap dikenali).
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

-- Apakah event masih sah: belum dibatalkan dan dokumen asalnya masih lunas/tidak batal. Event 'stempel' gugur bila barisnya di-refund/diretur. Event 'gratis' dan 'gratis_tidak_sah' (jenis 'abaikan', baris bernilai Rp0) TIDAK gugur
-- karena refund/retur barisnya (M-2 review 3: mengembalikan baris Rp0 tidak mengembalikan uang apa pun, jadi tidak boleh mengembalikan hak); gratis hanya gugur bila SELURUH dokumen di-void/tidak lagi lunas.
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

create function clinic_private.lg_events_sah(p_customer uuid, p_sebelum timestamptz default null)
returns setof public.loyalti_grooming_event language sql stable security definer set search_path = '' as $$
  select e.* from public.loyalti_grooming_event e
   where e.customer_id = p_customer and (e.jenis in ('stempel', 'gratis') or e.alasan = 'gratis_tidak_sah')
     and (p_sebelum is null or e.waktu <= p_sebelum)
     and (e.sumber = 'impor' or e.tanggal >= (select s.tanggal_mulai from public.loyalti_grooming_setting s where s.id = 1))
     and clinic_private.lg_sah(e) $$;

-- Simulasi kartu: stempel pertama membuka kartu; lewat kedaluwarsa_hari semua stempel hangus; gratis memakai N-1 stempel tertua.
create function clinic_private.lg_kartu(p_customer uuid, p_on date, p_sebelum timestamptz default null)
returns table(stempel integer, mulai date, gratis_total integer) language plpgsql stable security definer set search_path = '' as $$
declare st public.loyalti_grooming_setting; pool date[] := '{}'; e record; n integer; v_gr integer := 0;
begin
  select * into st from public.loyalti_grooming_setting where id = 1;
  for e in select x.* from clinic_private.lg_events_sah(p_customer, p_sebelum) x order by x.waktu, (x.jenis <> 'stempel'), x.created_at, x.id loop
    if cardinality(pool) > 0 and e.tanggal > pool[1] + st.kedaluwarsa_hari then pool := '{}'; end if;
    if e.jenis = 'stempel' then
      pool := pool || e.tanggal;
    else
      -- 'gratis' dan (jaring pengaman R4) 'gratis_tidak_sah': keduanya memakai N-1 stempel tertua; kartu tidak pernah dibiarkan tak terpakai bila gratis sudah diberikan.
      if e.jenis = 'gratis' then v_gr := v_gr + 1; end if;
      n := st.ambang - 1;
      if cardinality(pool) <= n then pool := '{}'; else pool := pool[n + 1:cardinality(pool)]; end if;
    end if;
  end loop;
  if cardinality(pool) > 0 and p_on > pool[1] + st.kedaluwarsa_hari then pool := '{}'; end if;
  return query select cardinality(pool), pool[1], v_gr;
end $$;

-- ═════════ R4 (review 4): SATU penggolong (classifier) untuk rencana, penjaga diskon (lg_cap) DAN buku besar (lg_proses_dok) ═════════
-- Akar masalah review 4 (B-A, B-B, B-C): "gratis" diizinkan dari kartu saat otorisasi, sedangkan buku besar ditulis belakangan (sinkron malas) dengan aturan/waktu yang berbeda.
-- Perbaikan arsitektur: (1) satu penggolong (lg_norm_baris + lg_klasifikasi) dipakai ketiga tempat, (2) buku besar dicatat DI DALAM transaksi pembayaran (trigger kendala ditunda, lg_komit)
-- dan gratis yang tidak sah membatalkan seluruh transaksi bagi peran tanpa izin diskon manual, (3) waktu buku besar monoton (tidak pernah lebih awal dari peristiwa terakhir pemilik) dan struk petshop memakai waktu BAYAR.

-- Satu baris dokumen -> bentuk baku {item, qty, harga, pd (potongan promo), dlain (potongan lain: persen klinik / diskon barang petshop), net, m1 (potongan promo master per unit), bukti, kecuali}.
-- Dipakai identik oleh: baris tersimpan (lg_proses_dok), baris yang sedang diposting (lg_cap) dan baris keranjang (rencana).
create function clinic_private.lg_norm_baris(p_branch uuid, p_tgl date, p_item uuid, p_qty numeric, p_harga numeric, p_dp numeric, p_pd numeric, p_idv numeric, p_idt text, p_pid uuid, p_pids uuid[])
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare st public.loyalti_grooming_setting; v_gross numeric := coalesce(p_qty, 0) * coalesce(p_harga, 0); v_pd numeric := coalesce(p_pd, 0); v_idv numeric := coalesce(p_idv, 0);
        v_dlain numeric; v_prom numeric; v_net numeric; v_bukti boolean; v_kec boolean;
begin
  select * into st from public.loyalti_grooming_setting where id = 1;
  if v_idv > 0 then   -- petshop: diskon bawaan barang menggantikan promo_discount
    v_dlain := least(v_gross, case when p_idt = 'percent' then round(v_gross * v_idv / 100) else v_idv end); v_prom := 0;
  else                -- klinik: diskon persen baris + promo_discount
    v_dlain := v_gross * coalesce(p_dp, 0) / 100.0; v_prom := v_pd;
  end if;
  v_net := v_gross - v_dlain - v_prom;
  v_bukti := p_pid is not null or coalesce(cardinality(p_pids), 0) > 0
             or (v_idv = 0 and v_prom > 0.005 and clinic_private.lg_promo_cap(p_branch, p_item, p_qty, p_harga, p_tgl) >= v_prom - 0.005);
  v_kec := (p_pid is not null and p_pid = any (st.promo_kecuali)) or coalesce(p_pids && st.promo_kecuali, false)
           or (v_idv = 0 and v_prom > 0.005 and cardinality(st.promo_kecuali) > 0 and clinic_private.lg_promo_cap(p_branch, p_item, p_qty, p_harga, p_tgl, st.promo_kecuali) >= v_prom - 0.005);
  return jsonb_build_object('item', p_item, 'qty', p_qty, 'harga', p_harga, 'pd', v_prom, 'dlain', v_dlain, 'net', v_net,
    'm1', clinic_private.lg_promo_cap(p_branch, p_item, 1, p_harga, p_tgl), 'bukti', v_bukti, 'kecuali', v_kec);
end $$;

-- PENGGOLONG TUNGGAL: baris baku -> per UNIT (satu hewan): kelas stempel | klaim | abaikan, lalu jatah gratis (jenis gratis | stempel | abaikan, alasan gratis_tidak_sah bila klaim melebihi jatah).
-- p_s0 = stempel kartu SEBELUM dokumen ini. Baris yang itemnya bukan item_hitung dibuang di sini (satu-satunya tempat).
-- Jatah: g = min(klaim, floor((S0 + stempel + g) / N)) sampai stabil (klaim yang tidak kebagian tidak boleh ikut menambah slot).
create function clinic_private.lg_klasifikasi(p_lines jsonb, p_s0 integer, p_tgl date)
returns table(ord integer, baris text, item uuid, unit integer, harga numeric, kelas text, jenis text, alasan text, nilai_gratis numeric)
language plpgsql stable security definer set search_path = '' as $$
declare st public.loyalti_grooming_setting; v_periode boolean; v_units jsonb; v_nst integer; v_ncl integer; g integer; g2 integer;
begin
  select * into st from public.loyalti_grooming_setting where id = 1;
  v_periode := clinic_private.lg_dalam_periode(p_tgl);
  select coalesce(jsonb_agg(jsonb_build_object('ord', q.ord, 'baris', q.baris, 'item', q.item, 'unit', q.unit, 'harga', q.harga, 'kelas', q.kelas, 'alasan', q.alasan,
                   'pool', q.kelas = 'klaim' or (q.kelas = 'stempel' and q.layak)) order by q.ord, q.unit), '[]'::jsonb) into v_units
    from (select z.ord, z.baris, z.item, u.unit, z.harga,
            -- layak = unit ini BOLEH digratiskan: item daftar gratis, harga > 0, tanpa potongan apa pun (aturan 'yang gratis = baris TERterMURAH yang layak')
            (z.q >= 1 and z.item = any (st.item_gratis) and z.harga > 0 and z.pd <= 0.005 and z.dlain <= 0.005 and not z.kecuali) as layak,
            case when v_periode then 'abaikan' when z.kecuali then 'abaikan' when z.q < 1 then 'abaikan'
                 when u.unit <= z.k then 'klaim'
                 when z.net > 0.005 then case when z.net / greatest(z.qty - z.k, 1) >= st.nilai_min_stempel then 'stempel' else 'abaikan' end
                 else 'abaikan' end as kelas,
            case when v_periode then 'periode' when z.kecuali then 'promo_dikecualikan' when z.q < 1 then 'qty_di_bawah_1'
                 when u.unit <= z.k then null
                 when z.net > 0.005 then case when z.net / greatest(z.qty - z.k, 1) >= st.nilai_min_stempel then null else 'di_bawah_minimum' end
                 else 'gratis_lain' end as alasan
            from (select y.ord, y.baris, y.item, y.harga, y.qty, y.net, y.kecuali, y.q, y.pd, y.dlain,
                         case when y.q < 1 or not (y.item = any (st.item_gratis)) or y.bukti or y.harga <= 0 then 0
                              when y.net <= 0.005 then y.q
                              when y.dlain <= 0.005 and y.pd > 0.005 and y.harga - y.m1 > 0.005 and y.pd - y.q * y.m1 > 0.005
                                   and round((y.pd - y.q * y.m1) / (y.harga - y.m1)) between 1 and y.q
                                   and abs(y.pd - y.q * y.m1 - round((y.pd - y.q * y.m1) / (y.harga - y.m1)) * (y.harga - y.m1)) <= 1 + 0.01 * y.q
                              then round((y.pd - y.q * y.m1) / (y.harga - y.m1))::integer
                              else 0 end as k
                    from (select coalesce((l.value ->> 'ord')::integer, l.ord::integer) as ord, l.value ->> 'baris' as baris, (l.value ->> 'item')::uuid as item, (l.value ->> 'harga')::numeric as harga,
                                 (l.value ->> 'qty')::numeric as qty, (l.value ->> 'net')::numeric as net, (l.value ->> 'kecuali')::boolean as kecuali, (l.value ->> 'bukti')::boolean as bukti,
                                 (l.value ->> 'pd')::numeric as pd, (l.value ->> 'dlain')::numeric as dlain, (l.value ->> 'm1')::numeric as m1,
                                 least(20, floor(coalesce((l.value ->> 'qty')::numeric, 0)))::integer as q
                            from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) with ordinality as l(value, ord)
                           where (l.value ->> 'item')::uuid = any (st.item_hitung)) y) z
            cross join lateral generate_series(1, greatest(1, z.q)) as u(unit)) q;
  select count(*) filter (where x.kelas = 'stempel')::integer, count(*) filter (where x.kelas = 'klaim')::integer into v_nst, v_ncl
    from jsonb_to_recordset(v_units) as x(ord integer, baris text, item uuid, unit integer, harga numeric, kelas text, alasan text, pool boolean);
  g := v_ncl;
  loop
    g2 := least((coalesce(p_s0, 0) + v_nst + g) / st.ambang, v_ncl);
    exit when g2 = g;
    g := g2;
  end loop;
  -- Peringkat kolam (klaim + unit layak): yang gratis hanya g unit TERMURAH di kolam; klaim di luar itu = gratis_tidak_sah (kasir tidak boleh menggratiskan baris yang lebih mahal).
  return query
  select t.ord, t.baris, t.item, t.unit, t.harga, t.kelas,
         case when t.kelas = 'stempel' then 'stempel' when t.kelas = 'klaim' and t.rn <= g then 'gratis' else 'abaikan' end,
         case when t.kelas = 'klaim' and t.rn > g then 'gratis_tidak_sah' when t.kelas = 'klaim' then null else t.alasan end,
         case when t.kelas = 'klaim' and t.rn <= g then t.harga else 0::numeric end
    from (select x.*, case when x.pool then row_number() over (partition by x.pool order by x.harga, (x.kelas <> 'klaim'), x.ord, x.unit) end as rn   -- harga sama = setara: klaim lebih dulu (urutan tersimpan petshop bisa acak)
            from jsonb_to_recordset(v_units) as x(ord integer, baris text, item uuid, unit integer, harga numeric, kelas text, alasan text, pool boolean)) t
   order by t.ord, t.unit;
end $$;

-- Baris keranjang (bentuk rencana: [{ref,item_id,qty,price,diskon,promo_ids}]) -> baris baku. p_k = jumlah kandidat TERMURAH yang ditandai gratis (promo_discount := harga SATU unit,
-- persis yang dikirim aplikasi). Kandidat = item daftar gratis, tanpa potongan apa pun, tanpa promo, qty >= 1, harga > 0.
create function clinic_private.lg_norm_ui(p_branch uuid, p_tgl date, p_lines jsonb, p_k integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare st public.loyalti_grooming_setting;
begin
  select * into st from public.loyalti_grooming_setting where id = 1;
  return (select coalesce(jsonb_agg(clinic_private.lg_norm_baris(p_branch, p_tgl, r.item, r.qty, r.harga, 0, case when r.rn <= p_k then r.harga else r.diskon end, 0, null, null, r.pids)
                                    || jsonb_build_object('ord', r.ord, 'baris', r.baris, 'cand', r.cand) order by r.ord), '[]'::jsonb)
    from (select y.*, case when y.cand then row_number() over (partition by y.cand order by y.harga, y.ord) end as rn
            from (select x.*, (x.item = any (st.item_gratis) and x.harga > 0 and x.diskon <= 0.005 and cardinality(x.pids) = 0) as cand
                    from (select t.ord::integer as ord, coalesce(nullif(t.val ->> 'ref', ''), t.ord::text) as baris, nullif(t.val ->> 'item_id', '')::uuid as item,
                                 least(20, floor(coalesce(nullif(t.val ->> 'qty', '')::numeric, 1))) as qty, coalesce(nullif(t.val ->> 'price', '')::numeric, 0) as harga,
                                 coalesce(nullif(t.val ->> 'diskon', '')::numeric, 0) as diskon,
                                 coalesce(array(select pi.value::uuid from jsonb_array_elements_text(case when jsonb_typeof(t.val -> 'promo_ids') = 'array' then t.val -> 'promo_ids' else '[]'::jsonb end) pi), '{}'::uuid[]) as pids
                            from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) with ordinality as t(val, ord)
                           where nullif(t.val ->> 'item_id', '')::uuid = any (st.item_hitung)
                             and coalesce(nullif(t.val ->> 'qty', '')::numeric, 1) >= 1) x) y) r);
end $$;

-- Rencana (untuk layar/aplikasi): memilih jumlah gratis k terbesar sehingga penggolong TUNGGAL benar-benar menggolongkan tepat k unit 'gratis' bila k baris termurah ditandai gratis.
-- Jadi rencana == hasil buku besar menurut konstruksi (tidak ada hitungan sendiri).
create function clinic_private.lg_rencana_core(p_customer uuid, p_on date, p_lines jsonb, p_sebelum timestamptz default null, p_branch uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare st public.loyalti_grooming_setting; v_s integer := 0; v_mulai date; v_m integer := 0; v_f integer; v_periode boolean; v_gr jsonb; v_ncand integer; v_base jsonb; v_final jsonb; v_try integer; v_gc integer; v_terhitung jsonb;
begin
  if not clinic_private.lg_aktif() or p_customer is null or p_customer = clinic_private.lg_tamp() then return jsonb_build_object('aktif', false); end if;
  select * into st from public.loyalti_grooming_setting where id = 1;
  select k.stempel, k.mulai into v_s, v_mulai from clinic_private.lg_kartu(p_customer, p_on, p_sebelum) k;
  v_periode := clinic_private.lg_dalam_periode(p_on);
  v_base := clinic_private.lg_norm_ui(p_branch, p_on, p_lines, 0);
  select count(*) filter (where u.kelas in ('stempel', 'klaim'))::integer into v_m from clinic_private.lg_klasifikasi(v_base, v_s, p_on) u;
  select count(*)::integer into v_ncand from jsonb_array_elements(v_base) b where (b.value ->> 'cand')::boolean;
  v_f := (v_s + v_m) / st.ambang;
  v_final := v_base;
  for v_try in reverse least(v_f, v_ncand)..1 loop
    select count(*)::integer into v_gc from clinic_private.lg_klasifikasi(clinic_private.lg_norm_ui(p_branch, p_on, p_lines, v_try), v_s, p_on) u where u.jenis = 'gratis';
    if v_gc = v_try then v_final := clinic_private.lg_norm_ui(p_branch, p_on, p_lines, v_try); exit; end if;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('ref', u.baris, 'ord', u.ord, 'item_id', u.item, 'nilai', u.harga) order by u.harga, u.ord, u.unit), '[]'::jsonb) into v_gr
    from clinic_private.lg_klasifikasi(v_final, v_s, p_on) u where u.jenis = 'gratis';
  select coalesce(jsonb_agg(jsonb_build_object('ref', x.baris, 'qty', x.n) order by x.ord), '[]'::jsonb), coalesce(sum(x.n), 0)::integer into v_terhitung, v_m
    from (select u.baris, u.ord, count(*) as n from clinic_private.lg_klasifikasi(v_final, v_s, p_on) u where u.jenis in ('stempel', 'gratis') group by u.baris, u.ord) x;
  return jsonb_build_object('aktif', true, 'ambang', st.ambang, 'stempel', v_s, 'ke', least(v_s + 1, st.ambang), 'berhak', v_s >= st.ambang - 1,
    'kartu_mulai', v_mulai, 'kartu_berakhir', case when v_mulai is null then null else v_mulai + st.kedaluwarsa_hari end,
    'terhitung_di_pembayaran', v_m, 'jatah_gratis', v_f, 'dipesan_tertunda', 0, 'dalam_periode_tidak_dihitung', v_periode, 'gratis', v_gr,
    'baris_terhitung', v_terhitung);
end $$;

-- Batas ATAS diskon yang dapat dibenarkan jatah loyalti (dipakai penjaga diskon klinik dan petshop). VOLATILE: menyinkron buku besar pemilik lebih dulu di dalam transaksi posting
-- (kunci per pemilik dipegang sampai transaksi posting selesai, jadi dua kasir yang membayar pemilik yang sama bergantian: yang kedua melihat hasil yang pertama).
-- R4: baris yang SEDANG diposting digolongkan oleh penggolong TUNGGAL (lg_klasifikasi) yang sama dengan buku besar (data baris lengkap: lg_pd, lg_dp, lg_idv, lg_idt, lg_pid dikirim penjaga).
-- Kredit HANYA untuk unit yang penggolong tetapkan 'gratis' (otorisasi == buku besar) DAN yang dibukukan GRATIS pada barisnya (booked >= nilai satu unit), sebesar nilai satu unit
-- dikurangi yang sudah dibenarkan promo master pada satu unit itu (tanpa hitung ganda). Diskon header tanpa baris gratis, gratis sebagian, gratis melebihi jatah, atau baris yang
-- buku besar tidak hitung (di bawah minimum, promo master 100%, promo dikecualikan, periode) mendapat kredit 0, sehingga penjaga menolak diskon ketikan yang menyamar sebagai jatah loyalti.
-- M-4 (review 3): kunci per pemilik diambil oleh clinic_private.lg_sinkron (pernyataan PERTAMA yang menyentuh buku besar).
create function clinic_private.lg_cap(p_branch uuid, p_customer uuid, p_lines jsonb, p_on date) returns numeric
language plpgsql volatile security definer set search_path = '' as $$
declare v numeric; v_s0 integer; v_n jsonb;
begin
  if p_customer is null or p_customer = clinic_private.lg_tamp() or not clinic_private.lg_aktif() then return 0; end if;
  -- R4: URUTAN KUNCI seragam = baris pelanggan (FOR UPDATE, seperti finalize_pos_sale petshop) LALU kunci loyalti pemilik. Penjaga klinik mengambil kunci loyalti di tengah transaksi lalu alur klinik lama masih
  -- menyentuh baris pelanggan; tanpa pra-kunci ini petshop (memegang baris pelanggan, meminta kunci loyalti saat KOMIT) dan klinik saling menunggu (RACE-E: deadlock).
  perform 1 from public.customers c where c.id = p_customer for update;
  perform clinic_private.lg_sinkron(p_customer);
  select k.stempel into v_s0 from clinic_private.lg_kartu(p_customer, p_on) k;
  select coalesce(jsonb_agg(clinic_private.lg_norm_baris(p_branch, p_on, g.item, g.qty, g.price, g.dp, g.pd, g.idv, g.idt, g.pid, null) || jsonb_build_object('ord', g.ord, 'baris', g.ord::text) order by g.ord), '[]'::jsonb) into v_n
    from (select t.ord::integer as ord, nullif(t.val ->> 'item_id', '')::uuid as item, coalesce(nullif(t.val ->> 'qty', '')::numeric, 1) as qty, coalesce(nullif(t.val ->> 'price', '')::numeric, 0) as price,
                 case when t.val ->> 'lg_dp' ~ '^[0-9]+(\.[0-9]+)?$' then (t.val ->> 'lg_dp')::numeric else 0 end as dp,
                 case when t.val ->> 'lg_pd' ~ '^[0-9]+(\.[0-9]+)?$' then (t.val ->> 'lg_pd')::numeric else 0 end as pd,
                 case when t.val ->> 'lg_idv' ~ '^[0-9]+(\.[0-9]+)?$' then (t.val ->> 'lg_idv')::numeric else 0 end as idv,
                 t.val ->> 'lg_idt' as idt,
                 case when t.val ->> 'lg_pid' ~ '^[0-9a-fA-F-]{36}$' then (t.val ->> 'lg_pid')::uuid end as pid
            from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) with ordinality as t(val, ord)) g;
  select coalesce(sum(case when b.booked >= k.harga - 0.005 then greatest(0, k.harga - b.dasar) else 0 end), 0) into v
    from clinic_private.lg_klasifikasi(v_n, v_s0, p_on) k
    join (select t.ord::integer as ord,
                 case when (t.val ->> 'lg_pid') is null and coalesce(case when t.val ->> 'lg_idv' ~ '^[0-9]+(\.[0-9]+)?$' then (t.val ->> 'lg_idv')::numeric end, 0) = 0
                      and t.val ->> 'lg_pd' ~ '^[0-9]+(\.[0-9]+)?$'
                      then least((t.val ->> 'lg_pd')::numeric, coalesce(nullif(t.val ->> 'qty', '')::numeric, 1) * coalesce(nullif(t.val ->> 'price', '')::numeric, 0)) else 0 end as booked,
                 case when t.val ->> 'claim' ~ '^[0-9]+(\.[0-9]+)?$' then (t.val ->> 'claim')::numeric
                      else clinic_private.promo_line_cap(p_branch, nullif(t.val ->> 'item_id', '')::uuid, 1, coalesce(nullif(t.val ->> 'price', '')::numeric, 0), p_on) end as dasar
            from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) with ordinality as t(val, ord)) b on b.ord = k.ord
   where k.jenis = 'gratis';
  return v;
end $$;

-- Satu dokumen: klasifikasi tiap baris grooming terhitung (penggolong TUNGGAL) dan catat event (idempoten per (sumber, baris, unit)).
-- B-1 (review 3): bukti promo = HANYA master promo pada tanggal dokumen (lg_promo_cap). invoice_promo_lines (STAFF dapat menulisnya dengan promo_id sembarang) TIDAK dibaca.
-- M-3: satu stempel = satu unit UTUH (floor(qty)); baris qty < 1 dicatat 'abaikan'; per-unit nilai bayar harus >= nilai_min_stempel. M-5: k unit gratis dari N = k 'klaim' + (N-k) stempel.
-- R4 (B-A): waktu event MONOTON per pemilik: v_w = max(waktu bayar dokumen (paid_at / payments_finalized_at diisi SERVER = now()), waktu event terakhir pemilik). Tanggal event = tanggal WIB dari v_w.
create function clinic_private.lg_proses_dok(p_sumber text, p_dok uuid, p_customer uuid, p_branch uuid, p_pet uuid, p_waktu timestamptz) returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare st public.loyalti_grooming_setting; v_w timestamptz; v_tgl date; v_lines jsonb; v_s0 integer; v_ins integer := 0;
begin
  select * into st from public.loyalti_grooming_setting where id = 1;
  v_w := greatest(p_waktu, coalesce((select max(e.waktu) from public.loyalti_grooming_event e where e.customer_id = p_customer), '-infinity'::timestamptz));
  v_tgl := (v_w at time zone 'Asia/Jakarta')::date;
  if p_sumber = 'klinik' then
    select coalesce(jsonb_agg(clinic_private.lg_norm_baris(p_branch, v_tgl, ii.item_id, ii.qty, ii.harga, ii.diskon_persen, ii.promo_discount, null, null, null, null)
                              || jsonb_build_object('baris', ii.id) order by ii.created_at, ii.id), '[]'::jsonb) into v_lines
      from public.invoice_items ii where ii.invoice_id = p_dok and ii.item_id = any (st.item_hitung)
       and not exists (select 1 from public.loyalti_grooming_event e where e.sumber = 'klinik' and e.baris_id = ii.id);
  else
    select coalesce(jsonb_agg(clinic_private.lg_norm_baris(p_branch, v_tgl, si.item_id, si.qty, si.harga, null, si.promo_discount, si.item_discount_value, si.item_discount_type, si.promo_id, null)
                              || jsonb_build_object('baris', si.id) order by si.source_position nulls last, si.created_at, si.id), '[]'::jsonb) into v_lines
      from public.sale_items si where si.sale_id = p_dok and si.item_id = any (st.item_hitung)
       and not exists (select 1 from public.loyalti_grooming_event e where e.sumber = 'petshop' and e.baris_id = si.id);
  end if;
  if jsonb_array_length(v_lines) = 0 then return 0; end if;
  select k.stempel into v_s0 from clinic_private.lg_kartu(p_customer, v_tgl, v_w) k;
  insert into public.loyalti_grooming_event(customer_id, sumber, dokumen_id, baris_id, unit_ke, branch_id, pet_id, item_id, tanggal, waktu, jenis, alasan, harga, nilai_gratis, dibuat_oleh)
  select p_customer, p_sumber, p_dok, k.baris::uuid, k.unit, p_branch, p_pet, k.item, v_tgl, v_w, k.jenis, k.alasan, k.harga, k.nilai_gratis, auth.uid()
    from clinic_private.lg_klasifikasi(v_lines, v_s0, v_tgl) k
  on conflict (sumber, baris_id, unit_ke) where baris_id is not null do nothing;
  get diagnostics v_ins = row_count;
  return v_ins;
end $$;

-- Sinkron: semua dokumen lunas pelanggan ini yang punya baris grooming terhitung dan belum tercatat, berurutan menurut waktu BAYAR (petshop: payments_finalized_at, bukan created_at).
create function clinic_private.lg_sinkron(p_customer uuid) returns integer language plpgsql volatile security definer set search_path = '' as $$
declare st public.loyalti_grooming_setting; d record; v_n integer := 0;
begin
  if p_customer is null or p_customer = clinic_private.lg_tamp() or not clinic_private.lg_aktif() then return 0; end if;
  select * into st from public.loyalti_grooming_setting where id = 1;
  perform pg_advisory_xact_lock(hashtextextended('lg:' || p_customer::text, 0));
  for d in
    select 'klinik'::text as kind, i.id as doc, v.branch_id, v.pet_id, coalesce(i.paid_at, i.created_at) as waktu
      from public.invoices i join public.visits v on v.id = i.visit_id
     where v.customer_id = p_customer and i.voided_at is null and i.paid_status = 'Lunas'
       and (coalesce(i.paid_at, i.created_at) at time zone 'Asia/Jakarta')::date >= st.tanggal_mulai
       and exists (select 1 from public.invoice_items ii where ii.invoice_id = i.id and ii.item_id = any (st.item_hitung)
                    and not exists (select 1 from public.loyalti_grooming_event e where e.sumber = 'klinik' and e.baris_id = ii.id))
    union all
    select 'petshop'::text, s.id, s.branch_id, s.pet_id, s.payments_finalized_at
      from public.sales s
     where s.customer_id = p_customer and s.voided_at is null and s.payments_finalized_at is not null
       and (s.payments_finalized_at at time zone 'Asia/Jakarta')::date >= st.tanggal_mulai
       and exists (select 1 from public.sale_items si where si.sale_id = s.id and si.item_id = any (st.item_hitung)
                    and not exists (select 1 from public.loyalti_grooming_event e where e.sumber = 'petshop' and e.baris_id = si.id))
    order by waktu, doc
  loop
    perform clinic_private.lg_proses_dok(d.kind, d.doc, p_customer, d.branch_id, d.pet_id, d.waktu);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- R4 (B-B): buku besar dicatat DI DALAM transaksi pembayaran. Trigger kendala DITUNDA pada invoices/sales: dijalankan saat COMMIT transaksi yang membuat dokumen LUNAS
-- (semua baris sudah ada); menyinkron pemilik (kunci pemilik), lalu bila dokumen ini berisi gratis TIDAK SAH dan pelaku tidak punya izin diskon manual, SELURUH transaksi dibatalkan.
-- Flag/sakelar mati = tidak melakukan apa pun (tidak menulis, tidak galat).
create function clinic_private.lg_komit() returns trigger language plpgsql volatile security definer set search_path = '' as $$
declare v_cust uuid; v_ada boolean;
begin
  if not clinic_private.lg_aktif() then return null; end if;
  if tg_argv[0] = 'klinik' then
    select v.customer_id into v_cust from public.visits v where v.id = new.visit_id;
    select exists (select 1 from public.invoice_items ii, public.loyalti_grooming_setting s where ii.invoice_id = new.id and s.id = 1 and ii.item_id = any (s.item_hitung)) into v_ada;
  else
    v_cust := new.customer_id;
    select exists (select 1 from public.sale_items si, public.loyalti_grooming_setting s where si.sale_id = new.id and s.id = 1 and si.item_id = any (s.item_hitung)) into v_ada;
  end if;
  if v_cust is null or v_cust = clinic_private.lg_tamp() or not v_ada then return null; end if;
  perform clinic_private.lg_sinkron(v_cust);
  if exists (select 1 from public.loyalti_grooming_event e where e.dokumen_id = new.id and e.alasan = 'gratis_tidak_sah')
     and auth.uid() is not null and not public.manual_discount_allowed() then
    raise exception 'LG_GRATIS_TIDAK_SAH: grooming gratis pada dokumen ini melebihi jatah kartu loyalti pemilik; transaksi dibatalkan. Diskon manual hanya untuk peran yang diberi izin: minta Owner mengaktifkannya di Pengaturan > Akses Grup.' using errcode = '42501';
  end if;
  return null;
end $$;

-- R4 (B-B): pemilik kunjungan tidak boleh dipindah setelah tagihannya tercatat di kartu loyalti (tidak ada alur sah yang memindahkannya). Sebelum memeriksa, pemilik LAMA disinkron
-- (tagihan lunas yang belum tercatat jadi tercatat atas nama pemilik lama, jadi tidak ada jendela 'pindah dulu sebelum tercatat').
create function clinic_private.lg_pemilik_kunci() returns trigger language plpgsql volatile security definer set search_path = '' as $$
begin
  if old.customer_id is null then return new; end if;
  if clinic_private.lg_aktif() then perform clinic_private.lg_sinkron(old.customer_id); end if;
  if exists (select 1 from public.loyalti_grooming_event e join public.invoices i on i.id = e.dokumen_id where e.sumber = 'klinik' and i.visit_id = old.id) then
    raise exception 'LG_PEMILIK_TERKUNCI: pemilik kunjungan ini tidak dapat diganti karena tagihannya sudah tercatat di kartu loyalti grooming; batalkan (void) tagihan dulu.' using errcode = '42501';
  end if;
  return new;
end $$;

revoke all on function clinic_private.lg_tamp(), clinic_private.lg_hari_ini(), clinic_private.lg_aktif(), clinic_private.lg_peran(), clinic_private.lg_dalam_periode(date),
  clinic_private.lg_semua_cabang(), clinic_private.lg_promo_cap(uuid, uuid, numeric, numeric, date, uuid[]),
  clinic_private.lg_sah(public.loyalti_grooming_event), clinic_private.lg_events_sah(uuid, timestamptz), clinic_private.lg_kartu(uuid, date, timestamptz),
  clinic_private.lg_rencana_core(uuid, date, jsonb, timestamptz, uuid), clinic_private.lg_cap(uuid, uuid, jsonb, date),
  clinic_private.lg_norm_baris(uuid, date, uuid, numeric, numeric, numeric, numeric, numeric, text, uuid, uuid[]), clinic_private.lg_norm_ui(uuid, date, jsonb, integer),
  clinic_private.lg_klasifikasi(jsonb, integer, date), clinic_private.lg_komit(), clinic_private.lg_pemilik_kunci(),
  clinic_private.lg_proses_dok(text, uuid, uuid, uuid, uuid, timestamptz), clinic_private.lg_sinkron(uuid) from public, anon, authenticated, service_role;

-- ───────────────────────── 4. RPC publik ─────────────────────────
-- 4a. Rencana sebelum menyimpan (kasir/klinik): sinkron lalu hitung jatah gratis. Flag/sakelar mati = {aktif:false} tanpa menulis apa pun.
create function public.loyalti_grooming_rencana(p_customer uuid, p_branch uuid, p_tanggal date, p_lines jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_on date;
begin
  perform admin_online_private.deny_admin_online();
  if auth.uid() is null or clinic_private.lg_peran() is null then raise exception 'LG_AKSES: perlu login akun aktif' using errcode = '42501'; end if;
  if p_branch is null or not public.user_can_access_branch(p_branch) then raise exception 'LG_AKSES: tidak boleh membuka cabang ini' using errcode = '42501'; end if;
  if not clinic_private.lg_aktif() or p_customer is null then return jsonb_build_object('aktif', false); end if;
  v_on := coalesce(p_tanggal, clinic_private.lg_hari_ini());
  if v_on > clinic_private.lg_hari_ini() or v_on < clinic_private.lg_hari_ini() - 45 then raise exception 'LG_TANGGAL: tanggal rencana tidak wajar' using errcode = 'P0001'; end if;
  perform clinic_private.lg_sinkron(p_customer);
  return clinic_private.lg_rencana_core(p_customer, v_on, p_lines, null, p_branch);
end $$;

-- 4b. Catat dokumen yang baru disimpan (membaca dokumen dari database; idempoten).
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
      'stempel', count(*) filter (where e.jenis = 'stempel'), 'gratis', count(*) filter (where e.jenis = 'gratis'),
      'tidak_sah', count(*) filter (where e.alasan = 'gratis_tidak_sah'), 'diabaikan', count(*) filter (where e.jenis = 'abaikan'))
    into v_has from public.loyalti_grooming_event e where e.dokumen_id = p_dokumen;
  return v_has;
end $$;

-- 4c. Status kartu satu pemilik (chip kasir/klinik dan kartu pelanggan).
create function public.loyalti_grooming_status(p_customer uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare st public.loyalti_grooming_setting; k record; v_riwayat jsonb; v_penuh boolean;
begin
  perform admin_online_private.deny_admin_online();
  if auth.uid() is null or clinic_private.lg_peran() is null then raise exception 'LG_AKSES: perlu login akun aktif' using errcode = '42501'; end if;
  if not clinic_private.lg_aktif() or p_customer is null or p_customer = clinic_private.lg_tamp() then return jsonb_build_object('aktif', false); end if;
  -- m2 (review 2): jumlah stempel berlaku untuk semua cabang (hak pemilik), tetapi RIWAYAT per baris (cabang, barang) hanya untuk Owner/Admin/Admin Umum/Finance;
  -- peran lain (kasir) hanya melihat riwayat cabang yang boleh mereka buka (baris impor tanpa cabang tidak ditampilkan).
  -- m-4 (review 3): riwayat penuh hanya untuk peran pengelola YANG BOLEH MEMBUKA SEMUA CABANG (FINANCE/ADMIN yang dibatasi cabang hanya melihat cabangnya).
  v_penuh := clinic_private.lg_peran() in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE') and clinic_private.lg_semua_cabang();
  perform clinic_private.lg_sinkron(p_customer);
  select * into st from public.loyalti_grooming_setting where id = 1;
  select * into k from clinic_private.lg_kartu(p_customer, clinic_private.lg_hari_ini());
  select coalesce(jsonb_agg(jsonb_build_object('tanggal', r.tanggal, 'jenis', r.jenis, 'sumber', r.sumber, 'cabang', b.name, 'item', it.name, 'nilai_gratis', r.nilai_gratis) order by r.waktu desc), '[]'::jsonb) into v_riwayat
    from (select x.* from clinic_private.lg_events_sah(p_customer) x
           where v_penuh or (x.branch_id is not null and public.user_can_access_branch(x.branch_id))
           order by x.waktu desc, x.id desc limit 12) r
    left join public.branches b on b.id = r.branch_id left join public.items it on it.id = r.item_id;
  return jsonb_build_object('aktif', true, 'ambang', st.ambang, 'stempel', k.stempel, 'ke', least(k.stempel + 1, st.ambang), 'berhak', k.stempel >= st.ambang - 1,
    'kartu_mulai', k.mulai, 'kartu_berakhir', case when k.mulai is null then null else k.mulai + st.kedaluwarsa_hari end, 'gratis_diterima', k.gratis_total, 'riwayat', v_riwayat);
end $$;

-- 4c2. Info ringan untuk layar kasir/klinik (aktif? ambang? item mana yang dihitung) supaya layar hanya memanggil rencana bila keranjang memuat item program.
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

-- 4d. Pengaturan (hanya Owner / Admin / Admin Umum).
create function public.loyalti_grooming_baca_setting() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare st public.loyalti_grooming_setting; v_flag boolean;
begin
  perform admin_online_private.deny_admin_online();
  if auth.uid() is null or not public.is_promo_manager() then raise exception 'LG_AKSES: pengaturan grooming loyalti hanya untuk Owner, Admin, Admin Umum' using errcode = '42501'; end if;
  select * into st from public.loyalti_grooming_setting where id = 1;
  v_flag := public.promo_release_enabled('loyalti_grooming');
  return jsonb_build_object('flag_rilis', v_flag, 'aktif', st.aktif, 'berlaku', v_flag and st.aktif, 'ambang', st.ambang, 'kedaluwarsa_hari', st.kedaluwarsa_hari, 'tanggal_mulai', st.tanggal_mulai,
    'periode_kecuali', st.periode_kecuali, 'nilai_min_stempel', st.nilai_min_stempel, 'updated_at', st.updated_at,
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
declare st public.loyalti_grooming_setting; v_old jsonb; v_new jsonb; k text; v_prev jsonb; v_hit uuid[]; v_gr uuid[]; v_pk uuid[]; v_per jsonb; e jsonb; v_n integer; v_aktif boolean; v_amb integer; v_hari integer; v_mulai date; v_min numeric;
begin
  perform admin_online_private.deny_admin_online();
  if auth.uid() is null or not public.is_promo_manager() then raise exception 'LG_AKSES: pengaturan grooming loyalti hanya untuk Owner, Admin, Admin Umum' using errcode = '42501'; end if;
  if p_request_key is null or length(btrim(p_request_key)) < 8 or length(p_request_key) > 120 then raise exception 'LG_KUNCI: kunci permintaan tidak valid' using errcode = 'P0001'; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then raise exception 'LG_DATA: data pengaturan tidak valid' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtextextended('lg-setting', 0));
  select a.sesudah into v_prev from public.loyalti_grooming_audit a where a.request_key = p_request_key;
  if found then return jsonb_build_object('ulang', true, 'setting', v_prev); end if;
  for k in select jsonb_object_keys(p_data) loop
    if k not in ('aktif', 'ambang', 'kedaluwarsa_hari', 'tanggal_mulai', 'item_hitung', 'item_gratis', 'promo_kecuali', 'periode_kecuali', 'nilai_min_stempel') then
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
  exception when others then
    raise exception 'LG_DATA: nilai pengaturan tidak valid (%)', sqlerrm using errcode = 'P0001';
  end;
  if v_amb is null or v_amb not between 2 and 100 then raise exception 'LG_AMBANG: ambang harus 2 sampai 100' using errcode = 'P0001'; end if;
  if v_hari is null or v_hari not between 30 and 3650 then raise exception 'LG_HARI: masa kartu harus 30 sampai 3650 hari' using errcode = 'P0001'; end if;
  if v_mulai is null or v_mulai > clinic_private.lg_hari_ini() + 1 then raise exception 'LG_MULAI: tanggal mulai tidak boleh di masa depan' using errcode = 'P0001'; end if;
  if v_aktif is null then raise exception 'LG_DATA: sakelar aktif tidak valid' using errcode = 'P0001'; end if;
  if v_min is null or v_min < 0 or v_min > 100000000 then raise exception 'LG_MINIMUM: nilai minimum per stempel harus 0 sampai 100000000' using errcode = 'P0001'; end if;
  -- M-3 (review 3): tanpa minimum, stempel dapat ditimbun dengan baris bernilai receh; program tidak boleh aktif (atau tetap aktif) dengan minimum 0.
  if v_aktif and round(v_min, 2) <= 0 then raise exception 'LG_MINIMUM_WAJIB: nilai minimum per stempel (Rp) wajib lebih dari 0 agar program boleh aktif' using errcode = 'P0001'; end if;
  -- R4: tanggal mulai harus DIKIRIM EKSPLISIT saat program diaktifkan (bawaan = hari pasang migrasi; tidak boleh jadi tanggal mulai diam-diam).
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
  update public.loyalti_grooming_setting set aktif = v_aktif, ambang = v_amb, kedaluwarsa_hari = v_hari, tanggal_mulai = v_mulai,
         item_hitung = v_hit, item_gratis = v_gr, promo_kecuali = v_pk, periode_kecuali = v_per, nilai_min_stempel = round(v_min, 2), updated_at = now(), updated_by = auth.uid() where id = 1;
  select to_jsonb(s) - 'updated_at' - 'updated_by' into v_new from public.loyalti_grooming_setting s where s.id = 1;
  insert into public.loyalti_grooming_audit(actor, aksi, request_key, sebelum, sesudah) values (auth.uid(), 'simpan', p_request_key, v_old, v_new);
  return jsonb_build_object('ulang', false, 'setting', v_new);
end $$;

-- 4e. Laporan (Owner, Admin, Admin Umum, Finance; per cabang yang boleh dibuka). Tanpa nomor HP.
-- m3 (review 2): laporan HANYA MEMBACA (tidak lagi menyinkron / menulis buku besar saat dibuka dan tidak ada batas 300 pemilik yang diam-diam mengurangi hitungan).
-- Dokumen lunas yang belum tercatat dilaporkan sebagai 'belum_tercatat' (hitungan per dokumen, tanpa batas), dan dicatat lewat tombol Sinkronkan (loyalti_grooming_sinkron_massal).
-- m4: baris tanpa cabang (impor) hanya dilihat peran dengan akses SEMUA cabang.
create function public.loyalti_grooming_laporan(p_dari date, p_sampai date, p_cabang uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_role text; v_per jsonb; v_det jsonb; v_belum integer := 0; v_semua boolean;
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
           count(*) filter (where e.jenis = 'stempel') as hitungan, count(*) filter (where e.jenis = 'gratis') as gratis, coalesce(sum(e.nilai_gratis), 0) as nilai_gratis,
           count(*) filter (where e.alasan = 'gratis_tidak_sah') as tidak_sah, count(*) filter (where e.alasan = 'promo_dikecualikan') as promo_dikecualikan, count(*) filter (where e.alasan = 'periode') as periode_tidak_dihitung
      from public.loyalti_grooming_event e left join public.branches b on b.id = e.branch_id
     where e.tanggal between p_dari and p_sampai and clinic_private.lg_sah(e)
       and (p_cabang is null or e.branch_id = p_cabang) and (case when e.branch_id is null then v_semua else public.user_can_access_branch(e.branch_id) end)
     group by 1, 2) r;
  select coalesce(jsonb_agg(d order by d.tanggal, d.cabang), '[]'::jsonb) into v_det from (
    select e.tanggal, coalesce(b.name, '(impor/tanpa cabang)') as cabang, c2.name as pemilik, it.name as item, e.nilai_gratis, e.sumber
      from public.loyalti_grooming_event e left join public.branches b on b.id = e.branch_id left join public.customers c2 on c2.id = e.customer_id left join public.items it on it.id = e.item_id
     where e.jenis = 'gratis' and e.tanggal between p_dari and p_sampai and clinic_private.lg_sah(e)
       and (p_cabang is null or e.branch_id = p_cabang) and (case when e.branch_id is null then v_semua else public.user_can_access_branch(e.branch_id) end)
     order by e.tanggal, e.id limit 2000) d;
  return jsonb_build_object('aktif', clinic_private.lg_aktif(), 'per_bulan', v_per, 'gratis_rinci', v_det, 'belum_tercatat', v_belum);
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

revoke all on function public.loyalti_grooming_rencana(uuid, uuid, date, jsonb), public.loyalti_grooming_catat(text, uuid), public.loyalti_grooming_status(uuid),
  public.loyalti_grooming_baca_setting(), public.loyalti_grooming_simpan(jsonb, text), public.loyalti_grooming_laporan(date, date, uuid), public.loyalti_grooming_info(), public.loyalti_grooming_sinkron_massal(integer) from public, anon, service_role;
grant execute on function public.loyalti_grooming_rencana(uuid, uuid, date, jsonb), public.loyalti_grooming_catat(text, uuid), public.loyalti_grooming_status(uuid), public.loyalti_grooming_info(),
  public.loyalti_grooming_baca_setting(), public.loyalti_grooming_simpan(jsonb, text), public.loyalti_grooming_laporan(date, date, uuid), public.loyalti_grooming_sinkron_massal(integer) to authenticated;

-- ───────────────────────── 5. Tambalan berjangkar: batas diskon yang bisa dibenarkan ikut memuat jatah gratis loyalti ─────────────────────────
-- Tiga fungsi lama ditambal, masing-masing: gerbang md5 definisi hosted (3 Des 2026, tidak ada drift) + jangkar muncul TEPAT sekali, gagal tertutup bila berubah.
--  (a) discount_explained_cap: menambah batas gratis loyalti (lg_cap) pada bagian promo.
--  (b) assert_manual_discount (klinik): tiap baris membawa DATA BARIS LENGKAP untuk penggolong tunggal: 'lg_pd' = promo_discount yang dibukukan (hanya bila tagihan dibuat Lunas) dan 'lg_dp' = diskon persen baris.
--  (c) guard_sale_manual_discount (petshop): tiap baris membawa 'lg_pd' = promo_discount, 'lg_idv'/'lg_idt' = diskon bawaan barang, 'lg_pid' = promo_id. Baris klaim (promo_claim_id / kuantitas) ikut membawa 'claim' = promo_discount yang sama,
--      sehingga kreditnya selalu 0 (dasar = claim >= nilai satu unit); syarat itu sengaja tidak diulang di sini (mutan setara dihapus, dibuktikan oleh uji S52).
do $patch$
declare definition text; old_body text; body text; hits integer; sig regprocedure; anchor text; replacement text; hdr text; md5_exp text;
begin
  -- (a) discount_explained_cap
  sig := 'clinic_private.discount_explained_cap(uuid,uuid,text,text,numeric,numeric,jsonb,text)'::regprocedure;
  anchor := E' v_cat:=ceil(p_subtotal*coalesce(v_pct,0)/100);\n';
  replacement := E' v_cat:=ceil(p_subtotal*coalesce(v_pct,0)/100);\n -- LOYALTI_GROOMING: jatah gratis sistem (batas atas dari buku besar; 0 bila flag/sakelar mati).\n if p_part<>''category'' and p_customer is not null then v_promo:=v_promo+clinic_private.lg_cap(p_branch,p_customer,p_lines,d); end if;\n';
  hdr := E'\n STABLE SECURITY DEFINER\n';
  md5_exp := '6bc5c6658bf61edc485052f1d4dd4ecd';
  select pg_get_functiondef(sig), prosrc into definition, old_body from pg_proc where oid = sig;
  if md5(definition) <> md5_exp then raise exception 'LG_JANGKAR: definisi discount_explained_cap berubah (md5 %, diharapkan %)', md5(definition), md5_exp; end if;
  hits := (length(old_body) - length(replace(old_body, anchor, ''))) / length(anchor);
  if hits <> 1 then raise exception 'LG_JANGKAR: jangkar discount_explained_cap berubah (% hit, diharapkan 1)', hits; end if;
  if (length(definition) - length(replace(definition, hdr, ''))) / length(hdr) <> 1 then raise exception 'LG_JANGKAR: kepala discount_explained_cap berubah (bukan STABLE SECURITY DEFINER)'; end if;
  body := replace(old_body, anchor, replacement);
  -- VOLATILE: penjaga kini menulis buku besar (sinkron) di dalam transaksi posting
  execute replace(replace(definition, old_body, body), hdr, E'\n VOLATILE SECURITY DEFINER\n');

  -- (b) assert_manual_discount (klinik)
  sig := 'clinic_private.assert_manual_discount(uuid,uuid,jsonb,jsonb)'::regprocedure;
  anchor := $a$,'kind',x.value->>'kind') /* PROMO_PAKET_GRATIS */$a$;
  -- M-1 (review 3): lg_pd (potongan promo yang dibukukan) hanya diisi bila tagihan dibuat LUNAS ('paid_status' = 'Lunas'); tagihan belum lunas tidak boleh memuat gratis loyalti. R4: lg_dp = persen diskon baris (penggolong tunggal membutuhkan data baris lengkap).
  replacement := $a$,'kind',x.value->>'kind','lg_pd',case when p_invoice->>'paid_status'='Lunas' and x.value->>'promo_discount' ~ '^[0-9]+(\.[0-9]+)?$' then (x.value->>'promo_discount')::numeric else 0 end,'lg_dp',case when x.value->>'discount_percent' ~ '^[0-9]+(\.[0-9]+)?$' then (x.value->>'discount_percent')::numeric else 0 end) /* PROMO_PAKET_GRATIS */ /* LG_BOOKED */$a$;
  md5_exp := '8dd8be70cb0755c30c49453746b57f16';
  select pg_get_functiondef(sig), prosrc into definition, old_body from pg_proc where oid = sig;
  if md5(definition) <> md5_exp then raise exception 'LG_JANGKAR: definisi assert_manual_discount berubah (md5 %, diharapkan %)', md5(definition), md5_exp; end if;
  hits := (length(old_body) - length(replace(old_body, anchor, ''))) / length(anchor);
  if hits <> 1 then raise exception 'LG_JANGKAR: jangkar assert_manual_discount berubah (% hit, diharapkan 1)', hits; end if;
  body := replace(old_body, anchor, replacement);
  execute replace(definition, old_body, body);

  -- (c) guard_sale_manual_discount (petshop)
  sig := 'public.guard_sale_manual_discount()'::regprocedure;
  anchor := $a$when coalesce(l.item_discount_value,0)>0 then ceil(l.qty*l.harga*l.item_discount_value/100) else null end)),'[]'::jsonb),count(*)$a$;
  replacement := $a$when coalesce(l.item_discount_value,0)>0 then ceil(l.qty*l.harga*l.item_discount_value/100) else null end,
         'lg_pd',coalesce(l.promo_discount,0),'lg_idv',coalesce(l.item_discount_value,0),'lg_idt',l.item_discount_type,'lg_pid',l.promo_id)),'[]'::jsonb),count(*) /* LG_BOOKED */$a$;
  md5_exp := '6f8a924cc2f885a4104449faa914858c';
  select pg_get_functiondef(sig), prosrc into definition, old_body from pg_proc where oid = sig;
  if md5(definition) <> md5_exp then raise exception 'LG_JANGKAR: definisi guard_sale_manual_discount berubah (md5 %, diharapkan %)', md5(definition), md5_exp; end if;
  hits := (length(old_body) - length(replace(old_body, anchor, ''))) / length(anchor);
  if hits <> 1 then raise exception 'LG_JANGKAR: jangkar guard_sale_manual_discount berubah (% hit, diharapkan 1)', hits; end if;
  body := replace(old_body, anchor, replacement);
  execute replace(definition, old_body, body);
end $patch$;

-- ───────────────────────── 5b. R4: buku besar dicatat di dalam transaksi pembayaran (trigger kendala DITUNDA) + pemilik kunjungan terkunci ─────────────────────────
-- Dipicu saat dokumen menjadi LUNAS (INSERT langsung lunas, atau UPDATE paid_status/payments_finalized_at menjadi lunas); dijalankan saat COMMIT (semua baris dokumen sudah ada).
-- Trigger baru pada tabel lama; semuanya no-op bila flag/sakelar mati (lg_komit keluar di baris pertama). Tidak ada kolom/kebijakan lama yang berubah.
create constraint trigger lg_komit_klinik_ins after insert on public.invoices deferrable initially deferred for each row
  when (new.paid_status = 'Lunas' and new.voided_at is null) execute function clinic_private.lg_komit('klinik');
create constraint trigger lg_komit_klinik_upd after update of paid_status on public.invoices deferrable initially deferred for each row
  when (new.paid_status = 'Lunas' and new.voided_at is null and old.paid_status is distinct from new.paid_status) execute function clinic_private.lg_komit('klinik');
create constraint trigger lg_komit_petshop_ins after insert on public.sales deferrable initially deferred for each row
  when (new.payments_finalized_at is not null and new.voided_at is null) execute function clinic_private.lg_komit('petshop');
create constraint trigger lg_komit_petshop_upd after update of payments_finalized_at on public.sales deferrable initially deferred for each row
  when (new.payments_finalized_at is not null and new.voided_at is null and old.payments_finalized_at is null) execute function clinic_private.lg_komit('petshop');
create trigger lg_pemilik_kunci before update of customer_id on public.visits for each row
  when (old.customer_id is distinct from new.customer_id) execute function clinic_private.lg_pemilik_kunci();

-- ───────────────────────── 6. Pemeriksaan pemasangan ─────────────────────────
do $check$
declare t text; f text;
begin
  foreach t in array array['loyalti_grooming_setting', 'loyalti_grooming_event', 'loyalti_grooming_audit'] loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then raise exception 'LG_CHECK: RLS % mati', t; end if;
    if has_table_privilege('authenticated', 'public.' || t, 'select') or has_table_privilege('anon', 'public.' || t, 'select')
       or has_table_privilege('authenticated', 'public.' || t, 'insert') or has_table_privilege('service_role', 'public.' || t, 'select') then
      raise exception 'LG_CHECK: klien masih punya hak langsung atas %', t; end if;
  end loop;
  foreach f in array array['clinic_private.lg_aktif()', 'clinic_private.lg_sinkron(uuid)', 'clinic_private.lg_cap(uuid,uuid,jsonb,date)', 'clinic_private.lg_kartu(uuid,date,timestamptz)', 'clinic_private.lg_proses_dok(text,uuid,uuid,uuid,uuid,timestamptz)', 'clinic_private.lg_promo_cap(uuid,uuid,numeric,numeric,date,uuid[])', 'clinic_private.lg_semua_cabang()', 'clinic_private.lg_klasifikasi(jsonb,integer,date)', 'clinic_private.lg_norm_baris(uuid,date,uuid,numeric,numeric,numeric,numeric,numeric,text,uuid,uuid[])', 'clinic_private.lg_komit()', 'clinic_private.lg_pemilik_kunci()'] loop
    if has_function_privilege('authenticated', f::regprocedure, 'execute') or has_function_privilege('anon', f::regprocedure, 'execute') then
      raise exception 'LG_CHECK: fungsi internal % dapat dipanggil klien', f; end if;
  end loop;
  foreach f in array array['public.loyalti_grooming_rencana(uuid,uuid,date,jsonb)', 'public.loyalti_grooming_catat(text,uuid)', 'public.loyalti_grooming_status(uuid)', 'public.loyalti_grooming_baca_setting()', 'public.loyalti_grooming_simpan(jsonb,text)', 'public.loyalti_grooming_laporan(date,date,uuid)', 'public.loyalti_grooming_info()', 'public.loyalti_grooming_sinkron_massal(integer)'] loop
    if has_function_privilege('anon', f::regprocedure, 'execute') or not has_function_privilege('authenticated', f::regprocedure, 'execute') then
      raise exception 'LG_CHECK: hak fungsi publik % salah', f; end if;
    if position('deny_admin_online' in pg_get_functiondef(f::regprocedure)) = 0 then raise exception 'LG_CHECK: % tanpa penjaga admin online', f; end if;
  end loop;
  if position('lg_cap' in pg_get_functiondef('clinic_private.discount_explained_cap(uuid,uuid,text,text,numeric,numeric,jsonb,text)'::regprocedure)) = 0 then raise exception 'LG_CHECK: tambalan batas diskon belum terpasang'; end if;
  if position('LG_BOOKED' in pg_get_functiondef('clinic_private.assert_manual_discount(uuid,uuid,jsonb,jsonb)'::regprocedure)) = 0 then raise exception 'LG_CHECK: tambalan lg_booked penjaga klinik belum terpasang'; end if;
  if position('LG_BOOKED' in pg_get_functiondef('public.guard_sale_manual_discount()'::regprocedure)) = 0 then raise exception 'LG_CHECK: tambalan lg_booked penjaga petshop belum terpasang'; end if;
  if (select count(*) from pg_trigger where tgname in ('lg_komit_klinik_ins', 'lg_komit_klinik_upd', 'lg_komit_petshop_ins', 'lg_komit_petshop_upd') and tgdeferrable and tginitdeferred and not tgisinternal) <> 4
     or (select count(*) from pg_trigger where tgname = 'lg_pemilik_kunci' and tgrelid = 'public.visits'::regclass) <> 1 then
    raise exception 'LG_CHECK: trigger pencatatan dalam transaksi / pemilik terkunci belum terpasang'; end if;
  if (select enabled from public.promo_release_flags where flag = 'loyalti_grooming') is distinct from false then raise exception 'LG_CHECK: flag loyalti_grooming harus MATI saat pasang'; end if;
  if (select count(*) from public.loyalti_grooming_setting) <> 1 or exists (select 1 from public.loyalti_grooming_setting s where s.aktif or cardinality(s.item_hitung) + cardinality(s.item_gratis) + cardinality(s.promo_kecuali) > 0 or s.ambang <> 6 or s.kedaluwarsa_hari <> 180 or s.nilai_min_stempel <> 0) then
    raise exception 'LG_CHECK: pengaturan awal salah (harus MATI, ambang 6, 180 hari, daftar kosong)'; end if;
  if exists (select 1 from public.loyalti_grooming_event) or exists (select 1 from public.loyalti_grooming_audit) then raise exception 'LG_CHECK: tabel data harus kosong saat pasang'; end if;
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
