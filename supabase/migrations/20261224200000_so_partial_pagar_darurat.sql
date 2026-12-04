-- PAGAR DARURAT SO PARTIAL (C0), perintah Andri 4 Des 2026 "GO SO PAGAR PARTIAL DARURAT": SO SEBAGIAN tidak boleh lagi memposting stok/jurnal sampai mode laporan-saja (PR C) ada.
-- Apply as ONE transaction (seluruh file satu transaksi; file ini sengaja tanpa begin/commit sendiri).
--
-- ATURAN
--  1. SO sebagian = perintah opname (opname_orders) yang PUNYA baris di opname_order_items pada saat posting. Itu penentu yang sama dengan post_opname_atomic
--     ("Hitungan di luar lingkup") dan seluruh layar. Perintah tanpa daftar barang = SO global/penuh: TIDAK berubah, tetap memposting persis seperti hari ini
--     (termasuk gaya OPO.00033: global dengan hitungan terkunci tanpa daftar). Penentuan dibaca SAAT posting (daftar diubah = ikut daftar terbaru).
--  2. Pagar ada di DATABASE: trigger BEFORE INSERT per baris pada opname_results (nama a00_..., berjalan paling awal). post_opname_atomic membuat hasil (opname_results)
--     SEBELUM menyentuh stok, lapisan, jurnal, kuitansi, faktur selisih, atau tagihan karyawan, jadi satu RAISE menggagalkan seluruh transaksi tanpa efek sama sekali,
--     dan nomor OPR (dihitung dari max nomor hasil, tanpa urutan/sequence) tidak terpakai. post_opname_atomic TIDAK diedit (byte-identik dengan hosted).
--     Pagar yang sama menutup juga insert langsung ke opname_results (API/SQL) untuk SO sebagian: tidak ada jalur lain yang membuat hasil sebagian.
--  3. Pesan: 'OPNAME_PARTIAL_LAPORAN: SO partial hanya laporan; tidak bisa disimpan sebagai penyesuaian stok. Gunakan SO global untuk penyesuaian.' (SQLSTATE P0001,
--     sehingga simpanHasil lama pun meneruskannya apa adanya). Hitungan tetap bisa dikunci/dibuka/disimpan per barang seperti biasa.
--  4. Sakelar darurat: tabel satu baris opname_partial_gate (enabled bawaan TRUE = pagar menyala). Dimatikan Owner lewat SQL:
--       update public.opname_partial_gate set enabled=false, note='alasan minimal 3 huruf';
--     Wajib alasan, tercatat di opname_partial_gate_log (siapa/kapan/lama->baru), baris tidak bisa dihapus/dikosongkan, klien API tidak punya hak apa pun.
--     Baris sakelar hilang atau tidak terbaca = pagar TETAP menyala (gagal tertutup). OFF = perilaku lama persis.
--  5. TIDAK diubah: Koreksi SO per baris (correct_stock_document), pembatalan draf (cancel_opname_draft), pembacaan hasil lama, post_opname_atomic untuk SO global,
--     buat/kunci/buka/simpan hitungan, daftar barang, laporan Hasil Opname. Hasil SO sebagian yang SUDAH diposting tidak disentuh (idempotensi coba-ulang tetap).
--
-- ROLLBACK: ROLLBACK.sql (drop trigger a00_opname_partial_fence, 4 fungsi, 2 tabel). Tidak ada data uang yang diubah migrasi ini.

set local lock_timeout = '10s';

do $pre$
begin
 if to_regprocedure('public.post_opname_atomic(uuid,date,jsonb)') is null
  or to_regclass('public.opname_results') is null or to_regclass('public.opname_order_items') is null or to_regclass('public.opname_orders') is null
  or to_regprocedure('admin_online_private.deny_admin_online()') is null or to_regprocedure('admin_online_private.write_fence()') is null
  or to_regprocedure('admin_online_private.is_admin_online()') is null then
  raise exception 'PAGAR_SO_PARTIAL_SOURCE_CHANGED: kontrak posting opname tidak lengkap';
 end if;
 if to_regclass('public.opname_partial_gate') is not null or to_regclass('public.opname_partial_gate_log') is not null
  or to_regprocedure('public.opname_partial_fence()') is not null
  or exists(select 1 from pg_trigger t where t.tgrelid='public.opname_results'::regclass and t.tgname='a00_opname_partial_fence') then
  raise exception 'PAGAR_SO_PARTIAL_SOURCE_CHANGED: migrasi sudah terpasang';
 end if;
 -- Kontrak yang membuat pagar di opname_results cukup: hanya post_opname_atomic yang meng-insert hasil, dan ia melakukannya sebelum menyentuh stok.
 if (select count(*) from pg_proc where proname='post_opname_atomic')<>1
  or position('insert into public.opname_results' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))=0
  or position('insert into public.opname_results' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))
     > position('public.stock_in_fifo' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))
  or position('insert into public.opname_results' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))
     > position('public.issue_stock_document_recorded' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))
  or position('insert into public.opname_results' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))
     > position('public.opname_posting_journal' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure)) then
  raise exception 'PAGAR_SO_PARTIAL_SOURCE_CHANGED: post_opname_atomic tidak lagi membuat hasil sebelum menyentuh stok/jurnal';
 end if;
 if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.proname<>'post_opname_atomic' and n.nspname in('public','clinic_private')
  and p.prosrc ~* 'insert\s+into\s+(public\.)?opname_results') then
  raise exception 'PAGAR_SO_PARTIAL_SOURCE_CHANGED: ada fungsi lain yang meng-insert opname_results; tinjau ulang pagar';
 end if;
