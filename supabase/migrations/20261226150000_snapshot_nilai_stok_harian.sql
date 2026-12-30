-- Snapshot nilai stok HARIAN (qty + nilai HPP/FIFO per barang per gudang) + laporan "Nilai Persediaan per Tanggal".
--
-- Masalah: nilai persediaan hanya ada sebagai lapis FIFO SAAT INI (stock_layers.qty_left x unit_cost). Tidak ada riwayat:
-- inventory_cost_events kosong (hanya diisi mode moving average yang belum aktif), inventory_month_values kosong (closing HPP
-- bulanan juga butuh moving average), stock_moves.fifo_takes kosong untuk transfer/klinik/racik/opname. Akibatnya "nilai HPP per
-- tanggal" (Stok Transit, neraca persediaan) tidak bisa dihitung ulang untuk tanggal lampau.
--
-- Perubahan (DB saja; aplikasi dan jadwal harian menyusul, migrasi ini tidak mengubah fungsi/tabel yang sudah ada):
--   * stock_value_snapshots      : satu baris per (tanggal, gudang, barang) yang punya stok/lapis. Hanya diisi fungsi DEFINER.
--   * stock_value_snapshot_runs  : satu baris per tanggal (kapan diambil, oleh siapa, jumlah baris, total nilai, dasar).
--   * snapshot_nilai_stok(tanggal, sumber)        : IDEMPOTEN per tanggal. Hanya service_role (cron) / pemilik database.
--                                                   (inti: snapshot_nilai_stok_inti dengan jam sebagai argumen, tertutup untuk klien)
--   * snapshot_nilai_stok_manual()                : OWNER/FINANCE (akses seluruh cabang) mengambil snapshot hari ini lewat layar.
--   * snapshot_nilai_stok_taksir(dari, sampai)    : TAKSIRAN ke belakang dari stock_moves (qty pasti, nilai = qty x HPP rata-rata
--                                                   lapis sekarang), ditandai basis 'estimasi'; tidak pernah menimpa snapshot asli.
--   * laporan_nilai_persediaan(tanggal, cabang)   : per cabang, nilai snapshot vs saldo akun Persediaan (170000 dan anak-anaknya).
--   * laporan_nilai_persediaan_rinci(tanggal, cabang): baris barang x gudang untuk unduhan Excel.
-- Pembaca: OWNER, FINANCE, ADMIN (konstanta c_admin_boleh), dibatasi cabang lewat user_can_access_branch (sekali per cabang).
-- Retensi: rincian harian disimpan 400 hari; sesudah itu hanya snapshot TERAKHIR tiap bulan yang dipertahankan (baris run tetap).
-- Semua penulisan tertutup bagi klien (tanpa hak tabel, RLS tanpa kebijakan, trigger penjaga + izin per transaksi).
-- Tanggal snapshot = tanggal WIB. Default: hari ini WIB; pukul 00:00-01:59 WIB tanpa tanggal eksplisit dihitung sebagai penutup
-- KEMARIN (cron Vercel boleh meleset melewati tengah malam). Snapshot hari berjalan boleh diganti oleh yang lebih baru; snapshot
-- hari yang sudah lewat DIBEKUKAN (panggilan ulang tidak mengubah apa pun).

-- ---------------------------------------------------------------- tabel
create table if not exists public.stock_value_snapshot_runs (
  snapshot_date date primary key,
  taken_at timestamptz not null default now(),
  taken_by uuid,
  source text not null check (source in ('cron', 'manual', 'script', 'estimasi')),
  basis text not null default 'snapshot' check (basis in ('snapshot', 'estimasi')),
  row_count integer not null check (row_count >= 0),
  total_value numeric not null
);

