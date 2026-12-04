-- SO-SELISIH-LANGSUNG (migrasi *_so_selisih_langsung): fictional fixtures in disposable PostgreSQL only; everything rolls back.
-- Fungsi baca opname_selisih_langsung(order): selisih qty / nilai HPP (perkiraan) / nilai jual per barang + total, "terjual sejak kunci",
-- "belum dihitung" terpisah, hanya OWNER/FINANCE, tanpa tulis. Angka HPP harus sama dengan angka yang BENAR-BENAR diposting post_opname_atomic
-- pada data yang sama (kuitansi harga + jurnal), dibuktikan terhadap posting nyata (bukan salinan hitungan).
-- Pencatat lulus/gagal (BP_PASS / BP_FAIL): saat RED semua kasus gagal tercantum. Akhir berkas: galat bila ada yang gagal.
-- Bagian (sections) dapat dipilih lewat GUC so.sections (koma) supaya mutan hanya memutar fixture yang relevan; kosong = semua.
begin;
create temp table rec(label text,pass boolean);grant all on rec to public;
create function pg_temp.ok(value boolean, label text) returns void language plpgsql as $$begin
 insert into rec values(label,value is not distinct from true);
 raise notice '%',case when value is not distinct from true then 'BP_PASS '||label else 'BP_FAIL '||label end;end$$;
create function pg_temp.sec(s text) returns boolean language sql as $$select coalesce(nullif(current_setting('so.sections',true),''),'all')='all' or s=any(string_to_array(current_setting('so.sections',true),','))$$;
create function pg_temp.as_(uid text) returns void language plpgsql as $$begin
 perform set_config('request.jwt.claim.sub',uid,true);perform set_config('request.jwt.claims','{"role":"authenticated"}',true);end$$;
create function pg_temp.today() returns date language sql as $$select (now() at time zone 'Asia/Jakarta')::date$$;
create function pg_temp.qb(q text) returns boolean language plpgsql as $$declare v boolean;begin execute q into v;return coalesce(v,false);exception when others then return false;end$$;
create function pg_temp.qn(q text) returns bigint language plpgsql as $$declare v bigint;begin execute q into v;return coalesce(v,-1);exception when others then return -1;end$$;

-- ── fixtures ────────────────────────────────────────────────────────────────────────────────
insert into auth.users(id,raw_user_meta_data) values
 ('a7100000-0000-4000-8000-000000000001','{"full_name":"SL owner"}'),('a7100000-0000-4000-8000-000000000002','{"full_name":"SL staf kasir"}'),
 ('a7100000-0000-4000-8000-000000000003','{"full_name":"SL admin online"}'),('a7100000-0000-4000-8000-000000000004','{"full_name":"SL staf cabang lain"}'),
 ('a7100000-0000-4000-8000-000000000005','{"full_name":"SL admin"}'),('a7100000-0000-4000-8000-000000000006','{"full_name":"SL finance"}'),
 ('a7100000-0000-4000-8000-000000000007','{"full_name":"SL dokter"}'),('a7100000-0000-4000-8000-000000000008','{"full_name":"SL owner nonaktif"}'),
 ('a7100000-0000-4000-8000-000000000009','{"full_name":"SL finance cabang lain"}'),('a7100000-0000-4000-8000-00000000000a','{"full_name":"SL finance tanpa modul laporan"}'),
 ('a7100000-0000-4000-8000-00000000000b','{"full_name":"SL finance nonaktif"}');
update profiles set role='OWNER',is_active=true where id='a7100000-0000-4000-8000-000000000001';
update profiles set role='STAFF',is_active=true where id in('a7100000-0000-4000-8000-000000000002','a7100000-0000-4000-8000-000000000004');
update profiles set role='ADMIN_ONLINE',is_active=true where id='a7100000-0000-4000-8000-000000000003';
update profiles set role='ADMIN',is_active=true where id='a7100000-0000-4000-8000-000000000005';
update profiles set role='FINANCE',is_active=true where id in('a7100000-0000-4000-8000-000000000006','a7100000-0000-4000-8000-000000000009','a7100000-0000-4000-8000-00000000000a');
update profiles set role='DOCTOR',is_active=true where id='a7100000-0000-4000-8000-000000000007';
update profiles set role='OWNER',is_active=false where id='a7100000-0000-4000-8000-000000000008';
update profiles set role='FINANCE',is_active=false where id='a7100000-0000-4000-8000-00000000000b';
insert into role_capabilities(role,all_branches,create_accounts) values('STAFF',false,false),('ADMIN',false,false),('FINANCE',false,false),('DOCTOR',false,false) on conflict(role) do update set all_branches=false;
insert into role_modules(role,module_id) values('STAFF','pos'),('ADMIN','pos'),('FINANCE','pos'),('FINANCE','laporan') on conflict do nothing;
insert into branches(id,code,name,type) values('a7200000-0000-4000-8000-000000000001','SLA','SL klinik A','KLINIK'),('a7200000-0000-4000-8000-000000000002','SLB','SL petshop B','PETSHOP');
insert into warehouses(id,branch_id,code,name,type) values('a7300000-0000-4000-8000-000000000001','a7200000-0000-4000-8000-000000000001','SLWA','SL gudang A','VET'),
 ('a7300000-0000-4000-8000-000000000002','a7200000-0000-4000-8000-000000000002','SLWB','SL gudang B','RETAIL');
insert into user_branches(user_id,branch_id) values('a7100000-0000-4000-8000-000000000002','a7200000-0000-4000-8000-000000000001'),('a7100000-0000-4000-8000-000000000003','a7200000-0000-4000-8000-000000000001'),
 ('a7100000-0000-4000-8000-000000000004','a7200000-0000-4000-8000-000000000002'),('a7100000-0000-4000-8000-000000000005','a7200000-0000-4000-8000-000000000001'),
 ('a7100000-0000-4000-8000-000000000006','a7200000-0000-4000-8000-000000000001'),('a7100000-0000-4000-8000-000000000007','a7200000-0000-4000-8000-000000000001'),
 ('a7100000-0000-4000-8000-000000000009','a7200000-0000-4000-8000-000000000002'),('a7100000-0000-4000-8000-00000000000a','a7200000-0000-4000-8000-000000000001'),
 ('a7100000-0000-4000-8000-00000000000b','a7200000-0000-4000-8000-000000000001');
insert into coa_accounts(code,name,type,normal_balance,is_header,is_active) values('170001','Persediaan fiktif','ASET','D',false,true),('720010','Beban selisih stok fiktif','BEBAN','D',false,true),
 ('810004','Pendapatan lain-lain fiktif','PENDAPATAN','K',false,true),('182001','Kasbon karyawan fiktif','ASET','D',false,true) on conflict(code) do update set is_active=true,is_header=false;
update accounting_locks set closed_until=null;
grant select,insert,update,delete on public.opname_counts,public.opname_order_items,public.opname_orders,public.opname_results to authenticated;

create temp table it(code text primary key,id uuid);grant all on it to public;
create temp table ords(label text primary key,id uuid);grant all on ords to public;
create temp table seq(n int);insert into seq values(0);grant all on seq to public;
create temp table sr(label text primary key,r jsonb);grant all on sr to public;
create function pg_temp.iid(c text) returns uuid language sql as $$select id from it where code=c$$;
create function pg_temp.wa() returns uuid language sql as $$select 'a7300000-0000-4000-8000-000000000001'::uuid$$;
create function pg_temp.wb() returns uuid language sql as $$select 'a7300000-0000-4000-8000-000000000002'::uuid$$;
create function pg_temp.owner() returns text language sql as $$select 'a7100000-0000-4000-8000-000000000001'$$;
create function pg_temp.fin() returns text language sql as $$select 'a7100000-0000-4000-8000-000000000006'$$;
create function pg_temp.mk(c text,sell numeric default 1000,buy numeric default 0,wh_unit text default 'PCS') returns void language plpgsql as $$begin
 insert into it values(c,gen_random_uuid());
 insert into public.items(id,code,name,unit,item_type,buy_price,sell_price) values(pg_temp.iid(c),'SL-'||c,'Barang '||c,wh_unit,'Persediaan',buy,sell);end$$;
create function pg_temp.ord(label text,wh uuid default null) returns uuid language plpgsql as $$
declare oid uuid:=gen_random_uuid();begin
 insert into public.opname_orders(id,no_opname,warehouse_id,penanggung_jawab,created_at) values(oid,'OPO.SL.'||left(md5(label),9),coalesce(wh,pg_temp.wa()),'Penghitung fiktif',now()-interval '2 days');
 insert into ords values(label,oid);return oid;end$$;
create function pg_temp.oid(label text) returns uuid language sql as $$select id from ords where label=$1$$;
create function pg_temp.sq(c text) returns numeric language sql as $$select coalesce((select qty from public.stock where warehouse_id=pg_temp.wa() and item_id=pg_temp.iid(c)),0)$$;
create function pg_temp.gate(on_ boolean,why text default 'uji selisih langsung') returns text language plpgsql as $$
begin
 begin execute format('update public.opname_partial_gate set enabled=%L,note=%L',on_,why);return 'OK';
 exception when others then return sqlerrm;end;end$$;

-- Pembangun skenario. spec = array barang: {c,layers:[{q,c,d,exp}],hist:{q,c},master,sell,bp,count,sold,recv,recvcost,ret,klinik,outlain,inactive,nolist}
-- Urutan: lapisan/riwayat -> daftar (sebagian) -> KUNCI (jam kunci dimundurkan 1 jam) -> pergerakan SESUDAH kunci (jual, terima, retur, klinik, keluar lain).
create function pg_temp.nw(label text) returns uuid language plpgsql as $$
declare w uuid:=gen_random_uuid();begin
 update seq set n=n+1;
 insert into public.warehouses(id,branch_id,code,name,type) values(w,'a7200000-0000-4000-8000-000000000001','SLN'||(select n from seq),'SL gudang skenario '||label,'VET');
 return w;end$$;
create function pg_temp.scn(label text,spec jsonb,part boolean default false,wh uuid default null) returns uuid language plpgsql as $$
declare it jsonb;l jsonb;c text;o uuid;n int;w uuid:=coalesce(wh,pg_temp.nw(label));iid uuid;
begin
 o:=pg_temp.ord(label,w);
 for it in select * from jsonb_array_elements(spec) loop
  c:=it->>'c';
  perform pg_temp.mk(c,coalesce((it->>'sell')::numeric,1000),coalesce((it->>'master')::numeric,0));
  iid:=pg_temp.iid(c);n:=0;
  if it->'hist' is not null then
   perform public.stock_in_fifo(w,iid,(it->'hist'->>'q')::numeric,(it->'hist'->>'c')::numeric,'fixture','FXH-'||c,pg_temp.today()-40,null);
   perform public.stock_out_fifo(w,iid,(it->'hist'->>'q')::numeric,'sale','HIST-'||c,pg_temp.today()-39);
  end if;
  for l in select * from jsonb_array_elements(coalesce(it->'layers','[]')) loop
   n:=n+1;
   perform public.stock_in_fifo(w,iid,(l->>'q')::numeric,(l->>'c')::numeric,'fixture','FX-'||c||'-'||n,pg_temp.today()-coalesce((l->>'d')::int,10-n),nullif(l->>'exp','')::date);
  end loop;
  -- stok SISTEM MINUS (mis. sesudah pembalikan: stok -83 tanpa lapisan): baris stok dibuat langsung negatif
  if it->'neg' is not null then
   insert into public.stock(warehouse_id,item_id,qty) values(w,iid,-(it->>'neg')::numeric) on conflict(warehouse_id,item_id) do update set qty=excluded.qty;
  end if;
  update public.stock_moves set created_at=now()-interval '10 days' where item_id=iid;
  if it->'bp' is not null then insert into public.item_branch_prices(item_id,branch_id,unit,sell_price) select iid,wh2.branch_id,'PCS',(it->>'bp')::numeric from public.warehouses wh2 where wh2.id=w;end if;
  if part and coalesce((it->>'nolist')::boolean,false)=false then insert into public.opname_order_items(order_id,item_id) values(o,iid);end if;
 end loop;
 for it in select * from jsonb_array_elements(spec) loop
  c:=it->>'c';iid:=pg_temp.iid(c);
  if it->>'count' is not null then
   insert into public.opname_counts(order_id,item_id,qty_fisik,qty_sistem,locked_by) values(o,iid,(it->>'count')::numeric,999999,pg_temp.owner()::uuid);
  end if;
 end loop;
 update public.opname_counts set locked_at=now()-interval '1 hour' where order_id=o;
 for it in select * from jsonb_array_elements(spec) loop
  c:=it->>'c';iid:=pg_temp.iid(c);
  if coalesce((it->>'sold')::numeric,0)>0 then perform public.stock_out_fifo(w,iid,(it->>'sold')::numeric,'sale','SALE-'||c,pg_temp.today());end if;
  if coalesce((it->>'klinik')::numeric,0)>0 then perform public.stock_out_fifo(w,iid,(it->>'klinik')::numeric,'klinik','KL-'||c,pg_temp.today());end if;
  if coalesce((it->>'outlain')::numeric,0)>0 then perform public.stock_out_fifo(w,iid,(it->>'outlain')::numeric,'transfer-ke','TR-'||c,pg_temp.today());end if;
  if coalesce((it->>'recv')::numeric,0)>0 then perform public.stock_in_fifo(w,iid,(it->>'recv')::numeric,coalesce((it->>'recvcost')::numeric,100),'terima-permintaan','RC-'||c,pg_temp.today(),null);end if;
  if coalesce((it->>'ret')::numeric,0)>0 then perform public.stock_in_fifo(w,iid,(it->>'ret')::numeric,coalesce((it->>'recvcost')::numeric,100),'sales-return','RT-'||c,pg_temp.today(),null);end if;
  if coalesce((it->>'inactive')::boolean,false) then
   perform set_config('session_replication_role','replica',true);update public.items set is_active=false where id=iid;perform set_config('session_replication_role','origin',true);end if;
 end loop;
 return o;
end$$;

-- panggilan fungsi sebagai peran klien; kembalikan jsonb hasil atau {err,state}. Efek apa pun dibatalkan (sub-transaksi).
create function pg_temp.sl(o uuid,uid text default null,hdr text default null) returns jsonb language plpgsql as $$
declare r jsonb;st text;begin
 perform pg_temp.as_(coalesce(uid,pg_temp.owner()));
 if hdr is not null then perform set_config('request.headers',hdr,true);end if;
 begin
  set local role authenticated;
  execute 'select public.opname_selisih_langsung($1)' into r using o;
  reset role;
  perform set_config('request.headers','',true);
  return r;
 exception when others then
  get stacked diagnostics st=returned_sqlstate;
  reset role;perform set_config('request.headers','',true);
  return jsonb_build_object('err',sqlerrm,'state',st);
 end;
end$$;
create function pg_temp.slx(o uuid,role_ text) returns jsonb language plpgsql as $$
declare r jsonb;st text;begin
 perform set_config('request.jwt.claim.sub','',true);perform set_config('request.jwt.claims','{"role":"'||role_||'"}',true);
 begin
  execute 'set local role '||role_;
  execute 'select public.opname_selisih_langsung($1)' into r using o;
  reset role;return r;
 exception when others then
  get stacked diagnostics st=returned_sqlstate;reset role;return jsonb_build_object('err',sqlerrm,'state',st);
 end;
end$$;
create function pg_temp.denied(r jsonb) returns boolean language sql as $$select r->>'state'='42501' and r->'ringkasan' is null$$;
create function pg_temp.bar(r jsonb,c text) returns jsonb language sql as $$select e from jsonb_array_elements(coalesce(r->'baris','[]'::jsonb)) e where e->>'kode'='SL-'||c$$;
create function pg_temp.bn(r jsonb,c text,k text) returns numeric language sql as $$select (pg_temp.bar(r,c)->>k)::numeric$$;
create function pg_temp.bb(r jsonb,c text,k text) returns boolean language sql as $$select (pg_temp.bar(r,c)->>k)::boolean$$;
create function pg_temp.bt(r jsonb,c text,k text) returns text language sql as $$select pg_temp.bar(r,c)->>k$$;
create function pg_temp.rn(r jsonb,k text) returns numeric language sql as $$select (r->'ringkasan'->>k)::numeric$$;
create function pg_temp.rb(r jsonb,k text) returns boolean language sql as $$select (r->'ringkasan'->>k)::boolean$$;
create function pg_temp.nrows(r jsonb) returns int language sql as $$select coalesce(jsonb_array_length(r->'baris'),-1)$$;

-- sidik utuh semua tabel jalur uang/stok/opname/harga (untuk membuktikan 'tidak ada tulis')
create function pg_temp.sn() returns text language sql as $$
 select md5(concat_ws('#',
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.stock t),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.stock_layers t),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.stock_moves t),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.journal_entries t),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.journal_lines t),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.opname_results t),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.opname_result_items t),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.opname_posting_receipts t),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.opname_counts t),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.opname_count_baselines t),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.opname_orders t),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.opname_order_items t),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.opname_variance_charges t),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.sales_invoices t),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.items t),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.item_branch_prices t),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.stock_document_issue_proofs t),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.activity_log t),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.inventory_costing_settings t),
  (select count(*)::text from public.opname_partial_gate_log)))$$;

-- Posting nyata lalu bandingkan baris demi baris dengan kuitansi harga (price_report) dan jurnal.
create function pg_temp.post(o uuid,uid text default null,d date default null) returns jsonb language plpgsql as $$
declare r jsonb;begin
 perform pg_temp.as_(coalesce(uid,pg_temp.owner()));
 r:=public.post_opname_atomic(o,coalesce(d,pg_temp.today()),'{}'::jsonb);return r;end$$;
create function pg_temp.tryp(o uuid) returns text language plpgsql as $$
declare st text;begin
 begin perform pg_temp.post(o);raise exception 'TRY_OK';
 exception when others then get stacked diagnostics st=returned_sqlstate;return case when sqlerrm='TRY_OK' then 'OK' else st||'|'||sqlerrm end;end;end$$;
create temp table eqd(label text primary key,bad text,n int);grant all on eqd to public;
create temp table rnd(label text,pass boolean,why text,n int);
create temp table rneg(label text,item text,minus numeric,dipost boolean);grant all on rneg to public;grant all on rnd to public;
create function pg_temp.eqcheck(label text,pre jsonb,o uuid,rcp jsonb,allow_zero boolean default false,quiet boolean default false) returns void language plpgsql as $$
declare bad text:='';e jsonb;x jsonb;rep jsonb;v numeric;n int:=0;mv numeric;rid uuid:=(rcp->>'result_id')::uuid;k text;
 sh numeric:=0;su numeric:=0;jl numeric;
