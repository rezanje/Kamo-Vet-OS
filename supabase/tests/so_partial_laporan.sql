-- SO-PARTIAL-LAPORAN (migrasi *_so_partial_laporan): fictional fixtures in disposable PostgreSQL only; everything rolls back.
-- SO SEBAGIAN = laporan saja: simpan hitungan + laporan selisih di tabel terpisah (opname_laporan / _revisi / _items), TIDAK menyentuh stok, lapisan, mutasi, jurnal, HPP,
-- pendapatan/beban, faktur selisih, tagihan karyawan, nomor OPR, opname_results. Revisi kekal; hanya Owner mengubah/membatalkan; seri nomor bukti LSP terpisah; nilai HPP/jual hanya Owner+Finance.
-- Pencatat lulus/gagal (BP_PASS / BP_FAIL): saat RED semua kasus gagal tercantum. Akhir berkas: galat bila ada yang gagal.
begin;
create temp table rec(label text,pass boolean);grant all on rec to public;
create function pg_temp.ok(value boolean, label text) returns void language plpgsql as $$begin
 insert into rec values(label,value is not distinct from true);
 raise notice '%',case when value is not distinct from true then 'BP_PASS '||label else 'BP_FAIL '||label end;end$$;
create function pg_temp.reject(stmt text, expected text, label text) returns void language plpgsql as $$
declare failed boolean:=false;msg text;begin
 begin execute stmt;exception when others then failed:=true;msg:=sqlerrm;end;
 perform pg_temp.ok(failed and position(expected in coalesce(msg,''))>0,label||case when failed then ' [galat: '||left(msg,120)||']' else ' [TIDAK ditolak]' end);
end$$;
create function pg_temp.as_(uid text) returns void language plpgsql as $$begin
 perform set_config('request.jwt.claim.sub',uid,true);perform set_config('request.jwt.claims','{"role":"authenticated"}',true);end$$;
create function pg_temp.today() returns date language sql as $$select (now() at time zone 'Asia/Jakarta')::date$$;

-- consultasi dinamis: pada rantai TANPA kandidat objek baru belum ada; kegagalan = false (RED mencantumkan semua kasus gagal)
create function pg_temp.qb(q text) returns boolean language plpgsql as $$declare v boolean;begin execute q into v;return coalesce(v,false);exception when others then return false;end$$;
create function pg_temp.qn(q text) returns bigint language plpgsql as $$declare v bigint;begin execute q into v;return coalesce(v,-1);exception when others then return -1;end$$;
-- ── fixtures ────────────────────────────────────────────────────────────────────────────────
insert into auth.users(id,raw_user_meta_data) values
 ('a5100000-0000-4000-8000-000000000001','{"full_name":"PG owner"}'),('a5100000-0000-4000-8000-000000000002','{"full_name":"PG staf kasir"}'),
 ('a5100000-0000-4000-8000-000000000003','{"full_name":"PG admin online"}'),('a5100000-0000-4000-8000-000000000004','{"full_name":"PG staf cabang lain"}'),
 ('a5100000-0000-4000-8000-000000000005','{"full_name":"PG admin"}'),('a5100000-0000-4000-8000-000000000006','{"full_name":"PG finance"}'),
 ('a5100000-0000-4000-8000-000000000007','{"full_name":"PG dokter"}'),('a5100000-0000-4000-8000-000000000008','{"full_name":"PG owner nonaktif"}');
update profiles set role='OWNER',is_active=true where id='a5100000-0000-4000-8000-000000000001';
update profiles set role='STAFF',is_active=true where id in('a5100000-0000-4000-8000-000000000002','a5100000-0000-4000-8000-000000000004');
update profiles set role='ADMIN_ONLINE',is_active=true where id='a5100000-0000-4000-8000-000000000003';
update profiles set role='ADMIN',is_active=true where id='a5100000-0000-4000-8000-000000000005';
update profiles set role='FINANCE',is_active=true where id='a5100000-0000-4000-8000-000000000006';
update profiles set role='DOCTOR',is_active=true where id='a5100000-0000-4000-8000-000000000007';
update profiles set role='OWNER',is_active=false where id='a5100000-0000-4000-8000-000000000008';
insert into role_capabilities(role,all_branches,create_accounts) values('STAFF',false,false),('ADMIN',false,false),('FINANCE',false,false),('DOCTOR',false,false) on conflict(role) do update set all_branches=false;
insert into role_modules(role,module_id) values('STAFF','pos'),('ADMIN','pos') on conflict do nothing;
insert into branches(id,code,name,type) values('a5200000-0000-4000-8000-000000000001','PGA','PG klinik A','KLINIK'),('a5200000-0000-4000-8000-000000000002','PGB','PG petshop B','PETSHOP');
insert into warehouses(id,branch_id,code,name,type) values('a5300000-0000-4000-8000-000000000001','a5200000-0000-4000-8000-000000000001','PGWA','PG gudang A','VET'),
 ('a5300000-0000-4000-8000-000000000002','a5200000-0000-4000-8000-000000000002','PGWB','PG gudang B','RETAIL');
insert into user_branches(user_id,branch_id) values('a5100000-0000-4000-8000-000000000002','a5200000-0000-4000-8000-000000000001'),('a5100000-0000-4000-8000-000000000003','a5200000-0000-4000-8000-000000000001'),
 ('a5100000-0000-4000-8000-000000000004','a5200000-0000-4000-8000-000000000002'),('a5100000-0000-4000-8000-000000000005','a5200000-0000-4000-8000-000000000001'),
 ('a5100000-0000-4000-8000-000000000006','a5200000-0000-4000-8000-000000000001'),('a5100000-0000-4000-8000-000000000007','a5200000-0000-4000-8000-000000000001');
insert into coa_accounts(code,name,type,normal_balance,is_header,is_active) values('170001','Persediaan fiktif','ASET','D',false,true),('720010','Beban selisih stok fiktif','BEBAN','D',false,true),
 ('810004','Pendapatan lain-lain fiktif','PENDAPATAN','K',false,true),('182001','Kasbon karyawan fiktif','ASET','D',false,true) on conflict(code) do update set is_active=true,is_header=false;
update accounting_locks set closed_until=null;
-- Paritas hosted: Supabase memberi authenticated hak tabel lewat default privileges; rantai native tidak.
grant select,insert,update,delete on public.opname_counts,public.opname_order_items,public.opname_orders,public.opname_results to authenticated;

create temp table it(code text primary key,id uuid);grant all on it to public;
create temp table res(name text primary key,r jsonb);grant all on res to public;
create temp table ords(label text primary key,id uuid);grant all on ords to public;
create temp table seq(n int);insert into seq values(0);grant all on seq to public;
create function pg_temp.iid(c text) returns uuid language sql as $$select id from it where code=c$$;
create function pg_temp.wa() returns uuid language sql as $$select 'a5300000-0000-4000-8000-000000000001'::uuid$$;
create function pg_temp.owner() returns text language sql as $$select 'a5100000-0000-4000-8000-000000000001'$$;
create function pg_temp.staf() returns text language sql as $$select 'a5100000-0000-4000-8000-000000000002'$$;
create function pg_temp.mk(c text,sell numeric default 1000,buy numeric default 0) returns void language plpgsql as $$begin
 insert into it values(c,gen_random_uuid());
 insert into public.items(id,code,name,unit,item_type,buy_price,sell_price) values(pg_temp.iid(c),'PG-'||c,'Barang '||c,'PCS','Persediaan',buy,sell);end$$;
-- Lapisan awal "lama" (10 hari lalu): tidak dianggap bergerak sesudah SO dimulai (SO dibuat 2 hari lalu).
create function pg_temp.lay(c text,qty numeric,cost numeric,daysago int default 5) returns void language plpgsql as $$begin
 update seq set n=n+1;
 perform public.stock_in_fifo(pg_temp.wa(),pg_temp.iid(c),qty,cost,'fixture','FX-'||c||'-'||(select n from seq),pg_temp.today()-daysago,null);
 update public.stock_moves set created_at=now()-interval '10 days' where item_id=pg_temp.iid(c) and source='fixture';end$$;
create function pg_temp.mkl(c text,qty numeric,cost numeric default 100) returns void language plpgsql as $$begin
 perform pg_temp.mk(c);perform pg_temp.lay(c,qty,cost);end$$;
create function pg_temp.sq(c text) returns numeric language sql as $$select coalesce((select qty from public.stock where warehouse_id=pg_temp.wa() and item_id=pg_temp.iid(c)),0)$$;
create function pg_temp.ord(label text) returns uuid language plpgsql as $$
declare oid uuid:=gen_random_uuid();begin
 insert into public.opname_orders(id,no_opname,warehouse_id,penanggung_jawab,created_at) values(oid,'OPO.PG.'||label,pg_temp.wa(),'Penghitung fiktif',now()-interval '2 days');
 insert into ords values(label,oid);return oid;end$$;
create function pg_temp.oid(label text) returns uuid language sql as $$select id from ords where label=$1$$;
-- SO SEBAGIAN seperti aplikasi (buatPerintah): perintah lalu daftar barang (opname_order_items)
create function pg_temp.ordp(label text,codes text[]) returns uuid language plpgsql as $$
declare o uuid:=pg_temp.ord(label);c text;begin
 foreach c in array codes loop insert into public.opname_order_items(order_id,item_id) values(o,pg_temp.iid(c));end loop;return o;end$$;
-- Kunci seperti aplikasi (kunciBaris): qty_sistem ngawur ditimpa server
create function pg_temp.lock(label text,c text,qty numeric) returns void language plpgsql as $$begin
 insert into public.opname_counts(order_id,item_id,qty_fisik,qty_sistem,locked_by) values(pg_temp.oid(label),pg_temp.iid(c),qty,999999,pg_temp.owner()::uuid)
  on conflict(order_id,item_id) do nothing;end$$;
create function pg_temp.cnt(counts jsonb) returns jsonb language sql as $$
 select coalesce(jsonb_object_agg(pg_temp.iid(k)::text,v),'{}'::jsonb) from jsonb_each(counts) e(k,v)$$;
create function pg_temp.post(label text,counts jsonb default '{}',uid text default null,d date default null) returns jsonb language plpgsql as $$
declare o uuid:=coalesce(pg_temp.oid(label),pg_temp.ord(label));r jsonb;begin
 perform pg_temp.as_(coalesce(uid,pg_temp.owner()));
 r:=public.post_opname_atomic(o,coalesce(d,pg_temp.today()),pg_temp.cnt(counts));
 insert into res values(label,r||jsonb_build_object('order_id',o)) on conflict(name) do update set r=excluded.r;return r;end$$;
-- 'OK' atau SQLSTATE|pesan; sub-transaksi dibatalkan (tidak ada efek)
create function pg_temp.tryps(label text,counts jsonb default '{}',uid text default null,d date default null) returns text language plpgsql as $$
declare st text;begin
 begin perform pg_temp.post(label,counts,uid,d);raise exception 'TRY_OK';
 exception when others then get stacked diagnostics st=returned_sqlstate;return case when sqlerrm='TRY_OK' then 'OK' else st||'|'||sqlerrm end;end;end$$;
create function pg_temp.rid(label text) returns uuid language sql as $$select (r->>'result_id')::uuid from res where name=label$$;
create function pg_temp.ref(label text) returns text language sql as $$select r->>'no_hasil' from res where name=label$$;
-- sakelar lewat SQL dinamis dalam sub-transaksi: pada rantai TANPA kandidat tabel tidak ada (RED tidak menghentikan berkas)
create function pg_temp.gate(on_ boolean,why text default 'uji pagar fiktif') returns text language plpgsql as $$
begin
 begin execute format('update public.opname_partial_gate set enabled=%L,note=%L',on_,why);return 'OK';
 exception when others then return sqlerrm;end;end$$;
-- sidik utuh semua tabel jalur uang/stok/opname (untuk membuktikan 'tidak ada efek')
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
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.stock_document_issue_proofs t),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.stock_document_corrections t)))$$;
create function pg_temp.nopr() returns text language sql as $$select public.opname_posting_number('OPR',pg_temp.today())$$;
create function pg_temp.jn() returns int language sql as $$select count(*)::int from public.journal_entries where source='opname'$$;
-- sebagai peran klien (authenticated) dalam sub-transaksi; mengembalikan 'OK' atau pesan galat
create function pg_temp.cl(stmt text,uid text default null) returns text language plpgsql as $$
declare m text:='OK';begin
 perform pg_temp.as_(coalesce(uid,pg_temp.staf()));
 begin set local role authenticated;execute stmt;exception when others then m=sqlerrm;end;
 reset role;return m;end$$;

-- sama seperti cl tetapi efek SELALU dibatalkan (sub-transaksi): untuk percobaan yang berhasil namun tidak boleh tertinggal
create function pg_temp.clr(stmt text,uid text default null) returns text language plpgsql as $$
declare m text;begin
 perform pg_temp.as_(coalesce(uid,pg_temp.staf()));
 begin set local role authenticated;execute stmt;raise exception 'TRY_OK';
 exception when others then m=sqlerrm;end;
 reset role;return case when m='TRY_OK' then 'OK' else m end;end$$;
-- Penyimpan hasil tindakan: PostgreSQL boleh mengevaluasi subquery tak berkorelasi SEBELUM fungsi volatil dalam satu ekspresi, jadi tindakan dan
-- pembacaan keadaan dipisah menjadi dua pernyataan (tindakan: select pg_temp.st(k, ...); lalu pembacaan memakai pg_temp.gv(k)).
create temp table cr(k text primary key,v text);grant all on cr to public;
create function pg_temp.st(k text,v text) returns void language sql as $$insert into cr values(k,v) on conflict(k) do update set v=excluded.v$$;
create function pg_temp.gv(k text) returns text language sql as $$select v from cr where cr.k=$1$$;
-- MSG: pesan resmi (kode + kalimat untuk staf)
create function pg_temp.msg() returns text language sql as $$select 'OPNAME_PARTIAL_LAPORAN: SO partial hanya laporan; tidak bisa disimpan sebagai penyesuaian stok. Gunakan SO global untuk penyesuaian.'$$;

