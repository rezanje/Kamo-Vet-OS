# Metode bayar klinik tanpa bawaan "Tunai" (29 Nov 2026)

Permintaan Mas Aldi (grup WA Kamo ERP Dev, 29 Nov 11.42 WIB): "di klinik payment defaultnya masih tunai yah. Belum kosong kayak di
petshop. Minta semua payment metode defaultnya kosong mas biar ga pada salah ke default tunai."

## Yang berubah (klinik saja; petshop tidak disentuh)

| Alur | Sebelum | Sesudah |
|---|---|---|
| Bayar rawat jalan (`PembayaranForm`) | Tunai terpilih; bagian campuran Tunai + Transfer | Kosong; bagian campuran kosong. **Simpan** dan **Bayar & Selesai** mati + pesan "Pilih metode pembayaran dulu." sampai dipilih. Jumlah bayar tidak lagi terisi otomatis sebelum metode dipilih |
| Koreksi tagihan (mode ubah) | metode tersimpan, cadangan Tunai | metode tersimpan, cadangan kosong (data Production: tidak ada invoice tanpa metode) |
| Bayar rombongan (`LunasiRombonganForm`) | Tunai | Kosong; tombol bayar mati + pesan; draf lama tanpa metode tetap bisa dipulihkan |
| Pelunasan DP/Belum Lunas (`PelunasanTagihanForm`) | baris 1 Tunai, baris tambahan Transfer | Semua baris kosong ("— Pilih metode —"); tombol mati + pesan |
| Kasir rawat inap / deposit (`SimpanBayarForm`) | Tunai; bagian tambahan otomatis metode lain | Kosong; begitu ada nominal, simpan/bayar mati sampai metode dipilih. **Simpan tanpa uang (bayar nanti) tetap boleh tanpa metode** |
| Terima pembayaran rawat inap (`TerimaPembayaranForm`) | baris 1 Tunai, tambahan Transfer | Kosong; tombol mati + pesan |
| Pengeluaran klinik (`TambahPengeluaran`) | Tunai | "— Pilih metode —", wajib diisi |
| Refund klinik | sudah kosong | tetap |
| Koreksi metode Tunai↔Transfer | tukar dua arah (bukan bawaan) | tetap |

Server: aksi bayar rawat jalan & rombongan tidak lagi menebak `"Tunai"` bila kolom metode tidak terkirim; metode kosong ditolak
dengan "Pilih metode pembayaran dulu. Belum ada yang tersimpan." sebelum RPC apa pun (`pesanMetodeBayarTidakSah`).

Database — `supabase/migrations/20261220100000_klinik_metode_bayar_tanpa_bawaan.sql`: `invoice_payments.metode` kehilangan
`DEFAULT 'Tunai'` (tetap NOT NULL). Semua fungsi database klinik yang menulis tabel itu sudah menyebut metode secara eksplisit
(diperiksa di Production); tidak ada fungsi yang mengisi Tunai sendiri bila metode kosong. `sales`/`expenses` (petshop) tidak diubah.

Catatan: invoice tahap rawat inap yang diterbitkan "Tagih sekarang" (belum dibayar, uang 0) masih membawa label metode Tunai di
kepala invoice karena `clinic_post_invoice` mewajibkan metode sah. Tidak ada uang yang dibukukan dari label itu; uangnya diterima
lewat Terima pembayaran yang kini wajib memilih metode.

## Tes
- `scripts/test-klinik-metode-tanpa-bawaan-postgres.py` — rantai migrasi dari nol: bawaan hilang & tetap wajib, tulis tanpa metode
  ditolak, metode eksplisit tetap bisa, bawaan petshop tidak berubah. GREEN lulus; `--baseline` gagal seperti seharusnya.
- Vitest: tes baru "mulai tanpa metode" di form bayar rawat jalan, rawat inap (kasir + terima pembayaran), pelunasan, aksi server
  (kosong / tidak terkirim ditolak tanpa RPC, rombongan); tes lama disesuaikan memilih metode eksplisit. Seluruh suite 10.768 lulus.
- `tsc`, ESLint (file diubah; 1 peringatan lama `<img>`), `next build` lulus.
