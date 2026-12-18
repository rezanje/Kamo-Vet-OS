-- Bahan Operasional Medis (sarung tangan, kasa, alkohol, kapas, ...) — DRAFT PR-A, 17 Des 2026; diubah 18 Des 2026.
-- Permintaan Andri: pemakaian bahan klinik yang dipakai untuk banyak pasien (bukan per tindakan) dicatat sebagai
-- pengeluaran stok gudang klinik + beban operasional.
-- KEPUTUSAN ANDRI 18 Des: hanya barang di DAFTAR PUTIH (tabel bahan_ops_medis_item, diatur Owner) yang boleh diinput di sini;
-- barang lain (mis. spuit/syringe) DITOLAK oleh fungsi catat (bukan hanya disembunyikan di layar).
-- Tiap barang di daftar punya satu dari dua status: dual_bmhp=false ("hanya Bahan Operasional") atau dual_bmhp=true
-- ("juga boleh di BMHP": underpad, pot salep, botol plastik 30 ml, chlorhexidine; tiap pemakaian = dokumen sendiri, tanpa hitung ganda).
-- Barang tidak di daftar = status "Tidak". Menambah barang susulan = ubah status barang itu (RPC bahan_ops_medis_item_set, Owner, tanpa kode/migrasi).
-- SEKSI TERPISAH (mengubah alur klinik yang ada, perlu izin Reza): trigger k03_bahan_ops_medis_bukan_bmhp pada prescription_items
-- menolak barang daftar putih BUKAN dual sebagai komponen BMHP BARU, HANYA bila setelan.aktif=true. Saat fitur mati BMHP persis seperti
-- sekarang. Komponen yang sudah tersimpan (riwayat) tidak diperiksa ulang dan tidak diubah.
-- Kategori barang SENGAJA tidak dipakai (kategori mengatur diskon golongan, komisi, target, SO, laporan, filter POS/promo); lihat docs.
--
-- Objek BARU, ditambah SATU trigger di prescription_items (seksi BMHP). Tidak ada fungsi/tabel/trigger live yang diubah. Fitur MATI saat
-- dipasang (setelan.aktif=false), tanpa akun beban (setelan.beban_code=null) dan DAFTAR KOSONG sampai Owner mengaturnya (migrasi tidak
-- mengisi barang apa pun; usulan 51 barang ada di docs/seed/ dan TIDAK dijalankan otomatis).
--
-- Jurnal per dokumen:  Dr <akun beban setelan>  /  Cr 170001 Persediaan   (biaya = FIFO nyata dari lapisan stok)
-- Batal (Owner saja):  stok kembali ke biaya aslinya + jurnal pembalik (Dr 170001 / Cr akun beban).
--
-- ROLLBACK (belum ada data): drop trigger k03_bahan_ops_medis_bukan_bmhp on public.prescription_items; drop function public.bahan_ops_medis_*; drop table public.bahan_ops_medis_* ;
--   (lihat docs/rollback/2026-12-17-bahan-operasional-medis.sql)

do $pre$
begin
  if to_regclass('public.items') is null or to_regclass('public.item_categories') is null or to_regclass('public.item_units') is null
     or to_regclass('public.stock') is null or to_regclass('public.stock_layers') is null or to_regclass('public.warehouses') is null
     or to_regclass('public.profiles') is null or to_regclass('public.journal_entries') is null or to_regclass('public.coa_accounts') is null
     or to_regclass('public.role_modules') is null or to_regclass('public.prescription_items') is null
     or to_regprocedure('public.stock_out_fifo(uuid,uuid,numeric,text,text,date)') is null
     or to_regprocedure('public.stock_in_fifo(uuid,uuid,numeric,numeric,text,text,date,date)') is null
     or to_regprocedure('public.opname_posting_journal(date,uuid,text,text,text,jsonb)') is null
     or to_regprocedure('public.inventory_assert_open_date(date)') is null
     or to_regprocedure('public.user_can_access_branch(uuid)') is null
     or to_regprocedure('public.inventory_is_average()') is null
     or to_regprocedure('admin_online_private.deny_admin_online()') is null
     or to_regprocedure('admin_online_private.guard_all()') is null or to_regprocedure('admin_online_private.fence_all()') is null then
    raise exception 'BOM_PRECONDITION: objek dasar belum lengkap; bahan operasional medis tidak dipasang';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema='public' and table_name='prescription_items' and column_name='bmhp_components')
     or not exists (select 1 from pg_trigger g where g.tgrelid='public.prescription_items'::regclass and g.tgname='k02_prescription_bmhp' and not g.tgisinternal) then
    raise exception 'BOM_PRECONDITION: kolom/pemicu BMHP prescription_items tidak seperti yang diharapkan';
  end if;
  if to_regclass('public.bahan_ops_medis_doc') is not null or to_regproc('public.bahan_ops_medis_catat') is not null then
    raise exception 'BOM_PRECONDITION: objek bahan_ops_medis sudah ada';
  end if;
  if not exists (select 1 from public.coa_accounts where code='170001' and is_active and not is_header) then
    raise exception 'BOM_PRECONDITION: akun persediaan 170001 tidak tersedia';
  end if;
end $pre$;

-- ---------------------------------------------------------------- tabel
create table public.bahan_ops_medis_setelan(
 id boolean primary key default true check (id),
 aktif boolean not null default false,
 beban_code text,
 peran text[] not null default array['ADMIN','ADMIN_UMUM','STAFF'],
 mundur_hari integer not null default 1 check (mundur_hari between 0 and 31),
 updated_by uuid references public.profiles(id),
 updated_at timestamptz not null default now(),
 check (peran <@ array['ADMIN','ADMIN_UMUM','STAFF','DOCTOR','FINANCE'])
);
insert into public.bahan_ops_medis_setelan(id) values (true);
comment on table public.bahan_ops_medis_setelan is 'Satu baris. aktif=false = fitur mati (saklar rilis). beban_code=null = tanpa akun biaya, pencatatan ditolak.';