create table if not exists public.stock_value_snapshots (
  snapshot_date date not null,
  warehouse_id uuid not null,
  item_id uuid not null,
  branch_id uuid not null,
  qty numeric not null,
  layer_qty numeric not null,
  value numeric not null,
  primary key (snapshot_date, warehouse_id, item_id)
);
comment on table public.stock_value_snapshots is
  'Snapshot harian stok per gudang x barang. qty = stock.qty; layer_qty = sum(stock_layers.qty_left); value = sum(qty_left x unit_cost) (HPP FIFO). Hanya ditulis fungsi snapshot_nilai_stok*.';

alter table public.stock_value_snapshot_runs enable row level security;
alter table public.stock_value_snapshots enable row level security;
revoke all on table public.stock_value_snapshot_runs from public, anon, authenticated, service_role;
revoke all on table public.stock_value_snapshots from public, anon, authenticated, service_role;

-- Penjaga tulis: hanya fungsi snapshot_nilai_stok* (set_config per transaksi) yang boleh menulis; TRUNCATE selalu ditolak.
create or replace function public.guard_stock_value_snapshot() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'SNAPSHOT_STOK_TRUNCATE: snapshot nilai stok tidak boleh dikosongkan' using errcode = '42501';
  end if;
  if coalesce(current_setting('kamo.snapshot_stok_izin', true), '') <> '1' then
    raise exception 'SNAPSHOT_STOK_TERKUNCI: snapshot nilai stok hanya ditulis fungsi snapshot_nilai_stok' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke all on function public.guard_stock_value_snapshot() from public, anon, authenticated, service_role;

drop trigger if exists a00_snapshot_stok_tulis on public.stock_value_snapshots;
create trigger a00_snapshot_stok_tulis before insert or update or delete on public.stock_value_snapshots
  for each row execute function public.guard_stock_value_snapshot();
drop trigger if exists a00_snapshot_stok_kosong on public.stock_value_snapshots;
create trigger a00_snapshot_stok_kosong before truncate on public.stock_value_snapshots
  for each statement execute function public.guard_stock_value_snapshot();
drop trigger if exists a00_snapshot_run_tulis on public.stock_value_snapshot_runs;
create trigger a00_snapshot_run_tulis before insert or update or delete on public.stock_value_snapshot_runs
  for each row execute function public.guard_stock_value_snapshot();
drop trigger if exists a00_snapshot_run_kosong on public.stock_value_snapshot_runs;
create trigger a00_snapshot_run_kosong before truncate on public.stock_value_snapshot_runs
  for each statement execute function public.guard_stock_value_snapshot();

