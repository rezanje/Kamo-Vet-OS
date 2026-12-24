-- Koreksi harga faktur ditolak bila barang faktur sudah dikirim lewat Permintaan. Fiksi lokal, selalu di-rollback.
-- Hanya mode FIFO (metode biaya produksi). Keluaran: baris "P3|PASS|nama" atau "P3|FAIL|nama|detail".
begin;
insert into auth.users(id) values('f3000000-0000-4000-8000-000000000001'),('f3000000-0000-4000-8000-000000000002');
update profiles set role='OWNER' where id='f3000000-0000-4000-8000-000000000001';
update profiles set role='ADMIN' where id='f3000000-0000-4000-8000-000000000002';
insert into branches(id,code,name,type) values('f3100000-0000-4000-8000-000000000001','P3-FIC','P3 fiction','KLINIK');
insert into warehouses(id,branch_id,code,name,type) values
 ('f3200000-0000-4000-8000-00000000000a','f3100000-0000-4000-8000-000000000001','P3-A','P3 gudang faktur (DC)','VET'),
 ('f3200000-0000-4000-8000-00000000000b','f3100000-0000-4000-8000-000000000001','P3-B','P3 gudang tujuan (WH TKI)','VET'),
 ('f3200000-0000-4000-8000-00000000000c','f3100000-0000-4000-8000-000000000001','P3-C','P3 gudang lain','VET'),
 ('f3200000-0000-4000-8000-00000000000d','f3100000-0000-4000-8000-000000000001','P3-T','P3 transit','VET');
insert into suppliers(id,nama) values('f3300000-0000-4000-8000-000000000001','P3 supplier');
insert into items(id,code,name,unit,item_type) values
 ('f3400000-0000-4000-8000-000000000001','P3-K1','Kirim permintaan','pcs','Persediaan'),
 ('f3400000-0000-4000-8000-000000000002','P3-K2','Retur permintaan','pcs','Persediaan'),
 ('f3400000-0000-4000-8000-000000000003','P3-K3','Kirim dari gudang lain','pcs','Persediaan'),
 ('f3400000-0000-4000-8000-000000000004','P3-K4','Barang lain dikirim','pcs','Persediaan'),
 ('f3400000-0000-4000-8000-000000000005','P3-K5','Kirim sebelum faktur','pcs','Persediaan'),
 ('f3400000-0000-4000-8000-000000000006','P3-K6','Dog Choize replika (sak 25kg)','kg','Persediaan'),
 ('f3400000-0000-4000-8000-000000000007','P3-K7','Jual + kirim','pcs','Persediaan'),
 ('f3400000-0000-4000-8000-000000000008','P3-K8','Pendamping K4','pcs','Persediaan'),
 ('f3400000-0000-4000-8000-000000000009','P3-K9','Hanya terjual','pcs','Persediaan');
insert into item_units(item_id,unit,factor) values('f3400000-0000-4000-8000-000000000006','sak',25);
insert into coa_accounts(code,name,type,normal_balance) values('170001','Fiction stock','ASET','D'),('311001','Fiction AP','LIABILITAS','K'),('182004','Fiction VAT','ASET','D'),('600001','Fiction HPP','BEBAN','D') on conflict(code) do update set is_active=true,is_header=false;
update coa_accounts set is_active=true,is_header=false where code in('170001','160001','311003','110003','120002','311001','182004','600001');
update accounting_locks set closed_until=null;
update company_settings set mode_pkp=false,ppn_rate=11;
create table p3_ids(name text primary key,id uuid);
create table p3_res(seq serial,name text,pass boolean,detail text);
grant all on p3_ids,p3_res to authenticated;
grant usage on sequence p3_res_seq_seq to authenticated;
create function pg_temp.chk(n text,c boolean,d text default null) returns void language plpgsql as $$begin insert into p3_res(name,pass,detail) values(n,coalesce(c,false),d);end$$;
-- Jalankan perintah; lulus bila ditolak dengan pesan yang memuat fragmen. Efek perintah dibatalkan oleh pemanggil bila perlu.
create function pg_temp.refuse(n text,command text,fragment text) returns void language plpgsql as $$begin
 begin execute command;
 exception when others then
  insert into p3_res(name,pass,detail) values(n,position(fragment in sqlerrm)>0,case when position(fragment in sqlerrm)>0 then null else 'pesan lain: '||sqlerrm end);return;
 end;
 insert into p3_res(name,pass,detail) values(n,false,'TIDAK ditolak');
