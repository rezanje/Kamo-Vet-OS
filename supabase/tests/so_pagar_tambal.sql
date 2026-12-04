-- TAMBAL-PAGAR-SO (migrasi *_so_pagar_tambal): fictional fixtures in disposable PostgreSQL only; everything rolls back.
-- F1: klien (authenticated/anon) tidak boleh menghapus/memindah baris daftar barang (opname_order_items) pada perintah Terbuka yang sudah punya hitungan terkunci,
--     atau bila itu membuat SO sebagian menjadi SO global (daftar kosong). F2: membalik sakelar pagar wajib catatan BARU (>=3 karakter, berbeda dari catatan lama).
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

-- pesan resmi tambalan (setiap penjaga punya pesan sendiri agar tidak saling menutupi)
create function pg_temp.m_terkunci() returns text language sql as $$select 'OPNAME_DAFTAR_TERKUNCI: Daftar barang perintah opname tidak boleh dihapus atau dipindah setelah ada hitungan terkunci. Batalkan perintah dan buat yang baru.'$$;
create function pg_temp.m_global() returns text language sql as $$select 'OPNAME_DAFTAR_JADI_GLOBAL: Daftar barang perintah opname tidak boleh dikosongkan karena SO sebagian akan berubah menjadi SO global. Batalkan perintah dan buat yang baru.'$$;
create function pg_temp.uid(n int) returns text language sql as $$select ('a5100000-0000-4000-8000-00000000000'||n)::text$$;
create function pg_temp.nl(label text) returns int language sql as $$select count(*)::int from public.opname_order_items where order_id=pg_temp.oid(label)$$;
create function pg_temp.nc(label text) returns int language sql as $$select count(*)::int from public.opname_counts where order_id=pg_temp.oid(label)$$;
create function pg_temp.gstat() returns text language plpgsql as $$declare v text;begin begin execute 'select enabled::text from public.opname_partial_gate' into v;exception when others then v:='ERR';end;return v;end$$;

-- ═════════ T0 objek, ACL ═════════
select pg_temp.ok(to_regprocedure('public.opname_partial_scope_guard()') is not null,'T0 fungsi opname_partial_scope_guard ada');
select pg_temp.ok(exists(select 1 from pg_trigger t where t.tgrelid='public.opname_order_items'::regclass and t.tgname='a00_opname_partial_scope_guard' and not t.tgisinternal and t.tgenabled='O' and (t.tgtype & 1)=1 and (t.tgtype & 2)=2 and (t.tgtype & 8)=8 and (t.tgtype & 16)=16 and (t.tgtype & 4)=0),'T0 trigger a00_opname_partial_scope_guard: BEFORE DELETE OR UPDATE per baris pada opname_order_items, aktif, bukan INSERT');
select pg_temp.ok((select min(t.tgname) from pg_trigger t where t.tgrelid='public.opname_order_items'::regclass and not t.tgisinternal and (t.tgtype & 2)=2 and (t.tgtype & 1)=1)='a00_opname_partial_scope_guard','T0 penjaga daftar berjalan PALING AWAL di antara trigger BEFORE per-baris opname_order_items');
select pg_temp.ok(exists(select 1 from pg_trigger t where t.tgrelid='public.opname_order_items'::regclass and t.tgname='a00_opname_partial_scope_guard' and (select array_agg(a.attname::text order by a.attname) from pg_attribute a where a.attrelid=t.tgrelid and a.attnum=any(t.tgattr))=array['item_id','order_id']),'T0 trigger UPDATE hanya untuk kolom order_id dan item_id (kolom lain bebas)');
select pg_temp.ok(to_regprocedure('public.opname_partial_scope_guard()') is not null and not exists(select 1 from pg_proc p,aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid=to_regprocedure('public.opname_partial_scope_guard()') and (a.grantee=0 or a.grantee in(select oid from pg_roles where rolname in('anon','authenticated','service_role')))),'T0 fungsi penjaga tanpa EXECUTE untuk klien');
select pg_temp.ok(coalesce((select not p.prosecdef and array_to_string(p.proconfig,',') like '%search_path=""%' from pg_proc p where p.oid=to_regprocedure('public.opname_partial_scope_guard()')),false),'T0 fungsi penjaga SECURITY INVOKER (membaca peran pemanggil) + search_path kosong');
select pg_temp.ok(pg_temp.qb($q$select p.prosecdef and array_to_string(p.proconfig,',') like '%search_path=""%' and not has_function_privilege('authenticated',p.oid,'EXECUTE') and not has_function_privilege('anon',p.oid,'EXECUTE') from pg_proc p where p.oid='public.opname_partial_gate_audit()'::regprocedure$q$),'T0 fungsi audit sakelar tetap SECURITY DEFINER + search_path kosong + tanpa EXECUTE klien (ACL tidak melonggar)');
select pg_temp.ok(pg_temp.qb($q$select position('btrim(new.note) is not distinct from btrim(old.note)' in pg_get_functiondef('public.opname_partial_gate_audit()'::regprocedure))>0$q$),'T0 fungsi audit memuat aturan "catatan harus berubah"');
select pg_temp.ok(pg_temp.qb($q$select exists(select 1 from pg_trigger t where t.tgrelid='public.opname_partial_gate'::regclass and t.tgname='opname_partial_gate_audit' and (t.tgtype & 16)=16 and (t.tgtype & 8)=8)$q$),'T0 trigger audit sakelar masih terpasang (UPDATE+DELETE)');

