-- GROOMING LOYALTI (Andri 3 Des 2026): tiap grooming ke-N milik OWNER yang sama (hewan mana pun) GRATIS. Ambang bisa diatur (bawaan 6); kartu berlaku 180 hari sejak STEMPEL PERTAMA (bisa diatur).
-- Apply as ONE transaction (file ini sengaja tanpa begin/commit sendiri). Semua objek baru kecuali: (a) satu CHECK constraint (promo_release_flags_flag_check) diperlebar satu nilai,
-- (b) satu fungsi lama ditambal berjangkar (clinic_private.discount_explained_cap: ditambah batas gratis loyalti), (c) satu baris flag (loyalti_grooming, MATI) dan satu baris pengaturan (MATI, daftar item KOSONG).
-- Tidak ada pengisian data lama. Rilis ini TIDAK mengimpor apa pun.
-- PUTARAN REVIEW 2: batas gratis kini terikat pada BARIS gratis (lg_booked) pada tiga penjaga diskon, bukan sekadar nilai diskon nota; klasifikasi tidak lagi bergantung pada bukti promo yang ditulis terlambat.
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

-- Apakah event masih sah: belum dibatalkan dan dokumen asalnya masih lunas/tidak batal. Event 'stempel' gugur bila barisnya di-refund/diretur. Event 'gratis' (baris bernilai Rp0) TIDAK gugur
-- karena refund/retur barisnya (M-2 review 3: mengembalikan baris Rp0 tidak mengembalikan uang apa pun, jadi tidak boleh mengembalikan hak); gratis hanya gugur bila SELURUH dokumen di-void/tidak lagi lunas.
create function clinic_private.lg_sah(e public.loyalti_grooming_event) returns boolean language sql stable security definer set search_path = '' as $$
  select e.batal_at is null and case e.sumber
    when 'klinik' then exists (select 1 from public.invoices i join public.invoice_items ii on ii.invoice_id = i.id
        where i.id = e.dokumen_id and ii.id = e.baris_id and i.voided_at is null and i.paid_status = 'Lunas'
          and (e.jenis = 'gratis' or not exists (select 1 from public.clinic_refund_items ri where ri.invoice_item_id = e.baris_id)))
    when 'petshop' then exists (select 1 from public.sales s join public.sale_items si on si.sale_id = s.id
        where s.id = e.dokumen_id and si.id = e.baris_id and s.voided_at is null and s.payments_finalized_at is not null
          and (e.jenis = 'gratis' or not exists (select 1 from public.sales_return_items r join public.sales_returns sr on sr.id = r.return_id
                          where r.source_line_id = e.baris_id and sr.voided_at is null)))
    else true end $$;

create function clinic_private.lg_events_sah(p_customer uuid, p_sebelum timestamptz default null)
returns setof public.loyalti_grooming_event language sql stable security definer set search_path = '' as $$
  select e.* from public.loyalti_grooming_event e
   where e.customer_id = p_customer and e.jenis in ('stempel', 'gratis')
     and (p_sebelum is null or e.waktu <= p_sebelum)
     and (e.sumber = 'impor' or e.tanggal >= (select s.tanggal_mulai from public.loyalti_grooming_setting s where s.id = 1))
     and clinic_private.lg_sah(e) $$;

-- Simulasi kartu: stempel pertama membuka kartu; lewat kedaluwarsa_hari semua stempel hangus; gratis memakai N-1 stempel tertua.
create function clinic_private.lg_kartu(p_customer uuid, p_on date, p_sebelum timestamptz default null)
returns table(stempel integer, mulai date, gratis_total integer) language plpgsql stable security definer set search_path = '' as $$
declare st public.loyalti_grooming_setting; pool date[] := '{}'; e record; n integer; v_gr integer := 0;
begin
  select * into st from public.loyalti_grooming_setting where id = 1;
  for e in select x.* from clinic_private.lg_events_sah(p_customer, p_sebelum) x order by x.waktu, (x.jenis = 'gratis'), x.id loop
    if cardinality(pool) > 0 and e.tanggal > pool[1] + st.kedaluwarsa_hari then pool := '{}'; end if;
    if e.jenis = 'stempel' then
      pool := pool || e.tanggal;
    else
      v_gr := v_gr + 1;
      n := st.ambang - 1;
      if cardinality(pool) <= n then pool := '{}'; else pool := pool[n + 1:cardinality(pool)]; end if;
    end if;
  end loop;
  if cardinality(pool) > 0 and p_on > pool[1] + st.kedaluwarsa_hari then pool := '{}'; end if;
  return query select cardinality(pool), pool[1], v_gr;
