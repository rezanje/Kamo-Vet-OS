-- SO-PETUGAS (migrasi *_so_petugas): fictional fixtures in disposable PostgreSQL only; everything rolls back.
-- Aturan yang dibuktikan: petugas SO lewat akun pengguna (opname_petugas), per SO dan opsional per kategori; hanya akun AKTIF cabang yang sama (atau Owner/Admin pusat);
-- gerbang peran penugasan (Owner/Admin/Admin Umum atau pembuat SO); jejak kunci/ubah/buka di opname_count_log (siapa dari server, kapan, alasan); sakelar "wajib petugas" per SO
-- (bawaan MATI = perilaku lama, ON = hanya petugas yang cakupannya meliputi barang itu atau Owner yang boleh mengunci/mengubah/membuka, Buka wajib alasan); tabel baru tertutup bagi klien
-- (RLS tanpa kebijakan + tanpa hak); anon/admin_online ditolak; post_opname_atomic tidak disentuh dan posting SO global tetap berjalan.
-- Pencatat lulus/gagal (BP_PASS / BP_FAIL): saat RED semua kasus gagal tercantum. Akhir berkas: galat bila ada yang gagal.
begin;
create temp table rec(label text,pass boolean);grant all on rec to public;
create function pg_temp.ok(value boolean, label text) returns void language plpgsql as $$begin
 insert into rec values(label,value is not distinct from true);
 raise notice '%',case when value is not distinct from true then 'BP_PASS '||label else 'BP_FAIL '||label end;end$$;
create function pg_temp.eq(got text,want text,label text) returns void language plpgsql as $$begin
 perform pg_temp.ok(got is not distinct from want,label||case when got is not distinct from want then '' else ' [dapat: '||left(coalesce(got,'(null)'),220)||']' end);end$$;
create function pg_temp.as_(uid text) returns void language plpgsql as $$begin
 perform set_config('request.jwt.claim.sub',coalesce(uid,''),true);perform set_config('request.jwt.claims','{"role":"authenticated"}',true);end$$;
create function pg_temp.today() returns date language sql as $$select (now() at time zone 'Asia/Jakarta')::date$$;
-- kueri dinamis: pada rantai TANPA kandidat objek baru belum ada; kegagalan = false/-1/'ERR'
create function pg_temp.qb(q text) returns boolean language plpgsql as $$declare v boolean;begin execute q into v;return coalesce(v,false);exception when others then return false;end$$;
create function pg_temp.qn(q text) returns bigint language plpgsql as $$declare v bigint;begin execute q into v;return coalesce(v,-1);exception when others then return -1;end$$;
create function pg_temp.qt(q text) returns text language plpgsql as $$declare v text;begin execute q into v;return coalesce(v,'(null)');exception when others then return 'ERR '||sqlerrm;end$$;

-- ── fixtures ────────────────────────────────────────────────────────────────────────────────
create function pg_temp.u(n int) returns text language sql as $$select 'a7100000-0000-4000-8000-0000000000'||lpad(n::text,2,'0')$$;
insert into auth.users(id,raw_user_meta_data) select pg_temp.u(n)::uuid,jsonb_build_object('full_name',nm) from (values
 (1,'PT owner'),(2,'PT admin A'),(3,'PT staf pembuat'),(4,'PT staf empat'),(5,'PT dokter'),(6,'PT finance'),(7,'PT admin online'),(8,'PT staf cabang B'),
 (9,'PT staf nonaktif'),(10,'PT admin umum'),(11,'PT staf sebelas'),(12,'PT admin pusat'),(13,'PT staf dua belas')) v(n,nm);
update profiles set role='OWNER',is_active=true where id=pg_temp.u(1)::uuid;
update profiles set role='ADMIN',is_active=true where id in(pg_temp.u(2)::uuid,pg_temp.u(12)::uuid);
update profiles set role='STAFF',is_active=true where id in(pg_temp.u(3)::uuid,pg_temp.u(4)::uuid,pg_temp.u(8)::uuid,pg_temp.u(11)::uuid,pg_temp.u(13)::uuid);
update profiles set role='DOCTOR',is_active=true where id=pg_temp.u(5)::uuid;
update profiles set role='FINANCE',is_active=true where id=pg_temp.u(6)::uuid;
update profiles set role='ADMIN_ONLINE',is_active=true where id=pg_temp.u(7)::uuid;
update profiles set role='STAFF',is_active=false where id=pg_temp.u(9)::uuid;
update profiles set role='ADMIN_UMUM',is_active=true where id=pg_temp.u(10)::uuid;
insert into role_capabilities(role,all_branches,create_accounts) values('STAFF',false,false),('ADMIN',false,false),('FINANCE',false,false),('DOCTOR',false,false),('ADMIN_UMUM',false,false) on conflict(role) do update set all_branches=false;
insert into role_modules(role,module_id) values('STAFF','pos'),('ADMIN','pos'),('ADMIN_UMUM','pos') on conflict do nothing;
insert into branches(id,code,name,type) values('a7200000-0000-4000-8000-000000000001','PTA','PT klinik A','KLINIK'),('a7200000-0000-4000-8000-000000000002','PTB','PT petshop B','PETSHOP');
insert into warehouses(id,branch_id,code,name,type) values('a7300000-0000-4000-8000-000000000001','a7200000-0000-4000-8000-000000000001','PTWA','PT gudang A','VET'),
 ('a7300000-0000-4000-8000-000000000002','a7200000-0000-4000-8000-000000000002','PTWB','PT gudang B','RETAIL');
-- cabang A: 2,3,4,5,6,7,9,10,11,13 ; cabang B: 8 ; 12 (admin pusat) tanpa cabang
insert into user_branches(user_id,branch_id) select pg_temp.u(n)::uuid,'a7200000-0000-4000-8000-000000000001' from unnest(array[2,3,4,5,6,7,9,10,11,13]) n;
insert into user_branches(user_id,branch_id) values(pg_temp.u(8)::uuid,'a7200000-0000-4000-8000-000000000002');
insert into coa_accounts(code,name,type,normal_balance,is_header,is_active) values('170001','Persediaan fiktif','ASET','D',false,true),('720010','Beban selisih stok fiktif','BEBAN','D',false,true),
 ('810004','Pendapatan lain-lain fiktif','PENDAPATAN','K',false,true),('182001','Kasbon karyawan fiktif','ASET','D',false,true) on conflict(code) do update set is_active=true,is_header=false;
update accounting_locks set closed_until=null;
grant select,insert,update,delete on public.opname_counts,public.opname_order_items,public.opname_orders,public.opname_results to authenticated;
insert into item_categories(id,name) values('a7a00000-0000-4000-8000-000000000001','PT kategori satu'),('a7a00000-0000-4000-8000-000000000002','PT kategori dua'),('a7a00000-0000-4000-8000-000000000003','PT kategori kosong');

create temp table it(code text primary key,id uuid);grant all on it to public;
create temp table ords(label text primary key,id uuid);grant all on ords to public;
create temp table cr(k text primary key,v text);grant all on cr to public;
create temp table seq(n int);insert into seq values(0);grant all on seq to public;
create function pg_temp.iid(c text) returns uuid language sql as $$select id from it where code=c$$;
create function pg_temp.wa() returns uuid language sql as $$select 'a7300000-0000-4000-8000-000000000001'::uuid$$;
create function pg_temp.cat(n int) returns uuid language sql as $$select ('a7a00000-0000-4000-8000-00000000000'||n)::uuid$$;
create function pg_temp.st(k text,v text) returns void language sql as $$insert into cr values(k,v) on conflict(k) do update set v=excluded.v$$;
create function pg_temp.gv(k text) returns text language sql as $$select v from cr where cr.k=$1$$;
-- barang bermodal: kategori n (0 = tanpa kategori), lapisan awal 10 hari lalu
create function pg_temp.mkc(c text,catn int default 0,qty numeric default 10) returns void language plpgsql as $$begin
 insert into it values(c,gen_random_uuid());
 insert into public.items(id,code,name,unit,item_type,buy_price,sell_price,category_id) values(pg_temp.iid(c),'PT-'||c,'Barang '||c,'PCS','Persediaan',0,1000,case when catn=0 then null else pg_temp.cat(catn) end);
 update seq set n=n+1;
 perform public.stock_in_fifo(pg_temp.wa(),pg_temp.iid(c),qty,100,'fixture','FX-'||c||'-'||(select n from seq),pg_temp.today()-5,null);
 update public.stock_moves set created_at=now()-interval '10 days' where item_id=pg_temp.iid(c) and source='fixture';end$$;
create function pg_temp.sq(c text) returns numeric language sql as $$select coalesce((select qty from public.stock where warehouse_id=pg_temp.wa() and item_id=pg_temp.iid(c)),0)$$;
-- perintah opname; pembuat (created_by) opsional; daftar barang opsional (SO sebagian)
create function pg_temp.ordx(label text,creator int default null,codes text[] default null) returns uuid language plpgsql as $$
declare o uuid:=gen_random_uuid();c text;begin
 insert into public.opname_orders(id,no_opname,warehouse_id,penanggung_jawab,created_at,created_by) values(o,'OPO.PT.'||label,pg_temp.wa(),'Penghitung fiktif',now()-interval '2 days',case when creator is null then null else pg_temp.u(creator)::uuid end);
 insert into ords values(label,o);
 if codes is not null then foreach c in array codes loop insert into public.opname_order_items(order_id,item_id) values(o,pg_temp.iid(c));end loop;end if;
 return o;end$$;
create function pg_temp.oid(label text) returns uuid language sql as $$select id from ords where label=$1$$;
-- Menjalankan pernyataan sebagai peran klien ('authenticated' atau 'anon') dengan jwt akun tertentu. Efek DIPERTAHANKAN bila berhasil; hasil 'OK' atau pesan galat.
-- Nilai kembalian (kolom pertama) disimpan di cr('last').
create function pg_temp.cl(stmt text,uid int default null,rl text default 'authenticated') returns text language plpgsql as $$
declare m text:='OK';v text;begin
 perform pg_temp.as_(case when uid is null then null else pg_temp.u(uid) end);
 begin execute format('set local role %I',rl);if left(lower(btrim(stmt)),6)='select' then execute stmt into v;else execute stmt;v:=null;end if;perform pg_temp.st('last',v);exception when others then m=sqlerrm;raise notice 'CLERR % <- %',m,left(stmt,140);end;
 reset role;return m;end$$;
-- sama, tetapi efek SELALU dibatalkan
create function pg_temp.clr(stmt text,uid int default null,rl text default 'authenticated') returns text language plpgsql as $$
declare m text;v text;begin
 perform pg_temp.as_(case when uid is null then null else pg_temp.u(uid) end);
 begin execute format('set local role %I',rl);if left(lower(btrim(stmt)),6)='select' then execute stmt into v;else execute stmt;v:=null;end if;perform pg_temp.st('last',v);raise exception 'TRY_OK';
 exception when others then m=sqlerrm;end;
 reset role;return case when m='TRY_OK' then 'OK' else m end;end$$;
-- RPC pendek
create function pg_temp.su(stmt text) returns text language plpgsql as $$begin return pg_temp.cl(stmt,1,'postgres');end$$;
create function pg_temp.tg(uid int,label text,target int,catn int default null) returns text language plpgsql as $$begin
 return pg_temp.cl(format('select public.opname_tugaskan(%L,%L,%s)::text',pg_temp.oid(label),pg_temp.u(target),case when catn is null then 'null' else quote_literal(pg_temp.cat(catn)) end),uid);end$$;
create function pg_temp.tgr(uid int,label text,target int,catn int default null) returns text language plpgsql as $$begin
 return pg_temp.clr(format('select public.opname_tugaskan(%L,%L,%s)::text',pg_temp.oid(label),pg_temp.u(target),case when catn is null then 'null' else quote_literal(pg_temp.cat(catn)) end),uid);end$$;
create function pg_temp.pid(label text,target int,catn int default null) returns uuid language plpgsql as $$declare v uuid;begin
 execute format('select id from public.opname_petugas where order_id=%L and user_id=%L and status=%L and category_id is not distinct from %s',pg_temp.oid(label),pg_temp.u(target),'aktif',case when catn is null then 'null::uuid' else quote_literal(pg_temp.cat(catn))||'::uuid' end) into v;return v;exception when others then return null;end$$;
create function pg_temp.cb(uid int,label text,target int,catn int default null,alasan text default null) returns text language plpgsql as $$begin
 return pg_temp.cl(format('select public.opname_cabut_tugas(%L,%L)::text',pg_temp.pid(label,target,catn),alasan),uid);end$$;
create function pg_temp.wj(uid int,label text,on_ boolean) returns text language plpgsql as $$begin
 return pg_temp.cl(format('select public.opname_petugas_wajib(%L,%L)::text',pg_temp.oid(label),on_),uid);end$$;
-- Kunci seperti aplikasi (kunciBaris): INSERT ... ON CONFLICT DO NOTHING, qty_sistem ngawur ditimpa server, locked_by dari klien (bisa dipalsukan)
create function pg_temp.lk(uid int,label text,code text,qty numeric,forged int default null) returns text language plpgsql as $$begin
 return pg_temp.cl(format('insert into public.opname_counts(order_id,item_id,qty_fisik,qty_sistem,locked_by) values(%L,%L,%s,999999,%L) on conflict(order_id,item_id) do nothing',
  pg_temp.oid(label),pg_temp.iid(code),qty,pg_temp.u(coalesce(forged,uid))),uid);end$$;
-- Buka: langsung (DELETE seperti aplikasi lama) atau lewat RPC dengan alasan
create function pg_temp.bkd(uid int,label text,code text) returns text language plpgsql as $$begin
 return pg_temp.cl(format('delete from public.opname_counts where order_id=%L and item_id=%L',pg_temp.oid(label),pg_temp.iid(code)),uid);end$$;
create function pg_temp.bkr(uid int,label text,code text,alasan text) returns text language plpgsql as $$begin
 return pg_temp.cl(format('select public.opname_buka_kunci(%L,%L,%L)::text',pg_temp.oid(label),pg_temp.iid(code),alasan),uid);end$$;
create function pg_temp.upd(uid int,label text,code text,qty numeric) returns text language plpgsql as $$begin
 return pg_temp.cl(format('update public.opname_counts set qty_fisik=%s where order_id=%L and item_id=%L',qty,pg_temp.oid(label),pg_temp.iid(code)),uid);end$$;
-- jejak: urutan aksi barang pada SO ('kunci,buka,kunci'); pelaku terakhir
create function pg_temp.lg(label text,code text) returns text language plpgsql as $$begin
 return pg_temp.qt(format('select string_agg(aksi,%L order by id) from public.opname_count_log where order_id=%L and item_id=%L',',',pg_temp.oid(label),pg_temp.iid(code)));end$$;
create function pg_temp.lgwho(label text,code text,aksi text default null) returns text language plpgsql as $$begin
 return pg_temp.qt(format('select oleh::text from public.opname_count_log where order_id=%L and item_id=%L and (%L is null or aksi=%L) order by id desc limit 1',pg_temp.oid(label),pg_temp.iid(code),aksi,aksi));end$$;
create function pg_temp.lgn(label text) returns bigint language plpgsql as $$begin
 return pg_temp.qn(format('select count(*) from public.opname_count_log where order_id=%L',pg_temp.oid(label)));end$$;
create function pg_temp.np(label text,status text default 'aktif') returns bigint language plpgsql as $$begin
 return pg_temp.qn(format('select count(*) from public.opname_petugas where order_id=%L and status=%L',pg_temp.oid(label),status));end$$;
create function pg_temp.has(msg text,code text) returns boolean language sql as $$select position(code in coalesce(msg,''))>0$$;
create function pg_temp.post(uid int,label text,counts jsonb default '{}') returns text language plpgsql as $$
declare c jsonb;begin
 c:=coalesce((select jsonb_object_agg(pg_temp.iid(k)::text,v) from jsonb_each(counts) e(k,v)),'{}'::jsonb);
 return pg_temp.cl(format('select public.post_opname_atomic(%L,%L,%L::jsonb)->>%L',pg_temp.oid(label),pg_temp.today(),c,'no_hasil'),uid);end$$;
-- sidik jalur uang/stok (untuk 'tidak ada efek')
create function pg_temp.sn() returns text language sql as $$
 select md5(concat_ws('#',
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.stock t),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.stock_layers t),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.stock_moves t),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.journal_entries t),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.journal_lines t),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.opname_results t),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.opname_result_items t),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.opname_orders t)))$$;

-- barang: kategori 1 (a1,a2,a6), kategori 2 (a3,a4), tanpa kategori (a5), banyak untuk SO global (g1..g4)
select pg_temp.mkc('a1',1);select pg_temp.mkc('a2',1);select pg_temp.mkc('a3',2);select pg_temp.mkc('a4',2);select pg_temp.mkc('a5',0);select pg_temp.mkc('a6',1);
select pg_temp.mkc('g1',0);select pg_temp.mkc('g2',0);select pg_temp.mkc('g3',1);select pg_temp.mkc('g4',2);