-- ---------------------------------------------------------------- pengambilan snapshot (idempoten per tanggal)
-- Inti: jam diterima sebagai argumen (p_sekarang) supaya aturan tanggal/retensi bisa diuji. TIDAK dapat dipanggil klien.
create or replace function public.snapshot_nilai_stok_inti(p_tanggal date, p_sumber text, p_sekarang timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_retensi_hari constant integer := 400;
  v_wib timestamp := p_sekarang at time zone 'Asia/Jakarta';
  v_hari date := (p_sekarang at time zone 'Asia/Jakarta')::date;
  v_tgl date;
  v_ada boolean;
  v_n integer;
  v_total numeric;
begin
  if p_sumber is null or p_sumber not in ('cron', 'manual', 'script') then
    raise exception 'SNAPSHOT_STOK_SUMBER: sumber harus cron, manual, atau script' using errcode = '22023';
  end if;
  v_tgl := coalesce(p_tanggal, case when extract(hour from v_wib) < 2 then v_hari - 1 else v_hari end);
  if v_tgl <> v_hari and not (v_tgl = v_hari - 1 and extract(hour from v_wib) < 2) then
    raise exception 'SNAPSHOT_STOK_TANGGAL: snapshot hanya untuk hari ini (atau kemarin sebelum pukul 02:00 WIB), bukan %', v_tgl using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(7340211::bigint);

  select true into v_ada from public.stock_value_snapshot_runs where snapshot_date = v_tgl;
  if v_ada and v_tgl < v_hari then
    -- hari yang sudah lewat dibekukan: tidak ada yang berubah
    return (select jsonb_build_object('tanggal', r.snapshot_date, 'sudah_ada', true, 'diganti', false, 'row_count', r.row_count, 'total_value', r.total_value, 'basis', r.basis)
            from public.stock_value_snapshot_runs r where r.snapshot_date = v_tgl);
  end if;

  perform set_config('kamo.snapshot_stok_izin', '1', true);
  delete from public.stock_value_snapshots where snapshot_date = v_tgl;
  insert into public.stock_value_snapshots (snapshot_date, warehouse_id, item_id, branch_id, qty, layer_qty, value)
  select v_tgl, x.warehouse_id, x.item_id, w.branch_id, x.qty, x.layer_qty, x.nilai
  from (
    select coalesce(s.warehouse_id, l.warehouse_id) as warehouse_id, coalesce(s.item_id, l.item_id) as item_id,
           coalesce(s.qty, 0) as qty, coalesce(l.q, 0) as layer_qty, coalesce(l.v, 0) as nilai
    from public.stock s
    full join (select ly.warehouse_id, ly.item_id, sum(ly.qty_left) as q, round(sum(ly.qty_left * ly.unit_cost), 4) as v
               from public.stock_layers ly group by ly.warehouse_id, ly.item_id) l
      on l.warehouse_id = s.warehouse_id and l.item_id = s.item_id
  ) x
  join public.warehouses w on w.id = x.warehouse_id
  where x.qty <> 0 or x.layer_qty <> 0 or x.nilai <> 0;
  get diagnostics v_n = row_count;
  select coalesce(sum(value), 0) into v_total from public.stock_value_snapshots where snapshot_date = v_tgl;

  insert into public.stock_value_snapshot_runs (snapshot_date, taken_at, taken_by, source, basis, row_count, total_value)
  values (v_tgl, p_sekarang, auth.uid(), p_sumber, 'snapshot', v_n, v_total)
  on conflict (snapshot_date) do update
    set taken_at = excluded.taken_at, taken_by = excluded.taken_by, source = excluded.source, basis = excluded.basis,
        row_count = excluded.row_count, total_value = excluded.total_value;

  -- retensi: rincian lebih tua dari c_retensi_hari dibuang, kecuali snapshot terakhir tiap bulan
  delete from public.stock_value_snapshots s
  where s.snapshot_date < v_hari - c_retensi_hari
    and not exists (select 1 from (select max(r.snapshot_date) as d from public.stock_value_snapshot_runs r
                                   group by date_trunc('month', r.snapshot_date)) m where m.d = s.snapshot_date);
  perform set_config('kamo.snapshot_stok_izin', '0', true);

  return jsonb_build_object('tanggal', v_tgl, 'sudah_ada', coalesce(v_ada, false), 'diganti', coalesce(v_ada, false),
                            'row_count', v_n, 'total_value', v_total, 'basis', 'snapshot');
end $$;

revoke all on function public.snapshot_nilai_stok_inti(date, text, timestamptz) from public, anon, authenticated, service_role;

-- Pintu untuk cron (Vercel, kunci service_role) dan skrip operasi (pemilik). Hosted memberi EXECUTE default ke
-- anon/authenticated: dicabut eksplisit; hanya service_role.
create or replace function public.snapshot_nilai_stok(p_tanggal date default null, p_sumber text default 'cron')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return public.snapshot_nilai_stok_inti(p_tanggal, p_sumber, now());
end $$;
revoke all on function public.snapshot_nilai_stok(date, text) from public, anon, authenticated, service_role;
grant execute on function public.snapshot_nilai_stok(date, text) to service_role;

-- Tombol/layar: OWNER atau FINANCE aktif dengan akses SELURUH cabang mengambil snapshot hari ini.
create or replace function public.snapshot_nilai_stok_manual() returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_role text;
begin
  perform admin_online_private.deny_admin_online();
  select p.role::text into v_role from public.profiles p where p.id = auth.uid() and p.is_active;
  if v_role is null or v_role not in ('OWNER', 'FINANCE')
     or exists (select 1 from public.branches b where not public.user_can_access_branch(b.id)) then
    raise exception 'SNAPSHOT_STOK_AKSES: snapshot nilai stok hanya oleh OWNER atau FINANCE dengan akses seluruh cabang' using errcode = '42501';
  end if;
  return public.snapshot_nilai_stok(null, 'manual');
end $$;
revoke all on function public.snapshot_nilai_stok_manual() from public, anon, authenticated, service_role;
grant execute on function public.snapshot_nilai_stok_manual() to authenticated;

-- ---------------------------------------------------------------- taksiran ke belakang (bukan snapshot asli)
create or replace function public.snapshot_nilai_stok_taksir(p_dari date, p_sampai date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_maks_hari constant integer := 120;
  v_hari date := (now() at time zone 'Asia/Jakarta')::date;
  v_awal date;
  d date;
  v_n integer;
  v_total numeric;
  v_dibuat integer := 0;
  v_lewat integer := 0;
begin
  if p_dari is null or p_sampai is null or p_dari > p_sampai then
    raise exception 'SNAPSHOT_TAKSIR_RENTANG: rentang tanggal tidak sah' using errcode = '22023';
  end if;
  if p_sampai >= v_hari then
    raise exception 'SNAPSHOT_TAKSIR_RENTANG: taksiran hanya untuk hari yang sudah lewat' using errcode = '22023';
  end if;
  if p_sampai - p_dari + 1 > c_maks_hari then
    raise exception 'SNAPSHOT_TAKSIR_RENTANG: maksimal % hari per panggilan', c_maks_hari using errcode = '22023';
  end if;
  select min(m.tanggal) into v_awal from public.stock_moves m;
  if v_awal is null or p_dari < v_awal then
    raise exception 'SNAPSHOT_TAKSIR_AWAL: mutasi stok baru tercatat sejak %; tanggal sebelum itu tidak bisa ditaksir', v_awal using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(7340211::bigint);
  perform set_config('kamo.snapshot_stok_izin', '1', true);
  for d in select generate_series(p_dari::timestamp, p_sampai::timestamp, interval '1 day')::date loop
    if exists (select 1 from public.stock_value_snapshot_runs r where r.snapshot_date = d) then
      v_lewat := v_lewat + 1;   -- snapshot asli/taksiran yang sudah ada tidak pernah ditimpa
      continue;
    end if;
    insert into public.stock_value_snapshots (snapshot_date, warehouse_id, item_id, branch_id, qty, layer_qty, value)
    select d, q.warehouse_id, q.item_id, w.branch_id, q.qty, q.qty,
           round(greatest(q.qty, 0) * coalesce(c.biaya, 0), 4)
    from (select m.warehouse_id, m.item_id, sum(m.qty) as qty from public.stock_moves m where m.tanggal <= d group by m.warehouse_id, m.item_id) q
    join public.warehouses w on w.id = q.warehouse_id
    left join (select ly.item_id, sum(ly.qty_left * ly.unit_cost) / nullif(sum(ly.qty_left), 0) as biaya
               from public.stock_layers ly where ly.qty_left > 0 group by ly.item_id) c on c.item_id = q.item_id
    where q.qty <> 0;
    get diagnostics v_n = row_count;
    select coalesce(sum(value), 0) into v_total from public.stock_value_snapshots where snapshot_date = d;
    insert into public.stock_value_snapshot_runs (snapshot_date, taken_at, taken_by, source, basis, row_count, total_value)
    values (d, now(), auth.uid(), 'estimasi', 'estimasi', v_n, v_total);
    v_dibuat := v_dibuat + 1;
  end loop;
  perform set_config('kamo.snapshot_stok_izin', '0', true);
  return jsonb_build_object('dari', p_dari, 'sampai', p_sampai, 'dibuat', v_dibuat, 'dilewati', v_lewat, 'basis', 'estimasi');
end $$;
revoke all on function public.snapshot_nilai_stok_taksir(date, date) from public, anon, authenticated, service_role;
grant execute on function public.snapshot_nilai_stok_taksir(date, date) to service_role;

-- ---------------------------------------------------------------- laporan: per cabang, snapshot vs saldo akun Persediaan
create or replace function public.laporan_nilai_persediaan(p_tanggal date default null, p_cabang uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c_admin_boleh constant boolean := true;
  v_role text;
  v_boleh uuid[];
  v_semua boolean;
  v_tgl date;
  v_run public.stock_value_snapshot_runs%rowtype;
  v_daftar jsonb;
  v_cabang jsonb;
  v_tanpa numeric := 0;
  v_nilai numeric;
  v_gl numeric;
begin
  perform admin_online_private.deny_admin_online();
  select p.role::text into v_role from public.profiles p where p.id = auth.uid() and p.is_active;
  if v_role is null or not (v_role in ('OWNER', 'FINANCE') or (c_admin_boleh and v_role = 'ADMIN')) then
    raise exception 'NILAI_PERSEDIAAN_AKSES: laporan nilai persediaan hanya untuk OWNER, FINANCE, atau ADMIN aktif' using errcode = '42501';
  end if;
  select coalesce(array_agg(b.id), '{}'::uuid[]) into v_boleh from public.branches b where public.user_can_access_branch(b.id);
  v_semua := not exists (select 1 from public.branches b where not (b.id = any(v_boleh)));
  if p_cabang is not null and not (p_cabang = any(v_boleh)) then
    raise exception 'NILAI_PERSEDIAAN_CABANG: cabang tidak dapat diakses' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(t.d order by t.d desc), '[]'::jsonb) into v_daftar
  from (select r.snapshot_date as d from public.stock_value_snapshot_runs r order by r.snapshot_date desc limit 800) t;
  v_tgl := coalesce(p_tanggal, (select max(r.snapshot_date) from public.stock_value_snapshot_runs r));
  select * into v_run from public.stock_value_snapshot_runs r where r.snapshot_date = v_tgl;
  if v_run.snapshot_date is null then
    return jsonb_build_object('ada', false, 'tanggal', v_tgl, 'daftar_tanggal', v_daftar);
  end if;

  with snap as (
    select s.branch_id, count(*) as n, sum(s.value) as nilai, coalesce(sum(s.value) filter (where w.type::text = 'TRANSIT'), 0) as transit
    from public.stock_value_snapshots s
    left join public.warehouses w on w.id = s.warehouse_id
    where s.snapshot_date = v_tgl and s.branch_id = any(v_boleh) and (p_cabang is null or s.branch_id = p_cabang)
    group by s.branch_id
  ), gl as (
    select e.branch_id, sum(l.debit - l.credit) as saldo
    from public.journal_lines l
    join public.journal_entries e on e.id = l.entry_id
    join public.coa_accounts a on a.id = l.account_id
    join public.coa_accounts g on g.id = a.parent_id and g.code = '170000'
    where e.tanggal <= v_tgl and e.voided_at is null and e.branch_id = any(v_boleh) and (p_cabang is null or e.branch_id = p_cabang)
    group by e.branch_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'branch_id', b.id, 'kode', b.code, 'nama', b.name, 'baris', coalesce(snap.n, 0),
           'nilai_persediaan', coalesce(snap.nilai, 0), 'nilai_transit', coalesce(snap.transit, 0),
           'nilai_gl', coalesce(gl.saldo, 0), 'selisih', coalesce(snap.nilai, 0) - coalesce(gl.saldo, 0))
         order by b.name collate "C", b.id), '[]'::jsonb),
         coalesce(sum(coalesce(snap.nilai, 0)), 0), coalesce(sum(coalesce(gl.saldo, 0)), 0)
    into v_cabang, v_nilai, v_gl
  from public.branches b
  left join snap on snap.branch_id = b.id
  left join gl on gl.branch_id = b.id
  where b.id = any(v_boleh) and (p_cabang is null or b.id = p_cabang)
    and (snap.branch_id is not null or coalesce(gl.saldo, 0) <> 0);

  if p_cabang is null and v_semua then
    select coalesce(sum(l.debit - l.credit), 0) into v_tanpa
    from public.journal_lines l
    join public.journal_entries e on e.id = l.entry_id
    join public.coa_accounts a on a.id = l.account_id
    join public.coa_accounts g on g.id = a.parent_id and g.code = '170000'
    where e.tanggal <= v_tgl and e.voided_at is null and e.branch_id is null;
  end if;

  return jsonb_build_object(
    'ada', true, 'tanggal', v_tgl, 'basis', v_run.basis, 'sumber', v_run.source, 'diambil_pada', v_run.taken_at,
    'daftar_tanggal', v_daftar, 'cabang', v_cabang, 'gl_tanpa_cabang', v_tanpa,
    'total', jsonb_build_object('nilai_persediaan', v_nilai, 'nilai_gl', v_gl + v_tanpa, 'selisih', v_nilai - (v_gl + v_tanpa)));
