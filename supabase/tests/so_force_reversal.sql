-- SO-FORCE-REVERSAL (migrasi *_so_force_reversal): fictional fixtures in disposable PostgreSQL only; everything rolls back.
-- Dibuktikan: reverse_opname_line_force membalik baris SO tertahan per baris walau barang sudah terjual/dipakai/dipindah dan walau stok jadi minus;
-- kelas a/b/c/d; lapisan = max(stok,0); jurnal SCV/SCR seimbang, tiga akun, bertanggal hari ini; asli tak berubah; daftar ACC + sidik; idempotensi;
-- urutan terbaru->terlama; peran; periode; dry-run tanpa tulisan; efek stok minus (pagar jual, penerimaan menutup minus, SO menutup minus).
begin;
create function pg_temp.ok(value boolean, label text) returns void language plpgsql as $$begin
 if value is distinct from true then raise exception 'Assertion failed: %',label;end if;raise notice 'BP_PASS %',label;end$$;
create function pg_temp.reject(stmt text, expected text, label text) returns void language plpgsql as $$
declare failed boolean:=false;msg text;begin
 begin execute stmt;exception when others then failed:=true;msg:=sqlerrm;end;
 if not failed then raise exception 'Expected rejection: %',label;end if;
 if position(expected in msg)=0 then raise exception 'Unexpected rejection for %: %',label,msg;end if;
 raise notice 'BP_PASS %',label;
end$$;
create function pg_temp.as_(uid text) returns void language plpgsql as $$begin
 perform set_config('request.jwt.claim.sub',uid,true);perform set_config('request.jwt.claims','{"role":"authenticated"}',true);end$$;
create function pg_temp.today() returns date language sql as $$select (now() at time zone 'Asia/Jakarta')::date$$;

-- ── fixtures ────────────────────────────────────────────────────────────────────────────────
insert into auth.users(id,raw_user_meta_data) values
 ('5f100000-0000-4000-8000-000000000001','{"full_name":"SF owner"}'),('5f100000-0000-4000-8000-000000000002','{"full_name":"SF admin"}'),
 ('5f100000-0000-4000-8000-000000000003','{"full_name":"SF owner nonaktif"}'),('5f100000-0000-4000-8000-000000000004','{"full_name":"SF admin online"}'),
 ('5f100000-0000-4000-8000-000000000005','{"full_name":"SF finance"}'),('5f100000-0000-4000-8000-000000000006','{"full_name":"SF staff"}'),
 ('5f100000-0000-4000-8000-000000000007','{"full_name":"SF dokter"}');
update profiles set role='OWNER',is_active=true where id='5f100000-0000-4000-8000-000000000001';
update profiles set role='ADMIN',is_active=true where id='5f100000-0000-4000-8000-000000000002';
update profiles set role='OWNER',is_active=false where id='5f100000-0000-4000-8000-000000000003';
update profiles set role='ADMIN_ONLINE',is_active=true where id='5f100000-0000-4000-8000-000000000004';
update profiles set role='FINANCE',is_active=true where id='5f100000-0000-4000-8000-000000000005';
update profiles set role='STAFF',is_active=true where id='5f100000-0000-4000-8000-000000000006';
update profiles set role='DOCTOR',is_active=true where id='5f100000-0000-4000-8000-000000000007';
insert into role_capabilities(role,all_branches,create_accounts) values('ADMIN',false,false),('FINANCE',false,false),('STAFF',false,false),('DOCTOR',false,false) on conflict(role) do update set all_branches=false;
insert into branches(id,code,name,type) values('5f200000-0000-4000-8000-000000000001','SFA','SF klinik A','KLINIK');
insert into warehouses(id,branch_id,code,name,type) values('5f300000-0000-4000-8000-000000000001','5f200000-0000-4000-8000-000000000001','SFWA','SF gudang A','VET');
insert into user_branches(user_id,branch_id) select u,'5f200000-0000-4000-8000-000000000001' from unnest(array['5f100000-0000-4000-8000-000000000002','5f100000-0000-4000-8000-000000000005','5f100000-0000-4000-8000-000000000006','5f100000-0000-4000-8000-000000000007']::uuid[]) u;
insert into coa_accounts(code,name,type,normal_balance,is_header,is_active) values('170001','Persediaan fiktif','ASET','D',false,true),('720010','Beban selisih stok fiktif','BEBAN','D',false,true),
 ('810004','Pendapatan lain-lain fiktif','PENDAPATAN','K',false,true),('182001','Kasbon karyawan fiktif','ASET','D',false,true) on conflict(code) do update set is_active=true,is_header=false;
update accounting_locks set closed_until=null;
insert into public.employees(id,nama,status,branch_id) values('5f400000-0000-4000-8000-000000000001','Budi Karyawan SF','Aktif','5f200000-0000-4000-8000-000000000001');

create temp table it(code text primary key,id uuid);grant all on it to public;
create temp table res(name text primary key,r jsonb);grant all on res to public;
create temp table seq(n int);insert into seq values(0);grant all on seq to public;
create function pg_temp.wa() returns uuid language sql as $$select '5f300000-0000-4000-8000-000000000001'::uuid$$;
create function pg_temp.owner() returns text language sql as $$select '5f100000-0000-4000-8000-000000000001'$$;
create function pg_temp.iid(c text) returns uuid language sql as $$select id from it where code=c$$;
create function pg_temp.mk(c text,sell numeric default 1000,buy numeric default 0) returns void language plpgsql as $$begin
 insert into it values(c,gen_random_uuid());
 insert into public.items(id,code,name,unit,item_type,buy_price,sell_price) values(pg_temp.iid(c),'SF-'||c,'Barang '||c,'PCS','Persediaan',buy,sell);
 insert into public.stock(warehouse_id,item_id,qty) values(pg_temp.wa(),pg_temp.iid(c),0) on conflict do nothing;end$$;
-- lapisan sebelum SO: tanggal = hari ini - daysago
create function pg_temp.lay(c text,qty numeric,cost numeric,daysago int default 5) returns void language plpgsql as $$begin
 update seq set n=n+1;
 perform public.stock_in_fifo(pg_temp.wa(),pg_temp.iid(c),qty,cost,'fixture','FX-'||c||'-'||(select n from seq),pg_temp.today()-daysago,null);end$$;
-- penerimaan SESUDAH SO: lapisan baru (tanggal hari ini, created_at digeser supaya urutan FIFO pasti)
create function pg_temp.rcv(c text,qty numeric,cost numeric,hours int default 2) returns void language plpgsql as $$
declare r text;begin
 update seq set n=n+1;r:='RC-'||c||'-'||(select n from seq);
 perform public.stock_in_fifo(pg_temp.wa(),pg_temp.iid(c),qty,cost,'fixture',r,pg_temp.today(),null);
 update public.stock_layers set created_at=created_at+make_interval(hours=>hours) where source='fixture' and source_ref=r;
 update public.stock_moves set created_at=created_at+make_interval(hours=>hours) where source='fixture' and source_ref=r;end$$;
-- spec: [{"c":"kode","sell":n,"buy":n,"layers":[[qty,cost,daysago],..],"neg":n_sebelum_SO,"count":fisik}]
create function pg_temp.doc(label text,spec jsonb,dago int default 0) returns jsonb language plpgsql as $$
declare e jsonb;l jsonb;o uuid:=gen_random_uuid();counts jsonb:='{}';r jsonb;code text;begin
 for e in select * from jsonb_array_elements(spec) loop
  code:=label||'.'||(e->>'c');
  perform pg_temp.mk(code,coalesce((e->>'sell')::numeric,1000),coalesce((e->>'buy')::numeric,0));
  for l in select * from jsonb_array_elements(coalesce(e->'layers','[]')) loop perform pg_temp.lay(code,(l->>0)::numeric,(l->>1)::numeric,coalesce((l->>2)::int,5));end loop;
  if coalesce((e->>'neg')::numeric,0)>0 then perform public.stock_out_fifo(pg_temp.wa(),pg_temp.iid(code),(e->>'neg')::numeric,'transfer','NEG-'||code,pg_temp.today());end if;
  counts:=counts||jsonb_build_object(pg_temp.iid(code)::text,(e->>'count')::numeric);
 end loop;
 insert into public.opname_orders(id,no_opname,warehouse_id,penanggung_jawab) values(o,'OPO.SF.'||label,pg_temp.wa(),'Penghitung fiktif');
 perform pg_temp.as_(pg_temp.owner());
 r:=public.post_opname_atomic(o,pg_temp.today()-dago,counts);
 insert into res values(label,r||jsonb_build_object('order_id',o)) on conflict(name) do update set r=excluded.r;return r;end$$;
-- SO kedua/ketiga atas barang yang sudah ada (label baru, lebih BARU 'hours' jam)
create function pg_temp.so2(label text,codes text[],counts numeric[],hours int default 1) returns jsonb language plpgsql as $$
declare o uuid:=gen_random_uuid();cj jsonb:='{}';r jsonb;i int;begin
 for i in 1..array_length(codes,1) loop cj:=cj||jsonb_build_object(pg_temp.iid(codes[i])::text,counts[i]);end loop;
 insert into public.opname_orders(id,no_opname,warehouse_id,penanggung_jawab,created_at) values(o,'OPO.SF.'||label,pg_temp.wa(),'Penghitung fiktif',now()+interval '1 day');
 perform pg_temp.as_(pg_temp.owner());
 r:=public.post_opname_atomic(o,pg_temp.today(),cj);
 alter table public.opname_results disable trigger user;
 update public.opname_results set created_at=created_at+make_interval(hours=>hours) where id=(r->>'result_id')::uuid;
 alter table public.opname_results enable trigger user;
 update public.stock_document_issue_proofs p set source_document=(select to_jsonb(rr) from public.opname_results rr where rr.id=p.document_id) where p.kind='opname' and p.document_id=(r->>'result_id')::uuid;
 update public.stock_moves set created_at=created_at+make_interval(hours=>hours) where source='opname' and source_ref=r->>'no_hasil';
 update public.stock_layers set created_at=created_at+make_interval(hours=>hours) where source='opname' and source_ref=r->>'no_hasil';
 insert into res values(label,r||jsonb_build_object('order_id',o)) on conflict(name) do update set r=excluded.r;return r;end$$;
create function pg_temp.rid(label text) returns uuid language sql as $$select (r->>'result_id')::uuid from res where name=label$$;
create function pg_temp.ref(label text) returns text language sql as $$select r->>'no_hasil' from res where name=label$$;
create function pg_temp.id(code text) returns uuid language sql as $$select pg_temp.iid(code)$$;
create function pg_temp.q(code text) returns numeric language sql as $$select qty from public.stock where warehouse_id=pg_temp.wa() and item_id=pg_temp.iid(code)$$;
create function pg_temp.lq(code text) returns numeric language sql as $$select coalesce(sum(qty_left),0) from public.stock_layers where warehouse_id=pg_temp.wa() and item_id=pg_temp.iid(code)$$;
create function pg_temp.lv(code text) returns numeric language sql as $$select coalesce(sum(qty_left*unit_cost),0) from public.stock_layers where warehouse_id=pg_temp.wa() and item_id=pg_temp.iid(code)$$;
-- sisa lapisan hasil SO suatu dokumen untuk satu barang
create function pg_temp.sol(label text,code text) returns numeric language sql as $$select qty_left from public.stock_layers where warehouse_id=pg_temp.wa() and item_id=pg_temp.iid(code) and source='opname' and source_ref=pg_temp.ref(label)$$;
-- penjualan SESUDAH SO (created_at +1 jam)
create function pg_temp.sale(code text,qty numeric,src text default 'sale') returns void language plpgsql as $$
declare r text:='SF-'||src||'-'||code||'-'||(select n from seq);begin
 update seq set n=n+1;
 perform public.stock_out_fifo(pg_temp.wa(),pg_temp.iid(code),qty,src,r,pg_temp.today());
 update public.stock_moves set created_at=created_at+interval '1 hour' where source=src and source_ref=r;end$$;
create function pg_temp.inv() returns int language sql as $$
 select count(*)::int from public.stock s where s.warehouse_id=pg_temp.wa() and coalesce((select sum(l.qty_left) from public.stock_layers l where l.warehouse_id=s.warehouse_id and l.item_id=s.item_id),0)<>greatest(s.qty,0)$$;
create function pg_temp.unbalanced() returns int language sql as $$
 select count(*)::int from (select e.id from public.journal_entries e join public.journal_lines l on l.entry_id=e.id group by e.id having sum(l.debit-l.credit)<>0) x$$;
-- sidik stok + lapisan + kartu stok satu barang
create function pg_temp.snap(code text) returns text language sql as $$
 select md5(coalesce((select jsonb_agg(to_jsonb(s) order by s.warehouse_id)::text from public.stock s where s.item_id=pg_temp.iid(code) and s.warehouse_id=pg_temp.wa()),'')||
  coalesce((select jsonb_agg(to_jsonb(l) order by l.id)::text from public.stock_layers l where l.item_id=pg_temp.iid(code)),'')||
  coalesce((select jsonb_agg(to_jsonb(m) order by m.id)::text from public.stock_moves m where m.item_id=pg_temp.iid(code)),''))$$;
-- sidik dokumen asal: hasil, baris, perintah, jurnal SO asal, mutasi SO asal, identitas lapisan (semua kolom kecuali qty_left)
create function pg_temp.orig(label text) returns text language sql as $$
 select md5(coalesce((select jsonb_agg(to_jsonb(r))::text from public.opname_results r where r.id=pg_temp.rid(label)),'')||
  coalesce((select jsonb_agg(to_jsonb(i) order by i.item_id)::text from public.opname_result_items i where i.result_id=pg_temp.rid(label)),'')||
  coalesce((select jsonb_agg(to_jsonb(o))::text from public.opname_orders o where o.id=(select (r->>'order_id')::uuid from res where name=label)),'')||
  coalesce((select jsonb_agg(to_jsonb(e) order by e.id)::text from public.journal_entries e where e.source='opname' and e.source_ref=pg_temp.ref(label)),'')||
  coalesce((select jsonb_agg(to_jsonb(l) order by l.id)::text from public.journal_lines l where l.entry_id in(select id from public.journal_entries where source='opname' and source_ref=pg_temp.ref(label))),'')||
  coalesce((select jsonb_agg(to_jsonb(m) order by m.id)::text from public.stock_moves m where m.source='opname' and m.source_ref=pg_temp.ref(label)),'')||
  coalesce((select jsonb_agg(to_jsonb(l)-'qty_left' order by l.id)::text from public.stock_layers l where l.warehouse_id=pg_temp.wa()),''))$$;
create function pg_temp.salesnap() returns text language sql as $$select md5(coalesce((select jsonb_agg(to_jsonb(m) order by m.id)::text from public.stock_moves m where m.source in('sale','transfer','klinik')),''))$$;
-- jurnal koreksi (SCV/SCR) satu koreksi: saldo bersih per akun dan nilai mutasi pembalik
create function pg_temp.cj(cid text) returns jsonb language sql as $$
 select coalesce(jsonb_object_agg(code,net),'{}') from (select a.code,sum(l.debit-l.credit) net from public.journal_lines l join public.coa_accounts a on a.id=l.account_id
  join public.journal_entries e on e.id=l.entry_id where e.source in('stock-correct-reverse','stock-correction') and e.source_ref=cid group by a.code) x$$;
