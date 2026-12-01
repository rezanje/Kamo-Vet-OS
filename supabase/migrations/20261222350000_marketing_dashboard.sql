-- Dashboard Marketing tahap 1 (permintaan Andri, 1 Des 2026): semua angka dijumlah di database, HANYA BACA.
--
--   public.marketing_dashboard_pelanggan(dari, sampai, cabang, tidur, detail, limit, hari_ini)
--       pelanggan aktif / baru / lama / repeat / tidur (>60/90/180 hari) / retensi / tren; definisi SAMA dengan Ringkasan Dashboard v2
--       (dashboard_ringkasan_transaksi), laporan Akuisisi dan Retensi (dokumen = struk selesai + invoice klinik + faktur grosir hidup;
--       pemilik berkartu per customer_id; akun tampungan CS KAMO PUSAT tidak dihitung pelanggan).
--   public.marketing_dashboard_promo(dari, sampai, cabang, limit)
--       efektivitas promo otomatis / voucher / kode kampanye: kali dipakai, omzet dokumen yang memakainya, potongan, rata-rata, status.
--   public.marketing_dashboard_terlaris(dari, sampai, cabang, bagian, limit)
--       produk & layanan terlaris, Petshop | Klinik, menurut jumlah dan omzet (menggantikan pembacaan ribuan baris di aplikasi).
--   public.marketing_dashboard_hasil_followup(dari, sampai, cabang, hari, limit, hari_ini)
--       corong CRM: Dihubungi -> Menjawab -> Booking -> Datang & transaksi -> Omzet (marketing_followup_log) dan corong pengingat klinik
--       (follow_ups). KORELASI, bukan bukti sebab-akibat: pelanggan bisa saja datang tanpa dihubungi.
--
-- Tidak ada tabel/kebijakan/indeks/data yang diubah. Hak: Admin Online ditolak, anon tanpa EXECUTE, hanya peran aktif; angka rupiah hanya
-- OWNER/ADMIN/ADMIN_UMUM/FINANCE (peran lain mendapat null di kolom rupiah); Hasil Follow Up memakai marketing_followup_allowed() (Akses Grup).
-- Cakupan cabang = public.user_can_access_branch dicek SEKALI per cabang (sama dengan dashboard_ringkasan_transaksi).
--
-- ATURAN ATRIBUSI (blok Hasil Follow Up)
--   * Satuan = PELANGGAN (customer_id), bukan baris. Pelanggan yang dihubungi berkali-kali di periode dihitung sekali: kontak PERTAMA di periode
--     (jenis, hasil, cabang, staf mengikuti kontak itu); jumlah seluruh kontak dilaporkan terpisah.
--   * "Kembali karena follow up" = transaksi PERTAMA pelanggan yang sama (struk selesai / invoice klinik tidak batal / faktur grosir hidup;
--     pemilik yang sama, hewan boleh beda) yang terjadi SESUDAH waktu kontak dan paling lambat N hari (7/14/30) sesudah TANGGAL kontak (WIB).
--     Transaksi sebelum kontak, dan transaksi kedua dst, tidak dihitung.
--   * Kontak yang masa N harinya belum habis (tanggal kontak + N > hari ini) = "belum matang": tetap dihitung Dihubungi, tidak masuk persen kembali.
--   * Menjawab = hasil Tertarik / Nanti / Tidak berminat. Tidak menjawab = Tidak diangkat / Nomor salah.
--   * Booking: tabel bookings (formulir online) hanya menyimpan nomor HP, bukan pelanggan -> dicocokkan lewat nomor HP yang sudah dinormalisasi.
--     Bila tabel bookings kosong, tahap ini ditandai belum terbaca (jujur), bukan nol.
--   * Jenis transaksi per baris: vaksin / grooming / berobat (klinik non-produk) / produk / lainnya; omzet transaksi dibagi ke jenis sebanding nilai baris.
--   * Pembanding: pelanggan "lama tidak balik" pada awal periode yang TIDAK dihubungi; pengingat klinik: diingatkan vs belum diingatkan.
--
-- Batal (satu transaksi):
--   drop function public.marketing_dashboard_hasil_followup(date, date, uuid, integer, integer, date);
--   drop function public.marketing_dashboard_terlaris(date, date, uuid, text, integer);
--   drop function public.marketing_dashboard_promo(date, date, uuid, integer);
--   drop function public.marketing_dashboard_pelanggan(date, date, uuid, integer, text, integer, date);
--   drop function clinic_private.marketing_jenis_dok(uuid[]);  drop function clinic_private.marketing_jenis_baris(boolean, text, text, text[]);
--   drop function clinic_private.marketing_dok(uuid[], boolean, date);  drop function clinic_private.marketing_tampungan();
set local lock_timeout = '5s';

do $check$
declare
  v_nama text;
begin
  select c.name into v_nama from public.customers c where c.id = '99516b73-4075-4a08-8a10-2c404fe71cac'::uuid;
  if found and v_nama is distinct from 'CS KAMO PUSAT' then
    raise exception 'MARKETING_DASHBOARD_TAMPUNGAN: id akun tampungan 99516b73-... kini bernama "%" (bukan CS KAMO PUSAT); migrasi dihentikan', v_nama;
  end if;
end;
$check$;

-- ───────────── 1. Bahan hitung (tidak bisa dipanggil klien) ─────────────
create or replace function clinic_private.marketing_tampungan() returns uuid[]
language sql immutable security invoker set search_path = '' as $fn$
  select array['99516b73-4075-4a08-8a10-2c404fe71cac']::uuid[]
$fn$;
revoke all on function clinic_private.marketing_tampungan() from public, anon, authenticated, service_role;

-- Semua dokumen transaksi (selama-lamanya sampai p_sampai) di cabang yang boleh dibaca. Aturan dokumen = dashboard_ringkasan_transaksi v2.
create or replace function clinic_private.marketing_dok(p_boleh uuid[], p_null_ok boolean, p_sampai date)
returns table (kanal text, bagian text, dok_id uuid, visit_id uuid, customer_id uuid, pemilik uuid, branch_id uuid, tgl date, ts timestamptz, omzet numeric)
language plpgsql stable security definer set search_path = '' as $fn$
#variable_conflict use_column
declare
  v_akhir timestamptz := (p_sampai + 1)::timestamp at time zone 'Asia/Jakarta' - interval '1 microsecond';
begin
  return query
  with d as (
    select case when coalesce(s.channel, '') = '' then 'POS' else 'Online' end as kanal, 'Petshop'::text as bagian,
           s.id as dok_id, null::uuid as visit_id, s.customer_id, s.branch_id, (s.created_at at time zone 'Asia/Jakarta')::date as tgl, s.created_at as ts,
           coalesce(s.total, 0) - coalesce(r.jumlah, 0) as omzet
    from public.sales s
    left join lateral (select sum(coalesce(x.total, 0)) as jumlah from public.sales_returns x where x.sale_id = s.id and x.voided_at is null) r on true
    where s.created_at <= v_akhir and s.branch_id = any (p_boleh) and s.voided_at is null
      and (s.payment_plan is null or jsonb_typeof(s.payment_plan) = 'null' or s.payments_finalized_at is not null)
    union all
    select 'Klinik', 'Klinik', i.id, i.visit_id, v.customer_id, v.branch_id, (i.created_at at time zone 'Asia/Jakarta')::date, i.created_at,
           coalesce(i.total, 0) - coalesce(rf.jumlah, 0)
    from public.invoices i
    join public.visits v on v.id = i.visit_id
    left join lateral (select sum(coalesce(x.total, 0)) as jumlah from public.clinic_refunds x where x.invoice_id = i.id) rf on true
    where i.voided_at is null and i.created_at <= v_akhir
      and (v.branch_id = any (p_boleh) or (v.branch_id is null and p_null_ok))
    union all
    select 'Grosir', 'Petshop', f.id, null::uuid, f.customer_id, f.branch_id, f.tanggal, f.tanggal::timestamp at time zone 'Asia/Jakarta',
           coalesce(f.total, 0) - coalesce(rg.jumlah, 0)
    from public.sales_invoices f
    left join lateral (select sum(coalesce(x.total, 0)) as jumlah from public.wholesale_returns x where x.invoice_id = f.id and x.status = 'posted') rg on true
    where f.tanggal <= p_sampai and f.branch_id = any (p_boleh)
      and lower(btrim(coalesce(f.status, ''))) <> 'batal' and f.voided_on is null and f.opening_batch_id is null
      and coalesce(f.kategori, 'umum') <> 'selisih_stok'
      and not exists (select 1 from public.sales_invoices g
                      where g.replaces_invoice_id = f.id and g.tanggal <= p_sampai and g.branch_id = any (p_boleh))
  )
  select d.kanal, d.bagian, d.dok_id, d.visit_id, d.customer_id,
         case when d.customer_id = any (clinic_private.marketing_tampungan()) then null else d.customer_id end,
         d.branch_id, d.tgl, d.ts, d.omzet
  from d;
