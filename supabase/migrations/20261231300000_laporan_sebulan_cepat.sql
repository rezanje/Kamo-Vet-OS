-- Laporan Rincian Penjualan per Transaksi dan Pelanggan Teratas: sebulan penuh dibaca di database, bukan puluhan halaman lewat RLS.
-- Apply as ONE transaction (satu transaksi; tanpa begin/commit sendiri).
--
-- Masalah (log Production 28-29 Des 2026): kedua laporan membaca struk dan invoice per halaman 500 baris, 6 halaman bersamaan, tiap
-- halaman menghitung ulang jumlah pasti dan menjalankan `user_can_access_branch` PER BARIS. Untuk sebulan penuh
-- halamannya melewati batas 8 detik per query (57014), lalu layar menulis "Rentang atau cabang terlalu besar".
--
-- Dua fungsi BARU, HANYA BACA. Tidak ada tabel, kolom, kebijakan, indeks, data, atau fungsi lain yang diubah. Aplikasi lama tidak
-- memanggilnya (aman dipasang lebih dulu); aplikasi baru memakai pembaca lama bila fungsi ini belum ada.
--
-- 1. laporan_penjualan_rinci(p_mulai, p_akhir, p_cabang): struk (+ pembayaran) dan invoice klinik yang tidak batal, kolom dan bentuk
--    sama dengan select PostgREST yang digantikan. Hak baca sama dengan RLS: Admin Online ditolak, cabang dicek user_can_access_branch
--    sekali per cabang; pembayaran hanya milik struk yang terlihat; cabang invoice = cabang kunjungannya. Dipanggil per rentang 7 hari.
-- 2. laporan_pelanggan_teratas(p_dari, p_sampai): pembungkus pelanggan_transaksi_periode (migrasi 20261229100000; aturan hitung dan hak
--    bacanya di sana) + golongan, sebagai satu jsonb supaya tidak terpotong batas 1.000 baris PostgREST. SECURITY INVOKER.
--
-- ROLLBACK: drop function public.laporan_penjualan_rinci(timestamptz, timestamptz, uuid); drop function public.laporan_pelanggan_teratas(date, date);
set local lock_timeout = '5s';

create function public.laporan_penjualan_rinci(p_mulai timestamptz, p_akhir timestamptz, p_cabang uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_boleh uuid[];
  v_null_ok boolean;
  v_sales jsonb;
  v_invoices jsonb;
begin
  perform admin_online_private.deny_admin_online();
  if p_mulai is null or p_akhir is null then
    raise exception 'LAPORAN_RINCI_PERIODE: tanggal awal dan akhir wajib diisi' using errcode = '22023';
  end if;
  select coalesce(array_agg(b.id), '{}'::uuid[]) into v_boleh from public.branches b where public.user_can_access_branch(b.id);
  v_null_ok := coalesce(public.user_can_access_branch(null::uuid), false);

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id, 'branch_id', s.branch_id, 'no_struk', s.no_struk, 'cashier_name', s.cashier_name, 'cashier_id', s.cashier_id,
      'total', s.total, 'merchant_fee_total', s.merchant_fee_total, 'metode_bayar', s.metode_bayar, 'channel', s.channel,
      'marketplace_status', s.marketplace_status, 'created_at', s.created_at, 'payment_plan', s.payment_plan,
      'payments_finalized_at', s.payments_finalized_at, 'voided_at', s.voided_at,
      'sale_payments', coalesce((
        select jsonb_agg(jsonb_build_object('method', p.method, 'amount', p.amount, 'fee_percent', p.fee_percent, 'fee_amount', p.fee_amount) order by p.ctid)
        from public.sale_payments p where p.sale_id = s.id), '[]'::jsonb),
      'branches', case when b.id is null then null else jsonb_build_object('name', b.name) end,
      'customers', case when c.id is null then null else jsonb_build_object('name', c.name) end
    ) order by s.id), '[]'::jsonb)
  into v_sales
  from public.sales s
  left join public.branches b on b.id = s.branch_id
  left join public.customers c on c.id = s.customer_id
  where s.created_at >= p_mulai and s.created_at <= p_akhir
    and (p_cabang is null or s.branch_id = p_cabang)
    and (s.branch_id = any (v_boleh) or (s.branch_id is null and v_null_ok));

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', i.id, 'invoice_no', i.invoice_no, 'cashier_name', i.cashier_name, 'cashier_profile_id', i.cashier_profile_id,
      'total', i.total, 'metode_bayar', i.metode_bayar, 'dp_amount', i.dp_amount, 'stage_billing', i.stage_billing,
      'paid_status', i.paid_status, 'created_at', i.created_at, 'visit_id', i.visit_id,
      'visits', jsonb_build_object(
        'branch_id', v.branch_id,
        'branches', case when b.id is null then null else jsonb_build_object('name', b.name) end,
        'customers', case when c.id is null then null else jsonb_build_object('name', c.name) end)
    ) order by i.id), '[]'::jsonb)
  into v_invoices
  from public.invoices i
  join public.visits v on v.id = i.visit_id
  left join public.branches b on b.id = v.branch_id
  left join public.customers c on c.id = v.customer_id
  where i.created_at >= p_mulai and i.created_at <= p_akhir
    and i.voided_at is null
    and (p_cabang is null or v.branch_id = p_cabang)
    and (v.branch_id = any (v_boleh) or (v.branch_id is null and v_null_ok));

  return jsonb_build_object('n_sales', jsonb_array_length(v_sales), 'n_invoices', jsonb_array_length(v_invoices),
    'sales', v_sales, 'invoices', v_invoices);
end $$;
comment on function public.laporan_penjualan_rinci(timestamptz, timestamptz, uuid) is
  'Laporan › Rincian Penjualan per Transaksi: struk dan invoice klinik pada satu rentang waktu, sebatas cabang yang boleh diakses pemanggil.';
revoke all on function public.laporan_penjualan_rinci(timestamptz, timestamptz, uuid) from public, anon, authenticated, service_role;
grant execute on function public.laporan_penjualan_rinci(timestamptz, timestamptz, uuid) to authenticated;

create function public.laporan_pelanggan_teratas(p_dari date, p_sampai date)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object('n', count(*), 'rows', coalesce(jsonb_agg(jsonb_build_object(
      'id', t.id, 'nama', t.name, 'hp', t.phone, 'golongan', k.nama, 'trx', t.jumlah, 'total', t.total,
      'terakhir', (t.terakhir at time zone 'Asia/Jakarta')::date
    ) order by t.total desc, t.id), '[]'::jsonb))
  from public.pelanggan_transaksi_periode(p_dari, p_sampai) t
  join public.customers c on c.id = t.id
  left join public.customer_categories k on k.id = c.category_id
$$;
comment on function public.laporan_pelanggan_teratas(date, date) is
  'Laporan › Pelanggan Teratas: semua pelanggan yang bertransaksi pada satu periode (WIB), urut total belanja; aturan hitung = pelanggan_transaksi_periode.';
revoke all on function public.laporan_pelanggan_teratas(date, date) from public, anon, authenticated, service_role;
grant execute on function public.laporan_pelanggan_teratas(date, date) to authenticated;
