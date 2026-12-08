-- PENYESUAIAN-MODAL-WAJIB (migrasi *_penyesuaian_modal_wajib): fictional fixtures in disposable PostgreSQL only; everything rolls back.
-- Aturan yang dibuktikan: Penyesuaian Persediaan yang MENAMBAH stok tidak pernah membuat lapisan/jurnal bermodal Rp0: modal per unit diisi pengguna atau
-- diturunkan (lapisan terakhir gudang -> rata-rata semua gudang -> faktur pembelian terakhir -> harga beli master); tanpa modal ditolak (P0001) dan seluruh dokumen batal;
-- lapisan, nilai baris, nilai_masuk dan jurnal memakai modal yang sama; baris kurang, idempotensi (request_key), peran, cabang, periode tidak berubah;
-- koreksi stok penyesuaian yang menaikkan stok tidak membuat lapisan Rp0.
-- Perekam: ok() tidak pernah melempar (BP_PASS/BP_FAIL), baris terakhir melempar bila ada yang gagal (daftar RED lengkap pada baseline).
-- Bagian: A fungsi modal, B turunan, C diisi, D tanpa modal, E kurang, F idempotensi, G peran, H periode/akun, I koreksi, K pasang, Z diferensial.
begin;
create temp table bp_res(ok boolean,label text);grant all on bp_res to public;
create function pg_temp.ok(value boolean,label text) returns void language plpgsql as $$begin
 insert into bp_res values(coalesce(value,false),label);
 if coalesce(value,false) then raise notice 'BP_PASS %',label;else raise notice 'BP_FAIL %',label;end if;end$$;
create function pg_temp.sec(s text) returns boolean language sql as $$select position(','||s||',' in ','||coalesce(nullif(current_setting('pm.sections',true),''),'all')||',')>0 or coalesce(nullif(current_setting('pm.sections',true),''),'all')='all'$$;
create function pg_temp.err(stmt text) returns text language plpgsql as $$begin begin execute stmt;raise exception 'TRY_OK';exception when others then return case when sqlerrm='TRY_OK' then 'OK' else sqlerrm end;end;end$$;
create function pg_temp.as_(uid text) returns void language plpgsql as $$begin
 perform set_config('request.jwt.claim.sub',coalesce(uid,''),true);perform set_config('request.jwt.claims','{"role":"authenticated"}',true);end$$;
create function pg_temp.today() returns date language sql as $$select (now() at time zone 'Asia/Jakarta')::date$$;
-- jalankan stmt sebagai role database tertentu (authenticated/anon/service_role) + sub JWT, lalu batalkan: 'OK' atau galat
create function pg_temp.asrole(rl text,uid text,stmt text) returns text language plpgsql as $$begin begin
 perform pg_temp.as_(uid);execute 'set local role '||quote_ident(rl);execute stmt;raise exception 'TRY_OK';
 exception when others then return case when sqlerrm='TRY_OK' then 'OK' else sqlerrm end;end;end$$;

-- ── fixtures ─────────────────────────────────────────────────────────────────────────
insert into auth.users(id,raw_user_meta_data) values
 ('ad100000-0000-4000-8000-000000000001','{"full_name":"PM owner"}'),('ad100000-0000-4000-8000-000000000002','{"full_name":"PM admin"}'),
 ('ad100000-0000-4000-8000-000000000003','{"full_name":"PM admin umum"}'),('ad100000-0000-4000-8000-000000000004','{"full_name":"PM finance"}'),
 ('ad100000-0000-4000-8000-000000000005','{"full_name":"PM staf"}'),('ad100000-0000-4000-8000-000000000006','{"full_name":"PM dokter"}'),
 ('ad100000-0000-4000-8000-000000000007','{"full_name":"PM admin online"}'),('ad100000-0000-4000-8000-000000000008','{"full_name":"PM admin cabang B"}'),
 ('ad100000-0000-4000-8000-000000000009','{"full_name":"PM admin nonaktif"}');
update profiles set role='OWNER',is_active=true where id='ad100000-0000-4000-8000-000000000001';
update profiles set role='ADMIN',is_active=true where id in('ad100000-0000-4000-8000-000000000002','ad100000-0000-4000-8000-000000000008');
update profiles set role='ADMIN_UMUM',is_active=true where id='ad100000-0000-4000-8000-000000000003';
update profiles set role='FINANCE',is_active=true where id='ad100000-0000-4000-8000-000000000004';
update profiles set role='STAFF',is_active=true where id='ad100000-0000-4000-8000-000000000005';
update profiles set role='DOCTOR',is_active=true where id='ad100000-0000-4000-8000-000000000006';
update profiles set role='ADMIN_ONLINE',is_active=true where id='ad100000-0000-4000-8000-000000000007';
update profiles set role='ADMIN',is_active=false where id='ad100000-0000-4000-8000-000000000009';
insert into role_capabilities(role,all_branches,create_accounts) values('ADMIN',false,false),('FINANCE',false,false),('ADMIN_UMUM',false,false) on conflict(role) do update set all_branches=false;
insert into role_modules(role,module_id) values('STAFF','pos'),('ADMIN','pos'),('ADMIN_UMUM','pos'),('FINANCE','pos'),('DOCTOR','pos') on conflict do nothing;
insert into branches(id,code,name,type) values('ad200000-0000-4000-8000-000000000001','PMA','PM klinik A','KLINIK'),('ad200000-0000-4000-8000-000000000002','PMB','PM petshop B','PETSHOP');
insert into warehouses(id,branch_id,code,name,type) values('ad300000-0000-4000-8000-000000000001','ad200000-0000-4000-8000-000000000001','PMWA','PM gudang A','VET'),
 ('ad300000-0000-4000-8000-000000000002','ad200000-0000-4000-8000-000000000002','PMWB','PM gudang B','RETAIL');
insert into user_branches(user_id,branch_id) values('ad100000-0000-4000-8000-000000000002','ad200000-0000-4000-8000-000000000001'),('ad100000-0000-4000-8000-000000000003','ad200000-0000-4000-8000-000000000001'),
 ('ad100000-0000-4000-8000-000000000004','ad200000-0000-4000-8000-000000000001'),('ad100000-0000-4000-8000-000000000005','ad200000-0000-4000-8000-000000000001'),
 ('ad100000-0000-4000-8000-000000000006','ad200000-0000-4000-8000-000000000001'),('ad100000-0000-4000-8000-000000000007','ad200000-0000-4000-8000-000000000001'),
 ('ad100000-0000-4000-8000-000000000008','ad200000-0000-4000-8000-000000000002'),('ad100000-0000-4000-8000-000000000009','ad200000-0000-4000-8000-000000000001');
insert into coa_accounts(code,name,type,normal_balance,is_header,is_active) values('170001','Persediaan fiktif','ASET','D',false,true),('720010','Beban selisih stok fiktif','BEBAN','D',false,true),
 ('810004','Pendapatan lain-lain fiktif','PENDAPATAN','K',false,true) on conflict(code) do update set is_active=true,is_header=false;
