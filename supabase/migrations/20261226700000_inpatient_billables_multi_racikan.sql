-- OBAT KHUSUS rawat inap: boleh BEBERAPA racikan dalam satu simpan (permintaan Andri, 19 Des 2026).
--
-- Batas "satu racikan per penyimpanan" di clinic_add_inpatient_billables (COMPOUND_BATCH_UNSUPPORTED)
-- hanya pagar teknis sementara: urutan kunci stok untuk beberapa racikan belum dibuktikan. BUKAN aturan
-- bisnis (jalur catatan harian & rekam awal sudah menerima sampai 50 racikan).
--
-- Perbaikan:
--  1. Fungsi pembantu clinic_private.lock_compound_ingredients_ordered: SEBELUM racikan pertama
--     diterbitkan, kunci gudang VET cabang (sama persis dengan yang dipakai fungsi penerbit) lalu SEMUA
--     baris stok bahan dari SEMUA racikan dalam satu simpan, berurutan item_id naik. Dua simpanan
--     yang urutan racikannya terbalik dan berbagi bahan lalu mengambil kunci dalam urutan yang sama,
--     jadi tidak bisa saling menunggu melingkar (deadlock) pada kunci stok; juga selaras dengan
--     jalur lain yang mengunci baris stok berurutan naik.
--  2. clinic_add_inpatient_billables: pagar >1 racikan dibuang (batas 50 tetap), pemanggilan pembantu
--     dipasang tepat sebelum penerbitan (sesudah balasan ulang tersimpan, jadi ulangan idempoten tidak
--     mengunci stok). Semua pagar lain (akses, cabang, idempotensi, hash, koordinator) TIDAK diubah:
--     fungsi diambil dari definisi hidup dengan penggantian berjangkar-sekali, jadi tambalan
--     migrasi-migrasi sesudah 20261104120000 (asal paket, dst.) ikut terbawa. Hak akses tidak berubah.
create function clinic_private.lock_compound_ingredients_ordered(p_branch_id uuid, p_compounds jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare v_items uuid[]; v_wh uuid; v_row record;
begin
 if jsonb_typeof(p_compounds) is distinct from 'array' or jsonb_array_length(p_compounds)=0 then return; end if;
 begin
  -- Semua item_id bahan: resep kustom (recipe.ingredients) dan resep resmi (versi katalog).
  select array_agg(distinct t.item_id order by t.item_id) into v_items from (
    select nullif(ing.value->>'item_id','')::uuid as item_id
      from jsonb_array_elements(p_compounds) c
      cross join lateral jsonb_array_elements(case when jsonb_typeof(c.value->'recipe'->'ingredients')='array'
        then c.value->'recipe'->'ingredients' else '[]'::jsonb end) ing
    union
    select nullif(ing.value->>'item_id','')::uuid
      from jsonb_array_elements(p_compounds) c
      join public.compound_formula_versions fv
        on fv.id=case when c.value->>'official_version_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          then (c.value->>'official_version_id')::uuid end
      cross join lateral jsonb_array_elements(case when jsonb_typeof(fv.ingredients)='array'
        then fv.ingredients else '[]'::jsonb end) ing
  ) t where t.item_id is not null;
 exception when others then
  v_items := null; -- muatan rusak: fungsi penerbit yang menolak dengan pesannya sendiri
 end;
 if v_items is null or cardinality(v_items)=0 then return; end if;
 -- Gudang lebih dulu (sama dengan fungsi penerbit), lalu baris stok berurutan item_id naik.
 select w.id into v_wh from public.warehouses w
  where w.branch_id=p_branch_id and w.type='VET' and w.is_active
  order by w.created_at,w.id limit 1 for update;
 if not found then return; end if;
 for v_row in select s.item_id from public.stock s
   where s.warehouse_id=v_wh and s.item_id=any(v_items) order by s.item_id for update loop
  null;
 end loop;
end $$;
revoke all on function clinic_private.lock_compound_ingredients_ordered(uuid,jsonb) from public,anon,authenticated,service_role;

do $patch$
declare
 sig constant text:='public.clinic_add_inpatient_billables(uuid,jsonb,jsonb,text,text)';
 d text; guard text; anchor text; acl_before aclitem[]; acl_after aclitem[]; n int;
begin
 select proacl into acl_before from pg_proc where oid=sig::regprocedure;
 d:=pg_get_functiondef(sig::regprocedure);
 guard:=' -- Usable checkpoint: issue one recipe per submission. The original per-recipe
 -- locks persist to COMMIT; opposite multi-recipe batches across patients need
 -- a separately verified global ingredient lock order, not an invented stock core.
 if jsonb_array_length(p_compounds)>1 then
   raise exception ''COMPOUND_BATCH_UNSUPPORTED: simpan satu racikan per penambahan; obat dan BMHP boleh beberapa baris'' using errcode=''P0001'';
 end if;
';
 n:=(length(d)-length(replace(d,guard,'')))/length(guard);
 if n<>1 then raise exception 'Multi-racikan: pagar COMPOUND_BATCH_UNSUPPORTED tidak ditemukan tepat sekali (%): definisi berubah', n; end if;
 d:=replace(d,guard,' -- Beberapa racikan boleh dalam satu simpan (maks 50, dicek di atas); kunci stok bahan semua racikan
 -- diambil berurutan sebelum penerbitan (clinic_private.lock_compound_ingredients_ordered).
');
 anchor:=' select coalesce(array_agg(id),''{}''::uuid[]) into v_before from public.prescription_items where medical_record_id=v_mr;';
 n:=(length(d)-length(replace(d,anchor,'')))/length(anchor);
 if n<>1 then raise exception 'Multi-racikan: jangkar v_before tidak ditemukan tepat sekali (%)', n; end if;
 d:=replace(d,anchor,' -- Urutan kunci global: gudang, lalu semua baris stok bahan berurutan item_id naik.
 perform clinic_private.lock_compound_ingredients_ordered(v_visit.branch_id,p_compounds);
'||anchor);
 execute d;
 select proacl into acl_after from pg_proc where oid=sig::regprocedure;
 if acl_after is distinct from acl_before then raise exception 'Multi-racikan: hak akses fungsi berubah'; end if;
 if position('COMPOUND_BATCH_UNSUPPORTED' in pg_get_functiondef(sig::regprocedure))>0
   or position('jsonb_array_length(p_compounds)>50' in pg_get_functiondef(sig::regprocedure))=0
   or position('lock_compound_ingredients_ordered' in pg_get_functiondef(sig::regprocedure))=0 then
  raise exception 'Multi-racikan: pemeriksaan pasca-pasang gagal';
 end if;
end $patch$;
