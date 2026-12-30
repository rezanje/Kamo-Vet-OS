-- HPP ikut barang, fase B: koreksi faktur dan pemeriksaan. Keluaran: "IK|PASS|nama" / "IK|FAIL|nama|detail".
create function uj.cek(n text,c boolean,d text default null) returns void language sql as $$insert into uj.res(name,pass,detail) values(n,coalesce(c,false),d)$$;
create function uj.nilai(n int) returns numeric language sql security definer as $$select coalesce(sum(qty_left*unit_cost),0) from stock_layers where item_id=uj.it(n)$$;
-- Jurnal koreksi + perubahan jurnal HPP struk (S<n>...) per cabang dan akun.
create function uj.gl(ref text) returns jsonb language sql security definer as $$select coalesce(jsonb_object_agg(k,v),'{}') from (select b.code||':'||a.code k,trim_scale(sum(l.debit-l.credit)) v
 from journal_entries e join journal_lines l on l.entry_id=e.id join coa_accounts a on a.id=l.account_id join branches b on b.id=e.branch_id where e.source='purchase-inv-correction' and e.source_ref=ref group by 1 having sum(l.debit-l.credit)<>0) x$$;
create function uj.glstruk(ref text) returns numeric language sql security definer as $$select coalesce(sum(l.debit),0) from journal_entries e join journal_lines l on l.entry_id=e.id where e.source in('sale-hpp','sale-online-hpp') and e.source_ref=ref$$;
create function uj.gl170(n int,ref text) returns numeric language sql security definer as $$select coalesce(sum(l.debit-l.credit),0) from journal_entries e join journal_lines l on l.entry_id=e.id join coa_accounts a on a.id=l.account_id
 where a.code='170001' and ((e.source='purchase-inv-correction' and e.source_ref=ref) or (e.source in('sale-hpp','sale-online-hpp') and e.source_ref like 'S'||n||'%'))$$;
create function uj.lap(n int) returns jsonb language sql security definer as $$select coalesce(jsonb_object_agg(k,v),'{}') from (select w.code||'@'||trim_scale(round(l.unit_cost,4)) k,trim_scale(sum(l.qty_left)) v from stock_layers l join warehouses w on w.id=l.warehouse_id where l.item_id=uj.it(n) and l.qty_left>0 group by 1) x$$;
create function uj.sidik() returns text language sql security definer as $$
 select md5(coalesce((select string_agg(warehouse_id::text||item_id::text||qty::text,',' order by warehouse_id,item_id) from stock),'')||coalesce((select string_agg(id::text||qty_left::text||unit_cost::text,',' order by id) from stock_layers),'')
 ||(select count(*) from stock_moves)::text||coalesce((select string_agg(id::text||debit::text||credit::text,',' order by id) from journal_lines),'')||(select count(*) from purchase_invoice_corrections)::text
 ||coalesce((select string_agg(id::text||coalesce(hpp,0)::text,',' order by id) from sale_items),'')||coalesce((select string_agg(id::text||total::text||revision::text,',' order by id) from purchase_invoices),''))$$;
-- Koreksi lewat RPC resmi (pratinjau lalu simpan) sebagai OWNER; hasil atau pesan galat dikembalikan.
create function uj.kor(k text,q numeric,h numeric,key text,t date default current_date) returns jsonb language plpgsql as $$declare b uj.baris%rowtype;pv jsonb;r jsonb;rev int;s text:=uj.sidik();begin
 select * into b from uj.baris where nama=k;
 select i.revision into rev from purchase_invoices i join purchase_invoice_items ii on ii.invoice_id=i.id where ii.id=b.line_id;
 pv:=preview_purchase_invoice_line_correction(b.line_id,q,h,t);
 if uj.sidik()<>s then return jsonb_build_object('galat','PRATINJAU MENINGGALKAN JEJAK');end if;
 -- Seperti aplikasi: angka pratinjau dikirim balik sebagai number JavaScript (float8).
 pv:=(select jsonb_object_agg(x.k,to_jsonb((pv->>x.k)::float8)) from unnest(array['remaining_qty','sold_qty','removed_qty','ap_delta','ppn_delta','inventory_delta','hpp_delta']) x(k));
 r:=correct_purchase_invoice_line(key,b.line_id,rev,q,h,t,'Harga salah (uji)',pv);
 return r;
