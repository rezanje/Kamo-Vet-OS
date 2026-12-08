-- PENYESUAIAN-MODAL-WAJIB (Andri 8 Des 2026: "GO modal penyesuaian").
-- Apply as ONE transaction (seluruh file satu transaksi; file ini sengaja tanpa begin/commit sendiri).
--
-- MASALAH (dibuktikan dari production, baca-saja): Penyesuaian Persediaan yang MENAMBAH stok (alasan temuan/lainnya) memakai harga beli master
--  barang. Bila master 0 (PS.2026.12.00001 Catto, 00003 Tranexamat, 00004 RC hypoallergenic) lapisan FIFO lahir bermodal Rp0, tanpa jurnal; pembayaran/BMHP
--  berikutnya ditolak 'HPP historis bahan tidak tersedia' (COST_MISSING / P03). Layar tidak punya kolom modal.
--
-- PERBAIKAN PERMANEN (hanya posting BARU; baris, lapisan, jurnal lama TIDAK disentuh):
--  1. public.inventory_adjustment_cost_core(gudang, barang[]) (internal, tanpa grant) = SATU aturan modal yang diketahui:
--       (a) lapisan berharga (>0) TERBARU di gudang itu; (b) rata-rata lapisan berharga di semua gudang (bobot qty masuk);
--       (c) harga faktur pembelian terakhir yang tidak dibatalkan (harga/faktor); (d) harga beli master > 0; (e) tidak ada -> NULL.
--     Lapisan yang biayanya sudah dibalik (stock_layer_cost_was_reversed), faktur batal, dan tanggal masa depan diabaikan.
--     public.inventory_adjustment_cost_hints(gudang, barang[] atau null) = pembungkus untuk layar: hanya OWNER/ADMIN/ADMIN_UMUM/FINANCE aktif dengan akses cabang.
--  2. post_inventory_adjustment_atomic (tanda tangan SAMA): tiap baris boleh membawa unit_cost (modal per satuan dasar barang). Baris yang MENAMBAH stok memakai
--     angka itu, atau modal yang diketahui (aturan 1). Modal kosong/<=0/<0,01 ditolak dengan pesan Indonesia yang jelas (SQLSTATE P0001) dan SELURUH dokumen batal.
--     Modal yang sama dipakai untuk lapisan FIFO, nilai baris, nilai_masuk header, dan jurnal (Dr 170001 / Cr akun lain-lain 810004, tanggal, cabang, akun TIDAK berubah).
--     Kunci permintaan (request_key) dan payload idempotensi tetap: unit_cost hanya masuk payload bila dikirim (payload lama sama persis). Baris kurang tidak berubah.
--  3. stock_correction_plan: koreksi dokumen 'adjustment' yang menaikkan stok memakai modal baris asal (>0) atau modal yang diketahui; tanpa modal barisnya
--     ditahan (KR001), bukan lapisan Rp0 (dulu memakai harga beli master).
--  TIDAK DIUBAH (sengaja): HPP historis, COST_MISSING, P03, stock_in_fifo, opname/SO, ACL post_inventory_adjustment_atomic, peran yang boleh memposting.
--
-- ROLLBACK: docs/rollback/2026-12-08-penyesuaian-modal-wajib-ROLLBACK.sql memasang ulang definisi PERSIS sebelumnya (diambil dari production) dan menghapus 2 fungsi baru.

set local lock_timeout = '10s';