end $pre$;

-- 1. Sakelar darurat (satu baris) dan log perubahannya. Hanya fungsi DEFINER dan pemilik yang menyentuh; tidak ada hak untuk peran klien.
create table public.opname_partial_gate (
 id boolean primary key default true check (id),
 enabled boolean not null default true,
 note text,
 changed_at timestamptz not null default now(),
 changed_by uuid
);
alter table public.opname_partial_gate enable row level security;
revoke all on table public.opname_partial_gate from public,anon,authenticated,service_role;
comment on table public.opname_partial_gate is 'Sakelar darurat pagar SO partial: enabled=true (bawaan) = SO sebagian tidak boleh diposting. Ubah hanya lewat SQL Owner dengan alasan; tercatat di opname_partial_gate_log.';
insert into public.opname_partial_gate(id,enabled,note) values(true,true,'Pagar darurat SO partial dipasang (bawaan menyala)');

create table public.opname_partial_gate_log (
 id bigint generated always as identity primary key,
 at timestamptz not null default now(),
 actor uuid,
 db_user text not null default current_user,
 session_name text not null default session_user,
 old_enabled boolean not null,
 new_enabled boolean not null,
 note text
);
alter table public.opname_partial_gate_log enable row level security;
revoke all on table public.opname_partial_gate_log from public,anon,authenticated,service_role;
comment on table public.opname_partial_gate_log is 'Jejak setiap perubahan sakelar pagar SO partial (append-only).';

-- 2. Audit + perlindungan sakelar: wajib alasan bila enabled berubah, jam/aktor diisi server, tidak bisa dihapus/dikosongkan, setiap UPDATE tercatat.
create function public.opname_partial_gate_audit() returns trigger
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
 new.changed_at:=now();
 new.changed_by:=auth.uid();
 insert into public.opname_partial_gate_log(actor,old_enabled,new_enabled,note) values(auth.uid(),old.enabled,new.enabled,new.note);
 return new;
end$$;
revoke all on function public.opname_partial_gate_audit() from public,anon,authenticated,service_role;
create trigger opname_partial_gate_audit before update or delete on public.opname_partial_gate for each row execute function public.opname_partial_gate_audit();
create trigger opname_partial_gate_no_truncate before truncate on public.opname_partial_gate for each statement execute function public.opname_partial_gate_audit();

create function public.opname_partial_gate_log_protect() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 raise exception 'Log pagar SO partial tidak boleh diubah atau dihapus.' using errcode='42501';
 return null;
end$$;
revoke all on function public.opname_partial_gate_log_protect() from public,anon,authenticated,service_role;
create trigger opname_partial_gate_log_protect before update or delete on public.opname_partial_gate_log for each row execute function public.opname_partial_gate_log_protect();
create trigger opname_partial_gate_log_no_truncate before truncate on public.opname_partial_gate_log for each statement execute function public.opname_partial_gate_log_protect();

-- 3. PAGAR: hasil opname untuk SO sebagian tidak boleh dibuat. DEFINER agar tetap membaca daftar barang dan sakelar untuk peran klien yang menulis langsung.
create function public.opname_partial_fence() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.opname_order_items i where i.order_id=new.order_id)
  and coalesce((select g.enabled from public.opname_partial_gate g where g.id),true) then
  raise exception 'OPNAME_PARTIAL_LAPORAN: SO partial hanya laporan; tidak bisa disimpan sebagai penyesuaian stok. Gunakan SO global untuk penyesuaian.'
   using errcode='P0001', hint='SO sebagian = perintah opname yang punya daftar barang. Hitungan tetap bisa dikunci; stok dan jurnal tidak diubah. Untuk menyesuaikan stok pakai SO global (tanpa daftar barang).';
 end if;
 return new;
