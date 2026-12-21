-- SO-PARSIAL-WAJIB (migrasi *_so_parsial_wajib_tutup_shift): fixtures fiktif di PostgreSQL sekali pakai; semuanya di-rollback.
-- Aturan: Tutup Shift petshop yang punya penjualan (tidak batal) wajib didahului SO parsial AKTIF hari itu di gudang RETAIL cabangnya (pembuat akun mana pun).
-- Owner/Admin/Admin Umum tidak pernah diblokir (alasan wajib, tercatat). Sakelar bawaan MATI. Pencatat lulus/gagal (BP_PASS / BP_FAIL).
begin;
create temp table rec(label text,pass boolean);grant all on rec to public;
create function pg_temp.ok(value boolean, label text) returns void language plpgsql as $$begin
 insert into rec values(label,value is not distinct from true);
 raise notice '%',case when value is not distinct from true then 'BP_PASS '||label else 'BP_FAIL '||label end;end$$;
create function pg_temp.as_(uid text) returns void language plpgsql as $$begin
 perform set_config('request.jwt.claim.sub',uid,true);perform set_config('request.jwt.claims','{"role":"authenticated"}',true);end$$;
create function pg_temp.today() returns date language sql as $$select (now() at time zone 'Asia/Jakarta')::date$$;
create function pg_temp.qb(q text) returns boolean language plpgsql as $$declare v boolean;begin execute q into v;return coalesce(v,false);exception when others then return false;end$$;
create function pg_temp.try_(q text) returns boolean language plpgsql as $$begin execute q;return true;exception when others then return false;end$$;
create function pg_temp.qt(q text) returns text language plpgsql as $$declare v text;begin execute q into v;return v;exception when others then return null;end$$;
create function pg_temp.u(n int) returns text language sql as $$select ('c7100000-0000-4000-8000-0000000000'||lpad(n::text,2,'0'))$$;

-- ── fixtures ────────────────────────────────────────────────────────────────────────────────
insert into auth.users(id,raw_user_meta_data) select pg_temp.u(n)::uuid,jsonb_build_object('full_name','SW user '||n) from generate_series(1,27) n;
-- 01 owner | 02 kasir A1 (jual, tanpa SO) | 03 finance | 04 kasir A2 | 05 admin | 06 admin umum | 07 kasir B | 08 staf klinik | 09 kasir tanpa jual | 10 kasir hanya batal
-- 11 kasir catatan online | 12 kasir shift lama | 13 kasir semalam | 14 kasir 2 hari lalu | 15 kasir jual asli | 16 admin online | 17 kasir struk tertunda | 18 dokter
-- 19 kasir shift 5 hari | 20 kasir uji cek gagal | 21 kasir uji SO hilang daftar | 22 kasir uji sakelar | 23 admin 2 (izin lain) | 24 kasir tanpa gudang retail | 25 kasir idempoten | 26 kasir cabang A tanpa SO (cadangan)
update profiles set role='OWNER',is_active=true where id=pg_temp.u(1)::uuid;
update profiles set role='STAFF',is_active=true where id in(select pg_temp.u(n)::uuid from unnest(array[2,4,7,8,9,10,11,12,13,14,15,17,19,20,21,22,24,25,26,27]) n);
update profiles set role='FINANCE',is_active=true where id=pg_temp.u(3)::uuid;
update profiles set role='ADMIN',is_active=true where id in(pg_temp.u(5)::uuid,pg_temp.u(23)::uuid);
update profiles set role='ADMIN_UMUM',is_active=true where id=pg_temp.u(6)::uuid;
update profiles set role='ADMIN_ONLINE',is_active=true where id=pg_temp.u(16)::uuid;
update profiles set role='DOCTOR',is_active=true where id=pg_temp.u(18)::uuid;
insert into role_capabilities(role,all_branches,create_accounts) values('STAFF',false,false),('ADMIN_UMUM',false,false),('ADMIN',false,false),('FINANCE',false,false),('DOCTOR',false,false) on conflict(role) do update set all_branches=false;
insert into role_modules(role,module_id) values('ADMIN','pos'),('ADMIN_UMUM','pos') on conflict do nothing;
insert into branches(id,code,name,type) values('c7200000-0000-4000-8000-000000000001','SWA','SW petshop A','PETSHOP'),('c7200000-0000-4000-8000-000000000002','SWB','SW petshop B','PETSHOP'),
 ('c7200000-0000-4000-8000-000000000003','SWC','SW petshop C tanpa gudang retail','PETSHOP');
insert into warehouses(id,branch_id,code,name,type) values('c7300000-0000-4000-8000-000000000001','c7200000-0000-4000-8000-000000000001','SWWA','SW gudang A','RETAIL'),
 ('c7300000-0000-4000-8000-000000000002','c7200000-0000-4000-8000-000000000002','SWWB','SW gudang B','RETAIL'),
 ('c7300000-0000-4000-8000-000000000003','c7200000-0000-4000-8000-000000000001','SWWV','SW gudang vet A','VET'),
 ('c7300000-0000-4000-8000-000000000004','c7200000-0000-4000-8000-000000000003','SWWC','SW gudang C vet saja','VET');
insert into user_branches(user_id,branch_id)
 select pg_temp.u(x)::uuid,b::uuid from (values(1,'c7200000-0000-4000-8000-000000000001'),(1,'c7200000-0000-4000-8000-000000000003'),(2,'c7200000-0000-4000-8000-000000000001'),(3,'c7200000-0000-4000-8000-000000000001'),
  (4,'c7200000-0000-4000-8000-000000000001'),(5,'c7200000-0000-4000-8000-000000000001'),(5,'c7200000-0000-4000-8000-000000000003'),(6,'c7200000-0000-4000-8000-000000000001'),(7,'c7200000-0000-4000-8000-000000000002'),
  (8,'c7200000-0000-4000-8000-000000000001'),(9,'c7200000-0000-4000-8000-000000000001'),(10,'c7200000-0000-4000-8000-000000000001'),(11,'c7200000-0000-4000-8000-000000000001'),
  (12,'c7200000-0000-4000-8000-000000000001'),(13,'c7200000-0000-4000-8000-000000000001'),(14,'c7200000-0000-4000-8000-000000000001'),(15,'c7200000-0000-4000-8000-000000000001'),
  (16,'c7200000-0000-4000-8000-000000000001'),(17,'c7200000-0000-4000-8000-000000000001'),(18,'c7200000-0000-4000-8000-000000000001'),(19,'c7200000-0000-4000-8000-000000000001'),
  (20,'c7200000-0000-4000-8000-000000000001'),(21,'c7200000-0000-4000-8000-000000000001'),(22,'c7200000-0000-4000-8000-000000000001'),(23,'c7200000-0000-4000-8000-000000000001'),
  (24,'c7200000-0000-4000-8000-000000000003'),(25,'c7200000-0000-4000-8000-000000000001'),(26,'c7200000-0000-4000-8000-000000000001'),(27,'c7200000-0000-4000-8000-000000000001')) v(x,b);
create function pg_temp.ba() returns uuid language sql as $$select 'c7200000-0000-4000-8000-000000000001'::uuid$$;
create function pg_temp.bb() returns uuid language sql as $$select 'c7200000-0000-4000-8000-000000000002'::uuid$$;
create function pg_temp.bc() returns uuid language sql as $$select 'c7200000-0000-4000-8000-000000000003'::uuid$$;
create function pg_temp.wa() returns uuid language sql as $$select 'c7300000-0000-4000-8000-000000000001'::uuid$$;
create function pg_temp.wb() returns uuid language sql as $$select 'c7300000-0000-4000-8000-000000000002'::uuid$$;
create function pg_temp.wv() returns uuid language sql as $$select 'c7300000-0000-4000-8000-000000000003'::uuid$$;
create function pg_temp.sh(n int) returns uuid language sql as $$select ('c7400000-0000-4000-8000-0000000000'||lpad(n::text,2,'0'))::uuid$$;
create function pg_temp.owner() returns text language sql as $$select pg_temp.u(1)$$;
-- shift petshop terbuka (kasir n -> shift n), dibuka SEKARANG (now() tetap dalam satu transaksi: hari bisnis tak bisa bergeser di tengah uji)
insert into cashier_shifts(id,branch_id,opened_by,shift_type,status,opened_at,opening_balance)
 select pg_temp.sh(n),case when n=7 then pg_temp.bb() when n=24 then pg_temp.bc() else pg_temp.ba() end,pg_temp.u(n)::uuid,'petshop','open',now(),10000
 from unnest(array[1,2,3,4,5,6,7,9,10,11,15,17,18,20,21,22,23,24,25,26,27]) n;
insert into cashier_shifts(id,branch_id,opened_by,shift_type,status,opened_at,opening_balance) values
 (pg_temp.sh(8),pg_temp.ba(),pg_temp.u(8)::uuid,'klinik','open',now(),10000),
 (pg_temp.sh(12),pg_temp.ba(),pg_temp.u(12)::uuid,'petshop','open',now()-interval '3 hours',10000),
 (pg_temp.sh(13),pg_temp.ba(),pg_temp.u(13)::uuid,'petshop','open',((pg_temp.today()-1)::timestamp+interval '22 hours') at time zone 'Asia/Jakarta',10000),
 (pg_temp.sh(14),pg_temp.ba(),pg_temp.u(14)::uuid,'petshop','open',((pg_temp.today()-2)::timestamp+interval '10 hours') at time zone 'Asia/Jakarta',10000),
 (pg_temp.sh(19),pg_temp.ba(),pg_temp.u(19)::uuid,'petshop','open',now()-interval '5 days',10000);
