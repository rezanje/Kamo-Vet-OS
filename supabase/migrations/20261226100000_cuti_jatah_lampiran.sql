-- Paket cuti Kamo (permintaan klien 10 Des 2026, arsip: docs/2026-12-10-aturan-cuti-absen-kamo.md).
--
--  * Jatah cuti tahunan per karyawan (employees.jatah_cuti_tahunan; Kamo: dokter 15, office 12, lainnya 0).
--    Baru berhak setelah genap 1 tahun dari tgl_masuk. Jatah berjalan per tahun kalender; tahun pertama
--    proporsional = floor(jatah × (12 − bulan genap 1 tahun) / 12). Contoh: genap Februari → 12 × 10/12 = 10.
--  * Jenis pengajuan: Cuti (tahunan) / Izin / Sakit / Cuti Khusus. Lembur TIDAK lagi lewat tabel ini
--    (sudah ada overtime_requests); baris Lembur lama dibiarkan apa adanya.
--      - Cuti        : memotong jatah; jatah kurang / belum berhak = ditolak saat diajukan & saat disetujui.
--      - Izin        : foto opsional. Saat disetujui memakai sisa jatah; hari yang tidak tertutup jatah
--                      dicatat di tanggal_alfa → penggajian & laporan menghitungnya Alfa (potong gaji).
--      - Sakit       : wajib foto surat sakit DAN foto obat. Tidak memotong jatah, tidak potong gaji.
--      - Cuti Khusus : kategori wajib (menikah, kedukaan, …). Tidak memotong jatah, tidak potong gaji.
--  * Hari yang dihitung = tanggal dalam rentang yang TIDAK dijadwalkan libur.
--  * Tulis hanya lewat public.ajukan_cuti() dan public.putuskan_cuti(); policy tulis langsung dicabut.
--  * Bucket privat cuti-lampiran, path <employee_id>/<surat|obat|lain>-<uuid>.jpg.
--
-- Urutan pasang: migrasi ini lalu aplikasi pada jadwal rilis yang SAMA. Selama jeda, form cuti versi lama
-- gagal menyimpan (policy tulis langsung sudah dicabut) — tidak ada data yang salah tersimpan.
--
-- Rollback (data pengajuan baru tetap ada, kolom baru tidak dipakai aplikasi lama):
--   drop function public.ajukan_cuti(text,date,date,text,text,text[],uuid), public.putuskan_cuti(uuid,boolean,text),
--     public.saldo_cuti(integer), public.atur_jatah_cuti(uuid,integer);
--   create policy leave_requests_owner_all / leave_requests_insert_self / leave_requests_write_manager
--     persis seperti 20261027030000_hris_pilot_access.sql; grant insert, update on public.leave_requests to authenticated.

-- ───────────── 1. Kolom ─────────────
alter table public.leave_requests alter column jenis type varchar(20);
alter table public.leave_requests
 add column kategori text,
 add column lampiran text[] not null default '{}',
 add column hari_kerja integer,
 add column hari_jatah integer not null default 0 check (hari_jatah >= 0),
 add column tanggal_alfa date[] not null default '{}',
 add column catatan_penyetuju text,
 add column approved_by uuid references public.profiles(id) on delete set null,
 add column approved_at timestamptz,
 add column created_by uuid references public.profiles(id) on delete set null;

comment on column public.leave_requests.hari_kerja is 'Jumlah hari dalam rentang yang tidak dijadwalkan libur (dihitung ulang saat diputuskan).';
comment on column public.leave_requests.hari_jatah is 'Hari yang memotong jatah cuti tahunan (Cuti; Izin yang tertutup jatah).';
comment on column public.leave_requests.tanggal_alfa is 'Izin disetujui tanpa jatah cukup: tanggal-tanggal ini dihitung Alfa (potong gaji).';
comment on column public.leave_requests.lampiran is 'Path foto di bucket privat cuti-lampiran.';

-- Cuti yang sudah disetujui sebelum fitur ini tetap memotong jatah tahunnya (hari kalender).
update public.leave_requests
   set hari_kerja = coalesce(tanggal_selesai, tanggal_mulai) - tanggal_mulai + 1,
       hari_jatah = greatest(coalesce(tanggal_selesai, tanggal_mulai) - tanggal_mulai + 1, 0)
 where jenis = 'Cuti' and status = 'Disetujui';

create index if not exists leave_requests_employee_mulai_idx on public.leave_requests(employee_id, tanggal_mulai);

