-- ROLLBACK Pipeline Follow-up Pelanggan Tahap 1 (migrasi 20261225700000_followup_pipeline.sql).
-- Hanya menghapus objek BARU milik pipeline (tabel followup_*, fungsi followup_*/fu_*). Tidak ada objek lama yang diubah oleh migrasi, jadi tidak ada yang perlu dipulihkan.
-- PERINGATAN: menghapus semua data pipeline (kasus, catatan kontak, izin/STOP, riwayat naskah, audit). Cadangkan tabel followup_* lebih dulu bila ingin menyimpan jejak.
begin;
set local lock_timeout = '8s';
drop table if exists public.followup_kontak, public.followup_kasus, public.followup_izin_log, public.followup_izin, public.followup_template_riwayat, public.followup_template, public.followup_segmen,
  public.followup_cabang, public.followup_petugas, public.followup_aturan, public.followup_setting, public.followup_audit cascade;
do $rb$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where (n.nspname, p.proname) in (values
    ('clinic_private', 'fu_aturan'),
    ('clinic_private', 'fu_audit'),
    ('clinic_private', 'fu_boleh_cabang'),
    ('clinic_private', 'fu_boleh_kerja'),
    ('clinic_private', 'fu_cek'),
    ('clinic_private', 'fu_datang_kasus'),
    ('clinic_private', 'fu_di_roster'),
    ('clinic_private', 'fu_dok_setelah'),
    ('clinic_private', 'fu_gerbang'),
    ('clinic_private', 'fu_hari'),
    ('clinic_private', 'fu_kand_grooming'),
    ('clinic_private', 'fu_kand_petshop'),
    ('clinic_private', 'fu_kand_vaksin'),
    ('clinic_private', 'fu_kandidat'),
    ('clinic_private', 'fu_level'),
    ('clinic_private', 'fu_mask'),
    ('clinic_private', 'fu_naskah'),
    ('clinic_private', 'fu_nomor_penuh'),
    ('clinic_private', 'fu_pelanggan_ok'),
    ('clinic_private', 'fu_peran'),
    ('clinic_private', 'fu_pilih'),
    ('clinic_private', 'fu_render'),
    ('clinic_private', 'fu_set_izin'),
    ('clinic_private', 'fu_tutup_karena_stop'),
    ('clinic_private', 'fu_user_cabang'),
    ('clinic_private', 'fu_wajib_aktif'),
    ('public', 'followup_ambil'),
    ('public', 'followup_atur'),
    ('public', 'followup_aturan_set'),
    ('public', 'followup_audit_daftar'),
    ('public', 'followup_buat_kasus'),
    ('public', 'followup_buka_kartu'),
    ('public', 'followup_cabang_atur'),
    ('public', 'followup_cari_pelanggan'),
    ('public', 'followup_catat_aksi'),
    ('public', 'followup_catat_kontak'),
    ('public', 'followup_daftar_kerja'),
    ('public', 'followup_ekspor'),
    ('public', 'followup_izin_daftar'),
    ('public', 'followup_izin_set'),
    ('public', 'followup_konfigurasi'),
    ('public', 'followup_petugas_atur'),
    ('public', 'followup_ringkasan'),
    ('public', 'followup_sinkron_datang'),
    ('public', 'followup_status'),
    ('public', 'followup_template_lama'),
    ('public', 'followup_template_pratinjau'),
    ('public', 'followup_template_riwayat_daftar'),
    ('public', 'followup_template_simpan'),
    ('public', 'followup_tugaskan'),
    ('public', 'fu_guard_izin'),
    ('public', 'fu_guard_jejak'),
    ('public', 'fu_guard_kasus'),
    ('public', 'fu_guard_jejak'), ('public', 'fu_guard_izin'), ('public', 'fu_guard_kasus'))
  loop execute 'drop function ' || f.sig; end loop;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where (n.nspname = 'public' and (p.proname like 'followup\_%' or p.proname like 'fu\_guard\_%')) or (n.nspname = 'clinic_private' and p.proname like 'fu\_%'))
     or exists (select 1 from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname like 'followup\_%') then
    raise exception 'FU_ROLLBACK: masih ada objek pipeline setelah rollback';
  end if;
end $rb$;
commit;