-- ═════════ pembantu khusus laporan ═════════
-- peta md5 seluruh tabel (public + clinic_private) kecuali yang sengaja boleh berubah: dipakai untuk membuktikan "tidak ada efek lain"
create function pg_temp.dbmap() returns jsonb language plpgsql as $$
declare r record;m jsonb:='{}';v text;begin
 for r in select n.nspname s,c.relname t from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' and n.nspname in('public','clinic_private') order by 1,2 loop
  execute format('select md5(coalesce(string_agg(x::text,''|'' order by x::text),'''')) from %I.%I x',r.s,r.t) into v;
  m:=m||jsonb_build_object(r.s||'.'||r.t,v);
 end loop;return m;end$$;
create function pg_temp.dbdiff(a jsonb,b jsonb) returns text language sql as $$
 select coalesce(string_agg(k,',' order by k),'') from (select k from jsonb_object_keys(a||b) k where a->k is distinct from b->k) x$$;
create temp table maps(k text primary key,v jsonb);grant all on maps to public;
create function pg_temp.mapset(k text) returns void language sql as $$insert into maps values(k,pg_temp.dbmap()) on conflict(k) do update set v=excluded.v$$;
create function pg_temp.mapdiff(k text) returns text language sql as $$select pg_temp.dbdiff((select v from maps where maps.k=$1),pg_temp.dbmap())$$;
-- tabel yang BOLEH berubah saat simpan/ubah/batal laporan
create function pg_temp.ok_changed(d text,extra text default '') returns boolean language sql as $$
 select not exists(select 1 from unnest(string_to_array(d,',')) x where x<>'' and x not in('public.opname_counts','public.opname_count_baselines','public.opname_orders','public.opname_laporan','public.opname_laporan_revisi','public.opname_laporan_items','public.activity_log','public.opname_count_log') and x<>all(string_to_array(extra,',')))$$;
-- panggilan RPC sebagai peran klien: 'OK|<jsonb>' atau 'ERR|<sqlstate>|<pesan>'; efek tetap (rp) atau selalu dibatalkan (rpr)
create function pg_temp.rp(stmt text,uid text) returns text language plpgsql as $$
declare v text;st text;begin
 perform pg_temp.as_(uid);
 begin set local role authenticated;execute 'select ('||stmt||')::text' into v;reset role;return 'OK|'||v;
 exception when others then get stacked diagnostics st=returned_sqlstate;reset role;return 'ERR|'||st||'|'||sqlerrm;end;end$$;
create function pg_temp.rpr(stmt text,uid text) returns text language plpgsql as $$
declare v text;st text;begin
 perform pg_temp.as_(uid);
 begin set local role authenticated;execute 'select ('||stmt||')::text' into v;reset role;raise exception 'TRY_OK';
 exception when others then get stacked diagnostics st=returned_sqlstate;reset role;return case when sqlerrm='TRY_OK' then 'OK|'||coalesce(v,'') else 'ERR|'||st||'|'||sqlerrm end;end;end$$;
create function pg_temp.j(t text) returns jsonb language sql as $$select case when t like 'OK|%' and substr(t,4) ~ '^[\[{]' then substr(t,4)::jsonb end$$;
create function pg_temp.sv(label text,counts jsonb default '{}',uid text default null,d date default null) returns text language sql as $$
 select pg_temp.rp(format('public.simpan_opname_laporan(%L,%L,%L::jsonb)',pg_temp.oid(label),coalesce(d,pg_temp.today()),pg_temp.cnt(counts)::text),coalesce(uid,pg_temp.owner()))$$;
create function pg_temp.svr(label text,counts jsonb default '{}',uid text default null,d date default null) returns text language sql as $$
 select pg_temp.rpr(format('public.simpan_opname_laporan(%L,%L,%L::jsonb)',pg_temp.oid(label),coalesce(d,pg_temp.today()),pg_temp.cnt(counts)::text),coalesce(uid,pg_temp.owner()))$$;
create function pg_temp.lid(label text) returns uuid language plpgsql as $$declare v uuid;begin execute 'select id from public.opname_laporan where order_id=$1' into v using pg_temp.oid(label);return v;exception when others then return null;end$$;
-- ubah: counts = {kode: qty}
create function pg_temp.ub(label text,counts jsonb,alasan text,uid text default null) returns text language sql as $$
 select pg_temp.rp(format('public.ubah_opname_laporan(%L,%L::jsonb,%L)',pg_temp.lid(label),pg_temp.cnt(counts)::text,alasan),coalesce(uid,pg_temp.owner()))$$;
create function pg_temp.ubr(label text,counts jsonb,alasan text,uid text default null) returns text language sql as $$
 select pg_temp.rpr(format('public.ubah_opname_laporan(%L,%L::jsonb,%L)',pg_temp.lid(label),pg_temp.cnt(counts)::text,alasan),coalesce(uid,pg_temp.owner()))$$;
create function pg_temp.bt(label text,alasan text,uid text default null) returns text language sql as $$
 select pg_temp.rp(format('public.batalkan_opname_laporan(%L,%L)',pg_temp.lid(label),alasan),coalesce(uid,pg_temp.owner()))$$;
create function pg_temp.btr(label text,alasan text,uid text default null) returns text language sql as $$
 select pg_temp.rpr(format('public.batalkan_opname_laporan(%L,%L)',pg_temp.lid(label),alasan),coalesce(uid,pg_temp.owner()))$$;
create function pg_temp.bc(label text,uid text default null,rev int default null) returns text language sql as $$
 select pg_temp.rpr(format('public.baca_opname_laporan(%L,null,%L)',pg_temp.lid(label),rev),coalesce(uid,pg_temp.owner()))$$;
-- ambil nilai kolom dari tabel baru lewat SQL dinamis (RED: tabel belum ada -> null)
create function pg_temp.qt(q text) returns text language plpgsql as $$declare v text;begin execute q into v;return v;exception when others then return null;end$$;
create function pg_temp.itm(label text,code text,rev int,col text) returns text language sql as $$
 select pg_temp.qt(format('select i.%I::text from public.opname_laporan_items i join public.opname_laporan_revisi r on r.id=i.revisi_id join public.opname_laporan l on l.id=r.laporan_id where l.order_id=%L and r.revisi=%s and i.item_id=%L',col,pg_temp.oid(label),rev,pg_temp.iid(code)))$$;
create function pg_temp.hdr(label text,col text) returns text language sql as $$
 select pg_temp.qt(format('select l.%I::text from public.opname_laporan l where l.order_id=%L',col,pg_temp.oid(label)))$$;
create function pg_temp.rev(label text,rev int,col text) returns text language sql as $$
 select pg_temp.qt(format('select r.%I::text from public.opname_laporan_revisi r join public.opname_laporan l on l.id=r.laporan_id where l.order_id=%L and r.revisi=%s',col,pg_temp.oid(label),rev))$$;
create function pg_temp.revmd5(label text,rev int) returns text language sql as $$
 select pg_temp.qt(format('select md5(coalesce(string_agg(i::text,''|'' order by i.item_id),'''')) from public.opname_laporan_items i join public.opname_laporan_revisi r on r.id=i.revisi_id join public.opname_laporan l on l.id=r.laporan_id where l.order_id=%L and r.revisi=%s',pg_temp.oid(label),rev))
  ||'/'||pg_temp.qt(format('select md5(r::text) from public.opname_laporan_revisi r join public.opname_laporan l on l.id=r.laporan_id where l.order_id=%L and r.revisi=%s',pg_temp.oid(label),rev))$$;
create function pg_temp.nrev(label text) returns int language sql as $$
 select coalesce(pg_temp.qt(format('select count(*) from public.opname_laporan_revisi r join public.opname_laporan l on l.id=r.laporan_id where l.order_id=%L',pg_temp.oid(label))),'-1')::int$$;
create function pg_temp.nit(label text) returns int language sql as $$
 select coalesce(pg_temp.qt(format('select count(*) from public.opname_laporan_items i join public.opname_laporan_revisi r on r.id=i.revisi_id join public.opname_laporan l on l.id=r.laporan_id where l.order_id=%L',pg_temp.oid(label))),'-1')::int$$;
create function pg_temp.num(x text) returns numeric language sql as $$select case when x ~ '^-?[0-9.]+$' then x::numeric end$$;
create function pg_temp.near(a numeric,b numeric) returns boolean language sql as $$select a is not null and b is not null and abs(a-b)<=0.011$$;
create function pg_temp.mv(code text,src text,ref text) returns numeric language sql as $$ -- nilai bertanda (qty x unit_cost) mutasi stok
 select coalesce(sum(m.qty*m.unit_cost),0) from public.stock_moves m where m.item_id=pg_temp.iid(code) and m.source=src and m.source_ref=ref$$;
create function pg_temp.sale(c text,q numeric,tag text) returns void language plpgsql as $$begin
 perform public.stock_out_fifo(pg_temp.wa(),pg_temp.iid(c),q,'sale','FX-SALE-'||tag,pg_temp.today());
 update public.stock_moves set created_at=now()+interval '1 hour' where item_id=pg_temp.iid(c) and source_ref='FX-SALE-'||tag;end$$;
create function pg_temp.flags(label text,code text,rev int) returns text language sql as $$
 select pg_temp.qt(format('select (select string_agg(x,'','' order by x) from jsonb_array_elements_text(i.bendera) x) from public.opname_laporan_items i join public.opname_laporan_revisi r on r.id=i.revisi_id join public.opname_laporan l on l.id=r.laporan_id where l.order_id=%L and r.revisi=%s and i.item_id=%L',pg_temp.oid(label),rev,pg_temp.iid(code)))$$;
create function pg_temp.uid(n int) returns text language sql as $$select ('a5100000-0000-4000-8000-00000000000'||n)::text$$;

create function pg_temp.forbidden_changed(d text) returns text language sql as $$
 select coalesce(string_agg(x,',' order by x),'') from unnest(string_to_array(d,',')) x where x in('public.stock','public.stock_layers','public.stock_moves','public.journal_entries','public.journal_lines','public.opname_results','public.opname_result_items','public.opname_posting_receipts','public.sales_invoices','public.sales_invoice_items','public.opname_variance_charges','public.document_numbering','public.coa_accounts','public.items','public.stock_document_issue_proofs','public.stock_document_corrections','public.inventory_costing_settings','public.item_branch_prices','public.item_units','public.profiles')$$;

-- ═════════ L0 objek, ACL, RLS, trigger ═════════
select pg_temp.ok(to_regclass('public.opname_laporan') is not null and to_regclass('public.opname_laporan_revisi') is not null and to_regclass('public.opname_laporan_items') is not null,'L0 tiga tabel laporan ada (opname_laporan, _revisi, _items)');
select pg_temp.ok(pg_temp.qb($q$select bool_and(c.relrowsecurity) and count(*)=3 from pg_class c where c.oid in('public.opname_laporan'::regclass,'public.opname_laporan_revisi'::regclass,'public.opname_laporan_items'::regclass)$q$),'L0 ketiga tabel memakai RLS');
select pg_temp.ok(pg_temp.qb($q$select not exists(select 1 from pg_policy p where p.polrelid in('public.opname_laporan'::regclass,'public.opname_laporan_revisi'::regclass,'public.opname_laporan_items'::regclass) and p.polpermissive)$q$) and to_regclass('public.opname_laporan') is not null,'L0 deny-by-default: tidak ada kebijakan RLS permisif pada tiga tabel (hanya pagar Admin Online restriktif)');
select pg_temp.ok(pg_temp.qb($q$select count(*)=0 from pg_class c,aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a where c.oid in('public.opname_laporan'::regclass,'public.opname_laporan_revisi'::regclass,'public.opname_laporan_items'::regclass) and (a.grantee=0 or a.grantee in(select oid from pg_roles where rolname in('anon','authenticated','service_role')))$q$) and to_regclass('public.opname_laporan') is not null,'L0 tidak ada hak tabel untuk anon/authenticated/service_role/public pada tiga tabel');
select pg_temp.ok(pg_temp.qb($q$select count(*)=3 from pg_trigger t where t.tgrelid in('public.opname_laporan'::regclass,'public.opname_laporan_revisi'::regclass,'public.opname_laporan_items'::regclass) and t.tgname='zz_admin_online_write_fence'$q$),'L0 pagar tulis Admin Online terpasang pada tiga tabel');
select pg_temp.ok(pg_temp.qb($q$select count(*)=3 from pg_policy p where p.polrelid in('public.opname_laporan'::regclass,'public.opname_laporan_revisi'::regclass,'public.opname_laporan_items'::regclass) and p.polname='admin_online_fence_r' and not p.polpermissive$q$),'L0 kebijakan baca restriktif Admin Online pada tiga tabel');
select pg_temp.ok(pg_temp.qb($q$select count(*)=5 from pg_proc p where p.proname in('simpan_opname_laporan','ubah_opname_laporan','batalkan_opname_laporan','baca_opname_laporan','daftar_opname_laporan') and p.prosecdef and array_to_string(p.proconfig,',') like '%search_path=""%' and has_function_privilege('authenticated',p.oid,'EXECUTE') and not has_function_privilege('anon',p.oid,'EXECUTE') and not has_function_privilege('service_role',p.oid,'EXECUTE') and position('admin_online_private.deny_admin_online' in p.prosrc)>0$q$),'L0 lima fungsi klien: SECURITY DEFINER, search_path kosong, EXECUTE hanya authenticated, memanggil deny_admin_online');
select pg_temp.ok(pg_temp.qb($q$select count(*)=3 from pg_proc p where p.proname in('opname_laporan_hitung','opname_laporan_nomor','opname_laporan_akses') and not has_function_privilege('authenticated',p.oid,'EXECUTE') and not has_function_privilege('anon',p.oid,'EXECUTE') and not has_function_privilege('service_role',p.oid,'EXECUTE')$q$),'L0 tiga fungsi privat (hitung, nomor, akses): tanpa EXECUTE untuk klien');
select pg_temp.ok(pg_temp.qb($q$select count(*)>=6 from pg_trigger t where t.tgrelid in('public.opname_laporan'::regclass,'public.opname_laporan_revisi'::regclass,'public.opname_laporan_items'::regclass) and not t.tgisinternal and t.tgname not like 'zz_admin%'$q$),'L0 trigger kekekalan/izin terpasang pada tiga tabel (>=6)');
select pg_temp.ok(pg_temp.qb($q$select position('opname_laporan' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))=0 and position('insert into public.opname_results' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))>0$q$),'L0 post_opname_atomic tidak disentuh');
select pg_temp.ok(pg_temp.qb($q$select exists(select 1 from pg_trigger t where t.tgrelid='public.opname_results'::regclass and t.tgname='a00_opname_partial_fence' and t.tgenabled='O') and exists(select 1 from pg_trigger t where t.tgrelid='public.opname_order_items'::regclass and t.tgname='a00_opname_partial_scope_guard' and t.tgenabled='O')$q$),'L0 pagar #660 dan penjaga daftar (tambal) tetap terpasang dan aktif');
select pg_temp.ok(pg_temp.qb($q$select to_regclass('public.opname_laporan_no_bukti_key') is not null or exists(select 1 from pg_indexes where tablename='opname_laporan' and indexdef ilike '%unique%' and indexdef ilike '%no_bukti%')$q$),'L0 indeks unik pada no_bukti');

