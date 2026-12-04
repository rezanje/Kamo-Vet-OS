-- SELISIH LANGSUNG SO (PR B), perintah Andri 4 Des 2026 "GO SISTEM SO TERBARU SO ACC SEMUA": tampilkan LANGSUNG kondisi selisih stok opname
-- (minus qty, minus nilai HPP, minus nilai harga jual, plus, neto, "terjual sejak kunci", "belum dihitung" terpisah) saat hitungan masuk, sebelum/tanpa posting.
-- Apply as ONE transaction (seluruh file satu transaksi; file ini sengaja tanpa begin/commit sendiri). Migrasi ini HANYA menambah TIGA fungsi (dua baca + satu gerbang internal).
--
-- PUTARAN "HITUNG LANGSUNG / REAL TIME" (keputusan pemilik, Andri 4 Des 2026 "Saya minta SO nya real time"): (1) petugas yang boleh MENGHITUNG di SO itu melihat stok
-- sistem, HPP dan harga jual di layar hitung; (2) nilai (HPP, harga jual) terlihat untuk SEMUA petugas SO, bukan hanya Owner/Finance; (3) berlaku untuk SEMUA SO (sebagian
-- dan global). Ini MELEBARKAN keterlihatan HPP ke petugas secara sadar (keputusan pemilik). Yang berubah dibanding draf awal PR ini (daftar lengkap: DELTA-REAL-TIME.md):
--   a. gerbang SATU fungsi internal opname_selisih_gerbang(order): OWNER, FINANCE (aturan lama), dan PETUGAS = pemakai yang lolos gerbang SIMPAN LAPORAN SO (#664)
--      opname_laporan_akses = stock_document_access(cabang,'pos') ATAU shift petshop terbuka miliknya di cabang gudang itu (gerbang yang sama dengan opname_posting_access
--      dan cancel_opname_draft); cabang lain, Admin Online, akun nonaktif, anon, peran tanpa hak hitung ditolak. Bila sakelar "wajib petugas" (#662, tabel opname_petugas_aturan)
--      MENYALA untuk SO itu: hanya OWNER atau petugas aktif yang ditugaskan (dan hanya barang dalam kategori tugasnya) yang melihat; sakelar mati / tabel belum ada = semua yang boleh menghitung.
--   b. opname_selisih_langsung memakai gerbang itu (nilai baris dan total hanya untuk barang yang boleh dilihat pemakai); isi/rumus nilai TIDAK berubah.
--   c. opname_hitung_langsung(order): data layar hitung (stok sekarang atau foto kunci pertama, lapisan sisa urut FIFO, harga jual, HPP lebih/rata-rata) agar peramban menghitung
--      selisih dan nilai per ketukan tanpa menunggu server (rumus FIFO sama dengan posting; dibuktikan uji terhadap posting nyata dan terhadap panel).
--
-- ATURAN
--  1. public.opname_selisih_langsung(p_order_id uuid) returns jsonb: STABLE, SECURITY DEFINER, search_path kosong, tanpa satu pun pernyataan tulis. Mengembalikan
--       { versi:1, ringkasan:{...}, baris:[...] }.  jsonb (bukan TABLE) agar tidak terkena batas 1000 baris PostgREST. (Laporan "SO sebagian = laporan saja", PR #664,
--     memakai salinan aturan penilaian sendiri opname_laporan_hitung; kesamaannya dijaga uji --crosscheck, lihat KONTRAK.md.) Kontrak kolom: lihat docs/evidence/2026-12-04-so-selisih-langsung/KONTRAK.md.
--  2. Gerbang nilai (opname_selisih_gerbang, dipakai KEDUA fungsi baca): OWNER; FINANCE aktif (+ FINANCE yang peran-modulnya terdaftar wajib punya modul laporan; sama dengan
--     read_opname_price_report); PETUGAS = yang lolos opname_laporan_akses 'STAF' (stock_document_access 'pos' atau shift petshop terbuka sendiri di cabang gudang itu);
--     cabang gudang lewat user_can_access_branch, deny_admin_online. Anon, tanpa login, akun nonaktif, Admin Online, cabang lain dan peran tanpa hak hitung DITOLAK (42501)
--     tanpa data apa pun. Sakelar wajib petugas MENYALA (#662): hanya OWNER / petugas yang ditugaskan (per kategori). (Keputusan pemilik 4 Des 2026 menggantikan "layar
--     hitung buta stok sistem" dari meeting 14 Agustus: petugas kini melihat stok sistem, HPP dan harga jual.)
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
  or to_regclass('public.inventory_costing_settings') is null or to_regclass('public.item_branch_prices') is null
  or to_regprocedure('public.opname_laporan_akses(uuid,boolean)') is null or to_regprocedure('public.opname_posting_access(uuid)') is null
  or to_regprocedure('public.cancel_opname_draft(uuid,text)') is null or to_regprocedure('public.stock_document_access(uuid,text)') is null
  or to_regclass('public.items') is null or to_regclass('public.profiles') is null then
  raise exception 'SO_SELISIH_SOURCE_CHANGED: kontrak penilaian/posting opname tidak lengkap';
 end if;
 if to_regprocedure('public.opname_selisih_langsung(uuid)') is not null or to_regprocedure('public.opname_hitung_langsung(uuid)') is not null
  or to_regprocedure('public.opname_selisih_gerbang(uuid)') is not null then
  raise exception 'SO_SELISIH_SOURCE_CHANGED: migrasi sudah terpasang';
 end if;
 -- Kesamaan gerbang (paritas "siapa boleh menghitung"): gerbang laporan #664, gerbang posting dan gerbang batal draf harus MASIH berbunyi sama; bila salah satu berubah,
 -- tinjau ulang siapa yang boleh melihat nilai sebelum memasang.
 if position('perform public.stock_document_access(v_branch,''pos'')' in pg_get_functiondef('public.opname_laporan_akses(uuid,boolean)'::regprocedure))=0
  or position('cs.opened_by=auth.uid() and cs.branch_id=v_branch and cs.status=''open'' and cs.shift_type=''petshop''' in pg_get_functiondef('public.opname_laporan_akses(uuid,boolean)'::regprocedure))=0
  or position('FINANCE_NILAI' in pg_get_functiondef('public.opname_laporan_akses(uuid,boolean)'::regprocedure))=0
  or position('admin_online_private.deny_admin_online' in pg_get_functiondef('public.opname_laporan_akses(uuid,boolean)'::regprocedure))=0
  or position('perform public.stock_document_access(branch,''pos'')' in pg_get_functiondef('public.opname_posting_access(uuid)'::regprocedure))=0
  or position('shift_type=''petshop''' in pg_get_functiondef('public.opname_posting_access(uuid)'::regprocedure))=0
  or position('perform public.stock_document_access(branch,''pos'')' in pg_get_functiondef('public.cancel_opname_draft(uuid,text)'::regprocedure))=0
  or position('shift_type=''petshop''' in pg_get_functiondef('public.cancel_opname_draft(uuid,text)'::regprocedure))=0 then
  raise exception 'SO_SELISIH_SOURCE_CHANGED: gerbang hitung/posting/laporan berubah; samakan siapa yang boleh melihat nilai';
 end if;
 -- Sakelar wajib petugas (#662) opsional: bila tabelnya sudah ada, kolom yang dibaca harus ada (fungsi membacanya secara dinamis; tabel belum ada = sakelar dianggap mati).
 if to_regclass('public.opname_petugas_aturan') is not null and (to_regclass('public.opname_petugas') is null
  or (select count(*) from pg_attribute a where a.attrelid=to_regclass('public.opname_petugas_aturan') and a.attname in('order_id','wajib') and not a.attisdropped)<>2
  or (select count(*) from pg_attribute a where a.attrelid=to_regclass('public.opname_petugas') and a.attname in('order_id','user_id','category_id','status') and not a.attisdropped)<>4) then
  raise exception 'SO_SELISIH_SOURCE_CHANGED: tabel petugas SO (#662) berubah bentuk';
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
  or position('round(r.selisih*sur_cost,2)' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))=0
  -- penegak yang dicerminkan peringatan panel/layar hitung (saldo vs lapisan, hasil lama): harus masih ada dengan bunyi yang sama
  or position('greatest(s.qty,0) is distinct from (select coalesce(sum(l.qty_left),0) from public.stock_layers l where l.warehouse_id=wh.id and l.item_id=s.item_id)' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))=0
  or position('(l.unit_cost<0 or l.unit_cost::text in(''NaN'',''Infinity'',''-Infinity''))' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))=0
  or position('if exists(select 1 from public.opname_results where order_id=doc.id) then raise exception' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))=0
  or position('perform public.opname_posting_access(doc.warehouse_id)' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))=0 then
  raise exception 'SO_SELISIH_SOURCE_CHANGED: post_opname_atomic berubah; tinjau ulang rumus selisih/nilai';
 end if;