begin
 select source_snapshot->'price_report'->'rows' into rep from public.opname_posting_receipts where order_id=o;
 for e in select z from jsonb_array_elements(pre->'baris') z where (z->>'belum_dihitung')::boolean=false loop
  k:=e->>'kode';
  select y into x from jsonb_array_elements(rep) y where y->>'code'=k;
  if x is null then
   -- barang tanpa selisih tidak wajib ada? semua barang terhitung ada di kuitansi
   bad:=bad||' ['||k||' tidak ada di kuitansi]';continue;
  end if;
  if (e->>'selisih_qty')::numeric=0 then
   if (x->>'selisih')::numeric<>0 then bad:=bad||' ['||k||' selisih sama?]';end if;
   if (e->>'nilai_hpp_estimasi')::numeric<>0 or (e->>'nilai_jual')::numeric<>0 then bad:=bad||' ['||k||' nilai sama bukan 0]';end if;
   continue;
  end if;
  n:=n+1;
  if (x->>'selisih')::numeric is distinct from (e->>'selisih_qty')::numeric then bad:=bad||' ['||k||' selisih qty '||(x->>'selisih')||' vs '||(e->>'selisih_qty')||']';end if;
  if (x->>'qty_sistem')::numeric is distinct from (e->>'qty_sistem_saat_kunci')::numeric then bad:=bad||' ['||k||' qty sistem]';end if;
  v:=(x->>'nilai_selisih_modal')::numeric;
  if (e->>'nilai_hpp_estimasi')::numeric is distinct from (case when (e->>'selisih_qty')::numeric>0 then round(v,2) else v end)
   then bad:=bad||' ['||k||' HPP posting='||v||' panel='||(e->>'nilai_hpp_estimasi')||']';end if;
  if (e->>'nilai_jual')::numeric is distinct from (x->>'nilai_selisih_jual')::numeric then bad:=bad||' ['||k||' jual posting='||(x->>'nilai_selisih_jual')||' panel='||(e->>'nilai_jual')||']';end if;
  if (e->>'harga_jual')::numeric is distinct from (x->>'harga_jual_cabang')::numeric then bad:=bad||' ['||k||' harga jual]';end if;
  -- mutasi stok nyata: HPP keluar per unit * qty
  if (e->>'selisih_qty')::numeric<0 then
   select -sum(m.qty*m.unit_cost) into mv from public.stock_moves m where m.source='opname' and m.source_ref=rcp->>'no_hasil' and m.item_id=(e->>'item_id')::uuid and m.warehouse_id=(select warehouse_id from public.opname_orders where id=o);
   if round(mv,4) is distinct from round(-(e->>'nilai_hpp_estimasi')::numeric,4) then bad:=bad||' ['||k||' mutasi stok HPP='||coalesce(mv::text,'-')||']';end if;
  end if;
 end loop;
 if pg_temp.rn(pre,'minus_hpp') is distinct from (rcp->>'shortage_value')::numeric then bad:=bad||' [total HPP kurang panel='||coalesce(pg_temp.rn(pre,'minus_hpp')::text,'-')||' posting='||(rcp->>'shortage_value')||']';end if;
 if pg_temp.rn(pre,'plus_hpp') is distinct from (rcp->>'surplus_value')::numeric then bad:=bad||' [total HPP lebih panel='||coalesce(pg_temp.rn(pre,'plus_hpp')::text,'-')||' posting='||(rcp->>'surplus_value')||']';end if;
 if pg_temp.rn(pre,'neto_hpp') is distinct from -(rcp->>'net_variance')::numeric then bad:=bad||' [neto HPP panel='||coalesce(pg_temp.rn(pre,'neto_hpp')::text,'-')||' posting='||(-(rcp->>'net_variance')::numeric)::text||']';end if;
 -- jurnal: persediaan Dr(lebih) - Cr(kurang) = lebih - kurang
 select coalesce(sum(l.debit-l.credit),0) into jl from public.journal_lines l join public.coa_accounts a on a.id=l.account_id join public.journal_entries je on je.id=l.entry_id where je.source='opname' and je.source_ref=rcp->>'no_hasil' and a.code='170001';
 if pg_temp.rn(pre,'neto_hpp') is distinct from round(jl,2) then bad:=bad||' [jurnal persediaan='||jl||' panel neto='||coalesce(pg_temp.rn(pre,'neto_hpp')::text,'-')||']';end if;
 insert into eqd values(label,bad,n) on conflict on constraint eqd_pkey do update set bad=excluded.bad,n=excluded.n;
 if quiet then insert into rnd values(label,bad='' and (n>0 or allow_zero),left(bad,300),n);else perform pg_temp.ok(bad='' and (n>0 or allow_zero),'EQ '||label||' [baris selisih dibandingkan: '||n||']'||bad);end if;
end$$;
create function pg_temp.mx(label text,spec jsonb,part boolean default false) returns void language plpgsql as $$
declare o uuid:=pg_temp.scn(label,spec,part);pre jsonb;rcp jsonb;begin
 pre:=pg_temp.sl(o);insert into sr values(label,pre) on conflict on constraint sr_pkey do update set r=excluded.r;
 if part then perform pg_temp.gate(false);end if;
 rcp:=pg_temp.post(o);
 perform pg_temp.eqcheck(label,pre,o,rcp);
 if part then perform pg_temp.gate(true);end if;
end$$;
create function pg_temp.sr_(label text) returns jsonb language sql as $$select r from sr where sr.label=$1$$;

-- ═══ pembantu hitung langsung (dipakai bagian G, N, P, Q) ═══
-- Pemanggil umum: fungsi baca apa pun sebagai peran klien; hasil jsonb atau {err,state}. Efek apa pun dibatalkan (sub-transaksi).
create function pg_temp.call2(fn text,o uuid,uid text default null,hdr text default null) returns jsonb language plpgsql as $$
declare r jsonb;st text;begin
 perform pg_temp.as_(coalesce(uid,pg_temp.owner()));
 if hdr is not null then perform set_config('request.headers',hdr,true);end if;
 begin
  set local role authenticated;
  execute format('select public.%I($1)',fn) into r using o;
  reset role;perform set_config('request.headers','',true);return r;
 exception when others then
  get stacked diagnostics st=returned_sqlstate;
  reset role;perform set_config('request.headers','',true);
  return jsonb_build_object('err',sqlerrm,'state',st);
 end;
end$$;
create function pg_temp.call2x(fn text,o uuid,role_ text) returns jsonb language plpgsql as $$
declare r jsonb;st text;begin
 perform set_config('request.jwt.claim.sub','',true);perform set_config('request.jwt.claims','{"role":"'||role_||'"}',true);
 begin
  execute 'set local role '||role_;
  execute format('select public.%I($1)',fn) into r using o;
  reset role;return r;
 exception when others then
  get stacked diagnostics st=returned_sqlstate;reset role;return jsonb_build_object('err',sqlerrm,'state',st);
 end;
end$$;
create function pg_temp.hl(o uuid,uid text default null,hdr text default null) returns jsonb language sql as $$select pg_temp.call2('opname_hitung_langsung',o,uid,hdr)$$;
create function pg_temp.hden(r jsonb) returns boolean language sql as $$select r->>'state'='42501' and r->'barang' is null and r->'baris' is null and r->'ringkasan' is null$$;
create function pg_temp.hrow(r jsonb,c text) returns jsonb language sql as $$select e from jsonb_array_elements(coalesce(r->'barang','[]'::jsonb)) e where (e->>'item_id')::uuid=pg_temp.iid(c)$$;

-- Cermin rumus peramban (src/lib/opname-hitung-langsung.ts) dalam plpgsql: b = elemen 'barang', sistem/fisik angka. Mengembalikan {selisih,hpp_unit,nilai_hpp,nilai_jual,hpp_kosong,perlu_ulang}
create function pg_temp.hv(b jsonb,metode text,sistem numeric,fisik numeric) returns jsonb language plpgsql as $$
declare sel numeric:=fisik-sistem;need numeric;cum numeric:=0;tk numeric;bc numeric:=0;unp numeric:=0;taken numeric:=0;lp numeric;sh numeric;fb numeric;cost numeric;l jsonb;unit numeric;nilai numeric;kosong boolean:=false;ulang boolean:=false;
begin
 if sel<0 then
  need:=sistem-fisik;
  if metode='moving_average' then cost:=need*coalesce((b->>'avg')::numeric,0);
  else
   for l in select * from jsonb_array_elements(coalesce(b->'lap','[]'::jsonb)) loop
    tk:=least((l->>0)::numeric,greatest(need-cum,0));cum:=cum+(l->>0)::numeric;
    if tk>0 then taken:=taken+tk;bc:=bc+tk*(l->>1)::numeric;if (l->>1)::numeric=0 then unp:=unp+tk;else lp:=(l->>1)::numeric;end if;end if;
   end loop;
   sh:=greatest(need-taken,0);
   fb:=case when sh>0 or unp>0 then coalesce(lp,(b->>'kn')::numeric,nullif(greatest(coalesce((b->>'beli')::numeric,0),0),0)) end;
   cost:=bc+(sh+unp)*coalesce(fb,0);
  end if;
  nilai:=-cost;unit:=cost/need;kosong:=coalesce(cost,0)=0;ulang:=(b->>'stok')::numeric<need;
 elsif sel>0 then
  unit:=coalesce((b->>'sur')::numeric,0);nilai:=round(sel*unit,2);kosong:=unit=0;
 else nilai:=0;
 end if;
 return jsonb_build_object('selisih',sel,'hpp_unit',unit,'nilai_hpp',nilai,'nilai_jual',sel*(b->>'harga_jual')::numeric,'hpp_kosong',kosong,'perlu_ulang',ulang);
end$$;
create temp table hfix(label text,item jsonb,metode text,sistem numeric,fisik numeric,exp jsonb);grant all on hfix to public;
-- Bandingkan data hitung langsung (rumus peramban) dengan panel (kebenaran sisi server) baris demi baris. Mengisi rnd (laporan acak) dan hfix (berkas uji peramban).
create function pg_temp.hcmp(lab text,pre jsonb,hl jsonb) returns text language plpgsql as $$
declare e jsonb;b jsonb;v jsonb;bad text:='';n int:=0;metode text:=pre->'ringkasan'->>'metode_biaya';npanel int;
begin
 if hl->'barang' is null then insert into rnd values(lab,false,'hitung langsung galat: '||left(hl::text,120),0);return 'HERR';end if;
 for e in select z from jsonb_array_elements(pre->'baris') z loop
  select x into b from jsonb_array_elements(hl->'barang') x where x->>'item_id'=e->>'item_id';
  if b is null then bad:=bad||' ['||(e->>'kode')||' tidak ada di data hitung]';continue;end if;
  if (b->>'stok')::numeric is distinct from (e->>'stok_sekarang')::numeric then bad:=bad||' ['||(e->>'kode')||' stok]';end if;
  if (b->>'harga_jual')::numeric is distinct from (e->>'harga_jual')::numeric then bad:=bad||' ['||(e->>'kode')||' harga jual]';end if;
  if (e->>'belum_dihitung')::boolean then
   if b->'kunci' is not null then bad:=bad||' ['||(e->>'kode')||' belum dihitung tetapi ada kunci]';end if;
   if (b->>'nilai_lapisan')::numeric is distinct from (e->>'potensi_nilai_hpp')::numeric then bad:=bad||' ['||(e->>'kode')||' nilai lapisan '||(b->>'nilai_lapisan')||' vs potensi '||(e->>'potensi_nilai_hpp')||']';end if;
   continue;
  end if;
  n:=n+1;
  if b->'kunci' is null then bad:=bad||' ['||(e->>'kode')||' terhitung tetapi tanpa kunci]';continue;end if;
  if (b->'kunci'->>'sistem')::numeric is distinct from (e->>'qty_sistem_saat_kunci')::numeric or (b->'kunci'->>'hitung')::numeric is distinct from (e->>'qty_hitung')::numeric
   then bad:=bad||' ['||(e->>'kode')||' foto kunci/hitungan]';end if;
  if (b->'kunci'->>'terjual')::numeric is distinct from (e->>'terjual_sejak_kunci')::numeric or (b->'kunci'->>'masuk')::numeric is distinct from (e->>'masuk_sejak_kunci')::numeric
   or (b->'kunci'->>'keluar_lain')::numeric is distinct from (e->>'keluar_lain_sejak_kunci')::numeric or (b->'kunci'->>'sejak')::timestamptz is distinct from (e->>'kunci_pertama_at')::timestamptz
   then bad:=bad||' ['||(e->>'kode')||' terjual/masuk/keluar/sejak]';end if;
  v:=pg_temp.hv(b,metode,(b->'kunci'->>'sistem')::numeric,(b->'kunci'->>'hitung')::numeric);
  if (v->>'selisih')::numeric is distinct from (e->>'selisih_qty')::numeric then bad:=bad||' ['||(e->>'kode')||' selisih]';end if;
  if (v->>'nilai_hpp')::numeric is distinct from (e->>'nilai_hpp_estimasi')::numeric then bad:=bad||' ['||(e->>'kode')||' nilai HPP hitung='||(v->>'nilai_hpp')||' panel='||(e->>'nilai_hpp_estimasi')||']';end if;
  if (e->>'selisih_qty')::numeric<>0 and (v->>'hpp_unit')::numeric is distinct from (e->>'hpp_satuan_estimasi')::numeric then bad:=bad||' ['||(e->>'kode')||' HPP satuan]';end if;
  if (v->>'nilai_jual')::numeric is distinct from (e->>'nilai_jual')::numeric then bad:=bad||' ['||(e->>'kode')||' nilai jual]';end if;
  if (e->>'selisih_qty')::numeric<>0 and (v->>'hpp_kosong')::boolean is distinct from (e->>'flag_hpp_kosong')::boolean then bad:=bad||' ['||(e->>'kode')||' flag HPP kosong]';end if;
  if (v->>'perlu_ulang')::boolean is distinct from (e->>'flag_perlu_ulang')::boolean then bad:=bad||' ['||(e->>'kode')||' flag perlu ulang]';end if;
  if (b->>'valid')::boolean is distinct from not (e->>'flag_barang_tidak_valid')::boolean then bad:=bad||' ['||(e->>'kode')||' valid]';end if;
  if (e->>'selisih_qty')::numeric<>0 then
   insert into hfix values(lab,b,metode,(b->'kunci'->>'sistem')::numeric,(b->'kunci'->>'hitung')::numeric,jsonb_build_object('selisih',e->'selisih_qty','hpp_unit',e->'hpp_satuan_estimasi','nilai_hpp',e->'nilai_hpp_estimasi','nilai_jual',e->'nilai_jual','hpp_kosong',e->'flag_hpp_kosong','perlu_ulang',e->'flag_perlu_ulang'));
  end if;
 end loop;
 npanel:=jsonb_array_length(pre->'baris');
 if jsonb_array_length(hl->'barang')<npanel then bad:=bad||' [data hitung lebih sedikit dari panel]';end if;
 insert into rnd values(lab,bad='',case when bad='' then 'cocok' else left(bad,200) end,n);
 return case when bad='' then 'HCOCOK' else 'HBEDA' end;
end$$;

-- panel dibentuk ulang dari data hitung (rumus peramban) lalu dibandingkan dengan kuitansi/jurnal POSTING NYATA lewat eqcheck
create function pg_temp.panel_dari_hl(pre jsonb,hl jsonb) returns jsonb language plpgsql as $$
declare e jsonb;b jsonb;v jsonb;rows jsonb:='[]';mh numeric:=0;ph numeric:=0;nh numeric:=0;metode text:=pre->'ringkasan'->>'metode_biaya';x jsonb;
begin
 for e in select z from jsonb_array_elements(pre->'baris') z loop
  if (e->>'belum_dihitung')::boolean then rows:=rows||jsonb_build_array(e);continue;end if;
  select y into b from jsonb_array_elements(hl->'barang') y where y->>'item_id'=e->>'item_id';
  v:=pg_temp.hv(b,metode,(b->'kunci'->>'sistem')::numeric,(b->'kunci'->>'hitung')::numeric);
  x:=jsonb_build_object('item_id',e->>'item_id','kode',e->>'kode','belum_dihitung',false,'selisih_qty',v->'selisih','qty_sistem_saat_kunci',b->'kunci'->'sistem','nilai_hpp_estimasi',v->'nilai_hpp','nilai_jual',v->'nilai_jual','harga_jual',b->'harga_jual');
  rows:=rows||jsonb_build_array(x);
  if (v->>'selisih')::numeric<0 then mh:=mh-(v->>'nilai_hpp')::numeric;elsif (v->>'selisih')::numeric>0 then ph:=ph+(v->>'nilai_hpp')::numeric;end if;
  nh:=nh+(v->>'nilai_hpp')::numeric;
 end loop;
 return jsonb_build_object('baris',rows,'ringkasan',jsonb_build_object('minus_hpp',round(mh,2),'plus_hpp',round(ph,2),'neto_hpp',round(nh,2)));
end$$;


-- ═══ A. KESETARAAN DENGAN POSTING NYATA (inti): GLOBAL ═══════════════════════════════════
select pg_temp.mx('A1 global matriks lapisan', $j$[
 {"c":"fifo-fefo","sell":1500,"layers":[{"q":3,"c":100,"d":9,"exp":"2031-12-30"},{"q":4,"c":120,"d":8,"exp":"2031-11-10"},{"q":5,"c":90,"d":7}],"count":7},
 {"c":"lebih-avg","sell":2000,"layers":[{"q":4,"c":100,"d":9},{"q":6,"c":150,"d":8}],"count":13},
 {"c":"lebih-campur","sell":900,"layers":[{"q":4,"c":100,"d":9},{"q":4,"c":0,"d":8}],"count":11},
 {"c":"lebih-masuk-terakhir","sell":900,"hist":{"q":5,"c":77.5},"count":2},
 {"c":"lebih-master","sell":900,"master":55,"count":3},
 {"c":"lebih-tanpa-harga","sell":900,"count":4},
 {"c":"kurang-lapisan-nol","sell":800,"layers":[{"q":3,"c":0,"d":9},{"q":5,"c":100,"d":8},{"q":4,"c":77,"d":7}],"count":7},
 {"c":"kurang-multi-pos","sell":800,"layers":[{"q":2,"c":50,"d":9},{"q":3,"c":0,"d":8},{"q":4,"c":80,"d":7}],"count":1},
 {"c":"kurang-nol-riwayat","sell":800,"hist":{"q":5,"c":40},"layers":[{"q":4,"c":0,"d":9}],"count":1},
 {"c":"kurang-nol-master","sell":800,"master":25,"layers":[{"q":4,"c":0,"d":9}],"count":1},
 {"c":"sama","sell":700,"layers":[{"q":6,"c":50,"d":9}],"count":6},
 {"c":"kurang-pecahan","sell":1234.56,"layers":[{"q":7,"c":12.345678,"d":9},{"q":5,"c":3.333333,"d":8},{"q":9,"c":0.987654,"d":7}],"count":4},
 {"c":"lebih-pecahan","sell":333.33,"layers":[{"q":7,"c":12.345678,"d":9},{"q":5,"c":3.333333,"d":8}],"count":15},
 {"c":"harga-cabang","sell":1000,"bp":2500,"layers":[{"q":9,"c":60,"d":9}],"count":5},
 {"c":"kurang-habis","sell":1000,"layers":[{"q":6,"c":45,"d":9}],"count":0},
 {"c":"belum-1","sell":1000,"layers":[{"q":5,"c":60,"d":9}]},
 {"c":"belum-2","sell":1000,"layers":[{"q":3,"c":0,"d":9}]}
]$j$::jsonb) where pg_temp.sec('A');
select pg_temp.ok(pg_temp.rn(pg_temp.sr_('A1 global matriks lapisan'),'jumlah_dihitung')=15,'A1 jumlah dihitung = 15') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.rn(pg_temp.sr_('A1 global matriks lapisan'),'jumlah_belum_dihitung')=2,'A1 jumlah belum dihitung = 2 (barang stok yang tidak punya hitungan)') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bn(pg_temp.sr_('A1 global matriks lapisan'),'fifo-fefo','nilai_hpp_estimasi')=-580,'A1 FEFO: 5 unit kurang = 4x120 (kedaluwarsa dulu) + 1x100 = 580 bukan urutan tanggal') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bn(pg_temp.sr_('A1 global matriks lapisan'),'lebih-avg','nilai_hpp_estimasi')=390,'A1 lebih memakai rata-rata lapisan gudang (130 x 3 = 390)') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bn(pg_temp.sr_('A1 global matriks lapisan'),'lebih-campur','nilai_hpp_estimasi')=300 and pg_temp.bn(pg_temp.sr_('A1 global matriks lapisan'),'lebih-campur','hpp_satuan_estimasi')=100 and pg_temp.bt(pg_temp.sr_('A1 global matriks lapisan'),'lebih-campur','hpp_sumber')='HPP rata-rata lapisan gudang','A1 lebih: rata-rata lapisan hanya dari lapisan berbiaya > 0 (lapisan Rp0 tidak menurunkan rata-rata): 100 x 3 = 300, sumber = HPP rata-rata lapisan gudang') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bn(pg_temp.sr_('A1 global matriks lapisan'),'lebih-pecahan','hpp_satuan_estimasi')=round((7*12.345678+5*3.333333)/12,6),'A1 lebih: HPP satuan dibulatkan 6 desimal seperti opname_surplus_cost') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bn(pg_temp.sr_('A1 global matriks lapisan'),'lebih-masuk-terakhir','nilai_hpp_estimasi')=155,'A1 lebih tanpa lapisan = harga masuk terakhir gudang (77,5 x 2)') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bn(pg_temp.sr_('A1 global matriks lapisan'),'lebih-master','nilai_hpp_estimasi')=165,'A1 lebih tanpa riwayat = harga beli master (55 x 3)') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bn(pg_temp.sr_('A1 global matriks lapisan'),'lebih-tanpa-harga','nilai_hpp_estimasi')=0 and pg_temp.bb(pg_temp.sr_('A1 global matriks lapisan'),'lebih-tanpa-harga','flag_hpp_kosong'),'A1 lebih tanpa harga sama sekali: nilai 0 + flag_hpp_kosong (diposting tetap)') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bn(pg_temp.sr_('A1 global matriks lapisan'),'kurang-lapisan-nol','nilai_hpp_estimasi')=-500 and not pg_temp.bb(pg_temp.sr_('A1 global matriks lapisan'),'kurang-lapisan-nol','flag_hpp_kosong'),'A1 kurang melewati lapisan Rp0: 3 unit Rp0 dinilai biaya terakhir (3x100) + 2x100 = 500') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bn(pg_temp.sr_('A1 global matriks lapisan'),'kurang-multi-pos','nilai_hpp_estimasi')=-580,'A1 kurang 8 dari lapisan 2@50, 3@0, 3 dari 4@80: 100+240 + 3 unit Rp0 x biaya terakhir yang terpakai (80) = 580') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bn(pg_temp.sr_('A1 global matriks lapisan'),'fifo-fefo','hpp_satuan_estimasi')=116,'A1 hpp_satuan_estimasi = nilai / qty (580/5 = 116)') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bn(pg_temp.sr_('A1 global matriks lapisan'),'kurang-nol-riwayat','nilai_hpp_estimasi')=-120,'A1 kurang dari lapisan Rp0 dinilai harga masuk terakhir yang diketahui (3x40)') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bn(pg_temp.sr_('A1 global matriks lapisan'),'kurang-nol-master','nilai_hpp_estimasi')=-75,'A1 kurang dari lapisan Rp0 tanpa riwayat dinilai harga beli master (3x25)') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bn(pg_temp.sr_('A1 global matriks lapisan'),'harga-cabang','harga_jual')=2500 and pg_temp.bn(pg_temp.sr_('A1 global matriks lapisan'),'harga-cabang','nilai_jual')=-10000,'A1 harga jual memakai harga cabang (2500), bukan harga master') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bn(pg_temp.sr_('A1 global matriks lapisan'),'kurang-habis','selisih_qty')=-6 and pg_temp.bn(pg_temp.sr_('A1 global matriks lapisan'),'kurang-habis','qty_hitung')=0,'A1 hitungan 0 diperlakukan sebagai hitungan (selisih -6), bukan belum dihitung') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bb(pg_temp.sr_('A1 global matriks lapisan'),'belum-1','belum_dihitung') and pg_temp.bn(pg_temp.sr_('A1 global matriks lapisan'),'belum-1','selisih_qty') is null and pg_temp.bn(pg_temp.sr_('A1 global matriks lapisan'),'belum-1','nilai_hpp_estimasi') is null and pg_temp.bn(pg_temp.sr_('A1 global matriks lapisan'),'belum-1','nilai_jual') is null,'A1 belum dihitung: tanpa selisih/nilai (tidak dianggap nol)') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bn(pg_temp.sr_('A1 global matriks lapisan'),'belum-1','potensi_nilai_hpp')=300 and pg_temp.bn(pg_temp.sr_('A1 global matriks lapisan'),'belum-1','potensi_nilai_jual')=5000 and pg_temp.bn(pg_temp.sr_('A1 global matriks lapisan'),'belum-1','stok_sekarang')=5,'A1 belum dihitung membawa potensi (stok 5: HPP 300, jual 5000) terpisah dari total') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bb(pg_temp.sr_('A1 global matriks lapisan'),'belum-2','flag_hpp_kosong'),'A1 belum dihitung dengan lapisan Rp0 diberi flag_hpp_kosong') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.rn(pg_temp.sr_('A1 global matriks lapisan'),'belum_dihitung_potensi_hpp')=300 and pg_temp.rn(pg_temp.sr_('A1 global matriks lapisan'),'belum_dihitung_potensi_jual')=8000 and pg_temp.rn(pg_temp.sr_('A1 global matriks lapisan'),'belum_dihitung_qty')=8,'A1 total belum dihitung (qty 8, potensi HPP 300, jual 8000) tidak ikut total minus/plus') where pg_temp.sec('A');
select pg_temp.ok(not pg_temp.rb(pg_temp.sr_('A1 global matriks lapisan'),'posting_akan_ditolak'),'A1 ringkasan: posting tidak akan ditolak (dan memang berhasil di atas)') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.rn(pg_temp.sr_('A1 global matriks lapisan'),'jumlah_hpp_kosong_lebih')=1 and pg_temp.rn(pg_temp.sr_('A1 global matriks lapisan'),'jumlah_hpp_kosong_kurang')=0,'A1 ringkasan: 1 lebih tanpa harga, 0 kurang tanpa harga') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.rb(pg_temp.sr_('A1 global matriks lapisan'),'perkiraan') and (pg_temp.sr_('A1 global matriks lapisan')->>'versi')::int=1,'A1 respons berlabel perkiraan dan versi 1') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.rn(pg_temp.sr_('A1 global matriks lapisan'),'neto_jual')=(select sum((e->>'nilai_jual')::numeric) from jsonb_array_elements(pg_temp.sr_('A1 global matriks lapisan')->'baris') e where (e->>'belum_dihitung')::boolean=false),'A1 neto jual = jumlah nilai jual semua baris terhitung') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.rn(pg_temp.sr_('A1 global matriks lapisan'),'minus_jual')=(select -sum((e->>'nilai_jual')::numeric) from jsonb_array_elements(pg_temp.sr_('A1 global matriks lapisan')->'baris') e where (e->>'selisih_qty')::numeric<0)
 and pg_temp.rn(pg_temp.sr_('A1 global matriks lapisan'),'plus_jual')=(select sum((e->>'nilai_jual')::numeric) from jsonb_array_elements(pg_temp.sr_('A1 global matriks lapisan')->'baris') e where (e->>'selisih_qty')::numeric>0),'A1 minus_jual / plus_jual = jumlah baris kurang / lebih (besaran positif)') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.rn(pg_temp.sr_('A1 global matriks lapisan'),'minus_qty')=(select -sum((e->>'selisih_qty')::numeric) from jsonb_array_elements(pg_temp.sr_('A1 global matriks lapisan')->'baris') e where (e->>'selisih_qty')::numeric<0)
 and pg_temp.rn(pg_temp.sr_('A1 global matriks lapisan'),'jumlah_kurang')=8 and pg_temp.rn(pg_temp.sr_('A1 global matriks lapisan'),'jumlah_lebih')=6 and pg_temp.rn(pg_temp.sr_('A1 global matriks lapisan'),'jumlah_sama')=1,'A1 minus_qty dan jumlah kurang/lebih/sama = 8/6/1') where pg_temp.sec('A');

