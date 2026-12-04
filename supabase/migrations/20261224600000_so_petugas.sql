-- SO PETUGAS LEWAT AKUN PENGGUNA (PR A), perintah Andri 4 Des 2026 "siapa yang mengerjakan melalui add akun pengguna" / "GO SISTEM SO TERBARU".
-- Apply as ONE transaction (seluruh file satu transaksi; file ini sengaja tanpa begin/commit sendiri).
--
-- ISI (hanya TAMBAHAN; tidak ada fungsi/trigger/kolom/kebijakan lama yang diubah; post_opname_atomic TIDAK disentuh)
--  1. opname_petugas       : siapa (akun) ditugaskan pada satu SO, boleh dibatasi per kategori barang (untuk SO sebagian), status aktif/dicabut,
--                            ditugaskan_oleh/at, dicabut_oleh/at/alasan. Dicabut = ditandai, tidak dihapus (jejak tetap).
--  2. opname_petugas_aturan: sakelar "wajib petugas" PER SO (bawaan MATI = tidak ada baris = perilaku lama persis). ON: hanya petugas yang cakupannya
--                            meliputi barang itu (atau Owner) yang boleh mengunci / mengubah / membuka hitungan; Buka wajib alasan.
--  3. opname_count_log     : jejak kunci / ubah / buka kunci per baris hitungan: siapa (auth.uid() dari server), kapan, jumlah, alasan Buka. Diisi trigger AFTER
--                            pada opname_counts (jadi aplikasi lama yang menulis tabel langsung ikut tercatat). Hanya-tambah (tidak bisa diubah/dihapus).
--  4. RPC (SECURITY DEFINER, search_path kosong, deny_admin_online, hanya authenticated): opname_tugaskan, opname_cabut_tugas, opname_petugas_wajib,
--     opname_calon_petugas, opname_petugas_baca, opname_petugas_ringkas, opname_dikunci_oleh, opname_jejak_kunci; serta opname_buka_kunci (INVOKER:
--     hanya mencatat alasan lalu menghapus baris seperti tombol Buka lama).
--  5. Trigger opname_counts_d_petugas_wajib (BEFORE I/U/D, penegak sakelar) dan opname_counts_z_log (AFTER I/U/D, jejak) pada opname_counts.
--  6. (putaran review 1) opname_orders_beku_pembuat (BEFORE INSERT/UPDATE pada opname_orders, SECURITY INVOKER): untuk peran klien (authenticated/anon) created_by
--     DIISI SERVER dari auth.uid() saat INSERT dan tidak bisa diubah saat UPDATE (kolom itu bisa ditulis klien lewat kebijakan opo_all=true; tanpa ini siapa pun bisa
--     mengaku pembuat SO). opname_petugas_aturan_log: riwayat hanya-tambah setiap perubahan sakelar (siapa, kapan, lama, baru).
--     opname_petugas_layak(akun,cabang): satu aturan kelayakan untuk daftar calon dan penugasan.
--
-- ATURAN
--  * Siapa boleh ditugaskan: akun AKTIF, bukan Admin Online, yang punya penugasan cabang (user_branches) pada cabang gudang SO itu, ATAU peran OWNER/ADMIN (akun pusat).
--  * Siapa boleh MENUGASKAN: akun aktif yang punya akses ke cabang gudang itu DAN (peran OWNER/ADMIN/ADMIN_UMUM ATAU pembuat SO itu, created_by dijaga server).
--    Siapa boleh MENCABUT petugas: sama, KECUALI petugas yang ditugaskan oleh Owner/Admin/Admin Umum (atau tanpa catatan peran penugas) hanya boleh dicabut oleh
--    Owner/Admin/Admin Umum. Siapa boleh MENYALA/MEMATIKAN sakelar wajib petugas: hanya Owner/Admin/Admin Umum (pembuat SO yang kasir tidak).
--    (Kode tidak punya peran "kepala toko" tersendiri.) Hanya SO berstatus Terbuka.
--  * Boleh ditugaskan (satu aturan, fungsi opname_petugas_layak): akun aktif bukan Admin Online yang terdaftar di cabang gudang itu (user_branches), atau Owner,
--    atau Admin yang punya akses semua cabang menurut role_capabilities (sama dengan user_can_access_branch). Daftar calon memakai aturan yang sama.
--  * Sakelar ON ditolak bila ada barang dalam cakupan SO yang tidak punya petugas aktif (SO global: wajib ada petugas "semua barang"); mencabut petugas yang
--    membuat celah saat sakelar ON ditolak. Owner selalu lolos pemeriksaan petugas. auth.uid() kosong (SQL editor/pemeliharaan) tidak diperiksa.
--  * Sakelar OFF / SO tanpa baris sakelar = perilaku lama: tidak ada penolakan baru. Satu-satunya efek baru yang selalu ada: baris jejak di opname_count_log.
--  * Kunci urutan: RPC mengambil baris opname_orders FOR UPDATE lebih dulu (sama dengan pagar guard_completed_opname_counts pada setiap tulisan hitungan),
--    baru tabel petugas; penegak hanya membaca. Tidak ada urutan terbalik.
--
-- ROLLBACK: ROLLBACK.sql (drop trigger, fungsi, tabel baru). Tidak ada data uang/stok yang diubah migrasi ini.

set local lock_timeout = '10s';

do $pre$
begin
 if to_regprocedure('public.post_opname_atomic(uuid,date,jsonb)') is null
  or to_regclass('public.opname_counts') is null or to_regclass('public.opname_orders') is null or to_regclass('public.opname_order_items') is null
  or to_regclass('public.items') is null or to_regclass('public.item_categories') is null or to_regclass('public.profiles') is null
  or to_regclass('public.user_branches') is null or to_regclass('public.warehouses') is null
  or to_regprocedure('public.user_can_access_branch(uuid)') is null
  or to_regprocedure('admin_online_private.deny_admin_online()') is null or to_regprocedure('admin_online_private.write_fence()') is null
  or to_regprocedure('admin_online_private.is_admin_online()') is null or to_regclass('public.role_capabilities') is null then
  raise exception 'SO_PETUGAS_SOURCE_CHANGED: kontrak opname/akun tidak lengkap';
 end if;
 if to_regclass('public.opname_petugas') is not null or to_regclass('public.opname_petugas_aturan') is not null or to_regclass('public.opname_count_log') is not null
  or to_regclass('public.opname_petugas_aturan_log') is not null
  or to_regprocedure('public.opname_tugaskan(uuid,uuid,uuid)') is not null
  or to_regprocedure('public.opname_orders_beku_pembuat()') is not null
  or exists(select 1 from pg_trigger t where t.tgrelid='public.opname_orders'::regclass and t.tgname='opname_orders_beku_pembuat')
  or exists(select 1 from pg_trigger t where t.tgrelid='public.opname_counts'::regclass and t.tgname in ('opname_counts_d_petugas_wajib','opname_counts_z_log')) then
  raise exception 'SO_PETUGAS_SOURCE_CHANGED: migrasi sudah terpasang';
 end if;
 -- pagar status opname (guard_completed_opname_counts) mengunci induk lebih dulu pada setiap tulisan hitungan; urutan kunci migrasi ini bergantung padanya
 if not exists(select 1 from pg_trigger t where t.tgrelid='public.opname_counts'::regclass and t.tgname='opname_completed_count_fence') then
  raise exception 'SO_PETUGAS_SOURCE_CHANGED: pagar opname_completed_count_fence tidak ada';
 end if;
 if not exists(select 1 from pg_attribute a where a.attrelid='public.opname_counts'::regclass and a.attname in ('locked_by') and not a.attisdropped)
  or not exists(select 1 from pg_attribute a where a.attrelid='public.opname_orders'::regclass and a.attname='created_by' and not a.attisdropped)
  or not exists(select 1 from pg_attribute a where a.attrelid='public.profiles'::regclass and a.attname='is_active' and not a.attisdropped) then
  raise exception 'SO_PETUGAS_SOURCE_CHANGED: kolom yang dibutuhkan tidak ada';
 end if;
