-- Promo gratis (100%) pada paket (Grup) di klinik — permintaan Andri, 29 Nov 2026 ("Syringe tetap gratis lah").
--
-- Kasus nyata (Hpy Pets Clinic Pejuang, promo GO PELAJAR PEJUANG, persen 100): paket "Promo Vaccine Rabies 10ds DF" Rp105.000 = Vaccine Rabies 10Ds DF
-- Rp104.305 + Syringe Onemed 3 ML Rp695. Aplikasi sekarang menggratiskan SELURUH isi paket (lib/promo-paket-gratis.ts); kasir mengirim 105.000 sebagai diskon
-- dengan promo_discount per baris = nilai barisnya. Dua penjaga di database menolak itu, dan keduanya diubah SEMPIT di sini:
--
--  1. clinic_private.assert_invoice_price_floor (P03) menolak obat/paket berisi obat yang neto-nya nol atau di bawah HPP. Sekarang TIDAK ditolak hanya bila
--     (a) nilai baris (atau seluruh isi paket, yang hanya berisi barang) ditanggung penuh oleh invoice_items.promo_discount, DAN
--     (b) barangnya (salah satu isi paket) memang punya promo gratis aktif di master (clinic_private.promo_gratis_item: persen >= 100, mode per satuan, bukan syarat-hasil,
--         cabang dan tanggal invoice berlaku). Selain itu SEMUA aturan lama sama persis: penjualan biasa, promo parsial, jasa, racikan, HPP kosong (COST_MISSING),
--         paket berisi jasa. Batas P03 tidak dilonggarkan untuk penjualan biasa; stok dan HPP tetap keluar untuk semua isi dan jurnal tidak berubah
--         (diskon dibukukan Dr 520002 sebesar invoices.discount, pendapatan Cr 510002 sebesar subtotal, HPP Dr 600001 / Cr 170001).
--  2. clinic_private.discount_explained_cap (batas diskon yang bisa dibenarkan master untuk peran tanpa izin diskon manual): paket yang hanya berisi barang dan punya
--     satu isi dengan promo gratis aktif dibenarkan sebesar nilai seluruh isinya (dulu hanya isi yang tersebut di promo: syringe Rp695 dianggap diskon manual).
--     clinic_private.assert_manual_discount meneruskan package_item_id dan kind baris ke penjaga itu (kunci baru opsional di jsonb; pemanggil petshop tidak mengirimnya).
--
-- Dipasang dengan jangkar eksak dan gagal tertutup bila definisi sudah berubah dari teks yang ditinjau. Signature, SECURITY DEFINER, search_path, pemilik dan ACL tidak berubah.

set local lock_timeout = '5s';

create function clinic_private.promo_gratis_item(p_branch uuid, p_item uuid, p_on date) returns boolean
language sql stable security definer set search_path = '' as $$
  -- PROMO_PAKET_GRATIS: ada promo gratis aktif di master untuk barang ini (persen >= 100, per satuan, bukan syarat-hasil) pada cabang dan tanggal itu.
  select exists (
    select 1 from public.promos p join public.promo_items pi on pi.promo_id = p.id
    where pi.item_id = p_item and p.is_active
      and p.discount_type = 'percent' and coalesce(p.discount_value, 0) >= 100
      and coalesce(p.rule ->> 'discount_mode', 'per_unit') = 'per_unit'
      and (p.valid_from is null or p.valid_from <= p_on) and (p.valid_until is null or p.valid_until >= p_on)
      and (p.branch_ids is null or cardinality(p.branch_ids) = 0 or p_branch = any (p.branch_ids))
  );
$$;
revoke all on function clinic_private.promo_gratis_item(uuid, uuid, date) from public, anon, authenticated, service_role;
comment on function clinic_private.promo_gratis_item(uuid, uuid, date) is
  'PROMO_PAKET_GRATIS: true bila barang punya promo gratis (persen >= 100) aktif di master untuk cabang/tanggal. Satu-satunya definisi "promo gratis" di database.';