update accounting_locks set closed_until=null;
-- penjualan langsung (tanpa pemicu: hanya shift_id/voided_at/payment_plan/channel yang dibaca aturan)
create function pg_temp.sale(shift uuid,br uuid,ref text,void boolean default false,chan text default null,pend boolean default false) returns void language plpgsql as $$
begin
 perform set_config('session_replication_role','replica',true);
 insert into public.sales(branch_id,no_struk,subtotal,discount,total,metode_bayar,bayar,kembali,cashier_id,shift_id,voided_at,voided_by,void_reason,channel,payment_plan,payments_finalized_at)
  values(br,ref,5000,0,5000,'Tunai',5000,0,pg_temp.u(1)::uuid,shift,case when void then now() end,case when void then pg_temp.u(1)::uuid end,case when void then 'uji batal' end,chan,
   case when pend then '[{"method":"Tunai","amount":5000}]'::jsonb end,null);
 perform set_config('session_replication_role','origin',true);
end$$;
select pg_temp.sale(pg_temp.sh(2),pg_temp.ba(),'SW.A1.1');
select pg_temp.sale(pg_temp.sh(2),pg_temp.ba(),'SW.A1.2',true);
select pg_temp.sale(pg_temp.sh(4),pg_temp.ba(),'SW.A2.1');
select pg_temp.sale(pg_temp.sh(5),pg_temp.ba(),'SW.AD.1');
select pg_temp.sale(pg_temp.sh(6),pg_temp.ba(),'SW.AU.1');
select pg_temp.sale(pg_temp.sh(1),pg_temp.ba(),'SW.OW.1');
select pg_temp.sale(pg_temp.sh(7),pg_temp.bb(),'SW.B.1');
select pg_temp.sale(pg_temp.sh(10),pg_temp.ba(),'SW.VOID.1',true);
select pg_temp.sale(null,pg_temp.ba(),'SW.ONLINE.1',false,'Shopee');
select pg_temp.sale(pg_temp.sh(17),pg_temp.ba(),'SW.PEND.1',false,null,true);
select pg_temp.sale(pg_temp.sh(12),pg_temp.ba(),'SW.OLD.1');
select pg_temp.sale(pg_temp.sh(13),pg_temp.ba(),'SW.NIGHT.1');
select pg_temp.sale(pg_temp.sh(14),pg_temp.ba(),'SW.NIGHT.2');
select pg_temp.sale(pg_temp.sh(19),pg_temp.ba(),'SW.SUP.1');
select pg_temp.sale(pg_temp.sh(20),pg_temp.ba(),'SW.GAGAL.1');
select pg_temp.sale(pg_temp.sh(21),pg_temp.ba(),'SW.HILANG.1');
select pg_temp.sale(pg_temp.sh(22),pg_temp.ba(),'SW.SAKELAR.1');
select pg_temp.sale(pg_temp.sh(23),pg_temp.ba(),'SW.ADM2.1');
select pg_temp.sale(pg_temp.sh(24),pg_temp.bc(),'SW.C.1');
select pg_temp.sale(pg_temp.sh(25),pg_temp.ba(),'SW.IDEM.1');
select pg_temp.sale(pg_temp.sh(26),pg_temp.ba(),'SW.CAD.1');
select pg_temp.sale(pg_temp.sh(15),pg_temp.ba(),'SW.REAL.1');
select pg_temp.sale(pg_temp.sh(3),pg_temp.ba(),'SW.FIN.1');
select pg_temp.sale(pg_temp.sh(18),pg_temp.ba(),'SW.DOK.1');
select pg_temp.sale(pg_temp.sh(8),pg_temp.ba(),'SW.KLINIK.1');
-- barang + perintah SO + laporan (RPC asli oleh Owner)
create temp table it(code text primary key,id uuid);grant all on it to public;
create temp table ords(label text primary key,id uuid);grant all on ords to public;
create temp table cr(k text primary key,v text);grant all on cr to public;
create function pg_temp.iid(c text) returns uuid language sql as $$select id from it where code=c$$;
create function pg_temp.st(k text,v text) returns void language sql as $$insert into cr values(k,v) on conflict(k) do update set v=excluded.v$$;
create function pg_temp.gv(k text) returns text language sql as $$select v from cr where cr.k=$1$$;
create function pg_temp.mkl(c text,wh uuid,qty numeric,cost numeric default 100) returns void language plpgsql as $$begin
 insert into it values(c,gen_random_uuid());
 insert into public.items(id,code,name,unit,item_type,buy_price,sell_price) values(pg_temp.iid(c),'SW-'||c,'Barang '||c,'PCS','Persediaan',cost,1000);
 perform public.stock_in_fifo(wh,pg_temp.iid(c),qty,cost,'fixture','FX-'||c,pg_temp.today()-5,null);
 update public.stock_moves set created_at=now()-interval '10 days' where item_id=pg_temp.iid(c) and source='fixture';end$$;
create function pg_temp.ordp(label text,wh uuid,codes text[]) returns void language plpgsql as $$
declare o uuid:=gen_random_uuid();c text;begin
 insert into public.opname_orders(id,no_opname,warehouse_id,penanggung_jawab,created_at) values(o,'OPO.SW.'||label,wh,'Penghitung fiktif',now()-interval '2 days');
 insert into ords values(label,o);
 foreach c in array codes loop insert into public.opname_order_items(order_id,item_id) values(o,pg_temp.iid(c));end loop;end$$;
create function pg_temp.simpan(label text,counts jsonb,d date) returns void language plpgsql as $$begin
 perform pg_temp.as_(pg_temp.owner());
 perform public.simpan_opname_laporan((select id from ords where ords.label=$1),d,(select coalesce(jsonb_object_agg(pg_temp.iid(k)::text,v),'{}'::jsonb) from jsonb_each(counts) e(k,v)));end$$;
create function pg_temp.dibuat(label text,ts timestamptz) returns void language plpgsql as $$begin
 alter table public.opname_laporan disable trigger opname_laporan_guard; -- hanya uji: menaruh waktu simpan di masa lalu (dibatalkan oleh rollback berkas ini)
 update public.opname_laporan set dibuat_at=ts where order_id=(select id from ords where ords.label=$1);
 alter table public.opname_laporan enable trigger opname_laporan_guard;end$$;
create function pg_temp.batal(label text) returns void language plpgsql as $$begin
 perform pg_temp.as_(pg_temp.owner());
 perform public.batalkan_opname_laporan((select id from public.opname_laporan where order_id=(select id from ords where ords.label=$1)),'Salah hitung, uji batal');end$$;
-- panggilan RPC sebagai peran klien: 'OK|<jsonb>' atau 'ERR|<sqlstate>|<pesan>'; efek dibatalkan
create function pg_temp.rpr(stmt text,uid text) returns text language plpgsql as $$
declare v text;s text;begin
 perform pg_temp.as_(uid);
 begin set local role authenticated;execute 'select ('||stmt||')::text' into v;reset role;raise exception 'TRY_OK';
 exception when others then get stacked diagnostics s=returned_sqlstate;reset role;return case when sqlerrm='TRY_OK' then 'OK|'||coalesce(v,'') else 'ERR|'||s||'|'||sqlerrm end;end;end$$;
create function pg_temp.j(t text) returns jsonb language sql as $$select case when t like 'OK|%' and substr(t,4) ~ '^[\[{]' then substr(t,4)::jsonb end$$;
create function pg_temp.cek(uid int,shift uuid,kunci boolean default false) returns jsonb language sql as $$
 select pg_temp.j(pg_temp.rpr(format('public.so_parsial_wajib_cek(%L,%L)',shift,kunci),pg_temp.u(uid)))$$;
create function pg_temp.cekp(uid int,shift uuid,prep text[]) returns jsonb language plpgsql as $$
declare v text;s text;q text;begin
 perform pg_temp.as_(pg_temp.u(uid));
 begin
  foreach q in array prep loop execute q; end loop;
  set local role authenticated;select public.so_parsial_wajib_cek(shift,false)::text into v;reset role;raise exception 'TRY_OK';
 exception when others then reset role;return case when sqlerrm='TRY_OK' then v::jsonb else jsonb_build_object('err',sqlerrm) end;end;end$$;
create function pg_temp.kep(uid int,shift uuid) returns text language sql as $$select pg_temp.cek(uid,shift)->>'keputusan'$$;
-- tutup shift seperti aplikasi (UPDATE langsung sebagai peran klien); efek DIBATALKAN. prep = daftar SQL yang dijalankan lebih dulu (sebagai superuser, dalam sub-blok yang sama)
create function pg_temp.close_try(uid int,shift uuid,prep text[] default null,extra text default '',exp numeric default 0,brk jsonb default '{}') returns text language plpgsql as $$
declare n int;s text;q text;begin
 perform pg_temp.as_(pg_temp.u(uid));
 begin
  if prep is not null then foreach q in array prep loop execute q; end loop; end if;
  set local role authenticated;
  execute format('update public.cashier_shifts set status=%L,closed_at=now(),closing_balance=%s,expected_cash=%s,selisih=0,closing_breakdown=%L %s where id=%L and status=%L','closed',exp,exp,brk,extra,shift,'open');
  get diagnostics n=row_count;reset role;raise exception 'TRY_OK|%',n;
 exception when others then get stacked diagnostics s=returned_sqlstate;reset role;
  return case when sqlerrm like 'TRY_OK|%' then 'OK|'||substr(sqlerrm,8) else 'ERR|'||s||'|'||sqlerrm end;end;end$$;
-- sama, tetapi efek TINGGAL (untuk penutupan sungguhan dalam urutan uji)
create function pg_temp.close_do(uid int,shift uuid) returns text language plpgsql as $$
declare n int;s text;begin
 perform pg_temp.as_(pg_temp.u(uid));
 begin
  set local role authenticated;
  update public.cashier_shifts set status='closed',closed_at=now(),closing_balance=0,expected_cash=0,selisih=0,closing_breakdown='{}'::jsonb where id=shift and status='open';
  get diagnostics n=row_count;reset role;return 'OK|'||n;
 exception when others then get stacked diagnostics s=returned_sqlstate;reset role;return 'ERR|'||s||'|'||sqlerrm;end;end$$;
