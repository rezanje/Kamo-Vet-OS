-- GROOMING LOYALTI: SETELAH GRATIS DITEBUS, KARTU MULAI LAGI DARI 0 (Andri 29 Des 2026: "harusnya dimulai lagi dari 0 aja, biar ga pusing lihat nya").
--
-- MASALAH: kartu pemilik dihitung dari buku besar (lg_kolam). Tebus voucher hanya MENGELUARKAN lima stempel yang terikat pada voucher itu. Stempel bebas lain yang lebih tua
-- (mis. grooming ke-6 s.d. ke-9 yang dibayar sebelum tebus) tetap hidup dan terbawa: layar kembali menampilkan "4/5" dan stempel berbayar berikutnya langsung menerbitkan voucher baru.
--
-- ATURAN BARU (hanya untuk tebus yang DICATAT SESUDAH migrasi ini):
--   * saat voucher loyalti ditebus, semua stempel sah pemilik yang SUDAH TERCATAT sebelum peristiwa tebus ditutup (urutan pencatatan buku besar = urutan bayar: sinkron memproses dokumen menurut waktu bayar
--     di bawah kunci pemilik, jadi dokumen lama yang belum tercatat masuk SEBELUM nota penebus), KECUALI stempel yang menopang voucher LAIN yang masih aktif
--     (voucher kedua yang sudah terbit tetap dapat ditebus; stempelnya tidak dibuang dan tidak dihitung dua kali);
--   * stempel pada dokumen penebus yang SAMA (hewan lain yang DIBAYAR di nota yang sama) dan semua stempel yang dibayar/dicatat SESUDAH transaksi gratis tetap menghitung untuk kartu berikutnya
--     (tiap grooming berbayar tetap satu stempel; dua hewan di kunjungan yang sama: yang dibayar sesudah nota gratis menghitung, yang dibayar SEBELUMNYA tergolong kartu lama).
--     Pilihan 'dokumen sama' = konstanta c_dok_sama_dihitung di dua fungsi (true); false = nota penebus ikut menutup;
--   * koreksi nota penebus (peristiwa tebus ditulis ulang) tidak memundurkan batas: yang ditutup tetap hanya stempel sebelum tebus ASLI (kolom batas_at);
--   * void dokumen penebus membebaskan kode DAN mengembalikan stempel (kartu diturunkan dari buku besar; peristiwa tebus yang tidak sah tidak menutup apa pun).
--
-- CARA: satu tabel penanda baru public.loyalti_grooming_reset (satu baris per peristiwa tebus ber-voucher; hanya-tambah) ditulis oleh pemicu AFTER INSERT pada loyalti_grooming_event,
-- dan dibaca oleh DUA fungsi simulasi kartu yang sudah ada (lg_kolam, lg_segmen_kartu: tambalan berjangkar pada definisi yang sedang berlaku, gagal tertutup bila jangkar berubah).
-- Tebus yang SUDAH ADA tidak punya penanda -> perilaku lama tidak berubah (migrasi ini TIDAK menulis data lama, TIDAK mengubah event/voucher/ikatan). Membersihkan sisa stempel lama
-- = menambah penanda untuk tebus tertentu (berkas terpisah, hanya sesudah ACC tersendiri).
-- Tidak ada fungsi RPC publik, ACL, atau tanda tangan yang berubah. voucher.status tetap 'aktif'/'batal' (ditebus = turunan dari peristiwa tebus yang sah; tidak diubah).
-- Apply sebagai SATU transaksi (tanpa begin/commit sendiri). ROLLBACK: docs/evidence/2026-12-29-lg-reset-setelah-tebus/ROLLBACK.sql.
set local lock_timeout = '5s';