exception when others then return jsonb_build_object('galat',sqlerrm);end$$;
-- Satu kasus: koreksi, lalu GL per cabang, lapisan, rekonsiliasi nilai lapisan = akun 170001.
create function uj.kasus(nm text,n int,k text,q numeric,h numeric,key text,want_gl jsonb,want_lap jsonb,gap numeric default 0) returns void language plpgsql as $$
declare v0 numeric:=uj.nilai(n);ref text:=(select no_faktur from uj.baris where nama=k);g0 numeric:=uj.gl170(n,ref);g jsonb;l jsonb;r jsonb;d170 numeric;begin
 r:=uj.kor(k,q,h,key);
 if r?'galat' then perform uj.cek(nm||': koreksi berhasil',false,r->>'galat');return;end if;
 g:=uj.gl(ref);l:=uj.lap(n);d170:=uj.gl170(n,ref)-g0;
 perform uj.cek(nm||': jurnal per cabang',g=want_gl,'dapat '||g::text||' ingin '||want_gl::text||' hasil '||r::text);
 perform uj.cek(nm||': lapisan semua gudang',l=want_lap,'dapat '||l::text||' ingin '||want_lap::text);
 perform uj.cek(nm||': akun persediaan = perubahan nilai lapisan',abs(d170-(uj.nilai(n)-v0)-gap)<0.01,'gl '||d170||' lapisan '||(uj.nilai(n)-v0));
end$$;
create function uj.tolak(nm text,k text,q numeric,h numeric,frag text,t date default current_date) returns void language plpgsql as $$declare r jsonb;s text:=uj.sidik();begin
 r:=uj.kor(k,q,h,'uj-tolak-'||k||'-'||md5(nm),t);
 perform uj.cek(nm||': ditolak',position(frag in coalesce(r->>'galat',''))>0,coalesce(r->>'galat','TIDAK ditolak '||(r->>'hpp_delta')));
 perform uj.cek(nm||': tidak ada jejak',uj.sidik()=s);
end$$;
create function uj.q(sql text) returns text language plpgsql as $$declare x text;begin execute sql into x;return x;exception when others then return 'GALAT '||sqlerrm;end$$;
create function uj.hpp(ref text) returns numeric language sql security definer as $$select sum(si.hpp) from sale_items si join sales s on s.id=si.sale_id where s.no_struk=ref$$;
grant execute on all functions in schema uj to authenticated;grant all on all tables in schema uj to authenticated;
select uj.owner();
set role authenticated;
select uj.kasus('K1 FB00092',1,'k1',2,312000,'uj-key-k1','{"UJ-SRK:600001":130000,"UJ-SRK:170001":-130000}','{"UJ-W-BTK@52000":2,"UJ-W-PDR@52000":2,"UJ-W-TR@52000":5}');
select uj.kasus('K2 Dog Choize',2,'k2',2,361500,'uj-key-k2','{"UJ-DC:170001":-176000,"UJ-DC:311001":176000}','{"UJ-W-BTK@14460":50}');
select uj.kasus('K3 banyak lompatan',3,'k3',10,130,'uj-key-k3','{"UJ-DC:170001":180,"UJ-DC:600001":120,"UJ-DC:311001":-300,"UJ-SRK:600001":60,"UJ-SRK:170001":-60,"UJ-PDR:600001":30,"UJ-PDR:170001":-30}','{"UJ-W-DC@130":1,"UJ-W-SRK@130":1,"UJ-W-PDR@130":1}');
select uj.kasus('K4 dua faktur',4,'k4y',10,260,'uj-key-k4','{"UJ-DC:170001":600,"UJ-DC:311001":-600,"UJ-BTK:600001":120,"UJ-BTK:170001":-120}','{"UJ-W-DC@260":5,"UJ-W-TR@260":3}');
select uj.kasus('K5 opname cabang',5,'k5',10,130,'uj-key-k5','{"UJ-DC:170001":300,"UJ-DC:311001":-300,"UJ-BTK:600001":30,"UJ-BTK:720010":30,"UJ-BTK:170001":-60}','{"UJ-W-DC@130":6,"UJ-W-BTK@130":2}');
select uj.tolak('K6 produksi di cabang','k6',10,120,'produksi');
select uj.tolak('K7 retur jual tanpa asal','k7',10,120,'retur-jual');
select uj.tolak('K8 pernah dikoreksi manual','k8',10,120,'manual');
select uj.tolak('K9 kiriman menutup stok minus','k9',10,120,'menutup stok minus');
select uj.kasus('K10 kiriman dibatalkan',10,'k10',10,120,'uj-key-k10','{"UJ-DC:170001":140,"UJ-DC:600001":60,"UJ-DC:311001":-200}','{"UJ-W-DC@120":7}');
-- Harga Rp0: 2 terjual dibukukan taksiran 50; persediaan GL ikut dipulihkan 2 x 50.
select uj.kasus('K11 harga nol',11,'k11',10,80,'uj-key-k11','{"UJ-DC:170001":800,"UJ-DC:311001":-800,"UJ-BTK:600001":60,"UJ-BTK:170001":-60}','{"UJ-W-DC@80":6,"UJ-W-BTK@80":2}',100);
select uj.kasus('K11 harga nol, koreksi kedua',11,'k11',10,90,'uj-key-k11b','{"UJ-DC:170001":900,"UJ-DC:311001":-900,"UJ-BTK:600001":80,"UJ-BTK:170001":-80}','{"UJ-W-DC@90":6,"UJ-W-BTK@90":2}');
select uj.kasus('K13 sebelum batal',13,'k13',10,120,'uj-key-k13','{"UJ-DC:170001":200,"UJ-DC:311001":-200,"UJ-BTK:600001":80,"UJ-BTK:170001":-80}','{"UJ-W-DC@120":6}');
reset role;
-- Pembatalan jual mengembalikan qty ke lapisan asal; di sini 1 unit.
do $$declare l uuid;begin
 select id into l from stock_layers where item_id=uj.it(13) and warehouse_id=uj.w('BTK') order by created_at limit 1;
 update stock_layers set qty_left=qty_left+1 where id=l;update stock set qty=qty+1 where item_id=uj.it(13) and warehouse_id=uj.w('BTK');
 insert into stock_moves(tanggal,warehouse_id,item_id,qty,unit_cost,source,source_ref) values(current_date,uj.w('BTK'),uj.it(13),1,100,'sale-void','UJ.VOID13');end$$;