end $pre$;

create function public.opname_selisih_gerbang(p_order uuid,out kelas text,out wh uuid,out branch uuid,out saring boolean,out semua boolean,out kategori uuid[])
returns record language plpgsql security definer set search_path='' set lock_timeout='8s' as $$
-- Gerbang SATU-SATUNYA bagi opname_selisih_langsung dan opname_hitung_langsung (tidak untuk klien: tanpa EXECUTE).
-- kelas OWNER | FINANCE | PETUGAS; saring/semua/kategori = barang yang boleh dilihat PETUGAS saat sakelar wajib petugas (#662) menyala (kategori tugas; semua = ditugaskan "semua barang").
declare v_kelas text;v_n bigint;v_wajib boolean:=false;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or p_order is null then
  raise exception 'Akses selisih opname ditolak' using errcode='42501';end if;
 perform admin_online_private.deny_admin_online();
 select o.warehouse_id into wh from public.opname_orders o where o.id=p_order;
 if wh is null then raise exception 'Akses selisih opname ditolak' using errcode='42501';end if;
 v_kelas:=public.opname_laporan_akses(wh,false);
 kelas:=case v_kelas when 'OWNER' then 'OWNER' when 'FINANCE_NILAI' then 'FINANCE' when 'STAF' then 'PETUGAS' end;
 if kelas is null then raise exception 'Akses selisih opname ditolak' using errcode='42501';end if;
 select w.branch_id into branch from public.warehouses w where w.id=wh;
 saring:=false;semua:=true;kategori:='{}'::uuid[];
 -- Sakelar #662 dibaca hanya bila tabelnya ada. Dua IF bersarang (bukan satu ekspresi): PostgreSQL merencanakan SATU ekspresi utuh, jadi rujukan ke tabel yang belum ada
 -- harus berada di pernyataan yang tidak dijalankan.
 if kelas='PETUGAS' and to_regclass('public.opname_petugas_aturan') is not null then
  select coalesce((select a.wajib from public.opname_petugas_aturan a where a.order_id=p_order),false) into v_wajib;
  if v_wajib then
   saring:=true;
   select count(*),coalesce(bool_or(g.category_id is null),false),coalesce(array_agg(distinct g.category_id) filter (where g.category_id is not null),'{}'::uuid[]) into v_n,semua,kategori
    from public.opname_petugas g join public.profiles gp on gp.id=g.user_id and gp.is_active
    where g.order_id=p_order and g.user_id=auth.uid() and g.status='aktif';
   if v_n=0 then raise exception 'Akses selisih opname ditolak' using errcode='42501';end if;
  end if;
 end if;
end$$;
revoke all on function public.opname_selisih_gerbang(uuid) from public,anon,authenticated,service_role;

create function public.opname_selisih_langsung(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' set lock_timeout='8s' as $$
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
end$$;

-- ═══ opname_hitung_langsung: data layar hitung (peramban menghitung selisih/nilai per ketukan) ═══════════════════════════════
-- Per barang yang boleh dilihat pemakai: stok sekarang, hitungan terkunci + foto kunci pertama + terjual/masuk sejak kunci (bila sudah dikunci), harga jual cabang,
-- lapisan sisa urut FIFO [qty_left, biaya] (bukan rata-rata bergerak), harga masuk terakhir yang diketahui (kn, hanya bila lapisan kosong/ada lapisan Rp0), harga beli master,
-- HPP rata-rata bergerak (avg), HPP satuan untuk selisih LEBIH (sur, sumber sama dengan opname_selisih_langsung). Peramban menjalankan rumus penilaian yang SAMA dengan
-- jalur posting (src/lib/opname-hitung-langsung.ts); uji native membandingkan hasilnya dengan opname_selisih_langsung dan posting nyata.
create function public.opname_hitung_langsung(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' set lock_timeout='8s' as $$
declare
 g record; v_doc public.opname_orders%rowtype; v_wh public.warehouses%rowtype;
 v_partial boolean; v_method text; v_avg boolean;
 v_today date:=(now() at time zone 'Asia/Jakarta')::date;
 v_sales text:='^(sale|sales-|wholesale|retur-jual|retur-klinik|klinik|pesanan-selesai)';
 v_rows jsonb; v_per jsonb:='[]'::jsonb; v_br_aktif boolean;
begin
 perform admin_online_private.deny_admin_online();
 select * into g from public.opname_selisih_gerbang(p_order_id);
 select * into v_doc from public.opname_orders o where o.id=p_order_id;
 select * into v_wh from public.warehouses w where w.id=g.wh;
 if v_doc.id is null or v_wh.id is null then raise exception 'Akses selisih opname ditolak' using errcode='42501';end if;
 if v_doc.status::text<>'Terbuka' then
  raise exception 'OPNAME_SELISIH_BUKAN_TERBUKA: SO ini sudah % . Angka hitung langsung hanya untuk SO yang masih terbuka.',v_doc.status::text using errcode='P0001';end if;
 select c.method into v_method from public.inventory_costing_settings c where c.id;
 v_avg:=coalesce(v_method='moving_average',false);
 v_partial:=exists(select 1 from public.opname_order_items x where x.order_id=v_doc.id);

 with
 cnt as (
  select c.item_id,c.qty_fisik,coalesce(b.qty_sistem,c.qty_sistem) qty_sistem,coalesce(b.first_locked_at,c.locked_at) first_lock
  from public.opname_counts c left join public.opname_count_baselines b on b.order_id=c.order_id and b.item_id=c.item_id
  where c.order_id=v_doc.id),
 scope as (select x.item_id from public.opname_order_items x where x.order_id=v_doc.id),
 -- foto kunci PERTAMA yang bertahan sesudah Buka kunci (hitungan dihapus, foto tetap): hitungan berikutnya tetap dibandingkan dengan foto itu (trigger opname_counts_tetapkan_baseline)
 bl as (
  select b.item_id,b.qty_sistem,b.first_locked_at first_lock from public.opname_count_baselines b
  where b.order_id=v_doc.id and not exists(select 1 from public.opname_counts c where c.order_id=b.order_id and c.item_id=b.item_id)),
 stk as (select s.item_id,s.qty from public.stock s where s.warehouse_id=v_wh.id),
 cand as (
  select cnt.item_id from cnt
  union select scope.item_id from scope
  union select bl.item_id from bl
  union select s.item_id from stk s where not v_partial),
 base as (
  select i.id item_id,i.buy_price,i.sell_price,i.is_active,i.item_type,
   cnt.qty_fisik,cnt.qty_sistem,cnt.first_lock,(cnt.item_id is not null) counted,(sc.item_id is not null) in_scope,
   bl.qty_sistem foto_sistem,bl.first_lock foto_sejak,
   coalesce(st.qty,0) stok,
   coalesce((select bp.sell_price from public.item_branch_prices bp where bp.item_id=i.id and bp.branch_id=v_wh.branch_id and bp.unit=i.unit),i.sell_price) harga_jual
  from cand join public.items i on i.id=cand.item_id
  left join cnt on cnt.item_id=i.id left join bl on bl.item_id=i.id left join stk st on st.item_id=i.id left join scope sc on sc.item_id=i.id
  where not g.saring or g.semua or coalesce(i.category_id=any(g.kategori),false)),
 lay as (
  select l.item_id,sum(l.qty_left*l.unit_cost) nilai,bool_or(l.unit_cost=0) ada_nol,
   case when not v_avg then jsonb_agg(jsonb_build_array(l.qty_left,l.unit_cost) order by l.exp_date nulls last,l.tanggal,l.created_at,l.id) end lap
  from public.stock_layers l join base b on b.item_id=l.item_id
  where l.warehouse_id=v_wh.id and l.qty_left>0 group by l.item_id),
 nk as (select b.item_id from base b left join lay on lay.item_id=b.item_id where not v_avg and (lay.item_id is null or lay.ada_nol)),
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
 sv0 as (
  select b.item_id,round(sum(l.qty_left*l.unit_cost)/sum(l.qty_left),6) unit_cost from base b
  join public.stock_layers l on l.warehouse_id=v_wh.id and l.item_id=b.item_id and l.qty_left>0 and l.unit_cost>0 and not public.stock_layer_cost_was_reversed(l.id)
  where not v_avg group by b.item_id having sum(l.qty_left*l.unit_cost)/sum(l.qty_left)>0),
 sv as (
  select b.item_id,coalesce(s0.unit_cost,(c.j->>'unit_cost')::numeric) unit_cost,case when s0.unit_cost is not null then 'HPP rata-rata lapisan gudang' else c.j->>'source' end source
  from base b left join sv0 s0 on s0.item_id=b.item_id
  left join lateral (select case when s0.unit_cost is null then (select to_jsonb(f) from public.opname_surplus_cost(v_wh.id,b.item_id,b.buy_price) f) end j) c on true),
 mv as (
  select m.item_id,
   coalesce(-sum(m.qty) filter (where m.source ~ v_sales),0) terjual,
   coalesce(sum(m.qty) filter (where m.qty>0 and m.source !~ v_sales),0) masuk,
   coalesce(-sum(m.qty) filter (where m.qty<0 and m.source !~ v_sales),0) keluar_lain
  from (select c0.item_id,c0.first_lock from cnt c0 union all select b0.item_id,b0.first_lock from bl b0) cnt
  join base b on b.item_id=cnt.item_id join public.stock_moves m on m.warehouse_id=v_wh.id and m.item_id=cnt.item_id and m.created_at>cnt.first_lock
  group by m.item_id),
 lbad as (select distinct l8.item_id from public.stock_layers l8 where l8.warehouse_id=v_wh.id and (l8.unit_cost<0 or l8.unit_cost::text in('NaN','Infinity','-Infinity')))
 select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
   'item_id',b.item_id,'stok',b.stok,'harga_jual',b.harga_jual,'beli',b.buy_price,
   'valid',(b.is_active and coalesce(b.item_type,'Persediaan')='Persediaan' and b.buy_price>=0 and b.sell_price>=0),
   'nilai_lapisan',coalesce(lay.nilai,0),'lap',lay.lap,'kn',kn.unit_cost,
   'tak_konsisten',case when (exists(select 1 from public.stock s9 where s9.warehouse_id=v_wh.id and s9.item_id=b.item_id and (s9.qty::text in('NaN','Infinity','-Infinity') or greatest(s9.qty,0) is distinct from (select coalesce(sum(l9.qty_left),0) from public.stock_layers l9 where l9.warehouse_id=v_wh.id and l9.item_id=s9.item_id and l9.qty_left>0))) or b.item_id in(select lbad.item_id from lbad)) then true end,
   'avg',case when v_avg then coalesce(public.inventory_effective_unit_cost(v_wh.id,b.item_id),0) end,
   'sur',sv.unit_cost,'sur_sumber',sv.source,
   'kunci',case when b.counted then jsonb_build_object('hitung',b.qty_fisik,'sistem',b.qty_sistem,'sejak',b.first_lock,
      'terjual',coalesce(mv.terjual,0),'masuk',coalesce(mv.masuk,0),'keluar_lain',coalesce(mv.keluar_lain,0)) end,
   'foto',case when not b.counted and b.foto_sistem is not null then jsonb_build_object('sistem',b.foto_sistem,'sejak',b.foto_sejak,
      'terjual',coalesce(mv.terjual,0),'masuk',coalesce(mv.masuk,0),'keluar_lain',coalesce(mv.keluar_lain,0)) end))
   order by b.item_id),'[]'::jsonb) into v_rows
 from base b left join lay on lay.item_id=b.item_id left join kn on kn.item_id=b.item_id left join sv on sv.item_id=b.item_id left join mv on mv.item_id=b.item_id;

 -- peringatan tingkat SO (alasan posting akan menolak yang tidak bergantung pada hitungan; teks sama dengan panel)
 select b.is_active into v_br_aktif from public.branches b where b.id=v_wh.branch_id;
 if not coalesce(v_wh.is_active,false) then v_per:=v_per||to_jsonb('Gudang SO ini tidak aktif (posting menolak)'::text);end if;
 if not coalesce(v_br_aktif,false) then v_per:=v_per||to_jsonb('Cabang SO ini tidak aktif (posting menolak)'::text);end if;
 if exists(select 1 from public.opname_results r where r.order_id=v_doc.id) then v_per:=v_per||to_jsonb('SO ini sudah punya hasil/posting parsial lama (posting menolak; rekonsiliasi hasil asal)'::text);end if;
 return jsonb_build_object('versi',1,'order_id',v_doc.id,'no_opname',v_doc.no_opname,'status',v_doc.status::text,'cakupan',case when v_partial then 'sebagian' else 'global' end,
  'peringatan',v_per,'metode_biaya',v_method,'gudang_id',v_wh.id,'cabang_id',v_wh.branch_id,'peran_lihat',g.kelas,'disaring_petugas',g.saring,'diambil_pada',now(),'perkiraan',true,
  'barang',v_rows);
