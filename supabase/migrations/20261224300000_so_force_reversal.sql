-- SO-FORCE-REVERSAL (Andri 4 Des 2026: 'SEMUA SO BIAR STOK NYA KEMBALI KE SEBELUM DI HITUNG ... mau ada penjualan atau tidak').
-- Apply as ONE transaction (file tanpa begin/commit sendiri). Hanya TAMBAHAN: 1 tabel audit baru + 5 fungsi baru (3 menyentuh data, 2 pembantu hitung); tidak ada fungsi/trigger/policy lama diubah.
--
-- reverse_opname_line_force(p_result_id, p_lines, p_reason, p_request_key, p_acc_sha, p_dry) membalik baris SO tertahan (selisih efektif <> 0) per baris,
-- walau barangnya sudah terjual/dipakai/dipindah sesudah SO, dan walau stok jadi minus. Hanya OWNER aktif (stock_correction_access), hanya FIFO.
--
-- ATURAN INTI
--  1. Daftar baris yang boleh disentuh = p_lines (hasil ACC). Tiap entri: item_id, cls (a/b/c/d), selisih, stock_after, value. p_acc_sha = sha256 kanonik
--     daftar itu (opname_force_doc_sha); baris di luar daftar tidak pernah disentuh; baris yang sejak dry-run berubah (selisih, kelas LEBIH BERAT, stok
--     di bawah batas ACC, nilai) DILEWATI dan dilaporkan (tidak pernah diam-diam).
--  2. Lapisan = max(stok, 0) dipertahankan: unit yang dikeluarkan dari lapisan x = min(max(stok,0), selisih lebih). Lapisan hasil SO dipakai dulu, sisanya
--     lapisan lain menurut urutan FIFO resmi pada biaya lapisan itu sendiri. Sisa N = selisih - x menjadi SALDO MINUS (kelas b/c, hanya bila ACC'd):
--     diberi nilai biaya SO per unit, persis cara mesin menilai stok minus (stock_in_fifo menutup minus dulu tanpa lapisan; pagar jual membaca minus = 0).
--  3. Selisih kurang: qty dikembalikan ke lapisan yang diambil SO (bukti fifo_takes/proof) pada biaya ambilan asli; bila stok sekarang minus, unit pertama
--     menutup minus (tanpa lapisan).
--  4. Jurnal sama dengan correct_stock_document: SCV.* membalik tiap jurnal sumber aktif, SATU SCR.* menggantikan (nilai baris yang tidak dibalik + sisa
--     laba/rugi baris yang dibalik), bertanggal hari ini (Asia/Jakarta), akun hanya 170001/720010/810004. Jurnal/SO/hitungan asli tidak diubah/dihapus.
--  5. Dokumen yang sama dengan barang yang sama pada beberapa SO: baris ditolak bila ada SO LEBIH BARU yang belum dibalik (urutan terbaru -> terlama).
--  6. Idempotensi: kunci so-force-<no_hasil>-<8 hex pertama sidik>; satu baris audit per baris (opname_force_reversal_lines, hanya-tambah).
-- Tidak ada pagar HPP/COST_MISSING/P03/pagar jual yang dilonggarkan: fungsi hanya menulis saldo/lapisan/mutasi/jurnal seperti correct_stock_document.
--
-- ROLLBACK: ROLLBACK.sql (drop 5 fungsi; tabel audit dihapus hanya bila kosong). Koreksi yang sudah tersimpan tetap ada (data).

do $pre$ begin
 if to_regprocedure('public.stock_correction_source(text,uuid)') is null
  or to_regprocedure('public.stock_correction_access(uuid)') is null
  or to_regprocedure('public.correct_stock_document(text,uuid,jsonb,text,text,text)') is null
  or to_regprocedure('public.inventory_is_average()') is null
  or to_regprocedure('public.purchase_payment_period(date,date)') is null
  or to_regprocedure('admin_online_private.deny_admin_online()') is null
  or to_regclass('public.stock_document_corrections') is null
  or to_regclass('public.stock_document_correction_requests') is null
  or to_regclass('public.stock_document_issue_proofs') is null
  or to_regclass('public.opname_variance_charges') is null
  or to_regclass('public.opname_results') is null
 then raise exception 'SO_FORCE_SOURCE_CHANGED: prasyarat tidak lengkap'; end if;
 if md5(pg_get_functiondef('public.stock_correction_source(text,uuid)'::regprocedure)) is distinct from '7501fad7b607e9ea6a8259ebb61bd996'
  or md5(pg_get_functiondef('public.stock_correction_access(uuid)'::regprocedure)) is distinct from 'b3e0e186f9f918740cbf716d10bcd54f'
 then raise exception 'SO_FORCE_SOURCE_CHANGED: definisi sumber koreksi berbeda dari yang ditinjau'; end if;
 if to_regprocedure('public.reverse_opname_line_force(uuid,jsonb,text,text,text,boolean)') is not null
  or to_regprocedure('public.opname_force_run(uuid,jsonb,text,text,boolean)') is not null
  or to_regprocedure('public.opname_force_doc_sha(uuid,jsonb)') is not null
  or to_regprocedure('public.opname_force_eff_diff(uuid,uuid)') is not null
  or to_regclass('public.opname_force_reversal_lines') is not null
 then raise exception 'SO_FORCE_SOURCE_CHANGED: objek sudah ada'; end if;
end $pre$;

-- Audit per baris (hanya-tambah). Tanpa FK ke barang/gudang/hasil (id polos); FK hanya ke koreksi yang tidak pernah dihapus.
create table public.opname_force_reversal_lines (
 id uuid primary key default gen_random_uuid(),
 correction_id uuid not null references public.stock_document_corrections(id),
 result_id uuid not null,
 warehouse_id uuid not null,
 branch_id uuid not null,
 item_id uuid not null,
 cls text not null check (cls in ('a','b','c','d')),
 selisih numeric not null check (selisih <> 0),
 stock_before numeric not null,
 stock_after numeric not null,
 neg_qty numeric not null check (neg_qty >= 0),
 value_old numeric not null,
 value_moved numeric not null,
 value_layers numeric not null,
 value_negative numeric not null check (value_negative >= 0),
 value_residual numeric not null,
 takes jsonb not null,
 acc_sha text not null check (acc_sha ~ '^[0-9a-f]{64}$'),
 reason text not null,
 actor_id uuid not null,
 created_at timestamptz not null default now(),
 unique (correction_id, item_id)
);
alter table public.opname_force_reversal_lines enable row level security;
revoke all on public.opname_force_reversal_lines from public, anon, authenticated, service_role;

create function public.opname_force_guard_audit() returns trigger language plpgsql set search_path = '' as $f$
begin raise exception 'Audit pembalikan SO paksa hanya-tambah' using errcode = '42501'; end $f$;
create trigger opname_force_audit_append_only before update or delete on public.opname_force_reversal_lines for each row execute function public.opname_force_guard_audit();
create trigger opname_force_audit_no_truncate before truncate on public.opname_force_reversal_lines for each statement execute function public.opname_force_guard_audit();
revoke all on function public.opname_force_guard_audit() from public, anon, authenticated, service_role;

-- Selisih efektif satu barang pada satu hasil SO (koreksi terakhir bila ada, kalau tidak hasil asal).
create function public.opname_force_eff_diff(p_result uuid, p_item uuid) returns numeric
 language sql stable security definer set search_path = ''
as $f$
 select coalesce(
  (select (e.value->>'selisih')::numeric from public.stock_document_corrections c, jsonb_array_elements(c.after_state->'rows') e
    where c.kind = 'opname' and c.document_id = p_result and e.value->>'item_id' = p_item::text
      and c.revision = (select max(c2.revision) from public.stock_document_corrections c2 where c2.kind = 'opname' and c2.document_id = p_result)),
  case when exists (select 1 from public.stock_document_corrections c3 where c3.kind = 'opname' and c3.document_id = p_result) then 0
   else (select i.selisih from public.opname_result_items i where i.result_id = p_result and i.item_id = p_item) end,
  0)
$f$;
revoke all on function public.opname_force_eff_diff(uuid, uuid) from public, anon, authenticated, service_role;

-- Sidik kanonik satu dokumen: dihitung dari daftar baris persis seperti skrip dry-run (angka dinormalkan tanpa nol sisa, urut item_id teks).
create function public.opname_force_doc_sha(p_result_id uuid, p_lines jsonb) returns text
 language sql stable set search_path = ''
as $f$
 select encode(sha256(convert_to('so-force-v1|' || p_result_id::text || chr(10) || coalesce(string_agg(
   format('%s|%s|%s|%s|%s', x.item_id, x.cls, trim_scale(x.selisih)::text, trim_scale(x.stock_after)::text, trim_scale(x.value)::text), chr(10) order by x.item_id::text), ''), 'UTF8')), 'hex')
 from jsonb_to_recordset(p_lines) x(item_id uuid, cls text, selisih numeric, stock_after numeric, value numeric)
$f$;
revoke all on function public.opname_force_doc_sha(uuid, jsonb) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.opname_force_run(p_result_id uuid, p_lines jsonb, p_reason text, p_doc_sha text, p_explore boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_today date:=(now() at time zone 'Asia/Jakarta')::date;v_cid uuid:=gen_random_uuid();
 v_state jsonb;v_rows jsonb;v_wh uuid;v_branch uuid;v_rev integer;v_doc public.opname_results%rowtype;
 r record;m public.stock_moves%rowtype;lay public.stock_layers%rowtype;tk record;ls record;je record;ln record;
 v_n integer;v_pre jsonb:='{}';v_seen uuid[]:='{}';
 v_newrows jsonb:='[]';v_plines jsonb:='[]';v_skipped jsonb:='[]';v_audit jsonb:='[]';
 v_orig numeric:=0;v_orig_in numeric:=0;v_orig_out numeric:=0;v_repl numeric:=0;
 old_diff numeric;old_value numeric;rsrc text;rref text;v_applied integer:=0;
 v_reason text;v_code text;v_stock numeric;v_lsum numeric;v_newer text;v_cls text;v_after numeric;v_multi boolean;v_zero_layer boolean;v_later_short boolean;v_zero_take boolean;
 v_x numeric;v_left numeric;v_take numeric;v_heal numeric;v_restore numeric;v_neg numeric;v_vl numeric;v_vneg numeric;v_t numeric;v_t2 numeric;v_e numeric;v_a numeric;
 v_takes jsonb;v_short numeric;v_tk jsonb;v_proof public.stock_document_issue_proofs%rowtype;v_sol_n integer;v_ids uuid[];
 ch_old_in numeric:=0;ch_old_out numeric:=0;ch_new_in numeric:=0;ch_new_out numeric:=0;jr_in numeric:=0;jr_out numeric:=0;new_in numeric;new_out numeric;
 inventory numeric;contra numeric;v_journals jsonb;rev_id uuid;rep_id uuid;reversals uuid[]:='{}';pos numeric;neg numeric;off numeric;
 after_state jsonb;correction_row public.stock_document_corrections%rowtype;v_rank_acc integer;v_rank integer;
begin
 perform admin_online_private.deny_admin_online();
 perform set_config('lock_timeout','30s',true);
 -- Daftar baris: bentuk dan keunikan.
 if p_lines is null or jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)=0 or jsonb_array_length(p_lines)>5000 then raise exception 'SO_FORCE_LINES: daftar baris tidak valid';end if;
 if exists(select 1 from jsonb_array_elements(p_lines)e where jsonb_typeof(e.value)<>'object') then raise exception 'SO_FORCE_LINES: daftar baris tidak valid';end if;
 select count(*) into v_n from jsonb_to_recordset(p_lines)x(item_id uuid,cls text,selisih numeric,stock_after numeric,value numeric);
 if v_n<>jsonb_array_length(p_lines) or v_n<>(select count(distinct x.item_id) from jsonb_to_recordset(p_lines)x(item_id uuid)) or exists(select 1 from jsonb_to_recordset(p_lines)x(item_id uuid) where x.item_id is null) then raise exception 'SO_FORCE_LINES: barang kosong atau ganda dalam daftar';end if;
 if not p_explore then
  if exists(select 1 from jsonb_to_recordset(p_lines)x(item_id uuid,cls text,selisih numeric,stock_after numeric,value numeric) where x.cls is null or x.cls not in('a','b','c','d') or x.selisih is null or x.selisih=0 or x.stock_after is null or x.value is null or x.value<0
   or x.selisih::text in('NaN','Infinity','-Infinity') or x.stock_after::text in('NaN','Infinity','-Infinity') or x.value::text in('NaN','Infinity','-Infinity')) then raise exception 'SO_FORCE_LINES: kelas/selisih/stok sesudah/nilai wajib terisi pada setiap baris';end if;
  if p_doc_sha is null or p_doc_sha is distinct from public.opname_force_doc_sha(p_result_id,p_lines) then raise exception 'SO_FORCE_SHA: sidik daftar baris tidak cocok dengan ACC';end if;
 end if;
 v_state:=public.stock_correction_source('opname',p_result_id);
 v_wh:=(v_state->>'warehouse_id')::uuid;v_rows:=v_state->'rows';v_rev:=(v_state->>'revision')::integer;
 select branch_id into v_branch from public.warehouses where id=v_wh;
 select * into v_doc from public.opname_results where id=p_result_id;
 if (v_state->>'invoice_id') is not null then raise exception 'SO_FORCE_DOC: hasil opname memiliki faktur tagihan; selesaikan lewat Finance dulu';end if;
 perform 1 from public.accounting_locks where id for share;
 if not found then raise exception 'SO_FORCE_DOC: status tutup buku tidak tersedia';end if;
 perform public.purchase_payment_period((v_state->>'date')::date,v_today);
 if exists(select 1 from public.opname_variance_charges c where c.result_id=p_result_id and c.cancelled_at is null) then raise exception 'SO_FORCE_CHARGE: selisih opname ini sudah dibebankan ke karyawan; batalkan beban karyawan dulu';end if;
 perform 1 from public.coa_accounts where code in('170001','720010','810004') and is_active and not is_header order by code for share;
 if (select count(*) from public.coa_accounts where code in('170001','720010','810004') and is_active and not is_header)<>3 then raise exception 'SO_FORCE_DOC: akun persediaan/selisih/pendapatan lain tidak aktif';end if;
 -- Kunci: stok (urut barang) -> lapisan (urut barang,id) -> jurnal sumber (urutan sama dengan correct_stock_document dan jalur jual).
 for r in select x.item_id from jsonb_to_recordset(p_lines)x(item_id uuid) order by x.item_id loop
  perform 1 from public.items where id=r.item_id and is_active and coalesce(item_type,'Persediaan')='Persediaan' for share;
  if not found then v_pre:=v_pre||jsonb_build_object(r.item_id::text,'Barang tidak aktif atau bukan persediaan');end if;
  perform 1 from public.stock where warehouse_id=v_wh and item_id=r.item_id for update;
  if not found and not (v_pre ? r.item_id::text) then v_pre:=v_pre||jsonb_build_object(r.item_id::text,'Saldo stok tidak ada');end if;
 end loop;
 perform 1 from public.stock_layers where warehouse_id=v_wh and item_id in(select x.item_id from jsonb_to_recordset(p_lines)x(item_id uuid)) order by item_id,id for update;
 if exists(select 1 from public.stock_moves sm where sm.warehouse_id=v_wh and (sm.source,sm.source_ref) in(select distinct coalesce(x.src,v_state->>'source'),coalesce(x.src_ref,v_state->>'ref') from jsonb_to_recordset(v_rows)x(src text,src_ref text))
   and not exists(select 1 from jsonb_to_recordset(v_rows)y(item_id uuid) where y.item_id=sm.item_id)) then raise exception 'SO_FORCE_DOC: mutasi sumber di luar rincian dokumen; rekonsiliasi diperlukan';end if;
 perform 1 from public.journal_entries where source=v_state->>'source' and source_ref=v_state->>'ref' order by id for update;
 perform 1 from public.journal_lines where entry_id in(select id from public.journal_entries where source=v_state->>'source' and source_ref=v_state->>'ref') order by id for update;
 select coalesce(jsonb_agg(jsonb_build_object('entry',to_jsonb(e),'lines',(select jsonb_agg(to_jsonb(j) order by j.id) from public.journal_lines j where j.entry_id=e.id)) order by e.id),'[]') into v_journals from public.journal_entries e where e.source=v_state->>'source' and e.source_ref=v_state->>'ref';
 for je in select e.* from public.journal_entries e where e.source=v_state->>'source' and e.source_ref=v_state->>'ref' loop
  perform public.purchase_payment_period(je.tanggal,v_today);
  if je.voided_at is not null or je.branch_id is distinct from v_branch or (select coalesce(sum(debit-credit),1) from public.journal_lines where entry_id=je.id)<>0 then raise exception 'SO_FORCE_DOC: jurnal sumber tidak utuh atau tidak seimbang; rekonsiliasi diperlukan';end if;
 end loop;
 if exists(select 1 from public.journal_lines j join public.coa_accounts a on a.id=j.account_id where j.entry_id in(select id from public.journal_entries where source=v_state->>'source' and source_ref=v_state->>'ref')
  and (a.code not in('170001','720010','810004') or j.debit<0 or j.credit<0 or j.debit::text in('NaN','Infinity','-Infinity') or j.credit::text in('NaN','Infinity','-Infinity'))) then raise exception 'SO_FORCE_DOC: jurnal sumber memiliki akun lain; rekonsiliasi diperlukan';end if;

 for r in select x.* from jsonb_to_recordset(v_rows)x(item_id uuid,name text,qty_sistem numeric,qty numeric,selisih numeric,exp_date date,src text,src_ref text,value numeric) order by x.item_id loop
  rsrc:=coalesce(r.src,v_state->>'source');rref:=coalesce(r.src_ref,v_state->>'ref');old_diff:=r.qty-r.qty_sistem;
  -- qty_sistem NEGATIF sah (barang yang sudah minus sebelum SO, mis. OPR.00012); qty fisik tidak boleh negatif.
  if old_diff is distinct from r.selisih or old_diff::text in('NaN','Infinity','-Infinity') or r.qty<0 or r.qty is null or r.qty_sistem is null then raise exception 'SO_FORCE_DOC: angka sumber tidak konsisten; rekonsiliasi diperlukan';end if;
  select count(*) into v_n from public.stock_moves sm where sm.warehouse_id=v_wh and sm.item_id=r.item_id and sm.source=rsrc and sm.source_ref=rref;
  if v_n<>(case when old_diff=0 then 0 else 1 end) then raise exception 'SO_FORCE_DOC: bukti mutasi sumber tidak lengkap; rekonsiliasi diperlukan';end if;
  m:=null;
  if old_diff<>0 then
   select * into m from public.stock_moves sm where sm.warehouse_id=v_wh and sm.item_id=r.item_id and sm.source=rsrc and sm.source_ref=rref;
   if m.qty is distinct from old_diff or m.unit_cost<0 or m.unit_cost::text in('NaN','Infinity','-Infinity') then raise exception 'SO_FORCE_DOC: nilai mutasi sumber tidak konsisten; rekonsiliasi diperlukan';end if;
  end if;
  if v_rev>0 then
   if r.value is null then raise exception 'SO_FORCE_DOC: nilai baris koreksi terakhir tidak tercatat; rekonsiliasi diperlukan';end if;
   old_value:=r.value;
   if old_diff=0 then
    -- Baris yang sudah dibalik paksa membawa SISA nilai (laba/rugi SO atas unit yang sudah terjual); baris biasa bernilai 0.
    null;
   elsif abs(old_value-old_diff*m.unit_cost)>0.0051 then raise exception 'SO_FORCE_DOC: nilai baris koreksi terakhir tidak cocok dengan mutasi stok; rekonsiliasi diperlukan';end if;
  elsif old_diff<0 then old_value:=round(old_diff*m.unit_cost,9);
  else old_value:=round(coalesce(old_diff*m.unit_cost,0),2);end if;
  v_orig:=v_orig+old_value;v_orig_in:=v_orig_in+greatest(old_value,0);v_orig_out:=v_orig_out+greatest(-old_value,0);
  select * into ls from jsonb_to_recordset(p_lines)x(item_id uuid,cls text,selisih numeric,stock_after numeric,value numeric) where x.item_id=r.item_id;
  if not found then
   v_repl:=v_repl+old_value;
   v_newrows:=v_newrows||jsonb_build_array(jsonb_build_object('item_id',r.item_id,'name',r.name,'qty_sistem',r.qty_sistem,'qty',r.qty,'selisih',old_diff,'value',old_value,'exp_date',r.exp_date)||case when old_diff<>0 then jsonb_build_object('src',rsrc,'src_ref',rref) else '{}'::jsonb end);
   continue;
  end if;
  v_seen:=v_seen||r.item_id;
  v_reason:=null;v_code:=null;v_takes:='[]';v_neg:=0;v_vl:=0;v_vneg:=0;v_t:=0;v_after:=null;v_cls:=null;
  begin
   if v_pre ? r.item_id::text then raise exception using errcode='FRC01',message='ITEM|'||(v_pre->>r.item_id::text);end if;
   if old_diff=0 then raise exception using errcode='FRC01',message='LINE_NOT_HELD|Baris ini tidak punya selisih tertahan (sudah dibalik atau tidak ada selisih)';end if;
   if not p_explore and ls.selisih is distinct from old_diff then raise exception using errcode='FRC01',message='SELISIH_CHANGED|'||format('Selisih baris berubah sejak dry-run (ACC %s, sekarang %s)',trim_scale(ls.selisih)::text,trim_scale(old_diff)::text);end if;
   select qty into v_stock from public.stock where warehouse_id=v_wh and item_id=r.item_id;
   select coalesce(sum(qty_left),0) into v_lsum from public.stock_layers where warehouse_id=v_wh and item_id=r.item_id;
   if v_stock is null or v_stock::text in('NaN','Infinity','-Infinity') or v_lsum is distinct from greatest(v_stock,0) then raise exception using errcode='FRC01',message='STOCK_LAYERS|Saldo dan lapisan FIFO tidak cocok; rekonsiliasi stok diperlukan';end if;
   -- Urutan terbaru -> terlama: SO yang lebih baru untuk barang yang sama harus sudah dibalik.
   select r2.no_hasil into v_newer from public.opname_results r2 join public.opname_orders o2 on o2.id=r2.order_id
    where o2.warehouse_id=v_wh and o2.status::text='Selesai' and r2.id<>p_result_id and (r2.created_at,r2.id::text)>(v_doc.created_at,p_result_id::text)
     and public.opname_force_eff_diff(r2.id,r.item_id)<>0 order by r2.created_at desc,r2.id desc limit 1;
   if found then raise exception using errcode='FRC01',message='NEWER_SO_PENDING|'||format('SO yang lebih baru (%s) untuk barang ini belum dibalik; balik dari yang terbaru ke yang terlama',v_newer);end if;
   v_zero_layer:=exists(select 1 from public.stock_layers where warehouse_id=v_wh and item_id=r.item_id and qty_left>0 and unit_cost=0);
   v_later_short:=exists(select 1 from public.stock_moves o where o.warehouse_id=v_wh and o.item_id=r.item_id and o.created_at>m.created_at and o.source_ref is distinct from rref and o.fifo_shortfall>0);
   v_multi:=exists(select 1 from public.opname_result_items i2 join public.opname_results r3 on r3.id=i2.result_id join public.opname_orders o3 on o3.id=r3.order_id where o3.warehouse_id=v_wh and i2.item_id=r.item_id and i2.selisih<>0 and r3.id<>p_result_id)
    or exists(select 1 from public.stock_moves o where o.warehouse_id=v_wh and o.item_id=r.item_id and o.source in('opname','stock-correction','penyesuaian') and o.source_ref is distinct from rref);
   v_zero_take:=false;
   if old_diff>0 then
    -- SELISIH LEBIH: keluarkan unit dari lapisan (lapisan hasil SO dulu, lalu FIFO resmi); sisa yang tidak ada lapisannya = saldo minus.
    select count(*) into v_sol_n from public.stock_layers where warehouse_id=v_wh and item_id=r.item_id and source=rsrc and source_ref=rref;
    if v_sol_n>1 then raise exception using errcode='FRC01',message='SURPLUS_LAYER|Lapisan hasil SO ganda; rekonsiliasi diperlukan';end if;
    lay:=null;
    if v_sol_n=1 then
     select * into lay from public.stock_layers where warehouse_id=v_wh and item_id=r.item_id and source=rsrc and source_ref=rref;
     if lay.unit_cost is distinct from m.unit_cost or lay.qty_in>old_diff then raise exception using errcode='FRC01',message='SURPLUS_LAYER|Lapisan hasil SO tidak cocok dengan mutasi SO (biaya atau jumlah masuk)';end if;
    elsif r.qty_sistem>=0 then raise exception using errcode='FRC01',message='SURPLUS_LAYER|Lapisan hasil SO tidak ditemukan; rekonsiliasi diperlukan';end if;
    v_x:=case when v_stock<0 then 0 else least(v_stock,old_diff) end;v_left:=v_x;
    if v_sol_n=1 and lay.qty_left>0 and v_left>0 then
     v_take:=least(lay.qty_left,v_left);
     v_takes:=v_takes||jsonb_build_array(jsonb_build_object('id',lay.id,'qty',v_take,'unit_cost',lay.unit_cost,'so_layer',true));
     v_vl:=v_vl+v_take*lay.unit_cost;v_left:=v_left-v_take;
    end if;
    for tk in select l.id,l.qty_left,l.unit_cost from public.stock_layers l where l.warehouse_id=v_wh and l.item_id=r.item_id and l.qty_left>0 and (v_sol_n=0 or l.id<>lay.id) order by l.exp_date nulls last,l.tanggal,l.created_at,l.id loop
     exit when v_left<=0;
     v_take:=least(tk.qty_left,v_left);
     v_takes:=v_takes||jsonb_build_array(jsonb_build_object('id',tk.id,'qty',v_take,'unit_cost',tk.unit_cost,'so_layer',false));
     v_vl:=v_vl+v_take*tk.unit_cost;v_left:=v_left-v_take;
    end loop;
    if v_left>0 then raise exception using errcode='FRC01',message='STOCK_LAYERS|Lapisan tidak cukup untuk jumlah yang harus dikeluarkan; rekonsiliasi stok diperlukan';end if;
    v_neg:=old_diff-v_x;v_vneg:=v_neg*m.unit_cost;v_t:=v_vl+v_vneg;v_after:=v_stock-old_diff;
   else
    -- SELISIH KURANG: kembalikan ke lapisan yang diambil SO pada biaya ambilan asli; unit pertama menutup stok minus bila ada.
    v_a:=-old_diff;v_tk:=m.fifo_takes;v_short:=m.fifo_shortfall;
    if v_tk is null then
     select * into v_proof from public.stock_document_issue_proofs where move_id=m.id and kind='opname' and document_id=p_result_id and item_id=r.item_id;
     if found then
      if (v_proof.source_document-'nilai_masuk'-'nilai_keluar') is distinct from ((v_state->'source_snapshot'->'document')-'nilai_masuk'-'nilai_keluar')
       or v_proof.source_line is distinct from (select to_jsonb(i) from public.opname_result_items i where i.result_id=p_result_id and i.item_id=r.item_id)
      then raise exception using errcode='FRC01',message='EVIDENCE_TAKES|Dokumen pengeluaran asal berubah sejak diposting; rekonsiliasi diperlukan';end if;
      v_tk:=v_proof.takes;v_short:=0;
     end if;
    end if;
    if v_tk is null or jsonb_typeof(v_tk)<>'array' or v_short is distinct from 0::numeric or coalesce((select sum(x.qty) from jsonb_to_recordset(v_tk)x(qty numeric)),0) is distinct from v_a
     or exists(select 1 from jsonb_to_recordset(v_tk)x(id uuid,qty numeric,unit_cost numeric) where x.id is null or x.qty is null or x.qty<=0 or x.unit_cost is null or x.unit_cost<0)
     or (select count(distinct x.id) from jsonb_to_recordset(v_tk)x(id uuid))<>jsonb_array_length(v_tk) then
     raise exception using errcode='FRC01',message='EVIDENCE_TAKES|Bukti ambilan FIFO selisih kurang tidak lengkap; saldo tidak boleh dibalik dengan perkiraan';end if;
    v_heal:=least(greatest(-v_stock,0),v_a);v_left:=v_heal;
    for tk in select e.ord,(e.v->>'id')::uuid id,(e.v->>'qty')::numeric qty,(e.v->>'unit_cost')::numeric unit_cost from jsonb_array_elements(v_tk) with ordinality e(v,ord) order by e.ord loop
     select * into lay from public.stock_layers where id=tk.id;
     if not found or lay.unit_cost is distinct from tk.unit_cost or lay.warehouse_id<>v_wh or lay.item_id<>r.item_id then raise exception using errcode='FRC01',message='TAKES_LAYER|Lapisan ambilan SO hilang atau biayanya berubah; rekonsiliasi diperlukan';end if;
     v_take:=least(v_left,tk.qty);v_left:=v_left-v_take;v_restore:=tk.qty-v_take;
     if lay.qty_left+v_restore>lay.qty_in then raise exception using errcode='FRC01',message='TAKES_LAYER|Pengembalian melebihi jumlah masuk lapisan; rekonsiliasi diperlukan';end if;
     if tk.unit_cost=0 then v_zero_take:=true;end if;
     v_takes:=v_takes||jsonb_build_array(jsonb_build_object('id',tk.id,'qty',v_restore,'heal',v_take,'unit_cost',tk.unit_cost));
     v_vl:=v_vl+tk.qty*tk.unit_cost;
    end loop;
    v_t:=v_vl;v_after:=v_stock+v_a;v_neg:=greatest(-v_after,0);
   end if;
   v_t2:=round(v_t,2);
   v_cls:=case when m.unit_cost=0 or v_zero_layer or v_later_short or v_zero_take or r.qty_sistem<0 then 'c' when v_after<0 then 'b' when v_multi then 'd' else 'a' end;
   if not p_explore then
    v_rank:=position(v_cls in 'adbc');v_rank_acc:=position(ls.cls in 'adbc');
    if v_rank>v_rank_acc then raise exception using errcode='FRC01',message='CLASS_CHANGED|'||format('Kelas baris berubah dari %s (ACC) menjadi %s (lebih berat)',ls.cls,v_cls);end if;
    if v_after<least(ls.stock_after,0) then raise exception using errcode='FRC01',message='STOCK_BELOW_FLOOR|'||format('Stok sesudah balik %s di bawah batas ACC %s',trim_scale(v_after)::text,trim_scale(least(ls.stock_after,0))::text);end if;
    if abs(v_t2-ls.value)>0.005 then raise exception using errcode='FRC01',message='VALUE_CHANGED|'||format('Nilai baris berubah sejak dry-run (ACC %s, sekarang %s)',trim_scale(ls.value)::text,trim_scale(v_t2)::text);end if;
   end if;
   -- Semua pemeriksaan lolos: tulis.
   if old_diff>0 then
    for tk in select x.id,x.qty from jsonb_to_recordset(v_takes)x(id uuid,qty numeric) loop update public.stock_layers set qty_left=qty_left-tk.qty where id=tk.id;end loop;
    update public.stock set qty=qty-old_diff,updated_at=now() where warehouse_id=v_wh and item_id=r.item_id;
    insert into public.stock_moves(tanggal,warehouse_id,item_id,qty,unit_cost,source,source_ref) values(v_today,v_wh,r.item_id,-old_diff,v_t/old_diff,'stock-correct-reverse',v_cid::text);
    v_e:=old_value-v_t2;
   else
    for tk in select x.id,x.qty from jsonb_to_recordset(v_takes)x(id uuid,qty numeric) loop update public.stock_layers set qty_left=qty_left+tk.qty where id=tk.id;end loop;
    update public.stock set qty=qty+v_a,updated_at=now() where warehouse_id=v_wh and item_id=r.item_id;
    insert into public.stock_moves(tanggal,warehouse_id,item_id,qty,unit_cost,source,source_ref) values(v_today,v_wh,r.item_id,v_a,v_t/v_a,'stock-correct-reverse',v_cid::text);
    v_e:=round(old_value+v_t,9);if abs(v_e)<0.000001 then v_e:=0;end if;
   end if;
  exception when sqlstate 'FRC01' then v_code:=split_part(sqlerrm,'|',1);v_reason:=substr(sqlerrm,length(split_part(sqlerrm,'|',1))+2);
  end;
  if v_reason is not null then
   v_skipped:=v_skipped||jsonb_build_array(jsonb_build_object('item_id',r.item_id,'name',r.name,'code',v_code,'reason',v_reason,'acc_cls',ls.cls,'selisih',old_diff));
   v_repl:=v_repl+old_value;
   v_newrows:=v_newrows||jsonb_build_array(jsonb_build_object('item_id',r.item_id,'name',r.name,'qty_sistem',r.qty_sistem,'qty',r.qty,'selisih',old_diff,'value',old_value,'exp_date',r.exp_date)||case when old_diff<>0 then jsonb_build_object('src',rsrc,'src_ref',rref) else '{}'::jsonb end);
   continue;
  end if;
  v_applied:=v_applied+1;
  ch_old_in:=ch_old_in+greatest(old_value,0);ch_old_out:=ch_old_out+greatest(-old_value,0);ch_new_in:=ch_new_in+greatest(v_e,0);ch_new_out:=ch_new_out+greatest(-v_e,0);
  v_repl:=v_repl+v_e;
  v_newrows:=v_newrows||jsonb_build_array(jsonb_build_object('item_id',r.item_id,'name',r.name,'qty_sistem',r.qty_sistem,'qty',r.qty_sistem,'selisih',0,'value',v_e,'exp_date',r.exp_date));
  v_plines:=v_plines||jsonb_build_array(jsonb_build_object('item_id',r.item_id,'name',r.name,'cls',v_cls,'selisih',old_diff,'stock_before',v_stock,'stock_after',v_after,'neg_qty',v_neg,'value',v_t2,
   'value_layers',round(v_vl,6),'value_negative',round(v_vneg,6),'value_old',old_value,'value_residual',v_e,'takes',v_takes,'unit_cost_so',m.unit_cost));
 end loop;
 -- Baris di daftar yang tidak ada pada dokumen: dilaporkan (tidak pernah diam-diam).
 for ln in select x.item_id from jsonb_to_recordset(p_lines)x(item_id uuid) where not (x.item_id=any(v_seen)) order by x.item_id loop
  v_skipped:=v_skipped||jsonb_build_array(jsonb_build_object('item_id',ln.item_id,'name',null,'code','LINE_NOT_HELD','reason','Barang tidak ada pada dokumen SO ini','acc_cls',null,'selisih',null));
 end loop;
 if v_applied=0 then
  return jsonb_build_object('document_id',p_result_id,'no_hasil',v_doc.no_hasil,'warehouse_id',v_wh,'branch_id',v_branch,'revision',v_rev,'applied',0,'skipped',v_skipped,'lines','[]'::jsonb,'doc_sha',public.opname_force_doc_sha(p_result_id,p_lines),'date',v_today);
 end if;
 select coalesce(sum(j.debit-j.credit) filter(where a.code='170001'),0),coalesce(sum(j.debit-j.credit) filter(where a.code in('720010','810004')),0) into inventory,contra from public.journal_lines j join public.coa_accounts a on a.id=j.account_id where j.entry_id in(select id from public.journal_entries where source=v_state->>'source' and source_ref=v_state->>'ref');
 select coalesce(sum(j.debit) filter(where a.code='170001'),0),coalesce(sum(j.credit) filter(where a.code='170001'),0) into jr_in,jr_out from public.journal_lines j join public.coa_accounts a on a.id=j.account_id where j.entry_id in(select id from public.journal_entries where source=v_state->>'source' and source_ref=v_state->>'ref');
 if abs(inventory-v_orig)>0.000001 or abs(contra+v_orig)>0.000001 then raise exception 'SO_FORCE_DOC: nilai jurnal dan stok sumber tidak cocok; rekonsiliasi sumber diperlukan';end if;
 if exists(select 1 from (values('170001'::text,array['170001']),('720010'::text,array['720010','810004'])) a(code,codes) where (
  abs((select coalesce(sum(j.debit),0) from public.journal_lines j where j.account_id in(select c.id from public.coa_accounts c where c.code=any(a.codes)) and j.entry_id in(select id from public.journal_entries where source=v_state->>'source' and source_ref=v_state->>'ref'))-(case a.code when '170001' then v_orig_in else v_orig_out end))>0.000001 or
  abs((select coalesce(sum(j.credit),0) from public.journal_lines j where j.account_id in(select c.id from public.coa_accounts c where c.code=any(a.codes)) and j.entry_id in(select id from public.journal_entries where source=v_state->>'source' and source_ref=v_state->>'ref'))-(case a.code when '170001' then v_orig_out else v_orig_in end))>0.000001)) then raise exception 'SO_FORCE_DOC: rincian debit/kredit sumber tidak cocok dengan mutasi stok; rekonsiliasi diperlukan';end if;
 new_in:=greatest(jr_in-ch_old_in+ch_new_in,0);new_out:=greatest(jr_out-ch_old_out+ch_new_out,0);
 if new_in<0.000001 then new_in:=0;end if;if new_out<0.000001 then new_out:=0;end if;
 -- Jurnal: SCV membalik tiap jurnal sumber aktif; satu SCR pengganti neto (aturan netting posting asli).
 for je in select x.value from jsonb_array_elements(v_journals)x loop
  rev_id:=gen_random_uuid();
  insert into public.journal_entries(id,no_jurnal,tanggal,deskripsi,source,source_ref,branch_id) values(rev_id,'SCV.'||left(replace(rev_id::text,'-',''),20),v_today,'Pembalikan koreksi stok '||p_result_id::text,'stock-correct-reverse',v_cid::text,v_branch);
  insert into public.journal_lines(entry_id,account_id,debit,credit) select rev_id,(l->>'account_id')::uuid,(l->>'credit')::numeric,(l->>'debit')::numeric from jsonb_array_elements(je.value->'lines')l;
  reversals:=array_append(reversals,rev_id);
 end loop;
 if new_in<>0 or new_out<>0 then
  rep_id:=gen_random_uuid();
  insert into public.journal_entries(id,no_jurnal,tanggal,deskripsi,source,source_ref,branch_id) values(rep_id,'SCR.'||left(replace(rep_id::text,'-',''),20),v_today,'Pengganti koreksi stok '||p_result_id::text||' — '||btrim(coalesce(p_reason,'')),'stock-correction',v_cid::text,v_branch);
  pos:=new_in;neg:=new_out;off:=least(pos,neg);
  insert into public.journal_lines(entry_id,account_id,debit,credit)
   select rep_id,a.id,v.d,v.c from (values('170001'::text,pos,0::numeric),('170001',0::numeric,neg),('720010',neg,0::numeric),('720010',0::numeric,off),('810004',0::numeric,pos-off)) v(code,d,c)
   join public.coa_accounts a on a.code=v.code where v.d<>0 or v.c<>0;
 end if;
 after_state:=jsonb_build_object('charge_checked',true,'rows',v_newrows,
  'layers',(select coalesce(jsonb_agg(to_jsonb(layer_row) order by layer_row.item_id,layer_row.id),'[]') from public.stock_layers layer_row where warehouse_id=v_wh and item_id in(select (x->>'item_id')::uuid from jsonb_array_elements(v_newrows)x)),
  'all_moves',(select coalesce(jsonb_agg(to_jsonb(move_row) order by move_row.item_id,move_row.id),'[]') from public.stock_moves move_row where warehouse_id=v_wh and item_id in(select (x->>'item_id')::uuid from jsonb_array_elements(v_newrows)x)),
  'force',jsonb_build_object('policy','P_ALL','acc_sha',public.opname_force_doc_sha(p_result_id,p_lines),'lines',v_plines,'skipped',v_skipped));
 insert into public.stock_document_corrections(id,kind,document_id,branch_id,warehouse_id,revision,reason,source_snapshot,before_state,after_state,reversal_journal_ids,replacement_journal_id,created_by)
 values(v_cid,'opname',p_result_id,v_branch,v_wh,v_rev+1,btrim(p_reason),v_state->'source_snapshot',jsonb_build_object('rows',v_state->'rows','journals',v_journals,'moves',(select coalesce(jsonb_agg(to_jsonb(move_row) order by move_row.item_id,move_row.id),'[]') from public.stock_moves move_row where move_row.warehouse_id=v_wh and (move_row.source,move_row.source_ref) in(select distinct coalesce(x.src,v_state->>'source'),coalesce(x.src_ref,v_state->>'ref') from jsonb_to_recordset(v_rows)x(src text,src_ref text)))),after_state,reversals,rep_id,auth.uid());
 insert into public.opname_force_reversal_lines(correction_id,result_id,warehouse_id,branch_id,item_id,cls,selisih,stock_before,stock_after,neg_qty,value_old,value_moved,value_layers,value_negative,value_residual,takes,acc_sha,reason,actor_id)
  select v_cid,p_result_id,v_wh,v_branch,(x->>'item_id')::uuid,x->>'cls',(x->>'selisih')::numeric,(x->>'stock_before')::numeric,(x->>'stock_after')::numeric,(x->>'neg_qty')::numeric,(x->>'value_old')::numeric,(x->>'value')::numeric,
   (x->>'value_layers')::numeric,(x->>'value_negative')::numeric,(x->>'value_residual')::numeric,x->'takes',public.opname_force_doc_sha(p_result_id,p_lines),btrim(p_reason),auth.uid() from jsonb_array_elements(v_plines)x;
 return jsonb_build_object('correction_id',v_cid,'document_id',p_result_id,'no_hasil',v_doc.no_hasil,'warehouse_id',v_wh,'branch_id',v_branch,'revision',v_rev+1,'applied',v_applied,'skipped',v_skipped,'lines',v_plines,
  'doc_sha',public.opname_force_doc_sha(p_result_id,p_lines),'date',v_today,'scv',coalesce(array_length(reversals,1),0),'scr',(rep_id is not null),
  'journal_delta',jsonb_build_object('persediaan',round((new_in-new_out)-(jr_in-jr_out),2),'contra',-round((new_in-new_out)-(jr_in-jr_out),2)));
end$function$;

CREATE OR REPLACE FUNCTION public.reverse_opname_line_force(p_result_id uuid, p_lines jsonb, p_reason text, p_request_key text, p_acc_sha text, p_dry boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_payload jsonb;prior public.stock_document_correction_requests%rowtype;res jsonb;d text;v_no text;msg text;
begin
 perform admin_online_private.deny_admin_online();
 if public.inventory_is_average() then raise exception 'Koreksi historis FIFO tidak tersedia saat HPP average aktif. Rekonsiliasi melalui Finance diperlukan';end if;
 if auth.uid() is null then raise exception 'Hanya Super Admin aktif yang dapat membalik SO paksa' using errcode='42501';end if;
 if p_dry is null then raise exception 'SO_FORCE_ARGS: p_dry wajib diisi';end if;
 if p_dry then
  -- Dry-run = KODE YANG SAMA dalam sub-transaksi yang dibatalkan (tidak ada tulisan tersisa). Tanpa sidik = mode rencana (daftar baris boleh hanya item_id).
  begin
   res:=public.opname_force_run(p_result_id,p_lines,coalesce(nullif(btrim(p_reason),''),'dry-run'),p_acc_sha,p_acc_sha is null);
   raise exception using errcode='FRC01',message='SO_FORCE_DRY',detail=(res||jsonb_build_object('dry',true))::text;
  exception when sqlstate 'FRC01' then
   get stacked diagnostics d=pg_exception_detail;
   if d is null or sqlerrm<>'SO_FORCE_DRY' then raise;end if;
   return d::jsonb;
  end;
 end if;
 if p_request_key is null or length(btrim(p_request_key))<1 or length(p_request_key)>120 or p_reason is null or length(btrim(p_reason))<3 or length(p_reason)>1000 then raise exception 'SO_FORCE_ARGS: identitas permintaan dan alasan wajib diisi';end if;
 if p_acc_sha is null or p_acc_sha !~ '^[0-9a-f]{64}$' then raise exception 'SO_FORCE_ARGS: sidik ACC wajib (64 hex)';end if;
 select no_hasil into v_no from public.opname_results where id=p_result_id;
 if v_no is null then raise exception 'Dokumen stok tidak ditemukan';end if;
 if p_request_key<>'so-force-'||v_no||'-'||left(p_acc_sha,8) then raise exception 'SO_FORCE_ARGS: kunci permintaan harus so-force-<no hasil>-<8 hex pertama sidik>';end if;
 perform pg_advisory_xact_lock(hashtextextended('vetos:stock-correction:'||auth.uid()::text||':'||p_request_key,0));
 perform public.stock_correction_source('opname',p_result_id);
 v_payload:=jsonb_build_object('fn','reverse_opname_line_force','id',p_result_id,'lines',p_lines,'reason',btrim(p_reason),'sha',p_acc_sha);
 select * into prior from public.stock_document_correction_requests where actor_id=auth.uid() and request_key=p_request_key;
 if found then
  if prior.payload is distinct from v_payload then raise exception 'Identitas permintaan sudah digunakan dengan isi berbeda. Periksa hasil terakhir';end if;
  return prior.result;
 end if;
 res:=public.opname_force_run(p_result_id,p_lines,p_reason,p_acc_sha,false);
 if (res->>'applied')::integer=0 then
  select string_agg((b.x->>'name')||': '||(b.x->>'reason'),'; ' order by b.ord) into msg from jsonb_array_elements(res->'skipped') with ordinality b(x,ord) where b.ord<=8;
  raise exception '%',left('SO_FORCE_NONE: tidak ada baris yang bisa dibalik. '||coalesce(msg,''),2000)
   using detail=(select coalesce(jsonb_agg(b.x order by b.ord),'[]'::jsonb)::text from jsonb_array_elements(res->'skipped') with ordinality b(x,ord) where b.ord<=8);
 end if;
 insert into public.stock_document_correction_requests(actor_id,request_key,kind,document_id,payload,result) values(auth.uid(),p_request_key,'opname',p_result_id,v_payload,res);
 return res;
end$function$;

revoke all on function public.opname_force_run(uuid,jsonb,text,text,boolean) from public,anon,authenticated,service_role;
revoke all on function public.reverse_opname_line_force(uuid,jsonb,text,text,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.reverse_opname_line_force(uuid,jsonb,text,text,text,boolean) to authenticated;

do $check$
begin
 if position('stock-correct-reverse' in pg_get_functiondef('public.opname_force_run(uuid,jsonb,text,text,boolean)'::regprocedure))=0
  or position('FRC01' in pg_get_functiondef('public.reverse_opname_line_force(uuid,jsonb,text,text,text,boolean)'::regprocedure))=0
  or position('stock_correction_source' in pg_get_functiondef('public.opname_force_run(uuid,jsonb,text,text,boolean)'::regprocedure))=0
  or position('deny_admin_online' in pg_get_functiondef('public.reverse_opname_line_force(uuid,jsonb,text,text,text,boolean)'::regprocedure))=0 then
  raise exception 'SO_FORCE marker missing after install';end if;
 if has_function_privilege('anon','public.reverse_opname_line_force(uuid,jsonb,text,text,text,boolean)','EXECUTE')
  or has_function_privilege('service_role','public.reverse_opname_line_force(uuid,jsonb,text,text,text,boolean)','EXECUTE')
  or not has_function_privilege('authenticated','public.reverse_opname_line_force(uuid,jsonb,text,text,text,boolean)','EXECUTE')
  or has_function_privilege('anon','public.opname_force_run(uuid,jsonb,text,text,boolean)','EXECUTE')
  or has_function_privilege('authenticated','public.opname_force_run(uuid,jsonb,text,text,boolean)','EXECUTE')
  or has_function_privilege('authenticated','public.opname_force_doc_sha(uuid,jsonb)','EXECUTE')
  or has_function_privilege('authenticated','public.opname_force_eff_diff(uuid,uuid)','EXECUTE')
  or has_table_privilege('authenticated','public.opname_force_reversal_lines','SELECT')
  or has_table_privilege('anon','public.opname_force_reversal_lines','SELECT')
  or has_table_privilege('service_role','public.opname_force_reversal_lines','SELECT') then
  raise exception 'SO_FORCE: ACL salah';end if;
end $check$;

-- Pagar Admin Online (#549): idempotent.
select admin_online_private.guard_all();
select admin_online_private.fence_all();