-- ═════════ S0 objek, ACL, RLS, trigger, pagar Admin Online ═════════
select pg_temp.ok(to_regclass('public.opname_petugas') is not null and to_regclass('public.opname_petugas_aturan') is not null and to_regclass('public.opname_count_log') is not null,'S0 tiga tabel baru ada (opname_petugas, opname_petugas_aturan, opname_count_log)');
select pg_temp.ok(pg_temp.qb($q$select bool_and(c.relrowsecurity) from pg_class c where c.oid in('public.opname_petugas'::regclass,'public.opname_petugas_aturan'::regclass,'public.opname_count_log'::regclass)$q$),'S0 RLS menyala pada ketiga tabel');
select pg_temp.ok(pg_temp.qb($q$select not exists(select 1 from pg_policy pol where pol.polrelid in('public.opname_petugas'::regclass,'public.opname_petugas_aturan'::regclass,'public.opname_count_log'::regclass) and pol.polname<>'admin_online_fence_r')$q$) and to_regclass('public.opname_petugas') is not null,'S0 tidak ada kebijakan RLS yang membuka akses (deny-by-default; hanya pagar restriktif Admin Online)');
select pg_temp.ok(pg_temp.qb($q$select not exists(select 1 from pg_class c,aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a where c.oid in('public.opname_petugas'::regclass,'public.opname_petugas_aturan'::regclass,'public.opname_count_log'::regclass) and (a.grantee=0 or a.grantee in(select oid from pg_roles where rolname in('anon','authenticated','service_role'))))$q$),'S0 klien (PUBLIC/anon/authenticated/service_role) tanpa hak apa pun pada ketiga tabel');
select pg_temp.ok(pg_temp.qb($q$select exists(select 1 from pg_trigger t where t.tgrelid='public.opname_counts'::regclass and t.tgname='opname_counts_d_petugas_wajib' and not t.tgisinternal and t.tgenabled='O' and (t.tgtype & 1)=1 and (t.tgtype & 2)=2 and (t.tgtype & 4)=4 and (t.tgtype & 8)=8 and (t.tgtype & 16)=16)$q$),'S0 trigger penegak: BEFORE INSERT/UPDATE/DELETE per baris pada opname_counts, aktif');
select pg_temp.ok(pg_temp.qb($q$select exists(select 1 from pg_trigger t where t.tgrelid='public.opname_counts'::regclass and t.tgname='opname_counts_z_log' and not t.tgisinternal and t.tgenabled='O' and (t.tgtype & 1)=1 and (t.tgtype & 2)=0 and (t.tgtype & 4)=4 and (t.tgtype & 8)=8 and (t.tgtype & 16)=16)$q$),'S0 trigger jejak: AFTER INSERT/UPDATE/DELETE per baris pada opname_counts, aktif');
select pg_temp.ok(pg_temp.qb($q$select 'opname_completed_count_fence'<'opname_counts_d_petugas_wajib' and (select count(*) from pg_trigger t where t.tgrelid='public.opname_counts'::regclass and t.tgname in('opname_completed_count_fence','opname_counts_a_tetapkan_baseline','opname_counts_b_simpan_baseline','opname_counts_c_beku_foto'))=4$q$),'S0 trigger lama opname_counts tetap ada dan pagar status berjalan lebih dulu daripada penegak');
select pg_temp.ok(pg_temp.qb($q$select bool_and(p.prosecdef and array_to_string(p.proconfig,',') like '%search_path=""%' and p.prosrc like '%admin_online_private.deny_admin_online%') and count(*)=8 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in('opname_tugaskan','opname_cabut_tugas','opname_petugas_wajib','opname_calon_petugas','opname_petugas_baca','opname_petugas_ringkas','opname_dikunci_oleh','opname_jejak_kunci')$q$),'S0 8 RPC: SECURITY DEFINER, search_path kosong, deny_admin_online');
select pg_temp.ok(pg_temp.qb($q$select not p.prosecdef from pg_proc p where p.pronamespace='public'::regnamespace and p.proname='opname_buka_kunci'$q$),'S0 opname_buka_kunci adalah INVOKER (hak dan pagar tabel tetap milik pemanggil)');
select pg_temp.ok(pg_temp.qb($q$select bool_and(has_function_privilege('authenticated',p.oid,'EXECUTE') and not has_function_privilege('anon',p.oid,'EXECUTE') and not has_function_privilege('service_role',p.oid,'EXECUTE')) and count(*)=9 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in('opname_tugaskan','opname_cabut_tugas','opname_petugas_wajib','opname_calon_petugas','opname_petugas_baca','opname_petugas_ringkas','opname_dikunci_oleh','opname_jejak_kunci','opname_buka_kunci')$q$),'S0 9 RPC: EXECUTE hanya authenticated (anon dan service_role tidak)');
select pg_temp.ok(pg_temp.qb($q$select bool_and(not has_function_privilege('authenticated',p.oid,'EXECUTE') and not has_function_privilege('anon',p.oid,'EXECUTE') and not has_function_privilege('service_role',p.oid,'EXECUTE')) and count(*)=10 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in('opname_counts_log','opname_counts_petugas_wajib','opname_count_log_protect','opname_petugas_protect','opname_petugas_gerbang','opname_petugas_celah','opname_petugas_layak','opname_petugas_aturan_log_isi','opname_petugas_aturan_log_protect','opname_orders_beku_pembuat')$q$),'S0 10 fungsi internal/trigger tanpa EXECUTE untuk klien (6 lama + layak, log sakelar x2, penjaga pembuat)');
select pg_temp.ok(pg_temp.qb($q$select (select count(*) from pg_trigger where tgrelid in('public.opname_petugas'::regclass,'public.opname_petugas_aturan'::regclass,'public.opname_count_log'::regclass) and tgname='zz_admin_online_write_fence')=3 and (select count(*) from pg_policy where polname='admin_online_fence_r' and polrelid in('public.opname_petugas'::regclass,'public.opname_petugas_aturan'::regclass,'public.opname_count_log'::regclass))=3$q$),'S0 pagar Admin Online (tulis + baca) pada ketiga tabel baru');
select pg_temp.ok(position('insert into public.opname_results' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))>0 and position('opname_petugas' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))=0 and position('opname_count_log' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))=0 and to_regclass('public.opname_petugas') is not null,'S0 post_opname_atomic TIDAK diedit (tanpa kata petugas/jejak) dan kandidat terpasang');
select pg_temp.ok(pg_temp.qb($q$select exists(select 1 from pg_trigger t join pg_proc f on f.oid=t.tgfoid where t.tgrelid='public.opname_orders'::regclass and t.tgname='opname_orders_beku_pembuat' and not t.tgisinternal and t.tgenabled='O' and (t.tgtype & 1)=1 and (t.tgtype & 2)=2 and (t.tgtype & 4)=4 and (t.tgtype & 16)=16 and (t.tgtype & 8)=0 and not f.prosecdef)$q$),'S0 trigger penjaga pembuat: BEFORE INSERT/UPDATE per baris pada opname_orders, aktif, SECURITY INVOKER (bukan DELETE)');
select pg_temp.ok(pg_temp.qb($q$select exists(select 1 from pg_trigger t where t.tgrelid='public.opname_petugas_aturan'::regclass and t.tgname='opname_petugas_aturan_z_log' and not t.tgisinternal and t.tgenabled='O' and (t.tgtype & 1)=1 and (t.tgtype & 2)=0 and (t.tgtype & 4)=4 and (t.tgtype & 8)=8 and (t.tgtype & 16)=16)$q$) and pg_temp.qb($q$select (select count(*) from pg_trigger where tgrelid='public.opname_petugas_aturan_log'::regclass and tgname in('opname_petugas_aturan_log_protect','opname_petugas_aturan_log_no_truncate','zz_admin_online_write_fence'))=3$q$),'S0 riwayat sakelar: trigger AFTER I/U/D pada aturan, tabel riwayat dilindungi (update/delete, truncate) dan berpagar Admin Online');
select pg_temp.ok(pg_temp.qb($q$select to_regclass('public.opname_petugas_aturan_log') is not null and (select relrowsecurity from pg_class where oid='public.opname_petugas_aturan_log'::regclass) and not exists(select 1 from pg_class c,aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a where c.oid='public.opname_petugas_aturan_log'::regclass and (a.grantee=0 or a.grantee in(select oid from pg_roles where rolname in('anon','authenticated','service_role'))))$q$),'S0 tabel riwayat sakelar: RLS menyala, klien tanpa hak apa pun');

-- ═════════ S1 gerbang penugasan: siapa boleh menugaskan (SO global buatan akun 3) ═════════
select pg_temp.ordx('g1',3);
select pg_temp.ok(pg_temp.tg(1,'g1',4)='OK' and pg_temp.pid('g1',4) is not null,'S1 Owner menugaskan akun 4: berhasil, baris aktif tercatat');
select pg_temp.ok(pg_temp.qt(format($q$select nama||'|'||peran_akun||'|'||lingkup||'|'||status||'|'||(ditugaskan_oleh=%L::uuid)::text||'|'||(ditugaskan_at is not null)::text||'|'||coalesce(category_id::text,'-') from public.opname_petugas where id=%L$q$,pg_temp.u(1),pg_temp.pid('g1',4)))='PT staf empat|STAFF|semua|aktif|true|true|-','S1 baris petugas: nama, peran akun, lingkup semua, status aktif, ditugaskan_oleh = Owner, jam tercatat');
select pg_temp.ok(pg_temp.tgr(2,'g1',11)='OK','S1 Admin cabang A menugaskan: boleh');
select pg_temp.ok(pg_temp.tgr(10,'g1',11)='OK','S1 Admin Umum cabang A menugaskan: boleh');
select pg_temp.ok(pg_temp.tgr(3,'g1',11)='OK','S1 pembuat SO (staf akun 3) menugaskan: boleh');
select pg_temp.ok(pg_temp.has(pg_temp.tgr(4,'g1',11),'OPNAME_PETUGAS_BUKAN_PENGATUR'),'S1 staf lain (bukan pembuat) menugaskan: ditolak OPNAME_PETUGAS_BUKAN_PENGATUR');
select pg_temp.ok(pg_temp.has(pg_temp.tgr(5,'g1',11),'OPNAME_PETUGAS_BUKAN_PENGATUR'),'S1 dokter menugaskan: ditolak');
select pg_temp.ok(pg_temp.has(pg_temp.tgr(6,'g1',11),'OPNAME_PETUGAS_BUKAN_PENGATUR'),'S1 finance menugaskan: ditolak');
select pg_temp.ok(pg_temp.has(pg_temp.tgr(7,'g1',11),'ADMIN_ONLINE_FUNCTION_DENIED'),'S1 Admin Online menugaskan: ditolak penjaga Admin Online');
select pg_temp.ok(pg_temp.has(pg_temp.tgr(8,'g1',11),'OPNAME_PETUGAS_AKSES'),'S1 staf cabang B (tanpa akses cabang A) menugaskan: ditolak OPNAME_PETUGAS_AKSES');
select pg_temp.ok(pg_temp.has(pg_temp.tgr(9,'g1',11),'OPNAME_PETUGAS_AKSES: akses ditolak'),'S1 akun nonaktif menugaskan: ditolak oleh gerbang akun aktif (pesan "akses ditolak", bukan pesan cabang)');
select pg_temp.ok(pg_temp.tgr(null,'g1',11)<>'OK' and pg_temp.cl(format('select public.opname_tugaskan(%L,%L,null)::text',pg_temp.oid('g1'),pg_temp.u(11)),null,'anon')<>'OK','S1 tanpa login (jwt kosong) dan anon: ditolak');
select pg_temp.ok(pg_temp.has(pg_temp.cl(format('select public.opname_tugaskan(%L,%L,null)::text',pg_temp.oid('g1'),pg_temp.u(11)),null,'anon'),'permission denied'),'S1 anon: EXECUTE ditolak di tingkat hak fungsi');
select pg_temp.ok(pg_temp.has(pg_temp.cl(format('select public.opname_tugaskan(%L,%L,null)::text',gen_random_uuid(),pg_temp.u(11)),1),'OPNAME_PETUGAS_AKSES'),'S1 SO yang tidak ada: ditolak (tidak membocorkan keberadaan)');
select pg_temp.ok(pg_temp.has(pg_temp.cl(format('select public.opname_tugaskan(null,%L,null)::text',pg_temp.u(11)),1),'OPNAME_PETUGAS_INPUT') and pg_temp.has(pg_temp.cl(format('select public.opname_tugaskan(%L,null,null)::text',pg_temp.oid('g1')),1),'OPNAME_PETUGAS_INPUT'),'S1 perintah/akun kosong: ditolak OPNAME_PETUGAS_INPUT');
select pg_temp.ok(pg_temp.np('g1')=1,'S1 hanya satu petugas aktif tersisa di SO g1 (percobaan berhasil di atas dibatalkan sub-transaksi, yang ditolak tidak menulis)');

-- ═════════ S2 siapa boleh DITUGASKAN (kelayakan akun) ═════════
select pg_temp.ordx('g2',3);
select pg_temp.ok(pg_temp.has(pg_temp.tg(1,'g2',8),'OPNAME_PETUGAS_BEDA_CABANG'),'S2 staf cabang B ditugaskan di SO cabang A: ditolak OPNAME_PETUGAS_BEDA_CABANG');
select pg_temp.ok(pg_temp.has(pg_temp.tg(1,'g2',9),'OPNAME_PETUGAS_AKUN'),'S2 akun nonaktif ditugaskan: ditolak OPNAME_PETUGAS_AKUN');
select pg_temp.ok(pg_temp.has(pg_temp.tg(1,'g2',7),'OPNAME_PETUGAS_ADMIN_ONLINE'),'S2 akun Admin Online ditugaskan: ditolak OPNAME_PETUGAS_ADMIN_ONLINE');
select pg_temp.ok(pg_temp.has(pg_temp.cl(format('select public.opname_tugaskan(%L,%L,null)::text',pg_temp.oid('g2'),gen_random_uuid()),1),'OPNAME_PETUGAS_AKUN'),'S2 akun yang tidak ada: ditolak');
select pg_temp.ok(pg_temp.has(pg_temp.tg(1,'g2',12),'OPNAME_PETUGAS_BEDA_CABANG'),'S2 (F6) Admin tanpa penugasan cabang A dan tanpa akses semua cabang (all_branches=false): ditolak BEDA_CABANG (satu aturan kelayakan dengan daftar calon)');
select pg_temp.ok(pg_temp.tgr(1,'g2',1)='OK','S2 Owner sendiri boleh ditugaskan');
select pg_temp.ok(pg_temp.tgr(1,'g2',5)='OK','S2 dokter cabang A boleh ditugaskan (hitung obat klinik)');
select pg_temp.ok(pg_temp.tgr(1,'g2',6)='OK','S2 finance yang terdaftar di cabang A boleh ditugaskan');
select pg_temp.ok(pg_temp.tgr(1,'g2',10)='OK','S2 Admin Umum yang terdaftar di cabang A boleh ditugaskan');
select pg_temp.ok(pg_temp.np('g2')=0,'S2 tidak satu pun penolakan meninggalkan baris petugas');
-- kandidat: akun aktif cabang A + Owner/Admin pusat, tanpa nonaktif/Admin Online/cabang B
create function pg_temp.calon(uid int) returns text language plpgsql as $$
declare m text:='OK';r text;begin
 perform pg_temp.as_(pg_temp.u(uid));
 begin set local role authenticated;
  execute format($q$select string_agg((replace(full_name,'PT ',''))||'/'||role,',' order by full_name,user_id) from public.opname_calon_petugas(%L)$q$,pg_temp.wa()) into r;
  reset role;return coalesce(r,'(kosong)');
 exception when others then reset role;return 'ERR '||sqlerrm;end;end$$;
select pg_temp.eq(pg_temp.calon(1),'admin A/ADMIN,admin umum/ADMIN_UMUM,dokter/DOCTOR,finance/FINANCE,owner/OWNER,staf dua belas/STAFF,staf empat/STAFF,staf pembuat/STAFF,staf sebelas/STAFF','S2 daftar calon (Owner memanggil): akun aktif terdaftar di cabang A (staf, dokter, finance, admin, admin umum) + Owner; TANPA Admin yang tidak punya akses cabang A, staf cabang B, nonaktif, Admin Online');
select pg_temp.ok(pg_temp.calon(3)=pg_temp.calon(1),'S2 daftar calon sama untuk staf cabang A');
select pg_temp.ok(pg_temp.has(pg_temp.calon(8),'OPNAME_PETUGAS_AKSES'),'S2 daftar calon untuk gudang cabang A: staf cabang B ditolak');
select pg_temp.ok(pg_temp.has(pg_temp.calon(7),'ADMIN_ONLINE_FUNCTION_DENIED'),'S2 daftar calon: Admin Online ditolak');
select pg_temp.ok(pg_temp.has(pg_temp.calon(9),'OPNAME_PETUGAS_AKSES'),'S2 daftar calon: akun nonaktif ditolak');

