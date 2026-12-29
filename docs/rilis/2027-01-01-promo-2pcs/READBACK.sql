-- Hanya membaca. semua_lulus harus true setelah APPLY.sql.
with baru as (
 select p.*, (select array_agg(i.code::text order by i.code::text) from public.promo_items t join public.items i on i.id = t.item_id where t.promo_id = p.id) kode
 from public.promos p where p.id in ('b0270101-0000-4000-8000-000000000001', 'b0270101-0000-4000-8000-000000000002')
), cek as (
 select
  (select count(*) = 2 and bool_and(is_active and auto_apply and kelipatan and min_qty = 2 and max_qty is null and branch_ids is null and valid_from = '2027-01-01'
    and valid_until >= '2027-01-01' and rule->'quantity_pool' = '{"version":1,"unit":"PCS","normal_price":20000,"tiers":[{"qty":2,"total":38000}]}'::jsonb) from baru) as promo_2027_benar,
  (select count(*) = 2 from baru where (rule->>'quantity_pool_scope', kode) in
    (('bolt_800gr', array['DRC8993374326970','DRC8993374326987','DRC8993374326994']), ('cat_choize_adult', array['DRC8994125000064','DRC8994125000118']))) as barang_benar,
  (select count(*) = 2 from public.promos where id in ('2138fdb6-c5db-406f-a447-77dc266ffc9e', '8ad9a2de-9c85-4c93-82cc-eb1f5cf187f1')
    and valid_until = '2026-12-31' and jsonb_array_length(rule->'quantity_pool'->'tiers') = 2) as promo_2026_tidak_berubah
)
select *, promo_2027_benar and barang_benar and promo_2026_tidak_berubah as semua_lulus, (select max(valid_until) from baru) as berlaku_sampai from cek;
