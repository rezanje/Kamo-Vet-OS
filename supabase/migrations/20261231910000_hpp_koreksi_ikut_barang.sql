-- HPP koreksi faktur IKUT BARANG ke semua gudang dan ke yang sudah terjual (FIFO).
--
-- Masalah: koreksi baris faktur pembelian hanya menilai ulang lapisan di gudang faktur. Unit yang sudah dikirim ke Transit/cabang
-- dianggap "terjual": lapisan di cabang tetap harga lama dan selisihnya masuk HPP cabang faktur (Dog Choize Lamb, FB.2026.12.00092).
--
-- Isi:
--  1. clinic_private.stock_layer_flows: buku jejak lapisan. Diisi trigger pada stock_layers/stock_moves, jadi SEMUA jalur stok
--     tercatat tanpa mengubah satu pun fungsi stok. Riwayat lama diisi dari activity_log (urutan perubahan qty_left yang nyata,
--     bukan tebakan FIFO). Baris yang tidak cocok dibiarkan tanpa pasangan dan membuat koreksi ditolak.
--  2. purchase_invoice_line_correction_run: koreksi mengikuti jejak itu. Sisa di gudang mana pun dinilai ulang; yang terpakai dibukukan
--     di cabang pemakai; asal yang tidak terbukti lengkap DITOLAK dengan pesan. Menggantikan penjaga PR #730.
--  3. Saklar barang yang sudah terjual (clinic_private.hpp_koreksi_setelan.terjual):
--     'tulis_ulang' (bawaan)  : selama periode struk terbuka, sale_items.hpp + fifo_takes + jurnal HPP struk diubah di tempat;
--                               struk yang tidak memenuhi syarat (periode terkunci, ada retur, dll.) dicatat hari ini.
--     'catat_hari_ini'        : struk lama tidak pernah diubah; selisih dijurnal di tanggal koreksi pada cabang penjual.
-- Metode rata-rata bergerak: perilaku lama; ditolak bila barangnya sudah dipindah gudang.
-- Tidak ada data stok, jurnal, atau struk yang berubah saat migrasi dipasang.

do $pre$
declare s text;
 c_run constant text:='public.purchase_invoice_line_correction_run(uuid,numeric,numeric,date,text,text,jsonb,boolean,boolean)';
begin
 if to_regprocedure(c_run) is null then raise exception 'HPP_IKUT_PRASYARAT: fungsi koreksi faktur tidak ditemukan';end if;
 s:=md5(pg_get_functiondef(c_run::regprocedure));
 -- 652893ad = definisi produksi 30 Des 2026; c56c5ca9883c922aafdf4c73b9dc5ea6 = sesudah penjaga PR #730 (bila sempat terpasang).
 if s not in ('652893ad62f1b28b85214050b41d37ea','c56c5ca9883c922aafdf4c73b9dc5ea6') then raise exception 'HPP_IKUT_PRASYARAT: definisi koreksi faktur berubah (md5 %). Tinjau ulang sebelum memasang',s;end if;
 s:=md5(pg_get_functiondef('public.unit_posted_sale_source_immutable()'::regprocedure));
 if s<>'d363a4610ec4ae2fb4ab20c3aabe3318' then raise exception 'HPP_IKUT_PRASYARAT: penjaga struk terposting berubah (md5 %)',s;end if;
 s:=md5(pg_get_functiondef('public.guard_posted_sale_movement()'::regprocedure));
 if s<>'a4fe7796fc385aafcbe791373156ff47' then raise exception 'HPP_IKUT_PRASYARAT: penjaga mutasi struk berubah (md5 %)',s;end if;
 if to_regclass('clinic_private.stock_layer_flows') is not null then raise exception 'HPP_IKUT_PRASYARAT: jejak lapisan sudah terpasang';end if;
end $pre$;

-- ===== 1. Buku jejak lapisan =====
create table clinic_private.stock_layer_flows(
 id bigint generated always as identity primary key,
 txid bigint not null,
 layer_id uuid not null,
 warehouse_id uuid not null,
 item_id uuid not null,
 delta numeric not null check (delta<>0),
 unit_cost numeric not null,
 exp_date date,
 move_id uuid,
 child_layer_id uuid,
 jenis text not null default 'mutasi' check (jenis in ('mutasi','ganti-lapisan')),
 asal text not null default 'trigger' check (asal in ('trigger','log')),
 created_at timestamptz not null default clock_timestamp()
);
comment on table clinic_private.stock_layer_flows is 'Setiap perubahan qty_left lapisan stok: mutasi pemakainya dan lapisan anak di gudang tujuan. Dasar koreksi HPP ikut barang.';
create index stock_layer_flows_layer on clinic_private.stock_layer_flows(layer_id);
create index stock_layer_flows_move on clinic_private.stock_layer_flows(move_id) where move_id is not null;
create index stock_layer_flows_terbuka on clinic_private.stock_layer_flows(item_id,warehouse_id,txid) where move_id is null;
create index stock_layer_flows_tx on clinic_private.stock_layer_flows(item_id,txid) where child_layer_id is null and delta<0;
create unique index stock_layer_flows_child on clinic_private.stock_layer_flows(child_layer_id) where child_layer_id is not null;
alter table clinic_private.stock_layer_flows enable row level security;
revoke all on clinic_private.stock_layer_flows from public,anon,authenticated,service_role;

create function clinic_private.stock_is_transfer(p_source text) returns boolean language sql immutable set search_path to ''
as $$select p_source in ('kirim-permintaan','terima-permintaan','retur-permintaan','transfer','transfer-batal','batal-kirim-permintaan')$$;

create function clinic_private.stock_flow_layer() returns trigger language plpgsql security definer set search_path to '' as $function$
declare f record;
begin
 if tg_op='UPDATE' then
  insert into clinic_private.stock_layer_flows(txid,layer_id,warehouse_id,item_id,delta,unit_cost,exp_date)
  values(txid_current(),new.id,new.warehouse_id,new.item_id,new.qty_left-old.qty_left,old.unit_cost,old.exp_date);
  return null;
 end if;
 -- Lapisan baru di gudang tujuan kiriman: pasangkan dengan pengeluaran PERTAMA yang belum berpasangan (urutan stock_transfer_fifo_exact).
 -- Bila tidak persis sama (mis. sebagian menutup stok minus) sengaja tidak dipasangkan, sehingga koreksinya ditolak.
 select x.id,x.delta,x.unit_cost,x.exp_date into f from clinic_private.stock_layer_flows x join public.stock_moves m on m.id=x.move_id
  where x.txid=txid_current() and x.item_id=new.item_id and x.warehouse_id<>new.warehouse_id and x.child_layer_id is null and x.delta<0 and x.jenis='mutasi'
   and m.source=new.source and m.source_ref is not distinct from new.source_ref
  order by x.id limit 1;
 if found and -f.delta=new.qty_in and new.qty_left=new.qty_in and f.unit_cost=new.unit_cost and f.exp_date is not distinct from new.exp_date then
  update clinic_private.stock_layer_flows set child_layer_id=new.id where id=f.id;
 end if;
 return null;
end $function$;

create function clinic_private.stock_flow_move() returns trigger language plpgsql security definer set search_path to '' as $function$
declare s numeric;
begin
 -- Semua jalur stok mengubah lapisan dulu lalu menulis satu mutasi. Jumlah harus sama persis; pengeluaran boleh lebih kecil (stok minus).
 select sum(delta) into s from clinic_private.stock_layer_flows
  where item_id=new.item_id and warehouse_id=new.warehouse_id and move_id is null and txid=txid_current() and jenis='mutasi';
 if s=new.qty or (new.qty<0 and s<0 and s>new.qty) then
  update clinic_private.stock_layer_flows set move_id=new.id
   where item_id=new.item_id and warehouse_id=new.warehouse_id and move_id is null and txid=txid_current() and jenis='mutasi';
 end if;
 return null;
end $function$;
revoke all on function clinic_private.stock_is_transfer(text),clinic_private.stock_flow_layer(),clinic_private.stock_flow_move() from public,anon,authenticated,service_role;

-- Kunci tulis sebentar supaya tidak ada mutasi yang jatuh di antara pengisian riwayat dan pemasangan trigger.
lock table public.stock_layers,public.stock_moves in share row exclusive mode;