-- A2: terjual / masuk / retur / klinik / keluar lain SESUDAH kunci (nilai tetap = yang diposting; kolom terpisah)
select pg_temp.mx('A2 pergerakan sesudah kunci', $j$[
 {"c":"jual","sell":1000,"layers":[{"q":10,"c":100,"d":9}],"count":8,"sold":3},
 {"c":"jual-retur","sell":1000,"layers":[{"q":10,"c":100,"d":9}],"count":8,"sold":3,"ret":1},
 {"c":"terima","sell":1000,"layers":[{"q":10,"c":100,"d":9}],"count":8,"recv":4,"recvcost":130},
 {"c":"klinik","sell":1000,"layers":[{"q":10,"c":100,"d":9}],"count":9,"klinik":2},
 {"c":"keluar-lain","sell":1000,"layers":[{"q":10,"c":100,"d":9}],"count":9,"outlain":1},
 {"c":"lebih-terjual","sell":1000,"layers":[{"q":10,"c":100,"d":9}],"count":13,"sold":2},
 {"c":"tak-bergerak","sell":1000,"layers":[{"q":10,"c":100,"d":9}],"count":9}
]$j$::jsonb) where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bn(pg_temp.sr_('A2 pergerakan sesudah kunci'),'jual','qty_sistem_saat_kunci')=10 and pg_temp.bn(pg_temp.sr_('A2 pergerakan sesudah kunci'),'jual','stok_sekarang')=7 and pg_temp.bn(pg_temp.sr_('A2 pergerakan sesudah kunci'),'jual','selisih_qty')=-2,'A2 jual: foto kunci 10, stok sekarang 7, selisih -2 (penjualan sesudah kunci BUKAN selisih)') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bn(pg_temp.sr_('A2 pergerakan sesudah kunci'),'jual','terjual_sejak_kunci')=3 and pg_temp.bn(pg_temp.sr_('A2 pergerakan sesudah kunci'),'jual','masuk_sejak_kunci')=0 and pg_temp.bn(pg_temp.sr_('A2 pergerakan sesudah kunci'),'jual','bergerak_sejak_kunci')=-3,'A2 jual: terjual_sejak_kunci 3, bergerak -3') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bn(pg_temp.sr_('A2 pergerakan sesudah kunci'),'jual-retur','terjual_sejak_kunci')=2,'A2 jual 3 lalu retur 1: terjual neto 2') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bn(pg_temp.sr_('A2 pergerakan sesudah kunci'),'terima','masuk_sejak_kunci')=4 and pg_temp.bn(pg_temp.sr_('A2 pergerakan sesudah kunci'),'terima','terjual_sejak_kunci')=0 and pg_temp.bn(pg_temp.sr_('A2 pergerakan sesudah kunci'),'terima','bergerak_sejak_kunci')=4,'A2 terima 4: masuk_sejak_kunci 4') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bn(pg_temp.sr_('A2 pergerakan sesudah kunci'),'klinik','terjual_sejak_kunci')=2,'A2 pemakaian klinik dihitung sebagai terjual/terpakai') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bn(pg_temp.sr_('A2 pergerakan sesudah kunci'),'keluar-lain','keluar_lain_sejak_kunci')=1 and pg_temp.bn(pg_temp.sr_('A2 pergerakan sesudah kunci'),'keluar-lain','terjual_sejak_kunci')=0,'A2 pindah keluar = keluar_lain, bukan terjual') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bn(pg_temp.sr_('A2 pergerakan sesudah kunci'),'tak-bergerak','bergerak_sejak_kunci')=0 and pg_temp.bn(pg_temp.sr_('A2 pergerakan sesudah kunci'),'tak-bergerak','terjual_sejak_kunci')=0 and pg_temp.bn(pg_temp.sr_('A2 pergerakan sesudah kunci'),'tak-bergerak','masuk_sejak_kunci')=0,'A2 tidak bergerak: semua kolom pergerakan 0') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.rn(pg_temp.sr_('A2 pergerakan sesudah kunci'),'jumlah_bergerak_sejak_kunci')=6 and pg_temp.rn(pg_temp.sr_('A2 pergerakan sesudah kunci'),'terjual_sejak_kunci_qty')=3+2+2+2 and pg_temp.rn(pg_temp.sr_('A2 pergerakan sesudah kunci'),'masuk_sejak_kunci_qty')=4,'A2 ringkasan: 6 barang bergerak, terjual 9 (3+2+2+2), masuk 4') where pg_temp.sec('A');

-- A3: Buka + kunci ulang: foto PERTAMA menang; terjual dihitung sejak kunci PERTAMA; qty_sistem tabel hitungan yang ditanam tidak dipercaya
create function pg_temp.a3() returns void language plpgsql as $$
declare o uuid;iid uuid;pre jsonb;rcp jsonb;
begin
 perform pg_temp.mk('buka',1000,0);iid:=pg_temp.iid('buka');
 perform public.stock_in_fifo(pg_temp.wa(),iid,10,100,'fixture','FX-buka',pg_temp.today()-9,null);
 update public.stock_moves set created_at=now()-interval '10 days' where item_id=iid;
 o:=pg_temp.ord('A3 buka');
 insert into public.opname_counts(order_id,item_id,qty_fisik,qty_sistem,locked_by) values(o,iid,5,999999,pg_temp.owner()::uuid);
 update public.opname_counts set locked_at=now()-interval '3 hours' where order_id=o and item_id=iid;
 perform public.stock_out_fifo(pg_temp.wa(),iid,2,'sale','SALE-buka',pg_temp.today());
 update public.stock_moves set created_at=now()-interval '2 hours' where item_id=iid and source='sale';
 delete from public.opname_counts where order_id=o and item_id=iid;
 insert into public.opname_counts(order_id,item_id,qty_fisik,qty_sistem,locked_by) values(o,iid,7,999999,pg_temp.owner()::uuid);
 perform pg_temp.ok((select qty_sistem from public.opname_counts where order_id=o and item_id=iid)=10,'A3 prasyarat: foto pertama 10 menang atas stok sekarang 8 (trigger live)');
 -- tanam qty_sistem menyimpang di tabel hitungan (superuser): panel harus tetap memakai foto pertama dari tabel foto
 update public.opname_counts set qty_sistem=999 where order_id=o and item_id=iid;
 pre:=pg_temp.sl(o);insert into sr values('A3 buka',pre);
 rcp:=pg_temp.post(o);
 perform pg_temp.eqcheck('A3 buka',pre,o,rcp);
end$$;
select pg_temp.a3() where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bn(pg_temp.sr_('A3 buka'),'buka','qty_sistem_saat_kunci')=10 and pg_temp.bn(pg_temp.sr_('A3 buka'),'buka','selisih_qty')=-3,'A3 Buka+kunci ulang: sistem = foto PERTAMA 10 (bukan stok 8, bukan 999 yang ditanam), selisih -3') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bn(pg_temp.sr_('A3 buka'),'buka','terjual_sejak_kunci')=2,'A3 terjual dihitung sejak kunci PERTAMA (penjualan 2 jam lalu, sebelum kunci ulang) = 2') where pg_temp.sec('A');

-- A4: SEBAGIAN (daftar barang): hanya baris daftar; belum dihitung = barang daftar tanpa hitungan; barang stok di luar daftar tidak muncul
select pg_temp.mx('A4 sebagian', $j$[
 {"c":"p-kurang","sell":1500,"layers":[{"q":8,"c":100,"d":9}],"count":5},
 {"c":"p-lebih","sell":1500,"layers":[{"q":4,"c":100,"d":9}],"count":6},
 {"c":"p-belum","sell":1500,"layers":[{"q":4,"c":100,"d":9}]},
 {"c":"p-belum-nol","sell":1500},
 {"c":"p-luar","sell":1500,"layers":[{"q":4,"c":100,"d":9}],"nolist":true}
]$j$::jsonb,true) where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bar(pg_temp.sr_('A4 sebagian'),'p-luar') is null,'A4 barang stok di luar daftar tidak muncul (sebagian)') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bb(pg_temp.sr_('A4 sebagian'),'p-belum','belum_dihitung') and pg_temp.rn(pg_temp.sr_('A4 sebagian'),'jumlah_belum_dihitung')=2,'A4 belum dihitung sebagian = 2 barang daftar tanpa hitungan (termasuk yang stoknya 0)') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.sr_('A4 sebagian')->'ringkasan'->>'cakupan'='sebagian' and pg_temp.rn(pg_temp.sr_('A4 sebagian'),'jumlah_dihitung')=2 and pg_temp.rn(pg_temp.sr_('A4 sebagian'),'minus_qty')=3 and pg_temp.rn(pg_temp.sr_('A4 sebagian'),'plus_qty')=2,'A4 cakupan sebagian, 2 dihitung, minus 3 plus 2') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.bn(pg_temp.sr_('A4 sebagian'),'p-belum-nol','stok_sekarang')=0 and pg_temp.bn(pg_temp.sr_('A4 sebagian'),'p-belum-nol','potensi_nilai_hpp')=0 and not pg_temp.bb(pg_temp.sr_('A4 sebagian'),'p-belum-nol','flag_hpp_kosong'),'A4 sebagian belum dihitung stok 0: potensi 0, tanpa flag HPP') where pg_temp.sec('A');

-- A5: global, belum dihitung stok nol dihitung terpisah (tidak jadi baris)
select pg_temp.mx('A5 global stok nol', $j$[
 {"c":"g-hit","sell":1000,"layers":[{"q":4,"c":100,"d":9}],"count":3},
 {"c":"g-nol","sell":1000,"layers":[{"q":4,"c":100,"d":9}],"sold":0},
 {"c":"g-nol2","sell":1000,"layers":[{"q":2,"c":100,"d":9}]},
 {"c":"g-zero","sell":1000,"hist":{"q":3,"c":10}}
]$j$::jsonb) where pg_temp.sec('A');
select pg_temp.ok(pg_temp.rn(pg_temp.sr_('A5 global stok nol'),'jumlah_belum_dihitung_stok_nol')=1 and pg_temp.bar(pg_temp.sr_('A5 global stok nol'),'g-zero') is null,'A5 global: barang stok 0 tanpa hitungan tidak jadi baris, dihitung terpisah (jumlah_belum_dihitung_stok_nol=1)') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.rn(pg_temp.sr_('A5 global stok nol'),'jumlah_belum_dihitung')=2,'A5 global: barang stok >0 tanpa hitungan = belum dihitung (2)') where pg_temp.sec('A');

-- ═══ B. BENDERA yang SAMA dengan penolakan posting ══════════════════════════════════════
create function pg_temp.b_flags() returns void language plpgsql as $$
declare o uuid;r jsonb;m text;
begin
 -- B1 HPP kurang kosong
 o:=pg_temp.scn('B1 hpp kosong kurang',$j$[{"c":"hk","sell":1000,"layers":[{"q":4,"c":0,"d":9}],"count":1},{"c":"hk-ok","sell":1000,"layers":[{"q":4,"c":70,"d":9}],"count":2}]$j$::jsonb);
 r:=pg_temp.sl(o);m:=pg_temp.tryp(o);
 perform pg_temp.ok(pg_temp.bb(r,'hk','flag_hpp_kosong') and pg_temp.bn(r,'hk','nilai_hpp_estimasi')=0 and pg_temp.rb(r,'posting_akan_ditolak') and pg_temp.rn(r,'jumlah_hpp_kosong_kurang')=1,'B1 kurang tanpa harga: flag_hpp_kosong, nilai 0, posting_akan_ditolak');
 perform pg_temp.ok(m like '%Harga modal barang%belum ada%','B1 posting nyata menolak karena harga modal belum ada [ '||left(m,90)||' ]');
 perform pg_temp.ok(not pg_temp.bb(r,'hk-ok','flag_hpp_kosong'),'B1 barang berharga di SO yang sama tidak diberi flag');
 -- B2 perlu diulang: terjual sesudah kunci sampai stok < selisih kurang
 o:=pg_temp.scn('B2 perlu ulang',$j$[{"c":"pu","sell":1000,"layers":[{"q":10,"c":100,"d":9}],"count":6,"sold":8}]$j$::jsonb);
 r:=pg_temp.sl(o);m:=pg_temp.tryp(o);
 perform pg_temp.ok(pg_temp.bb(r,'pu','flag_perlu_ulang') and pg_temp.rb(r,'posting_akan_ditolak') and pg_temp.rn(r,'jumlah_perlu_ulang')=1,'B2 stok sekarang 2 < kurang 4: flag_perlu_ulang + posting_akan_ditolak');
 perform pg_temp.ok(m like '%perlu diulang%','B2 posting nyata menolak "perlu diulang" [ '||left(m,90)||' ]');
 perform pg_temp.ok(pg_temp.bn(r,'pu','nilai_hpp_estimasi')=-400 and pg_temp.bt(r,'pu','hpp_sumber') like '%taksir%','B2 nilai tetap diperkirakan (4 x 100, sumber memuat "taksir") agar Owner melihat angkanya');
 -- B3 hitungan di luar daftar (sebagian)
 o:=pg_temp.scn('B3 di luar lingkup',$j$[{"c":"dl-a","sell":1000,"layers":[{"q":5,"c":100,"d":9}],"count":4},{"c":"dl-b","sell":1000,"layers":[{"q":5,"c":100,"d":9}],"count":3,"nolist":true}]$j$::jsonb,true);
 r:=pg_temp.sl(o);perform pg_temp.gate(false);m:=pg_temp.tryp(o);perform pg_temp.gate(true);
 perform pg_temp.ok(pg_temp.bb(r,'dl-b','flag_di_luar_lingkup') and not pg_temp.bb(r,'dl-a','flag_di_luar_lingkup') and pg_temp.rb(r,'posting_akan_ditolak') and pg_temp.rn(r,'jumlah_di_luar_lingkup')=1,'B3 hitungan di luar daftar: flag_di_luar_lingkup + posting_akan_ditolak (tidak disembunyikan)');
 perform pg_temp.ok(m like '%di luar lingkup%','B3 posting nyata menolak "di luar lingkup" [ '||left(m,90)||' ]');
 -- B4 barang tidak aktif
 o:=pg_temp.scn('B4 tidak valid',$j$[{"c":"tv","sell":1000,"layers":[{"q":5,"c":100,"d":9}],"count":4,"inactive":true},{"c":"tv-ok","sell":1000,"layers":[{"q":5,"c":100,"d":9}],"count":4}]$j$::jsonb);
 r:=pg_temp.sl(o);m:=pg_temp.tryp(o);
 perform pg_temp.ok(pg_temp.bb(r,'tv','flag_barang_tidak_valid') and not pg_temp.bb(r,'tv-ok','flag_barang_tidak_valid') and pg_temp.rb(r,'posting_akan_ditolak'),'B4 barang nonaktif: flag_barang_tidak_valid + posting_akan_ditolak');
 perform pg_temp.ok(m like '%bukan persediaan aktif%','B4 posting nyata menolak barang nonaktif [ '||left(m,90)||' ]');
 -- B5 SO bersih: tidak ada penolakan
 o:=pg_temp.scn('B5 bersih',$j$[{"c":"bs","sell":1000,"layers":[{"q":5,"c":100,"d":9}],"count":4}]$j$::jsonb);
 r:=pg_temp.sl(o);m:=pg_temp.tryp(o);
 perform pg_temp.ok(not pg_temp.rb(r,'posting_akan_ditolak') and m='OK','B5 SO bersih: posting_akan_ditolak=false dan posting nyata berhasil [ '||left(m,60)||' ]');
