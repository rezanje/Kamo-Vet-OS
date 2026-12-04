-- PAGAR-DARURAT-SO-PARTIAL (migrasi *_so_partial_pagar_darurat): fictional fixtures in disposable PostgreSQL only; everything rolls back.
-- Aturan yang dibuktikan: SO SEBAGIAN (perintah opname yang punya daftar barang) TIDAK bisa lagi diposting lewat post_opname_atomic: ditolak dengan
-- OPNAME_PARTIAL_LAPORAN, satu transaksi gagal, tidak ada efek (stok, lapisan, mutasi, jurnal, hasil, kuitansi, faktur, tagihan, nomor OPR). SO GLOBAL (tanpa daftar
-- barang) tidak berubah. Koreksi SO per baris, pembatalan draf, pembacaan hasil lama, kunci/buka/simpan hitungan tidak berubah. Sakelar darurat (opname_partial_gate)
-- OFF = perilaku lama; baris sakelar hilang = pagar tetap ON.
-- Pencatat lulus/gagal (BP_PASS / BP_FAIL): saat RED semua kasus gagal tercantum, bukan hanya yang pertama. Akhir berkas: galat bila ada yang gagal.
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

-- ═════════ S0 objek, ACL, pagar terpasang ═════════
select pg_temp.ok(to_regclass('public.opname_partial_gate') is not null,'S0 tabel opname_partial_gate ada');
select pg_temp.ok(to_regclass('public.opname_partial_gate_log') is not null,'S0 tabel opname_partial_gate_log ada');
select pg_temp.ok(coalesce((select relrowsecurity from pg_class where oid=to_regclass('public.opname_partial_gate')),false) and coalesce((select relrowsecurity from pg_class where oid=to_regclass('public.opname_partial_gate_log')),false),'S0 kedua tabel memakai RLS');
select pg_temp.ok(to_regclass('public.opname_partial_gate') is not null and to_regclass('public.opname_partial_gate_log') is not null and not exists(select 1 from pg_class c,aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a where c.oid in(to_regclass('public.opname_partial_gate'),to_regclass('public.opname_partial_gate_log')) and (a.grantee=0 or a.grantee in(select oid from pg_roles where rolname in('anon','authenticated','service_role')))),'S0 klien (PUBLIC/anon/authenticated/service_role) tanpa hak apa pun pada kedua tabel');
select pg_temp.ok(pg_temp.qn('select count(*) from public.opname_partial_gate')=1 and pg_temp.qb('select enabled from public.opname_partial_gate where id'),'S0 tepat satu baris sakelar dan bawaannya ON (pagar menyala)');
select pg_temp.ok(pg_temp.qb($q$select pg_get_expr(d.adbin,d.adrelid)='true' from pg_attrdef d join pg_attribute at on at.attrelid=d.adrelid and at.attnum=d.adnum where d.adrelid='public.opname_partial_gate'::regclass and at.attname='enabled'$q$),'S0 kolom enabled berdefault TRUE (baris baru = pagar menyala)');
select pg_temp.ok(exists(select 1 from pg_trigger t where t.tgrelid='public.opname_results'::regclass and t.tgname='a00_opname_partial_fence' and not t.tgisinternal and t.tgenabled='O' and (t.tgtype & 1)=1 and (t.tgtype & 2)=2 and (t.tgtype & 4)=4),'S0 trigger a00_opname_partial_fence: BEFORE INSERT per baris pada opname_results, aktif');
select pg_temp.ok(exists(select 1 from pg_trigger t where t.tgrelid='public.opname_results'::regclass and t.tgname='a00_opname_partial_fence') and (select min(t.tgname) from pg_trigger t where t.tgrelid='public.opname_results'::regclass and not t.tgisinternal and (t.tgtype & 2)=2 and (t.tgtype & 1)=1)='a00_opname_partial_fence','S0 pagar berjalan PALING AWAL di antara trigger BEFORE per-baris opname_results (pesan jelas mengalahkan pagar lain)');
select pg_temp.ok(to_regprocedure('public.opname_partial_fence()') is not null and coalesce((select p.prosecdef and array_to_string(p.proconfig,',') like '%search_path=""%' from pg_proc p where p.oid=to_regprocedure('public.opname_partial_fence()')),false),'S0 fungsi pagar: SECURITY DEFINER + search_path kosong');
select pg_temp.ok(to_regprocedure('public.opname_partial_fence()') is not null and not exists(select 1 from pg_proc p,aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid=to_regprocedure('public.opname_partial_fence()') and (a.grantee=0 or a.grantee in(select oid from pg_roles where rolname in('anon','authenticated','service_role')))),'S0 fungsi pagar tanpa EXECUTE untuk klien');
select pg_temp.ok(to_regprocedure('public.opname_partial_gate_aktif()') is not null and pg_temp.qb($q$select has_function_privilege('authenticated','public.opname_partial_gate_aktif()','EXECUTE') and not has_function_privilege('anon','public.opname_partial_gate_aktif()','EXECUTE') and not has_function_privilege('service_role','public.opname_partial_gate_aktif()','EXECUTE')$q$),'S0 pembaca status pagar: hanya authenticated');
select pg_temp.ok(to_regprocedure('public.opname_partial_gate_aktif()') is not null and pg_temp.qb($q$select position('admin_online_private.deny_admin_online' in pg_get_functiondef('public.opname_partial_gate_aktif()'::regprocedure))>0$q$),'S0 pembaca status pagar memakai penjaga Admin Online');
select pg_temp.ok(to_regclass('public.opname_partial_gate') is not null and to_regclass('public.opname_partial_gate_log') is not null and pg_temp.qb($q$select exists(select 1 from pg_trigger where tgrelid='public.opname_partial_gate'::regclass and tgname='zz_admin_online_write_fence') and exists(select 1 from pg_trigger where tgrelid='public.opname_partial_gate_log'::regclass and tgname='zz_admin_online_write_fence') and exists(select 1 from pg_policy where polrelid='public.opname_partial_gate'::regclass and polname='admin_online_fence_r') and exists(select 1 from pg_policy where polrelid='public.opname_partial_gate_log'::regclass and polname='admin_online_fence_r')$q$),'S0 pagar tulis/baca Admin Online mencakup kedua tabel baru');
select pg_temp.ok(position('insert into public.opname_results' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))>0 and position('perform admin_online_private.deny_admin_online();' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))>0 and position('opname_partial' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))=0,'S0 post_opname_atomic TIDAK diedit (tanpa kata pagar), tetap meng-insert opname_results dan memakai penjaga Admin Online');

