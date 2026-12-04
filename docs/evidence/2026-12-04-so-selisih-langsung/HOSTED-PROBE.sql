-- HOSTED-PROBE (ROLLBACK-ONLY) — langkah ship, BUKAN dijalankan oleh pembuat PR ini.
-- Tujuan: membuktikan di data NYATA bahwa angka panel `opname_selisih_langsung` == angka yang BENAR-BENAR diposting `post_opname_atomic`, tanpa menulis apa pun.
-- Cara kerja: satu transaksi `begin ... rollback`; fungsi dibuat di dalamnya (teks migrasi 20261224500000, bagian create function), lalu untuk tiap SO TERBUKA yang
-- sudah punya hitungan terkunci (maks 6, terbaru dulu): panel dipanggil sebagai OWNER nyata (role authenticated, klaim JWT), kemudian posting nyata dijalankan di sub-transaksi
-- yang SELALU dibatalkan (RAISE) setelah kuitansi dibaca. Pagar SO sebagian dimatikan HANYA di dalam sub-transaksi itu (ikut dibatalkan). Hasil = SATU galat
-- PROBE_RESULT {...} (JSON) sehingga seluruh transaksi pasti batal; tidak ada commit.
--   per SO: baris dibandingkan, selisih nilai HPP/jual per baris (harus 0), total panel vs kuitansi, apakah 'posting_akan_ditolak' sama dengan kenyataan,
--   dan waktu panel (ms).
-- Penggunaan (Management API / SQL editor, peran postgres): tempel SELURUH berkas ini setelah mengganti baris placeholder MIGRATION_FUNCTION_TEXT (satu-satunya baris yang diawali dua tanda hubung dan kurung sudut) dengan isi
-- `create function public.opname_selisih_langsung ... end$$; revoke ...; grant ...;` dari migrasi (tanpa blok do $pre$/$check$ bila tidak diperlukan).
-- Syarat lulus: SEMUA SO: mismatches=0 DAN refusal_agrees=true. Angka referensi hosted yang sudah diketahui (OPO.00035/OPR.00025: kurang 1.383 unit, HPP kurang Rp4,11 jt,
-- nilai jual kurang Rp15,63 jt, neto kurang Rp2,71 jt) sudah SELESAI sehingga tidak bisa dibaca panel (SO Selesai ditolak); rumusnya dibuktikan di uji native memakai
-- posting nyata pada data yang sama. Untuk SO selesai, bandingkan dengan `read_opname_price_report` (kuitansi).
begin;
set local lock_timeout = '10s';
set local statement_timeout = '120s';

-- <<MIGRATION_FUNCTION_TEXT>>

do $probe$
declare
 v_owner uuid; o record; pre jsonb; rcp jsonb; rep jsonb; e jsonb; x jsonb; v numeric; bad text; n int; t0 timestamptz; ms numeric;
 res jsonb:='[]'::jsonb; refused text; posted boolean; ring jsonb; wh uuid; mv numeric;