select pg_temp.ok(position('insert into public.opname_results' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))>0 and position('perform admin_online_private.deny_admin_online();' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))>0 and position('opname_partial' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))=0,'T0 post_opname_atomic tidak disentuh (tidak menyebut opname_partial; masih meng-insert hasil dan memanggil deny_admin_online)');
select pg_temp.ok(pg_temp.qb($q$select position('order by o.id for update' in pg_get_functiondef('public.opname_partial_scope_guard()'::regprocedure))>0 and position('o.id in(old.order_id,new.order_id)' in pg_get_functiondef('public.opname_partial_scope_guard()'::regprocedure))>0$q$),'T0 penjaga mengunci KEDUA perintah menurut urutan id bila baris dipindah (tidak ada urutan kunci terbalik; sama dengan guard_completed_opname_counts)');

-- ═════════ F2: sakelar wajib catatan BARU ≥3 karakter ═════════
select pg_temp.ok(pg_temp.gstat()='true','F2 awal: sakelar menyala');
select pg_temp.reject($q$update public.opname_partial_gate set enabled=false$q$,'berbeda dari catatan sebelumnya','F2a balik sakelar TANPA menyentuh catatan: ditolak (celah B7)');
select pg_temp.ok(pg_temp.gstat()='true','F2a sakelar tetap menyala setelah penolakan');
select pg_temp.reject($q$update public.opname_partial_gate set enabled=false,note=note$q$,'berbeda dari catatan sebelumnya','F2b balik sakelar dengan catatan sama persis: ditolak');
select pg_temp.reject($q$update public.opname_partial_gate set enabled=false,note=note||'   '$q$,'berbeda dari catatan sebelumnya','F2c catatan lama + spasi saja: ditolak (dibandingkan setelah dipangkas)');
select pg_temp.reject($q$update public.opname_partial_gate set enabled=false,note='  '||btrim(note)$q$,'berbeda dari catatan sebelumnya','F2d catatan lama dengan spasi di depan: ditolak');
select pg_temp.reject($q$update public.opname_partial_gate set enabled=false,note='ab'$q$,'minimal 3 karakter','F2e catatan baru hanya 2 karakter: ditolak');
select pg_temp.reject($q$update public.opname_partial_gate set enabled=false,note='  a  '$q$,'minimal 3 karakter','F2f catatan baru 1 huruf + spasi: ditolak');
select pg_temp.reject($q$update public.opname_partial_gate set enabled=false,note=null$q$,'minimal 3 karakter','F2g catatan kosong (NULL): ditolak');
select pg_temp.reject($q$update public.opname_partial_gate set enabled=false,note=''$q$,'minimal 3 karakter','F2h catatan string kosong: ditolak');
select pg_temp.ok(pg_temp.gstat()='true' and pg_temp.qn('select count(*) from public.opname_partial_gate_log')=0,'F2 semua penolakan: sakelar tetap menyala dan log tidak bertambah');
select pg_temp.ok(pg_temp.gate(false,'abc')='OK' and pg_temp.gstat()='false','F2i balik OFF dengan catatan baru 3 karakter ("abc"): berhasil');
select pg_temp.ok((select note from public.opname_partial_gate_log order by id desc limit 1)='abc' and (select new_enabled from public.opname_partial_gate_log order by id desc limit 1)=false and (select old_enabled from public.opname_partial_gate_log order by id desc limit 1),'F2i log mencatat catatan BARU ("abc") sebagai alasan, bukan catatan pemasangan');
select pg_temp.reject($q$update public.opname_partial_gate set enabled=true$q$,'berbeda dari catatan sebelumnya','F2j balik ON lagi tanpa catatan baru: ditolak (catatan "abc" masih sama)');
select pg_temp.reject($q$update public.opname_partial_gate set enabled=true,note='abc'$q$,'berbeda dari catatan sebelumnya','F2k balik ON dengan catatan sama persis: ditolak');
select pg_temp.ok(pg_temp.gate(true,'  nyalakan lagi uji  ')='OK' and pg_temp.gstat()='true','F2l balik ON dengan catatan baru: berhasil');
select pg_temp.ok(pg_temp.qn('select count(*) from public.opname_partial_gate_log')=2 and (select note from public.opname_partial_gate_log order by id desc limit 1)='  nyalakan lagi uji  ','F2l log tepat 2 baris (OFF lalu ON) dengan catatan masing-masing');
select pg_temp.as_(pg_temp.owner());
select pg_temp.st('f2u',pg_temp.gate(false,'uji changed_by pemilik'));
select pg_temp.ok(pg_temp.gv('f2u')='OK' and (select changed_by from public.opname_partial_gate)=pg_temp.owner()::uuid and (select actor from public.opname_partial_gate_log order by id desc limit 1)=pg_temp.owner()::uuid,'F2u changed_by dan aktor log = auth.uid() Owner yang membalik (diisi server, bukan dari klien)');
select pg_temp.gate(true,'nyalakan lagi uji changed_by');
-- mengubah catatan SAJA (enabled tetap) tetap boleh dan tercatat
select pg_temp.ok(pg_temp.qb($q$with u as (update public.opname_partial_gate set note='catatan saja' returning 1) select count(*)=1 from u$q$),'F2m ubah catatan tanpa membalik sakelar: boleh');
select pg_temp.ok(pg_temp.qn('select count(*) from public.opname_partial_gate_log')=5 and pg_temp.gstat()='true','F2m tercatat di log (5 baris), sakelar tetap menyala');
select pg_temp.ok(pg_temp.qb($q$with u as (update public.opname_partial_gate set note=note returning 1) select count(*)=1 from u$q$),'F2n UPDATE tanpa perubahan enabled dan catatan sama: boleh (tidak membalik apa pun)');
-- perlindungan lama tetap: hapus, truncate, ubah id
select pg_temp.reject($q$delete from public.opname_partial_gate$q$,'tidak boleh dihapus','F2o hapus baris sakelar tetap ditolak');
select pg_temp.reject($q$truncate public.opname_partial_gate$q$,'tidak boleh dihapus','F2p truncate sakelar tetap ditolak');
select pg_temp.reject($q$update public.opname_partial_gate set id=false$q$,'Identitas sakelar','F2q ubah id sakelar tetap ditolak');
select pg_temp.reject($q$update public.opname_partial_gate_log set note='x'$q$,'Log pagar SO partial','F2r log tetap append-only (update)');
select pg_temp.reject($q$delete from public.opname_partial_gate_log$q$,'Log pagar SO partial','F2s log tetap append-only (hapus)');
-- klien tetap tanpa hak
select pg_temp.ok(pg_temp.cl($q$update public.opname_partial_gate set enabled=false,note='klien nakal'$q$,pg_temp.owner())<>'OK' and pg_temp.gstat()='true','F2t Owner lewat API (peran authenticated) tidak bisa menyentuh sakelar sama sekali');

