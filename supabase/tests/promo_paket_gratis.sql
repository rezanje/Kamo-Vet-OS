-- Promo gratis (100%) pada paket (migrasi 20261221000000_promo_paket_gratis.sql): fictional fixtures in disposable PostgreSQL only; everything rolls back.
-- Kasus nyata 29 Nov 2026 (Hpy Pets Clinic Pejuang): paket "Promo Vaccine Rabies 10ds DF" Rp105.000 = Vaccine Rp104.305 + Syringe Rp695, promo GO PELAJAR 100%.
-- Dibuktikan: paket gratis (seluruh isi ditanggung promo gratis aktif di master) lolos lantai harga + batas diskon untuk Owner DAN peran tanpa izin diskon manual;
-- stok dan HPP semua isi tetap keluar, jurnal diskon/pendapatan/HPP benar; SEMUA kasus lain tetap ditolak persis seperti dulu (tanpa bukti promo gratis di master,
-- promo parsial, paket berisi jasa, promo kedaluwarsa/nonaktif/cabang lain/syarat-hasil/belum mulai, HPP kosong, rekaan klien).
begin;
create function pg_temp.ok(value boolean, label text) returns void language plpgsql as $$begin
 if value is distinct from true then raise exception 'Assertion failed: %',label;end if;raise notice 'PG_PASS %',label;end$$;
create function pg_temp.accept(stmt text, label text) returns void language plpgsql as $$
declare msg text;begin
 begin execute stmt;exception when others then msg:=sqlerrm;end;
 if msg is not null then raise exception 'Expected acceptance (%): %',label,msg;end if;raise notice 'PG_PASS %',label;end$$;
create function pg_temp.reject(stmt text, expected text, label text) returns void language plpgsql as $$
declare failed boolean:=false;msg text;begin
 begin execute stmt;exception when others then failed:=true;msg:=sqlerrm;end;
 if not failed then raise exception 'Expected rejection: %',label;end if;
 if position(expected in msg)=0 then raise exception 'Unexpected rejection for %: %',label,msg;end if;
 raise notice 'PG_PASS %',label;
end$$;
create function pg_temp.as_(uid text) returns void language plpgsql as $$begin
 perform set_config('request.jwt.claim.sub',uid,true);perform set_config('request.jwt.claims','{"role":"authenticated"}',true);end$$;

-- ── fixtures ──
insert into auth.users(id,raw_user_meta_data) values
 ('fb100000-0000-4000-8000-000000000001','{"full_name":"PG owner"}'),('fb100000-0000-4000-8000-000000000002','{"full_name":"PG staff"}');
update profiles set role='OWNER',is_active=true where id='fb100000-0000-4000-8000-000000000001';
update profiles set role='STAFF',is_active=true where id='fb100000-0000-4000-8000-000000000002';
insert into branches(id,code,name,type) values ('fb200000-0000-4000-8000-000000000001','PGK','PG klinik','KLINIK'),('fb200000-0000-4000-8000-000000000002','PGK2','PG klinik dua','KLINIK');
insert into user_branches(user_id,branch_id)
 select u::uuid,'fb200000-0000-4000-8000-000000000001'::uuid from (values ('fb100000-0000-4000-8000-000000000001'),('fb100000-0000-4000-8000-000000000002')) a(u);
insert into warehouses(id,branch_id,code,name,type) values ('fb300000-0000-4000-8000-000000000001','fb200000-0000-4000-8000-000000000001','PGVET','PG vet','VET');
insert into cashier_shifts(id,branch_id,opened_by,shift_type,status) values
 ('fb600000-0000-4000-8000-000000000001','fb200000-0000-4000-8000-000000000001','fb100000-0000-4000-8000-000000000001','klinik','open'),
 ('fb600000-0000-4000-8000-000000000002','fb200000-0000-4000-8000-000000000001','fb100000-0000-4000-8000-000000000002','klinik','open');
