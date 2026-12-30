-- HPP ikut barang, fase A: fixture fiksi + pergerakan barang. Tiap perintah = transaksi sendiri (created_at berbeda),
-- supaya fase ini bisa dijalankan SEBELUM migrasi (menguji backfill dari activity_log) maupun SESUDAH (menguji trigger).
-- Hanya untuk kluster sekali pakai (scripts/test-hpp-ikut-barang-postgres.py).
create schema uj;
insert into auth.users(id) values('f5000000-0000-4000-8000-000000000001'),('f5000000-0000-4000-8000-000000000002');
alter table profiles disable trigger user;
update profiles set role='OWNER',is_active=true where id='f5000000-0000-4000-8000-000000000001';
update profiles set role='ADMIN',is_active=true where id='f5000000-0000-4000-8000-000000000002';
alter table profiles enable trigger user;
insert into branches(id,code,name,type) values
 ('f5100000-0000-4000-8000-000000000001','UJ-DC','UJ DC','KLINIK'),('f5100000-0000-4000-8000-000000000002','UJ-SRK','UJ Surken','KLINIK'),
 ('f5100000-0000-4000-8000-000000000003','UJ-BTK','UJ Batik','KLINIK'),('f5100000-0000-4000-8000-000000000004','UJ-PDR','UJ Pandu','KLINIK');
insert into warehouses(id,branch_id,code,name,type) values
 ('f5200000-0000-4000-8000-000000000001','f5100000-0000-4000-8000-000000000001','UJ-W-DC','UJ WH DC','VET'),
 ('f5200000-0000-4000-8000-000000000002','f5100000-0000-4000-8000-000000000002','UJ-W-SRK','UJ WH Surken','VET'),
 ('f5200000-0000-4000-8000-000000000003','f5100000-0000-4000-8000-000000000003','UJ-W-BTK','UJ WH Batik','VET'),
 ('f5200000-0000-4000-8000-000000000004','f5100000-0000-4000-8000-000000000004','UJ-W-PDR','UJ WH Pandu','VET'),
 ('f5200000-0000-4000-8000-000000000009','f5100000-0000-4000-8000-000000000001','UJ-W-TR','UJ Transit','TRANSIT');