-- ═════════ S3 lingkup per kategori (SO sebagian) ═════════
select pg_temp.ordx('p1',3,array['a1','a2','a3','a4']);
select pg_temp.ok(pg_temp.tg(1,'p1',4,1)='OK' and pg_temp.pid('p1',4,1) is not null,'S3 SO sebagian: petugas untuk kategori 1 (barang a1,a2 ada di daftar): berhasil');
select pg_temp.ok(pg_temp.qt(format('select lingkup||%L||category_id::text from public.opname_petugas where id=%L',':',pg_temp.pid('p1',4,1)))='kategori:'||pg_temp.cat(1)::text,'S3 baris berlingkup kategori mencatat kategorinya');
select pg_temp.ok(pg_temp.has(pg_temp.tg(1,'p1',4,3),'OPNAME_PETUGAS_KATEGORI'),'S3 kategori tanpa barang di daftar SO: ditolak OPNAME_PETUGAS_KATEGORI');
select pg_temp.ok(pg_temp.has(pg_temp.cl(format('select public.opname_tugaskan(%L,%L,%L)::text',pg_temp.oid('p1'),pg_temp.u(4),gen_random_uuid()),1),'OPNAME_PETUGAS_KATEGORI'),'S3 kategori yang tidak ada: ditolak');
select pg_temp.ordx('p2',3,array['a5','a3']);
select pg_temp.ok(pg_temp.has(pg_temp.tg(1,'p2',4,1),'OPNAME_PETUGAS_KATEGORI'),'S3 kategori 1 pada SO yang daftarnya hanya a5 (tanpa kategori) dan a3: ditolak');
select pg_temp.ok(pg_temp.tgr(1,'p2',4,2)='OK','S3 kategori 2 pada SO yang daftarnya memuat a3: boleh');
select pg_temp.ok(pg_temp.tgr(1,'g1',4,1)='OK' and pg_temp.has(pg_temp.tg(1,'g1',4,3),'OPNAME_PETUGAS_KATEGORI'),'S3 SO global: kategori yang punya barang persediaan boleh, kategori kosong ditolak');
select pg_temp.ok(pg_temp.tg(1,'p1',4,1)='OK' and pg_temp.gv('last')=pg_temp.pid('p1',4,1)::text and pg_temp.np('p1')=1,'S3 menugaskan akun+kategori yang sama dua kali: idempoten (id yang sama, tetap 1 baris aktif)');
select pg_temp.ok(pg_temp.tg(1,'p1',4,2)='OK' and pg_temp.tg(1,'p1',4)='OK' and pg_temp.np('p1')=3,'S3 satu akun boleh punya beberapa lingkup: kategori 1 + kategori 2 + semua = 3 baris aktif');
select pg_temp.ok(pg_temp.qn(format($q$select count(*) from public.opname_petugas where order_id=%L and user_id=%L$q$,pg_temp.oid('p1'),pg_temp.u(4)))=3,'S3 ketiga baris milik akun yang sama');
-- dua constraint lingkup: kategori tanpa category_id / semua dengan category_id ditolak CHECK (tanam langsung)
select pg_temp.ok(pg_temp.su(format($q$insert into public.opname_petugas(order_id,user_id,nama,peran_akun,lingkup,category_id) values(%L,%L,'x','STAFF','kategori',null)$q$,pg_temp.oid('p1'),pg_temp.u(11)))<>'OK','S3 CHECK: lingkup kategori tanpa category_id ditolak (juga bagi superuser)');
select pg_temp.ok(pg_temp.qb($q$select true$q$) and (select count(*) from (select 1) x where not exists(select 1)) = 0 and pg_temp.su(format($q$insert into public.opname_petugas(order_id,user_id,nama,peran_akun,lingkup,category_id) values(%L,%L,'x','STAFF','semua',%L)$q$,pg_temp.oid('p1'),pg_temp.u(11),pg_temp.cat(1)))<>'OK','S3 CHECK: lingkup semua dengan category_id ditolak');
select pg_temp.ok(pg_temp.su(format($q$insert into public.opname_petugas(order_id,user_id,nama,peran_akun,status) values(%L,%L,'x','STAFF','sembarang')$q$,pg_temp.oid('p1'),pg_temp.u(11)))<>'OK','S3 CHECK: status di luar aktif/dicabut ditolak');
select pg_temp.ok(pg_temp.su(format($q$insert into public.opname_petugas(order_id,user_id,nama,peran_akun,status) values(%L,%L,'x','STAFF','dicabut')$q$,pg_temp.oid('p1'),pg_temp.u(11)))<>'OK','S3 CHECK: status dicabut tanpa dicabut_at ditolak');
select pg_temp.ok(pg_temp.su(format($q$insert into public.opname_petugas(order_id,user_id,nama,peran_akun) values(%L,%L,'dobel','STAFF')$q$,pg_temp.oid('p1'),pg_temp.u(4)))<>'OK','S3 indeks unik: dua petugas aktif identik (akun+kategori) ditolak');

-- ═════════ S4 mencabut petugas ═════════
select pg_temp.ordx('c1',3);
select pg_temp.tg(1,'c1',4);select pg_temp.tg(1,'c1',11);
select pg_temp.ok(pg_temp.has(pg_temp.cb(4,'c1',11),'OPNAME_PETUGAS_BUKAN_PENGATUR') and pg_temp.has(pg_temp.cb(5,'c1',11),'OPNAME_PETUGAS_BUKAN_PENGATUR') and pg_temp.has(pg_temp.cb(6,'c1',11),'OPNAME_PETUGAS_BUKAN_PENGATUR'),'S4 staf lain, dokter, finance mencabut: ditolak');
select pg_temp.ok(pg_temp.has(pg_temp.cb(8,'c1',11),'OPNAME_PETUGAS_AKSES') and pg_temp.has(pg_temp.cb(7,'c1',11),'ADMIN_ONLINE_FUNCTION_DENIED'),'S4 staf cabang B dan Admin Online mencabut: ditolak');
select pg_temp.ok(pg_temp.np('c1')=2,'S4 semua penolakan: kedua petugas masih aktif');
select pg_temp.ok(pg_temp.has(pg_temp.cb(3,'c1',11),'OPNAME_PETUGAS_DILINDUNGI') and pg_temp.has(pg_temp.cb(3,'c1',4),'OPNAME_PETUGAS_DILINDUNGI') and pg_temp.np('c1')=2,'S4 (F3) pembuat SO yang kasir mencabut petugas yang dipilih Owner: ditolak OPNAME_PETUGAS_DILINDUNGI, keduanya tetap aktif');
select pg_temp.ok(pg_temp.cb(10,'c1',11,null,'  salah orang ')='OK' and pg_temp.np('c1')=1 and pg_temp.np('c1','dicabut')=1,'S4 Admin Umum mencabut petugas pilihan Owner: status dicabut, satu aktif tersisa');
select pg_temp.ok(pg_temp.qt(format($q$select status||'|'||(dicabut_oleh=%L::uuid)::text||'|'||(dicabut_at is not null)::text||'|'||dicabut_alasan from public.opname_petugas where order_id=%L and user_id=%L$q$,pg_temp.u(10),pg_temp.oid('c1'),pg_temp.u(11)))='dicabut|true|true|salah orang','S4 baris dicabut: dicabut_oleh, dicabut_at, alasan (dipangkas) tercatat; baris TIDAK dihapus');
select pg_temp.ok(pg_temp.cl(format('select public.opname_cabut_tugas(%L,null)::text',pg_temp.qt(format($q$select id from public.opname_petugas where order_id=%L and user_id=%L$q$,pg_temp.oid('c1'),pg_temp.u(11)))),1)='OK','S4 mencabut yang sudah dicabut: tidak galat (idempoten)');
select pg_temp.ok(pg_temp.has(pg_temp.cl(format('select public.opname_cabut_tugas(%L,null)::text',gen_random_uuid()),1),'OPNAME_PETUGAS_AKSES'),'S4 penugasan yang tidak ada: ditolak');
select pg_temp.ok(pg_temp.tg(1,'c1',11)='OK' and pg_temp.np('c1')=2 and pg_temp.np('c1','dicabut')=1,'S4 sesudah dicabut boleh ditugaskan lagi: baris BARU aktif, riwayat dicabut tetap (3 baris)');
select pg_temp.ok(pg_temp.qn(format('select count(*) from public.opname_petugas where order_id=%L',pg_temp.oid('c1')))=3,'S4 riwayat lengkap: 3 baris di SO c1');

-- ═════════ S5 SO tertutup: petugas tidak bisa diubah ═════════
select pg_temp.ordx('x1',3);select pg_temp.ordx('x2',3);select pg_temp.tg(1,'x1',4);select pg_temp.tg(1,'x2',4);
alter table public.opname_orders disable trigger user;
update public.opname_orders set status='Batal',cancelled_at=now(),cancelled_by=pg_temp.u(1)::uuid,cancelled_by_name='x',cancel_reason='uji fiktif' where id=pg_temp.oid('x1');
update public.opname_orders set status='Selesai' where id=pg_temp.oid('x2');
alter table public.opname_orders enable trigger user;
select pg_temp.ok(pg_temp.has(pg_temp.tg(1,'x1',11),'OPNAME_PETUGAS_TERTUTUP') and pg_temp.has(pg_temp.tg(1,'x2',11),'OPNAME_PETUGAS_TERTUTUP'),'S5 SO Batal dan SO Selesai: menugaskan ditolak OPNAME_PETUGAS_TERTUTUP');
select pg_temp.ok(pg_temp.has(pg_temp.cb(1,'x1',4),'OPNAME_PETUGAS_TERTUTUP') and pg_temp.has(pg_temp.cb(1,'x2',4),'OPNAME_PETUGAS_TERTUTUP'),'S5 mencabut pada SO tertutup: ditolak');
select pg_temp.ok(pg_temp.has(pg_temp.wj(1,'x1',true),'OPNAME_PETUGAS_TERTUTUP') and pg_temp.has(pg_temp.wj(1,'x2',false),'OPNAME_PETUGAS_TERTUTUP'),'S5 sakelar pada SO tertutup: ditolak');
select pg_temp.ok(pg_temp.np('x1')=1 and pg_temp.np('x2')=1,'S5 petugas SO tertutup tidak berubah (jejak tetap)');

-- ═════════ S6 perlindungan baris petugas (pemicu protect) ═════════
select pg_temp.ok(pg_temp.has(pg_temp.su(format($q$update public.opname_petugas set user_id=%L where id=%L$q$,pg_temp.u(11),pg_temp.pid('g1',4))),'Identitas penugasan'),'S6 mengganti akun pada baris petugas: ditolak (juga superuser)');
select pg_temp.ok(pg_temp.has(pg_temp.su(format($q$update public.opname_petugas set category_id=%L,lingkup='kategori' where id=%L$q$,pg_temp.cat(1),pg_temp.pid('g1',4))),'Identitas penugasan'),'S6 mengganti lingkup/kategori: ditolak');
select pg_temp.ok(pg_temp.has(pg_temp.su(format($q$update public.opname_petugas set ditugaskan_oleh=%L where id=%L$q$,pg_temp.u(11),pg_temp.pid('g1',4))),'Identitas penugasan'),'S6 memalsukan ditugaskan_oleh: ditolak');
select pg_temp.ok(pg_temp.has(pg_temp.su(format($q$update public.opname_petugas set nama='Palsu' where id=%L$q$,pg_temp.pid('g1',4))),'Identitas penugasan'),'S6 mengganti nama snapshot: ditolak');
select pg_temp.ok(pg_temp.has(pg_temp.su(format($q$delete from public.opname_petugas where id=%L$q$,pg_temp.pid('g1',4))),'tidak boleh dihapus'),'S6 menghapus baris petugas: ditolak (cabut = ditandai)');
select pg_temp.ok(pg_temp.has(pg_temp.su('truncate public.opname_petugas'),'tidak boleh dikosongkan'),'S6 truncate daftar petugas: ditolak');
select pg_temp.ok(pg_temp.has(pg_temp.su(format($q$update public.opname_petugas set status='aktif',dicabut_at=null where id=(select id from public.opname_petugas where order_id=%L and status='dicabut' limit 1)$q$,pg_temp.oid('c1'))),'tidak bisa diaktifkan lagi'),'S6 mengaktifkan kembali baris dicabut: ditolak (tugaskan ulang)');
select pg_temp.ok(pg_temp.qt(format($q$select count(*) from public.opname_petugas where id=%L and nama='PT staf empat' and user_id=%L$q$,pg_temp.pid('g1',4),pg_temp.u(4)))='1','S6 baris petugas utuh setelah semua percobaan');
-- akun dihapus: user_id dikosongkan (SET NULL), riwayat tetap, tidak menghalangi penghapusan akun
insert into auth.users(id,raw_user_meta_data) values(pg_temp.u(14)::uuid,'{"full_name":"PT akan dihapus"}');
update profiles set role='STAFF',is_active=true where id=pg_temp.u(14)::uuid;
insert into user_branches(user_id,branch_id) values(pg_temp.u(14)::uuid,'a7200000-0000-4000-8000-000000000001');
select pg_temp.ordx('d1',3);select pg_temp.tg(1,'d1',14);
select pg_temp.ok(pg_temp.qb(format($q$with d as (delete from auth.users where id=%L returning 1) select count(*)=1 from d$q$,pg_temp.u(14))) and pg_temp.qt(format($q$select coalesce(user_id::text,'NULL')||'|'||nama||'|'||status from public.opname_petugas where order_id=%L$q$,pg_temp.oid('d1')))='NULL|PT akan dihapus|aktif','S6 akun dihapus: penghapusan akun tidak terhalang, baris petugas tetap dengan nama snapshot (user_id dikosongkan)');

-- ═════════ S7 sakelar wajib petugas: celah cakupan ═════════
select pg_temp.ordx('w1',3);                                            -- global
select pg_temp.ok(pg_temp.has(pg_temp.wj(1,'w1',true),'OPNAME_PETUGAS_CELAH'),'S7 SO global tanpa petugas: sakelar ON ditolak OPNAME_PETUGAS_CELAH');
select pg_temp.tg(1,'w1',4,1);
select pg_temp.ok(pg_temp.has(pg_temp.wj(1,'w1',true),'OPNAME_PETUGAS_CELAH'),'S7 SO global hanya dengan petugas per kategori (tanpa petugas "semua barang"): ON ditolak');
select pg_temp.tg(1,'w1',4);
select pg_temp.ok(pg_temp.wj(1,'w1',true)='OK' and pg_temp.qb(format('select wajib from public.opname_petugas_aturan where order_id=%L',pg_temp.oid('w1'))),'S7 SO global dengan petugas "semua barang": ON diterima, baris sakelar wajib=true');
select pg_temp.ok(pg_temp.qt(format($q$select (diubah_oleh=%L::uuid)::text from public.opname_petugas_aturan where order_id=%L$q$,pg_temp.u(1),pg_temp.oid('w1')))='true','S7 sakelar mencatat diubah_oleh = pemasang');
select pg_temp.ok(pg_temp.has(pg_temp.cb(1,'w1',4),'OPNAME_PETUGAS_CELAH') and pg_temp.np('w1')=2,'S7 sakelar ON: mencabut satu-satunya petugas "semua barang" ditolak (celah) dan seluruh tindakan dibatalkan (2 baris aktif tetap)');
select pg_temp.ok(pg_temp.tg(1,'w1',11)='OK' and pg_temp.cb(1,'w1',4)='OK' and pg_temp.np('w1')=2,'S7 sakelar ON: mencabut petugas boleh bila petugas "semua" lain masih ada');
select pg_temp.ok(pg_temp.wj(1,'w1',false)='OK' and not pg_temp.qb(format('select wajib from public.opname_petugas_aturan where order_id=%L',pg_temp.oid('w1'))),'S7 sakelar bisa dimatikan lagi (OFF), baris tetap dengan wajib=false');
select pg_temp.ok(pg_temp.has(pg_temp.wj(4,'w1',true),'OPNAME_PETUGAS_SAKELAR') and pg_temp.has(pg_temp.wj(5,'w1',true),'OPNAME_PETUGAS_SAKELAR') and pg_temp.has(pg_temp.wj(7,'w1',true),'ADMIN_ONLINE_FUNCTION_DENIED') and pg_temp.has(pg_temp.wj(8,'w1',true),'OPNAME_PETUGAS_AKSES'),'S7 sakelar: staf lain, dokter, Admin Online, cabang B ditolak');
select pg_temp.ok(pg_temp.has(pg_temp.wj(3,'w1',true),'OPNAME_PETUGAS_SAKELAR') and pg_temp.has(pg_temp.wj(3,'w1',false),'OPNAME_PETUGAS_SAKELAR'),'S7 (F3) pembuat SO yang kasir menyalakan atau mematikan sakelar: ditolak OPNAME_PETUGAS_SAKELAR');
select pg_temp.ok(pg_temp.wj(2,'w1',true)='OK' and pg_temp.wj(10,'w1',false)='OK' and pg_temp.wj(1,'w1',true)='OK' and pg_temp.wj(2,'w1',false)='OK','S7 sakelar: Admin, Admin Umum, Owner boleh memasang/melepas');
select pg_temp.ok(pg_temp.has(pg_temp.cl(format('select public.opname_petugas_wajib(%L,null)::text',pg_temp.oid('w1')),1),'OPNAME_PETUGAS_INPUT'),'S7 nilai sakelar kosong: ditolak');
-- sakelar pada SO sebagian: celah dihitung per barang dalam daftar
select pg_temp.ordx('w2',3,array['a1','a3','a5']);
select pg_temp.tg(1,'w2',4,1);select pg_temp.tg(1,'w2',11,2);
select pg_temp.ok(pg_temp.has(pg_temp.wj(1,'w2',true),'OPNAME_PETUGAS_CELAH'),'S7 SO sebagian: barang a5 tanpa kategori tidak tercakup petugas kategori: ON ditolak');
select pg_temp.tg(1,'w2',13);
select pg_temp.ok(pg_temp.wj(1,'w2',true)='OK','S7 SO sebagian: petugas "semua" menutup celah barang tanpa kategori: ON diterima');
select pg_temp.ordx('w3',3,array['a1','a2','a3','a4']);
select pg_temp.tg(1,'w3',4,1);select pg_temp.tg(1,'w3',11,2);
select pg_temp.ok(pg_temp.wj(1,'w3',true)='OK','S7 SO sebagian: kategori 1 dan 2 meliputi seluruh daftar: ON diterima tanpa petugas "semua"');
select pg_temp.ok(pg_temp.has(pg_temp.cb(1,'w3',11,2),'OPNAME_PETUGAS_CELAH') and pg_temp.np('w3')=2,'S7 SO sebagian ON: mencabut satu-satunya petugas kategori 2 meninggalkan a3,a4 tanpa petugas: ditolak');