-- Riwayat dari activity_log. Satu mutasi memiliki semua perubahan lapisan gudang+barang itu yang tercatat sesudah mutasi sebelumnya
-- dan di dalam transaksi mutasi itu (occurred_at >= created_at mutasi).
with lapis as (
 select a.id lid,l.id layer_id,l.warehouse_id w,l.item_id i,l.unit_cost kini,l.exp_date,a.occurred_at,
  (a.after_state->>'qty_left')::numeric-(a.before_state->>'qty_left')::numeric d
 from public.activity_log a join public.stock_layers l on l.id=a.row_id::uuid
 where a.row_entity='stock_layers' and a.action='update' and 'qty_left'=any(a.changed_fields)
), harga as (
 select a.id lid,a.row_id::uuid layer_id,(a.before_state->>'unit_cost')::numeric lama
 from public.activity_log a where a.row_entity='stock_layers' and a.action='update' and 'unit_cost'=any(a.changed_fields)
), mutasi as (
 select a.id lid,m.id move_id,m.warehouse_id w,m.item_id i,m.qty,m.created_at
 from public.activity_log a join public.stock_moves m on m.id=a.row_id::uuid where a.row_entity='stock_moves' and a.action='create'
), urut as (
 select x.*,count(x.move_id) over(partition by x.w,x.i order by x.lid desc) n from (
  select lid,w,i,layer_id,d,occurred_at,null::uuid move_id from lapis union all select lid,w,i,null,null,null,move_id from mutasi) x
), calon as (
 select u.lid,m.move_id,m.qty,sum(u.d) over(partition by m.move_id) s from urut u
  join (select u2.w,u2.i,u2.n,m2.move_id,m2.qty,m2.created_at from urut u2 join mutasi m2 on m2.move_id=u2.move_id) m on m.w=u.w and m.i=u.i and m.n=u.n
  where u.layer_id is not null and u.occurred_at>=m.created_at
)
insert into clinic_private.stock_layer_flows(txid,layer_id,warehouse_id,item_id,delta,unit_cost,exp_date,move_id,asal,created_at)
select 0,l.layer_id,l.w,l.i,l.d,coalesce((select h.lama from harga h where h.layer_id=l.layer_id and h.lid>l.lid order by h.lid limit 1),l.kini),l.exp_date,
 case when c.s=c.qty or (c.qty<0 and c.s<0 and c.s>c.qty) then c.move_id end,'log',l.occurred_at
from lapis l left join calon c on c.lid=l.lid where l.d<>0 order by l.lid;

-- Lapisan anak kiriman lama: urutan pembuatan di gudang tujuan = urutan pengambilan; satu saja tidak cocok, sisanya tidak dipasangkan.
with keluar as (
 select f.id,f.item_id,-f.delta q,f.unit_cost,f.exp_date,f.move_id,m.source,m.source_ref,m.warehouse_id w,a.id lid,
  row_number() over(partition by f.move_id order by f.id) rn
 from clinic_private.stock_layer_flows f join public.stock_moves m on m.id=f.move_id
  join public.activity_log a on a.row_entity='stock_moves' and a.row_id=m.id::text and a.action='create'
 where f.delta<0 and clinic_private.stock_is_transfer(m.source)
), kirim as (select distinct move_id,item_id,source,source_ref,w,lid from keluar
), masuk as (
 select l.id layer_id,l.item_id,l.exp_date,l.source,l.source_ref,l.warehouse_id w,a.id lid,(a.after_state->>'qty_in')::numeric q,(a.after_state->>'unit_cost')::numeric unit_cost
 from public.stock_layers l join public.activity_log a on a.row_entity='stock_layers' and a.row_id=l.id::text and a.action='create' where clinic_private.stock_is_transfer(l.source)
), pasang as (
 select b.*,row_number() over(partition by b.move_id order by b.lid) rn from (
  select n.*,k.move_id from masuk n cross join lateral (
   select k.move_id from kirim k where k.item_id=n.item_id and k.source=n.source and k.source_ref is not distinct from n.source_ref and k.w<>n.w and k.lid<n.lid order by k.lid desc limit 1) k) b
), cocok as (
 select k.id,p.layer_id,bool_and(p.layer_id is not null and p.q=k.q and p.unit_cost=k.unit_cost and p.exp_date is not distinct from k.exp_date)
  over(partition by k.move_id order by k.rn) ok
 from keluar k left join pasang p on p.move_id=k.move_id and p.rn=k.rn
)
update clinic_private.stock_layer_flows f set child_layer_id=c.layer_id from cocok c where c.id=f.id and c.ok;

-- Lapisan yang dulu dipensiunkan koreksi faktur: pindah ke lapisan pengganti, bukan terpakai.
update clinic_private.stock_layer_flows f set jenis='ganti-lapisan',child_layer_id=x.baru from (
 select r.layer_id lama,(array_agg(n.id))[1] baru,rl.qty_in from public.purchase_invoice_correction_layers r join public.stock_layers rl on rl.id=r.layer_id
  join public.purchase_invoice_correction_layers k on k.correction_id=r.correction_id and k.role='created'
  join public.stock_layers n on n.id=k.layer_id and n.created_at=rl.created_at and n.warehouse_id=rl.warehouse_id and n.exp_date is not distinct from rl.exp_date
  where r.role='retired' group by r.correction_id,r.layer_id,rl.qty_in having count(*)=1) x
 where f.layer_id=x.lama and f.move_id is null and f.delta<0 and f.delta=-(select n.qty_in from public.stock_layers n where n.id=x.baru)
  and not exists(select 1 from clinic_private.stock_layer_flows o where o.child_layer_id=x.baru);

create trigger stock_flow_layer_update after update of qty_left on public.stock_layers for each row when (old.qty_left is distinct from new.qty_left) execute function clinic_private.stock_flow_layer();
create trigger stock_flow_layer_insert after insert on public.stock_layers for each row
 when (new.source in ('kirim-permintaan','terima-permintaan','retur-permintaan','transfer','transfer-batal','batal-kirim-permintaan')) execute function clinic_private.stock_flow_layer();
create trigger stock_flow_move_insert after insert on public.stock_moves for each row when (new.qty<>0) execute function clinic_private.stock_flow_move();

-- ===== 2. Akibat koreksi, saklar, izin tulis ulang =====
create table clinic_private.purchase_cost_effects(
 id bigint generated always as identity primary key,
 correction_id uuid not null,
 invoice_id uuid not null,
 item_id uuid not null,
 tanggal date not null,
 jenis text not null check (jenis in ('stok','catat','tulis_ulang')),
 layer_id uuid not null,
 new_layer_id uuid,
 flow_id bigint,
 move_id uuid,
 source text,
 source_ref text,
 sale_line_id uuid,
 warehouse_id uuid not null,
 branch_id uuid not null,
 akun text,
 qty numeric not null,
 old_cost numeric not null,
 new_cost numeric not null,
 jumlah numeric not null,
 sebelum jsonb,
 journal_ids uuid[],
 created_at timestamptz not null default now()
);
comment on table clinic_private.purchase_cost_effects is 'Rincian akibat koreksi faktur per lapisan/pemakaian. jenis catat = dijurnal di tanggal koreksi; tulis_ulang = HPP struk asal diubah (nilai lama di kolom sebelum).';
create index purchase_cost_effects_flow on clinic_private.purchase_cost_effects(flow_id) where flow_id is not null;
create index purchase_cost_effects_correction on clinic_private.purchase_cost_effects(correction_id);
create index purchase_cost_effects_tanggal on clinic_private.purchase_cost_effects(tanggal,branch_id) where jenis='catat';
alter table clinic_private.purchase_cost_effects enable row level security;
revoke all on clinic_private.purchase_cost_effects from public,anon,authenticated,service_role;

create table clinic_private.hpp_koreksi_setelan(
 id boolean primary key default true check (id),
 terjual text not null default 'tulis_ulang' check (terjual in ('tulis_ulang','catat_hari_ini')),
 updated_by uuid,updated_at timestamptz not null default now()
);
insert into clinic_private.hpp_koreksi_setelan(id) values(true);
alter table clinic_private.hpp_koreksi_setelan enable row level security;
revoke all on clinic_private.hpp_koreksi_setelan from public,anon,authenticated,service_role;

create table clinic_private.hpp_rewrite_permits(transaction_id bigint not null,sale_id uuid not null,actor uuid not null,primary key(transaction_id,sale_id));
alter table clinic_private.hpp_rewrite_permits enable row level security;
revoke all on clinic_private.hpp_rewrite_permits from public,anon,authenticated,service_role;

create function clinic_private.hpp_rewrite_allowed(p_sale uuid) returns boolean language sql stable security definer set search_path to ''
as $$select exists(select 1 from clinic_private.hpp_rewrite_permits p where p.transaction_id=txid_current() and p.sale_id=p_sale and p.actor=auth.uid())$$;