-- ───────────────────────── 0. Pagar prasyarat (gagal tertutup) ─────────────────────────
do $pre$
declare v_k text; v_s text;
begin
  if to_regclass('public.loyalti_grooming_reset') is not null or exists (select 1 from pg_trigger where tgname = 'lg_reset_tebus' and not tgisinternal) or to_regprocedure('clinic_private.lg_reset_tebus()') is not null then
    raise exception 'LG_RESET_PRECONDITION: pagar reset setelah tebus sudah terpasang';
  end if;
  if to_regclass('public.loyalti_grooming_event') is null or to_regclass('public.loyalti_grooming_voucher') is null or to_regclass('public.loyalti_grooming_voucher_stempel') is null
     or to_regprocedure('clinic_private.lg_kolam(uuid,date)') is null or to_regprocedure('clinic_private.lg_segmen_kartu(date)') is null
     or to_regprocedure('clinic_private.lg_sah(public.loyalti_grooming_event)') is null or to_regprocedure('admin_online_private.write_fence()') is null or to_regprocedure('admin_online_private.is_admin_online()') is null then
    raise exception 'LG_RESET_PRECONDITION: migrasi Grooming Loyalti (20261224100000 dan 20261225500000) belum lengkap';
  end if;
  v_k := pg_get_functiondef('clinic_private.lg_kolam(uuid,date)'::regprocedure);
  v_s := pg_get_functiondef('clinic_private.lg_segmen_kartu(date)'::regprocedure);
  -- jangkar: setiap potongan teks yang akan diganti harus muncul PERSIS satu kali di definisi yang berlaku (drift = berhenti, tidak menimpa diam-diam)
  if (length(v_k) - length(replace(v_k, $a$declare st public.loyalti_grooming_setting; ids uuid[] := '{}'; tgl date[] := '{}'; e record; k integer;$a$, ''))) <> length($a$declare st public.loyalti_grooming_setting; ids uuid[] := '{}'; tgl date[] := '{}'; e record; k integer;$a$)
     or (length(v_k) - length(replace(v_k, $a$where not exists (select 1 from public.loyalti_grooming_voucher_stempel s where s.voucher_id = e.voucher_id and s.event_id = a.i);$a$, ''))) <> length($a$where not exists (select 1 from public.loyalti_grooming_voucher_stempel s where s.voucher_id = e.voucher_id and s.event_id = a.i);$a$)
     or (length(v_s) - length(replace(v_s, $a$declare st public.loyalti_grooming_setting; e record; cur uuid; ids uuid[] := '{}'; tgl date[] := '{}'; k integer; v_teb integer := 0; v_ter date; v_ada boolean := false;$a$, ''))) <> length($a$declare st public.loyalti_grooming_setting; e record; cur uuid; ids uuid[] := '{}'; tgl date[] := '{}'; k integer; v_teb integer := 0; v_ter date; v_ada boolean := false;$a$)
     or (length(v_s) - length(replace(v_s, $a$where not exists (select 1 from public.loyalti_grooming_voucher_stempel s where s.voucher_id = e.voucher_id and s.event_id = a.i);$a$, ''))) <> length($a$where not exists (select 1 from public.loyalti_grooming_voucher_stempel s where s.voucher_id = e.voucher_id and s.event_id = a.i);$a$) then
    raise exception 'LG_RESET_JANGKAR: definisi lg_kolam / lg_segmen_kartu yang berlaku berbeda dari yang diharapkan (jangkar tidak muncul tepat satu kali); migrasi dihentikan';
  end if;
  -- ACL awal dicatat untuk dibandingkan sesudah tambalan (create or replace tidak boleh mengubahnya)
  perform set_config('lg_reset.acl', (select string_agg(p.oid::regprocedure::text || ':' || coalesce(p.proacl::text, '-') || ':' || p.prosecdef::text || ':' || p.provolatile::text || ':' || coalesce(array_to_string(p.proconfig, ','), '-'), '|' order by p.oid::regprocedure::text)
      from pg_proc p where p.oid in ('clinic_private.lg_kolam(uuid,date)'::regprocedure, 'clinic_private.lg_segmen_kartu(date)'::regprocedure)), true);
end $pre$;

-- ───────────────────────── 1. Tabel penanda (hanya-tambah; tidak ada hak klien) ─────────────────────────
create table public.loyalti_grooming_reset (
  tebus_event_id uuid primary key references public.loyalti_grooming_event(id) on delete restrict,
  customer_id uuid not null,
  voucher_id uuid not null references public.loyalti_grooming_voucher(id) on delete restrict,
  batas_at timestamptz not null,
  sebab text not null check (sebab in ('tebus', 'pembersihan')),
  catatan text,
  dibuat_at timestamptz not null default clock_timestamp(),
  dibuat_oleh uuid
);
create index loyalti_grooming_reset_cust_idx on public.loyalti_grooming_reset (customer_id);
alter table public.loyalti_grooming_reset enable row level security;
revoke all on public.loyalti_grooming_reset from public, anon, authenticated, service_role;

create function clinic_private.lg_reset_jejak() returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'LG_JEJAK: penanda reset kartu grooming loyalti hanya-tambah; tidak dapat diubah atau dihapus.' using errcode = '42501';
end $$;
revoke all on function clinic_private.lg_reset_jejak() from public, anon, authenticated, service_role;
create trigger lg_reset_jejak before update or delete on public.loyalti_grooming_reset for each row execute function clinic_private.lg_reset_jejak();