create function pg_temp.upd_try(uid int,shift uuid,setc text) returns text language plpgsql as $$
declare n int;s text;begin
 perform pg_temp.as_(pg_temp.u(uid));
 begin set local role authenticated;execute format('update public.cashier_shifts set %s where id=%L',setc,shift);get diagnostics n=row_count;reset role;raise exception 'TRY_OK|%',n;
 exception when others then get stacked diagnostics s=returned_sqlstate;reset role;return case when sqlerrm like 'TRY_OK|%' then 'OK|'||substr(sqlerrm,8) else 'ERR|'||s||'|'||sqlerrm end;end;end$$;
create function pg_temp.ok_(t text) returns boolean language sql as $$select t like 'OK|%'$$;
create function pg_temp.dbmap() returns jsonb language plpgsql as $$
declare r record;m jsonb:='{}';v text;begin
 for r in select n.nspname s,c.relname t from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' and n.nspname in('public','clinic_private') and c.relname not like 'so_parsial_wajib%' order by 1,2 loop
  execute format('select md5(coalesce(string_agg(x::text,''|'' order by x::text),'''')) from %I.%I x',r.s,r.t) into v;
  m:=m||jsonb_build_object(r.s||'.'||r.t,v);
 end loop;return m;end$$;
create function pg_temp.qv(q text) returns text language plpgsql as $$declare v text;begin execute q into v;return v;exception when others then return null;end$$;
create function pg_temp.n_log() returns bigint language sql as $$select coalesce(pg_temp.qv('select count(*) from public.so_parsial_wajib_log'),'-1')::bigint$$;
create function pg_temp.act(uid int,stmt text) returns text language plpgsql as $$declare s text;begin
 perform pg_temp.as_(pg_temp.u(uid));
 begin set local role authenticated;execute stmt;reset role;return 'OK';exception when others then get stacked diagnostics s=returned_sqlstate;reset role;return 'ERR|'||s||'|'||sqlerrm;end;end$$;

do $$begin
 perform pg_temp.mkl('a1',pg_temp.wa(),10);perform pg_temp.mkl('a2',pg_temp.wa(),10);perform pg_temp.mkl('a3',pg_temp.wa(),10);perform pg_temp.mkl('a4',pg_temp.wa(),10);perform pg_temp.mkl('a5',pg_temp.wa(),10);
 perform pg_temp.mkl('a6',pg_temp.wa(),10);perform pg_temp.mkl('a7',pg_temp.wa(),10);perform pg_temp.mkl('a8',pg_temp.wa(),10);perform pg_temp.mkl('a9',pg_temp.wa(),10);perform pg_temp.mkl('a10',pg_temp.wa(),10);
 perform pg_temp.mkl('v1',pg_temp.wv(),10);perform pg_temp.mkl('b1',pg_temp.wb(),10);
 perform pg_temp.ordp('batal',pg_temp.wa(),array['a1']);perform pg_temp.ordp('vet',pg_temp.wv(),array['v1']);perform pg_temp.ordp('cabb',pg_temp.wb(),array['b1']);
 perform pg_temp.ordp('kemarin',pg_temp.wa(),array['a2']);perform pg_temp.ordp('lamasimpan',pg_temp.wa(),array['a3']);perform pg_temp.ordp('tglkemarin',pg_temp.wa(),array['a4']);
 perform pg_temp.ordp('hilanglist',pg_temp.wa(),array['a5']);perform pg_temp.ordp('valid',pg_temp.wa(),array['a6']);perform pg_temp.ordp('semalam',pg_temp.wa(),array['a7']);
 perform pg_temp.ordp('batal2',pg_temp.wa(),array['a8']);perform pg_temp.ordp('valid4',pg_temp.wa(),array['a3']);perform pg_temp.ordp('valid3',pg_temp.wa(),array['a8']);perform pg_temp.ordp('valid2',pg_temp.wa(),array['a9']);
end$$;

-- ═════════ A. BAWAAN MATI: perilaku lama persis ═════════
select pg_temp.ok(pg_temp.qv($q$select (berlaku_mulai is null)::text from public.so_parsial_wajib_setelan$q$)='true' and pg_temp.qv($q$select count(*)::text from public.so_parsial_wajib_setelan$q$)='1','A1 terpasang MATI: satu baris sakelar, berlaku_mulai NULL');
select pg_temp.ok(pg_temp.qv($q$select count(*)::text from public.so_parsial_wajib_log$q$)='0' and pg_temp.qv($q$select count(*)::text from public.so_parsial_wajib_pengecualian$q$)='0','A1 log dan pengecualian kosong saat dipasang');
select pg_temp.ok(pg_temp.close_try(2,pg_temp.sh(2)) = 'OK|1','A2 MATI: kasir yang punya penjualan dan tanpa SO tetap bisa menutup shift (perilaku lama)');
select pg_temp.ok(pg_temp.kep(2,pg_temp.sh(2))='TIDAK_BERLAKU' and (pg_temp.cek(2,pg_temp.sh(2)))->>'aktif'='false','A3 MATI: cek mengatakan TIDAK_BERLAKU (aktif=false)');
select pg_temp.ok(pg_temp.rpr(format('public.so_parsial_wajib_cek(%L,true)','00000000-0000-0000-0000-000000000000'),pg_temp.u(2)) like 'OK|%TIDAK_BERLAKU%','A3 MATI: cek dengan id sembarang tidak galat (tidak ada jalur galat baru saat mati)');
select pg_temp.ok(pg_temp.upd_try(2,pg_temp.sh(2),'opened_at=opened_at-interval ''1 day''') = 'OK|1','A4 MATI: kolom identitas shift petshop masih bisa diubah seperti dulu (pembekuan hanya saat aturan berlaku)');
select pg_temp.ok(pg_temp.qb($q$select not has_table_privilege('authenticated','public.so_parsial_wajib_setelan','select') and not has_table_privilege('authenticated','public.so_parsial_wajib_setelan','update')
 and not has_table_privilege('authenticated','public.so_parsial_wajib_log','select') and not has_table_privilege('authenticated','public.so_parsial_wajib_pengecualian','insert')
 and not has_table_privilege('anon','public.so_parsial_wajib_setelan','select') and not has_table_privilege('service_role','public.so_parsial_wajib_pengecualian','select')$q$),'A5 peran klien (authenticated/anon/service_role) tidak punya hak apa pun atas tiga tabel baru');
select pg_temp.ok(pg_temp.rpr('(select count(*) from public.so_parsial_wajib_setelan)',pg_temp.owner()) like 'ERR|42501%','A5 Owner pun tidak bisa membaca tabel sakelar langsung (hanya lewat fungsi)');

-- ═════════ B. MENYALAKAN / MEMATIKAN: hanya Owner/Admin/Admin Umum, alasan wajib, tercatat ═════════
select pg_temp.ok(pg_temp.rpr(format('public.atur_so_parsial_wajib(%L,%L)',now()-interval '1 hour','uji'),pg_temp.u(2)) like 'ERR|42501|SO_PARSIAL_ATUR_DITOLAK%','B1 kasir tidak boleh menyalakan');
select pg_temp.ok(pg_temp.rpr(format('public.atur_so_parsial_wajib(%L,%L)',now()-interval '1 hour','uji'),pg_temp.u(3)) like 'ERR|42501|SO_PARSIAL_ATUR_DITOLAK%','B1 Finance tidak boleh menyalakan');
select pg_temp.ok(pg_temp.rpr(format('public.atur_so_parsial_wajib(%L,%L)',now()-interval '1 hour','uji'),pg_temp.u(18)) like 'ERR|42501|SO_PARSIAL_ATUR_DITOLAK%','B1 Dokter tidak boleh menyalakan');
select pg_temp.ok(pg_temp.rpr(format('public.atur_so_parsial_wajib(%L,%L)',now()-interval '1 hour','uji'),pg_temp.u(16)) like 'ERR%','B1 Admin Online ditolak');
select pg_temp.ok(pg_temp.rpr(format('public.atur_so_parsial_wajib(%L,%L)',now()-interval '1 hour','  '),pg_temp.owner()) like 'ERR|22023|SO_PARSIAL_ATUR_DITOLAK%','B2 tanpa alasan ditolak');
select pg_temp.ok(pg_temp.rpr(format('public.atur_so_parsial_wajib(%L,null)',now()-interval '1 hour'),pg_temp.owner()) like 'ERR|22023%','B2 alasan NULL ditolak');
select pg_temp.ok(pg_temp.rpr(format('public.atur_so_parsial_wajib(%L,%L)',now()-interval '2 days','uji'),pg_temp.owner()) like 'ERR|22023|SO_PARSIAL_ATUR_DITOLAK: tanggal%','B3 tanggal berlaku lebih dari sehari ke belakang ditolak (salah ketik)');
select pg_temp.ok(pg_temp.rpr(format('public.atur_so_parsial_wajib(%L,%L)',now()+interval '61 days','uji'),pg_temp.owner()) like 'ERR|22023|SO_PARSIAL_ATUR_DITOLAK: tanggal%','B3 tanggal berlaku lebih dari 60 hari ke depan ditolak');
select pg_temp.ok(pg_temp.rpr('public.atur_so_parsial_wajib(''infinity''::timestamptz,''uji'')',pg_temp.owner()) like 'ERR|22023%','B3 tanggal tak hingga ditolak');
select pg_temp.ok(pg_temp.qv($q$select (berlaku_mulai is null)::text from public.so_parsial_wajib_setelan$q$)='true' and pg_temp.n_log()=0,'B4 semua penolakan tidak mengubah sakelar dan tidak menulis log');
select pg_temp.ok(pg_temp.rpr('public.so_parsial_wajib_status()',pg_temp.u(2)) like 'ERR|42501%' and pg_temp.rpr('public.so_parsial_wajib_status()',pg_temp.owner()) like 'OK|%"aktif": false%','B5 status sakelar hanya untuk Owner/Admin (kasir ditolak; Owner melihat aktif=false)');
-- Owner menyalakan: berlaku untuk shift yang dibuka 1 jam lalu atau sesudahnya (shift sekarang kena; shift 3 jam lalu bebas)
select pg_temp.act(1,$s$select public.atur_so_parsial_wajib(now()-interval '1 hour','Mulai berlaku uji')$s$);
select pg_temp.ok(pg_temp.qv($q$select (berlaku_mulai is not null)::text from public.so_parsial_wajib_setelan$q$)='true' and pg_temp.n_log()=1
 and pg_temp.qv(format($q$select (actor=%L::uuid and actor_role='OWNER' and lama is null and baru is not null and alasan='Mulai berlaku uji')::text from public.so_parsial_wajib_log$q$,pg_temp.owner()))='true','B6 Owner menyalakan: sakelar terisi dan SATU baris log (siapa, peran, lama->baru, alasan)');
