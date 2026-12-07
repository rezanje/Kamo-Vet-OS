-- SO-PARSIAL-TUTUP-SHIFT (migrasi *_so_parsial_ringkasan_tutup_shift): fixtures fiktif di PostgreSQL sekali pakai; semuanya di-rollback.
-- Fungsi baca ringkasan_so_parsial_tutup_shift(p_branch,p_tanggal,p_limit): total satu cabang satu hari untuk layar tutup shift. Hanya membaca.
-- KEPUTUSAN PEMILIK 7 Des 2026: Rupiah = NILAI JUAL untuk semua peran; MODAL/HPP tidak pernah dihitung, dikirim, atau ditampilkan.
-- Pencatat lulus/gagal (BP_PASS / BP_FAIL): saat RED semua kasus gagal tercantum. Akhir berkas: galat bila ada yang gagal.
begin;
create temp table rec(label text,pass boolean);grant all on rec to public;
create function pg_temp.ok(value boolean, label text) returns void language plpgsql as $$begin
 insert into rec values(label,value is not distinct from true);
 raise notice '%',case when value is not distinct from true then 'BP_PASS '||label else 'BP_FAIL '||label end;end$$;
create function pg_temp.as_(uid text) returns void language plpgsql as $$begin
 perform set_config('request.jwt.claim.sub',uid,true);perform set_config('request.jwt.claims','{"role":"authenticated"}',true);end$$;
create function pg_temp.today() returns date language sql as $$select (now() at time zone 'Asia/Jakarta')::date$$;
create function pg_temp.qb(q text) returns boolean language plpgsql as $$declare v boolean;begin execute q into v;return coalesce(v,false);exception when others then return false;end$$;
create function pg_temp.qt(q text) returns text language plpgsql as $$declare v text;begin execute q into v;return v;exception when others then return null;end$$;

-- ── fixtures ────────────────────────────────────────────────────────────────────────────────
insert into auth.users(id,raw_user_meta_data) select ('c5100000-0000-4000-8000-0000000000'||lpad(n::text,2,'0'))::uuid,jsonb_build_object('full_name','TS user '||n) from generate_series(1,15) n;
-- 01 owner | 02 kasir A shift terbuka | 03 finance A | 04 admin online A | 05 kasir B shift terbuka | 06 admin A | 07 dokter A tanpa shift | 08 kasir A shift tutup hari ini
-- 14 staf cabang A DAN B tetapi shift terbuka hanya di B
-- 09 kasir A shift tutup kemarin | 10 staf A tanpa shift | 11 owner nonaktif | 12 staf A hanya shift klinik | 13 kasir A shift tutup 01:00 WIB hari ini
update profiles set role='OWNER',is_active=true where id=('c5100000-0000-4000-8000-000000000001')::uuid;
update profiles set role='STAFF',is_active=true where id in(('c5100000-0000-4000-8000-000000000002')::uuid,('c5100000-0000-4000-8000-000000000005')::uuid,('c5100000-0000-4000-8000-000000000008')::uuid,('c5100000-0000-4000-8000-000000000009')::uuid,('c5100000-0000-4000-8000-000000000010')::uuid,('c5100000-0000-4000-8000-000000000012')::uuid,('c5100000-0000-4000-8000-000000000013')::uuid,('c5100000-0000-4000-8000-000000000014')::uuid);
update profiles set role='FINANCE',is_active=true where id=('c5100000-0000-4000-8000-000000000003')::uuid;
update profiles set role='ADMIN_ONLINE',is_active=true where id=('c5100000-0000-4000-8000-000000000004')::uuid;
update profiles set role='ADMIN',is_active=true where id=('c5100000-0000-4000-8000-000000000006')::uuid;
update profiles set role='DOCTOR',is_active=true where id=('c5100000-0000-4000-8000-000000000007')::uuid;
update profiles set role='ADMIN_UMUM',is_active=true where id=('c5100000-0000-4000-8000-000000000015')::uuid;
update profiles set role='OWNER',is_active=false where id=('c5100000-0000-4000-8000-000000000011')::uuid;
insert into role_capabilities(role,all_branches,create_accounts) values('STAFF',false,false),('ADMIN_UMUM',false,false),('ADMIN',false,false),('FINANCE',false,false),('DOCTOR',false,false) on conflict(role) do update set all_branches=false;
-- Seperti hosted: STAFF tidak punya baris role_modules (hanya shift terbuka yang membuka pagar baca laporan); ADMIN punya modul pos.
insert into role_modules(role,module_id) values('ADMIN','pos'),('ADMIN_UMUM','pos') on conflict do nothing;
insert into branches(id,code,name,type) values('c5200000-0000-4000-8000-000000000001','TSA','TS petshop A','PETSHOP'),('c5200000-0000-4000-8000-000000000002','TSB','TS petshop B','PETSHOP');
insert into warehouses(id,branch_id,code,name,type) values('c5300000-0000-4000-8000-000000000001','c5200000-0000-4000-8000-000000000001','TSWA','TS gudang A','RETAIL'),
 ('c5300000-0000-4000-8000-000000000002','c5200000-0000-4000-8000-000000000002','TSWB','TS gudang B','RETAIL');
insert into user_branches(user_id,branch_id)
 select ('c5100000-0000-4000-8000-0000000000'||lpad(u::text,2,'0'))::uuid,b::uuid from (values(2,'c5200000-0000-4000-8000-000000000001'),(3,'c5200000-0000-4000-8000-000000000001'),(4,'c5200000-0000-4000-8000-000000000001'),
  (5,'c5200000-0000-4000-8000-000000000002'),(6,'c5200000-0000-4000-8000-000000000001'),(7,'c5200000-0000-4000-8000-000000000001'),(8,'c5200000-0000-4000-8000-000000000001'),(9,'c5200000-0000-4000-8000-000000000001'),
  (10,'c5200000-0000-4000-8000-000000000001'),(12,'c5200000-0000-4000-8000-000000000001'),(13,'c5200000-0000-4000-8000-000000000001'),
  (14,'c5200000-0000-4000-8000-000000000001'),(14,'c5200000-0000-4000-8000-000000000002'),(15,'c5200000-0000-4000-8000-000000000001')) v(u,b);
-- shift kasir
insert into cashier_shifts(id,branch_id,opened_by,shift_type,status,opened_at) values
 ('c5400000-0000-4000-8000-000000000002','c5200000-0000-4000-8000-000000000001','c5100000-0000-4000-8000-000000000002','petshop','open',now()),
 ('c5400000-0000-4000-8000-000000000005','c5200000-0000-4000-8000-000000000002','c5100000-0000-4000-8000-000000000005','petshop','open',now()),
 ('c5400000-0000-4000-8000-000000000012','c5200000-0000-4000-8000-000000000001','c5100000-0000-4000-8000-000000000012','klinik','open',now()),
 ('c5400000-0000-4000-8000-000000000014','c5200000-0000-4000-8000-000000000002','c5100000-0000-4000-8000-000000000014','petshop','open',now());