-- ═════════ F1: daftar barang tidak bisa dihapus/dipindah ═════════
select pg_temp.mkl('a',20,100);select pg_temp.mkl('b',20,100);select pg_temp.mkl('c',20,100);select pg_temp.mkl('d',20,100);
-- D1: SO sebagian 3 barang, belum ada hitungan
do $$begin perform pg_temp.ordp('d1',array['a','b','c']);end$$;
create temp table snap(k text primary key,v text);grant all on snap to public;
select pg_temp.ok(pg_temp.cl(format($f$delete from public.opname_order_items where order_id=%L and item_id=%L$f$,pg_temp.oid('d1'),pg_temp.iid('a')),pg_temp.staf())='OK' and pg_temp.nl('d1')=2,'F1-1 belum ada hitungan, masih ada sisa daftar: staf boleh hapus satu barang dari daftar (3 -> 2), perintah tetap sebagian');
select pg_temp.ok(pg_temp.cl(format($f$delete from public.opname_order_items where order_id=%L and item_id=%L$f$,pg_temp.oid('d1'),pg_temp.iid('b')),pg_temp.staf())='OK' and pg_temp.nl('d1')=1,'F1-1 hapus barang kedua (2 -> 1): masih diizinkan');
insert into snap values('d1',pg_temp.sn());
select pg_temp.ok(pg_temp.cl(format($f$delete from public.opname_order_items where order_id=%L and item_id=%L$f$,pg_temp.oid('d1'),pg_temp.iid('c')),pg_temp.staf())=pg_temp.m_global() and pg_temp.nl('d1')=1,'F1-2 menghapus BARIS TERAKHIR (SO sebagian jadi global): ditolak OPNAME_DAFTAR_JADI_GLOBAL, daftar tetap 1 baris');
select pg_temp.ok(pg_temp.sn()=(select v from snap where k='d1'),'F1-2 sesudah penolakan semua tabel opname/stok/jurnal identik (md5)');
select pg_temp.ok(pg_temp.cl(format($f$delete from public.opname_order_items where order_id=%L$f$,pg_temp.oid('d1')),pg_temp.staf())=pg_temp.m_global() and pg_temp.nl('d1')=1,'F1-2b hapus semua baris dengan filter order_id: ditolak, tetap 1');
select pg_temp.ok(pg_temp.cl($f$delete from public.opname_order_items where true$f$,pg_temp.owner())<>'OK' and pg_temp.nl('d1')=1,'F1-2c delete tanpa filter (semua baris semua perintah): ditolak, daftar d1 tetap 1');
-- posting setelah usaha gagal tetap ditolak sebagai sebagian
select pg_temp.lock('d1','c',15);
select pg_temp.ok(pg_temp.tryps('d1',null,pg_temp.owner())='P0001|'||pg_temp.msg(),'F1-2d sesudah semua usaha di atas, perintah d1 tetap SO sebagian: posting ditolak OPNAME_PARTIAL_LAPORAN');