select uj.owner();
set role authenticated;
select uj.kasus('K13 batal jual lalu koreksi ulang harga sama',13,'k13',10,120,'uj-key-k13b','{"UJ-DC:170001":200,"UJ-DC:311001":-200,"UJ-BTK:600001":60,"UJ-BTK:170001":-60}','{"UJ-W-DC@120":6,"UJ-W-BTK@120":1}');
-- K14: idempoten, koreksi kedua, kembali ke harga awal = nol di semua cabang
select uj.kasus('K14 pertama',14,'k14',10,120,'uj-key-k14a','{"UJ-DC:170001":200,"UJ-DC:311001":-200,"UJ-BTK:600001":20,"UJ-BTK:170001":-20}','{"UJ-W-DC@120":6,"UJ-W-BTK@120":3}');
do $$declare s text:=uj.sidik();a jsonb;c jsonb;l uuid:=(select line_id from uj.baris where nama='k14');begin
 begin a:=correct_purchase_invoice_line('uj-key-k14a',l,0,10,120,current_date,'Harga salah (uji)','{}');exception when others then a:=jsonb_build_object('galat',sqlerrm);end;
 select result into c from purchase_invoice_corrections where request_key='uj-key-k14a';
 perform uj.cek('K14 kirim ulang kunci sama: hasil sama, tanpa efek kedua',a=c and uj.sidik()=s,a::text);end$$;
