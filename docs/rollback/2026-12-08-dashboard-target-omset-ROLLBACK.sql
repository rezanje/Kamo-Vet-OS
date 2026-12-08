-- ROLLBACK DASHBOARD-TARGET-OMSET (migrasi 20261225400000_dashboard_target_omset.sql).
-- Migrasi itu hanya MEMBUAT satu fungsi baca baru (public.dashboard_target_omset(date)); tidak ada fungsi/tabel/kebijakan/data lain yang diubah.
-- Rollback = menghapus fungsi itu. Aplikasi (kartu Target Omset) menyembunyikan kartu bila fungsi tidak ada, jadi Dashboard tetap jalan.
-- Jalankan dalam SATU transaksi: begin; <file ini>; commit;
-- Bila baris pelacakan migrasi ikut dibatalkan: delete from supabase_migrations.schema_migrations where version = '20261225400000';
set local lock_timeout = '10s';
drop function if exists public.dashboard_target_omset(date);
notify pgrst, 'reload schema';