alter table public.employees add column jatah_cuti_tahunan smallint not null default 0
 check (jatah_cuti_tahunan between 0 and 30);
comment on column public.employees.jatah_cuti_tahunan is 'Jatah cuti tahunan penuh (hari). 0 = tidak berhak cuti tahunan.';

-- ───────────── 2. Akses tabel: tulis hanya lewat fungsi ─────────────
drop policy if exists leave_requests_owner_all on public.leave_requests;
drop policy if exists leave_requests_insert_self on public.leave_requests;
drop policy if exists leave_requests_write_manager on public.leave_requests;
revoke insert, update, truncate on public.leave_requests from authenticated;
grant select, delete on public.leave_requests to authenticated;
-- leave_requests_select_allowed (diri sendiri / pengelola / FINANCE) tetap.
create policy leave_requests_delete_owner on public.leave_requests
 for delete to authenticated using ((select private.is_hris_owner()));

-- ───────────── 3. Pembantu ─────────────
create function private.cuti_hari_ini() returns date language sql stable set search_path='' as $$
 select (now() at time zone 'Asia/Jakarta')::date
$$;
comment on function private.cuti_hari_ini() is 'Tanggal WIB hari ini untuk aturan cuti. Dipisah hanya agar uji otomatis bisa memaku tanggal.';
revoke all on function private.cuti_hari_ini() from public, anon, authenticated, service_role;

-- Hak cuti tahun p_tahun: jumlah hari dan tanggal mulai boleh dipakai (genap 1 tahun masa kerja).
create function private.cuti_hak(p_tgl_masuk date, p_jatah integer, p_tahun integer,
  out hak integer, out berlaku_mulai date)
language plpgsql immutable set search_path='' as $$
declare v_genap date;
begin
 hak := 0; berlaku_mulai := null;
 if p_tgl_masuk is null or coalesce(p_jatah, 0) <= 0 or p_tahun is null then return; end if;
 v_genap := (p_tgl_masuk + interval '1 year')::date;
 berlaku_mulai := v_genap;
 if extract(year from v_genap)::int < p_tahun then hak := p_jatah;
 elsif extract(year from v_genap)::int = p_tahun then hak := floor(p_jatah * (12 - extract(month from v_genap)::int) / 12.0)::int;
 end if;
end $$;
revoke all on function private.cuti_hak(date, integer, integer) from public, anon, service_role;
grant execute on function private.cuti_hak(date, integer, integer) to authenticated;

-- Tanggal dalam rentang yang tidak dijadwalkan libur (tanpa jadwal = dihitung masuk).
create function private.cuti_tanggal_kerja(p_emp uuid, p_mulai date, p_selesai date) returns date[]
language sql stable security definer set search_path='' as $$
 select coalesce(array_agg(d::date order by d), '{}')
   from generate_series(p_mulai, p_selesai, interval '1 day') d
  where not exists (
    select 1 from public.employee_schedules s join public.work_shifts w on w.id = s.shift_id
     where s.employee_id = p_emp and s.tanggal = d::date and w.is_libur)
$$;
revoke all on function private.cuti_tanggal_kerja(uuid, date, date) from public, anon, authenticated, service_role;

-- Hari jatah terpakai (disetujui) dan yang masih menunggu (Cuti) pada tahun p_tahun.
create function private.cuti_pemakaian(p_emp uuid, p_tahun integer, out terpakai integer, out menunggu integer)
language sql stable security definer set search_path='' as $$
 select coalesce(sum(l.hari_jatah) filter (where l.status = 'Disetujui' and l.jenis in ('Cuti', 'Izin')), 0)::int,
        coalesce(sum(l.hari_kerja) filter (where l.status = 'Menunggu' and l.jenis = 'Cuti'), 0)::int
   from public.leave_requests l
  where l.employee_id = p_emp and extract(year from l.tanggal_mulai)::int = p_tahun
$$;
revoke all on function private.cuti_pemakaian(uuid, integer) from public, anon, authenticated, service_role;

-- Pemilik path lampiran: <employee_id>/<surat|obat|lain>-<uuid>.jpg → employee_id; bentuk lain = null.
create function private.cuti_lampiran_karyawan(p_name text) returns uuid language sql immutable set search_path='' as $$
 select case when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(surat|obat|lain)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'
   then split_part(p_name, '/', 1)::uuid end
$$;
revoke all on function private.cuti_lampiran_karyawan(text) from public, anon;
grant execute on function private.cuti_lampiran_karyawan(text) to authenticated;

