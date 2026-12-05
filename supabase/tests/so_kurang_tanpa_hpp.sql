-- SO-KURANG-TANPA-HPP (migrasi *_so_kurang_tanpa_hpp): fictional fixtures in disposable PostgreSQL only; everything rolls back.
-- Aturan yang dibuktikan: baris selisih KURANG dengan HPP 0 tidak lagi menolak posting SO; stok tetap berkurang, nilai baris 0, barangnya dicatat di kuitansi/snapshot/laporan harga;
-- baris berharga, jurnal neto, selisih lebih, idempotensi, biaya tidak sah dan penyesuaian persediaan TIDAK berubah; pratinjau tidak lagi menyatakan penolakan; fungsi baca banner.
-- Perekam: ok() tidak pernah melempar (BP_PASS/BP_FAIL), baris terakhir melempar bila ada yang gagal (daftar RED lengkap pada baseline).
-- Bagian: A zero-cost, B campuran, C berharga, D idempotensi, E biaya tidak sah, F pratinjau, G selisih lebih, H laporan harga, I jalur lain, J akses pembaca, K pasang, Z diff.
begin;
create temp table bp_res(ok boolean,label text);grant all on bp_res to public;
create function pg_temp.ok(value boolean,label text) returns void language plpgsql as $$begin
 insert into bp_res values(coalesce(value,false),label);
 if coalesce(value,false) then raise notice 'BP_PASS %',label;else raise notice 'BP_FAIL %',label;end if;end$$;
create function pg_temp.sec(s text) returns boolean language sql as $$select position(','||s||',' in ','||coalesce(nullif(current_setting('so.sections',true),''),'all')||',')>0 or coalesce(nullif(current_setting('so.sections',true),''),'all')='all'$$;
-- sub-transaksi yang MEMPERTAHANKAN hasil bila berhasil, 'OK' atau pesan galat
create function pg_temp.pt(label text,wh uuid,counts jsonb,uid text default null,d date default null,oid uuid default null) returns text language plpgsql as $$
begin begin perform pg_temp.post(label,wh,counts,uid,d,oid);return 'OK';exception when others then return sqlerrm;end;end$$;
-- galat atau 'OK' dengan membatalkan semuanya
create function pg_temp.err(stmt text) returns text language plpgsql as $$begin begin execute stmt;raise exception 'TRY_OK';exception when others then return case when sqlerrm='TRY_OK' then 'OK' else sqlerrm end;end;end$$;
create function pg_temp.as_(uid text) returns void language plpgsql as $$begin
 perform set_config('request.jwt.claim.sub',uid,true);perform set_config('request.jwt.claims','{"role":"authenticated"}',true);end$$;
create function pg_temp.today() returns date language sql as $$select (now() at time zone 'Asia/Jakarta')::date$$;
create function pg_temp.n(j jsonb,k text) returns numeric language sql as $$select coalesce((j->>k)::numeric,0)$$;

-- ── fixtures ────────────────────────────────────────────────────────────────────────────────
insert into auth.users(id,raw_user_meta_data) values
 ('5b100000-0000-4000-8000-000000000001','{"full_name":"SX owner"}'),('5b100000-0000-4000-8000-000000000002','{"full_name":"SX admin"}'),
 ('5b100000-0000-4000-8000-000000000003','{"full_name":"SX finance"}'),('5b100000-0000-4000-8000-000000000004','{"full_name":"SX staf tanpa shift"}'),
 ('5b100000-0000-4000-8000-000000000005','{"full_name":"SX admin online"}'),('5b100000-0000-4000-8000-000000000006','{"full_name":"SX finance cabang B"}'),('5b100000-0000-4000-8000-000000000007','{"full_name":"SX dokter tanpa modul pos"}');
update profiles set role='DOCTOR',is_active=true where id='5b100000-0000-4000-8000-000000000007';
update profiles set role='OWNER',is_active=true where id='5b100000-0000-4000-8000-000000000001';
update profiles set role='ADMIN',is_active=true where id='5b100000-0000-4000-8000-000000000002';
update profiles set role='FINANCE',is_active=true where id in('5b100000-0000-4000-8000-000000000003','5b100000-0000-4000-8000-000000000006');
update profiles set role='STAFF',is_active=true where id='5b100000-0000-4000-8000-000000000004';
update profiles set role='ADMIN_ONLINE',is_active=true where id='5b100000-0000-4000-8000-000000000005';
insert into role_capabilities(role,all_branches,create_accounts) values('ADMIN',false,false),('FINANCE',false,false) on conflict(role) do update set all_branches=false;
insert into role_modules(role,module_id) values('STAFF','pos'),('ADMIN','pos'),('FINANCE','pos'),('DOCTOR','klinik') on conflict do nothing;
insert into branches(id,code,name,type) values('5b200000-0000-4000-8000-000000000001','SXA','SX klinik A','KLINIK'),('5b200000-0000-4000-8000-000000000002','SXB','SX petshop B','PETSHOP');
insert into warehouses(id,branch_id,code,name,type) values('5b300000-0000-4000-8000-000000000001','5b200000-0000-4000-8000-000000000001','SXWA','SX gudang A','VET'),
 ('5b300000-0000-4000-8000-000000000002','5b200000-0000-4000-8000-000000000002','SXWB','SX gudang B','RETAIL');
insert into user_branches(user_id,branch_id) values('5b100000-0000-4000-8000-000000000002','5b200000-0000-4000-8000-000000000001'),('5b100000-0000-4000-8000-000000000003','5b200000-0000-4000-8000-000000000001'),
 ('5b100000-0000-4000-8000-000000000004','5b200000-0000-4000-8000-000000000001'),('5b100000-0000-4000-8000-000000000005','5b200000-0000-4000-8000-000000000001'),
 ('5b100000-0000-4000-8000-000000000006','5b200000-0000-4000-8000-000000000002'),('5b100000-0000-4000-8000-000000000007','5b200000-0000-4000-8000-000000000001');