-- D2: SO sebagian dengan hitungan: tidak boleh hapus apa pun, walau daftar masih banyak
do $$begin perform pg_temp.ordp('d2',array['a','b','c','d']);end$$;
select pg_temp.lock('d2','a',18);
insert into snap values('d2',pg_temp.sn());
select pg_temp.ok(pg_temp.cl(format($f$delete from public.opname_order_items where order_id=%L and item_id=%L$f$,pg_temp.oid('d2'),pg_temp.iid('d')),pg_temp.staf())=pg_temp.m_terkunci() and pg_temp.nl('d2')=4,'F1-3 ada hitungan terkunci: staf tidak boleh hapus barang yang BELUM dihitung (d) walau daftar masih 4: OPNAME_DAFTAR_TERKUNCI');
select pg_temp.ok(pg_temp.cl(format($f$delete from public.opname_order_items where order_id=%L and item_id=%L$f$,pg_temp.oid('d2'),pg_temp.iid('a')),pg_temp.staf())=pg_temp.m_terkunci() and pg_temp.nl('d2')=4,'F1-3b ada hitungan: hapus barang yang SUDAH dihitung (a): ditolak');
select pg_temp.ok(pg_temp.cl(format($f$update public.opname_order_items set item_id=%L where order_id=%L and item_id=%L$f$,pg_temp.iid('d'),pg_temp.oid('d2'),pg_temp.iid('c')),pg_temp.staf())<>'OK' and pg_temp.sn()=(select v from snap where k='d2'),'F1-3c ada hitungan: tukar item_id satu baris ditolak (juga melanggar unik); sidik tetap');
select pg_temp.ok(pg_temp.cl(format($f$update public.opname_order_items set order_id=%L where order_id=%L and item_id=%L$f$,pg_temp.oid('d1'),pg_temp.oid('d2'),pg_temp.iid('d')),pg_temp.staf())=pg_temp.m_terkunci() and pg_temp.nl('d2')=4,'F1-3d ada hitungan: PINDAH baris ke perintah lain (order_id): ditolak OPNAME_DAFTAR_TERKUNCI');
select pg_temp.ok(pg_temp.sn()=(select v from snap where k='d2'),'F1-3e semua tabel identik setelah 4 percobaan (md5)');
-- peran lain lewat API
select pg_temp.ok(pg_temp.cl(format($f$delete from public.opname_order_items where order_id=%L$f$,pg_temp.oid('d2')),pg_temp.uid(1))=pg_temp.m_terkunci() and pg_temp.nl('d2')=4,'F1-4 OWNER lewat API (authenticated): hapus daftar ditolak (celah RLS using(true) ditutup untuk semua peran klien)');
select pg_temp.ok(pg_temp.cl(format($f$delete from public.opname_order_items where order_id=%L$f$,pg_temp.oid('d2')),pg_temp.uid(5))=pg_temp.m_terkunci() and pg_temp.nl('d2')=4,'F1-4 ADMIN: ditolak');
select pg_temp.ok(pg_temp.cl(format($f$delete from public.opname_order_items where order_id=%L$f$,pg_temp.oid('d2')),pg_temp.uid(6))=pg_temp.m_terkunci() and pg_temp.nl('d2')=4,'F1-4 FINANCE: ditolak');
select pg_temp.ok(pg_temp.cl(format($f$delete from public.opname_order_items where order_id=%L$f$,pg_temp.oid('d2')),pg_temp.uid(7))=pg_temp.m_terkunci() and pg_temp.nl('d2')=4,'F1-4 DOKTER: ditolak');
select pg_temp.ok(pg_temp.cl(format($f$delete from public.opname_order_items where order_id=%L$f$,pg_temp.oid('d2')),pg_temp.uid(4))=pg_temp.m_terkunci() and pg_temp.nl('d2')=4,'F1-4 STAF cabang lain: ditolak (RLS using(true) membiarkan baris terlihat; penjaga tidak peduli cabang)');
select pg_temp.ok(pg_temp.cl(format($f$delete from public.opname_order_items where order_id=%L$f$,pg_temp.oid('d2')),pg_temp.uid(3))<>'OK' and pg_temp.nl('d2')=4,'F1-4 ADMIN ONLINE: ditolak (pagar tulis Admin Online atau penjaga)');
select pg_temp.as_(pg_temp.owner());
-- anon: tidak melihat baris sama sekali (kebijakan hanya untuk authenticated) -> tidak ada yang terhapus
create function pg_temp.anon_del(o uuid) returns text language plpgsql as $$
declare n bigint:=0;m text:='OK';begin
 begin set local role anon;execute format('with d as (delete from public.opname_order_items where order_id=%L returning 1) select count(*) from d',o) into n;exception when others then m=sqlerrm;end;
 reset role;return m||'|'||n;end$$;