-- Peristiwa tebus ber-voucher yang BARU dicatat = penanda reset (sebab 'tebus'). Ditulis di transaksi yang sama dengan peristiwa itu; idempoten (kunci utama).
-- batas_at = saat voucher ini PERTAMA kali tercatat ditebus di dokumen yang sama. Bila nota penebus dikoreksi, buku besar membuang peristiwa tebus lama dan menulis yang baru (created_at = hari koreksi);
-- batas tetap hari tebus asli, sehingga grooming yang dibayar di antara tebus dan koreksi TIDAK ikut hilang.
create function clinic_private.lg_reset_tebus() returns trigger language plpgsql volatile security definer set search_path = '' as $$
begin
  if new.jenis = 'tebus' and new.voucher_id is not null and new.batal_at is null then
    insert into public.loyalti_grooming_reset(tebus_event_id, customer_id, voucher_id, batas_at, sebab, dibuat_oleh)
      values (new.id, new.customer_id, new.voucher_id,
              (select min(t.created_at) from public.loyalti_grooming_event t where t.voucher_id = new.voucher_id and t.dokumen_id = new.dokumen_id and t.jenis = 'tebus'),
              'tebus', auth.uid()) on conflict (tebus_event_id) do nothing;
  end if;
  return null;
end $$;
revoke all on function clinic_private.lg_reset_tebus() from public, anon, authenticated, service_role;
create trigger lg_reset_tebus after insert on public.loyalti_grooming_event for each row when (new.jenis = 'tebus' and new.voucher_id is not null) execute function clinic_private.lg_reset_tebus();

