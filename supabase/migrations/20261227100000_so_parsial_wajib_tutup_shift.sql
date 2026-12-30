-- SO PARSIAL WAJIB UNTUK TUTUP SHIFT PETSHOP (perintah Andri 21 Des 2026: "petshop harus ada SO parsial sebelum closing"; aturan dibuat SEDERHANA setelah ia menolak yang rumit).
-- Apply as ONE transaction (file ini sengaja tanpa begin/commit sendiri). Hanya MENAMBAH objek baru; tidak ada fungsi/tabel lama yang diubah. NILAI BAWAAN = MATI (tidak ada perubahan perilaku saat dipasang).
--
-- ATURAN (satu kalimat): Tutup Shift petshop yang punya minimal satu PENJUALAN (tidak batal) hanya boleh bila hari itu ada minimal satu SO parsial AKTIF di gudang RETAIL cabangnya, dibuat OLEH AKUN MANA PUN.
--  1. "Penjualan di shift" = baris public.sales dengan shift_id = shift itu, voided_at null, dan sudah final (payment_plan null ATAU payments_finalized_at terisi; struk setengah jadi sudah
--     ditolak penjaga lama pos_shift_pending_checkout_guard). Catatan online marketplace tidak punya shift_id (post_online_order tidak mengisinya) sehingga tidak dihitung; efek penerimaan
--     (sale_receipt_shift_effects) BUKAN penjualan dan tidak dihitung. Shift tanpa penjualan ditutup bebas.
--  2. "SO parsial" = baris public.opname_laporan (laporan SO sebagian, PR #664; hanya perintah dengan daftar barang yang bisa jadi laporan) berstatus 'aktif' (batal_at null), gudang tipe RETAIL aktif milik
--     cabang shift (sama dengan gudang yang dipotong checkout dan dihitung layar /kasir/opname). SO yang BATAL tidak dihitung. SO gudang lain / cabang lain tidak dihitung.
--  3. "Hari itu" = hari bisnis WIB (Asia/Jakarta) = hari BUKA shift, atau hari TUTUP (saat tombol ditekan) bila shift ditutup lewat tengah malam. Laporan dihitung bila tanggal yang diketik DAN hari
--     disimpan sistem (dibuat_at, WIB) keduanya jatuh pada salah satu dari dua hari itu (tanggal ketikan tidak bisa dipalsukan ke hari lain karena hari simpan dari jam server).
--     Satu SO per cabang per hari memenuhi SEMUA shift cabang itu hari itu; pembuatnya tidak diperiksa (tanpa aturan per akun, tanpa jumlah barang minimum, tanpa fase peringatan).
--  4. OWNER, ADMIN, ADMIN_UMUM (profil aktif) TIDAK PERNAH diblokir: bila belum ada SO mereka tetap boleh menutup, tetapi WAJIB mengisi alasan (10-500 karakter) lewat so_parsial_wajib_catat_alasan
--     SEBELUM menutup; alasan tercatat permanen di so_parsial_wajib_pengecualian (siapa, kapan, shift, peran). Tanpa alasan segar (30 menit, aktor yang sama) -> SO_PARSIAL_ALASAN_WAJIB.
--  5. Hanya shift_type='petshop'. Shift klinik tidak disentuh. Tutup paksa supervisor (cashier_shift_supervisor_close, DEFINER, sudah wajib alasan 10 karakter + jejak sendiri) tidak disentuh.
--  6. Sakelar + tanggal berlaku: so_parsial_wajib_setelan.berlaku_mulai (NULL = MATI, bawaan). Hanya shift yang DIBUKA pada/setelah berlaku_mulai terkena aturan (shift yang sudah terbuka sebelumnya bebas).
--     Owner/Admin/Admin Umum menyalakan/mematikan lewat atur_so_parsial_wajib (alasan wajib); setiap perubahan tercatat di so_parsial_wajib_log (juga bila lewat SQL). Saat MATI trigger langsung kembali
--     (tanpa galat jalur baru) sehingga perilaku lama TIDAK berubah.
--  7. Penentu = DATABASE: trigger BEFORE UPDATE cashier_shifts (peran klien authenticated/anon; penulis DEFINER seperti tutup paksa tidak terkena) memanggil so_parsial_wajib_cek, fungsi yang SAMA yang dibaca
--     layar. Pesan galat berkode: SO_PARSIAL_WAJIB (kasir diblokir), SO_PARSIAL_ALASAN_WAJIB (admin tanpa alasan), SO_PARSIAL_CEK_GAGAL (pencarian itu sendiri galat, bukan peran admin: DITOLAK terang-terangan,
--     tidak diam-diam diizinkan), SO_PARSIAL_WAJIB_FIELD_BEKU (selagi aturan berlaku, kolom identitas shift petshop terbuka tidak boleh diubah supaya jam buka tidak dimundurkan untuk lolos dari tanggal berlaku).
--     Bila pencarian galat untuk Owner/Admin, mereka diperlakukan "SO belum ada" (cukup alasan): tidak pernah terkunci.
--  8. SO parsial tetap HANYA LAPORAN (tidak menyentuh stok/jurnal): migrasi ini hanya MEMBACA opname_laporan dan menguncinya FOR SHARE selama transaksi tutup (pembatalan SO yang bersamaan menunggu / ditolak).
--
-- ROLLBACK: ROLLBACK.sql (drop trigger, 7 fungsi, 4 tabel). Tidak ada data uang yang diubah migrasi ini.

set local lock_timeout = '10s';

do $pre$
begin
 if to_regclass('public.cashier_shifts') is null or to_regclass('public.sales') is null or to_regclass('public.opname_laporan') is null or to_regclass('public.opname_orders') is null
  or to_regclass('public.opname_order_items') is null or to_regclass('public.warehouses') is null or to_regclass('public.profiles') is null
  or to_regprocedure('admin_online_private.deny_admin_online()') is null or to_regprocedure('public.user_can_access_branch(uuid)') is null
  or to_regprocedure('public.cashier_shift_supervisor_close(uuid,text,numeric,jsonb)') is null or to_regprocedure('public.ringkasan_so_parsial_tutup_shift(uuid,date,integer)') is null then
  raise exception 'SO_WAJIB_SOURCE_CHANGED: kontrak shift/SO laporan tidak lengkap (migrasi #664 dan ringkasan tutup shift harus terpasang)';
 end if;
 if (select count(*) from information_schema.columns where table_schema='public' and (
      (table_name='cashier_shifts' and column_name in('id','branch_id','opened_by','opened_at','status','shift_type'))
   or (table_name='sales' and column_name in('shift_id','voided_at','payment_plan','payments_finalized_at'))
   or (table_name='opname_laporan' and column_name in('id','order_id','warehouse_id','tanggal','status','dibuat_at','batal_at'))
   or (table_name='warehouses' and column_name in('id','branch_id','type','is_active')))) <> 6+4+7+4 then
  raise exception 'SO_WAJIB_SOURCE_CHANGED: kolom yang dibaca aturan tidak lengkap';
 end if;
 if to_regclass('public.so_parsial_wajib_setelan') is not null or to_regclass('public.so_parsial_wajib_log') is not null or to_regclass('public.so_parsial_wajib_pengecualian') is not null
  or to_regprocedure('public.so_parsial_wajib_cek(uuid,boolean)') is not null
  or exists(select 1 from pg_trigger t where t.tgrelid='public.cashier_shifts'::regclass and t.tgname='cashier_shift_so_parsial_wajib') then
  raise exception 'SO_WAJIB_SOURCE_CHANGED: migrasi sudah terpasang';
 end if;
end $pre$;

-- ───────────────────────── tabel (RLS aktif, tanpa hak apa pun untuk peran klien; hanya fungsi DEFINER yang menyentuh) ─────────────────────────
create table public.so_parsial_wajib_setelan (
 id boolean primary key default true check (id),
 berlaku_mulai timestamptz,
 catatan text,
 diubah_at timestamptz not null default now(),
 diubah_oleh uuid
);
alter table public.so_parsial_wajib_setelan enable row level security;
revoke all on table public.so_parsial_wajib_setelan from public,anon,authenticated,service_role;
comment on table public.so_parsial_wajib_setelan is 'Sakelar SO parsial wajib saat tutup shift petshop: berlaku_mulai NULL (bawaan) = MATI; terisi = hanya shift yang dibuka pada/setelah waktu itu terkena aturan. Ubah lewat atur_so_parsial_wajib.';
insert into public.so_parsial_wajib_setelan(id,berlaku_mulai,catatan) values(true,null,'Dipasang dalam keadaan MATI');

create table public.so_parsial_wajib_log (
 id bigint generated always as identity primary key,
 at timestamptz not null default now(),
 actor uuid,
 actor_role text,
 db_user text not null default current_user,
 lama timestamptz,
 baru timestamptz,
 alasan text
);
alter table public.so_parsial_wajib_log enable row level security;
revoke all on table public.so_parsial_wajib_log from public,anon,authenticated,service_role;
comment on table public.so_parsial_wajib_log is 'Jejak setiap perubahan sakelar SO parsial wajib (append-only).';

create table public.so_parsial_wajib_pengecualian (
 id uuid primary key default gen_random_uuid(),
 shift_id uuid not null,
 branch_id uuid not null,
 actor_id uuid not null,
 actor_role text not null,
 alasan text not null check (length(btrim(alasan)) between 10 and 500),
 dibuat_at timestamptz not null default now()
);
create index so_parsial_wajib_pengecualian_shift_idx on public.so_parsial_wajib_pengecualian(shift_id,actor_id,dibuat_at desc);
alter table public.so_parsial_wajib_pengecualian enable row level security;
revoke all on table public.so_parsial_wajib_pengecualian from public,anon,authenticated,service_role;
comment on table public.so_parsial_wajib_pengecualian is 'Alasan tertulis Owner/Admin menutup shift petshop tanpa SO parsial hari itu (append-only; shift_id tanpa FK supaya jejak tidak ikut hilang).';

-- ───────────────────────── perlindungan: sakelar wajib alasan + tercatat; log/pengecualian kekal ─────────────────────────
create function public.so_parsial_wajib_setelan_audit() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_role text;
begin
 if tg_op in ('DELETE','TRUNCATE') then
  raise exception 'Sakelar SO parsial wajib tidak boleh dihapus atau dikosongkan; ubah kolom berlaku_mulai dengan alasan.' using errcode='42501';
 end if;
 if new.id is distinct from old.id then
  raise exception 'Identitas sakelar SO parsial wajib tidak boleh diubah.' using errcode='42501';
 end if;
 if new.berlaku_mulai is distinct from old.berlaku_mulai and (length(btrim(coalesce(new.catatan,'')))<3 or (new.catatan is not distinct from old.catatan and new.diubah_at is not distinct from old.diubah_at)) then
  raise exception 'Alasan mengubah sakelar SO parsial wajib wajib diisi (minimal 3 karakter) pada kolom catatan, alasan yang BARU (bukan alasan lama).' using errcode='23514';
 end if;
 select p.role::text into v_role from public.profiles p where p.id=auth.uid();
 new.diubah_at:=now();
 new.diubah_oleh:=auth.uid();
 insert into public.so_parsial_wajib_log(actor,actor_role,lama,baru,alasan) values(auth.uid(),v_role,old.berlaku_mulai,new.berlaku_mulai,new.catatan);
 return new;
end$$;
revoke all on function public.so_parsial_wajib_setelan_audit() from public,anon,authenticated,service_role;
create trigger so_parsial_wajib_setelan_audit before update or delete on public.so_parsial_wajib_setelan for each row execute function public.so_parsial_wajib_setelan_audit();
create trigger so_parsial_wajib_setelan_no_truncate before truncate on public.so_parsial_wajib_setelan for each statement execute function public.so_parsial_wajib_setelan_audit();

create function public.so_parsial_wajib_kekal() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 raise exception 'Log dan alasan pengecualian SO parsial wajib tidak boleh diubah atau dihapus.' using errcode='42501';
 return null;
end$$;
revoke all on function public.so_parsial_wajib_kekal() from public,anon,authenticated,service_role;
create trigger so_parsial_wajib_log_kekal before update or delete on public.so_parsial_wajib_log for each row execute function public.so_parsial_wajib_kekal();
create trigger so_parsial_wajib_log_no_truncate before truncate on public.so_parsial_wajib_log for each statement execute function public.so_parsial_wajib_kekal();
create trigger so_parsial_wajib_pengecualian_kekal before update or delete on public.so_parsial_wajib_pengecualian for each row execute function public.so_parsial_wajib_kekal();
create trigger so_parsial_wajib_pengecualian_no_truncate before truncate on public.so_parsial_wajib_pengecualian for each statement execute function public.so_parsial_wajib_kekal();

-- ───────────────────────── PENENTU: satu fungsi, dibaca trigger DAN layar ─────────────────────────
-- p_kunci=true (hanya trigger tutup): laporan yang dihitung dikunci FOR SHARE sampai transaksi selesai, jadi pembatalan SO yang bersamaan menunggu dan tidak bisa menyelinap di antara cek dan tutup.
-- Urutan sengaja: (1) sakelar mati -> kembali tanpa memeriksa apa pun; (2) shift tidak berlaku (bukan petshop/bukan terbuka/dibuka sebelum berlaku_mulai) -> kembali; (3) baru pagar akses; (4) pencarian.
create function public.so_parsial_wajib_cek(p_shift_id uuid,p_kunci boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 v_uid uuid:=auth.uid();v_role text;v_admin boolean;v_shift public.cashier_shifts%rowtype;v_mulai timestamptz;
 v_dari date;v_sampai date;v_gudang uuid[];v_jual integer:=0;v_ada boolean:=false;v_wajib boolean;v_alasan boolean:=false;v_gagal boolean:=false;v_kep text;
begin
 select s.berlaku_mulai into v_mulai from public.so_parsial_wajib_setelan s where s.id;
 if v_mulai is null then return jsonb_build_object('keputusan','TIDAK_BERLAKU','berlaku',false,'aktif',false); end if;
 select * into v_shift from public.cashier_shifts cs where cs.id=p_shift_id;
 if not found or v_shift.shift_type is distinct from 'petshop' or v_shift.status is distinct from 'open' or v_shift.opened_at<v_mulai then
  return jsonb_build_object('keputusan','TIDAK_BERLAKU','berlaku',false,'aktif',true,'berlaku_mulai',v_mulai);
 end if;
 perform admin_online_private.deny_admin_online();
 if v_uid is null or coalesce(auth.role(),'')<>'authenticated' then
  raise exception 'SO_PARSIAL_CEK_GAGAL: sesi tidak valid' using errcode='42501';
 end if;
 select p.role::text into v_role from public.profiles p where p.id=v_uid and p.is_active;
 if v_role is null or not public.user_can_access_branch(v_shift.branch_id) then
  raise exception 'SO_PARSIAL_CEK_GAGAL: shift tidak ditemukan di cabang Anda' using errcode='42501';
 end if;
 v_admin:=v_role in('OWNER','ADMIN','ADMIN_UMUM');
 v_dari:=(v_shift.opened_at at time zone 'Asia/Jakarta')::date;
 v_sampai:=(now() at time zone 'Asia/Jakarta')::date;
 begin
  select count(*) into v_jual from public.sales s where s.shift_id=v_shift.id and s.voided_at is null and (s.payment_plan is null or s.payments_finalized_at is not null);
  select coalesce(array_agg(w.id),'{}'::uuid[]) into v_gudang from public.warehouses w where w.branch_id=v_shift.branch_id and w.type='RETAIL' and w.is_active;
  if v_jual>0 and cardinality(v_gudang)>0 then
   if p_kunci then
    perform 1 from public.opname_laporan l where l.warehouse_id=any(v_gudang) and l.status='aktif' and l.batal_at is null
     and l.tanggal in(v_dari,v_sampai) and (l.dibuat_at at time zone 'Asia/Jakarta')::date in(v_dari,v_sampai)
     and exists(select 1 from public.opname_order_items i where i.order_id=l.order_id)
     order by l.id for share of l;
    v_ada:=found;
   else
    v_ada:=exists(select 1 from public.opname_laporan l where l.warehouse_id=any(v_gudang) and l.status='aktif' and l.batal_at is null
     and l.tanggal in(v_dari,v_sampai) and (l.dibuat_at at time zone 'Asia/Jakarta')::date in(v_dari,v_sampai)
     and exists(select 1 from public.opname_order_items i where i.order_id=l.order_id));
   end if;
  end if;
 exception when others then
  -- Pencarian itu sendiri galat: kasir DITOLAK terang-terangan (tidak diam-diam diizinkan); Owner/Admin dianggap "SO belum ada" (cukup alasan) supaya tidak pernah terkunci.
  if not v_admin then
   raise exception 'SO_PARSIAL_CEK_GAGAL: pemeriksaan SO parsial hari ini gagal, coba lagi (%)',sqlerrm using errcode='P0001';
  end if;
  v_gagal:=true;v_jual:=1;v_ada:=false;
 end;
 v_wajib:=v_jual>0 and (v_gagal or cardinality(v_gudang)>0) and not v_ada;
 if v_admin and v_wajib then
  v_alasan:=exists(select 1 from public.so_parsial_wajib_pengecualian x where x.shift_id=v_shift.id and x.actor_id=v_uid and x.dibuat_at>now()-interval '30 minutes');
 end if;
 v_kep:=case when not v_wajib then 'BOLEH' when v_admin and v_alasan then 'BOLEH_ALASAN' when v_admin then 'ALASAN_WAJIB' else 'BLOKIR' end;
 return jsonb_build_object('keputusan',v_kep,'berlaku',true,'aktif',true,'berlaku_mulai',v_mulai,'wajib',v_wajib,'punya_penjualan',v_jual>0,'jumlah_penjualan',v_jual,'ada_so',v_ada,
  'tanpa_gudang_retail',cardinality(v_gudang)=0,'pencarian_gagal',v_gagal,'peran_admin',v_admin,'alasan_tercatat',v_alasan,'tanggal_dari',v_dari,'tanggal_sampai',v_sampai);
end$$;
revoke all on function public.so_parsial_wajib_cek(uuid,boolean) from public,anon,service_role;
grant execute on function public.so_parsial_wajib_cek(uuid,boolean) to authenticated;
comment on function public.so_parsial_wajib_cek(uuid,boolean) is 'Penentu SO parsial wajib untuk satu shift petshop: dipakai trigger tutup shift (p_kunci=true) dan layar tutup (false). Hanya membaca (kecuali kunci FOR SHARE laporan).';

-- Owner/Admin: tulis alasan SEBELUM menutup shift yang belum punya SO parsial hari itu.
create function public.so_parsial_wajib_catat_alasan(p_shift_id uuid,p_alasan text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=auth.uid();v_role text;v_alasan text:=btrim(coalesce(p_alasan,''));v_cek jsonb;v_shift public.cashier_shifts%rowtype;v_id uuid;
begin
 perform admin_online_private.deny_admin_online();
 if v_uid is null or coalesce(auth.role(),'')<>'authenticated' then raise exception 'SO_PARSIAL_ALASAN_DITOLAK: sesi tidak valid' using errcode='42501'; end if;
 select p.role::text into v_role from public.profiles p where p.id=v_uid and p.is_active;
 if v_role is null or v_role not in('OWNER','ADMIN','ADMIN_UMUM') then
  raise exception 'SO_PARSIAL_ALASAN_DITOLAK: hanya Owner/Admin yang boleh menutup shift tanpa SO parsial' using errcode='42501';
 end if;
 if length(v_alasan)<10 or length(v_alasan)>500 then
  raise exception 'SO_PARSIAL_ALASAN_DITOLAK: alasan wajib diisi (10-500 karakter)' using errcode='22023';
 end if;
 v_cek:=public.so_parsial_wajib_cek(p_shift_id,false);
 if v_cek->>'keputusan' not in('ALASAN_WAJIB','BOLEH_ALASAN') then
  return jsonb_build_object('perlu',false,'keputusan',v_cek->>'keputusan');
 end if;
 select * into v_shift from public.cashier_shifts where id=p_shift_id;
 insert into public.so_parsial_wajib_pengecualian(shift_id,branch_id,actor_id,actor_role,alasan) values(v_shift.id,v_shift.branch_id,v_uid,v_role,v_alasan) returning id into v_id;
 return jsonb_build_object('perlu',true,'id',v_id,'keputusan','BOLEH_ALASAN');
end$$;
revoke all on function public.so_parsial_wajib_catat_alasan(uuid,text) from public,anon,service_role;
grant execute on function public.so_parsial_wajib_catat_alasan(uuid,text) to authenticated;

-- Owner/Admin/Admin Umum: nyalakan (tanggal berlaku) atau matikan (NULL), alasan wajib, tercatat.
create function public.atur_so_parsial_wajib(p_berlaku_mulai timestamptz,p_alasan text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=auth.uid();v_role text;v_alasan text:=btrim(coalesce(p_alasan,''));
begin
 perform admin_online_private.deny_admin_online();
 if v_uid is null or coalesce(auth.role(),'')<>'authenticated' then raise exception 'SO_PARSIAL_ATUR_DITOLAK: sesi tidak valid' using errcode='42501'; end if;
 select p.role::text into v_role from public.profiles p where p.id=v_uid and p.is_active;
 if v_role is null or v_role not in('OWNER','ADMIN','ADMIN_UMUM') then
  raise exception 'SO_PARSIAL_ATUR_DITOLAK: hanya Owner/Admin yang boleh mengubah aturan SO parsial wajib' using errcode='42501';
 end if;
 if length(v_alasan)<3 or length(v_alasan)>500 then raise exception 'SO_PARSIAL_ATUR_DITOLAK: alasan wajib diisi (3-500 karakter)' using errcode='22023'; end if;
 if p_berlaku_mulai is not null and (p_berlaku_mulai<now()-interval '1 day' or p_berlaku_mulai>now()+interval '60 days' or not isfinite(p_berlaku_mulai)) then
  raise exception 'SO_PARSIAL_ATUR_DITOLAK: tanggal berlaku harus antara kemarin dan 60 hari ke depan' using errcode='22023';
 end if;
 update public.so_parsial_wajib_setelan set berlaku_mulai=p_berlaku_mulai,catatan=v_alasan,diubah_at=clock_timestamp() where id;
 return jsonb_build_object('aktif',p_berlaku_mulai is not null,'berlaku_mulai',p_berlaku_mulai);
end$$;
revoke all on function public.atur_so_parsial_wajib(timestamptz,text) from public,anon,service_role;
grant execute on function public.atur_so_parsial_wajib(timestamptz,text) to authenticated;

-- Status untuk panel pengaturan (Owner/Admin saja).
create function public.so_parsial_wajib_status() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_uid uuid:=auth.uid();v_role text;s public.so_parsial_wajib_setelan%rowtype;v_nama text;
begin
 perform admin_online_private.deny_admin_online();
 if v_uid is null or coalesce(auth.role(),'')<>'authenticated' then raise exception 'Akses ditolak' using errcode='42501'; end if;
 select p.role::text into v_role from public.profiles p where p.id=v_uid and p.is_active;
 if v_role is null or v_role not in('OWNER','ADMIN','ADMIN_UMUM') then raise exception 'Akses ditolak' using errcode='42501'; end if;
 select * into s from public.so_parsial_wajib_setelan where id;
 select p.full_name into v_nama from public.profiles p where p.id=s.diubah_oleh;
 return jsonb_build_object('aktif',s.berlaku_mulai is not null,'berlaku_mulai',s.berlaku_mulai,'catatan',s.catatan,'diubah_at',s.diubah_at,'diubah_oleh_nama',v_nama);
end$$;
revoke all on function public.so_parsial_wajib_status() from public,anon,service_role;
grant execute on function public.so_parsial_wajib_status() to authenticated;

-- ───────────────────────── PAGAR di tabel shift ─────────────────────────
-- SECURITY INVOKER (seperti penjaga shift lain): hanya peran klien authenticated/anon yang diperiksa; penulis DEFINER (tutup paksa supervisor, pemilik basis data) lewat.
create function public.so_parsial_wajib_guard() returns trigger
language plpgsql set search_path='' as $$
declare v jsonb;
begin
 if current_user not in('authenticated','anon') then return new; end if;
 if old.shift_type is distinct from 'petshop' or old.status is distinct from 'open' then return new; end if;
 if new.status is not distinct from 'open' then
  if new.opened_at is not distinct from old.opened_at and new.branch_id is not distinct from old.branch_id and new.opened_by is not distinct from old.opened_by
     and new.shift_type is not distinct from old.shift_type then
   return new;
  end if;
  if public.so_parsial_wajib_cek(old.id,false)->>'berlaku'='true' then
   raise exception 'SO_PARSIAL_WAJIB_FIELD_BEKU: jam buka, cabang, pemilik dan jenis shift petshop tidak bisa diubah selagi aturan SO parsial wajib berlaku' using errcode='42501';
  end if;
  return new;
 end if;
 -- Setiap peralihan KELUAR dari 'open' (bukan hanya 'closed') dianggap menutup shift: status aneh tidak boleh menjadi jalan keluar dari aturan.
 v:=public.so_parsial_wajib_cek(old.id,true);
 if v->>'keputusan'='BLOKIR' then
  raise exception 'SO_PARSIAL_WAJIB: Buat SO parsial hari ini dulu' using errcode='42501';
 end if;
 if v->>'keputusan'='ALASAN_WAJIB' then
  raise exception 'SO_PARSIAL_ALASAN_WAJIB: Belum ada SO parsial hari ini. Owner/Admin boleh tetap menutup dengan alasan tertulis' using errcode='42501';
 end if;
 return new;
end$$;
revoke all on function public.so_parsial_wajib_guard() from public,anon,authenticated,service_role;
create trigger cashier_shift_so_parsial_wajib before update on public.cashier_shifts for each row execute function public.so_parsial_wajib_guard();

-- Pagar Admin Online (#549) HANYA untuk tiga tabel baru (sama persis dengan fence_all; sengaja TIDAK memanggil guard_all()/fence_all() yang menyisir objek milik fitur lain). RPC baru sudah memuat deny_admin_online().
do $fence$
declare t text;
begin
 foreach t in array array['so_parsial_wajib_setelan','so_parsial_wajib_log','so_parsial_wajib_pengecualian'] loop
  if not exists(select 1 from pg_trigger g where g.tgrelid=('public.'||t)::regclass and g.tgname='zz_admin_online_write_fence') then
   execute format('create trigger zz_admin_online_write_fence before insert or update or delete or truncate on public.%I for each statement execute function admin_online_private.write_fence()',t);
  end if;
  if not exists(select 1 from pg_policy pol where pol.polrelid=('public.'||t)::regclass and pol.polname='admin_online_fence_r') then
   execute format('create policy admin_online_fence_r on public.%I as restrictive for select to authenticated using (not (select admin_online_private.is_admin_online()))',t);
  end if;
 end loop;
end $fence$;

-- ───────────────────────── pemeriksaan pasang: gagal = seluruh migrasi batal ─────────────────────────
do $check$
declare p record;f text;
begin
 if not exists(select 1 from pg_trigger t where t.tgrelid='public.cashier_shifts'::regclass and t.tgname='cashier_shift_so_parsial_wajib' and t.tgenabled='O' and (t.tgtype & 31)=19) then
  raise exception 'SO_WAJIB_CHECK: trigger tutup shift tidak terpasang sebagai BEFORE UPDATE per baris';
 end if;
 select pr.prosecdef,pr.prosrc into p from pg_proc pr where pr.oid='public.so_parsial_wajib_guard()'::regprocedure;
 if p.prosecdef or position('current_user not in(''authenticated'',''anon'')' in p.prosrc)=0 or position('so_parsial_wajib_cek(old.id,true)' in p.prosrc)=0 then
  raise exception 'SO_WAJIB_CHECK: trigger harus SECURITY INVOKER, hanya memeriksa peran klien, dan memanggil penentu dengan kunci';
 end if;
 foreach f in array array['public.so_parsial_wajib_cek(uuid,boolean)','public.so_parsial_wajib_catat_alasan(uuid,text)','public.atur_so_parsial_wajib(timestamptz,text)','public.so_parsial_wajib_status()'] loop
  select pr.oid,pr.prosecdef,pr.prosrc,pr.proconfig into p from pg_proc pr where pr.oid=f::regprocedure;
  if not p.prosecdef or coalesce(array_to_string(p.proconfig,','),'') not like '%search_path=""%' then raise exception 'SO_WAJIB_CHECK: % harus SECURITY DEFINER dengan search_path kosong',f; end if;
  if position('admin_online_private.deny_admin_online' in p.prosrc)=0 then raise exception 'SO_WAJIB_CHECK: deny_admin_online hilang dari %',f; end if;
  if has_function_privilege('anon',p.oid,'EXECUTE') or has_function_privilege('service_role',p.oid,'EXECUTE') or not has_function_privilege('authenticated',p.oid,'EXECUTE') then
   raise exception 'SO_WAJIB_CHECK: hak EXECUTE % harus hanya authenticated',f;
  end if;
 end loop;
 foreach f in array array['public.so_parsial_wajib_guard()','public.so_parsial_wajib_setelan_audit()','public.so_parsial_wajib_kekal()'] loop
  if has_function_privilege('authenticated',f::regprocedure,'EXECUTE') or has_function_privilege('anon',f::regprocedure,'EXECUTE') or has_function_privilege('service_role',f::regprocedure,'EXECUTE') then
   raise exception 'SO_WAJIB_CHECK: fungsi internal % tidak boleh dapat dipanggil klien',f;
  end if;
 end loop;
 foreach f in array array['public.so_parsial_wajib_setelan','public.so_parsial_wajib_log','public.so_parsial_wajib_pengecualian'] loop
  if not (select c.relrowsecurity from pg_class c where c.oid=f::regclass) or has_table_privilege('authenticated',f::regclass,'select') or has_table_privilege('anon',f::regclass,'select')
     or has_table_privilege('authenticated',f::regclass,'insert') or has_table_privilege('authenticated',f::regclass,'update') or has_table_privilege('service_role',f::regclass,'select') then
   raise exception 'SO_WAJIB_CHECK: tabel % harus RLS aktif tanpa hak klien',f;
  end if;
 end loop;
 foreach f in array array['so_parsial_wajib_setelan','so_parsial_wajib_log','so_parsial_wajib_pengecualian'] loop
  if not exists(select 1 from pg_trigger g where g.tgrelid=('public.'||f)::regclass and g.tgname='zz_admin_online_write_fence') or not exists(select 1 from pg_policy pol where pol.polrelid=('public.'||f)::regclass and pol.polname='admin_online_fence_r') then
   raise exception 'SO_WAJIB_CHECK: pagar Admin Online tabel % tidak terpasang',f; end if;
 end loop;
 if exists(select 1 from public.so_parsial_wajib_setelan where berlaku_mulai is not null) or (select count(*) from public.so_parsial_wajib_setelan)<>1 then
  raise exception 'SO_WAJIB_CHECK: sakelar harus tepat satu baris dan MATI saat dipasang';
 end if;
 select pr.prosrc into p from pg_proc pr where pr.oid='public.so_parsial_wajib_cek(uuid,boolean)'::regprocedure;
 if position('''Asia/Jakarta''' in p.prosrc)=0 or position('for share of l' in p.prosrc)=0 or position('l.status=''aktif''' in p.prosrc)=0 or position('w.type=''RETAIL''' in p.prosrc)=0 then
  raise exception 'SO_WAJIB_CHECK: penentu kehilangan aturan hari WIB / kunci / status aktif / gudang RETAIL';
 end if;
end $check$;
notify pgrst, 'reload schema';
