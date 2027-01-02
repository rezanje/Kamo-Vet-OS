-- KOREKSI-SO-SISTEM-MINUS (migrasi *_koreksi_so_sistem_minus): BADAN uji saja. Dirangkai oleh scripts/test-koreksi-so-sistem-minus-postgres.py sesudah
-- pembantu/fixture koreksi_so_per_baris.sql (teks sebelum bagian S1). Data fiktif di PostgreSQL sekali pakai; semua di-rollback.
-- Aturan: baris dengan stok sistem minus (sumber sah) tidak menghalangi koreksi baris lain; bila baris itu sendiri diubah, hanya baris itu tertahan;
-- angka sumber yang benar-benar rusak (selisih tidak cocok, NaN/tak hingga, fisik minus) tetap menolak seluruh dokumen.

-- Pencatat: semua asersi dijalankan walau ada yang gagal, supaya RED terbaca lengkap.
create temp table gagal(label text);grant all on gagal to public;
create or replace function pg_temp.ok(value boolean, label text) returns void language plpgsql as $$begin
 if value is distinct from true then insert into gagal values(label);raise notice 'BP_FAIL %',label;else raise notice 'BP_PASS %',label;end if;end$$;
-- simpan koreksi; galat dikembalikan sebagai {"err":..} tanpa efek
create function pg_temp.act(label text,ch jsonb,key text) returns jsonb language plpgsql as $$begin
 return pg_temp.cr(label,ch,key);exception when others then return jsonb_build_object('err',sqlerrm);end$$;
create function pg_temp.pva(label text,ch jsonb) returns jsonb language plpgsql as $$begin
 return pg_temp.pv(label,ch);exception when others then return jsonb_build_object('err',sqlerrm);end$$;
-- rusak data sumber (tanpa trigger), pratinjau, lalu batalkan perusakannya: 'OK applied/blocked' atau pesan galat
create function pg_temp.rusak(label text,stmt text,ch jsonb) returns text language plpgsql as $$
declare p jsonb;rws jsonb;hasil text;begin
 rws:=pg_temp.rows_all(label,ch);
 begin
  set local session_replication_role=replica;
  execute replace(replace(stmt,'%RID%',pg_temp.rid(label)::text),'%REF%',pg_temp.ref(label));
  set local session_replication_role=origin;
  perform pg_temp.as_(pg_temp.owner());
  p:=public.preview_stock_document_correction(pg_temp.kd(label),pg_temp.rid(label),rws);
  hasil:=format('OK %s/%s',p->>'applied',jsonb_array_length(p->'blocked'));
  raise exception 'BATALKAN';
 exception when others then if sqlerrm<>'BATALKAN' then hasil:=sqlerrm;end if;
 end;
 return hasil;end$$;
-- dokumen dengan baris yang keluar melebihi stok sebelum dihitung: spec + "out":n (stok menjadi minus), "in":[qty,cost] = masuk SESUDAH dikunci, sebelum posting
create function pg_temp.neg(label text,spec jsonb,kind text default 'opname') returns jsonb language plpgsql as $$
declare e jsonb;l jsonb;o uuid:=gen_random_uuid();counts jsonb:='{}';rws jsonb:='[]';r jsonb;code text;begin
 insert into public.opname_orders(id,no_opname,warehouse_id,penanggung_jawab) values(o,'OPO.KRN.'||label,pg_temp.wa(),'Penghitung fiktif');
 perform pg_temp.as_(pg_temp.owner());
 for e in select * from jsonb_array_elements(spec) loop
  code:=label||'.'||(e->>'c');
  perform pg_temp.mk(code,coalesce((e->>'sell')::numeric,1000),coalesce((e->>'buy')::numeric,0));
  for l in select * from jsonb_array_elements(coalesce(e->'layers','[]')) loop perform pg_temp.lay(code,(l->>0)::numeric,(l->>1)::numeric,5);end loop;
  if e ? 'out' then perform public.stock_out_fifo(pg_temp.wa(),pg_temp.iid(code),(e->>'out')::numeric,'sale','KRN-'||label||'-'||(e->>'c'),pg_temp.today());end if;
  if e ? 'in' then
   insert into public.opname_counts(order_id,item_id,qty_sistem,qty_fisik,locked_by) values(o,pg_temp.iid(code),(select qty from public.stock where warehouse_id=pg_temp.wa() and item_id=pg_temp.iid(code)),(e->>'count')::numeric,pg_temp.owner()::uuid);
   perform pg_temp.lay(code,(e->'in'->>0)::numeric,(e->'in'->>1)::numeric,0);
  end if;
  counts:=counts||jsonb_build_object(pg_temp.iid(code)::text,(e->>'count')::numeric);
  rws:=rws||jsonb_build_array(jsonb_build_object('item_id',pg_temp.iid(code),'qty_baru',(e->>'count')::numeric));
 end loop;
 if kind='opname' then
  r:=public.post_opname_atomic(o,pg_temp.today(),counts);
  insert into res values(label,r||jsonb_build_object('order_id',o));
 else
  delete from public.opname_orders where id=o;
  r:=public.post_inventory_adjustment_atomic('krn-adj-'||label,pg_temp.wa(),pg_temp.today(),'temuan','fiktif',rws);
  insert into res values(label,r||jsonb_build_object('result_id',r->>'adjustment_id','no_hasil',r->>'no_adj','kind','adjustment'));
 end if;
 return r;end$$;