-- Dua penjaga struk terposting: hanya nilai HPP (sale_items.hpp) dan biaya (fifo_takes, unit_cost) yang boleh berubah, dan hanya dengan izin di atas.
do $patch$
declare d text;a text;
begin
 d:=pg_get_functiondef('public.unit_posted_sale_source_immutable()'::regprocedure);
 a:=' if posted then'||chr(10);
 if (length(d)-length(replace(d,a,'')))/length(a)<>1 then raise exception 'HPP_IKUT_ANCHOR: penjaga struk';end if;
 execute replace(d,a,a||'  -- HPP_IKUT_BARANG: koreksi faktur menulis ulang HPP saja.'||chr(10)
  ||'  if tg_table_name=''sale_items'' and tg_op=''UPDATE'' then if clinic_private.hpp_rewrite_allowed(sale_id) and (to_jsonb(new)-''hpp'')=(to_jsonb(old)-''hpp'') then return new;end if;end if;'||chr(10));
 d:=pg_get_functiondef('public.guard_posted_sale_movement()'::regprocedure);
 a:='exists(select 1 from public.journal_entries where source in(''sale'',''sale-online'') and source_ref=s.no_struk)) then'||chr(10);
 if (length(d)-length(replace(d,a,'')))/length(a)<>1 then raise exception 'HPP_IKUT_ANCHOR: penjaga mutasi struk';end if;
 execute replace(d,a,a||'    -- HPP_IKUT_BARANG: koreksi faktur menulis ulang biaya saja.'||chr(10)
  ||'    if tg_op=''UPDATE'' and s.voided_at is null and clinic_private.hpp_rewrite_allowed(s.id) and (to_jsonb(new)-array[''fifo_takes'',''unit_cost''])=(to_jsonb(old)-array[''fifo_takes'',''unit_cost'']) then return new;end if;'||chr(10));
end $patch$;

-- ===== 3. Penelusuran =====
create function clinic_private.purchase_line_roots(p_invoice uuid,p_item uuid) returns uuid[] language sql stable security definer set search_path to '' as $function$
 -- Lapisan asal baris faktur: faktur langsung, lapisan PO yang dialokasikan ke faktur, dan pengganti hasil koreksi sebelumnya.
 select coalesce(array_agg(x.id order by x.id),'{}') from (
  select l.id from public.purchase_invoices i join public.purchase_invoice_postings p on p.invoice_id=i.id
   join public.stock_layers l on l.warehouse_id=p.warehouse_id and l.item_id=p_item and l.source='faktur-langsung' and l.source_ref=i.no_faktur where i.id=p_invoice and i.po_id is null
  union select p.layer_id from public.purchase_invoice_layer_proofs p join public.stock_layers l on l.id=p.layer_id where p.invoice_id=p_invoice and p.allocated and l.item_id=p_item
  union select c.layer_id from public.purchase_invoice_correction_layers c where c.invoice_id=p_invoice and c.item_id=p_item and c.role='created') x
$function$;

create function clinic_private.stock_layer_family(p_roots uuid[]) returns uuid[] language sql stable security definer set search_path to '' as $function$
 with recursive t(id) as (select unnest(p_roots) union select f.child_layer_id from t join clinic_private.stock_layer_flows f on f.layer_id=t.id where f.child_layer_id is not null)
 select coalesce(array_agg(id order by id),'{}') from t
$function$;

create function clinic_private.stock_usage_account(p_source text) returns text language sql immutable set search_path to '' as $$
 -- Akun yang didebit saat barang keluar lewat sumber ini; null = tidak dikenal, koreksi ditolak.
 select case when p_source in ('sale','sale-group','sale-online','sale-void','sales-delivery','klinik','klinik-bmhp','klinik-edit','racik','racik-koreksi') then '600001'
  when p_source in ('opname','penyesuaian','stock-correct-reverse','stock-correction') then '720010'
  when p_source='bahan-ops-medis' then '740024' end$$;

create function clinic_private.stock_source_class(p_source text) returns text language sql immutable set search_path to '' as $$
 select case when p_source like 'sale%' or p_source like 'retur-jual%' then 'jual' when p_source like 'klinik%' or p_source like 'racik%' or p_source='retur-klinik' then 'klinik'
  when p_source like 'bahan-ops%' then 'bahan' when p_source like 'sales-delivery%' or p_source like 'wholesale%' then 'grosir'
  when p_source in ('opname','penyesuaian','stock-correct-reverse','stock-correction') then 'opname' else 'lain' end$$;

create function clinic_private.purchase_cost_trace(p_invoice uuid,p_no text,p_item uuid,p_roots uuid[],p_family uuid[],p_qty numeric) returns jsonb
language plpgsql stable security definer set search_path to '' as $function$
declare r record;v_pakai numeric;v_sisa numeric;v_lain numeric;
begin
 if exists(select 1 from public.journal_entries where source in('purchase-inv-corr-adj','koreksi-hpp-transfer') and (source_ref=p_no or source_ref like p_no||'#%' or source_ref like p_no||':%')) then
  return jsonb_build_object('masalah','faktur ini sudah pernah dikoreksi manual lewat jurnal penyesuaian');end if;
 -- Setiap lapisan harus klop: qty masuk + semua perubahan tercatat = sisa sekarang.
 select w.name into r from public.stock_layers l join public.warehouses w on w.id=l.warehouse_id
  where l.id=any(p_family) and l.qty_in+coalesce((select sum(f.delta) from clinic_private.stock_layer_flows f where f.layer_id=l.id),0)<>l.qty_left order by w.name limit 1;
 if found then return jsonb_build_object('masalah','riwayat stok di '||r.name||' tidak lengkap');end if;
 select w.name into r from clinic_private.stock_layer_flows f join public.warehouses w on w.id=f.warehouse_id where f.layer_id=any(p_family) and f.move_id is null and f.jenis='mutasi' order by f.id limit 1;
 if found then return jsonb_build_object('masalah','ada pengeluaran di '||r.name||' yang dokumennya tidak ditemukan');end if;
 select m.source,m.source_ref into r from clinic_private.stock_layer_flows f join public.stock_moves m on m.id=f.move_id
  where f.layer_id=any(p_family) and clinic_private.stock_is_transfer(m.source) and (f.child_layer_id is null or f.delta>0) order by f.id limit 1;
 if found then return jsonb_build_object('masalah','kiriman '||coalesce(r.source_ref,r.source)||' menutup stok minus di gudang tujuan atau tidak tercatat lengkap');end if;
 select m.source,m.source_ref into r from clinic_private.stock_layer_flows f join public.stock_moves m on m.id=f.move_id
  where f.layer_id=any(p_family) and not clinic_private.stock_is_transfer(m.source) and m.source<>'purchase-correction' and clinic_private.stock_usage_account(m.source) is null order by f.id limit 1;
 if found then return jsonb_build_object('masalah','sebagian dipakai lewat '||r.source||' '||coalesce(r.source_ref,''));end if;
 -- Barang yang kembali (retur jual, batal racikan, dll.) menjadi lapisan baru tanpa asal: tidak bisa dibedakan dari unit faktur ini.
 select m.source,m.source_ref into r from public.stock_moves m
  where m.item_id=p_item and m.qty>0 and m.warehouse_id in (select f.warehouse_id from clinic_private.stock_layer_flows f where f.layer_id=any(p_family))
   and m.created_at>=(select min(created_at) from public.stock_layers where id=any(p_family))
   and not clinic_private.stock_is_transfer(m.source)
   and m.source not in ('faktur-langsung','purchase','saldo-awal-accurate','pesanan-selesai','opname','penyesuaian','stock-correction','purchase-correction')
   and not exists(select 1 from clinic_private.stock_layer_flows f where f.move_id=m.id)
   and (clinic_private.stock_source_class(m.source)='lain' or exists(select 1 from clinic_private.stock_layer_flows f join public.stock_moves k on k.id=f.move_id
     where f.layer_id=any(p_family) and f.warehouse_id=m.warehouse_id and f.delta<0 and clinic_private.stock_source_class(k.source)=clinic_private.stock_source_class(m.source)))
  order by m.created_at limit 1;
 if found then return jsonb_build_object('masalah','ada barang kembali lewat '||r.source||' '||coalesce(r.source_ref,'')||' yang asalnya tidak tercatat');end if;
 if exists(select 1 from public.stock_layers l join public.warehouses w on w.id=l.warehouse_id where l.id=any(p_family) and w.branch_id is null) then
  return jsonb_build_object('masalah','ada gudang tanpa cabang');end if;
 select coalesce(-sum(f.delta),0) into v_pakai from clinic_private.stock_layer_flows f join public.stock_moves m on m.id=f.move_id
  where f.layer_id=any(p_family) and f.jenis='mutasi' and not clinic_private.stock_is_transfer(m.source) and m.source<>'purchase-correction';
 select coalesce(sum(qty_left),0),coalesce(sum(qty_left) filter (where not id=any(p_roots)),0) into v_sisa,v_lain from public.stock_layers where id=any(p_family);
 if v_sisa+v_pakai<>p_qty then
  return jsonb_build_object('masalah','jumlah unit yang terlacak ('||trim_scale(v_sisa+v_pakai)||') tidak sama dengan qty faktur ('||trim_scale(p_qty)||')');end if;
 return jsonb_build_object('terpakai',v_pakai,'gudang_lain',v_lain);
end $function$;