-- 01 vaksin, 02 syringe, 03 anthel, 04 obat dua (promo 50%), 05 paket vaksin+syringe, 06 jasa, 07 paket vaksin+jasa, 08 paket obat dua+syringe,
-- 09 promo kedaluwarsa, 10 promo cabang lain, 11 promo syarat-hasil, 12 promo nonaktif, 13 promo belum mulai, 14 obat tanpa stok-lapis (HPP kosong)
insert into items(id,code,name,unit,item_type,buy_price,sell_price) values
 ('fb400000-0000-4000-8000-000000000001','PGVAK','Vaccine Rabies 10Ds DF','pcs','Persediaan',0,150000),
 ('fb400000-0000-4000-8000-000000000002','PGSYR','Syringe Onemed 3 ML','pcs','Persediaan',0,1000),
 ('fb400000-0000-4000-8000-000000000003','PGANT','Anthel Cat','pcs','Persediaan',0,18000),
 ('fb400000-0000-4000-8000-000000000004','PGDR2','Obat dua','pcs','Persediaan',0,10000),
 ('fb400000-0000-4000-8000-000000000005','PGPKG','Promo Vaccine Rabies 10ds DF','paket','Grup',0,105000),
 ('fb400000-0000-4000-8000-000000000006','PGJAS','Jasa suntik','jasa','Jasa',0,50000),
 ('fb400000-0000-4000-8000-000000000007','PGPKJ','Paket vaksin + jasa','paket','Grup',0,155000),
 ('fb400000-0000-4000-8000-000000000008','PGPK2','Paket obat dua + syringe','paket','Grup',0,11000),
 ('fb400000-0000-4000-8000-000000000009','PGEXP','Obat promo kedaluwarsa','pcs','Persediaan',0,10000),
 ('fb400000-0000-4000-8000-000000000010','PGOTH','Obat promo cabang lain','pcs','Persediaan',0,10000),
 ('fb400000-0000-4000-8000-000000000011','PGSH','Obat promo syarat-hasil','pcs','Persediaan',0,10000),
 ('fb400000-0000-4000-8000-000000000012','PGOFF','Obat promo nonaktif','pcs','Persediaan',0,10000),
 ('fb400000-0000-4000-8000-000000000013','PGFUT','Obat promo belum mulai','pcs','Persediaan',0,10000);
insert into item_group_components(group_item_id,component_item_id,qty,unit,factor) values
 ('fb400000-0000-4000-8000-000000000005','fb400000-0000-4000-8000-000000000001',1,'pcs',1),('fb400000-0000-4000-8000-000000000005','fb400000-0000-4000-8000-000000000002',1,'pcs',1),
 ('fb400000-0000-4000-8000-000000000007','fb400000-0000-4000-8000-000000000001',1,'pcs',1),('fb400000-0000-4000-8000-000000000007','fb400000-0000-4000-8000-000000000006',1,'jasa',1),
 ('fb400000-0000-4000-8000-000000000008','fb400000-0000-4000-8000-000000000004',1,'pcs',1),('fb400000-0000-4000-8000-000000000008','fb400000-0000-4000-8000-000000000002',1,'pcs',1);
insert into stock(warehouse_id,item_id,qty)
 select 'fb300000-0000-4000-8000-000000000001'::uuid,('fb400000-0000-4000-8000-0000000000'||lpad(n::text,2,'0'))::uuid,1000 from generate_series(1,4) n
 union all select 'fb300000-0000-4000-8000-000000000001'::uuid,('fb400000-0000-4000-8000-0000000000'||lpad(n::text,2,'0'))::uuid,1000 from generate_series(9,13) n;
insert into stock_layers(warehouse_id,item_id,tanggal,qty_in,qty_left,unit_cost,source) values
 ('fb300000-0000-4000-8000-000000000001','fb400000-0000-4000-8000-000000000001',current_date,1000,1000,80000,'purchase'),
 ('fb300000-0000-4000-8000-000000000001','fb400000-0000-4000-8000-000000000002',current_date,1000,1000,400,'purchase'),
 ('fb300000-0000-4000-8000-000000000001','fb400000-0000-4000-8000-000000000003',current_date,1000,1000,11000,'purchase'),
 ('fb300000-0000-4000-8000-000000000001','fb400000-0000-4000-8000-000000000004',current_date,1000,1000,5000,'purchase'),
 ('fb300000-0000-4000-8000-000000000001','fb400000-0000-4000-8000-000000000009',current_date,1000,1000,1000,'purchase'),
 ('fb300000-0000-4000-8000-000000000001','fb400000-0000-4000-8000-000000000010',current_date,1000,1000,1000,'purchase'),
 ('fb300000-0000-4000-8000-000000000001','fb400000-0000-4000-8000-000000000011',current_date,1000,1000,1000,'purchase'),
 ('fb300000-0000-4000-8000-000000000001','fb400000-0000-4000-8000-000000000012',current_date,1000,1000,1000,'purchase'),
 ('fb300000-0000-4000-8000-000000000001','fb400000-0000-4000-8000-000000000013',current_date,1000,1000,1000,'purchase');
