-- SO PARSIAL (LSP): angka Rupiah juga untuk ADMIN dan ADMIN_UMUM (perintah Andri 8 Des 2026: "untuk SO parsial minimal level admin dimunculkan aja angka rupiahnya").
-- Apply as ONE transaction (file tanpa begin/commit sendiri). Hanya dua fungsi baca #664 diganti (create or replace, ACL sama) + SATU fungsi privat baru. Tidak ada tabel, kolom, data, stok, lapisan, jurnal, trigger, kebijakan RLS yang disentuh.
--
-- SEBELUM: kolom nilai (perkiraan modal HPP kurang/lebih/neto, harga jual, ringkasan_nilai) di baca_opname_laporan dan daftar_opname_laporan hanya untuk akses 'OWNER' dan 'FINANCE_NILAI'
--          (Owner dan Finance). Admin / Admin Umum lolos gerbang baca sebagai 'STAF' dan hanya menerima qty.
-- SESUDAH: gerbang nilai = fungsi privat BARU public.opname_laporan_nilai_boleh(akses text) (tanpa EXECUTE untuk klien):
--   * 'OWNER' dan 'FINANCE_NILAI' -> ya (tidak berubah);
--   * 'STAF' DAN profil aktif peran ADMIN atau ADMIN_UMUM -> ya, KECUALI Owner mengatur Akses Grup peran itu dengan daftar modul yang tidak memuat 'laporan'
--     (aturan yang sama dengan Finance: nilai = laporan; peran tanpa baris modul = bawaan, ya);
--   * selain itu (STAFF, DOCTOR, kasir dengan shift, FINANCE tanpa modul laporan) -> tidak: qty saja, kolom nilai TIDAK ADA di jawaban.
--   Admin Online tetap ditolak (deny_admin_online di baca/daftar, sebelum apa pun); cabang tetap lewat opname_laporan_akses -> user_can_access_branch (tidak diubah).
-- TIDAK DIUBAH (sengaja): public.opname_laporan_akses (juga dipakai opname_selisih_gerbang #665 dan ringkasan tutup shift #672), simpan/ubah/batalkan (ubah dan batal tetap HANYA Owner),
--   ringkasan_so_parsial_tutup_shift (#672: hanya NILAI JUAL, tanpa modal, untuk semua peran: keputusan 7 Des), panel selisih langsung #665, post_opname_atomic. Laporan sebagian tidak pernah mengubah stok/jurnal.
-- Nilai modal = perkiraan HPP FIFO yang SUDAH tersimpan di opname_laporan_items saat laporan disimpan; fungsi ini tidak menghitung ulang dan tidak membaca lapisan stok.
-- Rollback: docs/rollback/2026-12-08-so-parsial-rupiah-admin-ROLLBACK.sql (mengembalikan dua fungsi persis seperti sebelumnya, lalu menghapus fungsi privat).

do $pre$
declare v_b text;v_d text;v_a text;
begin
 if to_regprocedure('public.baca_opname_laporan(uuid,uuid,integer)') is null or to_regprocedure('public.daftar_opname_laporan(uuid,integer,integer)') is null or to_regprocedure('public.opname_laporan_akses(uuid,boolean)') is null
  or to_regprocedure('admin_online_private.deny_admin_online()') is null or to_regclass('public.opname_laporan_items') is null then
  raise exception 'RUPIAH_ADMIN_PRECONDITION: migrasi SO laporan (#664) belum terpasang';
 end if;
 if to_regprocedure('public.opname_laporan_nilai_boleh(text)') is not null then
  raise exception 'RUPIAH_ADMIN_SOURCE_CHANGED: gerbang nilai sudah terpasang';
 end if;
 v_b:=pg_get_functiondef('public.baca_opname_laporan(uuid,uuid,integer)'::regprocedure);v_d:=pg_get_functiondef('public.daftar_opname_laporan(uuid,integer,integer)'::regprocedure);v_a:=pg_get_functiondef('public.opname_laporan_akses(uuid,boolean)'::regprocedure);
 -- Dua pembaca harus persis seperti yang ditulis #664 (jangan menimpa perubahan orang lain): kedua kalimat gerbang lama harus ada tepat satu kali.
 if position('nilai:=akses in(''OWNER'',''FINANCE_NILAI'');' in v_b)=0 or position('allowed->>(l.warehouse_id::text) in(''OWNER'',''FINANCE_NILAI'')' in v_d)=0
  or position('admin_online_private.deny_admin_online' in v_b)=0 or position('admin_online_private.deny_admin_online' in v_d)=0
  or position('opname_laporan_nilai_boleh' in v_b)<>0 or position('opname_laporan_nilai_boleh' in v_d)<>0 then
  raise exception 'RUPIAH_ADMIN_SOURCE_CHANGED: baca/daftar_opname_laporan tidak seperti #664; tinjau ulang';
 end if;
 if md5(v_b)<>'451ac9b6a0ef90d62825244e26aa40b1' or md5(v_d)<>'8bc5b3a907d5b195a62d7b19f9c96567' or md5(v_a)<>'d70d47a8aa45fa6d441d0fd565604d1b' then
  raise exception 'RUPIAH_ADMIN_SOURCE_CHANGED: definisi baca/daftar/akses berbeda dari yang dikaji (md5)';
 end if;
end $pre$;

-- Gerbang nilai SATU-SATUNYA untuk dua pembaca laporan (tidak untuk klien). p_akses = hasil opname_laporan_akses (sudah lolos login, cabang, Admin Online).
create function public.opname_laporan_nilai_boleh(p_akses text) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare v_role text;
begin
 if p_akses in('OWNER','FINANCE_NILAI') then return true; end if;
 if p_akses is distinct from 'STAF' or auth.uid() is null or coalesce(auth.role(),'')<>'authenticated' then return false; end if;
 select p.role::text into v_role from public.profiles p where p.id=auth.uid() and p.is_active;
 if v_role in('ADMIN','ADMIN_UMUM') then
  -- Akses Grup: bila peran punya daftar modul dan 'laporan' tidak ada di dalamnya, Owner sengaja menutup laporan: qty saja (sama dengan Finance).
  return not exists(select 1 from public.role_modules rm where rm.role=v_role::public.user_role)
      or exists(select 1 from public.role_modules rm where rm.role=v_role::public.user_role and rm.module_id='laporan');
 end if;
 return false;
end$$;
revoke all on function public.opname_laporan_nilai_boleh(text) from public,anon,authenticated,service_role;

create or replace function public.baca_opname_laporan(p_laporan_id uuid default null,p_order_id uuid default null,p_revisi integer default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare lap public.opname_laporan%rowtype;ord public.opname_orders%rowtype;wh public.warehouses%rowtype;akses text;nilai boolean;rev public.opname_laporan_revisi%rowtype;want integer;br text;
begin
 perform admin_online_private.deny_admin_online();
 if p_laporan_id is null and p_order_id is null then raise exception 'Laporan atau perintah wajib diisi';end if;
 if p_laporan_id is not null then select * into lap from public.opname_laporan where id=p_laporan_id;
 else select * into lap from public.opname_laporan where order_id=p_order_id; end if;
 if not found then raise exception 'Laporan tidak ditemukan atau tidak dapat diakses' using errcode='42501';end if;
 akses:=public.opname_laporan_akses(lap.warehouse_id,true);
 nilai:=public.opname_laporan_nilai_boleh(akses);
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

create or replace function public.daftar_opname_laporan(p_warehouse uuid default null,p_limit integer default 100,p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare r record;allowed jsonb:='{}'::jsonb;nilai_wh jsonb:='{}'::jsonb;v text;lim integer:=least(greatest(coalesce(p_limit,100),1),500);off integer:=greatest(coalesce(p_offset,0),0);total integer;rows jsonb;
begin
 perform admin_online_private.deny_admin_online();
 for r in select distinct l.warehouse_id from public.opname_laporan l where p_warehouse is null or l.warehouse_id=p_warehouse loop
  v:=public.opname_laporan_akses(r.warehouse_id,false);
  if v is not null then allowed:=allowed||jsonb_build_object(r.warehouse_id::text,v);
   if public.opname_laporan_nilai_boleh(v) then nilai_wh:=nilai_wh||jsonb_build_object(r.warehouse_id::text,true); end if;
  end if;
 end loop;
 select count(*) into total from public.opname_laporan l where allowed ? l.warehouse_id::text and (p_warehouse is null or l.warehouse_id=p_warehouse);
 select coalesce(jsonb_agg(x.j order by x.dibuat desc,x.no desc),'[]'::jsonb) into rows from (
  select l.dibuat_at dibuat,l.no_bukti no,
   jsonb_build_object('laporan_id',l.id,'order_id',l.order_id,'no_opname',o.no_opname,'no_bukti',l.no_bukti,'tanggal',l.tanggal,'status',l.status,'revisi_terakhir',l.revisi_terakhir,
    'warehouse_id',l.warehouse_id,'gudang',w.name,'cabang',b.name,'disimpan_at',rv.disimpan_at,'ringkasan',rv.ringkasan)
   ||case when nilai_wh ? (l.warehouse_id::text) then jsonb_build_object('ringkasan_nilai',rv.ringkasan_nilai) else '{}'::jsonb end j
  from public.opname_laporan l join public.opname_orders o on o.id=l.order_id join public.warehouses w on w.id=l.warehouse_id left join public.branches b on b.id=w.branch_id
  join public.opname_laporan_revisi rv on rv.laporan_id=l.id and rv.revisi=l.revisi_terakhir
  where allowed ? l.warehouse_id::text and (p_warehouse is null or l.warehouse_id=p_warehouse)
  order by l.dibuat_at desc,l.no_bukti desc limit lim offset off) x;
 return jsonb_build_object('total',total,'baris',rows);
end$$;
revoke all on function public.daftar_opname_laporan(uuid,integer,integer) from public,anon,service_role;
grant execute on function public.daftar_opname_laporan(uuid,integer,integer) to authenticated;

do $check$
declare v_b text:=pg_get_functiondef('public.baca_opname_laporan(uuid,uuid,integer)'::regprocedure);v_d text:=pg_get_functiondef('public.daftar_opname_laporan(uuid,integer,integer)'::regprocedure);
begin
 if (select count(*) from pg_proc p where p.oid in('public.baca_opname_laporan(uuid,uuid,integer)'::regprocedure,'public.daftar_opname_laporan(uuid,integer,integer)'::regprocedure)
   and p.prosecdef and p.provolatile='s' and array_to_string(p.proconfig,',') like '%search_path=""%' and has_function_privilege('authenticated',p.oid,'EXECUTE') and not has_function_privilege('anon',p.oid,'EXECUTE')
   and not has_function_privilege('service_role',p.oid,'EXECUTE') and position('admin_online_private.deny_admin_online' in p.prosrc)>0 and position('opname_laporan_nilai_boleh' in p.prosrc)>0)<>2 then
  raise exception 'RUPIAH_ADMIN: baca/daftar harus DEFINER, STABLE, search_path kosong, EXECUTE hanya authenticated, deny_admin_online, dan memakai gerbang nilai';end if;
 if position('in(''OWNER'',''FINANCE_NILAI'')' in v_b)<>0 or position('in(''OWNER'',''FINANCE_NILAI'')' in v_d)<>0 then
  raise exception 'RUPIAH_ADMIN: gerbang nilai lama masih tertinggal di baca/daftar';end if;
 if (select count(*) from pg_proc p where p.oid='public.opname_laporan_nilai_boleh(text)'::regprocedure and p.prosecdef and p.provolatile='s' and array_to_string(p.proconfig,',') like '%search_path=""%'
   and not has_function_privilege('authenticated',p.oid,'EXECUTE') and not has_function_privilege('anon',p.oid,'EXECUTE') and not has_function_privilege('service_role',p.oid,'EXECUTE'))<>1 then
  raise exception 'RUPIAH_ADMIN: gerbang nilai harus DEFINER, STABLE, search_path kosong, tanpa EXECUTE klien';end if;
 if position('''ADMIN'',''ADMIN_UMUM''' in pg_get_functiondef('public.opname_laporan_nilai_boleh(text)'::regprocedure))=0 or position('''FINANCE_NILAI''' in pg_get_functiondef('public.opname_laporan_nilai_boleh(text)'::regprocedure))=0 then
  raise exception 'RUPIAH_ADMIN: daftar peran gerbang nilai tidak lengkap';end if;
 if position('hpp' in lower(pg_get_functiondef('public.opname_laporan_nilai_boleh(text)'::regprocedure)))<>0 or position('stock_layers' in pg_get_functiondef('public.opname_laporan_nilai_boleh(text)'::regprocedure))<>0 then
  raise exception 'RUPIAH_ADMIN: gerbang nilai tidak boleh membaca modal/lapisan stok';end if;
end $check$;