end$$;
revoke all on function public.opname_selisih_langsung(uuid) from public,anon,authenticated,service_role;
revoke all on function public.opname_hitung_langsung(uuid) from public,anon,authenticated,service_role;
grant execute on function public.opname_selisih_langsung(uuid) to authenticated;
grant execute on function public.opname_hitung_langsung(uuid) to authenticated;
comment on function public.opname_selisih_langsung(uuid) is
 'Panel selisih langsung SO (hanya baca; OWNER/FINANCE/PETUGAS yang boleh menghitung di SO itu): selisih qty, perkiraan nilai HPP (aturan penilaian posting), nilai jual, terjual sejak kunci, belum dihitung terpisah. Kontrak: docs/evidence/2026-12-04-so-selisih-langsung/KONTRAK.md';
comment on function public.opname_hitung_langsung(uuid) is
 'Data layar hitung SO (hanya baca; gerbang sama dengan panel selisih langsung): stok sekarang/foto kunci, lapisan FIFO, HPP lebih, harga jual per barang agar peramban menghitung selisih dan nilai per ketukan. Kontrak: docs/evidence/2026-12-04-so-selisih-langsung/KONTRAK.md';
comment on function public.opname_selisih_gerbang(uuid) is
 'Gerbang internal (tanpa EXECUTE klien): OWNER | FINANCE | PETUGAS yang boleh menghitung di SO itu (gerbang simpan laporan #664) + penyaringan sakelar wajib petugas (#662).';