insert into cashier_shifts(id,branch_id,opened_by,shift_type,status,opened_at,closed_at,closing_balance,expected_cash,selisih) values
 ('c5400000-0000-4000-8000-000000000008','c5200000-0000-4000-8000-000000000001','c5100000-0000-4000-8000-000000000008','petshop','closed',now()-interval '3 hours',now(),0,0,0),
 ('c5400000-0000-4000-8000-000000000009','c5200000-0000-4000-8000-000000000001','c5100000-0000-4000-8000-000000000009','petshop','closed',now()-interval '1 day 3 hours',now()-interval '1 day',0,0,0),
 ('c5400000-0000-4000-8000-000000000013','c5200000-0000-4000-8000-000000000001','c5100000-0000-4000-8000-000000000013','petshop','closed',pg_temp.today()::timestamp at time zone 'Asia/Jakarta'-interval '2 hours',(pg_temp.today()::timestamp at time zone 'Asia/Jakarta')+interval '1 hour',0,0,0);
update accounting_locks set closed_until=null;
insert into coa_accounts(code,name,type,normal_balance,is_header,is_active) values('170001','Persediaan fiktif','ASET','D',false,true),('720010','Beban selisih fiktif','BEBAN','D',false,true),('810004','Pendapatan lain fiktif','PENDAPATAN','K',false,true) on conflict(code) do update set is_active=true,is_header=false;

create temp table it(code text primary key,id uuid);grant all on it to public;
create temp table ords(label text primary key,id uuid);grant all on ords to public;
create temp table cr(k text primary key,v text);grant all on cr to public;
create function pg_temp.iid(c text) returns uuid language sql as $$select id from it where code=c$$;
create function pg_temp.owner() returns text language sql as $$select 'c5100000-0000-4000-8000-000000000001'$$;
create function pg_temp.u(n int) returns text language sql as $$select ('c5100000-0000-4000-8000-0000000000'||lpad(n::text,2,'0'))$$;
create function pg_temp.wa() returns uuid language sql as $$select 'c5300000-0000-4000-8000-000000000001'::uuid$$;
create function pg_temp.wb() returns uuid language sql as $$select 'c5300000-0000-4000-8000-000000000002'::uuid$$;
create function pg_temp.ba() returns uuid language sql as $$select 'c5200000-0000-4000-8000-000000000001'::uuid$$;
create function pg_temp.bb() returns uuid language sql as $$select 'c5200000-0000-4000-8000-000000000002'::uuid$$;
create function pg_temp.st(k text,v text) returns void language sql as $$insert into cr values(k,v) on conflict(k) do update set v=excluded.v$$;
create function pg_temp.gv(k text) returns text language sql as $$select v from cr where cr.k=$1$$;
-- barang bermodal 100/unit dengan lapisan "lama"; harga jual 1000
create function pg_temp.mkl(c text,wh uuid,qty numeric,cost numeric default 100) returns void language plpgsql as $$begin
 insert into it values(c,gen_random_uuid());
 insert into public.items(id,code,name,unit,item_type,buy_price,sell_price) values(pg_temp.iid(c),'TS-'||c,'Barang '||c,'PCS','Persediaan',cost,1000);
 perform public.stock_in_fifo(wh,pg_temp.iid(c),qty,cost,'fixture','FX-'||c,pg_temp.today()-5,null);
 update public.stock_moves set created_at=now()-interval '10 days' where item_id=pg_temp.iid(c) and source='fixture';end$$;
-- perintah SO sebagian + simpan laporan sebagai Owner lewat RPC asli
create function pg_temp.ordp(label text,wh uuid,codes text[]) returns void language plpgsql as $$
declare o uuid:=gen_random_uuid();c text;begin
 insert into public.opname_orders(id,no_opname,warehouse_id,penanggung_jawab,created_at) values(o,'OPO.TS.'||label,wh,'Penghitung fiktif',now()-interval '2 days');
 insert into ords values(label,o);
 foreach c in array codes loop insert into public.opname_order_items(order_id,item_id) values(o,pg_temp.iid(c));end loop;end$$;
create function pg_temp.cnt(counts jsonb) returns jsonb language sql as $$select coalesce(jsonb_object_agg(pg_temp.iid(k)::text,v),'{}'::jsonb) from jsonb_each(counts) e(k,v)$$;
create function pg_temp.simpan(label text,counts jsonb,d date) returns void language plpgsql as $$begin
 perform pg_temp.as_(pg_temp.owner());
 perform public.simpan_opname_laporan((select id from ords where ords.label=$1),d,pg_temp.cnt(counts));end$$;
-- panggilan RPC sebagai peran klien (authenticated): 'OK|<jsonb>' atau 'ERR|<sqlstate>|<pesan>'; efek dibatalkan
create function pg_temp.rpr(stmt text,uid text) returns text language plpgsql as $$
declare v text;s text;begin
 perform pg_temp.as_(uid);
 begin set local role authenticated;execute 'select ('||stmt||')::text' into v;reset role;raise exception 'TRY_OK';
 exception when others then get stacked diagnostics s=returned_sqlstate;reset role;return case when sqlerrm='TRY_OK' then 'OK|'||coalesce(v,'') else 'ERR|'||s||'|'||sqlerrm end;end;end$$;
create function pg_temp.j(t text) returns jsonb language sql as $$select case when t like 'OK|%' and substr(t,4) ~ '^[\[{]' then substr(t,4)::jsonb end$$;
create function pg_temp.rs(uid text,br uuid,d date,lim int default 10) returns text language sql as $$
 select pg_temp.rpr(format('public.ringkasan_so_parsial_tutup_shift(%L,%L,%s)',br,d,coalesce(lim::text,'null')),uid)$$;