end $pre$;

-- 1. Petugas per SO. Tanpa hak apa pun untuk peran klien; tulis lewat RPC, baca lewat fungsi baca (cek cabang).
create table public.opname_petugas (
 id uuid primary key default gen_random_uuid(),
 order_id uuid not null references public.opname_orders(id) on delete cascade,
 user_id uuid references public.profiles(id) on delete set null,
 nama text not null,
 peran_akun text not null,
 lingkup text not null default 'semua' check (lingkup in ('semua','kategori')),
 category_id uuid references public.item_categories(id) on delete restrict,
 status text not null default 'aktif' check (status in ('aktif','dicabut')),
 ditugaskan_oleh uuid references public.profiles(id) on delete set null,
 ditugaskan_peran text,
 ditugaskan_at timestamptz not null default clock_timestamp(),
 dicabut_oleh uuid references public.profiles(id) on delete set null,
 dicabut_at timestamptz,
 dicabut_alasan text,
 constraint opname_petugas_lingkup_ck check ((lingkup='semua' and category_id is null) or (lingkup='kategori' and category_id is not null)),
 constraint opname_petugas_status_ck check ((status='aktif' and dicabut_at is null) or (status='dicabut' and dicabut_at is not null)),
 constraint opname_petugas_alasan_ck check (dicabut_alasan is null or length(dicabut_alasan)<=300)
);
create unique index opname_petugas_aktif_uq on public.opname_petugas(order_id,user_id,coalesce(category_id,'00000000-0000-0000-0000-000000000000'::uuid)) where status='aktif';
create index opname_petugas_order_idx on public.opname_petugas(order_id);
create index opname_petugas_user_idx on public.opname_petugas(user_id);
alter table public.opname_petugas enable row level security;
revoke all on table public.opname_petugas from public,anon,authenticated,service_role;
comment on table public.opname_petugas is 'Akun yang ditugaskan menghitung satu SO (opsional per kategori barang). Dicabut = ditandai, tidak dihapus. Ditulis hanya lewat RPC opname_tugaskan/opname_cabut_tugas.';

-- 2. Sakelar "wajib petugas" per SO (tidak ada baris = MATI).
create table public.opname_petugas_aturan (
 order_id uuid primary key references public.opname_orders(id) on delete cascade,
 wajib boolean not null default false,
 diubah_oleh uuid,
 diubah_at timestamptz not null default now()
);
alter table public.opname_petugas_aturan enable row level security;
revoke all on table public.opname_petugas_aturan from public,anon,authenticated,service_role;
comment on table public.opname_petugas_aturan is 'Sakelar wajib-petugas per SO. Tidak ada baris atau wajib=false = perilaku lama (siapa pun yang berhak menghitung boleh mengunci).';

-- 3. Jejak kunci / ubah / buka. Tanpa FK (jejak harus bertahan); hanya-tambah.
create table public.opname_count_log (
 id bigint generated always as identity primary key,
 order_id uuid not null,
 item_id uuid not null,
 aksi text not null check (aksi in ('kunci','ubah','buka')),
 qty_fisik numeric,
 qty_sistem numeric,
 oleh uuid,
 oleh_nama text,
 db_user text not null default current_user,
 at timestamptz not null default now(),
 alasan text,
 constraint opname_count_log_alasan_ck check (alasan is null or length(alasan)<=300)
);
create index opname_count_log_order_idx on public.opname_count_log(order_id,id);
create index opname_count_log_item_idx on public.opname_count_log(order_id,item_id,id);
alter table public.opname_count_log enable row level security;
revoke all on table public.opname_count_log from public,anon,authenticated,service_role;
revoke all on sequence public.opname_count_log_id_seq from public,anon,authenticated,service_role;
comment on table public.opname_count_log is 'Jejak hanya-tambah setiap kunci, ubah, dan Buka kunci hitungan opname (siapa dari auth.uid() server, kapan, jumlah, alasan Buka).';

create function public.opname_count_log_protect() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 raise exception 'Jejak hitungan opname tidak boleh diubah atau dihapus.' using errcode='42501';
 return null;
end$$;
revoke all on function public.opname_count_log_protect() from public,anon,authenticated,service_role;
create trigger opname_count_log_protect before update or delete on public.opname_count_log for each row execute function public.opname_count_log_protect();
create trigger opname_count_log_no_truncate before truncate on public.opname_count_log for each statement execute function public.opname_count_log_protect();

-- 3b. Riwayat sakelar wajib petugas: satu baris per PERUBAHAN nilai efektif (tidak ada baris sakelar = MATI). Tanpa FK; hanya-tambah; diisi trigger AFTER (juga perubahan DBA).
create table public.opname_petugas_aturan_log (
 id bigint generated always as identity primary key,
 order_id uuid not null,
 lama boolean not null,
 baru boolean not null,
 oleh uuid,
 oleh_nama text,
 db_user text not null default current_user,
 at timestamptz not null default now()
);
create index opname_petugas_aturan_log_order_idx on public.opname_petugas_aturan_log(order_id,id);
alter table public.opname_petugas_aturan_log enable row level security;
revoke all on table public.opname_petugas_aturan_log from public,anon,authenticated,service_role;
revoke all on sequence public.opname_petugas_aturan_log_id_seq from public,anon,authenticated,service_role;
comment on table public.opname_petugas_aturan_log is 'Riwayat hanya-tambah setiap perubahan sakelar wajib-petugas per SO: siapa (auth.uid() server), kapan, nilai lama dan baru.';