select pg_temp.ok(pg_temp.qv(format($q$select (diubah_oleh=%L::uuid)::text from public.so_parsial_wajib_setelan$q$,pg_temp.owner()))='true','B6 kolom diubah_oleh diisi server dengan akun yang menyalakan');
select pg_temp.ok(pg_temp.rpr('public.so_parsial_wajib_status()',pg_temp.u(5)) like 'OK|%"aktif": true%','B7 Admin dapat membaca status (aktif)');
select pg_temp.ok(pg_temp.try_($q$update public.so_parsial_wajib_setelan set berlaku_mulai=null$q$)=false,'B8 UPDATE langsung (SQL) tanpa alasan ditolak: perubahan sakelar wajib alasan');
select pg_temp.ok(pg_temp.try_($q$update public.so_parsial_wajib_setelan set berlaku_mulai=null,catatan='  '$q$)=false and pg_temp.try_($q$update public.so_parsial_wajib_setelan set berlaku_mulai=null,catatan='ab'$q$)=false,'B8b alasan kosong atau kurang dari 3 huruf pada perubahan langsung ditolak');
select pg_temp.ok(pg_temp.try_($q$delete from public.so_parsial_wajib_setelan$q$)=false and pg_temp.try_($q$truncate public.so_parsial_wajib_setelan$q$)=false,'B8 sakelar tidak bisa dihapus atau dikosongkan');
select pg_temp.ok(pg_temp.try_($q$update public.so_parsial_wajib_log set alasan='x'$q$)=false and pg_temp.try_($q$delete from public.so_parsial_wajib_log$q$)=false and pg_temp.try_($q$truncate public.so_parsial_wajib_log$q$)=false,'B9 log kekal (tidak bisa diubah/dihapus/dikosongkan, bahkan oleh superuser)');
select pg_temp.ok(pg_temp.try_($q$update public.so_parsial_wajib_setelan set catatan='lewat sql wajib tercatat'$q$) and pg_temp.n_log()=2,'B10 perubahan lewat SQL (Owner/DBA) tetap tercatat di log walau bukan lewat fungsi');

-- ═════════ C. KASIR: penjualan tanpa SO = diblokir ═════════
select pg_temp.ok(pg_temp.close_try(2,pg_temp.sh(2)) like 'ERR|42501|SO_PARSIAL_WAJIB: Buat SO parsial hari ini dulu','C1 kasir dengan penjualan dan tanpa SO: DITOLAK dengan kalimat "Buat SO parsial hari ini dulu" dan kode SO_PARSIAL_WAJIB');
select pg_temp.ok((select status from public.cashier_shifts where id=pg_temp.sh(2))='open' and (select closed_at is null from public.cashier_shifts where id=pg_temp.sh(2)),'C1 shift tetap terbuka setelah ditolak');
select pg_temp.ok((pg_temp.cek(2,pg_temp.sh(2)))->>'keputusan'='BLOKIR' and (pg_temp.cek(2,pg_temp.sh(2)))->>'wajib'='true' and (pg_temp.cek(2,pg_temp.sh(2)))->>'ada_so'='false'
 and (pg_temp.cek(2,pg_temp.sh(2)))->>'jumlah_penjualan'='1' and (pg_temp.cek(2,pg_temp.sh(2)))->>'peran_admin'='false','C2 layar (cek) = penentu yang sama: BLOKIR, 1 penjualan (satu lagi batal tidak dihitung), belum ada SO');
select pg_temp.ok(pg_temp.close_try(9,pg_temp.sh(9))='OK|1' and pg_temp.kep(9,pg_temp.sh(9))='BOLEH' and (pg_temp.cek(9,pg_temp.sh(9)))->>'punya_penjualan'='false','C3 shift TANPA penjualan menutup bebas');
select pg_temp.ok(pg_temp.close_try(10,pg_temp.sh(10))='OK|1','C3 shift yang hanya punya penjualan BATAL menutup bebas');
select pg_temp.ok(pg_temp.close_try(11,pg_temp.sh(11))='OK|1','C3 catatan online marketplace (channel terisi, tanpa shift_id) tidak dihitung: shift menutup bebas');
select pg_temp.ok(pg_temp.close_try(17,pg_temp.sh(17)) like 'ERR|%Pembayaran masih diproses%' and pg_temp.close_try(17,pg_temp.sh(17)) not like '%SO_PARSIAL%','C4 struk setengah jadi tidak dihitung sebagai penjualan: yang menolak penjaga lama (Pembayaran masih diproses), bukan aturan SO');
select pg_temp.ok(pg_temp.close_try(12,pg_temp.sh(12))='OK|1' and pg_temp.kep(12,pg_temp.sh(12))='TIDAK_BERLAKU','C5 shift yang dibuka SEBELUM tanggal berlaku bebas walau punya penjualan');
select pg_temp.ok(pg_temp.close_try(8,pg_temp.sh(8))='OK|1' and pg_temp.kep(8,pg_temp.sh(8))='TIDAK_BERLAKU','C6 shift KLINIK tidak disentuh (penjualan tertaut pun tak peduli)');
select pg_temp.ok(pg_temp.close_try(24,pg_temp.sh(24))='OK|1' and (pg_temp.cek(24,pg_temp.sh(24)))->>'tanpa_gudang_retail'='true','C7 cabang tanpa gudang RETAIL aktif: tidak ada yang bisa dihitung, shift tidak dikunci');
select pg_temp.ok(pg_temp.close_try(7,pg_temp.sh(7)) like 'ERR|42501|SO_PARSIAL_WAJIB%','C8 kasir cabang B dengan penjualan dan tanpa SO di cabangnya: DITOLAK');
select pg_temp.ok(pg_temp.upd_try(2,pg_temp.sh(2),'opening_balance=12345')='OK|1','C9 mengubah kolom lain tanpa menutup (modal awal) tidak terkena aturan');
select pg_temp.ok(pg_temp.upd_try(2,pg_temp.sh(2),'opened_at=opened_at-interval ''1 day''') like 'ERR|42501|SO_PARSIAL_WAJIB_FIELD_BEKU%','C10 selagi aturan berlaku jam buka tidak bisa dimundurkan (supaya lolos dari tanggal berlaku)');
select pg_temp.ok(pg_temp.upd_try(2,pg_temp.sh(2),'branch_id='||quote_literal(pg_temp.bb())) like 'ERR|42501|SO_PARSIAL_WAJIB_FIELD_BEKU%' and pg_temp.upd_try(2,pg_temp.sh(2),'shift_type=''klinik''') like 'ERR|42501|SHIFT_FIELD_IMMUTABLE%' and pg_temp.upd_try(2,pg_temp.sh(2),'opened_by='||quote_literal(pg_temp.u(4))) like 'ERR|42501|SO_PARSIAL_WAJIB_FIELD_BEKU%','C10 cabang dan pemilik juga tidak bisa dipindah selagi aturan berlaku (jenis shift sudah dijaga penjaga lama SHIFT_FIELD_IMMUTABLE yang berjalan lebih dulu)');
select pg_temp.ok(pg_temp.close_try(3,pg_temp.sh(3)) like 'ERR|42501|SO_PARSIAL_WAJIB:%' and pg_temp.close_try(18,pg_temp.sh(18)) like 'ERR|42501|SO_PARSIAL_WAJIB:%' and pg_temp.kep(3,pg_temp.sh(3))='BLOKIR','C8b Finance dan Dokter bukan peran admin: tanpa SO tetap DIBLOKIR (hanya Owner/Admin/Admin Umum yang dikecualikan)');
select pg_temp.ok(pg_temp.upd_try(2,pg_temp.sh(2),'status=''void''') like 'ERR|42501|SO_PARSIAL_WAJIB:%' and pg_temp.upd_try(9,pg_temp.sh(9),'status=''void''')='OK|1','C13 status aneh bukan jalan keluar: setiap peralihan keluar dari open diperiksa (shift berpenjualan diblokir; shift tanpa penjualan bebas)');
select pg_temp.ok(pg_temp.close_try(2,pg_temp.sh(2),null,', opened_at=opened_at-interval ''10 days''') like 'ERR|42501|SO_PARSIAL_WAJIB:%','C11 menutup SEKALIGUS memundurkan jam buka tetap diblokir (aturan membaca baris lama)');
select pg_temp.ok(pg_temp.upd_try(12,pg_temp.sh(12),'opened_at=opened_at-interval ''1 day''')='OK|1','C12 shift yang bebas (dibuka sebelum berlaku) tidak terkena pembekuan kolom');

