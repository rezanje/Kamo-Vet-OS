-- Impor Pencairan Shopee, bagian DB (b): pencairan marketplace dari file laporan pencairan per toko dan tanggal dilepas.
-- Andri, 15 Des 2026: "GO impor pencairan Shopee".
--
-- public.online_disburse_import(p_marketplace, p_branch, p_tanggal_masuk, p_account_id, p_dana_masuk, p_lines, p_file_name, p_file_hash)
--   * Satu panggilan = satu toko (marketplace + cabang) dan satu tanggal dana masuk -> SATU jurnal 'sale-online-cair' (CAIR-YYYYMMDD-NNN):
--       Dr Bank (jumlah dana order yang diposting) + Dr 740020 Beban Komisi Marketplace (jumlah potongan) / Cr 130009 Piutang Marketplace (total order).
--   * DIBLOK (galat, tidak ada yang tertulis) bila p_dana_masuk <> jumlah dana SEMUA baris file (mutasi bank harus cocok dengan file).
--   * Baris anomali TIDAK ikut dibukukan, dikembalikan di hasil ('anomali'); sisanya diposting:
--       order tidak ditemukan / ganda / sudah cair / sudah batal / bukan toko ini, dana <= 0, potongan < 0, dana > total order,
--       total order <> dana + potongan (toleransi Rp 1).
--   * komisi per order = total - dana (sama dengan potongan file dalam toleransi Rp 1; membuat jurnal pasti seimbang dan
--     pembatalan per order lewat cancel_online_disbursement mengembalikan piutang tepat).
--   * Idempoten: tabel audit online_disbursement_imports unique(file_hash, branch_id, marketplace, tanggal_masuk);
--     panggilan kedua dengan berkas yang sama mengembalikan hasil lama dengan idempotent=true tanpa menulis apa pun.
--   * Postur keamanan sama dengan online_disburse_batch: deny_admin_online() baris pertama, sesi login, sales_assert_access(cabang),
--     periode akuntansi tertutup ditolak, kunci advisory, maksimal 1000 baris. Tidak ada akses langsung ke tabel audit.
-- Fungsi lama online_disburse_batch TIDAK diubah. Tidak ada data yang disentuh saat migrasi (hanya objek baru).

create table if not exists public.online_disbursement_imports(
  id uuid primary key default gen_random_uuid(),
  file_hash text not null check (length(file_hash) between 16 and 128),
  branch_id uuid not null references public.branches(id),
  marketplace text not null check (marketplace in ('Shopee','Tokopedia','TikTok Shop')),
  tanggal_masuk date not null,
  file_name text,
  dana_masuk numeric not null check (dana_masuk >= 0),
  jumlah_baris integer not null check (jumlah_baris between 1 and 1000),
  jumlah_order integer not null check (jumlah_order >= 0),
  jumlah_anomali integer not null check (jumlah_anomali >= 0),
  journal_ref text,
  result jsonb not null,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(file_hash, branch_id, marketplace, tanggal_masuk)
);
alter table public.online_disbursement_imports enable row level security;
revoke all on public.online_disbursement_imports from public, anon, authenticated, service_role;

