-- Poin didapat beda petshop & klinik (permintaan Andaru, disetujui Reza 26 Des 2026).
--
-- Persen dari nilai transaksi; 1 poin tetap = Rp1. Bawaan 0,1% = perilaku lama (Rp1.000 = 1 poin),
-- jadi memasang migrasi ini tidak mengubah poin siapa pun. Angkanya diganti dari layar
-- Pengaturan > Konfigurasi loyalty. Batas 20% menahan salah ketik (25 alih-alih 2,5).
alter table public.tier_settings
  add column if not exists poin_petshop_persen numeric(5,2) not null default 0.10
    check (poin_petshop_persen between 0 and 20),
  add column if not exists poin_klinik_persen numeric(5,2) not null default 0.10
    check (poin_klinik_persen between 0 and 20);

comment on column public.tier_settings.poin_petshop_persen is 'Poin didapat di kasir petshop, persen dari nilai transaksi (1 poin = Rp1).';
comment on column public.tier_settings.poin_klinik_persen is 'Poin didapat di pembayaran klinik, persen dari nilai transaksi (1 poin = Rp1).';

-- Golongan pelanggan boleh punya aturan poin sendiri; kosong = ikut persen umum di atas.
-- Tanpa ini, golongan yang dibuat hanya untuk diskon diam-diam kembali ke Rp1.000 = 1 poin.
alter table public.customer_categories alter column rupiah_per_poin drop not null;
alter table public.customer_categories alter column rupiah_per_poin drop default;
update public.customer_categories set rupiah_per_poin = null where rupiah_per_poin = 1000;
comment on column public.customer_categories.rupiah_per_poin is
  'Belanja sebesar ini menghasilkan 1 poin (petshop & klinik). Kosong = ikut persen umum di tier_settings.';