-- ═════════ S8 penegakan sakelar ON ═════════
-- SO sebagian w3 (ON): kategori 1 = akun 4 (a1,a2), kategori 2 = akun 11 (a3,a4)
select pg_temp.ok(pg_temp.lk(4,'w3','a1',7)='OK' and pg_temp.lg('w3','a1')='kunci','S8 ON: petugas kategori 1 mengunci a1 (kategori 1): berhasil, jejak kunci');
select pg_temp.ok(pg_temp.has(pg_temp.lk(4,'w3','a3',5),'OPNAME_PETUGAS_WAJIB'),'S8 ON: petugas kategori 1 mengunci a3 (kategori 2): ditolak OPNAME_PETUGAS_WAJIB');
select pg_temp.ok(pg_temp.lk(11,'w3','a3',5)='OK','S8 ON: petugas kategori 2 mengunci a3: berhasil');
select pg_temp.ok(pg_temp.has(pg_temp.lk(13,'w3','a2',5),'OPNAME_PETUGAS_WAJIB'),'S8 ON: staf yang bukan petugas mengunci: ditolak');
select pg_temp.ok(pg_temp.has(pg_temp.lk(2,'w3','a2',5),'OPNAME_PETUGAS_WAJIB'),'S8 ON: Admin yang bukan petugas mengunci: ditolak (hanya Owner yang selalu lolos)');
select pg_temp.ok(pg_temp.has(pg_temp.lk(3,'w3','a2',5),'OPNAME_PETUGAS_WAJIB'),'S8 ON: pembuat SO yang bukan petugas mengunci: ditolak');
select pg_temp.ok(pg_temp.lk(1,'w3','a4',6)='OK' and pg_temp.lgwho('w3','a4')=pg_temp.u(1),'S8 ON: Owner (bukan petugas) mengunci: berhasil, jejak mencatat Owner');
select pg_temp.ok(pg_temp.has(pg_temp.lk(5,'w3','a2',5),'OPNAME_PETUGAS_WAJIB') and pg_temp.has(pg_temp.lk(6,'w3','a2',5),'OPNAME_PETUGAS_WAJIB'),'S8 ON: dokter dan finance bukan petugas: ditolak');
select pg_temp.ok(pg_temp.qn(format('select count(*) from public.opname_counts where order_id=%L',pg_temp.oid('w3')))=3,'S8 ON: yang ditolak tidak meninggalkan baris hitungan (3 baris: a1,a3,a4)');
-- mengubah qty
select pg_temp.ok(pg_temp.upd(4,'w3','a1',8)='OK' and pg_temp.qt(format('select qty_fisik::text from public.opname_counts where order_id=%L and item_id=%L',pg_temp.oid('w3'),pg_temp.iid('a1')))='8','S8 ON: petugas yang berhak mengubah hitungan barangnya: berhasil');
select pg_temp.ok(pg_temp.has(pg_temp.upd(13,'w3','a1',9),'OPNAME_PETUGAS_WAJIB') and pg_temp.has(pg_temp.upd(11,'w3','a1',9),'OPNAME_PETUGAS_WAJIB'),'S8 ON: bukan petugas / petugas kategori lain mengubah hitungan: ditolak');
-- Buka
select pg_temp.ok(pg_temp.has(pg_temp.bkd(4,'w3','a1'),'OPNAME_BUKA_ALASAN'),'S8 ON: Buka langsung tanpa alasan oleh petugas berhak: ditolak OPNAME_BUKA_ALASAN');
select pg_temp.ok(pg_temp.has(pg_temp.bkr(4,'w3','a1','  '),'OPNAME_BUKA_ALASAN') and pg_temp.has(pg_temp.bkr(4,'w3','a1','ab'),'OPNAME_BUKA_ALASAN'),'S8 ON: Buka lewat RPC dengan alasan kosong/2 huruf: ditolak');
select pg_temp.ok(pg_temp.has(pg_temp.bkr(13,'w3','a1','salah hitung rak'),'OPNAME_PETUGAS_WAJIB'),'S8 ON: Buka oleh bukan petugas (walau beralasan): ditolak OPNAME_PETUGAS_WAJIB');
select pg_temp.ok(pg_temp.has(pg_temp.bkr(11,'w3','a1','salah hitung rak'),'OPNAME_PETUGAS_WAJIB'),'S8 ON: Buka oleh petugas kategori lain: ditolak');
select pg_temp.ok(pg_temp.qn(format('select count(*) from public.opname_counts where order_id=%L and item_id=%L',pg_temp.oid('w3'),pg_temp.iid('a1')))=1,'S8 ON: baris a1 masih terkunci setelah semua penolakan Buka');
select pg_temp.ok(pg_temp.bkr(4,'w3','a1','  salah hitung rak  ')='OK' and pg_temp.gv('last')='true' and pg_temp.lg('w3','a1')='kunci,ubah,buka','S8 ON: Buka lewat RPC dengan alasan oleh petugas berhak: berhasil (mengembalikan true); jejak kunci,ubah,buka');
select pg_temp.ok(pg_temp.qt(format($q$select alasan from public.opname_count_log where order_id=%L and item_id=%L and aksi='buka'$q$,pg_temp.oid('w3'),pg_temp.iid('a1')))='salah hitung rak','S8 alasan Buka tercatat apa adanya (dipangkas)');
select pg_temp.ok(pg_temp.bkr(1,'w3','a4','owner buka dengan alasan')='OK','S8 ON: Owner Buka dengan alasan: berhasil');
select pg_temp.ok(pg_temp.lk(1,'w3','a4',6)='OK' and pg_temp.has(pg_temp.bkd(1,'w3','a4'),'OPNAME_BUKA_ALASAN'),'S8 ON: Buka langsung tanpa alasan oleh Owner juga ditolak (alasan wajib untuk semua)');
-- petugas dicabut / akun nonaktif kehilangan hak
select pg_temp.tg(1,'w3',13,1);
select pg_temp.ok(pg_temp.lk(13,'w3','a2',3)='OK','S8 ON: petugas yang baru ditugaskan (kategori 1) langsung boleh mengunci a2');
select pg_temp.ok(pg_temp.cb(1,'w3',13,1)='OK' and pg_temp.has(pg_temp.upd(13,'w3','a2',4),'OPNAME_PETUGAS_WAJIB') and pg_temp.has(pg_temp.lk(13,'w3','a6',4),'OPNAME_PETUGAS_WAJIB'),'S8 ON: setelah dicabut, petugas itu tidak bisa lagi mengubah/mengunci');
select pg_temp.ok(pg_temp.tg(1,'w3',13,1)='OK' and pg_temp.lk(13,'w3','a6',4)='OK','S8 ON: ditugaskan ulang (baris baru) boleh lagi');
update profiles set is_active=false where id=pg_temp.u(13)::uuid;
select pg_temp.ok(pg_temp.has(pg_temp.lk(13,'w3','a2',4),'OPNAME_PETUGAS_WAJIB') or pg_temp.qn(format('select count(*) from public.opname_counts where order_id=%L and item_id=%L',pg_temp.oid('w3'),pg_temp.iid('a2')))=1,'S8 ON: akun petugas dinonaktifkan: tidak bisa menambah hitungan baru');
select pg_temp.ok(pg_temp.has(pg_temp.upd(13,'w3','a6',5),'OPNAME_PETUGAS_WAJIB'),'S8 ON: akun petugas nonaktif tidak bisa mengubah hitungan');
update profiles set is_active=true where id=pg_temp.u(13)::uuid;
-- jalur pemeliharaan: auth.uid() kosong (SQL editor / DBA) tidak diperiksa oleh penegak: kunci dan Buka tanpa alasan lolos, jejak mencatat pelaku kosong
select pg_temp.ok(pg_temp.cl(format($q$insert into public.opname_counts(order_id,item_id,qty_fisik,qty_sistem) values(%L,%L,2,0) on conflict(order_id,item_id) do nothing$q$,pg_temp.oid('w3'),pg_temp.iid('a1')),null,'postgres')='OK'
 and pg_temp.lgwho('w3','a1','kunci')='(null)','S8 ON: jalur pemeliharaan (auth.uid kosong, mis. SQL editor) mengunci tanpa diperiksa penegak; jejak mencatat pelaku kosong');
select pg_temp.ok(pg_temp.cl(format($q$delete from public.opname_counts where order_id=%L and item_id=%L$q$,pg_temp.oid('w3'),pg_temp.iid('a1')),null,'postgres')='OK','S8 ON: jalur pemeliharaan membuka kunci tanpa alasan (tidak diperiksa)');

-- ═════════ S9 sakelar OFF / tanpa baris = perilaku lama ═════════
select pg_temp.ordx('o1',3,array['a1','a2']);                  -- tanpa petugas, tanpa baris sakelar
select pg_temp.ok(pg_temp.lk(13,'o1','a1',5)='OK' and pg_temp.lk(2,'o1','a2',5)='OK','S9 tanpa petugas dan tanpa sakelar: siapa pun yang berhak mengunci (staf, admin) tetap bisa seperti dulu');
select pg_temp.ok(pg_temp.upd(13,'o1','a1',6)='OK' and pg_temp.bkd(13,'o1','a1')='OK','S9 tanpa sakelar: ubah dan Buka langsung tanpa alasan tetap bisa');
select pg_temp.ordx('o2',3,array['a1','a2']);
select pg_temp.tg(1,'o2',4);
select pg_temp.ok(pg_temp.qn(format('select count(*) from public.opname_petugas_aturan where order_id=%L',pg_temp.oid('o2')))=0,'S9 menugaskan petugas TIDAK menyalakan sakelar (tidak ada baris sakelar)');
select pg_temp.ok(pg_temp.lk(13,'o2','a1',5)='OK' and pg_temp.bkd(13,'o2','a1')='OK','S9 ada petugas tetapi sakelar OFF: bukan petugas tetap boleh mengunci dan Buka tanpa alasan (hanya dicatat)');
select pg_temp.wj(1,'o2',true);select pg_temp.wj(1,'o2',false);
select pg_temp.ok(pg_temp.has(pg_temp.lk(13,'o2','a1',5),'OPNAME_PETUGAS_WAJIB')=false and pg_temp.lk(13,'o2','a2',5)='OK' and pg_temp.bkd(13,'o2','a2')='OK','S9 sakelar dinyalakan lalu dimatikan: kembali persis seperti dulu');
select pg_temp.ok(pg_temp.cl(format($q$insert into public.opname_counts(order_id,item_id,qty_fisik,qty_sistem) values(%L,%L,2,0) on conflict(order_id,item_id) do nothing$q$,pg_temp.oid('w3'),pg_temp.iid('a2')),null)='OK','S9 (kontrol)');

-- ═════════ S10 jejak (opname_count_log) ═════════
select pg_temp.ordx('l1',3,array['a1','a2']);
select pg_temp.ok(pg_temp.lk(4,'l1','a1',5)='OK' and pg_temp.lg('l1','a1')='kunci' and pg_temp.lgwho('l1','a1')=pg_temp.u(4),'S10 kunci: satu baris jejak aksi kunci oleh pelaku sebenarnya (auth.uid)');
select pg_temp.ok(pg_temp.qt(format($q$select qty_fisik::text||'|'||qty_sistem::text||'|'||oleh_nama||'|'||(at is not null)::text||'|'||db_user from public.opname_count_log where order_id=%L and item_id=%L$q$,pg_temp.oid('l1'),pg_temp.iid('a1')))='5|10|PT staf empat|true|postgres','S10 jejak mencatat jumlah fisik, foto stok sistem dari server (bukan 999999 kiriman klien), nama, jam');
select pg_temp.ok(pg_temp.lk(13,'l1','a2',4,4)='OK' and pg_temp.lgwho('l1','a2')=pg_temp.u(13) and pg_temp.qt(format('select locked_by::text from public.opname_counts where order_id=%L and item_id=%L',pg_temp.oid('l1'),pg_temp.iid('a2')))=pg_temp.u(4),'S10 locked_by dipalsukan klien (akun 4) tetapi jejak mencatat pelaku sebenarnya (akun 13)');
select pg_temp.ok(pg_temp.lk(11,'l1','a1',9)='OK' and pg_temp.lg('l1','a1')='kunci' and pg_temp.qt(format('select qty_fisik::text from public.opname_counts where order_id=%L and item_id=%L',pg_temp.oid('l1'),pg_temp.iid('a1')))='5','S10 kunci ulang pada baris yang sudah terkunci (ON CONFLICT DO NOTHING): tidak ada baris jejak dan hitungan tetap');
select pg_temp.ok(pg_temp.upd(4,'l1','a1',6)='OK' and pg_temp.lg('l1','a1')='kunci,ubah' and pg_temp.lgwho('l1','a1','ubah')=pg_temp.u(4),'S10 ubah qty_fisik: baris jejak ubah oleh pelaku');
select pg_temp.ok(pg_temp.upd(4,'l1','a1',6)='OK' and pg_temp.lg('l1','a1')='kunci,ubah','S10 UPDATE tanpa perubahan nilai: tidak menambah jejak');
select pg_temp.ok(pg_temp.bkd(3,'l1','a1')='OK' and pg_temp.lg('l1','a1')='kunci,ubah,buka' and pg_temp.lgwho('l1','a1','buka')=pg_temp.u(3),'S10 Buka langsung (aplikasi lama, DELETE): jejak buka oleh pelaku, alasan kosong');
select pg_temp.ok(pg_temp.qt(format($q$select coalesce(alasan,'(kosong)')||'|'||qty_fisik::text from public.opname_count_log where order_id=%L and item_id=%L and aksi='buka'$q$,pg_temp.oid('l1'),pg_temp.iid('a1')))='(kosong)|6','S10 Buka langsung: alasan kosong, jumlah yang dibuang (6) tersimpan');
select pg_temp.ok(pg_temp.lk(4,'l1','a1',7)='OK' and pg_temp.bkr(3,'l1','a1','hitung ulang rak 3')='OK' and pg_temp.lg('l1','a1')='kunci,ubah,buka,kunci,buka' and pg_temp.qt(format($q$select alasan from public.opname_count_log where order_id=%L and item_id=%L order by id desc limit 1$q$,pg_temp.oid('l1'),pg_temp.iid('a1')))='hitung ulang rak 3','S10 Buka lewat RPC dengan alasan: alasan tercatat pada baris buka terakhir');
select pg_temp.ok(pg_temp.lk(4,'l1','a1',7)='OK' and pg_temp.bkd(3,'l1','a1')='OK' and pg_temp.qt(format($q$select coalesce(alasan,'(kosong)') from public.opname_count_log where order_id=%L and item_id=%L order by id desc limit 1$q$,pg_temp.oid('l1'),pg_temp.iid('a1')))='(kosong)','S10 alasan tidak bocor ke Buka berikutnya (GUC dikosongkan): Buka langsung sesudah RPC tidak mewarisi alasan');
select pg_temp.ok(pg_temp.bkr(3,'l1','a2','alasan sah')='OK' and pg_temp.gv('last')='true' and pg_temp.bkr(3,'l1','a2','alasan lagi')='OK' and pg_temp.gv('last')='false' and pg_temp.lg('l1','a2')='kunci,buka','S10 Buka lewat RPC pada baris yang sudah tidak ada: mengembalikan false dan tidak menambah jejak');
select pg_temp.ok(pg_temp.has(pg_temp.su(format($q$update public.opname_count_log set alasan='x' where order_id=%L$q$,pg_temp.oid('l1'))),'tidak boleh diubah') and pg_temp.has(pg_temp.su(format($q$delete from public.opname_count_log where order_id=%L$q$,pg_temp.oid('l1'))),'tidak boleh diubah') and pg_temp.has(pg_temp.su('truncate public.opname_count_log'),'tidak boleh diubah'),'S10 jejak hanya-tambah: update, delete, truncate ditolak (juga superuser)');
-- SO induk dihapus (cascade): baris hitungan yang ikut terhapus BUKAN Buka (tidak dicatat) dan penegak tidak memeriksanya, walau sakelar ON dan pelakunya bukan petugas
select pg_temp.ordx('l3',3,null);select pg_temp.tg(1,'l3',4);select pg_temp.wj(1,'l3',true);
select pg_temp.lk(4,'l3','g1',2);select pg_temp.lk(1,'l3','g2',3);
select pg_temp.ok(pg_temp.lgn('l3')=2,'S10 fixture cascade: 2 baris jejak kunci pada SO l3 (sakelar ON)');
select pg_temp.su('alter table public.opname_orders disable trigger user');
select pg_temp.eq(pg_temp.cl(format($q$delete from public.opname_orders where id=%L$q$,pg_temp.oid('l3')),13,'postgres'),'OK','S10 SO induk dihapus (cascade) oleh akun yang bukan petugas saat sakelar ON: berhasil, penegak tidak memeriksa penghapusan ikutan');
select pg_temp.su('alter table public.opname_orders enable trigger user');
select pg_temp.ok(pg_temp.qn(format('select count(*) from public.opname_orders where id=%L',pg_temp.oid('l3')))=0 and pg_temp.qn(format('select count(*) from public.opname_counts where order_id=%L',pg_temp.oid('l3')))=0,'S10 SO induk dan baris hitungannya benar-benar terhapus');
select pg_temp.ok(pg_temp.qn(format($q$select count(*) from public.opname_count_log where order_id=%L and aksi='buka'$q$,pg_temp.oid('l3')))=0 and pg_temp.qn(format($q$select count(*) from public.opname_count_log where order_id=%L and aksi='kunci'$q$,pg_temp.oid('l3')))=2,'S10 hitungan yang ikut terhapus bersama SO induknya TIDAK dicatat sebagai Buka; jejak kunci tetap ada (2)');
-- Buka lewat RPC memakai hak PEMANGGIL (INVOKER): bila hak hapus tabel dicabut, RPC ikut ditolak (DEFINER akan lolos)
select pg_temp.ordx('l4',3,array['a1']);select pg_temp.lk(4,'l4','a1',2);
create function pg_temp.bk_tanpa_hak(label text,code text) returns text language plpgsql as $$
declare m text;begin
 begin
  execute 'revoke delete on public.opname_counts from authenticated';
  m:=pg_temp.bkr(3,label,code,'alasan uji hak');
  raise exception 'PULIHKAN';
 exception when others then if sqlerrm<>'PULIHKAN' then m:=sqlerrm;end if;end;
 return m;end$$;