select pg_temp.ok(pg_temp.anon_del(pg_temp.oid('d2')) in('OK|0') or pg_temp.anon_del(pg_temp.oid('d2')) like '%permission denied%','F1-5 anon: tidak menghapus apa pun ('||pg_temp.anon_del(pg_temp.oid('d2'))||')');
select pg_temp.ok(pg_temp.nl('d2')=4 and pg_temp.sn()=(select v from snap where k='d2'),'F1-5 sesudah semua peran: daftar d2 tetap 4 dan semua identik');

-- D3: pindah baris dari perintah tanpa hitungan
do $$begin perform pg_temp.ordp('d3',array['a','b','c']);perform pg_temp.ordp('d3t',array['d']);end$$;
select pg_temp.ok(pg_temp.cl(format($f$update public.opname_order_items set order_id=%L where order_id=%L and item_id=%L$f$,pg_temp.oid('d3t'),pg_temp.oid('d3'),pg_temp.iid('a')),pg_temp.staf())='OK' and pg_temp.nl('d3')=2 and pg_temp.nl('d3t')=2,'F1-6 pindah satu baris dari perintah TANPA hitungan yang masih punya sisa daftar: diizinkan (d3 3 -> 2); dua-duanya tetap sebagian');
do $$begin perform pg_temp.ordp('d3s',array['a']);end$$;
select pg_temp.ok(pg_temp.cl(format($f$update public.opname_order_items set order_id=%L where order_id=%L and item_id=%L$f$,pg_temp.oid('d3'),pg_temp.oid('d3s'),pg_temp.iid('a')),pg_temp.staf())=pg_temp.m_global() and pg_temp.nl('d3s')=1,'F1-6b pindah BARIS TERAKHIR keluar dari perintah d3s (akan jadi global): ditolak OPNAME_DAFTAR_JADI_GLOBAL');
do $$begin perform pg_temp.ordp('d3u',array['b']);end$$;
select pg_temp.ok(pg_temp.cl(format($f$update public.opname_order_items set order_id=%L where order_id=%L and item_id=%L$f$,pg_temp.oid('d3t'),pg_temp.oid('d3u'),pg_temp.iid('b')),pg_temp.staf())=pg_temp.m_global() and pg_temp.nl('d3u')=1,'F1-6c pindah baris terakhir ke perintah lain (d3u kosong): ditolak OPNAME_DAFTAR_JADI_GLOBAL');
-- ubah item_id tanpa hitungan: tidak membuat global, boleh
select pg_temp.ok(pg_temp.cl(format($f$update public.opname_order_items set item_id=%L where order_id=%L and item_id=%L$f$,pg_temp.iid('c'),pg_temp.oid('d3u'),pg_temp.iid('b')),pg_temp.staf())='OK' and pg_temp.nl('d3u')=1,'F1-6d ganti barang pada satu baris (tanpa hitungan, perintah tetap sebagian): diizinkan');
-- update kolom lain (created_at) tidak disentuh penjaga
select pg_temp.ok(pg_temp.cl(format($f$update public.opname_order_items set created_at=now() where order_id=%L$f$,pg_temp.oid('d2')),pg_temp.staf())='OK','F1-6e update kolom lain (created_at) pada perintah dengan hitungan: tidak dicegah penjaga (kolom di luar order_id/item_id)');

