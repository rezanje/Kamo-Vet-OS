# Grooming Loyalti: kartu mulai dari 0 setelah gratis ditebus

Keputusan Andri, 29 Des 2026: "harusnya dimulai lagi dari 0 aja".

## Aturan
- Saat kode voucher ditebus, semua nota pemilik yang sudah ada di buku besar ditutup permanen. Batal penerimaan, bayar ulang, koreksi baris, atau terbit ulang nota lama tidak menghidupkan stempelnya lagi.
- Yang tetap menghitung: grooming yang dibayar sesudah tebus, dan hewan lain yang dibayar di nota gratis yang sama (juga bila nota gratis itu dikoreksi atau diterbitkan ulang).
- Voucher lain yang sudah terbit sebelum tebus tidak hilang. Jumlah stempel penopangnya dicatat per nota saat tebus, jadi nota penopang yang dikoreksi atau dibayar ulang tetap membawa jatahnya dan voucher pengganti terbit seperti biasa. Bila satu nota penopang di-void, empat stempel lainnya tetap di kartu.
- Penutupan tetap berlaku saat penerimaan nota gratis dibatalkan dan belum dibayar ulang. Void nota gratis mengembalikan stempel dan kodenya.
- Hanya untuk tebus yang dicatat sesudah migrasi. Migrasi tidak menulis data lama; tebus lama tetap memakai aturan lama walau notanya dikoreksi.

Cara: potret penutupan disimpan saat tebus di `loyalti_grooming_reset`, dengan kunci nota asal, bukan id peristiwa, id baris, atau jam. Nota asal ditelusuri lewat dua rantai: terbit ulang klinik (`invoices.reissued_from`) dan Ubah transaksi petshop (`sale_edits`). Dua simulasi kartu membaca satu fungsi bersama, `lg_tutup`.

## Batas yang diketahui
- Pemilik dengan dua voucher: menebus voucher kedua juga menutup stempel yang terkumpul sejak voucher pertama ditebus.
- Nota atau struk lama yang dibatalkan total lalu dibuat baru dari nol (bukan Terbit ulang atau Ubah transaksi) dianggap baru, jadi menghitung bila dibayar sesudah tebus (K1111).
- Batal penerimaan struk petshop tidak mengubah kartu, juga sebelum dibayar ulang. Ini aturan lama yang tidak diubah.
- Struk yang menopang voucher yang sudah ditebus dapat diubah, tetapi sesudah itu struk gratisnya tidak bisa diubah lagi (`LG_VOUCHER_STEMPEL_GUGUR`, aturan lama). Kartu tidak berubah.
- Nota yang dibayar sebelum tebus, dibatalkan penerimaannya, lalu dibayar ulang sesudah tebus tetap tergolong kartu lama.
- Bila Owner sendiri membatalkan voucher kedua, lima stempelnya bebas dan sistem menerbitkan kode pengganti. Ini aturan lama yang tidak diubah.

## Perbaikan setelah review independen
| Temuan | Sebelum | Sekarang | Uji |
|---|---|---|---|
| 1. Voucher kedua hangus saat nota penopangnya dikoreksi, dibayar ulang, atau di-void | 0/0/1, tanpa voucher | 5/0/1, voucher pengganti terbit | K101-K154 |
| 2. Nota gratis diterbitkan ulang menghapus stempel berbayar | 3/3/1 menjadi 1/1/1 | tetap 3/3/1, juga dua lapis | K201-K207 |
| 3. Koreksi atau terbit ulang nota lama menghidupkan stempel tertutup | 4/4/1 | tetap 0/0/1 | K301-K312 |
| 4. Nota gratis dibatalkan penerimaannya lalu dibayar ulang menerbitkan voucher baru | 6/1/1 | tetap 2/2/1 | K401-K406 |
| 5. Tebus petshop tidak diuji | mutan hidup | mutan mati | K501-K504 |
| 6. Struk gratis petshop diubah (Ubah transaksi) menghapus stempel berbayar | 3/3/1 menjadi 1/1/1 | tetap 3/3/1, juga tiga lapis | K1001-K1007 |
| 7. Struk petshop lama yang tertutup diubah menghidupkan stempelnya | 0/0/1 menjadi 4/4/1 | tetap 0/0/1 | K1010-K1015 |
| 8. Struk penopang voucher kedua diubah menambah jatah | 6/1/1 | tetap 5/0/1 | K1020-K1026 |

