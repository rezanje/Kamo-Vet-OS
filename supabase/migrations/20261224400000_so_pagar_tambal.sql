-- TAMBAL PAGAR SO PARTIAL (lanjutan PR #660, migrasi 20261224200000), perintah Andri 4 Des 2026 "GO SISTEM SO TERBARU SO ACC SEMUA".
-- Apply as ONE transaction (file ini sengaja tanpa begin/commit sendiri).
--
-- F1  Daftar barang SO sebagian tidak boleh dihapus/dipindah oleh peran klien (authenticated/anon; RLS opname_order_items using(true) membiarkan semua akun login):
--     tanpa itu staf dapat mengosongkan daftar lalu memposting perintah yang sama sebagai SO GLOBAL (celah F1 review independen #660).
--     Aturan (hanya perintah berstatus Terbuka, hanya selama pagar menyala; sakelar OFF = perilaku lama persis; baris sakelar hilang = menyala):
--       a. sudah ada hitungan terkunci pada perintah itu -> hapus/pindah baris daftar ditolak (OPNAME_DAFTAR_TERKUNCI);
--       b. belum ada hitungan tetapi tindakan itu membuat daftar KOSONG (SO sebagian menjadi global) -> ditolak (OPNAME_DAFTAR_JADI_GLOBAL);
--       c. selain itu (membuang satu barang dari daftar yang masih punya sisa, sebelum ada hitungan) tetap boleh.
--     Insert baris daftar (alur aplikasi buatPerintah), Kunci/Buka hitungan, pembatalan draf, posting SO global: tidak berubah.
--     Jalur DBA/definer/cascade (current_user bukan authenticated/anon) tidak dihalangi. Perintah bukan Terbuka: pesan lama dari guard_completed_opname_counts tetap.
-- F2  Membalik sakelar pagar (opname_partial_gate.enabled) wajib catatan BARU: minimal 3 karakter DAN berbeda dari catatan sebelumnya (setelah dipangkas).
--     Sebelumnya membalik tanpa menyentuh note lolos dan log mencatat catatan pemasangan sebagai alasan.
--
-- ROLLBACK: ROLLBACK.sql (lepas trigger a00_opname_partial_scope_guard + fungsinya, kembalikan fungsi audit persis seperti PR #660). Tidak ada data uang yang diubah.

set local lock_timeout = '10s';

do $pre$
begin
 if to_regclass('public.opname_partial_gate') is null or to_regclass('public.opname_partial_gate_log') is null
  or to_regprocedure('public.opname_partial_gate_audit()') is null or to_regprocedure('public.opname_partial_gate_aktif()') is null
  or to_regclass('public.opname_order_items') is null or to_regclass('public.opname_counts') is null or to_regclass('public.opname_orders') is null
  or to_regprocedure('public.post_opname_atomic(uuid,date,jsonb)') is null then
  raise exception 'TAMBAL_PAGAR_SO_SOURCE_CHANGED: pagar darurat SO partial (20261224200000) belum terpasang lengkap';
 end if;
 if md5((select p.prosrc from pg_proc p where p.oid='public.opname_partial_gate_audit()'::regprocedure)) <> 'fb567383ad0696268245ca1e483800b3' then
  raise exception 'TAMBAL_PAGAR_SO_SOURCE_CHANGED: fungsi audit sakelar tidak sama dengan versi PR #660 (sudah berubah atau sudah ditambal)';
 end if;
 if to_regprocedure('public.opname_partial_scope_guard()') is not null
  or exists(select 1 from pg_trigger t where t.tgrelid='public.opname_order_items'::regclass and t.tgname='a00_opname_partial_scope_guard') then
  raise exception 'TAMBAL_PAGAR_SO_SOURCE_CHANGED: tambalan sudah terpasang';
 end if;
end $pre$;

-- F2: audit sakelar. ACL/definer/search_path tetap (create or replace mempertahankan ACL).
create or replace function public.opname_partial_gate_audit() returns trigger
language plpgsql security definer set search_path='' as $$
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
 if new.enabled is distinct from old.enabled and btrim(new.note) is not distinct from btrim(old.note) then
  raise exception 'Alasan mengubah pagar SO partial wajib berbeda dari catatan sebelumnya: tulis alasan baru pada kolom note.' using errcode='23514';
 end if;
 new.changed_at:=now();
 new.changed_by:=auth.uid();
 insert into public.opname_partial_gate_log(actor,old_enabled,new_enabled,note) values(auth.uid(),old.enabled,new.enabled,new.note);
 return new;
end$$;

-- F1: penjaga daftar barang. SECURITY INVOKER: membaca peran pemanggil (current_user); DBA/definer/cascade lewat tanpa dihalangi.
-- Mengunci baris perintah (FOR UPDATE; kedua perintah menurut urutan id bila baris dipindah) seperti guard_completed_opname_counts,
-- sehingga serial dengan Kunci hitungan dan posting dan tidak ada urutan kunci terbalik.
create function public.opname_partial_scope_guard() returns trigger
language plpgsql set search_path='' as $$
declare st text;
begin
 if current_user not in ('authenticated','anon') then return coalesce(new,old); end if;
 if tg_op='UPDATE' and new.order_id is not distinct from old.order_id and new.item_id is not distinct from old.item_id then return new; end if;
 if not public.opname_partial_gate_aktif() then return coalesce(new,old); end if;
 if tg_op='UPDATE' and new.order_id is distinct from old.order_id then
  perform 1 from public.opname_orders o where o.id in(old.order_id,new.order_id) order by o.id for update;
 else
  perform 1 from public.opname_orders o where o.id=old.order_id for update;
 end if;
 select o.status::text into st from public.opname_orders o where o.id=old.order_id;
 if st is distinct from 'Terbuka' then return coalesce(new,old); end if; -- bukan Terbuka / tidak terlihat: guard lama yang bicara
 if exists(select 1 from public.opname_counts c where c.order_id=old.order_id) then
  raise exception 'OPNAME_DAFTAR_TERKUNCI: Daftar barang perintah opname tidak boleh dihapus atau dipindah setelah ada hitungan terkunci. Batalkan perintah dan buat yang baru.' using errcode='42501';
 end if;
 if (tg_op='DELETE' or new.order_id is distinct from old.order_id)
  and not exists(select 1 from public.opname_order_items i where i.order_id=old.order_id and i.id<>old.id) then
  raise exception 'OPNAME_DAFTAR_JADI_GLOBAL: Daftar barang perintah opname tidak boleh dikosongkan karena SO sebagian akan berubah menjadi SO global. Batalkan perintah dan buat yang baru.' using errcode='42501';
 end if;
 return coalesce(new,old);
end$$;
revoke all on function public.opname_partial_scope_guard() from public,anon,authenticated,service_role;
-- Nama a00_ berjalan paling awal di antara trigger BEFORE per-baris pada opname_order_items (urutan trigger = alfabet): pesan penjaga mengalahkan guard lama hanya untuk perintah Terbuka.
create trigger a00_opname_partial_scope_guard before delete or update of order_id,item_id on public.opname_order_items for each row execute function public.opname_partial_scope_guard();

do $check$
begin
 if not exists(select 1 from pg_trigger t where t.tgrelid='public.opname_order_items'::regclass and t.tgname='a00_opname_partial_scope_guard' and t.tgenabled='O' and (t.tgtype & 31)=27)
  or (select min(t.tgname) from pg_trigger t where t.tgrelid='public.opname_order_items'::regclass and not t.tgisinternal and (t.tgtype & 3)=3)<>'a00_opname_partial_scope_guard' then
  raise exception 'TAMBAL_PAGAR_SO: trigger penjaga daftar tidak terpasang atau tidak berjalan paling awal';end if;
 if (select p.prosecdef or array_to_string(coalesce(p.proconfig,'{}'),',') not like '%search_path=""%' from pg_proc p where p.oid='public.opname_partial_scope_guard()'::regprocedure) then
  raise exception 'TAMBAL_PAGAR_SO: penjaga daftar harus SECURITY INVOKER dengan search_path kosong';end if;
 if has_function_privilege('authenticated','public.opname_partial_scope_guard()','EXECUTE') or has_function_privilege('anon','public.opname_partial_scope_guard()','EXECUTE')
  or has_function_privilege('service_role','public.opname_partial_scope_guard()','EXECUTE') then
  raise exception 'TAMBAL_PAGAR_SO: ACL penjaga daftar salah';end if;
 if not (select p.prosecdef and array_to_string(p.proconfig,',') like '%search_path=""%' from pg_proc p where p.oid='public.opname_partial_gate_audit()'::regprocedure)
  or has_function_privilege('authenticated','public.opname_partial_gate_audit()','EXECUTE') or has_function_privilege('anon','public.opname_partial_gate_audit()','EXECUTE') then
  raise exception 'TAMBAL_PAGAR_SO: fungsi audit sakelar harus tetap DEFINER, search_path kosong, tanpa EXECUTE klien';end if;
 if position('btrim(new.note) is not distinct from btrim(old.note)' in pg_get_functiondef('public.opname_partial_gate_audit()'::regprocedure))=0 then
  raise exception 'TAMBAL_PAGAR_SO: aturan catatan baru tidak terpasang';end if;
 if position('opname_partial' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))<>0 then
  raise exception 'TAMBAL_PAGAR_SO: post_opname_atomic tidak boleh disentuh migrasi ini';end if;
end $check$;