insert into coa_accounts(code,name,type,normal_balance,is_header,is_active) values('170001','Persediaan fiktif','ASET','D',false,true),('720010','Beban selisih stok fiktif','BEBAN','D',false,true),
 ('810004','Pendapatan lain-lain fiktif','PENDAPATAN','K',false,true) on conflict(code) do update set is_active=true,is_header=false;
update accounting_locks set closed_until=null;

create temp table it(code text primary key,id uuid);grant all on it to public;
create temp table res(name text primary key,r jsonb);grant all on res to public;
create temp table seq(n int);insert into seq values(0);grant all on seq to public;
create function pg_temp.iid(c text) returns uuid language sql as $$select id from it where code=c$$;
create function pg_temp.mk(c text,buy numeric default 0) returns void language plpgsql as $$begin
 insert into it values(c,gen_random_uuid());
 insert into public.items(id,code,name,unit,item_type,buy_price,sell_price) values(pg_temp.iid(c),'SX-'||c,'Barang '||c,'PCS','Persediaan',buy,1000);end$$;
create function pg_temp.lay(wh uuid,c text,qty numeric,cost numeric,daysago int default 5) returns void language plpgsql as $$begin
 update seq set n=n+1;
 perform public.stock_in_fifo(wh,pg_temp.iid(c),qty,cost,'fixture','FX-'||c||'-'||(select n from seq),pg_temp.today()-daysago,null);end$$;
create function pg_temp.wa() returns uuid language sql as $$select '5b300000-0000-4000-8000-000000000001'::uuid$$;
create function pg_temp.wb() returns uuid language sql as $$select '5b300000-0000-4000-8000-000000000002'::uuid$$;
create function pg_temp.owner() returns text language sql as $$select '5b100000-0000-4000-8000-000000000001'$$;
create function pg_temp.ord(label text,wh uuid) returns uuid language plpgsql as $$
declare oid uuid:=gen_random_uuid();begin
 insert into public.opname_orders(id,no_opname,warehouse_id,penanggung_jawab) values(oid,'OPO.SX.'||label,wh,'Penghitung fiktif');return oid;end$$;
-- counts: {"kode": fisik}
create function pg_temp.cnt(counts jsonb) returns jsonb language sql as $$
 select coalesce(jsonb_object_agg(pg_temp.iid(k)::text,v),'{}'::jsonb) from jsonb_each(counts) e(k,v)$$;
create function pg_temp.post(label text,wh uuid,counts jsonb,uid text default null,d date default null,oid uuid default null) returns jsonb language plpgsql as $$
declare o uuid:=coalesce(oid,pg_temp.ord(label,wh));r jsonb;begin
 perform pg_temp.as_(coalesce(uid,pg_temp.owner()));
 r:=public.post_opname_atomic(o,coalesce(d,pg_temp.today()),pg_temp.cnt(counts));
 insert into res values(label,r||jsonb_build_object('order_id',o)) on conflict(name) do update set r=excluded.r;return r;end$$;
-- galat atau 'OK' (sub-transaksi dibatalkan)
create function pg_temp.tryp(label text,wh uuid,counts jsonb,uid text default null,d date default null,oid uuid default null) returns text language plpgsql as $$
begin begin perform pg_temp.post(label,wh,counts,uid,d,oid);raise exception 'TRY_OK';
 exception when others then return case when sqlerrm='TRY_OK' then 'OK' else sqlerrm end;end;end$$;
create function pg_temp.rr(label text) returns jsonb language sql as $$select r from res where name=label$$;
create function pg_temp.ref(label text) returns text language sql as $$select r->>'no_hasil' from res where name=label$$;
-- saldo bersih per akun (debit-kredit) jurnal sumber tertentu
create function pg_temp.gl(src text,ref text) returns jsonb language sql as $$
 select coalesce(jsonb_object_agg(code,net),'{}') from (select a.code,sum(l.debit-l.credit) net from public.journal_lines l join public.coa_accounts a on a.id=l.account_id
  join public.journal_entries e on e.id=l.entry_id where e.source=src and e.source_ref=ref group by a.code) x$$;
create function pg_temp.glr(src text,ref text) returns jsonb language sql as $$  -- jumlah debit/kredit kotor per akun
 select coalesce(jsonb_object_agg(code,jsonb_build_object('d',d,'c',c)),'{}') from (select a.code,sum(l.debit) d,sum(l.credit) c from public.journal_lines l join public.coa_accounts a on a.id=l.account_id
  join public.journal_entries e on e.id=l.entry_id where e.source=src and e.source_ref=ref group by a.code) x$$;
create function pg_temp.jcount(src text,ref text) returns int language sql as $$select count(*)::int from public.journal_entries where source=src and source_ref=ref$$;
create function pg_temp.balanced(src text,ref text) returns boolean language sql as $$
 select coalesce(sum(l.debit-l.credit),0)=0 from public.journal_lines l join public.journal_entries e on e.id=l.entry_id where e.source=src and e.source_ref=ref$$;
create function pg_temp.layer(ref text,c text) returns public.stock_layers language sql as $$
 select l from public.stock_layers l where l.source='opname' and l.source_ref=ref and l.item_id=pg_temp.iid(c) limit 1$$;
create function pg_temp.mv(src text,ref text,c text) returns public.stock_moves language sql as $$
 select m from public.stock_moves m where m.source=src and m.source_ref=ref and m.item_id=pg_temp.iid(c) limit 1$$;
create function pg_temp.avg(wh uuid,c text) returns numeric language sql as $$
 select sum(qty_left*unit_cost)/sum(qty_left) from public.stock_layers where warehouse_id=wh and item_id=pg_temp.iid(c) and qty_left>0$$;