-- ═════════ S1 SO sebagian 1 barang: ditolak, tanpa efek ═════════
select pg_temp.mkl('a1',10,100);select pg_temp.mkl('a2',10,200);
do $$begin perform pg_temp.ordp('s1',array['a1']);end$$;
select pg_temp.lock('s1','a1',8);
create temp table snap(k text primary key,v text);grant all on snap to public;
insert into snap values('s1',pg_temp.sn()),('s1n',pg_temp.nopr());
select pg_temp.ok(pg_temp.tryps('s1',null,pg_temp.owner())='P0001|'||pg_temp.msg(),'S1 SO sebagian 1 barang (kurang 2, terkunci): ditolak dengan OPNAME_PARTIAL_LAPORAN + kalimat resmi, SQLSTATE P0001');
select pg_temp.ok(pg_temp.sn()=(select v from snap where k='s1'),'S1 sesudah penolakan: stok, lapisan, mutasi, jurnal, hasil, kuitansi, hitungan, status, faktur, tagihan identik (md5 semua tabel)');
select pg_temp.ok(pg_temp.sq('a1')=10 and (select status::text from public.opname_orders where id=pg_temp.oid('s1'))='Terbuka' and not exists(select 1 from public.opname_results where order_id=pg_temp.oid('s1')),'S1 stok tetap 10, status tetap Terbuka, tidak ada hasil');
select pg_temp.ok(pg_temp.nopr()=(select v from snap where k='s1n'),'S1 nomor OPR berikutnya tidak berubah (penolakan tidak memakai nomor)');
select pg_temp.ok(pg_temp.tryps('s1',null,pg_temp.owner())=pg_temp.tryps('s1',null,pg_temp.owner()) and pg_temp.tryps('s1',null,pg_temp.owner()) like 'P0001|OPNAME_PARTIAL_LAPORAN%','S1 coba ulang (idempoten): galat yang sama setiap kali, sidik tetap sama');
select pg_temp.ok(pg_temp.sn()=(select v from snap where k='s1'),'S1 sidik sesudah 3 percobaan ulang tetap sama');
-- selisih LEBIH pada SO sebagian juga ditolak (tidak ada stok masuk, tidak ada jurnal)
do $$begin perform pg_temp.ordp('s1b',array['a2']);end$$;
select pg_temp.lock('s1b','a2',14);
insert into snap values('s1b',pg_temp.sn());
select pg_temp.ok(pg_temp.tryps('s1b',null,pg_temp.owner())='P0001|'||pg_temp.msg() and pg_temp.sn()=(select v from snap where k='s1b') and pg_temp.sq('a2')=10,'S1 selisih lebih (hitungan 14, stok 10) pada SO sebagian: ditolak, stok tetap 10, sidik sama');
-- hitungan diketik tetapi belum dikunci (p_counts): ditolak dan tidak menulis hitungan
do $$begin perform pg_temp.ordp('s1c',array['a1','a2']);end$$;
insert into snap values('s1c',pg_temp.sn());
select pg_temp.ok(pg_temp.tryps('s1c','{"a1":7,"a2":9}',pg_temp.owner())='P0001|'||pg_temp.msg() and pg_temp.sn()=(select v from snap where k='s1c') and not exists(select 1 from public.opname_counts where order_id=pg_temp.oid('s1c')),'S1 hitungan hanya diketik (belum dikunci): ditolak, tidak ada baris hitungan baru tertinggal');

