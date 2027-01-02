-- Absen hanya dari dalam radius cabang yang titiknya sudah diisi (29 Des 2026).
-- Apply as ONE transaction (satu transaksi; tanpa begin/commit sendiri).
--
-- MASALAH: satu saja cabang tanpa titik di daftar penugasan membuat pengecekan lokasi mati untuk karyawan itu di mana pun,
--  walau cabang lainnya sudah bertitik. Karyawan tanpa cabang juga lolos.
-- ATURAN BARU, sama untuk absen_mandiri() dan lembur_lokasi():
--  * diterima hanya bila di dalam radius salah satu cabang bertitik milik karyawan (cabang shift -> penugasan -> cabang utama);
--  * semua cabangnya belum bertitik = ditolak dengan pesan minta admin mengisi titik;
--  * tidak punya cabang = ditolak dengan pesan minta HR mengisi penempatan.
-- Bagian lain kedua fungsi tidak berubah. Data absen lama tidak disentuh. Jalan keluar: koreksi absen / catat manual HR.
-- SEBELUM PASANG: isi titik cabang yang masih kosong, kalau tidak staf di sana tidak bisa absen:
--   select name from public.branches where is_active and lat is null;
-- Pagar Admin Online di absen_mandiri (ditempel 20261130100100 ke fungsi terpasang) ikut ditulis di sini supaya tidak hilang.
-- ROLLBACK: pasang ulang absen_mandiri dari 20261119092419 PLUS baris deny_admin_online() setelah begin, dan private.lembur_lokasi dari 20261231100000 (create or replace).

create or replace function public.absen_mandiri(p_jenis text, p_lat double precision default null, p_lng double precision default null, p_foto text default null)
returns jsonb language plpgsql volatile security definer set search_path='' set lock_timeout='5s' as $$
declare
 v_uid uuid:=auth.uid();
 v_emp_id uuid; v_emp_branch uuid;
 v_now timestamptz:=private.absen_sekarang();
 v_wib timestamp; v_today date; v_jam time;
 v_tanggal date; v_shift uuid; v_tanpa_jadwal boolean:=false;
 v_sh record; v_att public.attendance; r record;
 v_branch uuid; v_branch_nama text; v_jarak integer; v_status_lokasi text;
 v_best_d integer; v_best uuid; v_best_nama text; v_near_d integer; v_near_radius integer; v_near_nama text;
 v_tanpa_titik_nama text; v_ada_kandidat boolean:=false; v_ada_titik boolean:=false;
 v_foto_emp uuid; v_foto_tgl date; d integer;
 v_shift_mulai timestamp; v_shift_selesai timestamp; v_menit integer;