-- ═════════ L1 simpan pertama: SO sebagian 3 barang (a kurang, b lebih, c sama dan baru diketik) ═════════
select pg_temp.mk('a',1000,0);select pg_temp.lay('a',6,100,9);select pg_temp.lay('a',4,130,8);
select pg_temp.mk('b',2500,0);select pg_temp.lay('b',6,100,9);select pg_temp.lay('b',4,130,8);
select pg_temp.mkl('c',10,70);select pg_temp.mkl('z',10,50);
do $$begin perform pg_temp.ordp('l1',array['a','b','c']);end$$;
select pg_temp.lock('l1','a',8);select pg_temp.lock('l1','b',14);
select pg_temp.mapset('l1');
create temp table nn2(k text primary key,v text);grant all on nn2 to public;
insert into nn2 values('opr0',pg_temp.nopr());
select pg_temp.st('l1',pg_temp.sv('l1','{"c":10}',pg_temp.owner()));
select pg_temp.ok(pg_temp.gv('l1') like 'OK|%','L1 simpan laporan SO sebagian (Owner): berhasil ['||left(pg_temp.gv('l1'),160)||']');
select pg_temp.ok(coalesce(pg_temp.j(pg_temp.gv('l1'))->>'no_bukti','')~'^LSP\.[0-9]{5}$' and (pg_temp.j(pg_temp.gv('l1'))->>'revisi')='1' and (pg_temp.j(pg_temp.gv('l1'))->>'already_saved')='false','L1 kuitansi: nomor bukti seri LSP.00001, revisi 1, already_saved=false');
select pg_temp.ok(pg_temp.hdr('l1','no_bukti')=pg_temp.j(pg_temp.gv('l1'))->>'no_bukti' and pg_temp.hdr('l1','status')='aktif' and pg_temp.hdr('l1','revisi_terakhir')='1','L1 header laporan: status aktif, revisi_terakhir 1, nomor bukti sama dengan kuitansi');
select pg_temp.ok((select status::text from public.opname_orders where id=pg_temp.oid('l1'))='Selesai','L1 perintah menjadi Selesai (hitungan terkunci; laporan di tabel terpisah)');
select pg_temp.ok(pg_temp.nrev('l1')=1 and pg_temp.rev('l1',1,'jenis')='simpan' and pg_temp.rev('l1',1,'alasan') is null and pg_temp.rev('l1',1,'disimpan_oleh')=pg_temp.owner() and pg_temp.nit('l1')=3,'L1 revisi 1: jenis simpan, tanpa alasan, penyimpan = Owner, 3 baris barang');
select pg_temp.ok((select count(*) from public.opname_counts where order_id=pg_temp.oid('l1'))=3 and (select qty_fisik from public.opname_counts where order_id=pg_temp.oid('l1') and item_id=pg_temp.iid('c'))=10 and (select locked_by from public.opname_counts where order_id=pg_temp.oid('l1') and item_id=pg_temp.iid('c'))=pg_temp.owner()::uuid,'L1 hitungan yang hanya diketik (c) ikut tersimpan sebagai hitungan terkunci oleh penyimpan (seperti posting)');
select pg_temp.ok(pg_temp.num(pg_temp.itm('l1','a',1,'qty_sistem'))=10 and pg_temp.num(pg_temp.itm('l1','a',1,'qty_fisik'))=8 and pg_temp.num(pg_temp.itm('l1','a',1,'selisih'))=-2 and pg_temp.num(pg_temp.itm('l1','a',1,'stok_saat_simpan'))=10,'L1 barang a: sistem 10, fisik 8, selisih -2, stok saat simpan 10');
select pg_temp.ok(pg_temp.num(pg_temp.itm('l1','b',1,'selisih'))=4 and pg_temp.num(pg_temp.itm('l1','c',1,'selisih'))=0 and pg_temp.num(pg_temp.itm('l1','c',1,'qty_fisik'))=10,'L1 barang b selisih +4, barang c selisih 0');
select pg_temp.ok(pg_temp.near(pg_temp.num(pg_temp.itm('l1','a',1,'nilai_hpp')),-200) and pg_temp.near(pg_temp.num(pg_temp.itm('l1','a',1,'hpp_satuan')),100),'L1 HPP kurang a: FIFO 2 x lapisan pertama Rp100 = -Rp200 (satuan 100)');
select pg_temp.ok(pg_temp.near(pg_temp.num(pg_temp.itm('l1','b',1,'nilai_hpp')),448) and pg_temp.near(pg_temp.num(pg_temp.itm('l1','b',1,'hpp_satuan')),112),'L1 HPP lebih b: rata-rata lapisan (6x100+4x130)/10 = 112 x 4 = Rp448');
select pg_temp.ok(pg_temp.near(pg_temp.num(pg_temp.itm('l1','a',1,'nilai_jual')),-2000) and pg_temp.near(pg_temp.num(pg_temp.itm('l1','b',1,'nilai_jual')),10000) and pg_temp.near(pg_temp.num(pg_temp.itm('l1','b',1,'harga_jual')),2500),'L1 nilai jual: a -2 x 1000 = -2000; b +4 x 2500 = 10000');
select pg_temp.ok(pg_temp.itm('l1','a',1,'hpp_sumber') is not null and pg_temp.itm('l1','b',1,'hpp_sumber') is not null and pg_temp.num(pg_temp.itm('l1','c',1,'nilai_hpp'))=0,'L1 sumber HPP terisi; barang selisih 0 bernilai 0');
select pg_temp.ok(pg_temp.rev('l1',1,'payload') is not null and pg_temp.rev('l1',1,'ringkasan') is not null and (pg_temp.rev('l1',1,'ringkasan')::jsonb->>'jumlah_minus')='1' and (pg_temp.rev('l1',1,'ringkasan')::jsonb->>'jumlah_plus')='1' and (pg_temp.rev('l1',1,'ringkasan')::jsonb->>'jumlah_sama')='1','L1 ringkasan revisi: 1 minus, 1 plus, 1 sama');
-- tidak ada efek lain
select pg_temp.ok(pg_temp.ok_changed(pg_temp.mapdiff('l1')),'L1 TIDAK ADA EFEK LAIN: md5 SELURUH tabel public/clinic_private identik sebelum vs sesudah simpan, kecuali opname_counts/baselines/orders + 3 tabel laporan (berubah: '||pg_temp.mapdiff('l1')||')');
select pg_temp.ok(pg_temp.forbidden_changed(pg_temp.mapdiff('l1'))='' and pg_temp.mapdiff('l1') not like '%public.opname_results%','L1 stok, lapisan, mutasi, jurnal, hasil, kuitansi, faktur selisih, tagihan karyawan, penomoran, akun, barang, harga: identik byte (daftar eksplisit; berubah: '||pg_temp.mapdiff('l1')||')');
select pg_temp.ok(pg_temp.nopr()=(select v from nn2 where k='opr0'),'L1 nomor OPR berikutnya TIDAK berubah (seri bukti terpisah, tidak memakai OPR)');
select pg_temp.ok(pg_temp.sq('a')=10 and pg_temp.sq('b')=10 and pg_temp.sq('c')=10,'L1 stok sistem a, b, c tetap 10 (tidak ada barang keluar/masuk)');
select pg_temp.ok((select count(*) from public.stock_moves where source='opname')=0 and (select count(*) from public.journal_entries where source in('opname','opname-selisih'))=0 and (select count(*) from public.opname_results where order_id=pg_temp.oid('l1'))=0,'L1 0 mutasi opname, 0 jurnal opname, 0 hasil opname untuk perintah ini');
-- ulang payload sama = tidak membuat apa pun
select pg_temp.mapset('l1b');
select pg_temp.st('l1r',pg_temp.sv('l1','{"c":10}',pg_temp.owner()));
select pg_temp.ok(pg_temp.gv('l1r') like 'OK|%' and (pg_temp.j(pg_temp.gv('l1r'))->>'already_saved')='true' and (pg_temp.j(pg_temp.gv('l1r'))->>'no_bukti')=pg_temp.hdr('l1','no_bukti') and pg_temp.nrev('l1')=1 and pg_temp.mapdiff('l1b')='','L1 simpan ulang dengan payload SAMA: kuitansi lama (already_saved=true), tidak ada revisi/nomor/baris baru, tidak ada tabel berubah');
select pg_temp.ok(pg_temp.sv('l1','{"c":9}',pg_temp.owner()) like 'ERR|%OPNAME_LAPORAN_SUDAH_ADA%' and pg_temp.nrev('l1')=1,'L1 simpan lagi dengan hitungan berbeda: ditolak OPNAME_LAPORAN_SUDAH_ADA (hanya Owner yang mengubah lewat Ubah laporan)');
select pg_temp.ok(pg_temp.sv('l1','{"c":10}',pg_temp.uid(2)) like 'OK|%already_saved%' or pg_temp.sv('l1','{"c":10}',pg_temp.uid(2)) like 'ERR|%','L1 percobaan ulang oleh staf: balasan lama atau penolakan (tidak membuat revisi)');
select pg_temp.ok(pg_temp.nrev('l1')=1,'L1 sesudah semua percobaan ulang: tepat 1 revisi');

-- ═════════ L2 nilai laporan = nilai posting nyata (kembar: SO sebagian vs SO global pada barang kembar) ═════════
create function pg_temp.twin(c text,layers text,master numeric,sell numeric default 1000) returns void language plpgsql as $$
declare l text;n int:=0;begin
 perform pg_temp.mk(c,sell,master);perform pg_temp.mk(c||'2',sell,master);
 if layers<>'' then
  foreach l in array string_to_array(layers,',') loop
   n:=n+1;
   perform pg_temp.lay(c,split_part(l,'@',1)::numeric,split_part(l,'@',2)::numeric,20-n);
   perform pg_temp.lay(c||'2',split_part(l,'@',1)::numeric,split_part(l,'@',2)::numeric,20-n);
  end loop;
 end if;end$$;
select pg_temp.twin('t1','6@100,4@130',0);       -- FIFO dua lapisan, kurang 7 (lintas lapisan)
select pg_temp.twin('t2','5@0,5@80',0);          -- lapisan Rp0 lalu berbiaya, kurang 3 (tanpa harga ditaksir biaya terakhir)
select pg_temp.twin('t3','4@90',0);              -- lebih 5, rata-rata lapisan
select pg_temp.twin('t4','',65);                 -- lebih 3 tanpa lapisan: harga beli master
select pg_temp.twin('t5','3@0',0);               -- lebih 2, hanya lapisan Rp0, master 0 -> tanpa harga
select pg_temp.twin('t6','10@55.5',0);           -- kurang 4 (biaya pecahan)
select pg_temp.twin('t7','2@40,6@120.25',0);     -- kurang 5 lintas lapisan, biaya pecahan
select pg_temp.twin('t8','8@33',20);             -- lebih 6 (master berbeda dari lapisan)
do $$begin perform pg_temp.ordp('l2',array['t1','t2','t3','t4','t5','t6','t7','t8']);perform pg_temp.ord('l2g');end$$;
select pg_temp.lock('l2','t1',3);select pg_temp.lock('l2','t2',7);select pg_temp.lock('l2','t3',9);select pg_temp.lock('l2','t4',3);select pg_temp.lock('l2','t5',5);select pg_temp.lock('l2','t6',6);select pg_temp.lock('l2','t7',5);select pg_temp.lock('l2','t8',14);
select pg_temp.lock('l2g','t12',3);select pg_temp.lock('l2g','t22',7);select pg_temp.lock('l2g','t32',9);select pg_temp.lock('l2g','t42',3);select pg_temp.lock('l2g','t52',5);select pg_temp.lock('l2g','t62',6);select pg_temp.lock('l2g','t72',5);select pg_temp.lock('l2g','t82',14);
select pg_temp.st('l2',pg_temp.sv('l2','{}',pg_temp.owner()));
select pg_temp.ok(pg_temp.gv('l2') like 'OK|%','L2 laporan 8 barang kembar tersimpan ['||left(pg_temp.gv('l2'),120)||']');
do $$begin perform pg_temp.post('l2g',null,pg_temp.owner());end$$;
select pg_temp.ok(true,'L2 SO global kembar diposting (pembanding)');
select pg_temp.ok(pg_temp.near(pg_temp.num(pg_temp.itm('l2','t1',1,'nilai_hpp')),pg_temp.mv('t12','opname',pg_temp.ref('l2g'))),'L2 t1 (kurang 3, 1 lapisan): HPP laporan '||coalesce(pg_temp.itm('l2','t1',1,'nilai_hpp'),'-')||' = mutasi posting '||pg_temp.mv('t12','opname',pg_temp.ref('l2g')));
select pg_temp.ok(pg_temp.near(pg_temp.num(pg_temp.itm('l2','t2',1,'nilai_hpp')),pg_temp.mv('t22','opname',pg_temp.ref('l2g'))),'L2 t2 (kurang 2? lapisan Rp0 lalu berbiaya): '||coalesce(pg_temp.itm('l2','t2',1,'nilai_hpp'),'-')||' = '||pg_temp.mv('t22','opname',pg_temp.ref('l2g')));
select pg_temp.ok(pg_temp.near(pg_temp.num(pg_temp.itm('l2','t3',1,'nilai_hpp')),pg_temp.mv('t32','opname',pg_temp.ref('l2g'))),'L2 t3 (lebih 5, rata-rata lapisan): '||coalesce(pg_temp.itm('l2','t3',1,'nilai_hpp'),'-')||' = '||pg_temp.mv('t32','opname',pg_temp.ref('l2g')));
select pg_temp.ok(pg_temp.near(pg_temp.num(pg_temp.itm('l2','t4',1,'nilai_hpp')),pg_temp.mv('t42','opname',pg_temp.ref('l2g'))),'L2 t4 (lebih tanpa lapisan, harga beli master 65): '||coalesce(pg_temp.itm('l2','t4',1,'nilai_hpp'),'-')||' = '||pg_temp.mv('t42','opname',pg_temp.ref('l2g')));
select pg_temp.ok(pg_temp.near(pg_temp.num(pg_temp.itm('l2','t5',1,'nilai_hpp')),pg_temp.mv('t52','opname',pg_temp.ref('l2g'))),'L2 t5 (lebih, tanpa harga sama sekali): '||coalesce(pg_temp.itm('l2','t5',1,'nilai_hpp'),'-')||' = '||pg_temp.mv('t52','opname',pg_temp.ref('l2g')));
select pg_temp.ok(pg_temp.near(pg_temp.num(pg_temp.itm('l2','t6',1,'nilai_hpp')),pg_temp.mv('t62','opname',pg_temp.ref('l2g'))),'L2 t6 (kurang 4, biaya pecahan 55.5): '||coalesce(pg_temp.itm('l2','t6',1,'nilai_hpp'),'-')||' = '||pg_temp.mv('t62','opname',pg_temp.ref('l2g')));
select pg_temp.ok(pg_temp.near(pg_temp.num(pg_temp.itm('l2','t7',1,'nilai_hpp')),pg_temp.mv('t72','opname',pg_temp.ref('l2g'))),'L2 t7 (kurang 3 lintas lapisan, pecahan): '||coalesce(pg_temp.itm('l2','t7',1,'nilai_hpp'),'-')||' = '||pg_temp.mv('t72','opname',pg_temp.ref('l2g')));
select pg_temp.ok(pg_temp.near(pg_temp.num(pg_temp.itm('l2','t8',1,'nilai_hpp')),pg_temp.mv('t82','opname',pg_temp.ref('l2g'))),'L2 t8 (lebih 6, lapisan 33 vs master 20): '||coalesce(pg_temp.itm('l2','t8',1,'nilai_hpp'),'-')||' = '||pg_temp.mv('t82','opname',pg_temp.ref('l2g')));
select pg_temp.ok(pg_temp.num((select r->>'nilai_selisih_jual' from jsonb_array_elements(((select source_snapshot from public.opname_posting_receipts where result_id=pg_temp.rid('l2g'))->'price_report'->'rows')) r where r->>'code'='PG-t12')) is not distinct from pg_temp.num(pg_temp.itm('l2','t1',1,'nilai_jual')),'L2 nilai jual laporan = nilai_selisih_jual kuitansi posting (t1)');
select pg_temp.ok(pg_temp.flags('l2','t5',1) like '%tanpa_harga%' or pg_temp.flags('l2','t5',1) like '%hpp_kosong%','L2 t5 (lebih tanpa harga): bendera tanpa harga/HPP kosong ['||coalesce(pg_temp.flags('l2','t5',1),'-')||']');

