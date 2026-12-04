-- SO SEBAGIAN = LAPORAN SAJA (PR C), perintah Andri 4 Des 2026 "GO SISTEM SO TERBARU SO ACC SEMUA".
-- Apply as ONE transaction (file ini sengaja tanpa begin/commit sendiri). Hanya MENAMBAH objek baru; tidak ada fungsi/trigger/tabel lama yang diubah.
--
-- KEPUTUSAN ANDRI (4 Des): SO GLOBAL tetap memposting seperti hari ini. SO SEBAGIAN (perintah dengan daftar barang) = laporan saja: tidak ada stok keluar/masuk, jurnal,
-- lapisan HPP, pendapatan/beban, faktur selisih, atau tagihan ke karyawan. Laporan boleh diedit HANYA Owner (tiap simpan = revisi baru, revisi lama kekal) dan boleh dibatalkan
-- Owner (ditandai batal + alasan, tidak dihapus). Tanpa kunci/batas waktu. Nomor bukti SERI TERPISAH (LSP.nnnnn), tidak memakai nomor OPR. Kolom nilai (HPP, harga jual)
-- hanya terlihat Owner dan Finance. Selisih kurang dari laporan sebagian TIDAK ditagihkan ke karyawan. SO sebagian lama yang sudah diposting tidak disentuh.
--
-- DESAIN
--  1. Tiga tabel baru, TERPISAH dari opname_results (puluhan pembaca "sudah diposting" tidak melihatnya): opname_laporan (dokumen bukti, satu per perintah), opname_laporan_revisi
--     (satu baris per penyimpanan, kekal), opname_laporan_items (salinan beku per revisi: sistem = foto kunci PERTAMA, fisik, selisih, stok saat simpan, terjual/masuk sejak kunci,
--     perkiraan HPP + nilai, harga jual + nilai, bendera, belum dihitung). RLS aktif tanpa kebijakan (deny-by-default), tanpa hak tabel; tulis hanya lewat RPC (izin per transaksi).
--  2. simpan_opname_laporan(order, tanggal, counts): akses sama dengan posting (opname_posting_access); hanya perintah Terbuka dengan daftar barang; menyimpan hitungan (opname_counts,
--     seperti posting) + laporan revisi 1 + nomor bukti, lalu perintah menjadi Selesai (hitungan terkunci). TIDAK memanggil stock_in_fifo/stock_out_fifo/issue_stock_document_recorded/
--     opname_posting_journal/opname_posting_number, tidak menulis stock/stock_layers/stock_moves/journal/opname_results/receipts/sales_invoices/opname_variance_charges.
--  3. ubah_opname_laporan(laporan, counts, alasan): hanya OWNER aktif; revisi baru (alasan 3-500 karakter); revisi lama tidak berubah. batalkan_opname_laporan(laporan, alasan): hanya OWNER.
--  4. baca_opname_laporan / daftar_opname_laporan: kolom nilai (HPP/jual) hanya untuk OWNER dan FINANCE; peran lain (modul pos/shift) hanya qty. Admin Online dan anon ditolak.
--  5. Pagar #660 (opname_results) dan penjaga daftar (tambal 20261224400000) TETAP; posting SO sebagian tidak mungkin. post_opname_atomic TIDAK diubah.
--  6. Nilai laporan dihitung fungsi privat opname_laporan_hitung (hanya baca; aturan penilaian sama dengan jalur posting: kurang = stock_out_fifo versi live, lebih = opname_surplus_cost;
--     dibuktikan sama dengan posting nyata oleh uji native). Satu fungsi pengganti bila PR B (opname_selisih_langsung) mendarat: kolom laporan sudah memuat keluaran panelnya.
--
-- ROLLBACK: ROLLBACK.sql (drop lima fungsi klien + tiga fungsi privat + trigger + tiga tabel). Tidak ada data uang yang diubah migrasi ini; laporan yang sudah dibuat hilang bersama tabelnya.

set local lock_timeout = '10s';

do $pre$
begin
 if to_regprocedure('public.post_opname_atomic(uuid,date,jsonb)') is null or to_regprocedure('public.opname_posting_access(uuid)') is null
  or to_regprocedure('public.opname_surplus_cost(uuid,uuid,numeric)') is null or to_regprocedure('public.inventory_effective_unit_cost(uuid,uuid)') is null
  or to_regprocedure('public.stock_layer_cost_was_reversed(uuid)') is null or to_regprocedure('public.stock_move_cost_was_reversed(uuid)') is null
  or to_regprocedure('public.user_can_access_branch(uuid)') is null or to_regprocedure('public.stock_document_access(uuid,text)') is null
  or to_regprocedure('admin_online_private.deny_admin_online()') is null or to_regprocedure('admin_online_private.write_fence()') is null or to_regprocedure('admin_online_private.is_admin_online()') is null
  or to_regclass('public.opname_orders') is null or to_regclass('public.opname_counts') is null or to_regclass('public.opname_count_baselines') is null or to_regclass('public.opname_order_items') is null
  or to_regclass('public.inventory_costing_settings') is null or to_regclass('public.item_branch_prices') is null or to_regclass('public.warehouses') is null then
  raise exception 'LAPORAN_SO_SOURCE_CHANGED: kontrak posting/penilaian opname tidak lengkap';
 end if;
 if to_regprocedure('public.opname_partial_scope_guard()') is null or to_regprocedure('public.opname_partial_gate_aktif()') is null
  or not exists(select 1 from pg_trigger t where t.tgrelid='public.opname_results'::regclass and t.tgname='a00_opname_partial_fence') then
  raise exception 'LAPORAN_SO_SOURCE_CHANGED: pagar #660 dan tambalnya (20261224400000) belum terpasang';
 end if;
 if to_regclass('public.opname_laporan') is not null or to_regclass('public.opname_laporan_revisi') is not null or to_regclass('public.opname_laporan_items') is not null
  or to_regprocedure('public.simpan_opname_laporan(uuid,date,jsonb)') is not null then
  raise exception 'LAPORAN_SO_SOURCE_CHANGED: migrasi sudah terpasang';
 end if;
 -- Aturan penilaian yang DISALIN harus masih seperti saat fungsi ini ditulis; bila berubah, tinjau ulang penyalinan.
 if position('order by exp_date nulls last, tanggal, created_at, id' in pg_get_functiondef('public.stock_out_fifo(uuid,uuid,numeric,text,text,date)'::regprocedure))=0
  or position('(v_shortfall + v_unpriced_qty) * coalesce(v_fallback_cost, 0)' in pg_get_functiondef('public.stock_out_fifo(uuid,uuid,numeric,text,text,date)'::regprocedure))=0
  or position('nullif(greatest(v_item.buy_price, 0), 0)' in pg_get_functiondef('public.stock_out_fifo(uuid,uuid,numeric,text,text,date)'::regprocedure))=0
  or position('v_cost:=p_qty*v_average' in pg_get_functiondef('public.stock_out_fifo(uuid,uuid,numeric,text,text,date)'::regprocedure))=0 then
  raise exception 'LAPORAN_SO_SOURCE_CHANGED: stock_out_fifo berubah; salin ulang aturan penilaian kurang';
 end if;
 if position('opname_surplus_cost' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))=0
  or position('coalesce(b.qty_sistem,c.qty_sistem,s.qty)' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))=0 then
  raise exception 'LAPORAN_SO_SOURCE_CHANGED: post_opname_atomic berubah; tinjau ulang rumus selisih/nilai';
 end if;
end $pre$;