-- Terapkan harga baru ke seluruh keluarga lapisan. Dipanggil hanya oleh purchase_invoice_line_correction_run sesudah semua kunci dipegang.
create function clinic_private.purchase_cost_follow(p_correction uuid,p_invoice uuid,p_no text,p_item uuid,p_roots uuid[],p_family uuid[],p_cost numeric,p_tanggal date,p_cut date,p_sales uuid[],p_mode text)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare s public.sales%rowtype;m public.stock_moves%rowtype;l public.stock_layers%rowtype;f record;j public.journal_entries%rowtype;
 v_inplace uuid[]:='{}';v_ini uuid[];v_tulis numeric:=0;v_gap numeric:=0;v_ganti jsonb:='[]';v_tidak jsonb:='[]';v_new uuid;v_lama numeric;v_baru numeric;v_takes jsonb;
 v_line uuid;v_n integer;v_d_hpp numeric;v_d_jurnal numeric;v_hpp numeric;v_debit numeric;v_id_d uuid;v_id_k uuid;v_exact numeric;v_booked numeric;v_t numeric;v_p numeric;v_u numeric;v_prior numeric;v_hit integer;
begin
 -- Penjualan yang muncul sesudah kunci struk diambil: minta pratinjau ulang (jangan mengunci struk sambil memegang stok).
 if p_mode='tulis_ulang' then
  if exists(select 1 from clinic_private.stock_layer_flows x join public.stock_moves k on k.id=x.move_id join public.sales sa on sa.no_struk=k.source_ref
    where x.layer_id=any(p_family) and x.delta<0 and k.source in('sale','sale-online') and sa.id<>all(p_sales)) then
   raise exception 'Ada penjualan baru saat koreksi dihitung. Buka pratinjau ulang' using errcode='40001';end if;
  for s in select * from public.sales where id=any(p_sales) order by id loop
   begin -- satu struk satu subtransaksi: struk yang tidak memenuhi syarat dicatat hari ini
    if s.voided_at is not null then raise exception 'struk sudah dibatalkan' using errcode='HP001';end if;
    if exists(select 1 from public.sales_returns where sale_id=s.id and voided_at is null) then raise exception 'struk punya retur' using errcode='HP001';end if;
    if exists(select 1 from public.payrolls where periode=to_char(s.created_at at time zone 'Asia/Jakarta','YYYY-MM')) then raise exception 'penggajian bulan struk sudah dibuat' using errcode='HP001';end if;
    v_d_hpp:=0;v_d_jurnal:=0;v_ini:='{}';v_hit:=0;
    insert into clinic_private.hpp_rewrite_permits values(txid_current(),s.id,auth.uid());
    for m in select * from public.stock_moves k where k.source_ref=s.no_struk and k.source in('sale','sale-online') and k.item_id=p_item
      and exists(select 1 from clinic_private.stock_layer_flows x where x.move_id=k.id and x.layer_id=any(p_family)) order by k.id for update loop
     perform public.inventory_assert_open_date(m.tanggal);
     select coalesce(sum((t.value->>'qty')::numeric*(t.value->>'unit_cost')::numeric),0),
      coalesce(sum((t.value->>'qty')::numeric*case when (t.value->>'id')::uuid=any(p_family) then p_cost else (t.value->>'unit_cost')::numeric end),0),
      jsonb_agg(case when (t.value->>'id')::uuid=any(p_family) then t.value||jsonb_build_object('unit_cost',p_cost) else t.value end order by t.ord)
      into v_lama,v_baru,v_takes from jsonb_array_elements(m.fifo_takes) with ordinality t(value,ord);
     if m.fifo_shortfall is distinct from 0 or m.cost_method='moving_average' or round(v_lama,2)<>round(-m.qty*m.unit_cost,2) then raise exception 'HPP struk memakai taksiran' using errcode='HP001';end if;
     v_line:=m.sale_line_id;
     if v_line is null then select count(*),(array_agg(si.id))[1] into v_n,v_line from public.sale_items si where si.sale_id=s.id and si.item_id=p_item;
      if v_n<>1 then raise exception 'baris struk tidak tunggal' using errcode='HP001';end if;end if;
     if exists(select 1 from public.sale_item_group_components where sale_item_id=v_line) then raise exception 'baris paket grup' using errcode='HP001';end if;
     select hpp into v_hpp from public.sale_items where id=v_line and sale_id=s.id and item_id=p_item for update;
     if v_hpp is null then raise exception 'HPP baris struk kosong' using errcode='HP001';end if;
     for f in select x.*,(t.value->>'unit_cost')::numeric kini from clinic_private.stock_layer_flows x join jsonb_array_elements(m.fifo_takes) t on (t.value->>'id')::uuid=x.layer_id
       where x.move_id=m.id and x.layer_id=any(p_family) order by x.id loop
      select * into l from public.stock_layers where id=f.layer_id;
      if l.unit_cost is distinct from f.kini then
       if not l.id=any(v_inplace) then raise exception 'lapisan stok struk sudah berubah harga' using errcode='HP001';end if;end if;
      if l.unit_cost<>p_cost then perform public.inventory_assert_open_date(l.tanggal);end if;
      v_ini:=array_append(v_ini,l.id);
      if f.kini<>p_cost then
       insert into clinic_private.purchase_cost_effects(correction_id,invoice_id,item_id,tanggal,jenis,layer_id,flow_id,move_id,source,source_ref,sale_line_id,warehouse_id,branch_id,akun,qty,old_cost,new_cost,jumlah,sebelum)
       values(p_correction,p_invoice,p_item,p_tanggal,'tulis_ulang',f.layer_id,f.id,m.id,m.source,m.source_ref,v_line,f.warehouse_id,s.branch_id,'600001',-f.delta,f.kini,p_cost,-f.delta*(p_cost-f.kini),
        jsonb_build_object('fifo_takes',m.fifo_takes,'unit_cost',m.unit_cost,'hpp',v_hpp));
      end if;
     end loop;
     if v_lama<>v_baru then
      update public.stock_moves set fifo_takes=v_takes,unit_cost=v_baru/(-m.qty) where id=m.id;
      update public.sale_items set hpp=hpp+round(v_baru,2)-round(v_lama,2) where id=v_line;
      v_d_hpp:=v_d_hpp+round(v_baru,2)-round(v_lama,2);v_d_jurnal:=v_d_jurnal+v_baru-v_lama;v_hit:=v_hit+1;
     end if;
    end loop;
    if v_hit>0 then
     select count(*) into v_n from public.journal_entries where source_ref=s.no_struk and source=case when s.channel is null then 'sale-hpp' else 'sale-online-hpp' end;
     if v_n<>1 then raise exception 'jurnal HPP struk tidak tunggal' using errcode='HP001';end if;
     select * into j from public.journal_entries where source_ref=s.no_struk and source=case when s.channel is null then 'sale-hpp' else 'sale-online-hpp' end for update;
     if j.voided_at is not null or j.branch_id is distinct from s.branch_id then raise exception 'jurnal HPP struk tidak sesuai' using errcode='HP001';end if;
     perform public.inventory_assert_open_date(j.tanggal);
     select count(*),(array_agg(x.id) filter (where a.code='600001' and x.debit>0 and x.credit=0))[1],(array_agg(x.id) filter (where a.code='170001' and x.credit>0 and x.debit=0))[1],sum(x.debit)
      into v_n,v_id_d,v_id_k,v_debit from public.journal_lines x join public.coa_accounts a on a.id=x.account_id where x.entry_id=j.id;
     if v_n<>2 or v_id_d is null or v_id_k is null then raise exception 'susunan jurnal HPP struk berbeda' using errcode='HP001';end if;
     select sum(hpp)-v_d_hpp into v_hpp from public.sale_items where sale_id=s.id;
     if abs(v_debit-v_hpp)>=0.05 then raise exception 'jurnal HPP struk tidak sama dengan HPP barisnya' using errcode='HP001';end if;
     if s.channel is null then v_d_jurnal:=v_d_hpp;end if; -- kasir: jurnal = jumlah HPP baris yang dibulatkan; online: nilai mentah
     if v_debit+v_d_jurnal<=0 then raise exception 'HPP struk menjadi nol' using errcode='HP001';end if;
     update public.journal_lines set debit=debit+v_d_jurnal where id=v_id_d;
     update public.journal_lines set credit=credit+v_d_jurnal where id=v_id_k;
     v_tulis:=v_tulis+v_d_jurnal;
    end if;
    delete from clinic_private.hpp_rewrite_permits where transaction_id=txid_current() and sale_id=s.id;
    v_inplace:=v_inplace||v_ini;
   exception when deadlock_detected or lock_not_available or query_canceled then raise;
    when others then v_tidak:=v_tidak||jsonb_build_array(jsonb_build_object('no_struk',s.no_struk,'alasan',sqlerrm));
   end;
  end loop;
 end if;

 -- Pemakaian lain (dan struk yang tidak ditulis ulang): selisih terhadap nilai yang SUDAH dibukukan untuk tiap pengambilan.
 for f in select x.*,k.source,k.source_ref,k.sale_line_id,k.qty mqty,k.unit_cost munit,k.fifo_takes mtakes,w.branch_id from clinic_private.stock_layer_flows x
   join public.stock_moves k on k.id=x.move_id join public.warehouses w on w.id=x.warehouse_id
   where x.layer_id=any(p_family) and x.jenis='mutasi' and not clinic_private.stock_is_transfer(k.source) and k.source<>'purchase-correction' order by x.id loop
  select coalesce(sum(jumlah),0),count(*) into v_prior,v_n from clinic_private.purchase_cost_effects where flow_id=f.id;
  v_booked:=f.unit_cost;
  -- Lapisan Rp0 yang terjual/diopname memakai taksiran harga; nilai yang dibukukan = nilai mutasi, bukan Rp0.
  if f.unit_cost=0 and f.delta<0 and f.source in('sale','sale-group','sale-online','opname','penyesuaian') then
   select coalesce(sum(-x.delta*x.unit_cost),0),coalesce(sum(-x.delta) filter (where x.unit_cost>0),0) into v_p,v_u from clinic_private.stock_layer_flows x where x.move_id=f.move_id;
   v_t:=-f.mqty*f.munit;v_u:=-f.mqty-v_u;
   if v_u>0 then v_booked:=greatest(v_t-v_p,0)/v_u;end if;
   if v_n=0 then v_gap:=v_gap-f.delta*v_booked;end if;
  end if;
  v_exact:=-f.delta*(p_cost-v_booked)-v_prior;
  if v_exact<>0 or (v_n=0 and v_booked<>f.unit_cost) then
   insert into clinic_private.purchase_cost_effects(correction_id,invoice_id,item_id,tanggal,jenis,layer_id,flow_id,move_id,source,source_ref,sale_line_id,warehouse_id,branch_id,akun,qty,old_cost,new_cost,jumlah)
   values(p_correction,p_invoice,p_item,p_tanggal,'catat',f.layer_id,f.id,f.move_id,f.source,f.source_ref,f.sale_line_id,f.warehouse_id,f.branch_id,clinic_private.stock_usage_account(f.source),-f.delta,
    v_booked+v_prior/nullif(-f.delta,0),p_cost,v_exact);
  end if;
 end loop;

 -- Lapisan: yang dipakai struk tertulis ulang diganti harganya di tempat (batal jual mengembalikan ke lapisan ini);
 -- sisanya pindah ke lapisan baru berharga baru supaya riwayat lama utuh. created_at disalin supaya urutan FIFO tidak bergeser.
 for l in select x.* from public.stock_layers x where x.id=any(p_family) and x.unit_cost<>p_cost and (x.qty_left>0 or x.id=any(v_inplace)) order by x.id loop
  v_new:=null;
  if l.id=any(v_inplace) then update public.stock_layers set unit_cost=p_cost where id=l.id;
  else
   update public.stock_layers set qty_left=0 where id=l.id;
   insert into public.stock_layers(warehouse_id,item_id,tanggal,qty_in,qty_left,unit_cost,source,source_ref,exp_date,batch_no,created_at)
   values(l.warehouse_id,l.item_id,case when l.tanggal>p_cut then l.tanggal else p_tanggal end,l.qty_left,l.qty_left,p_cost,
    case when l.id=any(p_roots) then 'purchase-correction' else l.source end,case when l.id=any(p_roots) then p_no else l.source_ref end,l.exp_date,l.batch_no,l.created_at) returning id into v_new;
   update clinic_private.stock_layer_flows set jenis='ganti-lapisan',child_layer_id=v_new where layer_id=l.id and txid=txid_current() and move_id is null and jenis='mutasi' and delta=-l.qty_left;
   get diagnostics v_n=row_count;
   if v_n<>1 then raise exception 'Jejak lapisan koreksi tidak tercatat. Koreksi dibatalkan';end if;
   v_ganti:=v_ganti||jsonb_build_array(jsonb_build_object('lama',l.id,'baru',v_new));
  end if;
  insert into clinic_private.purchase_cost_effects(correction_id,invoice_id,item_id,tanggal,jenis,layer_id,new_layer_id,warehouse_id,branch_id,qty,old_cost,new_cost,jumlah)
  values(p_correction,p_invoice,p_item,p_tanggal,'stok',l.id,v_new,l.warehouse_id,(select branch_id from public.warehouses where id=l.warehouse_id),l.qty_left,l.unit_cost,p_cost,l.qty_left*(p_cost-l.unit_cost));
 end loop;
 return jsonb_build_object('ganti',v_ganti,'gap',v_gap,'tulis',v_tulis,'tidak_ditulis',v_tidak,
  'gudang',(select coalesce(jsonb_agg(to_jsonb(g) order by g.nama),'[]') from (
   select w.name nama,sum(e.qty) filter (where e.jenis='stok') qty_sisa,round(coalesce(sum(e.jumlah) filter (where e.jenis='stok'),0),2) nilai_sisa,
    sum(e.qty) filter (where e.jenis<>'stok') qty_terpakai,round(coalesce(sum(e.jumlah) filter (where e.jenis<>'stok'),0),2) nilai_terpakai
   from clinic_private.purchase_cost_effects e join public.warehouses w on w.id=e.warehouse_id where e.correction_id=p_correction group by w.name) g));