create table public.bahan_ops_medis_item(
 item_id uuid primary key references public.items(id),
 dual_bmhp boolean not null default false,
 dibuat_oleh uuid references public.profiles(id),
 created_at timestamptz not null default now()
);
comment on table public.bahan_ops_medis_item is 'DAFTAR PUTIH barang yang boleh dicatat sebagai Bahan Operasional Medis (keputusan Andri 18 Des). Hanya Owner (RPC bahan_ops_medis_item_set). dual_bmhp = barang ini juga tetap dipilih di BMHP (penanda saja, BMHP tidak diubah).';

create table public.bahan_ops_medis_doc(
 id uuid primary key default gen_random_uuid(),
 no_dok text not null unique check (no_dok ~ '^PBO-[0-9]{4}-[0-9]{4,}$'),
 branch_id uuid not null references public.branches(id),
 warehouse_id uuid not null references public.warehouses(id),
 tanggal date not null,
 catatan text check (catatan is null or length(catatan)<=300),
 total_nilai numeric(18,2) not null check (total_nilai>0),
 beban_code text not null,
 journal_id uuid references public.journal_entries(id),
 dibuat_oleh uuid not null references public.profiles(id),
 dibuat_nama text not null,
 created_at timestamptz not null default now(),
 status text not null default 'aktif' check (status in ('aktif','batal')),
 batal_oleh uuid references public.profiles(id),
 batal_nama text,
 batal_at timestamptz,
 batal_alasan text,
 batal_journal_id uuid references public.journal_entries(id),
 check ((status='aktif' and batal_oleh is null and batal_at is null and batal_alasan is null and batal_journal_id is null)
     or (status='batal' and batal_oleh is not null and batal_at is not null and length(btrim(batal_alasan))>=5 and batal_journal_id is not null))
);
create index bahan_ops_medis_doc_cabang on public.bahan_ops_medis_doc(branch_id,tanggal desc);
create index bahan_ops_medis_doc_pencatat on public.bahan_ops_medis_doc(dibuat_oleh,created_at desc);

create table public.bahan_ops_medis_line(
 id uuid primary key default gen_random_uuid(),
 doc_id uuid not null references public.bahan_ops_medis_doc(id),
 branch_id uuid not null references public.branches(id),
 warehouse_id uuid not null references public.warehouses(id),
 item_id uuid not null references public.items(id),
 nama text not null,
 satuan text not null,
 qty numeric(18,4) not null check (qty>0),
 faktor numeric(18,6) not null check (faktor>0),
 qty_dasar numeric(18,4) not null check (qty_dasar>0),
 nilai numeric(18,2) not null check (nilai>0),
 takes jsonb not null,
 unique(doc_id,item_id)
);
create index bahan_ops_medis_line_item on public.bahan_ops_medis_line(item_id);

create table public.bahan_ops_medis_request(
 actor_id uuid not null references public.profiles(id),
 request_key text not null check (length(request_key) between 8 and 160),
 payload jsonb not null,
 doc_id uuid not null references public.bahan_ops_medis_doc(id),
 receipt jsonb not null,
 created_at timestamptz not null default now(),
 primary key(actor_id,request_key)
);

create table public.bahan_ops_medis_log(
 id bigint generated always as identity primary key,
 jenis text not null check (jenis in ('setelan','item_tambah','item_hapus','item_ubah','batal')),
 detail jsonb not null,
 actor_id uuid not null references public.profiles(id),
 created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- hak akses
create function public.bahan_ops_medis_boleh_baca() returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.profiles p where p.id=auth.uid() and p.is_active and p.role::text<>'ADMIN_ONLINE'
   and (p.role::text in ('OWNER','FINANCE') or p.role::text = any(coalesce((select s.peran from public.bahan_ops_medis_setelan s where s.id),array[]::text[]))))
$$;
revoke all on function public.bahan_ops_medis_boleh_baca() from public,anon,authenticated,service_role;
grant execute on function public.bahan_ops_medis_boleh_baca() to authenticated;

alter table public.bahan_ops_medis_setelan enable row level security;
alter table public.bahan_ops_medis_item enable row level security;
alter table public.bahan_ops_medis_doc enable row level security;
alter table public.bahan_ops_medis_line enable row level security;
alter table public.bahan_ops_medis_request enable row level security;
alter table public.bahan_ops_medis_log enable row level security;
revoke all on public.bahan_ops_medis_setelan, public.bahan_ops_medis_item, public.bahan_ops_medis_doc, public.bahan_ops_medis_line,
 public.bahan_ops_medis_request, public.bahan_ops_medis_log from public,anon,authenticated,service_role;
grant select on public.bahan_ops_medis_setelan, public.bahan_ops_medis_item, public.bahan_ops_medis_doc, public.bahan_ops_medis_line, public.bahan_ops_medis_log to authenticated;
-- Daftar putih dibaca pencatat (peran di setelan + Owner/Finance): hanya layar Bahan Operasional Medis yang membutuhkannya;
-- pemilih BMHP/obat dokter TIDAK memakai daftar ini (BMHP tidak diubah).
create policy bahan_ops_medis_item_baca on public.bahan_ops_medis_item for select to authenticated using ((select public.bahan_ops_medis_boleh_baca()));
create policy bahan_ops_medis_setelan_baca on public.bahan_ops_medis_setelan for select to authenticated using ((select public.bahan_ops_medis_boleh_baca()));
create policy bahan_ops_medis_doc_baca on public.bahan_ops_medis_doc for select to authenticated
 using ((select public.bahan_ops_medis_boleh_baca()) and public.user_can_access_branch(branch_id));
create policy bahan_ops_medis_line_baca on public.bahan_ops_medis_line for select to authenticated
 using ((select public.bahan_ops_medis_boleh_baca()) and public.user_can_access_branch(branch_id));
