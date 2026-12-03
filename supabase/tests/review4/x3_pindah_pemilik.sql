-- REVIEW 4 / X3 (B-B): pindah pemilik kunjungan sesudah posting gratis sebelum sinkron (klinik) dan ganti pemilik struk (petshop).
do $X$
#variable_conflict use_column
declare c int := 821; d int := 822; k int; r text; i uuid; txt text; nok int := 0; sid uuid; e text;
begin
  perform pg_temp.cust(c); perform pg_temp.cust(d); perform pg_temp.g5(c);
  perform pg_temp.sync(c);
  perform pg_temp.ok('X3-0 kartu pemilik c = 5', pg_temp.kartu(c) = 5, 'kartu=' || pg_temp.kartu(c));
  -- KLINIK: posting gratis ke-1 untuk c (visit 6), lalu STAFF memindahkan kunjungan ke pemilik d, lalu gratis lagi (visit 7) dst
  for k in 6..10 loop
    r := pg_temp.tpp(2, c, k, 'x3-k' || k, 60000, 60000, jsonb_build_array(pg_temp.ln(1, 60000, 1, 60000)), true);
    if r = 'ok' then nok := nok + 1; end if;
    perform pg_temp.as_('fc100000-0000-4000-8000-000000000002');
    set local role authenticated;
    begin update public.visits set customer_id = pg_temp.cid(d) where id = pg_temp.vz(c, k); e := 'dipindah rows=' || (select count(*) from public.visits where id = pg_temp.vz(c, k) and customer_id = pg_temp.cid(d));
    exception when others then e := 'ERR:' || sqlerrm; end;
    reset role;
    perform pg_temp.ok('X3-' || k || ' klinik gratis ke-' || (k - 5) || ': posting=' || left(r, 40) || ' | pindah pemilik: ' || left(e, 80), true, '');
  end loop;
  perform pg_temp.sync(c); perform pg_temp.sync(d);
  perform pg_temp.ok('X3-Z klinik: invoice gratis lolos=' || nok || ' | pemilik asli: gratis=' || pg_temp.ev(c, 'gratis') || ' kartu=' || pg_temp.kartu(c) || ' | pemilik d: gratis=' || pg_temp.ev(d, 'gratis') || ' tidak_sah=' || pg_temp.ev(d, 'gratis_tidak_sah'), nok <= 1, '');
end $X$;

-- PETSHOP: struk gratis, lalu ganti customer_id struk
do $X2$
#variable_conflict use_column
declare c int := 831; d int := 832; k int; r text; sid uuid; e text; nok int := 0;
begin
  perform pg_temp.cust(c); perform pg_temp.cust(d); perform pg_temp.g5p(c);
  perform pg_temp.sync(c);
  for k in 1..4 loop
    begin sid := pg_temp.sale3('x3p-' || k, 2, pg_temp.cid(c), jsonb_build_array(pg_temp.sl2(1, 60000, 60000)), 60000); nok := nok + 1; r := 'ok';
    exception when others then r := 'ERR:' || left(sqlerrm, 50); sid := null; end;
    reset role;
    if sid is not null then
      perform pg_temp.as_('fc100000-0000-4000-8000-000000000002');
      set local role authenticated;
      begin update public.sales set customer_id = pg_temp.cid(d) where id = sid; e := 'rows=' || (select count(*) from public.sales where id = sid and customer_id = pg_temp.cid(d));
      exception when others then e := 'ERR:' || left(sqlerrm, 70); end;
      reset role;
    else e := '-'; end if;
    perform pg_temp.ok('X3p-' || k || ' petshop gratis ke-' || k || ': ' || r || ' | pindah pemilik: ' || e, true, '');
  end loop;
  perform pg_temp.sync(c); perform pg_temp.sync(d);
  perform pg_temp.ok('X3p-Z petshop: struk gratis lolos=' || nok || ' | pemilik asli: gratis=' || pg_temp.ev(c, 'gratis') || ' kartu=' || pg_temp.kartu(c), nok <= 1, '');
end $X2$;

select case when ok then 'PASS' else 'FAIL' end || E'\t' || name || E'\t' || coalesce(info, '') from pg_temp.res order by n;
rollback;
