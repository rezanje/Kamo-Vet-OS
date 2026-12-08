-- ROLLBACK LG-KLINIK-LENCANA (migrasi 20261225600000_lg_klinik_lencana.sql).
-- Migrasi itu hanya MEMBUAT satu fungsi baca baru (public.loyalti_grooming_lencana(uuid[])); tidak ada fungsi/tabel/kebijakan/data lain yang diubah.
-- Rollback = menghapus fungsi itu. Aplikasi (lencana di Antrian klinik) menganggap fungsi yang tidak ada (PGRST202) sebagai "tidak ada lencana", jadi layar tetap jalan.
-- Jalankan dalam SATU transaksi: begin; <file ini>; commit;
-- Bila baris pelacakan migrasi ikut dibatalkan: delete from supabase_migrations.schema_migrations where version = '20261225600000';
set local lock_timeout = '10s';
drop function if exists public.loyalti_grooming_lencana(uuid[]);
notify pgrst, 'reload schema';