-- ═════════ L3 bendera: stok bergerak sejak kunci, stok kurang dari selisih, HPP kosong, belum dihitung ═════════
select pg_temp.mkl('m1',10,100);select pg_temp.mkl('m2',3,100);select pg_temp.mk('m3',1000,0);select pg_temp.lay('m3',5,0);select pg_temp.mkl('m4',10,100);
do $$begin perform pg_temp.ordp('l3',array['m1','m2','m3','m4']);end$$;
select pg_temp.lock('l3','m1',9);select pg_temp.lock('l3','m2',0);select pg_temp.lock('l3','m3',2);
select pg_temp.sale('m1',3,'m1');select pg_temp.sale('m2',2,'m2');
select pg_temp.st('l3',pg_temp.sv('l3','{}',pg_temp.owner()));
select pg_temp.ok(pg_temp.gv('l3') like 'OK|%','L3 SO dengan barang bergerak/kurang/tanpa harga/belum dihitung: laporan TETAP tersimpan (posting akan menolak sebagian; laporan hanya memberi bendera) ['||left(pg_temp.gv('l3'),160)||']');
select pg_temp.ok(pg_temp.num(pg_temp.itm('l3','m1',1,'qty_sistem'))=10 and pg_temp.num(pg_temp.itm('l3','m1',1,'selisih'))=-1 and pg_temp.num(pg_temp.itm('l3','m1',1,'stok_saat_simpan'))=7 and pg_temp.num(pg_temp.itm('l3','m1',1,'terjual_sejak_kunci'))=3,'L3 m1: sistem = foto kunci pertama 10, selisih -1 (penjualan sesudah kunci TIDAK menjadi selisih), stok sekarang 7, terjual sejak kunci 3');
select pg_temp.ok(pg_temp.flags('l3','m1',1) like '%bergerak_sejak_kunci%','L3 m1: bendera bergerak_sejak_kunci ['||coalesce(pg_temp.flags('l3','m1',1),'-')||']');
select pg_temp.ok(pg_temp.num(pg_temp.itm('l3','m2',1,'selisih'))=-3 and pg_temp.num(pg_temp.itm('l3','m2',1,'stok_saat_simpan'))=1 and pg_temp.flags('l3','m2',1) like '%stok_kurang_dari_selisih%','L3 m2: selisih -3 padahal stok sekarang 1 (sudah terjual 2): bendera stok_kurang_dari_selisih (posting akan menolak "perlu diulang"), laporan tersimpan');
select pg_temp.ok(pg_temp.num(pg_temp.itm('l3','m2',1,'nilai_hpp')) is not null and pg_temp.num(pg_temp.itm('l3','m2',1,'nilai_hpp'))<0,'L3 m2: nilai HPP tetap ditaksir (negatif) walau stok kurang');
select pg_temp.ok(pg_temp.num(pg_temp.itm('l3','m3',1,'selisih'))=-3 and pg_temp.flags('l3','m3',1) like '%hpp_kosong%' and pg_temp.num(pg_temp.itm('l3','m3',1,'nilai_hpp'))=0,'L3 m3: lapisan Rp0 tanpa harga beli: HPP 0 + bendera hpp_kosong (posting akan menolak "Harga modal belum ada"; laporan hanya menandai)');
select pg_temp.ok(pg_temp.itm('l3','m4',1,'belum_dihitung')='true' and pg_temp.itm('l3','m4',1,'qty_fisik') is null and pg_temp.itm('l3','m4',1,'selisih') is null and pg_temp.itm('l3','m4',1,'nilai_hpp') is null and pg_temp.flags('l3','m4',1) like '%belum_dihitung%','L3 m4 (ada di daftar, belum dihitung): baris tetap ada, belum_dihitung=true, tanpa fisik/selisih/nilai, bendera belum_dihitung');
select pg_temp.ok((pg_temp.rev('l3',1,'ringkasan')::jsonb->>'jumlah_belum_dihitung')='1' and (pg_temp.rev('l3',1,'ringkasan')::jsonb->>'jumlah_dihitung')='3','L3 ringkasan: 3 dihitung, 1 belum dihitung (tidak masuk total minus/plus)');

-- ═════════ L4 ubah laporan (hanya Owner, revisi baru, riwayat kekal) ═════════
select pg_temp.mapset('l4');
select pg_temp.st('l1r1',pg_temp.revmd5('l1',1));
select pg_temp.ok(pg_temp.ub('l1','{"a":9}','Hitung ulang rak a',pg_temp.uid(2)) like 'ERR|%OPNAME_LAPORAN_HANYA_OWNER%','L4 STAF tidak boleh ubah laporan: OPNAME_LAPORAN_HANYA_OWNER');
select pg_temp.ok(pg_temp.ub('l1','{"a":9}','Hitung ulang rak a',pg_temp.uid(5)) like 'ERR|%OPNAME_LAPORAN_HANYA_OWNER%','L4 ADMIN tidak boleh ubah laporan');
select pg_temp.ok(pg_temp.ub('l1','{"a":9}','Hitung ulang rak a',pg_temp.uid(6)) like 'ERR|%OPNAME_LAPORAN_HANYA_OWNER%','L4 FINANCE tidak boleh ubah laporan');
select pg_temp.ok(pg_temp.ub('l1','{"a":9}','Hitung ulang rak a',pg_temp.uid(7)) like 'ERR|%OPNAME_LAPORAN_HANYA_OWNER%','L4 DOKTER tidak boleh ubah laporan');
select pg_temp.ok(pg_temp.ub('l1','{"a":9}','Hitung ulang rak a',pg_temp.uid(4)) like 'ERR|%','L4 STAF cabang lain tidak boleh ubah laporan');
select pg_temp.ok(pg_temp.ub('l1','{"a":9}','Hitung ulang rak a',pg_temp.uid(3)) like 'ERR|%','L4 ADMIN ONLINE tidak boleh ubah laporan');
select pg_temp.ok(pg_temp.ub('l1','{"a":9}','Hitung ulang rak a',pg_temp.uid(8)) like 'ERR|%','L4 Owner NONAKTIF tidak boleh ubah laporan');
create function pg_temp.anon_call(stmt text) returns text language plpgsql as $$declare v text;begin begin set local role anon;execute 'select ('||stmt||')::text' into v;reset role;return 'OK|'||v;exception when others then reset role;return 'ERR|'||sqlerrm;end;end$$;
select pg_temp.ok(pg_temp.anon_call(format('public.ubah_opname_laporan(%L,%L::jsonb,%L)',pg_temp.lid('l1'),'{}','alasan anon')) like 'ERR|%','L4 anon tidak boleh memanggil ubah laporan');
select pg_temp.ok(pg_temp.nrev('l1')=1 and pg_temp.mapdiff('l4')='','L4 semua penolakan: tetap 1 revisi, tidak ada tabel berubah');
select pg_temp.ok(pg_temp.ub('l1','{"a":9}','',pg_temp.owner()) like 'ERR|%OPNAME_LAPORAN_ALASAN%' and pg_temp.ub('l1','{"a":9}','ab',pg_temp.owner()) like 'ERR|%OPNAME_LAPORAN_ALASAN%' and pg_temp.ub('l1','{"a":9}','   x  ',pg_temp.owner()) like 'ERR|%OPNAME_LAPORAN_ALASAN%' and pg_temp.ub('l1','{"a":9}',repeat('x',501),pg_temp.owner()) like 'ERR|%OPNAME_LAPORAN_ALASAN%','L4 alasan wajib 3-500 karakter (kosong, 2, spasi, 501 ditolak)');
select pg_temp.ok(pg_temp.ub('l1','{"t3":9}','Barang tak ada di laporan',pg_temp.owner()) like 'ERR|%' and pg_temp.ub('l1','{"z":9}','Barang di luar daftar laporan',pg_temp.owner()) like 'ERR|%','L4 barang di luar laporan (z, bukan baris revisi sebelumnya) ditolak');
select pg_temp.ok(pg_temp.ub('l1','{"a":-1}','Jumlah negatif uji',pg_temp.owner()) like 'ERR|%' and pg_temp.ub('l1','{}','Tanpa perubahan apa pun',pg_temp.owner()) like 'ERR|%' and pg_temp.nrev('l1')=1,'L4 jumlah negatif dan peta kosong ditolak; masih 1 revisi');
select pg_temp.st('l4u',pg_temp.ub('l1','{"a":9}','Hitung ulang rak a, ternyata 9',pg_temp.owner()));
select pg_temp.ok(pg_temp.gv('l4u') like 'OK|%' and (pg_temp.j(pg_temp.gv('l4u'))->>'revisi')='2' and (pg_temp.j(pg_temp.gv('l4u'))->>'no_bukti')=pg_temp.hdr('l1','no_bukti'),'L4 Owner ubah: revisi 2 dengan nomor bukti SAMA ['||left(pg_temp.gv('l4u'),140)||']');
select pg_temp.ok(pg_temp.nrev('l1')=2 and pg_temp.hdr('l1','revisi_terakhir')='2' and pg_temp.rev('l1',2,'jenis')='edit' and pg_temp.rev('l1',2,'alasan')='Hitung ulang rak a, ternyata 9' and pg_temp.rev('l1',2,'disimpan_oleh')=pg_temp.owner(),'L4 revisi 2: jenis edit, alasan tercatat, penyimpan Owner; header revisi_terakhir 2');
select pg_temp.ok(pg_temp.num(pg_temp.itm('l1','a',2,'qty_fisik'))=9 and pg_temp.num(pg_temp.itm('l1','a',2,'selisih'))=-1 and pg_temp.num(pg_temp.itm('l1','a',2,'qty_sistem'))=10 and pg_temp.near(pg_temp.num(pg_temp.itm('l1','a',2,'nilai_hpp')),-100) and pg_temp.near(pg_temp.num(pg_temp.itm('l1','a',2,'nilai_jual')),-1000),'L4 revisi 2 barang a: fisik 9, selisih -1 terhadap foto kunci pertama 10, HPP -100, jual -1000 (dihitung ulang)');
select pg_temp.ok(pg_temp.num(pg_temp.itm('l1','b',2,'qty_fisik'))=14 and pg_temp.num(pg_temp.itm('l1','b',2,'selisih'))=4 and pg_temp.nit('l1')=6,'L4 barang yang tidak diubah ikut terbawa (b 14, +4); revisi 1 dan 2 masing-masing 3 baris');
select pg_temp.ok(pg_temp.revmd5('l1',1)=(select v from cr where k='l1r1'),'L4 REVISI 1 TIDAK BERUBAH SEDIKIT PUN (md5 baris revisi + semua baris barangnya sama dengan sebelum ubah)');
select pg_temp.ok(pg_temp.ok_changed(pg_temp.mapdiff('l4')),'L4 ubah laporan: tidak ada tabel lain berubah (berubah: '||pg_temp.mapdiff('l4')||')');
select pg_temp.ok(pg_temp.forbidden_changed(pg_temp.mapdiff('l4'))='' and pg_temp.mapdiff('l4') not like '%opname_counts%' and pg_temp.mapdiff('l4') not like '%opname_count_baselines%','L4 ubah laporan: stok, lapisan, jurnal, hasil, kuitansi, faktur, tagihan, hitungan mentah, penomoran identik (berubah: '||pg_temp.mapdiff('l4')||')');
-- tanpa perubahan nyata = tidak ada revisi baru
select pg_temp.mapset('l4n');
select pg_temp.st('l4same',pg_temp.ub('l1','{"a":9}','Simpan ulang sama persis',pg_temp.owner()));
select pg_temp.ok(pg_temp.gv('l4same') like 'OK|%' and (pg_temp.j(pg_temp.gv('l4same'))->>'tidak_berubah')='true' and pg_temp.nrev('l1')=2 and pg_temp.mapdiff('l4n')='','L4 ubah dengan isi yang sama dengan revisi terakhir: tidak membuat revisi (tidak_berubah=true), tidak ada tabel berubah');
select pg_temp.st('l4v3',pg_temp.ub('l1','{"a":8,"b":15}','Koreksi ketiga a 8 dan b 15',pg_temp.owner()));
select pg_temp.ok(pg_temp.gv('l4v3') like 'OK|%' and pg_temp.nrev('l1')=3 and pg_temp.num(pg_temp.itm('l1','b',3,'selisih'))=5 and pg_temp.num(pg_temp.itm('l1','a',3,'selisih'))=-2 and pg_temp.hdr('l1','revisi_terakhir')='3','L4 revisi 3 (dua barang diubah sekaligus): nomor berurutan tanpa celah');
select pg_temp.ok(pg_temp.qt(format('select array_agg(r.revisi order by r.revisi)::text from public.opname_laporan_revisi r where r.laporan_id=%L',pg_temp.lid('l1')))='{1,2,3}','L4 revisi 1,2,3 (tanpa celah, tanpa ganda)');
select pg_temp.ok(pg_temp.revmd5('l1',1)=(select v from cr where k='l1r1'),'L4 revisi 1 masih identik byte sesudah revisi 3');
-- kekekalan riwayat
select pg_temp.reject(format($f$update public.opname_laporan_revisi set alasan='diubah' where laporan_id=%L and revisi=1$f$,pg_temp.lid('l1')),'tidak boleh diubah','L4 UPDATE revisi (superuser): ditolak');
select pg_temp.reject(format($f$update public.opname_laporan_items set qty_fisik=1 where revisi_id=(select id from public.opname_laporan_revisi where laporan_id=%L and revisi=1) and item_id=%L$f$,pg_temp.lid('l1'),pg_temp.iid('a')),'tidak boleh diubah','L4 UPDATE baris barang revisi lama (superuser): ditolak');
select pg_temp.reject(format($f$update public.opname_laporan set revisi_terakhir=1 where id=%L$f$,pg_temp.lid('l1')),'tidak boleh diubah','L4 UPDATE header langsung tanpa izin RPC: ditolak');
select pg_temp.reject(format($f$update public.opname_laporan set no_bukti='LSP.99999' where id=%L$f$,pg_temp.lid('l1')),'tidak boleh diubah','L4 mengganti nomor bukti: ditolak');
select pg_temp.reject(format($f$update public.opname_laporan set status='batal',batal_at=now(),batal_oleh=%L,batal_alasan='langsung' where id=%L$f$,pg_temp.owner(),pg_temp.lid('l1')),'tidak boleh diubah','L4 membatalkan lewat UPDATE langsung (tanpa RPC): ditolak');
select pg_temp.reject(format($f$delete from public.opname_laporan_revisi where laporan_id=%L and revisi=3$f$,pg_temp.lid('l1')),'tidak boleh dihapus','L4 DELETE revisi oleh klien/ jalur langsung: ditolak');
select pg_temp.ok(pg_temp.cl(format($f$delete from public.opname_laporan_revisi where laporan_id=%L$f$,pg_temp.lid('l1')),pg_temp.owner())<>'OK' and pg_temp.cl(format($f$delete from public.opname_laporan_items$f$),pg_temp.owner())<>'OK' and pg_temp.cl(format($f$delete from public.opname_laporan where id=%L$f$,pg_temp.lid('l1')),pg_temp.owner())<>'OK' and pg_temp.nrev('l1')=3,'L4 Owner lewat API tidak bisa menghapus revisi/barang/laporan; masih 3 revisi');
select pg_temp.reject($f$truncate public.opname_laporan_items$f$,'tidak boleh dikosongkan','L4 TRUNCATE tabel barang laporan ditolak (tabel yang tidak dirujuk FK, hanya trigger yang menahan)');
select pg_temp.reject($f$truncate public.opname_laporan_revisi$f$,'','L4 TRUNCATE revisi/laporan ditolak (juga oleh FK)');
select pg_temp.reject($f$truncate public.opname_laporan$f$,'','L4 TRUNCATE header laporan ditolak (juga oleh FK)');
select pg_temp.reject(format($f$insert into public.opname_laporan_revisi(laporan_id,revisi,tanggal,jenis,alasan,payload,ringkasan,disimpan_oleh) values(%L,4,current_date,'edit','celah langsung',%L,%L,%L)$f$,pg_temp.lid('l1'),'{}','{}',pg_temp.owner()),'tidak boleh dibuat langsung','L4 INSERT revisi langsung tanpa izin RPC: ditolak');
create function pg_temp.insrev(n int) returns text language plpgsql as $$begin
 perform set_config('kamo.opname_laporan_write',pg_temp.lid('l1')::text,true);
 begin insert into public.opname_laporan_revisi(laporan_id,revisi,tanggal,jenis,alasan,payload,ringkasan,disimpan_oleh) values(pg_temp.lid('l1'),n,current_date,'edit','celah nomor',pg_temp.cnt('{}'),'{}',pg_temp.owner()::uuid);raise exception 'TRY_OK';
 exception when others then perform set_config('kamo.opname_laporan_write','',true);return sqlerrm;end;end$$;
