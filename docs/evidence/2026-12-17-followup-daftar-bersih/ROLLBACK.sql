-- ROLLBACK Pipeline Follow-up DAFTAR BERSIH (migrasi 20261226300000_followup_daftar_bersih.sql).
-- Mengembalikan followup_daftar_kerja ke isi sebelum migrasi (md5 prosrc 609b5781bed73773e29f3a5248c6adab) dan membuang dua fungsi baru. Tidak mengubah data:
-- kasus yang sudah ditutup lewat followup_tutup_kasus TETAP berstatus Ditutup/Ditolak dan baris audit tutup_kasus tetap ada (tabel jejak hanya-tambah).
-- Hanya dijalankan bila isi followup_daftar_kerja masih persis isi migrasi (md5 prosrc f8390c0de49d59459275cea3b9c9df0d); selain itu berhenti FU_PRECONDITION.
begin;
do $pre$
declare v_md5 text;
begin
  select md5(p.prosrc) into v_md5 from pg_proc p where p.oid = to_regprocedure('public.followup_daftar_kerja(uuid,text,text,boolean,text,integer,integer)');
  if v_md5 is distinct from 'f8390c0de49d59459275cea3b9c9df0d' and v_md5 is distinct from '609b5781bed73773e29f3a5248c6adab' then
    raise exception 'FU_PRECONDITION: isi followup_daftar_kerja tidak dikenal (md5 %); rollback dihentikan', v_md5; end if;
end $pre$;
create or replace function public.followup_daftar_kerja(p_cabang uuid default null, p_segmen text default null, p_status text default 'aktif', p_saya boolean default false,
                                             p_kontrol text default 'tanpa', p_halaman integer default 1, p_per integer default 50) returns jsonb
language plpgsql stable security definer set search_path = '' set statement_timeout = '60s' as $fn$
declare v_level text; v_manajer boolean; v_hari date := clinic_private.fu_hari(); v_cab uuid[]; v_aktif text[] := array['Terdeteksi', 'Ditugaskan', 'Dihubungi', 'Tertarik/Janji']; v_kontrol text;
        v_off integer; v_hasil jsonb; s public.followup_setting;