insert into suppliers(id,nama) values('f5300000-0000-4000-8000-000000000001','UJ supplier');
create function uj.it(n int) returns uuid language sql immutable as $$select ('f5400000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid$$;
create function uj.w(k text) returns uuid language sql immutable as $$select ('f5200000-0000-4000-8000-00000000000'||case k when 'DC' then 1 when 'SRK' then 2 when 'BTK' then 3 when 'PDR' then 4 when 'TR' then 9 end)::uuid$$;
create function uj.b(k text) returns uuid language sql immutable as $$select ('f5100000-0000-4000-8000-00000000000'||case k when 'DC' then 1 when 'SRK' then 2 when 'BTK' then 3 when 'PDR' then 4 end)::uuid$$;
insert into items(id,code,name,unit,item_type,buy_price) select uj.it(n),'UJ-'||n,'UJ barang '||n,'pcs','Persediaan',50 from generate_series(1,40) n;
insert into item_units(item_id,unit,factor) values(uj.it(1),'dus',6),(uj.it(24),'dus',6),(uj.it(2),'sak',25);
insert into coa_accounts(code,name,type,normal_balance) values('170001','UJ stok','ASET','D'),('311001','UJ utang','LIABILITAS','K'),('182004','UJ PPN','ASET','D'),
 ('600001','UJ HPP','BEBAN','D'),('720010','UJ selisih stok','BEBAN','D'),('740024','UJ bahan ops','BEBAN','D'),('110001','UJ kas','ASET','D'),('510001','UJ jual','PENDAPATAN','K') on conflict(code) do nothing;
update coa_accounts set is_active=true,is_header=false where code in('170001','160001','311003','110003','120002','311001','182004','600001','720010','740024','110001','510001') and (is_header or not is_active);
update accounting_locks set closed_until=null;
update company_settings set mode_pkp=false,ppn_rate=11;
create table uj.baris(nama text primary key,line_id uuid,no_faktur text);
create table uj.res(seq serial,name text,pass boolean,detail text);
grant usage on schema uj to authenticated;grant all on all tables in schema uj to authenticated;grant all on all sequences in schema uj to authenticated;
create function uj.owner() returns void language sql as $$select set_config('request.jwt.claim.sub','f5000000-0000-4000-8000-000000000001',false),set_config('request.jwt.claim.role','authenticated',false),
 set_config('request.jwt.claims','{"sub":"f5000000-0000-4000-8000-000000000001","role":"authenticated"}',false)$$;
create function uj.faktur(k text,t date,items jsonb) returns void language plpgsql as $$declare inv jsonb;r record;i int:=0;begin
 perform uj.owner();
 inv:=create_direct_purchase_invoice('uj-faktur-'||k,jsonb_build_object('supplier_id','f5300000-0000-4000-8000-000000000001','warehouse_id',uj.w('DC'),'tanggal',t,'jatuh_tempo',t+30,'no_faktur_pemasok','S-'||k,'surat_jalan',null,'keterangan','UJ','lampiran','[]'::jsonb,'items',items));
 for r in select ii.id from purchase_invoice_items ii where ii.invoice_id=(inv->>'invoice_id')::uuid order by ii.item_id loop
  i:=i+1;insert into uj.baris values(k||case when i>1 then '#'||i else '' end,r.id,inv->>'no_faktur');end loop;
end$$;
create function uj.beli(n int,q numeric,h numeric,sat text default 'pcs',t date default current_date) returns void language sql as $$
 select uj.faktur('k'||n,t,jsonb_build_array(jsonb_build_object('item_id',uj.it(n),'qty',q,'harga',h,'satuan',sat,'exp_date',null)))$$;
create function uj.pindah(n int,a text,z text,q numeric,src text,ref text,t date default current_date) returns void language sql as $$select stock_transfer_fifo_exact(uj.w(a),uj.w(z),uj.it(n),q,src,ref,t)$$;
create function uj.keluar(n int,a text,q numeric,src text,ref text,t date default current_date) returns void language plpgsql as $$begin perform stock_out_fifo(uj.w(a),uj.it(n),q,src,ref,t);end$$;
-- Struk kasir lengkap (sales, sale_items.hpp, mutasi + fifo_takes, jurnal sale dan sale-hpp) seperti hasil posting resmi.
create function uj.struk(n int,a text,q numeric,harga numeric,ref text,t date default current_date,online boolean default false) returns void language plpgsql as $$
declare s uuid:=gen_random_uuid();l uuid:=gen_random_uuid();c numeric;j uuid;src text:=case when online then 'sale-online' else 'sale' end;begin
 perform uj.owner();
 insert into sales(id,branch_id,no_struk,subtotal,discount,total,metode_bayar,bayar,kembali,cashier_id,created_at,channel)
  values(s,uj.b(a),ref,q*harga,0,q*harga,'Tunai',q*harga,0,'f5000000-0000-4000-8000-000000000001',(t+time '10:00') at time zone 'Asia/Jakarta',case when online then 'Shopee' end);
 insert into sale_items(id,sale_id,item_id,nama,qty,harga,satuan,faktor) values(l,s,uj.it(n),'UJ barang',q,harga,'pcs',1);
 select x.cost into c from stock_out_fifo(uj.w(a),uj.it(n),q,src,ref,t) x;
 if not online then update stock_moves set sale_line_id=l where source_ref=ref and source=src;end if;
 update sale_items set hpp=round(c,2) where id=l;
 insert into journal_entries(no_jurnal,tanggal,deskripsi,source,source_ref,branch_id) values('UJ-'||ref,t,'Jual '||ref,src,ref,uj.b(a)) returning id into j;
 insert into journal_lines(entry_id,account_id,debit,credit) select j,id,case code when '110001' then q*harga else 0 end,case code when '510001' then q*harga else 0 end from coa_accounts where code in('110001','510001');
 insert into journal_entries(no_jurnal,tanggal,deskripsi,source,source_ref,branch_id) values('UJ-H-'||ref,t,'HPP '||ref,src||'-hpp',ref,uj.b(a)) returning id into j;
 insert into journal_lines(entry_id,account_id,debit,credit) select j,id,case code when '600001' then case when online then c else round(c,2) end else 0 end,case code when '170001' then case when online then c else round(c,2) end else 0 end from coa_accounts where code in('600001','170001');
end$$;

-- K1: replika FB.2026.12.00092 (12 PCS tercatat 12 DUS; 12 pcs terkirim; Surken menjual 3)
select uj.beli(1,12,52000,'dus');
select uj.pindah(1,'DC','TR',2,'kirim-permintaan','PRM-4');
select uj.pindah(1,'TR','BTK',2,'terima-permintaan','PRM-4');
select uj.pindah(1,'DC','TR',2,'kirim-permintaan','PRM-5');
select uj.pindah(1,'TR','PDR',2,'terima-permintaan','PRM-5');
select uj.pindah(1,'DC','TR',3,'kirim-permintaan','PRM-2');
select uj.pindah(1,'TR','SRK',3,'terima-permintaan','PRM-2');
select uj.keluar(1,'SRK',3,'sale','UJ.SRK.1');
select uj.pindah(1,'DC','TR',5,'kirim-permintaan','PRM-9');
-- K2: replika Dog Choize Lamb (seluruh 50 kg pindah ke cabang)
select uj.beli(2,2,449500,'sak');
select uj.pindah(2,'DC','TR',50,'kirim-permintaan','PRM-D');
select uj.pindah(2,'TR','BTK',50,'terima-permintaan','PRM-D');
-- K3: banyak lompatan + retur-permintaan + transfer biasa, terjual di tiga cabang
select uj.beli(3,10,100);
select uj.pindah(3,'DC','TR',6,'kirim-permintaan','P3');
select uj.pindah(3,'TR','SRK',6,'terima-permintaan','P3');
select uj.keluar(3,'SRK',2,'sale','S3A');
select uj.pindah(3,'SRK','DC',3,'retur-permintaan','R3');
select uj.pindah(3,'DC','TR',2,'transfer','IT3');
select uj.pindah(3,'TR','PDR',2,'transfer','IT3B');
select uj.keluar(3,'PDR',1,'sale-online','S3B');
select uj.keluar(3,'DC',4,'sale','S3C');
-- K4: dua faktur beda harga, satu penerimaan mengambil dua lapisan; hanya faktur kedua dikoreksi
select uj.beli(4,10,100);
select uj.faktur('k4y',current_date,jsonb_build_array(jsonb_build_object('item_id',uj.it(4),'qty',10,'harga',200,'satuan','pcs','exp_date',null)));
select uj.pindah(4,'DC','TR',10,'kirim-permintaan','P4');
select uj.pindah(4,'DC','TR',5,'kirim-permintaan','P4');
select uj.pindah(4,'TR','BTK',12,'terima-permintaan','P4');
select uj.keluar(4,'BTK',12,'sale','S4');
-- K5: opname minus di cabang
select uj.beli(5,10,100);
select uj.pindah(5,'DC','TR',4,'kirim-permintaan','P5');
select uj.pindah(5,'TR','BTK',4,'terima-permintaan','P5');
alter table stock_moves disable trigger opname_cancel_effect_fence; -- dokumen SO fiksi tidak dibuat
select uj.keluar(5,'BTK',1,'opname','OPR.5');
alter table stock_moves enable trigger opname_cancel_effect_fence;
select uj.keluar(5,'BTK',1,'sale','S5');
-- K6: dipakai produksi di cabang -> tolak
select uj.beli(6,10,100);
select uj.pindah(6,'DC','TR',4,'kirim-permintaan','P6');
select uj.pindah(6,'TR','BTK',4,'terima-permintaan','P6');
select uj.keluar(6,'BTK',1,'produksi','PRD6');
-- K7: retur jual membuat lapisan tanpa asal -> tolak
select uj.beli(7,10,100);
select uj.pindah(7,'DC','TR',4,'kirim-permintaan','P7');
select uj.pindah(7,'TR','BTK',4,'terima-permintaan','P7');
select uj.keluar(7,'BTK',2,'sale','S7');
select stock_in_fifo(uj.w('BTK'),uj.it(7),1,100,'retur-jual','RJ7',current_date,null);
-- K8: sudah pernah dikoreksi manual (jurnal penyesuaian) -> tolak
select uj.beli(8,10,100);
select uj.pindah(8,'DC','TR',4,'kirim-permintaan','P8');
select clinic_write_journal(current_date,'UJ manual','purchase-inv-corr-adj',(select no_faktur from uj.baris where nama='k8'),uj.b('DC'),'[{"code":"170001","debit":5,"credit":0},{"code":"600001","debit":0,"credit":5}]');
-- K9: gudang tujuan minus, kiriman menutup stok minus -> tolak
select uj.keluar(9,'BTK',2,'sale','S9');
select uj.beli(9,10,100);
select uj.pindah(9,'DC','TR',4,'kirim-permintaan','P9');
select uj.pindah(9,'TR','BTK',4,'terima-permintaan','P9');
-- K10: kiriman dibatalkan, barang kembali ke gudang asal
select uj.beli(10,10,100);
select uj.pindah(10,'DC','TR',4,'kirim-permintaan','P10');
select uj.pindah(10,'TR','DC',4,'batal-kirim-permintaan','P10');
select uj.keluar(10,'DC',3,'sale','S10');
-- K11: harga faktur Rp0 (bonus) lalu dijual dengan taksiran HPP 50 per pcs
select uj.faktur('k11',current_date,jsonb_build_array(jsonb_build_object('item_id',uj.it(11),'qty',10,'harga',0,'satuan','pcs','exp_date',null),jsonb_build_object('item_id',uj.it(12),'qty',10,'harga',100,'satuan','pcs','exp_date',null)));
select uj.pindah(11,'DC','TR',4,'kirim-permintaan','P11');
select uj.pindah(11,'TR','BTK',4,'terima-permintaan','P11');
select uj.keluar(11,'BTK',2,'sale','S11');
-- K13: jual di cabang, dibatalkan setelah koreksi
select uj.beli(13,10,100);
select uj.pindah(13,'DC','TR',4,'kirim-permintaan','P13');
select uj.pindah(13,'TR','BTK',4,'terima-permintaan','P13');
select uj.keluar(13,'BTK',4,'sale','S13');
-- K14: koreksi berulang
select uj.beli(14,10,100);
select uj.pindah(14,'DC','TR',4,'kirim-permintaan','P14');
select uj.pindah(14,'TR','BTK',4,'terima-permintaan','P14');
select uj.keluar(14,'BTK',1,'sale','S14');
-- K15: saldo lapisan diubah tanpa jejak -> tolak
select uj.beli(15,10,100);
select uj.pindah(15,'DC','TR',4,'kirim-permintaan','P15');
-- K16: penerimaan PO dikirim ke cabang SEBELUM faktur dibuat (celah G1 PR #730)
insert into purchase_orders(id,no_po,supplier_id,branch_id,to_warehouse_id,status,total) values('f5500000-0000-4000-8000-000000000001','PO.UJ.16','f5300000-0000-4000-8000-000000000001',uj.b('DC'),uj.w('DC'),'Dipesan',1000);
insert into purchase_order_items(id,po_id,item_id,nama,qty,harga_beli,satuan,faktor) values('f5600000-0000-4000-8000-000000000001','f5500000-0000-4000-8000-000000000001',uj.it(16),'UJ barang 16',10,100,'pcs',1);
do $$begin perform uj.owner();perform receive_purchase_order('f5500000-0000-4000-8000-000000000001','uj-terima-16','TB.UJ.',5,current_date,null,null,jsonb_build_array(jsonb_build_object('id','f5600000-0000-4000-8000-000000000001','qty_terima',10,'qty_rusak',0)));end$$;
select uj.pindah(16,'DC','TR',6,'kirim-permintaan','P16');
select uj.pindah(16,'TR','BTK',6,'terima-permintaan','P16');
select uj.keluar(16,'BTK',1,'sale','S16');
do $$declare inv record;begin perform uj.owner();
 select * into inv from create_purchase_invoice_from_po('f5500000-0000-4000-8000-000000000001','FB.UJ.',5,null,current_date,current_date+30,null,jsonb_build_array(jsonb_build_object('po_item_id','f5600000-0000-4000-8000-000000000001','qty',10,'harga',100)),'[]','[]',0,'uj-po-16');
 insert into uj.baris select 'k16',ii.id,i.no_faktur from purchase_invoice_items ii join purchase_invoices i on i.id=ii.invoice_id where i.id=inv.invoice_id;end$$;
-- K17: koreksi "zaman lama" yang belum ikut barang (dijalankan dengan fungsi apa pun yang sedang terpasang)
select uj.beli(17,10,100);
select uj.pindah(17,'DC','TR',5,'kirim-permintaan','P17');
select uj.pindah(17,'TR','BTK',5,'terima-permintaan','P17');
do $$declare l uuid:=(select line_id from uj.baris where nama='k17');pv jsonb;begin perform uj.owner();
 pv:=preview_purchase_invoice_line_correction(l,10,80,current_date);perform correct_purchase_invoice_line('uj-k17-lama',l,0,10,80,current_date,'Harga turun',pv);end$$;
-- K18: PO diterima dan terjual di periode yang nanti dikunci; fakturnya baru dibuat hari ini (periode terbuka)
insert into purchase_orders(id,no_po,supplier_id,branch_id,to_warehouse_id,status,total) values('f5500000-0000-4000-8000-000000000018','PO.UJ.18','f5300000-0000-4000-8000-000000000001',uj.b('DC'),uj.w('DC'),'Dipesan',1000);
insert into purchase_order_items(id,po_id,item_id,nama,qty,harga_beli,satuan,faktor) values('f5600000-0000-4000-8000-000000000018','f5500000-0000-4000-8000-000000000018',uj.it(18),'UJ barang 18',10,100,'pcs',1);
do $$begin perform uj.owner();perform receive_purchase_order('f5500000-0000-4000-8000-000000000018','uj-terima-18','TB.UJ.',5,current_date-3,null,null,jsonb_build_array(jsonb_build_object('id','f5600000-0000-4000-8000-000000000018','qty_terima',10,'qty_rusak',0)));end$$;
select uj.pindah(18,'DC','TR',4,'kirim-permintaan','P18',current_date-3);
select uj.pindah(18,'TR','BTK',4,'terima-permintaan','P18',current_date-3);
select uj.struk(18,'BTK',2,500,'S18A',current_date-2);
do $$declare inv record;begin perform uj.owner();
 select * into inv from create_purchase_invoice_from_po('f5500000-0000-4000-8000-000000000018','FB.UJ.',5,null,current_date,current_date+30,null,jsonb_build_array(jsonb_build_object('po_item_id','f5600000-0000-4000-8000-000000000018','qty',10,'harga',100)),'[]','[]',0,'uj-po-18');
 insert into uj.baris select 'k18',ii.id,i.no_faktur from purchase_invoice_items ii join purchase_invoices i on i.id=ii.invoice_id where i.id=inv.invoice_id;end$$;
-- K19: klinik, racik, bahan operasional medis di cabang
select uj.beli(19,10,100);
select uj.pindah(19,'DC','TR',4,'kirim-permintaan','P19');
select uj.pindah(19,'TR','BTK',4,'terima-permintaan','P19');
select uj.keluar(19,'BTK',1,'klinik','INV19');
select uj.keluar(19,'BTK',1,'racik','RCK19');
select uj.keluar(19,'BTK',1,'bahan-ops-medis','BOM19');
-- K20: hanya terjual di gudang faktur (kontrol perilaku lama)
select uj.beli(20,10,100);
select uj.keluar(20,'DC',4,'sale','S20');
-- K21: balapan dua sesi (dipakai pelari)
select uj.beli(21,10,100);
select uj.pindah(21,'DC','TR',4,'kirim-permintaan','P21');
-- K22: sumber pengeluaran tak dikenal di cabang -> tolak
select uj.beli(22,10,100);
select uj.pindah(22,'DC','TR',4,'kirim-permintaan','P22');
select uj.pindah(22,'TR','BTK',4,'terima-permintaan','P22');
select uj.keluar(22,'BTK',1,'sumber-baru','X22');
-- K24: satuan dus, terjual 1 pcs (1/6 dus): angka pratinjau melewati browser (float) lalu harus tetap diterima
select uj.beli(24,2,600,'dus');
select uj.pindah(24,'DC','TR',2,'kirim-permintaan','P24');
select uj.pindah(24,'TR','BTK',2,'terima-permintaan','P24');
select uj.keluar(24,'BTK',1,'klinik','INV24');
-- K30: struk kasir lengkap di cabang, periode terbuka (tulis ulang HPP struk, lalu batal jual resmi)
select uj.beli(30,10,100);
select uj.pindah(30,'DC','TR',6,'kirim-permintaan','P30');
select uj.pindah(30,'TR','BTK',6,'terima-permintaan','P30');
select uj.struk(30,'BTK',2,500,'S30A');
select uj.struk(30,'BTK',1,500,'S30B');
-- K31: struk online
select uj.beli(31,10,100);
select uj.pindah(31,'DC','TR',6,'kirim-permintaan','P31');
select uj.pindah(31,'TR','BTK',6,'terima-permintaan','P31');
select uj.struk(31,'BTK',2,500,'S31A',current_date,true);
-- K32: saklar "catat hari ini"
select uj.beli(32,10,100);
select uj.pindah(32,'DC','TR',6,'kirim-permintaan','P32');
select uj.pindah(32,'TR','BTK',6,'terima-permintaan','P32');
select uj.struk(32,'BTK',2,500,'S32A');
-- K33: struk yang punya retur aktif; K34: penggajian bulan struk sudah dibuat -> keduanya dicatat hari ini, struk tidak diubah
select uj.beli(33,10,100);
select uj.pindah(33,'DC','TR',6,'kirim-permintaan','P33');
select uj.pindah(33,'TR','BTK',6,'terima-permintaan','P33');
select uj.struk(33,'BTK',2,500,'S33A');
select uj.beli(34,10,100);
select uj.pindah(34,'DC','TR',6,'kirim-permintaan','P34');
select uj.pindah(34,'TR','BTK',6,'terima-permintaan','P34');
select uj.struk(34,'BTK',2,500,'S34A');
do $$begin perform set_config('session_replication_role','replica',true);insert into sales_returns(no_retur,sale_id) values('RJ-UJ-33',(select id from sales where no_struk='S33A'));end$$;
-- K35: qty berkurang lewat purchase-correction yang bukan milik koreksi faktur ini -> jumlah terlacak tidak sama dengan qty faktur
select uj.beli(35,10,100);
select uj.keluar(35,'DC',3,'purchase-correction','ASING35');
select uj.pindah(35,'DC','TR',2,'kirim-permintaan','P35');
-- K36: dalam SATU transaksi saldo diubah langsung lalu ada pemakaian resmi 1 pcs -> perubahan liar tidak boleh menumpang dokumen itu
select uj.beli(36,10,100);
select uj.pindah(36,'DC','TR',2,'kirim-permintaan','P36');
do $$begin update stock_layers set qty_left=qty_left-3 where item_id=uj.it(36) and warehouse_id=uj.w('DC');update stock set qty=qty-3 where item_id=uj.it(36) and warehouse_id=uj.w('DC');perform uj.keluar(36,'DC',1,'klinik','INV36');end$$;
-- K37: saldo diubah langsung, lalu transaksi LAIN memakai 1 pcs
select uj.beli(37,10,100);
select uj.pindah(37,'DC','TR',2,'kirim-permintaan','P37');
do $$begin update stock_layers set qty_left=qty_left-3 where item_id=uj.it(37) and warehouse_id=uj.w('DC');update stock set qty=qty-3 where item_id=uj.it(37) and warehouse_id=uj.w('DC');end$$;
select uj.keluar(37,'DC',1,'klinik','INV37');