-- nilai seluruh lapisan barang dokumen, dan jumlah barang yang stoknya berbeda dari lapisan
create function pg_temp.lvall(label text) returns numeric language sql as $$select coalesce(sum(l.qty_left*l.unit_cost),0) from public.stock_layers l join it on it.id=l.item_id where it.code like label||'.%' and l.warehouse_id=pg_temp.wa()$$;
create function pg_temp.beda(label text) returns int language sql as $$
 select count(*)::int from public.stock s join it on it.id=s.item_id where it.code like label||'.%' and s.warehouse_id=pg_temp.wa()
  and greatest(s.qty,0) is distinct from (select coalesce(sum(l.qty_left),0) from public.stock_layers l where l.item_id=s.item_id and l.warehouse_id=s.warehouse_id)$$;
create function pg_temp.sis(label text,c text) returns numeric language sql as $$
 select coalesce((select qty_sistem from public.opname_result_items where result_id=pg_temp.rid(label) and item_id=pg_temp.id(label,c)),(select qty_sistem from public.inventory_adjustment_items where adjustment_id=pg_temp.rid(label) and item_id=pg_temp.id(label,c)))$$;

-- ═════════ N1 bentuk OPR.00056: Pelontar (sistem -1, fisik 0) tidak diubah; Chlorhexidine 1000 terketik 10000 ═════════
select pg_temp.neg('n1','[
 {"c":"pel","layers":[[2,21700.666667]],"out":3,"count":0},
 {"c":"chl","layers":[[1200,87.38]],"out":200,"count":10000},
 {"c":"min","layers":[[1,50.5]],"out":3,"count":3},
 {"c":"krg","layers":[[7,1234.5678]],"count":4},{"c":"krg2","layers":[[2,3150],[3,3333.3333]],"count":1.5},
 {"c":"ttp","layers":[[4,50]],"count":4}]');
select pg_temp.ok(pg_temp.sis('n1','pel')=-1 and pg_temp.sis('n1','min')=-2 and pg_temp.sis('n1','chl')=1000,'N1 prasyarat: stok sistem Pelontar -1, min -2, Chlorhexidine 1000');
select pg_temp.ok((select count(*)=0 from public.stock_layers where source='opname' and source_ref=pg_temp.ref('n1') and item_id=pg_temp.id('n1','pel'))
 and (select qty=1 from public.stock_moves where source='opname' and source_ref=pg_temp.ref('n1') and item_id=pg_temp.id('n1','pel')),'N1 prasyarat: Pelontar punya mutasi +1 tetapi tanpa lapisan (menutup minus lama)');
select pg_temp.ok((select qty_in=3 from public.stock_layers where source='opname' and source_ref=pg_temp.ref('n1') and item_id=pg_temp.id('n1','min'))
 and (select qty=5 from public.stock_moves where source='opname' and source_ref=pg_temp.ref('n1') and item_id=pg_temp.id('n1','min')),'N1 prasyarat: min (sistem -2, fisik 3) mutasi 5, lapisan hanya 3');
