# Payroll ala GajiHub di KAMO ERP

Tanggal kerja: 25 Des 2026. Status: selesai di branch `claude/hopeful-allen-nr543d`, **belum rilis, migrasi belum diterapkan ke database mana pun selain Postgres lokal sekali pakai**.
Sumber: 5 + 16 tangkapan layar GajiHub dan catatan observasi. Catatan itu observasi tampilan, bukan spesifikasi; angka di dalamnya tidak dipakai sebagai aturan.

Tanda: **D** = diamati di referensi, **A** = asumsi tafsir, **K** = butuh keputusan tim, **T** = belum ditiru / belum terverifikasi.

## Prinsip

- Selama pengaturan payroll baru kosong (atau semua saklar mati), hasil hitungan sama persis dengan sebelumnya (ada tesnya).
- `payrolls` tetap buku induk bulanan; jurnal bulanan tetap `source='payroll'`, `source_ref=<periode>`. Slip tidak tetap: `source_ref='run:<uuid>'`.
- Akses halaman: OWNER mengelola, FINANCE melihat dan membayar (sejak `20261230090000`, lihat bagian "Akses Finance"). ADMIN mendapat layar "tanpa akses" dan tidak bisa membaca tabel payroll baru.

## Gap analysis per halaman

| Halaman / alur | Sebelum | Sekarang | Catatan |
|---|---|---|---|
| Dashboard | satu layar hitung + sahkan | D: pita bulan, 3 kartu, tabel per slip, Filter, Cari, Generate, Atur Slip Gaji, Tambah Slip Tidak Tetap, Import, Ekspor | T: indikator "Memperbarui… gagal" dan ikon HP tidak ditiru (artinya tidak terlihat). Golongan nonaktif: datanya belum ada. Tombol "Rekap & Pembayaran" khas KAMO |
| Rincian kelompok slip | tidak ada | D: baris bisa dibuka, pendapatan/potongan, pengali/nominal, tambah manual, catatan, lampiran 10 MB, pecah slip, reset massal, ekspor pro rata/pajak | A: pecah slip = bagian tunai + transfer. Kasbon manual diarahkan ke Pengajuan supaya utangnya tercatat |
| Tambah/ubah slip + komponen | template sederhana | D: tetap/tidak tetap, tanggal mulai, cutoff absensi, dua kartu komponen, modal komponen | Jangka selain 1 bulanan ditolak: absensi, lembur, dan jurnal KAMO bulanan (K). A: tanggal mulai n = n bulan lalu s/d n−1; cutoff = N hari terakhir periode |
| Komponen | nominal tetap, % omzet | D: Tetap, Kehadiran, Output Tetap, Output Berjenjang, Manual | A: berjenjang = satu tarif untuk seluruh output; "full shift" = tidak telat & tidak pulang cepat |
| THR | tidak ada | D: profil, masa kerja minimal, pengali, progresif, pro rata | A: masa kerja diukur pada akhir periode slip |
| Tunjangan Cuti | tidak ada | D (tutorial publik): mulai, besar × basis, kena pajak, kategori pajak | lihat "Tambahan referensi" di bawah |
| Lembur | satu tarif per jam | D: pengaturan per hari/jabatan, pengakuan durasi, Pemerintah, Custom, formula | A: Pemerintah 1–4 dipetakan ke tangga PP 35/2021. T: Pemerintah 5–6, Pagi/Siang/Malam, "Jumlah Tetap per Kriteria" nonaktif |
| Pro Rata | tidak ada | D: profil, promosi, masuk/keluar, hari kerja/kalender/manual | A: tunjangan tidak diprorata; kenaikan gaji dicatat eksplisit |
| Pajak | tidak ada | PPh 21 TER, dipotong dari karyawan | A/K: bentuk aktif belum terlihat (lihat "Tambahan referensi"). PPh atas THR dipotong di slip bulanan bulan yang sama |
| BPJS | tidak ada | D: Kesehatan/Ketenagakerjaan, basis, UMP, pembulatan, pengali per karyawan | Tarif dan batas upah adalah isian awal yang bisa diubah; UMP diisi pengguna |
| Rekening Perusahaan | Kas & Bank | D: kartu rekening | satu sumber dengan Kas & Bank |
| Pembulatan | tidak ada | D: periode, satuan, jenis | selisih tampil sebagai baris slip |
| Pesangon | tidak ada | UP/UPMK/UPH/PKWT + simulasi | D: tiga saklar UP/UPMK/UPH saat Ya. A: cara hitung dan masuk slip. Hanya simulasi, tidak dibayar otomatis |
| Rekap & Pembayaran | halaman lama | dipertahankan, pindah ke `/hris/penggajian/rekap` | tunai dan transfer bisa dari rekening berbeda |