create function public.opname_petugas_aturan_log_protect() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 raise exception 'Riwayat sakelar wajib petugas tidak boleh diubah atau dihapus.' using errcode='42501';
 return null;
end$$;
revoke all on function public.opname_petugas_aturan_log_protect() from public,anon,authenticated,service_role;
create trigger opname_petugas_aturan_log_protect before update or delete on public.opname_petugas_aturan_log for each row execute function public.opname_petugas_aturan_log_protect();
create trigger opname_petugas_aturan_log_no_truncate before truncate on public.opname_petugas_aturan_log for each statement execute function public.opname_petugas_aturan_log_protect();

create function public.opname_petugas_aturan_log_isi() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_who uuid:=auth.uid();v_lama boolean;v_baru boolean;v_nama text;
begin
 if tg_op='DELETE' then
  -- induk ikut terhapus (cascade) bukan perubahan sakelar
  if not exists(select 1 from public.opname_orders o where o.id=old.order_id) then return null; end if;
  v_lama:=old.wajib;v_baru:=false;
 elsif tg_op='INSERT' then v_lama:=false;v_baru:=new.wajib;
 else v_lama:=old.wajib;v_baru:=new.wajib;
 end if;
 if v_lama is distinct from v_baru then
  select p.full_name into v_nama from public.profiles p where p.id=v_who;
  insert into public.opname_petugas_aturan_log(order_id,lama,baru,oleh,oleh_nama) values(coalesce(new.order_id,old.order_id),v_lama,v_baru,v_who,v_nama);
 end if;
 return null;
end$$;
revoke all on function public.opname_petugas_aturan_log_isi() from public,anon,authenticated,service_role;
create trigger opname_petugas_aturan_z_log after insert or update or delete on public.opname_petugas_aturan for each row execute function public.opname_petugas_aturan_log_isi();

-- 3c. created_by pada opname_orders dijaga server untuk peran klien (kebijakan opo_all=true membuat kolom ini dapat ditulis siapa pun).
-- SECURITY INVOKER: current_user = peran pemanggil; penulis DEFINER (posting, batal draf) dan DBA tidak terpengaruh. Baris lama di hosted tidak disentuh.
create function public.opname_orders_beku_pembuat() returns trigger
language plpgsql set search_path='' as $$
begin
 if tg_op='INSERT' then
  if current_user in ('authenticated','anon') then new.created_by:=auth.uid(); end if;
 elsif current_user in ('authenticated','anon') and new.created_by is distinct from old.created_by then
  raise exception 'OPNAME_PEMBUAT_BEKU: pembuat perintah opname tidak boleh diubah.' using errcode='42501';
 end if;
 return new;
end$$;
revoke all on function public.opname_orders_beku_pembuat() from public,anon,authenticated,service_role;
create trigger opname_orders_beku_pembuat before insert or update on public.opname_orders for each row execute function public.opname_orders_beku_pembuat();

-- Petugas: identitas beku; hanya status/dicabut_* yang boleh berubah; tidak dihapus (kecuali ikut induknya lewat cascade, yang tidak memicu trigger baris ini bila induk dihapus? tetap memicu: lihat pengecualian).
create function public.opname_petugas_protect() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='TRUNCATE' then raise exception 'Daftar petugas opname tidak boleh dikosongkan.' using errcode='42501'; end if;
 if tg_op='DELETE' then
  -- hanya boleh ikut terhapus bersama SO induknya (cascade); penghapusan langsung ditolak
  if exists(select 1 from public.opname_orders o where o.id=old.order_id) then
   raise exception 'Petugas opname tidak boleh dihapus; cabut tugasnya (status dicabut).' using errcode='42501';
  end if;
  return old;
 end if;
 -- akun yang dihapus mengosongkan user_id/ditugaskan_oleh/dicabut_oleh lewat ON DELETE SET NULL: hanya pengosongan yang boleh, bukan penggantian
 if new.id is distinct from old.id or new.order_id is distinct from old.order_id or (new.user_id is distinct from old.user_id and new.user_id is not null)
  or new.lingkup is distinct from old.lingkup or new.category_id is distinct from old.category_id or new.nama is distinct from old.nama
  or new.peran_akun is distinct from old.peran_akun or (new.ditugaskan_oleh is distinct from old.ditugaskan_oleh and new.ditugaskan_oleh is not null) or new.ditugaskan_peran is distinct from old.ditugaskan_peran
  or new.ditugaskan_at is distinct from old.ditugaskan_at then
  raise exception 'Identitas penugasan opname tidak boleh diubah.' using errcode='42501';
 end if;
 if old.status='dicabut' and new.status is distinct from old.status then
  raise exception 'Penugasan yang sudah dicabut tidak bisa diaktifkan lagi; tugaskan ulang.' using errcode='42501';
 end if;
 return new;
end$$;
revoke all on function public.opname_petugas_protect() from public,anon,authenticated,service_role;
create trigger opname_petugas_protect before update or delete on public.opname_petugas for each row execute function public.opname_petugas_protect();
create trigger opname_petugas_no_truncate before truncate on public.opname_petugas for each statement execute function public.opname_petugas_protect();

-- 4. Jejak pada opname_counts (AFTER: hanya baris yang benar-benar masuk/berubah/terhapus). Penulis DEFINER agar tabel jejak tak butuh hak klien.
create function public.opname_counts_log() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_who uuid:=auth.uid();v_nama text;v_alasan text;
begin
 select p.full_name into v_nama from public.profiles p where p.id=v_who;
 if tg_op='INSERT' then
  insert into public.opname_count_log(order_id,item_id,aksi,qty_fisik,qty_sistem,oleh,oleh_nama) values(new.order_id,new.item_id,'kunci',new.qty_fisik,new.qty_sistem,v_who,v_nama);
 elsif tg_op='UPDATE' then
  if new.qty_fisik is distinct from old.qty_fisik or new.locked_by is distinct from old.locked_by then
   insert into public.opname_count_log(order_id,item_id,aksi,qty_fisik,qty_sistem,oleh,oleh_nama) values(new.order_id,new.item_id,'ubah',new.qty_fisik,new.qty_sistem,v_who,v_nama);
  end if;
 else
  -- induk ikut terhapus (cascade) bukan Buka
  if exists(select 1 from public.opname_orders o where o.id=old.order_id) then
   v_alasan:=nullif(btrim(coalesce(current_setting('kamo.opname_buka_alasan',true),'')),'');
   insert into public.opname_count_log(order_id,item_id,aksi,qty_fisik,qty_sistem,oleh,oleh_nama,alasan) values(old.order_id,old.item_id,'buka',old.qty_fisik,old.qty_sistem,v_who,v_nama,v_alasan);
  end if;
 end if;
 return null;
