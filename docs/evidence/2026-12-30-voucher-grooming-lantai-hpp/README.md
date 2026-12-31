# Voucher grooming loyalti hanya memotong baris grooming (lantai HPP)

**Masalah.** Kunjungan `c20dc881` (Panduraya, 30 Des 2026): grooming Rp90.000 ditebus voucher `LYLV-*`, tetapi Coatex (Rp8.000/tab, HPP 5.348) dan Anthel Cat (Rp18.000, HPP 11.543) ditolak
`PRICE_BELOW_HPP` dengan minimum Rp8.691 dan Rp18.758. Lantai harga membagi seluruh diskon nota ke semua baris (rasio 234.000/144.000 = 1,625). Kasir petshop memakai rumus yang sama.

**Perbaikan.**

| Tempat | Perubahan |
|---|---|
| `clinic_private.lg_baris_voucher(sumber, dokumen)` | baru, privat; baris + nilai yang ditebus, dihitung dengan pengelompok yang sama dengan buku besar loyalti |
| `clinic_private.assert_invoice_price_floor` | potongan voucher loyalti dibebankan ke baris itu (atau ke paketnya); sisa diskon tetap dibagi menurut porsi |
| `public.cashier_post_stock_atomic` | sama; `below_hpp_loss` (obral Owner) ikut tidak lagi memuat porsi voucher |
| `src/lib/cashier-price-floor.ts` + `checkout.ts`, `KasirClient.tsx`, `pos/transaksi/actions.ts` | cermin aturan yang sama di aplikasi |

Tidak berubah: total, diskon, jurnal, HPP, stok, buku besar loyalti, dan setiap nota tanpa kode loyalti. Layar klinik (`PembayaranForm`, `InpatientCashier`) hanya menampilkan pesan database.

**Bukti (PostgreSQL 17 lokal, rantai migrasi penuh; md5 kedua fungsi lama sama dengan yang terpasang di produksi saat diperiksa 30 Des 2026).**

- `python3 -I scripts/test-voucher-grooming-lantai-postgres.py --all`
- RED tanpa migrasi: kasus nyata ditolak dengan angka yang persis sama (8.691 dan 18.758); kasir petshop juga menolak.
- GREEN: 56 kasus, termasuk 400 nota acak yang dibandingkan dengan hitungan mandiri. 9 suite tetangga memberi keluaran yang sama dengan dan tanpa migrasi.
- 15 mutan semuanya terbunuh. `ROLLBACK.sql` mengembalikan kedua fungsi persis.
- Dicoba juga bersama migrasi PR #745, #747, #750 (sebelum dan sesudah) dan di atas #730.

**Perlu diketahui (tidak diubah di sini).**

- Refund per baris (`clinic_refund_quote`, `clinic_refund_apply`, `sales_refund_quote`, `return_record_post_base`, `ClinicRefundPanel.tsx`) masih memakai rasio total/subtotal: obat pada nota bervoucher dikembalikan kurang, grooming gratis bernilai lebih dari nol.
- Komisi dan laporan Penjualan per Tenaga Penjual (`alokasi-potongan.ts`) masih membagi voucher ke semua baris.
- Bendera "di bawah HPP" pada koreksi racikan/BMHP Owner sesudah tagihan memakai rumus lama; hanya informasi, tidak menolak.
- Jurnal penjualan mencatat diskon di tingkat nota, jadi tidak ada pembagian per baris yang salah di pembukuan.
- Baris promo berizin di bawah modal + voucher grooming kini lolos di server dan database (voucher tidak menyentuh baris itu). Layar `/kasir` masih menahan gabungan itu.
- Paket klinik yang berisi grooming yang ditebus menanggung seluruh voucher, jadi paket dengan harga obat di bawah HPP bisa ditolak walau dulu tertutup baris lain.

**Pemasangan.** (1) Cocokkan jangkar: migrasi berhenti sendiri bila fungsi berbeda. (2) Pasang migrasi dalam satu transaksi. (3) Gabungkan aplikasi. Urutan bebas; klinik sembuh begitu migrasi terpasang, kasir petshop perlu keduanya.
Nomor `20261231650000` di atas nomor tertinggi produksi saat ini (`20261231600000`) dan di bawah #745/#747/#730/#750; bila salah satunya terpasang lebih dulu, naikkan nomor ini.
