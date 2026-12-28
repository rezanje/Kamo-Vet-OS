-- Lembur lewat absen (28 Des 2026): absen masuk lembur → absen pulang lembur + catatan.
-- Apply as ONE transaction (satu transaksi; tanpa begin/commit sendiri). Pasang SEBELUM aplikasi dirilis.
--
-- RANCANGAN
--  * Tetap di overtime_requests supaya persetujuan (/hris/pengajuan) dan penggajian (status 'Disetujui' + jam) tidak berubah.
--    Sesi yang sedang jalan berstatus 'Berjalan' dengan jam kosong; penggajian tidak pernah membacanya.
--  * public.absen_lembur('masuk'|'pulang', lat, lng, foto, catatan) = satu-satunya jalan staf membuat lembur. Jam = jam server.
--    Selfie dan lokasi cabang wajib, aturannya sama dengan absen_mandiri(). Catatan wajib saat pulang lembur.
--    Lamanya (menit penuh) dihitung database, bukan diketik.
--  * Absen masuk biasa yang masih terbuka harus ditutup dulu. Hari libur / tanpa absen biasa: boleh lembur.
--  * Tanggal lembur = tanggal kerja absen biasa bila mulai ≤ 4 jam setelah absen pulangnya (shift yang lewat tengah malam),
--    selain itu tanggal WIB saat mulai.
--  * Lupa pulang lembur (lewat 16 jam, atau sudah absen masuk biasa lagi): staf tidak bisa menutup sendiri. Penyetuju mengisi
--    jam pulang sebenarnya di putuskan_lembur(). Sesi lupa tidak menghalangi lembur berikutnya.
--  * Satu tanggal boleh lebih dari satu lembur (penggajian sudah menjumlah per tanggal), jadi unik per tanggal dilepas.
--  * public.putuskan_lembur() menggantikan UPDATE langsung: cek cabang pengelola, ADMIN tidak bisa memutuskan lemburnya sendiri
--    (OWNER boleh) — sama dengan koreksi absen.
--
-- DAMPAK: overtime_requests masih kosong di Production (28 Des 2026). Aplikasi lama tidak bisa mengajukan/ADMIN memutuskan
--  lembur sampai aplikasi baru rilis.
-- ROLLBACK: hapus dulu baris 'Berjalan', drop kedua fungsi publik + private.lembur_lupa_pulang + private.lembur_lokasi, buat ulang
--  policy overtime_requests_insert_self & overtime_requests_update_manager (20261027030000), drop kolom baru, kembalikan
--  constraint status, jam not null, unique (employee_id, tanggal), dan absen_foto_karyawan versi 20261119092419.

-- ───────────── 1. Kolom ─────────────
alter table public.overtime_requests drop constraint overtime_requests_employee_id_tanggal_key;
alter table public.overtime_requests drop constraint overtime_requests_status_check;
alter table public.overtime_requests alter column jam drop not null;
alter table public.overtime_requests
 add column waktu_mulai timestamptz,
 add column waktu_selesai timestamptz,
 add column branch_id uuid references public.branches(id) on delete set null,
 add column lat_mulai numeric(10,7),
 add column lng_mulai numeric(10,7),
 add column jarak_mulai_m integer,
 add column lat_selesai numeric(10,7),
 add column lng_selesai numeric(10,7),
 add column jarak_selesai_m integer,
 add column foto_mulai text,
 add column foto_selesai text,
 add constraint overtime_requests_status_check check (status in ('Berjalan','Menunggu','Disetujui','Ditolak')),
 add constraint overtime_requests_jam_terisi check (jam is not null or status in ('Berjalan','Ditolak')),
 add constraint overtime_requests_berjalan_check check (status<>'Berjalan' or (waktu_mulai is not null and waktu_selesai is null and jam is null));
