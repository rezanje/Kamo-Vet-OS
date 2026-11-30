-- Dashboard "Ringkasan Transaksi & Pelanggan" v2 (permintaan Andri, 30 Nov 2026):
--   1) kartu pelanggan "CS KAMO PUSAT" (tampungan awal-awal) TIDAK dihitung sebagai pelanggan;
--   2) semua angka dipecah PETSHOP vs KLINIK, ditambah total gabungan.
-- CREATE OR REPLACE fungsi yang sama dengan ACL yang sama (public.dashboard_ringkasan_transaksi(date,date,uuid), migrasi 20261221100000).
-- Kunci hasil lama TETAP ada dengan arti sama, kecuali hitungan pelanggan yang kini tanpa akun tampungan (aplikasi lama tetap jalan);
-- kunci baru: trx_tampungan, omzet_tampungan, pelanggan_keduanya, bagian.{Petshop,Klinik}. Tidak ada tabel/kebijakan/indeks/data yang diubah.
--
-- AKUN TAMPUNGAN (dikecualikan dari hitungan pelanggan) = daftar id tetap di konstanta v_tampungan di bawah:
--   99516b73-4075-4a08-8a10-2c404fe71cac = "CS KAMO PUSAT" (satu-satunya kartu; dibuat 5 Okt 2026, 575 struk 1-6 Nov di 9 cabang petshop).
-- Alasan memakai id, bukan nama dan bukan customers.hidden_at: nama bisa ganda/diubah; hidden_at (migrasi 20261107020000) adalah penanda
-- "sembunyikan dari kasir" yang juga dipakai 7 kartu lain (mis. kartu cabang BTKM, "Kamo Petshop Cimanggu") yang BELUM diputuskan Andri.
-- Menambah akun tampungan lain = migrasi baru yang menambah id ke konstanta (jejak audit di git). Pemasangan memeriksa: bila id ada di
-- database ini, namanya harus tetap "CS KAMO PUSAT" (id keliru = migrasi berhenti).
--
-- ATURAN akun tampungan: transaksinya TETAP dihitung di jumlah transaksi, omzet, dan baris per unit (uangnya nyata); TIDAK dihitung pelanggan
-- unik / baru / lama, TIDAK masuk rata-rata belanja per pelanggan, TIDAK masuk 5 teratas. Dilaporkan terpisah (trx_tampungan/omzet_tampungan)
-- supaya omzet = bagian pelanggan + tampungan + tanpa pemilik. Kunjungan klinik atas akun itu dihitung seperti kunjungan tanpa pemilik
-- (satu per satu; tidak digabung menjadi satu kedatangan raksasa karena bukan satu orang).
--
-- PECAHAN: Petshop = struk Kasir (POS) + Online + faktur Grosir; Klinik = invoice klinik (termasuk grooming klinik). Pelanggan unik per bagian
-- = pemilik yang punya dokumen di bagian itu; total gabungan = pemilik unik di salah satu bagian (BUKAN penjumlahan): pemilik yang belanja
-- di keduanya dihitung 1 (pelanggan_keduanya). Pelanggan baru per bagian = belum pernah bertransaksi DI BAGIAN ITU sebelum awal periode
-- (Petshop: struk/grosir; Klinik: invoice); baru gabungan = belum pernah di bagian mana pun = definisi laporan Akuisisi (sama dengan v1).
-- Kedatangan klinik hanya di Klinik.
--
-- Hak baca = RLS, tidak berubah dari v1: Admin Online ditolak, anon tanpa EXECUTE, hanya OWNER/ADMIN/ADMIN_UMUM/FINANCE aktif,
-- user_can_access_branch dicek sekali per cabang.

do $check$
declare
  v_nama text;
begin
  select c.name into v_nama from public.customers c where c.id = '99516b73-4075-4a08-8a10-2c404fe71cac'::uuid;
  if found and v_nama is distinct from 'CS KAMO PUSAT' then
    raise exception 'DASHBOARD_RINGKASAN_TAMPUNGAN: id akun tampungan 99516b73-... kini bernama "%" (bukan CS KAMO PUSAT); migrasi dihentikan', v_nama;
  end if;
