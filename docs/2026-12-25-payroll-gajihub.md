# Payroll ala GajiHub di KAMO ERP

Tanggal kerja: 25 Des 2026. Status: selesai di branch `claude/hopeful-allen-nr543d`, **belum rilis, migrasi belum diterapkan ke database mana pun selain Postgres lokal sekali pakai**.
Sumber: 5 + 16 tangkapan layar GajiHub dan catatan observasi. Catatan itu observasi tampilan, bukan spesifikasi; angka di dalamnya tidak dipakai sebagai aturan.

Tanda: **D** = diamati di referensi, **A** = asumsi tafsir, **K** = butuh keputusan tim, **T** = belum ditiru / belum terverifikasi.

## Prinsip

- Selama pengaturan payroll baru kosong (atau semua saklar mati), hasil hitungan sama persis dengan sebelumnya (ada tesnya).
- `payrolls` tetap buku induk bulanan; jurnal bulanan tetap `source='payroll'`, `source_ref=<periode>`. Slip tidak tetap: `source_ref='run:<uuid>'`.
- Akses halaman: hanya OWNER. FINANCE/ADMIN mendapat layar "tanpa akses"; di database FINANCE hanya baca, ADMIN/karyawan tidak bisa membaca tabel payroll baru.

## Gap analysis per halaman

| Halaman / alur | Sebelum | Sekarang | Catatan |
|---|---|---|---|
| Dashboard | satu layar hitung + sahkan | D: pita bulan, 3 kartu, tabel per slip, Filter, Cari, Generate, Atur Slip Gaji, Tambah Slip Tidak Tetap, Import, Ekspor | T: indikator "Memperbarui… gagal" dan ikon HP tidak ditiru (artinya tidak terlihat). Golongan nonaktif: datanya belum ada. Tombol "Rekap & Pembayaran" khas KAMO |
| Rincian kelompok slip | tidak ada | D: baris bisa dibuka, pendapatan/potongan, pengali/nominal, tambah manual, catatan, lampiran 10 MB, pecah slip, reset massal, ekspor pro rata/pajak | A: pecah slip = bagian tunai + transfer. Kasbon manual diarahkan ke Pengajuan supaya utangnya tercatat |
| Tambah/ubah slip + komponen | template sederhana | D: tetap/tidak tetap, tanggal mulai, cutoff absensi, dua kartu komponen, modal komponen | Jangka selain 1 bulanan ditolak: absensi, lembur, dan jurnal KAMO bulanan (K). A: tanggal mulai n = n bulan lalu s/d n−1; cutoff = N hari terakhir periode |
| Komponen | nominal tetap, % omzet | D: Tetap, Kehadiran, Output Tetap, Output Berjenjang, Manual | A: berjenjang = satu tarif untuk seluruh output; "full shift" = tidak telat & tidak pulang cepat |
| THR | tidak ada | D: profil, masa kerja minimal, pengali, progresif, pro rata | A: masa kerja diukur pada akhir periode slip |
| Tunjangan Cuti | tidak ada | isian buatan sendiri | A/K: bentuk aktif di GajiHub tidak pernah terlihat |
| Lembur | satu tarif per jam | D: pengaturan per hari/jabatan, pengakuan durasi, Pemerintah, Custom, formula | A: Pemerintah 1–4 dipetakan ke tangga PP 35/2021. T: Pemerintah 5–6, Pagi/Siang/Malam, "Jumlah Tetap per Kriteria" nonaktif |
| Pro Rata | tidak ada | D: profil, promosi, masuk/keluar, hari kerja/kalender/manual | A: tunjangan tidak diprorata; kenaikan gaji dicatat eksplisit |
| Pajak | tidak ada | PPh 21 TER, dipotong dari karyawan | A/K: bentuk aktif tidak terlihat. PPh atas THR dipotong di slip bulanan bulan yang sama |
| BPJS | tidak ada | D: Kesehatan/Ketenagakerjaan, basis, UMP, pembulatan, pengali per karyawan | Tarif dan batas upah adalah isian awal yang bisa diubah; UMP diisi pengguna |
| Rekening Perusahaan | Kas & Bank | D: kartu rekening | satu sumber dengan Kas & Bank |
| Pembulatan | tidak ada | D: periode, satuan, jenis | selisih tampil sebagai baris slip |
| Pesangon | tidak ada | UP/UPMK/UPH/PKWT + simulasi | A/K: bentuk aktif tidak terlihat. Hanya simulasi, tidak dibayar otomatis |
| Rekap & Pembayaran | halaman lama | dipertahankan, pindah ke `/hris/penggajian/rekap` | tunai dan transfer bisa dari rekening berbeda |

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

## Batasan yang diketahui

1. Hari kerja yang belum lewat dihitung tidak hadir bila generate dilakukan sebelum bulan selesai. Ini perilaku lama, sengaja tidak diubah.
2. Di layar HP, menu samping KAMO memakan separuh lebar (berlaku di seluruh aplikasi); halaman payroll nyaman bila menu ditutup.
3. Hari libur nasional hanya dikenali dari jadwal kerja.
4. PPh hanya metode potong dari karyawan; pajak ditanggung perusahaan belum ada.
5. Slip karyawan yang sudah dibayar tidak bisa dibuka lagi dari layar ini.

## Keputusan tim sebelum rilis

1. Akun utang PPh 21 dan utang BPJS khusus (sekarang hanya ada 312010 Utang Pajak Lainnya).
2. Isi aktif Tunjangan Cuti, Pajak, dan Pesangon: cocokkan dengan GajiHub.
3. Tarif/batas BPJS, UMP, dan PTKP tiap karyawan.
4. Pemeriksaan aturan oleh orang pajak/legal, termasuk UU 27/2026.

## Urutan rilis (setelah disetujui)

1. Terapkan `20261227100000_payroll_gajihub.sql` lebih dulu; aplikasi baru membaca kolom dan tabel dari migrasi itu.
2. Baru gabungkan aplikasi pada jadwal rilis 13.00/21.00 WIB.
3. Generate satu bulan yang sudah dibayar di lingkungan salinan dan bandingkan totalnya sebelum mengaktifkan saklar mana pun.