end$$;
revoke all on function public.opname_counts_log() from public,anon,authenticated,service_role;
create trigger opname_counts_z_log after insert or update or delete on public.opname_counts for each row execute function public.opname_counts_log();

-- 5. Penegak "wajib petugas" (BEFORE). Tidak menulis apa pun. Tanpa baris sakelar atau wajib=false: kembali segera.
create function public.opname_counts_petugas_wajib() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_order uuid;v_item uuid;v_uid uuid:=auth.uid();v_cat uuid;v_alasan text;
 -- peran KLIEN dibaca dari GUC role (fungsi DEFINER mengubah current_user, bukan GUC role): authenticated/anon tanpa sub TIDAK boleh lolos seperti SQL editor
 v_client boolean:=coalesce(current_setting('role',true),'') in ('authenticated','anon');
begin
 v_order:=case when tg_op='DELETE' then old.order_id else new.order_id end;
 v_item:=case when tg_op='DELETE' then old.item_id else new.item_id end;
 if not coalesce((select a.wajib from public.opname_petugas_aturan a where a.order_id=v_order),false) then return coalesce(new,old); end if;
 -- SO induk ikut dihapus (cascade): bukan tindakan petugas
 if tg_op='DELETE' and not exists(select 1 from public.opname_orders o where o.id=v_order) then return old; end if;
 if v_uid is null and not v_client then return coalesce(new,old); end if;
 -- INSERT pada baris yang sudah ada = ON CONFLICT DO NOTHING (mis. post_opname_atomic untuk barang yang sudah dikunci): tidak ada yang berubah
 if tg_op='INSERT' and exists(select 1 from public.opname_counts c where c.order_id=v_order and c.item_id=v_item) then return new; end if;
 if not exists(select 1 from public.profiles p where p.id=v_uid and p.is_active and p.role='OWNER') then
  select i.category_id into v_cat from public.items i where i.id=v_item;
  if not exists(select 1 from public.opname_petugas g join public.profiles gp on gp.id=g.user_id and gp.is_active
                where g.order_id=v_order and g.user_id=v_uid and g.status='aktif' and (g.category_id is null or g.category_id=v_cat)) then
   raise exception 'OPNAME_PETUGAS_WAJIB: SO ini mewajibkan petugas. Akun kamu bukan petugas yang ditugaskan untuk barang ini; minta penanggung jawab menugaskanmu dulu.' using errcode='42501';
  end if;
 end if;
 if tg_op='DELETE' then
  v_alasan:=nullif(btrim(coalesce(current_setting('kamo.opname_buka_alasan',true),'')),'');
  if length(coalesce(v_alasan,''))<3 then
   raise exception 'OPNAME_BUKA_ALASAN: SO ini mewajibkan petugas, jadi Buka kunci harus disertai alasan (minimal 3 huruf).' using errcode='23514';
  end if;
 end if;
 return coalesce(new,old);
end$$;
revoke all on function public.opname_counts_petugas_wajib() from public,anon,authenticated,service_role;
-- d_: setelah opname_completed_count_fence dan opname_counts_a/b/c (urutan trigger = alfabet): pagar status mengunci SO lebih dulu.
create trigger opname_counts_d_petugas_wajib before insert or update or delete on public.opname_counts for each row execute function public.opname_counts_petugas_wajib();

-- 6. Pembantu internal (tidak untuk klien).
-- Gerbang akses. Mode: 'baca' (akses cabang), 'jejak' (+ pengatur atau FINANCE), 'atur' (+ OWNER/ADMIN/ADMIN_UMUM atau pembuat SO), 'sakelar' (+ HANYA OWNER/ADMIN/ADMIN_UMUM). Mengembalikan cabang gudang SO.
create function public.opname_petugas_gerbang(p_order uuid,p_mode text) returns uuid
language plpgsql stable security definer set search_path='' as $$
declare v_branch uuid;v_created uuid;v_role text;v_uid uuid:=auth.uid();
begin
 if v_uid is null or coalesce(auth.role(),'')<>'authenticated' then raise exception 'OPNAME_PETUGAS_AKSES: akses ditolak' using errcode='42501'; end if;
 select p.role::text into v_role from public.profiles p where p.id=v_uid and p.is_active;
 if v_role is null then raise exception 'OPNAME_PETUGAS_AKSES: akses ditolak' using errcode='42501'; end if;
 select w.branch_id,o.created_by into v_branch,v_created from public.opname_orders o join public.warehouses w on w.id=o.warehouse_id where o.id=p_order;
 if v_branch is null then raise exception 'OPNAME_PETUGAS_AKSES: perintah opname tidak ditemukan atau tidak dapat diakses' using errcode='42501'; end if;
 if not public.user_can_access_branch(v_branch) then raise exception 'OPNAME_PETUGAS_AKSES: perintah opname tidak ditemukan atau tidak dapat diakses' using errcode='42501'; end if;
 if p_mode='atur' and not (v_role in ('OWNER','ADMIN','ADMIN_UMUM') or v_created is not distinct from v_uid) then
  raise exception 'OPNAME_PETUGAS_BUKAN_PENGATUR: hanya Owner, Admin, Admin Umum, atau pembuat SO ini yang boleh mengatur petugas.' using errcode='42501';
 end if;
 if p_mode='jejak' and not (v_role in ('OWNER','ADMIN','ADMIN_UMUM','FINANCE') or v_created is not distinct from v_uid) then
  raise exception 'OPNAME_PETUGAS_BUKAN_PENGATUR: jejak kunci hanya untuk Owner, Admin, Admin Umum, Finance, atau pembuat SO ini.' using errcode='42501';
 end if;
 if p_mode='sakelar' and v_role not in ('OWNER','ADMIN','ADMIN_UMUM') then
  raise exception 'OPNAME_PETUGAS_SAKELAR: hanya Owner, Admin, atau Admin Umum yang boleh menyalakan atau mematikan wajib petugas.' using errcode='42501';
 end if;
 return v_branch;
end$$;
revoke all on function public.opname_petugas_gerbang(uuid,text) from public,anon,authenticated,service_role;