-- ═════════ D. SO yang TIDAK memenuhi: kasir tetap diblokir ═════════
select pg_temp.simpan('batal','{"a1":9}'::jsonb,pg_temp.today());select pg_temp.batal('batal');
select pg_temp.ok((select status='batal' and batal_at is not null from public.opname_laporan where order_id=(select id from ords where label='batal')) and pg_temp.close_try(2,pg_temp.sh(2)) like 'ERR|42501|SO_PARSIAL_WAJIB:%'
 and pg_temp.kep(2,pg_temp.sh(2))='BLOKIR','D1 SO yang sudah BATAL tidak dihitung: tetap diblokir');
select pg_temp.simpan('vet','{"v1":9}'::jsonb,pg_temp.today());
select pg_temp.ok((select count(*)=1 from public.opname_laporan where status='aktif' and warehouse_id=pg_temp.wv()) and pg_temp.close_try(2,pg_temp.sh(2)) like 'ERR|42501|SO_PARSIAL_WAJIB:%','D2 SO aktif hari ini di gudang VET (bukan RETAIL) cabang yang sama tidak dihitung');
select pg_temp.simpan('cabb','{"b1":9}'::jsonb,pg_temp.today());
select pg_temp.ok((select count(*)=1 from public.opname_laporan where status='aktif' and warehouse_id=pg_temp.wb()) and pg_temp.close_try(2,pg_temp.sh(2)) like 'ERR|42501|SO_PARSIAL_WAJIB:%','D3 SO aktif hari ini di CABANG LAIN tidak dihitung');
select pg_temp.ok(pg_temp.close_try(7,pg_temp.sh(7))='OK|1','D3 ... tetapi cabang B sendiri sudah punya SO hari ini sehingga kasir B boleh menutup (satu SO per cabang per hari)');
select pg_temp.simpan('kemarin','{"a2":9}'::jsonb,pg_temp.today()-1);select pg_temp.dibuat('kemarin',((pg_temp.today()-1)::timestamp+interval '12 hours') at time zone 'Asia/Jakarta');
select pg_temp.ok(pg_temp.close_try(2,pg_temp.sh(2)) like 'ERR|42501|SO_PARSIAL_WAJIB:%','D4 SO tanggal KEMARIN (dibuat kemarin) tidak memenuhi shift hari ini');
select pg_temp.simpan('lamasimpan','{"a3":9}'::jsonb,pg_temp.today());select pg_temp.dibuat('lamasimpan',now()-interval '3 days');
select pg_temp.ok(pg_temp.close_try(2,pg_temp.sh(2)) like 'ERR|42501|SO_PARSIAL_WAJIB:%','D5 SO bertanggal hari ini tetapi disimpan 3 hari lalu (tanggal diketik palsu) tidak dihitung');
select pg_temp.simpan('tglkemarin','{"a4":9}'::jsonb,pg_temp.today()-1);
select pg_temp.ok((select count(*)=1 from public.opname_laporan where order_id=(select id from ords where label='tglkemarin') and tanggal=pg_temp.today()-1 and (dibuat_at at time zone 'Asia/Jakarta')::date=pg_temp.today())
 and pg_temp.close_try(2,pg_temp.sh(2)) like 'ERR|42501|SO_PARSIAL_WAJIB:%','D6 SO disimpan hari ini tetapi bertanggal kemarin tidak dihitung (aturan: tanggal = hari itu)');
select pg_temp.simpan('hilanglist','{"a5":9}'::jsonb,pg_temp.today());
do $$begin perform set_config('session_replication_role','replica',true);delete from public.opname_order_items where order_id=(select id from ords where label='hilanglist');perform set_config('session_replication_role','origin',true);end$$;
select pg_temp.ok((select count(*)=1 from public.opname_laporan where order_id=(select id from ords where label='hilanglist') and status='aktif') and pg_temp.close_try(2,pg_temp.sh(2)) like 'ERR|42501|SO_PARSIAL_WAJIB:%','D7 laporan yang perintahnya tidak lagi punya daftar barang (bukan SO parsial) tidak dihitung');
select pg_temp.ok((select count(*) from public.opname_laporan where status='aktif')=6 and pg_temp.kep(2,pg_temp.sh(2))='BLOKIR','D8 ada enam laporan aktif lain (VET, cabang B, kemarin, simpan lama, tanggal kemarin, tanpa daftar) dan kasir A tetap BLOKIR: tidak satu pun memenuhi');

-- ═════════ E. Owner/Admin/Admin Umum: tidak pernah terkunci, alasan wajib dan tercatat ═════════
select pg_temp.ok(pg_temp.close_try(1,pg_temp.sh(1)) like 'ERR|42501|SO_PARSIAL_ALASAN_WAJIB:%' and pg_temp.close_try(5,pg_temp.sh(5)) like 'ERR|42501|SO_PARSIAL_ALASAN_WAJIB:%' and pg_temp.close_try(6,pg_temp.sh(6)) like 'ERR|42501|SO_PARSIAL_ALASAN_WAJIB:%','E1 Owner, Admin, Admin Umum tanpa SO dan tanpa alasan: SO_PARSIAL_ALASAN_WAJIB (bukan SO_PARSIAL_WAJIB)');
select pg_temp.ok(pg_temp.kep(5,pg_temp.sh(5))='ALASAN_WAJIB' and (pg_temp.cek(5,pg_temp.sh(5)))->>'peran_admin'='true' and (pg_temp.cek(5,pg_temp.sh(5)))->>'alasan_tercatat'='false','E2 layar: keputusan ALASAN_WAJIB bagi admin');
select pg_temp.ok(pg_temp.rpr(format('public.so_parsial_wajib_catat_alasan(%L,%L)',pg_temp.sh(2),'alasan kasir tidak boleh'),pg_temp.u(2)) like 'ERR|42501|SO_PARSIAL_ALASAN_DITOLAK%'
 and pg_temp.rpr(format('public.so_parsial_wajib_catat_alasan(%L,%L)',pg_temp.sh(2),'alasan finance tidak boleh'),pg_temp.u(3)) like 'ERR|42501|SO_PARSIAL_ALASAN_DITOLAK%'
 and pg_temp.rpr(format('public.so_parsial_wajib_catat_alasan(%L,%L)',pg_temp.sh(2),'alasan dokter tidak boleh'),pg_temp.u(18)) like 'ERR|42501|SO_PARSIAL_ALASAN_DITOLAK%'
 and pg_temp.rpr(format('public.so_parsial_wajib_catat_alasan(%L,%L)',pg_temp.sh(2),'alasan admin online tidak boleh'),pg_temp.u(16)) like 'ERR%','E3 hanya Owner/Admin/Admin Umum yang boleh mencatat alasan (kasir, Finance, Dokter, Admin Online ditolak)');
select pg_temp.ok(pg_temp.rpr(format('public.so_parsial_wajib_catat_alasan(%L,%L)',pg_temp.sh(5),'pendek'),pg_temp.u(5)) like 'ERR|22023%' and pg_temp.rpr(format('public.so_parsial_wajib_catat_alasan(%L,null)',pg_temp.sh(5)),pg_temp.u(5)) like 'ERR|22023%'
 and pg_temp.rpr(format('public.so_parsial_wajib_catat_alasan(%L,%L)',pg_temp.sh(5),repeat('x',501)),pg_temp.u(5)) like 'ERR|22023%','E4 alasan kurang dari 10 / kosong / lebih dari 500 karakter ditolak');
select pg_temp.ok(pg_temp.qv($q$select count(*)::text from public.so_parsial_wajib_pengecualian$q$)='0','E4 penolakan tidak menulis baris pengecualian');
-- admin mencatat alasan SEBELUM tutup (satu transaksi uji persisten untuk admin 5, 6, 1 pada shift sendiri)
create function pg_temp.catat(uid int,shift uuid,alasan text) returns text language plpgsql as $$declare s text;begin
 perform pg_temp.as_(pg_temp.u(uid));
 begin set local role authenticated;perform public.so_parsial_wajib_catat_alasan(shift,alasan);reset role;return 'OK';
 exception when others then get stacked diagnostics s=returned_sqlstate;reset role;return 'ERR|'||s||'|'||sqlerrm;end;end$$;