select pg_temp.ok(pg_temp.insrev(9) like '%omor revisi%','L4 INSERT revisi dengan nomor LONCAT (9 setelah 3), walau izin ada: ditolak ['||pg_temp.insrev(9)||']');
select pg_temp.ok(pg_temp.insrev(2) like '%omor revisi%','L4 INSERT revisi dengan nomor GANDA (2 sudah ada): ditolak');

-- ═════════ L5 batalkan laporan ═════════
select pg_temp.mapset('l5');
select pg_temp.ok(pg_temp.bt('l1','Salah hitung total',pg_temp.uid(2)) like 'ERR|%OPNAME_LAPORAN_HANYA_OWNER%' and pg_temp.bt('l1','Salah hitung total',pg_temp.uid(5)) like 'ERR|%OPNAME_LAPORAN_HANYA_OWNER%' and pg_temp.bt('l1','Salah hitung total',pg_temp.uid(6)) like 'ERR|%OPNAME_LAPORAN_HANYA_OWNER%' and pg_temp.bt('l1','Salah hitung total',pg_temp.uid(7)) like 'ERR|%OPNAME_LAPORAN_HANYA_OWNER%','L5 staf/admin/finance/dokter tidak boleh membatalkan laporan');
select pg_temp.ok(pg_temp.bt('l1','Salah hitung total',pg_temp.uid(3)) like 'ERR|%' and pg_temp.bt('l1','Salah hitung total',pg_temp.uid(8)) like 'ERR|%' and pg_temp.anon_call(format('public.batalkan_opname_laporan(%L,%L)',pg_temp.lid('l1'),'anon batal')) like 'ERR|%','L5 Admin Online, Owner nonaktif, anon: ditolak');
select pg_temp.ok(pg_temp.bt('l1','',pg_temp.owner()) like 'ERR|%OPNAME_LAPORAN_ALASAN%' and pg_temp.bt('l1','ab',pg_temp.owner()) like 'ERR|%OPNAME_LAPORAN_ALASAN%' and pg_temp.hdr('l1','status')='aktif' and pg_temp.mapdiff('l5')='','L5 alasan batal wajib minimal 3 karakter; laporan tetap aktif, tidak ada tabel berubah');
select pg_temp.st('l5b',pg_temp.bt('l1','Salah hitung total, diganti SO baru',pg_temp.owner()));
select pg_temp.ok(pg_temp.gv('l5b') like 'OK|%' and pg_temp.hdr('l1','status')='batal' and pg_temp.hdr('l1','batal_alasan')='Salah hitung total, diganti SO baru' and pg_temp.hdr('l1','batal_oleh')=pg_temp.owner() and pg_temp.hdr('l1','batal_at') is not null,'L5 Owner batalkan: status batal + alasan + siapa + kapan ['||left(pg_temp.gv('l5b'),100)||']');
select pg_temp.ok(pg_temp.nrev('l1')=3 and pg_temp.nit('l1')=9 and pg_temp.revmd5('l1',1)=(select v from cr where k='l1r1') and pg_temp.hdr('l1','no_bukti') is not null,'L5 dibatalkan = ditandai, TIDAK dihapus: 3 revisi + 9 baris barang utuh, revisi 1 identik byte, nomor bukti tetap');
select pg_temp.ok(pg_temp.ok_changed(pg_temp.mapdiff('l5')) and pg_temp.forbidden_changed(pg_temp.mapdiff('l5'))='' and pg_temp.mapdiff('l5') not like '%opname_counts%' and pg_temp.mapdiff('l5') not like '%public.opname_orders%','L5 batal laporan tidak mengubah stok/jurnal/hasil/faktur/hitungan/perintah (berubah: '||pg_temp.mapdiff('l5')||')');
select pg_temp.st('l5c',pg_temp.bt('l1','Alasan lain, diulang',pg_temp.owner()));
select pg_temp.ok(pg_temp.gv('l5c') like 'OK|%' and pg_temp.hdr('l1','batal_alasan')='Salah hitung total, diganti SO baru','L5 batal ulang idempoten: alasan pertama tetap, tidak ada perubahan');
select pg_temp.ok(pg_temp.insrev(4) like '%batal%' ,'L4 INSERT revisi ke laporan BATAL (nomor benar 4, izin ada): ditolak karena laporan batal');
select pg_temp.ok(pg_temp.ub('l1','{"a":7}','Coba ubah setelah batal',pg_temp.owner()) like 'ERR|%OPNAME_LAPORAN_BATAL%' and pg_temp.nrev('l1')=3,'L5 laporan batal tidak bisa diubah lagi: OPNAME_LAPORAN_BATAL');
select pg_temp.ok(pg_temp.sv('l1','{"c":10}',pg_temp.owner()) like 'ERR|%' or pg_temp.sv('l1','{"c":10}',pg_temp.owner()) like 'OK|%already_saved%','L5 simpan ulang SO yang laporannya batal: tidak membuat laporan kedua');
select pg_temp.ok(pg_temp.nrev('l1')=3 and pg_temp.qn(format('select count(*) from public.opname_laporan where order_id=%L',pg_temp.oid('l1')))=1,'L5 tetap 1 laporan (batal) dan 3 revisi untuk perintah ini');
select pg_temp.ok(pg_temp.cl(format($f$select public.cancel_opname_draft(%L,'Batal draf uji laporan')$f$,pg_temp.oid('l1')),pg_temp.owner())='OPNAME_NOT_DRAFT: Opname sudah selesai. Pembatalan draf ditolak; periksa hasil asal.','L5 cancel_opname_draft pada perintah yang sudah punya laporan: tetap ditolak seperti perintah Selesai (tidak berubah)');
select pg_temp.ok(pg_temp.tryps('l1',null,pg_temp.owner()) like '%Opname tidak terbuka%','L5 post_opname_atomic pada perintah dengan laporan: ditolak "Opname tidak terbuka" (tidak ada jalur posting)');

select pg_temp.as_(pg_temp.owner());
-- ═════════ L6 nomor bukti: seri terpisah, berurutan, aman bersamaan ═════════
select pg_temp.mkl('n1',10,100);select pg_temp.mkl('n2',10,100);select pg_temp.mkl('n3',10,100);
do $$begin perform pg_temp.ordp('l6a',array['n1']);perform pg_temp.ordp('l6b',array['n2']);perform pg_temp.ordp('l6c',array['n3']);end$$;
select pg_temp.lock('l6a','n1',9);select pg_temp.lock('l6b','n2',8);select pg_temp.lock('l6c','n3',7);
insert into nn2 values('opr_l6',pg_temp.nopr());
select pg_temp.st('n_a',pg_temp.sv('l6a','{}',pg_temp.owner()));select pg_temp.st('n_b',pg_temp.sv('l6b','{}',pg_temp.owner()));
select pg_temp.ok(pg_temp.hdr('l6b','no_bukti')::text=(select 'LSP.'||lpad((substr(pg_temp.hdr('l6a','no_bukti'),5)::int+1)::text,5,'0')),'L6 nomor bukti berurutan: '||coalesce(pg_temp.hdr('l6a','no_bukti'),'-')||' lalu '||coalesce(pg_temp.hdr('l6b','no_bukti'),'-'));
select pg_temp.ok(pg_temp.qn('select count(*) from public.opname_laporan')=pg_temp.qn('select count(distinct no_bukti) from public.opname_laporan') and pg_temp.qn('select count(*) from public.opname_laporan where no_bukti !~ $$^LSP\.[0-9]{5}$$')=0,'L6 semua nomor bukti unik dan berformat LSP.nnnnn');
select pg_temp.ok(pg_temp.qn('select count(*) from public.opname_results where no_hasil like $$LSP%$$')=0 and pg_temp.nopr()=(select v from nn2 where k='opr_l6'),'L6 seri OPR tidak memuat nomor bukti dan nomor OPR berikutnya sama dengan sebelum dua laporan ini');
create function pg_temp.dupins() returns text language plpgsql as $$declare g uuid:=gen_random_uuid();begin
 perform set_config('kamo.opname_laporan_write',g::text,true);
 begin insert into public.opname_laporan(id,order_id,warehouse_id,no_bukti,tanggal,revisi_terakhir,dibuat_oleh) values(g,pg_temp.oid('l6c'),pg_temp.wa(),pg_temp.hdr('l6a','no_bukti'),current_date,0,pg_temp.owner()::uuid);raise exception 'TRY_OK';
 exception when others then perform set_config('kamo.opname_laporan_write','',true);return sqlerrm;end;end$$;