end $fn$;
revoke all on function clinic_private.marketing_dok(uuid[], boolean, date) from public, anon, authenticated, service_role;

-- Jenis satu baris transaksi: vaksin / grooming / berobat / produk / lainnya. p_kat = nama kategori barang (huruf besar) dan induknya.
create or replace function clinic_private.marketing_jenis_baris(p_klinik boolean, p_item_type text, p_nama text, p_kat text[])
returns text
language sql immutable security invoker set search_path = '' as $fn$
  select case
    -- Vaksin: kategori VAKSIN*/PROMO VACCINE, atau nama memuat vaksin/vaccine pada jasa/paket/tindakan (BUKAN makanan "Post Vaccine").
    when exists (select 1 from unnest(coalesce(p_kat, '{}'::text[])) k where k like 'VAKSIN%' or k like 'PROMO VACCINE%')
      or (coalesce(p_nama, '') ~* '(vaksin|vaccine)'
          and (p_item_type is null or p_item_type in ('Jasa', 'Grup') or 'TINDAKAN' = any (coalesce(p_kat, '{}'::text[])))) then 'vaksin'
    -- Grooming: jasa/paket (bukan barang persediaan: shampoo/alat grooming) di kategori GROOMING atau bernama grooming (bukan konsultasi/registrasi).
    when (p_item_type is null or p_item_type <> 'Persediaan')
      and ('GROOMING' = any (coalesce(p_kat, '{}'::text[]))
           or (coalesce(p_nama, '') ilike '%grooming%' and coalesce(p_nama, '') !~* '(konsultasi|registrasi)')) then 'grooming'
    -- Perawatan klinik yang pasti berobat.
    when exists (select 1 from unnest(coalesce(p_kat, '{}'::text[])) k
                 where k like 'RAWAT INAP%' or k = 'KONSULTASI' or k = 'HOME VISIT' or k like 'CU HOME VISIT%' or k = 'SCALING' or k like 'SCALING GIGI%'
                    or k = 'TINDAKAN' or k like '%TINDAKAN' or k = 'CHECK UP' or k = 'CARE'
                    or (k like 'VISIT%' and k not like '%PET HOTEL%')) then 'berobat'
    -- Layanan/biaya bukan berobat dan bukan belanja.
    when exists (select 1 from unnest(coalesce(p_kat, '{}'::text[])) k
                 where k like 'REGISTRASI%' or k = 'REG MEMBER' or k like '%DELIVERY%' or k = 'MEMBER' or k like '%VOUCHER%' or k like 'KUPON%'
                    or k like 'LAIN LAIN%' or k like '%PET HOTEL%' or k like '%OPERASIONAL%' or k = 'BRANDING' or k like 'BRANDING %' or k like 'ATK%'
                    or k = 'BAHAN BAKU' or k = 'GEMBOK' or k = 'KANTONG' or k = 'JASA' or k like 'JASA %' or k like 'SERVICE%') then 'lainnya'
    when not p_klinik then case when p_item_type = 'Jasa' then 'lainnya' else 'produk' end
    -- Klinik: barang dagangan (makanan, pasir, aksesoris, shampoo, camilan, bundling) = produk; selebihnya (obat, BMHP, tindakan, resep) = berobat.
    when exists (select 1 from unnest(coalesce(p_kat, '{}'::text[])) k
                 where k in ('DRY CAT', 'DRY DOG', 'WET CAN CAT', 'WET CAN DOG', 'WET POUCH CAT', 'WET POUCH DOG', 'SNACK CAT', 'SNACK DOG', 'CAT LITTER',
                             'ACCESORIS', 'SHAMPOO', 'PARFUME', 'PET ODOR', 'SUSU', 'MAKANAN', 'RABBIT & HAMSTER FOOD', 'CAT FOOD PUSH', 'KONSINYASI', 'OEM')
                    or k like 'PROMO%' or k like 'BUNDLING%') then 'produk'
    else 'berobat'
  end
$fn$;
revoke all on function clinic_private.marketing_jenis_baris(boolean, text, text, text[]) from public, anon, authenticated, service_role;

-- Jenis & nilai per dokumen (baris struk, baris invoice, baris faktur grosir). Satu baris hasil = satu dokumen x satu jenis.
create or replace function clinic_private.marketing_jenis_dok(p_ids uuid[])
returns table (dok_id uuid, jenis text, nilai numeric)
language plpgsql stable security definer set search_path = '' as $fn$
#variable_conflict use_column
begin
  return query
  with kat as (
    select i.id, i.item_type::text as item_type,
           array_remove(array[upper(c.name), upper(p.name), upper(g.name)], null) as kat
    from public.items i
    left join public.item_categories c on c.id = i.category_id
    left join public.item_categories p on p.id = c.parent_id
    left join public.item_categories g on g.id = p.parent_id
  ), baris as (
    -- Baris struk: diskon manual kasir MENANG atas promo (lineDiscount di pos-calc), dibatasi nilai baris.
    select si.sale_id as dok_id, false as klinik, k.item_type, si.nama::text as nama, k.kat,
           greatest(0, si.qty * si.harga - least(greatest(case when mm.m > 0 then mm.m else coalesce(si.promo_discount, 0) end, 0), si.qty * si.harga)) as nilai
    from public.sale_items si
    cross join lateral (select case when si.item_discount_type = 'percent' then round(si.qty * si.harga * coalesce(si.item_discount_value, 0) / 100)
                                    else coalesce(si.item_discount_value, 0) end as m) mm
    left join kat k on k.id = si.item_id
    where si.sale_id = any (p_ids)
    union all
    select ii.invoice_id, true, k.item_type, coalesce(ii.deskripsi, '')::text, k.kat,
           greatest(0, ii.qty * ii.harga * (1 - coalesce(ii.diskon_persen, 0) / 100) - coalesce(ii.promo_discount, 0))
    from public.invoice_items ii
    left join kat k on k.id = ii.item_id
    where ii.invoice_id = any (p_ids)
    union all
    select sii.invoice_id, false, k.item_type, sii.nama::text, k.kat, greatest(0, sii.qty * sii.harga - coalesce(sii.diskon, 0))
    from public.sales_invoice_items sii
    left join kat k on k.id = sii.item_id
    where sii.invoice_id = any (p_ids)
  ), nilai as (
    select b.dok_id, b.klinik, b.item_type, b.nama, b.kat, b.nilai from baris b
  )
  select n.dok_id, clinic_private.marketing_jenis_baris(n.klinik, n.item_type, n.nama, n.kat), sum(n.nilai)
  from nilai n
  group by n.dok_id, clinic_private.marketing_jenis_baris(n.klinik, n.item_type, n.nama, n.kat);
end $fn$;
revoke all on function clinic_private.marketing_jenis_dok(uuid[]) from public, anon, authenticated, service_role;

