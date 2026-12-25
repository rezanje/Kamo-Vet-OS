# Slip gaji KAMO: kesiapan & data yang dibutuhkan (22 Des 2026)

Latar: per 21 Des, database Production masih kosong untuk slip gaji: `payslip_templates` dan `employee_payslip_templates`
0 baris, dan `payrolls` belum pernah dijalankan (dilaporkan sesi lain, belum dicek ulang dari sesi ini).
Template isian HR: `Template-Data-Gaji-KAMO.xlsx` (folder ini).

## 1. Yang sudah ada di aplikasi

| Bagian | Tempat | Keterangan |
|---|---|---|
| Hitung gaji per periode | HRIS › Penggajian (`/hris/penggajian`) | Hanya OWNER. Hitung, Koreksi, lalu Sahkan, yang mengunci slip, memotong cicilan kasbon, menandai reimburse dibayar, dan membuat jurnal beban gaji. |
| Cetak slip | `/hris/penggajian/slip` | Rincian: gaji pokok, tunjangan, lembur, reimburse, komisi, potongan telat/bolos, kasbon, koreksi, plus rincian komponen. |
| Gaji pokok | Profil karyawan (`employee_base_salaries`) | Diisi satu per satu, belum ada impor massal. |
| Komponen gaji (tunjangan/potongan) | HRIS › Komponen Gaji | Nominal tetap atau % omset (klinik/kasir, per karyawan atau per cabang). |
| Template slip per kelompok | HRIS › Komponen Gaji › Template | Satu template per kelompok. Karyawan ditautkan di profil, dan pengecualian per orang wajib diberi alasan. |
| Aturan telat/bolos/lembur | Pengaturan › Aturan gaji (`payroll_settings`) | Wajib disimpan OWNER sekali. Kalau belum, tombol Hitung ditolak. |
| Absen, jadwal, cuti/izin/Alfa | HRIS | Hari kerja diambil dari jadwal shift. Tanpa jadwal, tidak ada potongan bolos/telat. |
| Komisi Penjual | Penjualan › Komisi Penjual | Masuk kolom Komisi otomatis. |
| Insentif dokter | PR #719 (belum rilis) | Masuk sebagai tunjangan otomatis. |
| Kasbon & reimburse | HRIS › Pengajuan | Otomatis dipotong atau dibayar. |

## 2. Yang kurang

1. **Data belum diisi**: gaji pokok, komponen, template, aturan gaji, dan jadwal shift sebulan penuh (lihat bagian 3).
2. **Impor massal gaji** belum ada. Untuk tahap awal, Excel HR diimpor developer lewat skrip sekali jalan
   (koreksi data, PR `supabase/`/`scripts/` saja, tanpa build), setelah Reza izin karena data >100 baris / data gaji.
3. **Slip di HP karyawan** (`/me`) belum ada. Slip dicetak/dibagikan HR. Fitur baru, butuh ACC Reza.
4. **Rekening bank karyawan** belum punya kolom sendiri. Transfer dilakukan HR di luar aplikasi, dan template meminta data
   rekening untuk disimpan nanti.
5. **PPh 21 & BPJS** belum dihitung otomatis. Sementara bisa dicatat sebagai komponen potongan nominal tetap.
6. **Gaji dokter per jam duduk** belum ada.
7. Potongan Alfa masih nominal tetap per hari. Opsi "gaji pokok ÷ 25/26" menunggu jawaban KAMO.

## 3. Data yang harus diisi & oleh siapa

| Data | Oleh | Cara |
|---|---|---|
| Gaji pokok, tanggal masuk, kelompok slip, jatah cuti, rekening per karyawan | HR KAMO | Tab "Karyawan & Gaji Pokok" di template |
| Daftar tunjangan/potongan + nominal standar | HR/Finance KAMO | Tab "Komponen Gaji" |
| Isi tiap kelompok slip | HR KAMO | Tab "Kelompok Slip" |
| Pengecualian per orang (+ alasan) | HR KAMO | Tab "Pengecualian" |
| Aturan telat/bolos/lembur | Owner KAMO (diputuskan), Reza/developer (disimpan) | Tab "Aturan Potongan & Lembur" |
| Jadwal shift sebulan | HR/kepala cabang | HRIS › Jadwal (sudah jalan) |
| Masukkan ke aplikasi | Developer (impor sekali), lalu HR merawat lewat layar | — |

Saran: data gaji diisi **KAMO** (rahasia dan mereka sumbernya). Kita hanya mengimpor sekali dan mengecek.
Uji coba: jalankan Hitung untuk satu periode (mis. Desember) sebagai **draft** (belum disahkan), cocokkan 3–5 slip
dengan hitungan manual HR, baru disahkan.