create function pg_temp.anon_call(stmt text) returns text language plpgsql as $$declare v text;begin begin set local role anon;execute 'select ('||stmt||')::text' into v;reset role;return 'OK|'||v;exception when others then reset role;return 'ERR|'||sqlerrm;end;end$$;
create function pg_temp.dbmap() returns jsonb language plpgsql as $$
declare r record;m jsonb:='{}';v text;begin
 for r in select n.nspname s,c.relname t from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' and n.nspname in('public','clinic_private') order by 1,2 loop
  execute format('select md5(coalesce(string_agg(x::text,''|'' order by x::text),'''')) from %I.%I x',r.s,r.t) into v;
  m:=m||jsonb_build_object(r.s||'.'||r.t,v);
 end loop;return m;end$$;
create temp table maps(k text primary key,v jsonb);grant all on maps to public;

-- laporan (semua oleh Owner lewat RPC asli); barang modal 100, jual 1000
do $$begin
 perform pg_temp.mkl('i1',pg_temp.wa(),10);perform pg_temp.mkl('i2',pg_temp.wa(),5);perform pg_temp.mkl('i3',pg_temp.wa(),4);perform pg_temp.mkl('i4',pg_temp.wa(),6);perform pg_temp.mkl('i5',pg_temp.wa(),3);
 perform pg_temp.mkl('i6',pg_temp.wa(),8);perform pg_temp.mkl('i7',pg_temp.wa(),9);perform pg_temp.mkl('i8',pg_temp.wa(),7);perform pg_temp.mkl('i9',pg_temp.wb(),12);
 perform pg_temp.mkl('i10',pg_temp.wa(),20);
 perform pg_temp.ordp('la1',pg_temp.wa(),array['i1','i2','i3']);perform pg_temp.ordp('la2',pg_temp.wa(),array['i4','i5']);perform pg_temp.ordp('la3',pg_temp.wa(),array['i6']);
 perform pg_temp.ordp('la4',pg_temp.wa(),array['i7']);perform pg_temp.ordp('la5',pg_temp.wa(),array['i8']);perform pg_temp.ordp('lb1',pg_temp.wb(),array['i9']);
 perform pg_temp.ordp('la6',pg_temp.wa(),array['i10']);
end$$;
-- la1: i1 10->7 (kurang 3), i2 5->8 (lebih 3), i3 4->4 | la2: i4 6->5 (kurang 1), i5 belum dihitung | la3: i6 8->6 (kurang 2) lalu BATAL
-- la4: i7 9->7 (kurang 2) lalu Owner ubah ke 8 (kurang 1, revisi 2) | la5: kemarin, i8 7->6 | lb1: cabang B, i9 12->8 | la6: hari ini TETAPI belum disimpan (tidak ada laporan)
select pg_temp.simpan('la1','{"i1":7,"i2":8,"i3":4}'::jsonb,pg_temp.today());
select pg_temp.simpan('la2','{"i4":5}'::jsonb,pg_temp.today());
select pg_temp.simpan('la3','{"i6":6}'::jsonb,pg_temp.today());
select pg_temp.simpan('la4','{"i7":7}'::jsonb,pg_temp.today());
select pg_temp.simpan('la5','{"i8":6}'::jsonb,pg_temp.today()-1);
select pg_temp.simpan('lb1','{"i9":8}'::jsonb,pg_temp.today());
do $$declare l3 uuid;l4 uuid;begin
 select id into l3 from public.opname_laporan where order_id=(select id from ords where label='la3');
 select id into l4 from public.opname_laporan where order_id=(select id from ords where label='la4');
 perform pg_temp.as_(pg_temp.owner());
 perform public.batalkan_opname_laporan(l3,'Salah hitung, uji batal');
 perform public.ubah_opname_laporan(l4,jsonb_build_object(pg_temp.iid('i7')::text,8),'Hitung ulang rak, ternyata 8');
end$$;
-- Perbaikan tinjauan independen (MAJOR-1): laporan dihitung bila tanggalnya = hari yang diminta ATAU disimpan pada hari itu (WIB), supaya tanggal yang diketik penghitung tidak menyembunyikan minus.
-- la5 sengaja dipasang "disimpan kemarin siang WIB" (laporan biasa kemarin) supaya angka cabang A di atas tetap persis; kasus tanggal-beda ada di cabang C (lc1..lc6).
create function pg_temp.wc() returns uuid language sql as $$select 'c5300000-0000-4000-8000-000000000003'::uuid$$;
create function pg_temp.bc() returns uuid language sql as $$select 'c5200000-0000-4000-8000-000000000003'::uuid$$;
create function pg_temp.dibuat(label text,ts timestamptz) returns void language plpgsql as $$begin
 perform pg_temp.as_(pg_temp.owner());
 alter table public.opname_laporan disable trigger opname_laporan_guard; -- hanya uji: menaruh waktu simpan di masa lalu (dibatalkan oleh rollback berkas ini)
 update public.opname_laporan set dibuat_at=ts where order_id=(select id from ords where ords.label=$1);
 alter table public.opname_laporan enable trigger opname_laporan_guard;end$$;
select pg_temp.dibuat('la5',((pg_temp.today()-1)::timestamp+interval '12 hours') at time zone 'Asia/Jakarta');
insert into auth.users(id,raw_user_meta_data) select ('c5100000-0000-4000-8000-0000000000'||lpad(n::text,2,'0'))::uuid,jsonb_build_object('full_name','TS user '||n) from generate_series(16,17) n;
update profiles set role='STAFF',is_active=true where id in(('c5100000-0000-4000-8000-000000000016')::uuid,('c5100000-0000-4000-8000-000000000017')::uuid);
insert into branches(id,code,name,type) values('c5200000-0000-4000-8000-000000000003','TSC','TS petshop C','PETSHOP');
insert into warehouses(id,branch_id,code,name,type) values('c5300000-0000-4000-8000-000000000003','c5200000-0000-4000-8000-000000000003','TSWC','TS gudang C','RETAIL');
insert into user_branches(user_id,branch_id) values('c5100000-0000-4000-8000-000000000016','c5200000-0000-4000-8000-000000000003'),('c5100000-0000-4000-8000-000000000017','c5200000-0000-4000-8000-000000000003');
insert into cashier_shifts(id,branch_id,opened_by,shift_type,status,opened_at) values('c5400000-0000-4000-8000-000000000016','c5200000-0000-4000-8000-000000000003','c5100000-0000-4000-8000-000000000016','petshop','open',now());
insert into cashier_shifts(id,branch_id,opened_by,shift_type,status,opened_at,closed_at,closing_balance,expected_cash,selisih) values
 ('c5400000-0000-4000-8000-000000000017','c5200000-0000-4000-8000-000000000003','c5100000-0000-4000-8000-000000000017','petshop','closed',((pg_temp.today()-1)::timestamp+interval '10 hours') at time zone 'Asia/Jakarta',((pg_temp.today()-1)::timestamp+interval '20 hours') at time zone 'Asia/Jakarta',0,0,0);
-- cabang C (hari ini = T). Semua kurang dari stok sistem, modal 100 / jual 1000:
--  lc1 disimpan HARI INI dengan tanggal T-6 (kurang 10) | lc2 disimpan KEMARIN dengan tanggal T (kurang 2) | lc3 disimpan hari ini dengan tanggal T: kedua syarat benar, dihitung SEKALI (kurang 1)
--  lc4 disimpan tepat 00:00:00 WIB hari ini, tanggal T-3 (kurang 3) | lc5 disimpan 23:59:59 WIB kemarin, tanggal T-3 (kurang 5) | lc6 disimpan hari ini tanggal T-5 lalu BATAL (kurang 4)
do $$begin
 perform pg_temp.mkl('i11',pg_temp.wc(),20);perform pg_temp.mkl('i12',pg_temp.wc(),5);perform pg_temp.mkl('i13',pg_temp.wc(),4);perform pg_temp.mkl('i14',pg_temp.wc(),6);perform pg_temp.mkl('i15',pg_temp.wc(),8);perform pg_temp.mkl('i16',pg_temp.wc(),9);
 perform pg_temp.ordp('lc1',pg_temp.wc(),array['i11']);perform pg_temp.ordp('lc2',pg_temp.wc(),array['i12']);perform pg_temp.ordp('lc3',pg_temp.wc(),array['i13']);
 perform pg_temp.ordp('lc4',pg_temp.wc(),array['i14']);perform pg_temp.ordp('lc5',pg_temp.wc(),array['i15']);perform pg_temp.ordp('lc6',pg_temp.wc(),array['i16']);
end$$;
select pg_temp.simpan('lc1','{"i11":10}'::jsonb,pg_temp.today()-6);
select pg_temp.simpan('lc2','{"i12":3}'::jsonb,pg_temp.today());
select pg_temp.simpan('lc3','{"i13":3}'::jsonb,pg_temp.today());
select pg_temp.simpan('lc4','{"i14":3}'::jsonb,pg_temp.today()-3);
select pg_temp.simpan('lc5','{"i15":3}'::jsonb,pg_temp.today()-3);
select pg_temp.simpan('lc6','{"i16":5}'::jsonb,pg_temp.today()-5);
do $$declare l6 uuid;begin
 select id into l6 from public.opname_laporan where order_id=(select id from ords where label='lc6');
 perform pg_temp.as_(pg_temp.owner());perform public.batalkan_opname_laporan(l6,'Salah hitung, uji batal');
end$$;
select pg_temp.dibuat('lc2',((pg_temp.today()-1)::timestamp+interval '12 hours') at time zone 'Asia/Jakarta');
select pg_temp.dibuat('lc4',pg_temp.today()::timestamp at time zone 'Asia/Jakarta');
select pg_temp.dibuat('lc5',(pg_temp.today()::timestamp at time zone 'Asia/Jakarta')-interval '1 second');
select pg_temp.st('map0',(select md5(pg_temp.dbmap()::text)));

-- ═════════ S0 objek dan ACL ═════════
select pg_temp.ok(pg_temp.qb($q$select count(*)=1 from pg_proc p where p.oid='public.ringkasan_so_parsial_tutup_shift(uuid,date,integer)'::regprocedure and p.prosecdef and p.provolatile='s' and array_to_string(p.proconfig,',') like '%search_path=""%'$q$),'S0 fungsi ada: SECURITY DEFINER, STABLE (tidak bisa menulis), search_path kosong');
select pg_temp.ok(pg_temp.qb($q$select has_function_privilege('authenticated',p.oid,'EXECUTE') and not has_function_privilege('anon',p.oid,'EXECUTE') and not has_function_privilege('service_role',p.oid,'EXECUTE') and not has_function_privilege('public',p.oid,'EXECUTE') from pg_proc p where p.oid='public.ringkasan_so_parsial_tutup_shift(uuid,date,integer)'::regprocedure$q$),'S0 EXECUTE hanya authenticated (anon, service_role, public tidak)');
select pg_temp.ok(pg_temp.qb($q$select position('admin_online_private.deny_admin_online' in p.prosrc)>0 and p.prosrc !~* '\m(insert|update|delete)\s' from pg_proc p where p.oid='public.ringkasan_so_parsial_tutup_shift(uuid,date,integer)'::regprocedure$q$),'S0 memanggil deny_admin_online dan tidak berisi tulis apa pun');

-- ═════════ S1 isi: cabang A hari ini ═════════
select pg_temp.st('own',pg_temp.rs(pg_temp.owner(),pg_temp.ba(),pg_temp.today()));
select pg_temp.ok(pg_temp.gv('own') like 'OK|%' and (pg_temp.j(pg_temp.gv('own'))->>'total_laporan')='3','S1 Owner: 3 laporan aktif hari ini di cabang A ['||left(coalesce(pg_temp.gv('own'),''),80)||']');
select pg_temp.ok((select array_agg(b->>'no_bukti' order by b->>'no_bukti') from jsonb_array_elements(pg_temp.j(pg_temp.gv('own'))->'baris') b)
  =(select array_agg(l.no_bukti order by l.no_bukti) from public.opname_laporan l where l.order_id in(select id from ords where label in('la1','la2','la4'))),'S1 daftar = la1, la2, la4 saja (batal, kemarin, cabang B, dan belum disimpan tidak ikut)');
select pg_temp.ok((pg_temp.j(pg_temp.gv('own'))#>>'{total,jumlah_minus}')='3' and (pg_temp.j(pg_temp.gv('own'))#>>'{total,qty_minus}')='5' and (pg_temp.j(pg_temp.gv('own'))#>>'{total,jumlah_plus}')='1' and (pg_temp.j(pg_temp.gv('own'))#>>'{total,qty_plus}')='3'
  and (pg_temp.j(pg_temp.gv('own'))#>>'{total,jumlah_dihitung}')='5' and (pg_temp.j(pg_temp.gv('own'))#>>'{total,jumlah_barang}')='6','S1 total hitungan: kurang 3 barang/5 pcs, lebih 1 barang/3 pcs, dihitung 5 dari 6 (hitung tangan)');
select pg_temp.ok((select (b->'ringkasan'->>'qty_minus')='1' and (b->'ringkasan'->>'jumlah_minus')='1' from jsonb_array_elements(pg_temp.j(pg_temp.gv('own'))->'baris') b where b->>'no_bukti'=(select no_bukti from public.opname_laporan where order_id=(select id from ords where label='la4')))
  and (select count(*) from jsonb_array_elements(pg_temp.j(pg_temp.gv('own'))->'baris') b where b->>'no_bukti'=(select no_bukti from public.opname_laporan where order_id=(select id from ords where label='la4')))=1,'S1 laporan yang direvisi dihitung SEKALI dengan isi revisi terakhir (kurang 1, bukan 2)');
select pg_temp.ok((select (r.m,r.p,r.n)=((pg_temp.j(pg_temp.gv('own'))#>>'{nilai,jual_minus}')::numeric,(pg_temp.j(pg_temp.gv('own'))#>>'{nilai,jual_plus}')::numeric,(pg_temp.j(pg_temp.gv('own'))#>>'{nilai,jual_neto}')::numeric)
   from (select coalesce(sum(i.nilai_jual) filter (where i.selisih<0),0) m,coalesce(sum(i.nilai_jual) filter (where i.selisih>0),0) p,coalesce(sum(i.nilai_jual),0) n
         from public.opname_laporan_items i join public.opname_laporan l on true join public.opname_laporan_revisi r on r.id=i.revisi_id and r.laporan_id=l.id and r.revisi=l.revisi_terakhir
         where l.status='aktif' and l.tanggal=pg_temp.today() and l.warehouse_id=pg_temp.wa()) r)
  and (pg_temp.j(pg_temp.gv('own'))#>>'{nilai,jual_minus}')::numeric=-5000 and (pg_temp.j(pg_temp.gv('own'))#>>'{nilai,jual_plus}')::numeric=3000 and (pg_temp.j(pg_temp.gv('own'))#>>'{nilai,jual_neto}')::numeric=-2000,
  'S1 total NILAI JUAL = jumlah baris barang laporan aktif revisi terakhir: kurang -5000 (5 pcs x 1000), lebih 3000, neto -2000 (dihitung tangan dan oleh jumlah baris)');
select pg_temp.ok((select array_agg(k order by k) from jsonb_object_keys(pg_temp.j(pg_temp.gv('own'))->'nilai') k)=array['jual_minus','jual_neto','jual_plus']::text[],'S1 nilai hanya berisi jual_minus, jual_neto, jual_plus');
select pg_temp.ok((select array_agg(k order by k) from jsonb_object_keys(pg_temp.j(pg_temp.gv('own'))) k)=array['baris','nilai','total','total_laporan']::text[],'S1 jawaban hanya berisi total_laporan, total, nilai, baris (tanpa nilai_terlihat atau kunci lain)');
-- MODAL / HPP tidak ada di mana pun dalam jawaban, untuk peran mana pun
select pg_temp.ok(pg_temp.gv('own') !~* '(hpp|modal|harga|nilai_jual|buy_price)' and pg_temp.rs(pg_temp.u(2),pg_temp.ba(),pg_temp.today()) !~* '(hpp|modal|harga|nilai_jual|buy_price)' and pg_temp.rs(pg_temp.u(3),pg_temp.ba(),pg_temp.today()) !~* '(hpp|modal|harga|nilai_jual|buy_price)','S1 TIDAK ADA modal/HPP/harga dalam jawaban (Owner, Finance, kasir)');
select pg_temp.ok(position('hpp' in lower(p.prosrc))=0 and position('buy_price' in lower(p.prosrc))=0 and position('modal' in lower(p.prosrc))=0 and position('unit_cost' in lower(p.prosrc))=0 and position('stock_layers' in lower(p.prosrc))=0,'S1 kode fungsi tidak menyebut hpp, modal, buy_price, unit_cost, atau lapisan stok (tidak membaca biaya sama sekali)') from pg_proc p where p.oid=to_regprocedure('public.ringkasan_so_parsial_tutup_shift(uuid,date,integer)');
-- tanpa modal/harga per barang atau Rupiah per laporan
select pg_temp.ok(not exists(select 1 from jsonb_array_elements(pg_temp.j(pg_temp.gv('own'))->'baris') b where b ? 'ringkasan_nilai' or b ? 'nilai')
  and not exists(select 1 from jsonb_array_elements(pg_temp.j(pg_temp.gv('own'))->'baris') b,jsonb_array_elements(b->'barang') x where (select array_agg(k order by k) from jsonb_object_keys(x) k)<>array['kode','nama','satuan','selisih'])
  and pg_temp.gv('own') !~ '(nilai_hpp|hpp_satuan|harga_jual|nilai_jual|hpp_sumber)','S1 tidak ada Rupiah per laporan dan tidak ada nilai per barang (barang: hanya kode, nama, satuan, selisih)');
select pg_temp.ok((select jsonb_agg(x->>'nama' order by x->>'nama') from jsonb_array_elements(pg_temp.j(pg_temp.gv('own'))->'baris') b,jsonb_array_elements(b->'barang') x)::text='["Barang i1", "Barang i2", "Barang i4", "Barang i7"]','S1 barang yang selisih tercantum dengan nama (barang yang sama/belum dihitung tidak)');

-- ═════════ S2 peran dan isi sama (keputusan pemilik: kasir juga melihat total Rupiah) ═════════
select pg_temp.ok(pg_temp.j(pg_temp.rs(pg_temp.u(3),pg_temp.ba(),pg_temp.today()))=pg_temp.j(pg_temp.gv('own')),'S2 FINANCE cabang A: jawaban sama dengan Owner');
select pg_temp.ok(pg_temp.j(pg_temp.rs(pg_temp.u(6),pg_temp.ba(),pg_temp.today()))=pg_temp.j(pg_temp.gv('own')),'S2 ADMIN (modul pos) cabang A: jawaban sama dengan Owner');
select pg_temp.ok(pg_temp.j(pg_temp.rs(pg_temp.u(15),pg_temp.ba(),pg_temp.today()))=pg_temp.j(pg_temp.gv('own')),'S2 ADMIN_UMUM (peran setingkat admin, modul pos): jawaban sama dengan Owner');
select pg_temp.ok(pg_temp.j(pg_temp.rs(pg_temp.u(2),pg_temp.ba(),pg_temp.today()))=pg_temp.j(pg_temp.gv('own')),'S2 KASIR (shift terbuka) cabang sendiri hari ini: jawaban SAMA dengan Owner, termasuk total nilai jual');
select pg_temp.ok((pg_temp.j(pg_temp.rs(pg_temp.u(2),pg_temp.ba(),pg_temp.today()))#>>'{nilai,jual_minus}')::numeric=-5000,'S2 kasir menerima total NILAI JUAL kurang Rp5.000 (keputusan pemilik 7 Des 2026; tanpa modal)');
select pg_temp.ok(pg_temp.j(pg_temp.rs(pg_temp.u(8),pg_temp.ba(),pg_temp.today()))=pg_temp.j(pg_temp.gv('own')),'S2 KASIR yang shiftnya sudah DITUTUP hari ini (layar sesudah tutup): jawaban sama');
select pg_temp.ok(pg_temp.j(pg_temp.rs(pg_temp.u(13),pg_temp.ba(),pg_temp.today()))=pg_temp.j(pg_temp.gv('own')),'S2 batas hari WIB: shift ditutup 01:00 WIB (= kemarin menurut UTC) dihitung hari ini (WIB)');
select pg_temp.ok(pg_temp.rs(pg_temp.u(13),pg_temp.ba(),pg_temp.today()-1) like 'ERR|42501|%','S2 batas hari WIB: tanggal UTC (kemarin) ditolak untuk shift itu');

-- ═════════ S3 penolakan ═════════
select pg_temp.ok(pg_temp.rs(pg_temp.u(2),pg_temp.bb(),pg_temp.today()) like 'ERR|42501|%','S3 kasir cabang A meminta cabang B: ditolak');
select pg_temp.ok(pg_temp.rs(pg_temp.u(2),pg_temp.ba(),pg_temp.today()-1) like 'ERR|42501|%' and pg_temp.rs(pg_temp.u(2),pg_temp.ba(),pg_temp.today()+1) like 'ERR|42501|%','S3 kasir shift terbuka meminta kemarin / besok: ditolak (hanya hari ini)');
select pg_temp.ok(pg_temp.rs(pg_temp.u(8),pg_temp.ba(),pg_temp.today()-1) like 'ERR|42501|%','S3 kasir shift tutup hari ini meminta kemarin: ditolak');
select pg_temp.ok(pg_temp.rs(pg_temp.u(9),pg_temp.ba(),pg_temp.today()) like 'ERR|42501|%' and pg_temp.rs(pg_temp.u(9),pg_temp.ba(),pg_temp.today()-1) like 'OK|%','S3 kasir shift tutup KEMARIN: tanggal tutup shiftnya boleh, hari ini ditolak');
select pg_temp.ok((pg_temp.j(pg_temp.rs(pg_temp.u(9),pg_temp.ba(),pg_temp.today()-1))->>'total_laporan')='1','S3 isi kemarin: satu laporan (la5)');
select pg_temp.ok(pg_temp.rs(pg_temp.u(5),pg_temp.ba(),pg_temp.today()) like 'ERR|42501|%' and (pg_temp.j(pg_temp.rs(pg_temp.u(5),pg_temp.bb(),pg_temp.today()))->>'total_laporan')='1','S3 kasir cabang B: cabang A ditolak, cabang B hanya laporan B (1)');
select pg_temp.ok(pg_temp.rs(pg_temp.u(10),pg_temp.ba(),pg_temp.today()) like 'ERR|42501|%','S3 staf tanpa shift: ditolak');
select pg_temp.ok(pg_temp.rs(pg_temp.u(7),pg_temp.ba(),pg_temp.today()) like 'ERR|42501|%','S3 dokter tanpa shift: ditolak');
select pg_temp.ok(pg_temp.rs(pg_temp.u(12),pg_temp.ba(),pg_temp.today()) like 'ERR|42501|%','S3 staf yang hanya punya shift KLINIK: ditolak');
select pg_temp.ok(pg_temp.rs(pg_temp.u(4),pg_temp.ba(),pg_temp.today()) like 'ERR|%','S3 Admin Online: ditolak');
select pg_temp.ok(pg_temp.rs(pg_temp.u(11),pg_temp.ba(),pg_temp.today()) like 'ERR|42501|%','S3 Owner nonaktif: ditolak');
select pg_temp.ok(pg_temp.anon_call(format('public.ringkasan_so_parsial_tutup_shift(%L,%L,10)',pg_temp.ba(),pg_temp.today())) like 'ERR|%','S3 anon: ditolak');
select pg_temp.ok((select pg_temp.rpr(format('public.ringkasan_so_parsial_tutup_shift(%L,%L,10)',pg_temp.ba(),pg_temp.today()),'00000000-0000-4000-8000-000000000999')) like 'ERR|42501|%','S3 pengguna tanpa profil: ditolak');
select pg_temp.ok(pg_temp.rs(pg_temp.u(14),pg_temp.ba(),pg_temp.today()) like 'ERR|42501|%' and pg_temp.rs(pg_temp.u(14),pg_temp.bb(),pg_temp.today()) like 'OK|%','S3 staf yang berhak di dua cabang tetapi shift terbukanya hanya di B: cabang A ditolak, cabang B boleh');
-- peran klien (authenticated) dengan klaim jwt role BUKAN authenticated tetapi sub Owner sah: ditolak oleh fungsi sendiri
create function pg_temp.rs_klaim(role_ text) returns text language plpgsql as $$declare v text;begin
 perform set_config('request.jwt.claim.sub',pg_temp.owner(),true);perform set_config('request.jwt.claims',format('{"role":"%s"}',role_),true);
 begin set local role authenticated;execute format('select public.ringkasan_so_parsial_tutup_shift(%L,%L,10)::text',pg_temp.ba(),pg_temp.today()) into v;reset role;return 'OK|'||left(v,20);
 exception when others then reset role;return 'ERR|'||sqlerrm;end;end$$;
select pg_temp.ok(pg_temp.rs_klaim('authenticated') like 'OK|%' and pg_temp.rs_klaim('service_role') like 'ERR|Akses ringkasan SO parsial ditolak' and pg_temp.rs_klaim('anon') like 'ERR|Akses ringkasan SO parsial ditolak','S3 klaim jwt role service_role / anon dengan sub Owner sah: ditolak (hanya role authenticated)');
-- ADMIN tanpa modul pos dan tanpa shift: pagar baca #664 menolak (perubahan role_modules dibatalkan di sub-blok)
create function pg_temp.admin_tanpa_pos() returns text language plpgsql as $$declare r text;begin
 begin
  set local session_replication_role=replica; -- melewati pagar perubahan akses hanya untuk uji ini (dibatalkan oleh sub-blok)
  delete from role_modules where role='ADMIN' and module_id='pos';
  insert into role_modules(role,module_id) values('ADMIN','kas-bank') on conflict do nothing;
  r:=pg_temp.rs(pg_temp.u(6),pg_temp.ba(),pg_temp.today());
  raise exception 'SUB|%',r;
 exception when others then return sqlerrm;end;end$$;
select pg_temp.ok(pg_temp.admin_tanpa_pos() like 'SUB|ERR|42501|%','S3 ADMIN yang modul pos-nya dicabut (tanpa shift): ditolak (pagar baca #664 tetap berlaku untuk peran penuh)');
-- batas hari WIB di kode: hari ini dihitung memakai Asia/Jakarta (waktu uji tidak bisa dibuat melewati tengah malam UTC)
select pg_temp.ok(pg_temp.qb($q$select p.prosrc ~ 'v_today date:=\(now\(\) at time zone ''Asia/Jakarta''\)::date' and p.prosrc !~ 'at time zone ''UTC''' from pg_proc p where p.oid='public.ringkasan_so_parsial_tutup_shift(uuid,date,integer)'::regprocedure$q$),'S3 hari ini dihitung menurut Asia/Jakarta (periksa kode: tidak ada zona UTC)');
select pg_temp.ok(pg_temp.rs(pg_temp.u(3),pg_temp.bb(),pg_temp.today()) like 'ERR|42501|%' and pg_temp.rs(pg_temp.u(6),pg_temp.bb(),pg_temp.today()) like 'ERR|42501|%','S3 FINANCE dan ADMIN dibatasi jangkauan cabangnya: cabang B ditolak');
select pg_temp.ok(pg_temp.rpr(format('public.ringkasan_so_parsial_tutup_shift(null,%L,10)',pg_temp.today()),pg_temp.owner()) like 'ERR|42501|%' and pg_temp.rpr(format('public.ringkasan_so_parsial_tutup_shift(%L,null,10)',pg_temp.ba()),pg_temp.owner()) like 'ERR|42501|%','S3 cabang atau tanggal kosong: ditolak');
select pg_temp.ok(pg_temp.rs(pg_temp.owner(),'c5200000-0000-4000-8000-0000000000ff'::uuid,pg_temp.today()) like 'ERR|%' or (pg_temp.j(pg_temp.rs(pg_temp.owner(),'c5200000-0000-4000-8000-0000000000ff'::uuid,pg_temp.today()))->>'total_laporan')='0','S3 cabang yang tidak ada: tidak membocorkan apa pun (ditolak atau kosong)');