create temp table n1a as select pg_temp.gall('n1') g,pg_temp.lvall('n1') lv,pg_temp.snap('n1','pel') pel,pg_temp.snap('n1','min') mn,pg_temp.snap('n1','krg') krg,pg_temp.snap('n1','ttp') ttp;grant all on n1a to public;
create temp table n1p as select pg_temp.pva('n1','{"chl":1000}') p;grant all on n1p to public;
select pg_temp.ok((select p->>'err' is null from n1p),'N1 pratinjau koreksi Chlorhexidine tidak ditolak karena baris lain bersistem minus');
select pg_temp.ok((select (p->>'applied')::int=1 and jsonb_array_length(p->'blocked')=0 and jsonb_array_length(p->'lines')=1 from n1p),'N1 pratinjau: 1 baris diterapkan, 0 tertahan');
select pg_temp.ok((select (p->>'value_delta')::numeric=-786420 from n1p),'N1 pratinjau: selisih nilai -9000 x 87,38 = -786.420');
create temp table n1r as select pg_temp.act('n1','{"chl":1000}','krn-n1-a') r;grant all on n1r to public;
select pg_temp.ok((select (r->>'revision')::int=1 and (r->>'applied')::int=1 and jsonb_array_length(r->'blocked')=0 from n1r),'N1 simpan: revisi 1, 1 baris diterapkan');
select pg_temp.ok(pg_temp.sq('n1','chl')=1000 and pg_temp.lq('n1','chl')=1000 and pg_temp.lv('n1','chl')=87380,'N1 stok dan lapisan Chlorhexidine 10000 -> 1000 @87,38');
select pg_temp.ok((select r->>'revision'='1' and pg_temp.snap('n1','pel')=a.pel and pg_temp.snap('n1','min')=a.mn and pg_temp.snap('n1','krg')=a.krg and pg_temp.snap('n1','ttp')=a.ttp from n1a a,n1r),'N1 baris tak diubah (dua baris minus, kurang, tetap): stok, lapisan, kartu stok sama persis');
select pg_temp.ok((select r->>'revision'='1' and pg_temp.lvall('n1')-a.lv=-786420 and pg_temp.g('n1','170001')-pg_temp.n(a.g,'170001')=pg_temp.lvall('n1')-a.lv from n1a a,n1r),'N1 kekekalan: perubahan akun persediaan = perubahan nilai lapisan = -786.420');
select pg_temp.ok((select r->>'revision'='1' from n1r) and pg_temp.beda('n1')=0 and pg_temp.unbalanced()=0 and pg_temp.jc('stock-correct-reverse',pg_temp.cid('n1',1))=1,'N1 stok = lapisan di semua barang, jurnal seimbang, tepat satu pembalik');
select pg_temp.ok((select (x->>'qty_sistem')::numeric=-1 and (x->>'qty')::numeric=0 and (x->>'selisih')::numeric=1 and (x->>'value')::numeric=21700.67 from public.stock_document_corrections c,jsonb_array_elements(c.after_state->'rows') x where c.document_id=pg_temp.rid('n1') and c.revision=1 and x->>'item_id'=pg_temp.id('n1','pel')::text),'N1 hasil revisi 1 menyimpan baris Pelontar apa adanya (sistem -1, nilai 21.700,67)');
select pg_temp.ok((select (pg_temp.retry('n1','krn-n1-a'))=r from n1r where r->>'err' is null),'N1 kirim ulang kunci yang sama: jawaban sama, tidak ada koreksi kedua');
-- revisi lanjutan membaca baris minus dari keadaan koreksi terakhir
create temp table n1r2 as select pg_temp.act('n1','{"chl":1200,"krg":5}','krn-n1-b') r;grant all on n1r2 to public;
select pg_temp.ok((select (r->>'revision')::int=2 and (r->>'applied')::int=2 from n1r2) and pg_temp.sq('n1','chl')=1200 and pg_temp.sq('n1','krg')=5,'N1 revisi 2 (Chlorhexidine 1200, krg 5) tersimpan');
select pg_temp.ok((select r->>'revision'='2' and pg_temp.snap('n1','pel')=a.pel and pg_temp.snap('n1','min')=a.mn from n1a a,n1r2) and pg_temp.beda('n1')=0 and pg_temp.unbalanced()=0,'N1 revisi 2: baris minus tetap sama persis, stok = lapisan');
select pg_temp.ok((select r->>'revision'='2' and abs((pg_temp.g('n1','170001')-pg_temp.n(a.g,'170001'))-(pg_temp.lvall('n1')-a.lv))<=0.01 from n1a a,n1r2),'N1 revisi 2: akun persediaan mengikuti nilai lapisan (batas pembulatan 1 sen)');