select pg_temp.ok(pg_temp.has(pg_temp.bk_tanpa_hak('l4','a1'),'permission denied') and pg_temp.qn(format('select count(*) from public.opname_counts where order_id=%L',pg_temp.oid('l4')))=1,'S10 opname_buka_kunci adalah INVOKER: tanpa hak hapus tabel pemanggil ditolak (permission denied) dan barisnya tetap terkunci');
select pg_temp.ok(pg_temp.bkr(3,'l4','a1','alasan uji hak')='OK','S10 dengan hak normal Buka lewat RPC berhasil (hak dipulihkan)');
-- klien tidak bisa membaca/menulis jejak langsung
select pg_temp.ok(pg_temp.has(pg_temp.cl('select count(*) from public.opname_count_log',1),'permission denied') and pg_temp.has(pg_temp.cl('select count(*) from public.opname_petugas',1),'permission denied') and pg_temp.has(pg_temp.cl('select count(*) from public.opname_petugas_aturan',1),'permission denied'),'S10 klien (Owner sekalipun) tidak bisa membaca ketiga tabel baru langsung (permission denied)');
select pg_temp.ok(pg_temp.has(pg_temp.cl(format($q$insert into public.opname_count_log(order_id,item_id,aksi) values(%L,%L,'kunci')$q$,pg_temp.oid('l1'),pg_temp.iid('a1')),1),'permission denied') and pg_temp.has(pg_temp.cl(format($q$insert into public.opname_petugas(order_id,user_id,nama,peran_akun) values(%L,%L,'x','STAFF')$q$,pg_temp.oid('l1'),pg_temp.u(4)),1),'permission denied') and pg_temp.has(pg_temp.cl(format($q$insert into public.opname_petugas_aturan(order_id,wajib) values(%L,true)$q$,pg_temp.oid('l1')),1),'permission denied'),'S10 klien tidak bisa menulis ketiga tabel baru (permission denied)');
select pg_temp.ok(pg_temp.has(pg_temp.cl('select count(*) from public.opname_count_log',1,'anon'),'permission denied') and pg_temp.has(pg_temp.cl('select count(*) from public.opname_petugas',null,'anon'),'permission denied'),'S10 anon tidak bisa membaca tabel baru');
select pg_temp.ok(pg_temp.has(pg_temp.cl('select count(*) from public.opname_count_log',1,'service_role'),'permission denied') and pg_temp.has(pg_temp.cl(format($q$insert into public.opname_petugas(order_id,user_id,nama,peran_akun) values(%L,%L,'x','STAFF')$q$,pg_temp.oid('l1'),pg_temp.u(4)),1,'service_role'),'permission denied'),'S10 service_role tidak punya hak pada tabel baru');
select pg_temp.ok(pg_temp.has(pg_temp.cl(format($q$select public.opname_petugas_gerbang(%L,'baca')::text$q$,pg_temp.oid('l1')),1),'permission denied') and pg_temp.has(pg_temp.cl(format($q$select public.opname_petugas_celah(%L)::text$q$,pg_temp.oid('l1')),1),'permission denied'),'S10 fungsi internal gerbang/celah tidak bisa dipanggil klien');
select pg_temp.ok(pg_temp.has(pg_temp.cl('select public.opname_counts_log()',1),'permission denied') and pg_temp.has(pg_temp.cl('select public.opname_counts_petugas_wajib()',1),'permission denied'),'S10 fungsi trigger tidak bisa dipanggil klien');

-- ═════════ S11 fungsi baca ═════════
select pg_temp.ordx('r1',3);
select pg_temp.tg(1,'r1',4);select pg_temp.tg(1,'r1',11,1);select pg_temp.tg(2,'r1',13);
update public.opname_orders set penanggung_jawab='PJ' where id=pg_temp.oid('r1');
select pg_temp.mkc('r1a',1);select pg_temp.mkc('r1b',0);
insert into ords select 'r1x',pg_temp.oid('r1') on conflict do nothing;
select pg_temp.ok(pg_temp.lk(4,'r1','g1',3)='OK' and pg_temp.lk(4,'r1','g2',3)='OK' and pg_temp.lk(11,'r1','g3',3,4)='OK','S11 fixture: akun 4 mengunci g1,g2; akun 11 mengunci g3 (locked_by dipalsukan jadi akun 4)');
create function pg_temp.baca(uid int,label text,expr text) returns text language plpgsql as $$
declare r text;begin
 perform pg_temp.as_(pg_temp.u(uid));
 begin set local role authenticated;execute format('select (public.opname_petugas_baca(%L)) %s',pg_temp.oid(label),expr) into r;reset role;return coalesce(r,'(null)');
 exception when others then reset role;return 'ERR '||sqlerrm;end;end$$;
select pg_temp.eq(pg_temp.baca(1,'r1','->>''wajib''')||'/'||pg_temp.baca(1,'r1','->''petugas''->0->>''nama'''),'false/PT staf empat','S11 baca: wajib=false (tanpa baris sakelar), petugas pertama = staf empat');
create function pg_temp.bacaall(uid int,label text) returns text language plpgsql as $$
declare r text;begin
 perform pg_temp.as_(pg_temp.u(uid));
 begin set local role authenticated;
  execute format($q$select string_agg(x->>'nama'||'/'||coalesce(x->>'kategori','semua')||'/'||(x->>'baris_terkunci')||'/'||coalesce(x->>'ditugaskan_oleh_nama','-')||'/'||(x->>'status'),',' order by x->>'nama',x->>'kategori') from jsonb_array_elements(public.opname_petugas_baca(%L)->'petugas') x$q$,pg_temp.oid(label)) into r;
  reset role;return coalesce(r,'(kosong)');
 exception when others then reset role;return 'ERR '||sqlerrm;end;end$$;
select pg_temp.ok(pg_temp.bacaall(3,'r1')='PT staf dua belas/semua/0/PT admin A/aktif,PT staf empat/semua/2/PT owner/aktif,PT staf sebelas/PT kategori satu/1/PT owner/aktif','S11 baca: per petugas nama/kategori/baris terkunci (pelaku dari jejak, bukan locked_by palsu: akun 4 = 2 baris, akun 11 = 1)/yang menugaskan/status');
select pg_temp.ok(pg_temp.baca(1,'r1','->>''boleh_atur''')='true' and pg_temp.baca(3,'r1','->>''boleh_atur''')='true' and pg_temp.baca(4,'r1','->>''boleh_atur''')='false' and pg_temp.baca(5,'r1','->>''boleh_atur''')='false','S11 baca: boleh_atur benar untuk Owner dan pembuat, salah untuk staf lain dan dokter');
select pg_temp.ok(pg_temp.has(pg_temp.baca(8,'r1','->>''wajib'''),'OPNAME_PETUGAS_AKSES') and pg_temp.has(pg_temp.baca(7,'r1','->>''wajib'''),'ADMIN_ONLINE_FUNCTION_DENIED') and pg_temp.has(pg_temp.baca(9,'r1','->>''wajib'''),'OPNAME_PETUGAS_AKSES'),'S11 baca: cabang B, Admin Online, nonaktif ditolak');
select pg_temp.ok(pg_temp.baca(5,'r1','->>''wajib''')='false' and pg_temp.baca(6,'r1','->>''wajib''')='false','S11 baca: dokter dan finance cabang A boleh membaca');
-- ringkas
create function pg_temp.ring(uid int,orders text) returns text language plpgsql as $$
declare r text;begin
 perform pg_temp.as_(pg_temp.u(uid));
 begin set local role authenticated;
  execute format($q$select string_agg(replace(array_to_string(nama,'+'),'PT ',''),';' order by array_to_string(nama,'+')) from public.opname_petugas_ringkas(array[%s]::uuid[])$q$,orders) into r;
  reset role;return coalesce(r,'(kosong)');
 exception when others then reset role;return 'ERR '||sqlerrm;end;end$$;
select pg_temp.ok(pg_temp.ring(3,format('%L,%L',pg_temp.oid('r1'),pg_temp.oid('c1')))='staf dua belas+staf empat+staf sebelas;staf empat+staf sebelas','S11 ringkas: nama petugas AKTIF per SO, urut abjad, tanpa duplikat (c1: akun 4 dan 11; yang dicabut tidak ikut)');
select pg_temp.ok(pg_temp.ring(3,format('%L',pg_temp.oid('o1')))='(kosong)','S11 ringkas: SO tanpa petugas tidak muncul');
select pg_temp.ok(pg_temp.ring(8,format('%L',pg_temp.oid('r1')))='(kosong)','S11 ringkas: staf cabang B tidak melihat petugas SO cabang A (kosong, bukan galat)');
select pg_temp.ok(pg_temp.has(pg_temp.ring(7,format('%L',pg_temp.oid('r1'))),'ADMIN_ONLINE_FUNCTION_DENIED') and pg_temp.has(pg_temp.ring(9,format('%L',pg_temp.oid('r1'))),'OPNAME_PETUGAS_AKSES'),'S11 ringkas: Admin Online dan nonaktif ditolak');
select pg_temp.ok(pg_temp.has(pg_temp.cl(format($q$select count(*)::text from public.opname_petugas_ringkas((select array_agg(gen_random_uuid()) from generate_series(1,501)))$q$),3),'OPNAME_PETUGAS_INPUT'),'S11 ringkas: lebih dari 500 SO sekaligus ditolak');
select pg_temp.ordx('r3',3);select pg_temp.tg(1,'r3',4);select pg_temp.tg(1,'r3',11);select pg_temp.cb(1,'r3',11,null,'diganti');
select pg_temp.eq(pg_temp.ring(3,format('%L',pg_temp.oid('r3'))),'staf empat','S11 ringkas: petugas yang dicabut (orang lain) tidak ikut; hanya yang aktif');
-- dikunci_oleh
create function pg_temp.dko(uid int,label text) returns text language plpgsql as $$
declare r text;begin
 perform pg_temp.as_(pg_temp.u(uid));
 begin set local role authenticated;
  execute format($q$select string_agg(i.code||'='||replace(d.nama,'PT ',''),',' order by i.code) from public.opname_dikunci_oleh(%L) d join public.items i on i.id=d.item_id$q$,pg_temp.oid(label)) into r;
  reset role;return coalesce(r,'(kosong)');
 exception when others then reset role;return 'ERR '||sqlerrm;end;end$$;
select pg_temp.ok(pg_temp.dko(3,'r1')='PT-g1=staf empat,PT-g2=staf empat,PT-g3=staf sebelas','S11 dikunci_oleh: pelaku dari jejak server (g3: akun 11 walau locked_by palsu akun 4)');
-- baris lama tanpa jejak: jatuh ke locked_by
select pg_temp.ordx('r2',3,array['a1']);
do $$begin execute 'alter table public.opname_counts disable trigger opname_counts_z_log';exception when others then null;end$$;
insert into public.opname_counts(order_id,item_id,qty_fisik,qty_sistem,locked_by) values(pg_temp.oid('r2'),pg_temp.iid('a1'),2,10,pg_temp.u(13)::uuid);
do $$begin execute 'alter table public.opname_counts enable trigger opname_counts_z_log';exception when others then null;end$$;
select pg_temp.ok(pg_temp.dko(3,'r2')='PT-a1=staf dua belas','S11 dikunci_oleh: baris lama tanpa jejak memakai locked_by (data sebelum fitur ini)');
select pg_temp.ok(pg_temp.has(pg_temp.dko(8,'r1'),'OPNAME_PETUGAS_AKSES') and pg_temp.has(pg_temp.dko(7,'r1'),'ADMIN_ONLINE_FUNCTION_DENIED'),'S11 dikunci_oleh: cabang B dan Admin Online ditolak');
-- jejak_kunci
create function pg_temp.jj(uid int,label text) returns text language plpgsql as $$
declare r text;begin
 perform pg_temp.as_(pg_temp.u(uid));
 begin set local role authenticated;
  execute format($q$select string_agg(kode||':'||aksi||':'||replace(coalesce(oleh_nama,'-'),'PT ',''),',' order by id) from public.opname_jejak_kunci(%L)$q$,pg_temp.oid(label)) into r;
  reset role;return coalesce(r,'(kosong)');
 exception when others then reset role;return 'ERR '||sqlerrm;end;end$$;
select pg_temp.ok(pg_temp.jj(1,'r1')='PT-g1:kunci:staf empat,PT-g2:kunci:staf empat,PT-g3:kunci:staf sebelas','S11 jejak_kunci (Owner): kode barang, aksi, pelaku, urut kronologis');
select pg_temp.ok(pg_temp.jj(2,'r1')=pg_temp.jj(1,'r1') and pg_temp.jj(10,'r1')=pg_temp.jj(1,'r1') and pg_temp.jj(6,'r1')=pg_temp.jj(1,'r1') and pg_temp.jj(3,'r1')=pg_temp.jj(1,'r1'),'S11 jejak_kunci: Admin, Admin Umum, Finance, pembuat SO boleh membaca');
select pg_temp.ok(pg_temp.has(pg_temp.jj(4,'r1'),'OPNAME_PETUGAS_BUKAN_PENGATUR') and pg_temp.has(pg_temp.jj(5,'r1'),'OPNAME_PETUGAS_BUKAN_PENGATUR'),'S11 jejak_kunci: staf lain dan dokter ditolak');
select pg_temp.ok(pg_temp.has(pg_temp.jj(8,'r1'),'OPNAME_PETUGAS_AKSES') and pg_temp.has(pg_temp.jj(7,'r1'),'ADMIN_ONLINE_FUNCTION_DENIED') and pg_temp.has(pg_temp.jj(9,'r1'),'OPNAME_PETUGAS_AKSES'),'S11 jejak_kunci: cabang B, Admin Online, nonaktif ditolak');
-- calon untuk gudang yang tidak ada / nonaktif
select pg_temp.ok(pg_temp.has(pg_temp.cl(format('select count(*)::text from public.opname_calon_petugas(%L)',gen_random_uuid()),1),'OPNAME_PETUGAS_AKSES'),'S11 calon: gudang yang tidak ada ditolak');

-- ═════════ S12 matriks peran x fungsi (SO global o3 buatan akun 3; petugas awal akun 4 "semua") ═════════
select pg_temp.ordx('m1',3);select pg_temp.tg(1,'m1',4);
create temp table mx(pers text,uid int,rl text);
insert into mx values('owner',1,'authenticated'),('admin',2,'authenticated'),('admin_umum',10,'authenticated'),('staf_pembuat',3,'authenticated'),('staf_lain',4,'authenticated'),('dokter',5,'authenticated'),('finance',6,'authenticated'),
 ('admin_online',7,'authenticated'),('staf_cabang_b',8,'authenticated'),('nonaktif',9,'authenticated'),('anon',null,'anon');
create function pg_temp.mrun(fn text,uid int,rl text) returns text language plpgsql as $$
declare s text;begin
 s:=case fn
  when 'tugaskan' then format('select public.opname_tugaskan(%L,%L,null)::text',pg_temp.oid('m1'),pg_temp.u(11))
  when 'cabut' then format('select public.opname_cabut_tugas(%L,null)::text',pg_temp.pid('m1',4))
  when 'wajib' then format('select public.opname_petugas_wajib(%L,true)::text',pg_temp.oid('m1'))
  when 'calon' then format('select count(*)::text from public.opname_calon_petugas(%L)',pg_temp.wa())
  when 'baca' then format('select public.opname_petugas_baca(%L)::text',pg_temp.oid('m1'))
  when 'ringkas' then format('select count(*)::text from public.opname_petugas_ringkas(array[%L]::uuid[])',pg_temp.oid('m1'))
  when 'dikunci' then format('select count(*)::text from public.opname_dikunci_oleh(%L)',pg_temp.oid('m1'))
  when 'jejak' then format('select count(*)::text from public.opname_jejak_kunci(%L)',pg_temp.oid('m1')) end;
 return pg_temp.clr(s,uid,rl);end$$;