insert into customers(id,name,phone) values('fb550000-0000-4000-8000-000000000001','PG customer','080000000909');
insert into pets(id,customer_id,name) values('fb560000-0000-4000-8000-000000000001','fb550000-0000-4000-8000-000000000001','PG pet');
insert into visits(id,branch_id,customer_id,pet_id)
 select ('fb570000-0000-4000-8000-0000000000'||lpad(n::text,2,'0'))::uuid,'fb200000-0000-4000-8000-000000000001','fb550000-0000-4000-8000-000000000001','fb560000-0000-4000-8000-000000000001' from generate_series(1,90) n;
insert into medical_records(id,visit_id)
 select ('fb580000-0000-4000-8000-0000000000'||lpad(n::text,2,'0'))::uuid,('fb570000-0000-4000-8000-0000000000'||lpad(n::text,2,'0'))::uuid from generate_series(1,90) n;
insert into coa_accounts(code,name,type,normal_balance,is_header) values
 ('110003','Kas','ASET','D',false),('1111','Test cash','ASET','D',false),('150001','Piutang','ASET','D',false),
 ('510001','Sales','PENDAPATAN','K',false),('520002','Discount','PENDAPATAN','D',false),
 ('510002','Pendapatan klinik','PENDAPATAN','K',false),('312005','VAT','LIABILITAS','K',false),
 ('600001','COGS','BEBAN','D',false),('170001','Inventory','ASET','D',false)
 on conflict(code) do update set is_active=true,is_header=false;
update accounting_locks set closed_until=null;
update company_settings set mode_pkp=false;
update clinic_billing_settings set min_dp_percent=0;
-- promo: 01 GRATIS (100%, vaksin + paket + anthel, cabang klinik, hari ini), 02 parsial 50% (obat dua), 03 100% kedaluwarsa, 04 100% cabang lain,
-- 05 100% syarat-hasil, 06 100% nonaktif, 07 100% belum mulai, 08 nominal besar (obat dua)
set constraints all immediate;
alter table promos disable trigger all;
-- promo syarat-hasil sungguhan butuh definisi lengkap; uji ini hanya perlu tanda mode-nya (constraint dicabut hanya di transaksi uji yang dibatalkan)
alter table promos drop constraint promos_discount_mode_valid;
insert into promos(id,name,promo_type,rule,is_active,auto_apply,discount_type,discount_value,valid_from,valid_until,branch_ids) values
 ('fb700000-0000-4000-8000-000000000001','GO PELAJAR','diskon_produk','{"suggest":"FREE RABIES"}',true,true,'percent',100,current_date,current_date,array['fb200000-0000-4000-8000-000000000001']::uuid[]),
 ('fb700000-0000-4000-8000-000000000002','Parsial 50','diskon_produk','{}',true,true,'percent',50,null,null,null),
 ('fb700000-0000-4000-8000-000000000003','Kedaluwarsa 100','diskon_produk','{}',true,true,'percent',100,null,current_date-1,null),
 ('fb700000-0000-4000-8000-000000000004','Cabang lain 100','diskon_produk','{}',true,true,'percent',100,null,null,array['fb200000-0000-4000-8000-000000000002']::uuid[]),
 ('fb700000-0000-4000-8000-000000000005','Syarat-hasil 100','diskon_produk','{"discount_mode":"syarat_hasil"}',true,true,'percent',100,null,null,null),
 ('fb700000-0000-4000-8000-000000000006','Nonaktif 100','diskon_produk','{}',false,true,'percent',100,null,null,null),
 ('fb700000-0000-4000-8000-000000000007','Belum mulai 100','diskon_produk','{}',true,true,'percent',100,current_date+1,null,null),
 ('fb700000-0000-4000-8000-000000000008','Nominal besar','diskon_produk','{}',true,true,'nominal',100000000,null,null,null);
alter table promos enable trigger all;
alter table promo_items disable trigger all;
insert into promo_items(promo_id,item_id) values
 ('fb700000-0000-4000-8000-000000000001','fb400000-0000-4000-8000-000000000001'),('fb700000-0000-4000-8000-000000000001','fb400000-0000-4000-8000-000000000005'),
 ('fb700000-0000-4000-8000-000000000001','fb400000-0000-4000-8000-000000000003'),
 ('fb700000-0000-4000-8000-000000000002','fb400000-0000-4000-8000-000000000004'),
 ('fb700000-0000-4000-8000-000000000003','fb400000-0000-4000-8000-000000000009'),('fb700000-0000-4000-8000-000000000004','fb400000-0000-4000-8000-000000000010'),
 ('fb700000-0000-4000-8000-000000000005','fb400000-0000-4000-8000-000000000011'),('fb700000-0000-4000-8000-000000000006','fb400000-0000-4000-8000-000000000012'),
 ('fb700000-0000-4000-8000-000000000007','fb400000-0000-4000-8000-000000000013'),('fb700000-0000-4000-8000-000000000008','fb400000-0000-4000-8000-000000000004');