end$$;
create function pg_temp.as_user(u text) returns void language sql as $$select set_config('request.jwt.claim.sub',u,true)$$;
create function pg_temp.dinv(key text,item uuid,qty numeric,price numeric,sat text) returns uuid language plpgsql as $$declare inv jsonb;begin
 inv:=create_direct_purchase_invoice(key,jsonb_build_object('supplier_id','f3300000-0000-4000-8000-000000000001','warehouse_id','f3200000-0000-4000-8000-00000000000a','tanggal',current_date,'jatuh_tempo',current_date+30,'no_faktur_pemasok','SUP-P3','surat_jalan',null,'keterangan','P3','lampiran','[]'::jsonb,
  'items',jsonb_build_array(jsonb_build_object('item_id',item,'qty',qty,'harga',price,'satuan',sat,'exp_date',null))));
 insert into p3_ids select key,id from purchase_invoice_items where invoice_id=(inv->>'invoice_id')::uuid;
 return (select id from p3_ids where name=key);
end$$;
-- Sidik jari semua yang tidak boleh berubah saat koreksi ditolak.
create function pg_temp.digest() returns text language sql security definer as $$
 select md5(coalesce((select string_agg(warehouse_id::text||item_id::text||qty::text,',' order by warehouse_id,item_id) from stock),'')
  ||coalesce((select string_agg(id::text||qty_left::text||unit_cost::text,',' order by id) from stock_layers),'')
  ||(select count(*) from stock_moves)::text||(select count(*) from journal_entries)::text||(select count(*) from journal_lines)::text
  ||(select count(*) from purchase_invoice_corrections)::text||(select count(*) from purchase_invoice_correction_layers)::text
  ||coalesce((select string_agg(id::text||total::text||revision::text,',' order by id) from purchase_invoices),'')
  ||coalesce((select string_agg(id::text||qty::text||harga::text,',' order by id) from purchase_invoice_items),''))
$$;
grant execute on all functions in schema pg_temp to authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','f3000000-0000-4000-8000-000000000001',true);
set local role authenticated;
select pg_temp.chk('metode biaya FIFO',(select method from inventory_costing_settings where id)='fifo');

-- Faktur dibuat sebagai OWNER (lalu sebagian stok dipindahkan sebagai superuser, seperti proses Permintaan).
do $$begin
 perform pg_temp.dinv('p3-k1','f3400000-0000-4000-8000-000000000001',10,100,'pcs');
 perform pg_temp.dinv('p3-k2','f3400000-0000-4000-8000-000000000002',10,100,'pcs');
 perform pg_temp.dinv('p3-k3','f3400000-0000-4000-8000-000000000003',10,100,'pcs');
 perform pg_temp.dinv('p3-k4','f3400000-0000-4000-8000-000000000004',10,100,'pcs');
 perform pg_temp.dinv('p3-k6','f3400000-0000-4000-8000-000000000006',2,449500,'sak');
 perform pg_temp.dinv('p3-k7','f3400000-0000-4000-8000-000000000007',10,100,'pcs');
 perform pg_temp.dinv('p3-k9','f3400000-0000-4000-8000-000000000009',10,100,'pcs');