-- ───────────────────────── tabel ─────────────────────────
create table public.opname_laporan (
 id uuid primary key default gen_random_uuid(),
 order_id uuid not null unique references public.opname_orders(id) on delete cascade,
 warehouse_id uuid not null references public.warehouses(id),
 no_bukti text not null constraint opname_laporan_no_bukti_key unique,
 tanggal date not null,
 status text not null default 'aktif' check (status in ('aktif','batal')),
 revisi_terakhir integer not null default 0 check (revisi_terakhir>=0),
 dibuat_oleh uuid,
 dibuat_oleh_nama text,
 dibuat_at timestamptz not null default now(),
 batal_at timestamptz,
 batal_oleh uuid,
 batal_oleh_nama text,
 batal_alasan text,
 constraint opname_laporan_batal_bukti check (
  (status='batal' and batal_at is not null and batal_oleh is not null and length(btrim(coalesce(batal_alasan,'')))>=3)
  or (status='aktif' and batal_at is null and batal_oleh is null and batal_oleh_nama is null and batal_alasan is null))
);
create index opname_laporan_gudang_idx on public.opname_laporan(warehouse_id,dibuat_at desc);
comment on table public.opname_laporan is 'Dokumen bukti SO sebagian (laporan saja, tidak mengubah stok/jurnal). Satu per perintah opname. Hanya diubah lewat RPC.';

create table public.opname_laporan_revisi (
 id uuid primary key default gen_random_uuid(),
 laporan_id uuid not null references public.opname_laporan(id) on delete cascade,
 revisi integer not null check (revisi>=1),
 tanggal date not null,
 jenis text not null check (jenis in ('simpan','edit')),
 alasan text,
 payload jsonb not null,
 ringkasan jsonb not null,
 ringkasan_nilai jsonb,
 disimpan_oleh uuid,
 disimpan_oleh_nama text,
 disimpan_at timestamptz not null default clock_timestamp(),
 constraint opname_laporan_revisi_unik unique(laporan_id,revisi),
 constraint opname_laporan_revisi_jenis check ((revisi=1 and jenis='simpan' and alasan is null) or (revisi>1 and jenis='edit' and length(btrim(coalesce(alasan,'')))>=3))
);
comment on table public.opname_laporan_revisi is 'Riwayat revisi laporan SO sebagian: satu baris per penyimpanan; kekal (tidak bisa diubah/dihapus).';

create table public.opname_laporan_items (
 id uuid primary key default gen_random_uuid(),
 revisi_id uuid not null references public.opname_laporan_revisi(id) on delete cascade,
 item_id uuid not null,
 kode text not null,
 nama text not null,
 satuan text,
 qty_sistem numeric not null,
 qty_fisik numeric,
 selisih numeric,
 stok_saat_simpan numeric not null,
 terjual_sejak_kunci numeric not null default 0,
 masuk_sejak_kunci numeric not null default 0,
 dikunci_at timestamptz,
 hpp_satuan numeric,
 nilai_hpp numeric,
 hpp_sumber text,
 harga_jual numeric,
 nilai_jual numeric,
 belum_dihitung boolean not null default false,
 bendera jsonb not null default '[]'::jsonb,
 constraint opname_laporan_items_unik unique(revisi_id,item_id),
 constraint opname_laporan_items_hitung check (belum_dihitung=(qty_fisik is null) and (qty_fisik is null or selisih=qty_fisik-qty_sistem))
);
comment on table public.opname_laporan_items is 'Baris barang per revisi laporan SO sebagian (salinan beku; perkiraan HPP/harga jual saat revisi disimpan).';

alter table public.opname_laporan enable row level security;
alter table public.opname_laporan_revisi enable row level security;
alter table public.opname_laporan_items enable row level security;
revoke all on table public.opname_laporan from public,anon,authenticated,service_role;
revoke all on table public.opname_laporan_revisi from public,anon,authenticated,service_role;
revoke all on table public.opname_laporan_items from public,anon,authenticated,service_role;

-- ───────────────────────── kekekalan + izin tulis per transaksi ─────────────────────────
-- Izin = setting transaksi kamo.opname_laporan_write berisi id laporan; hanya RPC DEFINER di bawah yang mengisinya.
create function public.opname_laporan_guard() returns trigger
language plpgsql set search_path='' as $$
declare allowed boolean;
begin
 if tg_op='DELETE' then
  if pg_trigger_depth()<=1 then raise exception 'Laporan SO tidak boleh dihapus; batalkan dengan alasan (riwayat tetap tersimpan).' using errcode='42501'; end if;
  return old;
 end if;
 if tg_op='INSERT' then
  if current_setting('kamo.opname_laporan_write',true) is distinct from new.id::text then
   raise exception 'Laporan SO tidak boleh dibuat langsung; gunakan Simpan laporan.' using errcode='42501'; end if;
  if new.status<>'aktif' or new.revisi_terakhir<>0 then raise exception 'Laporan SO baru harus aktif dan belum punya revisi.' using errcode='42501'; end if;
  return new;
 end if;
 if current_setting('kamo.opname_laporan_write',true) is distinct from old.id::text then
  raise exception 'Laporan SO tidak boleh diubah langsung; gunakan Ubah laporan atau Batalkan laporan.' using errcode='42501'; end if;
 if row(new.id,new.order_id,new.warehouse_id,new.no_bukti,new.tanggal,new.dibuat_oleh,new.dibuat_oleh_nama,new.dibuat_at)
    is distinct from row(old.id,old.order_id,old.warehouse_id,old.no_bukti,old.tanggal,old.dibuat_oleh,old.dibuat_oleh_nama,old.dibuat_at) then
  raise exception 'Identitas laporan SO (nomor bukti, perintah, gudang, tanggal, pembuat) tidak boleh diubah.' using errcode='42501'; end if;
 if old.status='batal' then raise exception 'Laporan SO yang sudah dibatalkan tidak boleh diubah lagi.' using errcode='42501'; end if;
 if new.revisi_terakhir is distinct from old.revisi_terakhir
  and new.revisi_terakhir is distinct from (select max(r.revisi) from public.opname_laporan_revisi r where r.laporan_id=old.id) then
  raise exception 'revisi_terakhir harus sama dengan nomor revisi tertinggi yang tersimpan.' using errcode='42501'; end if;
 if new.status='batal' and new.revisi_terakhir is distinct from old.revisi_terakhir then
  raise exception 'Pembatalan laporan tidak boleh sekaligus menambah revisi.' using errcode='42501'; end if;
 return new;
end$$;
revoke all on function public.opname_laporan_guard() from public,anon,authenticated,service_role;
create trigger opname_laporan_guard before insert or update or delete on public.opname_laporan for each row execute function public.opname_laporan_guard();

create function public.opname_laporan_revisi_guard() returns trigger
language plpgsql set search_path='' as $$
declare lap public.opname_laporan%rowtype;expected integer;
begin
 if tg_op='DELETE' then
  if pg_trigger_depth()<=1 then raise exception 'Revisi laporan SO tidak boleh dihapus (riwayat kekal).' using errcode='42501'; end if;
  return old;
 end if;
 if tg_op='UPDATE' then raise exception 'Revisi laporan SO tidak boleh diubah (riwayat kekal).' using errcode='42501'; end if;
 if current_setting('kamo.opname_laporan_write',true) is distinct from new.laporan_id::text then
  raise exception 'Revisi laporan SO tidak boleh dibuat langsung; gunakan Simpan laporan atau Ubah laporan.' using errcode='42501'; end if;
 select * into lap from public.opname_laporan where id=new.laporan_id;
 if not found then raise exception 'Laporan SO tidak ditemukan.' using errcode='42501'; end if;
 if lap.status<>'aktif' then raise exception 'Laporan SO sudah dibatalkan; revisi baru ditolak.' using errcode='42501'; end if;
 select coalesce(max(r.revisi),0)+1 into expected from public.opname_laporan_revisi r where r.laporan_id=new.laporan_id;
 if new.revisi is distinct from expected then raise exception 'Nomor revisi laporan harus berurutan (diharapkan %).',expected using errcode='42501'; end if;
 return new;