create function pg_temp.sq(wh uuid,c text) returns numeric language sql as $$select qty from public.stock where warehouse_id=wh and item_id=pg_temp.iid(c)$$;
create function pg_temp.snap(label text,c text) returns jsonb language sql as $$
 select r from public.opname_posting_receipts p cross join lateral jsonb_array_elements(p.source_snapshot->'price_report'->'rows') r
  where p.result_id=(pg_temp.rr(label)->>'result_id')::uuid and r->>'item_id'=pg_temp.iid(c)::text$$;
create function pg_temp.sraw(label text,c text) returns jsonb language sql as $$
 select r from public.opname_posting_receipts p cross join lateral jsonb_array_elements(p.source_snapshot->'rows') r
  where p.result_id=(pg_temp.rr(label)->>'result_id')::uuid and r->>'item_id'=pg_temp.iid(c)::text$$;
create function pg_temp.rc(label text) returns jsonb language sql as $$
 select source_snapshot-'rows'-'order'-'price_report' from public.opname_posting_receipts where result_id=(pg_temp.rr(label)->>'result_id')::uuid$$;
create function pg_temp.refuse(label text) returns text language sql as $$
 select coalesce(public.opname_variance_charge_basis((pg_temp.rr(label)->>'result_id')::uuid)->'refuse'->>'code','')$$;
create function pg_temp.cost(wh uuid,c text,master numeric default 0) returns jsonb language plpgsql as $$
begin return (select to_jsonb(x) from public.opname_surplus_cost(wh,pg_temp.iid(c),master) x);end$$;

-- tambahan pembantu
create function pg_temp.rcpt(label text) returns jsonb language sql as $$select receipt from public.opname_posting_receipts where result_id=(pg_temp.rr(label)->>'result_id')::uuid$$;
create function pg_temp.sn(label text) returns jsonb language sql as $$select source_snapshot from public.opname_posting_receipts where result_id=(pg_temp.rr(label)->>'result_id')::uuid$$;
create function pg_temp.names(j jsonb) returns text language sql as $$select coalesce(string_agg(e->>'name',',' order by e->>'name'),'') from jsonb_array_elements(coalesce(j,'[]'::jsonb)) e$$;
create function pg_temp.rd(oid uuid,uid text) returns jsonb language plpgsql as $$begin begin perform pg_temp.as_(uid);return public.read_opname_tanpa_harga(oid);exception when others then return jsonb_build_object('err',sqlerrm);end;end$$;
create function pg_temp.jn(label text) returns int language sql as $$select coalesce(jsonb_array_length(pg_temp.rr(label)->'journal_ids'),0)$$;
create function pg_temp.prev(oid uuid) returns jsonb language plpgsql as $$begin perform pg_temp.as_(pg_temp.owner());return public.opname_selisih_langsung(oid);end$$;
create function pg_temp.lock_(oid uuid,c text,fisik numeric) returns void language plpgsql as $$
begin insert into public.opname_counts(order_id,item_id,qty_fisik,qty_sistem,locked_by) select oid,pg_temp.iid(c),fisik,s.qty,pg_temp.owner()::uuid from public.stock s where s.item_id=pg_temp.iid(c) and s.warehouse_id=pg_temp.wa();end$$;

create function pg_temp.jq(stmt text) returns jsonb language plpgsql as $$declare v jsonb;begin begin execute stmt into v;return v;exception when others then return jsonb_build_object('err',sqlerrm);end;end$$;
create function pg_temp.pc(label text) returns text language sql as $$select format('select public.post_opname_atomic(%L,%L,%L::jsonb)',pg_temp.rr(label)->>'order_id',pg_temp.today(),pg_temp.cnt('{"za":0}'))$$;
create function pg_temp.bas(label text) returns jsonb language sql as $$select pg_temp.jq(format('select public.opname_variance_charge_basis(%L)',pg_temp.rr(label)->>'result_id'))$$;

-- ═════════ barang & lapisan ═════════
select pg_temp.mk(c,0) from (values('za'),('bp1'),('bz1'),('bs1'),('cp'),('ie'),('fs'),('fz'),('fp'),('gs'),('id1'),('ad0'),('mz'),('mp'),('ms'),('xs')) v(c);
select pg_temp.lay(pg_temp.wa(),'za',5,0);
select pg_temp.lay(pg_temp.wa(),'bp1',10,100);select pg_temp.lay(pg_temp.wa(),'bz1',3,0);select pg_temp.lay(pg_temp.wa(),'bs1',4,60);
select pg_temp.lay(pg_temp.wa(),'cp',10,50);select pg_temp.lay(pg_temp.wa(),'ie',5,100);
select pg_temp.lay(pg_temp.wa(),'fz',5,0);select pg_temp.lay(pg_temp.wa(),'fp',5,100);select pg_temp.lay(pg_temp.wa(),'fs',2,0);
select pg_temp.lay(pg_temp.wa(),'id1',4,0);
select pg_temp.lay(pg_temp.wa(),'ad0',4,0);
select pg_temp.lay(pg_temp.wa(),'mz',3,0);select pg_temp.lay(pg_temp.wa(),'mp',6,80);select pg_temp.lay(pg_temp.wa(),'ms',2,40);select pg_temp.lay(pg_temp.wa(),'xs',2,0);
-- bonus faktur seperti kasus nyata: lapisan harga 0 dari faktur beli (barang DC0005)
update public.items set name='Happy Cat Minkas Can Drink Chicken 135ml' where id=pg_temp.iid('za');