alter table promo_items enable trigger all;

create function pg_temp.visit(n int) returns uuid language sql as $$ select ('fb570000-0000-4000-8000-0000000000'||lpad(n::text,2,'0'))::uuid $$;
create function pg_temp.inv(uid int, subtotal numeric, discount numeric) returns jsonb language sql as $$
 select jsonb_build_object('tanggal',current_date::text,'subtotal',subtotal,'discount',discount,'tax',0,
  'total',subtotal-discount,'dp_amount',0,'dp_date',null,'paid_status','Belum Lunas','metode_bayar','Tunai',
  'shift_id','fb600000-0000-4000-8000-00000000000'||uid,'voucher_code',null,'salesperson_id',null)$$;
create function pg_temp.line(item int, qty numeric, price numeric, kind text default 'obat', promo numeric default null, pkg int default null, pct numeric default 0) returns jsonb language sql as $$
 select jsonb_build_object('description','L'||item,'qty',qty,'price',price,'kind',kind,'item_id',('fb400000-0000-4000-8000-0000000000'||lpad(item::text,2,'0')),
   'unit',case when kind='jasa' then 'jasa' else 'pcs' end,'discount_percent',pct)
  || case when promo is not null then jsonb_build_object('promo_discount',promo) else '{}'::jsonb end
  || case when pkg is not null then jsonb_build_object('package_item_id',('fb400000-0000-4000-8000-0000000000'||lpad(pkg::text,2,'0')),'package_qty',1) else '{}'::jsonb end$$;
create function pg_temp.post(uid int, v int, key text, subtotal numeric, discount numeric, lines jsonb) returns uuid language plpgsql as $$
begin perform pg_temp.as_('fb100000-0000-4000-8000-00000000000'||uid);
 return clinic_post_invoice(pg_temp.visit(v),key,pg_temp.inv(uid,subtotal,discount),lines);end$$;
create function pg_temp.post_sql(uid int, v int, key text, subtotal numeric, discount numeric, lines jsonb) returns text language sql as $$
 select format('select pg_temp.post(%s,%s,%L,%s,%s,%L::jsonb)',uid,v,key,subtotal,discount,lines::text)$$;
create function pg_temp.pkg_real() returns jsonb language sql as $$ -- paket vaksin+syringe, nilai tepat seperti di layar Andri
 select jsonb_build_array(pg_temp.line(1,1,104305,'obat',104305,5),pg_temp.line(2,1,695,'obat',695,5))$$;
create function pg_temp.pkg_real_old() returns jsonb language sql as $$ -- perilaku lama: promo hanya di vaksin
 select jsonb_build_array(pg_temp.line(1,1,104305,'obat',104305,5),pg_temp.line(2,1,695,'obat',0,5))$$;

-- ===== A. Kasus nyata (Owner): paket Rp105.000 gratis penuh
set local role authenticated;
select pg_temp.as_('fb100000-0000-4000-8000-000000000001');
select pg_temp.ok(pg_temp.post(1,1,'pg-real-owner',105000,105000,pg_temp.pkg_real()) is not null,'A1 OWNER: paket Rabies 105.000 gratis penuh (vaksin 104.305 + syringe 695) disimpan');
select pg_temp.ok((select subtotal=105000 and discount=105000 and total=0 from invoices where request_key='pg-real-owner'),'A2 invoice: subtotal 105.000, diskon 105.000, total 0');
select pg_temp.ok((select count(*)=2 and sum(promo_discount)=105000 and bool_and(package_item_id='fb400000-0000-4000-8000-000000000005') from invoice_items ii join invoices i on i.id=ii.invoice_id where i.request_key='pg-real-owner'),'A3 dua baris isi paket membawa promo baris penuh');
select pg_temp.ok((select count(*)=2 from stock_moves sm join invoices i on i.invoice_no=sm.source_ref where i.request_key='pg-real-owner' and sm.source='klinik'),'A4 stok KELUAR untuk kedua isi (vaksin dan syringe)');
select pg_temp.ok((select sum(hpp)=80400 from invoice_items ii join invoices i on i.id=ii.invoice_id where i.request_key='pg-real-owner'),'A5 HPP tercatat untuk kedua isi (80.000 + 400)');
select pg_temp.ok((select sum(jl.debit) filter (where ca.code='600001')=80400 and sum(jl.credit) filter (where ca.code='170001')=80400 and sum(jl.debit)=sum(jl.credit)
   from journal_lines jl join journal_entries je on je.id=jl.entry_id join coa_accounts ca on ca.id=jl.account_id join invoices i on i.invoice_no=je.source_ref
   where i.request_key='pg-real-owner' and je.source='klinik-hpp'),'A6 jurnal HPP: Dr 600001 / Cr 170001 sebesar 80.400');