select pg_temp.ok(pg_temp.cl(format($f$update public.opname_order_items set order_id=order_id,item_id=item_id where order_id=%L$f$,pg_temp.oid('d2')),pg_temp.staf())='OK' and pg_temp.nl('d2')=4,'F1-6f UPDATE yang menyebut order_id/item_id tetapi nilainya sama (tidak ada perubahan): tidak dihalangi penjaga (perintah dengan hitungan)');

-- D4: hapus banyak baris sekaligus sampai habis (tanpa hitungan): pernyataan ditolak utuh
do $$begin perform pg_temp.ordp('d4',array['a','b','c','d']);end$$;
insert into snap values('d4',pg_temp.sn());
select pg_temp.ok(pg_temp.cl(format($f$delete from public.opname_order_items where order_id=%L$f$,pg_temp.oid('d4')),pg_temp.staf())=pg_temp.m_global() and pg_temp.nl('d4')=4 and pg_temp.sn()=(select v from snap where k='d4'),'F1-7 hapus 4 baris dalam SATU pernyataan (akan kosong): seluruh pernyataan ditolak, 4 baris utuh, sidik sama');
select pg_temp.ok(pg_temp.cl(format($f$delete from public.opname_order_items where order_id=%L and item_id in(%L,%L,%L)$f$,pg_temp.oid('d4'),pg_temp.iid('a'),pg_temp.iid('b'),pg_temp.iid('c')),pg_temp.staf())='OK' and pg_temp.nl('d4')=1,'F1-7b hapus 3 dari 4 dalam satu pernyataan: diizinkan (sisa 1), tetap sebagian');

-- D5: perintah GLOBAL (tanpa daftar): menambah daftar tetap seperti dulu; hapus tidak ada yang dihapus
do $$begin perform pg_temp.ord('d5');end$$;
select pg_temp.ok(pg_temp.cl(format($f$insert into public.opname_order_items(order_id,item_id) values(%L,%L)$f$,pg_temp.oid('d5'),pg_temp.iid('a')),pg_temp.staf())='OK' and pg_temp.nl('d5')=1,'F1-8 insert baris daftar (alur aplikasi buatPerintah) tidak berubah: diizinkan');
select pg_temp.ok(pg_temp.cl(format($f$insert into public.opname_order_items(order_id,item_id) select %L,id from public.items where code in('PG-b','PG-c','PG-d')$f$,pg_temp.oid('d5')),pg_temp.staf())='OK' and pg_temp.nl('d5')=4,'F1-8b insert 3 baris sekaligus tidak berubah');
select pg_temp.ok(pg_temp.cl(format($f$delete from public.opname_order_items where order_id=%L$f$,pg_temp.oid('d5')),pg_temp.staf())=pg_temp.m_global() and pg_temp.nl('d5')=4,'F1-8c d5 kini sebagian: mengosongkan daftar ditolak (konsisten)');