end $function$;

revoke all on function clinic_private.hpp_rewrite_allowed(uuid),clinic_private.purchase_line_roots(uuid,uuid),clinic_private.stock_layer_family(uuid[]),clinic_private.stock_usage_account(text),
 clinic_private.stock_source_class(text),clinic_private.purchase_cost_trace(uuid,text,uuid,uuid[],uuid[],numeric),
 clinic_private.purchase_cost_follow(uuid,uuid,text,uuid,uuid[],uuid[],numeric,date,date,uuid[],text) from public,anon,authenticated,service_role;

-- ===== 4. Koreksi baris faktur =====
CREATE OR REPLACE FUNCTION public.purchase_invoice_line_correction_run(p_line_id uuid, p_qty numeric, p_harga numeric, p_tanggal date, p_reason text, p_request_key text, p_payload jsonb, p_preview boolean, p_allow_po_qty boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 li public.purchase_invoice_items%rowtype;inv public.purchase_invoices%rowtype;proof public.purchase_invoice_postings%rowtype;
 cfg record;st public.stock%rowtype;layer public.stock_layers%rowtype;r record;
 v_po uuid;v_avg boolean;v_faktor numeric;v_old_cost numeric;v_new_cost numeric;v_count integer;
 v_qty_base numeric;v_new_qty_base numeric;v_remaining numeric;v_sold numeric;v_removed numeric;v_take numeric;v_left numeric;
 v_old_dpp numeric;v_old_ppn numeric;v_new_total numeric;v_new_dpp numeric;v_ap numeric;v_dpp numeric;v_ppn numeric;
 v_paid numeric;v_reserved numeric;v_before numeric;v_after numeric;v_target numeric;v_adj numeric;v_inv numeric;v_hpp numeric;
 v_cut date;v_new_layer uuid;v_remaining_value numeric;v_removed_value numeric:=0;v_takes jsonb:='[]';v_retired uuid[]:='{}';v_set uuid[];v_created uuid[]:='{}';
 v_lines jsonb;v_journal uuid;v_correction uuid:=gen_random_uuid();result jsonb;
 -- HPP_IKUT_BARANG
 v_ulang boolean;v_family uuid[]:='{}';v_sales uuid[]:='{}';v_masalah text;v_ikut jsonb:='{}';v_jejak jsonb;v_minus numeric:=0;v_mode text;
 v_gap numeric:=0;v_tulis numeric:=0;v_cons_lain numeric:=0;v_cons_asal numeric:=0;v_inv_layer numeric;v_cabang jsonb:='[]';v_journals uuid[]:='{}';v_baris jsonb;v_j uuid;
begin
 perform public.inventory_assert_open_date(p_tanggal);
 perform public.purchase_assert_access('invoice',null);
 if not exists(select 1 from public.profiles where id=auth.uid() and role='OWNER' and is_active) then raise exception 'Koreksi harga faktur hanya oleh OWNER' using errcode='42501';end if;
 if p_qty is null or p_harga is null or p_qty::text in ('NaN','Infinity','-Infinity') or p_harga::text in ('NaN','Infinity','-Infinity')
  or p_qty<=0 or p_qty>1e9 or p_harga<0 or p_harga>1e12 or p_qty*p_harga<>round(p_qty*p_harga,2) then raise exception 'Qty atau harga koreksi tidak valid';end if;
 if p_reason is null or length(btrim(p_reason)) not between 3 and 1000 then raise exception 'Alasan koreksi wajib diisi (minimal 3 huruf)';end if;
 select ii.invoice_id into r from public.purchase_invoice_items ii where ii.id=p_line_id;
 if not found then raise exception 'Baris faktur tidak ditemukan';end if;
 -- Urutan kunci sama dengan pembatalan/pembayaran faktur: PO -> faktur -> stok -> lapisan.
 select i.po_id into v_po from public.purchase_invoices i where i.id=r.invoice_id;
 if v_po is not null then perform 1 from public.purchase_orders where id=v_po for update;end if;
 perform 1 from public.purchase_invoices i where i.po_id=v_po or i.id=r.invoice_id order by i.id for update;
 select * into inv from public.purchase_invoices where id=r.invoice_id;
 select * into li from public.purchase_invoice_items where id=p_line_id;
 select * into proof from public.purchase_invoice_postings where invoice_id=inv.id;
 if inv.voided_at is not null then raise exception 'Faktur sudah dibatalkan';end if;
 if inv.opening_batch_id is not null then raise exception 'Faktur saldo awal tidak punya baris barang untuk dikoreksi';end if;
 if proof.invoice_id is null then raise exception 'Bukti asal nilai faktur lama belum lengkap. Rekonsiliasi manual diperlukan';end if;
 perform public.purchase_invoice_scope(proof.branch_id,proof.warehouse_id,inv.supplier_id);
 perform public.purchase_invoice_source_active(inv.id);
 perform public.purchase_payment_period(inv.tanggal,p_tanggal);
 if p_tanggal<inv.tanggal then raise exception 'Tanggal koreksi mendahului tanggal faktur';end if;
 if li.item_id is null or not exists(select 1 from public.items where id=li.item_id and coalesce(item_type,'Persediaan')='Persediaan') then raise exception 'Koreksi harga hanya untuk barang persediaan';end if;
 if exists(select 1 from public.purchase_invoice_items where invoice_id=inv.id and item_id=li.item_id and id<>li.id) then
  raise exception 'Barang ini muncul di lebih dari satu baris faktur. Asal stok tidak bisa dipisah dengan aman; rekonsiliasi manual';end if;
 if inv.po_id is not null and exists(select 1 from public.purchase_returns where voided_at is null and po_id=inv.po_id) then
  raise exception 'PO faktur ini punya retur aktif. Rekonsiliasi retur sebelum koreksi harga';end if;
 if p_qty>li.qty then raise exception 'Qty faktur hanya bisa dikurangi lewat koreksi. Tambahan barang dicatat sebagai pembelian baru';end if;
 if p_qty<li.qty and inv.po_id is not null and not coalesce(p_allow_po_qty,false) then raise exception 'Qty faktur dari PO dikurangi lewat Retur Pembelian. Koreksi ini hanya mengubah harga';end if;
 -- Harga dan qty sama = "koreksi ulang": hanya merapikan unit yang harganya belum ikut (FIFO saja).
 v_avg:=public.inventory_is_average();
 v_ulang:=p_qty=li.qty and p_harga=li.harga;
 if v_ulang and v_avg then raise exception 'Tidak ada perubahan qty atau harga';end if;

 -- PPN: hitung ulang DPP dengan aturan yang sama seperti saat faktur dibuat.
 select coalesce(mode_pkp,false) mode_pkp,ppn_rate into cfg from public.company_settings where id for share;
 select proof.dpp+coalesce(sum(c.dpp_delta),0),proof.ppn+coalesce(sum(c.ppn_delta),0) into v_old_dpp,v_old_ppn
 from public.purchase_invoice_corrections c where c.invoice_id=inv.id;
 if (case when cfg.mode_pkp then least(inv.total,round(inv.total*100/(100+cfg.ppn_rate))) else inv.total end) is distinct from v_old_dpp then
  raise exception 'Mode atau tarif PPN berubah sejak faktur dibuat. Rekonsiliasi pajak manual sebelum koreksi';end if;
 v_ap:=p_qty*p_harga-li.qty*li.harga;
 v_new_total:=inv.total+v_ap;
 if v_new_total<=0 then raise exception 'Total faktur setelah koreksi harus lebih dari 0. Untuk membatalkan seluruh faktur gunakan pembatalan';end if;
 v_new_dpp:=case when cfg.mode_pkp then least(v_new_total,round(v_new_total*100/(100+cfg.ppn_rate))) else v_new_total end;
 v_dpp:=v_new_dpp-v_old_dpp;v_ppn:=v_ap-v_dpp;
 if v_ppn<>0 and date_trunc('month',inv.tanggal)<>date_trunc('month',p_tanggal) then
  raise exception 'PPN faktur sudah melewati masa asal. Rekonsiliasi pajak sebelum koreksi';end if;

 -- Hutang: total baru tidak boleh di bawah yang sudah dibayar / dipesan perintah bayar.
 select coalesce(sum(amount),0) into v_paid from public.purchase_invoice_payments where invoice_id=inv.id;
 if v_new_total<v_paid then
  raise exception 'Total faktur baru Rp % lebih kecil dari pembayaran yang sudah tercatat Rp %. Balikkan pembayaran yang berlebih terlebih dahulu',
   to_char(v_new_total,'FM999G999G999G990D00'),to_char(v_paid,'FM999G999G999G990D00');end if;
 select coalesce(sum(b.jumlah),0) into v_reserved from public.payment_order_items b join public.payment_orders o on o.id=b.order_id
  where b.invoice_id=inv.id and o.status in ('draft','disetujui');
 if v_new_total<v_paid+v_reserved then raise exception 'Total faktur baru lebih kecil dari pembayaran + perintah bayar yang masih memesan faktur ini. Ubah/batalkan perintah bayar dulu';end if;

 -- Stok dan lapisan milik baris ini.
 if not v_avg then
  -- Urutan kunci sama dengan kasir dan pembatalan jual: struk -> stok -> lapisan.
  select terjual into strict v_mode from clinic_private.hpp_koreksi_setelan where id;
  if v_mode='tulis_ulang' then
   select coalesce(array_agg(x.id),'{}') into v_sales from (select s.id from public.sales s where s.no_struk in (
     select m.source_ref from clinic_private.stock_layer_flows f join public.stock_moves m on m.id=f.move_id
      where f.layer_id=any(clinic_private.stock_layer_family(clinic_private.purchase_line_roots(inv.id,li.item_id))) and f.delta<0 and m.source in('sale','sale-online'))
    order by s.id for update) x;
  end if;
 end if;
 insert into public.stock(warehouse_id,item_id,qty) values(proof.warehouse_id,li.item_id,0) on conflict(warehouse_id,item_id) do nothing;
 -- Barang bisa berada di gudang mana pun: kunci semua saldo barang ini, urut gudang (sama dengan stock_transfer_fifo_exact).
 if not v_avg then perform 1 from public.stock where item_id=li.item_id order by warehouse_id for update;end if;
 select * into st from public.stock where warehouse_id=proof.warehouse_id and item_id=li.item_id for update;
 -- Semua lapisan asal baris ini (asli + hasil koreksi). Lapisan yang pernah dipensiunkan TETAP ikut:
 -- pembatalan penjualan bisa mengembalikan qty ke lapisan itu, dan unit itu tetap milik faktur ini.
 v_set:=clinic_private.purchase_line_roots(inv.id,li.item_id);
 if not v_avg then v_family:=clinic_private.stock_layer_family(v_set);end if;
 perform 1 from public.stock_layers l where l.id =any(v_set||v_family) order by l.id for update;

 v_faktor:=coalesce(nullif(li.faktor,0),1);
 select c.new_unit_cost into v_old_cost from public.purchase_invoice_corrections c where c.invoice_item_id=li.id order by c.created_at desc,c.id desc limit 1;
 if v_old_cost is null then
  select count(distinct l.unit_cost),min(l.unit_cost) into v_count,v_old_cost from public.stock_layers l where l.id =any(v_set);
  if v_count=0 and inv.po_id is null then
   select count(distinct m.unit_cost),min(m.unit_cost) into v_count,v_old_cost from public.stock_moves m
   where m.source='faktur-langsung' and m.source_ref=inv.no_faktur and m.item_id=li.item_id and m.qty>0;
  end if;
  if v_count<>1 then raise exception 'Harga pokok asal baris faktur tidak tunggal atau tidak ditemukan. Rekonsiliasi manual';end if;
 end if;
 v_qty_base:=li.qty*v_faktor;v_new_qty_base:=p_qty*v_faktor;
 select coalesce(sum(l.qty_left),0),coalesce(sum(l.qty_left*l.unit_cost),0) into v_remaining,v_remaining_value from public.stock_layers l where l.id =any(v_set);
 if v_remaining>v_qty_base then raise exception 'Sisa stok asal faktur melebihi qty faktur. Rekonsiliasi manual';end if;
 v_sold:=v_qty_base-v_remaining;
 if v_avg then
  -- Rata-rata bergerak: nilai unit yang dipindah sudah melebur dengan stok gudang lain, asalnya tidak bisa dibuktikan. Tolak.
  if v_sold>0 and exists(select 1 from public.stock_moves m where m.warehouse_id=proof.warehouse_id and m.item_id=li.item_id and m.qty<0
    and m.created_at>=least(inv.created_at,(select min(z.created_at) from public.stock_layers z where z.id =any(v_set)))
    and (clinic_private.stock_is_transfer(m.source) or m.source like 'transfer%' or m.source in ('produksi','retur-beli'))) then
   raise exception 'Sebagian barang ini sudah dikirim atau dipindah gudang, dipakai produksi, atau diretur, dan metode HPP rata-rata tidak menyimpan asal barang. Koreksi otomatis ditolak supaya HPP cabang tidak salah; hubungi Finance untuk rekonsiliasi manual';
  end if;
 else
  -- FIFO: telusuri setiap unit faktur ini. Koreksi hanya jalan bila SEMUA unit terbukti keberadaannya.
  v_jejak:=clinic_private.purchase_cost_trace(inv.id,inv.no_faktur,li.item_id,v_set,v_family,v_qty_base);
  if v_jejak->>'masalah' is not null then
   raise exception 'Barang faktur ini sudah dipindah gudang atau dipakai, dan asalnya tidak bisa dibuktikan lengkap: %. Koreksi otomatis ditolak supaya HPP cabang tidak salah; hubungi Finance untuk rekonsiliasi manual',v_jejak->>'masalah';
  end if;
  v_sold:=(v_jejak->>'terpakai')::numeric;
 end if;
 v_removed:=v_qty_base-v_new_qty_base;
 if v_removed>v_remaining then
  raise exception 'Qty hanya bisa dikurangi sebanyak sisa stok faktur ini (% %); sisanya sudah terjual/terpakai',
   trim(to_char(v_remaining/v_faktor,'FM999999999990.######'),'.'),li.satuan;end if;
 if v_removed>st.qty then raise exception 'Stok gudang tidak cukup untuk mengurangi qty faktur';end if;
 v_new_cost:=p_harga/v_faktor*v_new_dpp/v_new_total;
 -- Perubahan nilai unit faktur ini (per lapisan, termasuk unit yang dikeluarkan), dibulatkan ke sen.
 v_target:=round((v_remaining-v_removed)*v_new_cost-v_remaining_value,2);
 if v_avg and v_remaining>0 and (st.qty<=0 or st.average_cost is null) then
  raise exception 'Harga pokok rata-rata gudang belum tersedia atau stok gudang tidak positif. Rekonsiliasi stok sebelum koreksi';end if;

 v_before:=case when v_avg then case when st.qty=0 then 0 else st.qty*coalesce(st.average_cost,0) end
  else (select coalesce(sum(l.qty_left*l.unit_cost),0) from public.stock_layers l where l.item_id=li.item_id) end;

 -- 1) Qty turun: keluarkan barang dari lapisan faktur ini sendiri.
 if v_removed>0 then
  if v_avg and st.qty-v_removed=0 and abs(v_before+v_target)>=0.005 then
   raise exception 'Pengurangan qty akan mengosongkan stok gudang yang nilai rata-ratanya berbeda dari harga faktur ini. Koreksi otomatis ditolak; rekonsiliasi manual';end if;
  v_left:=v_removed;
  for layer in select l.* from public.stock_layers l where l.id =any(v_set) and l.qty_left>0
   order by l.exp_date nulls last,l.tanggal,l.created_at,l.id loop
   exit when v_left<=0;
   v_take:=least(v_left,layer.qty_left);
   update public.stock_layers set qty_left=qty_left-v_take where id=layer.id;
   v_takes:=v_takes||jsonb_build_array(jsonb_build_object('id',layer.id,'qty',v_take,'unit_cost',layer.unit_cost,'exp_date',layer.exp_date));
   v_removed_value:=v_removed_value+v_take*layer.unit_cost;v_left:=v_left-v_take;
  end loop;
  update public.stock set qty=qty-v_removed,updated_at=now() where id=st.id;
  insert into public.stock_moves(tanggal,warehouse_id,item_id,qty,unit_cost,source,source_ref,fifo_takes)
  values(p_tanggal,proof.warehouse_id,li.item_id,-v_removed,case when v_avg then st.average_cost else v_removed_value/v_removed end,'purchase-correction',inv.no_faktur,v_takes);
 end if;

 -- 2) Sisa stok faktur pindah ke lapisan baru berharga baru (lapisan lama dipensiunkan, riwayat utuh).
 --    created_at disalin supaya urutan FIFO tidak bergeser.
 select greatest(coalesce((select closed_until from public.accounting_locks where id),'-infinity'::date),
  coalesce((select closed_through from public.inventory_costing_settings where id),'-infinity'::date)) into v_cut;
 if not v_avg then
  v_ikut:=clinic_private.purchase_cost_follow(v_correction,inv.id,inv.no_faktur,li.item_id,v_set,v_family,v_new_cost,p_tanggal,v_cut,v_sales,v_mode);
  select coalesce(array_agg((x.value->>'lama')::uuid),'{}'),coalesce(array_agg((x.value->>'baru')::uuid),'{}') into v_retired,v_created
   from jsonb_array_elements(v_ikut->'ganti') x where (x.value->>'lama')::uuid=any(v_set);
  v_gap:=(v_ikut->>'gap')::numeric;v_tulis:=(v_ikut->>'tulis')::numeric;
 end if;
 for layer in select l.* from public.stock_layers l where v_avg and l.id =any(v_set) and l.qty_left>0 and l.unit_cost<>v_new_cost order by l.id loop
  update public.stock_layers set qty_left=0 where id=layer.id;
  insert into public.stock_layers(warehouse_id,item_id,tanggal,qty_in,qty_left,unit_cost,source,source_ref,exp_date,batch_no,created_at)
  values(layer.warehouse_id,layer.item_id,case when layer.tanggal>v_cut then layer.tanggal else p_tanggal end,layer.qty_left,layer.qty_left,v_new_cost,'purchase-correction',inv.no_faktur,layer.exp_date,layer.batch_no,layer.created_at)
  returning id into v_new_layer;
  v_retired:=array_append(v_retired,layer.id);v_created:=array_append(v_created,v_new_layer);
 end loop;

 -- 3) Average: bawa nilai gudang tepat ke (nilai awal + target dibulatkan). Tidak pernah dilewati diam-diam.
 if v_avg then
  select * into st from public.stock where id=st.id;
  v_adj:=(v_before+v_target)-(case when st.qty=0 then 0 else st.qty*coalesce(st.average_cost,0) end);
  if abs(v_adj)>=0.000001 then
   if st.qty<=0 or st.average_cost is null then
    raise exception 'Nilai rata-rata tidak bisa disesuaikan tepat (stok gudang habis). Koreksi otomatis ditolak; rekonsiliasi manual';end if;
   perform public.inventory_apply_cost_adjustment(proof.warehouse_id,li.item_id,v_adj,p_tanggal,'purchase-correction',inv.no_faktur);
  end if;
  v_inv:=v_target;
 else
  v_after:=(select coalesce(sum(l.qty_left*l.unit_cost),0) from public.stock_layers l where l.item_id=li.item_id);
  v_inv_layer:=round(v_after-v_before,2);
  -- Unit berharga Rp0 yang terjual memakai taksiran: akun persediaan pernah dikreditkan sebesar taksiran itu, pulihkan.
  v_inv:=v_inv_layer+round(v_gap,2);
 end if;

 -- 4) Jurnal: persediaan = perubahan nilai stok; HPP = sisa selisih DPP.
 v_hpp:=v_dpp-v_inv;
 --    Persediaan dibukukan di cabang faktur (kiriman antar gudang tidak menjurnal); pemakaian di cabang pemakai:
 --    Dr akun pemakaian / Cr 170001 di cabang itu. Selisih pembulatan dan koreksi lama masuk HPP cabang faktur.
 select coalesce(sum(x.a) filter (where x.branch_id<>proof.branch_id),0),coalesce(sum(x.a) filter (where x.branch_id=proof.branch_id),0) into v_cons_lain,v_cons_asal
  from (select e.branch_id,e.akun,round(sum(e.jumlah),2) a from clinic_private.purchase_cost_effects e where e.correction_id=v_correction and e.jenis='catat' group by 1,2) x;
 select coalesce(jsonb_agg(x order by x.ord,x.code),'[]') into v_lines from (
  select z.ord,z.code,greatest(z.n,0) debit,greatest(-z.n,0) credit from (
   select 1 ord,'170001' code,v_inv+v_cons_lain+v_tulis n
   union all select 2,k.akun,coalesce(c.a,0)+case when k.akun='600001' then v_hpp-v_cons_lain-v_cons_asal-v_tulis else 0 end
    from (select '600001' akun union select e.akun from clinic_private.purchase_cost_effects e where e.correction_id=v_correction and e.jenis='catat' and e.branch_id=proof.branch_id) k
    left join (select e.akun,round(sum(e.jumlah),2) a from clinic_private.purchase_cost_effects e where e.correction_id=v_correction and e.jenis='catat' and e.branch_id=proof.branch_id group by 1) c on c.akun=k.akun
   union all select 3,'182004',v_ppn
   union all select 4,'311001',-v_ap) z
 ) x where x.debit<>0 or x.credit<>0;
 v_journal:=public.clinic_write_journal(p_tanggal,left('Koreksi faktur pembelian '||inv.no_faktur||' ('||li.nama||'): '||btrim(p_reason),500),
  'purchase-inv-correction',inv.no_faktur,proof.branch_id,(select coalesce(jsonb_agg(x.value-'ord'),'[]') from jsonb_array_elements(v_lines) x));
 if v_journal is not null then v_journals:=array_append(v_journals,v_journal);end if;
 for r in select e.branch_id,b.name cabang from clinic_private.purchase_cost_effects e join public.branches b on b.id=e.branch_id
   where e.correction_id=v_correction and e.jenis='catat' and e.branch_id<>proof.branch_id group by 1,2 order by 1 loop
  select coalesce(jsonb_agg(jsonb_build_object('code',y.akun,'debit',greatest(y.a,0),'credit',greatest(-y.a,0)) order by y.akun),'[]') into v_baris from (
   select e.akun,round(sum(e.jumlah),2) a from clinic_private.purchase_cost_effects e where e.correction_id=v_correction and e.jenis='catat' and e.branch_id=r.branch_id group by 1
   union all select '170001',-sum(q.a) from (select round(sum(e.jumlah),2) a from clinic_private.purchase_cost_effects e where e.correction_id=v_correction and e.jenis='catat' and e.branch_id=r.branch_id group by e.akun) q) y where y.a<>0;
  v_j:=public.clinic_write_journal(p_tanggal,left('Koreksi faktur pembelian '||inv.no_faktur||' ('||li.nama||'), barang terpakai di '||r.cabang||': '||btrim(p_reason),500),
   'purchase-inv-correction',inv.no_faktur,r.branch_id,v_baris);
  if v_j is not null then v_journals:=array_append(v_journals,v_j);v_cabang:=v_cabang||jsonb_build_array(jsonb_build_object('branch_id',r.branch_id,'cabang',r.cabang,'lines',v_baris));end if;
 end loop;
 if v_ulang and cardinality(v_journals)=0 and v_inv=0 and v_tulis=0 then raise exception 'Tidak ada perubahan qty atau harga';end if;
 update public.purchase_invoice_items set qty=p_qty,harga=p_harga where id=li.id;
 update public.purchase_invoices set total=v_new_total,revision=revision+1 where id=inv.id;

 result:=jsonb_build_object(
  'correction_id',v_correction,'invoice_id',inv.id,'no_faktur',inv.no_faktur,'line_id',li.id,'item_id',li.item_id,'nama',li.nama,'satuan',li.satuan,'faktor',v_faktor,
  'cost_method',case when v_avg then 'moving_average' else 'fifo' end,'tanggal',p_tanggal,
  'old_qty',li.qty,'new_qty',p_qty,'old_harga',li.harga,'new_harga',p_harga,
  'old_unit_cost',round(v_old_cost,6),'new_unit_cost',round(v_new_cost,6),
  'remaining_qty',v_remaining/v_faktor,'sold_qty',v_sold/v_faktor,'removed_qty',v_removed/v_faktor,
  'remaining_qty_base',v_remaining,'sold_qty_base',v_sold,'removed_qty_base',v_removed,
  'old_total',inv.total,'new_total',v_new_total,'paid',v_paid,
  'ap_delta',v_ap,'dpp_delta',v_dpp,'ppn_delta',v_ppn,'inventory_delta',v_inv,'hpp_delta',v_hpp,
  'layer_delta',coalesce(v_inv_layer,v_inv),'other_warehouse_qty_base',coalesce((v_jejak->>'gudang_lain')::numeric,0),'terjual_mode',v_mode,
  'hpp_ditulis_ulang',v_tulis,'branch_lines',v_cabang,'gudang',coalesce(v_ikut->'gudang','[]'),'tidak_ditulis',coalesce(v_ikut->'tidak_ditulis','[]'),
  'journal_id',v_journal,'no_jurnal',(select no_jurnal from public.journal_entries where id=v_journal),
  'lines',(select coalesce(jsonb_agg(jsonb_build_object('code',x.value->>'code','name',a.name,'debit',(x.value->>'debit')::numeric,'credit',(x.value->>'credit')::numeric) order by (x.value->>'ord')::int),'[]')
   from jsonb_array_elements(v_lines) x left join public.coa_accounts a on a.code=x.value->>'code'));
 insert into public.purchase_invoice_corrections(id,invoice_id,invoice_item_id,item_id,actor_id,request_key,payload,tanggal,reason,old_qty,new_qty,old_harga,new_harga,faktor,
  old_unit_cost,new_unit_cost,remaining_qty,sold_qty,removed_qty,old_total,new_total,ap_delta,dpp_delta,ppn_delta,inventory_delta,hpp_delta,cost_method,journal_id,result)
 values(v_correction,inv.id,li.id,li.item_id,auth.uid(),p_request_key,p_payload,p_tanggal,btrim(p_reason),li.qty,p_qty,li.harga,p_harga,v_faktor,
  v_old_cost,v_new_cost,v_remaining,v_sold,v_removed,inv.total,v_new_total,v_ap,v_dpp,v_ppn,v_inv,v_hpp,result->>'cost_method',v_journal,result);
 update clinic_private.purchase_cost_effects set journal_ids=v_journals where correction_id=v_correction;
 insert into public.purchase_invoice_correction_layers(correction_id,invoice_id,item_id,layer_id,role)
 select v_correction,inv.id,li.item_id,unnest(v_retired),'retired' union all select v_correction,inv.id,li.item_id,unnest(v_created),'created';
 -- Periksa ulang hak akses setelah semua kunci (sama dengan pola faktur lain).
 perform public.purchase_invoice_scope(proof.branch_id,proof.warehouse_id,inv.supplier_id);
 if not exists(select 1 from public.profiles where id=auth.uid() and role='OWNER' and is_active) then raise exception 'Koreksi harga faktur hanya oleh OWNER' using errcode='42501';end if;
 if p_preview then raise exception using errcode='VP002',message='purchase-inv-correction-preview',detail=result::text;end if;
 return result;
