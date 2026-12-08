-- SO-PARSIAL-RUPIAH-ADMIN (migrasi *_so_parsial_rupiah_admin): fixtures fiktif di PostgreSQL sekali pakai; semuanya di-rollback.
-- Perintah Andri 8 Des 2026: angka Rupiah laporan SO parsial (LSP) juga untuk ADMIN dan ADMIN_UMUM. Owner/Finance tetap; ADMIN_ONLINE/kasir/staf/dokter/anon tetap qty saja atau ditolak; cabang tidak berubah; tutup shift (#672) tanpa modal tidak berubah.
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

-- ── tambahan fixture khusus Rupiah Admin: 16 admin cabang B | 17 admin A NONAKTIF | 18 admin umum cabang B | 19 finance dengan Akses Grup tanpa laporan tidak dipakai (peran FINANCE satu-satunya) ──
insert into auth.users(id,raw_user_meta_data) select ('c5100000-0000-4000-8000-0000000000'||lpad(n::text,2,'0'))::uuid,jsonb_build_object('full_name','RA user '||n) from generate_series(16,18) n;
update profiles set role='ADMIN',is_active=true where id=('c5100000-0000-4000-8000-000000000016')::uuid;
update profiles set role='ADMIN',is_active=false where id=('c5100000-0000-4000-8000-000000000017')::uuid;
update profiles set role='ADMIN_UMUM',is_active=true where id=('c5100000-0000-4000-8000-000000000018')::uuid;
insert into user_branches(user_id,branch_id) values(pg_temp.u(16)::uuid,pg_temp.bb()),(pg_temp.u(17)::uuid,pg_temp.ba()),(pg_temp.u(18)::uuid,pg_temp.bb());
-- Seperti hosted: ADMIN punya modul pos + laporan; ADMIN_UMUM tidak punya baris role_modules (bawaan).
set local session_replication_role=replica; -- role_modules dijaga pagar konfigurasi: ditanam dengan replica (hanya fixture)
delete from role_modules where role='ADMIN_UMUM'; -- seperti hosted: ADMIN_UMUM tanpa baris role_modules (fixture dasar memberinya pos)
insert into role_modules(role,module_id) values('ADMIN','laporan') on conflict do nothing;
set local session_replication_role=origin;
create function pg_temp.lid(label text) returns uuid language sql as $$select id from public.opname_laporan where order_id=(select id from ords where ords.label=$1)$$;
create function pg_temp.bc(label text,uid text,rev int default null) returns text language sql as $$
 select pg_temp.rpr(format('public.baca_opname_laporan(%L,null,%s)',pg_temp.lid(label),coalesce(rev::text,'null')),uid)$$;
create function pg_temp.dl(uid text) returns text language sql as $$select pg_temp.rpr('public.daftar_opname_laporan(null,100,0)',uid)$$;
-- nilai: pasti ada semua kunci modal + jual dengan angka yang sama persis dengan Owner
create function pg_temp.kn() returns text[] language sql as $$select array['hpp_satuan','nilai_hpp','hpp_sumber','harga_jual','nilai_jual']$$;
create function pg_temp.dml(stmt text,uid text) returns text language plpgsql as $$declare n bigint;begin perform pg_temp.as_(uid);
 begin set local role authenticated;execute stmt;get diagnostics n=row_count;reset role;raise exception 'TRY_OK';
 exception when others then reset role;return case when sqlerrm='TRY_OK' then 'OK|'||n else 'ERR|'||sqlerrm end;end;end$$;
create function pg_temp.penuh(t text) returns boolean language sql as $$
 select pg_temp.j(t) is not null and (pg_temp.j(t)->>'nilai_terlihat')='true'
  and (pg_temp.j(t)->'revisi'->'ringkasan_nilai') ?& array['hpp_minus','hpp_plus','hpp_neto','jual_minus','jual_plus','jual_neto']
  and not exists(select 1 from jsonb_array_elements(pg_temp.j(t)->'baris') b where not (b ?& pg_temp.kn()))
  and (select count(*) from jsonb_array_elements(pg_temp.j(t)->'revisi_daftar') r where r ? 'ringkasan_nilai')=jsonb_array_length(pg_temp.j(t)->'revisi_daftar')$$;
create function pg_temp.qty(t text) returns boolean language sql as $$
 select pg_temp.j(t) is not null and (pg_temp.j(t)->>'nilai_terlihat')='false' and t not like '%ringkasan_nilai%' and t not like '%nilai_hpp%' and t not like '%nilai_jual%' and t not like '%hpp_satuan%' and t not like '%harga_jual%' and t not like '%hpp_sumber%' and t not like '%hpp_neto%'$$;
-- jalankan satu pernyataan dengan role_modules diganti sementara (ditulis dengan replica agar lolos pagar konfigurasi) lalu SELALU dibatalkan; hasil dibawa lewat pesan galat
create function pg_temp.mod(r text,mods text[],stmt text,uid text) returns text language plpgsql as $$
declare v text;begin
 begin
  set local session_replication_role=replica;
  delete from public.role_modules where role=r::public.user_role;
  if mods is not null then insert into public.role_modules(role,module_id) select r::public.user_role,m from unnest(mods) m; end if;
  set local session_replication_role=origin;
  v:=pg_temp.rpr(stmt,uid);
  raise exception 'MOD_DONE%',v;
 exception when others then
  reset role;set local session_replication_role=origin;
  if sqlerrm like 'MOD_DONE%' then return substr(sqlerrm,9);end if;
  return 'CRASH|'||sqlerrm;
 end;end$$;
create function pg_temp.bcm(label text,r text,mods text[],uid text) returns text language sql as $$
 select pg_temp.mod(r,mods,format('public.baca_opname_laporan(%L,null,null)',pg_temp.lid(label)),uid)$$;
create function pg_temp.dlm(r text,mods text[],uid text) returns text language sql as $$
 select pg_temp.mod(r,mods,'public.daftar_opname_laporan(null,100,0)',uid)$$;
create function pg_temp.kelas(uid text,ord uuid) returns text language plpgsql as $$
declare v text;begin perform pg_temp.as_(uid);begin select kelas into v from public.opname_selisih_gerbang(ord);exception when others then v:='ERR|'||sqlerrm;end;return v;end$$;
create function pg_temp.akses(uid text,wh uuid) returns text language plpgsql as $$
declare v text;begin perform pg_temp.as_(uid);begin v:=public.opname_laporan_akses(wh,false);exception when others then v:='ERR|'||sqlerrm;end;return coalesce(v,'null');end$$;

select pg_temp.st('map0',(select md5(pg_temp.dbmap()::text)));

-- ═════════ R1 Admin dan Admin Umum MELIHAT Rupiah (detail laporan) ═════════
select pg_temp.ok(pg_temp.penuh(pg_temp.bc('la1',pg_temp.u(6))),'R1 ADMIN (cabang A) membaca laporan: nilai_terlihat=true, modal (hpp_minus/plus/neto) + jual (jual_minus/plus/neto) + semua kolom nilai per barang');
select pg_temp.ok(pg_temp.penuh(pg_temp.bc('la1',pg_temp.u(15))),'R1 ADMIN_UMUM (cabang A, tanpa baris role_modules) membaca laporan: semua nilai terlihat');
select pg_temp.ok(pg_temp.bc('la1',pg_temp.u(6))=pg_temp.bc('la1',pg_temp.owner()) and pg_temp.bc('la1',pg_temp.u(15))=pg_temp.bc('la1',pg_temp.owner()),'R1 jawaban ADMIN dan ADMIN_UMUM IDENTIK byte demi byte dengan jawaban Owner (angka yang sama persis, bukan hitungan lain)');
select pg_temp.ok(pg_temp.penuh(pg_temp.bc('la1',pg_temp.u(3))) and pg_temp.bc('la1',pg_temp.u(3))=pg_temp.bc('la1',pg_temp.owner()),'R1 FINANCE tetap melihat nilai (tidak berubah), sama dengan Owner');
select pg_temp.ok((pg_temp.j(pg_temp.bc('la1',pg_temp.u(6)))->'revisi'->'ringkasan_nilai'->>'hpp_minus')::numeric=-300 and (pg_temp.j(pg_temp.bc('la1',pg_temp.u(6)))->'revisi'->'ringkasan_nilai'->>'jual_minus')::numeric=-3000 and (pg_temp.j(pg_temp.bc('la1',pg_temp.u(6)))->'revisi'->'ringkasan_nilai'->>'jual_plus')::numeric=3000,'R1 angka fixture benar untuk Admin: modal kurang -300 (3 x 100), jual kurang -3000, jual lebih 3000');
select pg_temp.ok(pg_temp.penuh(pg_temp.bc('la4',pg_temp.u(6),1)) and pg_temp.penuh(pg_temp.bc('la4',pg_temp.u(6),2)) and pg_temp.penuh(pg_temp.bc('la4',pg_temp.u(15))),'R1 revisi lama (1), revisi 2 dan terbaru: nilai terlihat untuk Admin dan Admin Umum');
select pg_temp.ok(pg_temp.penuh(pg_temp.bc('la3',pg_temp.u(6))) and (pg_temp.j(pg_temp.bc('la3',pg_temp.u(6)))->'laporan'->>'status')='batal','R1 laporan BATAL tetap terbaca dengan nilai untuk Admin (riwayat, tanpa mengubah apa pun)');

-- ═════════ R2 Admin dan Admin Umum MELIHAT Rupiah (daftar laporan) ═════════
select pg_temp.ok(pg_temp.dl(pg_temp.u(6)) like 'OK|%' and (pg_temp.j(pg_temp.dl(pg_temp.u(6)))->>'total')::int>=5 and not exists(select 1 from jsonb_array_elements(pg_temp.j(pg_temp.dl(pg_temp.u(6)))->'baris') b where not (b->'ringkasan_nilai') ?& array['hpp_minus','hpp_plus','hpp_neto','jual_minus','jual_plus','jual_neto']),'R2 daftar laporan ADMIN: setiap baris memuat ringkasan_nilai lengkap (modal dan jual)');
select pg_temp.ok(not exists(select 1 from jsonb_array_elements(pg_temp.j(pg_temp.dl(pg_temp.u(15)))->'baris') b where not (b ? 'ringkasan_nilai')) and (pg_temp.j(pg_temp.dl(pg_temp.u(15)))->>'total')::int>=5,'R2 daftar laporan ADMIN_UMUM: setiap baris memuat ringkasan_nilai');
create function pg_temp.dla(uid text) returns jsonb language sql as $$select coalesce(jsonb_agg(b order by b->>'no_bukti'),'[]') from jsonb_array_elements(pg_temp.j(pg_temp.dl(uid))->'baris') b where b->>'warehouse_id'=pg_temp.wa()::text$$;
select pg_temp.ok(pg_temp.dla(pg_temp.u(6))=pg_temp.dla(pg_temp.owner()) and pg_temp.dla(pg_temp.u(15))=pg_temp.dla(pg_temp.owner()) and jsonb_array_length(pg_temp.dla(pg_temp.u(6)))>=5,'R2 baris gudang cabang A di daftar ADMIN dan ADMIN_UMUM sama persis dengan baris yang dilihat Owner (angka identik)');

-- ═════════ R3 yang TETAP qty saja atau ditolak ═════════
select pg_temp.ok(pg_temp.qty(pg_temp.bc('la1',pg_temp.u(2))),'R3 kasir/STAFF (shift terbuka): qty saja, tak satu pun nama kolom nilai ada di jawaban');
select pg_temp.ok(pg_temp.qty(pg_temp.bc('la1',pg_temp.u(7))) or pg_temp.bc('la1',pg_temp.u(7)) like 'ERR|%','R3 DOKTER: qty saja atau ditolak, tanpa nilai');
select pg_temp.ok(pg_temp.dl(pg_temp.u(2)) like 'OK|%' and pg_temp.dl(pg_temp.u(2)) not like '%ringkasan_nilai%' and pg_temp.dl(pg_temp.u(2)) not like '%hpp_neto%' and pg_temp.dl(pg_temp.u(2)) not like '%jual_neto%','R3 daftar untuk kasir: tanpa ringkasan_nilai');
select pg_temp.ok(pg_temp.dl(pg_temp.u(7)) not like '%ringkasan_nilai%','R3 daftar untuk dokter: tanpa ringkasan_nilai');
select pg_temp.ok(pg_temp.bc('la1',pg_temp.u(4)) like 'ERR|%' and pg_temp.dl(pg_temp.u(4)) like 'ERR|%','R3 ADMIN_ONLINE: detail dan daftar ditolak (tanpa data)');
select pg_temp.ok(pg_temp.bc('la1',pg_temp.u(4)) not like '%hpp%' and pg_temp.bc('la1',pg_temp.u(4)) not like '%nilai%','R3 ADMIN_ONLINE: pesan galat tidak membocorkan nilai');
select pg_temp.ok(pg_temp.anon_call(format('public.baca_opname_laporan(%L)',pg_temp.lid('la1'))) like 'ERR|%' and pg_temp.anon_call('public.daftar_opname_laporan(null,100,0)') like 'ERR|%','R3 anon: detail dan daftar ditolak');
select pg_temp.ok(pg_temp.bc('la1',pg_temp.u(8)) like 'ERR|%' and pg_temp.dl(pg_temp.u(8)) not like '%no_bukti%','R3 Owner NONAKTIF: tidak membaca (daftar kosong/ditolak)');
select pg_temp.ok(pg_temp.bc('la1',pg_temp.u(17)) like 'ERR|%' and pg_temp.dl(pg_temp.u(17)) not like '%no_bukti%','R3 ADMIN NONAKTIF: tidak membaca, tidak melihat nilai');
select pg_temp.ok(pg_temp.bc('la1',pg_temp.u(5)) like 'ERR|%','R3 kasir cabang B membaca laporan cabang A: ditolak');
select pg_temp.ok(pg_temp.rpr(format('public.baca_opname_laporan(%L,null,null)',pg_temp.lid('la1')),pg_temp.owner()) like 'OK|%' ,'R3 kontrol: Owner tetap bisa membaca setelah semua percobaan');

-- ═════════ R4 cabang: Admin hanya cabang yang dapat diakses ═════════
select pg_temp.ok(pg_temp.bc('lb1',pg_temp.u(6)) like 'ERR|%','R4 ADMIN cabang A membaca laporan cabang B: DITOLAK (tanpa nilai, tanpa data)');
select pg_temp.ok(pg_temp.bc('la1',pg_temp.u(16)) like 'ERR|%','R4 ADMIN cabang B membaca laporan cabang A: DITOLAK');
select pg_temp.ok(pg_temp.bc('la1',pg_temp.u(18)) like 'ERR|%','R4 ADMIN_UMUM cabang B membaca laporan cabang A: DITOLAK');
select pg_temp.ok(pg_temp.penuh(pg_temp.bc('lb1',pg_temp.u(16))) and pg_temp.penuh(pg_temp.bc('lb1',pg_temp.u(18))),'R4 ADMIN dan ADMIN_UMUM cabang B membaca laporan cabang B: nilai terlihat');
select pg_temp.ok(not exists(select 1 from jsonb_array_elements(pg_temp.j(pg_temp.dl(pg_temp.u(6)))->'baris') b where b->>'warehouse_id'=pg_temp.wb()::text),'R4 daftar ADMIN cabang A tidak memuat satu pun laporan gudang cabang B');
select pg_temp.ok((select count(*) from jsonb_array_elements(pg_temp.j(pg_temp.dl(pg_temp.u(16)))->'baris') b where b->>'warehouse_id'=pg_temp.wb()::text)=1 and (select count(*) from jsonb_array_elements(pg_temp.j(pg_temp.dl(pg_temp.u(16)))->'baris') b where b->>'warehouse_id'=pg_temp.wa()::text)=0 and pg_temp.dl(pg_temp.u(16)) like '%ringkasan_nilai%','R4 daftar ADMIN cabang B: hanya laporan B (1) dan nilainya ada; nol laporan A');
select pg_temp.ok((select count(*) from jsonb_array_elements(pg_temp.j(pg_temp.dl(pg_temp.u(18)))->'baris') b where b->>'warehouse_id'=pg_temp.wa()::text)=0,'R4 daftar ADMIN_UMUM cabang B: nol laporan cabang A');

-- ═════════ R5 Akses Grup (modul laporan) tetap dihormati ═════════
select pg_temp.ok(pg_temp.qty(pg_temp.bcm('la1','ADMIN',array['pos'],pg_temp.u(6))),'R5 ADMIN dengan Akses Grup berisi modul pos TANPA laporan: qty saja (Owner menutup laporan)');
select pg_temp.ok(pg_temp.penuh(pg_temp.bcm('la1','ADMIN',array['pos','laporan'],pg_temp.u(6))),'R5 ADMIN dengan pos + laporan: nilai terlihat');
select pg_temp.ok(pg_temp.penuh(pg_temp.bcm('la1','ADMIN',null,pg_temp.u(6))),'R5 ADMIN tanpa baris role_modules sama sekali (bawaan peran): nilai terlihat');
select pg_temp.ok(pg_temp.qty(pg_temp.bcm('la1','ADMIN_UMUM',array['pos'],pg_temp.u(15))),'R5 ADMIN_UMUM dengan Akses Grup pos tanpa laporan: qty saja');
select pg_temp.ok(pg_temp.penuh(pg_temp.bcm('la1','ADMIN_UMUM',array['pos','laporan'],pg_temp.u(15))),'R5 ADMIN_UMUM dengan pos + laporan: nilai terlihat');
select pg_temp.ok(pg_temp.dlm('ADMIN',array['pos'],pg_temp.u(6)) like 'OK|%' and pg_temp.dlm('ADMIN',array['pos'],pg_temp.u(6)) not like '%ringkasan_nilai%' and pg_temp.dlm('ADMIN',array['pos'],pg_temp.u(6)) like '%no_bukti%','R5 daftar ADMIN pos tanpa laporan: laporan terlihat, tanpa ringkasan_nilai');
select pg_temp.ok(pg_temp.dlm('ADMIN_UMUM',array['pos','laporan'],pg_temp.u(15)) like '%ringkasan_nilai%' and pg_temp.dlm('ADMIN_UMUM',null,pg_temp.u(15)) like '%ringkasan_nilai%','R5 daftar ADMIN_UMUM dengan/ tanpa daftar modul memuat laporan: ringkasan_nilai ada');
select pg_temp.ok(pg_temp.bcm('la1','ADMIN',array['laporan'],pg_temp.u(6)) like 'ERR|%','R5 ADMIN hanya modul laporan (tanpa pos, tanpa shift): gerbang baca #664 menolak seperti sebelumnya (tidak dilonggarkan)');
select pg_temp.ok(pg_temp.qty(pg_temp.bcm('la1','FINANCE',array['kas-bank'],pg_temp.u(3))),'R5 FINANCE dengan Akses Grup tanpa laporan: qty saja (aturan Finance lama tidak berubah)');
select pg_temp.ok((select count(*) from public.role_modules where role='ADMIN' and module_id in('pos','laporan'))=2 and not exists(select 1 from public.role_modules where role='ADMIN_UMUM'),'R5 role_modules fixture utuh setelah semua uji sementara (dibatalkan)');

-- ═════════ R6 yang TIDAK BOLEH berubah: gerbang akses, #665, #672, tulis/ubah/batal ═════════
select pg_temp.ok(pg_temp.akses(pg_temp.u(6),pg_temp.wa())='STAF' and pg_temp.akses(pg_temp.u(15),pg_temp.wa())='STAF' and pg_temp.akses(pg_temp.owner(),pg_temp.wa())='OWNER' and pg_temp.akses(pg_temp.u(3),pg_temp.wa())='FINANCE_NILAI','R6 opname_laporan_akses tidak berubah: ADMIN dan ADMIN_UMUM tetap "STAF", Owner OWNER, Finance FINANCE_NILAI');
select pg_temp.ok(pg_temp.akses(pg_temp.u(6),pg_temp.wb())='null' and (pg_temp.akses(pg_temp.u(4),pg_temp.wa())='null' or pg_temp.akses(pg_temp.u(4),pg_temp.wa()) like 'ERR|%') and pg_temp.akses(pg_temp.u(17),pg_temp.wa())='null','R6 gerbang akses: Admin cabang lain, Admin Online, Admin nonaktif tetap ditolak (null)');
select pg_temp.ok(pg_temp.kelas(pg_temp.u(6),(select id from ords where label='la1'))='PETUGAS' and pg_temp.kelas(pg_temp.u(15),(select id from ords where label='la1'))='PETUGAS' and pg_temp.kelas(pg_temp.owner(),(select id from ords where label='la1'))='OWNER' and pg_temp.kelas(pg_temp.u(3),(select id from ords where label='la1'))='FINANCE','R6 layar hitung real-time (#665) TIDAK berubah: kelas ADMIN/ADMIN_UMUM tetap PETUGAS, Owner OWNER, Finance FINANCE');
select pg_temp.ok(pg_temp.kelas(pg_temp.u(4),(select id from ords where label='la1')) like 'ERR|%' and pg_temp.kelas(pg_temp.u(2),(select id from ords where label='lb1')) like 'ERR|%','R6 #665: Admin Online dan kasir cabang lain tetap ditolak');
select pg_temp.ok(pg_temp.rs(pg_temp.u(6),pg_temp.ba(),pg_temp.today()) like 'OK|%' and pg_temp.rs(pg_temp.u(6),pg_temp.ba(),pg_temp.today()) like '%jual_minus%' and pg_temp.rs(pg_temp.u(6),pg_temp.ba(),pg_temp.today()) !~* 'hpp|modal|ringkasan_nilai|nilai_hpp' and pg_temp.rs(pg_temp.u(15),pg_temp.ba(),pg_temp.today()) !~* 'hpp|modal|ringkasan_nilai|nilai_hpp' and pg_temp.rs(pg_temp.u(2),pg_temp.ba(),pg_temp.today()) !~* 'hpp|modal|ringkasan_nilai|nilai_hpp' and pg_temp.rs(pg_temp.owner(),pg_temp.ba(),pg_temp.today()) !~* 'hpp|modal|ringkasan_nilai|nilai_hpp','R6 banner tutup shift (#672): nilai jual saja, TANPA modal, untuk Admin, Admin Umum, kasir DAN Owner (tidak berubah)');
select pg_temp.ok(pg_temp.rs(pg_temp.owner(),pg_temp.ba(),pg_temp.today())=pg_temp.rs(pg_temp.u(6),pg_temp.ba(),pg_temp.today()),'R6 banner tutup shift: jawaban Owner sama dengan Admin (peran tidak mengubah isi)');
select pg_temp.ok(pg_temp.rpr(format('public.ubah_opname_laporan(%L,%L::jsonb,%L)',pg_temp.lid('la1'),'{}','Coba ubah oleh admin'),pg_temp.u(6)) like 'ERR|%OPNAME_LAPORAN_HANYA_OWNER%' and pg_temp.rpr(format('public.ubah_opname_laporan(%L,%L::jsonb,%L)',pg_temp.lid('la1'),'{}','Coba ubah oleh admin umum'),pg_temp.u(15)) like 'ERR|%OPNAME_LAPORAN_HANYA_OWNER%','R6 ubah laporan tetap HANYA Owner (Admin dan Admin Umum ditolak)');
select pg_temp.ok(pg_temp.rpr(format('public.batalkan_opname_laporan(%L,%L)',pg_temp.lid('la1'),'Coba batal oleh admin'),pg_temp.u(6)) like 'ERR|%OPNAME_LAPORAN_HANYA_OWNER%' and pg_temp.rpr(format('public.batalkan_opname_laporan(%L,%L)',pg_temp.lid('la1'),'Coba batal oleh admin umum'),pg_temp.u(15)) like 'ERR|%OPNAME_LAPORAN_HANYA_OWNER%','R6 batalkan laporan tetap HANYA Owner');
select pg_temp.ok(pg_temp.qb($q$select not has_table_privilege('authenticated','public.opname_laporan','select') and not has_table_privilege('authenticated','public.opname_laporan_items','select') and not has_table_privilege('authenticated','public.opname_laporan_revisi','select')$q$) and pg_temp.dml('select * from public.opname_laporan_items',pg_temp.u(6)) like 'ERR|%' and pg_temp.dml('update public.opname_laporan_items set nilai_hpp=0',pg_temp.u(6)) like 'ERR|%' and pg_temp.dml('delete from public.opname_laporan',pg_temp.u(15)) like 'ERR|%','R6 tabel laporan tetap tertutup bagi klien: Admin tidak bisa membaca/menulis tabel langsung');

-- ═════════ R7 gerbang nilai internal: tidak untuk klien, tidak menyentuh modal/stok ═════════
select pg_temp.ok(pg_temp.rpr('public.opname_laporan_nilai_boleh(''OWNER'')',pg_temp.u(6)) like 'ERR|42501%' and pg_temp.rpr('public.opname_laporan_nilai_boleh(''STAF'')',pg_temp.u(6)) like 'ERR|42501%' and pg_temp.anon_call('public.opname_laporan_nilai_boleh(''OWNER'')') like 'ERR|%','R7 opname_laporan_nilai_boleh tidak dapat dipanggil klien (authenticated Admin dan anon: ditolak)');
select pg_temp.ok(not has_function_privilege('authenticated','public.opname_laporan_nilai_boleh(text)','execute') and not has_function_privilege('anon','public.opname_laporan_nilai_boleh(text)','execute') and not has_function_privilege('service_role','public.opname_laporan_nilai_boleh(text)','execute'),'R7 hak EXECUTE gerbang nilai: tidak ada untuk authenticated, anon, service_role');
select pg_temp.ok((select p.prosecdef and p.provolatile='s' and array_to_string(p.proconfig,',') like '%search_path=""%' from pg_proc p where p.oid='public.opname_laporan_nilai_boleh(text)'::regprocedure),'R7 gerbang nilai: DEFINER, STABLE, search_path kosong');
select pg_temp.ok((select md5(pg_get_functiondef(p.oid)) from pg_proc p where p.oid='public.opname_laporan_akses(uuid,boolean)'::regprocedure)='d70d47a8aa45fa6d441d0fd565604d1b','R7 definisi opname_laporan_akses persis seperti sebelum migrasi (md5 sama dengan hosted)');
select pg_temp.ok(not exists(select 1 from pg_proc p where p.oid in('public.simpan_opname_laporan(uuid,date,jsonb)'::regprocedure,'public.ubah_opname_laporan(uuid,jsonb,text)'::regprocedure,'public.batalkan_opname_laporan(uuid,text)'::regprocedure) and p.prosrc like '%opname_laporan_nilai_boleh%'),'R7 fungsi tulis (simpan/ubah/batalkan) tidak menyentuh gerbang nilai');

-- R7b unit gerbang nilai (dipanggil sebagai pemilik fungsi dengan jwt tiruan; klien tidak bisa memanggilnya)
create function pg_temp.nb(ak text,uid text,rl text default 'authenticated') returns text language plpgsql as $$
declare v boolean;begin
 perform set_config('request.jwt.claim.sub',coalesce(uid,''),true);
 perform set_config('request.jwt.claims',jsonb_build_object('role',rl)::text,true);
 begin v:=public.opname_laporan_nilai_boleh(ak);exception when others then perform pg_temp.as_(pg_temp.owner());return 'ERR|'||sqlerrm;end;
 perform pg_temp.as_(pg_temp.owner());return coalesce(v::text,'null');end$$;
select pg_temp.ok(pg_temp.nb('OWNER',pg_temp.owner())='true' and pg_temp.nb('FINANCE_NILAI',pg_temp.u(3))='true','R7b akses OWNER dan FINANCE_NILAI: ya');
select pg_temp.ok(pg_temp.nb('FINANCE',pg_temp.u(3))='false' and pg_temp.nb(null,pg_temp.u(6))='false' and pg_temp.nb('LAIN',pg_temp.u(6))='false','R7b akses FINANCE (tanpa modul laporan), null, nilai tak dikenal: tidak, walau pemanggil Admin');
select pg_temp.ok(pg_temp.nb('STAF',pg_temp.u(6))='true' and pg_temp.nb('STAF',pg_temp.u(15))='true','R7b akses STAF + profil ADMIN atau ADMIN_UMUM aktif: ya');
select pg_temp.ok(pg_temp.nb('STAF',pg_temp.u(2))='false' and pg_temp.nb('STAF',pg_temp.u(7))='false' and pg_temp.nb('STAF',pg_temp.u(3))='false' and pg_temp.nb('STAF',pg_temp.u(5))='false','R7b akses STAF + STAFF, DOCTOR, FINANCE: tidak');
select pg_temp.ok(pg_temp.nb('STAF',pg_temp.u(17))='false' and pg_temp.nb('STAF',pg_temp.u(4))='false' and pg_temp.nb('STAF',null)='false','R7b akses STAF + admin NONAKTIF, ADMIN_ONLINE, tanpa login: tidak');
create function pg_temp.nbm(ak text,uid text,r text,mods text[]) returns text language plpgsql as $$
declare v text;begin
 begin
  set local session_replication_role=replica;
  delete from public.role_modules where role=r::public.user_role;
  insert into public.role_modules(role,module_id) select r::public.user_role,m from unnest(mods) m;
  set local session_replication_role=origin;
  v:=pg_temp.nb(ak,uid);
  raise exception 'MOD_DONE%',v;
 exception when others then
  set local session_replication_role=origin;
  if sqlerrm like 'MOD_DONE%' then return substr(sqlerrm,9);end if;
  return 'CRASH|'||sqlerrm;
 end;end$$;
-- peran lain TETAP tidak, walau Akses Grup-nya memuat modul laporan (daftar peran gerbang itulah yang menentukan, bukan modul)
select pg_temp.ok(pg_temp.nbm('STAF',pg_temp.u(4),'ADMIN_ONLINE',array['laporan','pos'])='false' and pg_temp.nbm('STAF',pg_temp.u(2),'STAFF',array['laporan','pos'])='false' and pg_temp.nbm('STAF',pg_temp.u(7),'DOCTOR',array['laporan','pos'])='false' and pg_temp.nbm('STAF',pg_temp.u(6),'ADMIN',array['laporan','pos'])='true','R7b ADMIN_ONLINE, STAFF, DOCTOR dengan modul laporan di Akses Grup: tetap tidak; ADMIN dengan modul yang sama: ya');
select pg_temp.ok(pg_temp.nb('STAF',pg_temp.u(6),'service_role')='false' and pg_temp.nb('STAF',pg_temp.u(6),'anon')='false' and pg_temp.nb('OWNER',pg_temp.owner(),'authenticated')='true','R7b peran jwt service_role / anon dengan sub Admin: tidak');

-- ═════════ R8 tidak menulis ═════════
select pg_temp.ok((select md5(pg_temp.dbmap()::text))=pg_temp.gv('map0'),'R8 TIDAK ADA TULISAN: peta md5 seluruh tabel (stok, lapisan, mutasi, jurnal, laporan, hasil opname, role_modules, ...) sama sebelum dan sesudah semua panggilan di atas');
select pg_temp.ok(pg_temp.qb($q$select count(*)=0 from public.stock_moves where source in('opname','opname-laporan') and item_id in(select id from public.items where code like 'TS-%')$q$) and (select count(*) from public.journal_entries where source='opname')=0,'R8 tidak ada mutasi stok maupun jurnal opname dari semua ini');

-- ═════════ akhir ═════════
select pg_temp.ok((select count(*) from rec where not pass)=0,'S99 tidak ada kasus gagal di atas ('||(select count(*) from rec where not pass)||' gagal dari '||(select count(*) from rec)||')');
do $$declare f int;begin select count(*) into f from rec where not pass;if f>0 then raise exception 'BP_SUITE_FAILED % kasus gagal',f;end if;end$$;
rollback;