-- ───────────── 4. Bucket privat lampiran ─────────────
insert into storage.buckets(id, name, public) select 'cuti-lampiran', 'cuti-lampiran', false
on conflict (id) do update set public = false;
do $bucket$
begin
 if exists(select 1 from information_schema.columns where table_schema='storage' and table_name='buckets' and column_name='file_size_limit') then
  execute 'update storage.buckets set file_size_limit=5242880 where id=''cuti-lampiran''';
 end if;
 if exists(select 1 from information_schema.columns where table_schema='storage' and table_name='buckets' and column_name='allowed_mime_types') then
  execute 'update storage.buckets set allowed_mime_types=array[''image/jpeg''] where id=''cuti-lampiran''';
 end if;
end $bucket$;

drop policy if exists cuti_lampiran_insert on storage.objects;
create policy cuti_lampiran_insert on storage.objects for insert to authenticated
 with check (bucket_id = 'cuti-lampiran' and (
   (select private.is_own_employee(private.cuti_lampiran_karyawan(name)))
   or (select private.can_manage_hris_employee(private.cuti_lampiran_karyawan(name)))));
drop policy if exists cuti_lampiran_select on storage.objects;
create policy cuti_lampiran_select on storage.objects for select to authenticated
 using (bucket_id = 'cuti-lampiran' and (select private.can_read_hris_work(private.cuti_lampiran_karyawan(name))));
-- Tidak ada policy UPDATE/DELETE: lampiran adalah bukti.

-- ───────────── 5. Saldo cuti ─────────────
create function public.saldo_cuti(p_tahun integer)
returns table(employee_id uuid, jatah_tahunan integer, tgl_masuk date, berlaku_mulai date,
              hak integer, terpakai integer, menunggu integer, sisa integer)
language sql stable security definer set search_path='' as $$
 select e.id, e.jatah_cuti_tahunan::int, e.tgl_masuk, h.berlaku_mulai, h.hak, p.terpakai, p.menunggu,
        greatest(h.hak - p.terpakai, 0)
   from public.employees e
   cross join lateral private.cuti_hak(e.tgl_masuk, e.jatah_cuti_tahunan, p_tahun) h
   cross join lateral private.cuti_pemakaian(e.id, p_tahun) p
  where e.status = 'Aktif' and e.trashed_at is null and p_tahun between 2000 and 2100
    and private.can_read_hris_work(e.id)
$$;
revoke all on function public.saldo_cuti(integer) from public, anon, service_role;
grant execute on function public.saldo_cuti(integer) to authenticated;

create function public.atur_jatah_cuti(p_employee_id uuid, p_jatah integer)
returns void language plpgsql volatile security definer set search_path='' as $$
begin
 if auth.uid() is null then raise exception using errcode='42501', message='CUTI_AUTH: sesi login berakhir, silakan masuk lagi.'; end if;
 if p_jatah is null or p_jatah not between 0 and 30 then
  raise exception using errcode='22023', message='CUTI_JATAH: jatah cuti tahunan 0 sampai 30 hari.';
 end if;
 if not private.can_manage_hris_employee(p_employee_id) then
  raise exception using errcode='42501', message='CUTI_AKSES: hanya OWNER/ADMIN pengelola cabang karyawan ini yang bisa mengatur jatah.';
 end if;
 update public.employees set jatah_cuti_tahunan = p_jatah where id = p_employee_id;
 if not found then raise exception using errcode='22023', message='CUTI_KARYAWAN: karyawan tidak ditemukan.'; end if;
end $$;
revoke all on function public.atur_jatah_cuti(uuid, integer) from public, anon, service_role;
grant execute on function public.atur_jatah_cuti(uuid, integer) to authenticated;

-- ───────────── 6. Ajukan ─────────────
create function public.ajukan_cuti(p_jenis text, p_mulai date, p_selesai date default null, p_kategori text default null,
  p_alasan text default null, p_lampiran text[] default '{}', p_employee_id uuid default null)
returns uuid language plpgsql volatile security definer set search_path='' set lock_timeout='5s' as $$
declare
 v_uid uuid := auth.uid(); v_emp uuid; v_e record; v_today date := private.cuti_hari_ini();
 v_selesai date := coalesce(p_selesai, p_mulai); v_alasan text := nullif(btrim(coalesce(p_alasan, '')), '');
 v_kategori text := nullif(btrim(coalesce(p_kategori, '')), ''); v_lampiran text[] := coalesce(p_lampiran, '{}');
 v_tanggal date[]; v_hari integer; v_hak record; v_pakai record; v_id uuid; v_path text;
