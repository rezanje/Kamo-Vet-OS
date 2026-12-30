# To-do dari rekaman rapat ERP (diterima 25 Des 2026)

Sumber: dua rekaman, total ±72 menit. Bagian 1 = gaji, absen, WhatsApp. Bagian 2 = AI agent dan server.
Status dicocokkan dengan aplikasi versi rilis terakhir (22 Des) dan pekerjaan yang masih antre, per 25 Des 2026.
Isi data asli di aplikasi tidak dibuka, jadi yang bergantung ke situ ditandai "perlu dicek".

**Arti status**
- ✅ Sudah = sudah ada di aplikasi yang dipakai tim
- 🟡 Jadi, belum live = sudah dibuat, menunggu izin rilis Reza
- 🟠 Sebagian = ada dasarnya, masih ada yang kurang
- ⬜ Belum = belum dikerjakan

| Bagian | ✅ | 🟡 | 🟠 | ⬜ |
|---|---|---|---|---|
| A. Gaji | 2 | 8 | 3 | 1 |
| B. Absen & tampilan HR | 1 | 0 | 1 | 2 |
| C. WhatsApp | 2 | 0 | 1 | 2 |
| D. AI agent | 0 | 0 | 1 | 7 |
| E. Server & biaya | 2 | 0 | 0 | 4 |
| **Total 37** | **7** | **8** | **6** | **16** |

---

## A. Gaji

| No | Permintaan | Status | Catatan / langkah berikutnya | Nunggu |
|---|---|---|---|---|
| A1 | Template slip per jabatan, kolom pendapatan & potongan, gaji pokok terkunci, lembur otomatis | 🟡 | Versi dasar sudah live. Versi mirip GajiHub sudah jadi dan sudah diuji dengan data UJI | Izin rilis |
| A2 | Isian manual per bulan bisa diedit di payroll, dengan rincian per komponen | 🟡 | Satu paket dengan A1 | Izin rilis |
| A3 | Setelah dibayar, slip terkunci. Lembur yang terlewat masuk bulan depan | 🟡 | Kuncinya jadi. Lembur susulan diketik manual di bulan berikutnya | Izin rilis |
| A4 | Kode template tidak membingungkan | 🟡 | Kode dibuat otomatis | Izin rilis |
| A5 | Menu cukup "Slip gaji" dan "Payroll", komponen bisa dicari dengan mengetik | 🟡 | Satu paket dengan A1 | Izin rilis |
| A6 | Tambah komponen di template langsung berlaku ke semua karyawan, tanpa sambung ulang satu-satu. Bulan yang terkunci tidak berubah | 🟡 | Satu paket dengan A1 | Izin rilis |
| A7 | Denda telat per 5 menit Rp10 ribu, maksimal Rp100 ribu | ✅ | Aturannya bisa diisi di Pengaturan > Aturan gaji. Perlu dicek apakah angkanya sudah diisi | Owner KAMO |
| A8 | Insentif dokter otomatis masuk slip | ✅ | Live 22 Des. Belum dicocokkan dengan hitungan manual Finance | Finance |
| A9 | Insentif kepala toko: % omzet dengan syarat | 🟠 | Komponen % omzet sudah ada. Syaratnya belum jelas, jadi belum bisa dibilang cocok | Aturan tertulis dari HR |
| A10 | Insentif grooming per ekor, beda kucing/anjing dan berat. Diatur di menu insentif terpisah, lalu dipilih di slip | 🟠 | Komisi nominal per layanan sudah ada dan otomatis masuk gaji. Belum ada: menu insentif yang dipilih dari slip. Beda berat hanya bisa bila layanannya dipisah per berat | Daftar tarif dari HR |
| A11 | **Uang duduk dokter** nominal tetap per shift dan cabang. Shift tak terdaftar, jadwal salah, atau lokasi beda = tidak dapat | 🟡 | Sudah dibuat di versi uji: nominal per shift dan cabang. Hadir yang tidak dibayar diperingatkan di slip | Daftar shift + tarif per dokter |
| A12 | Uang kerajinan: hadir penuh tanpa telat = Rp100 ribu otomatis | 🟡 | Sudah dibuat di versi uji (pilihan "Hadir penuh"). Sementara cuti, izin, dan sakit dihitung tidak hadir | Konfirmasi HR soal cuti/sakit |
| A13 | Impor Excel: gaji per karyawan, jatah cuti, tanggal masuk | 🟠 | Format Excel-nya sudah ada (`docs/2026-12-22-slip-gaji/Template-Data-Gaji-KAMO.xlsx`). Impor karyawan yang live belum memuat gaji | Data dari HR |
| A14 | Reza coba GajiHub langsung untuk menyamakan | ⬜ | Tidak wajib lagi: screenshot dan rekaman sudah cukup. Berguna untuk mencocokkan tampilan pajak | Login dari HR |

