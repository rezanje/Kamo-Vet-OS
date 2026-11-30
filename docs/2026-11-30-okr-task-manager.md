# Dashboard OKR & Task Manager di Kamo Vet OS (30 Nov 2026)

Peminta: Aldi (grup KAMO, 30 Nov 2026 09.43): "Saya mau pindahin dashboard OKR ke ERP… base datanya kan ada semua di ERP, jadi bisa
otomatis kasih progres." Sumber lama: Google Sheet **OKR 2026** + Apps Script "Dashboard OKR & Task Manager" (tab Dashboard, OKR Target,
Key Result, Task & Aktivitas, Laporan & Grafik). Reza juga bertanya "itu bisa di export?" → ada unduh Excel.

## Letak

- Menu **Daftar Laporan → Dashboard OKR & Task** (`/laporan/okr`), sub-menu Akses Grup `laporan.okr`.
- Tab: **Dashboard** (rata-rata progres OKR & KR, tugas selesai, tugas lewat deadline, progres per objective, tugas per PIC),
  **OKR Target**, **Key Result** (dikelompokkan per objective), **Task & Aktivitas** (saring PIC / status / KR, ganti status langsung di daftar).
- Pilih tahun & bulan di kanan atas; "Hari berjalan" = hari ke-N bulan itu.
- Unduh: **Excel bulan ini** dan **Excel setahun** (`/laporan/okr/unduh?tahun=2026&bulan=11|semua`) — lembar OKR, Key Result, Task
  (kolom mengikuti DATA_OKR / DATA_KR / DATA_TASKS sheet lama) + Keterangan.

## Rumus progres

`(current − start) ÷ (target − start) × 100`, dibatasi 0–100% — sama dengan dashboard lama (dicek dari screenshot Aldi: ALL PETSHOP
rata-rata transaksi 62.853 → 68.500, current 67.734 = 86,44%). Target turun (mis. rasio biaya) ikut benar. Target = start: 100% bila
current ≥ target, selain itu 0%. Angka kosong = "—".

Warna: ≥ 80% hijau, 40–79% kuning, < 40% merah.

## Angka otomatis dari ERP (`sumber`)

Tiap objective / key result punya pilihan **"Current value diambil dari"**: *Manual (diketik)* atau salah satu angka ERP. Angka ERP dihitung
dari fungsi database `dashboard_ringkasan_transaksi` (definisi sama dengan kartu **Ringkasan Transaksi & Pelanggan** di Dashboard, semua cabang)
untuk bulan objective: tanggal 1 s/d hari ini bila bulan berjalan, s/d akhir bulan bila sudah lewat. Satu panggilan per bulan.

| Sumber | Angka |
|---|---|
| Petshop / Klinik / Gabungan · rata-rata belanja per transaksi | omzet ÷ jumlah transaksi (struk/invoice) |
| · jumlah transaksi sebulan, · transaksi per hari | dokumen (struk Kasir + Online + faktur Grosir; Klinik = invoice) |
| · omzet sebulan, · omzet per hari | omzet bersih retur/refund |
| · pelanggan unik, · pelanggan baru | pemilik berkartu (tanpa akun tampungan CS KAMO PUSAT) |
| Klinik · kedatangan sebulan / per hari | pemilik + cabang + hari |

"Per hari" dibagi hari berjalan. Untuk angka yang menumpuk sebulan (jumlah, omzet, pelanggan) di bulan berjalan ditampilkan juga
**perkiraan akhir bulan** = angka ÷ hari berjalan × jumlah hari sebulan.

**"Customer" di sheet lama = jumlah transaksi**, bukan pelanggan unik: 448 transaksi/hari petshop × 29 hari ≈ 13.012 (angka sheet Nov).
Karena itu "Jumlah Customer / Bulan" dipetakan ke *jumlah transaksi sebulan* dan "Rata-rata transaksi / Customer" ke *rata-rata per transaksi*.
Bila tim ternyata memaksudkan pelanggan unik, cukup ganti sumbernya di form (tanpa kode).

Bila angka ERP tidak bisa dihitung (galat / bulan belum mulai), layar memakai angka manual terakhir dengan tanda "manual" dan keterangan
kuning — halaman tidak rusak.

## Data awal (dipindah dari sheet)

Migrasi `20261222000000_okr_task_manager.sql` memasang data ekspor sheet 30 Nov 2026 (DATA_OKR / DATA_KR / DATA_TASKS):