-- ═════════ S2 SO sebagian 30 barang (campuran kurang / lebih / sama, sebagian terkunci sebagian diketik) ═════════
do $$declare i int;begin for i in 1..30 loop perform pg_temp.mkl('b'||i,10+i,50+i);end loop;end$$;
do $$begin perform pg_temp.ordp('s2',(select array_agg('b'||i) from generate_series(1,30) i));end$$;
do $$declare i int;begin for i in 1..20 loop perform pg_temp.lock('s2','b'||i,case i%3 when 0 then 10+i when 1 then 10+i-2 else 10+i+3 end);end loop;end$$;
insert into snap values('s2',pg_temp.sn());
select pg_temp.ok(pg_temp.tryps('s2',(select jsonb_object_agg('b'||i,10+i-1) from generate_series(21,30) i),pg_temp.owner())='P0001|'||pg_temp.msg(),'S2 SO sebagian 30 barang (20 terkunci + 10 diketik): ditolak OPNAME_PARTIAL_LAPORAN');
select pg_temp.ok(pg_temp.sn()=(select v from snap where k='s2'),'S2 30 barang: tidak ada efek apa pun (md5 semua tabel identik)');
select pg_temp.ok((select count(*) from public.opname_counts where order_id=pg_temp.oid('s2'))=20 and (select count(*) from public.stock_moves where source='opname')=0 and pg_temp.jn()=0,'S2 30 barang: 20 hitungan terkunci tetap ada, 0 mutasi opname, 0 jurnal opname');

-- ═════════ S3 daftar OTOMATIS (20 terlaris + 10 acak) lewat opname_daftar_hitung ═════════
do $$declare i int;begin for i in 1..45 loop perform pg_temp.mkl('c'||i,20,30);end loop;end$$;
do $$
declare sid uuid:=gen_random_uuid();i int;begin
 alter table public.sales disable trigger user;alter table public.sale_items disable trigger user;
 insert into public.sales(id,branch_id,created_at) values(sid,'a5200000-0000-4000-8000-000000000001',now()-interval '3 days');
 for i in 1..25 loop insert into public.sale_items(sale_id,item_id,nama,qty,harga) values(sid,pg_temp.iid('c'||i),'jual c'||i,100-i,1000);end loop;
 alter table public.sales enable trigger user;alter table public.sale_items enable trigger user;
end$$;
create temp table autolist(item_id uuid,alasan text);grant all on autolist to public;
do $$begin insert into autolist select * from public.opname_daftar_hitung('a5300000-0000-4000-8000-000000000001',20,10);end$$;
select pg_temp.ok((select count(*) from autolist)=30 and (select count(*) from autolist where alasan='terlaris')=20 and (select count(*) from autolist where alasan='acak')=10,'S3 fixture: opname_daftar_hitung memberi 20 terlaris + 10 acak');
do $$declare o uuid:=pg_temp.ord('s3');begin insert into public.opname_order_items(order_id,item_id) select o,item_id from autolist;end$$;
do $$declare r record;n int:=0;begin for r in select i.code,item_id from autolist a join it i on i.id=a.item_id order by i.code loop n:=n+1;if n%2=0 then perform pg_temp.lock('s3',r.code,case when n%4=0 then 17 else 22 end);end if;end loop;end$$;
insert into snap values('s3',pg_temp.sn());
select pg_temp.ok(pg_temp.tryps('s3',(select jsonb_object_agg(i.code,19) from autolist a join it i on i.id=a.item_id where not exists(select 1 from public.opname_counts c where c.order_id=pg_temp.oid('s3') and c.item_id=a.item_id)),pg_temp.owner())='P0001|'||pg_temp.msg(),'S3 SO sebagian dari daftar otomatis (30 barang): ditolak OPNAME_PARTIAL_LAPORAN');
select pg_temp.ok(pg_temp.sn()=(select v from snap where k='s3'),'S3 daftar otomatis: tidak ada efek apa pun');