end $$;

-- Rencana: p_lines = [{ref, item_id, qty, price, diskon, promo_ids[]}]. diskon = potongan lain pada baris (promo/manual); baris tanpa diskon lain dan item daftar gratis boleh gratis.
create function clinic_private.lg_rencana_core(p_customer uuid, p_on date, p_lines jsonb, p_sebelum timestamptz default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare st public.loyalti_grooming_setting; v_s integer := 0; v_mulai date; v_m integer := 0; v_f integer; v_k integer; v_periode boolean; v_gr jsonb; v_ncand integer; v_l jsonb;
begin
  if not clinic_private.lg_aktif() or p_customer is null or p_customer = clinic_private.lg_tamp() then return jsonb_build_object('aktif', false); end if;
  select * into st from public.loyalti_grooming_setting where id = 1;
  select k.stempel, k.mulai into v_s, v_mulai from clinic_private.lg_kartu(p_customer, p_on, p_sebelum) k;
  v_periode := clinic_private.lg_dalam_periode(p_on);
  if v_periode then
    v_l := '[]'::jsonb;
  else
    select coalesce(jsonb_agg(jsonb_build_object('ord', t.ord, 'ref', coalesce(nullif(t.val ->> 'ref', ''), t.ord::text), 'item_id', t.val ->> 'item_id',
             'qty', least(20, greatest(1, floor(coalesce(nullif(t.val ->> 'qty', '')::numeric, 1)))),
             'price', coalesce(nullif(t.val ->> 'price', '')::numeric, 0), 'diskon', coalesce(nullif(t.val ->> 'diskon', '')::numeric, 0))), '[]'::jsonb) into v_l
      from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) with ordinality as t(val, ord)
     where nullif(t.val ->> 'item_id', '')::uuid = any (st.item_hitung)
       and coalesce(nullif(t.val ->> 'qty', '')::numeric, 1) >= 1   -- M-3: qty < 1 tidak pernah menjadi stempel
       and coalesce(nullif(t.val ->> 'qty', '')::numeric, 1) * coalesce(nullif(t.val ->> 'price', '')::numeric, 0) - coalesce(nullif(t.val ->> 'diskon', '')::numeric, 0) > 0.005
       and (coalesce(nullif(t.val ->> 'qty', '')::numeric, 1) * coalesce(nullif(t.val ->> 'price', '')::numeric, 0) - coalesce(nullif(t.val ->> 'diskon', '')::numeric, 0)) / greatest(coalesce(nullif(t.val ->> 'qty', '')::numeric, 1), 1) >= st.nilai_min_stempel
       and not exists (select 1 from jsonb_array_elements_text(case when jsonb_typeof(t.val -> 'promo_ids') = 'array' then t.val -> 'promo_ids' else '[]'::jsonb end) pi
                        where pi.value::uuid = any (st.promo_kecuali));
  end if;
  select coalesce(sum(x.qty), 0)::integer into v_m from jsonb_to_recordset(v_l) as x(ord integer, ref text, item_id uuid, qty integer, price numeric, diskon numeric);
  v_f := (v_s + v_m) / st.ambang;
  select count(*)::integer into v_ncand from jsonb_to_recordset(v_l) as x(ord integer, ref text, item_id uuid, qty integer, price numeric, diskon numeric)
   where x.item_id = any (st.item_gratis) and x.diskon <= 0.005 and x.price > 0;
  v_k := least(v_f, v_ncand);
  select coalesce(jsonb_agg(jsonb_build_object('ref', g.ref, 'ord', g.ord, 'item_id', g.item_id, 'nilai', g.price) order by g.price, g.ord), '[]'::jsonb) into v_gr
    from (select x.* from jsonb_to_recordset(v_l) as x(ord integer, ref text, item_id uuid, qty integer, price numeric, diskon numeric)
           where x.item_id = any (st.item_gratis) and x.diskon <= 0.005 and x.price > 0 order by x.price, x.ord limit v_k) g;
  return jsonb_build_object('aktif', true, 'ambang', st.ambang, 'stempel', v_s, 'ke', least(v_s + 1, st.ambang), 'berhak', v_s >= st.ambang - 1,
    'kartu_mulai', v_mulai, 'kartu_berakhir', case when v_mulai is null then null else v_mulai + st.kedaluwarsa_hari end,
    'terhitung_di_pembayaran', v_m, 'jatah_gratis', v_f, 'dipesan_tertunda', 0, 'dalam_periode_tidak_dihitung', v_periode, 'gratis', v_gr,
    'baris_terhitung', (select coalesce(jsonb_agg(jsonb_build_object('ref', x.ref, 'qty', x.qty) order by x.ord), '[]'::jsonb) from jsonb_to_recordset(v_l) as x(ord integer, ref text, item_id uuid, qty integer, price numeric, diskon numeric)));