-- D6: perintah bukan Terbuka: penjaga membiarkan pesan LAMA keluar
do $$begin perform pg_temp.ordp('d6',array['a','b']);end$$;
update public.opname_orders set status='Selesai' where id=pg_temp.oid('d6');
select pg_temp.ok(pg_temp.cl(format($f$delete from public.opname_order_items where order_id=%L and item_id=%L$f$,pg_temp.oid('d6'),pg_temp.iid('a')),pg_temp.staf())='Opname tidak terbuka. Hitungan dan lingkup tidak boleh diubah lagi.' and pg_temp.nl('d6')=2,'F1-9 perintah Selesai: pesan LAMA ("Opname tidak terbuka...") tetap muncul, penjaga baru tidak menimpa');
do $$begin perform pg_temp.ordp('d6c',array['a','b']);end$$;
select pg_temp.lock('d6c','a',17);
update public.opname_orders set status='Selesai' where id=pg_temp.oid('d6c');
select pg_temp.ok(pg_temp.cl(format($f$delete from public.opname_order_items where order_id=%L and item_id=%L$f$,pg_temp.oid('d6c'),pg_temp.iid('b')),pg_temp.staf())='Opname tidak terbuka. Hitungan dan lingkup tidak boleh diubah lagi.' and pg_temp.nl('d6c')=2,'F1-9d perintah Selesai YANG PUNYA hitungan: pesan LAMA tetap (penjaga baru tidak menimpa dengan OPNAME_DAFTAR_TERKUNCI)');
do $$begin perform pg_temp.ordp('d6d',array['a']);end$$;
update public.opname_orders set status='Selesai' where id=pg_temp.oid('d6d');
select pg_temp.ok(pg_temp.cl(format($f$delete from public.opname_order_items where order_id=%L$f$,pg_temp.oid('d6d')),pg_temp.staf())='Opname tidak terbuka. Hitungan dan lingkup tidak boleh diubah lagi.' and pg_temp.nl('d6d')=1,'F1-9e perintah Selesai dengan baris daftar TERAKHIR: pesan LAMA tetap (bukan OPNAME_DAFTAR_JADI_GLOBAL)');
do $$begin perform pg_temp.ordp('d7',array['a','b']);end$$;
select pg_temp.st('c7',pg_temp.cl(format($f$select public.cancel_opname_draft(%L,'Batal uji tambal fiktif')$f$,pg_temp.oid('d7')),pg_temp.owner()));
select pg_temp.ok(pg_temp.gv('c7')='OK' and (select status::text from public.opname_orders where id=pg_temp.oid('d7'))='Batal' and pg_temp.nl('d7')=2,'F1-9b cancel_opname_draft pada SO sebagian tanpa hitungan: tetap berhasil (daftar tidak dihapus oleh pembatalan) ['||pg_temp.gv('c7')||']');
select pg_temp.ok(pg_temp.cl(format($f$delete from public.opname_order_items where order_id=%L and item_id=%L$f$,pg_temp.oid('d7'),pg_temp.iid('a')),pg_temp.staf())='Opname sudah dibatalkan. Hitungan, lingkup, dan posting baru ditolak.' and pg_temp.nl('d7')=2,'F1-9c perintah Batal: pesan lama ("Opname sudah dibatalkan...") tetap muncul');

-- D8: sakelar OFF = perilaku lama; baris sakelar hilang = penjaga tetap menyala
do $$begin perform pg_temp.ordp('d8',array['a','b','c']);end$$;
select pg_temp.lock('d8','a',19);
select pg_temp.gate(false,'Uji penjaga daftar fiktif');
select pg_temp.ok(pg_temp.clr(format($f$delete from public.opname_order_items where order_id=%L$f$,pg_temp.oid('d8')),pg_temp.staf())='OK','F1-10 sakelar OFF: hapus daftar boleh lagi (perilaku lama persis; dibatalkan oleh sub-transaksi)');
select pg_temp.gate(true,'Nyalakan lagi uji penjaga daftar');
select pg_temp.ok(pg_temp.cl(format($f$delete from public.opname_order_items where order_id=%L$f$,pg_temp.oid('d8')),pg_temp.staf())=pg_temp.m_terkunci(),'F1-10b sakelar ON kembali: ditolak lagi');
do $$begin
 alter table public.opname_partial_gate disable trigger user;
 delete from public.opname_partial_gate;
 alter table public.opname_partial_gate enable trigger user;
end$$;
select pg_temp.ok(pg_temp.qn('select count(*) from public.opname_partial_gate')=0,'F1-10c (rencana uji) baris sakelar dihapus oleh superuser dengan trigger dimatikan');
select pg_temp.ok(pg_temp.cl(format($f$delete from public.opname_order_items where order_id=%L$f$,pg_temp.oid('d8')),pg_temp.staf())=pg_temp.m_terkunci() and pg_temp.nl('d8')=3,'F1-10d baris sakelar HILANG: penjaga tetap menyala (gagal tertutup)');
insert into public.opname_partial_gate(id,enabled,note) values(true,true,'dipulihkan uji');