begin
 if v_uid is null then raise exception using errcode='42501', message='CUTI_AUTH: sesi login berakhir, silakan masuk lagi.'; end if;
 if p_employee_id is null then
  select e.id into v_emp from public.employees e join public.profiles p on p.id = e.profile_id and p.is_active
   where e.profile_id = v_uid and e.status = 'Aktif' and e.trashed_at is null;
  if v_emp is null then raise exception using errcode='42501', message='CUTI_KARYAWAN: akun belum tertaut ke data karyawan aktif.'; end if;
 else
  if not private.can_manage_hris_employee(p_employee_id) then
   raise exception using errcode='42501', message='CUTI_AKSES: hanya OWNER/ADMIN pengelola cabang karyawan ini yang bisa mengajukan atas namanya.';
  end if;
  select e.id into v_emp from public.employees e where e.id = p_employee_id and e.status = 'Aktif' and e.trashed_at is null;
  if v_emp is null then raise exception using errcode='22023', message='CUTI_KARYAWAN: karyawan tidak aktif atau tidak ditemukan.'; end if;
 end if;
 perform pg_advisory_xact_lock(hashtextextended('cuti:' || v_emp::text, 0));
 select * into v_e from public.employees where id = v_emp;

 if p_jenis is null or p_jenis not in ('Cuti', 'Izin', 'Sakit', 'Cuti Khusus') then
  raise exception using errcode='22023', message='CUTI_JENIS: pilih jenis pengajuan.';
 end if;
 if p_mulai is null then raise exception using errcode='22023', message='CUTI_TANGGAL: tanggal mulai wajib diisi.'; end if;
 if v_selesai < p_mulai then raise exception using errcode='22023', message='CUTI_TANGGAL: tanggal selesai tidak boleh sebelum tanggal mulai.'; end if;
 if extract(year from p_mulai) <> extract(year from v_selesai) then
  raise exception using errcode='22023', message='CUTI_TANGGAL: pengajuan tidak boleh melewati pergantian tahun, ajukan terpisah per tahun.';
 end if;
 if v_selesai - p_mulai + 1 > 92 then raise exception using errcode='22023', message='CUTI_TANGGAL: satu pengajuan paling lama 92 hari.'; end if;
 if p_mulai < v_today - 31 or p_mulai > v_today + 366 then
  raise exception using errcode='22023', message='CUTI_TANGGAL: tanggal mulai paling lama 31 hari ke belakang dan paling jauh 1 tahun ke depan.';
 end if;
 if v_alasan is not null and length(v_alasan) > 300 then raise exception using errcode='22023', message='CUTI_ALASAN: alasan maksimal 300 huruf.'; end if;
 if p_jenis = 'Cuti Khusus' then
  if v_kategori is null or v_kategori not in ('Menikah', 'Kedukaan', 'Baptis anak', 'Khitanan anak', 'Menikahkan anak', 'Melahirkan', 'Istri melahirkan', 'Lainnya') then
   raise exception using errcode='22023', message='CUTI_KATEGORI: pilih keperluan cuti khusus.';
  end if;
  if v_kategori = 'Lainnya' and v_alasan is null then raise exception using errcode='22023', message='CUTI_ALASAN: tulis keperluan cuti khususnya.'; end if;
 else
  v_kategori := null;
 end if;

 -- Lampiran: foto milik karyawan ini, sudah terunggah, belum dipakai pengajuan lain.
 if cardinality(v_lampiran) > 6 then raise exception using errcode='22023', message='CUTI_FOTO: maksimal 6 foto.'; end if;
 foreach v_path in array v_lampiran loop
  if private.cuti_lampiran_karyawan(v_path) is distinct from v_emp
     or not exists(select 1 from storage.objects o where o.bucket_id = 'cuti-lampiran' and o.name = v_path) then
   raise exception using errcode='22023', message='CUTI_FOTO: foto belum terunggah, pilih fotonya lagi.';
  end if;
 end loop;
 if exists(select 1 from public.leave_requests l where l.lampiran && v_lampiran) then
  raise exception using errcode='22023', message='CUTI_FOTO: foto ini sudah dipakai pengajuan lain, pilih foto lagi.';
 end if;
 if p_jenis = 'Sakit' and not (
    exists(select 1 from unnest(v_lampiran) x where split_part(x, '/', 2) like 'surat-%')
    and exists(select 1 from unnest(v_lampiran) x where split_part(x, '/', 2) like 'obat-%')) then
  raise exception using errcode='22023', message='CUTI_FOTO_SAKIT: pengajuan sakit wajib melampirkan foto surat sakit dan foto obat.';
 end if;

 if exists(select 1 from public.leave_requests l
            where l.employee_id = v_emp and l.status in ('Menunggu', 'Disetujui') and l.jenis <> 'Lembur'
              and l.tanggal_mulai <= v_selesai and coalesce(l.tanggal_selesai, l.tanggal_mulai) >= p_mulai) then
  raise exception using errcode='P0001', message='CUTI_BENTROK: sudah ada pengajuan cuti/izin/sakit di tanggal itu.';
 end if;

 v_tanggal := private.cuti_tanggal_kerja(v_emp, p_mulai, v_selesai);
 v_hari := cardinality(v_tanggal);
 if v_hari = 0 then raise exception using errcode='22023', message='CUTI_HARI: semua tanggal itu sudah jadwal libur.'; end if;

 if p_jenis = 'Cuti' then
  if v_e.jatah_cuti_tahunan <= 0 then
   raise exception using errcode='P0001', message='CUTI_TIDAK_ADA_JATAH: kamu belum punya jatah cuti tahunan. Ajukan sebagai Izin.';
  end if;
  if v_e.tgl_masuk is null then
   raise exception using errcode='P0001', message='CUTI_TANGGAL_MASUK: tanggal masuk kerja belum diisi HR, jatah cuti belum bisa dihitung.';
  end if;
  select * into v_hak from private.cuti_hak(v_e.tgl_masuk, v_e.jatah_cuti_tahunan, extract(year from p_mulai)::int);
  if p_mulai < v_hak.berlaku_mulai then
   raise exception using errcode='P0001', message=format('CUTI_BELUM_BERHAK: jatah cuti baru bisa dipakai mulai %s (genap 1 tahun kerja).', to_char(v_hak.berlaku_mulai, 'DD-MM-YYYY'));
  end if;
  select * into v_pakai from private.cuti_pemakaian(v_emp, extract(year from p_mulai)::int);
  if v_hak.hak - v_pakai.terpakai - v_pakai.menunggu < v_hari then
   raise exception using errcode='P0001', message=format('CUTI_JATAH_KURANG: sisa jatah cuti %s hari (termasuk yang masih menunggu), pengajuan ini %s hari.',
     greatest(v_hak.hak - v_pakai.terpakai - v_pakai.menunggu, 0), v_hari);
  end if;
 end if;

 insert into public.leave_requests(employee_id, jenis, kategori, tanggal_mulai, tanggal_selesai, durasi, hari_kerja,
   alasan, lampiran, status, created_by)
 values (v_emp, p_jenis, v_kategori, p_mulai, v_selesai, v_hari, v_hari, v_alasan, v_lampiran, 'Menunggu', v_uid)
 returning id into v_id;
 return v_id;
