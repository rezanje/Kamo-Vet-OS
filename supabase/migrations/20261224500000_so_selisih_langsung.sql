-- SELISIH LANGSUNG SO (PR B), perintah Andri 4 Des 2026 "GO SISTEM SO TERBARU SO ACC SEMUA": tampilkan LANGSUNG kondisi selisih stok opname
-- (minus qty, minus nilai HPP, minus nilai harga jual, plus, neto, "terjual sejak kunci", "belum dihitung" terpisah) saat hitungan masuk, sebelum/tanpa posting.
-- Apply as ONE transaction (seluruh file satu transaksi; file ini sengaja tanpa begin/commit sendiri). Migrasi ini HANYA menambah SATU fungsi baca.
--
-- ATURAN
--  1. public.opname_selisih_langsung(p_order_id uuid) returns jsonb: STABLE, SECURITY DEFINER, search_path kosong, tanpa satu pun pernyataan tulis. Mengembalikan
--       { versi:1, ringkasan:{...}, baris:[...] }.  jsonb (bukan TABLE) agar tidak terkena batas 1000 baris PostgREST. (Laporan "SO sebagian = laporan saja", PR #664,
--     memakai salinan aturan penilaian sendiri opname_laporan_hitung; kesamaannya dijaga uji --crosscheck, lihat KONTRAK.md.) Kontrak kolom: lihat docs/evidence/2026-12-04-so-selisih-langsung/KONTRAK.md.
--  2. Gerbang nilai: hanya OWNER dan FINANCE aktif (+ FINANCE yang peran-modulnya terdaftar wajib punya modul laporan; sama dengan read_opname_price_report), cabang gudang
--     lewat user_can_access_branch SEKALI, deny_admin_online. Peran lain (kepala toko, kasir, admin, dokter, Admin Online), anon, dan akun nonaktif DITOLAK (42501)
--     dan tidak menerima data apa pun: layar hitung petugas tetap BUTA terhadap stok sistem (keputusan meeting 14 Agu); fungsi ini bukan untuk layar itu.
--  3. Hanya SO berstatus Terbuka. SO Selesai/Batal ditolak (OPNAME_SELISIH_BUKAN_TERBUKA): angka dari lapisan SEKARANG tidak berarti lagi sesudah posting; yang dijurnal
--     dibaca lewat read_opname_price_report / Laporan Hasil Opname.
--  4. Selisih = hitungan terkunci - foto kunci PERTAMA (coalesce(opname_count_baselines.qty_sistem, opname_counts.qty_sistem)), persis rumus post_opname_atomic.
--     Hanya hitungan yang SUDAH DIKUNCI yang terlihat (isian yang baru diketik ada di browser petugas saja).
--  5. Nilai HPP = PERKIRAAN dengan aturan penilaian yang sama dengan jalur posting, disalin dengan hanya-baca (dibuktikan sama dengan posting nyata oleh uji native):
--       kurang : stock_out_fifo versi live (lapisan urut exp_date NULLS LAST, tanggal, created_at, id; lapisan Rp0 dan kekurangan lapisan ditaksir biaya lapisan berbiaya
--                terakhir yang terpakai, lalu harga masuk terakhir yang diketahui, lalu harga beli master; metode rata-rata bergerak = qty x inventory_effective_unit_cost);
--       lebih  : opname_surplus_cost() x selisih, dibulatkan 2 desimal per baris seperti jurnal posting. Tingkat rata-rata lapisan gudang (yang hampir selalu berlaku saat metode FIFO) dihitung
--                set-based demi kecepatan (disalin persis, dijaga pra-syarat di bawah); semua tingkat lain (rata-rata bergerak, harga masuk terakhir, gudang lain, master, tanpa harga)
--                memanggil opname_surplus_cost() langsung per barang, hanya untuk barang yang membutuhkannya (CASE malas; pemanggilan fungsi lewat generate_series/lateral terukur 20x lebih lambat).
--     Barang tanpa HPP diberi flag_hpp_kosong (kurang: posting akan DITOLAK "Harga modal belum ada"; lebih: diposting tanpa harga). Tidak ada pelonggaran HPP/P03.
--     Hitungan yang bertentangan dengan transaksi (stok sekarang < jumlah kurang) diberi flag_perlu_ulang (posting akan menolak), nilainya tetap ditaksir.
--  6. "Terjual sejak kunci" = mutasi stok (stock_moves) sejak jam kunci PERTAMA barang itu: terjual (penjualan + pemakaian klinik, neto retur/batal), masuk (penerimaan,
--     pembelian, pindah masuk) dan keluar lain (pindah keluar, retur beli, penyesuaian). Kolom terpisah: tidak pernah dicampur ke selisih.
--  7. "Belum dihitung" = sebagian: barang di daftar tanpa hitungan; global: barang stok aktif jenis Persediaan dengan stok <> 0 tanpa hitungan. Ditampilkan TERPISAH
--     (potensi nilai), tidak dianggap nol, tidak masuk total minus/plus.
--
-- ROLLBACK: ROLLBACK.sql (drop function public.opname_selisih_langsung(uuid)). Tidak ada tabel/kolom/trigger/data yang diubah migrasi ini.