## Jalur yang membuat id dokumen baru
Ditelusuri dari semua fungsi yang menulis `sales` dan `invoices` pada rantai migrasi:

| Jalur | Id dokumen | Perlakuan |
|---|---|---|
| Ubah transaksi petshop (`edit_posted_pos_sale`) | baru, tercatat di `sale_edits` | ikut nota asal |
| Terbit ulang klinik (`clinic_void_reissue_invoice`) | baru, tercatat di `reissued_from` | ikut nota asal |
| Batal penerimaan, bayar ulang, koreksi baris, koreksi tindakan setelah bayar, ubah pembayaran | tetap | tidak berubah |
| Retur petshop, refund klinik | tetap | hanya stempel baris itu yang gugur |
| Pembatalan resmi lalu jual atau tagih lagi | baru, tanpa hubungan | dianggap grooming baru |
| Pesanan online | baru | grooming baru, tidak bisa diubah |

Uji K1101-K1130 menjalankan jalur ini lewat RPC nyata, kecuali ubah pembayaran (memanggil batal penerimaan lalu bayar ulang) dan pesanan online.

Uji acak: K901 menjalankan 110 siklus koreksi klinik, K1201 menjalankan 90 langkah Ubah transaksi dan batal penerimaan petshop. Kartu dan jumlah voucher yang bisa ditebus tidak boleh berubah.

## Berkas
- `supabase/migrations/20261231700000_lg_reset_setelah_tebus.sql`: tabel penanda, pemicu, fungsi pembantu, dan tambalan berjangkar pada `lg_kolam` dan `lg_segmen_kartu`.
- `ROLLBACK.sql`: mengembalikan definisi lama; stempel yang tertutup hidup lagi.
- `scripts/lg-reset-pembersihan.py`: pembuat berkas pembersihan tebus lama (varian B, keputusan Andri) dan berkas opsional terpisah untuk tebus hasil impor. Tidak tersambung ke basis data.

## Uji
`python3 -I scripts/test-lg-reset-tebus-postgres.py --pg-bin DIR [--baseline | --speed | --digest | --rollback | --conc | --cleanup | --neighbours | --mutations | --urutan --lain BERKAS | --seeds S1,S2]`

`supabase/tests/grooming_loyalti_e2e.sql`: hanya invarian I7 di dalam uji acak X1101 yang ditulis ulang, karena rumus lamanya (`kartu = stempel - ditebus x 5`) adalah aturan yang diganti. Model barunya memakai catatan uji sendiri tentang sisa stempel sebelum setiap tebus, bukan membaca tabel penanda.

## Layar
Tidak perlu perubahan aplikasi: CRM, kasir, dan pembayaran klinik menampilkan angka dari RPC dan tidak menghitung stempel sendiri.

## Hasil (29 Des 2026, PostgreSQL 17 native, data fiktif)
- Suite tetap: 62 + 99 asersi lulus. Tanpa migrasi, dan pada versi PR sebelum perbaikan petshop, kasus K10 gagal.
- Uji acak: K901, K902, K1201, K1202 lulus dengan benih bawaan. Benih tambahan dijalankan dengan `--seeds`.
- Mutan: 42 dari 42 mati oleh asersi suite, termasuk empat mutan baru untuk rantai `sale_edits` (M40-M43).
- Balapan dua sesi 28/28, termasuk Ubah transaksi bersamaan dengan tebus (dua arah). Rollback 5/5, digest 2/2, pembersihan 36/36.
- Suite lama (unit, e2e, r6, gabung, segmen, flag mati): tidak ada kegagalan baru. 32 asersi unit dan 1 asersi segmen sudah gagal tanpa migrasi ini.
- Urutan pasang dengan migrasi PR #744, #746, #747, #748: sebelum maupun sesudah, terpasang dan skema akhirnya identik.