create temp table expect(fn text,pers text,ok boolean);
insert into expect select f,p,o from (values
 ('tugaskan','owner',true),('tugaskan','admin',true),('tugaskan','admin_umum',true),('tugaskan','staf_pembuat',true),('tugaskan','staf_lain',false),('tugaskan','dokter',false),('tugaskan','finance',false),('tugaskan','admin_online',false),('tugaskan','staf_cabang_b',false),('tugaskan','nonaktif',false),('tugaskan','anon',false),
 ('cabut','owner',true),('cabut','admin',true),('cabut','admin_umum',true),('cabut','staf_pembuat',false),('cabut','staf_lain',false),('cabut','dokter',false),('cabut','finance',false),('cabut','admin_online',false),('cabut','staf_cabang_b',false),('cabut','nonaktif',false),('cabut','anon',false),
 ('wajib','owner',true),('wajib','admin',true),('wajib','admin_umum',true),('wajib','staf_pembuat',false),('wajib','staf_lain',false),('wajib','dokter',false),('wajib','finance',false),('wajib','admin_online',false),('wajib','staf_cabang_b',false),('wajib','nonaktif',false),('wajib','anon',false),
 ('calon','owner',true),('calon','admin',true),('calon','admin_umum',true),('calon','staf_pembuat',true),('calon','staf_lain',true),('calon','dokter',true),('calon','finance',true),('calon','admin_online',false),('calon','staf_cabang_b',false),('calon','nonaktif',false),('calon','anon',false),
 ('baca','owner',true),('baca','admin',true),('baca','admin_umum',true),('baca','staf_pembuat',true),('baca','staf_lain',true),('baca','dokter',true),('baca','finance',true),('baca','admin_online',false),('baca','staf_cabang_b',false),('baca','nonaktif',false),('baca','anon',false),
 ('ringkas','owner',true),('ringkas','admin',true),('ringkas','admin_umum',true),('ringkas','staf_pembuat',true),('ringkas','staf_lain',true),('ringkas','dokter',true),('ringkas','finance',true),('ringkas','admin_online',false),('ringkas','staf_cabang_b',true),('ringkas','nonaktif',false),('ringkas','anon',false),
 ('dikunci','owner',true),('dikunci','admin',true),('dikunci','admin_umum',true),('dikunci','staf_pembuat',true),('dikunci','staf_lain',true),('dikunci','dokter',true),('dikunci','finance',true),('dikunci','admin_online',false),('dikunci','staf_cabang_b',false),('dikunci','nonaktif',false),('dikunci','anon',false),
 ('jejak','owner',true),('jejak','admin',true),('jejak','admin_umum',true),('jejak','staf_pembuat',true),('jejak','staf_lain',false),('jejak','dokter',false),('jejak','finance',true),('jejak','admin_online',false),('jejak','staf_cabang_b',false),('jejak','nonaktif',false),('jejak','anon',false)) v(f,p,o);
-- satu pernyataan pernyataan ok() per fungsi: seluruh baris persona harus cocok
select pg_temp.ok(coalesce((select bool_and((pg_temp.mrun(e.fn,m.uid,m.rl)='OK')=e.ok) from expect e join mx m on m.pers=e.pers where e.fn='tugaskan'),false),'S12 matriks opname_tugaskan: 11 persona (owner/admin/admin_umum/pembuat boleh; staf lain, dokter, finance, admin_online, cabang B, nonaktif, anon ditolak)');
select pg_temp.ok(coalesce((select bool_and((pg_temp.mrun(e.fn,m.uid,m.rl)='OK')=e.ok) from expect e join mx m on m.pers=e.pers where e.fn='cabut'),false),'S12 matriks opname_cabut_tugas: 11 persona sesuai gerbang (pembuat SO kasir ditolak untuk petugas pilihan Owner)');
select pg_temp.ok(coalesce((select bool_and((pg_temp.mrun(e.fn,m.uid,m.rl)='OK')=e.ok) from expect e join mx m on m.pers=e.pers where e.fn='wajib'),false),'S12 matriks opname_petugas_wajib: 11 persona sesuai gerbang (hanya Owner/Admin/Admin Umum; pembuat SO kasir ditolak)');
select pg_temp.ok(coalesce((select bool_and((pg_temp.mrun(e.fn,m.uid,m.rl)='OK')=e.ok) from expect e join mx m on m.pers=e.pers where e.fn='calon'),false),'S12 matriks opname_calon_petugas: akses cabang saja');
select pg_temp.ok(coalesce((select bool_and((pg_temp.mrun(e.fn,m.uid,m.rl)='OK')=e.ok) from expect e join mx m on m.pers=e.pers where e.fn='baca'),false),'S12 matriks opname_petugas_baca: akses cabang saja');
select pg_temp.ok(coalesce((select bool_and((pg_temp.mrun(e.fn,m.uid,m.rl)='OK')=e.ok) from expect e join mx m on m.pers=e.pers where e.fn='ringkas'),false),'S12 matriks opname_petugas_ringkas: semua akun aktif non-Admin-Online (cabang diperiksa per SO)');
select pg_temp.ok(coalesce((select bool_and((pg_temp.mrun(e.fn,m.uid,m.rl)='OK')=e.ok) from expect e join mx m on m.pers=e.pers where e.fn='dikunci'),false),'S12 matriks opname_dikunci_oleh: akses cabang saja');
select pg_temp.ok(coalesce((select bool_and((pg_temp.mrun(e.fn,m.uid,m.rl)='OK')=e.ok) from expect e join mx m on m.pers=e.pers where e.fn='jejak'),false),'S12 matriks opname_jejak_kunci: Owner/Admin/Admin Umum/Finance/pembuat saja');
-- rincian: setiap sel matriks yang gagal tercantum sebagai kasus tersendiri agar RED terbaca
select pg_temp.ok(coalesce((select count(*) from expect e join mx m on m.pers=e.pers where (pg_temp.mrun(e.fn,m.uid,m.rl)='OK')<>e.ok),-1)=0,'S12 jumlah sel matriks yang menyimpang dari harapan = 0 dari '||(select count(*) from expect));
select pg_temp.ok(pg_temp.has(pg_temp.mrun('tugaskan',7,'authenticated'),'ADMIN_ONLINE_FUNCTION_DENIED') and pg_temp.has(pg_temp.mrun('cabut',7,'authenticated'),'ADMIN_ONLINE_FUNCTION_DENIED') and pg_temp.has(pg_temp.mrun('wajib',7,'authenticated'),'ADMIN_ONLINE_FUNCTION_DENIED') and pg_temp.has(pg_temp.mrun('jejak',7,'authenticated'),'ADMIN_ONLINE_FUNCTION_DENIED'),'S12 Admin Online ditolak oleh penjaga Admin Online pada setiap RPC (pesan ADMIN_ONLINE_FUNCTION_DENIED)');
select pg_temp.ok(pg_temp.has(pg_temp.mrun('tugaskan',null,'anon'),'permission denied') and pg_temp.has(pg_temp.mrun('baca',null,'anon'),'permission denied'),'S12 anon ditolak di tingkat hak fungsi');
-- Admin Online juga tidak bisa Buka/kunci lewat tabel (pagar tulis)
select pg_temp.ordx('ao1',3,array['a1']);
select pg_temp.ok(pg_temp.has(pg_temp.bkr(7,'ao1','a1','uji admin online'),'ADMIN_ONLINE_WRITE_DENIED') and pg_temp.has(pg_temp.lk(7,'ao1','a1',3),'ADMIN_ONLINE_WRITE_DENIED'),'S12 Admin Online: Buka lewat RPC dan kunci langsung ditolak pagar tulis Admin Online');
select pg_temp.ok(pg_temp.has(pg_temp.cl(format($q$select public.opname_buka_kunci(%L,%L,'x')::text$q$,pg_temp.oid('ao1'),pg_temp.iid('a1')),null,'anon'),'permission denied'),'S12 anon tidak bisa memanggil opname_buka_kunci');

-- ═════════ S13 posting SO global tetap berjalan; jalur posting dan penegak ═════════
select pg_temp.ordx('pg1',3);
select pg_temp.lk(4,'pg1','g1',7);select pg_temp.lk(4,'pg1','g2',12);
select pg_temp.ordx('pg2',3);
select pg_temp.lk(4,'pg2','g3',8);select pg_temp.lk(4,'pg2','g4',11);
select pg_temp.tg(1,'pg2',4);select pg_temp.wj(1,'pg2',true);
create temp table snap(k text primary key,v text);grant all on snap to public;
-- SO global pg2 (sakelar ON, petugas "semua" = akun 4): poster akun 11 (bukan petugas, punya akses posting) dengan semua baris sudah terkunci
create function pg_temp.sf(label text) returns text language plpgsql as $$begin return pg_temp.qt(format($q$select (select status::text from public.opname_orders where id=%L)||'|'||(select count(*) from public.opname_results where order_id=%L)$q$,pg_temp.oid(label),pg_temp.oid(label)));end$$;
select pg_temp.ok(pg_temp.post(11,'pg2')='OK','S13 SO global ON: poster BUKAN petugas memanggil post_opname_atomic dengan semua baris sudah terkunci: berhasil');
select pg_temp.ok(pg_temp.sf('pg2')='Selesai|1','S13 SO global ON: poster BUKAN petugas, semua baris sudah terkunci -> posting berhasil (INSERT ... ON CONFLICT DO NOTHING pada baris yang ada tidak diperiksa): status Selesai, 1 hasil');
select pg_temp.ok(pg_temp.sq('g3')=8 and pg_temp.sq('g4')=11,'S13 stok mengikuti hitungan: g3 10->8, g4 10->11 (satu selisih kurang, satu lebih)');
-- hitungan baru diketik saat Simpan (belum dikunci): poster non-petugas ditolak, poster petugas/Owner boleh
select pg_temp.mkc('h1',0);select pg_temp.mkc('h2',0);select pg_temp.mkc('h3',0);
select pg_temp.ordx('pg3',3);select pg_temp.tg(1,'pg3',4);select pg_temp.wj(1,'pg3',true);
insert into snap values('pg3',pg_temp.sn());
select pg_temp.ok(pg_temp.has(pg_temp.post(11,'pg3',jsonb_build_object('h1',6)),'OPNAME_PETUGAS_WAJIB'),'S13 SO global ON: poster BUKAN petugas mengirim hitungan baru saat Simpan: ditolak OPNAME_PETUGAS_WAJIB');
select pg_temp.ok(pg_temp.sn()=(select v from snap where k='pg3') and pg_temp.sf('pg3')='Terbuka|0','S13 penolakan saat posting: transaksi gagal utuh (stok, lapisan, mutasi, jurnal, hasil, status identik; tidak ada jejak buangan)');
select pg_temp.ok(pg_temp.lgn('pg3')=0,'S13 penolakan saat posting tidak meninggalkan jejak kunci');
select pg_temp.ok(pg_temp.post(4,'pg3',jsonb_build_object('h1',6))='OK' and pg_temp.sf('pg3')='Selesai|1' and pg_temp.sq('h1')=6,'S13 SO global ON: poster petugas mengirim hitungan baru saat Simpan: berhasil (stok 10->6)');
select pg_temp.ok(pg_temp.lg('pg3','h1')='kunci' and pg_temp.lgwho('pg3','h1')=pg_temp.u(4),'S13 baris yang dikunci oleh jalur posting tercatat di jejak atas nama poster (akun 4)');
select pg_temp.ordx('pg4',3);select pg_temp.tg(1,'pg4',4);select pg_temp.wj(1,'pg4',true);
select pg_temp.ok(pg_temp.post(1,'pg4',jsonb_build_object('h2',9))='OK' and pg_temp.sf('pg4')='Selesai|1' and pg_temp.sq('h2')=9 and pg_temp.lgwho('pg4','h2')=pg_temp.u(1),'S13 SO global ON: Owner (bukan petugas) menyimpan hitungan baru: berhasil, jejak atas nama Owner');
-- sakelar OFF/tanpa baris: posting sama seperti dulu
select pg_temp.ordx('pg5',3);
select pg_temp.ok(pg_temp.post(11,'pg5',jsonb_build_object('h3',7))='OK' and pg_temp.sf('pg5')='Selesai|1' and pg_temp.sq('h3')=7,'S13 SO tanpa petugas/sakelar: posting oleh staf dengan hitungan baru berhasil seperti dulu');
-- SO setelah selesai: petugas/sakelar tidak berubah, hitungan terkunci (pagar lama)
select pg_temp.ok(pg_temp.has(pg_temp.lk(1,'pg4','g1',1),'Opname tidak terbuka') and pg_temp.has(pg_temp.tg(1,'pg4',11),'OPNAME_PETUGAS_TERTUTUP'),'S13 sesudah Selesai: hitungan dan petugas terkunci (pagar lama tetap, pagar petugas tertutup)');
-- post_opname_atomic idempoten (kembalian sama) walau ada penegak
select pg_temp.ok(pg_temp.post(11,'pg2')='OK' and pg_temp.gv('last') is not null and pg_temp.post(4,'pg2')='OK' and pg_temp.gv('last')=(select no_hasil from public.opname_results where order_id=pg_temp.oid('pg2')) and pg_temp.sf('pg2')='Selesai|1','S13 coba ulang posting SO yang sudah selesai: hasil idempoten yang sama, tidak ada posting ganda');

-- ═════════ S15 (review 1, F1) created_by dijaga server untuk peran klien ═════════
-- Serangan reviewer: opo_all=true membuat created_by dapat ditulis siapa pun; aturan "pembuat SO boleh menugaskan/mencabut" bisa diambil alih dengan satu UPDATE.
create function pg_temp.cbq(label text) returns text language plpgsql as $$begin
 return pg_temp.qt(format('select coalesce(created_by::text,%L) from public.opname_orders where id=%L','NULL',pg_temp.oid(label)));end$$;
-- INSERT SO sebagai peran klien; claim = created_by yang DIKIRIM klien (null = kirim null); omit = kolom tidak dikirim. Hasil 'OK' atau galat.
create function pg_temp.mkso(label text,uid int,claim text,omit boolean default false) returns text language plpgsql as $$
declare v_id uuid:=gen_random_uuid();m text;begin
 m:=pg_temp.cl(case when omit then format('insert into public.opname_orders(id,no_opname,warehouse_id,penanggung_jawab) values(%L,%L,%L,%L)',v_id,'OPO.PT.'||label,pg_temp.wa(),'x')
   else format('insert into public.opname_orders(id,no_opname,warehouse_id,penanggung_jawab,created_by) values(%L,%L,%L,%L,%s)',v_id,'OPO.PT.'||label,pg_temp.wa(),'x',case when claim is null then 'null' else quote_literal(claim) end) end,uid);
 if m='OK' then insert into ords values(label,v_id); end if;
 return m;end$$;
-- sebagai anon (tidak ada kebijakan/hak anon di rantai: dipasang sementara di sub-transaksi lalu dibatalkan); probe dibaca sebelum dibatalkan
create function pg_temp.anon_do(stmt text,uid int default null,probe text default null) returns text language plpgsql as $$
declare m text;r text:='-';begin
 begin
  execute 'grant insert,select,update,delete on public.opname_counts to anon';
  execute 'create policy zz_anon_uji_c on public.opname_counts for all to anon using(true) with check(true)';
  execute 'grant insert,select,update,delete on public.opname_orders to anon';
  execute 'create policy zz_anon_uji_o on public.opname_orders for all to anon using(true) with check(true)';
  m:=pg_temp.cl(stmt,uid,'anon');
  if probe is not null then r:=pg_temp.qt(probe);end if;
  raise exception 'PULIHKAN';
 exception when others then if sqlerrm<>'PULIHKAN' then m:=sqlerrm;end if;end;
 return m||'|'||r;end$$;

select pg_temp.ordx('f1',3);select pg_temp.tg(1,'f1',4);select pg_temp.wj(1,'f1',true);
select pg_temp.ok(pg_temp.cbq('f1')=pg_temp.u(3),'S15 fixture: SO f1 dibuat akun 3, petugas akun 4, sakelar ON');
select pg_temp.ok(pg_temp.has(pg_temp.cl(format('update public.opname_orders set created_by=%L where id=%L',pg_temp.u(11),pg_temp.oid('f1')),11),'OPNAME_PEMBUAT_BEKU'),'S15 serangan reviewer: staf 11 (bukan pembuat) mengubah created_by SO milik akun 3 menjadi dirinya: ditolak OPNAME_PEMBUAT_BEKU');
select pg_temp.ok(pg_temp.cbq('f1')=pg_temp.u(3),'S15 created_by tetap akun 3 setelah percobaan');
select pg_temp.ok(pg_temp.has(pg_temp.wj(11,'f1',false),'OPNAME_PETUGAS_SAKELAR') and pg_temp.has(pg_temp.tg(11,'f1',13),'OPNAME_PETUGAS_BUKAN_PENGATUR') and pg_temp.has(pg_temp.cb(11,'f1',4),'OPNAME_PETUGAS_BUKAN_PENGATUR'),'S15 sesudah percobaan ambil-alih staf 11 tetap tidak bisa mematikan sakelar, menugaskan, mencabut');
select pg_temp.ok(pg_temp.has(pg_temp.cl(format('update public.opname_orders set created_by=null where id=%L',pg_temp.oid('f1')),3),'OPNAME_PEMBUAT_BEKU') and pg_temp.cbq('f1')=pg_temp.u(3),'S15 pembuat sendiri pun tidak bisa mengosongkan created_by (ditolak, nilai tetap)');
select pg_temp.ok(pg_temp.has(pg_temp.cl(format('update public.opname_orders set created_by=%L where id=%L',pg_temp.u(11),pg_temp.oid('f1')),3),'OPNAME_PEMBUAT_BEKU') and pg_temp.cbq('f1')=pg_temp.u(3),'S15 pembuat tidak bisa mengalihkan created_by ke akun lain (ditolak, nilai tetap)');
select pg_temp.ordx('f1n',null);
select pg_temp.ok(pg_temp.cbq('f1n')='NULL' and pg_temp.has(pg_temp.cl(format('update public.opname_orders set created_by=%L where id=%L',pg_temp.u(11),pg_temp.oid('f1n')),11),'OPNAME_PEMBUAT_BEKU') and pg_temp.cbq('f1n')='NULL','S15 SO lama tanpa pembuat (created_by kosong): klien tidak bisa menjadikan dirinya pembuat');
select pg_temp.ok(pg_temp.cl(format('update public.opname_orders set penanggung_jawab=%L where id=%L','PJ baru',pg_temp.oid('f1')),11)='OK' and pg_temp.cbq('f1')=pg_temp.u(3),'S15 klien tetap boleh mengubah kolom lain pada SO (penanggung jawab); created_by tidak berubah');
select pg_temp.ok(pg_temp.cl(format('update public.opname_orders set created_by=%L where id=%L',pg_temp.u(3),pg_temp.oid('f1')),3)='OK','S15 UPDATE yang menulis nilai created_by yang SAMA (tidak berubah) diterima');
-- INSERT: nilai kiriman klien diabaikan, server mengisi auth.uid()
select pg_temp.ok(pg_temp.mkso('f1b',11,pg_temp.u(3))='OK' and pg_temp.cbq('f1b')=pg_temp.u(11),'S15 INSERT SO oleh staf 11 yang mengaku pembuatnya akun 3: tersimpan dengan pembuat = akun 11 (auth.uid), bukan akun 3');
select pg_temp.ok(pg_temp.has(pg_temp.tg(3,'f1b',4),'OPNAME_PETUGAS_BUKAN_PENGATUR') and pg_temp.tg(11,'f1b',4)='OK','S15 pada SO f1b akun 3 (yang disebut klien) TIDAK bisa menugaskan, pembuat sebenarnya (11) bisa');
select pg_temp.ok(pg_temp.mkso('f1c',11,null)='OK' and pg_temp.cbq('f1c')=pg_temp.u(11),'S15 INSERT dengan created_by dikirim kosong: server mengisi akun pengirim');
select pg_temp.ok(pg_temp.mkso('f1d',11,null,true)='OK' and pg_temp.cbq('f1d')=pg_temp.u(11),'S15 INSERT tanpa kolom created_by (seperti default): server mengisi akun pengirim');
select pg_temp.ok(pg_temp.mkso('f1e',null,pg_temp.u(3))='OK' and pg_temp.cbq('f1e')='NULL','S15 INSERT oleh authenticated tanpa sub (auth.uid kosong) yang mengaku akun 3: created_by = kosong (bukan akun 3)');
select pg_temp.ok(pg_temp.anon_do(format('insert into public.opname_orders(id,no_opname,warehouse_id,penanggung_jawab,created_by) values(%L,%L,%L,%L,%L)','a7f10000-0000-4000-8000-000000000001','OPO.PT.ANON1',pg_temp.wa(),'x',pg_temp.u(3)),11,
   $q$select coalesce(created_by::text,'NULL') from public.opname_orders where id='a7f10000-0000-4000-8000-000000000001'$q$)='OK|'||pg_temp.u(11),'S15 INSERT oleh peran anon (kebijakan dipasang sementara) yang mengaku akun 3: created_by = auth.uid (akun 11)');
