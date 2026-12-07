-- SO PARSIAL di layar TUTUP SHIFT (permintaan Andri 7 Des 2026): ringkasan INFORMASI, hanya membaca.
-- Satu fungsi baru, STABLE, tidak menulis apa pun: tidak menyentuh stok, lapisan, mutasi, jurnal, HPP, tabel laporan (#664) maupun hak tabelnya.
--
-- Isi (satu cabang, satu hari WIB): jumlah laporan AKTIF (batal dikecualikan, revisi dihitung sekali dengan isi revisi terakhir), total selisih kurang/lebih
-- (barang dan pcs), jumlah barang perlu dicek, TOTAL Rupiah perkiraan satu cabang satu hari (modal kurang/lebih/neto, nilai jual), daftar nomor bukti LSP
-- (paling banyak p_limit, bawaan 10) dengan nama barang yang selisih + pcs. TIDAK PERNAH ada modal/harga per barang atau Rupiah per laporan.
--
-- Pagar baca (sama dengan #664 bila peran/cabang tidak lolos -> 42501):
--   * Admin Online ditolak (deny_admin_online); anon / tanpa login / profil nonaktif ditolak; cabang di luar jangkauan ditolak (user_can_access_branch).
--   * OWNER / FINANCE / ADMIN yang lolos opname_laporan_akses (pagar baca laporan #664): cabang yang boleh mereka lihat, tanggal apa pun.
--   * Selain itu (kasir/staf): HANYA bila ia pembuka shift petshop di cabang itu, dan tanggalnya adalah hari ini (shift masih terbuka) atau tanggal tutup
--     shiftnya sendiri (Asia/Jakarta) - persis layar tutup shift yang sudah ada (/kasir/tutup/[shiftId] hanya milik pembuka shift).
-- KEPUTUSAN PEMILIK 7 Des 2026: kasir yang lolos pagar boleh menerima TOTAL Rupiah perkiraan (c_kasir_lihat_rupiah = true). Kolom nilai per barang di tabel
-- laporan tetap hanya Owner/Finance (tidak diubah). Untuk membalik keputusan: ubah konstanta itu menjadi false (create or replace) dan
-- TAMPILKAN_RUPIAH_SO_PARSIAL_KASIR di src/lib/so-parsial-closing.ts.
-- Tidak ada perubahan pada alert "Selisih stok opname" maupun operational_alert_settings.

do $pre$
begin
 if to_regclass('public.opname_laporan') is null or to_regclass('public.opname_laporan_revisi') is null or to_regclass('public.opname_laporan_items') is null
  or to_regprocedure('public.opname_laporan_akses(uuid,boolean)') is null or to_regprocedure('admin_online_private.deny_admin_online()') is null then
  raise exception 'RINGKASAN_SO_TUTUP_SHIFT_PRECONDITION: migrasi SO laporan (#664) belum terpasang';
 end if;
 if to_regprocedure('public.ringkasan_so_parsial_tutup_shift(uuid,date,integer)') is not null then
  raise exception 'RINGKASAN_SO_TUTUP_SHIFT_SOURCE_CHANGED: fungsi sudah terpasang';
 end if;
end $pre$;

create function public.ringkasan_so_parsial_tutup_shift(p_branch uuid,p_tanggal date,p_limit integer default 10) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
 -- Saklar keputusan pemilik (7 Des 2026): true = kasir yang lolos pagar menerima TOTAL Rupiah perkiraan satu cabang satu hari.
 c_kasir_lihat_rupiah constant boolean:=true;
 v_role text;v_wh uuid;v_akses text;v_priv boolean;v_nilai boolean;
 v_today date:=(now() at time zone 'Asia/Jakarta')::date;
 lim integer:=least(greatest(coalesce(p_limit,10),1),50);
 n integer;tot jsonb;nil jsonb;rows jsonb;
begin
 perform admin_online_private.deny_admin_online();
 if auth.uid() is null or coalesce(auth.role(),'')<>'authenticated' or p_branch is null or p_tanggal is null or not isfinite(p_tanggal) then
  raise exception 'Akses ringkasan SO parsial ditolak' using errcode='42501';end if;
 select p.role::text into v_role from public.profiles p where p.id=auth.uid() and p.is_active;
 if v_role is null or not public.user_can_access_branch(p_branch) then
  raise exception 'Akses ringkasan SO parsial ditolak' using errcode='42501';end if;
 select w.id into v_wh from public.warehouses w where w.branch_id=p_branch order by w.is_active desc,w.type,w.id limit 1;
 if v_wh is not null then v_akses:=public.opname_laporan_akses(v_wh,false); end if;
 v_priv:=v_role in('OWNER','FINANCE','ADMIN') and (v_wh is null or v_akses is not null);
 if not v_priv and not exists(select 1 from public.cashier_shifts cs where cs.opened_by=auth.uid() and cs.branch_id=p_branch and cs.shift_type='petshop'
   and ((cs.status='open' and p_tanggal=v_today) or (cs.status='closed' and (cs.closed_at at time zone 'Asia/Jakarta')::date=p_tanggal))) then
  raise exception 'Akses ringkasan SO parsial ditolak' using errcode='42501';end if;
 v_nilai:=v_priv or c_kasir_lihat_rupiah;

 select count(*),
  jsonb_build_object('jumlah_barang',coalesce(sum((rv.ringkasan->>'jumlah_barang')::numeric),0),'jumlah_dihitung',coalesce(sum((rv.ringkasan->>'jumlah_dihitung')::numeric),0),
   'jumlah_minus',coalesce(sum((rv.ringkasan->>'jumlah_minus')::numeric),0),'qty_minus',coalesce(sum((rv.ringkasan->>'qty_minus')::numeric),0),
   'jumlah_plus',coalesce(sum((rv.ringkasan->>'jumlah_plus')::numeric),0),'qty_plus',coalesce(sum((rv.ringkasan->>'qty_plus')::numeric),0),
   'jumlah_bendera',coalesce(sum((rv.ringkasan->>'jumlah_bendera')::numeric),0)),
  jsonb_build_object('hpp_minus',coalesce(sum((rv.ringkasan_nilai->>'hpp_minus')::numeric),0),'hpp_plus',coalesce(sum((rv.ringkasan_nilai->>'hpp_plus')::numeric),0),
   'hpp_neto',coalesce(sum((rv.ringkasan_nilai->>'hpp_neto')::numeric),0),'jual_minus',coalesce(sum((rv.ringkasan_nilai->>'jual_minus')::numeric),0),
   'jual_plus',coalesce(sum((rv.ringkasan_nilai->>'jual_plus')::numeric),0),'jual_neto',coalesce(sum((rv.ringkasan_nilai->>'jual_neto')::numeric),0),
   'jumlah_hpp_kosong',coalesce(sum((rv.ringkasan_nilai->>'jumlah_hpp_kosong')::numeric),0))
  into n,tot,nil
  from public.opname_laporan l join public.warehouses w on w.id=l.warehouse_id and w.branch_id=p_branch
  join public.opname_laporan_revisi rv on rv.laporan_id=l.id and rv.revisi=l.revisi_terakhir
  where l.status='aktif' and l.tanggal=p_tanggal;

 select coalesce(jsonb_agg(x.j order by x.dibuat desc,x.no desc),'[]'::jsonb) into rows from (
  select l.dibuat_at dibuat,l.no_bukti no,
   jsonb_build_object('laporan_id',l.id,'order_id',l.order_id,'no_bukti',l.no_bukti,'tanggal',l.tanggal,'revisi_terakhir',l.revisi_terakhir,'gudang',w.name,'cabang',b.name,'ringkasan',rv.ringkasan,
    'barang',coalesce((select jsonb_agg(jsonb_build_object('kode',i.kode,'nama',i.nama,'satuan',i.satuan,'selisih',i.selisih) order by i.selisih,i.nama)
      from (select it.kode,it.nama,it.satuan,it.selisih from public.opname_laporan_items it where it.revisi_id=rv.id and not it.belum_dihitung and it.selisih<>0 order by it.selisih,it.nama limit 20) i),'[]'::jsonb)) j
  from public.opname_laporan l join public.warehouses w on w.id=l.warehouse_id and w.branch_id=p_branch left join public.branches b on b.id=w.branch_id
  join public.opname_laporan_revisi rv on rv.laporan_id=l.id and rv.revisi=l.revisi_terakhir
  where l.status='aktif' and l.tanggal=p_tanggal
  order by l.dibuat_at desc,l.no_bukti desc limit lim) x;

 return jsonb_build_object('nilai_terlihat',v_nilai,'total_laporan',n,'total',tot)
  ||case when v_nilai then jsonb_build_object('nilai',nil) else '{}'::jsonb end
  ||jsonb_build_object('baris',rows);
end$$;
revoke all on function public.ringkasan_so_parsial_tutup_shift(uuid,date,integer) from public,anon,service_role;
grant execute on function public.ringkasan_so_parsial_tutup_shift(uuid,date,integer) to authenticated;
comment on function public.ringkasan_so_parsial_tutup_shift(uuid,date,integer) is 'Ringkasan SO parsial satu cabang satu hari untuk layar tutup shift. Hanya baca; total Rupiah perkiraan tanpa nilai per barang.';

do $check$
declare p record;
begin
 select pr.oid,pr.prosecdef,pr.provolatile,pr.proconfig,pr.prosrc into p from pg_proc pr where pr.oid='public.ringkasan_so_parsial_tutup_shift(uuid,date,integer)'::regprocedure;
 if not p.prosecdef or p.provolatile<>'s' or coalesce(array_to_string(p.proconfig,','),'') not like '%search_path=""%' then
  raise exception 'RINGKASAN_SO_TUTUP_SHIFT_CHECK: fungsi harus SECURITY DEFINER, STABLE, search_path kosong';end if;
 if position('admin_online_private.deny_admin_online' in p.prosrc)=0 then raise exception 'RINGKASAN_SO_TUTUP_SHIFT_CHECK: deny_admin_online hilang';end if;
 if has_function_privilege('anon',p.oid,'EXECUTE') or has_function_privilege('service_role',p.oid,'EXECUTE') or not has_function_privilege('authenticated',p.oid,'EXECUTE') then
  raise exception 'RINGKASAN_SO_TUTUP_SHIFT_CHECK: hak EXECUTE harus hanya authenticated';end if;
 if p.prosrc ~* '\m(insert|update|delete)\s' then raise exception 'RINGKASAN_SO_TUTUP_SHIFT_CHECK: fungsi baca tidak boleh menulis';end if;
end $check$;
