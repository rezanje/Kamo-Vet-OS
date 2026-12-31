-- Potongan bolos bisa prorata: gaji pokok periode itu dibagi hari kerja karyawan, bukan hanya nominal tetap.
-- Hanya menambah satu kolom. Bawaan 'nominal' = perilaku lama, jadi hitungan tidak berubah sampai OWNER memilih
-- prorata di Pengaturan > Aturan gaji. Slip yang sudah tersimpan tidak disentuh.
set lock_timeout = '5s';

alter table public.payroll_settings
  add column if not exists bolos_cara text not null default 'nominal'
  constraint payroll_settings_bolos_cara_check check (bolos_cara in ('nominal', 'prorata'));

comment on column public.payroll_settings.bolos_cara is
  'nominal = bolos_per_hari rupiah per hari; prorata = gaji pokok periode / hari kerja karyawan (bolos_per_hari diabaikan).';

notify pgrst, 'reload schema';
