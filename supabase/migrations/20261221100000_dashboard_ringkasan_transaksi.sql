-- Dashboard: Ringkasan Transaksi & Pelanggan, dijumlah di database dalam SATU panggilan per periode.
--
-- Permintaan Andri (29 Nov 2026): rata-rata nilai transaksi dan data pelanggan (jumlah, baru vs lama, rata-rata belanja,
-- kunjungan) tampil di Dashboard. Menarik seluruh dokumen sebulan (±15.000 struk + invoice) ke aplikasi seperti laporan
-- Transaksi per Cabang terlalu berat untuk halaman depan, dan "pelanggan baru" butuh riwayat seluruh waktu seperti
-- laporan Akuisisi. Maka angkanya dijumlah di sini.
--
-- DEFINISI (sengaja SAMA dengan laporan Transaksi per Cabang / Pelanggan per Hari / Akuisisi; src/lib/laporan-transaksi-server.ts
-- `tarikTransaksi` + src/lib/laporan-transaksi.ts `rekap`, src/lib/retensi.ts `baruVsLama`). Kesamaannya diuji dua arah:
--   * scripts/test-dashboard-ringkasan-transaksi-postgres.py (PostgreSQL sungguhan, mutan), dan
--   * src/lib/__tests__/dashboard-ringkasan-silang-laporan.test.ts (angka fungsi == hasil `rekap` laporan atas baris yang sama).
--   - Transaksi = satu DOKUMEN: struk kasir selesai (channel kosong = POS, terisi = Online; batal dan pembayaran bertahap yang belum
--     final tidak ikut), invoice klinik yang tidak dibatalkan (kanal Klinik, tanggal = tanggal invoice, cabang & pemilik = kunjungan),
--     faktur grosir hidup (kanal Grosir, tanggal = kolom tanggal faktur; batal/void/saldo awal/selisih stok/yang sudah diganti koreksi
--     tidak ikut).
--   - Omzet dokumen = total dokumen dikurangi retur yang tidak dibatalkan (retur struk, refund klinik, retur grosir berstatus posted),
--     retur tanpa batas tanggal.
--   - Tanggal WIB (Asia/Jakarta); batas periode inklusif seperti batasTanggalWIB.
--   - Pelanggan = PEMILIK berkartu (customer_id), unik per periode; dokumen tanpa pemilik dilaporkan terpisah dan tidak masuk hitungan pelanggan.
--   - Pelanggan baru = pemilik yang belum punya dokumen apa pun (semua kanal, semua cabang yang boleh dibaca) sebelum awal periode;
--     lama = sudah punya. Sama dengan "transaksi pertama jatuh di dalam rentang" pada laporan Akuisisi.
--   - Kunjungan klinik = KEDATANGAN (definisi rombongan): kunjungan tidak diarsipkan, pemilik + cabang + hari WIB yang sama = 1;
--     kunjungan tanpa pemilik dihitung satu per satu. Jumlah kunjungan per hewan ikut dikembalikan sebagai pembanding.
--
-- Hak baca = RLS, pola sama dengan public.laporan_struk_kasir / laporan_invoice_klinik:
--   * Admin Online ditolak (deny_admin_online); anon tidak punya EXECUTE; hanya authenticated;
--   * hanya peran yang sudah melihat omzet di Dashboard (OWNER, ADMIN, ADMIN_UMUM, FINANCE) dan profil aktif; peran lain ditolak (42501);
--   * cabang: user_can_access_branch dicek SEKALI per cabang (bukan per baris); p_cabang hanya menyaring di dalam cabang yang boleh;
--   * faktur grosir juga mewajibkan profil aktif (si_all_read).
-- Tidak ada tabel, kebijakan, indeks, atau data yang diubah. Aplikasi tetap berjalan sebelum migrasi ini dipasang (blok disembunyikan).