-- ═════════ S4 batas: global, daftar kosong, daftar diubah ═════════
-- 4a global (tanpa daftar) dengan hitungan terkunci, seperti OPO.00033: tetap memposting
select pg_temp.mkl('g1',10,100);select pg_temp.mkl('g2',10,100);
do $$begin perform pg_temp.ord('s4a');end$$;
select pg_temp.lock('s4a','g1',8);select pg_temp.lock('s4a','g2',12);
select pg_temp.ok(pg_temp.tryps('s4a',null,pg_temp.owner())='OK','S4a SO GLOBAL dengan hitungan terkunci tanpa daftar barang (gaya OPO.00033): tetap bisa diposting');
-- posting sungguhan global (dipakai juga untuk pemeriksaan nomor di S10)
create temp table nn(k text primary key,v text);grant all on nn to public;
insert into nn values('before_global',pg_temp.nopr());
do $$begin perform pg_temp.post('s4a',null,pg_temp.owner());end$$;
select pg_temp.ok(pg_temp.sq('g1')=8 and pg_temp.sq('g2')=12 and (select status::text from public.opname_orders where id=pg_temp.oid('s4a'))='Selesai' and pg_temp.jn()=1,'S4a global: stok jadi 8 dan 12, status Selesai, satu jurnal opname');
select pg_temp.ok(pg_temp.ref('s4a')=(select v from nn where k='before_global') and pg_temp.nopr()<>pg_temp.ref('s4a'),'S4a nomor OPR global = nomor yang ditawarkan sebelum percobaan partial yang ditolak (tidak ada yang terpakai), berikutnya naik satu');
-- 4b perintah tanpa baris daftar sama sekali = global
select pg_temp.mkl('g3',5,100);
do $$begin perform pg_temp.ord('s4b');end$$;
select pg_temp.lock('s4b','g3',4);
select pg_temp.ok(pg_temp.tryps('s4b',null,pg_temp.owner())='OK','S4b perintah dengan NOL barang di daftar = global: diposting seperti hari ini');
-- 4c sebagian lalu daftar dikosongkan (superuser) = diputuskan oleh daftar SAAT posting -> global
select pg_temp.mkl('g4',5,100);
do $$begin perform pg_temp.ordp('s4c',array['g4']);end$$;
select pg_temp.lock('s4c','g4',3);
select pg_temp.ok(pg_temp.tryps('s4c',null,pg_temp.owner())='P0001|'||pg_temp.msg(),'S4c sebagian dengan 1 barang: ditolak');
delete from public.opname_order_items where order_id=pg_temp.oid('s4c');
select pg_temp.ok(pg_temp.tryps('s4c',null,pg_temp.owner())='OK','S4c sesudah daftar dikosongkan (ditentukan saat posting): diposting seperti global (perilaku lama)');
-- 4d global dengan hitungan lalu ditambah 1 barang ke daftar = menjadi sebagian -> ditolak
select pg_temp.mkl('g5',5,100);select pg_temp.mkl('g6',5,100);
do $$begin perform pg_temp.ord('s4d');end$$;
select pg_temp.lock('s4d','g5',4);
select pg_temp.ok(pg_temp.tryps('s4d',null,pg_temp.owner())='OK','S4d global sebelum daftar ditambahkan: bisa diposting');
insert into public.opname_order_items(order_id,item_id) values(pg_temp.oid('s4d'),pg_temp.iid('g5'));
select pg_temp.ok(pg_temp.tryps('s4d',null,pg_temp.owner())='P0001|'||pg_temp.msg(),'S4d sesudah satu barang ditambahkan ke daftar: sekarang sebagian -> ditolak');
-- 4e daftar sebagian diubah (barang ditambah) tetap sebagian
insert into public.opname_order_items(order_id,item_id) values(pg_temp.oid('s4d'),pg_temp.iid('g6'));
select pg_temp.ok(pg_temp.tryps('s4d',null,pg_temp.owner())='P0001|'||pg_temp.msg(),'S4e daftar sebagian ditambah barang lagi: tetap ditolak');
-- 4f daftar satu order tidak memengaruhi order lain
select pg_temp.mkl('g7',5,100);
do $$begin perform pg_temp.ord('s4f');end$$;
select pg_temp.lock('s4f','g7',4);
select pg_temp.ok(pg_temp.tryps('s4f',null,pg_temp.owner())='OK','S4f order global lain (gudang sama) tidak ikut ditolak oleh daftar order sebagian lain');
-- 4g order Batal / Selesai: pesan lama tetap (pagar tidak menggantikannya)
select pg_temp.ok(pg_temp.tryps('s4a',null,pg_temp.owner()) like 'P0001|Opname tidak terbuka%' or pg_temp.tryps('s4a',null,pg_temp.owner()) like 'OK','S4g global yang sudah diposting: ulang payload sama ditangani seperti dulu (kuitansi atau pesan lama)');

-- ═════════ S5 kunci / buka / simpan hitungan tetap bekerja (peran klien, SO sebagian) ═════════
select pg_temp.mkl('k1',10,100);select pg_temp.mkl('k2',10,100);
do $$begin perform pg_temp.ordp('s5',array['k1','k2']);end$$;
select pg_temp.st('s5a',pg_temp.cl(format($f$insert into public.opname_counts(order_id,item_id,qty_fisik,qty_sistem) values(%L,%L,9,1) on conflict(order_id,item_id) do nothing$f$,pg_temp.oid('s5'),pg_temp.iid('k1'))));
select pg_temp.ok(pg_temp.gv('s5a')='OK' and (select qty_fisik from public.opname_counts where order_id=pg_temp.oid('s5') and item_id=pg_temp.iid('k1'))=9 and (select qty_sistem from public.opname_counts where order_id=pg_temp.oid('s5') and item_id=pg_temp.iid('k1'))=10,'S5 Kunci pada SO sebagian oleh staf: hitungan tersimpan, foto sistem diisi server (10)');
select pg_temp.ok(pg_temp.tryps('s5',null,pg_temp.owner())='P0001|'||pg_temp.msg() and exists(select 1 from public.opname_counts where order_id=pg_temp.oid('s5') and item_id=pg_temp.iid('k1')),'S5 posting ditolak, hitungan terkunci tetap ada');
select pg_temp.st('s5b',pg_temp.cl(format($f$delete from public.opname_counts where order_id=%L and item_id=%L$f$,pg_temp.oid('s5'),pg_temp.iid('k1'))));
select pg_temp.ok(pg_temp.gv('s5b')='OK' and not exists(select 1 from public.opname_counts where order_id=pg_temp.oid('s5') and item_id=pg_temp.iid('k1')) and (select qty_sistem from public.opname_count_baselines where order_id=pg_temp.oid('s5') and item_id=pg_temp.iid('k1'))=10,'S5 Buka kunci pada SO sebagian: bekerja; foto kunci pertama tersimpan (10)');
select pg_temp.st('s5c',pg_temp.cl(format($f$insert into public.opname_counts(order_id,item_id,qty_fisik,qty_sistem) values(%L,%L,7,1) on conflict(order_id,item_id) do nothing$f$,pg_temp.oid('s5'),pg_temp.iid('k1'))));
select pg_temp.ok(pg_temp.gv('s5c')='OK' and (select qty_fisik from public.opname_counts where order_id=pg_temp.oid('s5') and item_id=pg_temp.iid('k1'))=7,'S5 kunci ulang sesudah Buka: bekerja (hitungan 7)');
select pg_temp.st('s5d',pg_temp.cl(format($f$insert into public.opname_order_items(order_id,item_id) values(%L,%L)$f$,pg_temp.oid('s5'),pg_temp.iid('g7'))));
select pg_temp.st('s5e',pg_temp.cl(format($f$insert into public.opname_orders(id,no_opname,warehouse_id,penanggung_jawab) values(gen_random_uuid(),'OPO.PG.S5NEW',%L,'x')$f$,pg_temp.wa())));
select pg_temp.ok(pg_temp.gv('s5d')='OK' and pg_temp.gv('s5e')='OK','S5 membuat perintah baru dan menambah daftar barang oleh staf: bekerja');