select pg_temp.ok((select sum(jl.debit) filter (where ca.code='520002')=105000 and sum(jl.credit) filter (where ca.code='510002')=105000
   and sum(jl.debit)=sum(jl.credit) and count(*) filter (where ca.code in ('110003','1111','150001'))=0
   from journal_lines jl join journal_entries je on je.id=jl.entry_id join coa_accounts ca on ca.id=jl.account_id join invoices i on i.invoice_no=je.source_ref
   where i.request_key='pg-real-owner' and je.source='klinik'),'A7 jurnal pendapatan: Dr 520002 (beban promo) 105.000 / Cr 510002 105.000, seimbang, tanpa kas/piutang');
-- ===== B. Peran tanpa izin diskon manual (STAFF): batas diskon yang bisa dibenarkan memahami paket gratis
select pg_temp.as_('fb100000-0000-4000-8000-000000000002');
select pg_temp.ok(not manual_discount_allowed(),'B0 STAFF tidak punya izin diskon manual');
select pg_temp.ok(pg_temp.post(2,2,'pg-real-staff',105000,105000,pg_temp.pkg_real()) is not null,'B1 STAFF: paket Rabies gratis penuh disimpan (promo master membenarkan seluruh isi paket)');
select pg_temp.reject(pg_temp.post_sql(2,3,'pg-staff-old-discount',11000,11000,jsonb_build_array(pg_temp.line(4,1,10000,'obat',10000,8),pg_temp.line(2,1,1000,'obat',1000,8))),
 'Diskon melebihi yang bisa dibenarkan','B2 STAFF: paket TANPA promo gratis di master (obat dua hanya 50%) tidak boleh diberi diskon penuh');
select pg_temp.reject(pg_temp.post_sql(2,3,'pg-staff-jasa',155000,155000,jsonb_build_array(pg_temp.line(1,1,104305,'obat',104305,7),pg_temp.line(6,1,50695,'jasa',50695,7))),
 'Diskon melebihi yang bisa dibenarkan','B3 STAFF: paket berisi JASA tidak ikut aturan paket gratis (diskon penuh ditolak)');
select pg_temp.reject(pg_temp.post_sql(2,3,'pg-staff-over',115000,115000,jsonb_build_array(pg_temp.line(1,1,104305,'obat',104305,5),pg_temp.line(2,1,695,'obat',695,5),pg_temp.line(13,1,10000,'obat',0))),
 'Diskon melebihi yang bisa dibenarkan','B4 STAFF: diskon paket gratis tidak membenarkan diskon di barang lain di nota yang sama (obat belum-mulai-promo 10.000)');
select pg_temp.ok(pg_temp.post(2,4,'pg-staff-mixed',115000,105000,jsonb_build_array(pg_temp.line(1,1,104305,'obat',104305,5),pg_temp.line(2,1,695,'obat',695,5),pg_temp.line(4,1,10000,'obat',0))) is not null,
 'B5 STAFF: paket gratis + obat dua berbayar di nota yang sama lolos (total 10.000)');
select pg_temp.ok((select total=10000 from invoices where request_key='pg-staff-mixed'),'B5b total nota campuran = 10.000');
-- ===== C. Penolakan yang harus tetap sama
select pg_temp.as_('fb100000-0000-4000-8000-000000000001');
select pg_temp.reject(pg_temp.post_sql(1,5,'pg-c1',105000,104305,pg_temp.pkg_real_old()),
 'PRICE_BELOW_HPP: Harga neto paket','C1 aplikasi lama: promo hanya di vaksin (sisa Rp695 < HPP 80.400) tetap ditolak');
select pg_temp.reject(pg_temp.post_sql(1,6,'pg-c2',11000,11000,jsonb_build_array(pg_temp.line(4,1,10000,'obat',10000,8),pg_temp.line(2,1,1000,'obat',1000,8))),
 'PRICE_ZERO: Harga neto paket','C2 paket tanpa promo gratis di master (obat dua hanya 50%): promo_discount penuh dari klien TIDAK membuka lantai');