-- ───────────── 2. Pelanggan ─────────────
create or replace function public.marketing_dashboard_pelanggan(
  p_dari date, p_sampai date, p_cabang uuid default null, p_tidur integer default 90,
  p_detail text default null, p_limit integer default 0, p_hari_ini date default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
#variable_conflict use_column
declare
  v_hari date := coalesce(p_hari_ini, (now() at time zone 'Asia/Jakarta')::date);
  v_acuan date;
  v_len integer;
  v_prev_dari date;
  v_prev_sampai date;
  v_peran text;
  v_uang boolean;
  v_boleh uuid[];
  v_null_ok boolean;
  v_mingguan boolean;
  v_out jsonb;
begin
  perform admin_online_private.deny_admin_online();
  if p_dari is null or p_sampai is null or p_dari > p_sampai or p_sampai - p_dari > 400 then
    raise exception 'MARKETING_DASHBOARD_PERIODE: tanggal awal/akhir wajib diisi, urut, dan paling lama 400 hari' using errcode = '22023';
  end if;
  if p_tidur is null or p_tidur not in (60, 90, 180) then
    raise exception 'MARKETING_DASHBOARD_TIDUR: pilih 60, 90 atau 180 hari' using errcode = '22023';
  end if;
  if p_detail is not null and p_detail not in ('aktif', 'baru', 'lama', 'tidur') then
    raise exception 'MARKETING_DASHBOARD_DETAIL: aktif, baru, lama atau tidur' using errcode = '22023';
  end if;
  if p_limit is null or p_limit < 0 or p_limit > 5000 then
    raise exception 'MARKETING_DASHBOARD_BATAS: 0 sampai 5000 baris' using errcode = '22023';
  end if;
  select p.role::text into v_peran from public.profiles p where p.id = (select auth.uid()) and p.is_active is true;
  if v_peran is null then
    raise exception 'MARKETING_DASHBOARD_PERAN: hanya akun aktif' using errcode = '42501';
  end if;
  v_uang := v_peran in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE');
  select coalesce(array_agg(b.id), '{}'::uuid[]) into v_boleh from public.branches b where public.user_can_access_branch(b.id);
  v_null_ok := coalesce(public.user_can_access_branch(null::uuid), false);
  v_acuan := least(p_sampai, v_hari);
  v_len := p_sampai - p_dari + 1;
  v_prev_dari := p_dari - v_len;
  v_prev_sampai := p_dari - 1;
  v_mingguan := v_len > 31;

  with dk as materialized (
    select d.pemilik, d.branch_id, d.tgl, d.ts, d.dok_id, d.omzet
    from clinic_private.marketing_dok(v_boleh, v_null_ok, p_sampai) d
    where d.pemilik is not null
  ), pp as materialized (
    select d.pemilik, min(d.tgl) as pertama, max(d.tgl) as terakhir, (array_agg(d.branch_id order by d.ts, d.dok_id))[1] as cab_pertama
    from dk d group by d.pemilik
  ), per as materialized (
    select d.pemilik, count(*) as trx, sum(d.omzet) as omzet, count(distinct d.tgl) as hari_n
    from dk d
    where d.tgl >= p_dari and d.tgl <= p_sampai and (p_cabang is null or d.branch_id = p_cabang)
    group by d.pemilik
  ), prev as materialized (
    select distinct d.pemilik from dk d
    where d.tgl >= v_prev_dari and d.tgl <= v_prev_sampai and (p_cabang is null or d.branch_id = p_cabang)
  ), tidur as materialized (
    select p.pemilik, p.terakhir, v_acuan - p.terakhir as hari_diam, p.cab_pertama
    from pp p
    where v_acuan - p.terakhir > p_tidur and (p_cabang is null or p.cab_pertama = p_cabang)
  ), kls as materialized (
    select r.pemilik, r.trx, r.omzet, r.hari_n, p.pertama, p.terakhir, p.cab_pertama, (p.pertama >= p_dari) as baru
    from per r join pp p on p.pemilik = r.pemilik
  ), tren as (
    select b.t, count(distinct x.pemilik) as aktif, count(x.pemilik) as trx, sum(x.omzet) as omzet
    from (select distinct case when v_mingguan then date_trunc('week', g)::date else g::date end as t
          from generate_series(p_dari::timestamp, p_sampai::timestamp, interval '1 day') g) b
    left join lateral (
      select d.pemilik, d.omzet from dk d
      where d.tgl >= p_dari and d.tgl <= p_sampai and (p_cabang is null or d.branch_id = p_cabang)
        and (case when v_mingguan then date_trunc('week', d.tgl)::date else d.tgl end) = b.t
    ) x on true
    group by b.t
  ), tren_baru as (
    select (case when v_mingguan then date_trunc('week', k.pertama)::date else k.pertama end) as t, count(*) as baru
    from kls k where k.baru group by 1
  ), rinci as (
    select k.pemilik, c.name as nama, k.trx, k.omzet, k.pertama, k.terakhir, b.name as cabang, (v_acuan - k.terakhir) as hari_diam
    from kls k
    join public.customers c on c.id = k.pemilik
    left join public.branches b on b.id = k.cab_pertama
    where p_limit > 0 and (case p_detail when 'aktif' then true when 'baru' then k.baru when 'lama' then not k.baru else false end)
    union all
    select t.pemilik, c.name, null, null, p.pertama, t.terakhir, b.name, t.hari_diam
    from tidur t
    join pp p on p.pemilik = t.pemilik
    join public.customers c on c.id = t.pemilik
    left join public.branches b on b.id = t.cab_pertama
    where p_limit > 0 and p_detail = 'tidur'
  )
  select jsonb_build_object(
    'dari', p_dari, 'sampai', p_sampai, 'cabang', p_cabang, 'tidur_hari', p_tidur, 'acuan', v_acuan, 'lihat_omzet', v_uang,
    'aktif', (select count(*) from kls),
    'baru', (select count(*) from kls where baru),
    'lama', (select count(*) from kls where not baru),
    'repeat', (select count(*) from kls where hari_n >= 2),
    'trx', (select coalesce(sum(trx), 0) from kls),
    'omzet', case when v_uang then (select coalesce(sum(omzet), 0) from kls) else null end,
    'tidur', (select count(*) from tidur),
    'tidur_bucket', jsonb_build_object(
        '60', (select count(*) from pp p where v_acuan - p.terakhir > 60 and (p_cabang is null or p.cab_pertama = p_cabang)),
        '90', (select count(*) from pp p where v_acuan - p.terakhir > 90 and (p_cabang is null or p.cab_pertama = p_cabang)),
        '180', (select count(*) from pp p where v_acuan - p.terakhir > 180 and (p_cabang is null or p.cab_pertama = p_cabang))),
    'periode_lalu', jsonb_build_object('dari', v_prev_dari, 'sampai', v_prev_sampai,
        'aktif', (select count(*) from prev), 'kembali', (select count(*) from prev x join per r on r.pemilik = x.pemilik)),
    'tren_mingguan', v_mingguan,
    'tren', coalesce((select jsonb_agg(jsonb_build_object('t', t.t, 'aktif', t.aktif, 'baru', coalesce(tb.baru, 0), 'trx', t.trx,
                                                          'omzet', case when v_uang then coalesce(t.omzet, 0) else null end) order by t.t)
                      from tren t left join tren_baru tb on tb.t = t.t), '[]'::jsonb),
    'detail_jenis', p_detail,
    'detail_total', case p_detail when 'aktif' then (select count(*) from kls) when 'baru' then (select count(*) from kls where baru)
                                  when 'lama' then (select count(*) from kls where not baru) when 'tidur' then (select count(*) from tidur) else 0 end,
    'detail', coalesce((select jsonb_agg(jsonb_build_object('customer_id', x.pemilik, 'nama', x.nama, 'trx', x.trx,
                                                            'omzet', case when v_uang then x.omzet else null end,
                                                            'pertama', x.pertama, 'terakhir', x.terakhir, 'cabang', x.cabang, 'hari_diam', x.hari_diam)
                                         order by (case when p_detail = 'tidur' then x.hari_diam end) desc nulls last, x.omzet desc nulls last, x.nama, x.pemilik)
                        from (select * from rinci order by (case when p_detail = 'tidur' then hari_diam end) desc nulls last, omzet desc nulls last, nama, pemilik limit p_limit) x),
                        '[]'::jsonb)
  ) into v_out;
  return v_out;
end $fn$;
comment on function public.marketing_dashboard_pelanggan(date, date, uuid, integer, text, integer, date)
  is 'Hanya baca. Dashboard Marketing: pelanggan aktif/baru/lama/repeat/tidur/retensi/tren (definisi sama dengan Ringkasan Dashboard v2, Akuisisi, Retensi).';
revoke all on function public.marketing_dashboard_pelanggan(date, date, uuid, integer, text, integer, date) from public, anon, service_role;
grant execute on function public.marketing_dashboard_pelanggan(date, date, uuid, integer, text, integer, date) to authenticated;

-- ───────────── 3. Efektivitas promo & voucher ─────────────
create or replace function public.marketing_dashboard_promo(
  p_dari date, p_sampai date, p_cabang uuid default null, p_limit integer default 10, p_hari_ini date default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
#variable_conflict use_column
declare
  v_hari date := coalesce(p_hari_ini, (now() at time zone 'Asia/Jakarta')::date);
  v_peran text;
  v_uang boolean;
  v_boleh uuid[];
  v_null_ok boolean;
  v_mulai timestamptz;
  v_akhir timestamptz;
  v_out jsonb;
begin
  perform admin_online_private.deny_admin_online();
  if p_dari is null or p_sampai is null or p_dari > p_sampai or p_sampai - p_dari > 400 then
    raise exception 'MARKETING_DASHBOARD_PERIODE: tanggal awal/akhir wajib diisi, urut, dan paling lama 400 hari' using errcode = '22023';
  end if;
  if p_limit is null or p_limit < 0 or p_limit > 5000 then
    raise exception 'MARKETING_DASHBOARD_BATAS: 0 sampai 5000 baris' using errcode = '22023';
  end if;
  select p.role::text into v_peran from public.profiles p where p.id = (select auth.uid()) and p.is_active is true;
  if v_peran is null then
    raise exception 'MARKETING_DASHBOARD_PERAN: hanya akun aktif' using errcode = '42501';
  end if;
  v_uang := v_peran in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE');
  select coalesce(array_agg(b.id), '{}'::uuid[]) into v_boleh from public.branches b where public.user_can_access_branch(b.id);
  v_null_ok := coalesce(public.user_can_access_branch(null::uuid), false);
  v_mulai := p_dari::timestamp at time zone 'Asia/Jakarta';
  v_akhir := (p_sampai + 1)::timestamp at time zone 'Asia/Jakarta' - interval '1 microsecond';

  with ds as materialized (
    -- struk selesai (aturan laporan Promo: bukan batal, pembayaran final/ tanpa rencana), omzet = total - retur struk
    select s.id, s.voucher_code, s.campaign_code, s.payments_finalized_at, s.discount, s.diskon_kategori, s.poin_digunakan,
           coalesce(s.total, 0) - coalesce(r.jumlah, 0) as omzet
    from public.sales s
    left join lateral (select sum(coalesce(x.total, 0)) as jumlah from public.sales_returns x where x.sale_id = s.id and x.voided_at is null) r on true
    where s.created_at >= v_mulai and s.created_at <= v_akhir
      and s.branch_id = any (v_boleh) and (p_cabang is null or s.branch_id = p_cabang)
      and s.voided_at is null
      and (s.payment_plan is null or jsonb_typeof(s.payment_plan) = 'null' or s.payments_finalized_at is not null)
  ), di as materialized (
    select i.id, i.voucher_code, i.campaign_code, i.discount,
           coalesce(i.total, 0) - coalesce(rf.jumlah, 0) as omzet
    from public.invoices i
    join public.visits v on v.id = i.visit_id
    left join lateral (select sum(coalesce(x.total, 0)) as jumlah from public.clinic_refunds x where x.invoice_id = i.id) rf on true
    where i.voided_at is null and i.created_at >= v_mulai and i.created_at <= v_akhir
      and (v.branch_id = any (v_boleh) or (v.branch_id is null and v_null_ok))
      and (p_cabang is null or v.branch_id = p_cabang)
  ), g as materialized (
    -- (jenis, kunci, dokumen, omzet dokumen, potongan, baris kena)
    select 'promo'::text as jenis, si.promo_id::text as kunci, si.sale_id as dok_id, ds.omzet, sum(coalesce(si.promo_discount, 0)) as diskon, count(*) as baris
    from public.sale_items si join ds on ds.id = si.sale_id
    where si.promo_id is not null
    group by si.promo_id, si.sale_id, ds.omzet
    union all
    select 'promo', l.promo_id::text, l.invoice_id, di.omzet, sum(l.potongan), count(*)
    from public.invoice_promo_lines l join di on di.id = l.invoice_id
    where l.promo_id is not null
    group by l.promo_id, l.invoice_id, di.omzet
    union all
    -- voucher: potongan = diskon dokumen di luar diskon baris dan poin (menyatu dengan diskon manual: batas atas, seperti laporan Promo)
    select 'voucher', ds.voucher_code, ds.id, ds.omzet,
           greatest(0, coalesce(ds.discount, 0) - coalesce(ds.poin_digunakan, 0) - coalesce(ld.jumlah, 0)), 0
    from ds
    left join lateral (
      select sum(least(greatest(case when coalesce(case when x.item_discount_type = 'percent' then round(x.qty * x.harga * coalesce(x.item_discount_value, 0) / 100)
                                                         else coalesce(x.item_discount_value, 0) end, 0) > 0
                                     then case when x.item_discount_type = 'percent' then round(x.qty * x.harga * coalesce(x.item_discount_value, 0) / 100)
                                               else coalesce(x.item_discount_value, 0) end
                                     else coalesce(x.promo_discount, 0) end, 0), x.qty * x.harga)) as jumlah
      from public.sale_items x where x.sale_id = ds.id) ld on true
    where ds.voucher_code is not null
    union all
    select 'voucher', di.voucher_code, di.id, di.omzet, greatest(0, coalesce(di.discount, 0) - coalesce(lp.jumlah, 0)), 0
    from di
    left join lateral (select sum(l.potongan) as jumlah from public.invoice_promo_lines l where l.invoice_id = di.id) lp on true
    where di.voucher_code is not null
    union all
    -- kode kampanye: struk harus final (sama dengan database campaign_code_used); potongan = seluruh diskon dokumen (batas atas)
    select 'kampanye', ds.campaign_code, ds.id, ds.omzet, coalesce(ds.diskon_kategori, 0) + coalesce(ds.discount, 0), 0
    from ds where ds.campaign_code is not null and ds.payments_finalized_at is not null
    union all
    select 'kampanye', di.campaign_code, di.id, di.omzet, coalesce(di.discount, 0), 0
    from di where di.campaign_code is not null
  ), a as materialized (
    select g.jenis, g.kunci, count(distinct g.dok_id) as dipakai, sum(g.omzet) as omzet, sum(g.diskon) as diskon, sum(g.baris) as baris
    from g group by g.jenis, g.kunci
  ), r as materialized (
    select a.jenis, a.kunci, a.dipakai, a.omzet, a.diskon, a.baris,
           case a.jenis
             when 'promo' then coalesce(p.name, '(promo terhapus)')
             when 'voucher' then a.kunci
             else a.kunci end as nama,
           case a.jenis
             when 'promo' then case when p.id is null then 'terhapus'
                                    when p.valid_until is not null and p.valid_until < v_hari then 'kadaluarsa'
                                    when not p.is_active then 'nonaktif'
                                    when p.valid_from is not null and p.valid_from > v_hari then 'terjadwal' else 'aktif' end
             when 'voucher' then case when v.id is null then 'terhapus'
                                      when v.valid_until is not null and v.valid_until < v_hari then 'kadaluarsa'
                                      when not v.is_active then 'nonaktif'
                                      when v.valid_from is not null and v.valid_from > v_hari then 'terjadwal' else 'aktif' end
             else case when k.id is null then 'terhapus' when not k.is_active then 'nonaktif' else 'aktif' end end as status,
           case a.jenis when 'promo' then p.promo_type when 'voucher' then v.tipe else coalesce(k.note, '') end as tipe
    from a
    left join public.promos p on a.jenis = 'promo' and p.id::text = a.kunci
    left join public.vouchers v on a.jenis = 'voucher' and v.code = a.kunci
    left join public.campaign_codes k on a.jenis = 'kampanye' and k.code = a.kunci
  ), tot as (
    select j.jenis, count(distinct j.kunci) as jumlah,
           (select count(*) from (select distinct x.dok_id from g x where x.jenis = j.jenis) z) as dipakai,
           (select coalesce(sum(z.omzet), 0) from (select distinct on (x.dok_id) x.dok_id, x.omzet from g x where x.jenis = j.jenis order by x.dok_id) z) as omzet,
           coalesce(sum(j.diskon), 0) as diskon
    from g j group by j.jenis
  )
  select jsonb_build_object(
    'dari', p_dari, 'sampai', p_sampai, 'cabang', p_cabang, 'lihat_omzet', v_uang,
    'dokumen', (select count(*) from ds) + (select count(*) from di),
    'omzet_dokumen', case when v_uang then (select coalesce(sum(omzet), 0) from ds) + (select coalesce(sum(omzet), 0) from di) else null end,
    'aktif_tanpa_pakai', jsonb_build_object(
        'promo', (select count(*) from public.promos p where p.is_active and (p.valid_until is null or p.valid_until >= v_hari) and (p.valid_from is null or p.valid_from <= v_hari)
                    and not exists (select 1 from a where a.jenis = 'promo' and a.kunci = p.id::text)),
        'voucher', (select count(*) from public.vouchers v where v.is_active and (v.valid_until is null or v.valid_until >= v_hari) and (v.valid_from is null or v.valid_from <= v_hari)
                    and not exists (select 1 from a where a.jenis = 'voucher' and a.kunci = v.code))),
    'blok', (select jsonb_object_agg(j.jenis, jsonb_build_object(
        'jumlah', coalesce(t.jumlah, 0), 'dipakai', coalesce(t.dipakai, 0),
        'omzet', case when v_uang then coalesce(t.omzet, 0) else null end, 'diskon', case when v_uang then coalesce(t.diskon, 0) else null end,
        'rata', case when v_uang and coalesce(t.dipakai, 0) > 0 then round(t.omzet / t.dipakai, 2) else null end,
        'baris', coalesce((select jsonb_agg(jsonb_build_object('kunci', x.kunci, 'nama', x.nama, 'tipe', x.tipe, 'status', x.status, 'dipakai', x.dipakai, 'baris_kena', x.baris,
                                  'omzet', case when v_uang then x.omzet else null end, 'diskon', case when v_uang then x.diskon else null end,
                                  'rata', case when v_uang and x.dipakai > 0 then round(x.omzet / x.dipakai, 2) else null end)
                              order by x.dipakai desc, x.diskon desc, x.nama, x.kunci)
                          from (select * from r where r.jenis = j.jenis order by r.dipakai desc, r.diskon desc, r.nama, r.kunci limit p_limit) x), '[]'::jsonb)))
      from (values ('promo'), ('voucher'), ('kampanye')) j(jenis) left join tot t on t.jenis = j.jenis)
  ) into v_out;
  return v_out;
end $fn$;
comment on function public.marketing_dashboard_promo(date, date, uuid, integer, date)
  is 'Hanya baca. Efektivitas promo otomatis, voucher, kode kampanye: kali dipakai, omzet dokumen, potongan, status.';
revoke all on function public.marketing_dashboard_promo(date, date, uuid, integer, date) from public, anon, service_role;
grant execute on function public.marketing_dashboard_promo(date, date, uuid, integer, date) to authenticated;

-- ───────────── 4. Produk & layanan terlaris ─────────────
create or replace function public.marketing_dashboard_terlaris(
  p_dari date, p_sampai date, p_cabang uuid default null, p_bagian text default 'semua', p_limit integer default 10
) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
#variable_conflict use_column
declare
  v_peran text;
  v_uang boolean;
  v_boleh uuid[];
  v_null_ok boolean;
  v_mulai timestamptz;
  v_akhir timestamptz;
  v_out jsonb;
begin
  perform admin_online_private.deny_admin_online();
  if p_dari is null or p_sampai is null or p_dari > p_sampai or p_sampai - p_dari > 400 then
    raise exception 'MARKETING_DASHBOARD_PERIODE: tanggal awal/akhir wajib diisi, urut, dan paling lama 400 hari' using errcode = '22023';
  end if;
  if p_bagian is null or p_bagian not in ('semua', 'Petshop', 'Klinik') then
    raise exception 'MARKETING_DASHBOARD_BAGIAN: semua, Petshop atau Klinik' using errcode = '22023';
  end if;
  if p_limit is null or p_limit < 0 or p_limit > 5000 then
    raise exception 'MARKETING_DASHBOARD_BATAS: 0 sampai 5000 baris' using errcode = '22023';
  end if;
  select p.role::text into v_peran from public.profiles p where p.id = (select auth.uid()) and p.is_active is true;
  if v_peran is null then
    raise exception 'MARKETING_DASHBOARD_PERAN: hanya akun aktif' using errcode = '42501';
  end if;
  v_uang := v_peran in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE');
  select coalesce(array_agg(b.id), '{}'::uuid[]) into v_boleh from public.branches b where public.user_can_access_branch(b.id);
  v_null_ok := coalesce(public.user_can_access_branch(null::uuid), false);
  v_mulai := p_dari::timestamp at time zone 'Asia/Jakarta';
  v_akhir := (p_sampai + 1)::timestamp at time zone 'Asia/Jakarta' - interval '1 microsecond';

  with kat as (
    -- jenis dihitung SEKALI per barang (bukan per baris transaksi)
    select x.id, x.item_type, clinic_private.marketing_jenis_baris(false, x.item_type, x.nama, x.kat) as jp,
           clinic_private.marketing_jenis_baris(true, x.item_type, x.nama, x.kat) as jk
    from (select i.id, i.item_type::text as item_type, i.name::text as nama, array_remove(array[upper(c.name), upper(p.name), upper(g.name)], null) as kat
          from public.items i
          left join public.item_categories c on c.id = i.category_id
          left join public.item_categories p on p.id = c.parent_id
          left join public.item_categories g on g.id = p.parent_id) x
  ), baris0 as materialized (
    -- Petshop: baris struk selesai (kasir + online); nilai = qty x harga - potongan baris (diskon manual menang atas promo).
    select 'Petshop'::text as bagian, coalesce(si.item_id::text, 'n:' || lower(btrim(si.nama))) as kunci, btrim(si.nama)::text as nama,
           si.qty::numeric as qty, si.sale_id as dok_id,
           greatest(0, si.qty * si.harga - least(greatest(case when mm.m > 0 then mm.m else coalesce(si.promo_discount, 0) end, 0), si.qty * si.harga)) as nilai,
           (it.item_type = 'Jasa') as layanan,
           coalesce(it.jp, clinic_private.marketing_jenis_baris(false, null, si.nama::text, null)) as jenis
    from public.sales s
    join public.sale_items si on si.sale_id = s.id
    cross join lateral (select case when si.item_discount_type = 'percent' then round(si.qty * si.harga * coalesce(si.item_discount_value, 0) / 100)
                                    else coalesce(si.item_discount_value, 0) end as m) mm
    left join kat it on it.id = si.item_id
    where p_bagian in ('semua', 'Petshop')
      and s.created_at >= v_mulai and s.created_at <= v_akhir
      and s.branch_id = any (v_boleh) and (p_cabang is null or s.branch_id = p_cabang)
      and s.voided_at is null
      and (s.payment_plan is null or jsonb_typeof(s.payment_plan) = 'null' or s.payments_finalized_at is not null)
    union all
    -- Klinik: baris invoice klinik tidak batal.
    select 'Klinik', coalesce(ii.item_id::text, 'n:' || lower(btrim(ii.deskripsi))), btrim(ii.deskripsi)::text, ii.qty::numeric, ii.invoice_id,
           greatest(0, ii.qty * ii.harga * (1 - coalesce(ii.diskon_persen, 0) / 100) - coalesce(ii.promo_discount, 0)),
           (ii.jenis = 'jasa'),
           coalesce(it.jk, clinic_private.marketing_jenis_baris(true, null, ii.deskripsi::text, null))
    from public.invoices i
    join public.visits v on v.id = i.visit_id
    join public.invoice_items ii on ii.invoice_id = i.id
    left join kat it on it.id = ii.item_id
    where p_bagian in ('semua', 'Klinik')
      and i.voided_at is null and i.created_at >= v_mulai and i.created_at <= v_akhir
      and (v.branch_id = any (v_boleh) or (v.branch_id is null and v_null_ok))
      and (p_cabang is null or v.branch_id = p_cabang)
  ), baris as (
    -- biaya & layanan bukan dagangan (ongkir, registrasi, voucher, biaya admin) tidak ikut peringkat; dilaporkan terpisah
    select * from baris0 b where b.jenis <> 'lainnya'
  ), k as (
    select b.bagian, b.kunci, (array_agg(b.nama order by b.nama))[1] as nama, sum(b.qty) as qty, sum(b.nilai) as nilai,
           count(distinct b.dok_id) as trx, bool_or(b.layanan) as layanan
    from baris b group by b.bagian, b.kunci
    having sum(b.nilai) > 0
  ), gab as (
    select 'semua'::text as bagian, k.kunci, (array_agg(k.nama order by k.nama))[1] as nama, sum(k.qty) as qty, sum(k.nilai) as nilai, sum(k.trx) as trx, bool_or(k.layanan) as layanan
    from k group by k.kunci
  ), semua_baris as (
    select * from k union all select * from gab
  ), bag as (
    select j.bagian, (select coalesce(sum(x.qty), 0) from semua_baris x where x.bagian = j.bagian) as qty,
           (select coalesce(sum(x.nilai), 0) from semua_baris x where x.bagian = j.bagian) as nilai,
           (select count(*) from semua_baris x where x.bagian = j.bagian) as jumlah
    from (values ('semua'), ('Petshop'), ('Klinik')) j(bagian)
  )
  select jsonb_build_object(
    'dari', p_dari, 'sampai', p_sampai, 'cabang', p_cabang, 'bagian', p_bagian, 'lihat_omzet', v_uang,
    'biaya_lain', jsonb_build_object('baris', (select count(*) from baris0 where jenis = 'lainnya'),
                                     'omzet', case when v_uang then (select coalesce(sum(nilai), 0) from baris0 where jenis = 'lainnya') else null end),
    'bagian_hasil', (select jsonb_object_agg(b.bagian, jsonb_build_object(
        'qty', b.qty, 'omzet', case when v_uang then b.nilai else null end, 'jumlah_barang', b.jumlah,
        'per_qty', coalesce((select jsonb_agg(jsonb_build_object('kunci', x.kunci, 'nama', x.nama, 'qty', x.qty, 'trx', x.trx, 'layanan', coalesce(x.layanan, false),
                                  'omzet', case when v_uang then x.nilai else null end) order by x.qty desc, x.nilai desc, x.nama, x.kunci)
                          from (select * from semua_baris s where s.bagian = b.bagian order by s.qty desc, s.nilai desc, s.nama, s.kunci limit p_limit) x), '[]'::jsonb),
        'per_omzet', case when v_uang then coalesce((select jsonb_agg(jsonb_build_object('kunci', x.kunci, 'nama', x.nama, 'qty', x.qty, 'trx', x.trx, 'layanan', coalesce(x.layanan, false),
                                  'omzet', x.nilai) order by x.nilai desc, x.qty desc, x.nama, x.kunci)
                          from (select * from semua_baris s where s.bagian = b.bagian order by s.nilai desc, s.qty desc, s.nama, s.kunci limit p_limit) x), '[]'::jsonb)
                          else '[]'::jsonb end))
      from bag b)
  ) into v_out;
  return v_out;
end $fn$;
comment on function public.marketing_dashboard_terlaris(date, date, uuid, text, integer)
  is 'Hanya baca. Produk & layanan terlaris per bagian (Petshop kasir+online | Klinik), menurut jumlah dan omzet.';
revoke all on function public.marketing_dashboard_terlaris(date, date, uuid, text, integer) from public, anon, service_role;
grant execute on function public.marketing_dashboard_terlaris(date, date, uuid, text, integer) to authenticated;

-- ───────────── 5. Hasil Follow Up: corong CRM end-to-end ─────────────
create or replace function public.marketing_dashboard_hasil_followup(
  p_dari date, p_sampai date, p_cabang uuid default null, p_hari integer default 14, p_limit integer default 0, p_hari_ini date default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
#variable_conflict use_column
declare
  v_hari date := coalesce(p_hari_ini, (now() at time zone 'Asia/Jakarta')::date);
  c_percobaan constant text[] := array['test', 'tes', 'testing', 'dummy', 'coba', 'uji', 'test test', 'tes tes'];
  v_peran text;
  v_uang boolean;
  v_boleh uuid[];
  v_null_ok boolean;
  v_mulai timestamptz;
  v_akhir timestamptz;
  v_out jsonb;
begin
  perform admin_online_private.deny_admin_online();
  if not public.marketing_followup_allowed() then
    raise exception using errcode = '42501', message = 'MARKETING_DITOLAK: hanya Owner atau peran yang diberi akses Follow up pelanggan.';
  end if;
  if p_dari is null or p_sampai is null or p_dari > p_sampai or p_sampai - p_dari > 400 then
    raise exception 'MARKETING_DASHBOARD_PERIODE: tanggal awal/akhir wajib diisi, urut, dan paling lama 400 hari' using errcode = '22023';
  end if;
  if p_hari is null or p_hari not in (7, 14, 30) then
    raise exception 'MARKETING_DASHBOARD_HARI: pilih 7, 14 atau 30 hari' using errcode = '22023';
  end if;
  if p_limit is null or p_limit < 0 or p_limit > 5000 then
    raise exception 'MARKETING_DASHBOARD_BATAS: 0 sampai 5000 baris' using errcode = '22023';
  end if;
  select p.role::text into v_peran from public.profiles p where p.id = (select auth.uid()) and p.is_active is true;
  if v_peran is null then
    raise exception 'MARKETING_DASHBOARD_PERAN: hanya akun aktif' using errcode = '42501';
  end if;
  v_uang := v_peran in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE');
  select coalesce(array_agg(b.id), '{}'::uuid[]) into v_boleh from public.branches b where public.user_can_access_branch(b.id);
  v_null_ok := coalesce(public.user_can_access_branch(null::uuid), false);
  v_mulai := p_dari::timestamp at time zone 'Asia/Jakarta';
  v_akhir := (p_sampai + 1)::timestamp at time zone 'Asia/Jakarta' - interval '1 microsecond';

  with dk as materialized (
    select d.dok_id, d.visit_id, d.pemilik, d.kanal, d.bagian, d.tgl, d.ts, d.omzet
    from clinic_private.marketing_dok(v_boleh, v_null_ok, v_hari) d
    where d.pemilik is not null
  ), kt as materialized (
    -- semua kontak tercatat di periode (tanggal WIB) dan cabang
    select l.id, l.customer_id, l.pet_id, l.jenis, l.hasil, l.branch_id, l.created_by, l.created_at,
           (l.created_at at time zone 'Asia/Jakarta')::date as tgl
    from public.marketing_followup_log l
    where l.created_at >= v_mulai and l.created_at <= v_akhir
      and (l.branch_id = any (v_boleh) or (l.branch_id is null and v_null_ok))
      and (p_cabang is null or l.branch_id = p_cabang)
      and l.customer_id <> all (clinic_private.marketing_tampungan())
  ), koh as materialized (
    -- kontak PERTAMA tiap pelanggan di periode
    select distinct on (k.customer_id) k.*, (select count(*) from kt x where x.customer_id = k.customer_id) as n_kontak
    from kt k order by k.customer_id, k.created_at, k.id
  ), fu as materialized (
    select f.id, f.customer_id, f.visit_id, f.jenis, f.tanggal, f.status, f.reminded_at, f.created_at,
           (f.created_at at time zone 'Asia/Jakarta')::date as tgl_buat, coalesce(f.branch_id, vv.branch_id) as bid
    from public.follow_ups f
    left join public.visits vv on vv.id = f.visit_id
    where f.tanggal >= p_dari and f.tanggal <= p_sampai and f.customer_id is not null
      and f.customer_id <> all (clinic_private.marketing_tampungan())
      and f.status <> 'Batal'
      and (coalesce(f.branch_id, vv.branch_id) = any (v_boleh) or (coalesce(f.branch_id, vv.branch_id) is null and v_null_ok))
      and (p_cabang is null or coalesce(f.branch_id, vv.branch_id) = p_cabang)
  ), fk as materialized (
    select distinct on (f.customer_id) f.*, (select count(*) from fu x where x.customer_id = f.customer_id) as n_jadwal
    from fu f order by f.customer_id, f.tanggal, f.id
  ), u as materialized (
    select 'kontak'::text as src, k.customer_id, k.jenis, k.branch_id as cab, k.created_by as staf, k.hasil,
           (k.hasil in ('Tertarik', 'Nanti', 'Tidak berminat')) as jawab, null::boolean as diingatkan, null::text as status_fu,
           k.tgl as tgl0, null::date as tgl_jadwal, k.n_kontak::bigint as n,
           k.created_at as ts_min, k.tgl as win_dari, k.tgl + p_hari as win_sampai, null::uuid as visit_ex
    from koh k
    union all
    select 'klinik', f.customer_id, f.jenis, f.bid, null, null, null, (f.reminded_at is not null), f.status,
           f.tgl_buat, f.tanggal, f.n_jadwal::bigint,
           f.created_at, greatest(f.tanggal - 7, f.tgl_buat + 1), f.tanggal + 7, f.visit_id
    from fk f
  ), ret as materialized (
    -- transaksi PERTAMA sesudah kontak/jadwal dalam jendela (pemilik sama; hewan boleh beda; transaksi kunjungan asal pengingat tidak dihitung)
    select distinct on (u.src, u.customer_id) u.src, u.customer_id, d.dok_id, d.kanal, d.bagian, d.tgl, d.ts, d.omzet
    from u
    join dk d on d.pemilik = u.customer_id and d.ts > u.ts_min and d.tgl >= u.win_dari and d.tgl <= u.win_sampai
             and (u.visit_ex is null or d.visit_id is distinct from u.visit_ex)
    order by u.src, u.customer_id, d.ts, d.dok_id
  ), jd as materialized (
    select * from clinic_private.marketing_jenis_dok((select array_agg(distinct r.dok_id) from ret r))
  ), jtot as (
    select j.dok_id, sum(j.nilai) as tot, count(*) as n from jd j group by j.dok_id
  ), al as materialized (
    select r.src, r.customer_id, j.jenis, case when t.tot > 0 then j.nilai / t.tot * r.omzet else r.omzet / t.n end as om
    from ret r join jd j on j.dok_id = r.dok_id join jtot t on t.dok_id = r.dok_id
    union all
    select r.src, r.customer_id, 'lainnya', r.omzet from ret r where not exists (select 1 from jd j where j.dok_id = r.dok_id)
  ), bk as materialized (
    -- booking online dicocokkan lewat nomor HP (bookings tidak menyimpan pelanggan)
    select u.customer_id, bool_or(b.visit_id is not null) as datang
    from u
    join public.customers c on c.id = u.customer_id
    join public.bookings b on public.marketing_normalisasi_hp(c.phone) is not null
                           and public.marketing_normalisasi_hp(b.phone) = public.marketing_normalisasi_hp(c.phone)
    where u.src = 'kontak' and b.created_at > u.ts_min
      and (b.created_at at time zone 'Asia/Jakarta')::date <= u.win_sampai
      and (b.status in ('baru', 'dikonfirmasi') or b.visit_id is not null)
      and b.branch_id = any (v_boleh)
    group by u.customer_id
  ), kr as materialized (
    select u.*, (u.win_sampai <= v_hari) as matang, (r.dok_id is not null) as kembali, r.tgl as tgl_trx, r.omzet as omzet_trx, r.bagian,
           (b.customer_id is not null) as booking, coalesce(b.datang, false) as booking_datang,
           c.name as nama, br.name as cab_nama, pr.full_name as staf_nama
    from u
    left join ret r on r.src = u.src and r.customer_id = u.customer_id
    left join bk b on u.src = 'kontak' and b.customer_id = u.customer_id
    left join public.customers c on c.id = u.customer_id
    left join public.branches br on br.id = u.cab
    left join public.profiles pr on pr.id = u.staf
  ), dm as materialized (
    select s.src, s.dim, s.kunci, s.label, null::uuid as customer_id, null::text as jenis, null::boolean as jawab, null::text as hasil, null::boolean as diingatkan,
           null::text as status_fu, null::bigint as n, null::boolean as matang, null::boolean as kembali, null::numeric as omzet_trx, null::boolean as booking, null::boolean as booking_datang
    from (values ('kontak', 'total', 'semua', 'Semua'), ('klinik', 'total', 'semua', 'Semua')) s(src, dim, kunci, label)
    union all
    select k.src, d.dim, d.kunci, d.label, k.customer_id, k.jenis, k.jawab, k.hasil, k.diingatkan, k.status_fu, k.n, k.matang, k.kembali, k.omzet_trx, k.booking, k.booking_datang
    from kr k
    cross join lateral (values ('total', 'semua', 'Semua'), ('jenis', k.jenis, k.jenis),
                               ('cabang', coalesce(k.cab::text, 'kosong'), coalesce(k.cab_nama, 'Tanpa cabang')),
                               ('staf', coalesce(k.staf::text, 'kosong'), coalesce(k.staf_nama, 'Tidak diketahui'))) d(dim, kunci, label)
    where not (k.src = 'klinik' and d.dim = 'staf')
  ), mg as materialized (
    select m.src, m.dim, m.kunci, m.label,
           count(m.customer_id) as unik,
           coalesce(sum(m.n), 0)::bigint as kontak,
           count(m.customer_id) filter (where m.jawab) as menjawab,
           count(m.customer_id) filter (where m.hasil = 'Tertarik') as tertarik,
           count(m.customer_id) filter (where m.hasil = 'Nanti') as nanti,
           count(m.customer_id) filter (where m.hasil = 'Tidak berminat') as tidak_berminat,
           count(m.customer_id) filter (where m.hasil = 'Tidak diangkat') as tidak_diangkat,
           count(m.customer_id) filter (where m.hasil = 'Nomor salah') as nomor_salah,
           count(m.customer_id) filter (where m.diingatkan) as diingatkan,
           count(m.customer_id) filter (where m.status_fu = 'Selesai') as selesai_manual,
           count(m.customer_id) filter (where m.matang) as matang,
           count(m.customer_id) filter (where not m.matang) as belum_matang,
           count(m.customer_id) filter (where m.matang and m.jawab) as matang_menjawab,
           count(m.customer_id) filter (where m.matang and m.diingatkan) as matang_diingatkan,
           count(m.customer_id) filter (where m.matang and not m.diingatkan) as matang_belum_diingatkan,
           count(m.customer_id) filter (where m.matang and m.kembali) as kembali,
           count(m.customer_id) filter (where not m.matang and m.kembali) as kembali_belum_matang,
           count(m.customer_id) filter (where m.matang and m.kembali and m.jawab) as kembali_menjawab,
           count(m.customer_id) filter (where m.matang and m.kembali and not m.jawab) as kembali_tidak_menjawab,
           count(m.customer_id) filter (where m.matang and m.kembali and m.diingatkan) as kembali_diingatkan,
           count(m.customer_id) filter (where m.matang and m.kembali and not m.diingatkan) as kembali_belum_diingatkan,
           count(m.customer_id) filter (where m.matang and m.booking) as booking,
           count(m.customer_id) filter (where m.matang and m.booking_datang) as booking_datang,
           case when v_uang then coalesce(sum(m.omzet_trx) filter (where m.matang and m.kembali), 0) else null end as omzet
    from dm m group by m.src, m.dim, m.kunci, m.label
  ), tg as materialized (
    select m.src, m.dim, m.kunci, a.jenis, count(*) as pelanggan, case when v_uang then sum(a.om) else null end as omzet
    from dm m join kr k on k.src = m.src and k.customer_id = m.customer_id and k.matang
              join al a on a.src = k.src and a.customer_id = k.customer_id
    where m.customer_id is not null
    group by m.src, m.dim, m.kunci, a.jenis
  ), mj as (
    select g.src, g.dim, g.kunci, g.label,
           to_jsonb(g) - 'src' - 'dim' - 'kunci' - 'label'
           || jsonb_build_object('kunci', g.kunci, 'label', g.label,
                'jenis_transaksi', coalesce((select jsonb_object_agg(t.jenis, jsonb_build_object('pelanggan', t.pelanggan, 'omzet', t.omzet))
                                             from tg t where t.src = g.src and t.dim = g.dim and t.kunci = g.kunci), '{}'::jsonb)) as j
    from mg g
  ), base_ev as materialized (
    select s.customer_id, s.branch_id, s.created_at as t from public.sales s
    where s.voided_at is null and s.customer_id is not null and s.created_at < v_mulai
    union all
    select v.customer_id, v.branch_id, v.created_at from public.visits v
    where v.archived_at is null and v.customer_id is not null and v.created_at < v_mulai
  ), base_pop as materialized (
    select l.customer_id
    from (select distinct on (e.customer_id) e.customer_id, e.branch_id, e.t from base_ev e order by e.customer_id, e.t desc, e.branch_id) l
    join public.customers c on c.id = l.customer_id
    where c.hidden_at is null and lower(btrim(c.name)) <> all (c_percobaan) and l.customer_id <> all (clinic_private.marketing_tampungan())
      and (p_dari - (l.t at time zone 'Asia/Jakarta')::date) between 60 and 730
      and (l.branch_id = any (v_boleh) or (l.branch_id is null and v_null_ok))
      and (p_cabang is null or l.branch_id = p_cabang)
      and not exists (select 1 from public.marketing_followup_log x
                      where x.customer_id = l.customer_id and x.created_at >= v_mulai and x.created_at <= v_akhir)
  ), dkw as materialized (
    select d.pemilik, d.ts, d.dok_id, d.omzet from dk d where d.tgl >= p_dari and d.tgl <= p_dari + p_hari
  ), base_ret as (
    select distinct on (p.customer_id) p.customer_id, d.omzet
    from base_pop p join dkw d on d.pemilik = p.customer_id
    order by p.customer_id, d.ts, d.dok_id
  )
  select jsonb_build_object(
    'dari', p_dari, 'sampai', p_sampai, 'cabang', p_cabang, 'hari', p_hari, 'hari_ini', v_hari, 'lihat_omzet', v_uang,
    'kontak_tercatat_semua_waktu', (select count(*) from public.marketing_followup_log l where l.branch_id = any (v_boleh) or (l.branch_id is null and v_null_ok)),
    'booking_tabel', (select count(*) from public.bookings b where b.branch_id = any (v_boleh)),
    'kontak', jsonb_build_object(
      'total', (select j from mj where src = 'kontak' and dim = 'total'),
      'per_jenis', coalesce((select jsonb_agg(j order by label) from mj where src = 'kontak' and dim = 'jenis'), '[]'::jsonb),
      'per_cabang', coalesce((select jsonb_agg(j order by label) from mj where src = 'kontak' and dim = 'cabang'), '[]'::jsonb),
      'per_staf', coalesce((select jsonb_agg(j order by label) from mj where src = 'kontak' and dim = 'staf'), '[]'::jsonb),
      'pembanding_lama', jsonb_build_object(
          'populasi', (select count(*) from base_pop), 'matang', (p_dari + p_hari <= v_hari),
          'kembali', (select count(*) from base_ret), 'omzet', case when v_uang then (select coalesce(sum(omzet), 0) from base_ret) else null end)),
    'klinik', jsonb_build_object(
      'total', (select j from mj where src = 'klinik' and dim = 'total'),
      'per_jenis', coalesce((select jsonb_agg(j order by label) from mj where src = 'klinik' and dim = 'jenis'), '[]'::jsonb),
      'per_cabang', coalesce((select jsonb_agg(j order by label) from mj where src = 'klinik' and dim = 'cabang'), '[]'::jsonb),
      'jadwal', (select coalesce(sum(n), 0) from u where src = 'klinik')),
    'detail_kontak', case when p_limit = 0 then '[]'::jsonb else coalesce((select jsonb_agg(to_jsonb(x) order by x.tgl_kontak desc, x.nama, x.customer_id)
        from (select k.customer_id, k.nama, k.tgl0 as tgl_kontak, k.jenis, k.hasil, k.cab_nama as cabang, k.staf_nama as staf, k.n as jumlah_kontak, k.matang, k.kembali,
                     k.tgl_trx as tgl_transaksi, k.bagian,
                     (select coalesce(jsonb_agg(a.jenis order by a.jenis), '[]'::jsonb) from al a where a.src = k.src and a.customer_id = k.customer_id) as jenis_transaksi,
                     case when v_uang then k.omzet_trx else null end as nilai
              from kr k where k.src = 'kontak' order by k.tgl0 desc, k.nama, k.customer_id limit p_limit) x), '[]'::jsonb) end,
    'detail_klinik', case when p_limit = 0 then '[]'::jsonb else coalesce((select jsonb_agg(to_jsonb(x) order by x.tgl_jadwal desc, x.nama, x.customer_id)
        from (select k.customer_id, k.nama, k.jenis, k.tgl_jadwal, k.status_fu as status, k.diingatkan, k.n as jumlah_jadwal, k.cab_nama as cabang, k.matang, k.kembali,
                     k.tgl_trx as tgl_transaksi, k.bagian,
                     (select coalesce(jsonb_agg(a.jenis order by a.jenis), '[]'::jsonb) from al a where a.src = k.src and a.customer_id = k.customer_id) as jenis_transaksi,
                     case when v_uang then k.omzet_trx else null end as nilai
              from kr k where k.src = 'klinik' order by k.tgl_jadwal desc, k.nama, k.customer_id limit p_limit) x), '[]'::jsonb) end
  ) into v_out;
  return v_out;
end $fn$;
comment on function public.marketing_dashboard_hasil_followup(date, date, uuid, integer, integer, date)
  is 'Hanya baca. Corong CRM: Dihubungi -> Menjawab -> Booking -> Datang -> Omzet (marketing_followup_log) + pengingat klinik (follow_ups). Korelasi, bukan sebab-akibat.';
revoke all on function public.marketing_dashboard_hasil_followup(date, date, uuid, integer, integer, date) from public, anon, service_role;
grant execute on function public.marketing_dashboard_hasil_followup(date, date, uuid, integer, integer, date) to authenticated;

-- ───────────── 6. Pemeriksaan pasang ─────────────
do $check$
begin
  if (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'marketing\_dashboard\_%') <> 4 then
    raise exception 'marketing_dashboard: empat fungsi harus terpasang';
  end if;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'marketing\_dashboard\_%'
             and (has_function_privilege('anon', p.oid, 'execute') or not has_function_privilege('authenticated', p.oid, 'execute'))) then
    raise exception 'marketing_dashboard: ACL salah';
  end if;
end $check$;