-- Celah cakupan: jumlah barang dalam cakupan SO yang tidak punya petugas aktif (SO global: 1 bila tidak ada petugas "semua barang", else 0).
create function public.opname_petugas_celah(p_order uuid) returns integer
language plpgsql stable security definer set search_path='' as $$
begin
 if exists(select 1 from public.opname_order_items oi where oi.order_id=p_order) then
  return (select count(*)::int from public.opname_order_items oi join public.items i on i.id=oi.item_id
          where oi.order_id=p_order and not exists(select 1 from public.opname_petugas g where g.order_id=p_order and g.status='aktif' and g.user_id is not null
                                                     and (g.category_id is null or g.category_id=i.category_id)));
 end if;
 return case when exists(select 1 from public.opname_petugas g where g.order_id=p_order and g.status='aktif' and g.user_id is not null and g.category_id is null) then 0 else 1 end;
end$$;
revoke all on function public.opname_petugas_celah(uuid) from public,anon,authenticated,service_role;

-- Kelayakan akun untuk ditugaskan: aktif, bukan Admin Online, terdaftar di cabang itu, ATAU Owner, ATAU Admin yang punya akses semua cabang
-- (logika user_can_access_branch yang sama: role_capabilities.all_branches, bawaan Admin = semua cabang). Dipakai daftar calon DAN opname_tugaskan.
create function public.opname_petugas_layak(p_user uuid,p_branch uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.profiles p left join public.role_capabilities c on c.role=p.role
  where p.id=p_user and p.is_active and p.role::text<>'ADMIN_ONLINE'
   and (exists(select 1 from public.user_branches ub where ub.user_id=p.id and ub.branch_id=p_branch)
        or p.role::text='OWNER' or (p.role::text='ADMIN' and coalesce(c.all_branches,true))))
$$;
revoke all on function public.opname_petugas_layak(uuid,uuid) from public,anon,authenticated,service_role;

-- 7. RPC tulis.
create function public.opname_tugaskan(p_order uuid,p_user uuid,p_category uuid default null) returns uuid
language plpgsql security definer set search_path='' as $$
declare v_branch uuid;v_status text;v_p record;v_id uuid;v_peran text;
begin
 perform admin_online_private.deny_admin_online();
 if p_order is null or p_user is null then raise exception 'OPNAME_PETUGAS_INPUT: perintah dan akun wajib diisi' using errcode='22023'; end if;
 v_branch:=public.opname_petugas_gerbang(p_order,'atur');
 select o.status::text into v_status from public.opname_orders o where o.id=p_order for update;
 if v_status is distinct from 'Terbuka' then raise exception 'OPNAME_PETUGAS_TERTUTUP: SO ini sudah selesai atau dibatalkan; petugas tidak bisa diubah.' using errcode='P0001'; end if;
 select p.id,p.full_name,p.role::text as role,p.is_active into v_p from public.profiles p where p.id=p_user for share;
 if not found or not v_p.is_active then raise exception 'OPNAME_PETUGAS_AKUN: akun tidak ditemukan atau sudah nonaktif.' using errcode='P0001'; end if;
 if v_p.role='ADMIN_ONLINE' then raise exception 'OPNAME_PETUGAS_ADMIN_ONLINE: akun Admin Online tidak boleh jadi petugas SO.' using errcode='P0001'; end if;
 if not public.opname_petugas_layak(p_user,v_branch) then
  raise exception 'OPNAME_PETUGAS_BEDA_CABANG: akun ini tidak terdaftar di cabang gudang SO ini (dan bukan Owner/Admin dengan akses cabang ini).' using errcode='P0001';
 end if;
 if p_category is not null then
  if not exists(select 1 from public.item_categories c where c.id=p_category) then raise exception 'OPNAME_PETUGAS_KATEGORI: kategori tidak ditemukan.' using errcode='P0001'; end if;
  if exists(select 1 from public.opname_order_items oi where oi.order_id=p_order) then
   if not exists(select 1 from public.opname_order_items oi join public.items i on i.id=oi.item_id where oi.order_id=p_order and i.category_id=p_category) then
    raise exception 'OPNAME_PETUGAS_KATEGORI: kategori ini tidak punya barang dalam daftar SO ini.' using errcode='P0001';
   end if;
  elsif not exists(select 1 from public.items i where i.category_id=p_category and i.item_type='Persediaan') then
   raise exception 'OPNAME_PETUGAS_KATEGORI: kategori ini tidak punya barang persediaan.' using errcode='P0001';
  end if;
 end if;
 select g.id into v_id from public.opname_petugas g where g.order_id=p_order and g.user_id=p_user and g.status='aktif' and g.category_id is not distinct from p_category;
 if v_id is not null then return v_id; end if;
 select p.role::text into v_peran from public.profiles p where p.id=auth.uid();
 insert into public.opname_petugas(order_id,user_id,nama,peran_akun,lingkup,category_id,ditugaskan_oleh,ditugaskan_peran)
  values(p_order,p_user,coalesce(nullif(btrim(v_p.full_name),''),'Tanpa nama'),v_p.role,case when p_category is null then 'semua' else 'kategori' end,p_category,auth.uid(),v_peran)
  returning id into v_id;
 return v_id;
end$$;
revoke all on function public.opname_tugaskan(uuid,uuid,uuid) from public,anon,service_role;
grant execute on function public.opname_tugaskan(uuid,uuid,uuid) to authenticated;

create function public.opname_cabut_tugas(p_id uuid,p_alasan text default null) returns void
language plpgsql security definer set search_path='' as $$
declare v_order uuid;v_status text;v_row public.opname_petugas%rowtype;v_peran text;
begin
 perform admin_online_private.deny_admin_online();
 if length(btrim(coalesce(p_alasan,'')))>300 then raise exception 'OPNAME_PETUGAS_INPUT: alasan terlalu panjang (maksimum 300 huruf).' using errcode='22023'; end if;
 select g.order_id into v_order from public.opname_petugas g where g.id=p_id;
 if v_order is null then raise exception 'OPNAME_PETUGAS_AKSES: penugasan tidak ditemukan atau tidak dapat diakses' using errcode='42501'; end if;
 perform public.opname_petugas_gerbang(v_order,'atur');
 select o.status::text into v_status from public.opname_orders o where o.id=v_order for update;
 if v_status is distinct from 'Terbuka' then raise exception 'OPNAME_PETUGAS_TERTUTUP: SO ini sudah selesai atau dibatalkan; petugas tidak bisa diubah.' using errcode='P0001'; end if;
 select * into v_row from public.opname_petugas g where g.id=p_id for update;
 if v_row.status='dicabut' then return; end if;
 -- penugasan dari Owner/Admin/Admin Umum (atau tanpa catatan peran penugas) hanya boleh dicabut oleh Owner/Admin/Admin Umum, bukan pembuat SO yang kasir
 select p.role::text into v_peran from public.profiles p where p.id=auth.uid();
 if v_peran not in ('OWNER','ADMIN','ADMIN_UMUM') and (v_row.ditugaskan_peran is null or v_row.ditugaskan_peran in ('OWNER','ADMIN','ADMIN_UMUM')) then
  raise exception 'OPNAME_PETUGAS_DILINDUNGI: petugas ini ditugaskan oleh Owner/Admin; hanya Owner, Admin, atau Admin Umum yang boleh mencabutnya.' using errcode='42501';
 end if;
 update public.opname_petugas set status='dicabut',dicabut_oleh=auth.uid(),dicabut_at=now(),dicabut_alasan=nullif(btrim(coalesce(p_alasan,'')),'') where id=p_id;
 if coalesce((select a.wajib from public.opname_petugas_aturan a where a.order_id=v_order),false) and public.opname_petugas_celah(v_order)>0 then
  raise exception 'OPNAME_PETUGAS_CELAH: sakelar wajib petugas sedang menyala; mencabut petugas ini membuat sebagian barang tanpa petugas. Matikan sakelar atau tugaskan petugas lain dulu.' using errcode='P0001';
 end if;