do $pre$ begin
 if to_regprocedure('public.post_inventory_adjustment_atomic(text,uuid,date,text,text,jsonb)') is null
  or to_regprocedure('public.stock_correction_plan(text,uuid,jsonb)') is null
  or to_regprocedure('public.stock_in_fifo(uuid,uuid,numeric,numeric,text,text,date,date)') is null
  or to_regprocedure('public.stock_layer_cost_was_reversed(uuid)') is null
  or to_regprocedure('public.user_can_access_branch(uuid)') is null
  or to_regprocedure('admin_online_private.deny_admin_online()') is null
  or to_regclass('public.purchase_invoice_items') is null or to_regclass('public.purchase_invoices') is null
  or public.stock_opname_account('inventory') is distinct from '170001'
  or public.stock_opname_account('gain') is distinct from '810004'
 then raise exception 'PS_MODAL_SOURCE_CHANGED: kontrak penyesuaian persediaan tidak lengkap'; end if;
 if to_regprocedure('public.inventory_adjustment_cost_core(uuid,uuid[])') is not null
  or to_regprocedure('public.inventory_adjustment_cost_hints(uuid,uuid[])') is not null
  or position('PS-MODAL' in pg_get_functiondef('public.post_inventory_adjustment_atomic(text,uuid,date,text,text,jsonb)'::regprocedure))>0
  or position('PS-MODAL' in pg_get_functiondef('public.stock_correction_plan(text,uuid,jsonb)'::regprocedure))>0
 then raise exception 'PS_MODAL_SOURCE_CHANGED: migrasi sudah terpasang atau definisi berbeda dari yang ditinjau'; end if;
end $pre$;

-- 1a. Aturan modal yang diketahui (internal; hanya dipanggil fungsi DEFINER lain).
create or replace function public.inventory_adjustment_cost_core(p_warehouse_id uuid,p_item_ids uuid[])
returns table(item_id uuid,unit_cost numeric,sumber text)
language plpgsql security definer set search_path=''
as $fn$
declare v_today date:=(now() at time zone 'Asia/Jakarta')::date;
begin
 perform admin_online_private.deny_admin_online();
 return query
 select c.item_id,
  round(coalesce(a.cost,b.cost,p.cost,m.cost),4),
  case when a.cost is not null then 'lapisan stok terakhir gudang'
       when b.cost is not null then 'rata-rata lapisan semua gudang'
       when p.cost is not null then 'faktur pembelian terakhir'
       when m.cost is not null then 'harga beli master' end::text
 from (select s.item_id from public.stock s where s.warehouse_id=p_warehouse_id and (p_item_ids is null or s.item_id=any(p_item_ids))) c
 left join lateral (select l.unit_cost cost from public.stock_layers l
   where l.warehouse_id=p_warehouse_id and l.item_id=c.item_id and l.unit_cost>0 and l.tanggal<=v_today and not public.stock_layer_cost_was_reversed(l.id)
   order by l.tanggal desc,l.created_at desc,l.id desc limit 1) a on true
 left join lateral (select sum(l.qty_in*l.unit_cost)/sum(l.qty_in) cost from public.stock_layers l
   where a.cost is null and l.item_id=c.item_id and l.unit_cost>0 and l.qty_in>0 and l.tanggal<=v_today and not public.stock_layer_cost_was_reversed(l.id)) b on true
 left join lateral (select ii.harga/ii.faktor cost from public.purchase_invoice_items ii join public.purchase_invoices pi on pi.id=ii.invoice_id
   where a.cost is null and b.cost is null and ii.item_id=c.item_id and ii.harga>0 and ii.faktor>0 and pi.voided_at is null and pi.tanggal<=v_today
   order by pi.tanggal desc,pi.created_at desc,ii.id desc limit 1) p on true
 left join lateral (select i.buy_price cost from public.items i
   where a.cost is null and b.cost is null and p.cost is null and i.id=c.item_id and i.buy_price>0) m on true;
end $fn$;
revoke all on function public.inventory_adjustment_cost_core(uuid,uuid[]) from public,anon,authenticated,service_role;

-- 1b. Pembungkus untuk layar Penyesuaian (kolom "Modal per unit" terisi otomatis).
create or replace function public.inventory_adjustment_cost_hints(p_warehouse_id uuid,p_item_ids uuid[] default null)
returns table(item_id uuid,unit_cost numeric,sumber text)
language plpgsql security definer set search_path=''
as $fn$
declare v_role text;v_branch uuid;
begin
 perform admin_online_private.deny_admin_online();
 if auth.uid() is null or p_warehouse_id is null then raise exception 'Akses modal barang ditolak' using errcode='42501';end if;
 select p.role into v_role from public.profiles p where p.id=auth.uid() and p.is_active;
 if v_role is null or v_role not in('OWNER','ADMIN','ADMIN_UMUM','FINANCE') then
  raise exception 'Hanya owner/admin/finance aktif yang bisa melihat modal barang' using errcode='42501';end if;
 select w.branch_id into v_branch from public.warehouses w where w.id=p_warehouse_id and w.is_active;
 if v_branch is null or not public.user_can_access_branch(v_branch) then raise exception 'Gudang penyesuaian tidak dapat diakses' using errcode='42501';end if;
 return query select k.item_id,k.unit_cost,k.sumber from public.inventory_adjustment_cost_core(p_warehouse_id,p_item_ids) k;
