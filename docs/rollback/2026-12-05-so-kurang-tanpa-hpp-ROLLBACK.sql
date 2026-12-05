-- ROLLBACK SO-KURANG-TANPA-HPP (migrasi 20261224700000_so_kurang_tanpa_hpp.sql).
-- Memasang ulang definisi PERSIS sebelumnya (pg_get_functiondef production, diambil 2026-12-05 sebelum perubahan; salinan: /opt/data/kamo-prod-backups/so-hpp-nol-20261205T111430Z/functions.json)
-- dan menghapus read_opname_tanpa_harga. Efek: SO dengan baris kurang HPP 0 kembali DITOLAK saat posting; pratinjau kembali menyatakan 'posting menolak'.
-- SO yang SUDAH diposting dengan pelonggaran tetap sah (rollback tidak menyentuh hasil, jurnal, stok, kuitansi). Jalankan dalam SATU transaksi: begin; <file ini>; commit;
set local lock_timeout = '10s';

CREATE OR REPLACE FUNCTION public.post_opname_atomic(p_order_id uuid, p_tanggal date, p_counts jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '8s'
AS $function$
declare doc public.opname_orders%rowtype;prior public.opname_posting_receipts%rowtype;wh public.warehouses%rowtype;
 payload jsonb;rows jsonb;ids uuid[];r record;issued jsonb;before_qty numeric;after_qty numeric;
 result_id uuid:=gen_random_uuid();ref text;invoice_no text;
 gain numeric:=0;loss numeric:=0;cost numeric;je uuid[]:='{}';receipt jsonb;
 acc_inventory text:=public.stock_opname_account('inventory');acc_variance text:=public.stock_opname_account('variance');
 acc_gain text:=public.stock_opname_account('gain');
 recount text;
 pending text;moved jsonb:='[]'::jsonb;
 sur_cost numeric;sur_src text;offset_amt numeric:=0;scost jsonb:='{}';unpriced jsonb:='[]';
begin
  perform admin_online_private.deny_admin_online();
 if p_order_id is null or p_tanggal is null or not isfinite(p_tanggal) or jsonb_typeof(p_counts) is distinct from 'object' then raise exception 'Perintah, tanggal, atau hitungan opname tidak valid';end if;
 if exists(select 1 from jsonb_each(p_counts) e where e.key !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or jsonb_typeof(e.value)<>'number') then raise exception 'Identitas atau jumlah fisik tidak valid';end if;
 if exists(select 1 from jsonb_each_text(p_counts) e where e.value::numeric<0 or e.value::numeric>1e9) then raise exception 'Jumlah fisik tidak valid';end if;
 -- Shared inventory activation/closing lock precedes source/stock locks.
 perform public.inventory_is_average();
 select * into doc from public.opname_orders where id=p_order_id for update;
 if not found then raise exception 'Perintah opname tidak ditemukan atau tidak dapat diakses' using errcode='42501';end if;
 perform public.opname_posting_access(doc.warehouse_id);
 payload:=jsonb_build_object('tanggal',p_tanggal,'counts',p_counts);
 select * into prior from public.opname_posting_receipts where order_id=doc.id;
 if found then
  if prior.payload is distinct from payload then raise exception 'Opname sudah diposting dengan hitungan atau tanggal berbeda. Periksa hasil asal; tidak ada posting ulang.';end if;
  return prior.receipt||jsonb_build_object('already_posted',true);
 end if;
 if doc.status::text<>'Terbuka' then raise exception 'Opname tidak terbuka. Periksa hasil atau pembatalan asal.';end if;
 if exists(select 1 from public.opname_results where order_id=doc.id) then raise exception 'Sudah ada hasil atau posting parsial lama. Rekonsiliasi hasil asal sebelum melanjutkan; jangan posting ulang.';end if;
 perform 1 from public.accounting_locks where id for share;
 if not found then raise exception 'Status tutup buku tidak tersedia';end if;
 perform public.purchase_payment_period(p_tanggal,p_tanggal);
 select * into wh from public.warehouses where id=doc.warehouse_id;
 select array_agg(distinct item_id order by item_id) into ids from (
  select key::uuid item_id from jsonb_each(p_counts) union select item_id from public.opname_counts where order_id=doc.id
 ) selected;
 if coalesce(cardinality(ids),0)=0 then raise exception 'Belum ada barang yang dihitung';end if;
 if exists(select 1 from public.opname_order_items where order_id=doc.id) and exists(select 1 from unnest(ids) as selected(item_id) where not exists(select 1 from public.opname_order_items i where i.order_id=doc.id and i.item_id=selected.item_id)) then raise exception 'Hitungan di luar lingkup opname. Periksa perintah asal.';end if;
 perform 1 from public.items where id=any(ids) order by id for share;
 if exists(select 1 from unnest(ids) as selected(item_id) left join public.items i on i.id=selected.item_id where i.id is null or not i.is_active or coalesce(i.item_type,'Persediaan')<>'Persediaan' or i.buy_price<0 or i.sell_price<0 or i.buy_price::text in('NaN','Infinity','-Infinity') or i.sell_price::text in('NaN','Infinity','-Infinity')) then raise exception 'Barang hitungan bukan persediaan aktif atau harganya tidak valid';end if;
 insert into public.stock(warehouse_id,item_id,qty) select wh.id,selected.item_id,0 from unnest(ids) as selected(item_id) order by selected.item_id on conflict(warehouse_id,item_id) do nothing;
 perform 1 from public.stock where warehouse_id=wh.id and item_id=any(ids) order by item_id for update;
 -- CEGAH-SELISIH-SO: hitungan yang BELUM pernah dikunci tidak punya jam hitung. Bila stok barangnya sudah bergerak sejak opname dimulai
 -- (terjual, masuk, atau pindah), sistem tidak boleh menebak hitungan itu dibuat sebelum atau sesudah pergerakan: minta dikunci dulu.
 select string_agg(i.name,', ' order by i.name) into pending
  from unnest(ids) as u(item_id) join public.items i on i.id=u.item_id
  where not exists(select 1 from public.opname_counts c where c.order_id=doc.id and c.item_id=u.item_id)
   and not exists(select 1 from public.opname_count_baselines b where b.order_id=doc.id and b.item_id=u.item_id)
   and exists(select 1 from public.stock_moves m where m.warehouse_id=wh.id and m.item_id=u.item_id and m.created_at>doc.created_at);
 if pending is not null then raise exception 'Barang berikut belum dikunci dan stoknya sudah bergerak (terjual, masuk, atau dipindah) sejak opname dimulai, jadi sistem tidak tahu hitungan itu dibuat sebelum atau sesudah pergerakan: %. Tekan Kunci pada barang tersebut tepat sesudah dihitung, lalu simpan lagi.',left(pending,600);end if;
 -- Child writers already take the parent lock. Read snapshots without child row
 -- locks to avoid inverting concurrent Buka's row -> parent trigger lock order.
 select jsonb_agg(jsonb_build_object('item_id',i.id,'qty_sistem',coalesce(b.qty_sistem,c.qty_sistem,s.qty),'qty_fisik',coalesce(c.qty_fisik,(p_counts->>i.id::text)::numeric),'selisih',coalesce(c.qty_fisik,(p_counts->>i.id::text)::numeric)-coalesce(b.qty_sistem,c.qty_sistem,s.qty),'buy_price',i.buy_price,'sell_price',i.sell_price,'name',i.name,'unit',i.unit) order by i.id)
 into rows from public.items i join public.stock s on s.item_id=i.id and s.warehouse_id=wh.id left join public.opname_counts c on c.item_id=i.id and c.order_id=doc.id left join public.opname_count_baselines b on b.item_id=i.id and b.order_id=doc.id where i.id=any(ids);
 if exists(select 1 from jsonb_to_recordset(rows) as x(qty_sistem numeric,qty_fisik numeric,selisih numeric) where qty_fisik is null or qty_fisik<0 or abs(selisih)>1e9 or qty_sistem::text in('NaN','Infinity','-Infinity') or qty_fisik::text in('NaN','Infinity','-Infinity')) then raise exception 'Snapshot hitungan tidak valid';end if;
 if exists(select 1 from public.stock s where s.warehouse_id=wh.id and s.item_id=any(ids) and (s.qty::text in('NaN','Infinity','-Infinity') or greatest(s.qty,0) is distinct from (select coalesce(sum(l.qty_left),0) from public.stock_layers l where l.warehouse_id=wh.id and l.item_id=s.item_id))) or exists(select 1 from public.stock_layers l where l.warehouse_id=wh.id and l.item_id=any(ids) and (l.unit_cost<0 or l.unit_cost::text in('NaN','Infinity','-Infinity'))) then raise exception 'Saldo/lapisan stok tidak konsisten. Rekonsiliasi sumber diperlukan.';end if;
 -- Selisih dihitung terhadap foto saat dikunci. Bila sesudah dikunci barangnya masih terjual/keluar sampai stok
 -- sekarang lebih kecil dari jumlah yang akan dikurangi, hitungan fisiknya bertentangan dengan transaksi -> hitung ulang.
 select string_agg(format('%s (dihitung %s, stok saat dikunci %s, sejak itu berubah %s, stok sekarang %s)',x.name,trim_scale(x.qty_fisik),trim_scale(x.qty_sistem),trim_scale(s.qty-x.qty_sistem),trim_scale(s.qty)),'; ' order by x.name)
  into recount from jsonb_to_recordset(rows) as x(item_id uuid,qty_sistem numeric,qty_fisik numeric,selisih numeric,name text)
  join public.stock s on s.warehouse_id=wh.id and s.item_id=x.item_id where x.selisih<0 and s.qty<-x.selisih;
 if recount is not null then raise exception 'Hitungan barang berikut perlu diulang karena sesudah dihitung barangnya masih terjual/keluar, jadi stok sistem sekarang lebih kecil dari jumlah yang mau dikurangi: %. Hitungan harus sama dengan isi rak PADA SAAT barang pertama kali dikunci (isi rak sekarang ditambah yang sudah terjual sejak itu), bukan isi rak sekarang. Bila hitungan pertama keliru: Buka kunci barang tersebut, isi hitungan yang benar, lalu simpan lagi. Bila barangnya memang kurang: Buka kunci tanpa mengisi ulang, simpan sisanya, lalu catat kekurangannya lewat Penyesuaian Persediaan.',recount;end if;
 -- CEGAH-SELISIH-SO: barang yang stoknya sudah bergerak sejak foto baseline (dihitung otomatis; selisih tetap = hitungan - foto).
 select coalesce(jsonb_agg(jsonb_build_object('item_id',x.item_id,'name',x.name,'qty_sistem',x.qty_sistem,'stok_sekarang',s.qty,'gerak',s.qty-x.qty_sistem) order by x.name,x.item_id),'[]'::jsonb) into moved
  from jsonb_to_recordset(rows) as x(item_id uuid,qty_sistem numeric,name text) join public.stock s on s.warehouse_id=wh.id and s.item_id=x.item_id where s.qty is distinct from x.qty_sistem;
 ref:=public.opname_posting_number('OPR',p_tanggal);
 insert into public.opname_results(id,no_hasil,order_id,tanggal,created_by) values(result_id,ref,doc.id,p_tanggal,auth.uid());
 insert into public.opname_result_items(result_id,item_id,qty_sistem,qty_fisik,selisih) select result_id,item_id,qty_sistem,qty_fisik,selisih from jsonb_to_recordset(rows) as x(item_id uuid,qty_sistem numeric,qty_fisik numeric,selisih numeric);
 insert into public.opname_counts(order_id,item_id,qty_sistem,qty_fisik,locked_by) select doc.id,item_id,qty_sistem,qty_fisik,auth.uid() from jsonb_to_recordset(rows) as x(item_id uuid,qty_sistem numeric,qty_fisik numeric) on conflict(order_id,item_id) do nothing;
 for r in select * from jsonb_to_recordset(rows) as x(item_id uuid,qty_sistem numeric,qty_fisik numeric,selisih numeric,buy_price numeric,sell_price numeric,name text,unit text) order by item_id loop
  select qty into before_qty from public.stock where warehouse_id=wh.id and item_id=r.item_id;
  if r.selisih>0 then
   -- SO-SURPLUS-HPP: selisih lebih dinilai HPP rata-rata barang di gudang ini (bukan harga beli master yang sering 0).
   select c.unit_cost,c.source into sur_cost,sur_src from public.opname_surplus_cost(wh.id,r.item_id,r.buy_price) c;
   perform public.stock_in_fifo(wh.id,r.item_id,r.selisih,sur_cost,'opname',ref,p_tanggal,null);
   gain:=gain+round(r.selisih*sur_cost,2);
   scost:=scost||jsonb_build_object(r.item_id::text,jsonb_build_object('cost',sur_cost,'source',sur_src));
   if sur_cost=0 then unpriced:=unpriced||jsonb_build_array(jsonb_build_object('item_id',r.item_id,'name',r.name,'qty',r.selisih));end if;
  elsif r.selisih<0 then
   issued:=public.issue_stock_document_recorded('opname',result_id,r.item_id);
   cost:=(issued->>'cost')::numeric;
   if cost is null or cost<0 or cost::text in('NaN','Infinity','-Infinity') then raise exception 'Biaya pengeluaran opname tidak valid';end if;
   if cost=0 then raise exception 'Harga modal barang % belum ada (stok, riwayat pembelian, dan harga beli master semuanya 0). Isi harga beli barang ini dulu, lalu posting ulang opname.',r.name;end if;
   loss:=loss+cost;
  end if;
  select qty into after_qty from public.stock where warehouse_id=wh.id and item_id=r.item_id;
  if after_qty is distinct from before_qty+r.selisih then raise exception 'Rekonsiliasi kuantitas opname gagal';end if;
 end loop;
 -- I02 (28 Okt 2026): satu kebijakan untuk semua cabang (toko & klinik).
 -- SO-SURPLUS-HPP: SATU jurnal neto per dokumen. Kurang = Dr Beban Selisih Stok (720010) / Cr Persediaan;
 -- lebih (HPP rata-rata) = Dr Persediaan / Cr 720010 sebesar selisih kurang yang ada dulu (mengurangi beban),
 -- sisanya (lebih > kurang) = Cr Pendapatan Lain-lain (810004). Nilai kotor tetap terbaca di garis jurnal.
 if gain>0 or loss>0 then
  offset_amt:=least(gain,loss);
  je:=array_append(je,public.opname_posting_journal(p_tanggal,wh.branch_id,'opname',ref,
   case when gain>0 and loss>0 then 'Selisih stok opname '||ref||' ('||doc.no_opname||'): kurang Rp '||trim_scale(round(loss,2))::text||', lebih Rp '||trim_scale(round(gain,2))::text||', neto '||case when loss>=gain then 'kurang' else 'lebih' end||' Rp '||trim_scale(abs(round(loss-gain,2)))::text
        when loss>0 then 'Selisih kurang stok opname '||ref||' ('||doc.no_opname||')'
        else 'Selisih lebih stok opname '||ref||' ('||doc.no_opname||')' end,
   (case when loss>0 then jsonb_build_array(jsonb_build_object('code',acc_variance,'debit',loss,'credit',0),jsonb_build_object('code',acc_inventory,'debit',0,'credit',loss)) else '[]'::jsonb end)
   ||(case when gain>0 then jsonb_build_array(jsonb_build_object('code',acc_inventory,'debit',gain,'credit',0),jsonb_build_object('code',acc_variance,'debit',0,'credit',offset_amt),jsonb_build_object('code',acc_gain,'debit',0,'credit',gain-offset_amt)) else '[]'::jsonb end)));
 end if;
 if (select coalesce(sum(l.debit-l.credit),0) from public.journal_lines l join public.coa_accounts a on a.id=l.account_id where l.entry_id=any(je) and a.code=acc_inventory) is distinct from gain-loss then raise exception 'Rekonsiliasi nilai jurnal persediaan gagal';end if;
 -- Foto baris untuk laporan harga: baris lebih membawa HPP yang benar-benar dipakai (harga master disimpan terpisah).
 select coalesce(jsonb_agg(case when (e->>'selisih')::numeric>0 then e||jsonb_build_object('master_buy_price',e->'buy_price','buy_price',(scost->(e->>'item_id')->>'cost')::numeric,'surplus_cost_source',scost->(e->>'item_id')->>'source') else e end order by ord),'[]'::jsonb)
  into rows from jsonb_array_elements(rows) with ordinality t(e,ord);
 receipt:=jsonb_build_object('result_id',result_id,'no_hasil',ref,'tanggal',p_tanggal,'no_faktur',invoice_no,'journal_ids',to_jsonb(je),'counted_items',cardinality(ids),'already_posted',false,
  'shortage_value',round(loss,2),'surplus_value',round(gain,2),'surplus_offset',round(offset_amt,2),'net_variance',round(loss-gain,2),'surplus_unpriced',unpriced,'bergerak_sejak_hitung',jsonb_array_length(moved));
 insert into public.opname_posting_receipts(order_id,result_id,actor_id,payload,receipt,source_snapshot,journal_ids) values(doc.id,result_id,auth.uid(),payload,receipt,jsonb_build_object('order',to_jsonb(doc),'rows',rows,'warehouse_policy','variance-loss-expense-gain-income','variance_account',acc_variance,'gain_account',acc_gain,'gain_cost',gain,'loss_cost',loss,'gain_offset',offset_amt,'net_variance',loss-gain,'surplus_rule','hpp-rata-rata-v1','surplus_unpriced',unpriced,'invoice_value',0,'baseline_rule','kunci-pertama-v1','sejak_hitung',moved),je);
 update public.opname_orders set status='Selesai' where id=doc.id;
 return receipt;
end$function$;

CREATE OR REPLACE FUNCTION public.capture_opname_price_report()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_wh public.warehouses%rowtype; v_order public.opname_orders%rowtype;
 v_item record; v_stock numeric; v_avg numeric; v_layer_qty numeric; v_layer_value numeric;
 v_issue_cost numeric; v_unpriced boolean; v_sale numeric; v_code text; v_rows jsonb:='[]'; v_method text;
 v_label text; v_unit numeric; v_after_value numeric;
begin
 select * into v_order from public.opname_orders where id=new.order_id;
 select * into v_wh from public.warehouses where id=v_order.warehouse_id;
 if v_order.id is null or v_wh.id is null or new.result_id is null
  or not exists(select 1 from public.opname_results r where r.id=new.result_id and r.order_id=new.order_id)
  or jsonb_typeof(new.source_snapshot->'rows') is distinct from 'array'
  or jsonb_array_length(new.source_snapshot->'rows')=0 then
  raise exception 'Snapshot sumber opname belum lengkap';end if;
 select method into v_method from public.inventory_costing_settings where id=true;
 if v_method not in ('fifo','moving_average') or v_method is null then raise exception 'Metode biaya opname tidak tersedia';end if;
 v_label:=case when v_method='fifo' then 'FIFO' else 'average' end;
 for v_item in
  select * from jsonb_to_recordset(new.source_snapshot->'rows') as x(
   item_id uuid,qty_sistem numeric,qty_fisik numeric,selisih numeric,
   buy_price numeric,sell_price numeric,name text,unit text)
 loop
  if v_item.item_id is null or v_item.qty_sistem is null or v_item.qty_fisik is null
   or v_item.selisih is null or v_item.unit is null or v_item.buy_price is null
   or v_item.sell_price is null or v_item.selisih is distinct from v_item.qty_fisik-v_item.qty_sistem
   or v_item.buy_price<0 or v_item.sell_price<0
   or v_item.qty_sistem::text in ('NaN','Infinity','-Infinity')
   or v_item.qty_fisik::text in ('NaN','Infinity','-Infinity')
   or v_item.selisih::text in ('NaN','Infinity','-Infinity')
   or v_item.buy_price::text in ('NaN','Infinity','-Infinity')
   or v_item.sell_price::text in ('NaN','Infinity','-Infinity') then
   raise exception 'Baris harga opname tidak lengkap';end if;
  select s.qty,s.average_cost into v_stock,v_avg from public.stock s
   where s.warehouse_id=v_wh.id and s.item_id=v_item.item_id;
  select coalesce(sum(l.qty_left),0),coalesce(sum(l.qty_left*l.unit_cost),0)
   into v_layer_qty,v_layer_value from public.stock_layers l
   where l.warehouse_id=v_wh.id and l.item_id=v_item.item_id;
  if v_stock is null or greatest(v_stock,0) is distinct from v_layer_qty
   or v_layer_value<0 or v_stock::text in ('NaN','Infinity','-Infinity')
   or v_layer_qty::text in ('NaN','Infinity','-Infinity')
   or v_layer_value::text in ('NaN','Infinity','-Infinity') then
   raise exception 'Nilai lapisan opname tidak konsisten';end if;
  v_issue_cost:=null;v_unpriced:=false;
  if v_item.selisih<0 then
   select (p.result->>'cost')::numeric,
    exists(select 1 from jsonb_array_elements(p.takes) t where (t->>'unit_cost')::numeric=0)
    into v_issue_cost,v_unpriced
    from public.stock_document_issue_proofs p
    where p.kind='opname' and p.document_id=new.result_id and p.item_id=v_item.item_id;
   if v_issue_cost is null or v_issue_cost<0
    or v_issue_cost::text in ('NaN','Infinity','-Infinity') then
    raise exception 'HPP % selisih opname belum lengkap',v_label;end if;
  end if;
  select coalesce((select bp.sell_price from public.item_branch_prices bp
    where bp.item_id=v_item.item_id and bp.branch_id=v_wh.branch_id and bp.unit=v_item.unit),
   v_item.sell_price) into v_sale;
  select code into v_code from public.items where id=v_item.item_id;
  if v_sale is null or v_sale<0 or v_sale::text in ('NaN','Infinity','-Infinity') then
   raise exception 'Harga jual cabang opname tidak valid';end if;
  if v_code is null then raise exception 'Kode barang opname tidak tersedia';end if;
  -- Nilai/modal stok setelah posting: FIFO = nilai lapisan; average = qty x harga pokok average.
  v_after_value:=case when v_stock<0 then null when v_method='fifo' then v_layer_value
   when v_stock=0 then 0 when v_avg is not null then v_stock*v_avg else null end;
  v_unit:=case when v_item.selisih<0 then v_issue_cost/(-v_item.selisih)
   when v_item.selisih>0 then v_item.buy_price
   when v_stock>0 and v_after_value is not null then v_after_value/v_stock else null end;
  v_rows:=v_rows||jsonb_build_array(jsonb_build_object(
   'item_id',v_item.item_id,'code',v_code,'name',v_item.name,'unit',v_item.unit,
   'qty_sistem',v_item.qty_sistem,'qty_fisik',v_item.qty_fisik,'selisih',v_item.selisih,
   'qty_stok_setelah',v_stock,'nilai_lapisan_setelah',v_after_value::text,
   'modal_satuan',v_unit::text,
   'sumber_modal',case when v_item.selisih<0 then 'HPP '||v_label||' selisih keluar per unit'
     when v_item.selisih>0 then 'HPP rata-rata (selisih lebih) yang dijurnal per unit'
     when v_stock<0 then 'Stok negatif; modal '||case when v_method='fifo' then 'lapisan FIFO' else 'average' end||' tidak tersedia'
     when v_unit is null then 'Tidak tersedia'
     when v_method='fifo' then 'Rata-rata nilai lapisan FIFO setelah posting'
     else 'Harga pokok average setelah posting' end,
   'hpp_selisih_keluar',v_issue_cost::text,
   'nilai_selisih_modal',case when v_item.selisih<0 then (-v_issue_cost)::text
     when v_item.selisih>0 then (v_item.selisih*v_item.buy_price)::text else '0' end,
   'sumber_nilai_modal',case when v_item.selisih<0 then 'HPP '||v_label||' keluar yang dijurnal'
       ||case when v_method='fifo' and v_unpriced then ' (stok tanpa harga dinilai harga beli terakhir)' else '' end
     when v_item.selisih>0 then 'HPP rata-rata stok masuk yang dijurnal'
     else 'Tidak ada selisih' end,
   'harga_jual_cabang',v_sale::text,'nilai_selisih_jual',(v_item.selisih*v_sale)::text));
 end loop;
 new.source_snapshot:=jsonb_set(new.source_snapshot,'{price_report}',jsonb_build_object(
  'version',1,'method',v_method,'branch_id',v_wh.branch_id,'warehouse_id',v_wh.id,
  'scope',case when exists(select 1 from public.opname_order_items where order_id=new.order_id)
   then 'Sebagian' else 'Seluruh' end,'rows',v_rows));
 return new;
end $function$;

CREATE OR REPLACE FUNCTION public.opname_selisih_langsung(p_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '8s'
AS $function$
declare
 g record; v_doc public.opname_orders%rowtype; v_wh public.warehouses%rowtype;
 v_partial boolean; v_method text; v_avg boolean;
 v_today date:=(now() at time zone 'Asia/Jakarta')::date;
 v_sales text:='^(sale|sales-|wholesale|retur-jual|retur-klinik|klinik|pesanan-selesai)';
 v_rows jsonb; v_sum jsonb; v_alasan jsonb:='[]'::jsonb; v_stok_nol bigint; v_br_aktif boolean; v_hasil_lama boolean;
begin
 perform admin_online_private.deny_admin_online();
 select * into g from public.opname_selisih_gerbang(p_order_id);
 select * into v_doc from public.opname_orders o where o.id=p_order_id;
 select * into v_wh from public.warehouses w where w.id=g.wh;
 if v_doc.id is null or v_wh.id is null then raise exception 'Akses selisih opname ditolak' using errcode='42501';end if;
 if v_doc.status::text<>'Terbuka' then
  raise exception 'OPNAME_SELISIH_BUKAN_TERBUKA: SO ini sudah % . Angka perkiraan hanya untuk SO yang masih terbuka; lihat Laporan Hasil Opname untuk angka yang dijurnal.',v_doc.status::text using errcode='P0001';end if;
 select c.method into v_method from public.inventory_costing_settings c where c.id;
 v_avg:=coalesce(v_method='moving_average',false);
 v_partial:=exists(select 1 from public.opname_order_items x where x.order_id=v_doc.id);
 select count(*) into v_stok_nol from public.stock s join public.items i on i.id=s.item_id
  where not v_partial and s.warehouse_id=v_wh.id and s.qty=0 and i.is_active and coalesce(i.item_type,'Persediaan')='Persediaan'
   and (not g.saring or g.semua or coalesce(i.category_id=any(g.kategori),false))
   and not exists(select 1 from public.opname_counts c where c.order_id=v_doc.id and c.item_id=s.item_id);

 with
 cnt as (
  select c.item_id,c.qty_fisik,coalesce(b.qty_sistem,c.qty_sistem) qty_sistem,coalesce(b.first_locked_at,c.locked_at) first_lock
  from public.opname_counts c left join public.opname_count_baselines b on b.order_id=c.order_id and b.item_id=c.item_id
  where c.order_id=v_doc.id),
 scope as (select x.item_id from public.opname_order_items x where x.order_id=v_doc.id),
 stk as (select s.item_id,s.qty from public.stock s where s.warehouse_id=v_wh.id),
 cand as (
  select cnt.item_id from cnt
  union select scope.item_id from scope
  union select s.item_id from stk s join public.items i on i.id=s.item_id
   where not v_partial and s.qty<>0 and i.is_active and coalesce(i.item_type,'Persediaan')='Persediaan'),
 base as (
  select i.id item_id,i.code,i.name,i.unit,i.is_active,i.item_type,i.buy_price,i.sell_price,
   cnt.qty_fisik,cnt.qty_sistem,cnt.first_lock,(cnt.item_id is not null) counted,(sc.item_id is not null) in_scope,
   coalesce(st.qty,0) stok,
   coalesce((select bp.sell_price from public.item_branch_prices bp where bp.item_id=i.id and bp.branch_id=v_wh.branch_id and bp.unit=i.unit),i.sell_price) harga_jual
  from cand join public.items i on i.id=cand.item_id
  left join cnt on cnt.item_id=i.id left join stk st on st.item_id=i.id left join scope sc on sc.item_id=i.id
  where not g.saring or g.semua or coalesce(i.category_id=any(g.kategori),false)),
 ln as (
  select b.*,case when b.counted then b.qty_fisik-b.qty_sistem end selisih,
   case when b.counted and b.qty_fisik-b.qty_sistem<0 then b.qty_sistem-b.qty_fisik end need
  from base b),
 lay as (
  select n.item_id,n.need,l.unit_cost,l.qty_left,
   sum(l.qty_left) over w - l.qty_left cum_before,row_number() over w rn
  from ln n join public.stock_layers l on l.warehouse_id=v_wh.id and l.item_id=n.item_id and l.qty_left>0
  where n.need is not null and not v_avg
  window w as (partition by n.item_id order by l.exp_date nulls last,l.tanggal,l.created_at,l.id)),
 tk as (select item_id,need,unit_cost,rn,least(qty_left,greatest(need-cum_before,0)) t from lay),
 fifo as (
  select item_id,sum(t) taken,sum(t*unit_cost) base_cost,coalesce(sum(t) filter (where unit_cost=0),0) unpriced,
   (array_agg(unit_cost order by rn desc) filter (where t>0 and unit_cost>0))[1] last_pos
  from tk group by item_id),
 kv as (
  select n.item_id,n.need,n.buy_price,coalesce(f.taken,0) taken,coalesce(f.base_cost,0) base_cost,coalesce(f.unpriced,0) unpriced,f.last_pos,
   greatest(n.need-coalesce(f.taken,0),0) shortfall
  from ln n left join fifo f on f.item_id=n.item_id where n.need is not null),
 nk as (select k.item_id from kv k where not v_avg and k.last_pos is null and (k.shortfall>0 or k.unpriced>0)),
 kn as (
  select distinct on (x.item_id) x.item_id,x.unit_cost from (
   select l.item_id,l.unit_cost,l.tanggal,l.created_at,0 priority,l.id,l.source,l.source_ref from public.stock_layers l
    where l.warehouse_id=v_wh.id and l.item_id in(select item_id from nk) and l.unit_cost>0 and l.tanggal<=v_today and not public.stock_layer_cost_was_reversed(l.id)
   union all
   select m.item_id,m.unit_cost,m.tanggal,m.created_at,1 priority,m.id,m.source,m.source_ref from public.stock_moves m
    where m.warehouse_id=v_wh.id and m.item_id in(select item_id from nk) and m.qty>0 and m.unit_cost>0 and m.tanggal<=v_today
     and m.source not in('sale-void','purchase-invoice-void') and not public.stock_move_cost_was_reversed(m.id)
  ) x
  where not exists(select 1 from public.purchase_invoices pi where x.source='faktur-langsung' and pi.no_faktur=x.source_ref and pi.voided_at is not null)
  order by x.item_id,x.tanggal desc,x.created_at desc,x.priority,x.id desc),
 kc as (
  select k.*,kn.unit_cost known_cost,
   case when v_avg then public.inventory_effective_unit_cost(v_wh.id,k.item_id) end avg_unit
  from kv k left join kn on kn.item_id=k.item_id),
 kcost as (
  select c.item_id,
   case when v_avg then c.need*coalesce(c.avg_unit,0)
    else c.base_cost+(c.shortfall+c.unpriced)*coalesce(case when c.shortfall>0 or c.unpriced>0 then coalesce(c.last_pos,c.known_cost,nullif(greatest(coalesce(c.buy_price,0),0),0)) end,0) end cost,
   case when v_avg then 'HPP rata-rata bergerak gudang'
    when c.shortfall>0 then 'FIFO lapisan; kekurangan lapisan ditaksir biaya terakhir yang diketahui'
    when c.unpriced>0 then 'FIFO lapisan; lapisan Rp0 ditaksir biaya terakhir yang diketahui'
    else 'FIFO lapisan gudang' end sumber
  from kc c),
 sv0 as (
  select n.item_id,round(sum(l.qty_left*l.unit_cost)/sum(l.qty_left),6) unit_cost from ln n
  join public.stock_layers l on l.warehouse_id=v_wh.id and l.item_id=n.item_id and l.qty_left>0 and l.unit_cost>0 and not public.stock_layer_cost_was_reversed(l.id)
  where n.selisih>0 and not v_avg group by n.item_id having sum(l.qty_left*l.unit_cost)/sum(l.qty_left)>0),
 sv as (
  select n.item_id,coalesce(s0.unit_cost,(c.j->>'unit_cost')::numeric) unit_cost,case when s0.unit_cost is not null then 'HPP rata-rata lapisan gudang' else c.j->>'source' end source
  from ln n left join sv0 s0 on s0.item_id=n.item_id
  left join lateral (select case when s0.unit_cost is null then (select to_jsonb(f) from public.opname_surplus_cost(v_wh.id,n.item_id,n.buy_price) f) end j) c on true
  where n.selisih>0),
 mv as (
  select m.item_id,
   coalesce(-sum(m.qty) filter (where m.source ~ v_sales),0) terjual,
   coalesce(sum(m.qty) filter (where m.qty>0 and m.source !~ v_sales),0) masuk,
   coalesce(-sum(m.qty) filter (where m.qty<0 and m.source !~ v_sales),0) keluar_lain
  from cnt join public.stock_moves m on m.warehouse_id=v_wh.id and m.item_id=cnt.item_id and m.created_at>cnt.first_lock
  group by m.item_id),
 lv as (
  select l.item_id,sum(l.qty_left*l.unit_cost) v from public.stock_layers l
  join ln n on n.item_id=l.item_id and not n.counted
  where l.warehouse_id=v_wh.id and l.qty_left>0 group by l.item_id),
 lbad as (select distinct l8.item_id from public.stock_layers l8 where l8.warehouse_id=v_wh.id and (l8.unit_cost<0 or l8.unit_cost::text in('NaN','Infinity','-Infinity'))),
 fin as (
  select n.item_id,n.code,n.name,n.unit,n.counted,n.stok,n.qty_sistem,n.qty_fisik,n.selisih,n.need,n.harga_jual,n.first_lock,
   case when n.selisih<0 then 'kurang' when n.selisih>0 then 'lebih' when n.selisih=0 then 'sama' end arah,
   case when n.selisih<0 then kcost.cost/n.need when n.selisih>0 then sv.unit_cost end hpp_unit,
   case when n.selisih<0 then kcost.sumber when n.selisih>0 then sv.source end hpp_sumber,
   case when n.selisih<0 then -kcost.cost when n.selisih>0 then round(n.selisih*sv.unit_cost,2) when n.selisih=0 then 0 end nilai_hpp,
   case when n.counted then n.selisih*n.harga_jual end nilai_jual,
   case when not n.counted then coalesce(lv.v,0) end potensi_hpp,
   case when not n.counted then greatest(n.stok,0)*n.harga_jual end potensi_jual,
   case when n.counted then n.stok-n.qty_sistem end bergerak,
   case when n.counted then coalesce(mv.terjual,0) end terjual,
   case when n.counted then coalesce(mv.masuk,0) end masuk,
   case when n.counted then coalesce(mv.keluar_lain,0) end keluar_lain,
   case when n.selisih<0 then coalesce(kcost.cost,0)=0 when n.selisih>0 then coalesce(sv.unit_cost,0)=0
        when n.selisih=0 then false else n.stok>0 and coalesce(lv.v,0)=0 end flag_hpp_kosong,
   coalesce(n.selisih<0 and n.stok<n.need,false) flag_perlu_ulang,
   coalesce(n.counted and v_partial and not n.in_scope,false) flag_di_luar_lingkup,
   coalesce(n.counted and (not n.is_active or coalesce(n.item_type,'Persediaan')<>'Persediaan' or n.buy_price<0 or n.sell_price<0),false) flag_tidak_valid,
   -- penegak posting: saldo stok harus = jumlah sisa lapisan (stok minus = 0 lapisan) dan tidak ada biaya lapisan minus (penegak posting 'Saldo/lapisan stok tidak konsisten')
   coalesce(n.counted and (exists(select 1 from public.stock s9 where s9.warehouse_id=v_wh.id and s9.item_id=n.item_id and (s9.qty::text in('NaN','Infinity','-Infinity') or greatest(s9.qty,0) is distinct from (select coalesce(sum(l9.qty_left),0) from public.stock_layers l9 where l9.warehouse_id=v_wh.id and l9.item_id=s9.item_id and l9.qty_left>0))) or n.item_id in(select lbad.item_id from lbad)),false) flag_saldo_tak_konsisten
  from ln n left join kcost on kcost.item_id=n.item_id left join sv on sv.item_id=n.item_id left join mv on mv.item_id=n.item_id left join lv on lv.item_id=n.item_id)
 select
  (select coalesce(jsonb_agg(jsonb_build_object(
    'item_id',f.item_id,'kode',f.code,'nama',f.name,'satuan',f.unit,'belum_dihitung',not f.counted,'arah',f.arah,
    'qty_sistem_saat_kunci',f.qty_sistem,'qty_hitung',f.qty_fisik,'selisih_qty',f.selisih,'stok_sekarang',f.stok,
    'bergerak_sejak_kunci',f.bergerak,'terjual_sejak_kunci',f.terjual,'masuk_sejak_kunci',f.masuk,'keluar_lain_sejak_kunci',f.keluar_lain,
    'kunci_pertama_at',case when f.counted then f.first_lock end,
    'hpp_satuan_estimasi',f.hpp_unit,'hpp_sumber',f.hpp_sumber,'nilai_hpp_estimasi',f.nilai_hpp,
    'harga_jual',f.harga_jual,'nilai_jual',f.nilai_jual,'potensi_nilai_hpp',f.potensi_hpp,'potensi_nilai_jual',f.potensi_jual,
    'flag_hpp_kosong',f.flag_hpp_kosong,'flag_perlu_ulang',f.flag_perlu_ulang,'flag_di_luar_lingkup',f.flag_di_luar_lingkup,'flag_barang_tidak_valid',f.flag_tidak_valid,'flag_saldo_tak_konsisten',f.flag_saldo_tak_konsisten)
    order by (not f.counted),f.code collate "C",f.item_id),'[]'::jsonb) from fin f),
  (select jsonb_build_object(
    'jumlah_dihitung',count(*) filter (where f.counted),
    'jumlah_kurang',count(*) filter (where f.selisih<0),'jumlah_lebih',count(*) filter (where f.selisih>0),'jumlah_sama',count(*) filter (where f.selisih=0),
    'jumlah_belum_dihitung',count(*) filter (where not f.counted),
    'minus_qty',coalesce(sum(f.need) filter (where f.selisih<0),0),
    'minus_hpp',round(coalesce(sum(-f.nilai_hpp) filter (where f.selisih<0),0),2),
    'minus_jual',round(coalesce(sum(-f.nilai_jual) filter (where f.selisih<0),0),2),
    'plus_qty',coalesce(sum(f.selisih) filter (where f.selisih>0),0),
    'plus_hpp',round(coalesce(sum(f.nilai_hpp) filter (where f.selisih>0),0),2),
    'plus_jual',round(coalesce(sum(f.nilai_jual) filter (where f.selisih>0),0),2),
    'neto_qty',coalesce(sum(f.selisih) filter (where f.counted),0),
    'neto_hpp',round(coalesce(sum(f.nilai_hpp) filter (where f.counted),0),2),
    'neto_jual',round(coalesce(sum(f.nilai_jual) filter (where f.counted),0),2),
    'terjual_sejak_kunci_qty',coalesce(sum(f.terjual) filter (where f.counted),0),
    'masuk_sejak_kunci_qty',coalesce(sum(f.masuk) filter (where f.counted),0),
    'keluar_lain_sejak_kunci_qty',coalesce(sum(f.keluar_lain) filter (where f.counted),0),
    'jumlah_bergerak_sejak_kunci',count(*) filter (where f.counted and f.bergerak<>0),
    'belum_dihitung_qty',coalesce(sum(greatest(f.stok,0)) filter (where not f.counted),0),
    'belum_dihitung_potensi_hpp',round(coalesce(sum(f.potensi_hpp) filter (where not f.counted),0),2),
    'belum_dihitung_potensi_jual',round(coalesce(sum(f.potensi_jual) filter (where not f.counted),0),2),
    'jumlah_hpp_kosong_kurang',count(*) filter (where f.selisih<0 and f.flag_hpp_kosong),
    'jumlah_hpp_kosong_lebih',count(*) filter (where f.selisih>0 and f.flag_hpp_kosong),
    'jumlah_hpp_kosong_belum_dihitung',count(*) filter (where not f.counted and f.flag_hpp_kosong),
    'jumlah_perlu_ulang',count(*) filter (where f.flag_perlu_ulang),
    'jumlah_di_luar_lingkup',count(*) filter (where f.flag_di_luar_lingkup),
    'jumlah_barang_tidak_valid',count(*) filter (where f.flag_tidak_valid),
    'jumlah_saldo_tak_konsisten',count(*) filter (where f.flag_saldo_tak_konsisten)) from fin f)
 into v_rows,v_sum;

 if (v_sum->>'jumlah_dihitung')::int=0 then v_alasan:=v_alasan||to_jsonb('Belum ada barang yang dihitung'::text);end if;
 if (v_sum->>'jumlah_hpp_kosong_kurang')::int>0 then v_alasan:=v_alasan||to_jsonb('Harga modal barang kurang belum ada (posting menolak)'::text);end if;
 if (v_sum->>'jumlah_perlu_ulang')::int>0 then v_alasan:=v_alasan||to_jsonb('Hitungan bertentangan dengan transaksi sesudah kunci (perlu diulang)'::text);end if;
 if (v_sum->>'jumlah_di_luar_lingkup')::int>0 then v_alasan:=v_alasan||to_jsonb('Ada hitungan di luar daftar barang SO sebagian'::text);end if;
 if (v_sum->>'jumlah_barang_tidak_valid')::int>0 then v_alasan:=v_alasan||to_jsonb('Ada barang nonaktif / bukan persediaan / harga tidak valid'::text);end if;
 if (v_sum->>'jumlah_saldo_tak_konsisten')::int>0 then v_alasan:=v_alasan||to_jsonb('Saldo stok tidak sama dengan jumlah lapisan stok pada barang yang dihitung (posting menolak; rekonsiliasi sumber dahulu)'::text);end if;
 select b.is_active into v_br_aktif from public.branches b where b.id=v_wh.branch_id;
 if not coalesce(v_wh.is_active,false) then v_alasan:=v_alasan||to_jsonb('Gudang SO ini tidak aktif (posting menolak)'::text);end if;
 if not coalesce(v_br_aktif,false) then v_alasan:=v_alasan||to_jsonb('Cabang SO ini tidak aktif (posting menolak)'::text);end if;
 v_hasil_lama:=exists(select 1 from public.opname_results r where r.order_id=v_doc.id);
 if v_hasil_lama then v_alasan:=v_alasan||to_jsonb('SO ini sudah punya hasil/posting parsial lama (posting menolak; rekonsiliasi hasil asal)'::text);end if;

 return jsonb_build_object('versi',1,
  'ringkasan',v_sum||jsonb_build_object(
   'cakupan',case when v_partial then 'sebagian' else 'global' end,'status',v_doc.status::text,'order_id',v_doc.id,'no_opname',v_doc.no_opname,
   'tanggal_mulai',v_doc.tanggal_mulai,'gudang_id',v_wh.id,'gudang',v_wh.name,'cabang_id',v_wh.branch_id,'metode_biaya',v_method,
   'dihitung_pada',now(),'perkiraan',true,'peran_lihat',g.kelas,'disaring_petugas',g.saring,
   'catatan','PERKIRAAN: nilai HPP dihitung dari lapisan stok saat ini dengan aturan penilaian posting, memakai tanggal HARI INI; posting bertanggal lain dapat memberi biaya berbeda atau ditolak. Angka final = kuitansi saat SO diposting. Belum dihitung tidak dianggap nol. Daftar alasan penolakan posting tidak lengkap (mis. periode tutup buku tidak diperiksa).',
   'jumlah_belum_dihitung_stok_nol',v_stok_nol,
   'posting_akan_ditolak',jsonb_array_length(v_alasan)>0,'alasan_posting_ditolak',v_alasan),
  'baris',v_rows);
end$function$;

drop function if exists public.read_opname_tanpa_harga(uuid);

revoke all on function public.post_opname_atomic(uuid,date,jsonb) from public,anon,service_role;
grant execute on function public.post_opname_atomic(uuid,date,jsonb) to authenticated;

do $rb$ begin
 if md5(pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure)) <> '0043c6c343ed5c0dc6e7fc07c1cc1ce9' then raise exception 'SO_KURANG_TANPA_HPP_ROLLBACK: definisi post_opname_atomic(uuid,date,jsonb) tidak sama dengan yang sebelumnya'; end if;
 if md5(pg_get_functiondef('public.capture_opname_price_report()'::regprocedure)) <> 'd9308b8a4450d925df1e52d599f08e37' then raise exception 'SO_KURANG_TANPA_HPP_ROLLBACK: definisi capture_opname_price_report() tidak sama dengan yang sebelumnya'; end if;
 if md5(pg_get_functiondef('public.opname_selisih_langsung(uuid)'::regprocedure)) <> '961e16e578fc9865e954dcb9c115bb05' then raise exception 'SO_KURANG_TANPA_HPP_ROLLBACK: definisi opname_selisih_langsung(uuid) tidak sama dengan yang sebelumnya'; end if;
 if to_regprocedure('public.read_opname_tanpa_harga(uuid)') is not null then raise exception 'SO_KURANG_TANPA_HPP_ROLLBACK: read_opname_tanpa_harga masih ada'; end if;
end $rb$;