update accounting_locks set closed_until=null;

create temp table it(code text primary key,id uuid);grant all on it to public;
create temp table res(name text primary key,r jsonb);grant all on res to public;
create temp table seq(n int);insert into seq values(0);grant all on seq to public;
create function pg_temp.iid(c text) returns uuid language sql as $$select id from it where code=c$$;
create function pg_temp.mk(c text,buy numeric default 0) returns void language plpgsql as $$begin
 insert into it values(c,gen_random_uuid());
 insert into public.items(id,code,name,unit,item_type,buy_price,sell_price) values(pg_temp.iid(c),'PM-'||c,'Barang '||c,'PCS','Persediaan',buy,1000);end$$;
create function pg_temp.lay(wh uuid,c text,qty numeric,cost numeric,daysago int default 5) returns void language plpgsql as $$begin
 update seq set n=n+1;
 perform public.stock_in_fifo(wh,pg_temp.iid(c),qty,cost,'fixture','FX-'||c||'-'||(select n from seq),pg_temp.today()-daysago,null);end$$;
create function pg_temp.wa() returns uuid language sql as $$select 'ad300000-0000-4000-8000-000000000001'::uuid$$;
create function pg_temp.wb() returns uuid language sql as $$select 'ad300000-0000-4000-8000-000000000002'::uuid$$;
create function pg_temp.u(n int) returns text language sql as $$select 'ad100000-0000-4000-8000-00000000000'||n::text$$;
create function pg_temp.owner() returns text language sql as $$select pg_temp.u(1)$$;
create function pg_temp.admin() returns text language sql as $$select pg_temp.u(2)$$;
create function pg_temp.rows(variadic spec text[]) returns jsonb language sql as $$
 -- spec: 'kode:qty_baru' atau 'kode:qty_baru:unit_cost' (unit_cost boleh berupa literal JSON, mis. "250" untuk string)
 select jsonb_agg(jsonb_build_object('item_id',pg_temp.iid(split_part(s,':',1)),'qty_baru',split_part(s,':',2)::numeric)
   ||case when substring(s from '^[^:]*:[^:]*:(.*)$') is not null then jsonb_build_object('unit_cost',substring(s from '^[^:]*:[^:]*:(.*)$')::jsonb) else '{}'::jsonb end) from unnest(spec) s$$;
-- jalankan posting sebagai persona; efek dipertahankan bila berhasil, dibatalkan bila galat
create function pg_temp.post(uid text,key text,wh uuid,rows jsonb,d date default null,alasan text default 'temuan') returns jsonb language plpgsql as $$
declare r jsonb;begin begin
 perform pg_temp.as_(uid);
 r:=public.post_inventory_adjustment_atomic(key,wh,coalesce(d,pg_temp.today()),alasan,'uji fiksi',rows);
 return jsonb_build_object('ok',true,'r',r);
 exception when others then return jsonb_build_object('ok',false,'err',sqlerrm,'state',sqlstate);end;end$$;
create function pg_temp.sq(wh uuid,c text) returns numeric language sql as $$select qty from public.stock where warehouse_id=wh and item_id=pg_temp.iid(c)$$;
create function pg_temp.cnt() returns text language sql as $$
 select format('%s/%s/%s/%s/%s/%s/%s',(select count(*) from public.inventory_adjustments),(select count(*) from public.inventory_adjustment_items),
  (select count(*) from public.stock_moves where source='penyesuaian'),(select count(*) from public.journal_entries where source='penyesuaian'),
  (select count(*) from public.stock_layers where source='penyesuaian'),(select count(*) from public.inventory_adjustment_requests),
  (select coalesce(sum(qty),0) from public.stock))$$;
create function pg_temp.lyr(no text,c text) returns public.stock_layers language sql as $$
 select l from public.stock_layers l where l.source='penyesuaian' and l.source_ref=no and l.item_id=pg_temp.iid(c) limit 1$$;
create function pg_temp.mv(no text,c text) returns public.stock_moves language sql as $$
 select m from public.stock_moves m where m.source='penyesuaian' and m.source_ref=no and m.item_id=pg_temp.iid(c) limit 1$$;
create function pg_temp.gl(no text) returns jsonb language sql as $$
 select coalesce(jsonb_object_agg(code,jsonb_build_object('d',d,'c',c)),'{}') from (select a.code,sum(l.debit) d,sum(l.credit) c from public.journal_lines l join public.coa_accounts a on a.id=l.account_id
  join public.journal_entries e on e.id=l.entry_id where e.source='penyesuaian' and e.source_ref=no group by a.code) x$$;
create function pg_temp.bal(no text) returns boolean language sql as $$
 select coalesce(sum(l.debit-l.credit),0)=0 from public.journal_lines l join public.journal_entries e on e.id=l.entry_id where e.source='penyesuaian' and e.source_ref=no$$;
create function pg_temp.line(no text,c text) returns public.inventory_adjustment_items language sql as $$
 select i from public.inventory_adjustment_items i join public.inventory_adjustments a on a.id=i.adjustment_id where a.no_adj=no and i.item_id=pg_temp.iid(c)$$;
create function pg_temp.hint(wh uuid,c text,uid text default null) returns jsonb language plpgsql as $$begin begin
 perform pg_temp.as_(coalesce(uid,pg_temp.owner()));
 return (select to_jsonb(h) from public.inventory_adjustment_cost_hints(wh,array[pg_temp.iid(c)]) h);
 exception when others then return jsonb_build_object('err',sqlerrm);end;end$$;
create function pg_temp.nrows(wh uuid,items text[],uid text default null) returns text language plpgsql as $$begin begin
 perform pg_temp.as_(coalesce(uid,pg_temp.owner()));
 return (select count(*)::text from public.inventory_adjustment_cost_hints(wh,case when items is null then null else (select array_agg(pg_temp.iid(x)) from unnest(items) x) end));
 exception when others then return 'ERR '||sqlerrm;end;end$$;

