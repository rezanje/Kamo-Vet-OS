-- ROLLBACK migrasi 20261231800000_quantity_pool_dua_pcs. Mengembalikan aturan "hanya bentuk 6+2" dan "satu pool aktif per scope".
-- Menolak jalan selama masih ada promo bentuk 2 PCS yang AKTIF: matikan dulu (docs/rilis/2027-01-01-promo-2pcs/BATAL.sql).
-- Struk yang sudah terjual dengan bentuk 2 PCS tetap aman: retur membaca snapshot, bukan aturan promo.
begin;
set local lock_timeout = '5s';
do $rb$
declare
 lama constant text := '{"version":1,"unit":"PCS","normal_price":20000,"tiers":[{"qty":6,"total":110000},{"qty":2,"total":38000}]}';
 baru constant text := '{"version":1,"unit":"PCS","normal_price":20000,"tiers":[{"qty":2,"total":38000}]}';
 definisi text; jangkar text; pengganti text; p record;
begin
 if exists (select 1 from public.promos where is_active and rule->'quantity_pool' = baru::jsonb) then
  raise exception 'POOL2_ROLLBACK: masih ada promo 2 PCS yang aktif; matikan dulu';
 end if;
 select pg_get_constraintdef(oid) into definisi from pg_constraint
  where conrelid = 'public.promos'::regclass and conname = 'promos_discount_mode_valid';
 jangkar := format('((rule -> ''quantity_pool''::text) = ANY (ARRAY[%L::jsonb, %L::jsonb]))', lama::jsonb::text, baru::jsonb::text);
 pengganti := format('((rule -> ''quantity_pool''::text) = %L::jsonb)', lama::jsonb::text);
 if definisi is null or (length(definisi) - length(replace(definisi, jangkar, ''))) / length(jangkar) <> 1 then
  raise exception 'POOL2_ROLLBACK_DRIFT: promos_discount_mode_valid';
 end if;
 alter table public.promos drop constraint promos_discount_mode_valid;
 execute 'alter table public.promos add constraint promos_discount_mode_valid ' || replace(definisi, jangkar, pengganti);
 create unique index quantity_pool_active_scope_unique on public.promos((rule->>'quantity_pool_scope'))
  where is_active and rule->>'discount_mode'='quantity_pool';
 alter table public.promos drop constraint quantity_pool_active_scope_period;
 for p in select * from (values
  (1, 'public.quantity_pool_target_guard()',
   $a$where a.promo_id=p.id and other.is_active and other.rule->>'discount_mode'='quantity_pool') then$a$,
   $b$where a.promo_id=p.id and other.is_active and other.rule->>'discount_mode'='quantity_pool'
     and daterange(p.valid_from,p.valid_until,'[]') && daterange(other.valid_from,other.valid_until,'[]')) then -- POOL2_PERIODE$b$),
  (2, 'public.quantity_pool_finalize_guard()',
   format($a$if p.rule->'quantity_pool' is distinct from '%s'::jsonb then$a$, lama),
   format($b$if p.rule->'quantity_pool' is distinct from '%s'::jsonb
   and p.rule->'quantity_pool' is distinct from '%s'::jsonb then -- POOL2_BENTUK$b$, lama, baru)),
  (3, 'public.quantity_pool_finalize_guard()',
   $a$discount:=floor(q/6)*10000+floor(mod(q,6)/2)*2000;$a$,
   $b$discount:=case when jsonb_array_length(p.rule->'quantity_pool'->'tiers')=1 then floor(q/2)*2000 -- POOL2_HITUNG: hanya 2 PCS Rp38.000
   else floor(q/6)*10000+floor(mod(q,6)/2)*2000 end;$b$)
 ) x(urut, sig, teks_asal, teks_tambal) order by urut loop
  definisi := pg_get_functiondef(p.sig::regprocedure);
  if (length(definisi) - length(replace(definisi, p.teks_tambal, ''))) / length(p.teks_tambal) <> 1 then
   raise exception 'POOL2_ROLLBACK_DRIFT: % (jangkar %)', p.sig, p.urut;
  end if;
  execute replace(definisi, p.teks_tambal, p.teks_asal);
 end loop;
end $rb$;
commit;