create temp table pg_patch(n serial primary key, sig text not null, old_text text not null, new_text text not null) on commit drop;
insert into pg_patch(sig, old_text, new_text) values
    -- ---------------------------------------------------------------- assert_invoice_price_floor
    ('clinic_private.assert_invoice_price_floor(uuid,numeric,numeric)',
     $old$  v_promo_total numeric := 0;
  v_use_promo boolean := false;
begin$old$,
     $new$  v_promo_total numeric := 0;
  v_use_promo boolean := false;
  v_gdate date;
  v_gbranch uuid;
begin$new$),
    ('clinic_private.assert_invoice_price_floor(uuid,numeric,numeric)',
     $old$  select i.visit_id, coalesce(i.stage_billing, false) into v_visit, v_stage
  from public.invoices i where i.id = p_invoice_id;$old$,
     $new$  select i.visit_id, coalesce(i.stage_billing, false) into v_visit, v_stage
  from public.invoices i where i.id = p_invoice_id;
  -- PROMO_PAKET_GRATIS: cabang dan tanggal invoice untuk menilai promo gratis di master.
  select (i.created_at at time zone 'Asia/Jakarta')::date, vs.branch_id into v_gdate, v_gbranch
  from public.invoices i left join public.visits vs on vs.id = i.visit_id where i.id = p_invoice_id;$new$),
    ('clinic_private.assert_invoice_price_floor(uuid,numeric,numeric)',
     $old$        round(ii.qty * ii.harga * (1 - coalesce(ii.diskon_persen, 0) / 100), 2)) else 0 end as promo
    from public.invoice_items ii
    where ii.invoice_id = p_invoice_id and ii.package_item_id is null and ii.jenis = 'obat'$old$,
     $new$        round(ii.qty * ii.harga * (1 - coalesce(ii.diskon_persen, 0) / 100), 2)) else 0 end as promo,
      -- PROMO_PAKET_GRATIS: nilai baris ditanggung penuh oleh promo baris DAN barangnya punya promo gratis aktif di master.
      (v_use_promo and ii.item_id is not null and ii.compound_recipe_id is null
        and round(ii.qty * ii.harga * (1 - coalesce(ii.diskon_persen, 0) / 100), 2) > 0
        and coalesce(ii.promo_discount, 0) >= round(ii.qty * ii.harga * (1 - coalesce(ii.diskon_persen, 0) / 100), 2)
        and clinic_private.promo_gratis_item(v_gbranch, ii.item_id, v_gdate)) as gratis
    from public.invoice_items ii
    where ii.invoice_id = p_invoice_id and ii.package_item_id is null and ii.jenis = 'obat'$new$),
    ('clinic_private.assert_invoice_price_floor(uuid,numeric,numeric)',
     $old$    v_kind := case when v_net <= 0 then 'ZERO' when v_line.hpp is null then 'COST' when v_net < v_line.hpp then 'BELOW' end;$old$,
     $new$    -- PROMO_PAKET_GRATIS: baris yang digratiskan penuh oleh promo gratis tidak ditolak karena neto nol / di bawah HPP; HPP kosong tetap COST_MISSING.
    v_kind := case when v_net <= 0 and not v_line.gratis then 'ZERO' when v_line.hpp is null then 'COST' when v_net < v_line.hpp and not v_line.gratis then 'BELOW' end;$new$),
    ('clinic_private.assert_invoice_price_floor(uuid,numeric,numeric)',
     $old$        round(ii.qty * ii.harga * (1 - coalesce(ii.diskon_persen, 0) / 100), 2)) else 0 end) as promo
    from public.invoice_items ii
    left join public.items i on i.id = ii.package_item_id$old$,
     $new$        round(ii.qty * ii.harga * (1 - coalesce(ii.diskon_persen, 0) / 100), 2)) else 0 end) as promo,
      -- PROMO_PAKET_GRATIS: paket yang hanya berisi barang, seluruh isinya ditanggung penuh oleh promo baris, dan salah satu isinya punya promo gratis aktif di master.
      (v_use_promo and bool_and(ii.jenis = 'obat')
        and sum(round(ii.qty * ii.harga * (1 - coalesce(ii.diskon_persen, 0) / 100), 2)) > 0
        and bool_and(coalesce(ii.promo_discount, 0) >= round(ii.qty * ii.harga * (1 - coalesce(ii.diskon_persen, 0) / 100), 2))
        and bool_or(ii.item_id is not null and clinic_private.promo_gratis_item(v_gbranch, ii.item_id, v_gdate))) as gratis
    from public.invoice_items ii
    left join public.items i on i.id = ii.package_item_id$new$),
    ('clinic_private.assert_invoice_price_floor(uuid,numeric,numeric)',
     $old$    v_kind := case when v_net <= 0 then 'ZERO' when v_net < v_line.hpp then 'BELOW' end;$old$,
     $new$    v_kind := case when v_net <= 0 and not v_line.gratis then 'ZERO' when v_net < v_line.hpp and not v_line.gratis then 'BELOW' end; -- PROMO_PAKET_GRATIS$new$),
    -- ---------------------------------------------------------------- discount_explained_cap
    ('clinic_private.discount_explained_cap(uuid,uuid,text,text,numeric,numeric,jsonb,text)',
     $old$ select coalesce(sum(case when x.claim is not null then x.claim else clinic_private.promo_line_cap(p_branch,x.item_id,x.qty,x.price,d) end),0) into v_promo
  from jsonb_to_recordset(coalesce(p_lines,'[]'::jsonb)) as x(item_id uuid,qty numeric,price numeric,claim numeric);$old$,
     $new$ -- PROMO_PAKET_GRATIS: paket yang hanya berisi barang dan punya satu isi dengan promo gratis aktif dibenarkan sebesar nilai seluruh isinya.
 select coalesce(sum(case when x.claim is not null then x.claim
     when pk.gratis then x.qty*x.price
     else clinic_private.promo_line_cap(p_branch,x.item_id,x.qty,x.price,d) end),0) into v_promo
  from jsonb_to_recordset(coalesce(p_lines,'[]'::jsonb)) as x(item_id uuid,qty numeric,price numeric,claim numeric,package_item_id uuid,kind text)
  left join (select y.package_item_id,
      (bool_and(coalesce(y.kind,'obat')='obat') and bool_or(y.item_id is not null and clinic_private.promo_gratis_item(p_branch,y.item_id,d))) as gratis
    from jsonb_to_recordset(coalesce(p_lines,'[]'::jsonb)) as y(item_id uuid,qty numeric,price numeric,claim numeric,package_item_id uuid,kind text)
    where y.package_item_id is not null group by y.package_item_id) pk on pk.package_item_id=x.package_item_id;$new$),
    -- ---------------------------------------------------------------- assert_manual_discount
    ('clinic_private.assert_manual_discount(uuid,uuid,jsonb,jsonb)',
     $old$jsonb_build_object('item_id',nullif(x.value->>'item_id',''),'qty',(x.value->>'qty')::numeric,'price',(x.value->>'price')::numeric,'claim',null)$old$,
     $new$jsonb_build_object('item_id',nullif(x.value->>'item_id',''),'qty',(x.value->>'qty')::numeric,'price',(x.value->>'price')::numeric,'claim',null,'package_item_id',nullif(x.value->>'package_item_id',''),'kind',x.value->>'kind') /* PROMO_PAKET_GRATIS */$new$)
  ;