end$$;
revoke all on function public.opname_laporan_revisi_guard() from public,anon,authenticated,service_role;
create trigger opname_laporan_revisi_guard before insert or update or delete on public.opname_laporan_revisi for each row execute function public.opname_laporan_revisi_guard();

create function public.opname_laporan_item_guard() returns trigger
language plpgsql set search_path='' as $$
declare rev public.opname_laporan_revisi%rowtype;
begin
 if tg_op='DELETE' then
  if pg_trigger_depth()<=1 then raise exception 'Baris barang laporan SO tidak boleh dihapus (riwayat kekal).' using errcode='42501'; end if;
  return old;
 end if;
 if tg_op='UPDATE' then raise exception 'Baris barang laporan SO tidak boleh diubah (riwayat kekal).' using errcode='42501'; end if;
 select * into rev from public.opname_laporan_revisi where id=new.revisi_id;
 if not found or current_setting('kamo.opname_laporan_write',true) is distinct from rev.laporan_id::text then
  raise exception 'Baris barang laporan SO tidak boleh dibuat langsung; gunakan Simpan laporan atau Ubah laporan.' using errcode='42501'; end if;
 if rev.revisi is distinct from (select max(r.revisi) from public.opname_laporan_revisi r where r.laporan_id=rev.laporan_id) then
  raise exception 'Baris barang tidak boleh ditambahkan ke revisi lama.' using errcode='42501'; end if;
 return new;
end$$;
revoke all on function public.opname_laporan_item_guard() from public,anon,authenticated,service_role;
create trigger opname_laporan_item_guard before insert or update or delete on public.opname_laporan_items for each row execute function public.opname_laporan_item_guard();

create function public.opname_laporan_no_truncate() returns trigger
language plpgsql set search_path='' as $$
begin
 raise exception 'Tabel laporan SO tidak boleh dikosongkan (TRUNCATE ditolak; riwayat kekal).' using errcode='42501';
 return null;
end$$;
revoke all on function public.opname_laporan_no_truncate() from public,anon,authenticated,service_role;
create trigger opname_laporan_no_truncate before truncate on public.opname_laporan for each statement execute function public.opname_laporan_no_truncate();
create trigger opname_laporan_revisi_no_truncate before truncate on public.opname_laporan_revisi for each statement execute function public.opname_laporan_no_truncate();
create trigger opname_laporan_items_no_truncate before truncate on public.opname_laporan_items for each statement execute function public.opname_laporan_no_truncate();