create policy bahan_ops_medis_log_baca on public.bahan_ops_medis_log for select to authenticated
 using (exists(select 1 from public.profiles p where p.id=auth.uid() and p.is_active and p.role::text='OWNER'));

-- ---------------------------------------------------------------- jejak tak bisa diubah
create function public.bahan_ops_medis_tak_boleh_ubah() returns trigger
language plpgsql set search_path='' as $$
begin
 raise exception 'BOM_JEJAK: riwayat bahan operasional medis tidak dapat diubah atau dihapus' using errcode='42501';
end $$;
revoke all on function public.bahan_ops_medis_tak_boleh_ubah() from public,anon,authenticated,service_role;
create trigger bahan_ops_medis_line_beku before update or delete on public.bahan_ops_medis_line for each row execute function public.bahan_ops_medis_tak_boleh_ubah();
create trigger bahan_ops_medis_request_beku before update or delete on public.bahan_ops_medis_request for each row execute function public.bahan_ops_medis_tak_boleh_ubah();
create trigger bahan_ops_medis_log_beku before update or delete on public.bahan_ops_medis_log for each row execute function public.bahan_ops_medis_tak_boleh_ubah();

-- Dokumen: tidak pernah dihapus; satu-satunya perubahan sah = status aktif->batal oleh RPC batal (izin per transaksi + per dokumen).
create function public.bahan_ops_medis_doc_jaga() returns trigger
language plpgsql set search_path='' as $$
begin
 if tg_op='DELETE' then raise exception 'BOM_JEJAK: dokumen bahan operasional medis tidak dapat dihapus' using errcode='42501'; end if;
 if old.status<>'aktif' or new.status<>'batal'
    or current_setting('vetos.bom_batal',true) is distinct from old.id::text
    or (to_jsonb(new)-'status'-'batal_oleh'-'batal_nama'-'batal_at'-'batal_alasan'-'batal_journal_id')
       is distinct from (to_jsonb(old)-'status'-'batal_oleh'-'batal_nama'-'batal_at'-'batal_alasan'-'batal_journal_id') then
  raise exception 'BOM_JEJAK: dokumen hanya dapat dibatalkan lewat fungsi pembatalan' using errcode='42501';
 end if;
 return new;
end $$;
revoke all on function public.bahan_ops_medis_doc_jaga() from public,anon,authenticated,service_role;
create trigger bahan_ops_medis_doc_beku before update or delete on public.bahan_ops_medis_doc for each row execute function public.bahan_ops_medis_doc_jaga();

-- ---------------------------------------------------------------- penjaga internal
-- Pelaku aktif + hak peran + hak cabang. Pemilik selalu lolos; peran lain harus ada di setelan.peran dan, bila peran itu
-- punya daftar modul, memuat 'klinik'. Admin Online ditolak. Mengembalikan baris profil.
create function public.bahan_ops_medis_pelaku(p_branch uuid, p_hanya_owner boolean default false) returns public.profiles
language plpgsql security definer set search_path='' as $$
declare v_p public.profiles%rowtype; v_s public.bahan_ops_medis_setelan%rowtype;
begin
 perform admin_online_private.deny_admin_online();
 if auth.uid() is null then raise exception 'BOM_AKSES: sesi login diperlukan' using errcode='42501'; end if;
 select * into v_p from public.profiles where id=auth.uid() and is_active;
 if not found or v_p.role::text='ADMIN_ONLINE' then raise exception 'BOM_AKSES: akun tidak boleh mencatat bahan operasional medis' using errcode='42501'; end if;
 if p_hanya_owner and v_p.role::text<>'OWNER' then raise exception 'BOM_OWNER: hanya Owner yang boleh melakukan ini' using errcode='42501'; end if;
 select * into v_s from public.bahan_ops_medis_setelan where id;
 if v_p.role::text<>'OWNER' then
  if not (v_p.role::text = any(v_s.peran)) then raise exception 'BOM_AKSES: peran akun ini belum diizinkan mencatat bahan operasional medis' using errcode='42501'; end if;
  if exists(select 1 from public.role_modules m where m.role=v_p.role and m.module_id<>'__role_v2__')
     and not exists(select 1 from public.role_modules m where m.role=v_p.role and m.module_id='klinik') then
   raise exception 'BOM_AKSES: peran akun ini tidak punya modul Klinik' using errcode='42501';
  end if;
 end if;
 if p_branch is not null and not public.user_can_access_branch(p_branch) then
  raise exception 'BOM_CABANG: Anda tidak punya akses ke cabang ini' using errcode='42501';
 end if;
 return v_p;
end $$;
revoke all on function public.bahan_ops_medis_pelaku(uuid,boolean) from public,anon,authenticated,service_role;

create function public.bahan_ops_medis_akun_ok(p_code text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.coa_accounts a where a.code=p_code and a.type='BEBAN' and a.is_active and not a.is_header
   and a.code not in ('600001','170001'))
$$;
revoke all on function public.bahan_ops_medis_akun_ok(text) from public,anon,authenticated,service_role;

-- ---------------------------------------------------------------- setelan & kategori (Owner)
create function public.bahan_ops_medis_setel(p_aktif boolean, p_beban_code text, p_peran text[], p_mundur_hari integer) returns jsonb
language plpgsql security definer set search_path='' set lock_timeout='8s' as $$
declare v_p public.profiles; v_old public.bahan_ops_medis_setelan%rowtype; v_new public.bahan_ops_medis_setelan%rowtype;
 v_code text:=nullif(btrim(coalesce(p_beban_code,'')),'');