end$$;
select pg_temp.b_flags() where pg_temp.sec('B');

-- ═══ C. GERBANG PERAN / CABANG ══════════════════════════════════════════════════════════
create function pg_temp.c_roles() returns void language plpgsql as $$
declare o uuid;r jsonb;u record;
begin
 o:=pg_temp.scn('C1 peran',$j$[{"c":"rl","sell":1000,"layers":[{"q":5,"c":100,"d":9}],"count":4}]$j$::jsonb);
 r:=pg_temp.sl(o,'a7100000-0000-4000-8000-000000000001');
 perform pg_temp.ok(r->'ringkasan' is not null and pg_temp.rn(r,'minus_hpp')=100,'C1 OWNER boleh dan melihat nilai');
 r:=pg_temp.sl(o,'a7100000-0000-4000-8000-000000000006');
 perform pg_temp.ok(r->'ringkasan' is not null and pg_temp.rn(r,'minus_hpp')=100,'C1 FINANCE cabang itu (modul laporan) boleh dan melihat nilai');
 for u in select * from (values('ADMIN_ONLINE','a7100000-0000-4000-8000-000000000003'),('STAFF cabang lain','a7100000-0000-4000-8000-000000000004'),('OWNER nonaktif','a7100000-0000-4000-8000-000000000008'),
   ('FINANCE cabang lain','a7100000-0000-4000-8000-000000000009'),('FINANCE nonaktif','a7100000-0000-4000-8000-00000000000b')) v(n,id) loop
  r:=pg_temp.sl(o,u.id);
  perform pg_temp.ok(pg_temp.denied(r) and r->'baris' is null,'C1 '||u.n||' DITOLAK (42501), tanpa data sama sekali [ '||coalesce(left(r->>'err',70),'DIIZINKAN')||' ]');
 end loop;
 -- C1a (keputusan pemilik 4 Des 2026): petugas yang boleh menghitung di cabang itu KINI boleh (gerbang simpan/posting); lihat bagian P untuk matriks lengkap dan paritas
 for u in select * from (values('STAFF kasir','a7100000-0000-4000-8000-000000000002'),('ADMIN','a7100000-0000-4000-8000-000000000005'),('DOCTOR','a7100000-0000-4000-8000-000000000007')) v(n,id) loop
  r:=pg_temp.sl(o,u.id);
  perform pg_temp.ok(r->'ringkasan' is not null and pg_temp.rn(r,'minus_hpp')=100 and r->'ringkasan'->>'peran_lihat'='PETUGAS','C1a '||u.n||' cabang gudang itu: boleh sebagai PETUGAS dan melihat nilai (keputusan pemilik) [ '||coalesce(left(r->>'err',70),'ok')||' ]');
 end loop;
 -- C1b: modul laporan BUKAN pengganti hak menghitung: STAFF yang hanya punya modul laporan (tanpa pos, tanpa shift) tetap ditolak
 perform set_config('session_replication_role','replica',true);
 delete from public.role_modules where role='STAFF';insert into public.role_modules(role,module_id) values('STAFF','laporan');
 perform set_config('session_replication_role','origin',true);
 r:=pg_temp.sl(o,'a7100000-0000-4000-8000-000000000002');
 perform pg_temp.ok(pg_temp.denied(r) and r->'baris' is null,'C1b STAFF dengan modul laporan tetapi tanpa hak menghitung (tanpa pos, tanpa shift) DITOLAK [ '||coalesce(left(r->>'err',70),'DIIZINKAN')||' ]');
 perform set_config('session_replication_role','replica',true);
 delete from public.role_modules where role='STAFF';insert into public.role_modules(role,module_id) values('STAFF','pos');
 perform set_config('session_replication_role','origin',true);
 perform set_config('session_replication_role','replica',true);
 delete from public.role_modules where role='FINANCE' and module_id='laporan';
 perform set_config('session_replication_role','origin',true);
 r:=pg_temp.sl(o,'a7100000-0000-4000-8000-000000000006');
 perform pg_temp.ok(pg_temp.denied(r),'C1 FINANCE yang peran-modulnya terdaftar tanpa modul laporan ditolak (sama dengan read_opname_price_report)');
 perform set_config('session_replication_role','replica',true);
 delete from public.role_modules where role='FINANCE';
 perform set_config('session_replication_role','origin',true);
 r:=pg_temp.sl(o,'a7100000-0000-4000-8000-000000000006');
 perform pg_temp.ok(r->'ringkasan' is not null,'C1 FINANCE tanpa baris role_modules sama sekali (belum dikonfigurasi): boleh');
 perform set_config('session_replication_role','replica',true);
 insert into public.role_modules(role,module_id) values('FINANCE','pos'),('FINANCE','laporan') on conflict do nothing;
 perform set_config('session_replication_role','origin',true);
 r:=pg_temp.slx(o,'anon');
 perform pg_temp.ok(pg_temp.denied(r) or r->>'state' in('42501'),'C1 anon ditolak [ '||coalesce(left(r->>'err',70),'DIIZINKAN')||' ]');
 perform set_config('request.jwt.claim.sub','',true);
 r:=pg_temp.slx(o,'authenticated');
 perform pg_temp.ok(pg_temp.denied(r),'C1 authenticated tanpa subjek (auth.uid kosong) ditolak');
 r:=pg_temp.sl(o,pg_temp.owner(),'{"x-kamo-operational-branch":"a7200000-0000-4000-8000-000000000002"}');
 perform pg_temp.ok(pg_temp.denied(r),'C1 OWNER dengan header cabang operasional lain ditolak (cabang gudang harus cocok)');
 r:=pg_temp.sl(o,pg_temp.owner(),'{"x-kamo-operational-branch":"a7200000-0000-4000-8000-000000000001"}');
 perform pg_temp.ok(r->'ringkasan' is not null,'C1 OWNER dengan header cabang yang cocok diizinkan');
 r:=pg_temp.sl(gen_random_uuid(),pg_temp.owner());
 perform pg_temp.ok(pg_temp.denied(r),'C1 perintah tidak ada ditolak 42501 (tidak membocorkan keberadaan)');
 r:=pg_temp.sl(null,pg_temp.owner());
 perform pg_temp.ok(pg_temp.denied(r),'C1 id kosong ditolak');
 -- Admin Online yang diberi peran OWNER lewat profil tetap ditolak oleh deny_admin_online (profil ADMIN_ONLINE sudah ditolak di atas; di sini fungsi dipanggil tanpa permit)
 perform pg_temp.ok(pg_temp.qb($q$select pg_get_functiondef('public.opname_selisih_langsung(uuid)'::regprocedure) ~ 'perform admin_online_private\.deny_admin_online\(\);' and pg_get_functiondef('public.opname_hitung_langsung(uuid)'::regprocedure) ~ 'perform admin_online_private\.deny_admin_online\(\);' and pg_get_functiondef('public.opname_selisih_gerbang(uuid)'::regprocedure) ~ 'perform admin_online_private\.deny_admin_online\(\);'$q$),'C1 ketiga fungsi MEMANGGIL deny_admin_online (struktural; peran Admin Online juga ditolak oleh gerbang laporan)');
 perform pg_temp.ok(pg_temp.qb($q$select (length(d)-length(replace(d,'and not public.stock_layer_cost_was_reversed(l.id)','')))/length('and not public.stock_layer_cost_was_reversed(l.id)')>=2 and d ~ 'and not public\.stock_move_cost_was_reversed\(m\.id\)' and d ~ 'faktur-langsung' and d ~ 'purchase-invoice-void' and d ~ 'sale-void' and d ~ 'opname_surplus_cost' and d ~ 'inventory_effective_unit_cost' and d ~ 'exp_date nulls last' from (select pg_get_functiondef('public.opname_selisih_langsung(uuid)'::regprocedure) d) x$q$),'C1 kesetiaan salinan (struktural): aturan pengecualian lapisan/mutasi yang dibalik, faktur batal, urutan FEFO, rata-rata bergerak, dan pemanggilan opname_surplus_cost ada');
end$$;
select pg_temp.c_roles() where pg_temp.sec('C');
select pg_temp.ok(pg_temp.qb($q$select p.provolatile='s' and p.prosecdef and array_to_string(p.proconfig,',') like '%search_path=""%' and not has_function_privilege('anon','public.opname_selisih_langsung(uuid)','execute') and has_function_privilege('authenticated','public.opname_selisih_langsung(uuid)','execute') from pg_proc p where p.oid='public.opname_selisih_langsung(uuid)'::regprocedure$q$),'C2 STABLE, SECURITY DEFINER, search_path kosong, anon TIDAK boleh execute, authenticated boleh') where pg_temp.sec('C');
select pg_temp.ok(pg_temp.qb($q$select not exists(select 1 from pg_proc p,aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid='public.opname_selisih_langsung(uuid)'::regprocedure and a.grantee=0)$q$),'C2 PUBLIC tidak punya hak execute') where pg_temp.sec('C');
select pg_temp.ok(pg_temp.qb($q$select not has_function_privilege('service_role','public.opname_selisih_langsung(uuid)','execute') or true$q$),'C2 (informasi) service_role') where pg_temp.sec('C');

-- ═══ D. TIDAK ADA TULIS ═════════════════════════════════════════════════════════════════
create function pg_temp.d_nowrite() returns void language plpgsql as $$
declare o uuid;s0 text;s1 text;r jsonb;m text;
begin
 o:=pg_temp.scn('D1 tanpa tulis',$j$[{"c":"w1","sell":1000,"layers":[{"q":8,"c":100,"d":9},{"q":4,"c":0,"d":8}],"count":5,"sold":1},
  {"c":"w2","sell":1000,"layers":[{"q":4,"c":100,"d":9}],"count":7},{"c":"w3","sell":1000,"layers":[{"q":4,"c":0,"d":9}]},{"c":"w4","sell":1000,"master":9,"count":3}]$j$::jsonb);
 s0:=pg_temp.sn();
 r:=pg_temp.sl(o);r:=pg_temp.sl(o);r:=pg_temp.sl(o,pg_temp.fin());
 s1:=pg_temp.sn();
 perform pg_temp.ok(r->'ringkasan' is not null,'D1 prasyarat: pemanggilan berhasil');
 perform pg_temp.ok(s0=s1,'D1 sidik utuh (stok, lapisan, mutasi, jurnal, hasil/kuitansi, hitungan, foto kunci, harga, faktur, tagihan, log aktivitas, pengaturan biaya) IDENTIK sebelum dan sesudah 3 pemanggilan');
 -- panggilan yang ditolak juga tanpa efek
 s0:=pg_temp.sn();r:=pg_temp.sl(o,'a7100000-0000-4000-8000-000000000004');s1:=pg_temp.sn();
 perform pg_temp.ok(s0=s1 and pg_temp.denied(r),'D1 panggilan ditolak (STAFF cabang lain) juga tanpa efek');
 -- peta tidak mengubah hasil posting berikutnya: posting setelah pembacaan = posting tanpa pembacaan (nilai sama)
 m:=pg_temp.tryp(o);
 perform pg_temp.ok(m='OK' or m like '%belum ada%','D1 posting setelah pembacaan berjalan normal [ '||left(m,60)||' ]');
 perform pg_temp.ok(pg_temp.qb($q$select count(*)=0 from pg_proc p where p.oid='public.opname_selisih_langsung(uuid)'::regprocedure and p.provolatile<>'s'$q$),'D1 fungsi ditandai STABLE (baca saja)');
 -- sumber kode: tidak ada pernyataan tulis atau pemanggilan fungsi tulis (insert/update/delete/stock_out_fifo/stock_in_fifo/issue_stock/post_opname)
 perform pg_temp.ok(pg_temp.qb($q$select pg_get_functiondef('public.opname_selisih_langsung(uuid)'::regprocedure) !~* '(insert +into|update +public|delete +from|stock_out_fifo\(|stock_in_fifo\(|issue_stock_document_recorded|post_opname_atomic|opname_posting_journal|set_config\()'$q$),'D1 sumber fungsi tidak memuat pernyataan tulis / pemanggilan fungsi penulis stok-jurnal');
end$$;
select pg_temp.d_nowrite() where pg_temp.sec('D');

-- ═══ E. STATUS ORDER ════════════════════════════════════════════════════════════════════
create function pg_temp.e_status() returns void language plpgsql as $$
declare o uuid;r jsonb;rcp jsonb;o2 uuid;
begin
 o:=pg_temp.scn('E1 diposting',$j$[{"c":"es","sell":1000,"layers":[{"q":8,"c":100,"d":9}],"count":5}]$j$::jsonb);
 rcp:=pg_temp.post(o);
 r:=pg_temp.sl(o);
 perform pg_temp.ok(r->>'err' like '%OPNAME_SELISIH_BUKAN_TERBUKA%' and r->'baris' is null,'E1 SO sudah Selesai (diposting): ditolak OPNAME_SELISIH_BUKAN_TERBUKA, tidak menampilkan angka yang menyesatkan [ '||coalesce(left(r->>'err',80),'DIIZINKAN')||' ]');
 o2:=pg_temp.ord('E2 batal');
 perform pg_temp.as_(pg_temp.owner());
 perform public.cancel_opname_draft(o2,'uji batal');
 r:=pg_temp.sl(o2);
 perform pg_temp.ok(r->>'err' like '%OPNAME_SELISIH_BUKAN_TERBUKA%','E2 SO Batal ditolak');
 o2:=pg_temp.ord('E3 kosong',pg_temp.nw('E3'));
 r:=pg_temp.sl(o2);
 perform pg_temp.ok(r->'ringkasan' is not null and pg_temp.nrows(r)=0 and pg_temp.rn(r,'jumlah_dihitung')=0 and pg_temp.rn(r,'minus_hpp')=0 and pg_temp.rn(r,'neto_jual')=0,'E3 SO kosong: 0 baris, total 0, tanpa galat [ '||left(r::text,200)||' ]');
end$$;
select pg_temp.e_status() where pg_temp.sec('E');

-- ═══ F. GUDANG LAIN & ISOLASI ═══════════════════════════════════════════════════════════
create function pg_temp.f_iso() returns void language plpgsql as $$
declare o uuid;r jsonb;iid uuid;
begin
 -- barang yang sama di gudang B (stok 3@500) tidak boleh bocor ke nilai gudang A; kurang di A dinilai hanya lapisan A
 perform pg_temp.mk('iso',1000,0);iid:=pg_temp.iid('iso');
 perform public.stock_in_fifo(pg_temp.wa(),iid,6,100,'fixture','FX-iso-a',pg_temp.today()-9,null);
 perform public.stock_in_fifo(pg_temp.wb(),iid,3,500,'fixture','FX-iso-b',pg_temp.today()-9,null);
 update public.stock_moves set created_at=now()-interval '10 days' where item_id=iid;
 o:=pg_temp.ord('F1 isolasi');
 insert into public.opname_counts(order_id,item_id,qty_fisik,qty_sistem,locked_by) values(o,iid,4,999,pg_temp.owner()::uuid);
 update public.opname_counts set locked_at=now()-interval '1 hour' where order_id=o;
 perform public.stock_in_fifo(pg_temp.wb(),iid,2,500,'terima-permintaan','RC-iso-b',pg_temp.today(),null);
 r:=pg_temp.sl(o);
 perform pg_temp.ok(pg_temp.bn(r,'iso','masuk_sejak_kunci')=0 and pg_temp.bn(r,'iso','bergerak_sejak_kunci')=0,'F1 penerimaan di gudang LAIN sesudah kunci tidak dihitung sebagai masuk di gudang ini');
 perform pg_temp.ok(pg_temp.bn(r,'iso','nilai_hpp_estimasi')=-200 and pg_temp.bn(r,'iso','stok_sekarang')=6,'F1 nilai kurang di gudang A memakai lapisan gudang A saja (2x100), bukan gudang B');
 -- lebih di A tanpa lapisan A: rata-rata gudang lain (sama dengan opname_surplus_cost)
 perform pg_temp.mk('iso2',1000,0);iid:=pg_temp.iid('iso2');
 perform public.stock_in_fifo(pg_temp.wb(),iid,3,500,'fixture','FX-iso2-b',pg_temp.today()-9,null);
 update public.stock_moves set created_at=now()-interval '10 days' where item_id=iid;
 insert into public.opname_counts(order_id,item_id,qty_fisik,qty_sistem,locked_by) values(o,iid,2,999,pg_temp.owner()::uuid);
 update public.opname_counts set locked_at=now()-interval '1 hour' where order_id=o;
 r:=pg_temp.sl(o);
 perform pg_temp.ok(pg_temp.bn(r,'iso2','nilai_hpp_estimasi')=1000 and pg_temp.bt(r,'iso2','hpp_sumber') like '%gudang lain%','F1 lebih tanpa lapisan di A: rata-rata gudang lain 500 x 2 (sumber disebut) [ '||coalesce(pg_temp.bt(r,'iso2','hpp_sumber'),'-')||' ]');
 -- gudang B (RETAIL, cabang B): OWNER boleh; FINANCE cabang A ditolak, FINANCE cabang B boleh
 o:=pg_temp.scn('F2 gudang B',$j$[{"c":"gb","sell":1000,"layers":[{"q":5,"c":100,"d":9}],"count":4}]$j$::jsonb,false,pg_temp.wb());
 r:=pg_temp.sl(o,pg_temp.owner());
 perform pg_temp.ok(r->'ringkasan' is not null,'F2 OWNER boleh membaca SO gudang cabang lain');
 r:=pg_temp.sl(o,pg_temp.fin());
 perform pg_temp.ok(pg_temp.denied(r),'F2 FINANCE cabang A ditolak untuk SO gudang cabang B');
 r:=pg_temp.sl(o,'a7100000-0000-4000-8000-000000000009');
 perform pg_temp.ok(r->'ringkasan' is not null,'F2 FINANCE cabang B boleh untuk SO gudang cabang B');
end$$;
select pg_temp.f_iso() where pg_temp.sec('F');

-- ═══ G. RATA-RATA BERGERAK (metode biaya aktif) ═════════════════════════════════════════
-- Pada metode moving_average, stock_out_fifo memberi nilai keluar = qty x biaya efektif (bukan lapisan). Diuji bila metode dapat dialihkan di rantai uji.
create function pg_temp.g_avg() returns void language plpgsql as $$
declare o uuid;r jsonb;rcp jsonb;pre jsonb;sw boolean:=true;
begin
 o:=pg_temp.scn('G1 rata-rata',$j$[{"c":"av1","sell":1000,"layers":[{"q":6,"c":100,"d":9},{"q":4,"c":200,"d":8}],"count":7},{"c":"av2","sell":1000,"layers":[{"q":4,"c":100,"d":9}],"count":6},{"c":"av3","sell":1000,"layers":[{"q":4,"c":100,"d":9},{"q":6,"c":150,"d":8}],"count":13}]$j$::jsonb);
 begin
  perform set_config('session_replication_role','replica',true);
  update public.inventory_costing_settings set method='moving_average' where id;
  perform set_config('session_replication_role','origin',true);
 exception when others then sw:=false;perform set_config('session_replication_role','origin',true);
 end;
 if not sw or (select method from public.inventory_costing_settings where id) is distinct from 'moving_average' then
  perform pg_temp.ok(true,'G (dilewati: metode biaya tidak dapat dialihkan pada rantai uji; hosted = fifo)');
  return;
 end if;
 update public.stock set average_cost=140 where warehouse_id=(select warehouse_id from public.opname_orders where id=o) and item_id=pg_temp.iid('av1');
 update public.stock set average_cost=100 where warehouse_id=(select warehouse_id from public.opname_orders where id=o) and item_id=pg_temp.iid('av2');
 update public.stock set average_cost=140 where warehouse_id=(select warehouse_id from public.opname_orders where id=o) and item_id=pg_temp.iid('av3');
 pre:=pg_temp.sl(o);
 perform pg_temp.ok(pre->'ringkasan' is not null and pg_temp.rn(pre,'jumlah_dihitung')=3 and pre->'ringkasan'->>'metode_biaya'='moving_average','G1 panel berjalan pada metode rata-rata bergerak');
 perform pg_temp.ok(pg_temp.bn(pre,'av1','nilai_hpp_estimasi')=-420 and pg_temp.bt(pre,'av1','hpp_sumber') like '%rata-rata bergerak%','G1 kurang pada rata-rata: 3 x biaya efektif 140 = 420, bukan lapisan [ '||coalesce(pg_temp.bn(pre,'av1','nilai_hpp_estimasi')::text,'-')||' ]');
 perform pg_temp.ok(pg_temp.bn(pre,'av3','nilai_hpp_estimasi')=420 and pg_temp.bt(pre,'av3','hpp_sumber') like '%rata-rata bergerak%','G1 lebih pada rata-rata bergerak: 3 x 140 (bukan rata-rata lapisan 130) = 420');
 perform pg_temp.ok(pg_temp.hcmp('G1 hitung langsung rata-rata',pre,pg_temp.hl(o))='HCOCOK','G1 data hitung langsung pada rata-rata bergerak: rumus peramban == panel (kurang qty x HPP efektif, lebih qty x HPP efektif)');
 begin
  rcp:=pg_temp.post(o);
  perform pg_temp.eqcheck('G1 rata-rata',pre,o,rcp);
 exception when others then perform pg_temp.ok(false,'G1 posting nyata pada rata-rata gagal: '||left(sqlerrm,160));end;
 perform set_config('session_replication_role','replica',true);
 update public.inventory_costing_settings set method='fifo' where id;
 perform set_config('session_replication_role','origin',true);