select pg_temp.ok(pg_temp.dupins() like '%duplicate key value%','L6 nomor bukti GANDA lewat insert langsung (izin ada): ditolak indeks unik ['||left(pg_temp.dupins(),80)||']');
select pg_temp.ok(pg_temp.qn('select count(*) from public.document_numbering where jenis ilike $$LSP%$$')=0,'L6 tidak memakai tabel penomoran dokumen lama (document_numbering tanpa baris LSP)');
-- OPR global berikutnya tidak terpengaruh
do $$begin perform pg_temp.ord('l6g');end$$;
select pg_temp.lock('l6g','n1',9);
insert into nn2 values('opr_before_g',pg_temp.nopr());
-- (n1 sudah dipakai di laporan l6a; barang yang sama boleh dihitung di SO global)
select pg_temp.ok(pg_temp.nopr()=(select v from nn2 where k='opr_before_g'),'L6 nomor OPR yang ditawarkan sebelum SO global = yang berikutnya (laporan tidak memakai OPR)');

-- ═════════ L7 akses simpan (sama dengan posting) ═════════
select pg_temp.mkl('r1',10,100);select pg_temp.mkl('r2',10,100);
do $$declare i int;begin for i in 1..9 loop perform pg_temp.ordp('l7_'||i,array['r1','r2']);perform pg_temp.lock('l7_'||i,'r1',9);end loop;end$$;
select pg_temp.ok(pg_temp.svr('l7_1','{}',pg_temp.uid(2)) like 'OK|%','L7 STAF cabang A (modul pos): boleh simpan laporan');
select pg_temp.ok(pg_temp.svr('l7_2','{}',pg_temp.uid(5)) like 'OK|%','L7 ADMIN (modul pos): boleh simpan laporan');
select pg_temp.ok(pg_temp.svr('l7_3','{}',pg_temp.uid(1)) like 'OK|%','L7 OWNER: boleh simpan laporan');
select pg_temp.ok(pg_temp.svr('l7_4','{}',pg_temp.uid(4)) like 'ERR|%','L7 STAF cabang lain: ditolak');
select pg_temp.ok(pg_temp.svr('l7_5','{}',pg_temp.uid(3)) like 'ERR|%','L7 ADMIN ONLINE: ditolak');
select pg_temp.ok(pg_temp.svr('l7_6','{}',pg_temp.uid(6)) like 'ERR|%','L7 FINANCE (tanpa modul pos dan tanpa shift): ditolak seperti posting');
select pg_temp.ok(pg_temp.svr('l7_7','{}',pg_temp.uid(8)) like 'ERR|%','L7 Owner nonaktif: ditolak');
select pg_temp.ok(pg_temp.anon_call(format('public.simpan_opname_laporan(%L,current_date,%L::jsonb)',pg_temp.oid('l7_8'),'{}')) like 'ERR|%','L7 anon: ditolak');
select pg_temp.ok(pg_temp.rpr(format('public.simpan_opname_laporan(%L,current_date,%L::jsonb)',pg_temp.oid('l7_9'),'{}'),'00000000-0000-4000-8000-000000000999') like 'ERR|%','L7 akun tak dikenal (jwt sub tidak ada di profil): ditolak');
select pg_temp.ok(pg_temp.qn('select count(*) from public.opname_laporan l join public.opname_orders o on o.id=l.order_id where o.no_opname like $$OPO.PG.l7%$$')=0,'L7 semua percobaan di atas dibatalkan (rpr) atau ditolak: tidak ada laporan l7_* tertinggal');

-- ═════════ L8 pembaca: nilai hanya Owner + Finance ═════════
select pg_temp.ok(pg_temp.bc('l3',pg_temp.uid(1)) like 'OK|%' and (pg_temp.j(pg_temp.bc('l3',pg_temp.uid(1)))->>'nilai_terlihat')='true' and (pg_temp.j(pg_temp.bc('l3',pg_temp.uid(1)))->'baris'->0) ? 'nilai_hpp','L8 OWNER membaca laporan: nilai (HPP/jual) terlihat');
select pg_temp.ok(pg_temp.bc('l3',pg_temp.uid(6)) like 'OK|%' and (pg_temp.j(pg_temp.bc('l3',pg_temp.uid(6)))->>'nilai_terlihat')='true' and (pg_temp.j(pg_temp.bc('l3',pg_temp.uid(6)))->'baris'->0) ? 'nilai_jual','L8 FINANCE membaca laporan: nilai terlihat');
select pg_temp.ok(pg_temp.bc('l3',pg_temp.uid(2)) like 'OK|%' and (pg_temp.j(pg_temp.bc('l3',pg_temp.uid(2)))->>'nilai_terlihat')='false' and not ((pg_temp.j(pg_temp.bc('l3',pg_temp.uid(2)))->'baris'->0) ? 'nilai_hpp') and not ((pg_temp.j(pg_temp.bc('l3',pg_temp.uid(2)))->'baris'->0) ? 'nilai_jual') and not ((pg_temp.j(pg_temp.bc('l3',pg_temp.uid(2)))->'baris'->0) ? 'hpp_satuan') and not ((pg_temp.j(pg_temp.bc('l3',pg_temp.uid(2)))->'baris'->0) ? 'harga_jual'),'L8 STAF (modul pos) membaca laporan: hanya qty; kolom HPP/harga jual TIDAK ADA di jawaban');
select pg_temp.ok(not (pg_temp.bc('l3',pg_temp.uid(2))~*'nilai_hpp|nilai_jual|hpp_satuan|harga_jual|hpp_sumber|ringkasan_nilai'),'L8 teks jawaban untuk staf tidak memuat satu pun nama kolom nilai');
select pg_temp.ok(pg_temp.bc('l3',pg_temp.uid(5)) like 'OK|%' and (pg_temp.j(pg_temp.bc('l3',pg_temp.uid(5)))->>'nilai_terlihat')='false' and not (pg_temp.bc('l3',pg_temp.uid(5))~*'nilai_hpp|nilai_jual|ringkasan_nilai'),'L8 ADMIN membaca: qty saja');
select pg_temp.ok(pg_temp.bc('l3',pg_temp.uid(7)) like 'OK|%' and (pg_temp.j(pg_temp.bc('l3',pg_temp.uid(7)))->>'nilai_terlihat')='false','L8 DOKTER (akses pos bawaan) membaca: qty saja');
select pg_temp.ok(pg_temp.bc('l3',pg_temp.uid(4)) like 'ERR|%' and pg_temp.bc('l3',pg_temp.uid(3)) like 'ERR|%' and pg_temp.bc('l3',pg_temp.uid(8)) like 'ERR|%' and pg_temp.anon_call(format('public.baca_opname_laporan(%L)',pg_temp.lid('l3'))) like 'ERR|%','L8 staf cabang lain, Admin Online, Owner nonaktif, anon: ditolak membaca');
select pg_temp.ok((pg_temp.j(pg_temp.bc('l1',pg_temp.uid(1)))->'laporan'->>'status')='batal' and jsonb_array_length(pg_temp.j(pg_temp.bc('l1',pg_temp.uid(1)))->'revisi_daftar')=3,'L8 laporan batal tetap bisa dibaca (status batal, 3 revisi di riwayat)');
select pg_temp.ok(jsonb_array_length(pg_temp.j(pg_temp.bc('l1',pg_temp.uid(1),1))->'baris')=3 and (pg_temp.j(pg_temp.bc('l1',pg_temp.uid(1),1))->'revisi'->>'nomor')='1' and (pg_temp.j(pg_temp.bc('l1',pg_temp.uid(1),2))->'revisi'->>'nomor')='2' and (pg_temp.j(pg_temp.bc('l1',pg_temp.uid(1)))->'revisi'->>'nomor')='3','L8 pembaca revisi: revisi 1, 2 dan terakhir (3) dapat dibuka satu per satu');
select pg_temp.ok(pg_temp.rpr(format('public.daftar_opname_laporan(null,100,0)'),pg_temp.uid(1)) like 'OK|%' and (pg_temp.j(pg_temp.rpr('public.daftar_opname_laporan(null,100,0)',pg_temp.uid(1)))->>'total')::int>=5,'L8 daftar laporan (Owner): memuat semua laporan');
select pg_temp.ok(pg_temp.rpr('public.daftar_opname_laporan(null,100,0)',pg_temp.uid(2)) like 'OK|%' and not (pg_temp.rpr('public.daftar_opname_laporan(null,100,0)',pg_temp.uid(2))~*'nilai_hpp|nilai_jual|hpp_neto|jual_neto'),'L8 daftar laporan (staf): tanpa kolom nilai');
select pg_temp.ok(pg_temp.rpr('public.daftar_opname_laporan(null,100,0)',pg_temp.uid(6)) ~* 'hpp_neto' ,'L8 daftar laporan (Finance): kolom nilai ada');
select pg_temp.ok(pg_temp.rpr('public.daftar_opname_laporan(null,100,0)',pg_temp.uid(4)) like 'OK|%' and (pg_temp.j(pg_temp.rpr('public.daftar_opname_laporan(null,100,0)',pg_temp.uid(4)))->>'total')::int=0,'L8 daftar laporan (staf cabang lain): kosong, tidak melihat laporan cabang A');
select pg_temp.ok(pg_temp.rpr('public.daftar_opname_laporan(null,100,0)',pg_temp.uid(3)) like 'ERR|%' and pg_temp.anon_call('public.daftar_opname_laporan(null,100,0)') like 'ERR|%','L8 daftar laporan: Admin Online dan anon ditolak');

select pg_temp.as_(pg_temp.owner());
-- ═════════ L9 RLS deny-by-default (walau hak tabel diberikan seperti default Supabase) ═════════
do $$begin
 grant all on public.opname_laporan,public.opname_laporan_revisi,public.opname_laporan_items to authenticated,anon;
exception when others then null;end$$;
create function pg_temp.dml(stmt text,uid text) returns text language plpgsql as $$declare n bigint;begin perform pg_temp.as_(uid);
 begin set local role authenticated;execute stmt;get diagnostics n=row_count;reset role;return 'OK|'||n;exception when others then reset role;return 'ERR|'||sqlerrm;end;end$$;
select pg_temp.ok(pg_temp.dml('select * from public.opname_laporan',pg_temp.uid(1)) in('OK|0') and pg_temp.dml('select * from public.opname_laporan_revisi',pg_temp.uid(1)) in('OK|0') and pg_temp.dml('select * from public.opname_laporan_items',pg_temp.uid(1)) in('OK|0'),'L9 SELECT langsung oleh Owner (authenticated) pada tiga tabel: 0 baris (RLS tanpa kebijakan) walau hak tabel diberikan');
select pg_temp.ok(pg_temp.dml('select * from public.opname_laporan',pg_temp.uid(6)) in('OK|0') and pg_temp.dml('select * from public.opname_laporan',pg_temp.uid(2)) in('OK|0'),'L9 SELECT langsung oleh Finance dan staf: 0 baris');
select pg_temp.ok(pg_temp.dml(format($f$update public.opname_laporan set status='batal' where id=%L$f$,pg_temp.lid('l3')),pg_temp.uid(1)) in('OK|0') and pg_temp.hdr('l3','status')='aktif','L9 UPDATE langsung oleh Owner: 0 baris terubah (RLS), laporan aktif');
select pg_temp.ok(pg_temp.dml(format($f$delete from public.opname_laporan where id=%L$f$,pg_temp.lid('l3')),pg_temp.uid(1)) in('OK|0') and pg_temp.hdr('l3','status') is not null,'L9 DELETE langsung oleh Owner: 0 baris terhapus (RLS)');
select pg_temp.ok(pg_temp.dml(format($f$insert into public.opname_laporan(order_id,warehouse_id,no_bukti,tanggal,revisi_terakhir,dibuat_oleh) values(gen_random_uuid(),pg_temp.wa(),'LSP.77777',current_date,1,%L)$f$,pg_temp.owner()),pg_temp.uid(1)) like 'ERR|%','L9 INSERT langsung oleh Owner: ditolak (RLS/izin)');
select pg_temp.reject(format($f$insert into public.opname_laporan(order_id,warehouse_id,no_bukti,tanggal,dibuat_oleh) values(%L,pg_temp.wa(),'LSP.77778',current_date,%L)$f$,pg_temp.oid('l6c'),pg_temp.owner()),'tidak boleh dibuat langsung','L4 INSERT header laporan langsung tanpa izin RPC (superuser, nomor unik, perintah belum punya laporan): ditolak oleh penjaga');
select pg_temp.ok(pg_temp.dml('select * from public.opname_laporan_items',pg_temp.uid(3)) like 'ERR|%' or pg_temp.dml('select * from public.opname_laporan_items',pg_temp.uid(3))='OK|0','L9 Admin Online baca langsung: tidak ada baris');