begin
 v_p:=public.bahan_ops_medis_pelaku(null,true);
 if p_aktif is null or p_peran is null or p_mundur_hari is null or p_mundur_hari not between 0 and 31
    or not (p_peran <@ array['ADMIN','ADMIN_UMUM','STAFF','DOCTOR','FINANCE']) then
  raise exception 'BOM_DATA: setelan tidak valid' using errcode='22023'; end if;
 if v_code is not null and not public.bahan_ops_medis_akun_ok(v_code) then
  raise exception 'BOM_AKUN: akun % harus akun BEBAN rincian yang aktif (bukan HPP/persediaan)',v_code using errcode='22023'; end if;
 if p_aktif and v_code is null then raise exception 'BOM_AKUN: isi akun beban sebelum fitur diaktifkan' using errcode='22023'; end if;
 select * into v_old from public.bahan_ops_medis_setelan where id for update;
 update public.bahan_ops_medis_setelan set aktif=p_aktif,beban_code=v_code,peran=p_peran,mundur_hari=p_mundur_hari,updated_by=v_p.id,updated_at=now()
  where id returning * into v_new;
 insert into public.bahan_ops_medis_log(jenis,detail,actor_id) values('setelan',jsonb_build_object('sebelum',to_jsonb(v_old),'sesudah',to_jsonb(v_new)),v_p.id);
 return to_jsonb(v_new);
end $$;
revoke all on function public.bahan_ops_medis_setel(boolean,text,text[],integer) from public,anon,authenticated,service_role;
grant execute on function public.bahan_ops_medis_setel(boolean,text,text[],integer) to authenticated;

create function public.bahan_ops_medis_item_set(p_item_id uuid, p_aktif boolean, p_dual_bmhp boolean default false) returns jsonb
language plpgsql security definer set search_path='' set lock_timeout='8s' as $$
declare v_p public.profiles; v_it public.items%rowtype; v_old public.bahan_ops_medis_item%rowtype; v_jenis text; v_hasil text;
begin
 v_p:=public.bahan_ops_medis_pelaku(null,true);
 if p_item_id is null or p_aktif is null or (p_aktif and p_dual_bmhp is null) then
  raise exception 'BOM_DATA: data barang tidak valid' using errcode='22023'; end if;
 select * into v_it from public.items where id=p_item_id;
 if not found then raise exception 'BOM_BARANG: barang tidak ditemukan' using errcode='22023'; end if;
 select * into v_old from public.bahan_ops_medis_item where item_id=p_item_id for update;
 if p_aktif then
  if not v_it.is_active or coalesce(v_it.item_type,'')<>'Persediaan' then
   raise exception 'BOM_BARANG: "%" tidak aktif atau bukan barang persediaan, tidak bisa masuk daftar',v_it.name using errcode='22023'; end if;
  if not found then
   insert into public.bahan_ops_medis_item(item_id,dual_bmhp,dibuat_oleh) values(p_item_id,p_dual_bmhp,v_p.id);
   v_jenis:='item_tambah'; v_hasil:='ditambah';
  elsif v_old.dual_bmhp is distinct from p_dual_bmhp then
   -- hanya penanda dual_bmhp yang berubah; trigger tidak ada, jadi satu-satunya penulis tetap RPC ini (hak tulis klien dicabut)
   update public.bahan_ops_medis_item set dual_bmhp=p_dual_bmhp where item_id=p_item_id;
   v_jenis:='item_ubah'; v_hasil:='diubah';
  else v_hasil:='tetap'; end if;
 else
  if found then delete from public.bahan_ops_medis_item where item_id=p_item_id; v_jenis:='item_hapus'; v_hasil:='dihapus';
  else v_hasil:='tetap'; end if;
 end if;
 if v_jenis is not null then
  insert into public.bahan_ops_medis_log(jenis,detail,actor_id)
   values(v_jenis,jsonb_build_object('item_id',p_item_id,'kode',v_it.code,'nama',v_it.name,'dual_bmhp',case when p_aktif then p_dual_bmhp else v_old.dual_bmhp end,'sebelumnya_dual_bmhp',v_old.dual_bmhp),v_p.id);
 end if;
 return jsonb_build_object('item_id',p_item_id,'hasil',v_hasil,'berubah',v_jenis is not null);