-- ═════════ S6 matriks peran: sama dengan perilaku lama kecuali yang BOLEH posting sekarang kena pagar ═════════
select pg_temp.mkl('r1',10,100);select pg_temp.mkl('r2',10,100);
do $$begin perform pg_temp.ord('r_g');perform pg_temp.ordp('r_p',array['r1']);end$$;
select pg_temp.lock('r_g','r1',8);select pg_temp.lock('r_p','r1',8);
create temp table actors(n text,uid text);grant all on actors to public;
insert into actors values('owner','a5100000-0000-4000-8000-000000000001'),('staf kasir cabang A','a5100000-0000-4000-8000-000000000002'),('admin online','a5100000-0000-4000-8000-000000000003'),
 ('staf cabang lain','a5100000-0000-4000-8000-000000000004'),('admin','a5100000-0000-4000-8000-000000000005'),('finance','a5100000-0000-4000-8000-000000000006'),('dokter','a5100000-0000-4000-8000-000000000007'),
 ('owner nonaktif','a5100000-0000-4000-8000-000000000008'),('pengguna tak dikenal','a5100000-0000-4000-8000-0000000000ff');
create temp table matrix(n text,g text,p text);grant all on matrix to public;
do $$declare a record;begin for a in select * from actors loop insert into matrix values(a.n,pg_temp.tryps('r_g',null,a.uid),pg_temp.tryps('r_p',null,a.uid));end loop;end$$;
select pg_temp.ok((select count(*) from matrix where g='OK')>=2,'S6 fixture: sedikitnya 2 peran bisa memposting SO global (owner + staf kasir) sehingga matriks berarti');
select pg_temp.ok(not exists(select 1 from matrix where g='OK' and p<>'P0001|'||pg_temp.msg()),'S6 setiap peran yang BOLEH memposting global: SO sebagian ditolak dengan pesan resmi ('||(select count(*) from matrix where g='OK')||' peran)');
select pg_temp.ok(not exists(select 1 from matrix where g<>'OK' and p is distinct from g),'S6 setiap peran yang TIDAK boleh memposting: SO sebagian memberi galat yang SAMA dengan global (akses diperiksa lebih dulu, pesan lama utuh) ('||(select count(*) from matrix where g<>'OK')||' peran)');
select pg_temp.ok((select p from matrix where n='admin online') not like '%OPNAME_PARTIAL_LAPORAN%' and (select p from matrix where n='pengguna tak dikenal') not like '%OPNAME_PARTIAL_LAPORAN%','S6 Admin Online dan pengguna tak dikenal tidak mendapat pesan pagar (ditolak lebih awal)');

