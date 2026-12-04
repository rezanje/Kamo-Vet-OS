-- Laporan "Promo, Voucher & Diskon" (/laporan/promo) cepat (keluhan Andri 4 Des 2026: "ngelag mulu skrng").
--
-- Sebab: halaman membaca SELURUH struk di periode (sales + sale_items + cabang, ~14 ribu struk per bulan = 28 halaman x 500 baris, tiap halaman
-- ditambah hitungan pasti) dan seluruh invoice klinik, lalu menjumlah di server aplikasi; ditambah kode kampanye seumur hidup. Di hosted satu halaman
-- 500 struk memakan ~0,4 dtk (RLS per baris) dan hitungan pasti ~0,45 dtk lagi, jadi bulan penuh = puluhan detik waktu database sebelum dijumlah.
--
-- Dua fungsi baca-saja memindahkan penjumlahan ke database (satu panggilan kecil per fungsi). DEFINISI SAMA dengan halaman lama:
--   * struk dihitung (isCompletedSale) = tidak batal DAN (payment_plan kosong / JSON null ATAU payments_finalized_at terisi)
--   * invoice klinik dihitung = voided_at kosong; cabang dari kunjungan
--   * rentang = created_at >= p_mulai DAN created_at <= p_akhir (batas inklusif persis seperti query halaman lama; halaman mengirim
--     "<dari>T00:00:00+07:00" dan "<sampai>T23:59:59+07:00")
--   * diskon per struk = rumus diskonSale/lineDiscount halaman lama (diskon item = diskon manual kasir menang atas promo, persen dibulatkan
--     0 desimal setengah ke atas, dipagari 0..qty*harga; golongan; poin; lain = max(0, diskon - item - poin))
--   * urutan baris promo otomatis = urutan pertama muncul (struk urut id, baris item urut letak simpan seperti yang dikembalikan halaman lama)
--   * kelompok cabang = NAMA cabang ("—" bila tanpa nama), urutan baris = urutan pertama muncul (struk urut id, lalu invoice urut id), supaya
--     seri sama tetap berurutan seperti halaman lama
--   * kampanye (satu pemakaian, campaign_code_used 20261028181000): struk batal tidak dihitung, struk belum final tidak dihitung, invoice batal
--     tidak dihitung; kuota seumur hidup; rentang memakai created_at dipotong ke milidetik (seperti Date.parse di halaman lama)
-- Hak baca = persis RLS halaman lama: SECURITY DEFINER hanya untuk melewati RLS per baris yang lambat; cabang yang boleh dibaca diambil SEKALI
-- per cabang lewat user_can_access_branch (sama dengan kebijakan sales/invoices/visits, termasuk header cabang operasional). Admin Online ditolak,
-- anon tanpa EXECUTE. Tidak ada tabel/kebijakan/indeks/data yang diubah; fungsi hanya membaca.