create function pg_temp.cjn(cid text,code text) returns numeric language sql as $$select coalesce((pg_temp.cj(cid)->>code)::numeric,0)$$;
create function pg_temp.mv(cid text) returns numeric language sql as $$select coalesce(sum(qty*unit_cost),0) from public.stock_moves where source='stock-correct-reverse' and source_ref=cid$$;
create function pg_temp.cnt(src text,cid text) returns int language sql as $$select count(*)::int from public.journal_entries where source=src and source_ref=cid$$;

-- jalur RESMI (correct_stock_document) dicoba pada dokumen: true bila ditolak dengan pesan yang diharapkan; ch = {"kode":qty} (kode tanpa label)
create function pg_temp.offx(label text,ch jsonb) returns text language plpgsql as $$
declare d uuid:=pg_temp.rid(label);rws jsonb;p jsonb;r jsonb;k text;begin
 update seq set n=n+1;k:='sf-off-'||label||'-'||(select n from seq);
 begin
  perform pg_temp.as_(pg_temp.owner());
  select jsonb_agg(jsonb_build_object('item_id',x->>'item_id','qty',coalesce((ch->>substr(c.code,length(label)+2))::numeric,(x->>'qty')::numeric)) order by x->>'item_id') into rws
   from jsonb_array_elements(public.get_stock_document_correction('opname',d)->'rows') x left join it c on c.id=(x->>'item_id')::uuid;
  p:=public.preview_stock_document_correction('opname',d,rws);
  r:=public.correct_stock_document('opname',d,rws,'Koreksi resmi uji',k,p->>'token');
  raise exception 'TRY_OK:%',r::text;
 exception when others then return sqlerrm;end;end$$;
create function pg_temp.reject_official(label text,ch jsonb,expected text) returns boolean language sql as $$select position(expected in pg_temp.offx(label,ch))>0$$;
-- rencana (mode rencana: tanpa sidik) -> daftar ACC -> sidik -> terapkan
create function pg_temp.plan(label text,codes text[] default null) returns jsonb language plpgsql as $$
declare lines jsonb;begin
 perform pg_temp.as_(pg_temp.owner());
 select jsonb_agg(jsonb_build_object('item_id',x->>'item_id') order by x->>'item_id') into lines from jsonb_array_elements(public.get_stock_document_correction('opname',pg_temp.rid(label))->'rows') x
  where (x->>'selisih')::numeric<>0 and (codes is null or (x->>'item_id')::uuid in(select pg_temp.iid(c) from unnest(codes) c));
 return public.reverse_opname_line_force(pg_temp.rid(label),lines,null,null,null,true);end$$;
create function pg_temp.accof(p jsonb) returns jsonb language sql as $$
 select coalesce(jsonb_agg(jsonb_build_object('item_id',x->>'item_id','cls',x->>'cls','selisih',x->'selisih','stock_after',x->'stock_after','value',x->'value') order by x->>'item_id'),'[]') from jsonb_array_elements(p->'lines') x$$;
create function pg_temp.force(label text,codes text[] default null,acc jsonb default null,reason text default 'Uji paksa SO') returns jsonb language plpgsql as $$
declare p jsonb;a jsonb;sha text;r jsonb;begin
 if acc is null then p:=pg_temp.plan(label,codes);a:=pg_temp.accof(p);else a:=acc;end if;
 sha:=public.opname_force_doc_sha(pg_temp.rid(label),a);
 perform pg_temp.as_(pg_temp.owner());
 r:=public.reverse_opname_line_force(pg_temp.rid(label),a,reason,'so-force-'||pg_temp.ref(label)||'-'||left(sha,8),sha,false);
 update seq set n=n+1;insert into res values(label||'.f'||(select n from seq),r);return r;end$$;
-- galat atau 'OK' (sub-transaksi dibatalkan: tidak ada efek)
create function pg_temp.forcex(label text,codes text[] default null,acc jsonb default null) returns text language plpgsql as $$begin
 begin perform pg_temp.force(label,codes,acc);raise exception 'TRY_OK';
 exception when others then return case when sqlerrm='TRY_OK' then 'OK' else sqlerrm end;end;end$$;
create function pg_temp.sk(r jsonb,code text) returns text language sql as $$select x->>'code' from jsonb_array_elements(r->'skipped') x where (x->>'item_id')::uuid=pg_temp.iid(code)$$;
create function pg_temp.ln(r jsonb,code text) returns jsonb language sql as $$select x from jsonb_array_elements(r->'lines') x where (x->>'item_id')::uuid=pg_temp.iid(code)$$;
create function pg_temp.cid(r jsonb) returns text language sql as $$select r->>'correction_id'$$;