-- ═════════ S7 sakelar darurat ═════════
select pg_temp.mkl('w1',10,100);
do $$begin perform pg_temp.ordp('s7',array['w1']);end$$;
select pg_temp.lock('s7','w1',7);
select pg_temp.ok(pg_temp.gate(false,'')<>'OK','S7 mematikan pagar TANPA alasan ditolak');
select pg_temp.ok(pg_temp.gate(false,'xx')<>'OK','S7 alasan terlalu pendek (2 huruf) ditolak');
select pg_temp.as_(pg_temp.owner());
select pg_temp.st('g_off',pg_temp.gate(false,'Uji sakelar darurat fiktif'));
select pg_temp.ok(pg_temp.gv('g_off')='OK' and pg_temp.qb('select not enabled from public.opname_partial_gate where id'),'S7 pagar dimatikan dengan alasan: sakelar OFF');
select pg_temp.ok(pg_temp.qn('select count(*) from public.opname_partial_gate_log')=1 and pg_temp.qb($q$select old_enabled and not new_enabled and note='Uji sakelar darurat fiktif' from public.opname_partial_gate_log$q$),'S7 audit: satu baris log (ON -> OFF, alasan tercatat)');
select pg_temp.ok(pg_temp.qb($q$select changed_at is not null and changed_by='a5100000-0000-4000-8000-000000000001' from public.opname_partial_gate$q$) and pg_temp.qb($q$select actor='a5100000-0000-4000-8000-000000000001' and db_user is not null and session_name is not null from public.opname_partial_gate_log order by id limit 1$q$),'S7 changed_at terisi server; changed_by dan log.actor = auth.uid() (pelaku), db_user/session tercatat');
select pg_temp.as_(pg_temp.owner());
select pg_temp.ok(pg_temp.qn('select count(*) from public.opname_partial_gate_log')=1,'S7 (kontrol) log tidak bertambah tanpa perubahan');
-- OFF = perilaku lama: SO sebagian memposting, stok berubah, jurnal ada, status Selesai
select pg_temp.ok(pg_temp.tryps('s7',null,pg_temp.owner())='OK','S7 sakelar OFF: SO sebagian bisa diposting lagi (perilaku lama)');
do $$begin perform pg_temp.post('s7',null,pg_temp.owner());end$$;
select pg_temp.ok(pg_temp.sq('w1')=7 and (select status::text from public.opname_orders where id=pg_temp.oid('s7'))='Selesai' and exists(select 1 from public.opname_posting_receipts where order_id=pg_temp.oid('s7')) and pg_temp.jn()=2,'S7 OFF: stok jadi 7, status Selesai, kuitansi dan jurnal terbentuk (perilaku lama)');
-- nyalakan lagi
select pg_temp.st('g_on',pg_temp.gate(true,'Nyalakan lagi pagar fiktif'));
select pg_temp.ok(pg_temp.gv('g_on')='OK' and pg_temp.qb('select enabled from public.opname_partial_gate where id') and pg_temp.qn('select count(*) from public.opname_partial_gate_log')=2,'S7 pagar dinyalakan lagi: ON, log kedua tercatat');
select pg_temp.mkl('w2',10,100);
do $$begin perform pg_temp.ordp('s7b',array['w2']);end$$;
select pg_temp.lock('s7b','w2',6);
select pg_temp.ok(pg_temp.tryps('s7b',null,pg_temp.owner())='P0001|'||pg_temp.msg(),'S7 ON kembali: SO sebagian baru ditolak lagi');
-- sakelar tidak bisa dihapus / dilipat / dikosongkan / diubah klien
select pg_temp.reject($q$delete from public.opname_partial_gate$q$,'tidak boleh dihapus','S7 baris sakelar tidak bisa dihapus');
select pg_temp.reject($q$truncate public.opname_partial_gate$q$,'tidak boleh','S7 sakelar tidak bisa di-truncate');
select pg_temp.reject($q$insert into public.opname_partial_gate(id,enabled) values(false,false)$q$,'','S7 baris kedua tidak bisa ditambahkan');
select pg_temp.reject($q$update public.opname_partial_gate set id=false$q$,'Identitas sakelar pagar SO partial tidak boleh diubah','S7 id sakelar tidak bisa diubah (pesan trigger, bukan hanya constraint)');
select pg_temp.reject($q$update public.opname_partial_gate_log set note='palsu'$q$,'tidak boleh','S7 log tidak bisa diubah');
select pg_temp.reject($q$delete from public.opname_partial_gate_log$q$,'tidak boleh','S7 log tidak bisa dihapus');
select pg_temp.reject($q$truncate public.opname_partial_gate_log$q$,'Log pagar SO partial tidak boleh diubah atau dihapus','S7 log tidak bisa di-truncate');
select pg_temp.ok(pg_temp.cl('update public.opname_partial_gate set enabled=false,note=''coba klien''',pg_temp.staf())<>'OK' and pg_temp.cl('update public.opname_partial_gate set enabled=false,note=''coba owner''',pg_temp.owner())<>'OK' and pg_temp.cl('select 1 from public.opname_partial_gate',pg_temp.owner())<>'OK' and pg_temp.cl('insert into public.opname_partial_gate_log(note) values(''x'')',pg_temp.owner())<>'OK','S7 peran klien (staf dan owner via API) tidak dapat membaca/mengubah tabel sakelar maupun log');
select pg_temp.ok(pg_temp.qb('select enabled from public.opname_partial_gate where id'),'S7 setelah percobaan klien sakelar tetap ON');
-- pembaca status untuk aplikasi
select pg_temp.ok(pg_temp.cl('select 1/(case when public.opname_partial_gate_aktif() then 1 else 0 end)',pg_temp.staf())='OK','S7 pembaca status: staf kasir melihat pagar ON');
select pg_temp.ok(pg_temp.cl('select public.opname_partial_gate_aktif()','a5100000-0000-4000-8000-000000000003')<>'OK','S7 pembaca status: Admin Online ditolak');
select pg_temp.as_(pg_temp.owner());
select pg_temp.st('g_off2',pg_temp.gate(false,'Uji pembaca mati fiktif'));
select pg_temp.st('rd_off',pg_temp.cl('select 1/(case when public.opname_partial_gate_aktif() then 1 else 0 end)',pg_temp.staf()));
select pg_temp.ok(pg_temp.gv('g_off2')='OK' and pg_temp.gv('rd_off')<>'OK','S7 pembaca status melaporkan OFF ketika sakelar OFF');
select pg_temp.gate(true,'Nyalakan lagi pagar fiktif 2');
-- baris sakelar hilang (superuser, trigger dimatikan) = pagar tetap ON (gagal tertutup)
do $$begin
 begin
  alter table public.opname_partial_gate disable trigger user;delete from public.opname_partial_gate;alter table public.opname_partial_gate enable trigger user;
  perform pg_temp.ok(pg_temp.tryps('s7b',null,pg_temp.owner())='P0001|'||pg_temp.msg(),'S7 baris sakelar HILANG: pagar tetap ON (gagal tertutup), SO sebagian ditolak');
  perform pg_temp.ok(pg_temp.cl('select 1/(case when public.opname_partial_gate_aktif() then 1 else 0 end)',pg_temp.staf())='OK','S7 baris sakelar hilang: pembaca status melaporkan ON');
  insert into public.opname_partial_gate(id,enabled) values(true,true);
 exception when others then perform pg_temp.ok(false,'S7 baris sakelar hilang: gagal '||sqlerrm);end;end$$;

