-- ROLLBACK SO-PARSIAL-RUPIAH-ADMIN (migrasi 20261225200000_so_parsial_rupiah_admin.sql).
-- Memasang ulang definisi PERSIS sebelumnya (pg_get_functiondef production, diambil 2026-12-08 sebelum perubahan; md5 baca=451ac9b6a0ef90d62825244e26aa40b1 daftar=8bc5b3a907d5b195a62d7b19f9c96567) lalu menghapus fungsi privat gerbang nilai.
-- Efek: Admin dan Admin Umum kembali hanya melihat qty pada laporan SO sebagian (Owner dan Finance tetap melihat Rupiah). Tidak ada data/tabel yang diubah migrasi ini, jadi tidak ada data yang perlu dipulihkan.
-- ACL fungsi tidak berubah (create or replace mempertahankannya). Jalankan dalam SATU transaksi: begin; <file ini>; commit;
set local lock_timeout = '10s';

CREATE OR REPLACE FUNCTION public.baca_opname_laporan(p_laporan_id uuid DEFAULT NULL::uuid, p_order_id uuid DEFAULT NULL::uuid, p_revisi integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end$function$;

CREATE OR REPLACE FUNCTION public.daftar_opname_laporan(p_warehouse uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end$function$;

drop function public.opname_laporan_nilai_boleh(text);
do $rb$
begin
 if to_regprocedure('public.opname_laporan_nilai_boleh(text)') is not null
  or position('opname_laporan_nilai_boleh' in pg_get_functiondef('public.baca_opname_laporan(uuid,uuid,integer)'::regprocedure))<>0
  or position('opname_laporan_nilai_boleh' in pg_get_functiondef('public.daftar_opname_laporan(uuid,integer,integer)'::regprocedure))<>0
  or not has_function_privilege('authenticated','public.baca_opname_laporan(uuid,uuid,integer)','EXECUTE') or has_function_privilege('anon','public.baca_opname_laporan(uuid,uuid,integer)','EXECUTE')
  or not has_function_privilege('authenticated','public.daftar_opname_laporan(uuid,integer,integer)','EXECUTE') or has_function_privilege('anon','public.daftar_opname_laporan(uuid,integer,integer)','EXECUTE') then
  raise exception 'RUPIAH_ADMIN_ROLLBACK: pemulihan tidak lengkap';
 end if;
end $rb$;