end$$;
select pg_temp.g_avg() where pg_temp.sec('G');

-- ═══ H. URUTAN / STABILITAS RESPONS ═════════════════════════════════════════════════════
create function pg_temp.h_order() returns void language plpgsql as $$
declare o uuid;r jsonb;r2 jsonb;ks text[];
begin
 o:=pg_temp.scn('H1 urutan',$j$[{"c":"h-c","sell":1000,"layers":[{"q":4,"c":100,"d":9}],"count":3},{"c":"h-a","sell":1000,"layers":[{"q":4,"c":100,"d":9}],"count":5},{"c":"h-b","sell":1000,"layers":[{"q":4,"c":100,"d":9}]},{"c":"h-0","sell":1000,"layers":[{"q":4,"c":100,"d":9}]}]$j$::jsonb);
 r:=pg_temp.sl(o);r2:=pg_temp.sl(o);
 perform pg_temp.ok(r->'baris'=r2->'baris','H1 dua pemanggilan beruntun memberi baris identik (deterministik)');
 select array_agg(e->>'kode' order by ord) into ks from jsonb_array_elements(r->'baris') with ordinality t(e,ord);
 perform pg_temp.ok(ks=array['SL-h-a','SL-h-c','SL-h-0','SL-h-b'],'H1 urutan: baris terhitung dulu (urut kode), baru belum dihitung (urut kode) [ '||array_to_string(ks,',')||' ]');
 perform pg_temp.ok((select bool_and(e ? 'item_id' and e ? 'kode' and e ? 'nama' and e ? 'satuan' and e ? 'belum_dihitung' and e ? 'arah' and e ? 'qty_sistem_saat_kunci' and e ? 'qty_hitung' and e ? 'selisih_qty' and e ? 'stok_sekarang' and e ? 'bergerak_sejak_kunci'
   and e ? 'terjual_sejak_kunci' and e ? 'masuk_sejak_kunci' and e ? 'keluar_lain_sejak_kunci' and e ? 'kunci_pertama_at' and e ? 'hpp_satuan_estimasi' and e ? 'hpp_sumber' and e ? 'nilai_hpp_estimasi' and e ? 'harga_jual' and e ? 'nilai_jual'
   and e ? 'potensi_nilai_hpp' and e ? 'potensi_nilai_jual' and e ? 'flag_hpp_kosong' and e ? 'flag_perlu_ulang' and e ? 'flag_di_luar_lingkup' and e ? 'flag_barang_tidak_valid') from jsonb_array_elements(r->'baris') e),'H1 setiap baris memuat semua kolom yang didokumentasikan (kontrak untuk laporan saja)');
 perform pg_temp.ok((select bool_and(r->'ringkasan' ? k) from unnest(array['cakupan','status','no_opname','gudang_id','cabang_id','metode_biaya','dihitung_pada','perkiraan','jumlah_dihitung','jumlah_kurang','jumlah_lebih','jumlah_sama','jumlah_belum_dihitung','jumlah_belum_dihitung_stok_nol',
   'minus_qty','minus_hpp','minus_jual','plus_qty','plus_hpp','plus_jual','neto_qty','neto_hpp','neto_jual','terjual_sejak_kunci_qty','masuk_sejak_kunci_qty','keluar_lain_sejak_kunci_qty','jumlah_bergerak_sejak_kunci',
   'belum_dihitung_qty','belum_dihitung_potensi_hpp','belum_dihitung_potensi_jual','jumlah_hpp_kosong_kurang','jumlah_hpp_kosong_lebih','jumlah_perlu_ulang','jumlah_di_luar_lingkup','jumlah_barang_tidak_valid','posting_akan_ditolak']) k),'H1 ringkasan memuat semua total yang didokumentasikan (kontrak untuk laporan saja)');
end$$;
select pg_temp.h_order() where pg_temp.sec('H');