-- ═════════ A. satu baris kurang HPP 0: SO lolos ═════════
select pg_temp.ok(pg_temp.pt('A',pg_temp.wa(),'{"za":0}')='OK','A1 SO dengan baris kurang HPP 0 diposting (dulu ditolak: Harga modal barang ... belum ada)') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.sq(pg_temp.wa(),'za')=0,'A2 stok TETAP berkurang (5 -> 0)') where pg_temp.sec('A');
select pg_temp.ok((pg_temp.mv('opname',pg_temp.ref('A'),'za')).qty=-5 and (pg_temp.mv('opname',pg_temp.ref('A'),'za')).unit_cost=0,'A3 mutasi stok opname -5 dengan biaya 0') where pg_temp.sec('A');
select pg_temp.ok((select coalesce(sum(qty_left),0) from public.stock_layers where item_id=pg_temp.iid('za') and warehouse_id=pg_temp.wa())=0,'A4 lapisan FIFO habis dipakai (FIFO terjadi seperti biasa)') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.rcpt('A') is not null and pg_temp.n(pg_temp.rcpt('A'),'shortage_value')=0 and pg_temp.n(pg_temp.rcpt('A'),'surplus_value')=0 and pg_temp.n(pg_temp.rcpt('A'),'net_variance')=0,'A5 kuitansi: nilai kurang 0, lebih 0, neto 0') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.rr('A') is not null and pg_temp.jn('A')=0 and pg_temp.jcount('opname',pg_temp.ref('A'))=0 and pg_temp.gl('opname',pg_temp.ref('A'))='{}','A6 tidak ada jurnal (nilai 0 tidak dijurnal)') where pg_temp.sec('A');
select pg_temp.ok(jsonb_array_length(pg_temp.rcpt('A')->'shortage_unpriced')=1 and pg_temp.rcpt('A')->'shortage_unpriced'->0->>'name'='Happy Cat Minkas Can Drink Chicken 135ml' and (pg_temp.rcpt('A')->'shortage_unpriced'->0->>'qty')::numeric=5
 and pg_temp.rcpt('A')->'shortage_unpriced'->0->>'item_id'=pg_temp.iid('za')::text and pg_temp.rcpt('A')->'shortage_unpriced'->0->>'gudang'='SX gudang A' and pg_temp.rcpt('A')->'shortage_unpriced'->0->>'unit'='PCS','A7 kuitansi mencatat barang kurang tanpa harga: nama, jumlah 5, satuan, gudang, item_id') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.sn('A')->'shortage_unpriced'=pg_temp.rcpt('A')->'shortage_unpriced' and pg_temp.sn('A')->>'shortage_zero_cost_rule'='lolos-sementara-v1' and pg_temp.n(pg_temp.sn('A'),'loss_cost')=0,'A8 foto sumber memuat daftar yang sama + penanda aturan, loss_cost 0') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.rr('A')->'shortage_unpriced'=pg_temp.rcpt('A')->'shortage_unpriced','A9 hasil panggilan = kuitansi (shortage_unpriced)') where pg_temp.sec('A');
select pg_temp.ok((select status::text from public.opname_orders where id=(pg_temp.rr('A')->>'order_id')::uuid)='Selesai' and (select count(*) from public.opname_results where order_id=(pg_temp.rr('A')->>'order_id')::uuid)=1,'A10 SO Selesai, tepat satu hasil') where pg_temp.sec('A');
select pg_temp.ok((select count(*) from public.opname_result_items where result_id=(pg_temp.rr('A')->>'result_id')::uuid and selisih=-5)=1,'A11 baris hasil mencatat selisih -5') where pg_temp.sec('A');
select pg_temp.ok(pg_temp.rcpt('A')->'surplus_unpriced'='[]'::jsonb,'A12 daftar selisih lebih tanpa harga kosong (tidak tercampur)') where pg_temp.sec('A');

-- ═════════ B. campuran: berharga + tanpa harga + lebih ═════════
select pg_temp.ok(pg_temp.pt('B',pg_temp.wa(),'{"bp1":8,"bz1":2,"bs1":6}')='OK','B1 SO campuran (kurang berharga 2x100, kurang HPP 0, lebih 2x60) diposting') where pg_temp.sec('B');
select pg_temp.ok(pg_temp.n(pg_temp.rcpt('B'),'shortage_value')=200 and pg_temp.n(pg_temp.rcpt('B'),'surplus_value')=120,'B2 kerugian HANYA baris berharga (200); lebih 120') where pg_temp.sec('B');
select pg_temp.ok(pg_temp.names(pg_temp.rcpt('B')->'shortage_unpriced')='Barang bz1' and jsonb_array_length(pg_temp.rcpt('B')->'shortage_unpriced')=1 and (pg_temp.rcpt('B')->'shortage_unpriced'->0->>'qty')::numeric=1,'B3 hanya bz1 (1 unit) tercatat tanpa harga; bp1 dan bs1 tidak') where pg_temp.sec('B');
select pg_temp.ok(pg_temp.jcount('opname',pg_temp.ref('B'))=1 and pg_temp.balanced('opname',pg_temp.ref('B')) and pg_temp.glr('opname',pg_temp.ref('B'))->'720010'='{"d":200,"c":120}'::jsonb and pg_temp.n(pg_temp.gl('opname',pg_temp.ref('B')),'170001')=-80,'B4 satu jurnal neto seimbang: Dr 720010 200 / Cr 720010 120, persediaan neto -80') where pg_temp.sec('B');
select pg_temp.ok(pg_temp.sq(pg_temp.wa(),'bp1')=8 and pg_temp.sq(pg_temp.wa(),'bz1')=2 and pg_temp.sq(pg_temp.wa(),'bs1')=6,'B5 stok semua baris sesuai hitungan') where pg_temp.sec('B');
select pg_temp.ok((pg_temp.sn('B')->>'loss_cost')::numeric=200 and (pg_temp.sn('B')->>'gain_cost')::numeric=120 and (pg_temp.sn('B')->>'gain_offset')::numeric=120 and (pg_temp.sn('B')->>'net_variance')::numeric=80,'B6 foto sumber: loss 200, gain 120, offset 120, neto 80') where pg_temp.sec('B');