select pg_temp.catat(5,pg_temp.sh(5),'SO belum sempat dibuat, toko ramai sekali');
select pg_temp.ok(pg_temp.qv(format($q$select count(*)::text from public.so_parsial_wajib_pengecualian where shift_id=%L and actor_id=%L::uuid and actor_role='ADMIN' and branch_id=%L and alasan='SO belum sempat dibuat, toko ramai sekali'$q$,pg_temp.sh(5),pg_temp.u(5),pg_temp.ba()))='1','E5 alasan Admin tercatat: shift, cabang, aktor, peran, alasan');
select pg_temp.ok(pg_temp.kep(5,pg_temp.sh(5))='BOLEH_ALASAN' and pg_temp.close_try(5,pg_temp.sh(5))='OK|1','E6 Admin dengan alasan segar menutup shift (tanpa SO): BOLEH_ALASAN');
select pg_temp.ok(pg_temp.close_try(6,pg_temp.sh(6)) like 'ERR|42501|SO_PARSIAL_ALASAN_WAJIB:%','E7 alasan milik ADMIN lain / shift lain tidak berlaku bagi Admin Umum');
select pg_temp.catat(5,pg_temp.sh(6),'Admin lain menulis alasan untuk shift orang lain');
select pg_temp.ok(pg_temp.close_try(6,pg_temp.sh(6)) like 'ERR|42501|SO_PARSIAL_ALASAN_WAJIB:%','E7 alasan yang ditulis aktor LAIN untuk shift ini tidak berlaku bagi penutupnya');
select pg_temp.catat(6,pg_temp.sh(6),'Admin Umum menutup tanpa SO karena stok sedang dipindah');
select pg_temp.ok(pg_temp.qv(format($q$select actor_role from public.so_parsial_wajib_pengecualian where shift_id=%L and actor_id=%L::uuid$q$,pg_temp.sh(6),pg_temp.u(6)))='ADMIN_UMUM' and pg_temp.close_try(6,pg_temp.sh(6))='OK|1','E8 Admin Umum dengan alasan sendiri menutup (peran ADMIN_UMUM tercatat)');
-- alasan basi (31 menit) dan alasan 29 menit untuk Owner
select pg_temp.try_(format($q$insert into public.so_parsial_wajib_pengecualian(shift_id,branch_id,actor_id,actor_role,alasan,dibuat_at) values(%L,%L,%L,'OWNER','alasan lama sekali sudah basi',now()-interval '31 minutes')$q$,pg_temp.sh(1),pg_temp.ba(),pg_temp.u(1)));
select pg_temp.ok(pg_temp.close_try(1,pg_temp.sh(1)) like 'ERR|42501|SO_PARSIAL_ALASAN_WAJIB:%','E9 alasan berumur 31 menit sudah basi: ALASAN_WAJIB lagi');
select pg_temp.try_(format($q$insert into public.so_parsial_wajib_pengecualian(shift_id,branch_id,actor_id,actor_role,alasan,dibuat_at) values(%L,%L,%L,'OWNER','alasan masih segar 29 menit',now()-interval '29 minutes')$q$,pg_temp.sh(1),pg_temp.ba(),pg_temp.u(1)));
select pg_temp.ok(pg_temp.close_try(1,pg_temp.sh(1))='OK|1','E9 alasan berumur 29 menit masih berlaku: Owner menutup');
select pg_temp.ok(pg_temp.try_($q$update public.so_parsial_wajib_pengecualian set alasan='diubah semaunya'$q$)=false and pg_temp.try_($q$delete from public.so_parsial_wajib_pengecualian$q$)=false and pg_temp.try_($q$truncate public.so_parsial_wajib_pengecualian$q$)=false,'E10 jejak pengecualian kekal (tidak bisa diubah/dihapus/dikosongkan)');
select pg_temp.ok(pg_temp.rpr(format('public.so_parsial_wajib_catat_alasan(%L,%L)',pg_temp.sh(9),'shift tanpa penjualan tidak perlu alasan'),pg_temp.u(5)) like 'OK|%"perlu": false%' and pg_temp.qv(format($q$select count(*)::text from public.so_parsial_wajib_pengecualian where shift_id=%L$q$,pg_temp.sh(9)))='0','E11 shift yang tidak perlu alasan tidak menulis baris pengecualian (tidak ada sampah log)');

-- ═════════ F. SATU SO MEMENUHI SEMUA SHIFT HARI ITU, dibuat akun mana pun ═════════
select pg_temp.simpan('valid','{"a6":9}'::jsonb,pg_temp.today());
select pg_temp.ok((select count(*)=1 from public.opname_laporan l where l.order_id=(select id from ords where label='valid') and l.status='aktif' and l.dibuat_oleh=pg_temp.owner()::uuid and l.warehouse_id=pg_temp.wa()),'F0 SO valid: aktif, hari ini, gudang RETAIL cabang A, dibuat OWNER (akun lain dari kasir)');
select pg_temp.ok(pg_temp.kep(2,pg_temp.sh(2))='BOLEH' and (pg_temp.cek(2,pg_temp.sh(2)))->>'ada_so'='true' and (pg_temp.cek(2,pg_temp.sh(2)))->>'wajib'='false','F1 layar: ada SO -> BOLEH');
select pg_temp.ok(pg_temp.close_try(2,pg_temp.sh(2))='OK|1','F2 kasir A1 menutup setelah ada SO hari ini yang dibuat akun LAIN');
select pg_temp.ok(pg_temp.close_try(4,pg_temp.sh(4))='OK|1','F3 kasir A2 (shift lain, hari sama): SO yang sama memenuhi semua shift');
select pg_temp.ok(pg_temp.close_try(4,pg_temp.sh(4),null,'',0,'{}')='OK|1' and pg_temp.close_try(26,pg_temp.sh(26))='OK|1','F4 shift ketiga hari yang sama juga lolos (tanpa batas jumlah shift per SO)');
select pg_temp.ok(pg_temp.close_try(5,pg_temp.sh(5))='OK|1' and pg_temp.close_try(1,pg_temp.sh(1))='OK|1','F5 Admin/Owner menutup tanpa perlu alasan bila SO sudah ada');
select pg_temp.ok(pg_temp.rpr(format('public.so_parsial_wajib_catat_alasan(%L,%L)',pg_temp.sh(1),'alasan tidak diperlukan karena SO ada'),pg_temp.owner()) like 'OK|%"perlu": false%','F5 catat alasan saat SO ada: perlu=false, tidak menulis');
-- menutup SUNGGUHAN, lalu tutup ulang (idempoten) dan batalkan SO sesudahnya
select pg_temp.st('f6',pg_temp.close_do(25,pg_temp.sh(25)));
select pg_temp.ok(pg_temp.gv('f6')='OK|1' and (select status='closed' from public.cashier_shifts where id=pg_temp.sh(25)),'F6 penutupan sungguhan berhasil (satu baris)');
select pg_temp.ok(pg_temp.kep(25,pg_temp.sh(25))='TIDAK_BERLAKU','F6b shift yang sudah tertutup: penentu mengatakan TIDAK_BERLAKU');
select pg_temp.ok(pg_temp.close_do(25,pg_temp.sh(25))='OK|0','F7 tutup ulang shift yang sudah tertutup: 0 baris, tanpa galat (idempoten, aturan tidak memukul dua kali)');
select pg_temp.batal('valid');
select pg_temp.ok((select status='batal' from public.opname_laporan where order_id=(select id from ords where label='valid')) and (select status='closed' from public.cashier_shifts where id=pg_temp.sh(25)),'F8 membatalkan SO sesudah shift ditutup tidak membuka kembali shift itu');
select pg_temp.ok(pg_temp.upd_try(25,pg_temp.sh(25),'closed_at=closed_at') = 'OK|1','F9 UPDATE tanpa perubahan pada shift tertutup tidak dihalangi aturan SO (aturan hanya memeriksa peralihan terbuka -> tertutup)');
select pg_temp.ok(pg_temp.close_try(15,pg_temp.sh(15)) like 'ERR|42501|SO_PARSIAL_WAJIB:%' and pg_temp.close_try(20,pg_temp.sh(20)) like 'ERR|42501|SO_PARSIAL_WAJIB:%','F10 SO sudah dibatalkan: kasir berikutnya diblokir lagi (aturan membaca status SAAT menutup)');


-- ═════════ F11. Klarifikasi Andri 21 Des: gerbang bergantung pada PERAN PENUTUP (yang menekan tutup), bukan pembuka shift atau penginput penjualan ═════════
select pg_temp.ok((select cashier_id=pg_temp.u(1)::uuid from public.sales where no_struk='SW.OW.1') and (select opened_by=pg_temp.u(1)::uuid from public.cashier_shifts where id=pg_temp.sh(1)),'F11a fixture: shift dibuka OWNER, penjualannya diinput OWNER');
select pg_temp.ok(pg_temp.close_try(2,pg_temp.sh(1)) like 'ERR|42501|SO_PARSIAL_WAJIB: Buat SO parsial hari ini dulu' and pg_temp.kep(2,pg_temp.sh(1))='BLOKIR' and (pg_temp.cek(2,pg_temp.sh(1)))->>'punya_penjualan'='true',
 'F11b shift dibuka Owner dengan penjualan yang diinput Owner, DITUTUP STAFF tanpa SO: DIBLOKIR (penjualan Owner tetap dihitung sebagai "ada penjualan"; yang dinilai peran penutup)');
select pg_temp.ok(pg_temp.close_try(5,pg_temp.sh(26)) like 'ERR|42501|SO_PARSIAL_ALASAN_WAJIB:%' and pg_temp.kep(5,pg_temp.sh(26))='ALASAN_WAJIB','F11c shift dibuka STAFF dengan penjualan, DITUTUP Admin tanpa SO: tidak diblokir tetapi minta alasan');
select pg_temp.catat(5,pg_temp.sh(26),'Admin menutup shift kasir tanpa SO, kasir sudah pulang');
select pg_temp.ok(pg_temp.close_try(5,pg_temp.sh(26))='OK|1' and pg_temp.qv(format($q$select count(*)::text from public.so_parsial_wajib_pengecualian where shift_id=%L and actor_id=%L::uuid and actor_role='ADMIN'$q$,pg_temp.sh(26),pg_temp.u(5)))='1','F11d ... dengan alasan tercatat Admin menutup shift milik STAFF: lolos, alasan terekam (shift, aktor, peran)');
select pg_temp.ok(pg_temp.close_try(1,pg_temp.sh(26)) like 'ERR|42501|SO_PARSIAL_ALASAN_WAJIB:%','F11e alasan Admin tidak ikut berlaku bagi Owner (alasan per aktor) pada shift yang sama');
select pg_temp.simpan('valid4','{"a3":9}'::jsonb,pg_temp.today());
select pg_temp.ok(pg_temp.qv(format($q$select count(*)::text from public.so_parsial_wajib_pengecualian where shift_id=%L$q$,pg_temp.sh(23)))='0' and pg_temp.kep(23,pg_temp.sh(23))='BOLEH' and pg_temp.close_try(23,pg_temp.sh(23))='OK|1'
 and pg_temp.qv(format($q$select count(*)::text from public.so_parsial_wajib_pengecualian where shift_id=%L$q$,pg_temp.sh(23)))='0','F11f Admin menutup shift ketika SO hari itu SUDAH ada: tutup biasa tanpa alasan dan tanpa baris pengecualian');
select pg_temp.ok(pg_temp.close_try(2,pg_temp.sh(1))='OK|1','F11g dengan SO hari itu sudah ada, STAFF boleh menutup shift yang dibuka Owner');
select pg_temp.batal('valid4');

