-- CRM › Pelanggan: saringan periode transaksi (permintaan pengguna, 28 Des 2026).
-- Apply as ONE transaction (satu transaksi; tanpa begin/commit sendiri).
--
-- Fungsi BARU, HANYA BACA: public.pelanggan_transaksi_periode(p_dari, p_sampai). Tidak ada tabel/kolom/data/fungsi lain yang diubah.
-- Aplikasi lama tidak memanggilnya (aman dipasang lebih dulu); aplikasi baru tetap terbuka bila fungsi ini belum ada.
--
-- Satu baris per pelanggan yang bertransaksi pada periode itu (tanggal WIB, kedua ujung ikut), dengan aturan hitung yang SAMA dengan
-- Laporan › Pelanggan Teratas (src/app/(app)/laporan/pelanggan-teratas/page.tsx):
--   * struk petshop/online selesai: tidak batal, dan pembayaran bertahapnya sudah final;
--   * tagihan klinik lunas yang tidak batal (pelanggan dari kunjungannya, tanggal = tagihan dibuat);
--   * faktur grosir hidup menurut tanggal faktur: bukan batal, saldo awal, selisih stok opname, atau yang sudah diganti faktur koreksi.
-- Nilai = total dokumen; retur/refund tidak dikurangkan (sama dengan laporan).
--
-- name/phone/hidden_at ikut dikembalikan supaya pencarian dan saringan "disembunyikan" berjalan di database, sebelum dipotong per halaman.
--
-- Hak baca: Admin Online ditolak, akun harus aktif, dan dokumen dibatasi user_can_access_branch (dicek sekali per cabang, bukan per baris:
-- RLS per baris atas belasan ribu struk per bulan terlalu lambat). Data pelanggan sendiri sudah boleh dibaca semua akun aktif (customers_read).
--
-- ROLLBACK: drop function public.pelanggan_transaksi_periode(date, date);
set local lock_timeout = '5s';

create function public.pelanggan_transaksi_periode(p_dari date, p_sampai date)
returns table (id uuid, name text, phone text, hidden_at timestamptz, jumlah bigint, total numeric, terakhir timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_boleh uuid[];
  v_null_ok boolean;
  v_mulai timestamptz;
  v_akhir timestamptz;
begin
  perform admin_online_private.deny_admin_online();
  if auth.uid() is null or not exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active) then
    raise exception using errcode = '42501', message = 'PERIODE_DITOLAK: perlu akun aktif.';
  end if;
  if p_dari is null or p_sampai is null or p_dari > p_sampai or p_dari < date '2000-01-01' or p_sampai > date '2100-12-31' then
    raise exception using errcode = '22023', message = 'PERIODE_TANGGAL: tanggal awal dan akhir tidak sah.';
  end if;

  v_mulai := p_dari::timestamp at time zone 'Asia/Jakarta';
  v_akhir := (p_sampai + 1)::timestamp at time zone 'Asia/Jakarta';
  select coalesce(array_agg(b.id), '{}'::uuid[]) into v_boleh from public.branches b where public.user_can_access_branch(b.id);
  v_null_ok := coalesce(public.user_can_access_branch(null::uuid), false);

  return query
  with dok as (
    select s.customer_id, coalesce(s.total, 0)::numeric as nilai, s.created_at as waktu
    from public.sales s
    where s.created_at >= v_mulai and s.created_at < v_akhir
      and (s.branch_id = any (v_boleh) or (s.branch_id is null and v_null_ok))
      and s.voided_at is null
      and (s.payment_plan is null or jsonb_typeof(s.payment_plan) = 'null' or s.payments_finalized_at is not null)
    union all
    select v.customer_id, coalesce(i.total, 0)::numeric, i.created_at
    from public.invoices i
    join public.visits v on v.id = i.visit_id
    where i.created_at >= v_mulai and i.created_at < v_akhir
      and i.paid_status = 'Lunas' and i.voided_at is null
      and (v.branch_id = any (v_boleh) or (v.branch_id is null and v_null_ok))
    union all
    select f.customer_id, coalesce(f.total, 0)::numeric, f.tanggal::timestamp at time zone 'Asia/Jakarta'
    from public.sales_invoices f
    where f.tanggal >= p_dari and f.tanggal <= p_sampai
      and (f.branch_id = any (v_boleh) or (f.branch_id is null and v_null_ok))
      and lower(btrim(coalesce(f.status, ''))) <> 'batal'
      and f.voided_on is null
      and f.opening_batch_id is null
      and coalesce(f.kategori, 'umum') <> 'selisih_stok'
      and not exists (select 1 from public.sales_invoices g where g.replaces_invoice_id = f.id)
  ), per as (
    select d.customer_id, count(*) as jumlah, sum(d.nilai) as total, max(d.waktu) as terakhir
    from dok d where d.customer_id is not null group by d.customer_id
  )
  select c.id, c.name::text, c.phone::text, c.hidden_at, per.jumlah, per.total, per.terakhir
  from per join public.customers c on c.id = per.customer_id;
end $$;
comment on function public.pelanggan_transaksi_periode(date, date) is
  'CRM › Pelanggan: jumlah, nilai, dan tanggal terakhir transaksi tiap pelanggan pada satu periode (WIB), sebatas cabang yang boleh diakses pemanggil.';
revoke all on function public.pelanggan_transaksi_periode(date, date) from public, anon, authenticated, service_role;
grant execute on function public.pelanggan_transaksi_periode(date, date) to authenticated;