## B. Absen & tampilan HR

| No | Permintaan | Status | Catatan / langkah berikutnya | Nunggu |
|---|---|---|---|---|
| B1 | Cuti, lembur, kasbon, reimburse tersedia | ✅ | Tinggal disamakan tampilannya (lihat B4) | – |
| B2 | Titik lokasi absen tiap cabang | 🟠 | Catatan 19 Des: 17 dari 23 cabang aktif sudah terisi. Belum: B2C (online), DC, Hpy Pets Clinic Pejuang, Bantarkemang, Loji, Muara. Fitur pilih titik di peta sudah jadi, belum live | Titik Maps dari cabang + izin rilis |
| B3 | Absen: cek lokasi dulu (cabang apa, berapa meter), baru foto | ⬜ | Sekarang masih foto dulu, baru lokasi. Keluhan di rapat benar | Izin kerja |
| B4 | Tulisan terlalu kecil, menu karyawan membingungkan (lembur, kasbon), ikut gaya GajiHub | ⬜ | Tulisan di halaman karyawan memang kecil. Versi uji baru merapikan halaman gaji | Izin kerja |

## C. WhatsApp

| No | Permintaan | Status | Catatan / langkah berikutnya | Nunggu |
|---|---|---|---|---|
| C1 | Tiap cabang bisa pakai nomor WA sendiri | ✅ | Layarnya live 14 Des, tombol kirim tes live 18 Des. Menurut rapat baru satu nomor (office) yang dicoba | Cabang uji berikutnya |
| C2 | Pengingat tagihan lewat WA | ✅ | Sudah tersambung. Saklar, aturan, isi pesan, dan rekening diisi dari layar. Perlu dicek apakah sudah dinyalakan | Finance |
| C3 | Pengingat ulang tahun, vaksin, grooming: datanya dan isi pesannya dari mana | 🟠 | Datanya dari data pelanggan, anabul, kunjungan, dan jadwal vaksin. **Isi pesannya masih baku, belum bisa diubah dari layar** | Izin kerja |
| C4 | Pipeline follow-up tersambung ke WA Engine | ⬜ | Benar belum tersambung. Sekarang staf klik satu-satu lewat WhatsApp biasa. Pengamannya (antrean kirim, jeda, batas harian, daftar STOP) sudah dibuat tapi belum live. Itu perlu naik dulu | Izin rilis pengaman |
| C5 | Skema pemakaian WA: masuk ke menu mana, data dan pesan dari mana | ⬜ | Dijanjikan Reza di rapat. Bahannya sudah ada di C1–C4 | Reza/developer |

Temuan tambahan (tidak dibahas di rapat): struk WA dari akun kasir belum bisa terkirim. Perbaikannya ada di paket pengaman C4.

## D. AI agent (target mulai Januari, setelah HR beres)

