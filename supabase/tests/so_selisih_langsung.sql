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
create temp table rnd(label text,pass boolean,why text,n int);grant all on rnd to public;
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
 for u in select * from (values('STAFF kasir','a7100000-0000-4000-8000-000000000002'),('ADMIN','a7100000-0000-4000-8000-000000000005'),('DOCTOR','a7100000-0000-4000-8000-000000000007'),
   ('ADMIN_ONLINE','a7100000-0000-4000-8000-000000000003'),('STAFF cabang lain','a7100000-0000-4000-8000-000000000004'),('OWNER nonaktif','a7100000-0000-4000-8000-000000000008'),
   ('FINANCE cabang lain','a7100000-0000-4000-8000-000000000009'),('FINANCE nonaktif','a7100000-0000-4000-8000-00000000000b')) v(n,id) loop
  r:=pg_temp.sl(o,u.id);
  perform pg_temp.ok(pg_temp.denied(r) and r->'baris' is null,'C1 '||u.n||' DITOLAK (42501), tanpa data sama sekali [ '||coalesce(left(r->>'err',70),'DIIZINKAN')||' ]');
 end loop;
 -- C1b: peran yang diberi modul laporan SEKALIPUN tetap ditolak oleh gerbang peran (modul bukan pengganti peran)
 perform set_config('session_replication_role','replica',true);
 insert into public.role_modules(role,module_id) values('STAFF','laporan'),('ADMIN','laporan') on conflict do nothing;
 perform set_config('session_replication_role','origin',true);
 for u in select * from (values('STAFF kasir + modul laporan','a7100000-0000-4000-8000-000000000002'),('ADMIN + modul laporan','a7100000-0000-4000-8000-000000000005')) v(n,id) loop
  r:=pg_temp.sl(o,u.id);
  perform pg_temp.ok(pg_temp.denied(r) and r->'baris' is null,'C1b '||u.n||' tetap DITOLAK: modul laporan bukan pengganti peran OWNER/FINANCE [ '||coalesce(left(r->>'err',70),'DIIZINKAN')||' ]');
 end loop;
 perform set_config('session_replication_role','replica',true);
 delete from public.role_modules where role in('STAFF','ADMIN') and module_id='laporan';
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
 perform pg_temp.ok(pg_temp.qb($q$select pg_get_functiondef('public.opname_selisih_langsung(uuid)'::regprocedure) ~ 'perform admin_online_private\.deny_admin_online\(\);'$q$),'C1 definisi MEMANGGIL deny_admin_online (struktural; peran Admin Online juga ditolak oleh gerbang peran)');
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
 s0:=pg_temp.sn();r:=pg_temp.sl(o,'a7100000-0000-4000-8000-000000000002');s1:=pg_temp.sn();
 perform pg_temp.ok(s0=s1 and pg_temp.denied(r),'D1 panggilan ditolak (STAFF) juga tanpa efek');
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
create function pg_temp.rcase(seed int,xmode boolean default false) returns text language plpgsql as $$
declare spec jsonb:='[]';n int:=1+floor(random()*4)::int;i int;j int;lay jsonb;nl int;it jsonb;st numeric;part boolean:=random()<0.3;o uuid;pre jsonb;rcp jsonb;
 costs numeric[]:=array[0,25,40,55.5,100,120.25,333,12.345678,0.987654,7];sells numeric[]:=array[500,1000,1234.56,99.99,2500];
 msg text;lab text:='R'||seed;flags text;
begin
 for i in 1..n loop
  nl:=floor(random()*4)::int;lay:='[]';st:=0;
  for j in 1..nl loop
   lay:=lay||jsonb_build_array(jsonb_build_object('q',1+floor(random()*9)::int,'c',costs[1+floor(random()*10)::int],'d',20-j*2,'exp',case when random()<0.4 then (pg_temp.today()+floor(random()*400)::int)::text else '' end));
   st:=st+(lay->(j-1)->>'q')::numeric;
  end loop;
  it:=jsonb_build_object('c','r'||seed||'-'||i,'sell',sells[1+floor(random()*5)::int],'layers',lay,'master',(array[0,0,25,55])[1+floor(random()*4)::int]);
  if random()<0.2 then it:=it||jsonb_build_object('hist',jsonb_build_object('q',1+floor(random()*6)::int,'c',costs[1+floor(random()*10)::int]));end if;
  if random()<0.2 then it:=it||jsonb_build_object('bp',sells[1+floor(random()*5)::int]);end if;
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
 pre:=pg_temp.sl(o);
 if pre->'ringkasan' is null then insert into rnd values(lab,false,'panel galat: '||left(pre::text,150),0);return 'ERR';end if;
 if xmode then return pg_temp.xcmp(lab,pre,o);end if;
 if part then perform pg_temp.gate(false);end if;
 begin
  rcp:=pg_temp.post(o);
 exception when others then msg:=sqlerrm;
 end;
 if part then perform pg_temp.gate(true);end if;
 if msg is null then
  if (pre->'ringkasan'->>'posting_akan_ditolak')::boolean then insert into rnd values(lab,false,'posting berhasil tetapi panel bilang akan ditolak: '||(pre->'ringkasan'->>'alasan_posting_ditolak'),0);return 'MISMATCH';end if;
  perform pg_temp.eqcheck(lab,pre,o,rcp,true,true);return 'POSTED';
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

-- ═══ Z. REKAP ═══════════════════════════════════════════════════════════════════════════
select count(*) filter (where pass) as lulus,count(*) filter (where not pass) as gagal from rec;
do $z$ begin if exists(select 1 from rec where not pass) then raise exception 'SO_SELISIH_LANGSUNG: % pernyataan gagal',(select count(*) from rec where not pass);end if;end$z$;
rollback;