create index overtime_requests_karyawan_tanggal on public.overtime_requests(employee_id,tanggal);
create unique index overtime_requests_foto_mulai_uniq on public.overtime_requests(foto_mulai) where foto_mulai is not null;
create unique index overtime_requests_foto_selesai_uniq on public.overtime_requests(foto_selesai) where foto_selesai is not null;
comment on column public.overtime_requests.waktu_mulai is 'Waktu server saat absen masuk lembur. Kosong = pengajuan lama yang diketik.';
comment on column public.overtime_requests.waktu_selesai is 'Waktu server saat absen pulang lembur. Kosong pada lembur Disetujui = lupa pulang, jamnya diisi penyetuju.';
comment on column public.overtime_requests.alasan is 'Catatan lembur (yang dikerjakan), wajib saat absen pulang lembur.';

-- ───────────── 2. Staf & pengelola tidak menulis langsung ─────────────
drop policy overtime_requests_insert_self on public.overtime_requests;
drop policy overtime_requests_update_manager on public.overtime_requests;

-- ───────────── 3. Foto: bucket absensi-foto, nama lin-/lout- supaya tidak tertukar dengan absen biasa ─────────────
create or replace function private.absen_foto_karyawan(p_name text) returns uuid language sql immutable set search_path='' as $$
 select case when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9]{4}-[0-9]{2}-[0-9]{2}/(in|out|lin|lout)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'
   then split_part(p_name,'/',1)::uuid end
$$;

-- ───────────── 4. Pembantu ─────────────
create function private.lembur_lupa_pulang(p_emp uuid, p_mulai timestamptz, p_sekarang timestamptz) returns boolean
language sql stable set search_path='' as $$
 select p_sekarang > p_mulai + interval '16 hours'
  or exists(select 1 from public.attendance a where a.employee_id=p_emp and a.waktu_masuk>p_mulai)
$$;
revoke all on function private.lembur_lupa_pulang(uuid,timestamptz,timestamptz) from public,anon,authenticated,service_role;

-- Aturan lokasi sama dengan absen_mandiri(): cabang shift → cabang penugasan → cabang utama; cabang tanpa titik = tidak dicek.
create function private.lembur_lokasi(p_emp uuid, p_tanggal date, p_hari_ini date, p_lat double precision, p_lng double precision,
  out branch_id uuid, out nama text, out jarak integer)
language plpgsql stable set search_path='' as $$
declare r record; d integer; v_shift_cabang uuid; v_ada boolean:=false; v_kosong uuid; v_kosong_nama text;
 v_dekat integer; v_dekat_radius integer; v_dekat_nama text;
begin
 select w.branch_id into v_shift_cabang from public.employee_schedules s join public.work_shifts w on w.id=s.shift_id
  where s.employee_id=p_emp and s.tanggal=p_tanggal;
 for r in
  with penugasan as (
   select a.branch_id from public.employee_branch_assignments a
    where a.employee_id=p_emp and a.effective_date<=p_hari_ini and (a.end_date is null or a.end_date>=p_hari_ini)
  ), kandidat as (
   select v_shift_cabang as bid where v_shift_cabang is not null
   union select p.branch_id from penugasan p where v_shift_cabang is null
   union select e.branch_id from public.employees e where e.id=p_emp and v_shift_cabang is null and not exists(select 1 from penugasan)
  )
  select b.id, b.name, b.lat::double precision lat, b.lng::double precision lng, b.radius_m
   from kandidat k join public.branches b on b.id=k.bid order by b.name
 loop
  v_ada:=true;
  if r.lat is null or r.lng is null then
   if v_kosong is null then v_kosong:=r.id; v_kosong_nama:=r.name; end if;
   continue;
  end if;
  if p_lat is null then continue; end if;
  d:=private.absen_jarak_meter(r.lat,r.lng,p_lat,p_lng);
  if d<=r.radius_m and (jarak is null or d<jarak) then branch_id:=r.id; nama:=r.name; jarak:=d; end if;
  if v_dekat is null or d<v_dekat then v_dekat:=d; v_dekat_radius:=r.radius_m; v_dekat_nama:=r.name; end if;
 end loop;
 if branch_id is not null or not v_ada then return; end if;
 if v_kosong is not null then branch_id:=v_kosong; nama:=v_kosong_nama; return; end if;
 if p_lat is null then
  raise exception using errcode='P0001', message='LEMBUR_LOKASI_KOSONG: lokasi HP tidak terbaca. Izinkan akses lokasi di browser, lalu coba lagi.';
 end if;
 raise exception using errcode='P0001', message=format('LEMBUR_DI_LUAR_RADIUS: kamu %s m dari %s, batasnya %s m. Absen lembur hanya bisa dari lokasi cabang.',v_dekat,v_dekat_nama,v_dekat_radius);
