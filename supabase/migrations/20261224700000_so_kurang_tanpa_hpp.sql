-- SO-KURANG-TANPA-HPP (Mba Anisa 5 Des 2026, OPO.00050 "SO PDRY DEC", WH PDRY): "Lolos untuk proses hasil stok opname ya untuk saat ini" + "tetap ada notifikasi".
-- Apply as ONE transaction (seluruh file satu transaksi; file ini sengaja tanpa begin/commit sendiri).
--
-- MASALAH. Sejak migrasi 20261118630000_f1_opname_akun_selisih.sql (langkah 3b) post_opname_atomic MENOLAK seluruh SO bila satu baris selisih KURANG
--  bernilai HPP 0 (stok, riwayat pembelian dan harga beli master semuanya 0): 'Harga modal barang % belum ada ...'. OPO.00050 tidak bisa diposting karena
--  Happy Cat Minkas Can Drink Chicken 135ml (lapisan bonus faktur harga 0) dan beberapa barang lain di WH PDRY memang belum punya harga modal.
--
-- PELONGGARAN SEMENTARA (hanya posting SO; satu-satunya perubahan perilaku):
--  1. Baris kurang dengan biaya keluar 0 tidak lagi menggagalkan posting. Stok TETAP berkurang (FIFO persis seperti sekarang), kerugian baris itu = 0
--     (tidak ada nilai jurnal untuk baris itu), posting lanjut. Baris kurang BERHARGA (>0) berperilaku persis seperti sebelumnya; biaya null/negatif/NaN tetap ditolak
--     ('Biaya pengeluaran opname tidak valid'); jurnal, cabang, akun, urutan kunci dan idempotensi tidak berubah.
--  2. Baris itu TIDAK hilang diam-diam. Dicatat di kuitansi (receipt.shortage_unpriced) dan foto sumber (source_snapshot.shortage_unpriced), satu elemen per barang:
--     {item_id,name,unit,qty,gudang}. Laporan harga (price_report) memberi baris itu sumber_nilai_modal / sumber_modal
--     'Tanpa harga modal (HPP 0) - lolos sementara' (sebelumnya tertulis seolah ada HPP).
--  3. Fungsi baca BARU read_opname_tanpa_harga(order): daftar barang kurang/lebih tanpa harga dari kuitansi, untuk banner tetap di layar hasil SO (hanya nama, jumlah, gudang;
--     tanpa nilai uang; peran yang boleh melihat SO cabang itu).
--  4. Pratinjau opname_selisih_langsung tidak lagi mengatakan posting akan ditolak untuk kasus ini: baris 'Harga modal barang kurang belum ada (posting menolak)' dihapus dari
--     alasan_posting_ditolak dan diganti pemberitahuan tak-memblokir ringkasan.peringatan_posting ('N barang kurang tanpa harga modal: lolos dengan nilai Rp 0, isi HPP nanti').
--  Tidak ada tabel/kolom baru; tidak ada data yang diubah (hanya definisi 3 fungsi + 1 fungsi baru). Hasil, jurnal, lapisan, mutasi stok, snapshot lama tidak disentuh.
--
-- TIDAK DIUBAH (sengaja): post_inventory_adjustment_atomic (Penyesuaian Persediaan tetap menolak HPP 0), stock_correction_plan (koreksi per baris tetap menolak pemakaian
--  stok tanpa harga modal 'KR001'), opname_force_run (kelas c), impor/koreksi lain. Pembebanan ke karyawan (opname_variance_charge_basis) sudah menolak 'HPP_KOSONG'.
--
-- ROLLBACK: docs/rollback/2026-12-05-so-kurang-tanpa-hpp-ROLLBACK.sql memasang ulang definisi PERSIS sebelumnya (diambil dari production dengan pg_get_functiondef
--  sebelum perubahan) dan menghapus read_opname_tanpa_harga. SO yang sudah terlanjur diposting dengan pelonggaran ini tetap sah (jurnal dan stok tidak berubah oleh rollback).