-- barang uji
select pg_temp.mk(c,b) from (values('k1',0),('k2',0),('k3',0),('k4',0),('k5',0),('k6',0),('k7',0),('m1',77),('n1',0),('n2',0),('r1',0),('p1',500),('f1',0),('x1',0),('x2',0),('d1',0),('d2',0),('d3',0),('y1',100),('y2',50),('c1',0),('c2',0),('c3',0),('c4',0),('c5',0),('c6',0),('c7',0),('c8',0),('e1',0),('e2',0),('g1',0),('g2',0),('h1',0),('i1',0),('i2',0),('i3',0),('b6',0)) v(c,b);
-- k*: lapisan terakhir gudang A = 120 (lebih lama 100, lapisan harga 0 paling baru diabaikan, lapisan MASA DEPAN 999 diabaikan)
select pg_temp.lay(pg_temp.wa(),c,10,100,10) from (values('k1'),('k2'),('k3'),('k4'),('k5'),('k6'),('k7'),('c1'),('c2'),('c3'),('c4'),('c5'),('c6'),('c7'),('c8'),('g1'),('g2'),('h1'),('i1'),('f1'),('x1')) v(c);
select pg_temp.lay(pg_temp.wa(),c,5,120,3) from (values('k1'),('k2'),('k3'),('k4'),('k5'),('k6'),('k7'),('c1'),('c2'),('c3'),('c4'),('c5'),('c6'),('c7'),('c8'),('g1'),('g2'),('h1'),('i1'),('f1'),('x1')) v(c);
select pg_temp.lay(pg_temp.wa(),c,2,0,1) from (values('k1'),('k2'),('k3'),('k4'),('k5'),('k6'),('k7'),('c1'),('c2'),('c3'),('c4'),('c5'),('c6'),('c7'),('c8'),('g1'),('g2'),('h1'),('i1'),('f1'),('x1')) v(c);
-- lapisan masa depan 999 (disisipkan langsung; hanya fixture): harus diabaikan
do $$ begin perform set_config('vetos.inventory_mutation','on',true);
 insert into public.stock_layers(warehouse_id,item_id,tanggal,qty_in,qty_left,unit_cost,source,source_ref) select pg_temp.wa(),pg_temp.iid('k1'),pg_temp.today()+3,1,1,999,'fixture','FX-MASA-DEPAN';
 update public.stock set qty=qty+1 where warehouse_id=pg_temp.wa() and item_id=pg_temp.iid('k1');
 perform set_config('vetos.inventory_mutation','',true);end$$;
-- n*: gudang A hanya lapisan Rp0; gudang B punya 10@200 dan 30@300 (rata-rata tertimbang 275; tanpa bobot 250)
select pg_temp.lay(pg_temp.wa(),'n1',3,0,4);select pg_temp.lay(pg_temp.wb(),'n1',10,200,9);select pg_temp.lay(pg_temp.wb(),'n1',30,300,2);
select pg_temp.lay(pg_temp.wa(),'n2',3,0,4);
-- p1: tanpa lapisan berharga; faktur pembelian: 24000/12 = 2000 (faktur lebih baru dibatalkan dan faktur lebih lama 1500 diabaikan)
select pg_temp.lay(pg_temp.wa(),'p1',3,0,4);
do $$ declare a uuid:=gen_random_uuid();b uuid:=gen_random_uuid();c uuid:=gen_random_uuid();begin
 set local session_replication_role=replica;
 insert into public.purchase_invoices(id,no_faktur,tanggal,total,warehouse_id) values(a,'FB-PM-1',pg_temp.today()-5,24000,pg_temp.wa()),(b,'FB-PM-2',pg_temp.today()-3,5000,pg_temp.wa()),(c,'FB-PM-0',pg_temp.today()-20,1500,pg_temp.wa());
 update public.purchase_invoices set voided_at=now() where id=b;
 insert into public.purchase_invoice_items(invoice_id,item_id,nama,qty,harga,faktor,satuan) values(a,pg_temp.iid('p1'),'Barang p1',1,24000,12,'DUS'),(b,pg_temp.iid('p1'),'Barang p1',1,5000,1,'PCS'),(c,pg_temp.iid('p1'),'Barang p1',1,1500,1,'PCS');
 set local session_replication_role=origin;end$$;
-- m1: master 77, tanpa lapisan berharga; r1: lapisan berharga yang biayanya DIBALIK diabaikan -> 80
select pg_temp.lay(pg_temp.wa(),'m1',3,0,4);
select pg_temp.lay(pg_temp.wa(),'r1',3,80,8);select pg_temp.lay(pg_temp.wa(),'r1',4,500,2);
do $$ begin set local session_replication_role=replica;
 insert into public.purchase_receipt_cancellations(receipt_id,po_id,actor_id,request_key,payload,reason,tanggal,lines,stock_moves,layers,result)
  select gen_random_uuid(),gen_random_uuid(),'ad100000-0000-4000-8000-000000000001','pm-rev','{}','fixture',pg_temp.today(),'[]','[]',
   jsonb_build_array(jsonb_build_object('id',(select id from public.stock_layers where item_id=pg_temp.iid('r1') and unit_cost=500))),'{}';
 set local session_replication_role=origin;end$$;
-- tidak ada modal di mana pun (n1 sudah punya di gudang B, jadi pakai n2); y*: kurang
select pg_temp.lay(pg_temp.wa(),'y1',10,50,6);select pg_temp.lay(pg_temp.wa(),'y2',6,0,6);select pg_temp.lay(pg_temp.wa(),'d1',10,50,6);select pg_temp.lay(pg_temp.wa(),'d2',6,0,6);
select pg_temp.lay(pg_temp.wa(),'x2',10,40,6);select pg_temp.lay(pg_temp.wa(),'d3',3,0,6);select pg_temp.lay(pg_temp.wa(),'e1',3,0,6);select pg_temp.lay(pg_temp.wa(),'e2',3,0,6);select pg_temp.lay(pg_temp.wa(),'i2',3,0,6);select pg_temp.lay(pg_temp.wa(),'i3',3,0,6);select pg_temp.lay(pg_temp.wb(),'i3',10,200,9);
select pg_temp.lay(pg_temp.wa(),'b6',10,100,8);
-- y1 master 100 dan lapisan 100: aturan baru = perilaku lama (diferensial)
select pg_temp.lay(pg_temp.wa(),'y1',5,100,2);

