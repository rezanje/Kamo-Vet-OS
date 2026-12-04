begin;
-- ROLLBACK TAMBAL PAGAR SO: lepas penjaga daftar barang dan kembalikan fungsi audit sakelar persis seperti PR #660. Tidak ada data uang yang diubah migrasi ini.
-- Jalankan dalam SATU transaksi (begin; ...; commit;). Efek: daftar barang bisa dihapus klien lagi; sakelar bisa dibalik tanpa catatan baru.
set local lock_timeout = '10s';
drop trigger if exists a00_opname_partial_scope_guard on public.opname_order_items;
drop function if exists public.opname_partial_scope_guard();
CREATE OR REPLACE FUNCTION public.opname_partial_gate_audit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if tg_op in ('DELETE','TRUNCATE') then
  raise exception 'Sakelar pagar SO partial tidak boleh dihapus atau dikosongkan; ubah kolom enabled dengan alasan.' using errcode='42501';
 end if;
 if new.id is distinct from old.id then
  raise exception 'Identitas sakelar pagar SO partial tidak boleh diubah.' using errcode='42501';
 end if;
 if new.enabled is distinct from old.enabled and length(btrim(coalesce(new.note,'')))<3 then
  raise exception 'Alasan mengubah pagar SO partial wajib diisi (minimal 3 karakter) pada kolom note.' using errcode='23514';
 end if;
 new.changed_at:=now();
 new.changed_by:=auth.uid();
 insert into public.opname_partial_gate_log(actor,old_enabled,new_enabled,note) values(auth.uid(),old.enabled,new.enabled,new.note);
 return new;
end$function$;
do $rb$ begin
 if to_regprocedure('public.opname_partial_scope_guard()') is not null
  or exists(select 1 from pg_trigger t where t.tgrelid='public.opname_order_items'::regclass and t.tgname='a00_opname_partial_scope_guard')
  or md5((select p.prosrc from pg_proc p where p.oid='public.opname_partial_gate_audit()'::regprocedure))<>'fb567383ad0696268245ca1e483800b3' then
  raise exception 'TAMBAL_PAGAR_SO_ROLLBACK: pemulihan tidak lengkap';
 end if;
end $rb$;
commit;
