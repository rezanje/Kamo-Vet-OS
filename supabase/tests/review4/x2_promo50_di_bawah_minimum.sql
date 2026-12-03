-- REVIEW 4 / X2 (B-C): rencana menghitung baris yang buku besar bukan stempel (promo master 50% di bawah minimum). Prefix e2e + minimum 10000.
select pg_temp.as_('fc100000-0000-4000-8000-000000000001');
insert into public.promos(id, name, promo_type, is_active, discount_type, discount_value, valid_from, valid_until) values
 ('fe000000-0000-4000-8000-000000000001', 'RV promo 50 persen grooming standar', 'diskon_produk', true, 'percent', 50, current_date - 10, current_date + 30);
insert into public.promo_items(promo_id, item_id) values ('fe000000-0000-4000-8000-000000000001', 'fc400000-0000-4000-8000-000000000001');
update public.loyalti_grooming_setting set nilai_min_stempel = 50000;

do $X$
#variable_conflict use_column
declare c int := 811; k int; r text; nok int := 0; txt text; i uuid;
begin
  perform pg_temp.cust(c);
  -- 4 stempel sah: item 3 (Rp100000, tanpa promo) x4
  for k in 1..4 loop i := pg_temp.pp(2, c, k, 'x2-s' || k, 100000, 0, jsonb_build_array(pg_temp.ln(3, 100000)), true); end loop;
  perform pg_temp.sync(c);
  perform pg_temp.ok('X2-0 4 stempel', pg_temp.kartu(c) = 4, 'kartu=' || pg_temp.kartu(c));
  -- 4 nota: A = item2 (Rp50000) GRATIS penuh, B = item1 (60000, promo master 50% = 30000 dibayar, di bawah minimum 50000)
  for k in 5..9 loop
    r := pg_temp.tpp(2, c, k, 'x2-m' || k, 110000, 80000, jsonb_build_array(pg_temp.ln(2, 50000, 1, 50000), pg_temp.ln(1, 60000, 1, 30000)), true);
    if r = 'ok' then nok := nok + 1; end if;
    perform pg_temp.ok('X2-' || k || ' nota campuran A gratis + B promo-50% oleh STAFF (aman bila hanya sah menurut buku besar)', true, r);
    perform pg_temp.sync(c);
  end loop;
  select 'gratis=' || pg_temp.ev(c, 'gratis') || ' tidak_sah=' || pg_temp.ev(c, 'gratis_tidak_sah') || ' stempel=' || pg_temp.ev(c, 'stempel') || ' di_bawah_min=' || pg_temp.ev(c, 'di_bawah_minimum') || ' kartu=' || pg_temp.kartu(c) into txt;
  perform pg_temp.ok('X2-Z RINGKAS: nota gratis lolos=' || nok || ' | ' || txt, nok = (select count(*) from public.loyalti_grooming_event e where e.customer_id = pg_temp.cid(c) and e.jenis = 'gratis'), txt);
end $X$;

select case when ok then 'PASS' else 'FAIL' end || E'\t' || name || E'\t' || coalesce(info, '') from pg_temp.res order by n;
rollback;