end $$;
revoke all on function public.ajukan_cuti(text, date, date, text, text, text[], uuid) from public, anon, service_role;
grant execute on function public.ajukan_cuti(text, date, date, text, text, text[], uuid) to authenticated;

-- ───────────── 7. Putuskan ─────────────
create function public.putuskan_cuti(p_id uuid, p_setuju boolean, p_catatan text default null)
returns jsonb language plpgsql volatile security definer set search_path='' set lock_timeout='5s' as $$
declare
 v_uid uuid := auth.uid(); v_role text; v_l public.leave_requests; v_e record; v_hak record; v_pakai record;
 v_catatan text := nullif(btrim(coalesce(p_catatan, '')), ''); v_tanggal date[]; v_hari integer;
 v_jatah integer := 0; v_alfa date[] := '{}'; v_sisa integer; v_tahun integer;
begin
 select p.role::text into v_role from public.profiles p where p.id = v_uid and p.is_active;
 if v_uid is null or v_role is null then raise exception using errcode='42501', message='CUTI_AUTH: sesi login berakhir, silakan masuk lagi.'; end if;
 if p_setuju is null then raise exception using errcode='22023', message='CUTI_KEPUTUSAN: pilih setujui atau tolak.'; end if;
 if v_catatan is not null and length(v_catatan) > 300 then raise exception using errcode='22023', message='CUTI_CATATAN: catatan maksimal 300 huruf.'; end if;
 select * into v_l from public.leave_requests where id = p_id;
 if not found then raise exception using errcode='22023', message='CUTI_TIDAK_ADA: pengajuan tidak ditemukan.'; end if;
 if not private.can_manage_hris_employee(v_l.employee_id) then
  raise exception using errcode='42501', message='CUTI_AKSES: hanya OWNER/ADMIN pengelola cabang karyawan ini yang bisa memutuskan.';
 end if;
 if v_role <> 'OWNER' and private.is_own_employee(v_l.employee_id) then
  raise exception using errcode='42501', message='CUTI_DIRI_SENDIRI: pengajuan milikmu sendiri diputuskan oleh atasan/OWNER.';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('cuti:' || v_l.employee_id::text, 0));
 select * into v_l from public.leave_requests where id = p_id for update;
 if v_l.status <> 'Menunggu' then raise exception using errcode='P0001', message='CUTI_SUDAH_DIPUTUSKAN: pengajuan ini sudah diputuskan.'; end if;
 if v_l.jenis not in ('Cuti', 'Izin', 'Sakit', 'Cuti Khusus') then
  raise exception using errcode='22023', message='CUTI_JENIS: lembur diajukan lewat menu Pengajuan lembur, tolak pengajuan ini.';
 end if;

 v_tanggal := private.cuti_tanggal_kerja(v_l.employee_id, v_l.tanggal_mulai, coalesce(v_l.tanggal_selesai, v_l.tanggal_mulai));
 v_hari := cardinality(v_tanggal);
 if p_setuju and v_l.jenis in ('Cuti', 'Izin') then
  select * into v_e from public.employees where id = v_l.employee_id;
  v_tahun := extract(year from v_l.tanggal_mulai)::int;
  select * into v_hak from private.cuti_hak(v_e.tgl_masuk, v_e.jatah_cuti_tahunan, v_tahun);
  select * into v_pakai from private.cuti_pemakaian(v_l.employee_id, v_tahun);
  v_sisa := case when v_hak.berlaku_mulai is null or v_l.tanggal_mulai < v_hak.berlaku_mulai then 0
                 else greatest(v_hak.hak - v_pakai.terpakai, 0) end;
  if v_l.jenis = 'Cuti' then
   if v_sisa < v_hari then
    raise exception using errcode='P0001', message=format('CUTI_JATAH_KURANG: sisa jatah cuti %s hari, pengajuan ini %s hari. Tolak lalu minta diajukan ulang.', v_sisa, v_hari);
   end if;
   v_jatah := v_hari;
  else
   v_jatah := least(v_sisa, v_hari);
   v_alfa := coalesce(v_tanggal[v_jatah + 1:], '{}');
  end if;
 end if;

 update public.leave_requests
    set status = case when p_setuju then 'Disetujui' else 'Ditolak' end::public.leave_status,
        catatan_penyetuju = v_catatan, approved_by = v_uid, approved_at = now(),
        hari_kerja = v_hari, durasi = v_hari,
        hari_jatah = case when p_setuju then v_jatah else 0 end,
        tanggal_alfa = case when p_setuju then v_alfa else '{}' end
  where id = v_l.id;
 return jsonb_build_object('id', v_l.id, 'status', case when p_setuju then 'Disetujui' else 'Ditolak' end,
   'hari', v_hari, 'hari_jatah', case when p_setuju then v_jatah else 0 end,
   'hari_alfa', case when p_setuju then cardinality(v_alfa) else 0 end);
end $$;
revoke all on function public.putuskan_cuti(uuid, boolean, text) from public, anon, service_role;
grant execute on function public.putuskan_cuti(uuid, boolean, text) to authenticated;

-- ───────────── 8. Pemeriksaan pasang ─────────────
do $check$
begin
 if exists(select 1 from pg_policy where polrelid='public.leave_requests'::regclass
            and polname in ('leave_requests_owner_all', 'leave_requests_insert_self', 'leave_requests_write_manager')) then
  raise exception 'Cuti: policy tulis langsung masih ada';
 end if;
 if not exists(select 1 from pg_policy where polrelid='public.leave_requests'::regclass and polname='leave_requests_select_allowed') then
  raise exception 'Cuti: policy baca leave_requests_select_allowed hilang';
 end if;
 if not exists(select 1 from storage.buckets where id='cuti-lampiran' and not public) then raise exception 'Cuti: bucket cuti-lampiran belum privat'; end if;
 if (select hak from private.cuti_hak('2025-02-10', 12, 2026)) <> 10 then raise exception 'Cuti: rumus proporsional tidak sesuai contoh klien'; end if;
end $check$;