end$$;
reset role;
-- K5: stok lama 30 @50 sudah ada, 20 dikirim lewat Permintaan SEBELUM faktur (dimundurkan 1 hari), lalu faktur 10 @100.
select stock_in_fifo('f3200000-0000-4000-8000-00000000000a','f3400000-0000-4000-8000-000000000005',50,50,'purchase','P3.OLD',current_date,current_date+30);
select stock_transfer_fifo_exact('f3200000-0000-4000-8000-00000000000a','f3200000-0000-4000-8000-00000000000d','f3400000-0000-4000-8000-000000000005',20,'kirim-permintaan','P3.PRM.OLD',current_date);
update stock_moves set created_at=created_at-interval '1 day' where item_id='f3400000-0000-4000-8000-000000000005';
select set_config('request.jwt.claim.sub','f3000000-0000-4000-8000-000000000001',true);
set local role authenticated;
do $$begin perform pg_temp.dinv('p3-k5','f3400000-0000-4000-8000-000000000005',10,100,'pcs');end$$;
reset role;
-- K3 dan K4: stok di gudang lain / barang lain yang dikirim SESUDAH faktur.
select stock_in_fifo('f3200000-0000-4000-8000-00000000000c','f3400000-0000-4000-8000-000000000003',20,100,'purchase','P3.C',current_date,current_date+30);
select stock_in_fifo('f3200000-0000-4000-8000-00000000000a','f3400000-0000-4000-8000-000000000008',20,100,'purchase','P3.K8',current_date,current_date+30);
-- Pengeluaran:
select stock_out_fifo('f3200000-0000-4000-8000-00000000000a','f3400000-0000-4000-8000-000000000009',4,'sale','P3.SALE9',current_date);        -- K9 hanya terjual
select stock_transfer_fifo_exact('f3200000-0000-4000-8000-00000000000a','f3200000-0000-4000-8000-00000000000d','f3400000-0000-4000-8000-000000000001',6,'kirim-permintaan','P3.PRM1',current_date);   -- K1 dikirim
select stock_transfer_fifo_exact('f3200000-0000-4000-8000-00000000000d','f3200000-0000-4000-8000-00000000000b','f3400000-0000-4000-8000-000000000001',6,'terima-permintaan','P3.PRM1',current_date);
select stock_transfer_fifo_exact('f3200000-0000-4000-8000-00000000000a','f3200000-0000-4000-8000-00000000000b','f3400000-0000-4000-8000-000000000002',3,'retur-permintaan','P3.RET2',current_date);       -- K2 retur permintaan
select stock_out_fifo('f3200000-0000-4000-8000-00000000000a','f3400000-0000-4000-8000-000000000003',4,'sale','P3.SALE3',current_date);          -- K3 terjual 4 (faktur sendiri)
select stock_transfer_fifo_exact('f3200000-0000-4000-8000-00000000000c','f3200000-0000-4000-8000-00000000000d','f3400000-0000-4000-8000-000000000003',5,'kirim-permintaan','P3.PRM3',current_date); -- dari gudang LAIN
select stock_out_fifo('f3200000-0000-4000-8000-00000000000a','f3400000-0000-4000-8000-000000000004',4,'sale','P3.SALE4',current_date);          -- K4 terjual 4
select stock_transfer_fifo_exact('f3200000-0000-4000-8000-00000000000a','f3200000-0000-4000-8000-00000000000d','f3400000-0000-4000-8000-000000000008',5,'kirim-permintaan','P3.PRM8',current_date); -- BARANG lain dari gudang faktur
select stock_out_fifo('f3200000-0000-4000-8000-00000000000a','f3400000-0000-4000-8000-000000000005',35,'sale','P3.SALE5',current_date);         -- K5: 30 stok lama + 5 unit faktur
-- K6 (replika Dog Choize): seluruh 50 kg dikirim DC -> Transit -> WH tujuan.
select stock_transfer_fifo_exact('f3200000-0000-4000-8000-00000000000a','f3200000-0000-4000-8000-00000000000d','f3400000-0000-4000-8000-000000000006',50,'kirim-permintaan','P3.PRM6',current_date);
select stock_transfer_fifo_exact('f3200000-0000-4000-8000-00000000000d','f3200000-0000-4000-8000-00000000000b','f3400000-0000-4000-8000-000000000006',50,'terima-permintaan','P3.PRM6',current_date);
-- K7: 3 terjual + 2 dikirim (kirim dicatat sejam SESUDAH faktur).
select stock_out_fifo('f3200000-0000-4000-8000-00000000000a','f3400000-0000-4000-8000-000000000007',3,'sale','P3.SALE7',current_date);
select stock_transfer_fifo_exact('f3200000-0000-4000-8000-00000000000a','f3200000-0000-4000-8000-00000000000d','f3400000-0000-4000-8000-000000000007',2,'kirim-permintaan','P3.PRM7',current_date);
update stock_moves set created_at=created_at+interval '1 hour' where item_id='f3400000-0000-4000-8000-000000000007' and source='kirim-permintaan';
select set_config('request.jwt.claim.sub','f3000000-0000-4000-8000-000000000001',true);
set local role authenticated;

-- ===== Kasus Dog Choize: koreksi turun 449.500 -> 361.500 per sak setelah semua kirim lewat Permintaan =====
do $$declare l uuid:=(select id from p3_ids where name='p3-k6');d0 text:=pg_temp.digest();begin
 perform pg_temp.chk('K6 layer tujuan 50 kg @17.980 sebelum koreksi',(select qty_left=50 and unit_cost=17980 from stock_layers where warehouse_id='f3200000-0000-4000-8000-00000000000b' and item_id='f3400000-0000-4000-8000-000000000006'));
 perform pg_temp.refuse('K6 pratinjau ditolak (kirim-permintaan)',format('select preview_purchase_invoice_line_correction(%L,2,361500,current_date)',l),'dikirim atau dipindah gudang');
 perform pg_temp.refuse('K6 simpan ditolak (kirim-permintaan)',format('select correct_purchase_invoice_line(''p3-k6-key-1'',%L,0,2,361500,current_date,''Harga turun'',''{}'')',l),'dikirim atau dipindah gudang');
 perform pg_temp.chk('K6 tidak ada jejak: stok/lapisan/jurnal/koreksi/faktur identik',pg_temp.digest()=d0);
 perform pg_temp.chk('K6 lapisan tujuan tetap 50 @17.980 dan tidak ada jurnal koreksi',(select qty_left=50 and unit_cost=17980 from stock_layers where warehouse_id='f3200000-0000-4000-8000-00000000000b' and item_id='f3400000-0000-4000-8000-000000000006')
  and not exists(select 1 from journal_entries where source='purchase-inv-correction'));