do $paket_gratis$
declare
  p record;
  q record;
  definition text;
  pre text;
  n_found integer;
begin
  for p in select distinct sig from pg_patch order by sig loop
    definition := pg_get_functiondef(p.sig::regprocedure);
    if position('PROMO_PAKET_GRATIS' in definition) > 0 then
      raise exception 'PROMO_PAKET_GRATIS already applied to %; inspect before re-running', p.sig;
    end if;
    pre := (select format('%s|%s|%s|%s|%s', proowner, proacl, prosecdef, proconfig, prorettype)
      from pg_proc where oid = p.sig::regprocedure);
    for q in select * from pg_patch where sig = p.sig order by n loop
      n_found := (length(definition) - length(replace(definition, q.old_text, ''))) / length(q.old_text);
      if n_found <> 1 then
        raise exception 'PROMO_PAKET_GRATIS_DRIFT: % changed (anchor % found % times); review before release', p.sig, q.n, n_found;
      end if;
      definition := replace(definition, q.old_text, q.new_text);
    end loop;
    execute definition;
    if pre is distinct from (select format('%s|%s|%s|%s|%s', proowner, proacl, prosecdef, proconfig, prorettype)
      from pg_proc where oid = p.sig::regprocedure) then
      raise exception 'PROMO_PAKET_GRATIS: pemilik/ACL/definer/config % berubah setelah ditambal', p.sig;
    end if;
    if position('PROMO_PAKET_GRATIS' in pg_get_functiondef(p.sig::regprocedure)) = 0 then
      raise exception 'PROMO_PAKET_GRATIS: definisi % tidak sesuai setelah ditambal', p.sig;
    end if;
  end loop;
end $paket_gratis$;