begin
 select p.id into v_owner from public.profiles p where p.role='OWNER' and p.is_active order by p.created_at limit 1;
 if v_owner is null then raise exception 'PROBE_ERROR tidak ada OWNER aktif'; end if;
 perform set_config('request.jwt.claim.sub',v_owner::text,true);
 perform set_config('request.jwt.claims','{"role":"authenticated"}',true);
 for o in select ord.id,ord.no_opname,ord.warehouse_id from public.opname_orders ord
          where ord.status::text='Terbuka' and exists(select 1 from public.opname_counts c where c.order_id=ord.id) order by ord.created_at desc limit 6 loop
  bad:='';n:=0;refused:=null;posted:=false;rcp:=null;pre:=null;
  begin
   set local role authenticated;
   t0:=clock_timestamp();
   pre:=public.opname_selisih_langsung(o.id);
   ms:=extract(epoch from clock_timestamp()-t0)*1000;
   reset role;
  exception when others then reset role; bad:=bad||' [panel galat: '||sqlerrm||']'; pre:=null; end;
  ring:=pre->'ringkasan';
  begin
   perform set_config('request.jwt.claim.sub',v_owner::text,true);
   begin
    update public.opname_partial_gate set enabled=false,note='probe rollback-only selisih langsung';
   exception when others then null; end;
   rcp:=public.post_opname_atomic(o.id,(now() at time zone 'Asia/Jakarta')::date,'{}'::jsonb);
   posted:=true;
   select source_snapshot->'price_report'->'rows' into rep from public.opname_posting_receipts where order_id=o.id;
   if pre is not null then
    for e in select z from jsonb_array_elements(pre->'baris') z where (z->>'belum_dihitung')::boolean=false and (z->>'selisih_qty')::numeric<>0 loop
     n:=n+1;
     select y into x from jsonb_array_elements(rep) y where y->>'code'=e->>'kode';
     if x is null then bad:=bad||' ['||(e->>'kode')||' tak ada di kuitansi]'; continue; end if;
     v:=(x->>'nilai_selisih_modal')::numeric;
     if (e->>'nilai_hpp_estimasi')::numeric is distinct from (case when (e->>'selisih_qty')::numeric>0 then round(v,2) else v end) then bad:=bad||' ['||(e->>'kode')||' HPP]'; end if;
     if (e->>'nilai_jual')::numeric is distinct from (x->>'nilai_selisih_jual')::numeric then bad:=bad||' ['||(e->>'kode')||' jual]'; end if;
     if (x->>'selisih')::numeric is distinct from (e->>'selisih_qty')::numeric or (x->>'qty_sistem')::numeric is distinct from (e->>'qty_sistem_saat_kunci')::numeric then bad:=bad||' ['||(e->>'kode')||' qty]'; end if;
    end loop;
    if (ring->>'minus_hpp')::numeric is distinct from (rcp->>'shortage_value')::numeric then bad:=bad||' [total HPP kurang '||(ring->>'minus_hpp')||' vs '||(rcp->>'shortage_value')||']'; end if;
    if (ring->>'plus_hpp')::numeric is distinct from (rcp->>'surplus_value')::numeric then bad:=bad||' [total HPP lebih '||(ring->>'plus_hpp')||' vs '||(rcp->>'surplus_value')||']'; end if;
    if (ring->>'neto_hpp')::numeric is distinct from -(rcp->>'net_variance')::numeric then bad:=bad||' [neto HPP]'; end if;
   end if;
   raise exception 'PROBE_SUB';
  exception when others then
   if sqlerrm<>'PROBE_SUB' then refused:=left(sqlerrm,160); end if;
  end;
  res:=res||jsonb_build_array(jsonb_build_object('order',o.no_opname,'baris_total',jsonb_array_length(coalesce(pre->'baris','[]')),'dihitung',ring->'jumlah_dihitung','belum_dihitung',ring->'jumlah_belum_dihitung',
    'compared',n,'mismatches',case when bad='' then 0 else 1 end,'detail',nullif(bad,''),'panel_ms',round(coalesce(ms,-1)),'panel_minus_hpp',ring->'minus_hpp','panel_plus_hpp',ring->'plus_hpp','panel_neto_jual',ring->'neto_jual',
    'panel_says_refused',ring->'posting_akan_ditolak','posting_refused',not posted,'refusal_text',refused,
    'refusal_agrees',(coalesce((ring->>'posting_akan_ditolak')::boolean,false)=(not posted))));
 end loop;
 raise exception 'PROBE_RESULT %',jsonb_pretty(jsonb_build_object('orders',res,'all_ok',not exists(select 1 from jsonb_array_elements(res) r where (r->>'mismatches')::int>0 or (r->>'refusal_agrees')::boolean is not true)));
end $probe$;
rollback;