## Tambahan referensi: tutorial publik GajiHub

Dua gambar dari video tutorial resmi ("Fitur Opsi Mulai Tunjangan Cuti" ±0:41, "Fitur Pesangon untuk Karyawan yang Diberhentikan" ±0:46), ditambah FAQ publik gajihub.com. **Ini demo, bukan konfigurasi akun.** Di akun aktual Tunjangan Cuti masih Tidak. Nilai demo (1 kali, Gaji Pokok + Tunjangan Tetap, kena pajak Ya) tidak dijadikan bawaan karena alasan itu. Video tidak ditonton; hanya dua gambar yang diterima.

| Bagian | Terlihat di referensi | KAMO sekarang | Status |
|---|---|---|---|
| Cuti: aktif Ya/Tidak | ada | sama | cocok |
| Cuti: mulai "Sesuai Tanggal Bergabung" | ada, terpilih | ada; masa kerja dihitung dari tanggal bergabung | tampilan cocok, arti = A |
| Cuti: mulai "Tanggal Sama untuk Semua" | ada, isinya tidak dibuka | tampil tapi terkunci | T |
| Cuti: besar × basis | ada | sama | cocok; pilihan basis selain yang terlihat = A |
| Cuti: kena pajak Ya/Tidak | ada | ditambahkan, memengaruhi penghasilan bruto | cocok; dampak hitungan = A |
| Cuti: kategori pajak | satu pilihan terlihat (Honorarium dan Imbalan Lainnya Sejenis) | tampil tapi terkunci, tidak memengaruhi hitungan | T: daftar pilihan dan dampaknya |
| Cuti: masa kerja minimal | tidak terlihat | ada (bawaan 12 bulan) | tambahan KAMO, K |
| Cuti: kapan dibayar, sekali setahun | tidak terlihat | lewat slip tidak tetap; pembayaran dobel belum ditahan sistem | T/K |
| Pesangon: UP, UPMK, UPH | saklar Ya/Tidak; saat Ya tidak ada isian tambahan yang tampak di gambar | sama | cocok |
| Pesangon: Kompensasi PKWT | tidak ada di gambar tutorial, ada di catatan akun | dipertahankan | tutorial mungkin versi lain/terpotong |
| Pesangon: penjelasan ikon "?" UPH | ikon ada, isinya tidak terlihat | kalimat buatan sendiri | A |
| Pesangon: rumus, pengali alasan berhenti, masuk slip | tidak terlihat. FAQ hanya menyebut UPMK diakomodasi untuk karyawan resign | simulasi saja | T |
| Pajak: metode | FAQ: Gross, Gross up, Nett | hanya Gross | **gap**; arti tiap metode tidak dijelaskan di FAQ |
| Pajak: NPWP pemotong; NPWP & status wajib pajak karyawan | disebut FAQ | belum ada NPWP; status PTKP ada | **gap** |
| Pajak: tampilan aktif | belum dibagikan (contoh memuat identitas) | rancangan sendiri | T |