select pg_temp.reject(pg_temp.post_sql(1,7,'pg-c3',155000,155000,jsonb_build_array(pg_temp.line(1,1,104305,'obat',104305,7),pg_temp.line(6,1,50695,'jasa',50695,7))),
 'PRICE_ZERO: Harga neto paket','C3 paket berisi jasa: tidak ikut aturan paket gratis, tetap ditolak');
select pg_temp.reject(pg_temp.post_sql(1,8,'pg-c4',105000,105000,jsonb_build_array(pg_temp.line(1,1,104305,'obat',null,5),pg_temp.line(2,1,695,'obat',null,5))),
 'PRICE_ZERO: Harga neto paket','C4 tanpa promo_discount per baris (klien lama) + diskon penuh: tetap ditolak');
select pg_temp.reject(pg_temp.post_sql(1,9,'pg-c5',115000,105000,jsonb_build_array(pg_temp.line(1,1,104305,'obat',104305,5),pg_temp.line(2,1,695,'obat',695,5),pg_temp.line(3,1,10000,'obat',0))),
 'PRICE_BELOW_HPP: Harga neto L3','C5 paket gratis + barang lain di bawah HPP di nota yang sama: barang lain tetap ditolak (aturan lama)');
select pg_temp.reject(pg_temp.post_sql(1,10,'pg-c6',105000,105000,jsonb_build_array(pg_temp.line(1,1,104305,'obat',104305,5),pg_temp.line(2,1,695,'obat',694.99,5))),
 'PRICE_ZERO: Harga neto paket','C6 satu isi kurang 1 sen dari nilai barisnya: paket tidak gratis penuh, tetap ditolak (aturan lama)');
select pg_temp.reject(pg_temp.post_sql(1,10,'pg-c7',10000,10000,jsonb_build_array(pg_temp.line(4,1,10000,'obat',10000,null))),
 'PRICE_ZERO','C7 satu baris obat biasa 100% yang hanya punya promo 50% di master: ditolak (aturan lama)');
select pg_temp.reject(pg_temp.post_sql(1,11,'pg-c8',10000,10000,jsonb_build_array(pg_temp.line(4,1,10000,'obat',null,null))),
 'PRICE_ZERO','C8 obat dijual Rp0 tanpa promo apa pun: ditolak (aturan lama)');
select pg_temp.ok((select count(*)=0 from invoices where request_key in ('pg-c1','pg-c2','pg-c3','pg-c4','pg-c5','pg-c6','pg-c7','pg-c8')),'C9 penolakan tidak menyimpan invoice');
-- ===== D. Baris obat biasa (bukan paket) yang digratiskan penuh oleh promo gratis di master
select pg_temp.ok(pg_temp.post(1,12,'pg-d1',18000,18000,jsonb_build_array(pg_temp.line(3,1,18000,'obat',18000,null))) is not null,'D1 Anthel Cat 18.000 gratis penuh oleh promo gratis aktif lolos (kasus layar kedua Andri)');
select pg_temp.ok((select total=0 from invoices where request_key='pg-d1') and (select count(*)=1 from stock_moves sm join invoices i on i.invoice_no=sm.source_ref where i.request_key='pg-d1' and sm.source='klinik'),'D2 total 0 dan stok Anthel keluar');
select pg_temp.reject(pg_temp.post_sql(1,13,'pg-d3',10000,10000,jsonb_build_array(pg_temp.line(9,1,10000,'obat',10000,null))),'PRICE_ZERO','D3 promo 100% KEDALUWARSA: ditolak');
select pg_temp.reject(pg_temp.post_sql(1,13,'pg-d4',10000,10000,jsonb_build_array(pg_temp.line(10,1,10000,'obat',10000,null))),'PRICE_ZERO','D4 promo 100% CABANG LAIN: ditolak');
select pg_temp.reject(pg_temp.post_sql(1,13,'pg-d5',10000,10000,jsonb_build_array(pg_temp.line(11,1,10000,'obat',10000,null))),'PRICE_ZERO','D5 promo 100% SYARAT-HASIL (bukan promo diskon produk): ditolak');
select pg_temp.reject(pg_temp.post_sql(1,13,'pg-d6',10000,10000,jsonb_build_array(pg_temp.line(12,1,10000,'obat',10000,null))),'PRICE_ZERO','D6 promo 100% NONAKTIF: ditolak');
select pg_temp.reject(pg_temp.post_sql(1,13,'pg-d7',10000,10000,jsonb_build_array(pg_temp.line(13,1,10000,'obat',10000,null))),'PRICE_ZERO','D7 promo 100% BELUM MULAI: ditolak');
select pg_temp.reject(pg_temp.post_sql(1,13,'pg-d8',18000,17999.99,jsonb_build_array(pg_temp.line(3,1,18000,'obat',17999.99,null))),'PRICE_BELOW_HPP: Harga neto L3','D8 Anthel dipromo 17.999,99 dari 18.000 (bukan penuh): ditolak, neto 0,01 < HPP');
-- ===== E. Penjaga dipanggil langsung (sebagai database, baris disiapkan tanpa posting): HPP kosong, tanggal promo, jumlah promo > diskon
reset role;
insert into compounding_recipes(id,medical_record_id,recipe_name,dosage_instruction,total_volume,dosage_form,compounding_steps)
 values('fb7a0000-0000-4000-8000-000000000001',('fb580000-0000-4000-8000-0000000000'||lpad('46',2,'0'))::uuid,'Racik uji','2x1','10 ml','sirup','campur');
