-- Dashboard "Target Omset Bulan Ini" (permintaan Andri, 8 Des 2026): omzet bulan berjalan vs target omzet bulanan.
-- Fungsi BARU, HANYA BACA: public.dashboard_target_omset(p_hari date default null) returns jsonb.
-- Tidak ada tabel / kebijakan / indeks / data / fungsi lain yang diubah. Aplikasi lama tidak memanggilnya (aman dipasang lebih dulu).
--
-- OMZET = definisi yang SAMA dengan kartu "Ringkasan Transaksi" di Dashboard (fungsi dashboard_ringkasan_transaksi, migrasi 20261221200000)
-- dan laporan Transaksi per Cabang: dokumen tidak batal, dikurangi retur/refund, bulan = tanggal 1 sampai p_hari (WIB, Asia/Jakarta):
--   * struk kasir selesai (POS + Online): total - retur struk yang tidak dibatalkan;
--   * invoice klinik tidak batal: total - refund klinik (cabang dari kunjungan);
--   * faktur grosir hidup: total - retur grosir posted (bukan saldo awal, bukan selisih stok, bukan faktur yang sudah diganti koreksi).
-- Uji native membandingkan omzet per cabang fungsi ini dengan dashboard_ringkasan_transaksi(...).omzet untuk setiap pengguna dan tanggal.
--
-- TARGET = tabel sales_targets, periode 'YYYY-MM' dari p_hari, basis 'omzet', cakupan cabang atau perusahaan (karyawan/kategori diabaikan):
--   * target tiap cabang = baris (branch_id = cabang, employee_id null, category_id null);
--   * target perusahaan = baris (branch_id null, employee_id null, category_id null);
--   * target GRUP: bila pemanggil boleh membaca SEMUA cabang aktif dan ada target perusahaan -> target perusahaan yang dipakai (sama dengan
--     aturan resolveSalesTarget di laporan Operasional & Penjualan: baris perusahaan menang); selain itu jumlah target cabang yang boleh
--     dibaca pemanggil. Pembanding (omzet_dibandingkan) = seluruh omzet bila memakai target perusahaan, atau omzet cabang-cabang yang punya
--     target bila memakai target cabang, supaya persen membandingkan hal yang sama; sisanya dilaporkan sebagai omzet_tanpa_target.
--   * tidak ada target = target null (aplikasi menampilkan "belum diisi"; tidak ada angka karangan).
--
-- Hak baca: sama dengan v_ringkasan — Admin Online ditolak (deny_admin_online), hanya OWNER/ADMIN/ADMIN_UMUM/FINANCE aktif, anon tanpa EXECUTE,
-- cabang dibatasi user_can_access_branch (dicek sekali per cabang). SECURITY DEFINER dengan search_path kosong, STABLE.