set local lock_timeout = '10s';

do $pre$
begin
 if to_regprocedure('public.post_opname_atomic(uuid,date,jsonb)') is null or to_regprocedure('public.stock_out_fifo(uuid,uuid,numeric,text,text,date)') is null
  or to_regprocedure('public.opname_surplus_cost(uuid,uuid,numeric)') is null or to_regprocedure('public.inventory_effective_unit_cost(uuid,uuid)') is null
  or to_regprocedure('public.stock_layer_cost_was_reversed(uuid)') is null or to_regprocedure('public.stock_move_cost_was_reversed(uuid)') is null
  or to_regprocedure('public.user_can_access_branch(uuid)') is null or to_regprocedure('admin_online_private.deny_admin_online()') is null
  or to_regclass('public.opname_counts') is null or to_regclass('public.opname_count_baselines') is null or to_regclass('public.opname_order_items') is null
  or to_regclass('public.inventory_costing_settings') is null or to_regclass('public.item_branch_prices') is null then
  raise exception 'SO_SELISIH_SOURCE_CHANGED: kontrak penilaian/posting opname tidak lengkap';
 end if;
 if to_regprocedure('public.opname_selisih_langsung(uuid)') is not null then
  raise exception 'SO_SELISIH_SOURCE_CHANGED: migrasi sudah terpasang';
 end if;
 -- Aturan penilaian yang DISALIN harus masih seperti saat fungsi ini ditulis; bila salah satu berubah, tinjau ulang penyalinan sebelum memasang.
 if position('order by exp_date nulls last, tanggal, created_at, id' in pg_get_functiondef('public.stock_out_fifo(uuid,uuid,numeric,text,text,date)'::regprocedure))=0
  or position('''opname'', ''penyesuaian''' in pg_get_functiondef('public.stock_out_fifo(uuid,uuid,numeric,text,text,date)'::regprocedure))=0
  or position('v_cost:=p_qty*v_average' in pg_get_functiondef('public.stock_out_fifo(uuid,uuid,numeric,text,text,date)'::regprocedure))=0
  or position('(v_shortfall + v_unpriced_qty) * coalesce(v_fallback_cost, 0)' in pg_get_functiondef('public.stock_out_fifo(uuid,uuid,numeric,text,text,date)'::regprocedure))=0
  or position('nullif(greatest(v_item.buy_price, 0), 0)' in pg_get_functiondef('public.stock_out_fifo(uuid,uuid,numeric,text,text,date)'::regprocedure))=0 then
  raise exception 'SO_SELISIH_SOURCE_CHANGED: stock_out_fifo berubah; salin ulang aturan penilaian kurang';
 end if;
 if position('HPP rata-rata lapisan gudang' in pg_get_functiondef('public.opname_surplus_cost(uuid,uuid,numeric)'::regprocedure))=0
  or position('select sum(l.qty_left*l.unit_cost)/sum(l.qty_left) into v_cost from public.stock_layers l' in pg_get_functiondef('public.opname_surplus_cost(uuid,uuid,numeric)'::regprocedure))=0
  or position('l.qty_left>0 and l.unit_cost>0 and not public.stock_layer_cost_was_reversed(l.id)' in pg_get_functiondef('public.opname_surplus_cost(uuid,uuid,numeric)'::regprocedure))=0
  or position('if v_cost>0 then return query select round(v_cost,6),' in pg_get_functiondef('public.opname_surplus_cost(uuid,uuid,numeric)'::regprocedure))=0 then
  raise exception 'SO_SELISIH_SOURCE_CHANGED: opname_surplus_cost berubah';
 end if;
 if position('opname_surplus_cost' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))=0
  or position('issue_stock_document_recorded' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))=0
  or position('coalesce(b.qty_sistem,c.qty_sistem,s.qty)' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))=0
  or position('round(r.selisih*sur_cost,2)' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))=0 then
  raise exception 'SO_SELISIH_SOURCE_CHANGED: post_opname_atomic berubah; tinjau ulang rumus selisih/nilai';
 end if;