end $$;

-- Batas ATAS diskon yang dapat dibenarkan jatah loyalti (dipakai penjaga diskon klinik dan petshop). VOLATILE: menyinkron buku besar pemilik lebih dulu di dalam transaksi posting
-- (kunci per pemilik dipegang sampai transaksi posting selesai, jadi dua kasir yang membayar pemilik yang sama bergantian: yang kedua melihat hasil yang pertama).
-- B1 (review 2) + M-5 (review 3): kredit HANYA untuk baris yang masuk rencana gratis DAN yang benar-benar dibukukan GRATIS pada barisnya: lg_booked (kiriman penjaga diskon: promo_discount baris
-- tanpa promo/klaim/diskon baris lain; klinik: hanya tagihan LUNAS) >= nilai SATU UNIT gratis . Kredit = nilai satu unit dikurangi yang sudah dibenarkan promo master
-- pada satu unit itu (tanpa hitung ganda). Baris qty 2 dengan satu unit gratis lolos; diskon header tanpa baris gratis, gratis sebagian, atau gratis pada baris di luar rencana (bukan termurah)
-- mendapat kredit 0, sehingga penjaga menolak diskon ketikan yang menyamar sebagai jatah loyalti.
-- M-4 (review 3): kunci per pemilik diambil oleh clinic_private.lg_sinkron (pernyataan PERTAMA yang menyentuh buku besar); lg_cap tidak membaca/menulis apa pun milik pemilik sebelum itu.
create function clinic_private.lg_cap(p_branch uuid, p_customer uuid, p_lines jsonb, p_on date) returns numeric
language plpgsql volatile security definer set search_path = '' as $$
declare v numeric; v_plan jsonb;
begin
  if p_customer is null or not clinic_private.lg_aktif() then return 0; end if;
  perform clinic_private.lg_sinkron(p_customer);
  v_plan := clinic_private.lg_rencana_core(p_customer, p_on,
    (select coalesce(jsonb_agg(jsonb_build_object('ref', t.ord::text, 'item_id', nullif(t.val ->> 'item_id', ''), 'qty', coalesce(nullif(t.val ->> 'qty', ''), '1'), 'price', coalesce(nullif(t.val ->> 'price', ''), '0')) order by t.ord), '[]'::jsonb)
       from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) with ordinality as t(val, ord)));
  -- kredit per baris rencana = nilai satu unit - yang sudah dibenarkan promo master pada satu unit; syarat: dibukukan >= nilai satu unit gratis itu
  -- (rencana hanya memuat baris qty >= 1, jadi nilai satu unit = harga <= nilai baris: tidak perlu least() terhadap nilai baris)
  select coalesce(sum(case when b.nilai > 0 and b.booked >= (g.value ->> 'nilai')::numeric - 0.005
                           then greatest(0, (g.value ->> 'nilai')::numeric - b.dasar) else 0 end), 0) into v
    from jsonb_array_elements(coalesce(v_plan -> 'gratis', '[]'::jsonb)) g
    join (select t.ord,
                 coalesce(nullif(t.val ->> 'qty', '')::numeric, 1) * coalesce(nullif(t.val ->> 'price', '')::numeric, 0) as nilai,
                 case when t.val ->> 'lg_booked' ~ '^[0-9]+(\.[0-9]+)?$' then (t.val ->> 'lg_booked')::numeric else 0 end as booked,
                 case when t.val ->> 'claim' ~ '^[0-9]+(\.[0-9]+)?$' then (t.val ->> 'claim')::numeric
                      else clinic_private.promo_line_cap(p_branch, nullif(t.val ->> 'item_id', '')::uuid, 1, coalesce(nullif(t.val ->> 'price', '')::numeric, 0), p_on) end as dasar
            from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) with ordinality as t(val, ord)) b on b.ord::text = g.value ->> 'ref';
  return v;