-- ═════════ C. kurang berharga: perilaku lama ═════════
select pg_temp.ok(pg_temp.pt('C',pg_temp.wa(),'{"cp":7}')='OK' and pg_temp.n(pg_temp.rcpt('C'),'shortage_value')=150 and pg_temp.gl('opname',pg_temp.ref('C'))='{"170001": -150, "720010": 150}'::jsonb,'C1 kurang berharga 3x50: jurnal Dr 720010 150 / Cr 170001 150 seperti dulu') where pg_temp.sec('C');
select pg_temp.ok(pg_temp.rcpt('C')->'shortage_unpriced'='[]'::jsonb and pg_temp.sn('C')->'shortage_unpriced'='[]'::jsonb,'C2 baris berharga tidak masuk daftar tanpa harga') where pg_temp.sec('C');
select pg_temp.ok(pg_temp.snap('C','cp')->>'sumber_nilai_modal' like 'HPP FIFO keluar yang dijurnal%' and (pg_temp.snap('C','cp')->>'nilai_selisih_modal')::numeric=-150,'C3 laporan harga baris berharga: sumber lama, nilai -150') where pg_temp.sec('C');

-- ═════════ D. idempotensi ═════════
select pg_temp.as_(pg_temp.owner());
select pg_temp.ok(pg_temp.jq(pg_temp.pc('A'))->>'already_posted'='true','D1 posting ulang payload sama: already_posted') where pg_temp.sec('D');
select pg_temp.ok(pg_temp.jq(pg_temp.pc('A'))->'shortage_unpriced'=pg_temp.rcpt('A')->'shortage_unpriced' and pg_temp.rcpt('A') is not null,'D2 balasan ulang membawa daftar tanpa harga yang sama') where pg_temp.sec('D');
select pg_temp.ok(pg_temp.rr('A') is not null and pg_temp.err(format('select public.post_opname_atomic(%L,%L,%L)',pg_temp.rr('A')->>'order_id',pg_temp.today(),pg_temp.cnt('{"za":1}')))like '%sudah diposting dengan hitungan atau tanggal berbeda%','D3 payload berbeda ditolak seperti dulu') where pg_temp.sec('D');
select pg_temp.ok(pg_temp.rr('A') is not null and (select count(*) from public.opname_results where order_id=(pg_temp.rr('A')->>'order_id')::uuid)=1 and (select count(*) from public.stock_moves where source='opname' and source_ref=pg_temp.ref('A'))=1,'D4 tidak ada hasil/mutasi ganda') where pg_temp.sec('D');

-- ═════════ E. biaya tidak sah tetap ditolak ═════════
create function pg_temp.inj(v text) returns text language plpgsql as $$
declare r text;begin
 execute format($f$create or replace function public.issue_stock_document_recorded(p_kind text,p_id uuid,p_item_id uuid) returns jsonb language plpgsql security definer set search_path='' as $b$begin return jsonb_build_object('cost',%s);end $b$ $f$,v);
 r:=pg_temp.tryp('E'||v,pg_temp.wa(),'{"ie":4}');
 raise exception 'INJ|%',r;
exception when others then if sqlerrm like 'INJ|%' then return substr(sqlerrm,5);end if;raise;end$$;
select pg_temp.ok(pg_temp.inj('-1') like '%Biaya pengeluaran opname tidak valid%','E1 biaya negatif ditolak: Biaya pengeluaran opname tidak valid') where pg_temp.sec('E');
select pg_temp.ok(pg_temp.inj('null') like '%Biaya pengeluaran opname tidak valid%','E2 biaya NULL ditolak') where pg_temp.sec('E');
select pg_temp.ok(pg_temp.inj($q$'NaN'$q$) like '%Biaya pengeluaran opname tidak valid%','E3 biaya NaN ditolak') where pg_temp.sec('E');
select pg_temp.ok(pg_temp.inj($q$'Infinity'$q$) like '%Biaya pengeluaran opname tidak valid%','E4 biaya Infinity ditolak') where pg_temp.sec('E');
select pg_temp.ok(pg_temp.inj('0')='OK' or pg_temp.inj('0') like '%Rekonsiliasi kuantitas%','E5 kontrol: biaya 0 TIDAK ditolak oleh pemeriksaan biaya (hanya rekonsiliasi stok palsu karena fungsi tiruan tidak mengeluarkan stok)') where pg_temp.sec('E');
select pg_temp.ok((select count(*) from public.stock_moves where item_id=pg_temp.iid('ie') and source='opname')=0 and pg_temp.sq(pg_temp.wa(),'ie')=5,'E6 penolakan membatalkan semuanya (stok ie tetap 5, tanpa mutasi)') where pg_temp.sec('E');