end$$;
revoke all on function public.opname_cabut_tugas(uuid,text) from public,anon,service_role;
grant execute on function public.opname_cabut_tugas(uuid,text) to authenticated;

create function public.opname_petugas_wajib(p_order uuid,p_wajib boolean) returns void
language plpgsql security definer set search_path='' as $$
declare v_status text;
begin
 perform admin_online_private.deny_admin_online();
 if p_order is null or p_wajib is null then raise exception 'OPNAME_PETUGAS_INPUT: perintah dan nilai sakelar wajib diisi' using errcode='22023'; end if;
 perform public.opname_petugas_gerbang(p_order,'sakelar');
 select o.status::text into v_status from public.opname_orders o where o.id=p_order for update;
 if v_status is distinct from 'Terbuka' then raise exception 'OPNAME_PETUGAS_TERTUTUP: SO ini sudah selesai atau dibatalkan; petugas tidak bisa diubah.' using errcode='P0001'; end if;
 if p_wajib and public.opname_petugas_celah(p_order)>0 then
  raise exception 'OPNAME_PETUGAS_CELAH: sakelar wajib petugas tidak bisa dinyalakan karena ada barang dalam cakupan SO yang belum punya petugas. Tugaskan petugas untuk semua barang (atau tiap kategori) dulu.' using errcode='P0001';
 end if;
 insert into public.opname_petugas_aturan(order_id,wajib,diubah_oleh,diubah_at) values(p_order,p_wajib,auth.uid(),now())
  on conflict(order_id) do update set wajib=excluded.wajib,diubah_oleh=excluded.diubah_oleh,diubah_at=excluded.diubah_at;
end$$;
revoke all on function public.opname_petugas_wajib(uuid,boolean) from public,anon,service_role;
grant execute on function public.opname_petugas_wajib(uuid,boolean) to authenticated;

-- Buka kunci dengan alasan: INVOKER (hak dan pagar tabel tetap milik pemanggil, sama dengan tombol Buka lama). Hanya menyampaikan alasan ke trigger jejak.
create function public.opname_buka_kunci(p_order uuid,p_item uuid,p_alasan text default null) returns boolean
language plpgsql set search_path='' as $$
declare v_n integer;
begin
 if length(btrim(coalesce(p_alasan,'')))>300 then raise exception 'OPNAME_BUKA_ALASAN: alasan Buka terlalu panjang (maksimum 300 huruf).' using errcode='22023'; end if;
 perform set_config('kamo.opname_buka_alasan',coalesce(btrim(p_alasan),''),true);
 delete from public.opname_counts where order_id=p_order and item_id=p_item;
 get diagnostics v_n=row_count;
 perform set_config('kamo.opname_buka_alasan','',true);
 return v_n>0;
end$$;
revoke all on function public.opname_buka_kunci(uuid,uuid,text) from public,anon,service_role;
grant execute on function public.opname_buka_kunci(uuid,uuid,text) to authenticated;

-- 8. Fungsi baca.
create function public.opname_calon_petugas(p_warehouse uuid) returns table(user_id uuid,full_name text,role text)
language plpgsql stable security definer set search_path='' as $$
declare v_branch uuid;
begin
 perform admin_online_private.deny_admin_online();
 if auth.uid() is null or coalesce(auth.role(),'')<>'authenticated' or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.is_active) then
  raise exception 'OPNAME_PETUGAS_AKSES: akses ditolak' using errcode='42501';
 end if;
 select w.branch_id into v_branch from public.warehouses w where w.id=p_warehouse and w.is_active;
 if v_branch is null or not public.user_can_access_branch(v_branch) then raise exception 'OPNAME_PETUGAS_AKSES: gudang tidak ditemukan atau tidak dapat diakses' using errcode='42501'; end if;
 return query select p.id,coalesce(nullif(btrim(p.full_name),''),'Tanpa nama')::text,p.role::text from public.profiles p
  where public.opname_petugas_layak(p.id,v_branch)
  order by 2,1;
end$$;
revoke all on function public.opname_calon_petugas(uuid) from public,anon,service_role;
grant execute on function public.opname_calon_petugas(uuid) to authenticated;

create function public.opname_petugas_baca(p_order uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_wajib boolean;v_atur boolean;v_sak boolean;v_priv boolean;v_out jsonb;v_riw jsonb;
begin
 perform admin_online_private.deny_admin_online();
 perform public.opname_petugas_gerbang(p_order,'baca');
 v_wajib:=coalesce((select a.wajib from public.opname_petugas_aturan a where a.order_id=p_order),false);
 v_priv:=exists(select 1 from public.profiles p where p.id=auth.uid() and p.role::text in ('OWNER','ADMIN','ADMIN_UMUM'));
 v_sak:=v_priv;
 v_atur:=v_priv or exists(select 1 from public.opname_orders o where o.id=p_order and o.created_by is not distinct from auth.uid());
 with akhir as (
  select c.item_id,coalesce((select l.oleh from public.opname_count_log l where l.order_id=c.order_id and l.item_id=c.item_id and l.aksi in ('kunci','ubah') order by l.id desc limit 1),c.locked_by) as oleh
  from public.opname_counts c where c.order_id=p_order),
 per_user as (select oleh,count(*)::int as baris from akhir where oleh is not null group by oleh),
 jam as (select l.oleh,min(l.at) as pertama,max(l.at) as terakhir from public.opname_count_log l where l.order_id=p_order and l.aksi in ('kunci','ubah') and l.oleh is not null group by l.oleh)
 select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'user_id',g.user_id,'nama',g.nama,'peran_akun',g.peran_akun,'category_id',g.category_id,'kategori',cat.name,
   'status',g.status,'boleh_cabut',(v_atur and (v_priv or (g.ditugaskan_peran is not null and g.ditugaskan_peran not in ('OWNER','ADMIN','ADMIN_UMUM')))),'ditugaskan_oleh',g.ditugaskan_oleh,'ditugaskan_oleh_nama',ob.full_name,'ditugaskan_at',g.ditugaskan_at,'dicabut_at',g.dicabut_at,'dicabut_alasan',g.dicabut_alasan,
   'baris_terkunci',coalesce(pu.baris,0),'kunci_pertama',j.pertama,'kunci_terakhir',j.terakhir) order by g.ditugaskan_at,g.id),'[]'::jsonb) into v_out
  from public.opname_petugas g left join public.item_categories cat on cat.id=g.category_id left join public.profiles ob on ob.id=g.ditugaskan_oleh
   left join per_user pu on pu.oleh=g.user_id left join jam j on j.oleh=g.user_id where g.order_id=p_order;
 select coalesce(jsonb_agg(jsonb_build_object('lama',r.lama,'baru',r.baru,'oleh_nama',r.oleh_nama,'at',r.at) order by r.id desc),'[]'::jsonb) into v_riw
  from (select * from public.opname_petugas_aturan_log l where l.order_id=p_order order by l.id desc limit 20) r;
 return jsonb_build_object('wajib',v_wajib,'boleh_atur',v_atur,'boleh_sakelar',v_sak,'petugas',v_out,'riwayat_sakelar',v_riw);