end $$;

-- Satu dokumen: klasifikasi tiap baris grooming terhitung dan catat event (idempoten per (sumber, baris, unit)).
-- B-1 (review 3): bukti promo = HANYA master promo pada tanggal dokumen (lg_promo_cap). invoice_promo_lines (STAFF dapat menulisnya dengan promo_id sembarang) TIDAK dibaca.
-- M-3 (review 3): satu stempel = satu unit UTUH (floor(qty)); baris qty < 1 dicatat 'abaikan' (qty_di_bawah_1), bukan stempel; per-unit nilai bayar harus >= nilai_min_stempel.
-- M-5 (review 3): baris qty N dengan k unit gratis (promo_discount = q*promo master + k*(harga - promo master per unit)) menjadi k unit 'klaim' + (N-k) unit stempel (bila bernilai cukup).
create function clinic_private.lg_proses_dok(p_sumber text, p_dok uuid, p_customer uuid, p_branch uuid, p_pet uuid, p_waktu timestamptz) returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare st public.loyalti_grooming_setting; v_tgl date := (p_waktu at time zone 'Asia/Jakarta')::date; v_lines jsonb; v_units jsonb; v_s0 integer; v_nst integer; v_ncl integer; g integer; g2 integer;
        v_periode boolean; v_ins integer := 0;