| No | Permintaan | Status | Catatan / langkah berikutnya | Nunggu |
|---|---|---|---|---|
| D1 | Kuesioner kebutuhan untuk GM dan tim | ⬜ | Dijanjikan Reza di rapat. **Langkah pertama untuk semua butir D** | Reza |
| D2 | Skema + penawaran harga dari hasil kuesioner | ⬜ | Setelah D1 | Jawaban D1 |
| D3 | Satu agent utama untuk GM + agent per divisi (Finance, Marketing, Operating & Sales, HRGA), hak akses dibatasi, wajib izin sebelum mengubah data | ⬜ | Setelah D2 | Persetujuan penawaran |
| D4 | Ringkasan tiap cabang jam 7 pagi | ⬜ | Calon tahap pertama karena hanya membaca data | D3 |
| D5 | Audit dan pengingat harian: keanehan data, stok harus order | 🟠 | Alert operasional dan laporan stok harus order sudah ada di ERP. Yang belum: dikirim otomatis tiap hari oleh AI | D3 |
| D6 | AI follow-up pelanggan: cek yang berhenti beli padahal stok ada, balas chat, tandai batal, teruskan pesanan ke toko | ⬜ | Bergantung pada C4 | C4 + D3 |
| D7 | AI untuk iklan Meta/Shopee dan jadwal posting Instagram | ⬜ | Tetap perlu persetujuan orang sebelum tayang | D3 |
| D8 | GM pasang aplikasi Claude di laptop, nanti disambungkan ke agent | ⬜ | Bisa dipasang duluan, sambungannya menyusul | GM |

## E. Server & biaya

| No | Permintaan | Status | Catatan / langkah berikutnya | Nunggu |
|---|---|---|---|---|
| E1 | Rilis dibatasi dua kali sehari untuk menekan biaya | ✅ | Berlaku sejak 9 Des | – |
| E2 | Kapasitas database dinaikkan setelah sempat down | ✅ | Menurut Reza di rapat, tidak dicek ulang | – |
| E3 | Sewa server khusus KAMO | ⬜ | Di rapat disebut contoh ±Rp2 jutaan per tahun. Ukuran dan harga untuk KAMO belum dihitung | Keputusan KAMO |
| E4 | Pindahkan WA Engine dari server bersama ke server KAMO | ⬜ | Risikonya nyata: kalau server bersama penuh, WA KAMO ikut mati | E3 |
| E5 | Pindahkan ERP dan database ke server KAMO | ⬜ | Jangan digabung dengan E4. Backup, keamanan, dan penjagaan 24 jam jadi tanggung jawab sendiri. Perlu uji salinan dan cara balik kalau gagal | Keputusan KAMO + rencana |
| E6 | Rapat lanjutan jam 13.00 untuk menutup proyek ERP | ⬜ | Rekamannya tidak ada, jadi hasilnya belum diketahui | Kabar dari Reza |

---

## Urutan yang disarankan

1. **Beresin gaji dulu**: rilis paket A1–A6, A11, A12. Sambil jalan, minta data A9, A10, A11, A13 ke HR.
2. **Keluhan harian karyawan**: B3 urutan absen, B4 tulisan dan menu, B2 sisa titik cabang.
3. **WhatsApp**: C5 skema, naikkan pengaman, baru C4 dan C3.
4. **Januari**: D1 kuesioner, D2 penawaran, E3 keputusan server, E4 pindahkan WA. E5 paling akhir.

## Yang perlu diminta ke tim KAMO

- [ ] Uang kerajinan: cuti, izin, atau sakit masih dapat atau tidak
- [ ] Excel data gaji, tanggal masuk, dan jatah cuti
- [ ] Daftar shift dokter per cabang + tarif uang duduk (termasuk dokter yang tarifnya beda)
- [ ] Tarif insentif grooming (kucing, anjing per berat) dan syarat insentif kepala toko
- [ ] Titik Maps enam lokasi yang belum terisi
- [ ] Satu cabang untuk uji nomor WA berikutnya

Rekaman diubah jadi teks secara otomatis, jadi ada kata yang bisa salah dengar. Angka tarif perlu dikonfirmasi sebelum dipakai.