begin
  perform admin_online_private.deny_admin_online();
 if v_uid is null then raise exception using errcode='42501', message='ABSEN_AUTH: sesi login berakhir, silakan masuk lagi.'; end if;
 if p_jenis is null or p_jenis not in ('masuk','pulang') then raise exception using errcode='22023', message='ABSEN_JENIS: jenis absen tidak dikenal.'; end if;
 select e.id, e.branch_id into v_emp_id, v_emp_branch from public.employees e
  join public.profiles p on p.id=e.profile_id and p.is_active
  where e.profile_id=v_uid and e.status='Aktif' and e.trashed_at is null;
 if v_emp_id is null then raise exception using errcode='42501', message='ABSEN_KARYAWAN: akun belum tertaut ke data karyawan aktif.'; end if;

 v_wib:=v_now at time zone 'Asia/Jakarta'; v_today:=v_wib::date; v_jam:=date_trunc('second',v_wib)::time;
 -- Klik dobel / dua HP sekaligus: diproses satu per satu per karyawan.
 perform pg_advisory_xact_lock(hashtextextended('absen-mandiri:'||v_emp_id::text,0));

 -- Koordinat
 if (p_lat is null) <> (p_lng is null) or (p_lat is not null and (p_lat not between -90 and 90 or p_lng not between -180 and 180 or (p_lat=0 and p_lng=0))) then
  raise exception using errcode='22023', message='ABSEN_LOKASI_TIDAK_VALID: lokasi HP tidak terbaca dengan benar, coba lagi.';
 end if;

 -- Foto selfie wajib
 v_foto_emp:=private.absen_foto_karyawan(p_foto);
 if p_foto is null or v_foto_emp is null or v_foto_emp<>v_emp_id
    or split_part(split_part(p_foto,'/',3),'-',1)<>(case p_jenis when 'masuk' then 'in' else 'out' end) then
  raise exception using errcode='22023', message='ABSEN_FOTO: foto selfie wajib diambil dulu sebelum absen.';
 end if;
 begin v_foto_tgl:=split_part(p_foto,'/',2)::date; exception when others then v_foto_tgl:=null; end;
 if v_foto_tgl is null or v_foto_tgl not between v_today-1 and v_today
    or not exists(select 1 from storage.objects o where o.bucket_id='absensi-foto' and o.name=p_foto) then
  raise exception using errcode='22023', message='ABSEN_FOTO: foto selfie belum terunggah, ambil foto lagi.';
 end if;
 if exists(select 1 from public.attendance a where a.foto_masuk=p_foto or a.foto_pulang=p_foto) then
  raise exception using errcode='22023', message='ABSEN_FOTO: foto ini sudah dipakai, ambil foto baru.';
 end if;

 if p_jenis='masuk' then
  -- Jadwal yang jendelanya memuat jam sekarang (4 jam sebelum mulai s/d jam pulang), belum diabsen masuk.
  select s.tanggal, s.shift_id into v_sh
   from public.employee_schedules s join public.work_shifts w on w.id=s.shift_id
   where s.employee_id=v_emp_id and s.tanggal between v_today-1 and v_today+1
     and not w.is_libur and w.jam_masuk is not null and w.jam_pulang is not null
     and not exists(select 1 from public.attendance a where a.employee_id=v_emp_id and a.tanggal=s.tanggal and a.jam_masuk is not null)
     and v_wib >= (s.tanggal+w.jam_masuk) - interval '4 hours'
     and v_wib <= (s.tanggal+w.jam_pulang) + case when w.jam_pulang<=w.jam_masuk then interval '1 day' else interval '0' end
   order by abs(extract(epoch from (v_wib-(s.tanggal+w.jam_masuk)))) limit 1;
  if v_sh.tanggal is not null then
   v_tanggal:=v_sh.tanggal; v_shift:=v_sh.shift_id;
  else
   -- Masih ada absen masuk kemarin yang belum ditutup (mis. shift malam): pulang dulu.
   if exists(select 1 from public.attendance a where a.employee_id=v_emp_id and a.tanggal=v_today-1
              and a.jam_masuk is not null and a.jam_pulang is null
              and coalesce(a.waktu_masuk,(a.tanggal+a.jam_masuk) at time zone 'Asia/Jakarta') >= v_now - interval '20 hours') then
    raise exception using errcode='P0001', message='ABSEN_SUDAH_MASUK: kamu masih tercatat masuk dan belum absen pulang. Absen pulang dulu.';
   end if;
   v_tanggal:=v_today;
   select s.shift_id, w.is_libur into v_sh from public.employee_schedules s join public.work_shifts w on w.id=s.shift_id
    where s.employee_id=v_emp_id and s.tanggal=v_today;
   v_shift:=v_sh.shift_id;
   v_tanpa_jadwal:=(v_sh.shift_id is null or coalesce(v_sh.is_libur,false));
  end if;

  select * into v_att from public.attendance where employee_id=v_emp_id and tanggal=v_tanggal for update;
  if found and v_att.jam_masuk is not null then
   raise exception using errcode='P0001', message=format('ABSEN_SUDAH_MASUK: kamu sudah absen masuk jam %s. Absen masuk tidak bisa diulang.',to_char(v_att.jam_masuk,'HH24:MI'));
  end if;
  if found and v_att.status in ('Izin','Sakit','Cuti') then
   raise exception using errcode='P0001', message=format('ABSEN_STATUS_HR: hari ini kamu tercatat %s oleh HR. Hubungi HR bila ternyata masuk.',v_att.status);
  end if;
 else
  select * into v_att from public.attendance a
   where a.employee_id=v_emp_id and a.tanggal between v_today-1 and v_today and a.jam_masuk is not null and a.jam_pulang is null
     and coalesce(a.waktu_masuk,(a.tanggal+a.jam_masuk) at time zone 'Asia/Jakarta') >= v_now - interval '20 hours'
   order by coalesce(a.waktu_masuk,(a.tanggal+a.jam_masuk) at time zone 'Asia/Jakarta') desc limit 1 for update;
  if not found then
   if exists(select 1 from public.attendance a where a.employee_id=v_emp_id and a.tanggal=v_today and a.jam_pulang is not null) then
    raise exception using errcode='P0001', message='ABSEN_SUDAH_PULANG: kamu sudah absen pulang hari ini.';
   end if;
   raise exception using errcode='P0001', message='ABSEN_BELUM_MASUK: belum ada absen masuk yang bisa ditutup. Lupa absen masuk? Ajukan koreksi absen.';
  end if;
  v_tanggal:=v_att.tanggal;
  v_shift:=coalesce(v_att.shift_id,(select s.shift_id from public.employee_schedules s where s.employee_id=v_emp_id and s.tanggal=v_att.tanggal));
 end if;

 -- Lokasi: cabang shift terjadwal → cabang penugasan berjalan → cabang utama (data lama).
 for r in
  with shift_cabang as (
   select w.branch_id from public.work_shifts w where w.id=v_shift and w.branch_id is not null
  ), kandidat as (
   select branch_id from shift_cabang
   union
   select a.branch_id from public.employee_branch_assignments a
    where not exists(select 1 from shift_cabang) and a.employee_id=v_emp_id
      and a.effective_date<=v_today and (a.end_date is null or a.end_date>=v_today)
   union
   select v_emp_branch where v_emp_branch is not null and not exists(select 1 from shift_cabang)
     and not exists(select 1 from public.employee_branch_assignments a where a.employee_id=v_emp_id
                      and a.effective_date<=v_today and (a.end_date is null or a.end_date>=v_today))
  )
  select b.id, b.name, b.lat::double precision lat, b.lng::double precision lng, b.radius_m
   from kandidat k join public.branches b on b.id=k.branch_id order by b.name
 loop
  v_ada_kandidat:=true;
  if r.lat is null or r.lng is null then
   v_tanpa_titik_nama:=concat_ws(', ',v_tanpa_titik_nama,r.name);
   continue;
  end if;
  v_ada_titik:=true;
  if p_lat is null then continue; end if;
  d:=private.absen_jarak_meter(r.lat,r.lng,p_lat,p_lng);
  if d<=r.radius_m and (v_best_d is null or d<v_best_d) then v_best:=r.id; v_best_d:=d; v_best_nama:=r.name; end if;
  if v_near_d is null or d<v_near_d then v_near_d:=d; v_near_radius:=r.radius_m; v_near_nama:=r.name; end if;
 end loop;
 if v_best is not null then
  v_branch:=v_best; v_branch_nama:=v_best_nama; v_jarak:=v_best_d; v_status_lokasi:='di_dalam';
 elsif not v_ada_kandidat then
  raise exception using errcode='P0001', message='ABSEN_TANPA_CABANG: kamu belum punya cabang penempatan. Minta HR mengisinya dulu di data karyawan.';
 elsif not v_ada_titik then
  raise exception using errcode='P0001', message=format('ABSEN_TITIK_KOSONG: titik lokasi %s belum diisi, jadi belum bisa absen. Minta admin mengisinya di Pengaturan > Cabang & gudang.',v_tanpa_titik_nama);
 elsif p_lat is null then
  raise exception using errcode='P0001', message='ABSEN_LOKASI_KOSONG: lokasi HP tidak terbaca. Izinkan akses lokasi di browser, lalu coba lagi.';
 else
  raise exception using errcode='P0001', message=format('ABSEN_DI_LUAR_RADIUS: kamu %s m dari %s, batasnya %s m. Absen hanya bisa dari lokasi cabang.%s',v_near_d,v_near_nama,v_near_radius,
   case when v_tanpa_titik_nama is not null then format(' Titik lokasi %s belum diisi; kalau kamu sedang di sana, minta admin mengisinya.',v_tanpa_titik_nama) else '' end);
 end if;

 if p_jenis='masuk' then
  if v_att.id is null then
   insert into public.attendance(employee_id,tanggal,jam_masuk,status,sumber,branch_id,shift_id,waktu_masuk,lat_masuk,lng_masuk,jarak_masuk_m,foto_masuk,tanpa_jadwal)
   values(v_emp_id,v_tanggal,v_jam,'Hadir','mandiri',v_branch,v_shift,v_now,p_lat,p_lng,v_jarak,p_foto,v_tanpa_jadwal)
   returning * into v_att;
  else
   update public.attendance set jam_masuk=v_jam,status='Hadir',sumber='mandiri',branch_id=v_branch,shift_id=v_shift,waktu_masuk=v_now,
     lat_masuk=p_lat,lng_masuk=p_lng,jarak_masuk_m=v_jarak,foto_masuk=p_foto,tanpa_jadwal=v_tanpa_jadwal
    where id=v_att.id returning * into v_att;
  end if;
 else
  update public.attendance set jam_pulang=v_jam,waktu_pulang=v_now,lat_pulang=p_lat,lng_pulang=p_lng,jarak_pulang_m=v_jarak,
    foto_pulang=p_foto,branch_id=coalesce(branch_id,v_branch),shift_id=coalesce(shift_id,v_shift)
   where id=v_att.id returning * into v_att;
 end if;

 -- Telat / pulang cepat untuk pesan di layar (laporan menghitung ulang dari jadwal).
 select w.nama, w.jam_masuk, w.jam_pulang into v_sh from public.work_shifts w where w.id=v_shift and not w.is_libur;
 if v_sh.jam_masuk is not null then
  v_shift_mulai:=v_tanggal+v_sh.jam_masuk;
  v_shift_selesai:=v_tanggal+v_sh.jam_pulang+case when v_sh.jam_pulang<=v_sh.jam_masuk then interval '1 day' else interval '0' end;
  v_menit:=case when p_jenis='masuk' then greatest(0,floor(extract(epoch from (v_wib-v_shift_mulai))/60)::integer)
                else greatest(0,ceil(extract(epoch from (v_shift_selesai-v_wib))/60)::integer) end;
 end if;

 return jsonb_build_object(
  'attendance_id',v_att.id,'jenis',p_jenis,'tanggal',v_tanggal,'jam',to_char(v_jam,'HH24:MI'),'waktu',v_now,
  'shift',v_sh.nama,'shift_jam_masuk',to_char(v_sh.jam_masuk,'HH24:MI'),'shift_jam_pulang',to_char(v_sh.jam_pulang,'HH24:MI'),
  'telat_menit',case when p_jenis='masuk' then v_menit end,'pulang_cepat_menit',case when p_jenis='pulang' then v_menit end,
  'tanpa_jadwal',v_att.tanpa_jadwal,'cabang',v_branch_nama,'jarak_m',v_jarak,'lokasi',v_status_lokasi);