end$$;
revoke all on function public.opname_petugas_baca(uuid) from public,anon,service_role;
grant execute on function public.opname_petugas_baca(uuid) to authenticated;

create function public.opname_petugas_ringkas(p_orders uuid[]) returns table(order_id uuid,nama text[])
language plpgsql stable security definer set search_path='' as $$
begin
 perform admin_online_private.deny_admin_online();
 if auth.uid() is null or coalesce(auth.role(),'')<>'authenticated' or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.is_active) then
  raise exception 'OPNAME_PETUGAS_AKSES: akses ditolak' using errcode='42501';
 end if;
 if coalesce(cardinality(p_orders),0)>500 then raise exception 'OPNAME_PETUGAS_INPUT: terlalu banyak SO sekaligus (maksimum 500)' using errcode='22023'; end if;
 return query
  with ok_branch as (select b.id from (select distinct w.branch_id as id from public.opname_orders o join public.warehouses w on w.id=o.warehouse_id where o.id=any(p_orders)) b where public.user_can_access_branch(b.id))
  select o.id,array_agg(distinct g.nama order by g.nama)
  from public.opname_orders o join public.warehouses w on w.id=o.warehouse_id join ok_branch k on k.id=w.branch_id join public.opname_petugas g on g.order_id=o.id and g.status='aktif'
  where o.id=any(p_orders) group by o.id;
end$$;
revoke all on function public.opname_petugas_ringkas(uuid[]) from public,anon,service_role;
grant execute on function public.opname_petugas_ringkas(uuid[]) to authenticated;