create or replace function public.online_disburse_import(
  p_marketplace text, p_branch uuid, p_tanggal_masuk date, p_account_id uuid, p_dana_masuk numeric,
  p_lines jsonb, p_file_name text, p_file_hash text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_actor uuid := auth.uid();
  prior public.online_disbursement_imports%rowtype;
  v_n integer; v_i integer; e jsonb; v_ref text; v_sid uuid; v_dana numeric; v_pot numeric;
  v_res jsonb := '[]'::jsonb; v_cand uuid[] := '{}'; v_seen_ref text[] := '{}'; v_seen_id uuid[] := '{}';
  v_sum_file numeric := 0;
  v_anom jsonb := '[]'::jsonb; v_reason text; v_cnt integer;
  s public.sales%rowtype; r jsonb;
  v_ids uuid[] := '{}'; v_ok integer := 0; v_total numeric := 0; v_bank numeric := 0; v_komisi numeric := 0; v_komisi_i numeric;
  v_skip_dana numeric := 0;
  v_code text; v_rek public.cash_accounts%rowtype; v_seq integer; v_jref text; v_first text; v_last text;
  v_lines jsonb; result jsonb; v_id uuid := gen_random_uuid();
begin
  perform admin_online_private.deny_admin_online();
  if v_actor is null or auth.role() is distinct from 'authenticated' then
    raise exception 'Sesi login diperlukan.' using errcode = '42501';
  end if;
  if p_marketplace is null or p_marketplace not in ('Shopee','Tokopedia','TikTok Shop') then
    raise exception 'Hanya marketplace Shopee/Tokopedia/TikTok Shop yang bisa dicairkan.' using errcode = '22023';
  end if;
  if p_branch is null then raise exception 'Toko (cabang) wajib dipilih.' using errcode = '22023'; end if;
  if p_file_hash is null or length(p_file_hash) not between 16 and 128 then
    raise exception 'Identitas berkas tidak valid. Unggah ulang berkasnya.' using errcode = '22023';
  end if;
  if p_file_name is not null and length(p_file_name) > 200 then
    raise exception 'Nama berkas terlalu panjang.' using errcode = '22023';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    raise exception 'Isi pencairan harus berupa daftar baris.' using errcode = '22023';
  end if;
  v_n := jsonb_array_length(p_lines);
  if v_n = 0 then raise exception 'Berkas tidak berisi baris pencairan.' using errcode = '22023'; end if;
  if v_n > 1000 then raise exception 'Maksimal 1000 baris sekali impor.' using errcode = '22023'; end if;
  if p_dana_masuk is null or p_dana_masuk::text = 'NaN' or p_dana_masuk <= 0 or p_dana_masuk > 1000000000000 then
    raise exception 'Dana masuk harus lebih dari nol.' using errcode = '22023';
  end if;
  if p_tanggal_masuk is null or p_tanggal_masuk > (now() at time zone 'Asia/Jakarta')::date then
    raise exception 'Tanggal dana masuk tidak valid (tidak boleh di masa depan).' using errcode = '22023';
  end if;

  -- Hak akses cabang dicek sebelum menyentuh data apa pun.
  perform public.sales_assert_access(p_branch);

  -- Idempoten: berkas yang sama untuk toko + tanggal yang sama tidak diposting dua kali.
  perform pg_advisory_xact_lock(hashtextextended('vetos:online-import:' || p_file_hash || ':' || p_branch::text || ':' || p_marketplace || ':' || p_tanggal_masuk::text, 0));
  select * into prior from public.online_disbursement_imports
  where file_hash = p_file_hash and branch_id = p_branch and marketplace = p_marketplace and tanggal_masuk = p_tanggal_masuk;
  if found then
    return prior.result || jsonb_build_object('idempotent', true);
  end if;

  -- Baca & validasi bentuk baris; selesaikan tiap baris ke satu order (sale_id langsung atau order_ref = nomor pesanan marketplace).
  for v_i in 0 .. v_n - 1 loop
    e := p_lines -> v_i;
    if jsonb_typeof(e) <> 'object' or jsonb_typeof(e -> 'dana') is distinct from 'number'
       or jsonb_typeof(e -> 'potongan') is distinct from 'number'
       or (jsonb_typeof(e -> 'order_ref') is distinct from 'string' and jsonb_typeof(e -> 'sale_id') is distinct from 'string') then
      raise exception 'Baris % tidak valid: wajib ada order_ref atau sale_id, dana dan potongan (angka).', v_i + 1 using errcode = '22023';
    end if;
    v_dana := (e ->> 'dana')::numeric; v_pot := (e ->> 'potongan')::numeric;
    if abs(v_dana) > 1000000000000 or abs(v_pot) > 1000000000000 then
      raise exception 'Baris % tidak valid: nominal di luar batas.', v_i + 1 using errcode = '22023';
    end if;
    v_sum_file := v_sum_file + v_dana;
    v_ref := nullif(btrim(coalesce(e ->> 'order_ref', '')), '');
    v_sid := null; v_reason := null;
    if jsonb_typeof(e -> 'sale_id') = 'string' then
      begin v_sid := (e ->> 'sale_id')::uuid;
      exception when invalid_text_representation then
        raise exception 'Baris % tidak valid: sale_id bukan UUID.', v_i + 1 using errcode = '22023'; end;
      if v_sid = any(v_seen_id) then raise exception 'Order ganda di berkas (baris %).', v_i + 1 using errcode = '22023'; end if;
      v_seen_id := v_seen_id || v_sid;
      if not exists (select 1 from public.sales where id = v_sid and channel = p_marketplace and branch_id = p_branch) then
        v_reason := case when exists (select 1 from public.sales where id = v_sid) then 'bukan_toko_ini' else 'order_tidak_ditemukan' end;
        v_sid := null;
      end if;
    else
      if v_ref = any(v_seen_ref) then raise exception 'Order ganda di berkas (baris %).', v_i + 1 using errcode = '22023'; end if;
      v_seen_ref := v_seen_ref || v_ref;
      select count(*) into v_cnt from public.sales where channel = p_marketplace and branch_id = p_branch and external_ref = v_ref and voided_at is null;
      if v_cnt = 1 then
        select id into v_sid from public.sales where channel = p_marketplace and branch_id = p_branch and external_ref = v_ref and voided_at is null;
      elsif v_cnt > 1 then v_reason := 'order_ganda_di_sistem';
      elsif exists (select 1 from public.sales where channel = p_marketplace and branch_id = p_branch and external_ref = v_ref) then v_reason := 'dibatalkan';
      else v_reason := 'order_tidak_ditemukan'; end if;
    end if;
    if v_sid is not null then v_cand := v_cand || v_sid; end if;
    v_res := v_res || jsonb_build_array(jsonb_build_object('baris', v_i + 1, 'order_ref', v_ref, 'sale_id', v_sid, 'dana', v_dana, 'potongan', v_pot, 'galat', v_reason));
  end loop;

  -- Mutasi bank harus sama dengan jumlah dana seluruh baris berkas.
  if p_dana_masuk <> v_sum_file then
    raise exception 'Dana masuk di bank (Rp %) tidak sama dengan jumlah dana di berkas (Rp %). Pencairan tidak dibukukan.',
      to_char(p_dana_masuk, 'FM999G999G999G999'), to_char(v_sum_file, 'FM999G999G999G999') using errcode = '22023';
  end if;

  -- Kunci order (urut id), lalu periksa ulang status terbaru tiap order.
  perform 1 from public.sales where id = any(v_cand) order by id for update;

  for r in select x from jsonb_array_elements(v_res) x loop
    v_reason := r ->> 'galat'; v_dana := (r ->> 'dana')::numeric; v_pot := (r ->> 'potongan')::numeric; v_sid := (r ->> 'sale_id')::uuid;
    if v_reason is null then
      select * into s from public.sales where id = v_sid;
      if s.voided_at is not null then v_reason := 'dibatalkan';
      elsif s.marketplace_status is distinct from 'piutang' then v_reason := 'sudah_cair';
      elsif v_dana <= 0 then v_reason := 'dana_nol_atau_negatif';
      elsif v_pot < 0 then v_reason := 'potongan_negatif';
      elsif v_dana > s.total then v_reason := 'dana_melebihi_total';
      elsif abs(s.total - (v_dana + v_pot)) > 1 then v_reason := 'total_tidak_cocok';
      end if;
    end if;
    if v_reason is not null then
      v_anom := v_anom || jsonb_build_array(jsonb_build_object('baris', r -> 'baris', 'order_ref', r -> 'order_ref', 'sale_id', r -> 'sale_id',
        'dana', v_dana, 'potongan', v_pot, 'alasan', v_reason));
      v_skip_dana := v_skip_dana + v_dana;
    else
      v_ids := v_ids || v_sid; v_ok := v_ok + 1;
      v_total := v_total + s.total; v_bank := v_bank + v_dana; v_komisi := v_komisi + (s.total - v_dana);
    end if;
  end loop;
  if v_ok = 0 then
    raise exception 'Tidak ada baris yang bisa dibukukan (% baris bermasalah). Periksa berkasnya.', jsonb_array_length(v_anom) using errcode = '22023';
  end if;

  perform 1 from public.accounting_locks where id for share;
  if exists (select 1 from public.accounting_locks where id and p_tanggal_masuk <= closed_until) then
    raise exception 'Periode akuntansi sudah ditutup — tidak bisa posting tanggal ini.';
  end if;

  if p_account_id is not null then
    select * into v_rek from public.cash_accounts
    where id = p_account_id and is_active and (branch_id is null or branch_id = p_branch) for share;
    if not found then raise exception 'Rekening tujuan tidak aktif atau bukan untuk cabang ini.'; end if;
    v_code := v_rek.coa_code;
  else
    v_code := public.unit_posting_cash('Transfer', p_branch);
  end if;
  if not exists (select 1 from public.coa_accounts where code = v_code and is_active and not is_header and type = 'ASET') then
    raise exception 'Akun rekening tujuan % tidak tersedia.', v_code;
  end if;

  -- Tandai order cair: komisi per order = total - dana; disbursed_at = now() (sama dengan created_at jurnal → jalur batal per order tetap jalan).
  for s in select * from public.sales where id = any(v_ids) order by id loop
    select (x ->> 'dana')::numeric into v_dana from jsonb_array_elements(v_res) x where (x ->> 'sale_id')::uuid = s.id;
    v_komisi_i := s.total - v_dana;
    update public.sales set marketplace_status = 'cair', komisi = v_komisi_i, disbursed_at = now() where id = s.id;
  end loop;

  perform pg_advisory_xact_lock(hashtext('vetos:online-cair:' || p_tanggal_masuk::text)::bigint);
  select coalesce(max(substring(source_ref from 15)::integer), 0) + 1 into v_seq
  from public.journal_entries
  where source = 'sale-online-cair' and source_ref ~ ('^CAIR-' || to_char(p_tanggal_masuk, 'YYYYMMDD') || '-[0-9]+$');
  v_jref := 'CAIR-' || to_char(p_tanggal_masuk, 'YYYYMMDD') || '-' || lpad(v_seq::text, 3, '0');
  select min(no_struk), max(no_struk) into v_first, v_last from public.sales where id = any(v_ids);

  v_lines := jsonb_build_array(jsonb_build_object('code', v_code, 'debit', v_bank, 'credit', 0));
  if v_komisi > 0 then v_lines := v_lines || jsonb_build_array(jsonb_build_object('code', '740020', 'debit', v_komisi, 'credit', 0)); end if;
  v_lines := v_lines || jsonb_build_array(jsonb_build_object('code', '130009', 'debit', 0, 'credit', v_total));
  perform public.sales_write_journal(p_tanggal_masuk, p_branch, 'sale-online-cair', v_jref,
    left(format('Pencairan %s %s order (%s%s) impor berkas', p_marketplace, v_ok, v_first,
      case when v_ok > 1 then ' s/d ' || v_last else '' end), 250), v_lines);

  result := jsonb_build_object('idempotent', false, 'import_id', v_id, 'reference', v_jref, 'channel', p_marketplace, 'branch_id', p_branch,
    'tanggal_masuk', p_tanggal_masuk, 'baris', v_n, 'orders', v_ok, 'total', v_total, 'nominal', v_bank, 'komisi', v_komisi,
    'dana_masuk', p_dana_masuk, 'dana_dikecualikan', v_skip_dana, 'anomali', v_anom);
  insert into public.online_disbursement_imports(id, file_hash, branch_id, marketplace, tanggal_masuk, file_name, dana_masuk, jumlah_baris,
    jumlah_order, jumlah_anomali, journal_ref, result, created_by)
  values (v_id, p_file_hash, p_branch, p_marketplace, p_tanggal_masuk, p_file_name, p_dana_masuk, v_n, v_ok, jsonb_array_length(v_anom), v_jref, result, v_actor);
  return result;
end $$;
revoke all on function public.online_disburse_import(text, uuid, date, uuid, numeric, jsonb, text, text) from public, anon, service_role;
grant execute on function public.online_disburse_import(text, uuid, date, uuid, numeric, jsonb, text, text) to authenticated;

-- Pagar Admin Online (guard_all/fence_all idempotent): fungsi DEFINER & tabel baru ikut terjaga.
select admin_online_private.guard_all();
select admin_online_private.fence_all();
