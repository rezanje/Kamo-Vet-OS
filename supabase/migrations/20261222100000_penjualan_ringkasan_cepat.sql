-- Halaman /penjualan ("Rekap Penjualan") cepat (laporan Andri 1 Des 2026: "menu halaman penjualan kok lemot terus ya?";
-- layar menampilkan "Halaman ini belum berhasil dimuat. Server mungkin sedang sibuk").
--
-- Sebab: halaman membaca SELURUH tabel sales, sale_items, invoices (+kunjungan+cabang) dan invoice_items 1000 baris per permintaan,
-- lalu menjumlah di server aplikasi, pada setiap pembukaan (juga tampilan bawaan "seluruh periode"). Di hosted satu halaman invoice_items
-- (1000 baris) memakan ~1,8 dtk karena RLS per baris; 11 halaman berurutan + 23 halaman sale_items = puluhan detik; terus bertambah.
--
-- Fungsi ini memindahkan penjumlahan ke database: satu panggilan, hasil kecil. DEFINISI SAMA dengan halaman lama:
--   * struk selesai = tidak batal DAN (payment_plan kosong/null JSON ATAU payments_finalized_at terisi)  (isCompletedSale)
--   * channel kosong ('' atau null) = POS retail; channel terisi = online
--   * invoice klinik = invoices.voided_at kosong; cabang dari kunjungan (kunjungan tanpa cabang = "Cabang tidak diketahui")
--   * hari = hari kalender WIB (Asia/Jakarta); periode dari/sampai inklusif, boleh salah satu kosong; kosong keduanya = seluruh periode
--   * kartu "Omzet Hari Ini/Bulan Ini": semua struk selesai (semua kanal) + semua invoice klinik tak batal, TIDAK ikut filter periode
--   * per cabang: struk + invoice dalam periode, urut omzet turun; per barang: nama barang sale_items + deskripsi invoice_items yang sama
--     digabung, omzet = qty x harga per baris (sebelum diskon), 20 teratas (seri omzet sama: nama naik, supaya hasil tetap)
--   * "Riwayat penjualan dibatalkan": semua struk batal yang boleh dibaca, tanpa filter periode; dibatasi 50 terbaru (+ jumlah seluruhnya)
-- (sales.branch_id NOT NULL; kunjungan tanpa cabang = impor lama, hanya pemilik/peran dengan akses semua cabang lewat user_can_access_branch(null).)
-- Hak baca = persis RLS halaman lama: SECURITY DEFINER hanya untuk melewati RLS per baris yang lambat; cabang yang boleh dibaca diambil
-- SEKALI per cabang lewat user_can_access_branch (logika yang sama dengan kebijakan sales/invoices/visits). Admin Online ditolak,
-- anon tanpa EXECUTE, tanpa akses peran baru (halaman lama tidak punya pembatas peran selain RLS; gerbang modul tetap di middleware).
-- Tidak ada tabel/kebijakan/indeks/data yang diubah.