begin
  select * into st from public.loyalti_grooming_setting where id = 1;
  v_periode := clinic_private.lg_dalam_periode(v_tgl);
  if p_sumber = 'klinik' then
    select coalesce(jsonb_agg(jsonb_build_object('baris', ii.id, 'item', ii.item_id, 'qty', ii.qty, 'harga', ii.harga,
        'pd', coalesce(ii.promo_discount, 0),
        'dlain', ii.qty * ii.harga * coalesce(ii.diskon_persen, 0) / 100.0,
        'net', ii.qty * ii.harga * (1 - coalesce(ii.diskon_persen, 0) / 100.0) - coalesce(ii.promo_discount, 0),
        'm1', clinic_private.lg_promo_cap(p_branch, ii.item_id, 1, ii.harga, v_tgl),
        'bukti', coalesce(ii.promo_discount, 0) > 0.005 and clinic_private.lg_promo_cap(p_branch, ii.item_id, ii.qty, ii.harga, v_tgl) >= ii.promo_discount - 0.005,
        'kecuali', coalesce(ii.promo_discount, 0) > 0.005 and cardinality(st.promo_kecuali) > 0
                   and clinic_private.lg_promo_cap(p_branch, ii.item_id, ii.qty, ii.harga, v_tgl, st.promo_kecuali) >= ii.promo_discount - 0.005
      ) order by ii.created_at, ii.id), '[]'::jsonb) into v_lines
      from public.invoice_items ii where ii.invoice_id = p_dok and ii.item_id = any (st.item_hitung)
       and not exists (select 1 from public.loyalti_grooming_event e where e.sumber = 'klinik' and e.baris_id = ii.id);
  else
    select coalesce(jsonb_agg(jsonb_build_object('baris', si.id, 'item', si.item_id, 'qty', si.qty, 'harga', si.harga,
        'pd', case when coalesce(si.item_discount_value, 0) > 0 then 0 else coalesce(si.promo_discount, 0) end,
        'dlain', case when coalesce(si.item_discount_value, 0) > 0 then least(si.qty * si.harga, case when si.item_discount_type = 'percent' then round(si.qty * si.harga * si.item_discount_value / 100) else si.item_discount_value end) else 0 end,
        'net', si.qty * si.harga - least(si.qty * si.harga, case
           when coalesce(si.item_discount_value, 0) > 0 then case when si.item_discount_type = 'percent' then round(si.qty * si.harga * si.item_discount_value / 100) else si.item_discount_value end
           else coalesce(si.promo_discount, 0) end),
        'm1', clinic_private.lg_promo_cap(p_branch, si.item_id, 1, si.harga, v_tgl),
        'bukti', si.promo_id is not null
                 or (coalesce(si.item_discount_value, 0) = 0 and coalesce(si.promo_discount, 0) > 0.005 and clinic_private.lg_promo_cap(p_branch, si.item_id, si.qty, si.harga, v_tgl) >= si.promo_discount - 0.005),
        'kecuali', (si.promo_id is not null and si.promo_id = any (st.promo_kecuali))
                   or (coalesce(si.item_discount_value, 0) = 0 and coalesce(si.promo_discount, 0) > 0.005 and cardinality(st.promo_kecuali) > 0
                       and clinic_private.lg_promo_cap(p_branch, si.item_id, si.qty, si.harga, v_tgl, st.promo_kecuali) >= si.promo_discount - 0.005)
      ) order by si.source_position nulls last, si.created_at, si.id), '[]'::jsonb) into v_lines
      from public.sale_items si where si.sale_id = p_dok and si.item_id = any (st.item_hitung)
       and not exists (select 1 from public.loyalti_grooming_event e where e.sumber = 'petshop' and e.baris_id = si.id);
  end if;
  if jsonb_array_length(v_lines) = 0 then return 0; end if;
  -- klasifikasi per unit (satu hewan = satu unit). z = per baris: q unit utuh, k unit gratis (klaim) menurut pola promo_discount.
  select coalesce(jsonb_agg(jsonb_build_object('ord', q.ord, 'baris', q.baris, 'item', q.item, 'unit', q.unit, 'harga', q.harga, 'kelas', q.kelas, 'alasan', q.alasan) order by q.ord, q.unit), '[]'::jsonb) into v_units
    from (select z.ord, z.baris, z.item, u.unit, z.harga,
            case when v_periode then 'abaikan' when z.kecuali then 'abaikan' when z.q < 1 then 'abaikan'
                 when u.unit <= z.k then 'klaim'
                 when z.net > 0.005 then case when z.net / greatest(z.qty - z.k, 1) >= st.nilai_min_stempel then 'stempel' else 'abaikan' end
                 else 'abaikan' end as kelas,
            case when v_periode then 'periode' when z.kecuali then 'promo_dikecualikan' when z.q < 1 then 'qty_di_bawah_1'
                 when u.unit <= z.k then null
                 when z.net > 0.005 then case when z.net / greatest(z.qty - z.k, 1) >= st.nilai_min_stempel then null else 'di_bawah_minimum' end
                 else 'gratis_lain' end as alasan
            from (select y.ord, y.baris, y.item, y.harga, y.qty, y.net, y.kecuali, y.q,
                         case when y.q < 1 or not (y.item = any (st.item_gratis)) or y.bukti or y.harga <= 0 then 0
                              when y.net <= 0.005 then y.q
                              when y.dlain <= 0.005 and y.pd > 0.005 and y.harga - y.m1 > 0.005 and y.pd - y.q * y.m1 > 0.005
                                   and round((y.pd - y.q * y.m1) / (y.harga - y.m1)) between 1 and y.q
                                   and abs(y.pd - y.q * y.m1 - round((y.pd - y.q * y.m1) / (y.harga - y.m1)) * (y.harga - y.m1)) <= 1 + 0.01 * y.q
                              then round((y.pd - y.q * y.m1) / (y.harga - y.m1))::integer
                              else 0 end as k
                    from (select l.ord, (l.value ->> 'baris')::uuid as baris, (l.value ->> 'item')::uuid as item, (l.value ->> 'harga')::numeric as harga,
                                 (l.value ->> 'qty')::numeric as qty, (l.value ->> 'net')::numeric as net, (l.value ->> 'kecuali')::boolean as kecuali, (l.value ->> 'bukti')::boolean as bukti,
                                 (l.value ->> 'pd')::numeric as pd, (l.value ->> 'dlain')::numeric as dlain, (l.value ->> 'm1')::numeric as m1,
                                 least(20, floor(coalesce((l.value ->> 'qty')::numeric, 0)))::integer as q
                            from jsonb_array_elements(v_lines) with ordinality as l(value, ord)) y) z
            cross join lateral generate_series(1, greatest(1, z.q)) as u(unit)) q;
  select count(*) filter (where x.kelas = 'stempel')::integer, count(*) filter (where x.kelas = 'klaim')::integer into v_nst, v_ncl
    from jsonb_to_recordset(v_units) as x(ord integer, baris uuid, item uuid, unit integer, harga numeric, kelas text, alasan text);
  select k.stempel into v_s0 from clinic_private.lg_kartu(p_customer, v_tgl, p_waktu) k;
  -- jatah gratis: iterasi sampai stabil (klaim yang tidak kebagian tidak boleh ikut menambah slot)
  g := v_ncl;
  loop
    g2 := least((v_s0 + v_nst + g) / st.ambang, v_ncl);
    exit when g2 = g;
    g := g2;
  end loop;
  insert into public.loyalti_grooming_event(customer_id, sumber, dokumen_id, baris_id, unit_ke, branch_id, pet_id, item_id, tanggal, waktu, jenis, alasan, harga, nilai_gratis, dibuat_oleh)
  select p_customer, p_sumber, p_dok, t.baris, t.unit, p_branch, p_pet, t.item, v_tgl, p_waktu,
         case when t.kelas = 'stempel' then 'stempel' when t.kelas = 'klaim' and t.rn <= g then 'gratis' else 'abaikan' end,
         case when t.kelas = 'klaim' and t.rn > g then 'gratis_tidak_sah' when t.kelas = 'klaim' then null else t.alasan end,
         t.harga, case when t.kelas = 'klaim' and t.rn <= g then t.harga else 0 end, auth.uid()
    from (select x.*, case when x.kelas = 'klaim' then row_number() over (partition by (x.kelas = 'klaim') order by x.harga, x.ord, x.unit) end as rn
            from jsonb_to_recordset(v_units) as x(ord integer, baris uuid, item uuid, unit integer, harga numeric, kelas text, alasan text)) t
  on conflict (sumber, baris_id, unit_ke) where baris_id is not null do nothing;
  get diagnostics v_ins = row_count;
  return v_ins;