create or replace function public.dashboard_target_omset(
  p_hari date default null
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_peran text;
  v_hari date;
  v_awal date;
  v_periode text;
  v_boleh uuid[];
  v_null_ok boolean;
  v_semua boolean;
  v_mulai timestamptz;
  v_akhir timestamptz;
  v_hasil jsonb;
begin
  perform admin_online_private.deny_admin_online();
  v_hari := coalesce(p_hari, (now() at time zone 'Asia/Jakarta')::date);
  if v_hari < date '2000-01-01' or v_hari > date '2100-12-31' then
    raise exception 'DASHBOARD_TARGET_TANGGAL: tanggal tidak masuk akal' using errcode = '22023';
  end if;
  select p.role::text into v_peran from public.profiles p where p.id = (select auth.uid()) and p.is_active is true;
  if v_peran is null or v_peran not in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE') then
    raise exception 'DASHBOARD_TARGET_PERAN: target omzet hanya untuk peran yang melihat omzet di Dashboard' using errcode = '42501';
  end if;

  v_awal := date_trunc('month', v_hari::timestamp)::date;
  v_periode := to_char(v_hari, 'YYYY-MM');
  v_mulai := v_awal::timestamp at time zone 'Asia/Jakarta';
  v_akhir := (v_hari + 1)::timestamp at time zone 'Asia/Jakarta' - interval '1 microsecond';

  select coalesce(array_agg(b.id), '{}'::uuid[]) into v_boleh
  from public.branches b
  where public.user_can_access_branch(b.id);
  v_null_ok := coalesce(public.user_can_access_branch(null::uuid), false);
  v_semua := not exists (
    select 1 from public.branches b where b.is_active is true and not (b.id = any (v_boleh))
  );

  with dok as materialized (
    -- Salinan aturan dokumen dashboard_ringkasan_transaksi (tanpa pelanggan/kanal): hanya cabang + omzet.
    select s.branch_id, coalesce(s.total, 0) - coalesce(r.jumlah, 0) as omzet
    from public.sales s
    left join lateral (
      select sum(coalesce(x.total, 0)) as jumlah from public.sales_returns x where x.sale_id = s.id and x.voided_at is null
    ) r on true
    where s.created_at >= v_mulai and s.created_at <= v_akhir
      and s.branch_id = any (v_boleh)
      and s.voided_at is null
      and (s.payment_plan is null or jsonb_typeof(s.payment_plan) = 'null' or s.payments_finalized_at is not null)
    union all
    select v.branch_id, coalesce(i.total, 0) - coalesce(rf.jumlah, 0)
    from public.invoices i
    join public.visits v on v.id = i.visit_id
    left join lateral (
      select sum(coalesce(x.total, 0)) as jumlah from public.clinic_refunds x where x.invoice_id = i.id
    ) rf on true
    where i.voided_at is null
      and i.created_at >= v_mulai and i.created_at <= v_akhir
      and (v.branch_id = any (v_boleh) or (v.branch_id is null and v_null_ok))
    union all
    select f.branch_id, coalesce(f.total, 0) - coalesce(rg.jumlah, 0)
    from public.sales_invoices f
    left join lateral (
      select sum(coalesce(x.total, 0)) as jumlah from public.wholesale_returns x where x.invoice_id = f.id and x.status = 'posted'
    ) rg on true
    where exists (select 1 from public.profiles pr where pr.id = (select auth.uid()) and pr.is_active is true)
      and f.tanggal >= v_awal and f.tanggal <= v_hari
      and f.branch_id = any (v_boleh)
      and lower(btrim(coalesce(f.status, ''))) <> 'batal'
      and f.voided_on is null
      and f.opening_batch_id is null
      and coalesce(f.kategori, 'umum') <> 'selisih_stok'
      and not exists (select 1 from public.sales_invoices g
                      where g.replaces_invoice_id = f.id and g.tanggal >= v_awal and g.tanggal <= v_hari and g.branch_id = any (v_boleh))
  ), omz as (
    select d.branch_id, sum(d.omzet) as omzet, count(*) as trx from dok d group by d.branch_id
  ), tgt as (
    select t.branch_id, sum(t.target) as target
    from public.sales_targets t
    where t.periode = v_periode and t.basis = 'omzet' and t.employee_id is null and t.category_id is null and t.target > 0
    group by t.branch_id
  ), cab as (
    -- Cabang yang boleh dibaca: yang aktif, atau yang nonaktif tetapi punya omzet/target bulan ini.
    select b.id, b.name,
           coalesce(o.omzet, 0) as omzet, coalesce(o.trx, 0) as trx, g.target as target
    from public.branches b
    left join omz o on o.branch_id = b.id
    left join tgt g on g.branch_id = b.id
    where b.id = any (v_boleh)
      and (b.is_active is true or o.omzet is not null or g.target is not null)
  ), ringkas as (
    select
      coalesce((select sum(o.omzet) from omz o), 0) as omzet_total,
      coalesce((select o.omzet from omz o where o.branch_id is null), 0) as omzet_tanpa_cabang,
      (select g.target from tgt g where g.branch_id is null) as target_perusahaan,
      (select sum(c.target) from cab c where c.target is not null) as target_cabang,
      coalesce((select sum(c.omzet) from cab c where c.target is not null), 0) as omzet_cabang_bertarget
  )
  select jsonb_build_object(
    'hari', v_hari,
    'awal', v_awal,
    'periode', v_periode,
    'semua_cabang', v_semua,
    'omzet_total', r.omzet_total,
    'omzet_tanpa_cabang', r.omzet_tanpa_cabang,
    'dasar', case when v_semua and r.target_perusahaan is not null then 'perusahaan'
                  when r.target_cabang is not null then 'cabang'
                  else 'belum_ada' end,
    'target', case when v_semua and r.target_perusahaan is not null then r.target_perusahaan else r.target_cabang end,
    'omzet_dibandingkan', case when v_semua and r.target_perusahaan is not null then r.omzet_total
                               when r.target_cabang is not null then r.omzet_cabang_bertarget
                               else r.omzet_total end,
    'omzet_tanpa_target', case when v_semua and r.target_perusahaan is not null then 0
                               when r.target_cabang is not null then r.omzet_total - r.omzet_cabang_bertarget
                               else 0 end,
    'cabang', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'nama', c.name, 'omzet', c.omzet, 'trx', c.trx, 'target', c.target)
                                         order by c.name, c.id), '[]'::jsonb) from cab c)
  ) into v_hasil
  from ringkas r;

  return v_hasil;
end;
$$;

comment on function public.dashboard_target_omset(date) is
  'Dashboard Target Omset Bulan Ini: omzet tgl 1..p_hari (WIB) per cabang + target omzet bulan itu. Hanya baca; OWNER/ADMIN/ADMIN_UMUM/FINANCE; Admin Online ditolak.';

revoke all on function public.dashboard_target_omset(date) from public, anon;
grant execute on function public.dashboard_target_omset(date) to authenticated;