-- ═════════ A. fungsi modal (layar) ═════════
select pg_temp.ok(pg_temp.hint(pg_temp.wa(),'k1')->>'unit_cost'='120.0000' and pg_temp.hint(pg_temp.wa(),'k1')->>'sumber'='lapisan stok terakhir gudang','A1 lapisan berharga TERBARU gudang (120), abaikan lapisan Rp0 terbaru dan lapisan masa depan 999') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.hint(pg_temp.wa(),'n1')->>'unit_cost'='275.0000' and pg_temp.hint(pg_temp.wa(),'n1')->>'sumber'='rata-rata lapisan semua gudang','A2 tanpa lapisan berharga di gudang: rata-rata TERTIMBANG qty semua gudang (275, bukan 250)') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.hint(pg_temp.wa(),'p1')->>'unit_cost'='2000.0000' and pg_temp.hint(pg_temp.wa(),'p1')->>'sumber'='faktur pembelian terakhir','A3 faktur pembelian terakhir yang tidak dibatalkan: harga/faktor = 2000 (faktur batal dan faktur lama diabaikan)') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.hint(pg_temp.wa(),'m1')->>'unit_cost'='77.0000' and pg_temp.hint(pg_temp.wa(),'m1')->>'sumber'='harga beli master','A4 harga beli master sebagai pilihan terakhir (77)') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.hint(pg_temp.wa(),'n2') is not null and (pg_temp.hint(pg_temp.wa(),'n2')->>'unit_cost') is null and (pg_temp.hint(pg_temp.wa(),'n2')->>'err') is null,'A5 tidak ada modal di mana pun: baris ada, unit_cost null') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.hint(pg_temp.wa(),'r1')->>'unit_cost'='80.0000','A6 lapisan berharga yang biayanya sudah dibalik diabaikan (80, bukan 500)') where pg_temp.sec('A');
select pg_temp.ok(coalesce(nullif(regexp_replace(pg_temp.nrows(pg_temp.wa(),null),'^ERR.*$',''),'')::int,-1)=(select count(*) from public.stock where warehouse_id=pg_temp.wa()) and pg_temp.nrows(pg_temp.wa(),array['k1','k2'])='2' and pg_temp.nrows(pg_temp.wb(),array['k1'])='0','A7 daftar barang null = semua barang bersaldo gudang; subset = subset; gudang lain tanpa saldo = kosong') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.hint(pg_temp.wa(),'k1',pg_temp.u(2))->>'unit_cost'='120.0000' and pg_temp.hint(pg_temp.wa(),'k1',pg_temp.u(3))->>'unit_cost'='120.0000' and pg_temp.hint(pg_temp.wa(),'k1',pg_temp.u(4))->>'unit_cost'='120.0000','A8 ADMIN, ADMIN_UMUM, FINANCE (cabang itu) boleh membaca modal') where pg_temp.sec('A');
select pg_temp.ok((pg_temp.hint(pg_temp.wa(),'k1',pg_temp.u(5))->>'err') like 'Hanya owner/admin/finance%' and (pg_temp.hint(pg_temp.wa(),'k1',pg_temp.u(6))->>'err') like 'Hanya owner/admin/finance%' and (pg_temp.hint(pg_temp.wa(),'k1',pg_temp.u(9))->>'err') like 'Hanya owner/admin/finance%','A9 STAF, DOKTER, admin nonaktif tidak boleh melihat modal') where pg_temp.sec('A');
select pg_temp.ok((pg_temp.hint(pg_temp.wa(),'k1',pg_temp.u(8))->>'err') like '%tidak dapat diakses%','A10 ADMIN cabang lain ditolak') where pg_temp.sec('A');
select pg_temp.ok(coalesce(pg_temp.hint(pg_temp.wa(),'k1',pg_temp.u(7))->>'err','') <> '' and (pg_temp.hint(pg_temp.wa(),'k1','')->>'err') like '%ditolak%','A11 Admin Online dan pemanggil tanpa sub JWT ditolak') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.asrole('anon',pg_temp.owner(),format('select * from public.inventory_adjustment_cost_hints(%L,null)',pg_temp.wa())) like 'permission denied%'
  and pg_temp.asrole('service_role',pg_temp.owner(),format('select * from public.inventory_adjustment_cost_hints(%L,null)',pg_temp.wa())) like 'permission denied%'
  and pg_temp.asrole('authenticated',pg_temp.owner(),format('select * from public.inventory_adjustment_cost_core(%L,null)',pg_temp.wa())) like 'permission denied%'
  and pg_temp.asrole('anon',pg_temp.owner(),format('select * from public.inventory_adjustment_cost_core(%L,null)',pg_temp.wa())) like 'permission denied%'
  and pg_temp.asrole('authenticated',pg_temp.owner(),format('select * from public.inventory_adjustment_cost_hints(%L,null)',pg_temp.wa()))='OK','A12 ACL: anon/service_role tidak bisa memanggil; fungsi inti tertutup untuk semua; authenticated boleh memanggil pembungkus') where pg_temp.sec('A');

-- ═════════ B. modal diturunkan (pemanggil lama tanpa unit_cost) ═════════
create temp table b1 as select pg_temp.post(pg_temp.admin(),'pm-b1',pg_temp.wa(),pg_temp.rows('k2:20'))->'r' r;
select pg_temp.ok((select r->>'no_adj' like 'PS.%' and (r->>'already_posted')::boolean=false from b1),'B0 dokumen diposting (ADMIN, pemanggil lama tanpa unit_cost)') where pg_temp.sec('B');
-- k2: stok sistem 17 (10+5+2) -> 20: tambah 3 @ 120 (master 0)
select pg_temp.ok((select (pg_temp.lyr(r->>'no_adj','k2')).unit_cost=120 and (pg_temp.lyr(r->>'no_adj','k2')).qty_in=3 from b1),'B1 lapisan FIFO bermodal 120 (bukan Rp0)') where pg_temp.sec('B');
select pg_temp.ok((select (pg_temp.mv(r->>'no_adj','k2')).unit_cost=120 and (pg_temp.mv(r->>'no_adj','k2')).qty=3 from b1),'B2 mutasi stok bermodal 120') where pg_temp.sec('B');
select pg_temp.ok((select (pg_temp.line(r->>'no_adj','k2')).nilai=360 and (select nilai_masuk=360 and nilai_keluar=0 from public.inventory_adjustments where no_adj=r->>'no_adj') from b1),'B3 nilai baris 360 dan nilai_masuk header 360') where pg_temp.sec('B');
select pg_temp.ok((select pg_temp.gl(r->>'no_adj')='{"170001":{"d":360,"c":0},"810004":{"d":0,"c":360}}'::jsonb and pg_temp.bal(r->>'no_adj') from b1),'B4 jurnal Dr 170001 360 / Cr 810004 360, seimbang') where pg_temp.sec('B');
select pg_temp.ok((select e.tanggal=pg_temp.today() and e.branch_id='ad200000-0000-4000-8000-000000000001' and e.id=(b.r->>'journal_id')::uuid from b1 b join public.journal_entries e on e.source='penyesuaian' and e.source_ref=b.r->>'no_adj'),'B5 jurnal bertanggal dokumen, cabang gudang, satu jurnal') where pg_temp.sec('B');
select pg_temp.ok((select (r->'modal_baris'->0->>'unit_cost')::numeric=120 and r->'modal_baris'->0->>'sumber'='lapisan stok terakhir gudang' and r->'modal_baris'->0->>'item_id'=pg_temp.iid('k2')::text from b1),'B6 kuitansi mencatat modal dan sumbernya') where pg_temp.sec('B');
create temp table b7 as select pg_temp.post(pg_temp.admin(),'pm-b2',pg_temp.wa(),pg_temp.rows('n1:5'))->'r' r;
select pg_temp.ok((select (r->>'nilai_masuk')::numeric=2*275 and (pg_temp.lyr(r->>'no_adj','n1')).unit_cost=275 and (pg_temp.lyr(r->>'no_adj','n1')).qty_in=2 and r->'modal_baris'->0->>'sumber'='rata-rata lapisan semua gudang' from b7),'B7 rata-rata semua gudang: +2 @ 275 = 550') where pg_temp.sec('B');
select pg_temp.ok((select (pg_temp.post(pg_temp.admin(),'pm-b3',pg_temp.wa(),pg_temp.rows('p1:15'))->'r'->>'nilai_masuk')::numeric=12*2000),'B8 faktur pembelian terakhir: +12 @ 2000 = 24000') where pg_temp.sec('B');
select pg_temp.ok((select (pg_temp.post(pg_temp.admin(),'pm-b4',pg_temp.wa(),pg_temp.rows('m1:8'))->'r'->>'nilai_masuk')::numeric=5*77),'B9 harga beli master 77: +5 = 385') where pg_temp.sec('B');
select pg_temp.ok((select (pg_temp.post(pg_temp.admin(),'pm-b5',pg_temp.wa(),pg_temp.rows('r1:8'))->'r'->>'nilai_masuk')::numeric=1*80),'B10 lapisan yang dibalik diabaikan: +1 @ 80') where pg_temp.sec('B');
create temp table b6 as select pg_temp.post(pg_temp.owner(),'pm-b6',pg_temp.wa(),pg_temp.rows('b6:12'),pg_temp.today()-2)->'r' r;
select pg_temp.ok((select e.tanggal=pg_temp.today()-2 and (pg_temp.lyr(b.r->>'no_adj','b6')).tanggal=pg_temp.today()-2 and (pg_temp.lyr(b.r->>'no_adj','b6')).unit_cost=100 from b6 b join public.journal_entries e on e.source='penyesuaian' and e.source_ref=b.r->>'no_adj'),'B11 tanggal mundur: jurnal dan lapisan bertanggal dokumen, modal 100 (OWNER)') where pg_temp.sec('B');
select pg_temp.ok((select count(*)=0 from public.stock_layers where source='penyesuaian' and unit_cost<=0),'B12 tidak ada lapisan penyesuaian bermodal <= 0 sepanjang bagian B') where pg_temp.sec('B');