set local lock_timeout = '10s';

do $pre$ begin
 if to_regprocedure('public.post_opname_atomic(uuid,date,jsonb)') is null
  or to_regprocedure('public.capture_opname_price_report()') is null
  or to_regprocedure('public.opname_selisih_langsung(uuid)') is null
  or to_regprocedure('public.opname_posting_journal(date,uuid,text,text,text,jsonb)') is null
  or to_regprocedure('public.issue_stock_document_recorded(text,uuid,uuid)') is null
  or to_regprocedure('public.user_can_access_branch(uuid)') is null
  or to_regclass('public.opname_posting_receipts') is null
 then raise exception 'SO_KURANG_TANPA_HPP_SOURCE_CHANGED: kontrak posting opname tidak lengkap'; end if;
 if to_regprocedure('public.read_opname_tanpa_harga(uuid)') is not null
  or position('shortage_unpriced' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))>0
  or position('baseline_rule' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))=0
  or position('Harga modal barang %' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))=0
  or position('lolos sementara' in pg_get_functiondef('public.capture_opname_price_report()'::regprocedure))>0
  or position('peringatan_posting' in pg_get_functiondef('public.opname_selisih_langsung(uuid)'::regprocedure))>0
 then raise exception 'SO_KURANG_TANPA_HPP_SOURCE_CHANGED: migrasi sudah terpasang atau definisi berbeda dari yang ditinjau'; end if;
end $pre$;

-- 1. post_opname_atomic: baris kurang bernilai 0 lolos dan dicatat.
do $patch$
declare definition text; p record; found_count int;
begin
 definition := pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure);
 for p in select * from (values
  (1, $a$scost jsonb:='{}';unpriced jsonb:='[]';$a$,
      $a$scost jsonb:='{}';unpriced jsonb:='[]';short_unpriced jsonb:='[]';$a$),
  (2, $a$   if cost=0 then raise exception 'Harga modal barang % belum ada (stok, riwayat pembelian, dan harga beli master semuanya 0). Isi harga beli barang ini dulu, lalu posting ulang opname.',r.name;end if;
$a$,
      $a$   -- SO-KURANG-TANPA-HPP (sementara, permintaan Mba Anisa): HPP 0 tidak menggagalkan posting; stok tetap berkurang, nilai baris 0, barangnya dicatat untuk Finance.
   if cost=0 then short_unpriced:=short_unpriced||jsonb_build_array(jsonb_build_object('item_id',r.item_id,'name',r.name,'unit',r.unit,'qty',-r.selisih,'gudang',wh.name));end if;
$a$),
  (3, $a$'surplus_unpriced',unpriced,'bergerak_sejak_hitung',jsonb_array_length(moved));$a$,
      $a$'surplus_unpriced',unpriced,'bergerak_sejak_hitung',jsonb_array_length(moved),'shortage_unpriced',short_unpriced);$a$),
  (4, $a$'sejak_hitung',moved),je);$a$,
      $a$'sejak_hitung',moved,'shortage_unpriced',short_unpriced,'shortage_zero_cost_rule','lolos-sementara-v1'),je);$a$)
 ) as patches(n, old_text, new_text) loop
  found_count := (length(definition) - length(replace(definition, p.old_text, ''))) / length(p.old_text);
  if found_count <> 1 then
   raise exception 'SO_KURANG_TANPA_HPP: jangkar post_opname_atomic % harus muncul 1 kali (ditemukan %): %', p.n, found_count, left(p.old_text, 90);
  end if;
  definition := replace(definition, p.old_text, p.new_text);
 end loop;
 execute definition;
end $patch$;