end $pre$;

create function public.opname_selisih_langsung(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' set lock_timeout='8s' as $$
declare
 v_role text; v_doc public.opname_orders%rowtype; v_wh public.warehouses%rowtype;
 v_partial boolean; v_method text; v_avg boolean;
 v_today date:=(now() at time zone 'Asia/Jakarta')::date;
 v_sales text:='^(sale|sales-|wholesale|retur-jual|retur-klinik|klinik|pesanan-selesai)';
 v_rows jsonb; v_sum jsonb; v_alasan jsonb:='[]'::jsonb; v_stok_nol bigint;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or p_order_id is null then
  raise exception 'Akses panel selisih opname ditolak' using errcode='42501';end if;
 perform admin_online_private.deny_admin_online();
 select p.role::text into v_role from public.profiles p where p.id=auth.uid() and p.is_active;
 if v_role is null or v_role not in ('OWNER','FINANCE') then
  raise exception 'Akses panel selisih opname ditolak' using errcode='42501';end if;
 if v_role<>'OWNER' and exists(select 1 from public.role_modules rm where rm.role=v_role::public.user_role)
  and not exists(select 1 from public.role_modules rm where rm.role=v_role::public.user_role and rm.module_id='laporan') then
  raise exception 'Akses modul laporan ditolak' using errcode='42501';end if;
 select * into v_doc from public.opname_orders o where o.id=p_order_id;
 if not found then raise exception 'Perintah opname tidak ditemukan atau tidak dapat diakses' using errcode='42501';end if;
 select * into v_wh from public.warehouses w where w.id=v_doc.warehouse_id;
 if not found or not public.user_can_access_branch(v_wh.branch_id) then
  raise exception 'Perintah opname tidak ditemukan atau tidak dapat diakses' using errcode='42501';end if;
 if v_doc.status::text<>'Terbuka' then
  raise exception 'OPNAME_SELISIH_BUKAN_TERBUKA: SO ini sudah % . Angka perkiraan hanya untuk SO yang masih terbuka; lihat Laporan Hasil Opname untuk angka yang dijurnal.',v_doc.status::text using errcode='P0001';end if;
 select c.method into v_method from public.inventory_costing_settings c where c.id;
 v_avg:=coalesce(v_method='moving_average',false);
 v_partial:=exists(select 1 from public.opname_order_items x where x.order_id=v_doc.id);
 select count(*) into v_stok_nol from public.stock s join public.items i on i.id=s.item_id
  where not v_partial and s.warehouse_id=v_wh.id and s.qty=0 and i.is_active and coalesce(i.item_type,'Persediaan')='Persediaan'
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
  left join cnt on cnt.item_id=i.id left join stk st on st.item_id=i.id left join scope sc on sc.item_id=i.id),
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
   coalesce(n.counted and (not n.is_active or coalesce(n.item_type,'Persediaan')<>'Persediaan' or n.buy_price<0 or n.sell_price<0),false) flag_tidak_valid
  from ln n left join kcost on kcost.item_id=n.item_id left join sv on sv.item_id=n.item_id left join mv on mv.item_id=n.item_id left join lv on lv.item_id=n.item_id)
 select
  (select coalesce(jsonb_agg(jsonb_build_object(
    'item_id',f.item_id,'kode',f.code,'nama',f.name,'satuan',f.unit,'belum_dihitung',not f.counted,'arah',f.arah,
    'qty_sistem_saat_kunci',f.qty_sistem,'qty_hitung',f.qty_fisik,'selisih_qty',f.selisih,'stok_sekarang',f.stok,
    'bergerak_sejak_kunci',f.bergerak,'terjual_sejak_kunci',f.terjual,'masuk_sejak_kunci',f.masuk,'keluar_lain_sejak_kunci',f.keluar_lain,
    'kunci_pertama_at',case when f.counted then f.first_lock end,
    'hpp_satuan_estimasi',f.hpp_unit,'hpp_sumber',f.hpp_sumber,'nilai_hpp_estimasi',f.nilai_hpp,
    'harga_jual',f.harga_jual,'nilai_jual',f.nilai_jual,'potensi_nilai_hpp',f.potensi_hpp,'potensi_nilai_jual',f.potensi_jual,
    'flag_hpp_kosong',f.flag_hpp_kosong,'flag_perlu_ulang',f.flag_perlu_ulang,'flag_di_luar_lingkup',f.flag_di_luar_lingkup,'flag_barang_tidak_valid',f.flag_tidak_valid)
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
    'jumlah_barang_tidak_valid',count(*) filter (where f.flag_tidak_valid)) from fin f)
 into v_rows,v_sum;

 if (v_sum->>'jumlah_dihitung')::int=0 then v_alasan:=v_alasan||to_jsonb('Belum ada barang yang dihitung'::text);end if;
 if (v_sum->>'jumlah_hpp_kosong_kurang')::int>0 then v_alasan:=v_alasan||to_jsonb('Harga modal barang kurang belum ada (posting menolak)'::text);end if;
 if (v_sum->>'jumlah_perlu_ulang')::int>0 then v_alasan:=v_alasan||to_jsonb('Hitungan bertentangan dengan transaksi sesudah kunci (perlu diulang)'::text);end if;
 if (v_sum->>'jumlah_di_luar_lingkup')::int>0 then v_alasan:=v_alasan||to_jsonb('Ada hitungan di luar daftar barang SO sebagian'::text);end if;
 if (v_sum->>'jumlah_barang_tidak_valid')::int>0 then v_alasan:=v_alasan||to_jsonb('Ada barang nonaktif / bukan persediaan / harga tidak valid'::text);end if;

 return jsonb_build_object('versi',1,
  'ringkasan',v_sum||jsonb_build_object(
   'cakupan',case when v_partial then 'sebagian' else 'global' end,'status',v_doc.status::text,'order_id',v_doc.id,'no_opname',v_doc.no_opname,
   'tanggal_mulai',v_doc.tanggal_mulai,'gudang_id',v_wh.id,'gudang',v_wh.name,'cabang_id',v_wh.branch_id,'metode_biaya',v_method,
   'dihitung_pada',now(),'perkiraan',true,
   'catatan','PERKIRAAN: nilai HPP dihitung dari lapisan stok saat ini dengan aturan penilaian posting; angka final = kuitansi saat SO diposting. Belum dihitung tidak dianggap nol.',
   'jumlah_belum_dihitung_stok_nol',v_stok_nol,
   'posting_akan_ditolak',jsonb_array_length(v_alasan)>0,'alasan_posting_ditolak',v_alasan),
  'baris',v_rows);
end$$;
revoke all on function public.opname_selisih_langsung(uuid) from public,anon,service_role;
grant execute on function public.opname_selisih_langsung(uuid) to authenticated;
comment on function public.opname_selisih_langsung(uuid) is
 'Panel selisih langsung SO (hanya baca; OWNER/FINANCE): selisih qty, perkiraan nilai HPP (aturan penilaian posting), nilai jual, terjual sejak kunci, belum dihitung terpisah. Kontrak: docs/evidence/2026-12-04-so-selisih-langsung/KONTRAK.md';

do $check$
declare d text:=pg_get_functiondef('public.opname_selisih_langsung(uuid)'::regprocedure);
begin
 if not (select p.provolatile='s' and p.prosecdef and array_to_string(p.proconfig,',') like '%search_path=""%' from pg_proc p where p.oid='public.opname_selisih_langsung(uuid)'::regprocedure) then
  raise exception 'SO_SELISIH: fungsi harus STABLE SECURITY DEFINER dengan search_path kosong';end if;
 if position('admin_online_private.deny_admin_online' in d)=0 or position('user_can_access_branch' in d)=0 or position('''OWNER'',''FINANCE''' in d)=0 or position('OPNAME_SELISIH_BUKAN_TERBUKA' in d)=0 then
  raise exception 'SO_SELISIH: gerbang peran/cabang/status tidak lengkap';end if;
 if d ~* '(insert +into|update +public|delete +from|stock_out_fifo\(|stock_in_fifo\(|issue_stock_document_recorded|opname_posting_journal|set_config\()' then
  raise exception 'SO_SELISIH: fungsi baca tidak boleh memuat pernyataan tulis';end if;
 if has_function_privilege('anon','public.opname_selisih_langsung(uuid)','EXECUTE') or has_function_privilege('service_role','public.opname_selisih_langsung(uuid)','EXECUTE')
  or not has_function_privilege('authenticated','public.opname_selisih_langsung(uuid)','EXECUTE')
  or exists(select 1 from pg_proc p,aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid='public.opname_selisih_langsung(uuid)'::regprocedure and a.grantee=0) then
  raise exception 'SO_SELISIH: ACL fungsi salah';end if;
end $check$;