-- Pagar Admin Online (#549) hanya untuk tiga tabel baru (tanpa fence_all/guard_all yang menyentuh objek milik orang lain).
do $fence$
declare t text;
begin
 foreach t in array array['opname_laporan','opname_laporan_revisi','opname_laporan_items'] loop
  if not exists(select 1 from pg_trigger g where g.tgrelid=('public.'||t)::regclass and g.tgname='zz_admin_online_write_fence') then
   execute format('create trigger zz_admin_online_write_fence before insert or update or delete or truncate on public.%I for each statement execute function admin_online_private.write_fence()',t);
  end if;
  if not exists(select 1 from pg_policy pol where pol.polrelid=('public.'||t)::regclass and pol.polname='admin_online_fence_r') then
   execute format('create policy admin_online_fence_r on public.%I as restrictive for select to authenticated using (not (select admin_online_private.is_admin_online()))',t);
  end if;
 end loop;
end $fence$;

-- ───────────────────────── fungsi privat ─────────────────────────
-- Nomor bukti: seri TERPISAH (LSP.nnnnn), kunci advisory per transaksi; tidak menyentuh document_numbering/OPR.
create function public.opname_laporan_nomor() returns text
language plpgsql security definer set search_path='' as $$
declare n bigint;
begin
 perform pg_advisory_xact_lock(hashtext('vetos:opname-laporan-number')::bigint);
 select coalesce(max(substring(l.no_bukti from 5)::bigint),0)+1 into n from public.opname_laporan l where l.no_bukti ~ '^LSP\.[0-9]+$';
 return 'LSP.'||lpad(n::text,5,'0');
end$$;
revoke all on function public.opname_laporan_nomor() from public,anon,authenticated,service_role;

-- Gerbang baca: OWNER | FINANCE_NILAI | FINANCE | STAF; menolak (42501) atau null (p_wajib=false).
create function public.opname_laporan_akses(p_wh uuid,p_wajib boolean default true) returns text
language plpgsql security definer set search_path='' as $$
declare v_role text;v_branch uuid;
begin
 perform admin_online_private.deny_admin_online();
 if auth.uid() is null or coalesce(auth.role(),'')<>'authenticated' then
  if p_wajib then raise exception 'Akses laporan SO ditolak' using errcode='42501'; end if; return null; end if;
 select p.role::text into v_role from public.profiles p where p.id=auth.uid() and p.is_active;
 select w.branch_id into v_branch from public.warehouses w where w.id=p_wh;
 if v_role is null or v_branch is null or not public.user_can_access_branch(v_branch) then
  if p_wajib then raise exception 'Akses laporan SO ditolak' using errcode='42501'; end if; return null; end if;
 if v_role='OWNER' then return 'OWNER'; end if;
 if v_role='FINANCE' then
  if exists(select 1 from public.role_modules rm where rm.role=v_role::public.user_role) and not exists(select 1 from public.role_modules rm where rm.role=v_role::public.user_role and rm.module_id='laporan') then
   return 'FINANCE'; end if;
  return 'FINANCE_NILAI';
 end if;
 begin
  perform public.stock_document_access(v_branch,'pos');
  return 'STAF';
 exception when raise_exception then
  if exists(select 1 from public.cashier_shifts cs where cs.opened_by=auth.uid() and cs.branch_id=v_branch and cs.status='open' and cs.shift_type='petshop') then return 'STAF'; end if;
 end;
 if p_wajib then raise exception 'Akses laporan SO ditolak' using errcode='42501'; end if;
 return null;
end$$;
revoke all on function public.opname_laporan_akses(uuid,boolean) from public,anon,authenticated,service_role;

-- Inti hitung (hanya baca): p_lines = [{item_id,qty_sistem,qty_fisik,first_lock}] -> baris laporan lengkap. Aturan sama dengan posting:
--   kurang = stock_out_fifo versi live (lapisan urut exp_date nulls last, tanggal, created_at, id; lapisan Rp0/kekurangan lapisan ditaksir biaya lapisan berbiaya terakhir yang terpakai,
--            lalu harga masuk terakhir yang diketahui, lalu harga beli master; metode rata-rata bergerak = qty x inventory_effective_unit_cost)
--   lebih  = opname_surplus_cost() x selisih, dibulatkan 2 desimal seperti jurnal posting. Tidak ada kunci baris stok (hanya membaca): penjualan kasir tidak tertunda.
create function public.opname_laporan_hitung(p_wh uuid,p_lines jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
 v_wh public.warehouses%rowtype;v_method text;v_avg boolean;v_today date:=(now() at time zone 'Asia/Jakarta')::date;
 v_sales text:='^(sale|sales-|wholesale|retur-jual|retur-klinik|klinik|pesanan-selesai)';
 x record;l record;it public.items%rowtype;
 sel numeric;stok numeric;sold numeric;masuk numeric;need numeric;left_ numeric;take numeric;cost numeric;fallback numeric;unpriced numeric;short numeric;avg_u numeric;
 nilai numeric;satuan_hpp numeric;sumber text;sur record;hj numeric;bend jsonb;out jsonb:='[]'::jsonb;belum boolean;
begin
 select * into v_wh from public.warehouses w where w.id=p_wh;
 if not found then raise exception 'Gudang laporan tidak ditemukan' using errcode='42501'; end if;
 select c.method into v_method from public.inventory_costing_settings c where c.id;
 v_avg:=coalesce(v_method='moving_average',false);
 for x in select y.item_id,y.qty_sistem,y.qty_fisik,y.first_lock from jsonb_to_recordset(p_lines) as y(item_id uuid,qty_sistem numeric,qty_fisik numeric,first_lock timestamptz) order by y.item_id loop
  select * into it from public.items i where i.id=x.item_id;
  if not found then raise exception 'Barang laporan tidak ditemukan' using errcode='42501'; end if;
  select coalesce(s.qty,0) into stok from (select 1) d left join public.stock s on s.warehouse_id=p_wh and s.item_id=x.item_id;
  stok:=coalesce(stok,0);
  belum:=x.qty_fisik is null;
  sel:=case when belum then null else x.qty_fisik-x.qty_sistem end;
  bend:='[]'::jsonb;sold:=0;masuk:=0;nilai:=null;satuan_hpp:=null;sumber:=null;
  if x.first_lock is not null then
   select coalesce(-sum(m.qty) filter (where m.source ~ v_sales),0),coalesce(sum(m.qty) filter (where m.qty>0 and m.source !~ v_sales),0) into sold,masuk
    from public.stock_moves m where m.warehouse_id=p_wh and m.item_id=x.item_id and m.created_at>x.first_lock;
  end if;
  if belum then bend:=bend||'"belum_dihitung"'::jsonb;
  else
   if stok is distinct from x.qty_sistem and x.first_lock is not null then bend:=bend||'"bergerak_sejak_kunci"'::jsonb; end if;
   if sel<0 then
    need:=-sel;cost:=0;fallback:=null;unpriced:=0;left_:=need;short:=0;
    if v_avg then
     avg_u:=public.inventory_effective_unit_cost(p_wh,x.item_id);cost:=need*coalesce(avg_u,0);sumber:='rata-rata bergerak gudang';
    else
     for l in select sl.unit_cost,sl.qty_left from public.stock_layers sl where sl.warehouse_id=p_wh and sl.item_id=x.item_id and sl.qty_left>0 order by sl.exp_date nulls last,sl.tanggal,sl.created_at,sl.id loop
      exit when left_<=0;
      take:=least(l.qty_left,left_);
      cost:=cost+take*l.unit_cost;
      if l.unit_cost>0 then fallback:=l.unit_cost; end if;
      if l.unit_cost=0 then unpriced:=unpriced+take; end if;
      left_:=left_-take;
     end loop;
     short:=greatest(left_,0);sumber:='FIFO lapisan sekarang';
     if short>0 or unpriced>0 then
      if fallback is null then
       select known.unit_cost into fallback from (
        select sl.unit_cost,sl.tanggal,sl.created_at,0 priority,sl.id,sl.source,sl.source_ref from public.stock_layers sl
         where sl.warehouse_id=p_wh and sl.item_id=x.item_id and sl.unit_cost>0 and sl.tanggal<=v_today and not public.stock_layer_cost_was_reversed(sl.id)
        union all
        select m.unit_cost,m.tanggal,m.created_at,1 priority,m.id,m.source,m.source_ref from public.stock_moves m
         where m.warehouse_id=p_wh and m.item_id=x.item_id and m.qty>0 and m.unit_cost>0 and m.tanggal<=v_today
          and m.source not in('sale-void','purchase-invoice-void') and not public.stock_move_cost_was_reversed(m.id)
       ) known
       where not exists(select 1 from public.purchase_invoices pi where known.source='faktur-langsung' and pi.no_faktur=known.source_ref and pi.voided_at is not null)
       order by known.tanggal desc,known.created_at desc,known.priority,known.id desc limit 1;
      end if;
      fallback:=coalesce(fallback,nullif(greatest(coalesce(it.buy_price,0),0),0));
      cost:=cost+(short+unpriced)*coalesce(fallback,0);
      sumber:='FIFO + biaya terakhir yang diketahui';
     end if;
    end if;
    nilai:=-round(cost,2);satuan_hpp:=round(cost/need,6);
    if cost<=0 then bend:=bend||'"hpp_kosong"'::jsonb; sumber:='tanpa harga'; end if;
    if stok<need then bend:=bend||'"stok_kurang_dari_selisih"'::jsonb; end if;
   elsif sel>0 then
    select * into sur from public.opname_surplus_cost(p_wh,x.item_id,coalesce(it.buy_price,0)) c;
    nilai:=round(sel*sur.unit_cost,2);satuan_hpp:=round(sur.unit_cost,6);sumber:=sur.source;
    if sur.source='tanpa harga' then bend:=bend||'"tanpa_harga"'::jsonb; end if;
   else
    nilai:=0;
   end if;
  end if;
  select coalesce((select bp.sell_price from public.item_branch_prices bp where bp.item_id=it.id and bp.branch_id=v_wh.branch_id and bp.unit=it.unit),it.sell_price) into hj;
  out:=out||jsonb_build_array(jsonb_build_object(
   'item_id',it.id,'kode',it.code,'nama',it.name,'satuan',it.unit,
   'qty_sistem',case when belum then stok else x.qty_sistem end,'qty_fisik',x.qty_fisik,'selisih',sel,
   'stok_saat_simpan',stok,'terjual_sejak_kunci',sold,'masuk_sejak_kunci',masuk,'dikunci_at',x.first_lock,
   'hpp_satuan',satuan_hpp,'nilai_hpp',nilai,'hpp_sumber',sumber,
   'harga_jual',case when belum then null else hj end,'nilai_jual',case when belum then null else round(sel*hj,2) end,
   'belum_dihitung',belum,'bendera',bend));
 end loop;
 return out;
end$$;
revoke all on function public.opname_laporan_hitung(uuid,jsonb) from public,anon,authenticated,service_role;

-- Ringkasan (qty dan nilai dipisah: nilai hanya untuk Owner/Finance di pembaca)
create function public.opname_laporan_ringkasan(p_calc jsonb,p_prev jsonb default null) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object(
  'qty',jsonb_build_object('jumlah_barang',count(*),'jumlah_dihitung',count(*) filter (where not belum_dihitung),'jumlah_belum_dihitung',count(*) filter (where belum_dihitung),
   'jumlah_minus',count(*) filter (where selisih<0),'jumlah_plus',count(*) filter (where selisih>0),'jumlah_sama',count(*) filter (where selisih=0),
   'qty_minus',coalesce(-sum(selisih) filter (where selisih<0),0),'qty_plus',coalesce(sum(selisih) filter (where selisih>0),0),
   'jumlah_bendera',count(*) filter (where jsonb_array_length(bendera)>0),'jumlah_bergerak_sejak_kunci',count(*) filter (where bendera ? 'bergerak_sejak_kunci'),
   'jumlah_berubah',case when p_prev is null then null else count(*) filter (where qty_fisik is distinct from (select (q->>'qty_fisik')::numeric from jsonb_array_elements(p_prev) q where (q->>'item_id')::uuid=x.item_id)) end),
  'nilai',jsonb_build_object('hpp_minus',coalesce(sum(nilai_hpp) filter (where selisih<0),0),'hpp_plus',coalesce(sum(nilai_hpp) filter (where selisih>0),0),'hpp_neto',coalesce(sum(nilai_hpp),0),
   'jual_minus',coalesce(sum(nilai_jual) filter (where selisih<0),0),'jual_plus',coalesce(sum(nilai_jual) filter (where selisih>0),0),'jual_neto',coalesce(sum(nilai_jual),0),
   'jumlah_hpp_kosong',count(*) filter (where bendera ? 'hpp_kosong')))
 from jsonb_to_recordset(p_calc) as x(item_id uuid,belum_dihitung boolean,selisih numeric,qty_fisik numeric,nilai_hpp numeric,nilai_jual numeric,bendera jsonb)$$;
revoke all on function public.opname_laporan_ringkasan(jsonb,jsonb) from public,anon,authenticated,service_role;

-- ───────────────────────── RPC klien ─────────────────────────
create function public.simpan_opname_laporan(p_order_id uuid,p_tanggal date,p_counts jsonb) returns jsonb
language plpgsql security definer set search_path='' set lock_timeout='8s' as $$
declare doc public.opname_orders%rowtype;lap public.opname_laporan%rowtype;rev1 public.opname_laporan_revisi%rowtype;payload jsonb;ids uuid[];pending text;
 lines jsonb;calc jsonb;ring jsonb;lid uuid:=gen_random_uuid();rid uuid:=gen_random_uuid();no text;actor_name text;
begin
 perform admin_online_private.deny_admin_online();
 if p_order_id is null or p_tanggal is null or not isfinite(p_tanggal) or jsonb_typeof(p_counts) is distinct from 'object' then raise exception 'Perintah, tanggal, atau hitungan opname tidak valid';end if;
 if exists(select 1 from jsonb_each(p_counts) e where e.key !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or jsonb_typeof(e.value)<>'number') then raise exception 'Identitas atau jumlah fisik tidak valid';end if;
 if exists(select 1 from jsonb_each_text(p_counts) e where e.value::numeric<0 or e.value::numeric>1e9) then raise exception 'Jumlah fisik tidak valid';end if;
 select * into doc from public.opname_orders where id=p_order_id for update;
 if not found then raise exception 'Perintah opname tidak ditemukan atau tidak dapat diakses' using errcode='42501';end if;
 perform public.opname_posting_access(doc.warehouse_id);
 payload:=jsonb_build_object('tanggal',p_tanggal,'counts',p_counts);
 select * into lap from public.opname_laporan where order_id=doc.id;
 if found then
  select * into rev1 from public.opname_laporan_revisi where laporan_id=lap.id and revisi=1;
  if rev1.payload is distinct from payload then
   raise exception 'OPNAME_LAPORAN_SUDAH_ADA: Laporan % sudah tersimpan untuk perintah ini. Hanya Owner yang boleh mengubahnya lewat Ubah laporan.',lap.no_bukti using errcode='P0001';end if;
  return jsonb_build_object('laporan_id',lap.id,'no_bukti',lap.no_bukti,'revisi',1,'already_saved',true,'jumlah_barang',(rev1.ringkasan->'qty'->>'jumlah_barang')::int,'status',lap.status);
 end if;
 if doc.status::text<>'Terbuka' then raise exception 'Opname tidak terbuka. Periksa hasil atau pembatalan asal.';end if;
 if not exists(select 1 from public.opname_order_items where order_id=doc.id) then
  raise exception 'OPNAME_LAPORAN_BUKAN_SEBAGIAN: Laporan hanya untuk SO sebagian (perintah dengan daftar barang). SO global langsung memposting stok.' using errcode='P0001';end if;
 if exists(select 1 from public.opname_results where order_id=doc.id) then raise exception 'Sudah ada hasil atau posting parsial lama. Rekonsiliasi hasil asal sebelum melanjutkan.';end if;
 select array_agg(distinct item_id order by item_id) into ids from (select key::uuid item_id from jsonb_each(p_counts) union select item_id from public.opname_counts where order_id=doc.id) selected;
 if coalesce(cardinality(ids),0)=0 then raise exception 'Belum ada barang yang dihitung';end if;
 if exists(select 1 from unnest(ids) as selected(item_id) where not exists(select 1 from public.opname_order_items i where i.order_id=doc.id and i.item_id=selected.item_id)) then raise exception 'Hitungan di luar lingkup opname. Periksa perintah asal.';end if;
 perform 1 from public.items where id=any(ids) order by id for share;
 if exists(select 1 from unnest(ids) as selected(item_id) left join public.items i on i.id=selected.item_id where i.id is null or not i.is_active or coalesce(i.item_type,'Persediaan')<>'Persediaan' or i.buy_price<0 or i.sell_price<0 or i.buy_price::text in('NaN','Infinity','-Infinity') or i.sell_price::text in('NaN','Infinity','-Infinity')) then raise exception 'Barang hitungan bukan persediaan aktif atau harganya tidak valid';end if;
 -- Hitungan yang BELUM pernah dikunci tidak punya jam hitung: bila stoknya sudah bergerak sejak perintah dibuat, kebenaran selisih tidak diketahui -> minta dikunci dulu (sama dengan posting).
 select string_agg(i.name,', ' order by i.name) into pending from unnest(ids) as u(item_id) join public.items i on i.id=u.item_id
  where not exists(select 1 from public.opname_counts c where c.order_id=doc.id and c.item_id=u.item_id)
   and not exists(select 1 from public.opname_count_baselines b where b.order_id=doc.id and b.item_id=u.item_id)
   and exists(select 1 from public.stock_moves m where m.warehouse_id=doc.warehouse_id and m.item_id=u.item_id and m.created_at>doc.created_at);
 if pending is not null then raise exception 'Barang berikut belum dikunci dan stoknya sudah bergerak (terjual, masuk, atau dipindah) sejak opname dimulai, jadi sistem tidak tahu hitungan itu dibuat sebelum atau sesudah pergerakan: %. Tekan Kunci pada barang tersebut tepat sesudah dihitung, lalu simpan lagi.',left(pending,600);end if;
 -- Hitungan yang hanya diketik ikut tersimpan sebagai hitungan terkunci (foto sistem dibekukan trigger baseline), seperti posting.
 insert into public.opname_counts(order_id,item_id,qty_sistem,qty_fisik,locked_by)
  select doc.id,e.key::uuid,0,e.value::numeric,auth.uid() from jsonb_each_text(p_counts) e
  where not exists(select 1 from public.opname_counts c where c.order_id=doc.id and c.item_id=e.key::uuid) on conflict(order_id,item_id) do nothing;
 select coalesce(jsonb_agg(jsonb_build_object('item_id',li.item_id,
   'qty_sistem',case when c.item_id is not null then coalesce(b.qty_sistem,c.qty_sistem) else coalesce(s.qty,0) end,
   'qty_fisik',c.qty_fisik,'first_lock',case when c.item_id is not null then coalesce(b.first_locked_at,c.locked_at) end) order by li.item_id),'[]'::jsonb)
  into lines from public.opname_order_items li
  left join public.opname_counts c on c.order_id=doc.id and c.item_id=li.item_id
  left join public.opname_count_baselines b on b.order_id=doc.id and b.item_id=li.item_id
  left join public.stock s on s.warehouse_id=doc.warehouse_id and s.item_id=li.item_id
  where li.order_id=doc.id;
 if exists(select 1 from jsonb_to_recordset(lines) as x(qty_sistem numeric,qty_fisik numeric) where qty_sistem is null or qty_sistem::text in('NaN','Infinity','-Infinity') or qty_fisik::text in('NaN','Infinity','-Infinity') or qty_fisik<0) then raise exception 'Snapshot hitungan tidak valid';end if;
 calc:=public.opname_laporan_hitung(doc.warehouse_id,lines);
 ring:=public.opname_laporan_ringkasan(calc,null);
 select coalesce(nullif(pr.full_name,''),auth.uid()::text) into actor_name from public.profiles pr where pr.id=auth.uid();
 no:=public.opname_laporan_nomor();
 perform set_config('kamo.opname_laporan_write',lid::text,true);
 insert into public.opname_laporan(id,order_id,warehouse_id,no_bukti,tanggal,dibuat_oleh,dibuat_oleh_nama) values(lid,doc.id,doc.warehouse_id,no,p_tanggal,auth.uid(),actor_name);
 insert into public.opname_laporan_revisi(id,laporan_id,revisi,tanggal,jenis,alasan,payload,ringkasan,ringkasan_nilai,disimpan_oleh,disimpan_oleh_nama)
  values(rid,lid,1,p_tanggal,'simpan',null,payload,ring->'qty',ring->'nilai',auth.uid(),actor_name);
 insert into public.opname_laporan_items(revisi_id,item_id,kode,nama,satuan,qty_sistem,qty_fisik,selisih,stok_saat_simpan,terjual_sejak_kunci,masuk_sejak_kunci,dikunci_at,hpp_satuan,nilai_hpp,hpp_sumber,harga_jual,nilai_jual,belum_dihitung,bendera)
  select rid,x.item_id,x.kode,x.nama,x.satuan,x.qty_sistem,x.qty_fisik,x.selisih,x.stok_saat_simpan,x.terjual_sejak_kunci,x.masuk_sejak_kunci,x.dikunci_at,x.hpp_satuan,x.nilai_hpp,x.hpp_sumber,x.harga_jual,x.nilai_jual,x.belum_dihitung,x.bendera
  from jsonb_to_recordset(calc) as x(item_id uuid,kode text,nama text,satuan text,qty_sistem numeric,qty_fisik numeric,selisih numeric,stok_saat_simpan numeric,terjual_sejak_kunci numeric,masuk_sejak_kunci numeric,dikunci_at timestamptz,hpp_satuan numeric,nilai_hpp numeric,hpp_sumber text,harga_jual numeric,nilai_jual numeric,belum_dihitung boolean,bendera jsonb);
 update public.opname_laporan set revisi_terakhir=1 where id=lid;
 update public.opname_orders set status='Selesai' where id=doc.id;
 perform set_config('kamo.opname_laporan_write','',true);
 return jsonb_build_object('laporan_id',lid,'no_bukti',no,'revisi',1,'already_saved',false,'jumlah_barang',(ring->'qty'->>'jumlah_barang')::int,'jumlah_dihitung',(ring->'qty'->>'jumlah_dihitung')::int,'tanggal',p_tanggal,'status','aktif');
end$$;
revoke all on function public.simpan_opname_laporan(uuid,date,jsonb) from public,anon,service_role;
grant execute on function public.simpan_opname_laporan(uuid,date,jsonb) to authenticated;

create function public.ubah_opname_laporan(p_laporan_id uuid,p_counts jsonb,p_alasan text) returns jsonb
language plpgsql security definer set search_path='' set lock_timeout='8s' as $$
declare lap public.opname_laporan%rowtype;doc public.opname_orders%rowtype;actor public.profiles%rowtype;branch uuid;alasan text:=btrim(coalesce(p_alasan,''));
 prev jsonb;lines jsonb;calc jsonb;ring jsonb;rid uuid:=gen_random_uuid();n integer;changed boolean;
begin
 perform admin_online_private.deny_admin_online();
 if p_laporan_id is null or jsonb_typeof(p_counts) is distinct from 'object' then raise exception 'Laporan atau hitungan tidak valid';end if;
 select * into actor from public.profiles pr where pr.id=auth.uid() and pr.is_active;
 if auth.uid() is null or coalesce(auth.role(),'')<>'authenticated' or not found or actor.role::text<>'OWNER' then
  raise exception 'OPNAME_LAPORAN_HANYA_OWNER: Hanya Owner yang boleh mengubah laporan SO sebagian.' using errcode='42501';end if;
 if length(alasan) not between 3 and 500 then raise exception 'OPNAME_LAPORAN_ALASAN: Isi alasan perubahan laporan antara 3 dan 500 karakter.' using errcode='P0001';end if;
 if exists(select 1 from jsonb_each(p_counts) e where e.key !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or jsonb_typeof(e.value)<>'number') then raise exception 'Identitas atau jumlah fisik tidak valid';end if;
 if exists(select 1 from jsonb_each_text(p_counts) e where e.value::numeric<0 or e.value::numeric>1e9) then raise exception 'Jumlah fisik tidak valid';end if;
 if not exists(select 1 from jsonb_each(p_counts)) then raise exception 'Tidak ada barang yang diubah';end if;
 select * into lap from public.opname_laporan where id=p_laporan_id;
 if not found then raise exception 'Laporan tidak ditemukan atau tidak dapat diakses' using errcode='42501';end if;
 select * into doc from public.opname_orders where id=lap.order_id for update;
 select * into lap from public.opname_laporan where id=p_laporan_id for update;
 select w.branch_id into branch from public.warehouses w where w.id=lap.warehouse_id;
 if branch is null or not public.user_can_access_branch(branch) then raise exception 'Laporan tidak ditemukan atau tidak dapat diakses' using errcode='42501';end if;
 if lap.status<>'aktif' then raise exception 'OPNAME_LAPORAN_BATAL: Laporan % sudah dibatalkan dan tidak bisa diubah lagi.',lap.no_bukti using errcode='P0001';end if;
 select coalesce(jsonb_agg(jsonb_build_object('item_id',i.item_id,'qty_sistem',i.qty_sistem,'qty_fisik',i.qty_fisik,'first_lock',i.dikunci_at) order by i.item_id),'[]'::jsonb)
  into prev from public.opname_laporan_items i join public.opname_laporan_revisi r on r.id=i.revisi_id where r.laporan_id=lap.id and r.revisi=lap.revisi_terakhir;
 if exists(select 1 from jsonb_each(p_counts) e where not exists(select 1 from jsonb_array_elements(prev) q where (q->>'item_id')=e.key and (q->>'qty_fisik') is not null)) then
  raise exception 'Barang yang diubah harus sudah dihitung pada laporan ini. Barang belum dihitung dihitung lewat SO baru.' using errcode='P0001';end if;
 select exists(select 1 from jsonb_each_text(p_counts) e join jsonb_array_elements(prev) q on (q->>'item_id')=e.key where (q->>'qty_fisik')::numeric<>e.value::numeric) into changed;
 if not changed then
  return jsonb_build_object('laporan_id',lap.id,'no_bukti',lap.no_bukti,'revisi',lap.revisi_terakhir,'tidak_berubah',true,'status',lap.status);
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('item_id',(q->>'item_id')::uuid,'qty_sistem',(q->>'qty_sistem')::numeric,
   'qty_fisik',coalesce((select e.value::numeric from jsonb_each_text(p_counts) e where e.key=(q->>'item_id')),(q->>'qty_fisik')::numeric),'first_lock',q->>'first_lock') order by (q->>'item_id')),'[]'::jsonb)
  into lines from jsonb_array_elements(prev) q;
 calc:=public.opname_laporan_hitung(lap.warehouse_id,lines);
 ring:=public.opname_laporan_ringkasan(calc,prev);
 n:=lap.revisi_terakhir+1;
 perform set_config('kamo.opname_laporan_write',lap.id::text,true);
 insert into public.opname_laporan_revisi(id,laporan_id,revisi,tanggal,jenis,alasan,payload,ringkasan,ringkasan_nilai,disimpan_oleh,disimpan_oleh_nama)
  values(rid,lap.id,n,lap.tanggal,'edit',alasan,jsonb_build_object('counts',p_counts,'alasan',alasan),ring->'qty',ring->'nilai',auth.uid(),coalesce(nullif(actor.full_name,''),auth.uid()::text));
 insert into public.opname_laporan_items(revisi_id,item_id,kode,nama,satuan,qty_sistem,qty_fisik,selisih,stok_saat_simpan,terjual_sejak_kunci,masuk_sejak_kunci,dikunci_at,hpp_satuan,nilai_hpp,hpp_sumber,harga_jual,nilai_jual,belum_dihitung,bendera)
  select rid,x.item_id,x.kode,x.nama,x.satuan,x.qty_sistem,x.qty_fisik,x.selisih,x.stok_saat_simpan,x.terjual_sejak_kunci,x.masuk_sejak_kunci,x.dikunci_at,x.hpp_satuan,x.nilai_hpp,x.hpp_sumber,x.harga_jual,x.nilai_jual,x.belum_dihitung,x.bendera
  from jsonb_to_recordset(calc) as x(item_id uuid,kode text,nama text,satuan text,qty_sistem numeric,qty_fisik numeric,selisih numeric,stok_saat_simpan numeric,terjual_sejak_kunci numeric,masuk_sejak_kunci numeric,dikunci_at timestamptz,hpp_satuan numeric,nilai_hpp numeric,hpp_sumber text,harga_jual numeric,nilai_jual numeric,belum_dihitung boolean,bendera jsonb);
 update public.opname_laporan set revisi_terakhir=n where id=lap.id;
 perform set_config('kamo.opname_laporan_write','',true);
 return jsonb_build_object('laporan_id',lap.id,'no_bukti',lap.no_bukti,'revisi',n,'tidak_berubah',false,'jumlah_berubah',(ring->'qty'->>'jumlah_berubah')::int,'status',lap.status);