-- ═════════ S8 hasil lama dan coba ulang: baca/idempotensi tidak berubah ═════════
-- s7 diposting saat sakelar OFF (hasil sebagian lama). Pagar ON: coba ulang payload yang sama mengembalikan kuitansi lama; payload lain = pesan lama.
select pg_temp.ok(pg_temp.qb('select enabled from public.opname_partial_gate where id'),'S8 (kontrol) pagar ON');
select pg_temp.ok((pg_temp.post('s7',null,pg_temp.owner())->>'already_posted')::boolean and (select count(*) from public.opname_results where order_id=pg_temp.oid('s7'))=1 and pg_temp.sq('w1')=7,'S8 SO sebagian LAMA yang sudah diposting: coba ulang payload sama (pagar ON) = already_posted, tanpa efek baru (stok tetap 7)');
select pg_temp.ok(pg_temp.tryps('s7','{"w1":3}',pg_temp.owner()) like 'P0001|Opname sudah diposting dengan hitungan atau tanggal berbeda%','S8 coba ulang dengan hitungan berbeda: pesan lama (bukan pesan pagar)');
select pg_temp.ok(exists(select 1 from public.opname_results r join public.opname_result_items i on i.result_id=r.id where r.order_id=pg_temp.oid('s7') and i.selisih=-3) and (select (public.read_opname_price_report(pg_temp.rid('s7')))is not null),'S8 pembacaan hasil lama (opname_results, result_items, laporan harga) tetap bekerja');

-- ═════════ S9 Koreksi SO per baris + pembatalan draf tetap bekerja ═════════
select pg_temp.as_(pg_temp.owner());
create temp table kor(r jsonb);grant all on kor to public;
do $$
declare rws jsonb;p jsonb;r jsonb;rid uuid:=pg_temp.rid('s7');m text:='OK';begin
 perform pg_temp.as_(pg_temp.owner());
 begin
  rws:=(select jsonb_agg(jsonb_build_object('item_id',x->>'item_id','qty',(x->>'qty')::numeric+1) order by x->>'item_id') from jsonb_array_elements(public.get_stock_document_correction('opname',rid)->'rows') x);
  p:=public.preview_stock_document_correction('opname',rid,rws);
  r:=public.correct_stock_document('opname',rid,rws,'Koreksi fiktif pagar','pg-kr-1',p->>'token');
  insert into kor values(r);
 exception when others then m:=sqlerrm;end;
 insert into snap values('kor_msg',m);
end$$;
select pg_temp.ok((select v from snap where k='kor_msg')='OK' and (select r->>'revision' from kor) is not null,'S9 Koreksi SO per baris pada hasil SO sebagian LAMA bekerja dengan pagar ON ('||(select v from snap where k='kor_msg')||')');
select pg_temp.ok(pg_temp.sq('w1')=8,'S9 koreksi +1 mengembalikan stok 7 -> 8 (efek koreksi nyata, bukan ditolak pagar)');
-- pembatalan draf
select pg_temp.mkl('d1',5,100);
do $$begin perform pg_temp.ordp('s9d',array['d1']);end$$;
select pg_temp.st('s9d',pg_temp.cl(format($f$select public.cancel_opname_draft(%L,'Batal uji pagar fiktif')$f$,pg_temp.oid('s9d')),pg_temp.owner()));
select pg_temp.ok(pg_temp.gv('s9d')='OK' and (select status::text from public.opname_orders where id=pg_temp.oid('s9d'))='Batal','S9 pembatalan draf SO sebagian (tanpa hitungan) bekerja');
do $$begin perform pg_temp.ordp('s9e',array['d1']);end$$;
select pg_temp.lock('s9e','d1',4);
select pg_temp.ok(pg_temp.cl(format($f$select public.cancel_opname_draft(%L,'Batal uji pagar fiktif')$f$,pg_temp.oid('s9e')),pg_temp.owner())='OPNAME_NOT_DRAFT: Sudah ada hitungan terkunci. Pembatalan draf ditolak; periksa hitungan yang sudah disimpan.','S9 pembatalan draf dengan hitungan terkunci: ditolak persis seperti dulu');