select uj.kasus('K14 kedua',14,'k14',10,90,'uj-key-k14b','{"UJ-DC:170001":-100,"UJ-DC:311001":100,"UJ-BTK:600001":-10,"UJ-BTK:170001":10}','{"UJ-W-DC@90":6,"UJ-W-BTK@90":3}');
select uj.kasus('K14 kembali ke harga awal',14,'k14',10,100,'uj-key-k14c','{}','{"UJ-W-DC@100":6,"UJ-W-BTK@100":3}');
select uj.tolak('K14 tanpa perubahan apa pun','k14',10,100,'Tidak ada perubahan');
reset role;
do $$begin perform set_config('session_replication_role','replica',true);update stock_layers set qty_left=qty_left-1 where item_id=uj.it(15) and warehouse_id=uj.w('DC');update stock set qty=qty-1 where item_id=uj.it(15) and warehouse_id=uj.w('DC');end$$;
set role authenticated;
select uj.tolak('K15 saldo berubah tanpa jejak','k15',10,120,'riwayat stok di UJ WH DC tidak lengkap');
select uj.tolak('K35 pengurangan asing','k35',10,120,'jumlah unit yang terlacak');
select uj.tolak('K36 perubahan liar satu transaksi','k36',10,120,'dokumennya tidak ditemukan');
select uj.tolak('K37 perubahan liar transaksi lain','k37',10,120,'dokumennya tidak ditemukan');
select uj.kasus('K16 dikirim sebelum faktur PO (celah G1)',16,'k16',10,120,'uj-key-k16','{"UJ-DC:170001":200,"UJ-DC:311001":-200,"UJ-BTK:600001":20,"UJ-BTK:170001":-20}','{"UJ-W-DC@120":4,"UJ-W-BTK@120":5}');
-- K17: bila koreksi lama tidak ikut barang, "koreksi ulang" harga sama merapikan; bila sudah ikut, tidak ada perubahan.
do $$declare g jsonb:=uj.gl((select no_faktur from uj.baris where nama='k17'));begin
 if g ? 'UJ-DC:600001' then
  perform uj.kasus('K17 koreksi lama dirapikan',17,'k17',10,80,'uj-key-k17','{"UJ-DC:170001":-200,"UJ-DC:311001":200}','{"UJ-W-DC@80":5,"UJ-W-BTK@80":5}');
 else
  perform uj.cek('K17 sudah ikut barang',uj.lap(17)='{"UJ-W-DC@80":5,"UJ-W-BTK@80":5}'::jsonb,uj.lap(17)::text);
  perform uj.tolak('K17 koreksi ulang tanpa sisa','k17',10,80,'Tidak ada perubahan');
 end if;end$$;
select uj.kasus('K19 klinik + bahan ops',19,'k19',10,130,'uj-key-k19','{"UJ-DC:170001":300,"UJ-DC:311001":-300,"UJ-BTK:600001":60,"UJ-BTK:740024":30,"UJ-BTK:170001":-90}','{"UJ-W-DC@130":6,"UJ-W-BTK@130":1}');
select uj.kasus('K20 hanya terjual (perilaku lama)',20,'k20',10,120,'uj-key-k20','{"UJ-DC:170001":120,"UJ-DC:600001":80,"UJ-DC:311001":-200}','{"UJ-W-DC@120":6}');
select uj.tolak('K22 sumber tak dikenal','k22',10,120,'sumber-baru');
select uj.kasus('K24 qty pecahan dus lewat browser',24,'k24',2,720,'uj-key-k24','{"UJ-DC:170001":240,"UJ-DC:311001":-240,"UJ-BTK:600001":20,"UJ-BTK:170001":-20}','{"UJ-W-DC@120":10,"UJ-W-BTK@120":1}');
-- K30: periode terbuka: HPP struk ditulis ulang (sale_items.hpp, fifo_takes, jurnal HPP struk), jurnal koreksi hanya persediaan.
select uj.kasus('K30 struk ditulis ulang',30,'k30',10,130,'uj-key-k30','{"UJ-DC:170001":300,"UJ-DC:311001":-300}','{"UJ-W-DC@130":4,"UJ-W-BTK@130":3}');
select uj.cek('K30 sale_items.hpp struk = 260 dan 130',uj.hpp('S30A')=260 and uj.hpp('S30B')=130,uj.hpp('S30A')||' / '||uj.hpp('S30B'));
select uj.cek('K30 jurnal HPP struk ikut',uj.glstruk('S30A')=260 and uj.glstruk('S30B')=130,uj.glstruk('S30A')||' / '||uj.glstruk('S30B'));
do $$declare s uuid:=(select id from sales where no_struk='S30A');r text;begin
 begin perform cancel_posted_sale(s,0,'uj-batal-s30a','Uji batal sesudah koreksi');r:='ok';exception when others then r:=sqlerrm;end;
 perform uj.cek('K30 batal jual resmi sesudah tulis ulang berhasil',r='ok',r);
 perform uj.cek('K30 batal: barang kembali dengan harga baru',uj.lap(30)='{"UJ-W-DC@130":4,"UJ-W-BTK@130":5}'::jsonb,uj.lap(30)::text);
