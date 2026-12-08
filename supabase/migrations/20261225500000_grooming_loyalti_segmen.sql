-- Segmen Grooming (CRM > Grooming Loyalti > Segmen). Andri, 8 Des 2026: "harus end to end, biar gua tau mana konsumen yang ga pernah grooming di kita ...
-- sayang punya database kalo ga bisa kita maksimalkan"; sebelumnya: cara menemukan pelanggan yang tinggal 1-3 grooming lagi dari gratis (cari nama sulit).
--
-- HANYA BACA. Tiga fungsi baru, tidak ada tabel, kolom, trigger, kebijakan atau fungsi lama yang diubah/ditulis:
--   clinic_private.lg_segmen_virtual()   stempel yang AKAN dicatat sinkron (dokumen lunas sejak tanggal mulai yang belum punya event), dihitung dengan pengklasifikasi yang SAMA (lg_norm_baris + lg_klasifikasi)
--   clinic_private.lg_segmen_kartu(date) kartu per pemilik = lg_kolam (urutan, kedaluwarsa, tebus, voucher) atas event sah + stempel virtual, satu lintasan untuk semua pemilik
--   public.loyalti_grooming_segmen(...)  satu jawaban jsonb: ringkasan + persen + per cabang + daftar (disaring, diurutkan, dipaginasi) untuk layar CRM dan unduhan
-- Berjalan walau flag rilis 'loyalti_grooming' MATI (tidak memanggil lg_kartu/lg_sinkron yang menulis atau bergantung flag; membaca event + dokumen langsung).
--
-- Hak: sama seperti laporan loyalti (OWNER, ADMIN, ADMIN_UMUM, FINANCE; Admin Online ditolak penjaga) DAN harus akun yang melihat SEMUA cabang (satu pemilik = satu kartu lintas cabang).
-- Privasi: nomor HP LENGKAP hanya OWNER/ADMIN/ADMIN_UMUM; FINANCE hanya 4 digit akhir. Unduhan (p_ekspor) hanya OWNER/ADMIN/ADMIN_UMUM.
-- Batal: drop function public.loyalti_grooming_segmen(text, uuid, text, boolean, text, text, integer, integer, boolean), clinic_private.lg_segmen_kartu(date), clinic_private.lg_segmen_virtual();  (lihat ROLLBACK.sql)

do $pre$
begin
  if to_regprocedure('clinic_private.lg_klasifikasi(jsonb,date,boolean,numeric)') is null or to_regprocedure('clinic_private.lg_norm_baris(uuid,date,uuid,numeric,numeric,numeric,numeric,numeric,text,uuid)') is null
     or to_regprocedure('clinic_private.lg_kolam(uuid,date)') is null or to_regprocedure('clinic_private.lg_sah(public.loyalti_grooming_event)') is null or to_regclass('public.loyalti_grooming_voucher_stempel') is null then
    raise exception 'LG_SEGMEN_PRECONDITION: migrasi Grooming Loyalti (20261224100000) belum terpasang';
  end if;
  if to_regprocedure('public.loyalti_grooming_segmen(text,uuid,text,boolean,text,text,integer,integer,boolean)') is not null
     or to_regprocedure('clinic_private.lg_segmen_kartu(date)') is not null or to_regprocedure('clinic_private.lg_segmen_virtual()') is not null then
    raise exception 'LG_SEGMEN_PRECONDITION: Segmen Grooming sudah terpasang';
  end if;
end $pre$;