create or replace function public.penjualan_ringkasan(
  p_dari date default null,
  p_sampai date default null,
  p_hari_ini date default null
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_boleh uuid[];
  v_null_ok boolean;
  v_hari date;
  v_bulan date;
  v_awal timestamptz;
  v_akhir timestamptz;
  v_hari_awal timestamptz;
  v_bulan_awal timestamptz;
  v_hari_akhir timestamptz;
  v_hasil jsonb;
begin
  perform admin_online_private.deny_admin_online();

  -- Cabang yang boleh dibaca pemanggil: sekali per cabang, logika persis RLS (user_can_access_branch).
  select coalesce(array_agg(b.id), '{}'::uuid[]) into v_boleh
  from public.branches b
  where public.user_can_access_branch(b.id);
  v_null_ok := coalesce(public.user_can_access_branch(null::uuid), false);

  v_hari := coalesce(p_hari_ini, (now() at time zone 'Asia/Jakarta')::date);
  v_bulan := date_trunc('month', v_hari)::date;
  v_awal := case when p_dari is null then '-infinity'::timestamptz else p_dari::timestamp at time zone 'Asia/Jakarta' end;
  v_akhir := case when p_sampai is null then 'infinity'::timestamptz else (p_sampai + 1)::timestamp at time zone 'Asia/Jakarta' end;   -- eksklusif
  v_hari_awal := v_hari::timestamp at time zone 'Asia/Jakarta';
  v_hari_akhir := (v_hari + 1)::timestamp at time zone 'Asia/Jakarta';                                                                -- eksklusif
  v_bulan_awal := v_bulan::timestamp at time zone 'Asia/Jakarta';

  with sj as materialized (
    -- struk selesai yang boleh dibaca sejak awal bulan ini atau awal periode (yang lebih awal) -- cukup untuk kartu dan seksi
    select s.id, s.branch_id, s.total, s.created_at, coalesce(s.channel, '') = '' as pos
    from public.sales s
    where (s.created_at >= v_awal and s.created_at < v_akhir or s.created_at >= v_bulan_awal and s.created_at < v_hari_akhir)
      and s.branch_id = any (v_boleh)
      and s.voided_at is null
      and (s.payment_plan is null or jsonb_typeof(s.payment_plan) = 'null' or s.payments_finalized_at is not null)
  ), sp as materialized (
    select * from sj where created_at >= v_awal and created_at < v_akhir
  ), ij as materialized (
    select i.id, i.total, i.created_at, v.branch_id
    from public.invoices i
    join public.visits v on v.id = i.visit_id
    where i.voided_at is null
      and (i.created_at >= v_awal and i.created_at < v_akhir or i.created_at >= v_bulan_awal and i.created_at < v_hari_akhir)
      and (v.branch_id = any (v_boleh) or (v.branch_id is null and v_null_ok))
  ), ip as materialized (
    select * from ij where created_at >= v_awal and created_at < v_akhir
  ), cabang as (
    select coalesce(x.branch_id::text, '__unknown__') as kunci,
           coalesce(b.name, 'Cabang tidak diketahui') as nama,
           count(*) as trx, sum(x.total) as omzet
    from (select branch_id, total from sp union all select branch_id, total from ip) x
    left join public.branches b on b.id = x.branch_id
    group by x.branch_id, b.name
  ), barang as (
    select x.nama, sum(x.qty) as qty, sum(x.qty * x.harga) as omzet
    from (
      select si.nama::text as nama, si.qty, si.harga from public.sale_items si join sp on sp.id = si.sale_id
      union all
      select ii.deskripsi::text, ii.qty, ii.harga from public.invoice_items ii join ip on ip.id = ii.invoice_id
    ) x
    group by x.nama
    order by sum(x.qty * x.harga) desc, x.nama
    limit 20
  ), batal as (
    select s.id, s.no_struk, s.void_reason, s.voided_at
    from public.sales s
    where s.voided_at is not null
      and s.branch_id = any (v_boleh)
  )
  select jsonb_build_object(
    'dari', p_dari, 'sampai', p_sampai, 'hari_ini', v_hari, 'bulan_mulai', v_bulan,
    'kartu', jsonb_build_object(
      'pos_hari_ini', coalesce((select sum(total) from sj where created_at >= v_hari_awal and created_at < v_hari_akhir), 0),
      'pos_bulan_ini', coalesce((select sum(total) from sj where created_at >= v_bulan_awal and created_at < v_hari_akhir), 0),
      'klinik_hari_ini', coalesce((select sum(total) from ij where created_at >= v_hari_awal and created_at < v_hari_akhir), 0),
      'klinik_bulan_ini', coalesce((select sum(total) from ij where created_at >= v_bulan_awal and created_at < v_hari_akhir), 0)),
    'pos', jsonb_build_object('trx', (select count(*) from sp where pos), 'omzet', coalesce((select sum(total) from sp where pos), 0)),
    'online', jsonb_build_object('trx', (select count(*) from sp where not pos), 'omzet', coalesce((select sum(total) from sp where not pos), 0)),
    'klinik', jsonb_build_object('trx', (select count(*) from ip), 'omzet', coalesce((select sum(total) from ip), 0)),
    'cabang', coalesce((select jsonb_agg(jsonb_build_object('kunci', c.kunci, 'nama', c.nama, 'trx', c.trx, 'omzet', c.omzet)
                                         order by c.omzet desc, c.nama, c.kunci) from cabang c), '[]'::jsonb),
    'barang', coalesce((select jsonb_agg(jsonb_build_object('nama', g.nama, 'qty', g.qty, 'omzet', g.omzet)
                                         order by g.omzet desc, g.nama) from barang g), '[]'::jsonb),
    'batal_jumlah', (select count(*) from batal),
    'batal', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'no_struk', t.no_struk, 'void_reason', t.void_reason)
                                        order by t.voided_at desc, t.id)
                       from (select * from batal order by voided_at desc, id limit 50) t), '[]'::jsonb)
  ) into v_hasil;

  return v_hasil;
end;
$$;

revoke all on function public.penjualan_ringkasan(date, date, date) from public, anon;
grant execute on function public.penjualan_ringkasan(date, date, date) to authenticated;