end $fn$;
revoke all on function public.inventory_adjustment_cost_hints(uuid,uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.inventory_adjustment_cost_hints(uuid,uuid[]) to authenticated;

-- 2-3. Tambalan jangkar eksak pada definisi yang sedang berjalan (tiap jangkar harus muncul tepat 1 kali; gagal tertutup).
do $patch$
declare p record; definition text; signature regprocedure; pending jsonb := '{}'::jsonb; k text; found_count integer;
begin
 for p in select * from (values
  ('public.post_inventory_adjustment_atomic(text,uuid,date,text,text,jsonb)',
   $a$acc_gain text:=public.stock_opname_account('gain');
begin$a$,
   $a$acc_gain text:=public.stock_opname_account('gain');
 v_cost numeric;v_src text;v_modal jsonb:='[]';
begin$a$),
  ('public.post_inventory_adjustment_atomic(text,uuid,date,text,text,jsonb)',
   $a$raise exception 'Identitas barang atau jumlah baru tidak valid' using errcode='22023';end if;$a$,
   $a$raise exception 'Identitas barang atau jumlah baru tidak valid' using errcode='22023';end if;
 -- PS-MODAL: modal per satuan dasar barang (opsional; angka atau null). Nilainya diperiksa per baris yang MENAMBAH stok.
 if exists(select 1 from jsonb_array_elements(p_rows) e where e ? 'unit_cost' and jsonb_typeof(e->'unit_cost') not in('number','null')) then
  raise exception 'Modal per unit tidak valid: isi angka lebih dari 0 (Rupiah per satuan barang).' using errcode='22023';end if;$a$),
  ('public.post_inventory_adjustment_atomic(text,uuid,date,text,text,jsonb)',
   $a$select jsonb_agg(jsonb_build_object('item_id',(e->>'item_id')::uuid,'qty_baru',(e->>'qty_baru')::numeric) order by (e->>'item_id')::uuid)$a$,
   $a$select jsonb_agg(jsonb_build_object('item_id',(e->>'item_id')::uuid,'qty_baru',(e->>'qty_baru')::numeric)
   ||case when jsonb_typeof(e->'unit_cost')='number' then jsonb_build_object('unit_cost',(e->>'unit_cost')::numeric) else '{}'::jsonb end order by (e->>'item_id')::uuid)$a$),
  ('public.post_inventory_adjustment_atomic(text,uuid,date,text,text,jsonb)',
   $a$'selisih',x.qty_baru-s.qty,'buy_price',i.buy_price) order by i.id)$a$,
   $a$'selisih',x.qty_baru-s.qty,'buy_price',i.buy_price,'unit_cost',x.unit_cost,'satuan',i.unit) order by i.id)$a$),
  ('public.post_inventory_adjustment_atomic(text,uuid,date,text,text,jsonb)',
   $a$as x(item_id uuid,qty_baru numeric)$a$,
   $a$as x(item_id uuid,qty_baru numeric,unit_cost numeric)$a$),
  ('public.post_inventory_adjustment_atomic(text,uuid,date,text,text,jsonb)',
   $a$for r in select * from jsonb_to_recordset(rows) as x(item_id uuid,qty_sistem numeric,selisih numeric,buy_price numeric) order by item_id loop$a$,
   $a$for r in select * from jsonb_to_recordset(rows) as x(item_id uuid,qty_sistem numeric,selisih numeric,buy_price numeric,unit_cost numeric,nama text,satuan text) order by item_id loop$a$),
  ('public.post_inventory_adjustment_atomic(text,uuid,date,text,text,jsonb)',
   $a$perform public.stock_in_fifo(wh.id,r.item_id,r.selisih,r.buy_price,'penyesuaian',v_no,p_tanggal,null);$a$,
   $a$-- PS-MODAL: modal per unit = angka yang diisi, atau modal terakhir yang diketahui (aturan yang sama dengan layar). Tidak ada lapisan Rp0 dan tidak ada nilai diam-diam 0.
   if r.unit_cost is not null then
    if r.unit_cost<=0 then
     raise exception 'Modal per unit untuk "%" harus lebih dari Rp 0 (isi harga beli per %). Tidak ada yang disimpan.',r.nama,coalesce(r.satuan,'satuan');end if;
    v_cost:=round(r.unit_cost,4);v_src:='diisi pengguna';
   else
    select k.unit_cost,k.sumber into v_cost,v_src from public.inventory_adjustment_cost_core(wh.id,array[r.item_id]) k;
    if v_cost is null then
     raise exception 'Modal barang "%" belum ada (belum ada lapisan stok, pembelian, atau harga beli yang berharga). Isi kolom "Modal per unit" (harga beli per %) lalu simpan lagi. Tidak ada yang disimpan.',r.nama,coalesce(r.satuan,'satuan');end if;
   end if;
   if v_cost<0.01 or v_cost>1e9 then
    raise exception 'Modal per unit untuk "%" harus antara Rp 0,01 dan Rp 1.000.000.000 per %. Tidak ada yang disimpan.',r.nama,coalesce(r.satuan,'satuan');end if;
   if round(r.selisih*v_cost,2)>=1e13 then raise exception 'Nilai penyesuaian untuk "%" terlalu besar. Periksa jumlah dan modal per unit.',r.nama;end if;
   perform public.stock_in_fifo(wh.id,r.item_id,r.selisih,v_cost,'penyesuaian',v_no,p_tanggal,null);
   v_modal:=v_modal||jsonb_build_array(jsonb_build_object('item_id',r.item_id,'unit_cost',v_cost,'sumber',v_src));$a$),
  ('public.post_inventory_adjustment_atomic(text,uuid,date,text,text,jsonb)',
   $a$v_nilai:=round(r.selisih*r.buy_price,2);$a$,
   $a$v_nilai:=round(r.selisih*v_cost,2);$a$),
  ('public.post_inventory_adjustment_atomic(text,uuid,date,text,text,jsonb)',
   $a$'gain_account',acc_gain,'already_posted',false);$a$,
   $a$'gain_account',acc_gain,'modal_baris',v_modal,'already_posted',false);$a$),
  ('public.stock_correction_plan(text,uuid,jsonb)',
   $a$if new_diff>0 and p_kind='opname' then select c.unit_cost into buy from public.opname_surplus_cost(wh,r.item_id,buy) c;end if;$a$,
   $a$if new_diff>0 and p_kind='opname' then select c.unit_cost into buy from public.opname_surplus_cost(wh,r.item_id,buy) c;end if;
   -- PS-MODAL: koreksi penyesuaian yang MENAMBAH stok memakai modal baris asal (>0) atau modal terakhir yang diketahui; tanpa modal baris ditahan, bukan lapisan Rp0.
   if new_diff>0 and p_kind='adjustment' then
    buy:=case when old_diff>0 and m.unit_cost>0 then m.unit_cost else (select k.unit_cost from public.inventory_adjustment_cost_core(wh,array[r.item_id]) k) end;
    if buy is null or buy<0.01 then raise exception using errcode='KR001',message=format('Modal untuk %s belum ada. Minta Finance/Admin mengisi modalnya dulu; koreksi tidak membuat stok bermodal Rp0.',r.name);end if;
   end if;$a$)
 ) as patches(sig, old_text, new_text) loop
  signature := to_regprocedure(p.sig);
  if signature is null then raise exception 'PS_MODAL: fungsi wajib tidak ada: %', p.sig; end if;
  definition := coalesce(pending->>p.sig, pg_get_functiondef(signature));
  found_count := (length(definition) - length(replace(definition, p.old_text, ''))) / length(p.old_text);
  if found_count <> 1 then
   raise exception 'PS_MODAL: jangkar harus muncul 1 kali (ditemukan %) di %: %', found_count, p.sig, left(p.old_text, 90);
  end if;
  pending := pending || jsonb_build_object(p.sig, replace(definition, p.old_text, p.new_text));
 end loop;
 for k in select jsonb_object_keys(pending) loop
  execute pending->>k;
 end loop;