end$$;
revoke all on function public.ubah_opname_laporan(uuid,jsonb,text) from public,anon,service_role;
grant execute on function public.ubah_opname_laporan(uuid,jsonb,text) to authenticated;

create function public.batalkan_opname_laporan(p_laporan_id uuid,p_alasan text) returns jsonb
language plpgsql security definer set search_path='' set lock_timeout='8s' as $$
declare lap public.opname_laporan%rowtype;doc public.opname_orders%rowtype;actor public.profiles%rowtype;branch uuid;alasan text:=btrim(coalesce(p_alasan,''));
begin
 perform admin_online_private.deny_admin_online();
 if p_laporan_id is null then raise exception 'Laporan tidak valid';end if;
 select * into actor from public.profiles pr where pr.id=auth.uid() and pr.is_active;
 if auth.uid() is null or coalesce(auth.role(),'')<>'authenticated' or not found or actor.role::text<>'OWNER' then
  raise exception 'OPNAME_LAPORAN_HANYA_OWNER: Hanya Owner yang boleh membatalkan laporan SO sebagian.' using errcode='42501';end if;
 if length(alasan) not between 3 and 500 then raise exception 'OPNAME_LAPORAN_ALASAN: Isi alasan pembatalan laporan antara 3 dan 500 karakter.' using errcode='P0001';end if;
 select * into lap from public.opname_laporan where id=p_laporan_id;
 if not found then raise exception 'Laporan tidak ditemukan atau tidak dapat diakses' using errcode='42501';end if;
 select * into doc from public.opname_orders where id=lap.order_id for update;
 select * into lap from public.opname_laporan where id=p_laporan_id for update;
 select w.branch_id into branch from public.warehouses w where w.id=lap.warehouse_id;
 if branch is null or not public.user_can_access_branch(branch) then raise exception 'Laporan tidak ditemukan atau tidak dapat diakses' using errcode='42501';end if;
 if lap.status='batal' then
  return jsonb_build_object('laporan_id',lap.id,'no_bukti',lap.no_bukti,'status','batal','sudah_batal',true,'batal_alasan',lap.batal_alasan);
 end if;
 perform set_config('kamo.opname_laporan_write',lap.id::text,true);
 update public.opname_laporan set status='batal',batal_at=clock_timestamp(),batal_oleh=auth.uid(),batal_oleh_nama=coalesce(nullif(actor.full_name,''),auth.uid()::text),batal_alasan=alasan where id=lap.id;
 perform set_config('kamo.opname_laporan_write','',true);
 return jsonb_build_object('laporan_id',lap.id,'no_bukti',lap.no_bukti,'status','batal','sudah_batal',false,'batal_alasan',alasan);