-- ═════════ S4 hari kosong, batas daftar, cabang lain ═════════
select pg_temp.ok((pg_temp.j(pg_temp.rs(pg_temp.owner(),pg_temp.ba(),pg_temp.today()-30))->>'total_laporan')='0' and jsonb_array_length(pg_temp.j(pg_temp.rs(pg_temp.owner(),pg_temp.ba(),pg_temp.today()-30))->'baris')=0
  and (pg_temp.j(pg_temp.rs(pg_temp.owner(),pg_temp.ba(),pg_temp.today()-30))#>>'{total,qty_minus}')='0' and (pg_temp.j(pg_temp.rs(pg_temp.owner(),pg_temp.ba(),pg_temp.today()-30))#>>'{nilai,jual_minus}')='0','S4 hari tanpa laporan: 0 laporan, daftar kosong, total nol (bukan galat)');
select pg_temp.ok(jsonb_array_length(pg_temp.j(pg_temp.rs(pg_temp.owner(),pg_temp.ba(),pg_temp.today(),1))->'baris')=1 and (pg_temp.j(pg_temp.rs(pg_temp.owner(),pg_temp.ba(),pg_temp.today(),1))->>'total_laporan')='3'
  and pg_temp.j(pg_temp.rs(pg_temp.owner(),pg_temp.ba(),pg_temp.today(),1))->'total'=pg_temp.j(pg_temp.gv('own'))->'total' and pg_temp.j(pg_temp.rs(pg_temp.owner(),pg_temp.ba(),pg_temp.today(),1))->'nilai'=pg_temp.j(pg_temp.gv('own'))->'nilai','S4 p_limit=1: 1 baris, tetapi jumlah laporan dan total tetap seluruh hari');
select pg_temp.ok((pg_temp.j(pg_temp.rs(pg_temp.owner(),pg_temp.ba(),pg_temp.today(),1))->'baris'->0->>'no_bukti')=(select max(l.no_bukti) from public.opname_laporan l where l.order_id in(select id from ords where label in('la1','la2','la4'))),'S4 yang paling baru dulu (nomor bukti terbesar)');
select pg_temp.ok(jsonb_array_length(pg_temp.j(pg_temp.rs(pg_temp.owner(),pg_temp.ba(),pg_temp.today(),0))->'baris')=1 and jsonb_array_length(pg_temp.j(pg_temp.rs(pg_temp.owner(),pg_temp.ba(),pg_temp.today(),null))->'baris')=3,'S4 p_limit 0 dibulatkan ke 1; kosong = 10');
select pg_temp.ok((pg_temp.j(pg_temp.rs(pg_temp.owner(),pg_temp.bb(),pg_temp.today()))->>'total_laporan')='1' and (pg_temp.j(pg_temp.rs(pg_temp.owner(),pg_temp.bb(),pg_temp.today()))#>>'{total,qty_minus}')='4','S4 cabang B hanya laporan B (kurang 4)');

-- ═════════ S6 tanggal yang diketik penghitung tidak boleh menyembunyikan minus (perbaikan MAJOR-1): dihitung bila tanggal = hari itu ATAU disimpan pada hari itu (WIB) ═════════
create function pg_temp.nb(label text) returns text language sql as $$select l.no_bukti from public.opname_laporan l where l.order_id=(select id from ords where ords.label=$1)$$;
create function pg_temp.dafnb(r text) returns text[] language sql as $$select coalesce(array_agg(b->>'no_bukti' order by b->>'no_bukti'),'{}') from jsonb_array_elements(pg_temp.j(r)->'baris') b$$;
create function pg_temp.nbs(labels text[]) returns text[] language sql as $$select coalesce(array_agg(pg_temp.nb(x) order by pg_temp.nb(x)),'{}') from unnest(labels) x$$;
select pg_temp.st('c_own',pg_temp.rs(pg_temp.owner(),pg_temp.bc(),pg_temp.today()));
select pg_temp.ok(pg_temp.dafnb(pg_temp.gv('c_own'))=pg_temp.nbs(array['lc1','lc2','lc3','lc4']) and (pg_temp.j(pg_temp.gv('c_own'))->>'total_laporan')='4','S6 banner hari ini cabang C = lc1 (tanggal -6 hari, disimpan hari ini), lc2 (disimpan kemarin, tanggal hari ini), lc3 (kedua syarat), lc4 (00:00:00 WIB); batal (lc6) dan lc5 (23:59:59 WIB kemarin) tidak ikut ['||left(coalesce(pg_temp.gv('c_own'),''),60)||']');
select pg_temp.ok((pg_temp.j(pg_temp.gv('c_own'))#>>'{total,qty_minus}')='16' and (pg_temp.j(pg_temp.gv('c_own'))#>>'{total,jumlah_minus}')='4' and (pg_temp.j(pg_temp.gv('c_own'))#>>'{nilai,jual_minus}')::numeric=-16000 and (pg_temp.j(pg_temp.gv('c_own'))#>>'{nilai,jual_neto}')::numeric=-16000,'S6 total hari ini cabang C: kurang 16 pcs (10+2+1+3), 4 barang, nilai jual -Rp16.000 (hitung tangan); laporan lc3 yang memenuhi KEDUA syarat dihitung sekali');
select pg_temp.ok((select count(*) from jsonb_array_elements(pg_temp.j(pg_temp.gv('c_own'))->'baris') b where b->>'no_bukti'=pg_temp.nb('lc3'))=1 and (select count(*) from jsonb_array_elements(pg_temp.j(pg_temp.gv('c_own'))->'baris') b where b->>'no_bukti'=pg_temp.nb('lc1'))=1,'S6 tidak ada hitungan ganda: lc3 (tanggal hari ini DAN disimpan hari ini) satu baris; lc1 satu baris');
select pg_temp.ok(pg_temp.j(pg_temp.rs(pg_temp.u(16),pg_temp.bc(),pg_temp.today()))=pg_temp.j(pg_temp.gv('c_own')),'S6 kasir dengan shift terbuka cabang C melihat jawaban yang SAMA dengan Owner: minus dengan tanggal -6 hari yang disimpan hari ini tidak tersembunyi');
select pg_temp.ok((select (b->'ringkasan'->>'qty_minus')='10' and (b->>'tanggal')::date=pg_temp.today()-6 from jsonb_array_elements(pg_temp.j(pg_temp.gv('c_own'))->'baris') b where b->>'no_bukti'=pg_temp.nb('lc1')),'S6 baris lc1 membawa tanggal laporan aslinya (hari ini -6) dan kurang 10 pcs');
select pg_temp.st('c_m1',pg_temp.rs(pg_temp.owner(),pg_temp.bc(),pg_temp.today()-1));
select pg_temp.ok(pg_temp.dafnb(pg_temp.gv('c_m1'))=pg_temp.nbs(array['lc2','lc5']) and (pg_temp.j(pg_temp.gv('c_m1'))#>>'{total,qty_minus}')='7' and (pg_temp.j(pg_temp.gv('c_m1'))#>>'{nilai,jual_minus}')::numeric=-7000,'S6 kemarin cabang C = lc2 (disimpan kemarin siang) dan lc5 (23:59:59 WIB kemarin): kurang 7 pcs, nilai jual -Rp7.000; lc4 (00:00:00 WIB hari ini) tidak ikut');
select pg_temp.ok(pg_temp.j(pg_temp.rs(pg_temp.u(17),pg_temp.bc(),pg_temp.today()-1))=pg_temp.j(pg_temp.gv('c_m1')) and pg_temp.rs(pg_temp.u(17),pg_temp.bc(),pg_temp.today()) like 'ERR|42501|%','S6 kasir shift tutup kemarin: melihat kemarin sama dengan Owner, hari ini tetap ditolak (pagar kasir tidak berubah)');
select pg_temp.ok(pg_temp.rs(pg_temp.u(16),pg_temp.bc(),pg_temp.today()-1) like 'ERR|42501|%' and pg_temp.rs(pg_temp.u(16),pg_temp.ba(),pg_temp.today()) like 'ERR|42501|%','S6 kasir shift terbuka cabang C: kemarin dan cabang A tetap ditolak');
select pg_temp.ok(pg_temp.dafnb(pg_temp.rs(pg_temp.owner(),pg_temp.bc(),pg_temp.today()-6))=pg_temp.nbs(array['lc1']) and (pg_temp.j(pg_temp.rs(pg_temp.owner(),pg_temp.bc(),pg_temp.today()-6))->>'total_laporan')='1','S6 pada tanggal yang diketik (hari ini -6) lc1 tetap tampil (syarat tanggal lama masih berlaku)');
select pg_temp.ok(pg_temp.dafnb(pg_temp.rs(pg_temp.owner(),pg_temp.bc(),pg_temp.today()-3))=pg_temp.nbs(array['lc4','lc5']) and (pg_temp.j(pg_temp.rs(pg_temp.owner(),pg_temp.bc(),pg_temp.today()-3))->>'total_laporan')='2','S6 tanggal -3: lc4 dan lc5 (tanggal yang diketik) tampil');
select pg_temp.ok((pg_temp.j(pg_temp.rs(pg_temp.owner(),pg_temp.bc(),pg_temp.today()-5))->>'total_laporan')='0' and jsonb_array_length(pg_temp.j(pg_temp.rs(pg_temp.owner(),pg_temp.bc(),pg_temp.today()-5))->'baris')=0,'S6 laporan BATAL (lc6) tidak tampil pada tanggal yang diketik maupun pada hari disimpan');
select pg_temp.ok(pg_temp.dafnb(pg_temp.rs(pg_temp.owner(),pg_temp.ba(),pg_temp.today()))=pg_temp.nbs(array['la1','la2','la4']) and pg_temp.dafnb(pg_temp.rs(pg_temp.owner(),pg_temp.ba(),pg_temp.today()-1))=pg_temp.nbs(array['la5']),'S6 cabang A tidak berubah (la1, la2, la4 hari ini; la5 kemarin) dan cabang C tidak bocor ke cabang lain');
select pg_temp.ok(pg_temp.qb($q$select p.prosrc ~ 'l\.dibuat_at at time zone ''Asia/Jakarta''\)::date=p_tanggal' and p.prosrc !~ 'dibuat_at at time zone ''UTC''' from pg_proc p where p.oid='public.ringkasan_so_parsial_tutup_shift(uuid,date,integer)'::regprocedure$q$),'S6 hari simpan dihitung menurut Asia/Jakarta (periksa kode: tidak ada zona UTC)');

-- ═════════ S5 tidak menulis dan hak tabel/laporan #664 tidak berubah ═════════
select pg_temp.ok(pg_temp.qb($q$select not has_table_privilege('authenticated','public.opname_laporan','select') and not has_table_privilege('authenticated','public.opname_laporan_items','select') and not has_table_privilege('authenticated','public.opname_laporan_revisi','select')$q$),'S5 hak tabel laporan tidak dilonggarkan: authenticated tetap tidak bisa membaca langsung');
select pg_temp.ok(pg_temp.rpr(format('public.baca_opname_laporan(%L,null,null)',(select id from public.opname_laporan where order_id=(select id from ords where label='la1'))),pg_temp.u(2)) not like '%nilai_hpp%' and pg_temp.rpr(format('public.baca_opname_laporan(%L,null,null)',(select id from public.opname_laporan where order_id=(select id from ords where label='la1'))),pg_temp.u(2)) like 'OK|%','S5 baca_opname_laporan untuk kasir tetap TANPA kolom modal per barang (#664 tidak berubah)');
select pg_temp.ok(pg_temp.rpr(format('public.baca_opname_laporan(%L,null,null)',(select id from public.opname_laporan where order_id=(select id from ords where label='la1'))),pg_temp.owner()) like '%nilai_hpp%','S5 baca_opname_laporan untuk Owner tetap memuat modal per barang');
select pg_temp.ok((select md5(pg_temp.dbmap()::text))=pg_temp.gv('map0'),'S5 TIDAK ADA TULISAN: peta md5 seluruh tabel (stok, lapisan, mutasi, jurnal, laporan, hasil opname, pengaturan alert, ...) sama sebelum dan sesudah semua panggilan di atas');
select pg_temp.ok(pg_temp.qb($q$select count(*)=0 from public.stock_moves where source in('opname','opname-laporan') and item_id in(select id from public.items where code like 'TS-%')$q$) and (select count(*) from public.journal_entries where source='opname')=0,'S5 tidak ada mutasi stok maupun jurnal opname dari semua ini');

-- ═════════ akhir ═════════
select pg_temp.ok((select count(*) from rec where not pass)=0,'S99 tidak ada kasus gagal di atas ('||(select count(*) from rec where not pass)||' gagal dari '||(select count(*) from rec)||')');
do $$declare f int;begin select count(*) into f from rec where not pass;if f>0 then raise exception 'BP_SUITE_FAILED % kasus gagal',f;end if;end$$;
rollback;