create or replace function public.laporan_promo_diskon(
  p_mulai timestamptz,
  p_akhir timestamptz
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_boleh uuid[];
  v_null_ok boolean;
  v_hasil jsonb;
begin
  perform admin_online_private.deny_admin_online();
  if p_mulai is null or p_akhir is null then
    raise exception 'LAPORAN_PROMO_RENTANG: rentang tanggal wajib diisi' using errcode = '22004';
  end if;

  select coalesce(array_agg(b.id), '{}'::uuid[]) into v_boleh
  from public.branches b
  where public.user_can_access_branch(b.id);
  v_null_ok := coalesce(public.user_can_access_branch(null::uuid), false);

  with s0 as materialized (
    select s.id, s.branch_id, s.total, s.subtotal, s.discount, s.diskon_kategori, s.poin_digunakan, s.voucher_code, s.created_at
    from public.sales s
    where s.created_at >= p_mulai and s.created_at <= p_akhir
      and s.branch_id = any (v_boleh)
      and s.voided_at is null
      and (s.payment_plan is null or jsonb_typeof(s.payment_plan) = 'null' or s.payments_finalized_at is not null)
  ), it as materialized (
    select si.sale_id, si.id, si.ctid as tid, si.promo_id,
           coalesce(si.promo_discount, 0) as pd,
           coalesce(si.qty, 0) * coalesce(si.harga, 0) as gross,
           case when si.item_discount_type = 'percent'
                then round(coalesce(si.qty, 0) * coalesce(si.harga, 0) * coalesce(si.item_discount_value, 0) / 100, 0)
                else coalesce(si.item_discount_value, 0) end as manual
    from public.sale_items si
    join s0 on s0.id = si.sale_id
  ), itd as (
    select sale_id, id, tid, promo_id, pd, gross,
           least(greatest(0, case when manual > 0 then manual else greatest(0, pd) end), gross) as disc
    from it
  ), isum as (
    select sale_id, sum(disc) as item from itd group by sale_id
  ), i0 as materialized (
    select i.id, i.total, i.subtotal, i.discount, i.voucher_code, v.branch_id
    from public.invoices i
    join public.visits v on v.id = i.visit_id
    where i.voided_at is null
      and i.created_at >= p_mulai and i.created_at <= p_akhir
      and (v.branch_id = any (v_boleh) or (v.branch_id is null and v_null_ok))
  ), docs as materialized (
    select row_number() over (order by x.src, x.id) as rn, x.*
    from (
      select 0 as src, s0.id, s0.branch_id,
             coalesce(b.name, '—') as nama,
             coalesce(s0.subtotal, 0) as kotor,
             coalesce(isum.item, 0) as item,
             coalesce(s0.diskon_kategori, 0) as golongan,
             coalesce(s0.poin_digunakan, 0) as poin,
             greatest(0, coalesce(s0.discount, 0) - coalesce(isum.item, 0) - coalesce(s0.poin_digunakan, 0)) as lain,
             coalesce(s0.total, 0) as omzet,
             s0.voucher_code
      from s0
      left join isum on isum.sale_id = s0.id
      left join public.branches b on b.id = s0.branch_id
      union all
      select 1, i0.id, i0.branch_id,
             coalesce(b.name, '—'),
             coalesce(i0.subtotal, 0), 0, 0, 0,
             coalesce(i0.discount, 0),
             coalesce(i0.total, 0),
             i0.voucher_code
      from i0
      left join public.branches b on b.id = i0.branch_id
    ) x
  ), cab as (
    select d.nama,
           (array_agg(d.branch_id order by d.rn))[1] as branch_id,
           min(d.rn) as rn0,
           sum(d.kotor) as kotor, sum(d.item) as item, sum(d.golongan) as golongan, sum(d.poin) as poin, sum(d.lain) as lain,
           sum(d.item + d.golongan + d.poin + d.lain) as total,
           sum(d.omzet) as omzet, count(*) as trx
    from docs d
    group by d.nama
  ), vp as (
    select d.voucher_code as kode, count(*) as trx, sum(d.omzet) as nilai, min(d.rn) as rn0
    from docs d
    where d.voucher_code is not null and d.voucher_code <> ''
    group by d.voucher_code
  ), vc as (
    select d.voucher_code as kode, d.nama, min(d.rn) as rn
    from docs d
    where d.voucher_code is not null and d.voucher_code <> ''
    group by d.voucher_code, d.nama
  ), pp as (
    select t.promo_id, count(*) as baris, sum(t.pd) as potongan, sum(t.gross) as nilai_baris,
           min(t.urut) as urut0
    from (select itd.*, row_number() over (order by itd.sale_id, itd.tid) as urut from itd) t
    where t.promo_id is not null
    group by t.promo_id
  )
  select jsonb_build_object(
    'sales_n', (select count(*) from s0),
    'invoices_n', (select count(*) from i0),
    'struk_terlama', (select to_char(min(created_at) at time zone 'Asia/Jakarta', 'YYYY-MM-DD') from s0),
    'promo_tercatat', coalesce((select sum(pd) from itd), 0),
    'cabang', coalesce((select jsonb_agg(jsonb_build_object(
                'cabang', c.nama, 'branch_id', c.branch_id,
                'kotor', c.kotor, 'item', c.item, 'golongan', c.golongan, 'poin', c.poin, 'lain', c.lain,
                'total', c.total, 'omzet', c.omzet, 'trx', c.trx) order by c.total desc, c.rn0) from cab c), '[]'::jsonb),
    'voucher', coalesce((select jsonb_agg(jsonb_build_object(
                'kode', p.kode, 'trx', p.trx, 'nilai', p.nilai,
                'cabang', (select jsonb_agg(v.nama order by v.rn) from vc v where v.kode = p.kode)) order by p.rn0) from vp p), '[]'::jsonb),
    'promo', coalesce((select jsonb_agg(jsonb_build_object(
                'id', q.promo_id, 'baris', q.baris, 'potongan', q.potongan, 'nilai_baris', q.nilai_baris) order by q.urut0) from pp q), '[]'::jsonb)
  ) into v_hasil;

  return v_hasil;
end;
$$;

create or replace function public.laporan_promo_kampanye(
  p_mulai timestamptz,
  p_akhir timestamptz
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_boleh uuid[];
  v_null_ok boolean;
  v_hasil jsonb;
begin
  perform admin_online_private.deny_admin_online();
  if p_mulai is null or p_akhir is null then
    raise exception 'LAPORAN_PROMO_RENTANG: rentang tanggal wajib diisi' using errcode = '22004';
  end if;

  select coalesce(array_agg(b.id), '{}'::uuid[]) into v_boleh
  from public.branches b
  where public.user_can_access_branch(b.id);
  v_null_ok := coalesce(public.user_can_access_branch(null::uuid), false);

  with kd as (
    select cc.code, cc.promo_id from public.campaign_codes cc where cc.promo_id is not null
  ), s0 as materialized (
    select s.id, s.branch_id, s.total, s.discount, s.diskon_kategori, s.poin_digunakan, s.created_at, s.campaign_code,
           (s.voided_at is null and s.payments_finalized_at is not null) as hitung,
           date_trunc('milliseconds', s.created_at) >= p_mulai and date_trunc('milliseconds', s.created_at) <= p_akhir as dalam
    from public.sales s
    where s.campaign_code is not null and s.campaign_code <> ''
      and s.branch_id = any (v_boleh)
  ), it as (
    select si.sale_id, si.promo_id,
           coalesce(si.promo_discount, 0) as pd,
           coalesce(si.qty, 0) * coalesce(si.harga, 0) as gross,
           case when si.item_discount_type = 'percent'
                then round(coalesce(si.qty, 0) * coalesce(si.harga, 0) * coalesce(si.item_discount_value, 0) / 100, 0)
                else coalesce(si.item_discount_value, 0) end as manual
    from public.sale_items si
    join s0 on s0.id = si.sale_id and s0.hitung and s0.dalam
  ), itd as (
    select sale_id, promo_id, pd,
           least(greatest(0, case when manual > 0 then manual else greatest(0, pd) end), gross) as disc
    from it
  ), isum as (
    select sale_id, sum(disc) as item from itd group by sale_id
  ), ipromo as (
    select s0.id as sale_id, sum(itd.pd) as pd
    from s0
    join kd on kd.code = s0.campaign_code
    join itd on itd.sale_id = s0.id and itd.promo_id = kd.promo_id
    group by s0.id
  ), docs as (
    select s0.campaign_code as code, 'pos'::text as jenis, s0.hitung, s0.dalam, coalesce(s0.total, 0) as omzet,
           coalesce(isum.item, 0) + coalesce(s0.diskon_kategori, 0) + coalesce(s0.poin_digunakan, 0)
             + greatest(0, coalesce(s0.discount, 0) - coalesce(isum.item, 0) - coalesce(s0.poin_digunakan, 0)) as diskon,
           coalesce(ipromo.pd, 0) as promo_pos,
           coalesce(b.name, '—') as nama
    from s0
    left join isum on isum.sale_id = s0.id
    left join ipromo on ipromo.sale_id = s0.id
    left join public.branches b on b.id = s0.branch_id
    union all
    select i.campaign_code, 'klinik', (i.voided_at is null),
           date_trunc('milliseconds', i.created_at) >= p_mulai and date_trunc('milliseconds', i.created_at) <= p_akhir,
           coalesce(i.total, 0), coalesce(i.discount, 0), 0,
           coalesce(b.name, '—')
    from public.invoices i
    join public.visits v on v.id = i.visit_id
    left join public.branches b on b.id = v.branch_id
    where i.campaign_code is not null and i.campaign_code <> ''
      and (v.branch_id = any (v_boleh) or (v.branch_id is null and v_null_ok))
  ), per_kode as (
    select d.code,
           count(*) filter (where d.hitung) as semua,
           count(*) filter (where d.hitung and d.dalam and d.jenis = 'pos') as pos,
           count(*) filter (where d.hitung and d.dalam and d.jenis = 'klinik') as klinik,
           count(*) filter (where d.dalam and not d.hitung) as tidak,
           coalesce(sum(d.omzet) filter (where d.hitung and d.dalam and d.jenis = 'pos'), 0) as omzet_pos,
           coalesce(sum(d.omzet) filter (where d.hitung and d.dalam and d.jenis = 'klinik'), 0) as omzet_klinik,
           coalesce(sum(d.promo_pos) filter (where d.hitung and d.dalam and d.jenis = 'pos'), 0) as promo_pos,
           coalesce(sum(d.diskon) filter (where d.hitung and d.dalam), 0) as diskon
    from docs d
    group by d.code
  ), per_cabang as (
    select d.code, d.nama, count(*) as n
    from docs d
    where d.hitung and d.dalam
    group by d.code, d.nama
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'code', k.code, 'semua', k.semua, 'pos', k.pos, 'klinik', k.klinik, 'tidak', k.tidak,
           'omzet_pos', k.omzet_pos, 'omzet_klinik', k.omzet_klinik, 'promo_pos', k.promo_pos, 'diskon', k.diskon,
           'cabang', coalesce((select jsonb_agg(jsonb_build_object('nama', c.nama, 'n', c.n) order by c.n desc, c.nama collate "C")
                               from per_cabang c where c.code = k.code), '[]'::jsonb)) order by k.code collate "C"), '[]'::jsonb)
  into v_hasil
  from per_kode k;

  return v_hasil;
end;
$$;

revoke all on function public.laporan_promo_diskon(timestamptz, timestamptz) from public, anon;
grant execute on function public.laporan_promo_diskon(timestamptz, timestamptz) to authenticated;
revoke all on function public.laporan_promo_kampanye(timestamptz, timestamptz) from public, anon;
grant execute on function public.laporan_promo_kampanye(timestamptz, timestamptz) to authenticated;