-- ═════════ C. modal diisi pengguna ═════════
create temp table c1 as select pg_temp.post(pg_temp.admin(),'pm-c1',pg_temp.wa(),pg_temp.rows('c1:19:150.5'))->'r' r;   -- stok sistem 17 -> 19: 2 @ 150.5
select pg_temp.ok((select (pg_temp.lyr(r->>'no_adj','c1')).unit_cost=150.5 and (pg_temp.line(r->>'no_adj','c1')).nilai=301 and (r->>'nilai_masuk')::numeric=301 and (pg_temp.gl(r->>'no_adj')->'170001'->>'d')::numeric=301 and pg_temp.bal(r->>'no_adj') and r->'modal_baris'->0->>'sumber'='diisi pengguna' from c1),'C1 modal diisi (150.5) menimpa turunan (120): lapisan, nilai, header, jurnal, sumber') where pg_temp.sec('C');
select pg_temp.ok((select (pg_temp.lyr(r->>'no_adj','c2')).unit_cost=333.3333 and (r->>'nilai_masuk')::numeric=round(3*333.3333,2) from (select pg_temp.post(pg_temp.admin(),'pm-c2',pg_temp.wa(),pg_temp.rows('c2:20:333.33333'))->'r' r) x),'C2 modal dibulatkan 4 desimal (333.3333), nilai = round(3 x 333.3333, 2)') where pg_temp.sec('C');
select pg_temp.ok((select (r->>'nilai_masuk')::numeric=4*2500 from (select pg_temp.post(pg_temp.admin(),'pm-c3',pg_temp.wa(),pg_temp.rows('n2:7:2500'))->'r' r) x),'C3 barang tanpa modal di mana pun: modal diisi 2500 diterima (+4 = 10000)') where pg_temp.sec('C');
create function pg_temp.rej(code text,key text,spec text) returns text language plpgsql as $$declare b text:=pg_temp.cnt();r jsonb;begin
 r:=pg_temp.post(pg_temp.admin(),key,pg_temp.wa(),pg_temp.rows(code||':'||spec));
 if (r->>'ok')::boolean then return 'DITERIMA'; end if;
 if pg_temp.cnt()<>b then return 'EFEK '||(r->>'err'); end if;
 return (r->>'state')||'|'||(r->>'err');end$$;
select pg_temp.ok(pg_temp.rej('c3','pm-c4a','20:0') like 'P0001|Modal per unit untuk "Barang c3" harus lebih dari Rp 0%','C4 modal 0 pada baris tambah ditolak: P0001, pesan jelas, tidak ada efek') where pg_temp.sec('C');
select pg_temp.ok(pg_temp.rej('c3','pm-c4b','20:-5') like 'P0001|Modal per unit untuk "Barang c3" harus lebih dari Rp 0%','C5 modal negatif ditolak') where pg_temp.sec('C');
select pg_temp.ok(pg_temp.rej('c3','pm-c4c','20:0.004') like 'P0001|Modal per unit untuk "Barang c3" harus antara Rp 0,01 dan Rp 1.000.000.000%' and pg_temp.rej('c3','pm-c4d','20:0.00004') like 'P0001|Modal per unit untuk "Barang c3" harus antara%','C6 modal di bawah Rp 0,01 (juga yang dibulatkan menjadi 0) ditolak') where pg_temp.sec('C');
select pg_temp.ok(pg_temp.rej('c3','pm-c4e','20:1000000001') like 'P0001|Modal per unit untuk "Barang c3" harus antara%' and pg_temp.rej('c3','pm-c4f','20:1e400') like 'P0001|Modal per unit untuk "Barang c3" harus antara%','C7 modal di atas Rp 1 miliar ditolak (termasuk 1e400)') where pg_temp.sec('C');
select pg_temp.ok(pg_temp.rej('c3','pm-c5a','20:"250"')like '22023|Modal per unit tidak valid%' and pg_temp.rej('c3','pm-c5b','20:true') like '22023|Modal per unit tidak valid%' and pg_temp.rej('c3','pm-c5c','20:[1]') like '22023|Modal per unit tidak valid%' and pg_temp.rej('c3','pm-c5d','20:{"a":1}') like '22023|Modal per unit tidak valid%','C8 unit_cost bukan angka (string, boolean, array, objek) ditolak') where pg_temp.sec('C');
select pg_temp.ok((select (pg_temp.lyr(r->>'no_adj','c4')).unit_cost=120 from (select pg_temp.post(pg_temp.admin(),'pm-c6',pg_temp.wa(),pg_temp.rows('c4:20:null'))->'r' r) x),'C9 unit_cost null sama dengan tidak diisi: modal diturunkan (120)') where pg_temp.sec('C');
select pg_temp.ok((select (pg_temp.lyr(r->>'no_adj','c5')).unit_cost=0.01 and (r->>'nilai_masuk')::numeric=0.03 from (select pg_temp.post(pg_temp.admin(),'pm-c7',pg_temp.wa(),pg_temp.rows('c5:20:0.01'))->'r' r) x),'C10 batas bawah Rp 0,01 diterima (3 x 0,01 = 0,03)') where pg_temp.sec('C');
select pg_temp.ok((select (pg_temp.lyr(r->>'no_adj','c6')).unit_cost=1000000000 from (select pg_temp.post(pg_temp.admin(),'pm-c8',pg_temp.wa(),pg_temp.rows('c6:18:1000000000'))->'r' r) x),'C11 batas atas Rp 1 miliar diterima') where pg_temp.sec('C');
select pg_temp.ok(pg_temp.rej('c7','pm-c9','1000000000:20000') like 'P0001|Nilai penyesuaian untuk "Barang c7" terlalu besar%','C12 nilai baris >= 1e13 ditolak') where pg_temp.sec('C');
select pg_temp.ok((select r->>'ok'='true' and (pg_temp.lyr(r->'r'->>'no_adj','c8')).unit_cost=77.1235 from (select pg_temp.post(pg_temp.u(3),'pm-c10',pg_temp.wa(),pg_temp.rows('c8:20:77.12345'),null,'lainnya') r) x),'C13 ADMIN_UMUM dengan alasan lainnya: modal diisi dibulatkan 4 desimal') where pg_temp.sec('C');