-- ═════════ G. HARI BISNIS WIB: shift semalam, shift dua hari lalu ═════════
select pg_temp.try_($q$select set_config('session_replication_role','replica',true)$q$);select pg_temp.try_($q$update public.so_parsial_wajib_setelan set berlaku_mulai=now()-interval '10 days',catatan='uji: tanggal berlaku dimundurkan'$q$);select set_config('session_replication_role','origin',true);
select pg_temp.batal('kemarin');select pg_temp.batal('tglkemarin');
select pg_temp.ok(pg_temp.close_try(13,pg_temp.sh(13)) like 'ERR|42501|SO_PARSIAL_WAJIB:%' and pg_temp.close_try(14,pg_temp.sh(14)) like 'ERR|42501|SO_PARSIAL_WAJIB:%' and pg_temp.kep(13,pg_temp.sh(13))='BLOKIR' and pg_temp.kep(14,pg_temp.sh(14))='BLOKIR','G1 shift semalam dan shift dua hari lalu: tanpa SO yang cocok (SO kemarin dibatalkan dulu) -> diblokir');
select pg_temp.simpan('semalam','{"a7":9}'::jsonb,pg_temp.today()-1);select pg_temp.dibuat('semalam',((pg_temp.today()-1)::timestamp+interval '21 hours') at time zone 'Asia/Jakarta');
select pg_temp.ok(pg_temp.close_try(13,pg_temp.sh(13))='OK|1' and pg_temp.kep(13,pg_temp.sh(13))='BOLEH','G2 shift dibuka kemarin malam, SO dibuat kemarin (hari BUKA): boleh ditutup lewat tengah malam');
select pg_temp.ok(pg_temp.close_try(14,pg_temp.sh(14)) like 'ERR|42501|SO_PARSIAL_WAJIB:%' and pg_temp.kep(14,pg_temp.sh(14))='BLOKIR','G3 shift dibuka 2 hari lalu: SO kemarin BUKAN hari buka dan BUKAN hari tutup -> tetap diblokir');
select pg_temp.simpan('valid2','{"a9":9}'::jsonb,pg_temp.today());
select pg_temp.ok(pg_temp.close_try(14,pg_temp.sh(14))='OK|1' and pg_temp.close_try(13,pg_temp.sh(13))='OK|1' and pg_temp.kep(14,pg_temp.sh(14))='BOLEH' and pg_temp.kep(13,pg_temp.sh(13))='BOLEH','G4 SO hari ini (hari TUTUP) memenuhi shift yang dibuka kemarin maupun dua hari lalu');
select pg_temp.ok(pg_temp.close_try(19,pg_temp.sh(19))='OK|1' and pg_temp.kep(19,pg_temp.sh(19))='BOLEH','G5 shift 5 hari lalu: SO hari ini (hari tutup) memenuhi');
select pg_temp.batal('valid2');
select pg_temp.ok(pg_temp.close_try(19,pg_temp.sh(19)) like 'ERR|42501|SO_PARSIAL_WAJIB:%' and pg_temp.kep(19,pg_temp.sh(19))='BLOKIR','G6 shift 5 hari lalu tanpa SO di hari buka maupun hari tutup: diblokir (SO kemarin tidak cukup)');

-- ═════════ H. tutup paksa supervisor TIDAK disentuh; shift klinik tidak disentuh ═════════
select pg_temp.ok(pg_temp.rpr(format('public.cashier_shift_supervisor_close(%L,%L,0,%L::jsonb)',pg_temp.sh(19),'Kasir lupa menutup laci sudah lima hari','{}'),pg_temp.u(5)) like 'OK|%closed%','H1 tutup paksa supervisor (DEFINER, alasan >= 10 karakter, jejak sendiri) atas shift petshop yang akan diblokir tetap berjalan');

-- ═════════ I. SAKELAR: mati lagi = perilaku lama; tanggal berlaku di masa depan; Admin Umum ═════════
select pg_temp.ok(pg_temp.close_try(15,pg_temp.sh(15)) like 'ERR|42501|SO_PARSIAL_WAJIB:%','I1 (kontrol) masih diblokir selagi menyala');
select pg_temp.act(6,$s$select public.atur_so_parsial_wajib(null,'Dimatikan sementara oleh admin umum')$s$);
select pg_temp.ok(pg_temp.qv($q$select (berlaku_mulai is null)::text from public.so_parsial_wajib_setelan$q$)='true' and pg_temp.qv($q$select (actor_role='ADMIN_UMUM' and baru is null)::text from public.so_parsial_wajib_log order by id desc limit 1$q$)='true','I2 Admin Umum mematikan; tercatat (baru NULL, peran ADMIN_UMUM)');
select pg_temp.ok(pg_temp.close_try(15,pg_temp.sh(15))='OK|1' and pg_temp.close_try(20,pg_temp.sh(20))='OK|1','I3 sakelar MATI: shift yang tadi diblokir menutup bebas (perilaku lama)');
select pg_temp.act(5,$s$select public.atur_so_parsial_wajib(now()+interval '2 hours','Mulai nanti sore')$s$);
select pg_temp.ok(pg_temp.close_try(15,pg_temp.sh(15))='OK|1' and pg_temp.kep(15,pg_temp.sh(15))='TIDAK_BERLAKU','I4 tanggal berlaku di masa depan: shift yang dibuka sebelum itu bebas');
select pg_temp.ok(pg_temp.qv($q$select count(*)::text from public.so_parsial_wajib_log where actor_role='ADMIN' and baru>now()$q$)='1','I5 Admin menyalakan dengan tanggal masa depan: tercatat');
select pg_temp.act(1,$s$select public.atur_so_parsial_wajib(now()-interval '1 hour','Nyalakan lagi')$s$);
select pg_temp.ok(pg_temp.close_try(15,pg_temp.sh(15)) like 'ERR|42501|SO_PARSIAL_WAJIB:%','I6 dinyalakan lagi: shift yang dibuka setelah tanggal berlaku diblokir lagi');

select pg_temp.try_($q$select set_config('session_replication_role','replica',true)$q$);select pg_temp.try_(format($q$update public.so_parsial_wajib_setelan set berlaku_mulai=%L,catatan='uji batas tepat'$q$,now()));select set_config('session_replication_role','origin',true);
select pg_temp.ok(pg_temp.kep(21,pg_temp.sh(21))='BLOKIR','I6b batas tanggal berlaku: shift dibuka TEPAT pada tanggal berlaku ikut aturan ("pada atau sesudah")');
select pg_temp.try_($q$select set_config('session_replication_role','replica',true)$q$);select pg_temp.try_(format($q$update public.so_parsial_wajib_setelan set berlaku_mulai=%L,catatan='pulihkan'$q$,now()-interval '1 hour'));select set_config('session_replication_role','origin',true);
select pg_temp.catat(23,pg_temp.sh(15),'Alasan Admin 2 untuk shift kasir lain bukan untuk shift sendiri');
select pg_temp.ok(pg_temp.close_try(23,pg_temp.sh(23)) like 'ERR|42501|SO_PARSIAL_ALASAN_WAJIB:%','I7 alasan yang ditulis untuk shift LAIN tidak berlaku bagi shift ini (alasan terikat ke shift)');
-- ═════════ J. PENCARIAN SENDIRI GALAT: kasir ditolak terang-terangan, Owner/Admin tidak terkunci ═════════
select pg_temp.ok(pg_temp.close_try(20,pg_temp.sh(20),array['alter table public.opname_laporan rename column status to status_x']) like 'ERR|P0001|SO_PARSIAL_CEK_GAGAL:%','J1 pencarian galat + kasir: DITOLAK dengan SO_PARSIAL_CEK_GAGAL (tidak diam-diam diizinkan)');
select pg_temp.ok(pg_temp.close_try(23,pg_temp.sh(23),array['alter table public.opname_laporan rename column status to status_x']) like 'ERR|42501|SO_PARSIAL_ALASAN_WAJIB:%','J2 pencarian galat + Admin tanpa alasan: ALASAN_WAJIB (bukan CEK_GAGAL, bukan lolos diam-diam)');
select pg_temp.ok(pg_temp.close_try(23,pg_temp.sh(23),array['alter table public.opname_laporan rename column status to status_x',
  format('insert into public.so_parsial_wajib_pengecualian(shift_id,branch_id,actor_id,actor_role,alasan) values(%L,%L,%L,%L,%L)',pg_temp.sh(23),pg_temp.ba(),pg_temp.u(23),'ADMIN','pencarian galat tetapi toko harus tutup')])='OK|1','J3 pencarian galat + Admin dengan alasan: boleh menutup (tidak pernah terkunci)');
select pg_temp.ok(pg_temp.close_try(9,pg_temp.sh(9),array['alter table public.opname_laporan rename column status to status_x'])='OK|1' ,'J4 shift tanpa penjualan tidak membutuhkan pencarian: tetap lolos walau tabel SO rusak');
select pg_temp.ok((select count(*)=1 from information_schema.columns where table_name='opname_laporan' and column_name='status'),'J5 kolom status kembali utuh sesudah uji (semua perubahan skema uji dibatalkan)');