-- ═════════ N2 baris minus yang DIUBAH: hanya baris itu tertahan, dengan alasan yang menyebut minus ═════════
select pg_temp.neg('n2','[{"c":"pel","layers":[[2,100]],"out":3,"count":0},{"c":"min","layers":[[1,100]],"out":3,"count":3},{"c":"nol","count":5,"buy":40},{"c":"a","layers":[[10,100]],"count":12}]');
create temp table n2a as select pg_temp.gall('n2') g,pg_temp.lvall('n2') lv,pg_temp.snap('n2','pel') pel,pg_temp.snap('n2','min') mn;grant all on n2a to public;
create temp table n2p as select pg_temp.pva('n2','{"pel":2,"min":4,"a":11}') p;grant all on n2p to public;
select pg_temp.ok((select (p->>'applied')::int=1 and pg_temp.blocked_names(p)='Barang n2.min,Barang n2.pel' from n2p),'N2 dua baris minus yang diubah tertahan, baris a tetap diterapkan');
select pg_temp.ok((select pg_temp.blk(p,'n2','pel') like 'Stok sistem barang ini minus (-1) %Penyesuaian Persediaan%' and pg_temp.blk(p,'n2','min') like 'Stok sistem barang ini minus (-2) %Penyesuaian Persediaan%' from n2p),'N2 alasan menyebut angka minus dan jalan keluar Penyesuaian Persediaan (bukan "lapisan sudah terpakai")');
create temp table n2r as select pg_temp.act('n2','{"pel":2,"min":4,"a":11}','krn-n2-a') r;grant all on n2r to public;
select pg_temp.ok((select (r->>'applied')::int=1 and jsonb_array_length(r->'blocked')=2 and pg_temp.snap('n2','pel')=a.pel and pg_temp.snap('n2','min')=a.mn from n2r,n2a a) and pg_temp.sq('n2','a')=11,'N2 simpan: a 12 -> 11, dua baris minus tidak tersentuh');
select pg_temp.ok((select r->>'applied'='1' and pg_temp.g('n2','170001')-pg_temp.n(a.g,'170001')=-100 and pg_temp.lvall('n2')-a.lv=-100 from n2a a,n2r) and pg_temp.beda('n2')=0 and pg_temp.unbalanced()=0,'N2 kekekalan: akun persediaan -100 = lapisan -100');
select pg_temp.ok(pg_temp.pve('n2','{"min":4}') like 'Koreksi tidak bisa disimpan: semua baris yang diubah tertahan. Barang n2.min: Stok sistem barang ini minus (-2)%','N2 hanya baris minus yang diubah: ditolak dengan nama barang dan alasannya');
select pg_temp.ok(pg_temp.pve('n2','{"nol":4}')='OK','N2 batas: stok sistem 0 (bukan minus) tetap boleh dikoreksi');

-- jalan keluar yang disebut pesan benar-benar bisa dipakai: Penyesuaian Persediaan untuk barang bersistem minus sesudah SO
select public.post_inventory_adjustment_atomic('krn-n2-jalan',pg_temp.wa(),pg_temp.today(),'temuan','fiktif',jsonb_build_array(jsonb_build_object('item_id',pg_temp.id('n2','pel'),'qty_baru',2),jsonb_build_object('item_id',pg_temp.id('n2','min'),'qty_baru',4))) is not null;
select pg_temp.ok(pg_temp.sq('n2','pel')=2 and pg_temp.lq('n2','pel')=2 and pg_temp.sq('n2','min')=4 and pg_temp.lq('n2','min')=4 and pg_temp.unbalanced()=0,'N2 jalan keluar: Penyesuaian Persediaan membetulkan kedua barang minus (0 -> 2, 3 -> 4), stok = lapisan');

-- ═════════ N3 dikunci saat minus, barang masuk sebelum posting (lapisan hasil SO utuh): tetap satu aturan, baris tertahan ═════════
select pg_temp.neg('n3','[{"c":"m","layers":[[1,100]],"out":2,"count":3,"in":[6,100]},{"c":"a","layers":[[10,100]],"count":12}]');
select pg_temp.ok(pg_temp.sis('n3','m')=-1 and pg_temp.sq('n3','m')=9 and (select qty_in=4 from public.stock_layers where source='opname' and source_ref=pg_temp.ref('n3') and item_id=pg_temp.id('n3','m')),'N3 prasyarat: sistem -1 saat dikunci, stok 9, lapisan SO utuh 4');
select pg_temp.ok((select (p->>'applied')::int=1 and pg_temp.blk(p,'n3','m') like 'Stok sistem barang ini minus (-1)%' from pg_temp.pva('n3','{"m":2,"a":11}') p),'N3 baris minus tertahan walau lapisannya utuh; a diterapkan');