-- ═════════ D. tanpa modal di mana pun ═════════
select pg_temp.ok(pg_temp.rej('d3','pm-d1','9') like 'P0001|Modal barang "Barang d3" belum ada%Isi kolom "Modal per unit" (harga beli per PCS) lalu simpan lagi. Tidak ada yang disimpan.','D1 tanpa modal: P0001 dengan pesan jelas menyebut barang dan satuan; tidak ada stok/dokumen/jurnal/lapisan') where pg_temp.sec('D');
select pg_temp.ok(pg_temp.rej('x1','pm-d2','25:0.00000') like 'P0001|Modal per unit untuk%harus lebih dari Rp 0%','D2 modal 0.00000 (literal desimal nol) ditolak') where pg_temp.sec('D');
create function pg_temp.rej2(key text,spec text[]) returns text language plpgsql as $$declare b text:=pg_temp.cnt();r jsonb;begin
 r:=pg_temp.post(pg_temp.admin(),key,pg_temp.wa(),pg_temp.rows(variadic spec));
 if (r->>'ok')::boolean then return 'DITERIMA'; end if;
 if pg_temp.cnt()<>b then return 'EFEK '||(r->>'err'); end if;
 return (r->>'state')||'|'||(r->>'err');end$$;
select pg_temp.ok(pg_temp.rej2('pm-d3',array['x1:25','d3:9'])  like 'P0001|Modal barang "Barang d3" belum ada%' ,'D3 dokumen campuran (baris berharga + baris tanpa modal): SELURUH dokumen batal, stok barang berharga tidak berubah') where pg_temp.sec('D');
select pg_temp.ok(pg_temp.rej2('pm-d4',array['y1:12','e1:5']) like 'P0001|Modal barang "Barang e1" belum ada%' and pg_temp.sq(pg_temp.wa(),'y1')=15,'D4 baris kurang + baris tambah tanpa modal: dokumen batal, baris kurang tidak berlaku') where pg_temp.sec('D');
select pg_temp.ok((select count(*)=0 from public.stock_layers where source='penyesuaian' and unit_cost<=0),'D5 tidak ada lapisan penyesuaian bermodal <= 0 setelah semua penolakan dan penerimaan') where pg_temp.sec('D');

-- ═════════ E. baris kurang tidak berubah ═════════
create temp table e1 as select pg_temp.post(pg_temp.admin(),'pm-e1',pg_temp.wa(),pg_temp.rows('d1:6'),null,'rusak')->'r' r;  -- 10@50 -> 6: keluar 4 x 50 = 200
select pg_temp.ok((select (r->>'nilai_keluar')::numeric=200 and (r->>'nilai_masuk')::numeric=0 and pg_temp.gl(r->>'no_adj')='{"170001":{"d":0,"c":200},"720010":{"d":200,"c":0}}'::jsonb and pg_temp.bal(r->>'no_adj') and jsonb_array_length(r->'modal_baris')=0 from e1),'E1 baris kurang: nilai FIFO 200, Dr 720010 / Cr 170001, tanpa modal_baris') where pg_temp.sec('E');
select pg_temp.ok(pg_temp.rej2('pm-e2',array['d2:3']) like 'P0001|Harga modal barang Barang d2 belum ada%' ,'E2 baris kurang dari lapisan Rp0 tetap ditolak dengan pesan lama') where pg_temp.sec('E');
create temp table e3 as select pg_temp.post(pg_temp.admin(),'pm-e3',pg_temp.wa(),pg_temp.rows('d2:3:5000'),null,'hilang') r;
select pg_temp.ok((select r->>'ok'='false' and r->>'err' like 'Harga modal barang Barang d2 belum ada%' from e3),'E3 unit_cost pada baris kurang diabaikan: baris kurang dari lapisan Rp0 tetap ditolak') where pg_temp.sec('E');
create temp table e4 as select pg_temp.post(pg_temp.admin(),'pm-e4',pg_temp.wa(),pg_temp.rows('x2:7:99999','e2:5:30'),null,'lainnya')->'r' r;   -- x2 10@40 -> 7 dengan unit_cost 99999 diabaikan; e2 +2 @ 30
select pg_temp.ok((select (r->>'nilai_keluar')::numeric=3*40 and (r->>'nilai_masuk')::numeric=2*30 and pg_temp.gl(r->>'no_adj')='{"170001":{"d":60,"c":120},"720010":{"d":120,"c":0},"810004":{"d":0,"c":60}}'::jsonb and pg_temp.bal(r->>'no_adj') from e4),'E4 dokumen campuran: kurang 120 pada modal FIFO (unit_cost diabaikan), tambah 60 pada modal diisi; jurnal seimbang') where pg_temp.sec('E');