end $$;

-- Lembur: aturan yang sama.
create or replace function private.lembur_lokasi(p_emp uuid, p_tanggal date, p_hari_ini date, p_lat double precision, p_lng double precision,
  out branch_id uuid, out nama text, out jarak integer)
language plpgsql stable set search_path='' as $$
declare r record; d integer; v_shift_cabang uuid; v_ada boolean:=false; v_ada_titik boolean:=false; v_kosong_nama text;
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
   v_kosong_nama:=concat_ws(', ',v_kosong_nama,r.name);
   continue;
  end if;
  v_ada_titik:=true;
  if p_lat is null then continue; end if;
  d:=private.absen_jarak_meter(r.lat,r.lng,p_lat,p_lng);
  if d<=r.radius_m and (jarak is null or d<jarak) then branch_id:=r.id; nama:=r.name; jarak:=d; end if;
  if v_dekat is null or d<v_dekat then v_dekat:=d; v_dekat_radius:=r.radius_m; v_dekat_nama:=r.name; end if;
 end loop;
 if branch_id is not null then return; end if;
 if not v_ada then
  raise exception using errcode='P0001', message='LEMBUR_TANPA_CABANG: kamu belum punya cabang penempatan. Minta HR mengisinya dulu di data karyawan.';
 end if;
 if not v_ada_titik then
  raise exception using errcode='P0001', message=format('LEMBUR_TITIK_KOSONG: titik lokasi %s belum diisi, jadi belum bisa absen lembur. Minta admin mengisinya di Pengaturan > Cabang & gudang.',v_kosong_nama);
 end if;
 if p_lat is null then
  raise exception using errcode='P0001', message='LEMBUR_LOKASI_KOSONG: lokasi HP tidak terbaca. Izinkan akses lokasi di browser, lalu coba lagi.';
 end if;
 raise exception using errcode='P0001', message=format('LEMBUR_DI_LUAR_RADIUS: kamu %s m dari %s, batasnya %s m. Absen lembur hanya bisa dari lokasi cabang.%s',v_dekat,v_dekat_nama,v_dekat_radius,
  case when v_kosong_nama is not null then format(' Titik lokasi %s belum diisi; kalau kamu sedang di sana, minta admin mengisinya.',v_kosong_nama) else '' end);
end $$;

do $check$
begin
 if has_function_privilege('anon','public.absen_mandiri(text,double precision,double precision,text)','execute')
    or not has_function_privilege('authenticated','public.absen_mandiri(text,double precision,double precision,text)','execute')
    or has_function_privilege('authenticated','private.lembur_lokasi(uuid,date,date,double precision,double precision)','execute') then
  raise exception 'Absen wajib titik: hak fungsi berubah';
 end if;
end $check$;