do $check$
declare d text:=pg_get_functiondef('public.opname_selisih_langsung(uuid)'::regprocedure);h text:=pg_get_functiondef('public.opname_hitung_langsung(uuid)'::regprocedure);
 gg text:=pg_get_functiondef('public.opname_selisih_gerbang(uuid)'::regprocedure);f text;
begin
 if not (select p.provolatile='s' and p.prosecdef and array_to_string(p.proconfig,',') like '%search_path=""%' from pg_proc p where p.oid='public.opname_selisih_langsung(uuid)'::regprocedure) then
  raise exception 'SO_SELISIH: fungsi harus STABLE SECURITY DEFINER dengan search_path kosong';end if;
 if not (select p.provolatile='s' and p.prosecdef and array_to_string(p.proconfig,',') like '%search_path=""%' from pg_proc p where p.oid='public.opname_hitung_langsung(uuid)'::regprocedure) then
  raise exception 'SO_SELISIH: opname_hitung_langsung harus STABLE SECURITY DEFINER dengan search_path kosong';end if;
 if not (select p.prosecdef and array_to_string(p.proconfig,',') like '%search_path=""%' from pg_proc p where p.oid='public.opname_selisih_gerbang(uuid)'::regprocedure) then
  raise exception 'SO_SELISIH: gerbang harus SECURITY DEFINER dengan search_path kosong';end if;
 if position('admin_online_private.deny_admin_online' in d)=0 or position('opname_selisih_gerbang' in d)=0 or position('OPNAME_SELISIH_BUKAN_TERBUKA' in d)=0
  or position('admin_online_private.deny_admin_online' in h)=0 or position('opname_selisih_gerbang' in h)=0 or position('OPNAME_SELISIH_BUKAN_TERBUKA' in h)=0
  or position('admin_online_private.deny_admin_online' in gg)=0 or position('opname_laporan_akses(wh,false)' in gg)=0 or position('''STAF'' then ''PETUGAS''' in gg)=0 or position('''FINANCE_NILAI'' then ''FINANCE''' in gg)=0 then
  raise exception 'SO_SELISIH: gerbang peran/cabang/status tidak lengkap';end if;
 foreach f in array array[d,h,gg] loop
  if f ~* '(insert +into|update +public|delete +from|stock_out_fifo\(|stock_in_fifo\(|issue_stock_document_recorded|opname_posting_journal|set_config\()' then
   raise exception 'SO_SELISIH: fungsi baca tidak boleh memuat pernyataan tulis';end if;
 end loop;
 if has_function_privilege('anon','public.opname_selisih_langsung(uuid)','EXECUTE') or has_function_privilege('service_role','public.opname_selisih_langsung(uuid)','EXECUTE')
  or not has_function_privilege('authenticated','public.opname_selisih_langsung(uuid)','EXECUTE')
  or has_function_privilege('anon','public.opname_hitung_langsung(uuid)','EXECUTE') or has_function_privilege('service_role','public.opname_hitung_langsung(uuid)','EXECUTE')
  or not has_function_privilege('authenticated','public.opname_hitung_langsung(uuid)','EXECUTE')
  or has_function_privilege('anon','public.opname_selisih_gerbang(uuid)','EXECUTE') or has_function_privilege('service_role','public.opname_selisih_gerbang(uuid)','EXECUTE')
  or has_function_privilege('authenticated','public.opname_selisih_gerbang(uuid)','EXECUTE')
  or exists(select 1 from pg_proc p,aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid in('public.opname_selisih_langsung(uuid)'::regprocedure,'public.opname_hitung_langsung(uuid)'::regprocedure,'public.opname_selisih_gerbang(uuid)'::regprocedure) and a.grantee=0) then
  raise exception 'SO_SELISIH: ACL fungsi salah';end if;
end $check$;