end;
$check$;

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
  -- Akun tampungan: bukan pelanggan sungguhan (lihat catatan migrasi). Satu-satunya tempat daftar ini.
  v_tampungan constant uuid[] := array['99516b73-4075-4a08-8a10-2c404fe71cac']::uuid[];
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

  with dok0 as materialized (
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
  ), dok as materialized (
    -- bagian: Petshop = POS + Online + Grosir, Klinik = invoice klinik.
    -- pemilik = pemilik sungguhan (kosong untuk dokumen tanpa pemilik DAN akun tampungan); tampungan = dokumen atas akun tampungan.
    select d.kanal, d.dok_id, d.customer_id, d.omzet,
           case when d.kanal = 'Klinik' then 'Klinik' else 'Petshop' end as bagian,
           case when d.customer_id = any (v_tampungan) then null else d.customer_id end as pemilik,
           coalesce(d.customer_id = any (v_tampungan), false) as tampungan
    from dok0 d
  ), pb as materialized (
    -- per pemilik sungguhan per bagian
    select d.pemilik as customer_id, d.bagian, count(*) as trx, sum(d.omzet) as omzet
    from dok d
    where d.pemilik is not null
    group by d.pemilik, d.bagian
  ), pelanggan as materialized (
    -- per pemilik sungguhan (gabungan)
    select b.customer_id, sum(b.trx) as trx, sum(b.omzet) as omzet,
           bool_or(b.bagian = 'Petshop') as ada_petshop, bool_or(b.bagian = 'Klinik') as ada_klinik
    from pb b
    group by b.customer_id
  ), klasifikasi as materialized (
    -- Lama = sudah punya dokumen sebelum awal periode (cabang yang boleh dibaca), seperti riwayat Akuisisi.
    -- lama_petshop = struk/grosir sebelumnya; lama_klinik = invoice klinik sebelumnya; lama gabungan = salah satunya.
    select p.customer_id, p.ada_petshop, p.ada_klinik,
           (exists (select 1 from public.sales s
                    where s.customer_id = p.customer_id and s.created_at < v_mulai and s.branch_id = any (v_boleh)
                      and s.voided_at is null
                      and (s.payment_plan is null or jsonb_typeof(s.payment_plan) = 'null' or s.payments_finalized_at is not null))
            or exists (select 1 from public.sales_invoices f
                       where f.customer_id = p.customer_id and f.tanggal < p_dari and f.branch_id = any (v_boleh)
                         and lower(btrim(coalesce(f.status, ''))) <> 'batal' and f.voided_on is null and f.opening_batch_id is null
                         and coalesce(f.kategori, 'umum') <> 'selisih_stok'
                         and not exists (select 1 from public.sales_invoices g
                                         where g.replaces_invoice_id = f.id and g.tanggal <= p_sampai and g.branch_id = any (v_boleh))
                         and exists (select 1 from public.profiles pr where pr.id = (select auth.uid()) and pr.is_active is true))
           ) as lama_petshop,
           exists (select 1 from public.visits v join public.invoices i on i.visit_id = v.id
                   where v.customer_id = p.customer_id and i.created_at < v_mulai and i.voided_at is null
                     and (v.branch_id = any (v_boleh) or (v.branch_id is null and v_null_ok))) as lama_klinik
    from pelanggan p
  ), kunj as materialized (
    -- pemilik = kosong untuk kunjungan tanpa pemilik DAN atas akun tampungan (dihitung satu per satu).
    select case when v.customer_id = any (v_tampungan) then null else v.customer_id end as pemilik,
           coalesce(v.branch_id, '00000000-0000-0000-0000-000000000000'::uuid) as cabang,
           (v.created_at at time zone 'Asia/Jakarta')::date as hari
    from public.visits v
    where v.archived_at is null
      and v.created_at >= v_mulai and v.created_at <= v_akhir
      and (p_cabang is null or v.branch_id = p_cabang)
      and (v.branch_id = any (v_boleh) or (v.branch_id is null and v_null_ok))
  ), bagian as materialized (
    select g.nama,
           count(d.dok_id) as trx, coalesce(sum(d.omzet), 0) as omzet,
           count(d.dok_id) filter (where d.pemilik is not null) as trx_berpemilik,
           coalesce(sum(d.omzet) filter (where d.pemilik is not null), 0) as omzet_berpemilik,
           count(d.dok_id) filter (where d.tampungan) as trx_tampungan,
           coalesce(sum(d.omzet) filter (where d.tampungan), 0) as omzet_tampungan,
           count(d.dok_id) filter (where d.customer_id is null) as trx_tanpa_pemilik,
           coalesce(sum(d.omzet) filter (where d.customer_id is null), 0) as omzet_tanpa_pemilik
    from (values ('Petshop'), ('Klinik')) g(nama)
    left join dok d on d.bagian = g.nama
    group by g.nama
  ), bagian_pelanggan as materialized (
    select b.bagian as nama,
           count(*) as unik,
           count(*) filter (where not (case when b.bagian = 'Petshop' then k.lama_petshop else k.lama_klinik end)) as baru,
           count(*) filter (where (case when b.bagian = 'Petshop' then k.lama_petshop else k.lama_klinik end)) as lama
    from pb b
    join klasifikasi k on k.customer_id = b.customer_id
    group by b.bagian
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
    'trx_berpemilik', count(*) filter (where d.pemilik is not null),
    'omzet_berpemilik', coalesce(sum(d.omzet) filter (where d.pemilik is not null), 0),
    'trx_tampungan', count(*) filter (where d.tampungan),
    'omzet_tampungan', coalesce(sum(d.omzet) filter (where d.tampungan), 0),
    'trx_tanpa_pemilik', count(*) filter (where d.customer_id is null),
    'omzet_tanpa_pemilik', coalesce(sum(d.omzet) filter (where d.customer_id is null), 0),
    'pelanggan_unik', (select count(*) from pelanggan),
    'pelanggan_baru', (select count(*) from klasifikasi k where not (k.lama_petshop or k.lama_klinik)),
    'pelanggan_lama', (select count(*) from klasifikasi k where k.lama_petshop or k.lama_klinik),
    'pelanggan_keduanya', (select count(*) from pelanggan p where p.ada_petshop and p.ada_klinik),
    'kunjungan_klinik', (select count(distinct (k.pemilik, k.cabang, k.hari)) filter (where k.pemilik is not null) + count(*) filter (where k.pemilik is null) from kunj k),
    'kunjungan_hewan', (select count(*) from kunj),
    'top', (select coalesce(jsonb_agg(jsonb_build_object('customer_id', t.customer_id, 'nama', c.name, 'trx', t.trx, 'omzet', t.omzet) order by t.omzet desc, t.customer_id), '[]'::jsonb)
            from (select p.customer_id, p.trx, p.omzet from pelanggan p order by p.omzet desc, p.customer_id limit 5) t
            left join public.customers c on c.id = t.customer_id),
    'bagian', (select jsonb_object_agg(g.nama, jsonb_build_object(
        'trx', g.trx, 'omzet', g.omzet,
        'trx_berpemilik', g.trx_berpemilik, 'omzet_berpemilik', g.omzet_berpemilik,
        'trx_tampungan', g.trx_tampungan, 'omzet_tampungan', g.omzet_tampungan,
        'trx_tanpa_pemilik', g.trx_tanpa_pemilik, 'omzet_tanpa_pemilik', g.omzet_tanpa_pemilik,
        'pelanggan_unik', coalesce(bp.unik, 0), 'pelanggan_baru', coalesce(bp.baru, 0), 'pelanggan_lama', coalesce(bp.lama, 0),
        'top', (select coalesce(jsonb_agg(jsonb_build_object('customer_id', t.customer_id, 'nama', c.name, 'trx', t.trx, 'omzet', t.omzet) order by t.omzet desc, t.customer_id), '[]'::jsonb)
                from (select b.customer_id, b.trx, b.omzet from pb b where b.bagian = g.nama order by b.omzet desc, b.customer_id limit 5) t
                left join public.customers c on c.id = t.customer_id)))
      from bagian g left join bagian_pelanggan bp on bp.nama = g.nama)
  ) into v_hasil
  from dok d;

  return v_hasil;
end;
$$;

-- ACL tidak berubah (CREATE OR REPLACE mempertahankannya); dinyatakan ulang supaya jelas dan idempoten: tanpa anon, hanya authenticated.
revoke all on function public.dashboard_ringkasan_transaksi(date, date, uuid) from public, anon;
grant execute on function public.dashboard_ringkasan_transaksi(date, date, uuid) to authenticated;