-- 2. capture_opname_price_report: sumber nilai modal baris kurang HPP 0 tidak lagi tertulis seolah ada HPP.
do $patch$
declare definition text; p record; found_count int;
begin
 definition := pg_get_functiondef('public.capture_opname_price_report()'::regprocedure);
 for p in select * from (values
  (1, $a$'sumber_modal',case when v_item.selisih<0 then 'HPP '||v_label||' selisih keluar per unit'$a$,
      $a$'sumber_modal',case when v_item.selisih<0 and v_issue_cost=0 then 'Tanpa harga modal (HPP 0) - lolos sementara' when v_item.selisih<0 then 'HPP '||v_label||' selisih keluar per unit'$a$),
  (2, $a$'sumber_nilai_modal',case when v_item.selisih<0 then 'HPP '||v_label||' keluar yang dijurnal'$a$,
      $a$'sumber_nilai_modal',case when v_item.selisih<0 and v_issue_cost=0 then 'Tanpa harga modal (HPP 0) - lolos sementara' when v_item.selisih<0 then 'HPP '||v_label||' keluar yang dijurnal'$a$)
 ) as patches(n, old_text, new_text) loop
  found_count := (length(definition) - length(replace(definition, p.old_text, ''))) / length(p.old_text);
  if found_count <> 1 then
   raise exception 'SO_KURANG_TANPA_HPP: jangkar capture_opname_price_report % harus muncul 1 kali (ditemukan %): %', p.n, found_count, left(p.old_text, 90);
  end if;
  definition := replace(definition, p.old_text, p.new_text);
 end loop;
 execute definition;
end $patch$;

-- 3. opname_selisih_langsung: pratinjau tidak lagi menyatakan penolakan; pemberitahuan tak-memblokir.
do $patch$
declare definition text; p record; found_count int;
begin
 definition := pg_get_functiondef('public.opname_selisih_langsung(uuid)'::regprocedure);
 for p in select * from (values
  (1, $a$v_br_aktif boolean; v_hasil_lama boolean;$a$,
      $a$v_br_aktif boolean; v_hasil_lama boolean; v_info jsonb:='[]'::jsonb;$a$),
  (2, $a$ if (v_sum->>'jumlah_hpp_kosong_kurang')::int>0 then v_alasan:=v_alasan||to_jsonb('Harga modal barang kurang belum ada (posting menolak)'::text);end if;
$a$,
      $a$ -- SO-KURANG-TANPA-HPP: bukan lagi alasan penolakan; pemberitahuan (posting lolos dengan nilai Rp 0, barangnya dicatat untuk Finance).
 if (v_sum->>'jumlah_hpp_kosong_kurang')::int>0 then v_info:=v_info||to_jsonb(format('%s barang kurang tanpa harga modal: lolos dengan nilai Rp 0, isi HPP nanti',(v_sum->>'jumlah_hpp_kosong_kurang')::int));end if;
$a$),
  (3, $a$'alasan_posting_ditolak',v_alasan)$a$,
      $a$'alasan_posting_ditolak',v_alasan,'peringatan_posting',v_info)$a$)
 ) as patches(n, old_text, new_text) loop
  found_count := (length(definition) - length(replace(definition, p.old_text, ''))) / length(p.old_text);
  if found_count <> 1 then
   raise exception 'SO_KURANG_TANPA_HPP: jangkar opname_selisih_langsung % harus muncul 1 kali (ditemukan %): %', p.n, found_count, left(p.old_text, 90);
  end if;
  definition := replace(definition, p.old_text, p.new_text);
 end loop;
 execute definition;
end $patch$;