end $$;
revoke all on function private.lembur_lokasi(uuid,date,date,double precision,double precision) from public,anon,authenticated,service_role;

-- ───────────── 5. Absen lembur ─────────────
create function public.absen_lembur(p_jenis text, p_lat double precision default null, p_lng double precision default null,
  p_foto text default null, p_catatan text default null)
returns jsonb language plpgsql volatile security definer set search_path='' set lock_timeout='5s' as $$
declare
 v_uid uuid:=auth.uid(); v_emp uuid; v_now timestamptz:=private.absen_sekarang(); v_today date; v_tanggal date;
 v_foto_emp uuid; v_foto_tgl date; v_l public.overtime_requests; v_lok record; v_menit integer;
 v_catatan text:=btrim(coalesce(p_catatan,''));
begin
 perform admin_online_private.deny_admin_online();
 if v_uid is null then raise exception using errcode='42501', message='LEMBUR_AUTH: sesi login berakhir, silakan masuk lagi.'; end if;
 if p_jenis is null or p_jenis not in ('masuk','pulang') then raise exception using errcode='22023', message='LEMBUR_JENIS: jenis absen lembur tidak dikenal.'; end if;
 select e.id into v_emp from public.employees e join public.profiles p on p.id=e.profile_id and p.is_active
  where e.profile_id=v_uid and e.status='Aktif' and e.trashed_at is null;
 if v_emp is null then raise exception using errcode='42501', message='LEMBUR_KARYAWAN: akun belum tertaut ke data karyawan aktif.'; end if;
 v_today:=(v_now at time zone 'Asia/Jakarta')::date;
 -- Kunci yang sama dengan absen biasa: klik dobel / dua HP diproses satu per satu.
 perform pg_advisory_xact_lock(hashtextextended('absen-mandiri:'||v_emp::text,0));

 if (p_lat is null) <> (p_lng is null) or (p_lat is not null and (p_lat not between -90 and 90 or p_lng not between -180 and 180 or (p_lat=0 and p_lng=0))) then
  raise exception using errcode='22023', message='LEMBUR_LOKASI_TIDAK_VALID: lokasi HP tidak terbaca dengan benar, coba lagi.';
 end if;
 v_foto_emp:=private.absen_foto_karyawan(p_foto);
 if p_foto is null or v_foto_emp is null or v_foto_emp<>v_emp
    or split_part(split_part(p_foto,'/',3),'-',1)<>(case p_jenis when 'masuk' then 'lin' else 'lout' end) then
  raise exception using errcode='22023', message='LEMBUR_FOTO: foto selfie wajib diambil dulu sebelum absen lembur.';
 end if;
 begin v_foto_tgl:=split_part(p_foto,'/',2)::date; exception when others then v_foto_tgl:=null; end;
 if v_foto_tgl is null or v_foto_tgl not between v_today-1 and v_today
    or not exists(select 1 from storage.objects o where o.bucket_id='absensi-foto' and o.name=p_foto) then
  raise exception using errcode='22023', message='LEMBUR_FOTO: foto selfie belum terunggah, ambil foto lagi.';
 end if;
 if exists(select 1 from public.overtime_requests o where o.foto_mulai=p_foto or o.foto_selesai=p_foto) then
  raise exception using errcode='22023', message='LEMBUR_FOTO: foto ini sudah dipakai, ambil foto baru.';
 end if;

 select * into v_l from public.overtime_requests o where o.employee_id=v_emp and o.status='Berjalan'
   and not private.lembur_lupa_pulang(v_emp,o.waktu_mulai,v_now)
  order by o.waktu_mulai desc limit 1 for update;

 if p_jenis='masuk' then
  if v_l.id is not null then
   raise exception using errcode='P0001', message=format('LEMBUR_SUDAH_MASUK: kamu sudah absen masuk lembur jam %s. Absen pulang lembur dulu.',to_char(v_l.waktu_mulai at time zone 'Asia/Jakarta','HH24:MI'));
  end if;
  if exists(select 1 from public.attendance a where a.employee_id=v_emp and a.tanggal between v_today-1 and v_today
             and a.jam_masuk is not null and a.jam_pulang is null
             and coalesce(a.waktu_masuk,(a.tanggal+a.jam_masuk) at time zone 'Asia/Jakarta') >= v_now - interval '20 hours') then
   raise exception using errcode='P0001', message='LEMBUR_BELUM_PULANG: absen pulang kerja biasa dulu, baru absen masuk lembur.';
  end if;
  select a.tanggal into v_tanggal from public.attendance a where a.employee_id=v_emp
    and a.waktu_pulang between v_now - interval '4 hours' and v_now order by a.waktu_pulang desc limit 1;
  v_tanggal:=coalesce(v_tanggal,v_today);
  select * into v_lok from private.lembur_lokasi(v_emp,v_tanggal,v_today,p_lat,p_lng);
  insert into public.overtime_requests(employee_id,tanggal,jam,status,waktu_mulai,branch_id,lat_mulai,lng_mulai,jarak_mulai_m,foto_mulai)
  values(v_emp,v_tanggal,null,'Berjalan',v_now,v_lok.branch_id,p_lat,p_lng,v_lok.jarak,p_foto) returning * into v_l;
 else
  if v_l.id is null then
   if exists(select 1 from public.overtime_requests o where o.employee_id=v_emp and o.status='Berjalan') then
    raise exception using errcode='P0001', message='LEMBUR_LUPA_PULANG: absen pulang lembur sebelumnya terlewat. Kabari HR jam pulang yang benar, nanti HR yang mengisi.';
   end if;
   raise exception using errcode='P0001', message='LEMBUR_BELUM_MASUK: belum ada absen masuk lembur yang bisa ditutup.';
  end if;
  if length(v_catatan) not between 3 and 300 then
   raise exception using errcode='22023', message='LEMBUR_CATATAN: isi catatan lembur dulu (3 sampai 300 huruf), misalnya apa yang dikerjakan.';
  end if;
  v_menit:=floor(extract(epoch from (v_now-v_l.waktu_mulai))/60)::integer;
  if v_menit<1 then raise exception using errcode='P0001', message='LEMBUR_TERLALU_CEPAT: lembur belum sampai 1 menit.'; end if;
  select * into v_lok from private.lembur_lokasi(v_emp,v_l.tanggal,v_today,p_lat,p_lng);
  update public.overtime_requests set status='Menunggu', jam=round(v_menit/60.0,2), alasan=v_catatan, waktu_selesai=v_now,
    lat_selesai=p_lat, lng_selesai=p_lng, jarak_selesai_m=v_lok.jarak, foto_selesai=p_foto, branch_id=coalesce(branch_id,v_lok.branch_id)
   where id=v_l.id returning * into v_l;
 end if;
 return jsonb_build_object('id',v_l.id,'jenis',p_jenis,'tanggal',v_l.tanggal,'jam',to_char(v_now at time zone 'Asia/Jakarta','HH24:MI'),
  'menit',v_menit,'cabang',v_lok.nama);