end $$;
revoke all on function public.bahan_ops_medis_item_set(uuid,boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function public.bahan_ops_medis_item_set(uuid,boolean,boolean) to authenticated;

-- ---------------------------------------------------------------- catat pemakaian
create function public.bahan_ops_medis_catat(p_request_key text, p_warehouse_id uuid, p_tanggal date, p_catatan text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path='' set lock_timeout='8s' as $$
declare
 v_p public.profiles; v_s public.bahan_ops_medis_setelan%rowtype; wh public.warehouses%rowtype;
 v_catatan text:=nullif(btrim(coalesce(p_catatan,'')),''); v_today date:=(now() at time zone 'Asia/Jakarta')::date;
 v_rows jsonb; v_payload jsonb; v_prior public.bahan_ops_medis_request%rowtype;
 e jsonb; r record; v_item public.items%rowtype; v_unit text; v_factor numeric; v_base numeric; v_stok numeric;
 v_out record; v_nilai numeric; v_total numeric:=0; v_lines jsonb:='[]'; v_doc uuid:=gen_random_uuid(); v_no text; v_prefix text; v_seq bigint;
 v_journal uuid; v_receipt jsonb; v_ids uuid[]:='{}'; v_store jsonb:='[]'; v_q numeric;
begin
 perform admin_online_private.deny_admin_online();
 if p_request_key is null or length(p_request_key) not between 8 and 160 or p_warehouse_id is null or p_tanggal is null or not isfinite(p_tanggal)
    or length(coalesce(v_catatan,''))>300 or jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 100 then
  raise exception 'BOM_DATA: data pencatatan tidak valid' using errcode='22023'; end if;
 -- Bentuk baris diperiksa SEBELUM ada pembacaan lain: id, jumlah > 0, satuan opsional.
 for e in select value from jsonb_array_elements(p_rows) loop
  v_q:=null;
  if jsonb_typeof(e)='object' and jsonb_typeof(e->'qty')='number' then v_q:=(e->>'qty')::numeric; end if;
  if jsonb_typeof(e) is distinct from 'object' or coalesce(e->>'item_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or v_q is null or v_q<=0 or v_q>1000000 or v_q<>round(v_q,4)
     or (e ? 'unit' and jsonb_typeof(e->'unit') not in ('string','null')) or length(coalesce(e->>'unit',''))>20 then
   raise exception 'BOM_DATA: barang atau jumlah tidak valid (jumlah harus lebih dari 0, maks. 4 desimal)' using errcode='22023'; end if;
  v_ids:=v_ids||(e->>'item_id')::uuid;
 end loop;
 if (select count(distinct x) from unnest(v_ids) x)<>cardinality(v_ids) then raise exception 'BOM_DATA: barang yang sama dipilih lebih dari sekali' using errcode='22023'; end if;
 select jsonb_agg(jsonb_build_object('item_id',(x->>'item_id')::uuid,'qty',(x->>'qty')::numeric,'unit',nullif(btrim(coalesce(x->>'unit','')),'')) order by (x->>'item_id')::uuid)
  into v_rows from jsonb_array_elements(p_rows) x;
 v_payload:=jsonb_build_object('op','catat','warehouse_id',p_warehouse_id,'tanggal',p_tanggal,'catatan',v_catatan,'rows',v_rows);

 perform public.inventory_is_average();
 perform pg_advisory_xact_lock(hashtext('vetos:bom-request:'||coalesce(auth.uid()::text,'')||':'||p_request_key)::bigint);
 select * into v_prior from public.bahan_ops_medis_request where actor_id=auth.uid() and request_key=p_request_key;
 if found then
  if v_prior.payload is distinct from v_payload then raise exception 'BOM_KUNCI: kunci permintaan sudah dipakai dengan isi berbeda. Muat ulang halaman; tidak ada yang disimpan ulang.' using errcode='22023'; end if;
  return v_prior.receipt||jsonb_build_object('already_posted',true);
 end if;

 select * into v_s from public.bahan_ops_medis_setelan where id for share;
 if not v_s.aktif then raise exception 'BOM_NONAKTIF: fitur Bahan Operasional Medis belum diaktifkan' using errcode='55000'; end if;
 -- Akun beban diputuskan 18 Des: 740024 "Beban Operasional Medis" (sudah ada di COA; migrasi ini TIDAK membuat akun). Dipilih Owner di Pengaturan.
 if v_s.beban_code is null then raise exception 'BOM_AKUN: akun beban belum diatur. Hubungi Owner' using errcode='55000'; end if;
 if not public.bahan_ops_medis_akun_ok(v_s.beban_code) then
  raise exception 'BOM_AKUN: akun beban % tidak ditemukan atau tidak aktif di COA. Hubungi Owner',v_s.beban_code using errcode='55000'; end if;
 select * into wh from public.warehouses where id=p_warehouse_id and is_active for share;
 if not found or wh.type<>'VET' then raise exception 'BOM_GUDANG: pilih gudang klinik yang aktif' using errcode='22023'; end if;
 v_p:=public.bahan_ops_medis_pelaku(wh.branch_id,false);
 perform 1 from public.branches where id=wh.branch_id and is_active for share;
 if not found then raise exception 'BOM_CABANG: cabang tidak aktif' using errcode='42501'; end if;
 if p_tanggal>v_today or (v_p.role::text<>'OWNER' and p_tanggal<v_today-v_s.mundur_hari) then
  raise exception 'BOM_TANGGAL: tanggal harus hari ini atau mundur paling banyak % hari',v_s.mundur_hari using errcode='22023'; end if;
 perform 1 from public.accounting_locks where id for share;
 if not found then raise exception 'BOM_PERIODE: status tutup buku tidak tersedia' using errcode='55000'; end if;
 perform public.inventory_assert_open_date(p_tanggal);
 if (select count(*) from public.coa_accounts where code in('170001',v_s.beban_code) and is_active and not is_header)<2 then
  raise exception 'BOM_AKUN: akun persediaan/beban tidak tersedia' using errcode='55000'; end if;

 perform 1 from public.items where id=any(v_ids) order by id for share;
 -- daftar putih dikunci bersama selama dokumen ditulis: Owner yang mencabut barang menunggu, tidak menyelip di tengah.
 perform 1 from public.bahan_ops_medis_item where item_id=any(v_ids) order by item_id for share;
 perform 1 from public.stock where warehouse_id=wh.id and item_id=any(v_ids) order by item_id for update;

 -- nomor dokumen: PBO-YYMM-#### (per bulan, di bawah kunci advisori)
 v_prefix:='PBO-'||to_char(p_tanggal,'YYMM')||'-';
 perform pg_advisory_xact_lock(hashtext('vetos:bom-number:'||v_prefix)::bigint);
 select coalesce(max(substring(no_dok from length(v_prefix)+1)::bigint),0)+1 into v_seq from public.bahan_ops_medis_doc where left(no_dok,length(v_prefix))=v_prefix;
 v_no:=v_prefix||lpad(v_seq::text,4,'0');

 for r in select (x->>'item_id')::uuid item_id,(x->>'qty')::numeric qty,nullif(x->>'unit','') unit from jsonb_array_elements(v_rows) x order by 1 loop
  select * into v_item from public.items i where i.id=r.item_id;
  if not found or not v_item.is_active or coalesce(v_item.item_type,'')<>'Persediaan' then
   raise exception 'BOM_BARANG: barang tidak aktif atau bukan barang persediaan' using errcode='22023'; end if;
  if not exists(select 1 from public.bahan_ops_medis_item k where k.item_id=v_item.id) then
   raise exception 'BOM_DAFTAR: "%" tidak ada di daftar Bahan Operasional Medis, jadi tidak bisa diinput di sini. Hanya barang yang sudah didaftarkan Owner yang boleh dipakai',v_item.name using errcode='22023'; end if;
  v_unit:=coalesce(r.unit,v_item.unit);
  if v_unit=v_item.unit then v_factor:=1;
  else select iu.factor into v_factor from public.item_units iu where iu.item_id=v_item.id and iu.unit=v_unit;
   if not found or v_factor is null or v_factor<=0 then raise exception 'BOM_SATUAN: satuan "%" untuk "%" tidak ditemukan',v_unit,v_item.name using errcode='22023'; end if; end if;
  v_base:=round(r.qty*v_factor,4);
  if v_base<=0 then raise exception 'BOM_DATA: jumlah "%" terlalu kecil',v_item.name using errcode='22023'; end if;
  select qty into v_stok from public.stock where warehouse_id=wh.id and item_id=v_item.id;
  if v_stok is null or v_stok<v_base then
   raise exception 'BOM_STOK: stok "%" di gudang ini kurang (tersedia %). Catat pembelian atau pemindahan stok dulu',v_item.name,coalesce(v_stok,0) using errcode='55000'; end if;
  if v_stok is distinct from (select coalesce(sum(l.qty_left),0) from public.stock_layers l where l.warehouse_id=wh.id and l.item_id=v_item.id) then
   raise exception 'BOM_STOK_TAKSELARAS: saldo dan lapisan stok "%" tidak sama. Rekonsiliasi stok diperlukan',v_item.name using errcode='55000'; end if;
  select * into v_out from public.stock_out_fifo(wh.id,v_item.id,v_base,'bahan-ops-medis',v_no,p_tanggal);
  if v_out.shortfall is distinct from 0 or v_out.cost is null or v_out.cost<=0 or exists(select 1 from jsonb_array_elements(v_out.takes) t where (t->>'unit_cost')::numeric<=0) then
   raise exception 'BOM_BIAYA: biaya stok "%" belum ada atau nol. Periksa pembelian barang ini',v_item.name using errcode='55000'; end if;
  v_nilai:=round(v_out.cost,2);
  if v_nilai<=0 then raise exception 'BOM_BIAYA: nilai "%" terlalu kecil',v_item.name using errcode='55000'; end if;
  v_store:=v_store||jsonb_build_array(jsonb_build_object('item_id',v_item.id,'nama',left(v_item.name,160),'satuan',v_unit,'qty',r.qty,'faktor',v_factor,'qty_dasar',v_base,'nilai',v_nilai,'takes',v_out.takes));
  v_total:=v_total+v_nilai;
  v_lines:=v_lines||jsonb_build_array(jsonb_build_object('item_id',v_item.id,'nama',left(v_item.name,160),'qty',r.qty,'satuan',v_unit,'nilai',v_nilai));
 end loop;
 if v_total<=0 then raise exception 'BOM_BIAYA: total biaya nol' using errcode='55000'; end if;

 v_journal:=public.opname_posting_journal(p_tanggal,wh.branch_id,'bahan-ops-medis',v_no,
   btrim('Bahan operasional medis '||v_no||coalesce(' ('||v_catatan||')','')||' · '||coalesce(wh.name,'')),
   jsonb_build_array(jsonb_build_object('code',v_s.beban_code,'debit',v_total,'credit',0),jsonb_build_object('code','170001','debit',0,'credit',v_total)));
 insert into public.bahan_ops_medis_doc(id,no_dok,branch_id,warehouse_id,tanggal,catatan,total_nilai,beban_code,journal_id,dibuat_oleh,dibuat_nama)
  values(v_doc,v_no,wh.branch_id,wh.id,p_tanggal,v_catatan,v_total,v_s.beban_code,v_journal,v_p.id,coalesce(nullif(btrim(v_p.full_name),''),'Pengguna'));
 insert into public.bahan_ops_medis_line(doc_id,branch_id,warehouse_id,item_id,nama,satuan,qty,faktor,qty_dasar,nilai,takes)
  select v_doc,wh.branch_id,wh.id,x.item_id,x.nama,x.satuan,x.qty,x.faktor,x.qty_dasar,x.nilai,x.takes
  from jsonb_to_recordset(v_store) as x(item_id uuid,nama text,satuan text,qty numeric,faktor numeric,qty_dasar numeric,nilai numeric,takes jsonb);
 v_receipt:=jsonb_build_object('doc_id',v_doc,'no_dok',v_no,'tanggal',p_tanggal,'total_nilai',v_total,'journal_id',v_journal,'beban_code',v_s.beban_code,'lines',v_lines,'already_posted',false);
 insert into public.bahan_ops_medis_request(actor_id,request_key,payload,doc_id,receipt) values(v_p.id,p_request_key,v_payload,v_doc,v_receipt);
 return v_receipt;
end $$;
revoke all on function public.bahan_ops_medis_catat(text,uuid,date,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.bahan_ops_medis_catat(text,uuid,date,text,jsonb) to authenticated;

-- ---------------------------------------------------------------- batal (Owner saja)
create function public.bahan_ops_medis_batal(p_doc_id uuid, p_alasan text, p_request_key text) returns jsonb
language plpgsql security definer set search_path='' set lock_timeout='8s' as $$
declare
 v_p public.profiles; d public.bahan_ops_medis_doc%rowtype; l record; t record; v_alasan text:=btrim(coalesce(p_alasan,''));
 v_today date:=(now() at time zone 'Asia/Jakarta')::date; v_prior public.bahan_ops_medis_request%rowtype; v_payload jsonb; v_j uuid; v_receipt jsonb;
 v_ref text; v_total numeric:=0;
begin
 perform admin_online_private.deny_admin_online();
 if p_doc_id is null or p_request_key is null or length(p_request_key) not between 8 and 160 or length(v_alasan) not between 5 and 300 then
  raise exception 'BOM_DATA: alasan pembatalan wajib diisi (minimal 5 huruf)' using errcode='22023'; end if;
 v_p:=public.bahan_ops_medis_pelaku(null,true);
 v_payload:=jsonb_build_object('op','batal','doc_id',p_doc_id,'alasan',v_alasan);
 perform public.inventory_is_average();
 perform pg_advisory_xact_lock(hashtext('vetos:bom-request:'||v_p.id::text||':'||p_request_key)::bigint);
 select * into v_prior from public.bahan_ops_medis_request where actor_id=v_p.id and request_key=p_request_key;
 if found then
  if v_prior.payload is distinct from v_payload then raise exception 'BOM_KUNCI: kunci permintaan sudah dipakai dengan isi berbeda' using errcode='22023'; end if;
  return v_prior.receipt||jsonb_build_object('already_posted',true);
 end if;
 select * into d from public.bahan_ops_medis_doc where id=p_doc_id for update;
 if not found then raise exception 'BOM_DOKUMEN: dokumen tidak ditemukan' using errcode='22023'; end if;
 if d.status<>'aktif' then raise exception 'BOM_SUDAH_BATAL: dokumen % sudah dibatalkan',d.no_dok using errcode='55000'; end if;
 perform public.bahan_ops_medis_pelaku(d.branch_id,true);
 perform 1 from public.accounting_locks where id for share;
 if not found then raise exception 'BOM_PERIODE: status tutup buku tidak tersedia' using errcode='55000'; end if;
 perform public.inventory_assert_open_date(v_today);
 perform 1 from public.stock where warehouse_id=d.warehouse_id and item_id in(select item_id from public.bahan_ops_medis_line where doc_id=d.id) order by item_id for update;
 v_ref:=d.no_dok;
 for l in select * from public.bahan_ops_medis_line where doc_id=d.id order by item_id loop
  for t in select (x->>'qty')::numeric qty,(x->>'unit_cost')::numeric unit_cost,nullif(x->>'exp_date','')::date exp_date from jsonb_array_elements(l.takes) x loop
   perform public.stock_in_fifo(d.warehouse_id,l.item_id,t.qty,t.unit_cost,'bahan-ops-medis-batal',v_ref,v_today,t.exp_date);
  end loop;
  v_total:=v_total+l.nilai;
 end loop;
 if v_total<>d.total_nilai then raise exception 'BOM_REKON: total baris tidak sama dengan total dokumen' using errcode='55000'; end if;
 v_j:=public.opname_posting_journal(v_today,d.branch_id,'bahan-ops-medis-batal',v_ref,
   btrim('Batal bahan operasional medis '||d.no_dok||' — '||v_alasan),
   jsonb_build_array(jsonb_build_object('code','170001','debit',d.total_nilai,'credit',0),jsonb_build_object('code',d.beban_code,'debit',0,'credit',d.total_nilai)));
 perform set_config('vetos.bom_batal',d.id::text,true);
 update public.bahan_ops_medis_doc set status='batal',batal_oleh=v_p.id,batal_nama=coalesce(nullif(btrim(v_p.full_name),''),'Pengguna'),batal_at=now(),batal_alasan=v_alasan,batal_journal_id=v_j where id=d.id;
 perform set_config('vetos.bom_batal','',true);
 insert into public.bahan_ops_medis_log(jenis,detail,actor_id) values('batal',jsonb_build_object('doc_id',d.id,'no_dok',d.no_dok,'alasan',v_alasan,'nilai',d.total_nilai),v_p.id);
 v_receipt:=jsonb_build_object('doc_id',d.id,'no_dok',d.no_dok,'status','batal','nilai',d.total_nilai,'journal_id',v_j,'already_posted',false);
 insert into public.bahan_ops_medis_request(actor_id,request_key,payload,doc_id,receipt) values(v_p.id,p_request_key,v_payload,d.id,v_receipt);
 return v_receipt;
end $$;
revoke all on function public.bahan_ops_medis_batal(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.bahan_ops_medis_batal(uuid,text,text) to authenticated;

-- ---------------------------------------------------------------- BMHP (SEKSI TERPISAH, aktif hanya bila fitur ON)
-- Barang daftar putih BUKAN dual tidak boleh DITAMBAHKAN sebagai komponen BMHP baru. Hanya berlaku bila setelan.aktif=true:
-- saat fitur mati BMHP tidak berubah sama sekali. Komponen yang sudah ada di baris itu (riwayat/penagihan lama) tidak diperiksa
-- ulang; fungsi BMHP live tidak diubah. Daftar id yang diblokir = satu sumber untuk trigger dan pemilih di layar.
create function public.bahan_ops_medis_bmhp_blokir() returns uuid[]
language sql stable security definer set search_path='' as $$
 select case when coalesce((select s.aktif from public.bahan_ops_medis_setelan s where s.id),false)
   then coalesce((select array_agg(i.item_id order by i.item_id) from public.bahan_ops_medis_item i where not i.dual_bmhp),array[]::uuid[])
   else array[]::uuid[] end
$$;
revoke all on function public.bahan_ops_medis_bmhp_blokir() from public,anon,authenticated,service_role;
-- Pembaca untuk layar dokter/rawat inap (hanya id; kosong untuk akun nonaktif/Admin Online).
create function public.bahan_ops_medis_bmhp_diblokir() returns uuid[]
language sql stable security definer set search_path='' as $$
 select case when exists(select 1 from public.profiles p where p.id=auth.uid() and p.is_active and p.role::text<>'ADMIN_ONLINE')
   then public.bahan_ops_medis_bmhp_blokir() else array[]::uuid[] end
$$;
revoke all on function public.bahan_ops_medis_bmhp_diblokir() from public,anon,authenticated,service_role;
grant execute on function public.bahan_ops_medis_bmhp_diblokir() to authenticated;

create function public.bahan_ops_medis_bukan_bmhp() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_blokir uuid[]; v_bad text; v_old jsonb;
begin
 if new.bmhp_components is null or jsonb_typeof(new.bmhp_components)<>'array' then return new; end if;
 if tg_op='UPDATE' then
  if new.bmhp_components is not distinct from old.bmhp_components then return new; end if;
  v_old:=old.bmhp_components;
 end if;
 v_blokir:=public.bahan_ops_medis_bmhp_blokir();
 if cardinality(v_blokir)=0 then return new; end if;
 select i.name into v_bad
  from jsonb_array_elements(new.bmhp_components) c
  join public.items i on i.id::text=lower(c.value->>'item_id') and i.id=any(v_blokir)
  where v_old is null or jsonb_typeof(v_old)<>'array'
     or not exists(select 1 from jsonb_array_elements(v_old) o where lower(o.value->>'item_id')=lower(c.value->>'item_id'))
  limit 1;
 if v_bad is not null then
  raise exception using errcode='P0001', message='BMHP_INVALID: "'||v_bad||'" dicatat lewat Bahan Operasional Medis, bukan BMHP tindakan. Pakai menu Klinik > Bahan Operasional Medis';
 end if;
 return new;
end $$;
revoke all on function public.bahan_ops_medis_bukan_bmhp() from public,anon,authenticated,service_role;
-- Nama k03_ > k02_prescription_bmhp: berjalan SESUDAH penormal BMHP live.
create trigger k03_bahan_ops_medis_bukan_bmhp before insert or update on public.prescription_items
 for each row execute function public.bahan_ops_medis_bukan_bmhp();

-- ---------------------------------------------------------------- pemeriksaan pasang
do $check$
declare f regprocedure; t text;
begin
 foreach f in array array['public.bahan_ops_medis_setel(boolean,text,text[],integer)'::regprocedure,'public.bahan_ops_medis_item_set(uuid,boolean,boolean)'::regprocedure,
   'public.bahan_ops_medis_catat(text,uuid,date,text,jsonb)'::regprocedure,'public.bahan_ops_medis_batal(uuid,text,text)'::regprocedure] loop
  if has_function_privilege('anon',f,'execute') or has_function_privilege('service_role',f,'execute') or not has_function_privilege('authenticated',f,'execute') then
   raise exception 'BOM_CHECK: hak fungsi salah: %',f; end if;
  if not exists(select 1 from pg_proc p where p.oid=f and p.prosecdef and array_to_string(p.proconfig,',') like '%search_path=""%') then
   raise exception 'BOM_CHECK: % harus SECURITY DEFINER dengan search_path kosong',f; end if;
 end loop;
 if position('deny_admin_online' in pg_get_functiondef('public.bahan_ops_medis_catat(text,uuid,date,text,jsonb)'::regprocedure))=0
    or position('deny_admin_online' in pg_get_functiondef('public.bahan_ops_medis_batal(uuid,text,text)'::regprocedure))=0 then
  raise exception 'BOM_CHECK: penjaga Admin Online hilang'; end if;
 foreach t in array array['bahan_ops_medis_setelan','bahan_ops_medis_item','bahan_ops_medis_doc','bahan_ops_medis_line','bahan_ops_medis_request','bahan_ops_medis_log'] loop
  if not (select c.relrowsecurity from pg_class c where c.oid=('public.'||t)::regclass)
     or has_table_privilege('authenticated','public.'||t,'insert') or has_table_privilege('authenticated','public.'||t,'update')
     or has_table_privilege('authenticated','public.'||t,'delete') or has_table_privilege('anon','public.'||t,'select')
     or has_table_privilege('service_role','public.'||t,'select') then
   raise exception 'BOM_CHECK: tabel % harus RLS dan tanpa hak tulis klien',t; end if;
 end loop;
 if (select aktif from public.bahan_ops_medis_setelan where id) or (select beban_code from public.bahan_ops_medis_setelan where id) is not null then
  raise exception 'BOM_CHECK: fitur harus MATI dan tanpa akun saat dipasang'; end if;
 if (select count(*) from public.bahan_ops_medis_item)<>0 then raise exception 'BOM_CHECK: daftar barang harus KOSONG saat dipasang (diisi Owner)'; end if;
 if (select count(*) from pg_trigger g where g.tgrelid='public.prescription_items'::regclass and not g.tgisinternal and g.tgfoid in
     (select p.oid from pg_proc p where p.proname like 'bahan\_ops\_medis\_%'))<>1
    or not exists(select 1 from pg_trigger g where g.tgrelid='public.prescription_items'::regclass and g.tgname='k03_bahan_ops_medis_bukan_bmhp' and g.tgenabled='O')
    or has_function_privilege('anon','public.bahan_ops_medis_bmhp_diblokir()','execute') or not has_function_privilege('authenticated','public.bahan_ops_medis_bmhp_diblokir()','execute')
    or has_function_privilege('authenticated','public.bahan_ops_medis_bmhp_blokir()','execute') then
  raise exception 'BOM_CHECK: pemicu BMHP tidak terpasang benar'; end if;
 if public.bahan_ops_medis_bmhp_blokir()<>array[]::uuid[] then raise exception 'BOM_CHECK: BMHP harus tidak berubah saat dipasang'; end if;
end $check$;

-- Pagar Admin Online HANYA untuk 6 tabel baru (sama persis dengan fence_all). Sengaja TIDAK memanggil guard_all()/fence_all():
-- keduanya menyisir seluruh skema dan menulis ulang fungsi/tabel lama milik fitur lain. Fungsi RPC baru sudah memuat deny_admin_online() sendiri (dicek di atas).
do $fence$
declare t text;
begin
 foreach t in array array['bahan_ops_medis_setelan','bahan_ops_medis_item','bahan_ops_medis_doc','bahan_ops_medis_line','bahan_ops_medis_request','bahan_ops_medis_log'] loop
  if not exists (select 1 from pg_trigger g where g.tgrelid = ('public.'||t)::regclass and g.tgname = 'zz_admin_online_write_fence') then
   execute format('create trigger zz_admin_online_write_fence before insert or update or delete or truncate on public.%I for each statement execute function admin_online_private.write_fence()', t);
  end if;
  if not exists (select 1 from pg_policy pol where pol.polrelid = ('public.'||t)::regclass and pol.polname = 'admin_online_fence_r') then
   execute format('create policy admin_online_fence_r on public.%I as restrictive for select to authenticated using (not (select admin_online_private.is_admin_online()))', t);
  end if;
 end loop;
end $fence$;