end$$;
revoke all on function public.opname_partial_fence() from public,anon,authenticated,service_role;
-- Nama a00_ diurutkan lebih dulu dari opname_cancel_fence/opname_posted_result_fence/stock_document_correction_history (urutan trigger = alfabet).
create trigger a00_opname_partial_fence before insert on public.opname_results for each row execute function public.opname_partial_fence();

-- 4. Pembaca status pagar untuk aplikasi (tombol/pesan). Gagal baca = aplikasi menganggap pagar menyala.
create function public.opname_partial_gate_aktif() returns boolean
language plpgsql security definer set search_path='' as $$
begin
 perform admin_online_private.deny_admin_online();
 return coalesce((select g.enabled from public.opname_partial_gate g where g.id),true);
end$$;
revoke all on function public.opname_partial_gate_aktif() from public,anon,service_role;
grant execute on function public.opname_partial_gate_aktif() to authenticated;

-- 5. Pagar Admin Online (#549) hanya untuk dua tabel baru (tanpa menjalankan fence_all/guard_all yang menyentuh objek milik orang lain).
do $fence$
declare t text;
begin
 foreach t in array array['opname_partial_gate','opname_partial_gate_log'] loop
  if not exists(select 1 from pg_trigger g where g.tgrelid=('public.'||t)::regclass and g.tgname='zz_admin_online_write_fence') then
   execute format('create trigger zz_admin_online_write_fence before insert or update or delete or truncate on public.%I for each statement execute function admin_online_private.write_fence()',t);
  end if;
  if not exists(select 1 from pg_policy pol where pol.polrelid=('public.'||t)::regclass and pol.polname='admin_online_fence_r') then
   execute format('create policy admin_online_fence_r on public.%I as restrictive for select to authenticated using (not (select admin_online_private.is_admin_online()))',t);
  end if;
 end loop;
end $fence$;

do $check$
begin
 if not exists(select 1 from pg_trigger t where t.tgrelid='public.opname_results'::regclass and t.tgname='a00_opname_partial_fence' and t.tgenabled='O' and (t.tgtype & 7)=7)
  or (select min(t.tgname) from pg_trigger t where t.tgrelid='public.opname_results'::regclass and not t.tgisinternal and (t.tgtype & 3)=3)<>'a00_opname_partial_fence' then
  raise exception 'PAGAR_SO_PARTIAL: trigger pagar tidak terpasang atau tidak berjalan paling awal';end if;
 if (select count(*) from public.opname_partial_gate)<>1 or not (select enabled from public.opname_partial_gate where id) then
  raise exception 'PAGAR_SO_PARTIAL: sakelar harus satu baris dan menyala';end if;
 if not (select p.prosecdef and array_to_string(p.proconfig,',') like '%search_path=""%' from pg_proc p where p.oid='public.opname_partial_fence()'::regprocedure)
  or not (select p.prosecdef and array_to_string(p.proconfig,',') like '%search_path=""%' from pg_proc p where p.oid='public.opname_partial_gate_aktif()'::regprocedure) then
  raise exception 'PAGAR_SO_PARTIAL: fungsi pagar harus SECURITY DEFINER dengan search_path kosong';end if;
 if has_function_privilege('authenticated','public.opname_partial_fence()','EXECUTE') or has_function_privilege('anon','public.opname_partial_fence()','EXECUTE')
  or has_function_privilege('authenticated','public.opname_partial_gate_audit()','EXECUTE') or has_function_privilege('authenticated','public.opname_partial_gate_log_protect()','EXECUTE')
  or not has_function_privilege('authenticated','public.opname_partial_gate_aktif()','EXECUTE') or has_function_privilege('anon','public.opname_partial_gate_aktif()','EXECUTE') then
  raise exception 'PAGAR_SO_PARTIAL: ACL fungsi salah';end if;
 if has_table_privilege('authenticated','public.opname_partial_gate','SELECT') or has_table_privilege('authenticated','public.opname_partial_gate','UPDATE')
  or has_table_privilege('anon','public.opname_partial_gate','SELECT') or has_table_privilege('service_role','public.opname_partial_gate','UPDATE')
  or has_table_privilege('authenticated','public.opname_partial_gate_log','SELECT') or has_table_privilege('authenticated','public.opname_partial_gate_log','INSERT')
  or has_table_privilege('service_role','public.opname_partial_gate_log','INSERT') then
  raise exception 'PAGAR_SO_PARTIAL: tabel sakelar/log tidak boleh dapat diakses klien';end if;
 if position('opname_partial' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))<>0 then
  raise exception 'PAGAR_SO_PARTIAL: post_opname_atomic tidak boleh disentuh migrasi ini';end if;
end $check$;
