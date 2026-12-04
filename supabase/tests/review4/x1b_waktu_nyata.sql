-- REVIEW 4 / X1b (B-A): struk petshop DIBUAT dulu, lima stempel menyusul, dibayar belakangan; WAKTU NYATA (pg_sleep) dan transaksi TERPISAH (commit antar blok). Prasyarat: prefix e2e (runner --attacks). Lulus bila hanya 1 yang lolos.
create function pg_temp.draft(p_ref text, p_uid int, p_cust uuid, p_lines jsonb, p_disc numeric) returns uuid language plpgsql as $$
declare doc uuid; sub numeric; tot numeric; l jsonb; u text := 'fc100000-0000-4000-8000-00000000000' || p_uid; sh uuid := case p_uid when 2 then 'fc600000-0000-4000-8000-000000000003' when 1 then 'fc600000-0000-4000-8000-000000000004' else ('fc600000-0000-4000-8000-0000000000a' || p_uid) end::uuid;
begin
  perform pg_temp.as_(u);
  select sum((x ->> 'qty')::numeric * (x ->> 'harga')::numeric) into sub from jsonb_array_elements(p_lines) x;
  tot := sub - p_disc;
  set local role authenticated;
  insert into sales(branch_id, customer_id, no_struk, subtotal, discount, diskon_kategori, manual_discount, total, metode_bayar, bayar, kembali, poin_earned, poin_digunakan, cashier_id, shift_id, payment_plan, checkout_key, checkout_fingerprint)
    values ('fc200000-0000-4000-8000-000000000002', p_cust, p_ref, sub, p_disc, 0, 0, tot, 'Tunai', tot, 0, 0, 0, u::uuid, sh, case when tot = 0 then '[]'::jsonb else jsonb_build_array(jsonb_build_object('method', 'Tunai', 'amount', tot)) end, 'k:' || p_ref, repeat('b', 64)) returning id into doc;
  for l in select value from jsonb_array_elements(p_lines) loop
    insert into sale_items(sale_id, item_id, nama, qty, harga, satuan, faktor, hpp, promo_discount)
      values (doc, nullif(l ->> 'item', '')::uuid, 'baris', (l ->> 'qty')::numeric, (l ->> 'harga')::numeric, 'jasa', 1, 0, coalesce((l ->> 'pd')::numeric, 0));
  end loop;
  reset role;
  return doc;
end $$;
create function pg_temp.fin(p_uid int, p_doc uuid) returns text language plpgsql as $$
begin
  perform pg_temp.as_('fc100000-0000-4000-8000-00000000000' || p_uid);
  set local role authenticated;
  begin perform finalize_pos_sale(p_doc); reset role; return 'ok'; exception when others then reset role; return 'ERR:' || sqlstate || ':' || left(sqlerrm, 100); end;
end $$;

commit;
create table public.rvx_state(k text primary key, v text);
do $A$
#variable_conflict use_column
declare c int := 861; d uuid[] := '{}'; k int;
begin
  perform pg_temp.cust(c);
  for k in 1..3 loop d := d || pg_temp.draft('x1b-d' || k, 2, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000, 60000)), 60000); end loop;
  insert into public.rvx_state values ('drafts', array_to_string(d, ','));
end $A$;
commit;
select pg_sleep(1.5);
do $B$ begin perform pg_temp.g5p(861); end $B$;
commit;
select pg_sleep(1.5);
do $C$
#variable_conflict use_column
declare c int := 861; d uuid[]; k int; r text; nok int := 0; txt text;
begin
  select string_to_array(v, ',')::uuid[] into d from public.rvx_state where k = 'drafts';
  for k in 1..3 loop r := pg_temp.fin(2, d[k]); if r = 'ok' then nok := nok + 1; end if; perform pg_temp.ok('X1b-' || k || ' finalisasi draft gratis ke-' || k || ' (waktu nyata, transaksi terpisah)', true, r); end loop;
  perform pg_temp.sync(c);
  select 'gratis=' || pg_temp.ev(c, 'gratis') || ' tidak_sah=' || pg_temp.ev(c, 'gratis_tidak_sah') || ' stempel=' || pg_temp.ev(c, 'stempel') || ' kartu=' || pg_temp.kartu(c) into txt;
  perform pg_temp.ok('X1b-Z (aman bila hanya 1 lolos): lolos=' || nok || ' | ' || txt, nok <= 1, txt);
end $C$;
select case when ok then 'PASS' else 'FAIL' end || E'\t' || name || E'\t' || coalesce(info, '') from pg_temp.res order by n;