select pg_temp.ok((pg_temp.cekp(7,pg_temp.sh(7),array['update public.warehouses set is_active=false where id=''c7300000-0000-4000-8000-000000000002''']))->>'tanpa_gudang_retail'='true' and pg_temp.kep(7,pg_temp.sh(7))='BOLEH','I8 gudang RETAIL yang NONAKTIF tidak dihitung sebagai gudang cabang (tanpa gudang aktif: tidak ada yang bisa dihitung, tidak dikunci)');
-- ═════════ K. HAK AKSES, ADMIN ONLINE, TIDAK ADA TULISAN ═════════
select pg_temp.ok(pg_temp.qb($q$select p.prosecdef=false from pg_proc p where p.oid='public.so_parsial_wajib_guard()'::regprocedure$q$) and pg_temp.qb($q$select not has_function_privilege('authenticated','public.so_parsial_wajib_guard()','execute') and not has_function_privilege('anon','public.so_parsial_wajib_guard()','execute')$q$),'K1 trigger = SECURITY INVOKER dan tidak dapat dipanggil klien');
select pg_temp.ok(pg_temp.qb($q$select has_function_privilege('authenticated','public.so_parsial_wajib_cek(uuid,boolean)','execute') and not has_function_privilege('anon','public.so_parsial_wajib_cek(uuid,boolean)','execute') and not has_function_privilege('service_role','public.so_parsial_wajib_cek(uuid,boolean)','execute')
 and has_function_privilege('authenticated','public.atur_so_parsial_wajib(timestamptz,text)','execute') and not has_function_privilege('anon','public.atur_so_parsial_wajib(timestamptz,text)','execute')
 and not has_function_privilege('anon','public.so_parsial_wajib_catat_alasan(uuid,text)','execute') and not has_function_privilege('service_role','public.so_parsial_wajib_catat_alasan(uuid,text)','execute')
 and not has_function_privilege('anon','public.so_parsial_wajib_status()','execute') and not has_function_privilege('service_role','public.atur_so_parsial_wajib(timestamptz,text)','execute')$q$),'K2 hak EXECUTE: hanya authenticated');
select pg_temp.ok(pg_temp.rpr(format('public.so_parsial_wajib_cek(%L,false)',pg_temp.sh(15)),pg_temp.u(16)) like 'ERR%' and pg_temp.rpr(format('public.so_parsial_wajib_cek(%L,false)',pg_temp.sh(15)),pg_temp.u(16)) not like 'OK|%','K3 Admin Online ditolak membaca penentu pada shift yang berlaku');
select pg_temp.ok(pg_temp.rpr(format('public.so_parsial_wajib_cek(%L,false)',pg_temp.sh(7)),pg_temp.u(2)) like 'ERR|42501|SO_PARSIAL_CEK_GAGAL%','K4 kasir cabang A tidak boleh memeriksa shift cabang B');
create function pg_temp.anon_call(stmt text) returns text language plpgsql as $$declare v text;begin begin set local role anon;execute 'select ('||stmt||')::text' into v;reset role;return 'OK|'||v;exception when others then reset role;return 'ERR|'||sqlerrm;end;end$$;
select pg_temp.ok(pg_temp.anon_call(format('public.so_parsial_wajib_cek(%L,false)',pg_temp.sh(15))) like 'ERR|permission denied%','K5 anon tidak bisa memanggil penentu');
select pg_temp.ok(pg_temp.close_try(21,pg_temp.sh(21))  like 'ERR|42501|SO_PARSIAL_WAJIB:%' and pg_temp.close_try(22,pg_temp.sh(22)) like 'ERR|42501|SO_PARSIAL_WAJIB:%','K6 dua kasir lain tanpa SO ditolak (aturan berlaku untuk semua akun nonadmin)');
do $$begin perform pg_temp.as_(pg_temp.u(2));perform set_config('kamo.test.m0',md5(pg_temp.dbmap()::text),true);end$$;
select pg_temp.rpr(format('public.so_parsial_wajib_cek(%L,true)',pg_temp.sh(21)),pg_temp.u(21)) as _a, pg_temp.rpr(format('public.so_parsial_wajib_cek(%L,false)',pg_temp.sh(22)),pg_temp.u(22)) as _b,
 pg_temp.close_try(21,pg_temp.sh(21)) as _c;
select pg_temp.ok(md5(pg_temp.dbmap()::text)=current_setting('kamo.test.m0',true),'K7 TIDAK ADA TULISAN: peta md5 seluruh tabel (stok, lapisan, jurnal, laporan, shift, penjualan, ...) sama sebelum dan sesudah cek (dengan dan tanpa kunci) dan penutupan yang ditolak');
select pg_temp.ok((select count(*)=0 from public.stock_moves where source in('opname','opname-laporan') and item_id in(select id from public.items where code like 'SW-%')) and (select count(*)=0 from public.journal_entries where source='opname'),'K8 SO tetap hanya LAPORAN: tidak ada mutasi stok maupun jurnal opname');
select pg_temp.ok(pg_temp.qb($q$select (length(p.prosrc)-length(replace(p.prosrc,'at time zone ''Asia/Jakarta''','')))/length('at time zone ''Asia/Jakarta''')=4 and (length(p.prosrc)-length(replace(p.prosrc,'at time zone','')))/length('at time zone')=4 from pg_proc p where p.oid='public.so_parsial_wajib_cek(uuid,boolean)'::regprocedure$q$),'K10 semua hitungan hari memakai Asia/Jakarta (empat tempat; tidak ada zona lain, mis. UTC)');
select pg_temp.ok(pg_temp.qb($q$select count(*)=1 from pg_trigger t where t.tgrelid='public.cashier_shifts'::regclass and t.tgname='cashier_shift_so_parsial_wajib' and t.tgenabled='O' and (t.tgtype & 31)=19$q$),'K9 trigger BEFORE UPDATE per baris terpasang dan aktif');


-- ═════════ L. PENJUALAN ASLI lewat jalur kasir (cashier_post_stock_atomic), bukan baris suntikan ═════════
insert into coa_accounts(code,name,type,normal_balance,is_header) values
 ('1111','SW kas','ASET','D',false),('1112','SW bank transfer','ASET','D',false),('1113','SW debit','ASET','D',false),('1114','SW kredit','ASET','D',false),('1115','SW qris','ASET','D',false),('1116','SW ewallet','ASET','D',false),
 ('150001','Piutang Usaha','ASET','D',false),('130009','Piutang Marketplace','ASET','D',false),('510001','Pendapatan','PENDAPATAN','K',false),('520002','Diskon','PENDAPATAN','D',false),
 ('312005','PPN','LIABILITAS','K',false),('600001','HPP','BEBAN','D',false),('170001','Persediaan','ASET','D',false),('810004','Pendapatan lain','PENDAPATAN','K',false),('740020','Komisi marketplace','BEBAN','D',false)
 on conflict(code) do update set is_active=true,is_header=false;
insert into cash_accounts(id,nama,jenis,coa_code) values('c7500000-0000-4000-8000-000000000001','SW kas','Kas','1111') on conflict do nothing;
insert into payment_account_map(metode,branch_id,cash_account_id) values('Tunai','c7200000-0000-4000-8000-000000000001','c7500000-0000-4000-8000-000000000001') on conflict do nothing;
update company_settings set mode_pkp=false,ppn_rate=11;
create function pg_temp.jual_asli(ref text,who int,shift uuid,item uuid,qty numeric,price numeric) returns uuid language plpgsql as $$
declare doc uuid;tot numeric:=qty*price;begin
 perform pg_temp.as_(pg_temp.u(who));
 insert into sales(branch_id,no_struk,subtotal,discount,total,metode_bayar,bayar,kembali,poin_earned,cashier_id,shift_id,payment_plan,checkout_key,checkout_fingerprint)
  values(pg_temp.ba(),ref,tot,0,tot,'Tunai',tot,0,0,pg_temp.u(who)::uuid,shift,jsonb_build_array(jsonb_build_object('method','Tunai','amount',tot)),'k:'||ref,repeat('a',64)) returning id into doc;
 insert into sale_items(sale_id,item_id,nama,qty,harga,satuan,faktor,hpp) values(doc,item,'Barang',qty,price,'PCS',1,0);
 perform public.cashier_post_stock_atomic(doc,pg_temp.wa());
 return doc;end$$;
select pg_temp.st('real_sale',pg_temp.jual_asli('SW.REAL.A',27,pg_temp.sh(27),pg_temp.iid('a10'),2,1000)::text);
select pg_temp.ok((select payments_finalized_at is not null and voided_at is null and shift_id=pg_temp.sh(27) from public.sales where id=pg_temp.gv('real_sale')::uuid) and (select count(*)>0 from public.journal_entries where source_ref='SW.REAL.A' or deskripsi like '%SW.REAL.A%'),'L1 penjualan asli selesai lewat cashier_post_stock_atomic: struk final, tertaut ke shift, jurnal terbentuk');
select pg_temp.ok((pg_temp.cek(27,pg_temp.sh(27)))->>'jumlah_penjualan'='1' and pg_temp.kep(27,pg_temp.sh(27))='BLOKIR','L2 penjualan asli dihitung sebagai penjualan shift: kasir tanpa SO DIBLOKIR');
select pg_temp.ok(pg_temp.close_try(27,pg_temp.sh(27),null,'',12000,'{"Tunai":2000,"Transfer":0,"Debit":0,"Kredit":0,"QRIS":0,"E-Wallet":0}'::jsonb) like 'ERR|42501|SO_PARSIAL_WAJIB:%','L3 penutupan dengan angka kas yang benar tetap ditolak aturan SO (bukan oleh penjaga lama)');
select pg_temp.simpan('valid3','{"a8":9}'::jsonb,pg_temp.today());
select pg_temp.ok(pg_temp.close_try(27,pg_temp.sh(27),null,'',12000,'{"Tunai":2000,"Transfer":0,"Debit":0,"Kredit":0,"QRIS":0,"E-Wallet":0}'::jsonb)='OK|1','L4 setelah ada SO hari ini: penutupan penjualan asli lolos semua penjaga (penjaga lama pos_shift_pending_checkout_guard ikut lulus)');

-- ═════════ akhir ═════════
select pg_temp.ok((select count(*) from rec where not pass)=0,'S99 tidak ada kasus gagal di atas ('||(select count(*) from rec where not pass)||' gagal dari '||(select count(*) from rec)||')');
do $$declare f int;begin select count(*) into f from rec where not pass;if f>0 then raise exception 'BP_SUITE_FAILED % kasus gagal',f;end if;end$$;
rollback;