-- 1. Stempel virtual: dokumen lunas sejak tanggal mulai yang punya baris item_hitung tanpa event, diklasifikasi persis seperti lg_proses_dok (waktu dinaikkan ke event terakhir pemilik; tanggal WIB dari waktu itu).
create function clinic_private.lg_segmen_virtual()
returns table(customer_id uuid, sumber text, dokumen_id uuid, baris_id uuid, unit_ke integer, branch_id uuid, waktu timestamptz, tanggal date)
language sql stable security definer set search_path = '' as $fn$
  with st as (select * from public.loyalti_grooming_setting where id = 1),
  d0 as (
    select 'klinik'::text as sumber, i.id as dok, v.customer_id, v.branch_id, coalesce(i.paid_at, i.created_at) as w
      from public.invoices i join public.visits v on v.id = i.visit_id cross join st
     where v.customer_id is not null and v.customer_id <> clinic_private.lg_tamp() and i.voided_at is null and i.paid_status = 'Lunas'
       and (coalesce(i.paid_at, i.created_at) at time zone 'Asia/Jakarta')::date >= st.tanggal_mulai
       and exists (select 1 from public.invoice_items ii where ii.invoice_id = i.id and ii.item_id = any (st.item_hitung))
    union all
    select 'petshop'::text, s.id, s.customer_id, s.branch_id, s.payments_finalized_at
      from public.sales s cross join st
     where s.customer_id is not null and s.customer_id <> clinic_private.lg_tamp() and s.voided_at is null and s.payments_finalized_at is not null
       and (s.payments_finalized_at at time zone 'Asia/Jakarta')::date >= st.tanggal_mulai
       and exists (select 1 from public.sale_items si where si.sale_id = s.id and si.item_id = any (st.item_hitung))),
  d as (select d0.*, greatest(d0.w, coalesce((select max(e.waktu) from public.loyalti_grooming_event e where e.customer_id = d0.customer_id), '-infinity'::timestamptz)) as vw from d0),
  l as (
    select d.*,
           case when d.sumber = 'klinik' then
             (select coalesce(jsonb_agg(clinic_private.lg_norm_baris(d.branch_id, (d.vw at time zone 'Asia/Jakarta')::date, ii.item_id, ii.qty, ii.harga, ii.diskon_persen, ii.promo_discount, null, null, null)
                                        || jsonb_build_object('baris', ii.id) order by ii.created_at, ii.id), '[]'::jsonb)
                from public.invoice_items ii cross join st where ii.invoice_id = d.dok and ii.item_id = any (st.item_hitung))
           else
             (select coalesce(jsonb_agg(clinic_private.lg_norm_baris(d.branch_id, (d.vw at time zone 'Asia/Jakarta')::date, si.item_id, si.qty, si.harga, null, si.promo_discount, si.item_discount_value, si.item_discount_type, si.promo_id)
                                        || jsonb_build_object('baris', si.id) order by si.source_position nulls last, si.created_at, si.id), '[]'::jsonb)
                from public.sale_items si cross join st where si.sale_id = d.dok and si.item_id = any (st.item_hitung))
           end as lines
      from d)
  select l.customer_id, l.sumber, l.dok, k.baris::uuid, k.unit, l.branch_id, l.vw, (l.vw at time zone 'Asia/Jakarta')::date
    from l cross join lateral clinic_private.lg_klasifikasi(l.lines, (l.vw at time zone 'Asia/Jakarta')::date, false, 0) k
   where k.jenis = 'stempel'
     and not exists (select 1 from public.loyalti_grooming_event e where e.sumber = l.sumber and e.baris_id = k.baris::uuid and e.unit_ke = k.unit)
     and (case when l.sumber = 'klinik' then not exists (select 1 from public.clinic_refund_items ri where ri.invoice_item_id = k.baris::uuid)
               else not exists (select 1 from public.sales_return_items r join public.sales_returns sr on sr.id = r.return_id where r.source_line_id = k.baris::uuid and sr.voided_at is null) end)
$fn$;

