# Grooming Loyalti di layar depan klinik (permintaan Andri, 8 Des 2026)

Sebelumnya status Grooming Loyalti di klinik hanya muncul di layar Pembayaran. Sekarang juga di:

1. **Pendaftaran (`/klinik/registrasi`)**: setelah nomor HP diisi dan cocok dengan SATU pelanggan, di bawah "Pelanggan terdaftar: ..." muncul chip status
   ("Grooming ke-3 dari 6" + "3 grooming lagi sebelum voucher gratis terbit", atau "Voucher grooming gratis tersedia"). Tanpa kode voucher, tanpa riwayat, tanpa tanggal kartu
   (kode hanya di layar Pembayaran). Dibaca lewat RPC `loyalti_grooming_status` (sama dengan layar Pembayaran / CRM); program mati atau gagal baca = tidak ada chip.
2. **Antrian klinik (`/klinik/antrian`)**: lencana kecil di kolom pemilik, HANYA untuk pemilik dengan voucher gratis aktif ("Voucher grooming gratis") atau tinggal 1 grooming
   ("1 grooming lagi → voucher"). Tidak ada lencana untuk pelanggan tanpa stempel atau yang masih jauh, ataupun bila program mati. Satu panggilan RPC untuk semua baris yang tampil
   (hari ini + sisa hari sebelumnya), tidak ada N+1; tab Diarsipkan tidak memakainya.

## Database
Migrasi `20261225600000_lg_klinik_lencana.sql`: SATU fungsi baca baru `public.loyalti_grooming_lencana(uuid[]) returns jsonb` (STABLE, SECURITY DEFINER, search_path kosong,
Admin Online ditolak, akun aktif, anon tanpa EXECUTE, batas cabang lewat `user_can_access_branch`, paling banyak 300 pelanggan). Jawaban `{customer_id: "voucher"|"satu"}`.
Tidak menulis dan tidak menyinkronkan (beda dengan `loyalti_grooming_status` yang VOLATILE). Stempel dibaca dari buku besar yang sudah tercatat: tagihan klinik lunas dicatat saat bayar;
tagihan lunas lama yang belum tercatat baru terhitung setelah sinkron (layar Pembayaran/Pendaftaran/CRM atau sinkron massal di CRM > Grooming Loyalti).

## Rollback
`docs/rollback/2026-12-08-lg-klinik-lencana-ROLLBACK.sql` (drop function). Aplikasi menganggap fungsi tidak ada sebagai tidak ada lencana.

## Uji
- `scripts/test-lg-klinik-lencana-postgres.py` (PostgreSQL 17 native): lencana == turunan `loyalti_grooming_status` untuk tiap pengguna x pelanggan, kasus tangan, pagar, mutan, 300 pelanggan.
- vitest: `grooming-loyalti-klinik.test.ts`, `grooming-loyalti-registrasi-action.test.ts`, `registrasi/__tests__/loyalti-chip.test.tsx`, `queue-loyalti.test.tsx`.