-- Fixture SO sebagian (dokumen lama yang sudah terposting): pagar darurat SO partial (#660) dimatikan HANYA agar fixture bisa dibuat; S17 menyalakannya lagi.
do $$begin if to_regclass('public.opname_partial_gate') is not null then execute 'update public.opname_partial_gate set enabled=false,note=''fixture uji SO paksa''';end if;end$$;
-- ═════════ S1 kelas a1: selisih lebih, lapisan SO utuh, penjualan memakai lapisan lama ═════════
select pg_temp.doc('a1','[{"c":"x","layers":[[10,100,6]],"count":15},{"c":"y","layers":[[6,40,6]],"count":6}]');
select pg_temp.sale('a1.x',3);
create temp table a1pre as select pg_temp.orig('a1') o,pg_temp.salesnap() s,pg_temp.snap('a1.y') y;grant all on a1pre to public;
select pg_temp.ok(pg_temp.q('a1.x')=12 and pg_temp.sol('a1','a1.x')=5 and pg_temp.inv()=0,'S1 prasyarat: stok 12, lapisan SO utuh (5), lapisan = stok');
create temp table a1p as select pg_temp.plan('a1') p;grant all on a1p to public;
select pg_temp.ok((select p->>'applied'='1' and jsonb_array_length(p->'skipped')=0 and (p->'lines'->0->>'cls')='a' and (p->'lines'->0->>'selisih')::numeric=5 and (p->'lines'->0->>'stock_after')::numeric=7 and (p->'lines'->0->>'value')::numeric=500 and (p->'lines'->0->>'neg_qty')::numeric=0 from a1p),'S1 rencana: 1 baris kelas a, selisih 5, stok sesudah 7, nilai 500, tanpa minus');
select pg_temp.ok(pg_temp.q('a1.x')=12 and pg_temp.snap('a1.y')=(select y from a1pre) and (select count(*) from stock_document_corrections where document_id=pg_temp.rid('a1'))=0,'S1 rencana (dry-run) tidak menulis apa pun');
create temp table a1r as select pg_temp.force('a1') r;grant all on a1r to public;
select pg_temp.ok((select (r->>'applied')::int=1 and jsonb_array_length(r->'skipped')=0 and (r->>'revision')::int=1 and (r->>'scv')::int=1 and (r->>'scr')::boolean=false from a1r),'S1 terapkan: 1 baris, revisi 1, 1 jurnal pembalik, tanpa jurnal pengganti (semua baris dibalik)');
select pg_temp.ok(pg_temp.q('a1.x')=7 and pg_temp.lq('a1.x')=7 and pg_temp.sol('a1','a1.x')=0 and pg_temp.inv()=0,'S1 stok 7 = stok sebelum SO dikurangi penjualan; lapisan SO 0 (baris lapisan dipertahankan sebagai jejak); lapisan = stok');
select pg_temp.ok((select qty_in=5 and qty_left=0 from public.stock_layers where source='opname' and source_ref=pg_temp.ref('a1') and item_id=pg_temp.id('a1.x')),'S1 baris lapisan SO tetap ada (qty_in 5, sisa 0)');
select pg_temp.ok((select count(*)=1 and min(qty)=-5 and min(unit_cost)=100 and min(tanggal)=pg_temp.today() from public.stock_moves where source='stock-correct-reverse' and source_ref=(select r->>'correction_id' from a1r)),'S1 satu mutasi stock-correct-reverse: qty -5, biaya 100, tanggal hari ini');
select pg_temp.ok(pg_temp.orig('a1')=(select o from a1pre),'S1 dokumen asal (hasil, baris, perintah, jurnal SO, mutasi SO, identitas lapisan) tidak berubah satu bit');
select pg_temp.ok(pg_temp.salesnap()=(select s from a1pre),'S1 mutasi penjualan/HPP yang sudah tercatat tidak berubah');
select pg_temp.ok(pg_temp.snap('a1.y')=(select y from a1pre),'S1 barang lain pada dokumen yang sama (tidak ada selisih) tidak disentuh');
select pg_temp.ok(pg_temp.cjn((select r->>'correction_id' from a1r),'170001')=-500 and pg_temp.cjn((select r->>'correction_id' from a1r),'810004')=500 and pg_temp.cjn((select r->>'correction_id' from a1r),'720010')=0 and pg_temp.mv((select r->>'correction_id' from a1r))=-500,'S1 jurnal koreksi: persediaan -500, pendapatan lain +500 (membalik), nilai mutasi -500');
select pg_temp.ok(pg_temp.unbalanced()=0 and (select bool_and(e.tanggal=pg_temp.today()) from public.journal_entries e where e.source in('stock-correct-reverse','stock-correction') and e.source_ref=(select r->>'correction_id' from a1r)),'S1 semua jurnal seimbang dan koreksi bertanggal hari ini');
select pg_temp.ok((select e.no_jurnal like 'SCV.%' from public.journal_entries e where e.source='stock-correct-reverse' and e.source_ref=(select r->>'correction_id' from a1r)),'S1 nomor jurnal pembalik SCV.*');
select pg_temp.ok((select count(*)=1 and min(cls)='a' and min(neg_qty)=0 and min(value_moved)=500 and min(value_residual)=0 and min(acc_sha)=(select r->>'doc_sha' from a1r) and min(actor_id::text)=pg_temp.owner() from public.opname_force_reversal_lines where correction_id::text=(select r->>'correction_id' from a1r)),'S1 audit: satu baris (kelas a, minus 0, nilai 500, sisa 0, sidik, pelaku)');
select pg_temp.ok((select (x->>'selisih')::numeric=0 and (x->>'qty')::numeric=(x->>'qty_sistem')::numeric from jsonb_array_elements(public.get_stock_document_correction('opname',pg_temp.rid('a1'))->'rows') x where (x->>'item_id')::uuid=pg_temp.id('a1.x')),'S1 pembaca resmi: baris efektif x sekarang selisih 0 (qty = qty sistem)');
select pg_temp.ok((select c.reason='Uji paksa SO' and c.revision=1 and c.created_by::text=pg_temp.owner() and (c.after_state->'force'->>'policy')='P_ALL' and (c.after_state->>'charge_checked')='true' from stock_document_corrections c where c.document_id=pg_temp.rid('a1')),'S1 baris stock_document_corrections: alasan, revisi, pelaku, kebijakan P_ALL, charge_checked');
select pg_temp.ok((select (res.r->>'applied')::int=1 from res where name=(select name from res where name like 'a1.f%' limit 1)) and (select count(*) from stock_document_correction_requests where document_id=pg_temp.rid('a1'))=1,'S1 satu baris kunci idempotensi');

-- ═════════ S2 kelas a2: selisih kurang, ambilan dua lapisan, penjualan + penerimaan sesudahnya ═════════
select pg_temp.doc('a2','[{"c":"x","layers":[[3,10,6],[4,25,5]],"count":2},{"c":"z","layers":[[5,10,6]],"count":5}]');
select pg_temp.ok(pg_temp.q('a2.x')=2 and pg_temp.lv('a2.x')=50,'S2 prasyarat: SO kurang 5 mengambil 3@10 + 2@25; sisa 2@25');
select pg_temp.sale('a2.x',2);
select pg_temp.rcv('a2.x',10,30);
create temp table a2pre as select pg_temp.orig('a2') o,pg_temp.salesnap() s,pg_temp.snap('a2.z') z;grant all on a2pre to public;
create temp table a2p as select pg_temp.plan('a2') p;grant all on a2p to public;
select pg_temp.ok((select (p->'lines'->0->>'cls')='a' and (p->'lines'->0->>'selisih')::numeric=-5 and (p->'lines'->0->>'stock_after')::numeric=15 and (p->'lines'->0->>'value')::numeric=80 from a2p),'S2 rencana: kelas a, selisih -5, stok sesudah 15, nilai 80 (= biaya ambilan asli 30 + 50)');
create temp table a2r as select pg_temp.force('a2') r;grant all on a2r to public;
select pg_temp.ok(pg_temp.q('a2.x')=15 and pg_temp.lq('a2.x')=15 and pg_temp.inv()=0,'S2 stok 15 = lapisan 15 (lapisan 3 + 2 dikembalikan + penerimaan 10)');
select pg_temp.ok((select string_agg(qty_left::text||'@'||unit_cost::text,',' order by unit_cost) from public.stock_layers where item_id=pg_temp.id('a2.x') and source='fixture')='3@10,2@25,10@30','S2 qty dikembalikan ke lapisan yang diambil SO pada biaya ambilan asli (3@10, 2@25); penerimaan 10@30 utuh');
select pg_temp.ok(pg_temp.cjn((select r->>'correction_id' from a2r),'170001')=80 and pg_temp.cjn((select r->>'correction_id' from a2r),'720010')=-80 and pg_temp.mv((select r->>'correction_id' from a2r))=80 and (select (r->>'scr')::boolean=false from a2r),'S2 jurnal koreksi: persediaan +80, beban selisih -80 (membalik), tanpa jurnal pengganti');
select pg_temp.ok(pg_temp.orig('a2')=(select o from a2pre) and pg_temp.salesnap()=(select s from a2pre) and pg_temp.snap('a2.z')=(select z from a2pre),'S2 dokumen asal, HPP penjualan tercatat dan barang lain tidak berubah');
select pg_temp.sale('a2.x',3);
select pg_temp.ok((select m.unit_cost from public.stock_moves m where m.source='sale' and m.item_id=pg_temp.id('a2.x') and m.qty=-3 order by m.created_at desc limit 1)=10 and pg_temp.inv()=0,'S2 penjualan berikutnya memakai lapisan lama yang dikembalikan (biaya 10), lapisan = stok');

-- ═════════ S3 kelas a3: lapisan SO sebagian terpakai, sisanya diserap lapisan lain (FIFO resmi) ═════════
select pg_temp.doc('a3','[{"c":"x","layers":[[10,100,6]],"count":15}]');
select pg_temp.sale('a3.x',12);
select pg_temp.rcv('a3.x',20,130);
select pg_temp.ok(pg_temp.q('a3.x')=23 and pg_temp.sol('a3','a3.x')=3 and pg_temp.inv()=0,'S3 prasyarat: lapisan SO tersisa 3 (2 sudah terjual), penerimaan 20@130, stok 23');
create temp table a3pre as select pg_temp.orig('a3') o,pg_temp.salesnap() s;grant all on a3pre to public;
create temp table a3p as select pg_temp.plan('a3') p;grant all on a3p to public;
select pg_temp.ok((select (p->'lines'->0->>'cls')='a' and (p->'lines'->0->>'stock_after')::numeric=18 and (p->'lines'->0->>'value')::numeric=560 and (p->'lines'->0->>'value_layers')::numeric=560 and (p->'lines'->0->>'value_residual')::numeric=-60 from a3p),'S3 rencana: nilai 560 = sisa SO 3x100 + 2 dari penerimaan x130; sisa laba/rugi SO -60');
create temp table a3r as select pg_temp.force('a3') r;grant all on a3r to public;
select pg_temp.ok(pg_temp.q('a3.x')=18 and pg_temp.lq('a3.x')=18 and pg_temp.lv('a3.x')=18*130 and pg_temp.sol('a3','a3.x')=0 and pg_temp.inv()=0,'S3 stok 18 (lapisan penerimaan 18@130); lapisan SO 0; nilai lapisan = nilai yang tersisa');
select pg_temp.ok((select (r->>'scr')::boolean and (r->>'scv')::int=1 from a3r),'S3 satu SCV + satu SCR (sisa nilai baris yang dibalik)');
select pg_temp.ok(pg_temp.cjn((select r->>'correction_id' from a3r),'170001')=-560 and pg_temp.cjn((select r->>'correction_id' from a3r),'720010')=60 and pg_temp.cjn((select r->>'correction_id' from a3r),'810004')=500 and pg_temp.mv((select r->>'correction_id' from a3r))=-560,'S3 jurnal koreksi: persediaan -560 = nilai lapisan yang keluar; 810004 +500 (balik laba SO), 720010 +60 (rugi: lapisan lain lebih mahal)');
select pg_temp.ok(pg_temp.unbalanced()=0,'S3 semua jurnal seimbang');
select pg_temp.ok((select x.value_old=500 and x.value_residual=-60 from public.opname_force_reversal_lines x where x.correction_id::text=(select r->>'correction_id' from a3r)),'S3 audit: nilai lama 500, sisa -60');
select pg_temp.ok((select (x->>'value')::numeric=-60 from jsonb_array_elements((select after_state->'rows' from stock_document_corrections where document_id=pg_temp.rid('a3'))) x where (x->>'item_id')::uuid=pg_temp.id('a3.x')),'S3 baris efektif dokumen membawa sisa nilai -60 (selisih 0)');
select pg_temp.ok(pg_temp.orig('a3')=(select o from a3pre) and pg_temp.salesnap()=(select s from a3pre),'S3 dokumen asal dan HPP penjualan tercatat tidak berubah');

-- ═════════ S4 kelas b: stok jadi MINUS (barang sudah terjual melebihi stok sebelum SO) ═════════
select pg_temp.doc('b1','[{"c":"x","layers":[[2,100,6]],"count":6},{"c":"w","layers":[[2,100,6]],"count":6}]');
select pg_temp.sale('b1.x',5);select pg_temp.sale('b1.w',6);
select pg_temp.ok(pg_temp.q('b1.x')=1 and pg_temp.sol('b1','b1.x')=1 and pg_temp.q('b1.w')=0,'S4 prasyarat: x stok 1 (lapisan SO 1), w stok 0 (semua terjual)');
create temp table b1pre as select pg_temp.orig('b1') o,pg_temp.salesnap() s;grant all on b1pre to public;
create temp table b1p as select pg_temp.plan('b1') p;grant all on b1p to public;
select pg_temp.ok((select (pg_temp.ln(p,'b1.x')->>'cls')='b' and (pg_temp.ln(p,'b1.x')->>'stock_after')::numeric=-3 and (pg_temp.ln(p,'b1.x')->>'neg_qty')::numeric=3 and (pg_temp.ln(p,'b1.x')->>'value')::numeric=400 and (pg_temp.ln(p,'b1.x')->>'value_negative')::numeric=300
  and (pg_temp.ln(p,'b1.w')->>'cls')='b' and (pg_temp.ln(p,'b1.w')->>'stock_after')::numeric=-4 and (pg_temp.ln(p,'b1.w')->>'neg_qty')::numeric=4 from b1p),'S4 rencana: x kelas b (stok sesudah -3, minus 3 dinilai 300), w kelas b (stok sesudah -4)');
create temp table b1r as select pg_temp.force('b1') r;grant all on b1r to public;
select pg_temp.ok(pg_temp.q('b1.x')=-3 and pg_temp.q('b1.w')=-4 and pg_temp.lq('b1.x')=0 and pg_temp.lq('b1.w')=0 and pg_temp.inv()=0,'S4 stok minus (-3, -4); lapisan = max(stok,0) = 0 (invarian lapisan tetap)');
select pg_temp.ok(pg_temp.cjn((select r->>'correction_id' from b1r),'170001')=-800 and pg_temp.cjn((select r->>'correction_id' from b1r),'810004')=800 and pg_temp.cjn((select r->>'correction_id' from b1r),'720010')=0 and pg_temp.unbalanced()=0,'S4 jurnal penuh d x biaya SO (400+400): persediaan -800, pendapatan lain +800, seimbang');
select pg_temp.ok((select min(neg_qty)=3 and max(neg_qty)=4 and min(value_negative)=300 and min(cls)='b' from public.opname_force_reversal_lines where correction_id::text=(select r->>'correction_id' from b1r)),'S4 audit mencatat minus 3 dan 4 serta nilainya (300, 400)');
select pg_temp.ok(pg_temp.orig('b1')=(select o from b1pre) and pg_temp.salesnap()=(select s from b1pre),'S4 dokumen asal dan HPP penjualan tercatat tidak berubah');
-- akibat untuk penjualan: pagar jual menolak barang dengan saldo minus ("tersedia 0")
select pg_temp.reject(format('select public.sale_stock_assert_available(%L,%L,1)',pg_temp.wa(),pg_temp.id('b1.x')),'tersedia 0','S4 pagar jual (tidak dilonggarkan): barang bersaldo minus tidak bisa dijual, tertulis "tersedia 0"');
select pg_temp.reject(format('select public.sale_stock_assert_available(%L,%L,1)',pg_temp.wa(),pg_temp.id('b1.w')),'tersedia 0','S4 pagar jual menolak barang bersaldo minus (w)');
-- penerimaan berikutnya menutup minus dulu: tidak ada lapisan hantu, lapisan hanya sisa unit
select pg_temp.rcv('b1.x',10,130);
select pg_temp.ok(pg_temp.q('b1.x')=7 and pg_temp.lq('b1.x')=7 and (select qty_in=7 and unit_cost=130 from public.stock_layers where item_id=pg_temp.id('b1.x') and source='fixture' and qty_in>2) and pg_temp.inv()=0,'S4 penerimaan 10@130 menutup minus 3 lebih dulu: stok 7, lapisan baru 7@130 (HPP lapisan = biaya penerimaan, bukan 0)');
select pg_temp.sale('b1.x',1);
select pg_temp.ok((select m.unit_cost from public.stock_moves m where m.source='sale' and m.item_id=pg_temp.id('b1.x') and m.qty=-1)=130,'S4 penjualan sesudah minus tertutup memakai HPP lapisan 130 (tidak Rp0, tanpa pesan COST_MISSING)');
-- SO baru menutup minus (w: stok -4, hitung fisik 2)
select pg_temp.so2('b1s',array['b1.w'],array[2]::numeric[],2);
select pg_temp.ok((select (x->>'selisih')::numeric=6 and (x->>'qty_sistem')::numeric=-4 from jsonb_array_elements(public.get_stock_document_correction('opname',pg_temp.rid('b1s'))->'rows') x) and pg_temp.q('b1.w')=2 and pg_temp.lq('b1.w')=2 and pg_temp.inv()=0,'S4 SO baru atas barang minus (sistem -4, fisik 2): selisih +6, stok 2, lapisan 2 (SO menutup minus; lapisan hanya sisa unit)');

-- ═════════ S5 kelas d: dua SO untuk barang yang sama; urutan terbaru -> terlama ═════════
select pg_temp.doc('d1','[{"c":"x","layers":[[10,50,6]],"count":14}]');
select pg_temp.so2('d2',array['d1.x'],array[20]::numeric[],1);
select pg_temp.ok(pg_temp.q('d1.x')=20 and pg_temp.sol('d1','d1.x')=4 and pg_temp.sol('d2','d1.x')=6 and pg_temp.inv()=0,'S5 prasyarat: SO1 +4 (lapisan 4), SO2 (lebih baru) +6 (lapisan 6), stok 20');
select pg_temp.ok(pg_temp.sk(pg_temp.plan('d1'),'d1.x')='NEWER_SO_PENDING','S5 rencana SO lama lebih dulu: baris dilewati NEWER_SO_PENDING (SO yang lebih baru belum dibalik)');
select pg_temp.ok(pg_temp.forcex('d1',null,jsonb_build_array(jsonb_build_object('item_id',pg_temp.id('d1.x'),'cls','d','selisih',4,'stock_after',16,'value',200))) like 'SO_FORCE_NONE%','S5 terapkan SO lama lebih dulu: ditolak seluruhnya (SO_FORCE_NONE), tidak ada yang ditulis');
select pg_temp.ok(pg_temp.q('d1.x')=20 and pg_temp.inv()=0 and (select count(*) from stock_document_corrections where document_id in(pg_temp.rid('d1'),pg_temp.rid('d2')))=0,'S5 penolakan tidak meninggalkan efek');
create temp table d2p as select pg_temp.plan('d2') p;grant all on d2p to public;
select pg_temp.ok((select (pg_temp.ln(p,'d1.x')->>'cls')='d' and (pg_temp.ln(p,'d1.x')->>'stock_after')::numeric=14 and (pg_temp.ln(p,'d1.x')->>'value')::numeric=300 from d2p),'S5 rencana SO terbaru: kelas d (barang disentuh lebih dari satu SO), stok sesudah 14, nilai 300');
select pg_temp.force('d2');
select pg_temp.ok(pg_temp.q('d1.x')=14 and pg_temp.sol('d2','d1.x')=0 and pg_temp.sol('d1','d1.x')=4 and pg_temp.inv()=0,'S5 SO terbaru dibalik dulu: stok 14, lapisan SO2 0, lapisan SO1 tetap utuh 4');
create temp table d1p as select pg_temp.plan('d1') p;grant all on d1p to public;
select pg_temp.ok((select (pg_temp.ln(p,'d1.x')->>'cls')='d' and (pg_temp.ln(p,'d1.x')->>'stock_after')::numeric=10 and (pg_temp.ln(p,'d1.x')->>'value')::numeric=200 from d1p),'S5 rencana SO lama sesudah yang baru dibalik: lolos, stok sesudah 10, nilai 200');
select pg_temp.force('d1');
select pg_temp.ok(pg_temp.q('d1.x')=10 and pg_temp.lq('d1.x')=10 and pg_temp.lv('d1.x')=500 and pg_temp.inv()=0 and pg_temp.unbalanced()=0,'S5 hasil akhir: stok 10 = stok sebelum kedua SO (10 @ 50), jurnal seimbang');
select pg_temp.ok((select count(*)=2 and min(cls)='d' from public.opname_force_reversal_lines where item_id=pg_temp.id('d1.x')),'S5 audit dua baris kelas d');
-- campuran: SO baru kurang (mengambil lapisan lama), SO lama lebih
select pg_temp.doc('e1','[{"c":"x","layers":[[10,50,6]],"count":14}]');
select pg_temp.so2('e2',array['e1.x'],array[11]::numeric[],1);
select pg_temp.ok(pg_temp.q('e1.x')=11 and pg_temp.sol('e1','e1.x')=4 and pg_temp.lq('e1.x')=11,'S5b prasyarat: SO1 +4, SO2 kurang 3 (mengambil lapisan lama): stok 11');
select pg_temp.ok(pg_temp.sk(pg_temp.plan('e1'),'e1.x')='NEWER_SO_PENDING','S5b SO lama lebih dulu ditolak');
select pg_temp.force('e2');select pg_temp.force('e1');
select pg_temp.ok(pg_temp.q('e1.x')=10 and pg_temp.lq('e1.x')=10 and pg_temp.lv('e1.x')=500 and pg_temp.inv()=0,'S5b setelah balik SO baru (kurang) lalu SO lama (lebih): stok 10 @ 50 = sebelum kedua SO');
-- kelas b berurutan: SO lama kurang, SO baru lebih habis terjual -> minus berantai tetap konsisten dengan "seolah SO tidak ada"
select pg_temp.doc('n1','[{"c":"x","layers":[[5,10,6]],"count":2}]');
select pg_temp.so2('n2',array['n1.x'],array[9]::numeric[],1);
select pg_temp.sale('n1.x',9);
select pg_temp.ok(pg_temp.q('n1.x')=0 and pg_temp.inv()=0,'S5c prasyarat: SO1 kurang 3 (stok 5->2), SO2 +7 (stok 9), semua 9 terjual: stok 0');
select pg_temp.force('n2');
select pg_temp.ok(pg_temp.q('n1.x')=-7 and pg_temp.lq('n1.x')=0 and pg_temp.inv()=0,'S5c balik SO2: stok -7 (minus 7), lapisan 0');
create temp table n1p as select pg_temp.plan('n1') p;grant all on n1p to public;
select pg_temp.ok((select (pg_temp.ln(p,'n1.x')->>'cls')='b' and (pg_temp.ln(p,'n1.x')->>'stock_after')::numeric=-4 and (pg_temp.ln(p,'n1.x')->>'neg_qty')::numeric=4 and (pg_temp.ln(p,'n1.x')->>'value')::numeric=30 from n1p),'S5c rencana SO1 kurang atas stok minus: 3 unit menutup minus (tanpa lapisan), stok sesudah -4, nilai 30 (biaya ambilan asli)');
select pg_temp.force('n1');
select pg_temp.ok(pg_temp.q('n1.x')=-4 and pg_temp.lq('n1.x')=0 and pg_temp.lv('n1.x')=0 and pg_temp.inv()=0 and pg_temp.unbalanced()=0,'S5c hasil: stok -4 = 5 - 9 (seolah kedua SO tidak pernah ada); lapisan 0; jurnal seimbang');
select pg_temp.ok((select (x.stock_after=-4 and x.value_moved=30 and x.value_residual=0) from public.opname_force_reversal_lines x where x.item_id=pg_temp.id('n1.x') and x.selisih<0),'S5c audit SO1: nilai 30, sisa 0, stok sesudah -4');

-- ═════════ S6 kelas c: biaya SO Rp0, lapisan Rp0, qty_sistem NEGATIF (bentuk OPR.00012) ═════════
select pg_temp.doc('c1','[{"c":"n1","neg":1,"count":0},{"c":"z1","count":3},{"c":"t1","layers":[[4,10,6]],"count":1},{"c":"ok1","layers":[[5,10,6]],"count":8}]');
-- t1: SO kurang 3 mengambil lapisan; lapisan itu (dan buktinya) kemudian berharga 0 (seperti baris OPR.00012 dengan lapisan Rp0); jurnal SO tetap memuat biaya 10
select set_config('session_replication_role','replica',true);
update public.stock_layers set unit_cost=0 where item_id=pg_temp.id('c1.t1') and source='fixture';
update public.stock_document_issue_proofs p set takes=(select jsonb_agg(t||'{"unit_cost":0}'::jsonb) from jsonb_array_elements(p.takes) t) where p.document_id=pg_temp.rid('c1') and p.item_id=pg_temp.id('c1.t1');
select set_config('session_replication_role','origin',true);
select pg_temp.rcv('c1.n1',5,20);
select pg_temp.ok((select (x->>'qty_sistem')::numeric=-1 and (x->>'selisih')::numeric=1 from jsonb_array_elements(public.get_stock_document_correction('opname',pg_temp.rid('c1'))->'rows') x where (x->>'item_id')::uuid=pg_temp.id('c1.n1')) and pg_temp.q('c1.n1')=5 and pg_temp.lq('c1.n1')=5,'S6 prasyarat: n1 qty_sistem -1, SO +1 tanpa lapisan (menutup minus), kemudian penerimaan 5@20: stok 5');
select pg_temp.ok((select m.unit_cost=0 from public.stock_moves m where m.source='opname' and m.source_ref=pg_temp.ref('c1') and m.item_id=pg_temp.id('c1.n1')) and not exists(select 1 from public.stock_layers where source='opname' and source_ref=pg_temp.ref('c1') and item_id=pg_temp.id('c1.n1')),'S6 prasyarat: mutasi SO n1 berbiaya 0 dan tidak membuat lapisan');
-- Sejak 20261231950000 (koreksi_so_sistem_minus) jalur resmi tidak lagi menolak dokumen karena baris LAIN bersistem minus: hanya baris minus yang diubah yang tertahan.
-- offe: koreksi resmi + akibatnya {r: jawaban | err: galat, q/lq: stok & lapisan ok1, tetap: baris lain (di luar ok1) yang sama persis, inv, unb}; semuanya dibatalkan lagi.
create function pg_temp.offe(ch jsonb) returns jsonb language plpgsql as $$
declare d uuid:=pg_temp.rid('c1');rws jsonb;p jsonb;r jsonb;h jsonb;a text[];c text[]:=array['c1.n1','c1.t1','c1.z1'];begin
 select array_agg(pg_temp.snap(x) order by x) into a from unnest(c) x;
 begin
  perform pg_temp.as_(pg_temp.owner());
  select jsonb_agg(jsonb_build_object('item_id',x->>'item_id','qty',coalesce((ch->>substr(i.code,4))::numeric,(x->>'qty')::numeric)) order by x->>'item_id') into rws
   from jsonb_array_elements(public.get_stock_document_correction('opname',d)->'rows') x join it i on i.id=(x->>'item_id')::uuid;
  p:=public.preview_stock_document_correction('opname',d,rws);
  r:=public.correct_stock_document('opname',d,rws,'Koreksi resmi uji','sf-offe-'||md5(ch::text),p->>'token');
  h:=jsonb_build_object('r',r,'q',pg_temp.q('c1.ok1'),'lq',pg_temp.lq('c1.ok1'),'inv',pg_temp.inv(),'unb',pg_temp.unbalanced(),'tetap',(select array_agg(pg_temp.snap(x) order by x)=a from unnest(c) x));
  raise exception 'BATALKAN';
 exception when others then if sqlerrm<>'BATALKAN' then h:=jsonb_build_object('err',sqlerrm);end if;end;
 return h;end$$;
create temp table c1o as select pg_temp.offe('{"ok1":7}') lain,pg_temp.offe('{"n1":1}') minus,pg_temp.offe('{"ok1":7,"n1":1}') campur,pg_temp.offe('{"t1":2}') t1;grant all on c1o to public;
select pg_temp.ok((select (lain->'r'->>'applied')::int=1 and lain->'r'->'blocked'='[]' and (lain->>'q')::numeric=7 and (lain->>'lq')::numeric=7 and (lain->>'tetap')::boolean and lain->>'inv'='0' and lain->>'unb'='0' from c1o),'S6 jalur resmi: baris n1 bersistem minus yang TIDAK diubah tidak menghalangi koreksi ok1 (8 -> 7, 0 tertahan); n1, t1, z1 sama persis; lapisan = stok; jurnal seimbang');
select pg_temp.ok((select minus->>'err'='Koreksi tidak bisa disimpan: semua baris yang diubah tertahan. Barang c1.n1: Stok sistem barang ini minus (-1) saat dokumen dibuat, jadi baris ini tidak bisa dibalik dengan aman dan tidak diubah. Betulkan jumlahnya lewat Penyesuaian Persediaan.' from c1o),'S6 jalur resmi: hanya baris minus n1 yang diubah: tertahan dengan alasan stok sistem minus (-1)');
select pg_temp.ok((select (campur->'r'->>'applied')::int=1 and jsonb_array_length(campur->'r'->'blocked')=1 and (campur->'r'->'blocked'->0->>'item_id')::uuid=pg_temp.id('c1.n1') and campur->'r'->'blocked'->0->>'reason' like 'Stok sistem barang ini minus (-1) %' and (campur->>'q')::numeric=7 and (campur->>'lq')::numeric=7 and (campur->>'tetap')::boolean and campur->>'inv'='0' and campur->>'unb'='0' from c1o),'S6 jalur resmi: n1 dan ok1 diubah bersama: hanya n1 tertahan dan tidak berubah, ok1 tetap diterapkan (8 -> 7)');
select pg_temp.ok((select t1->>'err'='Koreksi tidak bisa disimpan: semua baris yang diubah tertahan. Barang c1.t1: Lapisan FIFO sumber sudah terpakai atau berubah. Rekonsiliasi diperlukan' from c1o),'S6 jalur resmi: t1 tertahan karena lapisannya sendiri berubah, bukan karena n1 bersistem minus');
select pg_temp.ok(pg_temp.q('c1.ok1')=8 and pg_temp.q('c1.n1')=5 and not exists(select 1 from public.stock_document_corrections where document_id=pg_temp.rid('c1')),'S6 percobaan jalur resmi dibatalkan seluruhnya: ok1 8, n1 5, belum ada koreksi pada dokumen');
create temp table c1p as select pg_temp.plan('c1',array['c1.n1','c1.z1','c1.t1']) p;grant all on c1p to public;
select pg_temp.ok((select p->>'applied'='3' and (pg_temp.ln(p,'c1.n1')->>'cls')='c' and (pg_temp.ln(p,'c1.z1')->>'cls')='c' and (pg_temp.ln(p,'c1.t1')->>'cls')='c' and (pg_temp.ln(p,'c1.n1')->>'value')::numeric=20 and (pg_temp.ln(p,'c1.n1')->>'value_residual')::numeric=-20 and (pg_temp.ln(p,'c1.n1')->>'stock_after')::numeric=4 and (pg_temp.ln(p,'c1.t1')->>'value')::numeric=0 and (pg_temp.ln(p,'c1.t1')->>'value_residual')::numeric=-30 from c1p),'S6 rencana: 3 baris kelas c; n1 mengeluarkan 1 unit dari lapisan 20 (nilai 20) karena SO mencatat 0; stok sesudah 4');
create temp table c1pre as select pg_temp.orig('c1') o,pg_temp.snap('c1.ok1') ok1;grant all on c1pre to public;
create temp table c1r as select pg_temp.force('c1',array['c1.n1','c1.z1','c1.t1']) r;grant all on c1r to public;
select pg_temp.ok(pg_temp.q('c1.n1')=4 and pg_temp.lq('c1.n1')=4 and pg_temp.lv('c1.n1')=80 and pg_temp.q('c1.z1')=0 and pg_temp.sol('c1','c1.z1')=0 and pg_temp.q('c1.t1')=4 and pg_temp.lq('c1.t1')=4 and pg_temp.inv()=0,'S6 stok: n1 4 (seolah SO tidak ada: -1 + 5), z1 0 (lapisan Rp0 dikeluarkan), t1 4 (kembali ke lapisan yang kini Rp0); lapisan = stok');
select pg_temp.ok(pg_temp.snap('c1.ok1')=(select ok1 from c1pre) and pg_temp.orig('c1')=(select o from c1pre),'S6 baris di luar daftar (ok1) dan dokumen asal tidak berubah');
select pg_temp.ok(pg_temp.cjn((select r->>'correction_id' from c1r),'170001')=-20 and pg_temp.cjn((select r->>'correction_id' from c1r),'720010')=20 and pg_temp.mv((select r->>'correction_id' from c1r))=-20 and pg_temp.unbalanced()=0,'S6 jurnal koreksi: hanya rugi 20 (satu unit dari lapisan 20 yang dulu SO catat Rp0)');
select pg_temp.ok((select (r->>'scr')::boolean from c1r),'S6 jurnal pengganti SCR memuat nilai baris ok1 yang tidak dibalik + sisa -20');
select pg_temp.ok((select count(*)=3 and bool_and(cls='c') and bool_and(neg_qty=0) from public.opname_force_reversal_lines where correction_id::text=(select r->>'correction_id' from c1r)),'S6 audit: 3 baris kelas c, tanpa minus');
select pg_temp.ok((select (x->>'qty')::numeric=-1 and (x->>'selisih')::numeric=0 from jsonb_array_elements(public.get_stock_document_correction('opname',pg_temp.rid('c1'))->'rows') x where (x->>'item_id')::uuid=pg_temp.id('c1.n1')),'S6 baris efektif n1: selisih 0 dan qty = qty sistem -1 (dibalik sampai keadaan sebelum SO)');
select pg_temp.ok(pg_temp.reject_official('c1','{"t1":3}','Isi jumlah valid'),'S6 sesudah paksa: jalur resmi tetap menolak dokumen (baris efektif n1 bernilai qty -1): gagal tertutup yang terdokumentasi');

-- ═════════ S7 bukti rusak: baris DILEWATI dan dilaporkan dengan kode (tidak pernah ditulis dengan perkiraan) ═════════
select pg_temp.doc('p1','[{"c":"s","layers":[[10,100,6]],"count":15},{"c":"k","layers":[[3,10,6],[4,25,5]],"count":2}]');
create function pg_temp.plant(sql text,label text,code text) returns text language plpgsql as $$
declare r jsonb;begin
 begin
  perform set_config('session_replication_role','replica',true);execute sql;perform set_config('session_replication_role','origin',true);
  r:=pg_temp.plan(label,array[code]);
  raise exception using errcode='FRC02',message=coalesce(pg_temp.sk(r,code),'APPLIED:'||coalesce(r->>'applied','?'));
 exception when sqlstate 'FRC02' then return sqlerrm;when others then return 'ERR:'||sqlerrm;end;end$$;
select pg_temp.ok(pg_temp.plant('select 1','p1','p1.s')='APPLIED:1' and pg_temp.plant('select 1','p1','p1.k')='APPLIED:1','S7 kontrol: tanpa kerusakan kedua baris diterapkan (rencana)');
select pg_temp.ok(pg_temp.plant(format('delete from public.stock_layers where item_id=%L and source=''opname'';update public.stock set qty=qty-5 where item_id=%L',pg_temp.id('p1.s'),pg_temp.id('p1.s')),'p1','p1.s')='SURPLUS_LAYER','S7 lapisan hasil SO hilang (saldo = lapisan): SURPLUS_LAYER');
select pg_temp.ok(pg_temp.plant(format('update public.stock_layers set unit_cost=99 where item_id=%L and source=''opname''',pg_temp.id('p1.s')),'p1','p1.s')='SURPLUS_LAYER','S7 biaya lapisan SO berbeda dari mutasi SO: SURPLUS_LAYER');
select pg_temp.ok(pg_temp.plant(format('update public.stock_layers set qty_in=6,qty_left=6 where item_id=%L and source=''opname'';update public.stock set qty=qty+1 where item_id=%L',pg_temp.id('p1.s'),pg_temp.id('p1.s')),'p1','p1.s')='SURPLUS_LAYER','S7 qty masuk lapisan SO lebih besar dari selisih: SURPLUS_LAYER');
select pg_temp.ok(pg_temp.plant(format('insert into public.stock_layers(warehouse_id,item_id,tanggal,qty_in,qty_left,unit_cost,source,source_ref) select warehouse_id,item_id,tanggal,qty_in,0,unit_cost,source,source_ref from public.stock_layers where item_id=%L and source=''opname''',pg_temp.id('p1.s')),'p1','p1.s')='SURPLUS_LAYER','S7 dua lapisan hasil SO: SURPLUS_LAYER (ganda)');
select pg_temp.ok(pg_temp.plant(format('update public.stock set qty=qty+1 where item_id=%L',pg_temp.id('p1.s')),'p1','p1.s')='STOCK_LAYERS','S7 saldo tidak sama dengan jumlah lapisan: STOCK_LAYERS');
select pg_temp.ok(pg_temp.plant(format('update public.stock set qty=qty-1 where item_id=%L',pg_temp.id('p1.k')),'p1','p1.k')='STOCK_LAYERS','S7 saldo kurang dari lapisan (baris kurang): STOCK_LAYERS');
select pg_temp.ok(pg_temp.plant(format('delete from public.stock_document_issue_proofs where item_id=%L',pg_temp.id('p1.k')),'p1','p1.k')='EVIDENCE_TAKES','S7 bukti ambilan hilang: EVIDENCE_TAKES');
select pg_temp.ok(pg_temp.plant(format('update public.stock_document_issue_proofs set takes=jsonb_set(takes,''{0,qty}'',''1'') where item_id=%L',pg_temp.id('p1.k')),'p1','p1.k')='EVIDENCE_TAKES','S7 jumlah ambilan tidak sama dengan selisih: EVIDENCE_TAKES');
select pg_temp.ok(pg_temp.plant(format('update public.opname_results set created_at=created_at+interval ''1 second'' where id=%L',pg_temp.rid('p1')),'p1','p1.k')='EVIDENCE_TAKES','S7 dokumen pengeluaran asal berubah sejak diposting: EVIDENCE_TAKES');
select pg_temp.ok(pg_temp.plant(format('update public.stock_layers set unit_cost=11 where item_id=%L and unit_cost=10',pg_temp.id('p1.k')),'p1','p1.k')='TAKES_LAYER','S7 biaya lapisan ambilan berubah: TAKES_LAYER');
select pg_temp.ok(pg_temp.plant(format('update public.stock_layers set qty_left=qty_in where item_id=%L and unit_cost=10;update public.stock set qty=qty+3 where item_id=%L',pg_temp.id('p1.k'),pg_temp.id('p1.k')),'p1','p1.k')='TAKES_LAYER','S7 pengembalian melebihi qty masuk lapisan: TAKES_LAYER');
select pg_temp.ok(pg_temp.plant(format('delete from public.stock_layers where item_id=%L and unit_cost=25;update public.stock set qty=qty-2 where item_id=%L',pg_temp.id('p1.k'),pg_temp.id('p1.k')),'p1','p1.k')='TAKES_LAYER','S7 lapisan ambilan hilang: TAKES_LAYER');
select pg_temp.ok(pg_temp.plant(format('update public.items set is_active=false where id=%L',pg_temp.id('p1.s')),'p1','p1.s')='ITEM','S7 barang tidak aktif: ITEM');
select pg_temp.ok(pg_temp.plant(format('delete from public.stock where item_id=%L',pg_temp.id('p1.s')),'p1','p1.s')='ITEM','S7 saldo stok tidak ada: ITEM');
select pg_temp.ok(pg_temp.plant(format('update public.stock_moves set unit_cost=unit_cost+1 where item_id=%L and source=''opname'';update public.stock_layers set unit_cost=unit_cost+1 where item_id=%L and source=''opname''',pg_temp.id('p1.s'),pg_temp.id('p1.s')),'p1','p1.s') like 'ERR:SO_FORCE_DOC: nilai jurnal%','S7 nilai mutasi SO tidak cocok dengan jurnal sumber: dokumen ditolak (SO_FORCE_DOC)');
select pg_temp.ok(pg_temp.plant(format('delete from public.stock_moves where item_id=%L and source=''opname''',pg_temp.id('p1.s')),'p1','p1.s') like 'ERR:SO_FORCE_DOC: bukti mutasi sumber%','S7 mutasi SO hilang: dokumen ditolak (bukti mutasi sumber tidak lengkap)');
select pg_temp.ok(pg_temp.plant(format('insert into public.stock_moves(tanggal,warehouse_id,item_id,qty,unit_cost,source,source_ref) values(current_date,%L,%L,1,1,''opname'',%L)',pg_temp.wa(),pg_temp.id('a1.y'),pg_temp.ref('p1')),'p1','p1.s') like 'ERR:SO_FORCE_DOC: mutasi sumber di luar rincian%','S7 mutasi sumber untuk barang di luar rincian dokumen: ditolak');
select pg_temp.ok(pg_temp.plant(format('insert into public.stock_moves(tanggal,warehouse_id,item_id,qty,unit_cost,source,source_ref) values(current_date,%L,%L,1,1,''opname'',%L)',pg_temp.wa(),pg_temp.id('p1.s'),pg_temp.ref('p1')),'p1','p1.s') like 'ERR:SO_FORCE_DOC: bukti mutasi sumber%','S7 dua mutasi sumber untuk satu baris: ditolak (bukti tidak lengkap)');
select pg_temp.ok(pg_temp.plant(format('insert into public.branches(id,code,name,type) values(%L,''SFZ'',''Z'',''KLINIK'');update public.journal_entries set branch_id=%L where source=''opname'' and source_ref=%L','5f200000-0000-4000-8000-0000000000aa','5f200000-0000-4000-8000-0000000000aa',pg_temp.ref('p1')),'p1','p1.s') like 'ERR:SO_FORCE_DOC: jurnal sumber tidak utuh%','S7 jurnal sumber berbeda cabang dari gudang: ditolak');
select pg_temp.ok(pg_temp.plant(format('insert into public.journal_lines(entry_id,account_id,debit,credit) select e.id,a.id,5,0 from public.journal_entries e,public.coa_accounts a where e.source=''opname'' and e.source_ref=%L and a.code=''170001'';insert into public.journal_lines(entry_id,account_id,debit,credit) select e.id,a.id,0,5 from public.journal_entries e,public.coa_accounts a where e.source=''opname'' and e.source_ref=%L and a.code=''170001''',pg_temp.ref('p1'),pg_temp.ref('p1')),'p1','p1.s') like 'ERR:SO_FORCE_DOC: rincian debit/kredit%','S7 jurnal sumber dengan debit dan kredit tambahan yang saling menghapus (neto sama, rincian beda): ditolak'); 
select pg_temp.ok(pg_temp.plant('delete from public.accounting_locks','p1','p1.s') like 'ERR:SO_FORCE_DOC: status tutup buku%','S7 status tutup buku tidak ada: ditolak');
select pg_temp.ok(pg_temp.plant(format('update public.journal_entries set voided_at=now() where source=''opname'' and source_ref=%L',pg_temp.ref('p1')),'p1','p1.s') like 'ERR:SO_FORCE_DOC: jurnal sumber tidak utuh%','S7 jurnal sumber di-void: SO_FORCE_DOC jurnal sumber tidak utuh');
select pg_temp.ok(pg_temp.plant(format('update public.journal_lines set debit=debit+1 where entry_id in(select id from public.journal_entries where source=''opname'' and source_ref=%L) and debit>0',pg_temp.ref('p1')),'p1','p1.s') like 'ERR:SO_FORCE_DOC: jurnal sumber tidak utuh%','S7 jurnal sumber tidak seimbang: ditolak');
select pg_temp.ok(pg_temp.plant(format('update public.journal_lines set account_id=(select id from public.coa_accounts where code=''182001'') where id=(select l.id from public.journal_lines l join public.journal_entries e on e.id=l.entry_id where e.source=''opname'' and e.source_ref=%L limit 1)',pg_temp.ref('p1')),'p1','p1.s') like 'ERR:SO_FORCE_DOC: jurnal sumber memiliki akun lain%','S7 jurnal sumber memuat akun di luar 170001/720010/810004: ditolak');
select pg_temp.ok(pg_temp.plant('update public.coa_accounts set is_active=false where code=''810004''','p1','p1.s') like 'ERR:SO_FORCE_DOC: akun%','S7 akun pendapatan lain tidak aktif: ditolak');
select pg_temp.ok(pg_temp.plant(format('update public.opname_results set invoice_id=gen_random_uuid() where id=%L',pg_temp.rid('p1')),'p1','p1.s') like 'ERR:SO_FORCE_DOC: hasil opname memiliki faktur%' and true,'S7 hasil opname bertagihan faktur: ditolak');
select pg_temp.ok(pg_temp.plant(format('update public.opname_orders set status=''Terbuka'' where id=%L',(select (r->>'order_id')::uuid from res where name='p1')),'p1','p1.s') like 'ERR:%Hasil opname belum selesai%','S7 perintah opname tidak Selesai (Terbuka): ditolak oleh sumber resmi');
select pg_temp.ok(pg_temp.plant('create or replace function public.inventory_is_average() returns boolean language sql as ''select true''','p1','p1.s') like 'ERR:%HPP average%','S7 HPP rata-rata aktif: ditolak');
select pg_temp.ok(pg_temp.plant('update public.accounting_locks set closed_until=current_date','p1','p1.s') like 'ERR:%Periode sumber%','S7 periode akuntansi ditutup sampai hari SO: ditolak');
select pg_temp.ok(pg_temp.plant('update public.inventory_costing_settings set closed_through=current_date','p1','p1.s') like 'ERR:Periode persediaan sampai%','S7 periode persediaan ditutup sampai hari ini: ditolak (pagar tanggal mutasi persediaan)');

-- ═════════ S8 daftar ACC + sidik: hanya baris yang di-ACC, hanya bila kelas/stok/nilai/selisih belum berubah ═════════
select pg_temp.doc('g1','[{"c":"x","layers":[[10,100,6]],"count":15},{"c":"y","layers":[[10,100,6]],"count":13},{"c":"w","layers":[[6,40,6]],"count":4}]');
create function pg_temp.verify(label text,acc jsonb) returns jsonb language plpgsql as $$
declare sha text:=public.opname_force_doc_sha(pg_temp.rid(label),acc);begin
 perform pg_temp.as_(pg_temp.owner());return public.reverse_opname_line_force(pg_temp.rid(label),acc,null,null,sha,true);end$$;
create function pg_temp.mod_acc(acc jsonb,code text,k text,v jsonb) returns jsonb language sql as $$
 select jsonb_agg(case when e->>'item_id'=pg_temp.iid(code)::text then e||jsonb_build_object(k,v) else e end order by e->>'item_id') from jsonb_array_elements(acc) e$$;
create temp table g1p as select pg_temp.plan('g1') p;grant all on g1p to public;
create temp table g1acc as select pg_temp.accof(p) a from g1p;grant all on g1acc to public;
select pg_temp.ok((select p->>'applied'='3' from g1p) and (select jsonb_array_length(a)=3 from g1acc),'S8 rencana dokumen 3 baris (x lebih 5, y lebih 3, w kurang 2)');
select pg_temp.reject(format('select public.reverse_opname_line_force(%L,%L::jsonb,''Uji'',%L,%L,false)',pg_temp.rid('g1'),(select a from g1acc),'so-force-'||pg_temp.ref('g1')||'-'||left(repeat('a',64),8),repeat('a',64)),'SO_FORCE_SHA','S8 sidik tidak cocok dengan daftar: ditolak (SO_FORCE_SHA)');
select pg_temp.reject(format('select public.reverse_opname_line_force(%L,%L::jsonb,''Uji'',%L,%L,false)',pg_temp.rid('g1'),(select a from g1acc),'so-force-salah',public.opname_force_doc_sha(pg_temp.rid('g1'),(select a from g1acc))),'SO_FORCE_ARGS: kunci permintaan','S8 kunci permintaan bukan so-force-<no hasil>-<8 hex sidik>: ditolak');
select pg_temp.reject(format('select public.reverse_opname_line_force(%L,%L::jsonb,''Uji'',%L,%L,false)',pg_temp.rid('g1'),(select a from g1acc),'so-force-'||pg_temp.ref('g1')||'-xxxxxxxx','XYZ'),'SO_FORCE_ARGS: sidik ACC wajib','S8 sidik bukan 64 hex: ditolak');
select pg_temp.reject(format('select public.reverse_opname_line_force(%L,%L::jsonb,''Uji'',%L,null,false)',pg_temp.rid('g1'),(select a from g1acc),'so-force-'||pg_temp.ref('g1')||'-xxxxxxxx'),'SO_FORCE_ARGS: sidik ACC wajib','S8 terapkan tanpa sidik: ditolak');
select pg_temp.reject(format('select public.reverse_opname_line_force(%L,%L::jsonb,''  '',%L,%L,false)',pg_temp.rid('g1'),(select a from g1acc),'so-force-'||pg_temp.ref('g1')||'-'||left(public.opname_force_doc_sha(pg_temp.rid('g1'),(select a from g1acc)),8),public.opname_force_doc_sha(pg_temp.rid('g1'),(select a from g1acc))),'SO_FORCE_ARGS','S8 alasan kosong: ditolak');
select pg_temp.reject(format('select public.reverse_opname_line_force(%L,%L::jsonb,''Uji'',''k'',%L,true)',pg_temp.rid('g1'),'[]',repeat('a',64)),'SO_FORCE_LINES','S8 daftar kosong ditolak');
select pg_temp.reject(format('select public.reverse_opname_line_force(%L,%L::jsonb,''Uji'',''k'',%L,true)',pg_temp.rid('g1'),(select jsonb_build_array(a->0,a->0) from g1acc),repeat('a',64)),'SO_FORCE_LINES','S8 barang ganda dalam daftar ditolak');
select pg_temp.reject(format('select public.reverse_opname_line_force(%L,%L::jsonb,''Uji'',''k'',%L,true)',pg_temp.rid('g1'),(select jsonb_build_array((a->0)-'cls') from g1acc),repeat('a',64)),'SO_FORCE_LINES','S8 entri tanpa kelas ditolak');
select pg_temp.reject(format('select public.reverse_opname_line_force(%L,%L::jsonb,''Uji'',''k'',%L,true)',pg_temp.rid('g1'),(select jsonb_build_array((a->0)||'{"value":-1}') from g1acc),repeat('a',64)),'SO_FORCE_LINES','S8 nilai negatif ditolak');
select pg_temp.reject(format('select public.reverse_opname_line_force(%L,%L::jsonb,''Uji'',''k'',%L,true)',pg_temp.rid('g1'),(select jsonb_build_array((a->0)||'{"selisih":0}') from g1acc),repeat('a',64)),'SO_FORCE_LINES','S8 selisih 0 ditolak');
select pg_temp.reject(format('select public.reverse_opname_line_force(%L,%L::jsonb,''Uji'',''k'',%L,true)',pg_temp.rid('g1'),'{"a":1}',repeat('a',64)),'SO_FORCE_LINES','S8 daftar bukan array ditolak');
select pg_temp.reject(format('select public.reverse_opname_line_force(%L,%L::jsonb,''Uji'',''k'',%L,true)',pg_temp.rid('g1'),'[1,2]',repeat('a',64)),'SO_FORCE_LINES','S8 entri bukan objek ditolak');
-- daftar parsial: hanya x di-ACC; y dan w tidak disentuh sama sekali
create temp table g1pre as select pg_temp.snap('g1.y') y,pg_temp.snap('g1.w') w;grant all on g1pre to public;
create temp table g1r1 as select pg_temp.force('g1',null,(select jsonb_build_array(a->(select i-1 from generate_series(1,3) i where (a->(i-1)->>'item_id')=pg_temp.id('g1.x')::text)) from g1acc)) r;grant all on g1r1 to public;
select pg_temp.ok((select (r->>'applied')::int=1 and (r->>'revision')::int=1 from g1r1) and pg_temp.snap('g1.y')=(select y from g1pre) and pg_temp.snap('g1.w')=(select w from g1pre) and pg_temp.q('g1.x')=10,'S8 daftar hanya x: x dibalik; y dan w (di luar daftar) tidak disentuh satu bit');
select pg_temp.ok((select (x->>'selisih')::numeric=3 and x->>'src'='opname' from jsonb_array_elements(public.get_stock_document_correction('opname',pg_temp.rid('g1'))->'rows') x where (x->>'item_id')::uuid=pg_temp.id('g1.y')) and (select (x->>'selisih')::numeric=-2 from jsonb_array_elements(public.get_stock_document_correction('opname',pg_temp.rid('g1'))->'rows') x where (x->>'item_id')::uuid=pg_temp.id('g1.w')),'S8 baris efektif: y tetap +3 dan w tetap -2 (masih tertahan), x selisih 0');
select pg_temp.ok((select (r->>'scr')::boolean and (r->>'scv')::int=1 from g1r1),'S8 SCV membalik jurnal SO lama, SCR membawa nilai y dan w (tidak dibalik)');
select pg_temp.ok(abs(pg_temp.cjn((select r->>'correction_id' from g1r1),'170001')+500)<0.001 and abs(pg_temp.mv((select r->>'correction_id' from g1r1))+500)<0.001,'S8 jurnal koreksi dokumen: persediaan bergerak tepat -500 (nilai baris x) walau jurnal SO membawa tiga baris');
-- baris di daftar yang tidak ada pada dokumen dilaporkan (bersama baris sah)
create temp table g1v as select pg_temp.verify('g1',(select jsonb_build_array(a->(select i-1 from generate_series(1,3) i where (a->(i-1)->>'item_id')=pg_temp.id('g1.y')::text),jsonb_build_object('item_id',pg_temp.id('a1.y'),'cls','a','selisih',1,'stock_after',0,'value',1)) from g1acc)) v;grant all on g1v to public;
select pg_temp.ok((select (v->>'applied')::int=1 and pg_temp.sk(v,'a1.y')='LINE_NOT_HELD' from g1v),'S8 barang yang bukan baris dokumen: dilewati LINE_NOT_HELD, baris sah tetap jalan');
-- baris sah kedua dan ketiga (revisi 2) ; baris yang sudah dibalik: LINE_NOT_HELD
create temp table g1r2 as select pg_temp.force('g1',array['g1.y','g1.w']) r;grant all on g1r2 to public;
select pg_temp.ok((select (r->>'revision')::int=2 and (r->>'applied')::int=2 from g1r2) and pg_temp.q('g1.y')=10 and pg_temp.q('g1.w')=6 and pg_temp.inv()=0,'S8 revisi 2: y dan w dibalik (y 13->10, w 4->6)');
select pg_temp.ok(abs(pg_temp.cjn((select r->>'correction_id' from g1r2),'170001')+220)<0.001 and pg_temp.cjn((select r->>'correction_id' from g1r2),'810004')+pg_temp.cjn((select r->>'correction_id' from g1r2),'720010')=220 and abs(pg_temp.mv((select r->>'correction_id' from g1r2))+220)<0.001,'S8 revisi 2: SCV membalik SCR revisi 1 (neto y 300 - w 80 = 220): persediaan -220, beban/pendapatan lain +220 neto, nilai mutasi -220 (y -300, w +80)');
create temp table g1n as select pg_temp.verify('g1',jsonb_build_array(jsonb_build_object('item_id',pg_temp.id('g1.x'),'cls','a','selisih',5,'stock_after',10,'value',500))) v;grant all on g1n to public;
select pg_temp.ok((select pg_temp.sk(v,'g1.x')='LINE_NOT_HELD' and (v->>'applied')::int=0 from g1n),'S8 baris yang sudah dibalik: LINE_NOT_HELD, tidak dibalik dua kali');
select pg_temp.ok((select (net)=0 from (select coalesce(sum(l.debit-l.credit),0) net from public.journal_lines l join public.journal_entries e on e.id=l.entry_id join public.coa_accounts a on a.id=l.account_id where a.code in('170001','720010','810004') and ((e.source='opname' and e.source_ref=pg_temp.ref('g1')) or (e.source in('stock-correct-reverse','stock-correction') and e.source_ref in(select id::text from stock_document_corrections where document_id=pg_temp.rid('g1'))))) q),'S8 semua baris dibalik dalam dua revisi: saldo bersih jurnal dokumen (SO + koreksi) = 0');
-- kelas lebih berat / lantai stok / nilai / selisih berubah sejak dry-run
select pg_temp.doc('g2','[{"c":"x","layers":[[2,100,6]],"count":6}]');
select pg_temp.sale('g2.x',5);
create temp table g2acc as select pg_temp.accof(pg_temp.plan('g2')) a;grant all on g2acc to public;
select pg_temp.ok((select (a->0->>'cls')='b' and (a->0->>'stock_after')::numeric=-3 from g2acc),'S8 prasyarat g2: kelas b, stok sesudah -3');
select pg_temp.ok((select pg_temp.sk(pg_temp.verify('g2',pg_temp.mod_acc(a,'g2.x','cls','"a"')),'g2.x')='CLASS_CHANGED' from g2acc),'S8 ACC kelas a tetapi sekarang b (lebih berat): dilewati CLASS_CHANGED');
select pg_temp.ok((select pg_temp.sk(pg_temp.verify('g2',pg_temp.mod_acc(a,'g2.x','cls','"d"')),'g2.x')='CLASS_CHANGED' from g2acc),'S8 ACC kelas d tetapi sekarang b: dilewati CLASS_CHANGED');
select pg_temp.ok((select (pg_temp.verify('g2',pg_temp.mod_acc(a,'g2.x','cls','"c"'))->>'applied')::int=1 from g2acc),'S8 ACC kelas c dan sekarang b (kurang berat): diterima');
select pg_temp.ok((select pg_temp.sk(pg_temp.verify('g2',pg_temp.mod_acc(a,'g2.x','selisih','3')),'g2.x')='SELISIH_CHANGED' from g2acc),'S8 selisih berbeda dari ACC: dilewati SELISIH_CHANGED');
select pg_temp.ok((select pg_temp.sk(pg_temp.verify('g2',pg_temp.mod_acc(a,'g2.x','value','399')),'g2.x')='VALUE_CHANGED' from g2acc),'S8 nilai berbeda dari ACC: dilewati VALUE_CHANGED');
select pg_temp.ok((select pg_temp.sk(pg_temp.verify('g2',pg_temp.mod_acc(a,'g2.x','stock_after','-2')),'g2.x')='STOCK_BELOW_FLOOR' from g2acc),'S8 batas stok ACC -2 tetapi hasil -3: dilewati STOCK_BELOW_FLOOR');
select pg_temp.ok((select (pg_temp.verify('g2',pg_temp.mod_acc(a,'g2.x','stock_after','-4'))->>'applied')::int=1 from g2acc),'S8 batas stok ACC -4 dan hasil -3 (lebih baik): diterima');
select pg_temp.ok((select pg_temp.sk(pg_temp.verify('g2',pg_temp.mod_acc(a,'g2.x','stock_after','5')),'g2.x')='STOCK_BELOW_FLOOR' from g2acc),'S8 batas stok ACC positif (5) tidak melonggarkan: lantai = least(stok ACC, 0) = 0, hasil -3 dilewati');
select pg_temp.sale('g2.x',1);
select pg_temp.ok((select pg_temp.sk(pg_temp.verify('g2',a),'g2.x')='STOCK_BELOW_FLOOR' from g2acc),'S8 sesudah ada penjualan lagi stok sesudah -4 < batas ACC -3: dilewati STOCK_BELOW_FLOOR (ACC tidak berlaku untuk minus lebih dalam)');
-- nilai bergeser (a3: sisa lapisan SO berubah karena penjualan)
select pg_temp.doc('g3','[{"c":"x","layers":[[10,100,6]],"count":15}]');
select pg_temp.sale('g3.x',12);select pg_temp.rcv('g3.x',20,130);
create temp table g3acc as select pg_temp.accof(pg_temp.plan('g3')) a;grant all on g3acc to public;
select pg_temp.ok((select (a->0->>'value')::numeric=560 and (pg_temp.verify('g3',a)->>'applied')::int=1 from g3acc),'S8 prasyarat g3: nilai 560, ACC masih berlaku');
select pg_temp.sale('g3.x',1);
select pg_temp.ok((select pg_temp.sk(pg_temp.verify('g3',a),'g3.x')='VALUE_CHANGED' from g3acc),'S8 sesudah penjualan memakai lapisan SO nilai baris menjadi 590 != 560: dilewati VALUE_CHANGED');
select pg_temp.ok((select (pg_temp.plan('g3')->'lines'->0->>'value')::numeric=590 from g3acc),'S8 rencana baru memberi nilai 590 (SO 2x100 + 3x130)');

-- ═════════ S9 idempotensi ═════════
select pg_temp.doc('i1','[{"c":"x","layers":[[10,100,6]],"count":15},{"c":"y","layers":[[5,10,6]],"count":8}]');
create temp table i1acc as select pg_temp.accof(pg_temp.plan('i1',array['i1.x'])) a;grant all on i1acc to public;
create temp table i1sha as select public.opname_force_doc_sha(pg_temp.rid('i1'),a) s from i1acc;grant all on i1sha to public;
create function pg_temp.call_i1(reason text default 'Uji idempotensi') returns jsonb language plpgsql as $$begin
 perform pg_temp.as_(pg_temp.owner());
 return public.reverse_opname_line_force(pg_temp.rid('i1'),(select a from i1acc),reason,'so-force-'||pg_temp.ref('i1')||'-'||left((select s from i1sha),8),(select s from i1sha),false);end$$;
create temp table i1a as select pg_temp.call_i1() r;grant all on i1a to public;
create temp table i1b as select pg_temp.call_i1() r;grant all on i1b to public;
select pg_temp.ok((select a.r=b.r and (a.r->>'applied')::int=1 from i1a a,i1b b) and (select count(*) from stock_document_corrections where document_id=pg_temp.rid('i1'))=1 and (select count(*) from stock_document_correction_requests where document_id=pg_temp.rid('i1'))=1 and pg_temp.q('i1.x')=10,'S9 panggilan ulang identik: hasil sama persis, satu koreksi, satu baris kunci, stok tidak berubah lagi');
select pg_temp.ok((select count(*) from public.opname_force_reversal_lines where result_id=pg_temp.rid('i1'))=1 and (select count(*) from stock_moves where source='stock-correct-reverse' and source_ref=(select r->>'correction_id' from i1a))=1,'S9 ulang tidak menambah baris audit atau mutasi');
select pg_temp.reject(format('select public.reverse_opname_line_force(%L,%L::jsonb,%L,%L,%L,false)',pg_temp.rid('i1'),(select a from i1acc),'Alasan lain','so-force-'||pg_temp.ref('i1')||'-'||left((select s from i1sha),8),(select s from i1sha)),'Identitas permintaan sudah digunakan dengan isi berbeda','S9 kunci sama, alasan berbeda: ditolak');
select pg_temp.ok(pg_temp.forcex('i1',null,(select pg_temp.mod_acc(a,'i1.x','value','501') from i1acc)) like 'SO_FORCE_NONE%' and pg_temp.q('i1.x')=10 and (select count(*) from stock_document_corrections where document_id=pg_temp.rid('i1'))=1,'S9 daftar lain (sidik lain) atas baris yang sudah dibalik: LINE_NOT_HELD -> SO_FORCE_NONE, tidak ada efek tambahan');

-- ═════════ S10 peran: hanya OWNER aktif ═════════
select pg_temp.doc('r1','[{"c":"x","layers":[[10,100,6]],"count":15}]');
create temp table r1acc as select pg_temp.accof(pg_temp.plan('r1')) a;grant all on r1acc to public;
create function pg_temp.callas(uid text,rl text) returns text language plpgsql as $$
begin
 begin
  perform set_config('request.jwt.claim.sub',coalesce(uid,''),true);
  perform set_config('request.jwt.claims',case when uid is null then '{"role":"anon"}' else '{"role":"authenticated"}' end,true);
  execute 'set local role '||rl;
  perform public.reverse_opname_line_force((select (r->>'result_id')::uuid from res where name='r1'),(select a from r1acc),null,null,null,true);
  raise exception 'TRY_OK';
 exception when others then return sqlerrm;end;end$$;
select pg_temp.ok(pg_temp.callas('5f100000-0000-4000-8000-000000000001','authenticated')='TRY_OK','S10 OWNER aktif diterima');
select pg_temp.ok(pg_temp.callas('5f100000-0000-4000-8000-000000000003','authenticated') like '%Hanya Super Admin aktif%','S10 OWNER nonaktif ditolak');
select pg_temp.ok(pg_temp.callas('5f100000-0000-4000-8000-000000000002','authenticated') like '%Hanya Super Admin aktif%','S10 ADMIN ditolak');
select pg_temp.ok(pg_temp.callas('5f100000-0000-4000-8000-000000000005','authenticated') like '%Hanya Super Admin aktif%','S10 FINANCE ditolak');
select pg_temp.ok(pg_temp.callas('5f100000-0000-4000-8000-000000000006','authenticated') like '%Hanya Super Admin aktif%','S10 STAFF ditolak');
select pg_temp.ok(pg_temp.callas('5f100000-0000-4000-8000-000000000007','authenticated') like '%Hanya Super Admin aktif%','S10 DOCTOR ditolak');
select pg_temp.ok(pg_temp.callas('5f100000-0000-4000-8000-000000000004','authenticated') like '%ADMIN_ONLINE_FUNCTION_DENIED%','S10 ADMIN_ONLINE ditolak (pagar Admin Online)');
select pg_temp.ok(pg_temp.callas(null,'anon') like '%permission denied for function reverse_opname_line_force%','S10 anon tanpa EXECUTE');
select pg_temp.ok(pg_temp.callas('5f100000-0000-4000-8000-000000000001','service_role') like '%permission denied for function reverse_opname_line_force%','S10 service_role langsung tanpa EXECUTE (walau memakai sub OWNER)');
select pg_temp.ok(pg_temp.callas('9f100000-0000-4000-8000-0000000000ff','authenticated') like '%Hanya Super Admin aktif%','S10 pengguna tak dikenal ditolak');
create function pg_temp.direct(stmt text) returns text language plpgsql as $$begin
 begin perform set_config('request.jwt.claim.sub','5f100000-0000-4000-8000-000000000001',true);perform set_config('request.jwt.claims','{"role":"authenticated"}',true);
  execute 'set local role authenticated';execute stmt;raise exception 'TRY_OK';
 exception when others then return sqlerrm;end;end$$;
select pg_temp.ok(pg_temp.direct(format('select public.opname_force_run(%L,%L::jsonb,''x'',null,true)',pg_temp.rid('r1'),'[]')) like '%permission denied for function opname_force_run%','S10 inti opname_force_run tidak bisa dipanggil klien (bahkan OWNER)');
select pg_temp.ok(pg_temp.direct(format('select public.opname_force_doc_sha(%L,%L::jsonb)',pg_temp.rid('r1'),'[]')) like '%permission denied%' and pg_temp.direct(format('select public.opname_force_eff_diff(%L,%L)',pg_temp.rid('r1'),pg_temp.id('r1.x'))) like '%permission denied%','S10 fungsi pembantu tanpa EXECUTE untuk klien');
select pg_temp.ok(pg_temp.direct('select count(*) from public.opname_force_reversal_lines') like '%permission denied for table opname_force_reversal_lines%','S10 tabel audit tidak bisa dibaca langsung oleh OWNER lewat klien (revoke + RLS)');
select pg_temp.ok(pg_temp.direct('insert into public.opname_force_reversal_lines(correction_id,result_id,warehouse_id,branch_id,item_id,cls,selisih,stock_before,stock_after,neg_qty,value_old,value_moved,value_layers,value_negative,value_residual,takes,acc_sha,reason,actor_id) select null,null,null,null,null,''a'',1,0,0,0,0,0,0,0,0,''[]'',repeat(''a'',64),''x'',null') like '%permission denied%','S10 tabel audit tidak bisa ditulis klien');
select pg_temp.ok(has_function_privilege('authenticated','public.reverse_opname_line_force(uuid,jsonb,text,text,text,boolean)','EXECUTE') and not has_function_privilege('anon','public.reverse_opname_line_force(uuid,jsonb,text,text,text,boolean)','EXECUTE') and not has_function_privilege('service_role','public.reverse_opname_line_force(uuid,jsonb,text,text,text,boolean)','EXECUTE') and not has_function_privilege('authenticated','public.opname_force_run(uuid,jsonb,text,text,boolean)','EXECUTE') and not has_function_privilege('anon','public.opname_force_run(uuid,jsonb,text,text,boolean)','EXECUTE') and not has_function_privilege('service_role','public.opname_force_run(uuid,jsonb,text,text,boolean)','EXECUTE'),'S10 ACL: hanya authenticated punya EXECUTE pada pintu depan; inti tanpa EXECUTE untuk semua peran klien');
select pg_temp.ok(not exists(select 1 from pg_proc p where p.oid='public.reverse_opname_line_force(uuid,jsonb,text,text,text,boolean)'::regprocedure and not p.prosecdef) and (select proconfig::text like '%search_path=""%' or proconfig::text like '%search_path=%' from pg_proc where oid='public.reverse_opname_line_force(uuid,jsonb,text,text,text,boolean)'::regprocedure),'S10 SECURITY DEFINER dengan search_path terkunci');

-- ═════════ S11 periode, tanggal, beban karyawan, mode HPP ═════════

create function pg_temp.try_force(plant text,label text) returns text language plpgsql as $$begin
 begin execute plant;perform pg_temp.force(label);raise exception 'TRY_OK';
 exception when others then return case when sqlerrm='TRY_OK' then 'OK' else sqlerrm end;end;end$$;
select pg_temp.doc('q1','[{"c":"x","layers":[[10,100,6]],"count":15}]',3);
select pg_temp.ok((select e.tanggal=pg_temp.today()-3 from public.journal_entries e where e.source='opname' and e.source_ref=pg_temp.ref('q1')),'S11 prasyarat: SO bertanggal 3 hari lalu, jurnal SO bertanggal sama');
create temp table q1r as select pg_temp.force('q1') r;grant all on q1r to public;
select pg_temp.ok((select bool_and(e.tanggal=pg_temp.today()) and count(*)>=1 from public.journal_entries e where e.source in('stock-correct-reverse','stock-correction') and e.source_ref=(select r->>'correction_id' from q1r)) and (select min(tanggal)=pg_temp.today() from public.stock_moves where source='stock-correct-reverse' and source_ref=(select r->>'correction_id' from q1r)),'S11 jurnal pembalik dan mutasi bertanggal HARI INI (bukan tanggal SO); jurnal SO lama 3 hari lalu tidak diubah');
select pg_temp.doc('q2','[{"c":"x","layers":[[10,100,6]],"count":15}]',3);
select pg_temp.ok(pg_temp.try_force('update public.accounting_locks set closed_until=current_date-3','q2') like '%Periode sumber atau pembatalan sudah ditutup%','S11 periode akuntansi ditutup sampai tanggal SO: ditolak');
select pg_temp.ok(pg_temp.try_force('update public.accounting_locks set closed_until=current_date-4','q2')='OK','S11 periode ditutup sampai SEBELUM tanggal SO: diterima');
select pg_temp.ok(pg_temp.try_force('update public.inventory_costing_settings set closed_through=current_date','q2') like 'Periode persediaan sampai%','S11 periode persediaan ditutup sampai hari ini: ditolak (jurnal/mutasi hari ini terkunci)');
select pg_temp.ok(pg_temp.try_force('update public.inventory_costing_settings set closed_through=current_date-1','q2')='OK','S11 periode persediaan ditutup sampai kemarin: diterima');
select pg_temp.doc('ch1','[{"c":"k1","sell":150,"layers":[[10,100,6]],"count":5},{"c":"y1","layers":[[3,10,6]],"count":3}]');
create temp table ch1c as select public.charge_opname_variance_to_employees(pg_temp.rid('ch1'),jsonb_build_array(jsonb_build_object('employee_id','5f400000-0000-4000-8000-000000000001','amount',750)),'Selisih stok SF uji',gen_random_uuid()) r;grant all on ch1c to public;
select pg_temp.ok((select (r->>'total')::numeric=750 from ch1c),'S11 prasyarat: beban karyawan 750 tercatat atas SO ch1');
select pg_temp.ok(pg_temp.forcex('ch1',null,jsonb_build_array(jsonb_build_object('item_id',pg_temp.id('ch1.k1'),'cls','a','selisih',-5,'stock_after',10,'value',500))) like 'SO_FORCE_CHARGE%' and pg_temp.q('ch1.k1')=5,'S11 beban karyawan aktif: seluruh dokumen ditolak (SO_FORCE_CHARGE), stok tidak berubah');

-- ═════════ S12 kompatibilitas dengan jalur resmi ═════════
select pg_temp.doc('o1','[{"c":"x","layers":[[10,100,6]],"count":14},{"c":"y","layers":[[6,40,6]],"count":2},{"c":"z","layers":[[5,10,6]],"count":8}]');
select pg_temp.force('o1',array['o1.x']);
select pg_temp.ok(pg_temp.q('o1.x')=10,'S12 prasyarat: x dibalik paksa (revisi 1), y dan z masih tertahan');
select pg_temp.ok(pg_temp.offx('o1','{"y":3}') like 'TRY_OK%','S12a koreksi RESMI atas baris y (di luar daftar paksa) sesudah paksa x: berhasil (revisi 2 melanjutkan rantai paksa)');
select pg_temp.ok(pg_temp.offx('o1','{"y":3}') like '%"revision": 2%' and (select max(revision)=1 from stock_document_corrections where document_id=pg_temp.rid('o1')),'S12a rantai revisi: 1 (paksa) lalu 2 (resmi, dicoba lalu dibatalkan)');
select pg_temp.doc('o2','[{"c":"x","layers":[[10,100,6]],"count":15},{"c":"y","layers":[[10,100,6]],"count":12}]');
select pg_temp.sale('o2.x',12);select pg_temp.rcv('o2.x',20,130);
select pg_temp.force('o2',array['o2.x']);
select pg_temp.ok((select (x->>'value')::numeric=-60 from jsonb_array_elements((select after_state->'rows' from stock_document_corrections where document_id=pg_temp.rid('o2')) ) x where (x->>'item_id')::uuid=pg_temp.id('o2.x')),'S12b prasyarat: baris x dibalik membawa sisa nilai -60 (selisih 0)');
select pg_temp.ok(position('Nilai baris koreksi terakhir tidak cocok' in pg_temp.offx('o2','{"y":13}'))>0,'S12b jalur resmi menolak dokumen yang barisnya membawa sisa nilai (gagal tertutup yang terdokumentasi); y tidak berubah');
select pg_temp.ok(pg_temp.q('o2.y')=12,'S12b stok y tidak berubah oleh penolakan');
-- baris yang dibalik paksa diteruskan lewat pembaca resmi (layar "Hasil efektif setelah koreksi")
select pg_temp.ok((select count(*)=3 and bool_or((x->>'selisih')::numeric=0) from jsonb_array_elements(public.get_stock_document_correction('opname',pg_temp.rid('o1'))->'rows') x),'S12c pembaca resmi membaca dokumen terkoreksi paksa (3 baris, x selisih 0)');

-- ═════════ S13 dry-run = kode yang sama, tanpa tulisan ═════════
select pg_temp.doc('dr','[{"c":"x","layers":[[10,100,6]],"count":15},{"c":"w","layers":[[2,100,6]],"count":6}]');
select pg_temp.sale('dr.w',5);
create temp table drpre as select pg_temp.snap('dr.x') x,pg_temp.snap('dr.w') w,pg_temp.orig('dr') o,(select count(*) from stock_document_corrections) c,(select count(*) from stock_document_correction_requests) q,(select count(*) from journal_entries) j,(select count(*) from stock_moves) m,(select count(*) from public.opname_force_reversal_lines) a;grant all on drpre to public;
create temp table drp as select pg_temp.plan('dr') p;grant all on drp to public;
create temp table drv as select pg_temp.verify('dr',pg_temp.accof(p)) v from drp;grant all on drv to public;
select pg_temp.ok((select pg_temp.snap('dr.x')=x and pg_temp.snap('dr.w')=w and pg_temp.orig('dr')=o and (select count(*) from stock_document_corrections)=c and (select count(*) from stock_document_correction_requests)=q and (select count(*) from journal_entries)=j and (select count(*) from stock_moves)=m and (select count(*) from public.opname_force_reversal_lines)=a from drpre),'S13 dry-run (rencana dan verifikasi) tidak meninggalkan stok, lapisan, mutasi, jurnal, koreksi, kunci, atau audit');
select pg_temp.ok((select (v->>'dry')::boolean and (v->>'applied')::int=2 from drv),'S13 verifikasi dengan sidik: dry=true, 2 baris akan diterapkan');
create temp table drr as select pg_temp.force('dr',null,(select pg_temp.accof(p) from drp)) r;grant all on drr to public;
select pg_temp.ok((select (r->'lines')=(select v->'lines' from drv) and r->'skipped'=(select v->'skipped' from drv) and r->>'doc_sha'=(select v->>'doc_sha' from drv) from drr),'S13 hasil terapkan: baris, daftar dilewati, dan sidik sama persis dengan hasil dry-run');
select pg_temp.ok((select (v->'lines'->0 ? 'takes') from drv),'S13 hasil memuat rincian lapisan yang diambil (takes) per baris');
select pg_temp.ok((select (r->'journal_delta'->>'persediaan')::numeric=pg_temp.cjn(r->>'correction_id','170001') from drr) and (select (r->'journal_delta'->>'contra')::numeric=pg_temp.cjn(r->>'correction_id','810004')+pg_temp.cjn(r->>'correction_id','720010') from drr),'S13 ringkasan perubahan jurnal pada hasil sama dengan jurnal sungguhan');

-- ═════════ S14 audit tabel: hanya-tambah, bukan sekadar dilarang oleh peran ═════════
select pg_temp.reject('update public.opname_force_reversal_lines set reason=''x''','hanya-tambah','S14 UPDATE tabel audit ditolak (bahkan superuser)');
select pg_temp.reject('delete from public.opname_force_reversal_lines','hanya-tambah','S14 DELETE tabel audit ditolak');
select pg_temp.reject('truncate public.opname_force_reversal_lines','hanya-tambah','S14 TRUNCATE tabel audit ditolak');
select pg_temp.ok((select count(*)>0 and bool_and(neg_qty>=0) and bool_and(acc_sha ~ '^[0-9a-f]{64}$') from public.opname_force_reversal_lines),'S14 setiap baris audit memuat sidik 64 hex dan minus >= 0');
select pg_temp.ok(pg_temp.unbalanced()=0 and pg_temp.inv()=0,'S14 AKHIR SUITE: semua jurnal seimbang dan seluruh lapisan = max(stok,0) di seluruh gudang uji');
select pg_temp.ok((select count(*)=0 from public.journal_entries e where e.source in('stock-correct-reverse','stock-correction') and not exists(select 1 from public.journal_lines l where l.entry_id=e.id) and e.no_jurnal like 'SCR.%'),'S14 tidak ada jurnal pengganti kosong');
select pg_temp.ok((select bool_and(a.code in('170001','720010','810004')) from public.journal_lines l join public.journal_entries e on e.id=l.entry_id join public.coa_accounts a on a.id=l.account_id where e.source in('stock-correct-reverse','stock-correction') and e.created_at>=now()-interval '1 day'),'S14 jurnal koreksi hanya memakai akun 170001, 720010, 810004');

-- ═════════ S15 tambahan: kelas c terisolasi, biaya pecahan, periode tanpa jurnal, rantai revisi, sidik ═════════
select pg_temp.doc('c2','[{"c":"zl","buy":50,"layers":[[3,0,6]],"count":5},{"c":"t2","buy":50,"layers":[[3,0,6],[4,10,5]],"count":4},{"c":"ls","layers":[[6,20,6]],"count":8}]');
select pg_temp.ok((select (pg_temp.ln(p,'c2.zl')->>'cls')='c' and (pg_temp.ln(p,'c2.zl')->>'selisih')::numeric=2 from (select pg_temp.plan('c2') p) q),'S15 kelas c karena ada lapisan berharga 0 di barang itu (biaya SO 50 > 0, hanya lapisan Rp0 yang membuatnya c)');
create temp table c2t as select pg_temp.plan('c2',array['c2.t2']) p;grant all on c2t to public;
select pg_temp.ok((select (pg_temp.ln(p,'c2.t2')->>'cls')='c' and (pg_temp.ln(p,'c2.t2')->>'value')::numeric=0 and (pg_temp.ln(p,'c2.t2')->>'value_residual')::numeric=-30 from c2t),'S15 kelas c karena ambilan SO berharga 0 (lapisan Rp0 habis diambil): nilai pemulihan 0, SO mencatat -30 (biaya cadangan lapisan 10) -> sisa -30');
select pg_temp.sale('c2.ls',1);
select pg_temp.ok(pg_temp.plant(format('update public.stock_moves set fifo_shortfall=1 where item_id=%L and source=''sale''',pg_temp.id('c2.ls')),'c2','c2.ls') is not null and (select (pg_temp.ln(p,'c2.ls')->>'cls')='a' from (select pg_temp.plan('c2',array['c2.ls']) p) q),'S15 kontrol: baris ls kelas a');
create function pg_temp.plant_cls(sql text,label text,code text) returns text language plpgsql as $$
declare r jsonb;begin
 begin
  perform set_config('session_replication_role','replica',true);execute sql;perform set_config('session_replication_role','origin',true);
  r:=pg_temp.plan(label,array[code]);
  raise exception using errcode='FRC02',message=coalesce(pg_temp.ln(r,code)->>'cls','none:'||coalesce(pg_temp.sk(r,code),'?'));
 exception when sqlstate 'FRC02' then return sqlerrm;end;end$$;
select pg_temp.ok(pg_temp.plant_cls(format('update public.stock_moves set fifo_shortfall=1 where item_id=%L and source=''sale''',pg_temp.id('c2.ls')),'c2','c2.ls')='c','S15 kelas c karena ada penjualan sesudah SO yang pernah kekurangan stok (fifo_shortfall)');
-- biaya pecahan: nilai tercatat SO tidak dibulatkan untuk kurang (aturan posting) dan 2 desimal untuk lebih
select pg_temp.doc('f1','[{"c":"s","layers":[[7,12.3456,6],[3,99.9999,5]],"count":14},{"c":"k","layers":[[7,12.3456,6]],"count":2}]');
create temp table f1r as select pg_temp.force('f1') r;grant all on f1r to public;
select pg_temp.ok((select (r->>'applied')::int=2 and (r->>'scr')::boolean=false from f1r) and pg_temp.q('f1.s')=10 and pg_temp.q('f1.k')=7 and pg_temp.inv()=0 and pg_temp.unbalanced()=0,'S15 biaya pecahan: lebih (4 @ 38,64189) dan kurang (5 @ 12,3456) dibalik, stok 10 dan 7, tanpa sisa nilai, jurnal seimbang');
select pg_temp.ok((select count(*)=2 and bool_and(abs(value_residual)<0.000001) from public.opname_force_reversal_lines where correction_id::text=(select r->>'correction_id' from f1r)),'S15 sisa nilai kedua baris 0 (nilai lebih dibulatkan 2 desimal seperti posting; nilai kurang tak dibulatkan)');
-- periode: dokumen berbiaya Rp0 tanpa jurnal sumber tetap dijaga tanggalnya
select pg_temp.doc('q3','[{"c":"z","count":3}]');
select pg_temp.ok((select count(*)=0 from public.journal_entries where source='opname' and source_ref=pg_temp.ref('q3') and exists(select 1 from public.journal_lines l where l.entry_id=journal_entries.id)),'S15 prasyarat: SO Rp0 tidak punya jurnal bernilai');
select pg_temp.ok(pg_temp.try_force('update public.accounting_locks set closed_until=current_date','q3') like '%Periode sumber atau pembatalan sudah ditutup%','S15 periode ditutup menolak dokumen tanpa jurnal bernilai (pagar tanggal dokumen sendiri)');
select pg_temp.ok(pg_temp.try_force('select 1','q3')='OK','S15 kontrol: SO Rp0 tanpa jurnal dapat dibalik (lapisan Rp0 dikeluarkan)');
-- sidik: known-answer dan sensitivitas
create temp table shak as select '11111111-2222-4333-8444-555555555555'::uuid rid,'[{"item_id":"aaaaaaaa-0000-4000-8000-000000000002","cls":"b","selisih":-3.50,"stock_after":-4,"value":1234.50},{"item_id":"aaaaaaaa-0000-4000-8000-000000000001","cls":"a","selisih":5,"stock_after":0.000,"value":500.00}]'::jsonb l;grant all on shak to public;
select pg_temp.ok((select public.opname_force_doc_sha(rid,l) from shak)='87badd2aa0a62da46145021a79f700a707ad429f6549fc89bef9e3f0ef6ca8cd','S15 sidik kanonik SQL sama dengan skrip Python (jawaban pasti, urutan daftar tidak berpengaruh)');
select pg_temp.ok((select count(distinct s)=7 from (select public.opname_force_doc_sha(rid,l) s from shak
 union all select public.opname_force_doc_sha(rid,jsonb_set(l,'{0,cls}','"c"')) from shak
 union all select public.opname_force_doc_sha(rid,jsonb_set(l,'{0,selisih}','-3.51')) from shak
 union all select public.opname_force_doc_sha(rid,jsonb_set(l,'{0,stock_after}','-5')) from shak
 union all select public.opname_force_doc_sha(rid,jsonb_set(l,'{0,value}','1234.51')) from shak
 union all select public.opname_force_doc_sha(rid,jsonb_set(l,'{0,item_id}','"aaaaaaaa-0000-4000-8000-000000000003"')) from shak
 union all select public.opname_force_doc_sha('11111111-2222-4333-8444-555555555556',l) from shak) x),'S15 sidik berubah bila kelas, selisih, stok sesudah, nilai, barang, atau dokumen berubah');
select pg_temp.ok((select public.opname_force_doc_sha(rid,l)=public.opname_force_doc_sha(rid,jsonb_build_array(l->1,l->0)) from shak) and (select public.opname_force_doc_sha(rid,l)=public.opname_force_doc_sha(rid,jsonb_set(jsonb_set(l,'{0,value}','1234.5000'),'{1,stock_after}','0')) from shak),'S15 angka dinormalkan (1234.50 = 1234.5000, 0.000 = 0) dan urutan masukan tidak berpengaruh');
-- tanpa JWT (auth.uid() kosong) ditolak oleh pintu depan sebelum apa pun
select pg_temp.reject(format('select set_config(''request.jwt.claim.sub'','''',true),set_config(''request.jwt.claims'',''{}'',true);select public.reverse_opname_line_force(%L,%L::jsonb,null,null,null,true)',pg_temp.rid('r1'),(select a from r1acc)),'membalik SO paksa','S15 tanpa identitas (auth.uid() kosong): ditolak oleh pintu depan');
-- rantai revisi: data revisi terakhir rusak -> ditolak (gagal tertutup)
create function pg_temp.plant_rows(label text,code text,fn text) returns text language plpgsql as $$
declare r jsonb;begin
 begin
  perform set_config('session_replication_role','replica',true);
  execute format('update public.stock_document_corrections set after_state=jsonb_set(after_state,''{rows}'',(select jsonb_agg(%s order by e->>''item_id'') from jsonb_array_elements(after_state->''rows'') e)) where document_id=%L',fn,pg_temp.rid(label));
  perform set_config('session_replication_role','origin',true);
  r:=pg_temp.plan(label,array[code]);
  raise exception using errcode='FRC02',message='APPLIED:'||coalesce(r->>'applied','?');
 exception when sqlstate 'FRC02' then return sqlerrm;when others then return 'ERR:'||sqlerrm;end;end$$;
select pg_temp.ok(pg_temp.plant_rows('o1','o1.y',format('case when e->>''item_id''=%L then e-''value'' else e end',pg_temp.id('o1.y')::text)) like 'ERR:SO_FORCE_DOC: nilai baris koreksi terakhir tidak tercatat%','S15 revisi terakhir tanpa nilai baris: ditolak');
select pg_temp.ok(pg_temp.plant_rows('o1','o1.y',format('case when e->>''item_id''=%L then e||jsonb_build_object(''value'',(e->>''value'')::numeric+1) else e end',pg_temp.id('o1.y')::text)) like 'ERR:SO_FORCE_DOC: nilai baris koreksi terakhir tidak cocok%','S15 nilai baris revisi terakhir tidak cocok dengan mutasi: ditolak');
select pg_temp.ok(pg_temp.plant_rows('o1','o1.y','e')='APPLIED:1','S15 kontrol: revisi terakhir utuh memberi rencana normal');
select pg_temp.ok(pg_temp.unbalanced()=0 and pg_temp.inv()=0,'S15 AKHIR: seimbang dan lapisan = max(stok,0)');

-- ═════════ S16 tambahan dari mutan yang selamat: urutan FIFO/FEFO sisa lapisan, kelas c terisolasi, tanggal pembalik kurang, sisa nilai kecil, alasan tiap pagar ═════════
create function pg_temp.plant_msg(sql text,label text,code text) returns text language plpgsql as $$
declare r jsonb;begin
 begin
  perform set_config('session_replication_role','replica',true);execute sql;perform set_config('session_replication_role','origin',true);
  r:=pg_temp.plan(label,array[code]);
  raise exception using errcode='FRC02',message=coalesce((select x->>'reason' from jsonb_array_elements(r->'skipped') x where (x->>'item_id')::uuid=pg_temp.iid(code)),'APPLIED:'||coalesce(r->>'applied','?'));
 exception when sqlstate 'FRC02' then return sqlerrm;when others then return 'ERR:'||sqlerrm;end;end$$;
select pg_temp.ok(pg_temp.plant_msg(format('insert into public.stock_layers(warehouse_id,item_id,tanggal,qty_in,qty_left,unit_cost,source,source_ref) select warehouse_id,item_id,tanggal,qty_in,0,unit_cost,source,source_ref from public.stock_layers where item_id=%L and source=''opname''',pg_temp.id('p1.s')),'p1','p1.s') like '%ganda%','S16 dua lapisan hasil SO: alasan menyebut "ganda" (bukan pesan lapisan tidak ditemukan)');
select pg_temp.ok(pg_temp.plant(format('update public.opname_result_items set selisih=selisih+1 where result_id=%L and item_id=%L',pg_temp.rid('p1'),pg_temp.id('p1.s')),'p1','p1.s') like 'ERR:SO_FORCE_DOC: angka sumber tidak konsisten%','S16 selisih tercatat tidak sama dengan fisik - sistem: dokumen ditolak (angka sumber tidak konsisten)');
select pg_temp.ok(pg_temp.plant(format('update public.opname_result_items set qty_fisik=-1,selisih=-1-qty_sistem where result_id=%L and item_id=%L',pg_temp.rid('p1'),pg_temp.id('p1.s')),'p1','p1.s') like 'ERR:SO_FORCE_DOC: angka sumber tidak konsisten%','S16 qty fisik negatif (selisih konsisten): dokumen ditolak');
select pg_temp.ok(pg_temp.plant(format('update public.stock_moves set qty=qty+1 where item_id=%L and source=''opname''',pg_temp.id('p1.s')),'p1','p1.s') like 'ERR:SO_FORCE_DOC: nilai mutasi sumber tidak konsisten%','S16 qty mutasi SO tidak sama dengan selisih: dokumen ditolak');
select pg_temp.ok(pg_temp.plant(format('update public.stock_moves set unit_cost=-1 where item_id=%L and source=''opname''',pg_temp.id('p1.s')),'p1','p1.s') like 'ERR:SO_FORCE_DOC: nilai mutasi sumber tidak konsisten%','S16 biaya mutasi SO negatif: dokumen ditolak');
select pg_temp.ok(pg_temp.plant(format('update public.opname_result_items set id=gen_random_uuid() where result_id=%L and item_id=%L',pg_temp.rid('p1'),pg_temp.id('p1.k')),'p1','p1.k')='EVIDENCE_TAKES','S16 baris hasil opname berubah sejak bukti ambilan dibuat: EVIDENCE_TAKES');
-- urutan konsumsi sisa lapisan: FEFO dahulu (exp_date lebih awal, null terakhir), lalu tanggal, created_at
select pg_temp.doc('a4','[{"c":"x","layers":[[10,100,6]],"count":15}]');select pg_temp.sale('a4.x',12);
select pg_temp.rcv('a4.x',4,130,2);
select pg_temp.rcv('a4.x',3,110,3);
update public.stock_layers set exp_date=pg_temp.today()+400 where item_id=pg_temp.id('a4.x') and unit_cost=110;
create temp table a4r as select pg_temp.force('a4') r;grant all on a4r to public;
select pg_temp.ok((select (r->'lines'->0->>'value')::numeric=520 from a4r) and (select string_agg(qty_left::text||'@'||unit_cost::text,',' order by unit_cost) from public.stock_layers where item_id=pg_temp.id('a4.x') and qty_left>0)='1@110,4@130','S16 sisa lapisan: lapisan hasil SO (3@100) dulu, lalu lapisan BERKEDALUWARSA (FEFO, 2@110) walau lebih baru, bukan lapisan 130 yang lebih tua tanpa kedaluwarsa: nilai 520');
select pg_temp.doc('a5','[{"c":"x","layers":[[10,100,6]],"count":15}]');select pg_temp.sale('a5.x',12);
select pg_temp.rcv('a5.x',4,130,2);select pg_temp.rcv('a5.x',20,150,3);
create temp table a5r as select pg_temp.force('a5') r;grant all on a5r to public;
select pg_temp.ok((select (r->'lines'->0->>'value')::numeric=560 from a5r) and (select string_agg(qty_left::text||'@'||unit_cost::text,',' order by unit_cost) from public.stock_layers where item_id=pg_temp.id('a5.x') and qty_left>0)='2@130,20@150','S16 sisa lapisan tanpa kedaluwarsa: yang LEBIH TUA (130) dulu, bukan yang terbaru (150): nilai 560');
-- kelas c terisolasi: biaya SO 0 sendirian (lapisan SO sudah habis terjual, tanpa lapisan Rp0, qty_sistem >= 0)
select pg_temp.doc('z2','[{"c":"z","count":3}]');select pg_temp.sale('z2.z',3,'transfer');select pg_temp.rcv('z2.z',5,20);
create temp table z2p as select pg_temp.plan('z2') p;grant all on z2p to public;
select pg_temp.ok((select (pg_temp.ln(p,'z2.z')->>'cls')='c' and (pg_temp.ln(p,'z2.z')->>'value')::numeric=60 and (pg_temp.ln(p,'z2.z')->>'value_residual')::numeric=-60 and (pg_temp.ln(p,'z2.z')->>'stock_after')::numeric=2 from z2p),'S16 kelas c karena biaya SO 0 saja: SO mencatat 0, pembalikan mengeluarkan 3@20 dari penerimaan (nilai 60, sisa -60)');
-- kelas c terisolasi: qty_sistem negatif dengan biaya SO > 0 (harga masuk terakhir 15), tanpa lapisan Rp0
select pg_temp.doc('nq','[{"c":"n","layers":[[2,15,6]],"neg":3,"count":0}]');select pg_temp.rcv('nq.n',5,20);
create temp table nqp as select pg_temp.plan('nq') p;grant all on nqp to public;
select pg_temp.ok((select (x->>'qty_sistem')::numeric=-1 and (x->>'selisih')::numeric=1 from jsonb_array_elements(public.get_stock_document_correction('opname',pg_temp.rid('nq'))->'rows') x) and (select (pg_temp.ln(p,'nq.n')->>'cls')='c' and (pg_temp.ln(p,'nq.n')->>'value')::numeric=20 and (pg_temp.ln(p,'nq.n')->>'value_residual')::numeric=-5 from nqp),'S16 kelas c karena qty_sistem negatif saja (SO menutup minus 1 pada biaya 15; pembalikan mengeluarkan 1@20): nilai 20, sisa -5');
-- tanggal pembalik selisih KURANG = hari ini (SO 3 hari lalu) dan SCR (nilai baris tak dibalik) bertanggal hari ini
select pg_temp.doc('q4','[{"c":"k","layers":[[6,40,6]],"count":2},{"c":"y","layers":[[5,10,6]],"count":8}]',3);
create temp table q4r as select pg_temp.force('q4',array['q4.k']) r;grant all on q4r to public;
select pg_temp.ok((select min(tanggal)=pg_temp.today() and count(*)=1 from public.stock_moves where source='stock-correct-reverse' and source_ref=(select r->>'correction_id' from q4r) and qty>0) and (select bool_and(e.tanggal=pg_temp.today()) and count(*) filter(where e.source='stock-correction')=1 and count(*) filter(where e.source='stock-correct-reverse')=1 from public.journal_entries e where e.source in('stock-correct-reverse','stock-correction') and e.source_ref=(select r->>'correction_id' from q4r)) and (select e.tanggal=pg_temp.today()-3 from public.journal_entries e where e.source='opname' and e.source_ref=pg_temp.ref('q4')),'S16 SO 3 hari lalu: mutasi pembalik kurang, SCV, dan SCR (membawa nilai baris y) semuanya bertanggal hari ini; jurnal SO lama tetap 3 hari lalu');
-- sisa nilai sangat kecil tetap dijurnal (tidak dibulatkan): biaya lapisan ambilan beda 0,001 per unit dari biaya mutasi SO
select pg_temp.doc('rr','[{"c":"k","layers":[[5,10,6]],"count":2},{"c":"y","layers":[[5,10,6]],"count":8}]');
select set_config('session_replication_role','replica',true);
update public.stock_layers set unit_cost=10.001 where item_id=pg_temp.id('rr.k') and source='fixture';
update public.stock_document_issue_proofs p set takes=(select jsonb_agg(t||'{"unit_cost":10.001}'::jsonb) from jsonb_array_elements(p.takes) t) where p.document_id=pg_temp.rid('rr') and p.item_id=pg_temp.id('rr.k');
select set_config('session_replication_role','origin',true);
create temp table rrr as select pg_temp.force('rr',array['rr.k']) r;grant all on rrr to public;
select pg_temp.ok((select (r->>'scr')::boolean from rrr) and abs(pg_temp.mv((select r->>'correction_id' from rrr))-30.003)<0.0000001 and abs(pg_temp.cjn((select r->>'correction_id' from rrr),'170001')-(30.003-80+80))<0.0000001 and (select abs(x.value_residual-0.003)<0.0000001 from public.opname_force_reversal_lines x where x.correction_id::text=(select r->>'correction_id' from rrr)),'S16 sisa nilai 0,003 (biaya ambilan beda 0,001/unit) dicatat apa adanya di audit dan dijurnalkan, tidak dibulatkan menjadi 0');
select pg_temp.ok(pg_temp.unbalanced()=0 and pg_temp.inv()=0,'S16 AKHIR: seimbang dan lapisan = max(stok,0)');

-- ═════════ S17 pagar darurat SO partial (#660) menyala: tidak mengganggu pembalikan dokumen lama ═════════
select pg_temp.doc('gt','[{"c":"x","layers":[[10,100,6]],"count":15}]');
do $$begin if to_regclass('public.opname_partial_gate') is not null then execute 'update public.opname_partial_gate set enabled=true,note=''uji nyala''';end if;end$$;
select pg_temp.ok(to_regclass('public.opname_partial_gate') is null or (select enabled from public.opname_partial_gate where id),'S17 prasyarat: pagar SO partial menyala (bila ada di rantai migrasi)');
select pg_temp.ok(pg_temp.force('gt')->>'applied'='1' and pg_temp.q('gt.x')=10,'S17 pagar SO partial menyala: pembalikan paksa dokumen lama tetap berjalan (fungsi tidak menulis opname_results; pagar hanya menahan hasil opname BARU)');
select pg_temp.ok(to_regclass('public.opname_partial_gate') is null or not exists(select 1 from pg_trigger t where t.tgrelid='public.opname_force_reversal_lines'::regclass and t.tgname like 'a00_opname_partial%'),'S17 tabel audit tidak memakai pagar SO partial');
rollback;