-- ═════════ F. idempotensi / request_key ═════════
create temp table f1 as select pg_temp.post(pg_temp.admin(),'pm-f1',pg_temp.wa(),pg_temp.rows('f1:20:200.55'))->'r' r;
create temp table f1c as select pg_temp.cnt() c;
select pg_temp.ok((select (pg_temp.post(pg_temp.admin(),'pm-f1',pg_temp.wa(),pg_temp.rows('f1:20:200.55'))->'r')->>'already_posted'='true' from f1) and pg_temp.cnt()=(select c from f1c),'F1 kirim ulang persis sama: kuitansi pertama, tidak diposting dua kali') where pg_temp.sec('F');
select pg_temp.ok((select (x->'r')::jsonb-'already_posted'=(f.r-'already_posted') and x->'r'->>'already_posted'='true' from f1 f cross join lateral (select pg_temp.post(pg_temp.admin(),'pm-f1',pg_temp.wa(),pg_temp.rows('f1:20:200.55')) x) q) and pg_temp.cnt()=(select c from f1c),'F2 kuitansi ulang sama dengan kuitansi pertama dan tidak ada tulisan baru') where pg_temp.sec('F');
select pg_temp.ok((select r->>'err' like 'Permintaan sudah dipakai dengan rincian berbeda%' from (select pg_temp.post(pg_temp.admin(),'pm-f1',pg_temp.wa(),pg_temp.rows('f1:20:300')) r) x) and pg_temp.cnt()=(select c from f1c),'F3 kunci sama, modal berbeda: ditolak "rincian berbeda", tidak ada tulisan') where pg_temp.sec('F');
select pg_temp.ok((select r->>'err' like 'Permintaan sudah dipakai dengan rincian berbeda%' from (select pg_temp.post(pg_temp.admin(),'pm-f1',pg_temp.wa(),pg_temp.rows('f1:20')) r) x),'F4 kunci sama, modal dihilangkan: ditolak "rincian berbeda"') where pg_temp.sec('F');
select pg_temp.ok((select payload->'rows'=jsonb_build_array(jsonb_build_object('item_id',pg_temp.iid('f1'),'qty_baru',20,'unit_cost',200.55)) from public.inventory_adjustment_requests where request_key='pm-f1'),'F5 payload menyimpan unit_cost MENTAH yang dikirim (200.55)') where pg_temp.sec('F');
select pg_temp.ok((select payload->'rows'=jsonb_build_array(jsonb_build_object('item_id',pg_temp.iid('k2'),'qty_baru',20)) and not (payload->'rows'->0 ? 'unit_cost') from public.inventory_adjustment_requests where request_key='pm-b1'),'F6 payload pemanggil lama persis seperti sebelumnya: tanpa kunci unit_cost') where pg_temp.sec('F');
-- modal turunan tidak dihitung ulang pada kirim ulang: lapisan baru yang lebih mahal tidak mengubah kuitansi
select pg_temp.lay(pg_temp.wa(),'k2',1,999,0);
select pg_temp.ok((select (pg_temp.post(pg_temp.admin(),'pm-b1',pg_temp.wa(),pg_temp.rows('k2:20')))->'r'->>'already_posted'='true') and (select count(*) from public.stock_layers where source='penyesuaian' and item_id=pg_temp.iid('k2'))=1,'F7 kirim ulang pemanggil lama setelah modal berubah: kuitansi pertama, modal tidak dihitung ulang') where pg_temp.sec('F');
select pg_temp.ok((select count(*)=1 from public.inventory_adjustment_requests where request_key='pm-f1' and actor_id=pg_temp.admin()::uuid),'F8 satu baris permintaan per (aktor, kunci)') where pg_temp.sec('F');

-- ═════════ G. peran, cabang, Admin Online ═════════
create function pg_temp.rolechk(uid text,key text,c text default 'g1') returns text language plpgsql as $$declare b text:=pg_temp.cnt();r jsonb;begin
 r:=pg_temp.post(uid,key,pg_temp.wa(),pg_temp.rows(c||':20:100'));
 if (r->>'ok')::boolean then if pg_temp.cnt()=b then return 'OK-TANPA-EFEK'; else return 'OK';end if;end if;
 if pg_temp.cnt()<>b then return 'EFEK '||(r->>'err');end if;
 return r->>'err';end$$;
select pg_temp.ok(pg_temp.rolechk(pg_temp.u(4),'pm-g1')='Hanya owner/admin aktif yang bisa membuat penyesuaian persediaan' and pg_temp.rolechk(pg_temp.u(5),'pm-g2')='Hanya owner/admin aktif yang bisa membuat penyesuaian persediaan'
  and pg_temp.rolechk(pg_temp.u(6),'pm-g3')='Hanya owner/admin aktif yang bisa membuat penyesuaian persediaan' and pg_temp.rolechk(pg_temp.u(9),'pm-g4')='Hanya owner/admin aktif yang bisa membuat penyesuaian persediaan','G1 FINANCE, STAF, DOKTER, admin nonaktif tidak bisa memposting (peran tidak dilonggarkan), tanpa efek') where pg_temp.sec('G');
select pg_temp.ok(pg_temp.rolechk(pg_temp.u(8),'pm-g5')='Gudang penyesuaian tidak dapat diakses' and coalesce(pg_temp.rolechk(pg_temp.u(7),'pm-g6'),'')<>'' and pg_temp.rolechk(pg_temp.u(7),'pm-g6') not in('OK','OK-TANPA-EFEK'),'G2 ADMIN cabang lain dan Admin Online ditolak, tanpa efek') where pg_temp.sec('G');
select pg_temp.ok(pg_temp.rolechk(pg_temp.u(3),'pm-g7')='OK' and pg_temp.rolechk(pg_temp.owner(),'pm-g8','g2')='OK','G3 ADMIN_UMUM dan OWNER dapat memposting dengan modal diisi') where pg_temp.sec('G');
select pg_temp.ok(pg_temp.asrole('anon',pg_temp.owner(),format($q$select public.post_inventory_adjustment_atomic('pm-g9',%L,current_date,'temuan','x',%L::jsonb)$q$,pg_temp.wa(),pg_temp.rows('g2:20:100'))) like 'permission denied%','G4 anon tidak bisa memanggil RPC') where pg_temp.sec('G');

-- ═════════ H. periode dan akun (tidak berubah) ═════════
update accounting_locks set closed_until=pg_temp.today();
select pg_temp.ok(pg_temp.rej2('pm-h1',array['h1:20:100']) like '%tutup%','H1 periode tertutup tetap menolak (tanpa efek)') where pg_temp.sec('H');
update accounting_locks set closed_until=null;
update coa_accounts set is_active=false where code='810004';
select pg_temp.ok(pg_temp.rej2('pm-h2',array['h1:20:100']) like '%belum tersedia atau tidak aktif%','H2 akun lain-lain nonaktif tetap menolak sebelum ada tulisan') where pg_temp.sec('H');
update coa_accounts set is_active=true where code='810004';
select pg_temp.ok((select count(*)=0 from public.journal_entries e where e.source='penyesuaian' and not pg_temp.bal(e.source_ref)),'H3 semua jurnal penyesuaian pada uji ini seimbang') where pg_temp.sec('H');

-- ═════════ I. koreksi stok penyesuaian ═════════
create temp table i1 as select pg_temp.post(pg_temp.owner(),'pm-i1',pg_temp.wa(),pg_temp.rows('i1:19:150'),pg_temp.today()-5)->'r' r;   -- i1: 17 -> 19 : +2 @ 150 diisi (tanggal mundur: modal turunan = 120, jadi modal baris asal harus dipakai)
create temp table i2 as select pg_temp.post(pg_temp.owner(),'pm-i2',pg_temp.wa(),pg_temp.rows('i2:5:777'))->'r' r;   -- i2: 3 -> 5 : +2 @ 777 (diisi)
create temp table i3 as select pg_temp.post(pg_temp.owner(),'pm-i3',pg_temp.wa(),pg_temp.rows('i3:5'))->'r' r;       -- i3: 3 -> 5 : +2 @ 200 (rata-rata gudang lain)
create function pg_temp.prev(doc uuid,rows jsonb,uid text) returns jsonb language plpgsql as $$begin begin
 perform pg_temp.as_(uid);return public.preview_stock_document_correction('adjustment',doc,rows);
 exception when others then return jsonb_build_object('err',sqlerrm);end;end$$;
