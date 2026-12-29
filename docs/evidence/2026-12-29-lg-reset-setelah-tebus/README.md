# Grooming Loyalti: kartu mulai dari 0 setelah gratis ditebus

Keputusan Andri, 29 Des 2026: "harusnya dimulai lagi dari 0 aja".

## Aturan
- Saat kode voucher ditebus, semua nota pemilik yang sudah ada di buku besar ditutup permanen. Batal penerimaan, bayar ulang, koreksi baris, atau terbit ulang nota lama tidak menghidupkan stempelnya lagi.
- Yang tetap menghitung: grooming yang dibayar sesudah tebus, dan hewan lain yang dibayar di nota gratis yang sama (juga bila nota gratis itu dikoreksi atau diterbitkan ulang).
- Voucher lain yang sudah terbit sebelum tebus tidak hilang. Jumlah stempel penopangnya dicatat per nota saat tebus, jadi nota penopang yang dikoreksi atau dibayar ulang tetap membawa jatahnya dan voucher pengganti terbit seperti biasa. Bila satu nota penopang di-void, empat stempel lainnya tetap di kartu.
- Penutupan tetap berlaku saat penerimaan nota gratis dibatalkan dan belum dibayar ulang. Void nota gratis mengembalikan stempel dan kodenya.
- Hanya untuk tebus yang dicatat sesudah migrasi. Migrasi tidak menulis data lama; tebus lama tetap memakai aturan lama walau notanya dikoreksi.

Cara: potret penutupan disimpan saat tebus di `loyalti_grooming_reset`, dengan kunci nota asal (ujung rantai `reissued_from`), bukan id peristiwa, id baris, atau jam. Dua simulasi kartu membaca satu fungsi bersama, `lg_tutup`.

## Batas yang diketahui
- Pemilik dengan dua voucher: menebus voucher kedua juga menutup stempel yang terkumpul sejak voucher pertama ditebus.
- Nota lama yang dibatalkan total lalu dibuat baru dari nol (bukan terbit ulang) dianggap nota baru, jadi menghitung bila dibayar sesudah tebus.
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

Uji acak K901: 110 siklus koreksi pada nota mana pun, kartu dan jumlah voucher yang bisa ditebus tidak boleh berubah.

## Berkas
- `supabase/migrations/20261231700000_lg_reset_setelah_tebus.sql`: tabel penanda, pemicu, fungsi pembantu, dan tambalan berjangkar pada `lg_kolam` dan `lg_segmen_kartu`.
- `ROLLBACK.sql`: mengembalikan definisi lama; stempel yang tertutup hidup lagi.
- `scripts/lg-reset-pembersihan.py`: pembuat berkas pembersihan tebus lama (varian B, keputusan Andri) dan berkas opsional terpisah untuk tebus hasil impor. Tidak tersambung ke basis data.

## Uji
`python3 -I scripts/test-lg-reset-tebus-postgres.py --pg-bin DIR [--baseline | --speed | --digest | --rollback | --conc | --cleanup | --neighbours | --mutations]`

`supabase/tests/grooming_loyalti_e2e.sql`: hanya invarian I7 di dalam uji acak X1101 yang ditulis ulang, karena rumus lamanya (`kartu = stempel - ditebus x 5`) adalah aturan yang diganti. Model barunya memakai catatan uji sendiri tentang sisa stempel sebelum setiap tebus, bukan membaca tabel penanda.

## Layar
Tidak perlu perubahan aplikasi: CRM, kasir, dan pembayaran klinik menampilkan angka dari RPC dan tidak menghitung stempel sendiri.

## Hasil (29 Des 2026, PostgreSQL 17 native, data fiktif)
Putaran resmi sedang dijalankan.