end $$;

-- Sinkron malas: semua dokumen lunas pelanggan ini yang punya baris grooming terhitung dan belum tercatat, berurutan menurut waktu.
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
    select 'petshop'::text, s.id, s.branch_id, s.pet_id, s.created_at
      from public.sales s
     where s.customer_id = p_customer and s.voided_at is null and s.payments_finalized_at is not null
       and (s.created_at at time zone 'Asia/Jakarta')::date >= st.tanggal_mulai
       and exists (select 1 from public.sale_items si where si.sale_id = s.id and si.item_id = any (st.item_hitung)
                    and not exists (select 1 from public.loyalti_grooming_event e where e.sumber = 'petshop' and e.baris_id = si.id))
    order by waktu, doc
  loop
    perform clinic_private.lg_proses_dok(d.kind, d.doc, p_customer, d.branch_id, d.pet_id, d.waktu);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

revoke all on function clinic_private.lg_tamp(), clinic_private.lg_hari_ini(), clinic_private.lg_aktif(), clinic_private.lg_peran(), clinic_private.lg_dalam_periode(date),
  clinic_private.lg_semua_cabang(), clinic_private.lg_promo_cap(uuid, uuid, numeric, numeric, date, uuid[]),
  clinic_private.lg_sah(public.loyalti_grooming_event), clinic_private.lg_events_sah(uuid, timestamptz), clinic_private.lg_kartu(uuid, date, timestamptz),
  clinic_private.lg_rencana_core(uuid, date, jsonb, timestamptz), clinic_private.lg_cap(uuid, uuid, jsonb, date),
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
  return clinic_private.lg_rencana_core(p_customer, v_on, p_lines);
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
           and (s.created_at at time zone 'Asia/Jakarta')::date >= greatest(st.tanggal_mulai, p_dari - 1)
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
         and (s.created_at at time zone 'Asia/Jakarta')::date >= st.tanggal_mulai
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
         and (s.created_at at time zone 'Asia/Jakarta')::date >= st.tanggal_mulai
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
--  (b) assert_manual_discount (klinik): tiap baris membawa 'lg_booked' = promo_discount baris (angka yang DIBUKUKAN pada baris).
--  (c) guard_sale_manual_discount (petshop): tiap baris membawa 'lg_booked' = promo_discount baris yang BUKAN promo_id/diskon bawaan barang. Baris klaim (promo_claim_id / kuantitas) ikut membawa 'claim' = promo_discount yang sama,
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
  -- M-1 (review 3): lg_booked hanya diisi bila tagihan dibuat LUNAS ('paid_status' = 'Lunas'); tagihan belum lunas tidak boleh memuat gratis loyalti (tidak menahan dan tidak mengulang hak).
  replacement := $a$,'kind',x.value->>'kind','lg_booked',case when p_invoice->>'paid_status'='Lunas' and x.value->>'promo_discount' ~ '^[0-9]+(\.[0-9]+)?$' then (x.value->>'promo_discount')::numeric else 0 end) /* PROMO_PAKET_GRATIS */ /* LG_BOOKED */$a$;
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
         'lg_booked',case when l.promo_id is null and coalesce(l.item_discount_value,0)=0 then least(coalesce(l.promo_discount,0),l.qty*l.harga) else 0 end)),'[]'::jsonb),count(*) /* LG_BOOKED */$a$;
  md5_exp := '6f8a924cc2f885a4104449faa914858c';
  select pg_get_functiondef(sig), prosrc into definition, old_body from pg_proc where oid = sig;
  if md5(definition) <> md5_exp then raise exception 'LG_JANGKAR: definisi guard_sale_manual_discount berubah (md5 %, diharapkan %)', md5(definition), md5_exp; end if;
  hits := (length(old_body) - length(replace(old_body, anchor, ''))) / length(anchor);
  if hits <> 1 then raise exception 'LG_JANGKAR: jangkar guard_sale_manual_discount berubah (% hit, diharapkan 1)', hits; end if;
  body := replace(old_body, anchor, replacement);
  execute replace(definition, old_body, body);
end $patch$;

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
  foreach f in array array['clinic_private.lg_aktif()', 'clinic_private.lg_sinkron(uuid)', 'clinic_private.lg_cap(uuid,uuid,jsonb,date)', 'clinic_private.lg_kartu(uuid,date,timestamptz)', 'clinic_private.lg_proses_dok(text,uuid,uuid,uuid,uuid,timestamptz)', 'clinic_private.lg_promo_cap(uuid,uuid,numeric,numeric,date,uuid[])', 'clinic_private.lg_semua_cabang()'] loop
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