end$$;
select uj.tolak('K30 sesudah batal tidak ada sisa selisih','k30',10,130,'Tidak ada perubahan');
select uj.kasus('K30 koreksi lagi sesudah batal',30,'k30',10,150,'uj-key-k30b','{"UJ-DC:170001":500,"UJ-DC:311001":-500}','{"UJ-W-DC@150":4,"UJ-W-BTK@150":5}');
select uj.cek('K30 struk batal tidak berubah, struk hidup ikut',uj.hpp('S30A')=260 and uj.hpp('S30B')=150,uj.hpp('S30A')||' / '||uj.hpp('S30B'));
select uj.kasus('K31 struk online ditulis ulang',31,'k31',10,130,'uj-key-k31','{"UJ-DC:170001":300,"UJ-DC:311001":-300}','{"UJ-W-DC@130":4,"UJ-W-BTK@130":4}');
select uj.cek('K31 HPP struk online',uj.hpp('S31A')=260 and uj.glstruk('S31A')=260,uj.hpp('S31A')||' / '||uj.glstruk('S31A'));
-- K32: saklar dipindah OWNER ke "catat_hari_ini": struk lama tidak berubah, selisih dijurnal hari ini di cabang penjual.
select uj.cek('K32 saklar dipindah OWNER',uj.q($q$select atur_koreksi_hpp_terjual('catat_hari_ini')$q$)='catat_hari_ini',uj.q($q$select atur_koreksi_hpp_terjual('catat_hari_ini')$q$));
select uj.kasus('K32 saklar catat hari ini',32,'k32',10,130,'uj-key-k32','{"UJ-DC:170001":300,"UJ-DC:311001":-300,"UJ-BTK:600001":60,"UJ-BTK:170001":-60}','{"UJ-W-DC@130":4,"UJ-W-BTK@130":4}');
select uj.cek('K32 struk lama tidak berubah',uj.hpp('S32A')=200 and uj.glstruk('S32A')=200,uj.hpp('S32A')::text);
select uj.cek('K32 saklar nilai lain ditolak',uj.q($q$select atur_koreksi_hpp_terjual('bebas')$q$) like 'GALAT Pilihan%');
select uj.cek('K32 saklar dikembalikan',uj.q($q$select atur_koreksi_hpp_terjual('tulis_ulang')$q$)='tulis_ulang');
-- Pindah dari "dicatat" ke "ditulis ulang": catatan hari ini dibalik, struk memuat nilai penuh.
select uj.kasus('K32 catat lalu tulis ulang',32,'k32',10,150,'uj-key-k32b','{"UJ-DC:170001":500,"UJ-DC:311001":-500}','{"UJ-W-DC@150":4,"UJ-W-BTK@150":4}');
select uj.cek('K32 struk kini 300',uj.hpp('S32A')=300 and uj.glstruk('S32A')=300,uj.hpp('S32A')::text);
-- K18 terakhir karena mengunci periode.
reset role;
update accounting_locks set closed_until=current_date-1;
set role authenticated;
select uj.tolak('K18 tanggal koreksi di periode terkunci','k18',10,120,'sudah ditutup',current_date-1);
select uj.kasus('K18 struk di periode terkunci: dicatat hari ini',18,'k18',10,120,'uj-key-k18','{"UJ-DC:170001":200,"UJ-DC:311001":-200,"UJ-BTK:600001":40,"UJ-BTK:170001":-40}','{"UJ-W-DC@120":6,"UJ-W-BTK@120":2}');
select uj.cek('K18 struk periode terkunci tidak berubah',uj.hpp('S18A')=200 and uj.glstruk('S18A')=200,uj.hpp('S18A')::text);
select uj.cek('K18 jurnal tidak masuk periode terkunci',not exists(select 1 from journal_entries where source='purchase-inv-correction' and tanggal<current_date));
reset role;
update accounting_locks set closed_until=null;
set role authenticated;
select uj.kasus('K33 struk punya retur: dicatat hari ini',33,'k33',10,130,'uj-key-k33','{"UJ-DC:170001":300,"UJ-DC:311001":-300,"UJ-BTK:600001":60,"UJ-BTK:170001":-60}','{"UJ-W-DC@130":4,"UJ-W-BTK@130":4}');
select uj.cek('K33 struk tidak berubah, alasan disebut',uj.hpp('S33A')=200 and (select result->'tidak_ditulis'->0->>'alasan' from purchase_invoice_corrections where request_key='uj-key-k33')='struk punya retur');
reset role;
do $$begin perform set_config('session_replication_role','replica',true);insert into payrolls(periode,employee_id) values(to_char(now() at time zone 'Asia/Jakarta','YYYY-MM'),gen_random_uuid());end$$;
set role authenticated;
select uj.kasus('K34 penggajian sudah dibuat: dicatat hari ini',34,'k34',10,130,'uj-key-k34','{"UJ-DC:170001":300,"UJ-DC:311001":-300,"UJ-BTK:600001":60,"UJ-BTK:170001":-60}','{"UJ-W-DC@130":4,"UJ-W-BTK@130":4}');
select uj.cek('K34 struk tidak berubah',uj.hpp('S34A')=200 and uj.glstruk('S34A')=200,uj.hpp('S34A')::text);
-- Catatan penyesuaian HPP untuk laporan: total per cabang = jurnal cabang, dan akses dibatasi.
select uj.cek('L1 catatan HPP Surken K1 = 130.000 untuk struk UJ.SRK.1',uj.q($q$select sum(jumlah)::numeric(18,2)::text from penyesuaian_hpp_koreksi(current_date-1,current_date+1,uj.b('SRK')) where source_ref='UJ.SRK.1'$q$)='130000.00',uj.q($q$select sum(jumlah)::text from penyesuaian_hpp_koreksi(current_date-1,current_date+1,uj.b('SRK'))$q$));
select uj.cek('L2 tabel jejak tertutup untuk pemakai',uj.q('select count(*)::text from clinic_private.stock_layer_flows') like 'GALAT permission denied%');
select set_config('request.jwt.claim.sub','f5000000-0000-4000-8000-000000000002',false),set_config('request.jwt.claims','{"sub":"f5000000-0000-4000-8000-000000000002","role":"authenticated"}',false);
select uj.cek('L3 ADMIN tidak bisa membaca catatan HPP',uj.q('select count(*)::text from penyesuaian_hpp_koreksi(current_date-1,current_date,null)') like 'GALAT%OWNER%');
select uj.cek('L3b ADMIN tidak bisa memindah saklar',uj.q($q$select atur_koreksi_hpp_terjual('catat_hari_ini')$q$) like 'GALAT%OWNER%');
select uj.tolak('L4 ADMIN tidak bisa mengoreksi','k20',10,130,'hanya oleh OWNER');
reset role;
select uj.cek('L5 semua jurnal koreksi dan HPP struk seimbang',not exists(select 1 from journal_entries e join journal_lines l on l.entry_id=e.id where e.source in('purchase-inv-correction','sale-hpp','sale-online-hpp') group by e.id having sum(l.debit)<>sum(l.credit)));
select uj.cek('L6 stok = jumlah lapisan di semua gudang uji',not exists(select 1 from stock s where s.item_id::text like 'f5400000%' and s.qty<>coalesce((select sum(qty_left) from stock_layers l where l.item_id=s.item_id and l.warehouse_id=s.warehouse_id),0)));
select uj.cek('L7 struk terposting tetap tidak bisa diubah langsung',uj.q($q$update sale_items set hpp=1 where sale_id=(select id from sales where no_struk='S30B') returning hpp::text$q$) like 'GALAT Snapshot rincian%');
select uj.cek('L8 mutasi struk terposting tetap tidak bisa diubah',uj.q($q$update stock_moves set unit_cost=1 where source_ref='S30B' returning unit_cost::text$q$) like 'GALAT Mutasi stok penjualan%');
select uj.cek('L9 izin tulis ulang tidak tertinggal',uj.q('select count(*)::text from clinic_private.hpp_rewrite_permits')='0',uj.q('select count(*)::text from clinic_private.hpp_rewrite_permits'));
select 'IK|'||case when pass then 'PASS' else 'FAIL' end||'|'||name||'|'||coalesce(case when pass then '' else detail end,'') from uj.res order by seq;