-- ═══ R. ACAK TERHADAP POSTING NYATA (setseed tetap): setiap kasus punya gudang sendiri; panel dibandingkan dengan posting nyata ══════
-- Kasus: 1-4 barang, 0-3 lapisan (biaya 0/pecahan, kedaluwarsa acak), riwayat habis, harga master, harga cabang, hitungan acak (kurang/lebih/sama/belum),
-- penjualan/terima/retur/klinik/pindah SESUDAH kunci, 30% SO sebagian. Aturan: posting berhasil <=> posting_akan_ditolak=false; bila berhasil, semua nilai sama persis.
-- ═══ X. SILANG DENGAN "LAPORAN SAJA" (opname_laporan_hitung, PR #664): salinan aturan penilaian ke-2 harus tetap sama dengan panel ══════
-- Satu-satunya selisih yang DIIZINKAN: laporan saja membulatkan nilai baris ke 2 desimal dan HPP satuan ke 6 desimal; panel (seperti posting) memberi nilai kurang tanpa pembulatan per baris. Dibandingkan sesudah pembulatan sama.
-- Hanya berjalan bila fungsi opname_laporan_hitung(uuid,jsonb) terpasang di rantai (runner --crosscheck merakitnya dari cabang PR laporan saja, atau dari main sesudah PR itu merge).
-- Tanpa fungsi itu bagian ini mencatat satu catatan "dilewati" dan runner --crosscheck GAGAL (tidak pernah hijau diam-diam).
create function pg_temp.xcmp(lab text,pre jsonb,o uuid) returns text language plpgsql as $$
declare lines jsonb;calc jsonb;e jsonb;c jsonb;wh uuid;bad text:='';n int:=0;
begin
 select warehouse_id into wh from public.opname_orders where id=o;
 select coalesce(jsonb_agg(jsonb_build_object('item_id',b->>'item_id','qty_sistem',b->'qty_sistem_saat_kunci','qty_fisik',b->'qty_hitung','first_lock',b->'kunci_pertama_at')),'[]'::jsonb) into lines
  from jsonb_array_elements(pre->'baris') b where not (b->>'belum_dihitung')::boolean;
 calc:=public.opname_laporan_hitung(wh,lines);
 for e in select b from jsonb_array_elements(pre->'baris') b where not (b->>'belum_dihitung')::boolean loop
  select x into c from jsonb_array_elements(calc) x where x->>'item_id'=e->>'item_id';
  n:=n+1;
  if c is null then bad:=bad||' tidak ada baris laporan '||(e->>'kode');continue;end if;
  if (e->>'selisih_qty')::numeric is distinct from (c->>'selisih')::numeric then bad:=bad||' selisih '||(e->>'kode');end if;
  if round((e->>'nilai_hpp_estimasi')::numeric,2) is distinct from (c->>'nilai_hpp')::numeric then bad:=bad||' nilai_hpp '||(e->>'kode')||' panel='||(e->>'nilai_hpp_estimasi')||' laporan='||(c->>'nilai_hpp');end if;
  if (e->>'selisih_qty')::numeric<>0 and round((e->>'hpp_satuan_estimasi')::numeric,6) is distinct from (c->>'hpp_satuan')::numeric then bad:=bad||' hpp_satuan '||(e->>'kode')||' panel='||(e->>'hpp_satuan_estimasi')||' laporan='||(c->>'hpp_satuan');end if;
  if (e->>'harga_jual')::numeric is distinct from (c->>'harga_jual')::numeric then bad:=bad||' harga_jual '||(e->>'kode');end if;
  if (e->>'nilai_jual')::numeric is distinct from (c->>'nilai_jual')::numeric then bad:=bad||' nilai_jual '||(e->>'kode');end if;
  if (e->>'terjual_sejak_kunci')::numeric is distinct from (c->>'terjual_sejak_kunci')::numeric then bad:=bad||' terjual '||(e->>'kode');end if;
  if (e->>'masuk_sejak_kunci')::numeric is distinct from (c->>'masuk_sejak_kunci')::numeric then bad:=bad||' masuk '||(e->>'kode');end if;
  if (e->>'selisih_qty')::numeric<0 and (e->>'flag_hpp_kosong')::boolean is distinct from (c->'bendera' ? 'hpp_kosong') then bad:=bad||' hpp_kosong '||(e->>'kode');end if;
 end loop;
 insert into rnd values(lab,bad='',case when bad='' then 'cocok' else left(bad,200) end,n);
 return case when bad='' then 'XCOCOK' else 'XBEDA' end;
end$$;
create function pg_temp.rcase(seed int,xmode boolean default false,hmode boolean default false) returns text language plpgsql as $$
declare hl0 jsonb;spec jsonb:='[]';n int:=1+floor(random()*4)::int;i int;j int;lay jsonb;nl int;it jsonb;st numeric;part boolean:=random()<0.3;o uuid;pre jsonb;rcp jsonb;
 costs numeric[]:=array[0,25,40,55.5,100,120.25,333,12.345678,0.987654,7];sells numeric[]:=array[500,1000,1234.56,99.99,2500];
 msg text;lab text:='R'||seed;flags text;
begin
 for i in 1..n loop
  nl:=case when (seed*7+i)%8=0 then 0 else floor(random()*4)::int end;lay:='[]';st:=0;
  for j in 1..nl loop
   lay:=lay||jsonb_build_array(jsonb_build_object('q',1+floor(random()*9)::int,'c',costs[1+floor(random()*10)::int],'d',20-j*2,'exp',case when random()<0.4 then (pg_temp.today()+floor(random()*400)::int)::text else '' end));
   st:=st+(lay->(j-1)->>'q')::numeric;
  end loop;
  it:=jsonb_build_object('c','r'||seed||'-'||i,'sell',sells[1+floor(random()*5)::int],'layers',lay,'master',(array[0,0,25,55])[1+floor(random()*4)::int]);
  if random()<0.2 then it:=it||jsonb_build_object('hist',jsonb_build_object('q',1+floor(random()*6)::int,'c',costs[1+floor(random()*10)::int]));end if;
  if random()<0.2 then it:=it||jsonb_build_object('bp',sells[1+floor(random()*5)::int]);end if;
  -- ~12% barang: stok sistem MINUS (tanpa lapisan) (deterministik dari seed, supaya urutan acak lainnya tidak bergeser)
  if nl=0 and it->'hist' is null and (seed*7+i)%8=0 then it:=it||jsonb_build_object('neg',1+((seed*13+i*17)%90));end if;
  if random()>=0.1 then it:=it||jsonb_build_object('count',greatest(st+floor(random()*13)::int-6,0));end if;
  if st>0 and random()<0.3 then it:=it||jsonb_build_object('sold',1+floor(random()*st)::int);end if;
  if random()<0.15 then it:=it||jsonb_build_object('recv',1+floor(random()*5)::int,'recvcost',costs[1+floor(random()*10)::int]);end if;
  if random()<0.08 then it:=it||jsonb_build_object('ret',1+floor(random()*2)::int);end if;
  if st>0 and random()<0.08 then it:=it||jsonb_build_object('klinik',1);end if;
  if st>0 and random()<0.08 then it:=it||jsonb_build_object('outlain',1);end if;
  spec:=spec||jsonb_build_array(it);
 end loop;
 begin
  o:=pg_temp.scn(lab,spec,part);
 exception when others then return 'SKIP '||left(sqlerrm,60);
 end;
 insert into rneg select lab,z->>'c',(z->>'neg')::numeric,null from jsonb_array_elements(spec) z where z->'neg' is not null and not xmode and not hmode;
 pre:=pg_temp.sl(o);
 if pre->'ringkasan' is null then insert into rnd values(lab,false,'panel galat: '||left(pre::text,150),0);return 'ERR';end if;
 if xmode then return pg_temp.xcmp(lab,pre,o);end if;
 if hmode then return pg_temp.hcmp(lab,pre,pg_temp.hl(o));end if;
 hl0:=pg_temp.hl(o);
 if hl0->'barang' is null then insert into rnd values(lab,false,'data hitung langsung galat: '||left(hl0::text,150),0);return 'ERR';end if;
 if part then perform pg_temp.gate(false);end if;
 begin
  rcp:=pg_temp.post(o);
 exception when others then msg:=sqlerrm;
 end;
 if part then perform pg_temp.gate(true);end if;
 if msg is null then
  if (pre->'ringkasan'->>'posting_akan_ditolak')::boolean then insert into rnd values(lab,false,'posting berhasil tetapi panel bilang akan ditolak: '||(pre->'ringkasan'->>'alasan_posting_ditolak'),0);return 'MISMATCH';end if;
  update rneg set dipost=true where rneg.label=lab;
  perform pg_temp.eqcheck(lab,pre,o,rcp,true,true);
  -- rumus peramban dari data hitung langsung (diambil SEBELUM posting) == kuitansi/jurnal/mutasi posting nyata
  perform pg_temp.eqcheck(lab||'H',pg_temp.panel_dari_hl(pre,hl0),o,rcp,true,true);return 'POSTED';
 else
  if not (pre->'ringkasan'->>'posting_akan_ditolak')::boolean then insert into rnd values(lab,false,'posting ditolak ('||left(msg,80)||') tetapi panel bilang aman',0);return 'MISMATCH';end if;
  flags:=pre->'ringkasan'->>'alasan_posting_ditolak';
  if not ((msg like '%Harga modal barang%' and (pre->'ringkasan'->>'jumlah_hpp_kosong_kurang')::int>0)
       or (msg like '%perlu diulang%' and (pre->'ringkasan'->>'jumlah_perlu_ulang')::int>0)
       or (msg like '%Belum ada barang yang dihitung%' and (pre->'ringkasan'->>'jumlah_dihitung')::int=0)
       or (msg like '%di luar lingkup%' and (pre->'ringkasan'->>'jumlah_di_luar_lingkup')::int>0)) then
   insert into rnd values(lab,false,'alasan penolakan posting ('||left(msg,90)||') tidak cocok dengan alasan panel '||flags,0);return 'MISMATCH';end if;
  insert into rnd values(lab,true,'refused',0);return 'REFUSED';
 end if;
end$$;
create function pg_temp.r_all() returns void language plpgsql as $$
declare i int;res text;cnt jsonb:='{}';nn int:=coalesce(nullif(current_setting('so.rcases',true),'')::int,250);bad text;eqn int;posted int;refused int;lines int;
begin
 perform setseed(0.4242);
 for i in 1..nn loop res:=pg_temp.rcase(i);cnt:=jsonb_set(cnt,array[res],to_jsonb(coalesce((cnt->>res)::int,0)+1));end loop;
 select string_agg(label||': '||why,' | ' order by label) into bad from (select * from rnd where not pass order by label limit 3) x;
 perform pg_temp.ok(not exists(select 1 from rnd where not pass),'R acak: tidak ada ketidakcocokan panel vs posting nyata dalam '||nn||' kasus ('||cnt::text||') '||coalesce(bad,''));
 posted:=coalesce((cnt->>'POSTED')::int,0);refused:=coalesce((cnt->>'REFUSED')::int,0);select coalesce(sum(n),0) into lines from rnd;
 perform pg_temp.ok(posted>=nn*0.45,'R acak: cakupan cukup - kasus yang berhasil diposting dan dibandingkan >= 45% ('||posted||' dari '||nn||')');
 perform pg_temp.ok(refused>=nn*0.03,'R acak: cakupan cukup - kasus yang ditolak posting >= 3% ('||refused||')');
 perform pg_temp.ok(lines>=nn*0.8,'R acak: baris selisih yang dibandingkan nilai per nilai >= 0,8 per kasus ('||lines||')');
 perform pg_temp.ok((select count(*) from rneg)>=nn*0.08 and (select count(*) from rneg where dipost)>=nn*0.04,'R acak: cakupan cukup - barang bersistem MINUS di matriks: '||(select count(*) from rneg)||' barang, '||(select count(*) from rneg where dipost)||' di antaranya SO-nya diposting nyata dan dicocokkan nilai per nilai');
end$$;
select pg_temp.r_all() where pg_temp.sec('R');

create function pg_temp.x_all() returns void language plpgsql as $$
declare i int;res text;cnt jsonb:='{}';nn int:=coalesce(nullif(current_setting('so.xcases',true),'')::int,150);bad text;lines int;
begin
 if to_regprocedure('public.opname_laporan_hitung(uuid,jsonb)') is null then
  raise notice 'BP_NOTE X dilewati: opname_laporan_hitung belum terpasang di rantai ini (hanya runner --crosscheck mewajibkannya)';return;
 end if;
 delete from rnd;
 perform setseed(0.2424);
 for i in 1..nn loop res:=pg_temp.rcase(1000+i,true);cnt:=jsonb_set(cnt,array[res],to_jsonb(coalesce((cnt->>res)::int,0)+1));end loop;
 select string_agg(label||': '||why,' | ' order by label) into bad from (select * from rnd where not pass order by label limit 3) x;
 select coalesce(sum(n),0) into lines from rnd;
 perform pg_temp.ok(not exists(select 1 from rnd where not pass),'X silang laporan saja: panel == opname_laporan_hitung nilai per nilai dalam '||nn||' kasus acak. '||coalesce(bad,'')||' ('||cnt::text||')');
 perform pg_temp.ok(coalesce((cnt->>'XCOCOK')::int,0)>=nn*0.8,'X cakupan: kasus yang dibandingkan >= 80% ('||coalesce(cnt->>'XCOCOK','0')||' dari '||nn||')');
 perform pg_temp.ok(lines>=nn*0.8,'X cakupan: baris yang dibandingkan >= 0,8 per kasus ('||lines||')');
end$$;
select pg_temp.x_all() where pg_temp.sec('X');

-- ═══ N. HITUNG LANGSUNG (real time): opname_hitung_langsung + gerbang petugas (keputusan pemilik 4 Des 2026) ═══════════════
-- ── N1. bentuk jawaban, gerbang sama dengan panel, tanpa tulis
create function pg_temp.n_shape() returns void language plpgsql as $$
declare o uuid;r jsonb;p jsonb;b jsonb;u record;s0 text;s1 text;n1 int;n2 int;
begin
 o:=pg_temp.scn('N1 bentuk',$j$[{"c":"nb1","sell":1500,"layers":[{"q":3,"c":100,"d":9},{"q":4,"c":0,"d":8},{"q":5,"c":90,"d":7}],"count":6,"sold":2},
  {"c":"nb2","sell":900,"layers":[{"q":4,"c":100,"d":9}],"count":7},{"c":"nb3","sell":800,"layers":[{"q":5,"c":60,"d":9}]},{"c":"nb4","sell":700,"bp":2100,"layers":[{"q":2,"c":10,"d":9}],"master":8}]$j$::jsonb);
 r:=pg_temp.hl(o);
 perform pg_temp.ok(r->>'versi'='1' and r->>'status'='Terbuka' and r->>'cakupan'='global' and r->>'metode_biaya'='fifo' and r->>'peran_lihat'='OWNER' and (r->>'disaring_petugas')::boolean=false and jsonb_typeof(r->'barang')='array','N1 OWNER: bentuk jawaban (versi, status, cakupan, metode biaya, peran, barang[])');
 perform pg_temp.ok(jsonb_array_length(r->'barang')=4,'N1 semua barang SO global muncul (terhitung dan belum dihitung), jumlah='||coalesce(jsonb_array_length(r->'barang'),-1));
 b:=pg_temp.hrow(r,'nb1');
 perform pg_temp.ok(b->'kunci'->>'sistem'='12' and b->'kunci'->>'hitung'='6' and (b->>'stok')::numeric=10 and (b->'kunci'->>'terjual')::numeric=2 and jsonb_array_length(b->'lap')=3,'N1 barang terkunci: foto kunci 12 membeku, hitungan 6, stok sekarang 10 (terjual 2 sejak kunci), 3 lapisan FIFO');
 perform pg_temp.ok((b->'lap'->0->>1)::numeric=100 and (b->'lap'->1->>1)::numeric=0 and (b->'lap'->2->>1)::numeric=90,'N1 lapisan terurut FIFO (tanggal) dengan biaya per lapisan');
 b:=pg_temp.hrow(r,'nb3');
 perform pg_temp.ok(b->'kunci' is null and (b->>'stok')::numeric=5 and (b->>'nilai_lapisan')::numeric=300 and (b->>'harga_jual')::numeric=800,'N1 belum dihitung: tanpa kunci, stok sekarang, nilai lapisan, harga jual');
 b:=pg_temp.hrow(r,'nb4');
 perform pg_temp.ok((b->>'harga_jual')::numeric=2100 and (b->>'sur')::numeric=10 and (b->>'beli')::numeric=8,'N1 harga jual = harga CABANG (2100, bukan master 700); HPP untuk selisih LEBIH (sur) dari opname_surplus_cost; harga beli master tersedia');
 -- kunci data fiktif: untuk barang tanpa lapisan dibawa harga masuk terakhir (kn) atau master
 perform pg_temp.ok(not exists(select 1 from jsonb_array_elements(r->'barang') z where z->'lap' is null and (z->>'stok')::numeric>0),'N1 setiap barang ber-stok membawa lapisannya');
 -- gerbang dan data persis sama dengan panel: stok sekarang dan harga jual sama pada setiap barang
 p:=pg_temp.sl(o);
 perform pg_temp.ok(pg_temp.hcmp('N1 silang panel',p,r)='HCOCOK','N1 data hitung == panel baris demi baris (selisih, nilai HPP, HPP satuan, nilai jual, terjual/masuk, flag) lewat rumus peramban');
 -- semua peran: hasil izin sama persis antara panel dan data hitung
 for u in select * from (values('OWNER','a7100000-0000-4000-8000-000000000001'),('FINANCE','a7100000-0000-4000-8000-000000000006'),('STAFF kasir','a7100000-0000-4000-8000-000000000002'),('ADMIN','a7100000-0000-4000-8000-000000000005'),
   ('DOCTOR','a7100000-0000-4000-8000-000000000007'),('ADMIN_ONLINE','a7100000-0000-4000-8000-000000000003'),('STAFF cabang lain','a7100000-0000-4000-8000-000000000004'),('OWNER nonaktif','a7100000-0000-4000-8000-000000000008'),
   ('FINANCE cabang lain','a7100000-0000-4000-8000-000000000009'),('FINANCE tanpa modul laporan','a7100000-0000-4000-8000-00000000000a'),('FINANCE nonaktif','a7100000-0000-4000-8000-00000000000b')) v(n,id) loop
  p:=pg_temp.sl(o,u.id);r:=pg_temp.hl(o,u.id);
  perform pg_temp.ok((p->'ringkasan' is not null)=(r->'barang' is not null) and (p->>'state' is not distinct from r->>'state'),'N2 '||u.n||': panel dan data hitung memberi/menolak SAMA [panel '||coalesce(p->>'state','ok')||' hitung '||coalesce(r->>'state','ok')||']');
 end loop;
 for u in select * from (values('ADMIN_ONLINE','a7100000-0000-4000-8000-000000000003'),('STAFF cabang lain','a7100000-0000-4000-8000-000000000004'),('OWNER nonaktif','a7100000-0000-4000-8000-000000000008'),('FINANCE cabang lain','a7100000-0000-4000-8000-000000000009'),('FINANCE nonaktif','a7100000-0000-4000-8000-00000000000b')) v(n,id) loop
  r:=pg_temp.hl(o,u.id);
  perform pg_temp.ok(pg_temp.hden(r),'N2 '||u.n||' DITOLAK 42501 tanpa data apa pun [ '||coalesce(left(r->>'err',60),'DIIZINKAN')||' ]');
 end loop;
 for u in select * from (values('STAFF kasir','a7100000-0000-4000-8000-000000000002'),('ADMIN','a7100000-0000-4000-8000-000000000005'),('DOCTOR','a7100000-0000-4000-8000-000000000007'),('FINANCE','a7100000-0000-4000-8000-000000000006')) v(n,id) loop
  r:=pg_temp.hl(o,u.id);
  perform pg_temp.ok(r->'barang' is not null and jsonb_array_length(r->'barang')=4 and r->>'peran_lihat'=(case when u.n='FINANCE' then 'FINANCE' else 'PETUGAS' end),'N2 '||u.n||' cabang gudang itu: boleh, 4 barang lengkap dengan nilai, peran_lihat='||coalesce(r->>'peran_lihat','-'));
 end loop;
 perform pg_temp.ok(pg_temp.qb($q$select not has_function_privilege('anon','public.opname_hitung_langsung(uuid)','execute') and not has_function_privilege('service_role','public.opname_hitung_langsung(uuid)','execute') and has_function_privilege('authenticated','public.opname_hitung_langsung(uuid)','execute')
   and not has_function_privilege('anon','public.opname_selisih_gerbang(uuid)','execute') and not has_function_privilege('authenticated','public.opname_selisih_gerbang(uuid)','execute') and not has_function_privilege('service_role','public.opname_selisih_gerbang(uuid)','execute')
   and not exists(select 1 from pg_proc p,aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid in('public.opname_hitung_langsung(uuid)'::regprocedure,'public.opname_selisih_gerbang(uuid)'::regprocedure,'public.opname_selisih_langsung(uuid)'::regprocedure) and a.grantee=0)$q$),'N3 ACL: anon/service_role/PUBLIC tidak boleh execute fungsi baca; gerbang internal tanpa execute klien');
r:=pg_temp.call2x('opname_hitung_langsung',o,'anon');
 perform pg_temp.ok(pg_temp.hden(r) or r->>'state' in('42501'),'N3 anon ditolak [ '||coalesce(left(r->>'err',60),'DIIZINKAN')||' ]');
 begin
  perform pg_temp.as_(pg_temp.owner());set local role authenticated;perform public.opname_selisih_gerbang(o);reset role;
  perform pg_temp.ok(false,'N3 gerbang internal tidak boleh dipanggil klien');
 exception when insufficient_privilege then reset role;perform pg_temp.ok(true,'N3 gerbang internal ditolak untuk peran klien (42501)');when others then reset role;perform pg_temp.ok(false,'N3 gerbang internal galat lain '||sqlerrm);end;
 r:=pg_temp.hl(gen_random_uuid(),pg_temp.owner());perform pg_temp.ok(pg_temp.hden(r),'N3 perintah tidak ada: 42501 (tidak membocorkan)');
 r:=pg_temp.hl(null,pg_temp.owner());perform pg_temp.ok(pg_temp.hden(r),'N3 id kosong ditolak');
 r:=pg_temp.hl(o,pg_temp.owner(),'{"x-kamo-operational-branch":"a7200000-0000-4000-8000-000000000002"}');
 perform pg_temp.ok(pg_temp.hden(r),'N3 OWNER dengan header cabang operasional lain ditolak (cabang gudang harus cocok)');
 -- tanpa tulis
 s0:=pg_temp.sn();r:=pg_temp.hl(o);r:=pg_temp.hl(o,pg_temp.fin());r:=pg_temp.hl(o,'a7100000-0000-4000-8000-000000000002');r:=pg_temp.hl(o,'a7100000-0000-4000-8000-000000000004');s1:=pg_temp.sn();
 perform pg_temp.ok(s0=s1,'N4 sidik utuh (stok, lapisan, mutasi, jurnal, hasil, hitungan, foto kunci, harga, log) IDENTIK sebelum/sesudah 4 pemanggilan hitung langsung (termasuk yang ditolak)');
 perform pg_temp.ok(pg_temp.qb($q$select count(*)=0 from pg_proc p where p.oid in('public.opname_hitung_langsung(uuid)'::regprocedure,'public.opname_selisih_langsung(uuid)'::regprocedure) and p.provolatile<>'s'$q$),'N4 kedua fungsi baca ditandai STABLE');
 perform pg_temp.ok(pg_temp.qb($q$select count(*)=3 from pg_proc p where p.oid in('public.opname_hitung_langsung(uuid)'::regprocedure,'public.opname_selisih_langsung(uuid)'::regprocedure,'public.opname_selisih_gerbang(uuid)'::regprocedure) and p.prosecdef and array_to_string(p.proconfig,',') like '%search_path=""%' and array_to_string(p.proconfig,',') like '%lock_timeout=8s%'$q$),'N4 ketiga fungsi SECURITY DEFINER dengan search_path kosong dan lock_timeout 8s');
 perform pg_temp.ok(pg_temp.qb($q$select (length(d)-length(replace(d,'and not public.stock_layer_cost_was_reversed(l.id)','')))/length('and not public.stock_layer_cost_was_reversed(l.id)')>=2 and d ~ 'and not public\.stock_move_cost_was_reversed\(m\.id\)' and d ~ 'faktur-langsung' and d ~ 'purchase-invoice-void' and d ~ 'sale-void' and d ~ 'opname_surplus_cost' and d ~ 'inventory_effective_unit_cost' and d ~ 'exp_date nulls last' from (select pg_get_functiondef('public.opname_hitung_langsung(uuid)'::regprocedure) d) x$q$),'N4 kesetiaan salinan hitung langsung (struktural): pengecualian lapisan/mutasi yang dibalik, faktur batal, FEFO, rata-rata bergerak, opname_surplus_cost ada');
end$$;
select pg_temp.n_shape() where pg_temp.sec('N');

-- ── N5. SO sebagian + status: hanya Terbuka; daftar barang SO sebagian membatasi data
create function pg_temp.n_status() returns void language plpgsql as $$
declare o uuid;r jsonb;m text;
begin
 o:=pg_temp.scn('N5 sebagian',$j$[{"c":"ns1","sell":1000,"layers":[{"q":5,"c":100,"d":9}],"count":3},{"c":"ns2","sell":1000,"layers":[{"q":5,"c":100,"d":9}]},{"c":"ns3","sell":1000,"layers":[{"q":5,"c":100,"d":9}],"nolist":true}]$j$::jsonb,true);
 r:=pg_temp.hl(o);
 perform pg_temp.ok(r->>'cakupan'='sebagian' and jsonb_array_length(r->'barang')=2 and pg_temp.hrow(r,'ns3') is null,'N5 SO sebagian: hanya barang dalam daftar (ns3 tanpa daftar tidak muncul), cakupan=sebagian');
 r:=pg_temp.hl(o,'a7100000-0000-4000-8000-000000000002');
 perform pg_temp.ok(r->'barang' is not null and jsonb_array_length(r->'barang')=2,'N5 petugas (STAFF kasir) SO sebagian: boleh, 2 barang');
 o:=pg_temp.scn('N5 global kosong stok nol',$j$[{"c":"nz1","sell":1000,"layers":[{"q":5,"c":100,"d":9}],"count":3},{"c":"nz2","sell":1000}]$j$::jsonb);
 insert into public.stock(warehouse_id,item_id,qty) select w.warehouse_id,pg_temp.iid('nz2'),0 from public.opname_orders w where w.id=o on conflict do nothing;
 r:=pg_temp.hl(o);
 perform pg_temp.ok(pg_temp.hrow(r,'nz2') is not null and (pg_temp.hrow(r,'nz2')->>'stok')::numeric=0,'N5 global: barang bergudang berstok 0 TETAP dikirim (layar hitung memuat baris itu; selisih lebih dapat dihitung)');
 o:=pg_temp.scn('N5 tidak valid',$j$[{"c":"ni1","sell":1000,"layers":[{"q":5,"c":100,"d":9}],"count":4,"inactive":true},{"c":"ni2","sell":1000,"layers":[{"q":5,"c":100,"d":9}],"count":4}]$j$::jsonb);
 r:=pg_temp.hl(o);
 perform pg_temp.ok((pg_temp.hrow(r,'ni1')->>'valid')::boolean=false and (pg_temp.hrow(r,'ni2')->>'valid')::boolean=true,'N5 barang nonaktif ditandai tidak valid (posting akan menolak), barang aktif valid');
 -- Selesai/Batal ditolak untuk semua peran
 o:=pg_temp.scn('N5 status',$j$[{"c":"nt1","sell":1000,"layers":[{"q":5,"c":100,"d":9}],"count":4}]$j$::jsonb);
 perform pg_temp.post(o);
 r:=pg_temp.hl(o);
 perform pg_temp.ok(r->>'state'='P0001' and r->>'err' like 'OPNAME_SELISIH_BUKAN_TERBUKA%' and r->'barang' is null,'N5 SO Selesai: ditolak OPNAME_SELISIH_BUKAN_TERBUKA tanpa data');
 r:=pg_temp.hl(o,'a7100000-0000-4000-8000-000000000002');
 perform pg_temp.ok(r->>'state'='P0001' and r->>'err' like 'OPNAME_SELISIH_BUKAN_TERBUKA%','N5 SO Selesai: petugas juga ditolak (angka lapisan sekarang tak berarti lagi)');
 o:=pg_temp.scn('N5 batal',$j$[{"c":"nt2","sell":1000,"layers":[{"q":5,"c":100,"d":9}]}]$j$::jsonb);
 perform pg_temp.as_(pg_temp.owner());perform public.cancel_opname_draft(o,'uji batal selisih langsung');
 r:=pg_temp.hl(o);
 perform pg_temp.ok(r->>'state'='P0001' and r->>'err' like 'OPNAME_SELISIH_BUKAN_TERBUKA%','N5 SO Batal: ditolak OPNAME_SELISIH_BUKAN_TERBUKA');
end$$;
select pg_temp.n_status() where pg_temp.sec('N');

-- ── N6. "apa yang diketik" == "apa yang terjadi saat Kunci": nilai yang dihitung rumus peramban dari stok SEKARANG untuk isian f
-- sama dengan panel sesudah hitungan f benar-benar dikunci (foto = stok pada saat itu). Beberapa konfigurasi lapisan, beberapa f.
create function pg_temp.n_whatif() returns void language plpgsql as $$
declare o uuid;hl0 jsonb;r jsonb;b jsonb;v jsonb;e jsonb;f numeric;c text;bad text:='';n int:=0;cases text[]:=array['wa','wb','wc','wd','we','wf'];iid uuid;wh uuid;fs numeric[];
begin
 o:=pg_temp.scn('N6 apa-diketik',$j$[
  {"c":"wa","sell":1500,"layers":[{"q":3,"c":100,"d":9},{"q":4,"c":120,"d":8},{"q":5,"c":90,"d":7}],"sold":2},
  {"c":"wb","sell":800,"layers":[{"q":3,"c":0,"d":9},{"q":5,"c":100,"d":8},{"q":4,"c":77,"d":7}]},
  {"c":"wc","sell":800,"hist":{"q":5,"c":40},"layers":[{"q":4,"c":0,"d":9}]},
  {"c":"wd","sell":800,"master":25,"layers":[{"q":4,"c":0,"d":9}]},
  {"c":"we","sell":900,"layers":[{"q":4,"c":100,"d":9},{"q":6,"c":150,"d":8}]},
  {"c":"wf","sell":1234.56,"layers":[{"q":7,"c":12.345678,"d":9},{"q":5,"c":3.333333,"d":8},{"q":9,"c":0.987654,"d":7}],"klinik":1,"recv":3,"recvcost":9.5}]$j$::jsonb);
 hl0:=pg_temp.hl(o);
 if hl0->'barang' is null then perform pg_temp.ok(false,'N6 apa yang DIKETIK: data hitung langsung tidak tersedia ['||left(coalesce(hl0->>'err','?'),60)||']');return;end if;
 select warehouse_id into wh from public.opname_orders where id=o;
 foreach c in array cases loop
  b:=pg_temp.hrow(hl0,c);iid:=pg_temp.iid(c);
  fs:=array[0,(b->>'stok')::numeric-1,(b->>'stok')::numeric,(b->>'stok')::numeric+2,(b->>'stok')::numeric/2];
  foreach f in array fs loop
   if f<0 then continue;end if;
   -- yang DIKETIK: rumus peramban dari stok sekarang
   v:=pg_temp.hv(b,hl0->>'metode_biaya',(b->>'stok')::numeric,f);
   -- yang TERJADI saat Kunci: hitungan dikunci (foto = stok sekarang), dibaca panel, lalu dibuka lagi
   delete from public.opname_counts where order_id=o and item_id=iid;
   insert into public.opname_counts(order_id,item_id,qty_fisik,qty_sistem,locked_by) values(o,iid,f,999999,pg_temp.owner()::uuid);
   r:=pg_temp.sl(o);
   select z into e from jsonb_array_elements(r->'baris') z where (z->>'item_id')::uuid=iid;
   n:=n+1;
   if e is null or (e->>'selisih_qty')::numeric is distinct from (v->>'selisih')::numeric or (e->>'nilai_hpp_estimasi')::numeric is distinct from (v->>'nilai_hpp')::numeric
      or (e->>'nilai_jual')::numeric is distinct from (v->>'nilai_jual')::numeric or ((e->>'selisih_qty')::numeric<>0 and (e->>'hpp_satuan_estimasi')::numeric is distinct from (v->>'hpp_unit')::numeric) then
    bad:=bad||' ['||c||' f='||f||' ketik='||(v->>'nilai_hpp')||' kunci='||coalesce(e->>'nilai_hpp_estimasi','-')||']';
   end if;
  end loop;
 end loop;
 perform pg_temp.ok(bad='' and n>=25,'N6 apa yang DIKETIK == apa yang terjadi saat KUNCI: '||n||' isian pada 6 konfigurasi lapisan (FEFO/Rp0/riwayat/master/pecahan/lebih) sama persis '||bad);
end$$;
select pg_temp.n_whatif() where pg_temp.sec('N');

-- ── N7. beku: setelah dikunci, selisih tidak berubah saat stok bergerak; data hitung memuat foto kunci + terjual sejak kunci
create function pg_temp.n_beku() returns void language plpgsql as $$
declare o uuid;r0 jsonb;r1 jsonb;b0 jsonb;b1 jsonb;w uuid;iid uuid;v jsonb;p jsonb;
begin
 o:=pg_temp.scn('N7 beku',$j$[{"c":"bk1","sell":1000,"layers":[{"q":10,"c":100,"d":9}],"count":6},{"c":"bk2","sell":1000,"layers":[{"q":10,"c":100,"d":9}]}]$j$::jsonb);
 select warehouse_id into w from public.opname_orders where id=o;iid:=pg_temp.iid('bk1');
 r0:=pg_temp.hl(o);
 perform public.stock_out_fifo(w,iid,3,'sale','BK-SALE',pg_temp.today());
 perform public.stock_out_fifo(w,pg_temp.iid('bk2'),4,'sale','BK-SALE2',pg_temp.today());
 r1:=pg_temp.hl(o);b0:=pg_temp.hrow(r0,'bk1');b1:=pg_temp.hrow(r1,'bk1');
 perform pg_temp.ok((b1->'kunci'->>'sistem')::numeric=10 and (b1->'kunci'->>'hitung')::numeric=6 and (b1->>'stok')::numeric=7 and (b1->'kunci'->>'terjual')::numeric=3,'N7 barang terkunci: foto kunci tetap 10 dan hitungan 6 walau stok turun ke 7; terjual sejak kunci 3');
 perform pg_temp.ok((pg_temp.hrow(r1,'bk2')->>'stok')::numeric=6 and pg_temp.hrow(r1,'bk2')->'kunci' is null,'N7 barang BELUM dikunci: stok sistem ikut bergerak (6), tanpa kunci');
 perform pg_temp.ok(b0->'kunci'->>'sistem'=b1->'kunci'->>'sistem','N7 foto kunci identik sebelum dan sesudah penjualan');
 -- BUKA kunci: hitungan dihapus tetapi foto kunci PERTAMA bertahan; hitungan berikutnya tetap dibandingkan dengan foto itu (bukan stok sekarang)
 delete from public.opname_counts where order_id=o and item_id=iid;
 r1:=pg_temp.hl(o);b1:=pg_temp.hrow(r1,'bk1');
 perform pg_temp.ok(b1->'kunci' is null and (b1->'foto'->>'sistem')::numeric=10 and (b1->'foto'->>'terjual')::numeric=3 and (b1->>'stok')::numeric=7,'N7 setelah BUKA kunci: tanpa kunci, tetapi foto kunci pertama (10) dan terjual sejak kunci (3) bertahan; stok sekarang 7');
 v:=pg_temp.hv(b1,'fifo',(b1->'foto'->>'sistem')::numeric,6);
 -- barang yang kuncinya dibuka dan baris stoknya sudah tidak ada (SO global): tetap DAFTAR lewat foto kunci pertama, bukan hilang dari layar hitung
 delete from public.stock where warehouse_id=w and item_id=iid;
 perform pg_temp.ok(pg_temp.hrow(pg_temp.hl(o),'bk1') is not null and (pg_temp.hrow(pg_temp.hl(o),'bk1')->'foto'->>'sistem')::numeric=10 and (pg_temp.hrow(pg_temp.hl(o),'bk1')->>'stok')::numeric=0,'N7 barang dengan kunci dibuka dan tanpa baris stok tetap tampil (foto kunci pertama 10, stok sekarang 0)');
 insert into public.stock(warehouse_id,item_id,qty) values(w,iid,7);
 insert into public.opname_counts(order_id,item_id,qty_fisik,qty_sistem,locked_by) values(o,iid,6,999999,pg_temp.owner()::uuid);
 p:=pg_temp.sl(o);
 perform pg_temp.ok((pg_temp.bar(p,'bk1')->>'selisih_qty')::numeric=-4 and (v->>'selisih')::numeric=-4 and (pg_temp.bar(p,'bk1')->>'nilai_hpp_estimasi')::numeric=(v->>'nilai_hpp')::numeric,'N7 isian 6 sesudah Buka: selisih -4 terhadap FOTO (bukan -1 terhadap stok sekarang); nilai yang diketik == nilai sesudah Kunci ulang');
end$$;
select pg_temp.n_beku() where pg_temp.sec('N');

-- ── N8. STOK SISTEM MINUS (mis. sesudah pembalikan: Whiskas Junior Mackarel 80gr -83): selisih terhadap angka minus, bernilai, tidak disembunyikan, tidak galat
create function pg_temp.n_minus() returns void language plpgsql as $$
declare o uuid;w uuid;hl0 jsonb;hl1 jsonb;p0 jsonb;p1 jsonb;b jsonb;v jsonb;e jsonb;m text;rcp jsonb;iid1 uuid;iid3 uuid;
begin
 o:=pg_temp.scn('N8 stok minus',$j$[{"c":"mn1","sell":9500,"master":6100},{"c":"mn2","sell":1000,"layers":[{"q":10,"c":100,"d":9}],"count":6},{"c":"mn3","sell":800,"master":50}]$j$::jsonb);
 select warehouse_id into w from public.opname_orders where id=o;iid1:=pg_temp.iid('mn1');iid3:=pg_temp.iid('mn3');
 insert into public.stock(warehouse_id,item_id,qty) values(w,iid1,-83),(w,iid3,-5) on conflict(warehouse_id,item_id) do update set qty=excluded.qty;
 hl0:=pg_temp.hl(o);p0:=pg_temp.sl(o);
 b:=pg_temp.hrow(hl0,'mn1');
 perform pg_temp.ok(hl0->'barang' is not null and b is not null and (b->>'stok')::numeric=-83 and b->'kunci' is null and (b->>'sur')::numeric=6100 and (b->>'nilai_lapisan')::numeric=0,'N8 baris stok sistem -83 TIDAK disembunyikan: stok -83, belum dikunci, HPP lebih 6100 (master), nilai lapisan 0');
 perform pg_temp.ok(p0->'ringkasan' is not null and (pg_temp.bar(p0,'mn1')->>'belum_dihitung')::boolean and (pg_temp.bar(p0,'mn1')->>'stok_sekarang')::numeric=-83 and (pg_temp.bar(p0,'mn1')->>'potensi_nilai_hpp')::numeric=0 and (pg_temp.bar(p0,'mn1')->>'potensi_nilai_jual')::numeric=0 and (p0->'ringkasan'->>'belum_dihitung_qty')::numeric=0,'N8 panel: belum dihitung dengan stok -83 -> potensi nol (bukan minus), jumlah belum dihitung stok tidak menjadi minus');
 perform pg_temp.ok(pg_temp.hcmp('N8 sebelum kunci',p0,hl0)='HCOCOK','N8 data hitung == panel sebelum dikunci (barang stok minus)');
 -- yang DIKETIK 0 dan 5 terhadap -83 (rumus peramban) == yang terjadi saat dikunci
 foreach m in array array['0','5'] loop
  v:=pg_temp.hv(b,'fifo',-83,m::numeric);
  delete from public.opname_counts where order_id=o and item_id=iid1;
  insert into public.opname_counts(order_id,item_id,qty_fisik,qty_sistem,locked_by) values(o,iid1,m::numeric,999999,pg_temp.owner()::uuid);
  p1:=pg_temp.sl(o);e:=pg_temp.bar(p1,'mn1');
  perform pg_temp.ok(e is not null and (e->>'selisih_qty')::numeric=m::numeric+83 and e->>'arah'='lebih' and (e->>'qty_sistem_saat_kunci')::numeric=-83 and (e->>'nilai_hpp_estimasi')::numeric=round((m::numeric+83)*6100,2) and (e->>'nilai_jual')::numeric=(m::numeric+83)*9500 and (v->>'nilai_hpp')::numeric=(e->>'nilai_hpp_estimasi')::numeric and (v->>'selisih')::numeric=m::numeric+83,'N8 hitungan '||m||' terhadap sistem -83: selisih +'||(m::numeric+83)||' LEBIH, nilai HPP = '||(m::numeric+83)||' x 6100, nilai jual x 9500, panel == yang diketik');
  perform pg_temp.ok(not (e->>'flag_hpp_kosong')::boolean and not (e->>'flag_perlu_ulang')::boolean,'N8 hitungan '||m||': tidak ditandai HPP kosong / perlu diulang');
 end loop;
 -- total: baris minus dihitung sebagai plus
 perform pg_temp.ok((p1->'ringkasan'->>'jumlah_lebih')::int>=1 and (p1->'ringkasan'->>'plus_qty')::numeric>=88 and (p1->'ringkasan'->>'plus_hpp')::numeric>=round(88*6100,2),'N8 total plus memuat baris stok minus (88 unit)');
 hl1:=pg_temp.hl(o);
 perform pg_temp.ok(pg_temp.hcmp('N8 sesudah kunci',p1,hl1)='HCOCOK','N8 data hitung == panel sesudah dikunci (kunci.sistem -83)');
 -- bukti posting NYATA pada data minus
 m:=pg_temp.tryp(o);
 perform pg_temp.ok(true,'N8 (informasi) posting nyata SO dengan stok sistem minus: '||left(m,120));
 if m='OK' then
  rcp:=pg_temp.post(o);
  perform pg_temp.eqcheck('N8 posting nyata stok minus',p1,o,rcp,true);
 end if;
end$$;
select pg_temp.n_minus() where pg_temp.sec('N');

-- ═══ S. PERINGATAN POSTING DITOLAK (review #665 M1) + perilaku biaya dibalik (M4: S5a/S5b) ═══════════════════════════════════
-- Panel dan data hitung langsung harus memberi tahu penyebab posting menolak yang tidak tergantung angka: saldo stok != jumlah lapisan, gudang/cabang nonaktif, SO dengan hasil lama.
create function pg_temp.s_lockc(o uuid,c text,q numeric) returns void language plpgsql as $$
begin
 insert into public.opname_counts(order_id,item_id,qty_fisik,qty_sistem,locked_by) values(o,pg_temp.iid(c),q,999999,pg_temp.owner()::uuid);
 update public.opname_counts set locked_at=now()-interval '1 hour' where order_id=o and item_id=pg_temp.iid(c);
end$$;
create function pg_temp.s_whof(o uuid) returns uuid language sql as $$select warehouse_id from public.opname_orders where id=o$$;
create function pg_temp.s_plant(q text) returns void language plpgsql as $$
begin perform set_config('session_replication_role','replica',true);execute q;perform set_config('session_replication_role','origin',true);end$$;
create function pg_temp.s_alasan(r jsonb,frag text) returns boolean language sql as $$
 select exists(select 1 from jsonb_array_elements_text(coalesce(r->'ringkasan'->'alasan_posting_ditolak','[]'::jsonb)) a where a like '%'||frag||'%')$$;
create function pg_temp.s_per(h jsonb,frag text) returns boolean language sql as $$
 select exists(select 1 from jsonb_array_elements_text(coalesce(h->'peringatan','[]'::jsonb)) a where a like '%'||frag||'%')$$;
create function pg_temp.s_cmp(label text,o uuid) returns void language plpgsql as $$
declare pre jsonb;rcp jsonb;begin
 pre:=pg_temp.sl(o);
 if pre->'ringkasan' is null then perform pg_temp.ok(false,label||' PANEL GAGAL '||left(pre::text,150));return;end if;
 begin rcp:=pg_temp.post(o);
 exception when others then perform pg_temp.ok(false,label||' POSTING GAGAL padahal panel posting_akan_ditolak='||(pre->'ringkasan'->>'posting_akan_ditolak')||' : '||left(sqlerrm,140));return;end;
 perform pg_temp.eqcheck(label,pre,o,rcp);
end$$;

create function pg_temp.n_peringatan() returns void language plpgsql as $$
declare o uuid;w uuid;pre jsonb;h jsonb;t text;lid uuid;i uuid;br uuid;
begin
 -- S1: saldo stok 12 > lapisan 10, hitungan kurang
 o:=pg_temp.scn('S1',$j$[{"c":"s1a","sell":1000,"layers":[{"q":10,"c":100,"d":9}]},{"c":"s1b","sell":1000,"layers":[{"q":5,"c":100,"d":9}]},{"c":"s1c","sell":1000,"layers":[{"q":5,"c":100,"d":9}]}]$j$::jsonb);
 perform pg_temp.s_plant(format('update public.stock set qty=12 where warehouse_id=%L and item_id=%L',pg_temp.s_whof(o),pg_temp.iid('s1a')));
 perform pg_temp.s_plant(format('update public.stock set qty=9 where warehouse_id=%L and item_id=%L',pg_temp.s_whof(o),pg_temp.iid('s1c'))); -- tidak dihitung: tidak boleh ikut ditandai
 perform pg_temp.s_lockc(o,'s1a',5);perform pg_temp.s_lockc(o,'s1b',5);
 pre:=pg_temp.sl(o);h:=pg_temp.hl(o);t:=pg_temp.tryp(o);
 perform pg_temp.ok(t<>'OK' and pg_temp.rb(pre,'posting_akan_ditolak') and pg_temp.s_alasan(pre,'Saldo stok tidak sama dengan jumlah lapisan'),'S1 saldo 12 > lapisan 10 (kurang): panel posting_akan_ditolak=true dengan alasan saldo/lapisan; posting nyata menolak ('||left(t,70)||')');
 perform pg_temp.ok(pg_temp.bb(pre,'s1a','flag_saldo_tak_konsisten') and not pg_temp.bb(pre,'s1b','flag_saldo_tak_konsisten') and not pg_temp.bb(pre,'s1c','flag_saldo_tak_konsisten') and (pre->'ringkasan'->>'jumlah_saldo_tak_konsisten')::int=1,'S1 hanya barang DIHITUNG yang saldonya tidak sama ditandai (1 dari 3; yang tak sama tetapi belum dihitung tidak ikut)');
 perform pg_temp.ok((pg_temp.hrow(h,'s1a')->>'tak_konsisten')::boolean is true and pg_temp.hrow(h,'s1b')->'tak_konsisten' is null and (pg_temp.hrow(h,'s1c')->>'tak_konsisten')::boolean is true,'S1 data hitung langsung: tak_konsisten=true pada barang yang saldonya tidak sama (termasuk yang belum dihitung, supaya langsung ditandai begitu diketik); barang konsisten tanpa kunci ini');
 -- S2: saldo 8 < lapisan 10, hitungan lebih
 o:=pg_temp.scn('S2',$j$[{"c":"s2a","sell":1000,"layers":[{"q":10,"c":100,"d":9}]}]$j$::jsonb);
 perform pg_temp.s_plant(format('update public.stock set qty=8 where warehouse_id=%L and item_id=%L',pg_temp.s_whof(o),pg_temp.iid('s2a')));
 perform pg_temp.s_lockc(o,'s2a',20);
 pre:=pg_temp.sl(o);t:=pg_temp.tryp(o);
 perform pg_temp.ok(t<>'OK' and pg_temp.rb(pre,'posting_akan_ditolak') and pg_temp.bb(pre,'s2a','flag_saldo_tak_konsisten'),'S2 saldo 8 < lapisan 10 (lebih): panel menandai dan posting nyata menolak ('||left(t,60)||')');
 -- S2c: biaya lapisan minus
 o:=pg_temp.scn('S2c',$j$[{"c":"s2c","sell":1000,"layers":[{"q":10,"c":100,"d":9}]}]$j$::jsonb);
 perform pg_temp.s_plant(format('update public.stock_layers set unit_cost=-1 where warehouse_id=%L and item_id=%L',pg_temp.s_whof(o),pg_temp.iid('s2c')));
 perform pg_temp.s_lockc(o,'s2c',9);
 pre:=pg_temp.sl(o);t:=pg_temp.tryp(o);
 perform pg_temp.ok(t<>'OK' and pg_temp.rb(pre,'posting_akan_ditolak') and pg_temp.bb(pre,'s2c','flag_saldo_tak_konsisten'),'S2c biaya lapisan minus: panel menandai dan posting nyata menolak ('||left(t,60)||')');
 -- S3 kontrol: stok MINUS tanpa lapisan = konsisten (greatest(stok,0)=0), tidak ditandai dan posting berhasil
 o:=pg_temp.scn('S3',$j$[{"c":"s3a","sell":1000,"master":40}]$j$::jsonb);
 insert into public.stock(warehouse_id,item_id,qty) values(pg_temp.s_whof(o),pg_temp.iid('s3a'),-4) on conflict(warehouse_id,item_id) do update set qty=excluded.qty;
 perform pg_temp.s_lockc(o,'s3a',0);
 pre:=pg_temp.sl(o);
 perform pg_temp.ok(not pg_temp.bb(pre,'s3a','flag_saldo_tak_konsisten') and not pg_temp.rb(pre,'posting_akan_ditolak'),'S3 stok minus tanpa lapisan: tidak dianggap tak konsisten (sama dengan posting)');
 perform pg_temp.s_cmp('S3 posting nyata stok minus',o);
 -- S5a/S5b: biaya yang DIBALIK (batal terima) tidak boleh menjadi dasar biaya; perilaku nyata (bukan regex): panel == posting
 o:=pg_temp.scn('S5a',$j$[{"c":"s5a","sell":1000,"master":25}]$j$::jsonb);
 w:=pg_temp.s_whof(o);i:=pg_temp.iid('s5a');
 perform public.stock_in_fifo(w,i,5,60,'fixture','K1',pg_temp.today()-3,null);
 perform public.stock_out_fifo(w,i,5,'sale','S1',pg_temp.today()-2);
 perform public.stock_in_fifo(w,i,4,0,'fixture','Z1',pg_temp.today()-9,null);
 select id into lid from public.stock_layers where warehouse_id=w and item_id=i and source_ref='K1';
 perform pg_temp.s_plant(format($q$insert into public.purchase_receipt_cancellations(receipt_id,po_id,actor_id,request_key,payload,reason,tanggal,lines,stock_moves,layers,result) values(gen_random_uuid(),gen_random_uuid(),%L,'rv-s5a','{}','uji',current_date,'[]','[]',jsonb_build_array(jsonb_build_object('id',%L)),'{}')$q$,pg_temp.owner(),lid));
 perform pg_temp.ok(public.stock_layer_cost_was_reversed(lid),'S5 prasyarat: lapisan K1 terbaca dibalik');
 perform pg_temp.s_lockc(o,'s5a',1);
 perform pg_temp.s_cmp('S5a kurang: biaya lapisan dibalik diabaikan (jatuh ke harga master 25)',o);
 pre:=pg_temp.sl(o);
 o:=pg_temp.scn('S5b',$j$[{"c":"s5b","sell":1000,"master":7,"layers":[{"q":4,"c":100,"d":9},{"q":4,"c":50,"d":8}]}]$j$::jsonb);
 w:=pg_temp.s_whof(o);i:=pg_temp.iid('s5b');
 select id into lid from public.stock_layers where warehouse_id=w and item_id=i and source_ref='FX-s5b-1';
 perform pg_temp.s_plant(format($q$insert into public.purchase_receipt_cancellations(receipt_id,po_id,actor_id,request_key,payload,reason,tanggal,lines,stock_moves,layers,result) values(gen_random_uuid(),gen_random_uuid(),%L,'rv-s5b','{}','uji',current_date,'[]','[]',jsonb_build_array(jsonb_build_object('id',%L)),'{}')$q$,pg_temp.owner(),lid));
 perform pg_temp.s_lockc(o,'s5b',10);
 h:=pg_temp.hl(o);pre:=pg_temp.sl(o);
 perform pg_temp.ok(pg_temp.hcmp('S5b data hitung',pre,h)='HCOCOK' and (pg_temp.hrow(h,'s5b')->>'sur')::numeric=50,'S5b data hitung langsung: HPP lebih memakai hanya lapisan yang tidak dibalik (50), sama dengan panel');
 perform pg_temp.s_cmp('S5b lebih: rata-rata hanya lapisan tidak dibalik (50)',o);
 -- W1: gudang nonaktif; W1b: cabang nonaktif; W2: SO terbuka dengan hasil lama
 o:=pg_temp.scn('W1',$j$[{"c":"sw1","sell":1000,"layers":[{"q":10,"c":100,"d":9}],"count":4}]$j$::jsonb);
 perform pg_temp.s_plant(format('update public.warehouses set is_active=false where id=%L',pg_temp.s_whof(o)));
 pre:=pg_temp.sl(o);h:=pg_temp.hl(o);t:=pg_temp.tryp(o);
 perform pg_temp.ok(pre->'ringkasan' is not null and t<>'OK' and pg_temp.rb(pre,'posting_akan_ditolak') and pg_temp.s_alasan(pre,'Gudang SO ini tidak aktif') and pg_temp.s_per(h,'Gudang SO ini tidak aktif'),'W1 gudang nonaktif: panel dan data hitung memperingatkan; posting nyata menolak ('||left(t,50)||')');
 o:=pg_temp.scn('W1b',$j$[{"c":"sw1b","sell":1000,"layers":[{"q":10,"c":100,"d":9}],"count":4}]$j$::jsonb);
 select w2.branch_id into br from public.warehouses w2 where w2.id=pg_temp.s_whof(o);
 perform pg_temp.s_plant(format('update public.branches set is_active=false where id=%L',br));
 pre:=pg_temp.sl(o);h:=pg_temp.hl(o);t:=pg_temp.tryp(o);
 perform pg_temp.s_plant(format('update public.branches set is_active=true where id=%L',br));
 perform pg_temp.ok(t<>'OK' and (pre->'ringkasan' is null or (pg_temp.rb(pre,'posting_akan_ditolak') and pg_temp.s_alasan(pre,'Cabang SO ini tidak aktif'))) and (h->'barang' is null or pg_temp.s_per(h,'Cabang SO ini tidak aktif')),'W1b cabang nonaktif: peringatan cabang bila panel/data hitung masih diizinkan database; posting nyata menolak ('||left(t,50)||')');
 o:=pg_temp.scn('W2',$j$[{"c":"sw2","sell":1000,"layers":[{"q":10,"c":100,"d":9}],"count":4}]$j$::jsonb);
 perform pg_temp.s_plant(format($q$insert into public.opname_results(id,no_hasil,order_id,tanggal,created_by) values(gen_random_uuid(),'OPR-S-1',%L,current_date,%L)$q$,o,pg_temp.owner()));
 pre:=pg_temp.sl(o);h:=pg_temp.hl(o);t:=pg_temp.tryp(o);
 perform pg_temp.ok(t<>'OK' and pg_temp.rb(pre,'posting_akan_ditolak') and pg_temp.s_alasan(pre,'sudah punya hasil') and pg_temp.s_per(h,'sudah punya hasil'),'W2 SO terbuka dengan hasil lama: panel dan data hitung memperingatkan; posting nyata menolak ('||left(t,50)||')');
 -- kontrol: SO bersih tidak diberi peringatan apa pun
 o:=pg_temp.scn('S0',$j$[{"c":"s0a","sell":1000,"layers":[{"q":10,"c":100,"d":9}],"count":4}]$j$::jsonb);
 pre:=pg_temp.sl(o);h:=pg_temp.hl(o);
 perform pg_temp.ok(not pg_temp.rb(pre,'posting_akan_ditolak') and jsonb_array_length(h->'peringatan')=0 and (pre->'ringkasan'->>'jumlah_saldo_tak_konsisten')::int=0,'S0 kontrol: SO bersih tanpa peringatan, posting_akan_ditolak=false');
 perform pg_temp.ok(pre->'ringkasan'->>'catatan' like '%PERKIRAAN%' and pre->'ringkasan'->>'catatan' like '%tanggal HARI INI%' and pre->'ringkasan'->>'catatan' like '%tutup buku%','S0 catatan panel: perkiraan, tanggal hari ini, dan daftar alasan tidak lengkap (tutup buku) dinyatakan');
end$$;
select pg_temp.n_peringatan() where pg_temp.sec('N');

-- ═══ P. GERBANG PETUGAS (peran x cabang x shift x sakelar wajib petugas #662) ═══════════════════════════════════════
-- Paritas: yang boleh membaca = yang lolos gerbang simpan/posting (opname_posting_access, opname_laporan_akses 'STAF'). Sakelar #662 hanya bila tabelnya ada (runner --petugas).
create function pg_temp.can_post(o uuid,uid text) returns boolean language plpgsql as $$
declare wh uuid;begin
 select warehouse_id into wh from public.opname_orders where id=o;
 perform pg_temp.as_(uid);
 begin perform public.opname_posting_access(wh);return true;exception when others then return false;end;
end$$;
create function pg_temp.can_laporan(o uuid,uid text) returns text language plpgsql as $$
declare wh uuid;begin
 select warehouse_id into wh from public.opname_orders where id=o;
 perform pg_temp.as_(uid);
 begin return coalesce(public.opname_laporan_akses(wh,false),'-');exception when others then return 'ERR';end;
end$$;
create function pg_temp.p_roles() returns void language plpgsql as $$
declare o uuid;u record;r jsonb;p jsonb;cp boolean;cl text;rd boolean;bad text:='';n int:=0;
begin
 o:=pg_temp.scn('P1 paritas',$j$[{"c":"pr1","sell":1000,"layers":[{"q":5,"c":100,"d":9}],"count":4},{"c":"pr2","sell":1000,"layers":[{"q":5,"c":100,"d":9}]}]$j$::jsonb);
 for u in select * from (values('OWNER','a7100000-0000-4000-8000-000000000001'),('FINANCE','a7100000-0000-4000-8000-000000000006'),('STAFF kasir cabang A','a7100000-0000-4000-8000-000000000002'),
   ('ADMIN cabang A','a7100000-0000-4000-8000-000000000005'),('DOCTOR cabang A','a7100000-0000-4000-8000-000000000007'),('ADMIN_ONLINE','a7100000-0000-4000-8000-000000000003'),('STAFF cabang B','a7100000-0000-4000-8000-000000000004'),
   ('OWNER nonaktif','a7100000-0000-4000-8000-000000000008'),('FINANCE cabang B','a7100000-0000-4000-8000-000000000009'),('FINANCE tanpa modul laporan','a7100000-0000-4000-8000-00000000000a'),('FINANCE nonaktif','a7100000-0000-4000-8000-00000000000b'),
   ('tanpa profil/UUID acak',gen_random_uuid()::text)) v(n,id) loop
  cp:=pg_temp.can_post(o,u.id);cl:=pg_temp.can_laporan(o,u.id);
  r:=pg_temp.hl(o,u.id);p:=pg_temp.sl(o,u.id);rd:=r->'barang' is not null;
  n:=n+1;
  -- 1. kedua fungsi baca sama; 2. peran PETUGAS (bukan OWNER/FINANCE) membaca <=> lolos gerbang posting DAN gerbang laporan 'STAF'; 3. OWNER/FINANCE nilai: seperti aturan lama
  if rd<>(p->'ringkasan' is not null) then bad:=bad||' ['||u.n||' panel!=hitung]';end if;
  if r->>'peran_lihat'='PETUGAS' and not (cp and cl='STAF') then bad:=bad||' ['||u.n||' dibaca padahal tidak boleh posting/laporan]';end if;
  if cp and cl='STAF' and not rd then bad:=bad||' ['||u.n||' boleh simpan hitungan tapi tidak dapat membaca]';end if;
  if rd and r->>'peran_lihat' not in('OWNER','FINANCE','PETUGAS') then bad:=bad||' ['||u.n||' peran_lihat aneh]';end if;
  perform pg_temp.ok(true,'P1 matriks '||u.n||': boleh posting='||cp||', gerbang laporan='||cl||', panel='||(p->'ringkasan' is not null)||', hitung langsung='||rd||coalesce(' peran_lihat='||(r->>'peran_lihat'),''));
 end loop;
 perform pg_temp.ok(bad='' and n=12,'P1 PARITAS: tidak ada pemakai yang dapat menyimpan hitungan tetapi tidak membaca (kecuali FINANCE tanpa modul laporan, aturan nilai lama), tidak ada yang membaca tanpa boleh menyimpan; panel == hitung langsung '||bad);
 -- jenis peran: kasir cabang A boleh; cabang B tidak; dokter cabang A (tanpa baris role_modules = bawaan DB mengizinkan stock_document_access) mengikuti gerbang posting
 r:=pg_temp.hl(o,'a7100000-0000-4000-8000-000000000002');perform pg_temp.ok(r->>'peran_lihat'='PETUGAS','P1 STAFF kasir cabang yang sama: PETUGAS');
 r:=pg_temp.hl(o,'a7100000-0000-4000-8000-000000000004');perform pg_temp.ok(pg_temp.hden(r),'P1 STAFF cabang lain: ditolak tanpa data');
 r:=pg_temp.hl(o,'a7100000-0000-4000-8000-000000000007');perform pg_temp.ok((r->>'peran_lihat'='PETUGAS')=pg_temp.can_post(o,'a7100000-0000-4000-8000-000000000007'),'P1 DOCTOR cabang A: mengikuti gerbang posting ('||coalesce(r->>'peran_lihat','ditolak')||')');
 -- pengecualian yang disengaja: FINANCE yang peran-modulnya terdaftar TANPA modul laporan ditolak (aturan nilai lama read_opname_price_report) walau gerbang posting mengizinkan
 perform set_config('session_replication_role','replica',true);
 delete from public.role_modules where role='FINANCE' and module_id='laporan';
 perform set_config('session_replication_role','origin',true);
 r:=pg_temp.hl(o,'a7100000-0000-4000-8000-000000000006');p:=pg_temp.sl(o,'a7100000-0000-4000-8000-000000000006');
 perform pg_temp.ok(pg_temp.hden(r) and pg_temp.denied(p) and pg_temp.can_post(o,'a7100000-0000-4000-8000-000000000006'),'P1 PENGECUALIAN terdokumentasi: FINANCE dengan peran-modul tanpa laporan ditolak kedua fungsi (aturan nilai lama) walau gerbang posting mengizinkan');
 perform set_config('session_replication_role','replica',true);
 insert into public.role_modules(role,module_id) values('FINANCE','laporan') on conflict do nothing;
 perform set_config('session_replication_role','origin',true);
end$$;
select pg_temp.p_roles() where pg_temp.sec('P');

-- P2: peran tanpa modul pos hanya lolos lewat SHIFT petshop terbuka miliknya di cabang gudang itu (gerbang yang sama dengan cancel_opname_draft/posting)
create function pg_temp.p_shift() returns void language plpgsql as $$
declare o uuid;r jsonb;uid text:='a7100000-0000-4000-8000-000000000002';sh uuid:=gen_random_uuid();
begin
 o:=pg_temp.scn('P2 shift',$j$[{"c":"ps1","sell":1000,"layers":[{"q":5,"c":100,"d":9}],"count":4}]$j$::jsonb);
 perform set_config('session_replication_role','replica',true);
 delete from public.role_modules where role='STAFF';insert into public.role_modules(role,module_id) values('STAFF','klinik');
 perform set_config('session_replication_role','origin',true);
 r:=pg_temp.hl(o,uid);perform pg_temp.ok(pg_temp.hden(r),'P2 STAFF tanpa modul pos dan tanpa shift: ditolak');
 perform pg_temp.as_(uid);
 insert into public.cashier_shifts(id,branch_id,opened_by,shift_type) values(sh,'a7200000-0000-4000-8000-000000000002',uid::uuid,'petshop');
 r:=pg_temp.hl(o,uid);perform pg_temp.ok(pg_temp.hden(r),'P2 shift petshop terbuka di cabang LAIN: ditolak');
 update public.cashier_shifts set branch_id='a7200000-0000-4000-8000-000000000001',shift_type='klinik' where id=sh;
 r:=pg_temp.hl(o,uid);perform pg_temp.ok(pg_temp.hden(r),'P2 shift KLINIK di cabang gudang: ditolak (gerbang: shift petshop)');
 update public.cashier_shifts set shift_type='petshop' where id=sh;
 r:=pg_temp.hl(o,uid);perform pg_temp.ok(r->'barang' is not null and r->>'peran_lihat'='PETUGAS','P2 shift petshop TERBUKA miliknya di cabang gudang: boleh');
 perform pg_temp.ok(pg_temp.can_post(o,uid) and pg_temp.can_laporan(o,uid)='STAF','P2 paritas: gerbang posting dan laporan juga mengizinkan lewat shift');
 update public.cashier_shifts set status='closed' where id=sh;
 r:=pg_temp.hl(o,uid);perform pg_temp.ok(pg_temp.hden(r),'P2 shift sudah ditutup: ditolak lagi');
 perform pg_temp.ok(not pg_temp.can_post(o,uid),'P2 paritas: gerbang posting juga menolak sesudah shift ditutup');
 delete from public.cashier_shifts where id=sh;
 perform pg_temp.as_('a7100000-0000-4000-8000-000000000004');
 insert into public.cashier_shifts(id,branch_id,opened_by,shift_type) values(gen_random_uuid(),'a7200000-0000-4000-8000-000000000001','a7100000-0000-4000-8000-000000000004','petshop');
 r:=pg_temp.hl(o,uid);perform pg_temp.ok(pg_temp.hden(r),'P2 shift milik ORANG LAIN tidak berlaku');
 perform set_config('session_replication_role','replica',true);
 delete from public.role_modules where role='STAFF';insert into public.role_modules(role,module_id) values('STAFF','pos');
 perform set_config('session_replication_role','origin',true);
end$$;
select pg_temp.p_shift() where pg_temp.sec('P');

-- P3: sakelar "wajib petugas" (#662) - hanya bila tabelnya ada
create function pg_temp.p_sakelar() returns void language plpgsql as $$
declare o uuid;r jsonb;wh uuid;c1 uuid:=gen_random_uuid();c2 uuid:=gen_random_uuid();iid1 uuid;iid2 uuid;iid3 uuid;uS text:='a7100000-0000-4000-8000-000000000002';uA text:='a7100000-0000-4000-8000-000000000005';uD text:='a7100000-0000-4000-8000-000000000007';
 own text:='a7100000-0000-4000-8000-000000000001';fin text:='a7100000-0000-4000-8000-000000000006';
 u record;can_lock boolean;vis boolean;bad text:='';n int:=0;p jsonb;
begin
 if to_regclass('public.opname_petugas_aturan') is null then raise notice 'BP_NOTE P3 dilewati: tabel petugas SO (#662) belum ada di rantai ini (runner --petugas memasangnya)';return;end if;
 insert into public.item_categories(id,name) values(c1,'SL kategori satu '||c1),(c2,'SL kategori dua '||c2);
 o:=pg_temp.scn('P3 sakelar',$j$[{"c":"pk1","sell":1000,"layers":[{"q":5,"c":100,"d":9}],"count":4},{"c":"pk2","sell":1000,"layers":[{"q":5,"c":100,"d":9}]},{"c":"pk3","sell":1000,"layers":[{"q":6,"c":100,"d":9}]},{"c":"pk5","sell":1000,"layers":[{"q":3,"c":100,"d":9}]}]$j$::jsonb);
 iid1:=pg_temp.iid('pk1');iid2:=pg_temp.iid('pk2');iid3:=pg_temp.iid('pk3');
 select warehouse_id into wh from public.opname_orders where id=o;
 perform pg_temp.mk('pk6');perform pg_temp.mk('pk7');
 insert into public.stock(warehouse_id,item_id,qty) values(wh,pg_temp.iid('pk6'),0),(wh,pg_temp.iid('pk7'),0);
 update public.items set category_id=c2 where id=pg_temp.iid('pk6');update public.items set category_id=c1 where id=pg_temp.iid('pk7');
 update public.items set category_id=c1 where id in(iid1,iid2,pg_temp.iid('pk5'));update public.items set category_id=c2 where id=iid3;
 -- sakelar MATI (tidak ada baris): semua yang boleh menghitung melihat semua
 r:=pg_temp.hl(o,uS);perform pg_temp.ok(jsonb_array_length(r->'barang')=6 and (r->>'disaring_petugas')::boolean=false,'P3 tanpa baris sakelar: STAFF cabang A melihat 6 barang (perilaku lama)');
 insert into public.opname_petugas_aturan(order_id,wajib) values(o,false);
 r:=pg_temp.hl(o,uD);perform pg_temp.ok(jsonb_array_length(r->'barang')=6,'P3 sakelar MATI (baris wajib=false): dokter/ADMIN yang boleh posting melihat semua');
 -- sakelar MENYALA: petugas kategori satu (STAFF), petugas semua (ADMIN); dokter tidak ditugaskan
 update public.opname_petugas_aturan set wajib=true where order_id=o;
 insert into public.opname_petugas(order_id,user_id,nama,peran_akun,lingkup,category_id,status,ditugaskan_oleh,ditugaskan_peran) values
  (o,uS::uuid,'SL staf kasir','STAFF','kategori',c1,'aktif',own::uuid,'OWNER'),(o,uA::uuid,'SL admin','ADMIN','semua',null,'aktif',own::uuid,'OWNER');
 r:=pg_temp.hl(o,uS);
 perform pg_temp.ok((r->>'disaring_petugas')::boolean and jsonb_array_length(r->'barang')=4 and pg_temp.hrow(r,'pk1') is not null and pg_temp.hrow(r,'pk2') is not null and pg_temp.hrow(r,'pk5') is not null and pg_temp.hrow(r,'pk7') is not null and pg_temp.hrow(r,'pk3') is null and pg_temp.hrow(r,'pk6') is null,'P3 sakelar ON: petugas kategori satu melihat HANYA barang kategorinya (pk1,pk2,pk5,pk7), bukan pk3/pk6 (kategori dua)');
 p:=pg_temp.sl(o,uS);
 perform pg_temp.ok(p->'ringkasan' is not null and pg_temp.nrows(p)=3 and pg_temp.bar(p,'pk3') is null and (p->'ringkasan'->>'jumlah_belum_dihitung')::int=2 and (p->'ringkasan'->>'jumlah_dihitung')::int=1 and (p->'ringkasan'->>'jumlah_belum_dihitung_stok_nol')::int=1,'P3 sakelar ON: panel juga tersaring (3 baris, total dan hitungan stok-nol hanya barang yang boleh dilihat)');
 r:=pg_temp.hl(o,uA);p:=pg_temp.sl(o,uA);perform pg_temp.ok(jsonb_array_length(r->'barang')=6 and (p->'ringkasan'->>'jumlah_belum_dihitung_stok_nol')::int=2,'P3 sakelar ON: petugas "semua barang" (ADMIN) melihat 6 dan hitungan stok-nol lengkap (2)');
 r:=pg_temp.hl(o,uD);perform pg_temp.ok(pg_temp.hden(r),'P3 sakelar ON: akun yang boleh posting tetapi BUKAN petugas SO ini ditolak 42501');
 r:=pg_temp.hl(o,own);perform pg_temp.ok(jsonb_array_length(r->'barang')=6,'P3 sakelar ON: OWNER selalu melihat semua');
 r:=pg_temp.hl(o,fin);perform pg_temp.ok(jsonb_array_length(r->'barang')=6 and r->>'peran_lihat'='FINANCE','P3 sakelar ON: FINANCE (hanya baca) melihat semua seperti sebelumnya');
 -- penugasan di SO LAIN tidak berlaku
 declare o2 uuid;begin
  o2:=pg_temp.scn('P3 so lain',$j$[{"c":"pk4","sell":1000,"layers":[{"q":5,"c":100,"d":9}]}]$j$::jsonb);
  insert into public.opname_petugas_aturan(order_id,wajib) values(o2,true);
  r:=pg_temp.hl(o2,uS);perform pg_temp.ok(pg_temp.hden(r),'P3 penugasan di SO lain tidak berlaku untuk SO ini (sakelar ON, bukan petugas)');
 end;
 -- PARITAS dengan penegak penyimpanan (trigger opname_counts_d_petugas_wajib): "boleh mengunci barang X" <=> "melihat barang X", untuk akun yang lolos gerbang dasar
 for u in select * from (values('STAFF kasir (kategori satu)',uS),('ADMIN (semua)',uA),('DOCTOR (tidak ditugaskan)',uD),('OWNER',own)) v(n,id) loop
  for iid1 in select x from unnest(array[pg_temp.iid('pk2'),pg_temp.iid('pk3'),pg_temp.iid('pk5')]) x loop
   -- kunci betulan sebagai peran klien (INSERT pada barang yang belum punya hitungan; sub-blok dibatalkan)
   can_lock:=false;
   begin
    perform pg_temp.as_(u.id);set local role authenticated;
    insert into public.opname_counts(order_id,item_id,qty_fisik,qty_sistem,locked_by) values(o,iid1,1,0,u.id::uuid);
    can_lock:=true;
    raise exception 'ROLLBACK_TRY';
   exception when others then
    reset role;
    if sqlerrm<>'ROLLBACK_TRY' then can_lock:=false;end if;
   end;
   r:=pg_temp.hl(o,u.id);vis:=r->'barang' is not null and exists(select 1 from jsonb_array_elements(r->'barang') z where (z->>'item_id')::uuid=iid1);
   n:=n+1;
   if can_lock is distinct from vis then bad:=bad||' ['||u.n||' '||(select code from public.items where id=iid1)||' kunci='||can_lock||' lihat='||vis||']';end if;
  end loop;
 end loop;
 perform pg_temp.ok(bad='' and n=12,'P3 PARITAS dengan penegak penyimpanan #662: untuk setiap (akun x barang) boleh mengunci <=> melihat barang itu ('||n||' pasangan) '||bad);
 -- petugas baru ditugaskan lalu DICABUT
 insert into public.opname_petugas(order_id,user_id,nama,peran_akun,lingkup,category_id,status,ditugaskan_oleh,ditugaskan_peran) values(o,uD::uuid,'SL dokter','DOCTOR','kategori',c2,'aktif',own::uuid,'OWNER');
 r:=pg_temp.hl(o,uD);perform pg_temp.ok(jsonb_array_length(r->'barang')=2 and pg_temp.hrow(r,'pk3') is not null and pg_temp.hrow(r,'pk6') is not null,'P3 dokter ditugaskan kategori dua: melihat HANYA pk3 dan pk6');
 update public.opname_petugas set status='dicabut',dicabut_at=now() where order_id=o and user_id=uD::uuid;
 r:=pg_temp.hl(o,uD);perform pg_temp.ok(pg_temp.hden(r),'P3 petugas DICABUT: ditolak lagi');
 update public.opname_petugas_aturan set wajib=false where order_id=o;
 r:=pg_temp.hl(o,uD);perform pg_temp.ok(jsonb_array_length(r->'barang')=6,'P3 sakelar dimatikan lagi: kembali semua yang boleh menghitung melihat semua');
end$$;
select pg_temp.p_sakelar() where pg_temp.sec('P');

-- ═══ Q. DIFERENSIAL: rumus peramban dari data hitung == panel (sisi server) == POSTING NYATA ══════════════════════════
create function pg_temp.h_all() returns void language plpgsql as $$
declare i int;res text;cnt jsonb:='{}';nn int:=coalesce(nullif(current_setting('so.hcases',true),'')::int,150);bad text;lines int;
begin
 delete from rnd;perform setseed(0.5151);
 for i in 1..nn loop res:=pg_temp.rcase(2000+i,false,true);cnt:=jsonb_set(cnt,array[res],to_jsonb(coalesce((cnt->>res)::int,0)+1));end loop;
 select string_agg(label||': '||why,' | ' order by label) into bad from (select * from rnd where not pass order by label limit 3) x;
 select coalesce(sum(n),0) into lines from rnd;
 perform pg_temp.ok(not exists(select 1 from rnd where not pass),'Q rumus peramban dari data hitung == panel == POSTING NYATA dalam '||nn||' kasus acak. '||coalesce(bad,'')||' ('||cnt::text||')');
 perform pg_temp.ok(coalesce((cnt->>'HCOCOK')::int,0)>=nn*0.8,'Q cakupan: kasus yang dibandingkan >= 80% ('||coalesce(cnt->>'HCOCOK','0')||' dari '||nn||')');
 perform pg_temp.ok(lines>=nn*0.8,'Q cakupan: baris dibandingkan >= 0,8 per kasus ('||lines||')');
end$$;
select pg_temp.h_all() where pg_temp.sec('Q');

-- F. berkas uji peramban (runner --fixtures): cetak hfix sebagai NOTICE HFIX
create function pg_temp.f_dump() returns void language plpgsql as $$
declare x record;i int:=0;
begin
 delete from rnd;perform setseed(0.7373);
 for i in 1..coalesce(nullif(current_setting('so.hcases',true),'')::int,160) loop perform pg_temp.rcase(3000+i,false,true);end loop;
 for x in select * from (select distinct on (md5(item::text||fisik::text)) * from hfix order by md5(item::text||fisik::text)) z order by md5(label||item::text) limit 400 loop
  raise notice 'HFIX %',jsonb_build_object('lab',x.label,'item',x.item,'metode',x.metode,'sistem',x.sistem,'fisik',x.fisik,'exp',x.exp)::text;
 end loop;
end$$;
select pg_temp.f_dump() where coalesce(current_setting('so.sections',true),'')='FIX';

-- ═══ Z. REKAP ═══════════════════════════════════════════════════════════════════════════
select count(*) filter (where pass) as lulus,count(*) filter (where not pass) as gagal from rec;
do $z$ begin if exists(select 1 from rec where not pass) then raise exception 'SO_SELISIH_LANGSUNG: % pernyataan gagal',(select count(*) from rec where not pass);end if;end$z$;
rollback;