end $$;
revoke all on function public.laporan_nilai_persediaan(date, uuid) from public, anon, authenticated, service_role;
grant execute on function public.laporan_nilai_persediaan(date, uuid) to authenticated;

-- ---------------------------------------------------------------- laporan rinci (Excel): barang x gudang
create or replace function public.laporan_nilai_persediaan_rinci(p_tanggal date, p_cabang uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c_admin_boleh constant boolean := true;
  v_role text;
  v_boleh uuid[];
  v_run public.stock_value_snapshot_runs%rowtype;
  v_baris jsonb;
begin
  perform admin_online_private.deny_admin_online();
  select p.role::text into v_role from public.profiles p where p.id = auth.uid() and p.is_active;
  if v_role is null or not (v_role in ('OWNER', 'FINANCE') or (c_admin_boleh and v_role = 'ADMIN')) then
    raise exception 'NILAI_PERSEDIAAN_AKSES: laporan nilai persediaan hanya untuk OWNER, FINANCE, atau ADMIN aktif' using errcode = '42501';
  end if;
  if p_tanggal is null then
    raise exception 'NILAI_PERSEDIAAN_TANGGAL: tanggal wajib diisi' using errcode = '22023';
  end if;
  select coalesce(array_agg(b.id), '{}'::uuid[]) into v_boleh from public.branches b where public.user_can_access_branch(b.id);
  if p_cabang is not null and not (p_cabang = any(v_boleh)) then
    raise exception 'NILAI_PERSEDIAAN_CABANG: cabang tidak dapat diakses' using errcode = '42501';
  end if;
  select * into v_run from public.stock_value_snapshot_runs r where r.snapshot_date = p_tanggal;
  if v_run.snapshot_date is null then
    return jsonb_build_object('ada', false, 'tanggal', p_tanggal, 'baris', '[]'::jsonb);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'branch_id', s.branch_id, 'cabang', b.name, 'warehouse_id', s.warehouse_id, 'gudang_kode', w.code, 'gudang', w.name,
           'gudang_tipe', w.type::text, 'item_id', s.item_id, 'kode', i.code, 'nama', i.name, 'satuan', i.unit,
           'qty', s.qty, 'layer_qty', s.layer_qty, 'nilai', s.value,
           'hpp_rata', case when s.layer_qty > 0 then round(s.value / s.layer_qty, 4) else null end)
         order by b.name collate "C", w.code collate "C", i.code collate "C", s.item_id), '[]'::jsonb)
    into v_baris
  from public.stock_value_snapshots s
  left join public.branches b on b.id = s.branch_id
  left join public.warehouses w on w.id = s.warehouse_id
  left join public.items i on i.id = s.item_id
  where s.snapshot_date = p_tanggal and s.branch_id = any(v_boleh) and (p_cabang is null or s.branch_id = p_cabang);
  return jsonb_build_object('ada', true, 'tanggal', p_tanggal, 'basis', v_run.basis, 'diambil_pada', v_run.taken_at, 'baris', v_baris);