insert into invoices(id,visit_id) values
 ('fb7b0000-0000-4000-8000-000000000006',pg_temp.visit(46)),
 ('fb7b0000-0000-4000-8000-000000000001',pg_temp.visit(41)),('fb7b0000-0000-4000-8000-000000000002',pg_temp.visit(42)),
 ('fb7b0000-0000-4000-8000-000000000003',pg_temp.visit(43)),('fb7b0000-0000-4000-8000-000000000004',pg_temp.visit(44)),
 ('fb7b0000-0000-4000-8000-000000000005',pg_temp.visit(45));
insert into invoice_items(invoice_id,deskripsi,qty,harga,jenis,item_id,hpp,diskon_persen,satuan,package_item_id,package_qty,promo_discount) values
 -- 1: baris Anthel gratis penuh tetapi HPP kosong -> COST_MISSING tetap
 ('fb7b0000-0000-4000-8000-000000000001','Anthel Cat',1,18000,'obat','fb400000-0000-4000-8000-000000000003',null,0,'pcs',null,null,18000),
 -- 2: paket gratis penuh tetapi invoice dibuat 2 hari lalu (promo hanya berlaku hari ini) -> ditolak
 ('fb7b0000-0000-4000-8000-000000000002','Vaksin',1,104305,'obat','fb400000-0000-4000-8000-000000000001',80000,0,'pcs','fb400000-0000-4000-8000-000000000005',1,104305),
 ('fb7b0000-0000-4000-8000-000000000002','Syringe',1,695,'obat','fb400000-0000-4000-8000-000000000002',400,0,'pcs','fb400000-0000-4000-8000-000000000005',1,695),
 -- 3: paket gratis penuh, diskon invoice = jumlah promo -> lolos (kontrol)
 ('fb7b0000-0000-4000-8000-000000000003','Vaksin',1,104305,'obat','fb400000-0000-4000-8000-000000000001',80000,0,'pcs','fb400000-0000-4000-8000-000000000005',1,104305),
 ('fb7b0000-0000-4000-8000-000000000003','Syringe',1,695,'obat','fb400000-0000-4000-8000-000000000002',400,0,'pcs','fb400000-0000-4000-8000-000000000005',1,695),
 -- 4: promo baris penuh tetapi diskon invoice lebih kecil dari jumlah promo -> promo diabaikan, aturan lama (ditolak)
 ('fb7b0000-0000-4000-8000-000000000004','Vaksin',1,104305,'obat','fb400000-0000-4000-8000-000000000001',80000,0,'pcs','fb400000-0000-4000-8000-000000000005',1,104305),
 ('fb7b0000-0000-4000-8000-000000000004','Syringe',1,695,'obat','fb400000-0000-4000-8000-000000000002',400,0,'pcs','fb400000-0000-4000-8000-000000000005',1,695),
 -- 5: paket gratis penuh ditambah baris jasa di luar paket: jasa tidak mengganggu
 ('fb7b0000-0000-4000-8000-000000000005','Vaksin',1,104305,'obat','fb400000-0000-4000-8000-000000000001',80000,0,'pcs','fb400000-0000-4000-8000-000000000005',1,104305),
 ('fb7b0000-0000-4000-8000-000000000005','Syringe',1,695,'obat','fb400000-0000-4000-8000-000000000002',400,0,'pcs','fb400000-0000-4000-8000-000000000005',1,695),
 ('fb7b0000-0000-4000-8000-000000000005','Jasa suntik',1,50000,'jasa','fb400000-0000-4000-8000-000000000006',null,0,'jasa',null,null,0);