-- 2. Kartu semua pemilik dalam satu lintasan: urutan, aturan kedaluwarsa, tebus (dengan/tanpa voucher) SAMA dengan clinic_private.lg_kolam; keluaran sama dengan lg_kartu (stempel, bebas, mulai, tebus_total)
-- ditambah 'terakhir' (tanggal event terakhir) supaya pemilik yang kartunya sudah kedaluwarsa tetap tercatat 'pernah grooming'. Baris hanya untuk pemilik yang punya event.
create function clinic_private.lg_segmen_kartu(p_on date)
returns table(customer_id uuid, stempel integer, bebas integer, mulai date, tebus_total integer, terakhir date)
language plpgsql stable security definer set search_path = '' as $fn$
declare st public.loyalti_grooming_setting; e record; cur uuid; ids uuid[] := '{}'; tgl date[] := '{}'; k integer; v_teb integer := 0; v_ter date; v_ada boolean := false;
begin
  select * into st from public.loyalti_grooming_setting where id = 1;
  if not found then return; end if;
  for e in
    select x.customer_id as cid, x.id as eid, x.jenis, x.voucher_id, x.tanggal
      from (select ev.customer_id, ev.id, ev.jenis, ev.voucher_id, ev.tanggal, ev.waktu, ev.created_at, 0::bigint as urut
              from public.loyalti_grooming_event ev
             where ev.jenis in ('stempel', 'tebus') and (ev.sumber = 'impor' or ev.tanggal >= st.tanggal_mulai) and clinic_private.lg_sah(ev)
            union all
            select v.customer_id, null::uuid, 'stempel'::text, null::uuid, v.tanggal, v.waktu, 'infinity'::timestamptz,
                   row_number() over (order by v.waktu, v.dokumen_id, v.baris_id, v.unit_ke)
              from clinic_private.lg_segmen_virtual() v) x
     order by x.customer_id, x.waktu, (x.jenis <> 'stempel'), x.created_at, x.id, x.urut
  loop
    if cur is distinct from e.cid then
      if cur is not null and v_ada then
        if cardinality(tgl) > 0 and p_on > tgl[1] + st.kedaluwarsa_hari then ids := '{}'; tgl := '{}'; end if;
        customer_id := cur; stempel := cardinality(tgl);
        bebas := (select count(*)::integer from unnest(ids) as a(i) where a.i is null or not exists (select 1 from public.loyalti_grooming_voucher_stempel s where s.event_id = a.i and s.aktif));
        mulai := (select min(d) from unnest(tgl) as d); tebus_total := v_teb; terakhir := v_ter; return next;
      end if;
      cur := e.cid; ids := '{}'; tgl := '{}'; v_teb := 0; v_ter := null; v_ada := true;
    end if;
    v_ter := greatest(v_ter, e.tanggal);
    if cardinality(tgl) > 0 and e.tanggal > tgl[1] + st.kedaluwarsa_hari then ids := '{}'; tgl := '{}'; end if;
    if e.jenis = 'stempel' then
      ids := array_append(ids, e.eid); tgl := array_append(tgl, e.tanggal);
    else
      v_teb := v_teb + 1;
      if e.voucher_id is not null then
        select coalesce(array_agg(a.i order by a.o), '{}'::uuid[]), coalesce(array_agg(a.d order by a.o), '{}'::date[]) into ids, tgl
          from unnest(ids, tgl) with ordinality as a(i, d, o)
         where not exists (select 1 from public.loyalti_grooming_voucher_stempel s where s.voucher_id = e.voucher_id and s.event_id = a.i);
      else
        k := st.ambang - 1;
        if cardinality(ids) <= k then ids := '{}'; tgl := '{}'; else ids := ids[k + 1:cardinality(ids)]; tgl := tgl[k + 1:cardinality(tgl)]; end if;
      end if;
    end if;
  end loop;
  if cur is not null and v_ada then
    if cardinality(tgl) > 0 and p_on > tgl[1] + st.kedaluwarsa_hari then ids := '{}'; tgl := '{}'; end if;
    customer_id := cur; stempel := cardinality(tgl);
    bebas := (select count(*)::integer from unnest(ids) as a(i) where a.i is null or not exists (select 1 from public.loyalti_grooming_voucher_stempel s where s.event_id = a.i and s.aktif));
    mulai := (select min(d) from unnest(tgl) as d); tebus_total := v_teb; terakhir := v_ter; return next;
  end if;
end $fn$;

-- 3. Jawaban untuk layar dan unduhan.
create function public.loyalti_grooming_segmen(p_segmen text default 'semua', p_cabang uuid default null, p_unit text default null, p_anjing boolean default null, p_cari text default null,
                                               p_urut text default 'stempel', p_halaman integer default 1, p_per integer default 50, p_ekspor boolean default false)
returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v_role text; v_penuh boolean; v_hari date; v_cari text; v_lim integer; v_off integer; v_hasil jsonb;
begin
  perform admin_online_private.deny_admin_online();
  v_role := clinic_private.lg_peran();
  if auth.uid() is null or v_role is null or v_role not in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE') then
    raise exception 'LG_AKSES: segmen grooming hanya untuk Owner, Admin, Admin Umum, Finance' using errcode = '42501';
  end if;
  if not clinic_private.lg_semua_cabang() then
    raise exception 'LG_AKSES: segmen grooming lintas cabang hanya untuk akun yang boleh melihat semua cabang' using errcode = '42501';
  end if;
  if coalesce(p_ekspor, false) and v_role not in ('OWNER', 'ADMIN', 'ADMIN_UMUM') then
    raise exception 'LG_AKSES_UNDUH: unduhan segmen grooming hanya untuk Owner, Admin, Admin Umum' using errcode = '42501';
  end if;
  if p_segmen is null or p_segmen not in ('semua', 'belum_pernah', 'tinggal_1', 'tinggal_2', 'tinggal_3', 'berhak', 'hampir_kedaluwarsa') then
    raise exception 'LG_SEGMEN_PARAM: segmen tidak dikenal' using errcode = 'P0001'; end if;
  if p_unit is not null and p_unit not in ('petshop', 'klinik', 'keduanya') then raise exception 'LG_SEGMEN_PARAM: unit harus petshop, klinik, atau keduanya' using errcode = 'P0001'; end if;
  if p_urut is null or p_urut not in ('stempel', 'nama', 'terakhir', 'belanja', 'nota_petshop', 'kedaluwarsa') then raise exception 'LG_SEGMEN_PARAM: urutan tidak dikenal' using errcode = 'P0001'; end if;
  if p_cabang is not null and not exists (select 1 from public.branches b where b.id = p_cabang) then raise exception 'LG_SEGMEN_PARAM: cabang tidak ditemukan' using errcode = 'P0001'; end if;
  if p_halaman is null or p_halaman < 1 or p_halaman > 100000 or p_per is null or p_per < 1 or p_per > 200 then raise exception 'LG_SEGMEN_PARAM: halaman/jumlah per halaman tidak valid (maks 200)' using errcode = 'P0001'; end if;
  v_cari := nullif(btrim(coalesce(p_cari, '')), '');
  if v_cari is not null then
    if char_length(v_cari) < 2 or char_length(v_cari) > 60 then raise exception 'LG_SEGMEN_PARAM: pencarian nama 2 sampai 60 huruf' using errcode = 'P0001'; end if;
    v_cari := '%' || replace(replace(replace(lower(v_cari), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  v_penuh := v_role in ('OWNER', 'ADMIN', 'ADMIN_UMUM');
  v_hari := clinic_private.lg_hari_ini();
  v_lim := case when coalesce(p_ekspor, false) then 20000 else p_per end;
  v_off := case when coalesce(p_ekspor, false) then 0 else (p_halaman - 1) * p_per end;

  with st as (select * from public.loyalti_grooming_setting where id = 1),
  kartu as (select * from clinic_private.lg_segmen_kartu(v_hari)),
  gi as (select it.id from public.items it cross join st where it.id = any (st.item_hitung) or (it.item_type = 'Jasa' and it.name ~* '(groom|cukur)' and it.name !~* '(registrasi|konsultasi)')),
  doc as (
    select s.customer_id, 'petshop'::text as kind, s.branch_id, s.payments_finalized_at as ts, s.total,
           exists (select 1 from public.sale_items si join gi on gi.id = si.item_id where si.sale_id = s.id) as groom
      from public.sales s where s.customer_id is not null and s.voided_at is null and s.payments_finalized_at is not null
    union all
    select v.customer_id, 'klinik'::text, v.branch_id, coalesce(i.paid_at, i.created_at), i.total,
           exists (select 1 from public.invoice_items ii join gi on gi.id = ii.item_id where ii.invoice_id = i.id)
      from public.invoices i join public.visits v on v.id = i.visit_id where v.customer_id is not null and i.voided_at is null and i.paid_status = 'Lunas'),
  dagg as (
    select d.customer_id, count(*) filter (where d.kind = 'petshop') as n_ps, count(*) filter (where d.kind = 'klinik') as n_kl,
           coalesce(sum(d.total) filter (where d.kind = 'petshop' and (d.ts at time zone 'Asia/Jakarta')::date > v_hari - 90), 0) as b_ps,
           coalesce(sum(d.total) filter (where d.kind = 'klinik' and (d.ts at time zone 'Asia/Jakarta')::date > v_hari - 90), 0) as b_kl,
           max((d.ts at time zone 'Asia/Jakarta')::date) filter (where d.groom) as g_terakhir, bool_or(d.groom) as g_ada
      from doc d group by d.customer_id),
  dlast as (select distinct on (d.customer_id) d.customer_id, d.branch_id from doc d order by d.customer_id, d.ts desc, d.kind),
  pt as (select p.customer_id, count(*) filter (where lower(btrim(p.species)) ~ '^(anjing|dog)') as anjing, count(*) filter (where lower(btrim(p.species)) ~ '^(kucing|cat|kuicng|kuxing)') as kucing
           from public.pets p group by p.customer_id),
  vo as (select distinct lv.customer_id from public.loyalti_grooming_voucher lv
          where lv.status = 'aktif' and lv.berlaku_sampai >= v_hari
            and not exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t))),
  base as (
    select c.id, c.name, c.phone, coalesce(k.stempel, 0) as stempel, coalesce(k.bebas, 0) as bebas, k.mulai,
           case when coalesce(k.stempel, 0) > 0 then k.mulai + st.kedaluwarsa_hari end as berakhir,
           greatest(st.ambang - 1 - coalesce(k.bebas, 0), 0) as menuju,
           (coalesce(k.bebas, 0) >= st.ambang - 1 or vo.customer_id is not null) as berhak,
           (k.customer_id is not null or coalesce(da.g_ada, false)) as pernah,
           greatest(da.g_terakhir, k.terakhir) as terakhir,
           coalesce(da.n_ps, 0) as n_ps, coalesce(da.n_kl, 0) as n_kl, coalesce(da.b_ps, 0) as b_ps, coalesce(da.b_kl, 0) as b_kl,
           case when coalesce(da.n_ps, 0) > 0 and coalesce(da.n_kl, 0) > 0 then 'keduanya' when coalesce(da.n_ps, 0) > 0 then 'petshop' when coalesce(da.n_kl, 0) > 0 then 'klinik' else 'tidak_ada' end as unit,
           (coalesce(da.n_ps, 0) + coalesce(da.n_kl, 0) > 0) as aktif,
           dl.branch_id as cabang_id, br.name as cabang, br.code as cabang_kode, coalesce(pt.anjing, 0) as anjing, coalesce(pt.kucing, 0) as kucing,
           (coalesce(k.stempel, 0) > 0 and k.mulai + st.kedaluwarsa_hari <= v_hari + 30) as hampir_kedaluwarsa
      from public.customers c cross join st
      left join kartu k on k.customer_id = c.id left join dagg da on da.customer_id = c.id left join dlast dl on dl.customer_id = c.id
      left join public.branches br on br.id = dl.branch_id left join pt on pt.customer_id = c.id left join vo on vo.customer_id = c.id
     where c.hidden_at is null and c.id <> clinic_private.lg_tamp()),
  fb as (
    select b.*, count(*) over () as tot,
           row_number() over (order by (case when p_urut = 'stempel' then b.stempel end) desc nulls last, (case when p_urut = 'nama' then lower(b.name) end) asc,
                                       (case when p_urut = 'terakhir' then b.terakhir end) desc nulls last, (case when p_urut = 'belanja' then b.b_ps + b.b_kl end) desc nulls last,
                                       (case when p_urut = 'nota_petshop' then b.n_ps end) desc nulls last, (case when p_urut = 'kedaluwarsa' then b.berakhir end) asc nulls last,
                                       lower(b.name), b.id) as rn
      from base b
     where (case p_segmen when 'semua' then true
                          when 'belum_pernah' then b.aktif and not b.pernah
                          when 'tinggal_1' then b.stempel > 0 and not b.berhak and b.menuju = 1
                          when 'tinggal_2' then b.stempel > 0 and not b.berhak and b.menuju = 2
                          when 'tinggal_3' then b.stempel > 0 and not b.berhak and b.menuju = 3
                          when 'berhak' then b.berhak
                          else b.hampir_kedaluwarsa end)
       and (p_cabang is null or b.cabang_id = p_cabang) and (p_unit is null or b.unit = p_unit) and (p_anjing is null or (b.anjing > 0) = p_anjing)
       and (v_cari is null or lower(b.name) like v_cari escape '\'))
  select jsonb_build_object(
    'hari', v_hari, 'ambang', (select ambang from st), 'kedaluwarsa_hari', (select kedaluwarsa_hari from st), 'program_aktif', clinic_private.lg_aktif(), 'peran', v_role, 'nomor_penuh', v_penuh,
    'ringkasan', (select jsonb_build_object(
        'pelanggan_semua', count(*), 'pelanggan_aktif', count(*) filter (where b.aktif),
        'belum_pernah_aktif', count(*) filter (where b.aktif and not b.pernah), 'belum_pernah_semua', count(*) filter (where not b.pernah),
        'pct_belum_aktif', coalesce(round(100.0 * count(*) filter (where b.aktif and not b.pernah) / nullif(count(*) filter (where b.aktif), 0), 1), 0),
        'pct_belum_semua', coalesce(round(100.0 * count(*) filter (where not b.pernah) / nullif(count(*), 0), 1), 0),
        'unit', jsonb_build_object(
          'petshop', jsonb_build_object('aktif', count(*) filter (where b.unit = 'petshop'), 'belum_pernah', count(*) filter (where b.unit = 'petshop' and not b.pernah),
                       'pct', coalesce(round(100.0 * count(*) filter (where b.unit = 'petshop' and not b.pernah) / nullif(count(*) filter (where b.unit = 'petshop'), 0), 1), 0)),
          'klinik', jsonb_build_object('aktif', count(*) filter (where b.unit = 'klinik'), 'belum_pernah', count(*) filter (where b.unit = 'klinik' and not b.pernah),
                       'pct', coalesce(round(100.0 * count(*) filter (where b.unit = 'klinik' and not b.pernah) / nullif(count(*) filter (where b.unit = 'klinik'), 0), 1), 0)),
          'keduanya', jsonb_build_object('aktif', count(*) filter (where b.unit = 'keduanya'), 'belum_pernah', count(*) filter (where b.unit = 'keduanya' and not b.pernah),
                       'pct', coalesce(round(100.0 * count(*) filter (where b.unit = 'keduanya' and not b.pernah) / nullif(count(*) filter (where b.unit = 'keduanya'), 0), 1), 0))),
        'stempel', jsonb_build_object('s1', count(*) filter (where b.stempel = 1), 's2', count(*) filter (where b.stempel = 2), 's3', count(*) filter (where b.stempel = 3), 's4', count(*) filter (where b.stempel = 4),
                       's5_atau_lebih', count(*) filter (where b.stempel >= 5)),
        'tinggal_1', count(*) filter (where b.stempel > 0 and not b.berhak and b.menuju = 1), 'tinggal_2', count(*) filter (where b.stempel > 0 and not b.berhak and b.menuju = 2),
        'tinggal_3', count(*) filter (where b.stempel > 0 and not b.berhak and b.menuju = 3), 'berhak', count(*) filter (where b.berhak),
        'hampir_kedaluwarsa', count(*) filter (where b.hampir_kedaluwarsa),
        'aktif_punya_anjing', count(*) filter (where b.aktif and b.anjing > 0), 'belum_pernah_punya_anjing', count(*) filter (where b.aktif and not b.pernah and b.anjing > 0),
        'belum_pernah_belanja_3x', count(*) filter (where b.aktif and not b.pernah and b.n_ps >= 3)) from base b),
    'per_cabang', (select coalesce(jsonb_agg(x order by x.pelanggan_aktif desc, x.cabang), '[]'::jsonb) from (
        select b.cabang_id, b.cabang, b.cabang_kode, count(*) as pelanggan_aktif, count(*) filter (where not b.pernah) as belum_pernah,
               coalesce(round(100.0 * count(*) filter (where not b.pernah) / nullif(count(*), 0), 1), 0) as pct_belum, count(*) filter (where b.berhak) as berhak,
               count(*) filter (where b.stempel > 0 and not b.berhak and b.menuju between 1 and 3) as tinggal_1_sampai_3
          from base b where b.aktif and b.cabang_id is not null group by b.cabang_id, b.cabang, b.cabang_kode) x),
    'total', coalesce((select max(f.tot) from fb f), 0), 'halaman', p_halaman, 'per', case when coalesce(p_ekspor, false) then 20000 else p_per end,
    'baris', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', f.id, 'nama', f.name, 'hp', case when v_penuh then f.phone else '••••' || right(regexp_replace(coalesce(f.phone, ''), '\D', '', 'g'), 4) end,
        'stempel', f.stempel, 'sisa', case when f.berhak then 0 else f.menuju end, 'berhak', f.berhak, 'kartu_mulai', f.mulai, 'kartu_berakhir', f.berakhir, 'hampir_kedaluwarsa', f.hampir_kedaluwarsa,
        'terakhir_grooming', f.terakhir, 'cabang_id', f.cabang_id, 'cabang', f.cabang, 'unit', f.unit, 'pernah', f.pernah, 'aktif', f.aktif,
        'nota_petshop', f.n_ps, 'nota_klinik', f.n_kl, 'belanja_petshop_90', f.b_ps, 'belanja_klinik_90', f.b_kl, 'anjing', f.anjing, 'kucing', f.kucing) order by f.rn), '[]'::jsonb)
        from fb f where f.rn > v_off and f.rn <= v_off + v_lim))
  into v_hasil;
  return v_hasil;