end$$;
revoke all on function public.batalkan_opname_laporan(uuid,text) from public,anon,service_role;
grant execute on function public.batalkan_opname_laporan(uuid,text) to authenticated;

create function public.baca_opname_laporan(p_laporan_id uuid default null,p_order_id uuid default null,p_revisi integer default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare lap public.opname_laporan%rowtype;ord public.opname_orders%rowtype;wh public.warehouses%rowtype;akses text;nilai boolean;rev public.opname_laporan_revisi%rowtype;want integer;br text;
begin
 perform admin_online_private.deny_admin_online();
 if p_laporan_id is null and p_order_id is null then raise exception 'Laporan atau perintah wajib diisi';end if;
 if p_laporan_id is not null then select * into lap from public.opname_laporan where id=p_laporan_id;
 else select * into lap from public.opname_laporan where order_id=p_order_id; end if;
 if not found then raise exception 'Laporan tidak ditemukan atau tidak dapat diakses' using errcode='42501';end if;
 akses:=public.opname_laporan_akses(lap.warehouse_id,true);
 nilai:=akses in('OWNER','FINANCE_NILAI');
 select * into ord from public.opname_orders where id=lap.order_id;
 select * into wh from public.warehouses where id=lap.warehouse_id;
 select b.name into br from public.branches b where b.id=wh.branch_id;
 want:=coalesce(p_revisi,lap.revisi_terakhir);
 select * into rev from public.opname_laporan_revisi r where r.laporan_id=lap.id and r.revisi=want;
 if not found then raise exception 'Revisi laporan tidak ditemukan' using errcode='42501';end if;
 return jsonb_build_object(
  'nilai_terlihat',nilai,
  'laporan',jsonb_build_object('id',lap.id,'order_id',lap.order_id,'no_opname',ord.no_opname,'no_bukti',lap.no_bukti,'tanggal',lap.tanggal,'status',lap.status,'revisi_terakhir',lap.revisi_terakhir,
   'warehouse_id',lap.warehouse_id,'gudang',wh.name,'cabang',br,'dibuat_oleh_nama',lap.dibuat_oleh_nama,'dibuat_at',lap.dibuat_at,'batal_at',lap.batal_at,'batal_oleh_nama',lap.batal_oleh_nama,'batal_alasan',lap.batal_alasan),
  'revisi_daftar',(select coalesce(jsonb_agg(jsonb_build_object('nomor',r.revisi,'jenis',r.jenis,'tanggal',r.tanggal,'alasan',r.alasan,'disimpan_oleh_nama',r.disimpan_oleh_nama,'disimpan_at',r.disimpan_at,'ringkasan',r.ringkasan)
     ||case when nilai then jsonb_build_object('ringkasan_nilai',r.ringkasan_nilai) else '{}'::jsonb end order by r.revisi),'[]'::jsonb) from public.opname_laporan_revisi r where r.laporan_id=lap.id),
  'revisi',jsonb_build_object('nomor',rev.revisi,'jenis',rev.jenis,'tanggal',rev.tanggal,'alasan',rev.alasan,'disimpan_oleh_nama',rev.disimpan_oleh_nama,'disimpan_at',rev.disimpan_at,'ringkasan',rev.ringkasan)
     ||case when nilai then jsonb_build_object('ringkasan_nilai',rev.ringkasan_nilai) else '{}'::jsonb end,
  'baris',(select coalesce(jsonb_agg(jsonb_build_object('item_id',i.item_id,'kode',i.kode,'nama',i.nama,'satuan',i.satuan,'qty_sistem',i.qty_sistem,'qty_fisik',i.qty_fisik,'selisih',i.selisih,
     'stok_saat_simpan',i.stok_saat_simpan,'terjual_sejak_kunci',i.terjual_sejak_kunci,'masuk_sejak_kunci',i.masuk_sejak_kunci,'dikunci_at',i.dikunci_at,'belum_dihitung',i.belum_dihitung,'bendera',i.bendera)
     ||case when nilai then jsonb_build_object('hpp_satuan',i.hpp_satuan,'nilai_hpp',i.nilai_hpp,'hpp_sumber',i.hpp_sumber,'harga_jual',i.harga_jual,'nilai_jual',i.nilai_jual) else '{}'::jsonb end order by i.kode,i.item_id),'[]'::jsonb)
     from public.opname_laporan_items i where i.revisi_id=rev.id));
end$$;
revoke all on function public.baca_opname_laporan(uuid,uuid,integer) from public,anon,service_role;
grant execute on function public.baca_opname_laporan(uuid,uuid,integer) to authenticated;

create function public.daftar_opname_laporan(p_warehouse uuid default null,p_limit integer default 100,p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare r record;allowed jsonb:='{}'::jsonb;v text;lim integer:=least(greatest(coalesce(p_limit,100),1),500);off integer:=greatest(coalesce(p_offset,0),0);total integer;rows jsonb;
begin
 perform admin_online_private.deny_admin_online();
 for r in select distinct l.warehouse_id from public.opname_laporan l where p_warehouse is null or l.warehouse_id=p_warehouse loop
  v:=public.opname_laporan_akses(r.warehouse_id,false);
  if v is not null then allowed:=allowed||jsonb_build_object(r.warehouse_id::text,v); end if;
 end loop;
 select count(*) into total from public.opname_laporan l where allowed ? l.warehouse_id::text and (p_warehouse is null or l.warehouse_id=p_warehouse);
 select coalesce(jsonb_agg(x.j order by x.dibuat desc,x.no desc),'[]'::jsonb) into rows from (
  select l.dibuat_at dibuat,l.no_bukti no,
   jsonb_build_object('laporan_id',l.id,'order_id',l.order_id,'no_opname',o.no_opname,'no_bukti',l.no_bukti,'tanggal',l.tanggal,'status',l.status,'revisi_terakhir',l.revisi_terakhir,
    'warehouse_id',l.warehouse_id,'gudang',w.name,'cabang',b.name,'disimpan_at',rv.disimpan_at,'ringkasan',rv.ringkasan)
   ||case when allowed->>(l.warehouse_id::text) in('OWNER','FINANCE_NILAI') then jsonb_build_object('ringkasan_nilai',rv.ringkasan_nilai) else '{}'::jsonb end j
  from public.opname_laporan l join public.opname_orders o on o.id=l.order_id join public.warehouses w on w.id=l.warehouse_id left join public.branches b on b.id=w.branch_id
  join public.opname_laporan_revisi rv on rv.laporan_id=l.id and rv.revisi=l.revisi_terakhir
  where allowed ? l.warehouse_id::text and (p_warehouse is null or l.warehouse_id=p_warehouse)
  order by l.dibuat_at desc,l.no_bukti desc limit lim offset off) x;
 return jsonb_build_object('total',total,'baris',rows);
end$$;
revoke all on function public.daftar_opname_laporan(uuid,integer,integer) from public,anon,service_role;
grant execute on function public.daftar_opname_laporan(uuid,integer,integer) to authenticated;

do $check$
begin
 if (select count(*) from pg_class c where c.oid in('public.opname_laporan'::regclass,'public.opname_laporan_revisi'::regclass,'public.opname_laporan_items'::regclass) and c.relrowsecurity)<>3 then
  raise exception 'LAPORAN_SO: RLS harus aktif pada tiga tabel';end if;
 if exists(select 1 from pg_policy p where p.polrelid in('public.opname_laporan'::regclass,'public.opname_laporan_revisi'::regclass,'public.opname_laporan_items'::regclass) and p.polpermissive) then
  raise exception 'LAPORAN_SO: tidak boleh ada kebijakan RLS permisif';end if;
 if exists(select 1 from pg_class c,aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a where c.oid in('public.opname_laporan'::regclass,'public.opname_laporan_revisi'::regclass,'public.opname_laporan_items'::regclass)
   and (a.grantee=0 or a.grantee in(select oid from pg_roles where rolname in('anon','authenticated','service_role')))) then
  raise exception 'LAPORAN_SO: tabel laporan tidak boleh dapat diakses klien';end if;
 if (select count(*) from pg_proc p where p.oid in('public.simpan_opname_laporan(uuid,date,jsonb)'::regprocedure,'public.ubah_opname_laporan(uuid,jsonb,text)'::regprocedure,'public.batalkan_opname_laporan(uuid,text)'::regprocedure,
   'public.baca_opname_laporan(uuid,uuid,integer)'::regprocedure,'public.daftar_opname_laporan(uuid,integer,integer)'::regprocedure)
   and p.prosecdef and array_to_string(p.proconfig,',') like '%search_path=""%' and has_function_privilege('authenticated',p.oid,'EXECUTE') and not has_function_privilege('anon',p.oid,'EXECUTE')
   and not has_function_privilege('service_role',p.oid,'EXECUTE') and position('admin_online_private.deny_admin_online' in p.prosrc)>0)<>5 then
  raise exception 'LAPORAN_SO: lima fungsi klien harus DEFINER, search_path kosong, EXECUTE hanya authenticated, deny_admin_online';end if;
 if (select count(*) from pg_proc p where p.oid in('public.opname_laporan_hitung(uuid,jsonb)'::regprocedure,'public.opname_laporan_nomor()'::regprocedure,'public.opname_laporan_akses(uuid,boolean)'::regprocedure,
   'public.opname_laporan_ringkasan(jsonb,jsonb)'::regprocedure) and not has_function_privilege('authenticated',p.oid,'EXECUTE') and not has_function_privilege('anon',p.oid,'EXECUTE') and not has_function_privilege('service_role',p.oid,'EXECUTE'))<>4 then
  raise exception 'LAPORAN_SO: fungsi privat tidak boleh dapat dipanggil klien';end if;
 if position('stock_in_fifo' in pg_get_functiondef('public.simpan_opname_laporan(uuid,date,jsonb)'::regprocedure))<>0 or position('stock_out_fifo' in pg_get_functiondef('public.simpan_opname_laporan(uuid,date,jsonb)'::regprocedure))<>0
  or position('opname_posting_number' in pg_get_functiondef('public.simpan_opname_laporan(uuid,date,jsonb)'::regprocedure))<>0 or position('opname_results' in replace(pg_get_functiondef('public.simpan_opname_laporan(uuid,date,jsonb)'::regprocedure),'from public.opname_results where order_id','')) <>0
  or position('journal' in pg_get_functiondef('public.simpan_opname_laporan(uuid,date,jsonb)'::regprocedure))<>0 then
  raise exception 'LAPORAN_SO: simpan_opname_laporan tidak boleh memanggil jalur stok/jurnal/hasil/nomor OPR';end if;
 if position('opname_laporan' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))<>0 then
  raise exception 'LAPORAN_SO: post_opname_atomic tidak boleh disentuh migrasi ini';end if;
end $check$;