-- ═════════ F. pratinjau SO (opname_selisih_langsung) ═════════
create temp table fo(label text primary key,oid uuid);grant all on fo to public;
insert into public.opname_orders(id,no_opname,warehouse_id,penanggung_jawab,created_at) values('5b400000-0000-4000-8000-000000000001','OPO.SX.F1',pg_temp.wa(),'Penghitung fiktif',now()-interval '2 days'),('5b400000-0000-4000-8000-000000000002','OPO.SX.F2',pg_temp.wa(),'Penghitung fiktif',now()-interval '2 days');
insert into fo values('F1','5b400000-0000-4000-8000-000000000001'),('F2','5b400000-0000-4000-8000-000000000002');
select pg_temp.lock_((select oid from fo where label='F1'),'fz',2);select pg_temp.lock_((select oid from fo where label='F1'),'fp',4);select pg_temp.lock_((select oid from fo where label='F1'),'fs',4);
select pg_temp.lock_((select oid from fo where label='F2'),'mp',5);
create temp table pv(label text primary key,r jsonb);grant all on pv to public;
insert into pv select 'F1',pg_temp.prev((select oid from fo where label='F1'));
insert into pv select 'F2',pg_temp.prev((select oid from fo where label='F2'));
select pg_temp.ok((select r->'ringkasan'->>'posting_akan_ditolak' from pv where label='F1')='false' and (select r->'ringkasan'->'alasan_posting_ditolak' from pv where label='F1')='[]'::jsonb,'F1 pratinjau: kurang tanpa harga TIDAK lagi membuat posting_akan_ditolak / alasan penolakan') where pg_temp.sec('F');
select pg_temp.ok((select r->'ringkasan'->'peringatan_posting' from pv where label='F1')='["1 barang kurang tanpa harga modal: lolos dengan nilai Rp 0, isi HPP nanti"]'::jsonb,'F2 pratinjau: pemberitahuan tak-memblokir "1 barang kurang tanpa harga modal: lolos dengan nilai Rp 0, isi HPP nanti"') where pg_temp.sec('F');
select pg_temp.ok((select (r->'ringkasan'->>'jumlah_hpp_kosong_kurang')::int from pv where label='F1')=1 and (select (e->>'flag_hpp_kosong')::boolean and (e->>'nilai_hpp_estimasi')::numeric=0 from pv,jsonb_array_elements(r->'baris') e where label='F1' and e->>'kode'='SX-fz'),'F3 baris fz tetap bertanda flag_hpp_kosong, nilai 0; ringkasan menghitung 1') where pg_temp.sec('F');
select pg_temp.ok((select (e->>'flag_hpp_kosong')::boolean from pv,jsonb_array_elements(r->'baris') e where label='F1' and e->>'kode'='SX-fp')=false and (select (e->>'nilai_hpp_estimasi')::numeric from pv,jsonb_array_elements(r->'baris') e where label='F1' and e->>'kode'='SX-fp')=-100,'F4 baris berharga fp: tanpa bendera, nilai -100') where pg_temp.sec('F');
select pg_temp.ok((select r->'ringkasan'->'peringatan_posting' from pv where label='F2')='[]'::jsonb and (select r->'ringkasan'->>'posting_akan_ditolak' from pv where label='F2')='false','F5 SO tanpa baris kurang HPP 0: peringatan_posting kosong') where pg_temp.sec('F');
select pg_temp.ok(pg_temp.pt('F1p',pg_temp.wa(),'{"fz":2,"fp":4}',null,null,(select oid from fo where label='F1'))='OK' and pg_temp.n(pg_temp.rcpt('F1p'),'shortage_value')=100 and pg_temp.names(pg_temp.rcpt('F1p')->'shortage_unpriced')='Barang fz' and pg_temp.names(pg_temp.rcpt('F1p')->'surplus_unpriced')='Barang fs','F6 PARITAS: pratinjau tidak menolak -> posting nyata lolos; kerugian 100 (fp), fz tercatat tanpa harga') where pg_temp.sec('F');
select pg_temp.ok((select (r->'ringkasan'->>'jumlah_hpp_kosong_lebih')::int from pv where label='F1')=1 and (select jsonb_array_length(r->'ringkasan'->'peringatan_posting') from pv where label='F1')=1,'F8 selisih LEBIH tanpa harga (fs) dihitung terpisah (jumlah_hpp_kosong_lebih 1) dan tidak masuk pemberitahuan barang kurang') where pg_temp.sec('F');
select pg_temp.ok(not exists(select 1 from pv,jsonb_array_elements(r->'ringkasan'->'alasan_posting_ditolak') a where a #>> '{}' like '%Harga modal%') ,'F7 teks lama "Harga modal barang kurang belum ada (posting menolak)" tidak pernah muncul') where pg_temp.sec('F');

-- ═════════ G. selisih lebih tanpa harga: tidak berubah ═════════
select pg_temp.ok(pg_temp.pt('G',pg_temp.wa(),'{"gs":3}')='OK' and jsonb_array_length(pg_temp.rcpt('G')->'surplus_unpriced')=1 and pg_temp.rcpt('G')->'shortage_unpriced'='[]'::jsonb and pg_temp.n(pg_temp.rcpt('G'),'surplus_value')=0,'G1 lebih tanpa harga: surplus_unpriced seperti sebelumnya, shortage_unpriced kosong') where pg_temp.sec('G');
select pg_temp.ok(pg_temp.jn('G')=0 and pg_temp.sq(pg_temp.wa(),'gs')=3 and (pg_temp.layer(pg_temp.ref('G'),'gs')).unit_cost=0,'G2 lebih: lapisan masuk biaya 0, tanpa jurnal, stok 3') where pg_temp.sec('G');

-- ═════════ H. laporan harga / snapshot ═════════
select pg_temp.ok(pg_temp.snap('A','za')->>'sumber_nilai_modal'='Tanpa harga modal (HPP 0) - lolos sementara' and pg_temp.snap('A','za')->>'sumber_modal'='Tanpa harga modal (HPP 0) - lolos sementara','H1 laporan harga baris tanpa harga: sumber "Tanpa harga modal (HPP 0) - lolos sementara"') where pg_temp.sec('H');
select pg_temp.ok((pg_temp.snap('A','za')->>'nilai_selisih_modal')::numeric=0 and (pg_temp.snap('A','za')->>'hpp_selisih_keluar')::numeric=0 and (pg_temp.snap('A','za')->>'selisih')::numeric=-5,'H2 laporan harga: nilai selisih modal 0, selisih -5') where pg_temp.sec('H');
select pg_temp.ok(pg_temp.snap('B','bp1')->>'sumber_nilai_modal' like 'HPP FIFO keluar yang dijurnal%' and pg_temp.snap('B','bz1')->>'sumber_nilai_modal'='Tanpa harga modal (HPP 0) - lolos sementara' and pg_temp.snap('B','bs1')->>'sumber_nilai_modal'='HPP rata-rata stok masuk yang dijurnal','H3 campuran: tiap baris punya sumber sendiri; hanya bz1 bertanda tanpa harga') where pg_temp.sec('H');
select pg_temp.ok((select count(*) from public.opname_posting_receipts p cross join lateral jsonb_array_elements(p.source_snapshot->'price_report'->'rows') r where p.result_id in((pg_temp.rr('A')->>'result_id')::uuid,(pg_temp.rr('B')->>'result_id')::uuid,(pg_temp.rr('C')->>'result_id')::uuid) and r->>'sumber_nilai_modal' like 'Tanpa harga modal%')=2,'H4 hanya 2 baris (A.za, B.bz1) bertanda tanpa harga di semua laporan') where pg_temp.sec('H');
select pg_temp.as_(pg_temp.owner());
select pg_temp.ok(pg_temp.jq(format('select public.read_opname_price_report(%L)',pg_temp.rr('A')->>'result_id'))->'rows'->0->>'sumber_nilai_modal'='Tanpa harga modal (HPP 0) - lolos sementara','H5 read_opname_price_report (OWNER) menyajikan teks yang sama') where pg_temp.sec('H');

-- ═════════ I. jalur lain tidak berubah ═════════
create function pg_temp.adj(key text,c text,baru numeric) returns text language plpgsql as $$
begin perform pg_temp.as_(pg_temp.owner());
 begin perform public.post_inventory_adjustment_atomic(key,pg_temp.wa(),pg_temp.today(),'temuan','fiktif',jsonb_build_array(jsonb_build_object('item_id',pg_temp.iid(c),'qty_baru',baru)));raise exception 'TRY_OK';
 exception when others then return case when sqlerrm='TRY_OK' then 'OK' else sqlerrm end;end;end$$;
select pg_temp.ok(pg_temp.adj('i-adj-zero','ad0',2) like '%Harga modal barang%belum ada%simpan ulang penyesuaian%','I1 Penyesuaian Persediaan kurang HPP 0 TETAP ditolak (tidak diubah)') where pg_temp.sec('I');
select pg_temp.ok(pg_temp.pt('I2',pg_temp.wa(),'{"id1":0}')='OK' and pg_temp.bas('I2') ? 'refuse' and pg_temp.bas('I2')->'refuse'='null'::jsonb and pg_temp.n(pg_temp.bas('I2'),'hpp_total')=0,'I2 TEMUAN (fungsi TIDAK diubah): dasar beban karyawan atas SO tanpa harga modal tidak menolak, HPP total 0 (Finance perlu tahu: dilaporkan di PR)') where pg_temp.sec('I');
select pg_temp.ok(pg_temp.rr('B') is not null and pg_temp.n(pg_temp.bas('B'),'hpp_total')=200,'I3 SO campuran B: dasar beban karyawan HPP total 200 (hanya baris berharga)') where pg_temp.sec('I');
select pg_temp.ok(pg_temp.rr('C') is not null and coalesce(pg_temp.refuse('C'),'')<>'HPP_KOSONG','I4 SO berharga penuh (C) tidak ditolak HPP_KOSONG') where pg_temp.sec('I');

-- ═════════ J. pembaca banner ═════════
select pg_temp.ok(pg_temp.rd((pg_temp.rr('A')->>'order_id')::uuid,pg_temp.owner())->'kurang'=pg_temp.rcpt('A')->'shortage_unpriced' and pg_temp.rd((pg_temp.rr('A')->>'order_id')::uuid,pg_temp.owner())->>'gudang'='SX gudang A' and pg_temp.rd((pg_temp.rr('A')->>'order_id')::uuid,pg_temp.owner())->>'no_hasil'=pg_temp.ref('A'),'J1 OWNER membaca daftar kurang tanpa harga + gudang + no hasil') where pg_temp.sec('J');
select pg_temp.ok(pg_temp.rd((pg_temp.rr('G')->>'order_id')::uuid,pg_temp.owner())->'lebih'->0->>'name'='Barang gs' and pg_temp.rd((pg_temp.rr('G')->>'order_id')::uuid,pg_temp.owner())->'kurang'='[]'::jsonb,'J2 selisih lebih tanpa harga ikut terbaca; kurang kosong') where pg_temp.sec('J');
select pg_temp.ok(pg_temp.rd((pg_temp.rr('A')->>'order_id')::uuid,'5b100000-0000-4000-8000-000000000003')->>'gudang'='SX gudang A' and pg_temp.rd((pg_temp.rr('A')->>'order_id')::uuid,'5b100000-0000-4000-8000-000000000004')->>'gudang'='SX gudang A','J3 FINANCE dan STAFF cabang itu juga melihat banner (tanpa nilai uang)') where pg_temp.sec('J');
select pg_temp.ok(pg_temp.rd((pg_temp.rr('A')->>'order_id')::uuid,'5b100000-0000-4000-8000-000000000006')->>'err' like '%Akses hasil opname ditolak%','J4 FINANCE cabang lain ditolak 42501') where pg_temp.sec('J');
select pg_temp.ok(pg_temp.rd((pg_temp.rr('A')->>'order_id')::uuid,'5b100000-0000-4000-8000-000000000005')->>'err' is not null and pg_temp.rd((pg_temp.rr('A')->>'order_id')::uuid,'5b100000-0000-4000-8000-000000000005')->>'err' not like '%does not exist%','J5 Admin Online ditolak') where pg_temp.sec('J');
select pg_temp.ok(pg_temp.err(format($q$select set_config('request.jwt.claim.sub','',true),set_config('request.jwt.claims','',true),public.read_opname_tanpa_harga(%L)$q$,pg_temp.rr('A')->>'order_id')) like '%Akses hasil opname ditolak%','J6 tanpa sesi login ditolak') where pg_temp.sec('J');
create function pg_temp.rd_inactive(oid uuid) returns jsonb language plpgsql as $$begin
 begin update public.profiles set is_active=false where id='5b100000-0000-4000-8000-000000000003';perform pg_temp.as_('5b100000-0000-4000-8000-000000000003');
  return jsonb_build_object('res',public.read_opname_tanpa_harga(oid));
 exception when others then return jsonb_build_object('err',sqlerrm);end;end$$;
select pg_temp.ok(pg_temp.rd_inactive((pg_temp.rr('A')->>'order_id')::uuid)->>'err' like '%Akses hasil opname ditolak%' and (select is_active from public.profiles where id='5b100000-0000-4000-8000-000000000003'),'J9 FINANCE yang dinonaktifkan ditolak (dan profil kembali aktif karena sub-transaksi dibatalkan)') where pg_temp.sec('J');
select pg_temp.ok(pg_temp.rd(gen_random_uuid(),pg_temp.owner())->>'err' like '%Akses hasil opname ditolak%','J7 SO tidak ada ditolak') where pg_temp.sec('J');
select pg_temp.ok(pg_temp.rd(pg_temp.ord('J8',pg_temp.wa()),pg_temp.owner()) is null and to_regprocedure('public.read_opname_tanpa_harga(uuid)') is not null,'J8 SO yang belum diposting: null') where pg_temp.sec('J');

-- ═════════ K. pemasangan ═════════
select pg_temp.ok(case when to_regprocedure('public.read_opname_tanpa_harga(uuid)') is null then false else has_function_privilege('authenticated','public.read_opname_tanpa_harga(uuid)','EXECUTE') and not has_function_privilege('anon','public.read_opname_tanpa_harga(uuid)','EXECUTE') and not has_function_privilege('service_role','public.read_opname_tanpa_harga(uuid)','EXECUTE') end,'K1 ACL pembaca: hanya authenticated') where pg_temp.sec('K');
select pg_temp.ok(coalesce((select prosecdef and proconfig::text like '%search_path%' and prosrc like '%deny_admin_online%' from pg_proc where pronamespace='public'::regnamespace and proname='read_opname_tanpa_harga'),false),'K2 pembaca SECURITY DEFINER, search_path kosong, deny_admin_online') where pg_temp.sec('K');
select pg_temp.ok(has_function_privilege('authenticated','public.post_opname_atomic(uuid,date,jsonb)','EXECUTE') and not has_function_privilege('anon','public.post_opname_atomic(uuid,date,jsonb)','EXECUTE'),'K3 ACL post_opname_atomic tidak berubah') where pg_temp.sec('K');
select pg_temp.ok(position('Harga modal barang %' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))=0 and position('Biaya pengeluaran opname tidak valid' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))>0,'K4 teks penolakan HPP 0 hilang dari post_opname_atomic; penolakan biaya tidak sah tetap') where pg_temp.sec('K');