select pg_temp.ok(pg_temp.has(pg_temp.anon_do(format('update public.opname_orders set created_by=%L where id=%L',pg_temp.u(11),pg_temp.oid('f1')),11),'OPNAME_PEMBUAT_BEKU'),'S15 UPDATE created_by oleh peran anon ditolak (penjaga berlaku untuk anon juga)');
-- jalur yang tidak boleh terhalang: pemeliharaan (superuser), penulis DEFINER, penghapusan akun (ON DELETE SET NULL)
select pg_temp.ok(pg_temp.cl(format('update public.opname_orders set created_by=%L where id=%L',pg_temp.u(4),pg_temp.oid('f1n')),null,'postgres')='OK' and pg_temp.cbq('f1n')=pg_temp.u(4),'S15 jalur pemeliharaan (SQL editor/DBA, peran postgres) tetap boleh membetulkan created_by');
create function public.zz_uji_pembuat(p_o uuid,p_u uuid) returns void language sql security definer set search_path='' as $$update public.opname_orders set created_by=p_u where id=p_o$$;
grant execute on function public.zz_uji_pembuat(uuid,uuid) to authenticated;
select pg_temp.ok(pg_temp.cl(format('select public.zz_uji_pembuat(%L,%L)::text',pg_temp.oid('f1n'),pg_temp.u(13)),11)='OK' and pg_temp.cbq('f1n')=pg_temp.u(13),'S15 penulis SECURITY DEFINER (seperti fungsi posting/batal draf, pemilik postgres) yang dipanggil klien tidak terhalang penjaga');
drop function public.zz_uji_pembuat(uuid,uuid);
insert into auth.users(id,raw_user_meta_data) values(pg_temp.u(15)::uuid,'{"full_name":"PT pembuat akan dihapus"}');
update profiles set role='STAFF',is_active=true where id=pg_temp.u(15)::uuid;
select pg_temp.ordx('f1x',15);
select pg_temp.ok(pg_temp.qb(format($q$with d as (delete from auth.users where id=%L returning 1) select count(*)=1 from d$q$,pg_temp.u(15))) and pg_temp.cbq('f1x')='NULL','S15 akun pembuat dihapus: created_by dikosongkan oleh ON DELETE SET NULL, penghapusan tidak terhalang penjaga');
-- alur nyata dari aplikasi: klien membuat SO, mengunci, memposting; batal draf
select pg_temp.mkc('f1a',0);
select pg_temp.ok(pg_temp.lk(11,'f1c','f1a',7)='OK' and pg_temp.post(11,'f1c')='OK' and pg_temp.sf('f1c')='Selesai|1' and pg_temp.sq('f1a')=7,'S15 alur nyata: klien membuat SO (INSERT lewat trigger), mengunci, memposting: berhasil (stok 10 -> 7, status Selesai) dan created_by tetap akun 11');
select pg_temp.ok(pg_temp.cbq('f1c')=pg_temp.u(11),'S15 posting (penulis DEFINER, UPDATE status) tidak mengubah created_by');
select pg_temp.ok(pg_temp.cl(format('select public.cancel_opname_draft(%L,%L)::text',pg_temp.oid('f1d'),'uji batal draf pembuat'),1)='OK' and pg_temp.qt(format($q$select status::text from public.opname_orders where id=%L$q$,pg_temp.oid('f1d')))='Batal' and pg_temp.cbq('f1d')=pg_temp.u(11),'S15 batal draf (cancel_opname_draft) tetap jalan; created_by tidak berubah');

-- ═════════ S16 (review 1, F5) auth.uid() kosong hanya dikecualikan untuk peran non-klien ═════════
select pg_temp.mkc('f5a',0);select pg_temp.mkc('f5b',0);
select pg_temp.ordx('f5',3);select pg_temp.tg(1,'f5',4);select pg_temp.wj(1,'f5',true);
select pg_temp.ok(pg_temp.lk(1,'f5','f5b',3)='OK','S16 fixture: SO f5 global, petugas akun 4, sakelar ON; Owner mengunci f5b');
create function pg_temp.ins_c(label text,code text) returns text language sql as $$select format('insert into public.opname_counts(order_id,item_id,qty_fisik,qty_sistem) values(%L,%L,5,0) on conflict(order_id,item_id) do nothing',pg_temp.oid($1),pg_temp.iid($2))$$;
select pg_temp.ok(pg_temp.has(pg_temp.cl(pg_temp.ins_c('f5','f5a'),null),'OPNAME_PETUGAS_WAJIB'),'S16 authenticated TANPA sub (auth.uid kosong) mengunci saat ON: ditolak OPNAME_PETUGAS_WAJIB (dulu lolos seperti SQL editor)');
select pg_temp.ok(pg_temp.has(pg_temp.anon_do(pg_temp.ins_c('f5','f5a'),null),'OPNAME_PETUGAS_WAJIB'),'S16 anon tanpa sub mengunci saat ON: ditolak');
select pg_temp.ok(pg_temp.has(pg_temp.anon_do(pg_temp.ins_c('f5','f5a'),13),'OPNAME_PETUGAS_WAJIB'),'S16 anon dengan sub akun 13 (bukan petugas) mengunci saat ON: ditolak');
select pg_temp.ok(pg_temp.has(pg_temp.cl(format('update public.opname_counts set qty_fisik=9 where order_id=%L and item_id=%L',pg_temp.oid('f5'),pg_temp.iid('f5b')),null),'OPNAME_PETUGAS_WAJIB'),'S16 authenticated tanpa sub mengubah hitungan saat ON: ditolak');
select pg_temp.ok(pg_temp.has(pg_temp.cl(format('delete from public.opname_counts where order_id=%L and item_id=%L',pg_temp.oid('f5'),pg_temp.iid('f5b')),null),'OPNAME_PETUGAS_WAJIB') and pg_temp.has(pg_temp.anon_do(format('delete from public.opname_counts where order_id=%L and item_id=%L',pg_temp.oid('f5'),pg_temp.iid('f5b')),null),'OPNAME_PETUGAS_WAJIB'),'S16 authenticated/anon tanpa sub membuka kunci saat ON: ditolak');
select pg_temp.ok(pg_temp.qn(format('select count(*) from public.opname_counts where order_id=%L',pg_temp.oid('f5')))=1,'S16 semua penolakan tanpa sub: hanya baris Owner yang ada (1 baris)');
select pg_temp.ok(pg_temp.cl(pg_temp.ins_c('f5','f5a'),null,'postgres')='OK','S16 peran postgres tanpa sub (SQL editor/DBA): tetap lolos saat ON');
select pg_temp.ok(pg_temp.cl(format('delete from public.opname_counts where order_id=%L and item_id=%L',pg_temp.oid('f5'),pg_temp.iid('f5a')),null,'service_role')='OK','S16 service_role tanpa sub: tetap lolos saat ON (jalur sistem, bukan peran klien)');
select pg_temp.ordx('f5o',3);
select pg_temp.ok(pg_temp.cl(pg_temp.ins_c('f5o','f5a'),null)='OK' and pg_temp.anon_do(format('delete from public.opname_counts where order_id=%L',pg_temp.oid('f5o')),null)='OK|-','S16 SO tanpa sakelar (OFF): authenticated/anon tanpa sub tetap seperti dulu (tidak ada penolakan baru)');

-- ═════════ S17 (review 1, F6) calon petugas dan kelayakan: satu aturan, tanpa membocorkan Owner/Admin ═════════
create function pg_temp.lay(uid int,b int) returns text language plpgsql as $$begin
 return pg_temp.qt(format($q$select public.opname_petugas_layak(%L,%L)::text$q$,case when uid is null then null else pg_temp.u(uid) end,'a7200000-0000-4000-8000-00000000000'||b));end$$;
select pg_temp.ok(pg_temp.qt($q$select pg_get_function_result('public.opname_calon_petugas(uuid)'::regprocedure)$q$)='TABLE(user_id uuid, full_name text, role text)','S17 daftar calon hanya mengembalikan id, nama, peran (3 kolom)');
select pg_temp.ok(pg_temp.calon(3) not like '%admin pusat%' and pg_temp.calon(11) not like '%admin pusat%' and pg_temp.calon(3) like '%owner/OWNER%','S17 kasir/staf cabang A tidak melihat Admin yang tidak punya akses cabang A; Owner tetap terlihat (perlu untuk pemilih)');
set local session_replication_role=replica;update role_capabilities set all_branches=true where role='ADMIN';set local session_replication_role=origin;
select pg_temp.ok(pg_temp.calon(3) like '%admin pusat/ADMIN%' and pg_temp.calon(3) like '%admin A/ADMIN%','S17 Admin dengan akses semua cabang (role_capabilities.all_branches) terlihat dan layak');
select pg_temp.ok(pg_temp.tgr(1,'g2',12)='OK','S17 Admin dengan akses semua cabang boleh ditugaskan (aturan sama dengan daftar calon)');
set local session_replication_role=replica;update role_capabilities set all_branches=false where role='ADMIN';set local session_replication_role=origin;
select pg_temp.ok(pg_temp.calon(3) not like '%admin pusat%' and pg_temp.has(pg_temp.tg(1,'g2',12),'OPNAME_PETUGAS_BEDA_CABANG'),'S17 sesudah akses semua cabang dicabut: Admin hilang dari daftar dan tidak bisa ditugaskan');
-- baris role_capabilities ADMIN hilang: bawaan sama dengan user_can_access_branch (Admin = semua cabang); kapabilitas peran LAIN tidak boleh dipakai untuk Admin
set local session_replication_role=replica;delete from role_capabilities where role='ADMIN';set local session_replication_role=origin;
select pg_temp.ok(pg_temp.calon(3) like '%admin pusat/ADMIN%' and pg_temp.lay(12,1)='true','S17 tanpa baris role_capabilities untuk ADMIN: bawaan Admin = akses semua cabang (sama dengan user_can_access_branch), Admin layak dan terdaftar');
set local session_replication_role=replica;insert into role_capabilities(role,all_branches,create_accounts) values('ADMIN',false,false);update role_capabilities set all_branches=true where role='FINANCE';set local session_replication_role=origin;
select pg_temp.ok(pg_temp.calon(3) not like '%admin pusat%' and pg_temp.lay(12,1)='false','S17 kapabilitas semua-cabang milik peran FINANCE tidak membuat Admin layak (baris kapabilitas dicocokkan per peran)');
set local session_replication_role=replica;update role_capabilities set all_branches=false where role='FINANCE';set local session_replication_role=origin;
insert into user_branches(user_id,branch_id) values(pg_temp.u(12)::uuid,'a7200000-0000-4000-8000-000000000002');
select pg_temp.ok(pg_temp.calon(3) not like '%admin pusat%' and pg_temp.has(pg_temp.tg(1,'g2',12),'OPNAME_PETUGAS_BEDA_CABANG'),'S17 Admin yang terdaftar HANYA di cabang B tidak muncul di daftar cabang A');
delete from user_branches where user_id=pg_temp.u(12)::uuid;
insert into user_branches(user_id,branch_id) values(pg_temp.u(12)::uuid,'a7200000-0000-4000-8000-000000000001');
select pg_temp.ok(pg_temp.calon(3) like '%admin pusat/ADMIN%' and pg_temp.tgr(1,'g2',12)='OK','S17 Admin yang terdaftar di cabang A muncul dan bisa ditugaskan');
delete from user_branches where user_id=pg_temp.u(12)::uuid;
select pg_temp.ok(pg_temp.lay(1,1)='true' and pg_temp.lay(1,2)='true' and pg_temp.lay(8,1)='false' and pg_temp.lay(8,2)='true' and pg_temp.lay(12,1)='false' and pg_temp.lay(7,1)='false' and pg_temp.lay(9,1)='false' and pg_temp.lay(null,1)='false' and pg_temp.lay(3,1)='true' and pg_temp.lay(3,2)='false','S17 opname_petugas_layak: Owner layak di cabang mana pun; staf cabang B, Admin tanpa akses, Admin Online, akun nonaktif, akun kosong tidak layak di cabang A; staf layak hanya di cabangnya');

-- ═════════ S18 (review 1, F7) panjang alasan dan urutan identitas jejak ═════════
select pg_temp.ordx('z1',3,array['a1']);select pg_temp.lk(4,'z1','a1',2);
select pg_temp.ok(pg_temp.has(pg_temp.bkr(3,'z1','a1',repeat('x',301)),'OPNAME_BUKA_ALASAN: alasan Buka terlalu panjang') and pg_temp.qn(format('select count(*) from public.opname_counts where order_id=%L',pg_temp.oid('z1')))=1,'S18 alasan Buka 301 huruf: ditolak (OPNAME_BUKA_ALASAN terlalu panjang), baris tetap terkunci');
select pg_temp.ok(pg_temp.bkr(3,'z1','a1',repeat('y',300))='OK' and pg_temp.qn(format($q$select length(alasan) from public.opname_count_log where order_id=%L and aksi='buka'$q$,pg_temp.oid('z1')))=300,'S18 alasan Buka tepat 300 huruf: diterima dan tersimpan utuh');
select pg_temp.lk(4,'z1','a1',3);
select pg_temp.ok(pg_temp.bkr(3,'z1','a1',repeat(' ',400)||'abc'||repeat(' ',50))='OK','S18 spasi di tepi tidak dihitung (dipangkas lebih dulu): alasan "abc" berspasi panjang diterima');
select pg_temp.ok(pg_temp.has(pg_temp.su(format($q$insert into public.opname_count_log(order_id,item_id,aksi,alasan) values(%L,%L,'buka',repeat('z',301))$q$,pg_temp.oid('z1'),pg_temp.iid('a1'))),'opname_count_log_alasan_ck'),'S18 lapis kedua: CHECK tabel jejak menolak alasan 301 huruf (juga bagi superuser)');
select pg_temp.ordx('z2',3);select pg_temp.tg(1,'z2',4);select pg_temp.tg(1,'z2',11);
select pg_temp.ok(pg_temp.has(pg_temp.cb(1,'z2',4,null,repeat('q',301)),'OPNAME_PETUGAS_INPUT: alasan terlalu panjang') and pg_temp.np('z2')=2,'S18 alasan cabut 301 huruf: ditolak, petugas tetap aktif');
select pg_temp.ok(pg_temp.cb(1,'z2',4,null,repeat('q',300))='OK' and pg_temp.qn(format($q$select length(dicabut_alasan) from public.opname_petugas where order_id=%L and user_id=%L and status='dicabut'$q$,pg_temp.oid('z2'),pg_temp.u(4)))=300,'S18 alasan cabut 300 huruf: diterima utuh');
select pg_temp.ok(pg_temp.has(pg_temp.su(format($q$update public.opname_petugas set dicabut_alasan=repeat('w',301) where order_id=%L and user_id=%L and status='dicabut'$q$,pg_temp.oid('z2'),pg_temp.u(4))),'opname_petugas_alasan_ck'),'S18 lapis kedua: CHECK tabel petugas menolak dicabut_alasan 301 huruf');
select pg_temp.ok(pg_temp.qn($q$select count(*) from (values('anon'),('authenticated'),('service_role')) a(r), (values('public.opname_count_log_id_seq'),('public.opname_petugas_aturan_log_id_seq')) b(s), (values('USAGE'),('SELECT'),('UPDATE')) c(p) where has_sequence_privilege(r,s,p)$q$)=0,'S18 urutan identitas kedua tabel jejak: tidak ada hak USAGE/SELECT/UPDATE bagi anon, authenticated, service_role');
select pg_temp.ok(pg_temp.has(pg_temp.cl($q$select nextval('public.opname_count_log_id_seq')::text$q$,1),'permission denied') and pg_temp.has(pg_temp.cl($q$select nextval('public.opname_count_log_id_seq')::text$q$,null,'anon'),'permission denied') and pg_temp.has(pg_temp.cl($q$select nextval('public.opname_count_log_id_seq')::text$q$,1,'service_role'),'permission denied') and pg_temp.has(pg_temp.cl($q$select nextval('public.opname_petugas_aturan_log_id_seq')::text$q$,1),'permission denied'),'S18 klien (authenticated, anon, service_role) tidak bisa memajukan nomor jejak (nextval ditolak)');
select pg_temp.ok(pg_temp.lk(4,'z1','a1',4)='OK' and pg_temp.lg('z1','a1') like '%kunci','S18 jejak tetap terisi oleh trigger DEFINER walau klien tanpa hak urutan');