end $fn$;

revoke all on function clinic_private.lg_segmen_virtual(), clinic_private.lg_segmen_kartu(date) from public, anon, authenticated, service_role;
revoke all on function public.loyalti_grooming_segmen(text, uuid, text, boolean, text, text, integer, integer, boolean) from public, anon, service_role;
grant execute on function public.loyalti_grooming_segmen(text, uuid, text, boolean, text, text, integer, integer, boolean) to authenticated;

do $check$
declare f text;
begin
  foreach f in array array['clinic_private.lg_segmen_virtual()', 'clinic_private.lg_segmen_kartu(date)'] loop
    if has_function_privilege('authenticated', f::regprocedure, 'execute') or has_function_privilege('anon', f::regprocedure, 'execute') or has_function_privilege('service_role', f::regprocedure, 'execute') then
      raise exception 'LG_SEGMEN_CHECK: fungsi internal % dapat dipanggil klien', f; end if;
  end loop;
  f := 'public.loyalti_grooming_segmen(text,uuid,text,boolean,text,text,integer,integer,boolean)';
  if has_function_privilege('anon', f::regprocedure, 'execute') or has_function_privilege('service_role', f::regprocedure, 'execute') or not has_function_privilege('authenticated', f::regprocedure, 'execute') then
    raise exception 'LG_SEGMEN_CHECK: hak fungsi publik salah'; end if;
  if (select count(*) from pg_proc p where p.oid in (f::regprocedure, 'clinic_private.lg_segmen_virtual()'::regprocedure, 'clinic_private.lg_segmen_kartu(date)'::regprocedure)
        and p.prosecdef and array_to_string(p.proconfig, ',') like '%search_path=""%') <> 3 then raise exception 'LG_SEGMEN_CHECK: harus SECURITY DEFINER dengan search_path kosong'; end if;
  if (select count(*) from pg_proc p where p.oid in (f::regprocedure, 'clinic_private.lg_segmen_virtual()'::regprocedure) and p.provolatile = 's') <> 2 or (select provolatile from pg_proc where oid = 'clinic_private.lg_segmen_kartu(date)'::regprocedure) <> 's' then
    raise exception 'LG_SEGMEN_CHECK: ketiga fungsi harus STABLE (hanya baca)'; end if;
  if position('deny_admin_online' in pg_get_functiondef(f::regprocedure)) = 0 or position('lg_semua_cabang' in pg_get_functiondef(f::regprocedure)) = 0 or position('LG_AKSES_UNDUH' in pg_get_functiondef(f::regprocedure)) = 0 then
    raise exception 'LG_SEGMEN_CHECK: penjaga Admin Online / semua cabang / unduhan tidak lengkap'; end if;
  if pg_get_functiondef('clinic_private.lg_segmen_kartu(date)'::regprocedure) ~* '\m(insert|update|delete)\s+(into|from)?\s*(public|clinic_private)\.' or pg_get_functiondef(f::regprocedure) ~* '\m(insert\s+into|update\s+public|delete\s+from|lg_sinkron|lg_proses_dok|lg_kartu)\M' then
    raise exception 'LG_SEGMEN_CHECK: fungsi segmen tidak boleh menulis atau memanggil jalur tulis/flag'; end if;
end $check$;

select admin_online_private.guard_all();
select admin_online_private.fence_all();