-- ═════════ N4 angka sumber yang benar-benar rusak tetap menolak seluruh dokumen ═════════
select pg_temp.neg('n4','[{"c":"pel","layers":[[2,100]],"out":3,"count":0},{"c":"a","layers":[[10,100]],"count":12},{"c":"b","layers":[[10,100]],"count":8}]');
select pg_temp.ok(pg_temp.rusak('n4','select 1','{"a":11}')='OK 1/0','N4 dasar: dokumen utuh lolos');
select pg_temp.ok(pg_temp.rusak('n4','update opname_result_items set selisih=2 where result_id=''%RID%'' and item_id=pg_temp.id(''n4'',''pel'')','{"a":11}') like 'Angka sumber tidak konsisten%','N4 selisih baris minus tidak cocok: ditolak');
select pg_temp.ok(pg_temp.rusak('n4','update opname_result_items set qty_sistem=-2 where result_id=''%RID%'' and item_id=pg_temp.id(''n4'',''pel'')','{"a":11}') like 'Angka sumber tidak konsisten%','N4 stok sistem minus diubah tanpa selisih: ditolak');
select pg_temp.ok(pg_temp.rusak('n4','update opname_result_items set selisih=3 where result_id=''%RID%'' and item_id=pg_temp.id(''n4'',''b'')','{"a":11}') like 'Angka sumber tidak konsisten%','N4 selisih baris biasa tidak cocok: ditolak');
select pg_temp.ok(pg_temp.rusak('n4','update opname_result_items set qty_sistem=''NaN'',selisih=''NaN'' where result_id=''%RID%'' and item_id=pg_temp.id(''n4'',''pel'')','{"a":11}') like 'Angka sumber tidak konsisten%','N4 stok sistem NaN: ditolak');
select pg_temp.ok(pg_temp.rusak('n4','update opname_result_items set qty_sistem=''-Infinity'',selisih=''Infinity'' where result_id=''%RID%'' and item_id=pg_temp.id(''n4'',''pel'')','{"a":11}') like 'Angka sumber tidak konsisten%','N4 stok sistem minus tak hingga: ditolak');
select pg_temp.ok(pg_temp.rusak('n4','update opname_result_items set qty_fisik=-1,qty_sistem=-2 where result_id=''%RID%'' and item_id=pg_temp.id(''n4'',''pel'')','{"a":11,"pel":0}') like 'Angka sumber tidak konsisten%','N4 fisik minus (selisih tetap cocok): ditolak');
select pg_temp.ok(pg_temp.rusak('n4','delete from stock_moves where source=''opname'' and source_ref=''%REF%'' and item_id=pg_temp.id(''n4'',''pel'')','{"a":11}') like 'Bukti mutasi sumber tidak lengkap%','N4 mutasi baris minus hilang: ditolak');
select pg_temp.ok(pg_temp.rusak('n4','update stock_moves set qty=2 where source=''opname'' and source_ref=''%REF%'' and item_id=pg_temp.id(''n4'',''pel'')','{"a":11}') like 'Nilai mutasi sumber tidak konsisten%','N4 jumlah mutasi baris minus berbeda: ditolak');
select pg_temp.ok(pg_temp.rusak('n4','update stock_moves set unit_cost=unit_cost+1 where source=''opname'' and source_ref=''%REF%'' and item_id=pg_temp.id(''n4'',''pel'')','{"a":11}') like 'Nilai jurnal dan stok sumber tidak cocok%','N4 modal mutasi baris minus berbeda dari jurnal: ditolak');

-- ═════════ N5 beban karyawan aktif pada dokumen yang punya baris minus ═════════
select pg_temp.neg('n5','[{"c":"pel","sell":0,"layers":[[2,100]],"out":3,"count":0},{"c":"k","sell":150,"layers":[[10,100]],"count":5},{"c":"q","sell":0,"count":5}]');
select public.charge_opname_variance_to_employees(pg_temp.rid('n5'),jsonb_build_array(jsonb_build_object('employee_id','5c400000-0000-4000-8000-000000000001','amount',750)),'Uji N5',gen_random_uuid()) is not null;
select pg_temp.ok(pg_temp.rusak('n5','select 1','{"q":6}')='OK 1/0','N5 beban aktif: baris yang tidak berdampak tetap boleh dikoreksi walau ada baris minus');
select pg_temp.ok((select (p->>'applied')::int=1 and pg_temp.blk(p,'n5','pel') like 'Stok sistem barang ini minus%' and pg_temp.blk(p,'n5','k') like '%Batalkan beban karyawan dulu%' from pg_temp.pva('n5','{"q":6,"pel":1,"k":6}') p),'N5 baris minus tertahan dengan alasan minus, baris k tertahan karena beban');
select pg_temp.ok((select pg_temp.act('n5','{"q":6}','krn-n5-a')->>'applied')='1' and (public.opname_variance_charge_basis(pg_temp.rid('n5'))->>'jual_kurang')::numeric=750,'N5 simpan dengan beban aktif: tersimpan, dasar beban karyawan tetap 750');