-- ═════════ S19 (review 1, F3) sakelar dan pencabutan petugas pilihan Owner hanya untuk Owner/Admin/Admin Umum; riwayat sakelar ═════════
select pg_temp.ordx('k1',3);
select pg_temp.tg(1,'k1',4);select pg_temp.tg(10,'k1',11);
select pg_temp.ok(pg_temp.tg(3,'k1',13)='OK','S19 fixture: SO k1 dibuat akun 3 (kasir); Owner menugaskan 4, Admin Umum menugaskan 11, kasir pembuat menugaskan 13 (pembuat tetap boleh MENAMBAH)');
select pg_temp.ok(pg_temp.qt(format($q$select string_agg(replace(nama,'PT staf ','')||'/'||coalesce(ditugaskan_peran,'-'),',' order by nama) from public.opname_petugas where order_id=%L$q$,pg_temp.oid('k1')))='dua belas/STAFF,empat/OWNER,sebelas/ADMIN_UMUM','S19 peran penugas tercatat sebagai snapshot saat penugasan (OWNER, ADMIN_UMUM, STAFF)');
select pg_temp.ok(pg_temp.has(pg_temp.su(format($q$update public.opname_petugas set ditugaskan_peran='STAFF' where order_id=%L and user_id=%L$q$,pg_temp.oid('k1'),pg_temp.u(4))),'Identitas penugasan'),'S19 peran penugas tidak bisa diubah belakangan (identitas beku, juga bagi superuser)');
select pg_temp.ok(pg_temp.has(pg_temp.cb(3,'k1',4),'OPNAME_PETUGAS_DILINDUNGI') and pg_temp.has(pg_temp.cb(3,'k1',11),'OPNAME_PETUGAS_DILINDUNGI') and pg_temp.np('k1')=3,'S19 kasir pembuat mencabut petugas pilihan Owner/Admin Umum: ditolak OPNAME_PETUGAS_DILINDUNGI (3 tetap aktif)');
select pg_temp.ok(pg_temp.has(pg_temp.wj(3,'k1',true),'OPNAME_PETUGAS_SAKELAR'),'S19 kasir pembuat menyalakan sakelar: ditolak OPNAME_PETUGAS_SAKELAR');
select pg_temp.ok(pg_temp.cb(3,'k1',13)='OK' and pg_temp.np('k1')=2,'S19 kasir pembuat mencabut petugas yang ia tugaskan sendiri: boleh');
select pg_temp.ok(pg_temp.tg(3,'k1',13)='OK' and pg_temp.cb(2,'k1',13)='OK','S19 Admin mencabut petugas yang ditugaskan kasir: boleh');
select pg_temp.ok(pg_temp.cb(10,'k1',4)='OK' and pg_temp.np('k1')=1,'S19 Admin Umum mencabut petugas pilihan Owner: boleh');
select pg_temp.ok(pg_temp.cb(1,'k1',11)='OK' and pg_temp.np('k1')=0,'S19 Owner mencabut petugas pilihan Admin Umum: boleh');
-- baris tanpa catatan peran penugas (mis. ditanam DBA) diperlakukan terlindungi; baris bertanda STAFF boleh dicabut kasir
insert into public.opname_petugas(order_id,user_id,nama,peran_akun) values(pg_temp.oid('k1'),pg_temp.u(4)::uuid,'PT staf empat','STAFF');
select pg_temp.ok(pg_temp.has(pg_temp.cb(3,'k1',4),'OPNAME_PETUGAS_DILINDUNGI'),'S19 penugasan tanpa catatan peran penugas: dilindungi (kasir tidak bisa mencabut)');
select pg_temp.ok(pg_temp.cb(1,'k1',4)='OK','S19 Owner mencabut penugasan tanpa catatan peran: boleh');
select pg_temp.su(format($q$insert into public.opname_petugas(order_id,user_id,nama,peran_akun,ditugaskan_peran) values(%L,%L,'PT staf empat','STAFF','STAFF')$q$,pg_temp.oid('k1'),pg_temp.u(4)));
select pg_temp.ok(pg_temp.cb(3,'k1',4)='OK','S19 penugasan yang tercatat ditugaskan akun STAFF: kasir pembuat boleh mencabut');
-- baca: boleh_sakelar dan boleh_cabut per baris
select pg_temp.tg(1,'k1',4);select pg_temp.tg(3,'k1',13);
create function pg_temp.bj(uid int,label text,expr text) returns text language plpgsql as $$
declare r text;begin
 perform pg_temp.as_(pg_temp.u(uid));
 begin set local role authenticated;execute format('select (public.opname_petugas_baca(%L)) %s',pg_temp.oid(label),expr) into r;reset role;return coalesce(r,'(null)');
 exception when others then reset role;return 'ERR '||sqlerrm;end;end$$;
select pg_temp.ok(pg_temp.bj(1,'k1','->>''boleh_sakelar''')='true' and pg_temp.bj(2,'k1','->>''boleh_sakelar''')='true' and pg_temp.bj(10,'k1','->>''boleh_sakelar''')='true' and pg_temp.bj(3,'k1','->>''boleh_sakelar''')='false' and pg_temp.bj(4,'k1','->>''boleh_sakelar''')='false' and pg_temp.bj(5,'k1','->>''boleh_sakelar''')='false','S19 baca: boleh_sakelar benar untuk Owner/Admin/Admin Umum, salah untuk kasir pembuat dan staf lain');
create function pg_temp.bjc(uid int,label text) returns text language plpgsql as $$
declare r text;begin
 perform pg_temp.as_(pg_temp.u(uid));
 begin set local role authenticated;
  execute format($q$select string_agg(replace(x->>'nama','PT staf ','')||'='||(x->>'boleh_cabut'),',' order by x->>'nama') from jsonb_array_elements(public.opname_petugas_baca(%L)->'petugas') x where x->>'status'='aktif'$q$,pg_temp.oid(label)) into r;
  reset role;return coalesce(r,'(kosong)');
 exception when others then reset role;return 'ERR '||sqlerrm;end;end$$;
select pg_temp.ok(pg_temp.bjc(3,'k1')='dua belas=true,empat=false' and pg_temp.bjc(1,'k1')='dua belas=true,empat=true' and pg_temp.bjc(10,'k1')='dua belas=true,empat=true' and pg_temp.bjc(4,'k1')='dua belas=false,empat=false','S19 baca: boleh_cabut per petugas aktif: kasir pembuat hanya untuk yang ia tugaskan (13), Owner/Admin Umum semua, staf lain tidak');
-- riwayat sakelar
select pg_temp.ordx('h1',3);select pg_temp.tg(1,'h1',4);
select pg_temp.ok(pg_temp.wj(1,'h1',true)='OK' and pg_temp.wj(2,'h1',false)='OK' and pg_temp.wj(10,'h1',true)='OK','S19 fixture riwayat: Owner ON, Admin OFF, Admin Umum ON');
select pg_temp.ok(pg_temp.wj(10,'h1',true)='OK','S19 menyalakan lagi saat sudah menyala: diterima tanpa perubahan');
select pg_temp.ok(pg_temp.qt(format($q$select string_agg((lama::int)::text||'>'||(baru::int)::text||':'||replace(oleh_nama,'PT ',''),',' order by id) from public.opname_petugas_aturan_log where order_id=%L$q$,pg_temp.oid('h1')))='0>1:owner,1>0:admin A,0>1:admin umum','S19 riwayat sakelar: satu baris per PERUBAHAN (lama>baru: siapa), urut waktu; penyalaan ulang tanpa perubahan tidak dicatat');
select pg_temp.ok(pg_temp.qt(format($q$select string_agg(oleh::text,',' order by id) from public.opname_petugas_aturan_log where order_id=%L$q$,pg_temp.oid('h1')))=pg_temp.u(1)||','||pg_temp.u(2)||','||pg_temp.u(10) and pg_temp.qn(format($q$select count(*) from public.opname_petugas_aturan_log where order_id=%L and at is not null and db_user is not null$q$,pg_temp.oid('h1')))=3,'S19 riwayat: pelaku dari auth.uid server, jam dan peran database tercatat');
select pg_temp.ok(pg_temp.bj(3,'h1','->''riwayat_sakelar''->0->>''oleh_nama''')='PT admin umum' and pg_temp.bj(3,'h1','->''riwayat_sakelar''->>2')<>'(null)' and pg_temp.bj(1,'k1','->''riwayat_sakelar''')='[]','S19 baca: riwayat_sakelar (terbaru lebih dulu, nama pelaku) tampil untuk yang punya akses cabang; SO tanpa perubahan = []');
select pg_temp.ok(pg_temp.cl(format($q$update public.opname_petugas_aturan set wajib=false where order_id=%L$q$,pg_temp.oid('h1')),null,'postgres')='OK' and pg_temp.qt(format($q$select (lama::int)::text||'>'||(baru::int)::text||':'||coalesce(oleh::text,'NULL')||':'||db_user from public.opname_petugas_aturan_log where order_id=%L order by id desc limit 1$q$,pg_temp.oid('h1')))='1>0:NULL:postgres','S19 perubahan langsung oleh DBA (tanpa sub) tetap tercatat: pelaku kosong, peran database postgres');
select pg_temp.ok(pg_temp.cl(format($q$update public.opname_petugas_aturan set wajib=true where order_id=%L$q$,pg_temp.oid('h1')),null,'postgres')='OK' and pg_temp.cl(format($q$delete from public.opname_petugas_aturan where order_id=%L$q$,pg_temp.oid('h1')),null,'postgres')='OK' and pg_temp.qt(format($q$select (lama::int)::text||'>'||(baru::int)::text from public.opname_petugas_aturan_log where order_id=%L order by id desc limit 1$q$,pg_temp.oid('h1')))='1>0','S19 penghapusan baris sakelar langsung (= mati) dicatat 1>0');
select pg_temp.ordx('h2',3);
select pg_temp.ok(pg_temp.cl(format($q$insert into public.opname_petugas_aturan(order_id,wajib) values(%L,false)$q$,pg_temp.oid('h2')),null,'postgres')='OK' and pg_temp.qn(format('select count(*) from public.opname_petugas_aturan_log where order_id=%L',pg_temp.oid('h2')))=0,'S19 baris sakelar baru dengan wajib=false (tidak ada perubahan dari "mati") tidak menambah riwayat');
select pg_temp.ok(pg_temp.cl(format($q$update public.opname_petugas_aturan set wajib=true where order_id=%L$q$,pg_temp.oid('h2')),null,'postgres')='OK' and pg_temp.qn(format('select count(*) from public.opname_petugas_aturan_log where order_id=%L',pg_temp.oid('h2')))=1,'S19 fixture cascade: sakelar h2 dinyalakan (1 baris riwayat)');
select pg_temp.su('alter table public.opname_orders disable trigger user');
select pg_temp.ok(pg_temp.cl(format($q$delete from public.opname_orders where id=%L$q$,pg_temp.oid('h2')),null,'postgres')='OK' and pg_temp.qn(format('select count(*) from public.opname_petugas_aturan_log where order_id=%L',pg_temp.oid('h2')))=1,'S19 SO induk dihapus (cascade): baris sakelar ikut terhapus tetapi TIDAK dicatat sebagai perubahan; riwayat lama bertahan (tanpa FK)');
select pg_temp.su('alter table public.opname_orders enable trigger user');
select pg_temp.ok(pg_temp.has(pg_temp.su(format($q$update public.opname_petugas_aturan_log set baru=false where order_id=%L$q$,pg_temp.oid('h1'))),'tidak boleh diubah') and pg_temp.has(pg_temp.su(format($q$delete from public.opname_petugas_aturan_log where order_id=%L$q$,pg_temp.oid('h1'))),'tidak boleh diubah') and pg_temp.has(pg_temp.su('truncate public.opname_petugas_aturan_log'),'tidak boleh diubah'),'S19 riwayat sakelar hanya-tambah: update, delete, truncate ditolak (juga superuser)');
select pg_temp.ok(pg_temp.has(pg_temp.cl('select count(*) from public.opname_petugas_aturan_log',1),'permission denied') and pg_temp.has(pg_temp.cl(format($q$insert into public.opname_petugas_aturan_log(order_id,lama,baru) values(%L,false,true)$q$,pg_temp.oid('h1')),1),'permission denied') and pg_temp.has(pg_temp.cl('select count(*) from public.opname_petugas_aturan_log',null,'anon'),'permission denied') and pg_temp.has(pg_temp.cl('select public.opname_petugas_aturan_log_isi()',1),'permission denied'),'S19 klien (Owner, anon) tidak bisa membaca/menulis tabel riwayat sakelar, fungsi pengisinya tidak bisa dipanggil klien');

-- ═════════ S20 (review 1 / #664) simpan_opname_laporan (SO sebagian = laporan) menulis hitungan baru atas nama pemanggil: sakelar ON ditegakkan ═════════
create function pg_temp.lap(uid int,label text,counts jsonb) returns text language plpgsql as $$
declare c jsonb;begin
 c:=coalesce((select jsonb_object_agg(pg_temp.iid(k)::text,v) from jsonb_each(counts) e(k,v)),'{}'::jsonb);
 return pg_temp.cl(format('select public.simpan_opname_laporan(%L,%L,%L::jsonb)::text',pg_temp.oid(label),pg_temp.today(),c),uid);end$$;
create function pg_temp.nlap(label text) returns bigint language plpgsql as $$begin
 return pg_temp.qn(format('select count(*) from public.opname_laporan where order_id=%L',pg_temp.oid(label)));end$$;
select pg_temp.mkc('q1',1);select pg_temp.mkc('q2',2);
select pg_temp.ordx('lp1',3,array['q1','q2']);select pg_temp.tg(1,'lp1',4);select pg_temp.wj(1,'lp1',true);
select pg_temp.ok(pg_temp.qb($q$select to_regprocedure('public.simpan_opname_laporan(uuid,date,jsonb)') is not null$q$),'S20 fixture: fungsi simpan_opname_laporan (#664) ada di rantai');
select pg_temp.ok(pg_temp.has(pg_temp.lap(11,'lp1',jsonb_build_object('q1',5,'q2',6)),'OPNAME_PETUGAS_WAJIB') and pg_temp.nlap('lp1')=0 and pg_temp.qn(format('select count(*) from public.opname_counts where order_id=%L',pg_temp.oid('lp1')))=0,'S20 SO sebagian ON: staf yang BUKAN petugas menyimpan laporan dengan hitungan baru: ditolak OPNAME_PETUGAS_WAJIB, tidak ada laporan dan tidak ada baris hitungan (gagal utuh)');
select pg_temp.ok(pg_temp.has(pg_temp.lap(2,'lp1',jsonb_build_object('q1',5)),'OPNAME_PETUGAS_WAJIB') and pg_temp.nlap('lp1')=0,'S20 SO sebagian ON: Admin yang bukan petugas: ditolak juga');
select pg_temp.ok(pg_temp.lap(4,'lp1',jsonb_build_object('q1',5,'q2',6))='OK' and pg_temp.nlap('lp1')=1 and pg_temp.qn(format($q$select count(distinct oleh) from public.opname_count_log where order_id=%L and oleh=%L$q$,pg_temp.oid('lp1'),pg_temp.u(4)))=1,'S20 SO sebagian ON: petugas menyimpan laporan: berhasil (1 laporan), jejak kunci atas nama petugas');
select pg_temp.ordx('lp2',3,array['q1','q2']);select pg_temp.tg(1,'lp2',4);select pg_temp.wj(1,'lp2',true);
select pg_temp.ok(pg_temp.lap(1,'lp2',jsonb_build_object('q1',5,'q2',6))='OK' and pg_temp.nlap('lp2')=1,'S20 SO sebagian ON: Owner (bukan petugas) menyimpan laporan: berhasil');
select pg_temp.ordx('lp3',3,array['q1','q2']);
select pg_temp.ok(pg_temp.lap(11,'lp3',jsonb_build_object('q1',5,'q2',6))='OK' and pg_temp.nlap('lp3')=1,'S20 SO sebagian tanpa sakelar: staf menyimpan laporan seperti dulu (perilaku #664 tidak berubah)');

-- ═════════ S14 akhir ═════════
select pg_temp.ok(pg_temp.qn('select count(*) from public.opname_count_log')>=20,'S14 jejak terkumpul ('||pg_temp.qn('select count(*) from public.opname_count_log')||' baris)');
select pg_temp.ok((select count(*) from rec where not pass)=0,'S99 tidak ada kasus gagal di atas ('||(select count(*) from rec where not pass)||' gagal dari '||(select count(*) from rec)||')');
do $$declare f int;begin select count(*) into f from rec where not pass;if f>0 then raise exception 'BP_SUITE_FAILED % kasus gagal',f;end if;end$$;
rollback;
