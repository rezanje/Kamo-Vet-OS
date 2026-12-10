# Aturan cuti, izin, sakit, lembur & tukar jadwal — Kamo Group (10 Des 2026)

Sumber: grup klinik (rekrutmen Kamo — mba Dea, Aldi, Anisa), diteruskan Reza.
Status: **paket cuti dibangun** (disetujui Reza 10 Des, opsi A) — migrasi `20261226100000_cuti_jatah_lampiran.sql`,
uji `scripts/test-cuti-jatah-postgres.py`. Pencairan sisa cuti, lembur 4×, tukar jadwal/libur, kalender: belum.

## 1. Kondisi aplikasi saat ini (dicek di main `296644d`)

| Area | Kondisi | Rujukan |
|---|---|---|
| Absen 24 jam | Ada. Tanggal kerja = tanggal mulai shift; absen pulang shift malam masuk baris kemarin; absen pulang boleh s/d 20 jam setelah masuk | `supabase/migrations/20261119092419_c1_absensi_mandiri_selfie.sql` |
| Absen sesuai lokasi | Ada. Radius per cabang (`branches.lat/lng/radius_m`), diisi di Pengaturan → Cabang. Titik kosong = cek lokasi mati untuk cabang itu | fungsi `public.absen_mandiri` |
| Pengajuan cuti | `leave_requests` jenis Cuti/Izin/Sakit/Lembur, tanpa lampiran, tanpa jatah | `0019_leave.sql`, `src/app/me/CutiForm.tsx` |
| Pengaruh ke gaji | Semua cuti/izin/sakit **Disetujui** = tidak bolos (tidak potong). Tidak absen tanpa cuti = bolos × `bolos_per_hari` (nominal tetap) | `src/lib/payroll.ts` |
| Lembur | `overtime_requests` (jam diisi manual, disetujui) × `lembur_per_jam`. Tidak terhubung ke absen | `0089_hris_pengajuan_staf.sql` |
| Jadwal | Karyawan: "Jadwal Saya" sebulan di `/me`. HR: papan jadwal `/hris/jadwal` | — |
| Tukar jadwal / tukar libur | Belum ada (HR ubah manual) | — |
| Jatah cuti, cuti khusus, wajib foto sakit | Belum ada | — |

Catatan: `leave_requests` jenis "Lembur" dan `overtime_requests` dobel jalur — rapikan saat membangun lembur.

## 2. Aturan yang dikonfirmasi klien

### Cuti tahunan
- Berhak: **Dokter 15 hari/tahun**, **Office 12 hari/tahun**. Jabatan lain tidak punya jatah.
  Disimpan per karyawan (`employees.jatah_cuti_tahunan`), diisi HR di /hris/cuti → Saldo cuti.
- Baru berhak **setelah 1 tahun masa kerja** (dari tanggal masuk; `employees.tgl_masuk` wajib terisi).
- Jatah berjalan per **tahun kalender**; tahun pertama berhak **proporsional**.
  Contoh klien: genap 1 tahun di Februari → tahun itu dapat 10 hari (12 − bulan ke-2), tahun berikutnya penuh 12.
  Rumus kerja: `jatah × (12 − bulan_genap_1_tahun) / 12`.
- Pengajuan cuti mengurangi sisa jatah otomatis; jatah habis = tidak bisa ajukan cuti.
- **Office**: cuti tidak potong gaji. Sisa akhir tahun **dicairkan maks 6 hari**, kelebihan hangus.
  Nilai 1 hari = gaji pokok ÷ 25 atau 26 (tergantung jumlah hari di bulan: 30 → 25, 31 → 26).
- **Dokter**: dibayar per jam duduk, tidak ada gaji pokok → cuti = tidak dibayar (unpaid leave), sisa hangus.

### Sakit
- Wajib unggah foto surat sakit **dan** obat. Tanpa foto, tidak bisa mengajukan.
- Disetujui = tidak potong gaji, tidak mengurangi jatah cuti.

### Izin
- Foto opsional (menu unggah tetap ada).
- Punya jatah cuti → mengurangi jatah, tidak potong gaji.
- Tidak punya jatah / jatah habis → dihitung **Alfa**, potong gaji. (Dikonfirmasi: berlaku untuk semua selain dokter & office.)

### Cuti khusus
- Tidak mengurangi jatah, tidak potong gaji. Contoh: menikah, kedukaan, baptis anak, khitanan, menikahkan anak, melahirkan, dll.

### Lembur (model GajiHub)
- Satu hari bisa 4 kali absen: masuk → pulang → mulai lembur → selesai lembur + catatan pekerjaan.
- Hanya lembur yang diabsen (mulai & selesai) yang dihitung. Absen masuk 08.00 dan pulang 20.00 tanpa absen lembur = hadir biasa, **bukan** lembur.

### Tukar jadwal & tukar libur
- **Tukar jadwal**: dengan orang lain (A shift siang ↔ B shift pagi pada hari yang sama).
- **Tukar libur**: jadwal sendiri (libur Jumat dipindah ke Minggu).

### Kalender
- Karyawan bisa melihat jadwalnya: hari libur dan shift masuk.

## 3. Masih terbuka (ditanyakan ke mba Dea)

1. Pencairan sisa cuti office dibayar bersama gaji Desember (sehingga ÷ 26)?
2. Jatah proporsional yang tidak bulat (mis. dokter 15 × 10/12 = 12,5) dibulatkan ke bawah? — **dibangun: bulat ke bawah** (`private.cuti_hak`).
3. Aturan "setelah 1 tahun + proporsional" juga berlaku untuk dokter? — **dibangun: berlaku untuk semua yang punya jatah**.
4. Potongan Alfa: tetap nominal per hari seperti sekarang (`payroll_settings.bolos_per_hari`), atau gaji pokok ÷ 25/26?

Jawaban 2/3 yang berbeda cukup mengubah `private.cuti_hak` (satu fungsi).

## 3b. Detail teknis paket cuti

- Hari dihitung = tanggal dalam rentang yang tidak dijadwalkan libur (`private.cuti_tanggal_kerja`); dihitung ulang saat diputuskan.
- Satu pengajuan tidak boleh melewati pergantian tahun, maks 92 hari, mulai paling lama 31 hari ke belakang.
- Pengajuan bentrok tanggal (Menunggu/Disetujui) ditolak.
- Cuti: dicek saat diajukan (sisa − yang menunggu) dan saat disetujui (sisa). Izin: hari pertama ditutup sisa jatah,
  sisanya disimpan di `tanggal_alfa`; penggajian (`tanggalTertutupCuti`) dan laporan absensi menghitungnya Alfa.
- Cuti yang sudah disetujui sebelum fitur ini dihitung memotong jatah tahunnya (hari kalender). Izin lama tidak.
- Baris jenis Lembur lama di tabel cuti tidak lagi dianggap alasan tidak masuk.
- ADMIN tidak bisa menyetujui pengajuannya sendiri (OWNER bisa). Foto di bucket privat `cuti-lampiran`,
  hanya bisa dilihat karyawan itu, pengelola cabangnya, dan FINANCE/OWNER.

## 4. Urutan usulan (menunggu persetujuan Reza)

1. Paket cuti: jatah + proporsional, cuti khusus, sakit wajib foto, izin → jatah/Alfa.
2. Pencairan sisa cuti office (dipakai Desember).
3. Lembur absen 4×.
4. Tukar jadwal & tukar libur.
5. Kalender jadwal di HP karyawan.

Semua menyentuh skema & penggajian → perlu migrasi, tes penggajian, dan rilis terjadwal (13.00/21.00 WIB).