create or replace function public.dashboard_ringkasan_transaksi(
  p_dari date,
  p_sampai date,
  p_cabang uuid default null
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_boleh uuid[];
  v_null_ok boolean;
  v_peran text;
  v_mulai timestamptz;
  v_akhir timestamptz;
  v_hasil jsonb;
begin
  perform admin_online_private.deny_admin_online();
  if p_dari is null or p_sampai is null or p_dari > p_sampai or p_sampai - p_dari > 400 then
    raise exception 'DASHBOARD_RINGKASAN_PERIODE: tanggal awal/akhir wajib diisi, urut, dan paling lama 400 hari' using errcode = '22023';
  end if;
  select p.role::text into v_peran from public.profiles p where p.id = (select auth.uid()) and p.is_active is true;
  if v_peran is null or v_peran not in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE') then
    raise exception 'DASHBOARD_RINGKASAN_PERAN: ringkasan omzet hanya untuk peran yang melihat omzet di Dashboard' using errcode = '42501';
  end if;

  -- Cabang yang boleh dilihat pemanggil: sekali per cabang, logika persis RLS (user_can_access_branch).
  select coalesce(array_agg(b.id), '{}'::uuid[]) into v_boleh
  from public.branches b
  where public.user_can_access_branch(b.id);
  v_null_ok := coalesce(public.user_can_access_branch(null::uuid), false);
  v_mulai := p_dari::timestamp at time zone 'Asia/Jakarta';
  v_akhir := (p_sampai + 1)::timestamp at time zone 'Asia/Jakarta' - interval '1 microsecond';

  with dok as materialized (
    -- Struk kasir selesai (POS/Online), omzet = total - retur struk (tanpa batas tanggal retur, retur batal dibuang).
    select case when coalesce(s.channel, '') = '' then 'POS' else 'Online' end as kanal,
           s.id as dok_id, s.customer_id,
           coalesce(s.total, 0) - coalesce(r.jumlah, 0) as omzet
    from public.sales s
    left join lateral (
      select sum(coalesce(x.total, 0)) as jumlah from public.sales_returns x where x.sale_id = s.id and x.voided_at is null
    ) r on true
    where s.created_at >= v_mulai and s.created_at <= v_akhir
      and s.branch_id = any (v_boleh)
      and (p_cabang is null or s.branch_id = p_cabang)
      and s.voided_at is null
      and (s.payment_plan is null or jsonb_typeof(s.payment_plan) = 'null' or s.payments_finalized_at is not null)
    union all
    -- Invoice klinik tidak batal; cabang & pemilik dari kunjungan; omzet = total - refund klinik.
    select 'Klinik', i.id, v.customer_id,
           coalesce(i.total, 0) - coalesce(rf.jumlah, 0)
    from public.invoices i
    join public.visits v on v.id = i.visit_id
    left join lateral (
      select sum(coalesce(x.total, 0)) as jumlah from public.clinic_refunds x where x.invoice_id = i.id
    ) rf on true
    where i.voided_at is null
      and i.created_at >= v_mulai and i.created_at <= v_akhir
      and (p_cabang is null or v.branch_id = p_cabang)
      and (v.branch_id = any (v_boleh) or (v.branch_id is null and v_null_ok))
    union all
    -- Faktur grosir hidup (aturan fakturGrosirOmzet); omzet = total - retur grosir posted.
    select 'Grosir', f.id, f.customer_id,
           coalesce(f.total, 0) - coalesce(rg.jumlah, 0)
    from public.sales_invoices f
    left join lateral (
      select sum(coalesce(x.total, 0)) as jumlah from public.wholesale_returns x where x.invoice_id = f.id and x.status = 'posted'
    ) rg on true
    where exists (select 1 from public.profiles pr where pr.id = (select auth.uid()) and pr.is_active is true)
      and f.tanggal >= p_dari and f.tanggal <= p_sampai
      and f.branch_id = any (v_boleh)
      and (p_cabang is null or f.branch_id = p_cabang)
      and lower(btrim(coalesce(f.status, ''))) <> 'batal'
      and f.voided_on is null
      and f.opening_batch_id is null
      and coalesce(f.kategori, 'umum') <> 'selisih_stok'
      and not exists (select 1 from public.sales_invoices g
                      where g.replaces_invoice_id = f.id and g.tanggal >= p_dari and g.tanggal <= p_sampai and g.branch_id = any (v_boleh))
  ), pelanggan as materialized (
    select d.customer_id, count(*) as trx, sum(d.omzet) as omzet
    from dok d
    where d.customer_id is not null
    group by d.customer_id
  ), klasifikasi as materialized (
    -- Lama = sudah punya dokumen apa pun sebelum awal periode (semua kanal, cabang yang boleh dibaca), seperti riwayat Akuisisi.
    select p.customer_id,
           (exists (select 1 from public.sales s
                    where s.customer_id = p.customer_id and s.created_at < v_mulai and s.branch_id = any (v_boleh)
                      and s.voided_at is null
                      and (s.payment_plan is null or jsonb_typeof(s.payment_plan) = 'null' or s.payments_finalized_at is not null))
            or exists (select 1 from public.visits v join public.invoices i on i.visit_id = v.id
                       where v.customer_id = p.customer_id and i.created_at < v_mulai and i.voided_at is null
                         and (v.branch_id = any (v_boleh) or (v.branch_id is null and v_null_ok)))
            or exists (select 1 from public.sales_invoices f
                       where f.customer_id = p.customer_id and f.tanggal < p_dari and f.branch_id = any (v_boleh)
                         and lower(btrim(coalesce(f.status, ''))) <> 'batal' and f.voided_on is null and f.opening_batch_id is null
                         and coalesce(f.kategori, 'umum') <> 'selisih_stok'
                         and not exists (select 1 from public.sales_invoices g
                                         where g.replaces_invoice_id = f.id and g.tanggal <= p_sampai and g.branch_id = any (v_boleh))
                         and exists (select 1 from public.profiles pr where pr.id = (select auth.uid()) and pr.is_active is true))
           ) as lama
    from pelanggan p
  ), kunj as materialized (
    select v.customer_id, coalesce(v.branch_id, '00000000-0000-0000-0000-000000000000'::uuid) as cabang,
           (v.created_at at time zone 'Asia/Jakarta')::date as hari
    from public.visits v
    where v.archived_at is null
      and v.created_at >= v_mulai and v.created_at <= v_akhir
      and (p_cabang is null or v.branch_id = p_cabang)
      and (v.branch_id = any (v_boleh) or (v.branch_id is null and v_null_ok))
  )
  select jsonb_build_object(
    'dari', p_dari, 'sampai', p_sampai, 'cabang', p_cabang,
    'kanal', jsonb_build_object(
      'POS', jsonb_build_object('trx', count(*) filter (where d.kanal = 'POS'), 'omzet', coalesce(sum(d.omzet) filter (where d.kanal = 'POS'), 0)),
      'Online', jsonb_build_object('trx', count(*) filter (where d.kanal = 'Online'), 'omzet', coalesce(sum(d.omzet) filter (where d.kanal = 'Online'), 0)),
      'Klinik', jsonb_build_object('trx', count(*) filter (where d.kanal = 'Klinik'), 'omzet', coalesce(sum(d.omzet) filter (where d.kanal = 'Klinik'), 0)),
      'Grosir', jsonb_build_object('trx', count(*) filter (where d.kanal = 'Grosir'), 'omzet', coalesce(sum(d.omzet) filter (where d.kanal = 'Grosir'), 0))),
    'trx', count(*),
    'omzet', coalesce(sum(d.omzet), 0),
    'trx_berpemilik', count(*) filter (where d.customer_id is not null),
    'omzet_berpemilik', coalesce(sum(d.omzet) filter (where d.customer_id is not null), 0),
    'trx_tanpa_pemilik', count(*) filter (where d.customer_id is null),
    'omzet_tanpa_pemilik', coalesce(sum(d.omzet) filter (where d.customer_id is null), 0),
    'pelanggan_unik', (select count(*) from pelanggan),
    'pelanggan_baru', (select count(*) from klasifikasi k where not k.lama),
    'pelanggan_lama', (select count(*) from klasifikasi k where k.lama),
    'kunjungan_klinik', (select count(distinct (k.customer_id, k.cabang, k.hari)) filter (where k.customer_id is not null) + count(*) filter (where k.customer_id is null) from kunj k),
    'kunjungan_hewan', (select count(*) from kunj),
    'top', (select coalesce(jsonb_agg(jsonb_build_object('customer_id', t.customer_id, 'nama', c.name, 'trx', t.trx, 'omzet', t.omzet) order by t.omzet desc, t.customer_id), '[]'::jsonb)
            from (select p.customer_id, p.trx, p.omzet from pelanggan p order by p.omzet desc, p.customer_id limit 5) t
            left join public.customers c on c.id = t.customer_id)
  ) into v_hasil
  from dok d;

  return v_hasil;
end;
$$;

revoke all on function public.dashboard_ringkasan_transaksi(date, date, uuid) from public, anon;
grant execute on function public.dashboard_ringkasan_transaksi(date, date, uuid) to authenticated;
