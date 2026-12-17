-- ROLLBACK migrasi 20261226150000_snapshot_nilai_stok_harian.sql (hanya objek baru; tidak ada objek lama yang diubah).
-- Menghapus SEMUA snapshot yang sudah terkumpul. Hentikan jadwal harian (cron) lebih dulu.
begin;
drop function if exists public.laporan_nilai_persediaan_rinci(date, uuid);
drop function if exists public.laporan_nilai_persediaan(date, uuid);
drop function if exists public.snapshot_nilai_stok_taksir(date, date);
drop function if exists public.snapshot_nilai_stok_manual();
drop function if exists public.snapshot_nilai_stok(date, text);
drop function if exists public.snapshot_nilai_stok_inti(date, text, timestamptz);
drop table if exists public.stock_value_snapshots;
drop table if exists public.stock_value_snapshot_runs;
drop function if exists public.guard_stock_value_snapshot();
commit;