begin
  perform admin_online_private.deny_admin_online();
  v_level := clinic_private.fu_gerbang(array['owner', 'admin_umum', 'admin_pusat', 'petugas']);
  perform clinic_private.fu_wajib_aktif();
  v_manajer := v_level in ('owner', 'admin_umum', 'admin_pusat');
  if p_status is null or p_status not in ('aktif', 'semua', 'Terdeteksi', 'Ditugaskan', 'Dihubungi', 'Tertarik/Janji', 'Datang', 'Ulang', 'Ditolak', 'Ditutup') then raise exception 'FU_PARAM: status tidak dikenal' using errcode = 'P0001'; end if;
  if p_kontrol is null or p_kontrol not in ('tanpa', 'saja', 'semua') then raise exception 'FU_PARAM: filter kontrol tidak dikenal' using errcode = 'P0001'; end if;
  if p_segmen is not null and not exists (select 1 from public.followup_segmen g where g.kode = p_segmen) then raise exception 'FU_PARAM: segmen tidak dikenal' using errcode = 'P0001'; end if;
  if p_halaman is null or p_halaman < 1 or p_halaman > 10000 or p_per is null or p_per < 1 or p_per > 100 then raise exception 'FU_PARAM: halaman/jumlah per halaman tidak valid (maks 100)' using errcode = 'P0001'; end if;
  v_kontrol := case when v_manajer then p_kontrol else 'tanpa' end;
  select * into s from public.followup_setting where id = 1;
  select coalesce(array_agg(b.id), '{}') into v_cab from public.branches b where (v_manajer or public.user_can_access_branch(b.id)) and exists (select 1 from public.followup_cabang fc where fc.cabang_id = b.id);
  if p_cabang is not null and not (p_cabang = any (v_cab)) then raise exception 'FU_AKSES_CABANG: cabang itu tidak boleh Anda akses' using errcode = '42501'; end if;
  v_off := (p_halaman - 1) * p_per;
  with f as (
    select k.* from public.followup_kasus k
     where k.cabang_id = any (v_cab) and (p_cabang is null or k.cabang_id = p_cabang) and (p_segmen is null or k.segmen = p_segmen)
       and (case v_kontrol when 'tanpa' then not k.is_kontrol when 'saja' then k.is_kontrol else true end)
       and (not coalesce(p_saya, false) or k.ditugaskan_ke = auth.uid())),
  sel as (select f.* from f where case p_status when 'aktif' then f.status = any (v_aktif) when 'semua' then true else f.status = p_status end),
  hal as (select x.*, row_number() over (order by g.prioritas, x.jatuh_tempo, x.id) as rn from sel x join public.followup_segmen g on g.kode = x.segmen),
  pg as (select h.* from hal h where h.rn > v_off and h.rn <= v_off + p_per)
  select jsonb_build_object(
    'hari', v_hari, 'level', v_level, 'total', (select count(*) from sel),
    'penghitung', jsonb_build_object(
      'terdeteksi', (select count(*) from f where f.status = 'Terdeteksi'), 'ditugaskan', (select count(*) from f where f.status = 'Ditugaskan'),
      'dihubungi', (select count(*) from f where f.status = 'Dihubungi'), 'tertarik_janji', (select count(*) from f where f.status = 'Tertarik/Janji'),
      'datang', (select count(*) from f where f.status = 'Datang'), 'ulang', (select count(*) from f where f.status = 'Ulang'),
      'ditolak', (select count(*) from f where f.status = 'Ditolak'), 'ditutup', (select count(*) from f where f.status = 'Ditutup'),
      'hari_ini', (select count(*) from f where f.status = any (v_aktif) and f.jatuh_tempo <= v_hari), 'milik_saya', (select count(*) from f where f.status = any (v_aktif) and f.ditugaskan_ke = auth.uid())),
    'per_segmen', (select coalesce(jsonb_object_agg(x.segmen, x.n), '{}'::jsonb) from (select f.segmen, count(*) n from f where f.status = any (v_aktif) group by f.segmen) x),
    'baris', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'customer_id', p.customer_id, 'nama', c.name, 'hp', clinic_private.fu_mask(c.phone), 'hewan', p.hewan, 'segmen', p.segmen, 'segmen_nama', g.nama, 'tujuan', g.tujuan, 'perkiraan', p.perkiraan,
        'alasan', p.alasan, 'cabang_id', p.cabang_id, 'cabang', b.name, 'status', p.status,
        'status_efektif', case when p.status in ('Dihubungi', 'Tertarik/Janji') and p.kontak_pertama_at is not null and exists (select 1 from clinic_private.fu_datang_kasus(p.customer_id, p.kontak_pertama_at, s.jendela_datang_hari)) then 'Datang' else p.status end,
        'ditugaskan_ke', p.ditugaskan_ke, 'ditugaskan_nama', (select pr.full_name from public.profiles pr where pr.id = p.ditugaskan_ke), 'milik_saya', coalesce(p.ditugaskan_ke = auth.uid(), false),
        'is_kontrol', case when v_manajer then p.is_kontrol else null end, 'jatuh_tempo', p.jatuh_tempo, 'jumlah_kontak', p.jumlah_kontak, 'kontak_terakhir_at', p.kontak_terakhir_at, 'janji_tanggal', p.janji_tanggal,
        'izin', coalesce((select z.status from public.followup_izin z where z.customer_id = p.customer_id), 'belum_ada'),
        'siap', clinic_private.fu_cek(p.id, 'manual_wa', 'kontak', now())) order by p.rn)
      from pg p join public.customers c on c.id = p.customer_id join public.followup_segmen g on g.kode = p.segmen join public.branches b on b.id = p.cabang_id), '[]'::jsonb))
  into v_hasil;
  return v_hasil;
end $fn$;
revoke all on function public.followup_daftar_kerja(uuid, text, text, boolean, text, integer, integer) from public, anon, service_role;
grant execute on function public.followup_daftar_kerja(uuid, text, text, boolean, text, integer, integer) to authenticated;
drop function if exists public.followup_tutup_kasus(uuid[], text, text);
drop function if exists clinic_private.fu_menunggu(text, date, timestamptz, integer, date);
do $check$
begin
  if md5((select p.prosrc from pg_proc p where p.oid = 'public.followup_daftar_kerja(uuid,text,text,boolean,text,integer,integer)'::regprocedure)) <> '609b5781bed73773e29f3a5248c6adab' then raise exception 'FU_CHECK: followup_daftar_kerja belum kembali ke isi lama'; end if;
  if to_regprocedure('public.followup_tutup_kasus(uuid[],text,text)') is not null or to_regprocedure('clinic_private.fu_menunggu(text,date,timestamptz,integer,date)') is not null then raise exception 'FU_CHECK: fungsi baru masih ada'; end if;
  if has_function_privilege('anon', 'public.followup_daftar_kerja(uuid,text,text,boolean,text,integer,integer)'::regprocedure, 'execute') or not has_function_privilege('authenticated', 'public.followup_daftar_kerja(uuid,text,text,boolean,text,integer,integer)'::regprocedure, 'execute') then raise exception 'FU_CHECK: hak followup_daftar_kerja salah'; end if;
end $check$;
commit;