-- Pagar Admin Online (#549) hanya untuk tabel baru ini (salinan dua pernyataan fence_all; tidak memanggil guard_all/fence_all agar objek orang lain tidak tersentuh).
create trigger zz_admin_online_write_fence before insert or update or delete or truncate on public.loyalti_grooming_reset for each statement execute function admin_online_private.write_fence();
create policy admin_online_fence_r on public.loyalti_grooming_reset as restrictive for select to authenticated using (not (select admin_online_private.is_admin_online()));

-- ───────────────────────── 2. Tambalan berjangkar pada dua simulasi kartu ─────────────────────────
-- lg_kolam: pada 'tebus' ber-voucher yang punya penanda, stempel yang tersisa di kolam ikut ditutup kecuali (a) stempel nota penebus yang sama, (b) penopang voucher lain yang masih aktif.
do $patch_kolam$
declare v_def text := pg_get_functiondef('clinic_private.lg_kolam(uuid,date)'::regprocedure); v_new text;
begin
  v_new := replace(v_def, $a$declare st public.loyalti_grooming_setting; ids uuid[] := '{}'; tgl date[] := '{}'; e record; k integer;$a$,
                          $b$declare st public.loyalti_grooming_setting; ids uuid[] := '{}'; tgl date[] := '{}'; e record; k integer; c_dok_sama_dihitung constant boolean := true;$b$);
  v_new := replace(v_new, $a$where not exists (select 1 from public.loyalti_grooming_voucher_stempel s where s.voucher_id = e.voucher_id and s.event_id = a.i);$a$,
$b$where not exists (select 1 from public.loyalti_grooming_voucher_stempel s where s.voucher_id = e.voucher_id and s.event_id = a.i)
         and (not exists (select 1 from public.loyalti_grooming_reset z where z.tebus_event_id = e.id)
              or (c_dok_sama_dihitung and e.dokumen_id is not null and exists (select 1 from public.loyalti_grooming_event ev where ev.id = a.i and ev.dokumen_id = e.dokumen_id))
              or exists (select 1 from public.loyalti_grooming_event ev join public.loyalti_grooming_reset z on z.tebus_event_id = e.id where ev.id = a.i and ev.created_at > z.batas_at)
              or exists (select 1 from public.loyalti_grooming_voucher_stempel s2 where s2.event_id = a.i and s2.aktif and s2.voucher_id <> e.voucher_id));$b$);
  if v_new = v_def or position('loyalti_grooming_reset' in v_new) = 0 or position('c_dok_sama_dihitung' in v_new) = 0 then raise exception 'LG_RESET_JANGKAR: tambalan lg_kolam tidak terpasang'; end if;
  execute v_new;
end $patch_kolam$;

-- lg_segmen_kartu: salinan satu-lintasan dari aturan yang sama (urutan, kedaluwarsa, tebus). Stempel virtual (dokumen lunas yang belum dibukukan; id null) tidak pernah milik nota penebus.
do $patch_segmen$
declare v_def text := pg_get_functiondef('clinic_private.lg_segmen_kartu(date)'::regprocedure); v_new text;
begin
  v_new := replace(v_def, $a$declare st public.loyalti_grooming_setting; e record; cur uuid; ids uuid[] := '{}'; tgl date[] := '{}'; k integer; v_teb integer := 0; v_ter date; v_ada boolean := false;$a$,
                          $b$declare st public.loyalti_grooming_setting; e record; cur uuid; ids uuid[] := '{}'; tgl date[] := '{}'; k integer; v_teb integer := 0; v_ter date; v_ada boolean := false; c_dok_sama_dihitung constant boolean := true;$b$);
  v_new := replace(v_new, $a$where not exists (select 1 from public.loyalti_grooming_voucher_stempel s where s.voucher_id = e.voucher_id and s.event_id = a.i);$a$,
$b$where not exists (select 1 from public.loyalti_grooming_voucher_stempel s where s.voucher_id = e.voucher_id and s.event_id = a.i)
           and (not exists (select 1 from public.loyalti_grooming_reset z where z.tebus_event_id = e.eid)
                or (c_dok_sama_dihitung and exists (select 1 from public.loyalti_grooming_event ev join public.loyalti_grooming_event te on te.id = e.eid where ev.id = a.i and te.dokumen_id is not null and ev.dokumen_id = te.dokumen_id))
                or a.i is null
                or exists (select 1 from public.loyalti_grooming_event ev join public.loyalti_grooming_reset z on z.tebus_event_id = e.eid where ev.id = a.i and ev.created_at > z.batas_at)
                or exists (select 1 from public.loyalti_grooming_voucher_stempel s2 where s2.event_id = a.i and s2.aktif and s2.voucher_id <> e.voucher_id));$b$);
  if v_new = v_def or position('loyalti_grooming_reset' in v_new) = 0 or position('c_dok_sama_dihitung' in v_new) = 0 then raise exception 'LG_RESET_JANGKAR: tambalan lg_segmen_kartu tidak terpasang'; end if;
  execute v_new;
end $patch_segmen$;

-- ───────────────────────── 3. Pemeriksaan pemasangan ─────────────────────────
do $check$
declare f text;
begin
  if not (select relrowsecurity from pg_class where oid = 'public.loyalti_grooming_reset'::regclass) then raise exception 'LG_RESET_CHECK: RLS tabel penanda mati'; end if;
  if has_table_privilege('authenticated', 'public.loyalti_grooming_reset', 'select') or has_table_privilege('anon', 'public.loyalti_grooming_reset', 'select') or has_table_privilege('authenticated', 'public.loyalti_grooming_reset', 'insert')
     or has_table_privilege('service_role', 'public.loyalti_grooming_reset', 'select') or has_table_privilege('service_role', 'public.loyalti_grooming_reset', 'insert') then
    raise exception 'LG_RESET_CHECK: klien punya hak langsung atas tabel penanda';
  end if;
  foreach f in array array['clinic_private.lg_reset_tebus()', 'clinic_private.lg_reset_jejak()'] loop
    if has_function_privilege('authenticated', f::regprocedure, 'execute') or has_function_privilege('anon', f::regprocedure, 'execute') or has_function_privilege('service_role', f::regprocedure, 'execute') then
      raise exception 'LG_RESET_CHECK: fungsi % dapat dipanggil klien', f; end if;
  end loop;
  if (select count(*) from pg_trigger where not tgisinternal and ((tgrelid = 'public.loyalti_grooming_event'::regclass and tgname = 'lg_reset_tebus')
        or (tgrelid = 'public.loyalti_grooming_reset'::regclass and tgname in ('lg_reset_jejak', 'zz_admin_online_write_fence')))) <> 3 then
    raise exception 'LG_RESET_CHECK: pemicu belum lengkap';
  end if;
  if (select string_agg(p.oid::regprocedure::text || ':' || coalesce(p.proacl::text, '-') || ':' || p.prosecdef::text || ':' || p.provolatile::text || ':' || coalesce(array_to_string(p.proconfig, ','), '-'), '|' order by p.oid::regprocedure::text)
        from pg_proc p where p.oid in ('clinic_private.lg_kolam(uuid,date)'::regprocedure, 'clinic_private.lg_segmen_kartu(date)'::regprocedure)) is distinct from current_setting('lg_reset.acl') then
    raise exception 'LG_RESET_CHECK: ACL/DEFINER/STABLE/search_path lg_kolam atau lg_segmen_kartu berubah oleh tambalan';
  end if;
  if position('loyalti_grooming_reset' in pg_get_functiondef('clinic_private.lg_kolam(uuid,date)'::regprocedure)) = 0 or position('loyalti_grooming_reset' in pg_get_functiondef('clinic_private.lg_segmen_kartu(date)'::regprocedure)) = 0 then
    raise exception 'LG_RESET_CHECK: tambalan tidak terbaca di definisi fungsi';
  end if;
  if exists (select 1 from public.loyalti_grooming_reset) then raise exception 'LG_RESET_CHECK: tabel penanda harus kosong saat pasang (tidak ada pengisian data lama)'; end if;
end $check$;