-- dokumen lama (sebelum perbaikan): baris tambah bermodal Rp0 dan tanpa jurnal
create function pg_temp.legacy(no text) returns void language plpgsql as $$declare d uuid;begin
 set local session_replication_role=replica;
 select id into d from public.inventory_adjustments where no_adj=no;
 update public.stock_moves set unit_cost=0 where source='penyesuaian' and source_ref=no;
 update public.stock_layers set unit_cost=0 where source='penyesuaian' and source_ref=no;
 update public.inventory_adjustment_items set nilai=0 where adjustment_id=d;
 update public.inventory_adjustments set nilai_masuk=0,nilai_keluar=0 where id=d;
 delete from public.journal_lines where entry_id in(select id from public.journal_entries where source='penyesuaian' and source_ref=no);
 delete from public.journal_entries where source='penyesuaian' and source_ref=no;
 set local session_replication_role=origin;end$$;
select pg_temp.ok((select (p->>'value_before')::numeric=300 and (p->>'value_after')::numeric=450 and (p->'lines'->0->>'unit_cost')::numeric=150
   from (select pg_temp.prev((r->>'adjustment_id')::uuid,jsonb_build_array(jsonb_build_object('item_id',pg_temp.iid('i1'),'qty',20)),pg_temp.owner()) p from i1) x),'I1 koreksi menaikkan +2 menjadi +3: memakai modal baris asal 150 (nilai 300 -> 450), bukan modal turunan 120 dan bukan harga master 0') where pg_temp.sec('I');
select pg_temp.legacy(r->>'no_adj') from i2;
select pg_temp.legacy(r->>'no_adj') from i3;
select pg_temp.ok((select p->>'err' like 'Koreksi tidak bisa disimpan%Modal untuk Barang i2 belum ada%' from (select pg_temp.prev((r->>'adjustment_id')::uuid,jsonb_build_array(jsonb_build_object('item_id',pg_temp.iid('i2'),'qty',6)),pg_temp.owner()) p from i2) x),'I2 dokumen lama bermodal Rp0 dikoreksi naik tanpa modal di mana pun: baris ditahan dengan pesan jelas, bukan lapisan Rp0') where pg_temp.sec('I');
select pg_temp.ok((select (p->>'value_before')::numeric=0 and (p->>'value_after')::numeric=600 and (p->'lines'->0->>'unit_cost')::numeric=200
   from (select pg_temp.prev((r->>'adjustment_id')::uuid,jsonb_build_array(jsonb_build_object('item_id',pg_temp.iid('i3'),'qty',6)),pg_temp.owner()) p from i3) x),'I3 dokumen lama bermodal Rp0 dikoreksi naik dengan modal diketahui (200): nilai 0 -> 600') where pg_temp.sec('I');

-- ═════════ K. pemasangan ═════════
select pg_temp.ok(coalesce((select prosecdef and proconfig::text like '%search_path%' from pg_proc where pronamespace='public'::regnamespace and proname='inventory_adjustment_cost_hints'),false)
  and coalesce((select prosecdef and proconfig::text like '%search_path%' from pg_proc where pronamespace='public'::regnamespace and proname='inventory_adjustment_cost_core'),false),'K1 kedua fungsi modal SECURITY DEFINER dengan search_path kosong') where pg_temp.sec('K');
select pg_temp.ok(coalesce((select bool_and(prosrc like '%deny_admin_online%') from pg_proc where pronamespace='public'::regnamespace and proname in('inventory_adjustment_cost_hints','inventory_adjustment_cost_core')),false),'K2 keduanya memanggil deny_admin_online') where pg_temp.sec('K');
select pg_temp.ok(has_function_privilege('authenticated','public.post_inventory_adjustment_atomic(text,uuid,date,text,text,jsonb)','EXECUTE') and not has_function_privilege('anon','public.post_inventory_adjustment_atomic(text,uuid,date,text,text,jsonb)','EXECUTE')
  and not has_function_privilege('authenticated','public.stock_correction_plan(text,uuid,jsonb)','EXECUTE'),'K3 ACL post_inventory_adjustment_atomic dan stock_correction_plan tidak berubah') where pg_temp.sec('K');
select pg_temp.ok(position('r.buy_price,''penyesuaian''' in pg_get_functiondef('public.post_inventory_adjustment_atomic(text,uuid,date,text,text,jsonb)'::regprocedure))=0,'K4 harga master tidak lagi dipakai langsung untuk lapisan penyesuaian') where pg_temp.sec('K');

-- ═════════ Z. diferensial: skenario yang tidak boleh berubah ═════════
create function pg_temp.dig(no text) returns text language sql as $$
 select concat_ws('/',
  left(md5(coalesce((select string_agg(a.code||':'||l.debit||':'||l.credit,'|' order by a.code,l.debit,l.credit) from public.journal_lines l join public.coa_accounts a on a.id=l.account_id join public.journal_entries e on e.id=l.entry_id where e.source='penyesuaian' and e.source_ref=no),'')),6),
  left(md5(coalesce((select string_agg(i.code||':'||m.qty||':'||trim_scale(m.unit_cost),'|' order by i.code) from public.stock_moves m join public.items i on i.id=m.item_id where m.source='penyesuaian' and m.source_ref=no),'')),6),
  left(md5(coalesce((select string_agg(i.code||':'||l.qty_in||':'||l.qty_left||':'||trim_scale(l.unit_cost),'|' order by i.code) from public.stock_layers l join public.items i on i.id=l.item_id where l.source='penyesuaian' and l.source_ref=no),'')),6),
  left(md5(coalesce((select string_agg(i.nama||':'||i.selisih||':'||i.nilai,'|' order by i.nama) from public.inventory_adjustment_items i join public.inventory_adjustments a on a.id=i.adjustment_id where a.no_adj=no),'')),6),
  left(md5(coalesce((select a.nilai_masuk||':'||a.nilai_keluar from public.inventory_adjustments a where a.no_adj=no),'')),6))$$;
create temp table z1 as select pg_temp.post(pg_temp.owner(),'pm-z1',pg_temp.wa(),pg_temp.rows('y1:12'),null,'hilang')->'r' r;   -- y1: 15 -> 12 (kurang saja)
create temp table z2 as select pg_temp.post(pg_temp.owner(),'pm-z2',pg_temp.wa(),pg_temp.rows('y1:14'),null,'temuan')->'r' r;  -- y1: 12 -> 14 (+2) master 100 = lapisan terakhir 100: sama dengan perilaku lama
select pg_temp.ok(true,'Z1 DIGEST '||pg_temp.dig((select r->>'no_adj' from z1)) ) where pg_temp.sec('Z');
select pg_temp.ok(true,'Z2 DIGEST '||pg_temp.dig((select r->>'no_adj' from z2)) ) where pg_temp.sec('Z');
select pg_temp.ok((select (r->>'nilai_masuk')::numeric=200 from z2),'Z3 tambah pada barang yang modal turunannya = harga master (100): nilai 200 seperti perilaku lama') where pg_temp.sec('Z');

do $fin$ begin if exists(select 1 from bp_res where not ok) then raise exception 'SUITE_FAILED %',(select count(*) from bp_res where not ok);end if;end $fin$;
rollback;