-- ═════════ Z. diferensial: skenario TANPA baris kurang HPP 0 harus identik pada rantai tanpa dan dengan kandidat ═════════
create function pg_temp.dig(label text) returns text language sql as $$
 select concat_ws('/',
  left(md5((pg_temp.rcpt(label)-'result_id'-'no_hasil'-'journal_ids'-'shortage_unpriced'-'surplus_unpriced')::text||pg_temp.names(pg_temp.rcpt(label)->'surplus_unpriced')),6),
  left(md5((select jsonb_agg(r-'item_id' order by r->>'code') from public.opname_posting_receipts p cross join lateral jsonb_array_elements(p.source_snapshot->'price_report'->'rows') r where p.result_id=(pg_temp.rr(label)->>'result_id')::uuid)::text),6),
  left(md5((pg_temp.sn(label)-'order'-'rows'-'price_report'-'shortage_unpriced'-'shortage_zero_cost_rule'-'surplus_unpriced'-'sejak_hitung')::text||coalesce((select string_agg(e->>'name'||':'||(e->>'gerak'),'|' order by e->>'name') from jsonb_array_elements(pg_temp.sn(label)->'sejak_hitung') e),'')),6),
  left(md5(coalesce((select string_agg(a.code||':'||l.debit||':'||l.credit,'|' order by a.code,l.debit,l.credit) from public.journal_lines l join public.coa_accounts a on a.id=l.account_id join public.journal_entries e on e.id=l.entry_id where e.source='opname' and e.source_ref=pg_temp.ref(label)),'')),6),
  left(md5(coalesce((select string_agg(i.code||':'||m.qty||':'||m.unit_cost,'|' order by i.code) from public.stock_moves m join public.items i on i.id=m.item_id where m.source='opname' and m.source_ref=pg_temp.ref(label)),'')),6),
  left(md5(coalesce((select string_agg(i.code||':'||s.qty,'|' order by i.code) from public.stock s join public.items i on i.id=s.item_id where s.warehouse_id=pg_temp.wa() and s.item_id in(select item_id from public.stock_moves where source='opname' and source_ref=pg_temp.ref(label))),'')),6))$$;