end $$;
comment on function public.absen_lembur(text,double precision,double precision,text,text) is
 'Satu-satunya jalan staf mencatat lembur: jam server, selfie + lokasi cabang, catatan wajib saat pulang. Hasilnya menunggu persetujuan.';
revoke all on function public.absen_lembur(text,double precision,double precision,text,text) from public,anon,service_role;
grant execute on function public.absen_lembur(text,double precision,double precision,text,text) to authenticated;

-- ───────────── 6. Keputusan ─────────────
create function public.putuskan_lembur(p_id uuid, p_setuju boolean, p_catatan text default null, p_jam_pulang time default null)
returns jsonb language plpgsql volatile security definer set search_path='' set lock_timeout='5s' as $$
declare v_uid uuid:=auth.uid(); v_role text; v_l public.overtime_requests; v_catatan text:=nullif(btrim(coalesce(p_catatan,'')),'');
 v_mulai timestamp; v_selesai timestamp; v_menit integer; v_jam numeric(5,2);
begin
 perform admin_online_private.deny_admin_online();
 select p.role::text into v_role from public.profiles p where p.id=v_uid and p.is_active;
 if v_uid is null or v_role is null then raise exception using errcode='42501', message='LEMBUR_AUTH: sesi login berakhir, silakan masuk lagi.'; end if;
 if p_setuju is null then raise exception using errcode='22023', message='LEMBUR_KEPUTUSAN: pilih setujui atau tolak.'; end if;
 if length(v_catatan)>300 then raise exception using errcode='22023', message='LEMBUR_CATATAN: catatan maksimal 300 huruf.'; end if;
 select * into v_l from public.overtime_requests where id=p_id for update;
 if not found then raise exception using errcode='22023', message='LEMBUR_TIDAK_ADA: lembur tidak ditemukan.'; end if;
 if not private.can_manage_hris_employee(v_l.employee_id) then
  raise exception using errcode='42501', message='LEMBUR_AKSES: hanya OWNER/ADMIN pengelola cabang karyawan ini yang bisa memutuskan.';
 end if;
 if v_role<>'OWNER' and private.is_own_employee(v_l.employee_id) then
  raise exception using errcode='42501', message='LEMBUR_DIRI_SENDIRI: lembur milikmu sendiri diputuskan oleh Admin lain atau OWNER.';
 end if;
 v_jam:=v_l.jam;
 if v_l.status='Berjalan' then
  if not private.lembur_lupa_pulang(v_l.employee_id,v_l.waktu_mulai,private.absen_sekarang()) then
   raise exception using errcode='P0001', message='LEMBUR_MASIH_JALAN: karyawan ini masih lembur, tunggu absen pulang lemburnya.';
  end if;
  if p_setuju then
   if p_jam_pulang is null then raise exception using errcode='22023', message='LEMBUR_JAM: isi jam pulang lembur yang sebenarnya.'; end if;
   v_mulai:=date_trunc('minute',v_l.waktu_mulai at time zone 'Asia/Jakarta');
   v_selesai:=v_mulai::date+p_jam_pulang+case when p_jam_pulang<=v_mulai::time then interval '1 day' else interval '0' end;
   v_menit:=floor(extract(epoch from (v_selesai-v_mulai))/60)::integer;
   if v_menit>16*60 or v_selesai>private.absen_sekarang() at time zone 'Asia/Jakarta' then
    raise exception using errcode='22023', message='LEMBUR_JAM: jam pulang tidak wajar, periksa lagi.';
   end if;
   v_jam:=round(v_menit/60.0,2);
  end if;
 elsif v_l.status<>'Menunggu' then
  raise exception using errcode='P0001', message='LEMBUR_SUDAH_DIPUTUSKAN: lembur ini sudah diputuskan.';
 end if;
 update public.overtime_requests set status=case when p_setuju then 'Disetujui' else 'Ditolak' end, jam=v_jam,
   catatan_penyetuju=v_catatan, approved_by=v_uid, approved_at=now() where id=v_l.id;
 return jsonb_build_object('id',v_l.id,'status',case when p_setuju then 'Disetujui' else 'Ditolak' end,'jam',v_jam);
end $$;
revoke all on function public.putuskan_lembur(uuid,boolean,text,time) from public,anon,service_role;
grant execute on function public.putuskan_lembur(uuid,boolean,text,time) to authenticated;

-- ───────────── 7. Pemeriksaan pasang ─────────────
do $check$
begin
 if exists(select 1 from pg_policy where polrelid='public.overtime_requests'::regclass
            and polname in ('overtime_requests_insert_self','overtime_requests_update_manager')) then
  raise exception 'Absen lembur: policy tulis langsung masih ada';
 end if;
end $check$;