select pg_temp.as_(pg_temp.owner());
-- ═════════ L10 syarat simpan, replay, jalur lain ═════════
do $$begin perform pg_temp.mkl('v1',10,100);perform pg_temp.mkl('v2',10,100);end$$;
do $$begin perform pg_temp.ord('l10g');perform pg_temp.ordp('l10e',array['v1']);perform pg_temp.ordp('l10x',array['v1']);perform pg_temp.ordp('l10m',array['v1','v2']);perform pg_temp.ordp('l10n',array['v1','v2']);perform pg_temp.ordp('l10i',array['v1']);perform pg_temp.ordp('l10f',array['v1']);end$$;
select pg_temp.lock('l10g','v1',8);
select pg_temp.ok(pg_temp.svr('l10g','{}',pg_temp.owner()) like 'ERR|%OPNAME_LAPORAN_BUKAN_SEBAGIAN%','L10 SO GLOBAL (tanpa daftar) tidak bisa disimpan sebagai laporan: OPNAME_LAPORAN_BUKAN_SEBAGIAN (global tetap lewat posting)');
select pg_temp.ok(pg_temp.svr('l10e','{}',pg_temp.owner()) like 'ERR|%Belum ada barang yang dihitung%','L10 tanpa satu pun hitungan: ditolak "Belum ada barang yang dihitung"');
select pg_temp.ok(pg_temp.svr('l10e','{"v2":5}',pg_temp.owner()) like 'ERR|%di luar lingkup%','L10 hitungan di luar daftar: ditolak "Hitungan di luar lingkup"');
select pg_temp.ok(pg_temp.rpr(format('public.simpan_opname_laporan(%L,current_date,%L::jsonb)',pg_temp.oid('l10e'),jsonb_build_object(pg_temp.iid('v1')::text,-1)::text),pg_temp.owner()) like 'ERR|%' and pg_temp.rpr(format('public.simpan_opname_laporan(%L,current_date,%L::jsonb)',pg_temp.oid('l10e'),jsonb_build_object(pg_temp.iid('v1')::text,'abc')::text),pg_temp.owner()) like 'ERR|%' and pg_temp.rpr(format('public.simpan_opname_laporan(%L,current_date,%L::jsonb)',pg_temp.oid('l10e'),'[]'),pg_temp.owner()) like 'ERR|%' and pg_temp.rpr(format('public.simpan_opname_laporan(null,current_date,%L::jsonb)','{}'),pg_temp.owner()) like 'ERR|%' and pg_temp.rpr(format('public.simpan_opname_laporan(%L,null,%L::jsonb)',pg_temp.oid('l10e'),'{}'),pg_temp.owner()) like 'ERR|%','L10 jumlah negatif, bukan angka, bukan objek, perintah/tanggal kosong: semua ditolak');
do $$begin alter table public.items disable trigger user;update public.items set is_active=false where id=pg_temp.iid('v2');alter table public.items enable trigger user;end$$;
select pg_temp.lock('l10i','v1',9);
select pg_temp.ok(pg_temp.svr('l10i','{}',pg_temp.owner()) like 'OK|%','L10 barang lain di master yang nonaktif tidak menghalangi laporan barang daftar yang aktif');
do $$begin perform pg_temp.mkl('v3',10,100);perform pg_temp.ordp('l10j',array['v3']);end$$;
do $$begin alter table public.items disable trigger user;update public.items set is_active=false where id=pg_temp.iid('v3');alter table public.items enable trigger user;end$$;
select pg_temp.ok(pg_temp.svr('l10j','{"v3":5}',pg_temp.owner()) like 'ERR|%Barang hitungan bukan persediaan aktif%','L10 barang dalam hitungan tidak aktif: ditolak seperti posting');
do $$begin alter table public.items disable trigger user;update public.items set is_active=true where id=pg_temp.iid('v2');alter table public.items enable trigger user;end$$;
-- barang belum dikunci dan stoknya bergerak sejak SO dibuat
do $$begin perform pg_temp.mkl('v4',10,100);perform pg_temp.ordp('l10p',array['v4']);end$$;
update public.stock_moves set created_at=now()-interval '1 hour' where item_id=pg_temp.iid('v4');
update public.opname_orders set created_at=now()-interval '3 hours' where id=pg_temp.oid('l10p');
do $$begin perform public.stock_out_fifo(pg_temp.wa(),pg_temp.iid('v4'),1,'sale','FX-SALE-v4',pg_temp.today());update public.stock_moves set created_at=now()-interval '30 minutes' where source_ref='FX-SALE-v4';end$$;
select pg_temp.ok(pg_temp.svr('l10p','{"v4":8}',pg_temp.owner()) like 'ERR|%belum dikunci dan stoknya sudah bergerak%','L10 barang belum dikunci yang stoknya bergerak sejak SO dibuat: ditolak (sama dengan posting: kebenaran selisih), pesan sama');
-- SO sudah Batal / Selesai
do $$begin perform pg_temp.ordp('l10b',array['v1']);end$$;
select pg_temp.ok(pg_temp.cl(format($f$select public.cancel_opname_draft(%L,'Batal uji laporan fiktif')$f$,pg_temp.oid('l10b')),pg_temp.owner())='OK' and pg_temp.svr('l10b','{"v1":5}',pg_temp.owner()) like 'ERR|%Opname tidak terbuka%','L10 perintah Batal: simpan laporan ditolak "Opname tidak terbuka"');
-- admin online
select pg_temp.ok(pg_temp.svr('l10f','{"v1":5}',pg_temp.uid(3)) like 'ERR|%','L10 Admin Online: ditolak');
select pg_temp.as_(pg_temp.owner());
-- jalur posting tetap tertutup untuk SO sebagian Terbuka
select pg_temp.lock('l10f','v1',7);
select pg_temp.ok(pg_temp.tryps('l10f',null,pg_temp.owner())='P0001|'||pg_temp.msg(),'L10 post_opname_atomic untuk SO sebagian Terbuka: tetap ditolak OPNAME_PARTIAL_LAPORAN (pagar #660 utuh)');
select pg_temp.ok(pg_temp.cl(format($f$insert into public.opname_results(id,no_hasil,order_id,tanggal) values(gen_random_uuid(),'OPR.LP.X1',%L,current_date)$f$,pg_temp.oid('l10f')),pg_temp.staf())=pg_temp.msg(),'L10 insert langsung opname_results untuk SO sebagian: tetap ditolak');
-- replay setelah simpan: payload sama
select pg_temp.lock('l10m','v1',6);
select pg_temp.st('l10m',pg_temp.sv('l10m','{"v2":7}',pg_temp.owner()));
select pg_temp.ok(pg_temp.gv('l10m') like 'OK|%' and pg_temp.rev('l10m',1,'payload')::jsonb->'counts' is not null and pg_temp.nit('l10m')=2,'L10 simpan dengan satu hitungan terkunci + satu diketik: 2 baris');

select pg_temp.as_(pg_temp.owner());
-- ═════════ L11 SO sebagian LAMA yang sudah diposting tidak tersentuh ═════════
do $$begin perform pg_temp.mkl('o1',10,100);perform pg_temp.mkl('o2',10,100);perform pg_temp.ordp('l11old',array['o1','o2']);end$$;
select pg_temp.lock('l11old','o1',8);select pg_temp.lock('l11old','o2',12);
select pg_temp.gate(false,'posting lama fiktif uji laporan');
do $$begin perform pg_temp.post('l11old',null,pg_temp.owner());end$$;
select pg_temp.gate(true,'nyalakan lagi pagar uji laporan');
select pg_temp.ok((select status::text from public.opname_orders where id=pg_temp.oid('l11old'))='Selesai' and exists(select 1 from public.opname_results where order_id=pg_temp.oid('l11old')),'L11 (persiapan) SO sebagian lama diposting saat sakelar OFF: hasil + kuitansi ada');
select pg_temp.st('l11md5',(select md5(coalesce(string_agg(x,'|' order by x),'')) from (select r::text x from public.opname_results r where order_id=pg_temp.oid('l11old') union all select i::text from public.opname_result_items i join public.opname_results r on r.id=i.result_id where r.order_id=pg_temp.oid('l11old') union all select p::text from public.opname_posting_receipts p where order_id=pg_temp.oid('l11old') union all select m::text from public.stock_moves m where m.source='opname' and m.source_ref=(select no_hasil from public.opname_results where order_id=pg_temp.oid('l11old'))) q));
select pg_temp.ok(pg_temp.rpr(format('public.baca_opname_laporan(null,%L)',pg_temp.oid('l11old')),pg_temp.owner()) like 'ERR|%','L11 perintah lama yang diposting TIDAK punya laporan: pembaca menolak (tidak mengarang laporan dari hasil lama)');
select pg_temp.ok(pg_temp.sv('l11old','{}',pg_temp.owner()) like 'ERR|%','L11 simpan laporan pada SO lama yang sudah Selesai (diposting): ditolak');
select pg_temp.ok(pg_temp.qn('select count(*) from public.opname_laporan where order_id='||quote_literal(pg_temp.oid('l11old')))=0,'L11 tidak ada baris laporan untuk SO lama');
-- sesudah semua aktivitas laporan lain, hasil lama tetap sama
select pg_temp.ok((select md5(coalesce(string_agg(x,'|' order by x),'')) from (select r::text x from public.opname_results r where order_id=pg_temp.oid('l11old') union all select i::text from public.opname_result_items i join public.opname_results r on r.id=i.result_id where r.order_id=pg_temp.oid('l11old') union all select p::text from public.opname_posting_receipts p where order_id=pg_temp.oid('l11old') union all select m::text from public.stock_moves m where m.source='opname' and m.source_ref=(select no_hasil from public.opname_results where order_id=pg_temp.oid('l11old'))) q)=pg_temp.gv('l11md5'),'L11 hasil, item hasil, kuitansi, dan mutasi SO lama identik byte setelah semua simpan/ubah/batal laporan');
select pg_temp.ok(pg_temp.tryps('l11old',null,pg_temp.owner())='OK','L11 coba ulang posting SO lama (payload sama): kuitansi lama dikembalikan (idempoten), pagar tidak ikut campur');

select pg_temp.as_(pg_temp.owner());
-- ═════════ L12 SO global sesudah laporan: tidak berubah ═════════
do $$begin perform pg_temp.mkl('g1',10,100);perform pg_temp.ord('l12g');end$$;
select pg_temp.lock('l12g','g1',7);
select pg_temp.ok(pg_temp.tryps('l12g',null,pg_temp.owner())='OK','L12 SO global (tanpa daftar) sesudah semua laporan di atas: posting berhasil seperti hari ini');
do $$begin perform pg_temp.post('l12g',null,pg_temp.owner());end$$;
select pg_temp.ok(pg_temp.sq('g1')=7 and (select count(*) from public.stock_moves where source='opname' and source_ref=pg_temp.ref('l12g'))=1 and pg_temp.ref('l12g') ~ '^OPR\.[0-9]+$','L12 SO global diposting: stok 10 -> 7, 1 mutasi opname, nomor OPR berseri OPR.nnnnn');

select pg_temp.as_(pg_temp.owner());
-- ═════════ L13 daftar: laporan menurut gudang, tidak menembus cabang ═════════
select pg_temp.ok(pg_temp.rpr(format('public.daftar_opname_laporan(%L,100,0)',pg_temp.wa()),pg_temp.uid(1)) like 'OK|%','L13 daftar per gudang berfungsi');
select pg_temp.ok((pg_temp.j(pg_temp.rpr('public.daftar_opname_laporan(null,2,0)',pg_temp.uid(1)))->'baris') is not null and jsonb_array_length(pg_temp.j(pg_temp.rpr('public.daftar_opname_laporan(null,2,0)',pg_temp.uid(1)))->'baris')=2,'L13 batas halaman (limit 2) dihormati');
select pg_temp.ok(pg_temp.rpr('public.daftar_opname_laporan(null,100000,0)',pg_temp.uid(1)) like 'OK|%' or pg_temp.rpr('public.daftar_opname_laporan(null,100000,0)',pg_temp.uid(1)) like 'ERR|%','L13 limit berlebihan dipotong atau ditolak (tidak crash)');


-- ═════════ L14 penjaga langsung (dengan izin RPC dipalsukan): setiap penjaga punya pesan sendiri ═════════
select pg_temp.as_(pg_temp.owner());
create function pg_temp.permit_try(stmt text,label text) returns text language plpgsql as $$begin
 perform set_config('kamo.opname_laporan_write',pg_temp.lid(label)::text,true);
 begin execute stmt;raise exception 'TRY_OK';
 exception when others then perform set_config('kamo.opname_laporan_write','',true);return case when sqlerrm='TRY_OK' then 'OK' else sqlerrm end;end;end$$;