end $$;
revoke all on function public.laporan_nilai_persediaan_rinci(date, uuid) from public, anon, authenticated, service_role;
grant execute on function public.laporan_nilai_persediaan_rinci(date, uuid) to authenticated;

-- ---------------------------------------------------------------- pemeriksaan pasca-pasang (gagal tertutup)
do $check$
declare f regprocedure;
begin
  foreach f in array array['public.laporan_nilai_persediaan(date,uuid)'::regprocedure, 'public.laporan_nilai_persediaan_rinci(date,uuid)'::regprocedure] loop
    if not (select p.prosecdef and p.provolatile = 's' and array_to_string(p.proconfig, ',') like '%search_path=""%' from pg_proc p where p.oid = f) then
      raise exception 'SNAPSHOT_CHECK: % harus SECURITY DEFINER, STABLE, search_path kosong', f; end if;
    if not has_function_privilege('authenticated', f, 'execute') or has_function_privilege('anon', f, 'execute') or has_function_privilege('service_role', f, 'execute') then
      raise exception 'SNAPSHOT_CHECK: ACL % salah', f; end if;
    if position('deny_admin_online' in pg_get_functiondef(f)) = 0 then raise exception 'SNAPSHOT_CHECK: % tanpa penjaga Admin Online', f; end if;
  end loop;
  if has_function_privilege('authenticated', 'public.snapshot_nilai_stok_inti(date,text,timestamptz)'::regprocedure, 'execute')
     or has_function_privilege('service_role', 'public.snapshot_nilai_stok_inti(date,text,timestamptz)'::regprocedure, 'execute')
     or has_function_privilege('anon', 'public.snapshot_nilai_stok_inti(date,text,timestamptz)'::regprocedure, 'execute')
     or has_function_privilege('authenticated', 'public.snapshot_nilai_stok(date,text)'::regprocedure, 'execute')
     or has_function_privilege('anon', 'public.snapshot_nilai_stok(date,text)'::regprocedure, 'execute')
     or not has_function_privilege('service_role', 'public.snapshot_nilai_stok(date,text)'::regprocedure, 'execute')
     or has_function_privilege('authenticated', 'public.snapshot_nilai_stok_taksir(date,date)'::regprocedure, 'execute')
     or has_function_privilege('anon', 'public.snapshot_nilai_stok_taksir(date,date)'::regprocedure, 'execute') then
    raise exception 'SNAPSHOT_CHECK: ACL snapshot_nilai_stok/taksir salah (hanya service_role)'; end if;
  if not has_function_privilege('authenticated', 'public.snapshot_nilai_stok_manual()'::regprocedure, 'execute')
     or has_function_privilege('anon', 'public.snapshot_nilai_stok_manual()'::regprocedure, 'execute') then
    raise exception 'SNAPSHOT_CHECK: ACL snapshot_nilai_stok_manual salah'; end if;
  if has_table_privilege('authenticated', 'public.stock_value_snapshots', 'select') or has_table_privilege('anon', 'public.stock_value_snapshots', 'select')
     or has_table_privilege('authenticated', 'public.stock_value_snapshot_runs', 'select') or has_table_privilege('service_role', 'public.stock_value_snapshots', 'insert')
     or not (select c.relrowsecurity from pg_class c where c.oid = 'public.stock_value_snapshots'::regclass)
     or not (select c.relrowsecurity from pg_class c where c.oid = 'public.stock_value_snapshot_runs'::regclass) then
    raise exception 'SNAPSHOT_CHECK: tabel snapshot harus RLS dan tertutup dari klien'; end if;
  if (select count(*) from pg_trigger t where t.tgrelid in ('public.stock_value_snapshots'::regclass, 'public.stock_value_snapshot_runs'::regclass) and t.tgname like 'a00\_snapshot\_%' and not t.tgisinternal) <> 4 then
    raise exception 'SNAPSHOT_CHECK: penjaga tulis snapshot tidak lengkap'; end if;
end $check$;

select admin_online_private.guard_all();
select admin_online_private.fence_all();