end $patch$;

-- create or replace mempertahankan ACL, tetapi ditegaskan ulang sesuai definisi asal.
revoke all on function public.post_inventory_adjustment_atomic(text,uuid,date,text,text,jsonb) from public,anon,service_role;
grant execute on function public.post_inventory_adjustment_atomic(text,uuid,date,text,text,jsonb) to authenticated;
revoke all on function public.stock_correction_plan(text,uuid,jsonb) from public,anon,authenticated,service_role;

do $check$
declare d text := pg_get_functiondef('public.post_inventory_adjustment_atomic(text,uuid,date,text,text,jsonb)'::regprocedure);
 s text := pg_get_functiondef('public.stock_correction_plan(text,uuid,jsonb)'::regprocedure);
 c text := pg_get_functiondef('public.inventory_adjustment_cost_core(uuid,uuid[])'::regprocedure);
 w text := pg_get_functiondef('public.inventory_adjustment_cost_hints(uuid,uuid[])'::regprocedure);
begin
 if position('r.buy_price,''penyesuaian''' in d)>0 or position('v_cost,''penyesuaian''' in d)=0 or position('v_nilai:=round(r.selisih*v_cost,2)' in d)=0
  or position('v_cost is null then' in d)=0 or position('if v_cost<0.01 or v_cost>1e9' in d)=0 or position('r.unit_cost<=0' in d)=0
  or position('''modal_baris'',v_modal' in d)=0 or position('masuk:=masuk+v_nilai' in d)=0 or position('prior.payload is distinct from payload' in d)=0
  or position('admin_online_private.deny_admin_online' in d)=0 or position('acc_gain' in d)=0 then
  raise exception 'PS_MODAL: penanda tambalan post_inventory_adjustment_atomic tidak lengkap';end if;
 if position('p_kind=''adjustment''' in s)=0 or position('inventory_adjustment_cost_core' in s)=0 or position('errcode=''KR001''' in s)=0 or position('buy<0.01' in s)=0 then
  raise exception 'PS_MODAL: penanda tambalan stock_correction_plan tidak lengkap';end if;
 if position('deny_admin_online' in c)=0 or position('deny_admin_online' in w)=0 or position('stock_layer_cost_was_reversed' in c)=0
  or position('pi.voided_at is null' in c)=0 or position('ii.harga/ii.faktor' in c)=0 or position('''OWNER'',''ADMIN'',''ADMIN_UMUM'',''FINANCE''' in w)=0 or position('user_can_access_branch' in w)=0 then
  raise exception 'PS_MODAL: penanda fungsi modal tidak lengkap';end if;
 if not has_function_privilege('authenticated','public.post_inventory_adjustment_atomic(text,uuid,date,text,text,jsonb)','EXECUTE')
  or has_function_privilege('anon','public.post_inventory_adjustment_atomic(text,uuid,date,text,text,jsonb)','EXECUTE')
  or has_function_privilege('public','public.post_inventory_adjustment_atomic(text,uuid,date,text,text,jsonb)','EXECUTE')
  or has_function_privilege('authenticated','public.stock_correction_plan(text,uuid,jsonb)','EXECUTE')
  or has_function_privilege('authenticated','public.inventory_adjustment_cost_core(uuid,uuid[])','EXECUTE')
  or has_function_privilege('anon','public.inventory_adjustment_cost_core(uuid,uuid[])','EXECUTE')
  or has_function_privilege('service_role','public.inventory_adjustment_cost_core(uuid,uuid[])','EXECUTE')
  or has_function_privilege('public','public.inventory_adjustment_cost_core(uuid,uuid[])','EXECUTE')
  or not has_function_privilege('authenticated','public.inventory_adjustment_cost_hints(uuid,uuid[])','EXECUTE')
  or has_function_privilege('anon','public.inventory_adjustment_cost_hints(uuid,uuid[])','EXECUTE')
  or has_function_privilege('service_role','public.inventory_adjustment_cost_hints(uuid,uuid[])','EXECUTE')
  or has_function_privilege('public','public.inventory_adjustment_cost_hints(uuid,uuid[])','EXECUTE') then
  raise exception 'PS_MODAL: ACL salah';end if;
end $check$;