select pg_temp.ok(pg_temp.permit_try(format($f$update public.opname_laporan set no_bukti='LSP.99998' where id=%L$f$,pg_temp.lid('l2')),'l2') like 'Identitas laporan SO%','L14 izin ada tetapi nomor bukti diganti: ditolak (identitas laporan kekal)');
select pg_temp.ok(pg_temp.permit_try(format($f$update public.opname_laporan set tanggal=current_date-100 where id=%L$f$,pg_temp.lid('l2')),'l2') like 'Identitas laporan SO%','L14 izin ada tetapi tanggal laporan diganti: ditolak');
select pg_temp.ok(pg_temp.permit_try(format($f$update public.opname_laporan set dibuat_oleh=null where id=%L$f$,pg_temp.lid('l2')),'l2') like 'Identitas laporan SO%','L14 izin ada tetapi pembuat diganti: ditolak');
select pg_temp.ok(pg_temp.permit_try(format($f$update public.opname_laporan set order_id=%L where id=%L$f$,pg_temp.oid('l3'),pg_temp.lid('l2')),'l2') like 'Identitas laporan SO%','L14 izin ada tetapi perintah laporan dipindah: ditolak');
select pg_temp.ok(pg_temp.permit_try(format($f$update public.opname_laporan set revisi_terakhir=99 where id=%L$f$,pg_temp.lid('l2')),'l2') like 'revisi_terakhir harus%','L14 izin ada tetapi revisi_terakhir diloncatkan ke 99: ditolak');
select pg_temp.ok(pg_temp.permit_try(format($f$update public.opname_laporan set revisi_terakhir=0 where id=%L$f$,pg_temp.lid('l2')),'l2') like 'revisi_terakhir harus%','L14 izin ada tetapi revisi_terakhir diturunkan ke 0: ditolak');
select pg_temp.ok(pg_temp.permit_try(format($f$update public.opname_laporan set status='aktif',batal_at=null,batal_oleh=null,batal_oleh_nama=null,batal_alasan=null where id=%L$f$,pg_temp.lid('l1')),'l1') like '%sudah dibatalkan%','L14 izin ada tetapi laporan BATAL dibuka kembali: ditolak');
select pg_temp.ok(pg_temp.permit_try(format($f$update public.opname_laporan set batal_alasan='diganti' where id=%L$f$,pg_temp.lid('l1')),'l1') like '%sudah dibatalkan%','L14 izin ada tetapi alasan batal diganti: ditolak');
select pg_temp.ok(pg_temp.permit_try(format($f$update public.opname_laporan set status='batal' where id=%L$f$,pg_temp.lid('l2')),'l2') like '%opname_laporan_batal_bukti%','L14 status batal tanpa bukti pembatalan (tanpa waktu/siapa/alasan): ditolak CHECK');
select pg_temp.ok(pg_temp.permit_try(format($f$update public.opname_laporan set status='batal',batal_at=now(),batal_oleh=%L,batal_alasan='ab' where id=%L$f$,pg_temp.owner(),pg_temp.lid('l2')),'l2') like '%opname_laporan_batal_bukti%','L14 batal dengan alasan 2 karakter: ditolak CHECK');
select pg_temp.ok(pg_temp.permit_try(format($f$insert into public.opname_laporan(id,order_id,warehouse_id,no_bukti,tanggal,status,revisi_terakhir,batal_at,batal_oleh,batal_alasan) values(%L,%L,pg_temp.wa(),'LSP.88881',current_date,'batal',0,now(),%L,'alasan batal')$f$,pg_temp.lid('l2'),pg_temp.oid('l6c'),pg_temp.owner()),'l2') like 'Laporan SO baru harus aktif%','L14 laporan BARU langsung berstatus batal: ditolak');
select pg_temp.ok(pg_temp.permit_try(format($f$insert into public.opname_laporan(id,order_id,warehouse_id,no_bukti,tanggal,status,revisi_terakhir) values(%L,%L,pg_temp.wa(),'LSP.88882',current_date,'aktif',5)$f$,pg_temp.lid('l2'),pg_temp.oid('l6c')),'l2') like 'Laporan SO baru harus aktif%','L14 laporan BARU langsung dengan revisi_terakhir 5: ditolak');
select pg_temp.ok(pg_temp.qt(format($f$select 'x' from public.opname_laporan_revisi where laporan_id=%L and revisi=1$f$,pg_temp.lid('l2')))='x','L14 (sanity) revisi 1 laporan l2 ada');
select pg_temp.ok(pg_temp.permit_try(format($f$insert into public.opname_laporan_items(revisi_id,item_id,kode,nama,qty_sistem,stok_saat_simpan,belum_dihitung) values((select id from public.opname_laporan_revisi where laporan_id=%L and revisi=1),%L,'X','X',1,1,true)$f$,pg_temp.lid('l1'),pg_temp.iid('z')),'l1') like '%revisi lama%','L14 barang ditambahkan ke revisi LAMA (walau izin ada): ditolak');
select pg_temp.ok(pg_temp.permit_try(format($f$insert into public.opname_laporan_items(revisi_id,item_id,kode,nama,qty_sistem,stok_saat_simpan,belum_dihitung) values((select id from public.opname_laporan_revisi where laporan_id=%L and revisi=1),%L,'X','X',1,1,true)$f$,pg_temp.lid('l2'),pg_temp.iid('z')),'l3') like '%tidak boleh dibuat langsung%','L14 barang ke laporan lain dengan izin untuk laporan berbeda: ditolak (izin terikat id laporan)');
select pg_temp.reject(format($f$insert into public.opname_laporan_items(revisi_id,item_id,kode,nama,qty_sistem,stok_saat_simpan,belum_dihitung) values((select id from public.opname_laporan_revisi where laporan_id=%L and revisi=1),%L,'X','X',1,1,true)$f$,pg_temp.lid('l2'),pg_temp.iid('z')),'tidak boleh dibuat langsung','L14 INSERT barang laporan langsung tanpa izin: ditolak');
select pg_temp.reject($f$delete from public.opname_laporan_items$f$,'tidak boleh dihapus','L14 DELETE barang laporan langsung (superuser): ditolak');
select pg_temp.reject(format($f$delete from public.opname_laporan where id=%L$f$,pg_temp.lid('l2')),'tidak boleh dihapus','L14 DELETE header laporan langsung (superuser): ditolak');
select pg_temp.reject(format($f$update public.opname_laporan_items set nilai_hpp=0 where revisi_id in(select id from public.opname_laporan_revisi where laporan_id=%L)$f$,pg_temp.lid('l2')),'tidak boleh diubah','L14 UPDATE barang laporan (nilai) langsung: ditolak');
select pg_temp.reject(format($f$update public.opname_laporan_revisi set ringkasan='{}' where laporan_id=%L$f$,pg_temp.lid('l2')),'tidak boleh diubah','L14 UPDATE ringkasan revisi: ditolak');
select pg_temp.reject(format($f$update public.opname_laporan_revisi set payload='{}' where laporan_id=%L$f$,pg_temp.lid('l2')),'tidak boleh diubah','L14 UPDATE payload revisi: ditolak');
-- permit tidak tersisa sesudah RPC
select pg_temp.ok(coalesce(current_setting('kamo.opname_laporan_write',true),'')='','L14 izin tulis tidak tertinggal sesudah RPC (kosong)');
-- isi ringkasan revisi 1 laporan l1
select pg_temp.ok((pg_temp.rev('l1',1,'ringkasan')::jsonb->>'qty_minus')::numeric=2 and (pg_temp.rev('l1',1,'ringkasan')::jsonb->>'qty_plus')::numeric=4 and (pg_temp.rev('l1',1,'ringkasan')::jsonb->>'jumlah_barang')='3','L14 ringkasan revisi 1 (qty): minus 2, plus 4, 3 barang');
select pg_temp.ok(pg_temp.near((pg_temp.rev('l1',1,'ringkasan_nilai')::jsonb->>'hpp_minus')::numeric,-200) and pg_temp.near((pg_temp.rev('l1',1,'ringkasan_nilai')::jsonb->>'hpp_plus')::numeric,448) and pg_temp.near((pg_temp.rev('l1',1,'ringkasan_nilai')::jsonb->>'hpp_neto')::numeric,248) and pg_temp.near((pg_temp.rev('l1',1,'ringkasan_nilai')::jsonb->>'jual_neto')::numeric,8000),'L14 ringkasan nilai revisi 1: HPP minus -200, plus 448, neto 248; jual neto 8000');
select pg_temp.ok((pg_temp.rev('l1',2,'ringkasan')::jsonb->>'jumlah_berubah')='1' and (pg_temp.rev('l1',3,'ringkasan')::jsonb->>'jumlah_berubah')='2','L14 ringkasan revisi 2: 1 baris berubah dari revisi 1; revisi 3: 2 baris berubah dari revisi 2');
select pg_temp.ok((pg_temp.rev('l1',1,'ringkasan')::jsonb->>'jumlah_berubah') is null,'L14 revisi 1 tidak punya pembanding (jumlah_berubah null)');
select pg_temp.ok(pg_temp.bc('l1',pg_temp.uid(1),77) like 'ERR|%','L14 membaca revisi yang tidak ada (77): ditolak');


-- ═════════ L15 celah yang ditemukan mutan: cabang lain (Finance), harga cabang, rata-rata bergerak, edit memakai foto kunci pertama ═════════
select pg_temp.as_(pg_temp.owner());
insert into auth.users(id,raw_user_meta_data) values('a5100000-0000-4000-8000-000000000009','{"full_name":"PG finance cabang lain"}');
update profiles set role='FINANCE',is_active=true where id='a5100000-0000-4000-8000-000000000009';
insert into user_branches(user_id,branch_id) values('a5100000-0000-4000-8000-000000000009','a5200000-0000-4000-8000-000000000002');
select pg_temp.ok(pg_temp.bc('l3',pg_temp.uid(6)) like 'OK|%','L15 sanity: Finance cabang A membaca laporan gudang A');
select pg_temp.ok(pg_temp.bc('l3',pg_temp.uid(9)) like 'ERR|42501|%','L15 Finance dari cabang LAIN: baca laporan gudang A ditolak (42501)');
select pg_temp.ok((pg_temp.j(pg_temp.rp('public.daftar_opname_laporan(null,100,0)',pg_temp.uid(9)))->>'total')='0' and (pg_temp.j(pg_temp.rp('public.daftar_opname_laporan(null,100,0)',pg_temp.uid(9)))->'baris')='[]'::jsonb,'L15 Finance cabang lain: daftar laporan kosong (0), tidak melihat laporan gudang A');
select pg_temp.ok((pg_temp.j(pg_temp.rp('public.daftar_opname_laporan(null,100,0)',pg_temp.uid(6)))->>'total')::int>=3,'L15 sanity: Finance cabang A melihat laporan gudang A di daftar');
select pg_temp.ok((pg_temp.j(pg_temp.rp(format('public.daftar_opname_laporan(%L,100,0)',pg_temp.wa()),pg_temp.uid(4)))->>'total')='0','L15 staf cabang lain: daftar gudang A kosong');
-- harga jual cabang (item_branch_prices) dipakai untuk nilai jual
select pg_temp.mk('bp1',1000,0);select pg_temp.lay('bp1',10,100,9);
insert into public.item_branch_prices(item_id,branch_id,unit,sell_price) values(pg_temp.iid('bp1'),'a5200000-0000-4000-8000-000000000001','PCS',1500);
do $$begin perform pg_temp.ordp('l15b',array['bp1']);end$$;
select pg_temp.lock('l15b','bp1',8);
select pg_temp.st('l15b',pg_temp.sv('l15b','{}',pg_temp.owner()));
select pg_temp.ok(pg_temp.num(pg_temp.itm('l15b','bp1',1,'harga_jual'))=1500 and pg_temp.num(pg_temp.itm('l15b','bp1',1,'nilai_jual'))=-3000,'L15 harga jual CABANG (1500) dipakai, bukan harga master (1000): nilai jual -3000 ['||coalesce(pg_temp.itm('l15b','bp1',1,'harga_jual'),'-')||'/'||coalesce(pg_temp.itm('l15b','bp1',1,'nilai_jual'),'-')||']');
-- edit: foto kunci pertama dan jam kunci dipakai ulang; barang belum dihitung tidak bisa diubah
select pg_temp.mk('e1',1000,0);select pg_temp.lay('e1',10,100,9);select pg_temp.mk('e2',1000,0);select pg_temp.lay('e2',10,100,9);select pg_temp.mk('e3',1000,0);select pg_temp.lay('e3',10,100,9);
do $$begin perform pg_temp.ordp('l15e',array['e1','e2','e3']);end$$;
select pg_temp.lock('l15e','e1',8);select pg_temp.lock('l15e','e2',9);
select pg_temp.sale('e1',2,'e1a');
select pg_temp.st('l15e',pg_temp.sv('l15e','{}',pg_temp.owner()));
select pg_temp.ok(pg_temp.num(pg_temp.itm('l15e','e1',1,'qty_sistem'))=10 and pg_temp.num(pg_temp.itm('l15e','e1',1,'terjual_sejak_kunci'))=2 and pg_temp.num(pg_temp.itm('l15e','e1',1,'stok_saat_simpan'))=8 and pg_temp.itm('l15e','e3',1,'belum_dihitung')='true','L15 laporan awal: e1 sistem 10 (foto kunci), laku 2, stok sekarang 8; e3 belum dihitung ['||coalesce(pg_temp.gv('l15e'),'-')||']');
select pg_temp.sale('e1',1,'e1b');
select pg_temp.st('l15e_ub',pg_temp.ub('l15e','{"e1":7}','koreksi hitungan e1',pg_temp.owner()));
select pg_temp.ok(pg_temp.gv('l15e_ub') like 'OK|%' and pg_temp.nrev('l15e')=2,'L15 edit e1 -> revisi 2 ['||left(pg_temp.gv('l15e_ub'),100)||']');
select pg_temp.ok(pg_temp.num(pg_temp.itm('l15e','e1',2,'qty_sistem'))=10,'L15 edit: qty sistem tetap FOTO KUNCI PERTAMA (10), bukan stok hidup (7)');
select pg_temp.ok(pg_temp.num(pg_temp.itm('l15e','e1',2,'terjual_sejak_kunci'))=3,'L15 edit: laku sejak kunci dihitung ulang dari jam kunci PERTAMA (3 = 2 + 1), jam tidak hilang');
select pg_temp.ok(pg_temp.num(pg_temp.itm('l15e','e1',2,'selisih'))=-3 and pg_temp.num(pg_temp.itm('l15e','e1',2,'stok_saat_simpan'))=7,'L15 edit: selisih fisik 7 - sistem 10 = -3; stok saat simpan 7');
select pg_temp.ok(pg_temp.ub('l15e','{"e3":5}','e3 belum dihitung',pg_temp.owner()) like 'ERR|%' and pg_temp.nrev('l15e')=2,'L15 edit barang yang BELUM dihitung pada laporan: ditolak, tidak ada revisi baru');
-- rata-rata bergerak: nilai kurang memakai biaya rata-rata gudang seperti posting
select pg_temp.twin('ma1','6@100,4@130',0);
do $$begin update public.inventory_costing_settings set method='moving_average';end$$;
do $$begin perform pg_temp.ordp('l15m',array['ma1']);perform pg_temp.ord('l15mg');end$$;
select pg_temp.lock('l15m','ma1',7);select pg_temp.lock('l15mg','ma12',7);
select pg_temp.st('l15m',pg_temp.sv('l15m','{}',pg_temp.owner()));
do $$begin perform pg_temp.post('l15mg',null,pg_temp.owner());end$$;
select pg_temp.ok(pg_temp.itm('l15m','ma1',1,'hpp_sumber') like '%rata-rata%' and pg_temp.near(pg_temp.num(pg_temp.itm('l15m','ma1',1,'nilai_hpp')),pg_temp.mv('ma12','opname',pg_temp.ref('l15mg'))) and pg_temp.num(pg_temp.itm('l15m','ma1',1,'nilai_hpp'))<0,'L15 rata-rata bergerak: HPP laporan '||coalesce(pg_temp.itm('l15m','ma1',1,'nilai_hpp'),'-')||' = mutasi posting '||pg_temp.mv('ma12','opname',pg_temp.ref('l15mg'))||' (sumber '||coalesce(pg_temp.itm('l15m','ma1',1,'hpp_sumber'),'-')||')');
do $$begin update public.inventory_costing_settings set method='fifo';end$$;

-- ═════════ akhir ═════════
select pg_temp.ok((select count(*) from rec where not pass)=0,'S99 tidak ada kasus gagal di atas ('||(select count(*) from rec where not pass)||' gagal dari '||(select count(*) from rec)||')');
do $$declare f int;begin select count(*) into f from rec where not pass;if f>0 then raise exception 'BP_SUITE_FAILED % kasus gagal',f;end if;end$$;
rollback;