end$function$;

-- ===== 5. Saklar dan bacaan laporan =====
create function public.atur_koreksi_hpp_terjual(p_mode text) returns text language plpgsql security definer set search_path to '' as $function$
begin
 perform admin_online_private.deny_admin_online();
 if not exists(select 1 from public.profiles where id=auth.uid() and role='OWNER' and is_active) then raise exception 'Pengaturan ini hanya oleh OWNER' using errcode='42501';end if;
 if p_mode is null or p_mode not in ('tulis_ulang','catat_hari_ini') then raise exception 'Pilihan hanya tulis_ulang atau catat_hari_ini' using errcode='22023';end if;
 update clinic_private.hpp_koreksi_setelan set terjual=p_mode,updated_by=auth.uid(),updated_at=now() where id;
 return p_mode;
end $function$;

-- Selisih HPP koreksi faktur yang DICATAT di tanggal koreksi (bukan yang sudah ditulis ulang ke struk), untuk ditambahkan laporan penjualan.
create function public.penyesuaian_hpp_koreksi(p_dari date,p_sampai date,p_branch uuid default null)
returns table(tanggal date,no_faktur text,branch_id uuid,cabang text,akun text,source text,source_ref text,sale_line_id uuid,item_id uuid,barang text,qty numeric,harga_pokok_lama numeric,harga_pokok_baru numeric,jumlah numeric)
language plpgsql stable security definer set search_path to '' as $function$
begin
 perform admin_online_private.deny_admin_online();
 if not exists(select 1 from public.profiles p where p.id=auth.uid() and p.role in('OWNER','FINANCE') and p.is_active) then raise exception 'Catatan HPP hanya untuk OWNER dan FINANCE' using errcode='42501';end if;
 return query select e.tanggal,i.no_faktur::text,e.branch_id,b.name::text,e.akun,e.source,e.source_ref,e.sale_line_id,e.item_id,it.name::text,e.qty,e.old_cost,e.new_cost,e.jumlah
  from clinic_private.purchase_cost_effects e join public.purchase_invoices i on i.id=e.invoice_id join public.branches b on b.id=e.branch_id join public.items it on it.id=e.item_id
  where e.jenis='catat' and e.tanggal between p_dari and p_sampai and (p_branch is null or e.branch_id=p_branch) and public.user_can_access_branch(e.branch_id) order by e.id;
end $function$;
revoke all on function public.atur_koreksi_hpp_terjual(text),public.penyesuaian_hpp_koreksi(date,date,uuid) from public,anon,authenticated,service_role;
grant execute on function public.atur_koreksi_hpp_terjual(text),public.penyesuaian_hpp_koreksi(date,date,uuid) to authenticated;

do $post$
begin
 if position('HPP_IKUT_BARANG' in pg_get_functiondef('public.purchase_invoice_line_correction_run(uuid,numeric,numeric,date,text,text,jsonb,boolean,boolean)'::regprocedure))=0 then raise exception 'HPP_IKUT_PASCA: koreksi faktur tidak terpasang';end if;
 if (select proacl::text from pg_proc where oid='public.purchase_invoice_line_correction_run(uuid,numeric,numeric,date,text,text,jsonb,boolean,boolean)'::regprocedure)<>'{postgres=X/postgres}' then raise exception 'HPP_IKUT_PASCA: ACL koreksi faktur berubah';end if;
 raise notice 'HPP_IKUT: % jejak dari riwayat, % tanpa pasangan mutasi',(select count(*) from clinic_private.stock_layer_flows),(select count(*) from clinic_private.stock_layer_flows where move_id is null and jenis='mutasi');
end $post$;
