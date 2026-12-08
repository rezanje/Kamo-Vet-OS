-- ROLLBACK PENYESUAIAN-MODAL-WAJIB (migrasi 20261225100000_penyesuaian_modal_wajib.sql).
-- Memasang ulang definisi PERSIS sebelumnya (pg_get_functiondef production, diambil 2026-12-08 sebelum perubahan; salinan: /opt/data/kamo-cost-missing-evidence/ship-penyesuaian-modal/live-*.sql)
-- dan menghapus inventory_adjustment_cost_hints + inventory_adjustment_cost_core. Efek: Penyesuaian yang menambah stok kembali memakai harga beli master (Rp0 bila master 0);
-- koreksi stok penyesuaian kembali memakai harga master. Dokumen, lapisan, jurnal yang SUDAH diposting dengan modal baru tetap sah (rollback tidak menyentuh data).
-- Jalankan dalam SATU transaksi: begin; <file ini>; commit;
set local lock_timeout = '10s';

CREATE OR REPLACE FUNCTION public.post_inventory_adjustment_atomic(p_request_key text, p_warehouse_id uuid, p_tanggal date, p_alasan text, p_keterangan text, p_rows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '8s'
AS $function$
declare actor public.profiles%rowtype;wh public.warehouses%rowtype;prior public.inventory_adjustment_requests%rowtype;
 payload jsonb;rows jsonb;ids uuid[];r record;doc_id uuid:=gen_random_uuid();v_no text;v_keterangan text;
 issued jsonb;cost numeric;v_nilai numeric;before_qty numeric;after_qty numeric;
 masuk numeric:=0;keluar numeric:=0;lines jsonb:='[]';journal uuid;deskripsi text;receipt jsonb;
 acc_inventory text:=public.stock_opname_account('inventory');acc_variance text:=public.stock_opname_account('variance');
 acc_gain text:=public.stock_opname_account('gain');
begin
  perform admin_online_private.deny_admin_online();
 v_keterangan:=nullif(btrim(coalesce(p_keterangan,'')),'');
 if p_request_key is null or length(btrim(p_request_key)) not between 1 and 120 or p_warehouse_id is null
  or p_tanggal is null or not isfinite(p_tanggal)
  or p_alasan is null or p_alasan not in('rusak','hilang','kadaluarsa','temuan','lainnya')
  or length(coalesce(v_keterangan,''))>200 or jsonb_typeof(p_rows) is distinct from 'array'
  or jsonb_array_length(p_rows) not between 1 and 5000 then
  raise exception 'Data penyesuaian tidak valid' using errcode='22023';end if;
 if exists(select 1 from jsonb_array_elements(p_rows) e where jsonb_typeof(e) is distinct from 'object'
   or coalesce(e->>'item_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   or jsonb_typeof(e->'qty_baru') is distinct from 'number') then
  raise exception 'Identitas barang atau jumlah baru tidak valid' using errcode='22023';end if;
 if exists(select 1 from jsonb_array_elements(p_rows) e where (e->>'qty_baru')::numeric<0 or (e->>'qty_baru')::numeric>1e9)
  or (select count(*) from jsonb_array_elements(p_rows))<>(select count(distinct (e->>'item_id')::uuid) from jsonb_array_elements(p_rows) e) then
  raise exception 'Jumlah baru tidak valid atau barang ganda' using errcode='22023';end if;
 select jsonb_agg(jsonb_build_object('item_id',(e->>'item_id')::uuid,'qty_baru',(e->>'qty_baru')::numeric) order by (e->>'item_id')::uuid)
  into rows from jsonb_array_elements(p_rows) e;
 payload:=jsonb_build_object('warehouse_id',p_warehouse_id,'tanggal',p_tanggal,'alasan',p_alasan,'keterangan',v_keterangan,'rows',rows);

 -- Kunci mode HPP lebih dulu, mengikuti urutan kunci posting opname/koreksi stok.
 perform public.inventory_is_average();
 perform pg_advisory_xact_lock(hashtext('vetos:inventory-adjustment-request:'||coalesce(auth.uid()::text,'')||':'||p_request_key)::bigint);
 select * into actor from public.profiles where id=auth.uid() and is_active for share;
 if not found or actor.role not in('OWNER','ADMIN','ADMIN_UMUM') then
  raise exception 'Hanya owner/admin aktif yang bisa membuat penyesuaian persediaan' using errcode='42501';end if;
 select * into prior from public.inventory_adjustment_requests where actor_id=actor.id and request_key=p_request_key;
 if found then
  if prior.payload is distinct from payload then
   raise exception 'Permintaan sudah dipakai dengan rincian berbeda. Muat ulang formulir; tidak ada posting ulang.' using errcode='22023';end if;
  return prior.receipt||jsonb_build_object('already_posted',true);
 end if;

 select * into wh from public.warehouses where id=p_warehouse_id and is_active for share;
 if not found or not public.user_can_access_branch(wh.branch_id) then
  raise exception 'Gudang penyesuaian tidak dapat diakses' using errcode='42501';end if;
 perform 1 from public.branches where id=wh.branch_id and is_active for share;
 if not found then raise exception 'Cabang penyesuaian tidak aktif' using errcode='42501';end if;
 perform public.stock_document_access(wh.branch_id,'pos');
 perform 1 from public.accounting_locks where id for share;
 if not found then raise exception 'Status tutup buku tidak tersedia';end if;
 perform public.purchase_payment_period(p_tanggal,p_tanggal);
 -- Akun dari pemetaan tunggal harus akun rincian aktif SEBELUM ada tulisan apa pun.
 if (select count(*) from public.coa_accounts where code in(acc_inventory,acc_variance,acc_gain) and is_active and not is_header)<>3 then
  raise exception 'Akun persediaan % / selisih % / pendapatan lain-lain % belum tersedia atau tidak aktif. Penyesuaian tidak diposting.',acc_inventory,acc_variance,acc_gain;end if;

 select array_agg(x.item_id order by x.item_id) into ids from jsonb_to_recordset(rows) as x(item_id uuid);
 perform 1 from public.items where id=any(ids) order by id for share;
 if exists(select 1 from unnest(ids) as s(item_id) left join public.items i on i.id=s.item_id
   where i.id is null or not i.is_active or coalesce(i.item_type,'Persediaan')<>'Persediaan'
    or i.buy_price is null or i.buy_price<0 or i.buy_price::text in('NaN','Infinity','-Infinity')) then
  raise exception 'Barang bukan persediaan aktif atau harga belinya tidak valid';end if;
 perform 1 from public.stock where warehouse_id=wh.id and item_id=any(ids) order by item_id for update;
 if (select count(*) from public.stock where warehouse_id=wh.id and item_id=any(ids))<>cardinality(ids) then
  raise exception 'Ada barang yang belum punya saldo di gudang ini. Muat ulang formulir.';end if;
 if exists(select 1 from public.stock s where s.warehouse_id=wh.id and s.item_id=any(ids) and
   (s.qty::text in('NaN','Infinity','-Infinity') or greatest(s.qty,0) is distinct from
    (select coalesce(sum(l.qty_left),0) from public.stock_layers l where l.warehouse_id=wh.id and l.item_id=s.item_id)))
  or exists(select 1 from public.stock_layers l where l.warehouse_id=wh.id and l.item_id=any(ids) and (l.unit_cost<0 or l.unit_cost::text in('NaN','Infinity','-Infinity'))) then
  raise exception 'Saldo/lapisan stok tidak konsisten. Rekonsiliasi sumber diperlukan.';end if;

 -- Qty sistem dibaca di bawah kunci baris stok, bukan dari layar.
 select jsonb_agg(jsonb_build_object('item_id',i.id,'nama',left(i.name,160),'qty_sistem',s.qty,'qty_baru',x.qty_baru,'selisih',x.qty_baru-s.qty,'buy_price',i.buy_price) order by i.id)
  into rows from jsonb_to_recordset(rows) as x(item_id uuid,qty_baru numeric)
  join public.items i on i.id=x.item_id join public.stock s on s.item_id=x.item_id and s.warehouse_id=wh.id
  where x.qty_baru<>s.qty;
 if rows is null then raise exception 'Tidak ada selisih untuk disimpan — jumlah barunya sama dengan stok sistem';end if;

 v_no:=public.inventory_adjustment_number(p_tanggal);
 insert into public.inventory_adjustments(id,no_adj,warehouse_id,tanggal,alasan,keterangan,created_by)
  values(doc_id,v_no,wh.id,p_tanggal,p_alasan,v_keterangan,actor.id);
 insert into public.inventory_adjustment_items(adjustment_id,item_id,nama,qty_sistem,qty_baru,selisih,nilai)
  select doc_id,item_id,nama,qty_sistem,qty_baru,selisih,0 from jsonb_to_recordset(rows) as x(item_id uuid,nama text,qty_sistem numeric,qty_baru numeric,selisih numeric);

 for r in select * from jsonb_to_recordset(rows) as x(item_id uuid,qty_sistem numeric,selisih numeric,buy_price numeric) order by item_id loop
  select qty into before_qty from public.stock where warehouse_id=wh.id and item_id=r.item_id;
  if r.selisih>0 then
   -- Barang lebih masuk sebesar harga beli master (perilaku layar sejak awal).
   perform public.stock_in_fifo(wh.id,r.item_id,r.selisih,r.buy_price,'penyesuaian',v_no,p_tanggal,null);
   v_nilai:=round(r.selisih*r.buy_price,2);
   update public.inventory_adjustment_items set nilai=v_nilai where adjustment_id=doc_id and item_id=r.item_id;
   masuk:=masuk+v_nilai;
  else
   -- Barang kurang keluar sebesar modal lapisan yang benar-benar terpakai, dengan bukti FIFO.
   issued:=public.issue_stock_document_recorded('adjustment',doc_id,r.item_id);
   cost:=(issued->>'cost')::numeric;
   if cost is null or cost<0 or cost::text in('NaN','Infinity','-Infinity') then raise exception 'Biaya pengeluaran penyesuaian tidak valid';end if;
   if cost=0 then raise exception 'Harga modal barang % belum ada (stok, riwayat pembelian, dan harga beli master semuanya 0). Isi harga beli barang ini dulu, lalu simpan ulang penyesuaian.',(select i.name from public.items i where i.id=r.item_id);end if;
   select i.nilai into v_nilai from public.inventory_adjustment_items i where adjustment_id=doc_id and item_id=r.item_id;
   keluar:=keluar+v_nilai;
  end if;
  select qty into after_qty from public.stock where warehouse_id=wh.id and item_id=r.item_id;
  if after_qty is distinct from before_qty+r.selisih then raise exception 'Rekonsiliasi kuantitas penyesuaian gagal';end if;
 end loop;
 update public.inventory_adjustments set nilai_masuk=masuk,nilai_keluar=keluar where id=doc_id;

 if masuk>0 then lines:=lines||jsonb_build_array(jsonb_build_object('code',acc_inventory,'debit',masuk,'credit',0),jsonb_build_object('code',acc_gain,'debit',0,'credit',masuk));end if;
 if keluar>0 then lines:=lines||jsonb_build_array(jsonb_build_object('code',acc_variance,'debit',keluar,'credit',0),jsonb_build_object('code',acc_inventory,'debit',0,'credit',keluar));end if;
 if jsonb_array_length(lines)>0 then
  deskripsi:=btrim('Penyesuaian persediaan '||v_no||' — '||p_alasan||coalesce(' ('||v_keterangan||')','')||' · '||coalesce(wh.name,''));
  journal:=public.opname_posting_journal(p_tanggal,wh.branch_id,'penyesuaian',v_no,deskripsi,lines);
 end if;
 if (select coalesce(sum(l.debit-l.credit),0) from public.journal_lines l join public.coa_accounts a on a.id=l.account_id
     join public.journal_entries e on e.id=l.entry_id where e.source='penyesuaian' and e.source_ref=v_no and a.code=acc_inventory) is distinct from masuk-keluar then
  raise exception 'Rekonsiliasi nilai jurnal persediaan gagal';end if;

 receipt:=jsonb_build_object('adjustment_id',doc_id,'no_adj',v_no,'tanggal',p_tanggal,'journal_id',journal,
  'nilai_masuk',masuk,'nilai_keluar',keluar,'item_count',jsonb_array_length(rows),
  'inventory_account',acc_inventory,'variance_account',acc_variance,'gain_account',acc_gain,'already_posted',false);
 insert into public.inventory_adjustment_requests(actor_id,request_key,payload,adjustment_id,journal_id,receipt)
  values(actor.id,p_request_key,payload,doc_id,journal,receipt);
 return receipt;
end$function$;

CREATE OR REPLACE FUNCTION public.stock_correction_plan(p_kind text, p_id uuid, p_rows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare state jsonb;canonical jsonb;rows jsonb;wh uuid;branch uuid;r record;m record;l record;t record;
 moves jsonb;journals jsonb;layers jsonb;all_moves jsonb;virtual jsonb;lines jsonb:='[]';newrows jsonb:='[]';
 original numeric:=0;replacement numeric:=0;old_diff numeric;new_diff numeric;current_qty numeric;newqty numeric;
 cost numeric;needed numeric;take numeric;takes jsonb;restored numeric;buy numeric;value numeric;entry record;expiry date;
 count_rows integer;changed boolean:=false;result jsonb;inventory numeric:=0;contra numeric:=0;
 proof public.stock_document_issue_proofs%rowtype;
 original_in numeric:=0;original_out numeric:=0;
 -- KOREKSI-SO-PER-BARIS: status per baris (baris yang tidak diubah tidak disentuh; baris yang diubah dan gagal pemeriksaan ditahan).
 blocked jsonb:='[]';applied integer:=0;reason text;rsrc text;rref text;is_changed boolean;old_value numeric;pre_block jsonb:='{}';
 charge public.opname_variance_charges%rowtype;charge_note text;price_rows jsonb;price numeric;later record;msg text;blocked_count integer;
 jr_in numeric:=0;jr_out numeric:=0;ch_old_in numeric:=0;ch_old_out numeric:=0;ch_new_in numeric:=0;ch_new_out numeric:=0;new_in numeric;new_out numeric;
begin
 -- Take the existing costing-mode shared lock before document/stock/ledger locks.
 if public.inventory_is_average() then raise exception 'Koreksi historis FIFO tidak tersedia saat HPP average aktif. Rekonsiliasi melalui Finance diperlukan';end if;
 state:=public.stock_correction_source(p_kind,p_id);wh:=(state->>'warehouse_id')::uuid;rows:=state->'rows';
 select branch_id into branch from public.warehouses where id=wh;
 if p_rows is null or jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)=0 or jsonb_array_length(p_rows)>10000 then raise exception 'Rincian koreksi tidak valid';end if;
 select jsonb_agg(jsonb_build_object('item_id',x.item_id,'qty',x.qty) order by x.item_id),count(*) into canonical,count_rows from jsonb_to_recordset(p_rows)x(item_id uuid,qty numeric);
 if count_rows<>(select count(distinct x.item_id) from jsonb_to_recordset(canonical)x(item_id uuid,qty numeric))
  or exists(select 1 from jsonb_to_recordset(canonical)x(item_id uuid,qty numeric) where x.item_id is null or x.qty is null or x.qty<0 or x.qty>1e9 or x.qty::text in('NaN','Infinity','-Infinity'))
  or (select jsonb_agg(x->'item_id' order by x->>'item_id') from jsonb_array_elements(canonical)x) is distinct from
     (select jsonb_agg(x->'item_id' order by x->>'item_id') from jsonb_array_elements(rows)x) then raise exception 'Isi jumlah valid untuk seluruh barang pada dokumen asal';end if;
 if (state->>'invoice_id') is not null then raise exception 'Hasil opname memiliki faktur tagihan. Selesaikan rekonsiliasi faktur/piutang asal melalui Finance sebelum koreksi stok; jalur ini tidak membatalkan tagihan';end if;
 perform 1 from public.accounting_locks where id for share;
 if not found then raise exception 'Status tutup buku tidak tersedia. Koreksi dihentikan';end if;
 perform public.purchase_payment_period((state->>'date')::date,(now() at time zone 'Asia/Jakarta')::date);
 for r in select x.* from jsonb_to_recordset(rows)x(item_id uuid) order by item_id loop
  perform 1 from public.items where id=r.item_id and is_active and coalesce(item_type,'Persediaan')='Persediaan' for share;
  if not found then pre_block:=pre_block||jsonb_build_object(r.item_id::text,'Barang sumber tidak aktif atau bukan persediaan');end if;
  perform 1 from public.stock where warehouse_id=wh and item_id=r.item_id for update;
  if not found then pre_block:=pre_block||jsonb_build_object(r.item_id::text,'Saldo stok sumber tidak lengkap. Rekonsiliasi diperlukan');end if;
 end loop;
 perform 1 from public.stock_layers where warehouse_id=wh and item_id in(select (x->>'item_id')::uuid from jsonb_array_elements(rows)x) order by item_id,id for update;
 select coalesce(jsonb_agg(to_jsonb(layer_row) order by layer_row.item_id,layer_row.id),'[]') into layers from public.stock_layers layer_row where warehouse_id=wh and item_id in(select (x->>'item_id')::uuid from jsonb_array_elements(rows)x);
 select coalesce(jsonb_agg(to_jsonb(move_row) order by move_row.item_id,move_row.id),'[]') into all_moves from public.stock_moves move_row where warehouse_id=wh and item_id in(select (x->>'item_id')::uuid from jsonb_array_elements(rows)x);
 select coalesce(jsonb_agg(to_jsonb(move_row) order by move_row.item_id,move_row.id),'[]') into moves from public.stock_moves move_row where warehouse_id=wh and (source,source_ref) in(select distinct coalesce(x.src,state->>'source'),coalesce(x.src_ref,state->>'ref') from jsonb_to_recordset(rows)x(src text,src_ref text));
 if exists(select 1 from jsonb_to_recordset(moves)x(item_id uuid) where not exists(select 1 from jsonb_to_recordset(rows)y(item_id uuid) where x.item_id=y.item_id)) then raise exception 'Mutasi sumber di luar rincian dokumen. Rekonsiliasi diperlukan';end if;
 perform 1 from public.journal_entries where source=state->>'source' and source_ref=state->>'ref' order by id for update;
 perform 1 from public.journal_lines where entry_id in(select id from public.journal_entries where source=state->>'source' and source_ref=state->>'ref') order by id for update;
 select coalesce(jsonb_agg(jsonb_build_object('entry',to_jsonb(e),'lines',(select jsonb_agg(to_jsonb(j) order by j.id) from public.journal_lines j where j.entry_id=e.id)) order by e.id),'[]') into journals from public.journal_entries e where e.source=state->>'source' and e.source_ref=state->>'ref';
 for entry in select e.* from public.journal_entries e where e.source=state->>'source' and e.source_ref=state->>'ref' loop
  perform public.purchase_payment_period(entry.tanggal,(now() at time zone 'Asia/Jakarta')::date);
  if entry.voided_at is not null or entry.branch_id is distinct from branch
   or (select coalesce(sum(debit-credit),1) from public.journal_lines where entry_id=entry.id)<>0 then raise exception 'Jurnal sumber tidak utuh atau tidak seimbang. Rekonsiliasi diperlukan';end if;
 end loop;
 if exists(select 1 from public.journal_lines j join public.coa_accounts a on a.id=j.account_id where j.entry_id in(select id from public.journal_entries where source=state->>'source' and source_ref=state->>'ref') and
  (a.code not in('170001','720010','810004') or j.debit<0 or j.credit<0 or j.debit::text in('NaN','Infinity','-Infinity') or j.credit::text in('NaN','Infinity','-Infinity'))) then raise exception 'Jurnal sumber memiliki dependensi keuangan lain. Rekonsiliasi diperlukan';end if;
 -- Beban ke karyawan aktif dibaca di bawah kunci dokumen yang sama dengan pencatatan beban (stock_correction_source mengunci opname_results).
 if p_kind='opname' then
  select * into charge from public.opname_variance_charges c where c.result_id=p_id and c.cancelled_at is null;
  if found then
   charge_note:=public.stock_correction_charge_note(p_id);
   select source_snapshot->'price_report'->'rows' into price_rows from public.opname_posting_receipts where result_id=p_id;
  end if;
 end if;
 for r in select x.* from jsonb_to_recordset(rows)x(item_id uuid,name text,qty_sistem numeric,qty numeric,selisih numeric,exp_date date,src text,src_ref text,value numeric) order by item_id loop
  select x.qty into newqty from jsonb_to_recordset(canonical)x(item_id uuid,qty numeric) where x.item_id=r.item_id;
  if newqty<>r.qty then changed:=true;end if;
  is_changed:=newqty<>r.qty;rsrc:=coalesce(r.src,state->>'source');rref:=coalesce(r.src_ref,state->>'ref');
  old_diff:=r.qty-r.qty_sistem;new_diff:=newqty-r.qty_sistem;
  if old_diff is distinct from r.selisih or old_diff::text in('NaN','Infinity','-Infinity') or r.qty<0 or r.qty_sistem<0 then raise exception 'Angka sumber tidak konsisten. Rekonsiliasi diperlukan';end if;
  if (select count(*) from jsonb_to_recordset(moves)x(item_id uuid,source text,source_ref text) where x.item_id=r.item_id and x.source=rsrc and x.source_ref=rref)<>(case when old_diff=0 then 0 else 1 end) then raise exception 'Bukti mutasi sumber tidak lengkap. Rekonsiliasi diperlukan';end if;
  select * into m from jsonb_to_recordset(moves)x(id uuid,item_id uuid,source text,source_ref text,qty numeric,unit_cost numeric,fifo_takes jsonb,fifo_shortfall numeric,created_at timestamptz) where x.item_id=r.item_id and x.source=rsrc and x.source_ref=rref;
  if old_diff<>0 and (m.qty is distinct from old_diff or m.unit_cost<0 or m.unit_cost::text in('NaN','Infinity','-Infinity')) then raise exception 'Nilai mutasi sumber tidak konsisten. Rekonsiliasi diperlukan';end if;
  -- Nilai baris menurut jurnal sumber: revisi 0 = aturan posting (opname: lebih dibulatkan 2 desimal per baris, kurang apa adanya; penyesuaian: 2 desimal); revisi lanjutan = nilai tercatat koreksi terakhir.
  if (state->>'revision')::integer>0 then
   if r.value is null then raise exception 'Nilai baris koreksi terakhir tidak tercatat. Rekonsiliasi diperlukan';end if;
   old_value:=r.value;
   if abs(old_value-coalesce(old_diff*m.unit_cost,0))>0.0051 then raise exception 'Nilai baris koreksi terakhir tidak cocok dengan mutasi stok. Rekonsiliasi diperlukan';end if;
  elsif p_kind='opname' and old_diff<0 then old_value:=round(coalesce(old_diff*m.unit_cost,0),9);
  else old_value:=round(coalesce(old_diff*m.unit_cost,0),2);end if;
  original:=original+old_value;original_in:=original_in+greatest(old_value,0);original_out:=original_out+greatest(-old_value,0);
  if not is_changed then
   replacement:=replacement+old_value;
   newrows:=newrows||jsonb_build_array(jsonb_build_object('item_id',r.item_id,'name',r.name,'qty_sistem',r.qty_sistem,'qty',r.qty,'selisih',old_diff,'value',old_value,'exp_date',r.exp_date)||case when old_diff<>0 then jsonb_build_object('src',rsrc,'src_ref',rref) else '{}'::jsonb end);
   continue;
  end if;
  reason:=null;virtual:='[]';takes:='[]';cost:=0;value:=0;needed:=0;buy:=null;expiry:=r.exp_date;
  begin
   if pre_block ? r.item_id::text then raise exception '%',pre_block->>r.item_id::text using errcode='KR001';end if;
   if p_kind='opname' and new_diff<0 and exists(select 1 from public.warehouses w join public.branches b on b.id=w.branch_id where w.id=wh and w.type<>'VET' and (w.type='RETAIL' or b.type<>'KLINIK')) then raise exception using errcode='KR001',message='Selisih kurang opname gudang ini memerlukan faktur tagihan. Gunakan rekonsiliasi opname dan piutang melalui Finance';end if;
   select qty into current_qty from public.stock where warehouse_id=wh and item_id=r.item_id;
   if current_qty<0 or current_qty::text in('NaN','Infinity','-Infinity') or current_qty is distinct from
    (select coalesce(sum(x.qty_left),0) from jsonb_to_recordset(layers)x(item_id uuid,qty_left numeric) where x.item_id=r.item_id) then raise exception using errcode='KR001',message='Saldo dan lapisan FIFO tidak cocok. Rekonsiliasi stok diperlukan';end if;
   -- Revisi lanjutan: lapisan dan mutasi BARANG INI harus sama persis dengan keadaan koreksi terakhir (dulu: seluruh barang dokumen).
   if (state->>'revision')::integer>0 and (
    (select coalesce(jsonb_agg(x order by x->>'id'),'[]') from jsonb_array_elements(layers)x where x->>'item_id'=r.item_id::text) is distinct from
    (select coalesce(jsonb_agg(x order by x->>'id'),'[]') from jsonb_array_elements(coalesce(state->'last_layers','[]'::jsonb))x where x->>'item_id'=r.item_id::text) or
    (select coalesce(jsonb_agg(x order by x->>'id'),'[]') from jsonb_array_elements(all_moves)x where x->>'item_id'=r.item_id::text) is distinct from
    (select coalesce(jsonb_agg(x order by x->>'id'),'[]') from jsonb_array_elements(coalesce(state->'last_moves','[]'::jsonb))x where x->>'item_id'=r.item_id::text))
   then raise exception using errcode='KR001',message='Stok sudah terpakai, terjual, diretur atau berpindah setelah koreksi terakhir. Rekonsiliasi dependensi sebelum koreksi berikutnya';end if;
   if old_diff<0 and m.fifo_takes is null then
    select * into proof from public.stock_document_issue_proofs where move_id=m.id and kind=p_kind and document_id=p_id and item_id=r.item_id;
    if found then
    if (proof.source_document-'nilai_masuk'-'nilai_keluar') is distinct from ((state->'source_snapshot'->'document')-'nilai_masuk'-'nilai_keluar') or
     (p_kind='adjustment' and proof.source_line is distinct from (select to_jsonb(i) from public.inventory_adjustment_items i where adjustment_id=p_id and item_id=r.item_id)) or
     (p_kind='opname' and proof.source_line is distinct from (select to_jsonb(i) from public.opname_result_items i where result_id=p_id and item_id=r.item_id)) then raise exception 'Dokumen pengeluaran asal berubah sejak diposting. Rekonsiliasi diperlukan';end if;
    if proof.move_snapshot is distinct from (select to_jsonb(sm) from public.stock_moves sm where sm.id=m.id) or
     exists(select 1 from jsonb_array_elements(proof.layers_after)x where x is distinct from (select to_jsonb(sl) from public.stock_layers sl where sl.id=(x->>'id')::uuid)) then raise exception using errcode='KR001',message='Lapisan FIFO sumber sudah terpakai atau berubah. Rekonsiliasi diperlukan';end if;
     m.fifo_takes:=proof.takes;m.fifo_shortfall:=0;
    end if;
   end if;
    -- Later revisions already compare every layer and movement to their recorded
    -- after-state. A zero-effect replacement has no own move/timestamp; falling
    -- back to the original date would mistake its prior reversals for dependencies.
   if (state->>'revision')::integer=0 or r.src is not null then
    select other.source,other.tanggal,other.qty into later from public.stock_moves other where other.warehouse_id=wh and other.item_id=r.item_id and other.created_at>coalesce(m.created_at,(state->'source_snapshot'->'document'->>'created_at')::timestamptz) and other.source_ref is distinct from rref order by other.created_at desc limit 1;
    if found then raise exception using errcode='KR001',message='Stok sudah terpakai, terjual, diretur atau dipindahkan. Rekonsiliasi dokumen lanjutan terlebih dahulu'||format(' (mutasi terakhir sesudah SO: %s %s jumlah %s)',later.source,later.tanggal,trim_scale(later.qty)::text);end if;
   end if;
   virtual:='[]';expiry:=r.exp_date;
   for l in select x.* from jsonb_to_recordset(layers)x(id uuid,item_id uuid,qty_in numeric,qty_left numeric,unit_cost numeric,source text,source_ref text,exp_date date,tanggal date,created_at timestamptz) where x.item_id=r.item_id order by exp_date nulls last,tanggal,created_at,id loop
    restored:=l.qty_left;
    if old_diff>0 and l.source=rsrc and l.source_ref=rref then
     if l.qty_in<>old_diff or l.qty_left<>l.qty_in or l.unit_cost<>m.unit_cost then raise exception using errcode='KR001',message='Lapisan sumber sudah terpakai atau nilai berubah. Rekonsiliasi diperlukan'||format(' (lapisan hasil SO: masuk %s, tersisa %s; barang ini sudah terpakai, terjual atau berpindah)',trim_scale(l.qty_in)::text,trim_scale(l.qty_left)::text);end if;
     restored:=0;expiry:=l.exp_date;
    elsif old_diff<0 then
    if m.fifo_takes is null or m.fifo_shortfall is distinct from 0::numeric then raise exception using errcode='KR001',message='Bukti FIFO stok keluar lama tidak lengkap. Rekonsiliasi sumber diperlukan; saldo tidak boleh dibalik dengan perkiraan';end if;
     select coalesce(sum(x.qty),0) into take from jsonb_to_recordset(m.fifo_takes)x(id uuid,qty numeric,unit_cost numeric) where x.id=l.id and x.unit_cost=l.unit_cost;
     restored:=restored+take;
     if restored>l.qty_in then raise exception using errcode='KR001',message='Lapisan FIFO sumber berubah. Rekonsiliasi diperlukan';end if;
    end if;
    if l.unit_cost<0 or l.unit_cost::text in('NaN','Infinity','-Infinity') then raise exception using errcode='KR001',message='Nilai lapisan FIFO tidak valid';end if;
   virtual:=virtual||jsonb_build_array(jsonb_build_object('id',l.id,'qty',restored,'unit_cost',l.unit_cost,'exp_date',l.exp_date));
   end loop;
  if old_diff>0 and (select count(*) from jsonb_to_recordset(layers)x(item_id uuid,source text,source_ref text) where x.item_id=r.item_id and x.source=rsrc and x.source_ref=rref)<>1 then raise exception using errcode='KR001',message='Asal lapisan stok masuk tidak lengkap. Rekonsiliasi diperlukan';end if;
   if old_diff<0 and (m.fifo_takes is null or m.fifo_shortfall is distinct from 0::numeric or
   (select sum(x.qty) from jsonb_to_recordset(m.fifo_takes)x(qty numeric)) is distinct from -old_diff or
   (select sum((x->>'qty')::numeric) from jsonb_array_elements(virtual)x) is distinct from current_qty-old_diff) then raise exception using errcode='KR001',message='Bukti FIFO stok keluar lama tidak lengkap. Rekonsiliasi sumber diperlukan';end if;
   if current_qty+newqty-r.qty<0 then raise exception using errcode='KR001',message='Stok tidak cukup untuk koreksi. Barang sudah terpakai/terjual; rekonsiliasi dependensi dahulu'||format(' (stok sekarang %s, perlu dikurangi %s)',trim_scale(current_qty)::text,trim_scale(r.qty-newqty)::text);end if;
   takes:='[]';cost:=0;needed:=greatest(-new_diff,0);
   for t in select x.* from jsonb_to_recordset(virtual)x(id uuid,qty numeric,unit_cost numeric,exp_date date) loop
    exit when needed<=0;take:=least(needed,t.qty);
   if take>0 then cost:=cost+take*t.unit_cost;needed:=needed-take;takes:=takes||jsonb_build_array(jsonb_build_object('id',t.id,'qty',take,'unit_cost',t.unit_cost,'exp_date',t.exp_date));end if;
   end loop;
   if needed>0 then raise exception using errcode='KR001',message='Lapisan FIFO tidak cukup untuk koreksi'||format(' (kurang %s dari %s yang perlu dikurangi; barang sudah terpakai/terjual)',trim_scale(needed)::text,trim_scale(greatest(-new_diff,0))::text);end if;
   if new_diff<0 and exists(select 1 from jsonb_to_recordset(takes)x(unit_cost numeric) where x.unit_cost=0) then raise exception using errcode='KR001',message=format('Selisih kurang koreksi untuk %s memakai stok tanpa harga modal. Koreksi tidak menilai 0 diam-diam; rekonsiliasi harga lewat Finance dulu.',r.name);end if;
   select buy_price into buy from public.items where id=r.item_id;
   if buy is null or buy<0 or buy>1e12 or buy::text in('NaN','Infinity','-Infinity') then raise exception using errcode='KR001',message='Harga modal barang tidak valid';end if;
   if new_diff>0 and p_kind='opname' then select c.unit_cost into buy from public.opname_surplus_cost(wh,r.item_id,buy) c;end if;
   value:=case when new_diff>0 then new_diff*buy else -cost end;
  exception when sqlstate 'KR001' then reason:=sqlerrm;
  end;
  if reason is null and charge.id is not null then
   price:=null;
   if jsonb_typeof(price_rows)='array' then select (e->>'harga_jual_cabang')::numeric into price from jsonb_array_elements(price_rows)e where e->>'item_id'=r.item_id::text limit 1;end if;
   if price is null or price<>0 or old_value<>0 or round(value,2)<>0 then reason:=charge_note;end if;
  end if;
  if reason is not null then
   blocked:=blocked||jsonb_build_array(jsonb_build_object('item_id',r.item_id,'name',r.name,'old_qty',r.qty,'new_qty',newqty,'reason',reason));
   replacement:=replacement+old_value;
   newrows:=newrows||jsonb_build_array(jsonb_build_object('item_id',r.item_id,'name',r.name,'qty_sistem',r.qty_sistem,'qty',r.qty,'selisih',old_diff,'value',old_value,'exp_date',r.exp_date)||case when old_diff<>0 then jsonb_build_object('src',rsrc,'src_ref',rref) else '{}'::jsonb end);
   continue;
  end if;
  applied:=applied+1;
  ch_old_in:=ch_old_in+greatest(old_value,0);ch_old_out:=ch_old_out+greatest(-old_value,0);ch_new_in:=ch_new_in+greatest(round(value,2),0);ch_new_out:=ch_new_out+greatest(-round(value,2),0);
  replacement:=replacement+round(value,2);
  newrows:=newrows||jsonb_build_array(jsonb_build_object('item_id',r.item_id,'name',r.name,'qty_sistem',r.qty_sistem,'qty',newqty,'selisih',new_diff,'value',round(value,2),'exp_date',expiry));
  lines:=lines||jsonb_build_array(jsonb_build_object('item_id',r.item_id,'name',r.name,'old_qty',r.qty,'new_qty',newqty,'stock_before',current_qty,'stock_after',current_qty+newqty-r.qty,'delta',newqty-r.qty,'old_diff',old_diff,'new_diff',new_diff,'old_move',case when old_diff<>0 then to_jsonb(m) end,'restored_layers',virtual,'takes',takes,'unit_cost',buy,'exp_date',expiry,'value',round(value,2)));
 end loop;
 if not changed then raise exception 'Jumlah koreksi sama dengan hasil saat ini';end if;
 if applied=0 then
  select string_agg((b.x->>'name')||': '||(b.x->>'reason'),'; ' order by b.ord) into msg from jsonb_array_elements(blocked) with ordinality b(x,ord) where b.ord<=8;
  blocked_count:=jsonb_array_length(blocked);
  -- DETAIL = daftar terstruktur (maks 8 baris) yang dibaca layar untuk menampilkan alasan per baris.
  raise exception '%',left('Koreksi tidak bisa disimpan: semua baris yang diubah tertahan. '||coalesce(msg,'')||case when blocked_count>8 then format(' (dan %s baris lain)',blocked_count-8) else '' end,2000)
   using detail=(select coalesce(jsonb_agg(b.x order by b.ord),'[]'::jsonb)::text from jsonb_array_elements(blocked) with ordinality b(x,ord) where b.ord<=8);
 end if;
 select coalesce(sum(j.debit-j.credit) filter(where a.code='170001'),0),coalesce(sum(j.debit-j.credit) filter(where a.code in('720010','810004')),0) into inventory,contra from public.journal_lines j join public.coa_accounts a on a.id=j.account_id where j.entry_id in(select id from public.journal_entries where source=state->>'source' and source_ref=state->>'ref');
 select coalesce(sum(j.debit) filter(where a.code='170001'),0),coalesce(sum(j.credit) filter(where a.code='170001'),0) into jr_in,jr_out from public.journal_lines j join public.coa_accounts a on a.id=j.account_id where j.entry_id in(select id from public.journal_entries where source=state->>'source' and source_ref=state->>'ref');
 if abs(inventory-original)>0.000001 or abs(contra+original)>0.000001 then raise exception 'Nilai jurnal dan stok sumber tidak cocok. Rekonsiliasi sumber diperlukan';end if;
 if exists(select 1 from (values('170001'::text,array['170001']),('720010'::text,array['720010','810004'])) a(code,codes) where (
  abs((select coalesce(sum(j.debit),0) from public.journal_lines j where j.account_id in(select c.id from public.coa_accounts c where c.code=any(a.codes)) and j.entry_id in(select id from public.journal_entries where source=state->>'source' and source_ref=state->>'ref'))-(case a.code when '170001' then original_in else original_out end))>0.000001 or
  abs((select coalesce(sum(j.credit),0) from public.journal_lines j where j.account_id in(select c.id from public.coa_accounts c where c.code=any(a.codes)) and j.entry_id in(select id from public.journal_entries where source=state->>'source' and source_ref=state->>'ref'))-(case a.code when '170001' then original_out else original_in end))>0.000001)) then raise exception 'Rincian debit/kredit sumber tidak cocok dengan mutasi stok. Rekonsiliasi diperlukan';end if;
 if p_kind='adjustment' and (state->>'revision')::integer=0 and
  ((state->'source_snapshot'->'document'->>'nilai_masuk')::numeric is distinct from original_in or
   (state->'source_snapshot'->'document'->>'nilai_keluar')::numeric is distinct from original_out) then raise exception 'Nilai header dokumen asal belum lengkap atau berbeda dari FIFO. Rekonsiliasi diperlukan';end if;
 perform 1 from public.coa_accounts where code in('170001','720010','810004') and is_active and not is_header order by code for share;
 if (select count(*) from public.coa_accounts where code in('170001','720010','810004') and is_active and not is_header)<>3 then raise exception 'Akun persediaan/selisih/pendapatan lain-lain tidak aktif';end if;
 -- Jurnal pengganti: jurnal sumber persis (debit/kredit 170001) hanya dikoreksi oleh selisih baris yang diterapkan; baris yang tidak disentuh tetap persis seperti jurnal asal.
 new_in:=greatest(jr_in-ch_old_in+ch_new_in,0);new_out:=greatest(jr_out-ch_old_out+ch_new_out,0);
 if new_in<0.000001 then new_in:=0;end if;if new_out<0.000001 then new_out:=0;end if;
 result:=jsonb_build_object('kind',p_kind,'document_id',p_id,'warehouse_id',wh,'branch_id',branch,'revision',state->'revision','rows',newrows,'lines',lines,'before',state,'moves',moves,'layers',layers,'all_moves',all_moves,'journals',journals,'value_before',round(original,2),'value_after',round(replacement,2),'value_delta',round(replacement,2)-round(original,2),'replacement_in',new_in,'replacement_out',new_out,'date',(now() at time zone 'Asia/Jakarta')::date,'blocked',blocked,'applied',applied,'charge_checked',true);
 return result||jsonb_build_object('token',md5(result::text));
end$function$;

drop function public.inventory_adjustment_cost_hints(uuid,uuid[]);
drop function public.inventory_adjustment_cost_core(uuid,uuid[]);
revoke all on function public.post_inventory_adjustment_atomic(text,uuid,date,text,text,jsonb) from public,anon,service_role;
grant execute on function public.post_inventory_adjustment_atomic(text,uuid,date,text,text,jsonb) to authenticated;
revoke all on function public.stock_correction_plan(text,uuid,jsonb) from public,anon,authenticated,service_role;

do $rb$ begin
 if md5(pg_get_functiondef('public.post_inventory_adjustment_atomic(text,uuid,date,text,text,jsonb)'::regprocedure)) <> 'f3ce2a80b71dc4b3a9ce4c089929b050' then raise exception 'PS_MODAL_ROLLBACK: definisi post_inventory_adjustment_atomic tidak sama dengan production sebelum migrasi'; end if;
 if md5(pg_get_functiondef('public.stock_correction_plan(text,uuid,jsonb)'::regprocedure)) <> '5bc6897efaa402d86d4f9e6d52147810' then raise exception 'PS_MODAL_ROLLBACK: definisi stock_correction_plan tidak sama dengan production sebelum migrasi'; end if;
 if to_regprocedure('public.inventory_adjustment_cost_hints(uuid,uuid[])') is not null or to_regprocedure('public.inventory_adjustment_cost_core(uuid,uuid[])') is not null then raise exception 'PS_MODAL_ROLLBACK: fungsi modal masih ada'; end if;
end $rb$;