-- 4. Fungsi baca untuk banner tetap di layar hasil SO (hanya nama/jumlah/gudang; tanpa nilai uang). Tabel kuitansi tidak punya hak klien, jadi lewat fungsi DEFINER.
create function public.read_opname_tanpa_harga(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_branch uuid; v_wh text; v_receipt jsonb; v_hasil text;
begin
 perform admin_online_private.deny_admin_online();
 if auth.uid() is null or coalesce(auth.role(),'')<>'authenticated' or p_order_id is null then
  raise exception 'Akses hasil opname ditolak' using errcode='42501';end if;
 if not exists(select 1 from public.profiles where id=auth.uid() and is_active) then
  raise exception 'Akses hasil opname ditolak' using errcode='42501';end if;
 select w.branch_id,w.name into v_branch,v_wh from public.opname_orders o join public.warehouses w on w.id=o.warehouse_id where o.id=p_order_id;
 if v_branch is null or not public.user_can_access_branch(v_branch) then
  raise exception 'Akses hasil opname ditolak' using errcode='42501';end if;
 select p.receipt,r.no_hasil into v_receipt,v_hasil from public.opname_posting_receipts p join public.opname_results r on r.id=p.result_id and r.order_id=p.order_id
  where p.order_id=p_order_id;
 if v_receipt is null then return null;end if;
 return jsonb_build_object('versi',1,'order_id',p_order_id,'no_hasil',v_hasil,'gudang',v_wh,
  'kurang',case when jsonb_typeof(v_receipt->'shortage_unpriced')='array' then v_receipt->'shortage_unpriced' else '[]'::jsonb end,
  'lebih',case when jsonb_typeof(v_receipt->'surplus_unpriced')='array' then v_receipt->'surplus_unpriced' else '[]'::jsonb end);
end$$;
revoke all on function public.read_opname_tanpa_harga(uuid) from public,anon,service_role;
grant execute on function public.read_opname_tanpa_harga(uuid) to authenticated;
comment on function public.read_opname_tanpa_harga(uuid) is 'Barang selisih kurang/lebih tanpa harga modal yang tercatat saat posting SO (untuk banner layar hasil). Tanpa nilai uang.';

-- create or replace mempertahankan ACL fungsi lama; ditegaskan ulang sesuai migrasi asalnya.
revoke all on function public.post_opname_atomic(uuid,date,jsonb) from public,anon,service_role;
grant execute on function public.post_opname_atomic(uuid,date,jsonb) to authenticated;

do $check$
declare d text := pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure);
 c text := pg_get_functiondef('public.capture_opname_price_report()'::regprocedure);
 s text := pg_get_functiondef('public.opname_selisih_langsung(uuid)'::regprocedure);
begin
 if position('Harga modal barang %' in d)>0 or position('shortage_unpriced' in d)=0 or position('lolos-sementara-v1' in d)=0
  or position('Biaya pengeluaran opname tidak valid' in d)=0 or position('cost is null or cost<0' in d)=0
  or position('loss:=loss+cost' in d)=0 or position('gain>0 or loss>0' in d)=0 then
  raise exception 'SO_KURANG_TANPA_HPP: penanda tambalan post_opname_atomic tidak lengkap';end if;
 if position('cost is null or cost<0' in d)>position('short_unpriced:=short_unpriced||' in d) then
  raise exception 'SO_KURANG_TANPA_HPP: pemeriksaan biaya tidak sah harus mendahului pencatatan baris tanpa harga';end if;
 if position('lolos sementara' in c)=0 or position('Harga modal barang kurang belum ada' in s)>0 or position('peringatan_posting' in s)=0 then
  raise exception 'SO_KURANG_TANPA_HPP: penanda tambalan fungsi pendukung tidak lengkap';end if;
 if not has_function_privilege('authenticated','public.post_opname_atomic(uuid,date,jsonb)','EXECUTE')
  or has_function_privilege('anon','public.post_opname_atomic(uuid,date,jsonb)','EXECUTE')
  or has_function_privilege('public','public.post_opname_atomic(uuid,date,jsonb)','EXECUTE')
  or not has_function_privilege('authenticated','public.read_opname_tanpa_harga(uuid)','EXECUTE')
  or has_function_privilege('anon','public.read_opname_tanpa_harga(uuid)','EXECUTE')
  or has_function_privilege('service_role','public.read_opname_tanpa_harga(uuid)','EXECUTE')
  or has_function_privilege('public','public.read_opname_tanpa_harga(uuid)','EXECUTE') then
  raise exception 'SO_KURANG_TANPA_HPP: ACL salah';end if;
end $check$;