FAQ yang dibaca: [cara mengaktifkan pajak](https://gajihub.com/detail-faq/cara-mengaktifkan-pajak/), [alur PPh 21](https://gajihub.com/detail-faq/bagaimana-alur-pph-21-yang-lengkap/), [pajak karyawan di payroll](https://gajihub.com/detail-faq/bagaimana-cara-menampilkan-pajak-karyawan-di-payroll/), [UPMK karyawan resign](https://gajihub.com/detail-faq/apakah-di-gajihub-mengakomodir-uang-penghargaan-masa-kerja-upmk-pada-karyawan-yang-resign/). Penjelasan tertulis untuk Tunjangan Cuti tidak ditemukan di halaman FAQ yang dibaca.

## Uang duduk per shift dan hadir penuh

Dari rekaman rapat (`docs/meeting-2026-12-25/TODO.md`, A11 dan A12). Tanpa migrasi baru: disimpan di `salary_components.aturan`.
Komponen Berdasarkan Kehadiran sekarang punya pilihan "Dibayar berdasarkan": per hari hadir (perilaku lama), per shift, atau hadir penuh.

| Cara | Aturan | Tanda |
|---|---|---|
| Per shift | nominal tetap per shift **terjadwal**, cukup absen masuk; lama jam absen tidak berpengaruh | D (rekaman) |
| Per shift | shift tak terdaftar, tanpa jadwal, atau cabang lain = tidak dibayar; tanggalnya diperingatkan di slip (tidak menahan pembayaran) bila tidak dibayar komponen per shift mana pun | D, peringatan = tambahan KAMO |
| Per shift | tarif per jam berbeda antar dokter = komponen terpisah; nominal khusus per karyawan/template ditolak | D |
| Per shift | koreksi absen tidak mencatat cabang, jadi dipakai cabang milik shift; shift "semua cabang" + saringan lokasi = tidak dibayar | A |
| Hadir penuh | dibayar sekali bila semua hari kerja di jadwal ada absen masuk dan tidak telat (batas telat ikut Aturan gaji) | D |
| Hadir penuh | cuti, izin, sakit yang disetujui dihitung **tidak hadir**; masuk/berhenti di tengah periode = tidak dibayar | **K** |

HR hanya bisa mengganti nominalnya di slip, bukan pengalinya. Absensi KAMO satu catatan per hari: dua shift terpisah di hari yang sama tidak bisa dibayar dua-duanya, perlu shift full.
Belum terlihat apakah GajiHub punya pilihan khusus hadir penuh; di rekaman hanya disebut sebagai contoh.

Diuji: `src/lib/penggajian/__tests__/shift.test.ts` dan alur layar dengan data UJI (buat komponen, generate, betulkan jadwal, ubah tarif, ekspor-impor).

## Aturan yang diperiksa

| Aturan | Sumber | Status |
|---|---|---|
| TER PPh 21 kategori A/B/C | PP 58/2023 | tabel lengkap, dites dengan contoh |
| Masa pajak terakhir dihitung setahun | PMK 168/2023 | **tidak dihitung otomatis**: Desember/bulan berhenti ditahan sampai PPh diisi manual |
| Tangga lembur, 1/173, batas 4 jam/hari & 18 jam/minggu | PP 35/2021 Ps 26, 31, 32 | ada. Belum: aturan 75% bila ada tunjangan tidak tetap |
| Pesangon & PKWT | PP 35/2021 Ps 16, 40 | simulasi |
| THR sejak 1 bulan masa kerja | Permenaker 6/2016 | ada |
| Batas upah JP Rp11.086.300 (Mar 2026), batas BPJS Kesehatan Rp12 juta | sumber sekunder | **perlu dicek ke BPJS** |
| UU 27/2026 Pelindungan Ketenagakerjaan (28 Okt 2026) | hanya artikel sekunder | **naskah resmi belum diperiksa**; bisa mengubah lembur/pesangon/PKWT |

## Pengujian

- Semua memakai karyawan, cabang, dan slip berlabel UJI di Postgres 16 lokal sekali pakai (525 migrasi repo). Tidak ada koneksi ke Supabase/Vercel nyata. Login dan penyimpanan berkas memakai tiruan lokal, bukan Supabase asli.
- Hak akses, kunci slip final, dan pagar data: `python3 -I scripts/test-payroll-gajihub-postgres.py`.
- Hitungan: `src/lib/penggajian/__tests__`.
- Browser (Chromium): atur 10 tab, buat slip + komponen, generate, ubah/tambah/pecah/catatan/lampiran, ekspor lalu impor, THR, bayar & kunci, generate ulang, Desember tertahan, filter/cari, validasi tanggal, FINANCE/ADMIN ditolak.
- Pembayaran November UJI: total debit = total kredit (Rp29.764.653), tunai + transfer = total gaji bersih.
- Hasil akhir tes penuh: 1.297 berkas / 13.284 tes lulus, 16 dilewati (bawaan repo), 0 gagal; typecheck, lint berkas payroll, dan build produksi lokal lulus; tes SQL lulus; 82 pemeriksaan browser lulus (satu, daftar lampiran, sempat gagal karena skrip tes membaca layar terlalu cepat dan lulus setelah skripnya menunggu).

- Setelah referensi tutorial (tab Tunjangan Cuti): 10 pemeriksaan browser lulus, termasuk kena pajak Ya/Tidak sampai ke isi slip. Tes penuh: 13.282 lulus, 3 gagal karena batas waktu 5 detik saat mesin penuh; ketiganya lulus saat dijalankan ulang. Typecheck dan lint lulus; build produksi tidak diulang untuk perubahan ini.
- Setelah uang duduk per shift & hadir penuh: tes penuh 13.295 lulus, 16 dilewati, 1 gagal (tes kecepatan promo, lulus saat diulang sendiri); 23 pemeriksaan browser, tes SQL, typecheck, lint, dan build produksi lokal lulus.
- 27 Des, setelah digabung dengan `main` 7e32271: tes penuh 13.316 lulus, 0 gagal, 16 dilewati; typecheck dan tes SQL (rantai migrasi penuh) lulus. Nomor migrasi diganti ke `20261227300000` karena nomor lama dipakai PR #728.

## Batasan yang diketahui

1. Hari kerja yang belum lewat (termasuk hari ini) belum dinilai hadir atau tidak; Rekap mengingatkan generate ulang setelah periode selesai.
2. Di layar HP, menu samping KAMO memakan separuh lebar (berlaku di seluruh aplikasi); halaman payroll nyaman bila menu ditutup.
3. Hari libur nasional hanya dikenali dari jadwal kerja.
4. PPh hanya metode potong dari karyawan; pajak ditanggung perusahaan belum ada.
5. Slip karyawan yang sudah dibayar tidak bisa dibuka lagi dari layar ini.

## Keputusan tim sebelum rilis

1. Akun utang PPh 21 dan utang BPJS khusus (sekarang hanya ada 312010 Utang Pajak Lainnya).
2. Butir T/K di "Tambahan referensi": arti Mulai Tunjangan Cuti, isi tab Pajak aktif, alur pembayaran pesangon.
3. Tarif/batas BPJS, UMP, dan PTKP tiap karyawan.
4. Pemeriksaan aturan oleh orang pajak/legal, termasuk UU 27/2026.

## Urutan rilis (setelah disetujui)

1. Terapkan `20261227300000_payroll_gajihub.sql` lebih dulu; aplikasi baru membaca kolom dan tabel dari migrasi itu.
2. Baru gabungkan aplikasi pada jadwal rilis 13.00/21.00 WIB.
3. Generate satu bulan yang sudah dibayar di lingkungan salinan dan bandingkan totalnya sebelum mengaktifkan saklar mana pun.

## Peringatan gaji pokok kosong (27 Des 2026)
Slip dengan gaji pokok Rp 0 diberi label di daftar slip, diberitahukan di halaman kelompok, dan namanya tampil di Rekap & Pembayaran. Pengesahan ditolak server sampai OWNER mencentang persetujuannya. Tidak ada angka yang berubah dan tidak ada tambahan database. Dokter yang hanya dibayar per shift tetap bisa disahkan lewat centang itu.

## Penyempurnaan bagian A (27 Des 2026)
Lanjutan perbandingan dengan GajiHub. Butuh migrasi `20261228210000_bayar_slip_per_karyawan.sql` **sebelum** aplikasinya dirilis, dan setelah `20261227300000`.

- **Dokter per shift**: hari terjadwal yang shift-nya ada di komponen pendapatan "per shift" tidak kena potongan bolos lagi bila tidak hadir (shift itu memang sudah tidak dibayar). Jumlah hari tidak hadir tetap tercatat. Shift di luar daftar tarif tetap dipotong.
- **Hari belum lewat**: tidak dihitung bolos dan tidak menggugurkan hadir penuh.
- **Bayar per kelompok/karyawan**: dipilih di Rekap & Pembayaran atau dari halaman kelompok. `bayar_slip_gaji` menulis cicilan kasbon, reimburse, jurnal, dan kunci slip dalam satu transaksi, serta menolak bila isi slip berubah. Dibayar sekaligus = `source_ref` periode seperti dulu; bertahap = `periode:uuid`, dicatat di `payrolls.jurnal_ref`.
- Generate dan Koreksi hanya menyentuh slip yang belum dibayar; slip final tidak bisa kembali jadi draft (penjaga database).
- Tanggal jurnal tetap akhir bulan periode, juga untuk pembayaran bertahap.
- Tampilan: latar putih, Rekap senada, pilihan Periode berupa dropdown, kalimat THR mengikuti GajiHub, label tipe di tiap komponen.

## Akses Finance (28 Des 2026)
Butuh migrasi `20261230090000_finance_bayar_payroll.sql` **sebelum** aplikasinya dirilis: tanpa itu tombol bayar THR/bonus gagal untuk semua orang.

| | OWNER (termasuk HR) | FINANCE |
|---|---|---|
| Lihat slip, cetak, ekspor | ya | ya |
| Bayar slip bulanan dan THR/bonus | ya | ya |
| Generate, koreksi, import, komponen, catatan, lampiran | ya | tidak |
| Gaji pokok, rekening/pajak karyawan, Atur Slip Gaji | ya | tidak |

- Menu HRIS untuk FINANCE hanya berisi Slip Gaji. Bisa diubah Owner di Akses Grup.
- Hak tulis tabel payroll tidak dilebarkan. FINANCE hanya bisa mengunci slip lewat `bayar_slip_gaji` dan `kunci_slip_khusus`; yang kedua menolak bila jurnalnya belum ada atau nilainya beda dari isi slip.
- FINANCE tidak generate karena hak baca penjualannya dibatasi cabang, jadi komisi dan insentif dokter bisa kurang hitung.
- Saat membayar, gaji tidak dihitung ulang. Yang dicocokkan ulang: kasbon, reimburse, dan (bila pajak aktif) status pajak karyawan serta THR/bonus bulan itu. Bila berubah, slip ditolak dan harus di-generate ulang.