-- ═════════ N6 penyesuaian persediaan: aturan yang sama ═════════
select pg_temp.neg('n6','[{"c":"pel","buy":70,"layers":[[2,100]],"out":3,"count":0},{"c":"min","buy":70,"layers":[[1,100]],"out":3,"count":3},{"c":"a","buy":70,"layers":[[10,100]],"count":12},{"c":"b","layers":[[10,100]],"count":8}]','adjustment');
select pg_temp.ok(pg_temp.kd('n6')='adjustment' and pg_temp.sis('n6','pel')=-1 and pg_temp.sis('n6','min')=-2,'N6 prasyarat: penyesuaian dengan dua baris bersistem minus');
create temp table n6a as select pg_temp.gall('n6') g,pg_temp.lvall('n6') lv,pg_temp.snap('n6','pel') pel,pg_temp.snap('n6','min') mn;grant all on n6a to public;
create temp table n6r as select pg_temp.act('n6','{"a":11,"b":7,"min":5}','krn-n6-a') r;grant all on n6r to public;
select pg_temp.ok((select (r->>'applied')::int=2 and pg_temp.blk(r,'n6','min') like 'Stok sistem barang ini minus (-2)%' and pg_temp.snap('n6','pel')=a.pel and pg_temp.snap('n6','min')=a.mn from n6r,n6a a) and pg_temp.sq('n6','a')=11 and pg_temp.sq('n6','b')=7,'N6 penyesuaian: a dan b tersimpan, baris minus yang diubah tertahan, keduanya tidak tersentuh');
select pg_temp.ok((select r->>'applied'='2' and pg_temp.g('n6','170001')-pg_temp.n(a.g,'170001')=pg_temp.lvall('n6')-a.lv and pg_temp.lvall('n6')-a.lv=-200 from n6a a,n6r) and pg_temp.beda('n6')=0 and pg_temp.unbalanced()=0,'N6 kekekalan: akun persediaan = lapisan = -200, stok = lapisan');

-- ═════════ N7 gudang RETAIL dan baris minus yang sesudah SO minus lagi ═════════
create or replace function pg_temp.wa() returns uuid language sql as $$select '5c300000-0000-4000-8000-000000000002'::uuid$$;
select pg_temp.neg('n7','[{"c":"pel","layers":[[2,100]],"out":3,"count":0},{"c":"a","layers":[[10,100]],"count":12}]');
select pg_temp.sale('n7','pel',4);
select pg_temp.ok(pg_temp.sq('n7','pel')=-4 and (select pg_temp.act('n7','{"a":13}','krn-n7-a')->>'applied')='1' and pg_temp.sq('n7','a')=13 and pg_temp.sq('n7','pel')=-4,'N7 RETAIL: baris minus yang terjual lagi sampai -4 tidak menghalangi koreksi lebih 12 -> 13');
create or replace function pg_temp.wa() returns uuid language sql as $$select '5c300000-0000-4000-8000-000000000001'::uuid$$;

-- ═════════ N8 hak akses tidak berubah ═════════
select pg_temp.ok(not has_function_privilege('authenticated','public.stock_correction_plan(text,uuid,jsonb)','EXECUTE') and not has_function_privilege('anon','public.stock_correction_plan(text,uuid,jsonb)','EXECUTE') and not has_function_privilege('service_role','public.stock_correction_plan(text,uuid,jsonb)','EXECUTE'),'N8 perencana koreksi tetap tertutup untuk peran klien');
select pg_temp.ok((select prosecdef and proconfig::text like '%search_path=%' from pg_proc where oid='public.stock_correction_plan(text,uuid,jsonb)'::regprocedure),'N8 perencana tetap SECURITY DEFINER dengan search_path terkunci');

do $akhir$ declare n int:=(select count(*) from gagal);begin if n>0 then raise exception 'N gagal: % asersi',n;end if;end $akhir$;
rollback;