select pg_temp.mk(c,b) from (values('dq1',0),('dq2',0),('dq3',90),('dq4',0)) v(c,b);
select pg_temp.lay(pg_temp.wa(),'dq1',10,70,9);select pg_temp.lay(pg_temp.wa(),'dq1',5,90,8);select pg_temp.lay(pg_temp.wa(),'dq2',6,30);select pg_temp.lay(pg_temp.wa(),'dq3',4,0);select pg_temp.lay(pg_temp.wa(),'dq4',3,10);
select pg_temp.pt('Z1',pg_temp.wa(),'{"dq1":3,"dq2":9}');   -- kurang melewati dua lapisan + lebih
select pg_temp.pt('Z2',pg_temp.wa(),'{"dq3":1,"dq4":3}');   -- kurang dari lapisan 0 dengan harga master 90 (dinilai master) + sama
select pg_temp.ok(pg_temp.rr('Z1') is not null and pg_temp.rr('Z2') is not null,'Z0 skenario diferensial diposting');
select pg_temp.ok(true,'Z1 DIGEST '||pg_temp.dig('Z1')) where pg_temp.sec('Z');
select pg_temp.ok(true,'Z2 DIGEST '||pg_temp.dig('Z2')) where pg_temp.sec('Z');
select pg_temp.ok(true,'Z3 DIGEST '||pg_temp.dig('C')) where pg_temp.sec('Z');
select pg_temp.ok(true,'Z4 DIGEST '||pg_temp.dig('G')) where pg_temp.sec('Z');

do $fin$ begin if exists(select 1 from bp_res where not ok) then raise exception 'SUITE_FAILED %',(select count(*) from bp_res where not ok);end if;end $fin$;
rollback;