-- D9: jalur resmi/definer/superuser tidak terhalang
do $$begin perform pg_temp.ordp('d9',array['a','b']);end$$;
select pg_temp.lock('d9','a',17);
select pg_temp.ok(pg_temp.qb(format($q$with x as (delete from public.opname_order_items where order_id=%L returning 1) select count(*)=2 from x$q$,pg_temp.oid('d9'))),'F1-11 superuser (jalur DBA, bukan peran klien): menghapus daftar perintah dengan hitungan: tidak dihalangi (di luar cakupan peran klien)');
do $$begin perform pg_temp.ordp('d10',array['a','b']);end$$;
select pg_temp.lock('d10','b',16);
select pg_temp.ok(pg_temp.qb(format($q$with x as (delete from public.opname_orders where id=%L returning 1) select count(*)=1 from x$q$,pg_temp.oid('d10'))) and pg_temp.nl('d10')=0 and pg_temp.nc('d10')=0,'F1-11b superuser menghapus PERINTAH (cascade ke daftar + hitungan, dijalankan pemilik tabel): tidak dihalangi penjaga');
select pg_temp.ok(pg_temp.cl(format($f$delete from public.opname_orders where id=%L$f$,pg_temp.oid('d2')),pg_temp.owner())<>'OK' and (select count(*) from public.opname_orders where id=pg_temp.oid('d2'))=1,'F1-11c klien tetap tidak bisa menghapus perintah (aturan lama "tidak boleh dihapus langsung")');

-- D11: alur lama tidak berubah
do $$begin perform pg_temp.ordp('d11',array['a','b']);end$$;
select pg_temp.ok(pg_temp.cl(format($f$insert into public.opname_counts(order_id,item_id,qty_fisik,qty_sistem,locked_by) values(%L,%L,19,999,%L)$f$,pg_temp.oid('d11'),pg_temp.iid('a'),pg_temp.uid(2)),pg_temp.staf())='OK' and pg_temp.nc('d11')=1,'F1-12 Kunci (insert hitungan) oleh staf: tidak berubah');
select pg_temp.ok(pg_temp.cl(format($f$delete from public.opname_counts where order_id=%L and item_id=%L$f$,pg_temp.oid('d11'),pg_temp.iid('a')),pg_temp.staf())='OK' and pg_temp.nc('d11')=0,'F1-12 Buka kunci (hapus hitungan) oleh staf: tidak berubah');
select pg_temp.ok(pg_temp.cl(format($f$delete from public.opname_order_items where order_id=%L and item_id=%L$f$,pg_temp.oid('d11'),pg_temp.iid('a')),pg_temp.staf())='OK' and pg_temp.nl('d11')=1,'F1-12b sesudah Buka kunci (tidak ada hitungan lagi): hapus satu barang dari daftar boleh lagi');
do $$begin perform pg_temp.ord('g1');end$$;
select pg_temp.lock('g1','a',18);
select pg_temp.ok(pg_temp.tryps('g1',null,pg_temp.owner())='OK','F1-13 SO GLOBAL tanpa daftar: posting berhasil seperti hari ini (sub-transaksi dibatalkan)');
select pg_temp.ok(pg_temp.cl(format($f$select public.cancel_opname_draft(%L,'Batal uji tambal fiktif g2')$f$,pg_temp.ord('g2')),pg_temp.owner())='OK','F1-13b pembatalan draf global: tidak berubah');

-- D12: kunci urutan: penjaga mengunci baris perintah (sama dengan trigger lama), tidak ada urutan terbalik
select pg_temp.ok(pg_temp.qb($q$select position('for update' in lower(pg_get_functiondef('public.opname_partial_scope_guard()'::regprocedure)))>0 and position('opname_orders' in pg_get_functiondef('public.opname_partial_scope_guard()'::regprocedure))>0$q$),'F1-14 penjaga mengunci baris perintah (FOR UPDATE) sebelum membaca hitungan: serial dengan Kunci/posting (urutan kunci sama dengan guard_completed_opname_counts)');

-- ═════════ akhir ═════════
select pg_temp.ok((select count(*) from rec where not pass)=0,'S99 tidak ada kasus gagal di atas ('||(select count(*) from rec where not pass)||' gagal dari '||(select count(*) from rec)||')');
do $$declare f int;begin select count(*) into f from rec where not pass;if f>0 then raise exception 'BP_SUITE_FAILED % kasus gagal',f;end if;end$$;
rollback;