-- ═════════ S10 nomor OPR ═════════
select pg_temp.mkl('n1',10,100);
do $$begin perform pg_temp.ord('s10');perform pg_temp.ordp('s10p',array['n1']);end$$;
select pg_temp.lock('s10','n1',9);select pg_temp.lock('s10p','n1',9);
insert into nn values('n_before',pg_temp.nopr());
select pg_temp.ok(pg_temp.tryps('s10p',null,pg_temp.owner())='P0001|'||pg_temp.msg() and pg_temp.tryps('s10p',null,pg_temp.owner())='P0001|'||pg_temp.msg() and pg_temp.nopr()=(select v from nn where k='n_before'),'S10 dua penolakan berturut-turut tidak memakai nomor OPR');
do $$begin perform pg_temp.post('s10',null,pg_temp.owner());end$$;
select pg_temp.ok(pg_temp.ref('s10')=(select v from nn where k='n_before'),'S10 SO global berikutnya mendapat tepat nomor yang ditawarkan sebelum penolakan (tanpa lompatan)');

-- ═════════ S11 jalur tulis lain ke opname_results / receipts ═════════
do $$begin perform pg_temp.ordp('s11p',array['n1']);perform pg_temp.ord('s11g');end$$;
select pg_temp.ok(pg_temp.cl(format($f$insert into public.opname_results(id,no_hasil,order_id,tanggal) values(gen_random_uuid(),'OPR.PG.X1',%L,current_date)$f$,pg_temp.oid('s11p')),pg_temp.staf())='OPNAME_PARTIAL_LAPORAN: SO partial hanya laporan; tidak bisa disimpan sebagai penyesuaian stok. Gunakan SO global untuk penyesuaian.','S11 insert LANGSUNG ke opname_results untuk SO sebagian (peran klien lewat API): ditolak pagar');
select pg_temp.ok(pg_temp.clr(format($f$insert into public.opname_results(id,no_hasil,order_id,tanggal) values(gen_random_uuid(),'OPR.PG.X2',%L,current_date)$f$,pg_temp.oid('s11g')),pg_temp.staf())='OK','S11 insert langsung untuk SO global: tidak berubah (diizinkan seperti dulu; dibatalkan oleh sub-transaksi)');
select pg_temp.reject(format($f$insert into public.opname_results(id,no_hasil,order_id,tanggal) values(gen_random_uuid(),'OPR.PG.X3',%L,current_date)$f$,pg_temp.oid('s11p')),'OPNAME_PARTIAL_LAPORAN','S11 insert langsung oleh superuser untuk SO sebagian: ditolak (deny-by-default, bukan hanya peran klien)');
select pg_temp.ok(pg_temp.cl($f$insert into public.opname_posting_receipts(order_id,result_id,actor_id,payload,receipt,source_snapshot,journal_ids) values(gen_random_uuid(),gen_random_uuid(),null,'{}','{}','{}','{}')$f$,pg_temp.staf())<>'OK','S11 kuitansi posting tidak dapat ditulis klien (tidak berubah)');
select pg_temp.ok(not exists(select 1 from public.opname_results where no_hasil like 'OPR.PG.X%'),'S11 tidak ada hasil siluman tertinggal');
-- urutan pagar: untuk SO sebagian yang SUDAH diposting (kuitansi ada), pagar a00_ berjalan lebih awal daripada pagar lama opname_posted_result_fence
select pg_temp.ok(pg_temp.cl(format($f$insert into public.opname_results(id,no_hasil,order_id,tanggal) values(gen_random_uuid(),'OPR.PG.X5',%L,current_date)$f$,pg_temp.oid('s7')),pg_temp.staf())=pg_temp.msg(),'S11 insert langsung untuk SO sebagian yang SUDAH diposting: pesan pagar baru (a00_ berjalan paling awal), bukan pesan pagar lama');
-- insert langsung dengan sakelar OFF = perilaku lama
select pg_temp.gate(false,'Uji insert langsung fiktif');
select pg_temp.ok(pg_temp.clr(format($f$insert into public.opname_results(id,no_hasil,order_id,tanggal) values(gen_random_uuid(),'OPR.PG.X4',%L,current_date)$f$,pg_temp.oid('s11p')),pg_temp.staf())='OK','S11 sakelar OFF: insert langsung untuk SO sebagian diizinkan lagi (perilaku lama)');
select pg_temp.gate(true,'Nyalakan lagi pagar fiktif 3');

-- ═════════ S12 akhir: pagar tidak meninggalkan apa pun yang bergerak ═════════
select pg_temp.ok(pg_temp.qn('select count(*) from public.opname_partial_gate_log')>=4,'S12 setiap perubahan sakelar tercatat di log ('||pg_temp.qn('select count(*) from public.opname_partial_gate_log')||' baris)');
select pg_temp.ok((select count(*) from rec where not pass)=0,'S99 tidak ada kasus gagal di atas ('||(select count(*) from rec where not pass)||' gagal dari '||(select count(*) from rec)||')');
do $$declare f int;begin select count(*) into f from rec where not pass;if f>0 then raise exception 'BP_SUITE_FAILED % kasus gagal',f;end if;end$$;
rollback;