- 19 objective (Sep 8, Okt 7, Nov 4), 55 key result, 161 tugas. ID sheet disimpan di `kode_lama` (OKR-/KR-/TSK-…).
- Hanya **4 objective November** (ALL PETSHOP & ALL KLINIK: rata-rata transaksi, jumlah customer) yang otomatis; angka sheet tetap tersimpan
  sebagai cadangan manual. September–Oktober dan semua key result tetap manual (angka historis seperti dicatat tim).
- Dilewati: 1 tugas uji coba ("test", TSK-1792659424241). 18 tugas yang KR-nya sudah tidak ada di sheet (atau "-") tetap dibawa tanpa KR,
  kode KR lamanya ditampilkan.
- PIC dirapikan huruf besarnya (ANDRI/Andri → Andri, FAIZAL/Faizal → Faizal, " NISA" → Nisa).
- Tenggat berulang yang bukan tanggal ("Setiap Senin", "Harian", …) disimpan di kolom tersendiri.
- Lembar bulanan AGU–DES dan OBJ (semester) di sheet hanya templat rumus kosong/angka lama — tidak dibawa.

## Tabel & hak

- `okr_objectives`, `okr_key_results`, `okr_tasks`, `okr_log` (jejak isi lama/baru setiap simpan & hapus). RLS baca: `okr_boleh()`.
- Tulis hanya lewat `okr_simpan(jenis, id, data)` / `okr_hapus(jenis, id)` (SECURITY DEFINER, search_path kosong). Klien tanpa hak
  INSERT/UPDATE/DELETE tabel.
- **Siapa:** akun aktif OWNER / ADMIN / ADMIN_UMUM / FINANCE (sama dengan peran yang melihat omzet di Dashboard). STAFF, DOCTOR,
  ADMIN_ONLINE, akun nonaktif ditolak di database dan layar.
- Akses Grup: peran yang daftar sub-menu laporannya dipilih satu-satu **tidak otomatis** mendapat `laporan.okr`; Owner mencentangnya bila perlu.
- Hapus objective yang masih punya key result / key result yang masih punya tugas ditolak (hapus anaknya dulu). Bulan tugas selalu mengikuti
  bulan objective KR-nya; bulan objective/KR yang sudah punya tugas tidak bisa dipindah ke bulan lain.

## Belum ada (dibanding dashboard lama)

- Tab "Laporan & Grafik" (tren progres antarbulan) belum dibuat; Excel setahun bisa dipakai sementara.
- Belum ada tombol "salin OKR bulan lalu ke bulan baru" — OKR Desember diketik baru.

## Tes

- `scripts/test-okr-task-manager-postgres.py` — PostgreSQL sungguhan, 496 migrasi dari nol: data awal 19/55/161 (18 tanpa KR), 4 objective
  otomatis; tambah/ubah/hapus + jejak log; bulan tugas ikut KR; hapus induk ditolak; isian salah (sumber, status, bulan, tautan non-http,
  angka/tanggal rusak) ditolak; STAFF/DOCTOR/ADMIN_ONLINE/nonaktif/anon ditolak baca & tulis; tanpa hak tulis tabel; migrasi ulang berhenti.
- `src/lib/__tests__/okr.test.ts` — rumus progres (angka screenshot), periode, angka otomatis per sumber, perkiraan akhir bulan, rekap tugas
  & PIC, isian form, daftar sumber == cek constraint migrasi, pagar migrasi.
- `src/lib/__tests__/okr-layar.test.tsx` — hak akses layar, angka ERP + satu panggilan ringkasan, tab OKR/KR/Task + form, saringan, galat
  ringkasan → angka manual, isi Excel, 403 untuk peran lain.
- Diperbarui: hitungan rute `role-access-v2.test.ts` (158 → 159) dan snapshot akses `admin-online-peran-lain.snapshot.json`
  (hanya menambah `/laporan/okr` dan `/laporan/okr/unduh` ke 7 kunci "buka").

## Belum dicek

- Belum dicoba di Production dengan data asli (angka ERP November vs angka sheet Aldi) dan belum UAT oleh Aldi/Andri/Faizal.
- Peran akun Andri / Faizal belum dicek: bila mereka STAFF/DOCTOR, mereka belum bisa membuka OKR (perlu keputusan).