end$$;
-- ===== Sumber lain tiap-tiap ditolak =====
do $$begin
 perform pg_temp.refuse('K1 kirim-permintaan + terima-permintaan ditolak',format('select preview_purchase_invoice_line_correction(%L,10,120,current_date)',(select id from p3_ids where name='p3-k1')),'dikirim atau dipindah gudang');
 perform pg_temp.refuse('K2 retur-permintaan ditolak',format('select preview_purchase_invoice_line_correction(%L,10,120,current_date)',(select id from p3_ids where name='p3-k2')),'dikirim atau dipindah gudang');
 perform pg_temp.refuse('K7 jual + kirim (kirim sejam setelah faktur) ditolak',format('select preview_purchase_invoice_line_correction(%L,10,120,current_date)',(select id from p3_ids where name='p3-k7')),'dikirim atau dipindah gudang');
end$$;
-- ===== Kontrol: koreksi yang memang aman tetap jalan (galat dicatat sebagai FAIL, bukan menghentikan suite) =====
create function pg_temp.sold_of(n text,line uuid,qty numeric,price numeric,want_sold numeric,want_hpp numeric) returns void language plpgsql as $$declare pv jsonb;begin
 begin pv:=preview_purchase_invoice_line_correction(line,qty,price,current_date);
 exception when others then insert into p3_res(name,pass,detail) values(n,false,'ditolak: '||sqlerrm);return;end;
 insert into p3_res(name,pass,detail) values(n,(pv->>'sold_qty')::numeric=want_sold and (want_hpp is null or (pv->>'hpp_delta')::numeric=want_hpp),pv::text);
end$$;
grant execute on function pg_temp.sold_of(text,uuid,numeric,numeric,numeric,numeric) to authenticated;
do $$begin
 perform pg_temp.sold_of('K9 hanya terjual: pratinjau jalan (sold 4, hpp 80)',(select id from p3_ids where name='p3-k9'),10,120,4,80);
 perform pg_temp.sold_of('K3 kirim dari gudang LAIN tidak memblokir',(select id from p3_ids where name='p3-k3'),10,120,4,null);
 perform pg_temp.sold_of('K4 kirim BARANG lain dari gudang faktur tidak memblokir',(select id from p3_ids where name='p3-k4'),10,120,4,null);
 perform pg_temp.sold_of('K5 kirim SEBELUM faktur dibukukan tidak memblokir',(select id from p3_ids where name='p3-k5'),10,120,5,null);
end$$;
-- ===== Pemakai biasa tetap ditolak oleh aturan OWNER (penjaga lama utuh) =====
do $$begin
 perform pg_temp.as_user('f3000000-0000-4000-8000-000000000002');
 perform pg_temp.refuse('ADMIN tetap ditolak',format('select preview_purchase_invoice_line_correction(%L,10,120,current_date)',(select id from p3_ids where name='p3-k9')),'hanya oleh OWNER');
 perform pg_temp.as_user('f3000000-0000-4000-8000-000000000001');
end$$;
-- ===== Definisi fungsi: ACL tidak berubah, penjaga terpasang =====
reset role;
select pg_temp.chk('ACL fungsi inti hanya postgres',(select proacl::text from pg_proc where oid='public.purchase_invoice_line_correction_run(uuid,numeric,numeric,date,text,text,jsonb,boolean,boolean)'::regprocedure)='{postgres=X/postgres}');
select pg_temp.chk('definisi memuat kirim-permintaan + retur-permintaan',position('''kirim-permintaan'',''retur-permintaan'',''terima-permintaan''' in pg_get_functiondef('public.purchase_invoice_line_correction_run(uuid,numeric,numeric,date,text,text,jsonb,boolean,boolean)'::regprocedure))>0);
select 'P3|'||case when pass then 'PASS' else 'FAIL' end||'|'||name||coalesce('|'||detail,'') from p3_res order by seq;
rollback;