create function public.opname_dikunci_oleh(p_order uuid) returns table(item_id uuid,oleh uuid,nama text,locked_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
 perform admin_online_private.deny_admin_online();
 perform public.opname_petugas_gerbang(p_order,'baca');
 return query select c.item_id,x.oleh,coalesce(nullif(btrim(p.full_name),''),'Tanpa nama')::text,c.locked_at
  from public.opname_counts c
  cross join lateral (select coalesce((select l.oleh from public.opname_count_log l where l.order_id=c.order_id and l.item_id=c.item_id and l.aksi in ('kunci','ubah') order by l.id desc limit 1),c.locked_by) as oleh) x
  left join public.profiles p on p.id=x.oleh where c.order_id=p_order order by c.locked_at,c.item_id;
end$$;
revoke all on function public.opname_dikunci_oleh(uuid) from public,anon,service_role;
grant execute on function public.opname_dikunci_oleh(uuid) to authenticated;

create function public.opname_jejak_kunci(p_order uuid) returns table(id bigint,item_id uuid,kode text,nama_barang text,aksi text,qty_fisik numeric,oleh uuid,oleh_nama text,at timestamptz,alasan text)
language plpgsql stable security definer set search_path='' as $$
begin
 perform admin_online_private.deny_admin_online();
 perform public.opname_petugas_gerbang(p_order,'jejak');
 return query select l.id,l.item_id,i.code::text,i.name::text,l.aksi,l.qty_fisik,l.oleh,l.oleh_nama,l.at,l.alasan
  from public.opname_count_log l left join public.items i on i.id=l.item_id where l.order_id=p_order order by l.id desc limit 3000;
end$$;
revoke all on function public.opname_jejak_kunci(uuid) from public,anon,service_role;
grant execute on function public.opname_jejak_kunci(uuid) to authenticated;

-- 9. Pagar Admin Online (#549) hanya untuk 3 tabel baru (tanpa menjalankan fence_all/guard_all yang menyentuh objek milik orang lain).
do $fence$
declare t text;
begin
 foreach t in array array['opname_petugas','opname_petugas_aturan','opname_count_log','opname_petugas_aturan_log'] loop
  if not exists(select 1 from pg_trigger g where g.tgrelid=('public.'||t)::regclass and g.tgname='zz_admin_online_write_fence') then
   execute format('create trigger zz_admin_online_write_fence before insert or update or delete or truncate on public.%I for each statement execute function admin_online_private.write_fence()',t);
  end if;
  if not exists(select 1 from pg_policy pol where pol.polrelid=('public.'||t)::regclass and pol.polname='admin_online_fence_r') then
   execute format('create policy admin_online_fence_r on public.%I as restrictive for select to authenticated using (not (select admin_online_private.is_admin_online()))',t);
  end if;
 end loop;
end $fence$;

do $check$
declare f text;
begin
 -- urutan trigger pada opname_counts: pagar status lebih dulu, penegak sesudah foto-baseline, jejak AFTER
 if not exists(select 1 from pg_trigger t where t.tgrelid='public.opname_counts'::regclass and t.tgname='opname_counts_d_petugas_wajib' and t.tgenabled='O' and (t.tgtype & 1)=1 and (t.tgtype & 2)=2 and (t.tgtype & 28)=28)
  or not exists(select 1 from pg_trigger t where t.tgrelid='public.opname_counts'::regclass and t.tgname='opname_counts_z_log' and t.tgenabled='O' and (t.tgtype & 2)=0 and (t.tgtype & 28)=28)
  or 'opname_completed_count_fence' > 'opname_counts_d_petugas_wajib' then
  raise exception 'SO_PETUGAS: trigger opname_counts tidak terpasang sesuai rencana';
 end if;
 for f in select unnest(array['opname_counts_log()','opname_counts_petugas_wajib()','opname_count_log_protect()','opname_petugas_protect()','opname_petugas_gerbang(uuid,text)','opname_petugas_celah(uuid)',
   'opname_petugas_layak(uuid,uuid)','opname_petugas_aturan_log_isi()','opname_petugas_aturan_log_protect()','opname_orders_beku_pembuat()']) loop
  if has_function_privilege('authenticated','public.'||f,'EXECUTE') or has_function_privilege('anon','public.'||f,'EXECUTE') or has_function_privilege('service_role','public.'||f,'EXECUTE') then
   raise exception 'SO_PETUGAS: fungsi internal % tidak boleh dapat dipanggil klien',f;
  end if;
 end loop;
 for f in select unnest(array['opname_tugaskan(uuid,uuid,uuid)','opname_cabut_tugas(uuid,text)','opname_petugas_wajib(uuid,boolean)','opname_buka_kunci(uuid,uuid,text)','opname_calon_petugas(uuid)',
   'opname_petugas_baca(uuid)','opname_petugas_ringkas(uuid[])','opname_dikunci_oleh(uuid)','opname_jejak_kunci(uuid)']) loop
  if not has_function_privilege('authenticated','public.'||f,'EXECUTE') or has_function_privilege('anon','public.'||f,'EXECUTE') or has_function_privilege('service_role','public.'||f,'EXECUTE') then
   raise exception 'SO_PETUGAS: ACL fungsi % salah',f;
  end if;
 end loop;
 for f in select unnest(array['opname_tugaskan','opname_cabut_tugas','opname_petugas_wajib','opname_calon_petugas','opname_petugas_baca','opname_petugas_ringkas','opname_dikunci_oleh','opname_jejak_kunci']) loop
  if not exists(select 1 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname=f and p.prosecdef and array_to_string(p.proconfig,',') like '%search_path=""%' and p.prosrc like '%admin_online_private.deny_admin_online%') then
   raise exception 'SO_PETUGAS: % harus SECURITY DEFINER, search_path kosong, dan deny_admin_online',f;
  end if;
 end loop;
 if exists(select 1 from pg_proc p where p.proname='opname_buka_kunci' and p.prosecdef) then raise exception 'SO_PETUGAS: opname_buka_kunci harus INVOKER'; end if;
 -- created_by dijaga server: trigger BEFORE INSERT+UPDATE per baris pada opname_orders, aktif, INVOKER (current_user = pemanggil)
 if not exists(select 1 from pg_trigger t join pg_proc p on p.oid=t.tgfoid where t.tgrelid='public.opname_orders'::regclass and t.tgname='opname_orders_beku_pembuat' and t.tgenabled='O'
               and (t.tgtype & 1)=1 and (t.tgtype & 2)=2 and (t.tgtype & 4)=4 and (t.tgtype & 16)=16 and (t.tgtype & 8)=0 and not p.prosecdef) then
  raise exception 'SO_PETUGAS: trigger opname_orders_beku_pembuat tidak terpasang sesuai rencana';
 end if;
 -- urutan identitas jejak: klien tidak boleh menyentuh nomor jejak (nextval) sama sekali
 if has_sequence_privilege('authenticated','public.opname_count_log_id_seq','USAGE') or has_sequence_privilege('anon','public.opname_count_log_id_seq','USAGE') or has_sequence_privilege('service_role','public.opname_count_log_id_seq','USAGE')
  or has_sequence_privilege('authenticated','public.opname_count_log_id_seq','SELECT') or has_sequence_privilege('authenticated','public.opname_count_log_id_seq','UPDATE')
  or has_sequence_privilege('authenticated','public.opname_petugas_aturan_log_id_seq','USAGE') or has_sequence_privilege('anon','public.opname_petugas_aturan_log_id_seq','USAGE') or has_sequence_privilege('service_role','public.opname_petugas_aturan_log_id_seq','USAGE') then
  raise exception 'SO_PETUGAS: urutan identitas tabel jejak tidak boleh dapat dipakai klien';
 end if;
 if has_table_privilege('authenticated','public.opname_petugas_aturan_log','SELECT') or has_table_privilege('authenticated','public.opname_petugas_aturan_log','INSERT') or has_table_privilege('authenticated','public.opname_petugas_aturan_log','UPDATE')
  or has_table_privilege('authenticated','public.opname_petugas_aturan_log','DELETE') or has_table_privilege('anon','public.opname_petugas_aturan_log','SELECT') or has_table_privilege('service_role','public.opname_petugas_aturan_log','INSERT') then
  raise exception 'SO_PETUGAS: tabel riwayat sakelar tidak boleh dapat diakses klien';
 end if;
 if has_table_privilege('authenticated','public.opname_petugas','SELECT') or has_table_privilege('authenticated','public.opname_petugas','INSERT') or has_table_privilege('authenticated','public.opname_petugas','UPDATE') or has_table_privilege('authenticated','public.opname_petugas','DELETE')
  or has_table_privilege('authenticated','public.opname_petugas_aturan','SELECT') or has_table_privilege('authenticated','public.opname_petugas_aturan','INSERT') or has_table_privilege('authenticated','public.opname_petugas_aturan','UPDATE')
  or has_table_privilege('authenticated','public.opname_count_log','SELECT') or has_table_privilege('authenticated','public.opname_count_log','INSERT') or has_table_privilege('authenticated','public.opname_count_log','UPDATE') or has_table_privilege('authenticated','public.opname_count_log','DELETE')
  or has_table_privilege('anon','public.opname_petugas','SELECT') or has_table_privilege('anon','public.opname_petugas_aturan','SELECT') or has_table_privilege('anon','public.opname_count_log','SELECT')
  or has_table_privilege('service_role','public.opname_petugas','INSERT') or has_table_privilege('service_role','public.opname_count_log','INSERT') or has_table_privilege('service_role','public.opname_petugas_aturan','INSERT') then
  raise exception 'SO_PETUGAS: tabel baru tidak boleh dapat diakses klien';
 end if;
 if not (select c.relrowsecurity from pg_class c where c.oid='public.opname_petugas'::regclass) or not (select c.relrowsecurity from pg_class c where c.oid='public.opname_petugas_aturan'::regclass)
  or not (select c.relrowsecurity from pg_class c where c.oid='public.opname_count_log'::regclass) or not (select c.relrowsecurity from pg_class c where c.oid='public.opname_petugas_aturan_log'::regclass) then
  raise exception 'SO_PETUGAS: RLS tabel baru harus menyala';
 end if;
 if position('opname_petugas' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))<>0 or position('opname_count_log' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))<>0 then
  raise exception 'SO_PETUGAS: post_opname_atomic tidak boleh disentuh migrasi ini';
 end if;
end $check$;
