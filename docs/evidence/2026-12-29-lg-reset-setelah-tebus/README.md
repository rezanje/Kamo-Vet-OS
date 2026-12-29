# Grooming Loyalti: kartu mulai dari 0 setelah gratis ditebus

Keputusan Andri, 29 Des 2026: "harusnya dimulai lagi dari 0 aja".

## Aturan
- Saat kode voucher ditebus, semua stempel pemilik yang sudah tercatat sebelum tebus ditutup.
- Yang tetap menghitung: stempel sesudah tebus, dan hewan lain yang dibayar di nota gratis yang sama.
- Voucher kedua yang sudah terbit sebelum tebus tetap berlaku; lima stempelnya tidak dibuang.
- Void nota gratis mengembalikan stempel dan kodenya.
- Koreksi nota gratis tidak memundurkan batas: stempel yang dibayar di antara tebus dan koreksi tidak hilang.
- Hanya untuk tebus yang dicatat sesudah migrasi. Migrasi tidak menulis data lama.

Konsekuensi yang perlu diketahui: bila pemilik memegang dua voucher, menebus voucher kedua juga menutup stempel yang terkumpul sejak voucher pertama ditebus.

## Berkas
- `supabase/migrations/20261231500000_lg_reset_setelah_tebus.sql`: tabel penanda, pemicu, dan tambalan berjangkar pada `lg_kolam` dan `lg_segmen_kartu`.
- `ROLLBACK.sql`: mengembalikan definisi lama; stempel yang tertutup hidup lagi.
- `scripts/lg-reset-pembersihan.py`: pembuat berkas pembersihan tebus lama (varian A dan B). Tidak tersambung ke basis data; menunggu ACC tersendiri.

## Uji
`python3 -I scripts/test-lg-reset-tebus-postgres.py --pg-bin DIR [--baseline | --digest | --rollback | --conc | --cleanup | --neighbours | --mutations]`

## Perubahan pada `supabase/tests/grooming_loyalti_e2e.sql`
Hanya invarian I7 di dalam uji acak X1101. Rumus lama (`kartu = stempel - ditebus x 5`) adalah aturan yang diganti. Rumus baru tetap persamaan persis: kartu = stempel sah sesudah tebus terakhir atau di notanya, ditambah stempel yang menopang voucher aktif yang belum ditebus; tanpa tebus, kartu = semua stempel sah. Tanpa migrasi X1101 gagal, dengan migrasi lulus. Asersi lain tidak diubah.

## Layar
Tidak perlu perubahan aplikasi: CRM, kasir, dan pembayaran klinik menampilkan angka dari RPC dan tidak menghitung stempel sendiri.

## Hasil (29 Des 2026, PostgreSQL 17 native, data fiktif)
- Suite baru 55 lulus, 0 gagal. Tanpa migrasi 38 dari 55 gagal.
- Mutan: 23 dari 23 mati oleh asersi suite.
- Suite lama (unit, e2e, r6, gabung, segmen, matriks flag mati): tidak ada kegagalan baru. 32 asersi unit dan 1 asersi segmen sudah gagal tanpa migrasi ini dan tetap sama.
- Balapan dua sesi 18/18, rollback 5/5, digest skema dan data 2/2, pembersihan data lama 22/22.