insert into invoice_items(invoice_id,deskripsi,qty,harga,jenis,item_id,hpp,diskon_persen,satuan,package_item_id,package_qty,promo_discount,compound_recipe_id) values
 -- 6: racikan penuh dipromo gratis (barang punya promo gratis) -> racikan tidak ikut aturan, ditolak
 ('fb7b0000-0000-4000-8000-000000000006','Racik uji',1,18000,'obat','fb400000-0000-4000-8000-000000000003',11000,0,'pcs',null,null,18000,'fb7a0000-0000-4000-8000-000000000001');
update invoices set created_at=now()-interval '2 days' where id='fb7b0000-0000-4000-8000-000000000002';
select pg_temp.reject($q$select clinic_private.assert_invoice_price_floor('fb7b0000-0000-4000-8000-000000000001',18000,18000)$q$,'COST_MISSING: Anthel Cat','E1 baris gratis penuh tetapi HPP kosong: COST_MISSING tetap (tidak dilonggarkan)');
select pg_temp.reject($q$select clinic_private.assert_invoice_price_floor('fb7b0000-0000-4000-8000-000000000002',105000,105000)$q$,'PRICE_ZERO: Harga neto paket','E2 tanggal invoice di luar masa promo gratis: ditolak');
select pg_temp.accept($q$select clinic_private.assert_invoice_price_floor('fb7b0000-0000-4000-8000-000000000003',105000,105000)$q$,'E3 kontrol: paket gratis penuh + diskon = jumlah promo lolos');
select pg_temp.reject($q$select clinic_private.assert_invoice_price_floor('fb7b0000-0000-4000-8000-000000000004',105000,50000)$q$,'PRICE_BELOW_HPP: Harga neto paket','E4 jumlah promo baris (105.000) > diskon invoice (50.000): promo diabaikan, aturan lama');
select pg_temp.accept($q$select clinic_private.assert_invoice_price_floor('fb7b0000-0000-4000-8000-000000000005',155000,105000)$q$,'E5 paket gratis + jasa berbayar di luar paket lolos');
select pg_temp.reject($q$select clinic_private.assert_invoice_price_floor('fb7b0000-0000-4000-8000-000000000006',18000,18000)$q$,'PRICE_ZERO: Harga neto Racik uji','E6 racikan gratis penuh walau barangnya punya promo gratis: ditolak (racikan tidak ikut aturan)');
-- ===== F. Hak akses fungsi tidak berubah
select pg_temp.ok(not has_function_privilege('authenticated','clinic_private.promo_gratis_item(uuid,uuid,date)','EXECUTE')
  and not has_function_privilege('anon','clinic_private.promo_gratis_item(uuid,uuid,date)','EXECUTE')
  and not has_function_privilege('authenticated','clinic_private.assert_invoice_price_floor(uuid,numeric,numeric)','EXECUTE')
  and not has_function_privilege('authenticated','clinic_private.discount_explained_cap(uuid,uuid,text,text,numeric,numeric,jsonb,text)','EXECUTE')
  and not has_function_privilege('authenticated','clinic_private.assert_manual_discount(uuid,uuid,jsonb,jsonb)','EXECUTE'),'F1 fungsi dalam tetap tidak bisa dipanggil klien (authenticated/anon)');
select pg_temp.ok((select prosecdef from pg_proc where oid='clinic_private.promo_gratis_item(uuid,uuid,date)'::regprocedure) and (select proconfig::text like '%search_path%' from pg_proc where oid='clinic_private.promo_gratis_item(uuid,uuid,date)'::regprocedure),'F2 fungsi baru SECURITY DEFINER dengan search_path terkunci');
select pg_temp.ok(clinic_private.promo_gratis_item('fb200000-0000-4000-8000-000000000001','fb400000-0000-4000-8000-000000000001',current_date)
  and not clinic_private.promo_gratis_item('fb200000-0000-4000-8000-000000000002','fb400000-0000-4000-8000-000000000001',current_date)
  and not clinic_private.promo_gratis_item('fb200000-0000-4000-8000-000000000001','fb400000-0000-4000-8000-000000000001',current_date-3)
  and not clinic_private.promo_gratis_item('fb200000-0000-4000-8000-000000000001','fb400000-0000-4000-8000-000000000004',current_date)
  and not clinic_private.promo_gratis_item('fb200000-0000-4000-8000-000000000001',null,current_date),'F3 promo_gratis_item: cabang, tanggal, persen < 100, nominal, item null');
do $done$ begin raise notice 'PG_DONE'; end $done$;
rollback;
