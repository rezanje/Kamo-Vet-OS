# Dashboard "Ringkasan Transaksi & Pelanggan" v2 — akun tampungan, pecahan Petshop/Klinik, tata letak rapat (30 Nov 2026)

Permintaan Andri (30 Nov 2026): (1) "CS KAMO PUSAT jangan dimasukkan karena itu tampungan pada awal-awal", (2) kartu terlalu banyak ruang kosong,
(3) "sama pecahin, mana petshop, mana klinik": semua angka pelanggan juga dipisah Petshop vs Klinik.

## Akun tampungan (dikecualikan)

- Satu-satunya: `customers.id = 99516b73-4075-4a08-8a10-2c404fe71cac`, nama "CS KAMO PUSAT" (dibuat 5 Okt 2026, 575 struk 1-6 Nov di 9 cabang petshop, Rp28.613.000, 4 kunjungan klinik).
- Mekanisme: daftar id tetap di konstanta `v_tampungan` dalam fungsi `public.dashboard_ringkasan_transaksi` (migrasi `20261221200000`). Alasan bukan nama: nama bisa ganda/berubah.
  Alasan bukan `customers.hidden_at`: penanda itu ("sembunyikan dari kasir", migrasi 20261107020000) juga dipakai 7 kartu lain (BTKM, Kamo Petshop Cimanggu, KLINIK CIOMAS, ...) yang belum diputuskan Andri.
  Pemasangan memeriksa: bila id itu ada di database, namanya harus tetap "CS KAMO PUSAT" (id keliru = migrasi berhenti).
- Menambah akun tampungan lain = migrasi baru yang menambah id ke konstanta (jejak di git), setelah Andri memutuskan.
- Aturan: transaksi akun tampungan TETAP dihitung di jumlah transaksi, omzet dan baris per unit (uangnya nyata); TIDAK dihitung pelanggan unik / baru / lama, TIDAK masuk rata-rata belanja per pelanggan, TIDAK masuk 5 teratas.
  Dilaporkan terpisah: `trx_tampungan` / `omzet_tampungan`; omzet = pelanggan + tampungan + tanpa pemilik.
- Kunjungan klinik atas akun itu dihitung seperti kunjungan tanpa pemilik (satu per satu), bukan digabung menjadi satu kedatangan raksasa.

## Pecahan Petshop vs Klinik

- Petshop = struk Kasir (POS) + Online + faktur Grosir. Klinik = invoice klinik (termasuk grooming klinik; grooming yang dijual lewat kasir tetap Kasir/POS).
- Per bagian: transaksi, omzet, rata-rata per transaksi, pelanggan unik (per pemilik), baru/lama, rata-rata belanja per pelanggan, rata-rata transaksi per pelanggan, 5 teratas.
- Total gabungan: pelanggan unik = pemilik unik di salah satu bagian (bukan penjumlahan); `pelanggan_keduanya` = pemilik yang belanja di keduanya (dihitung 1 di total).
- Pelanggan baru per bagian = belum pernah bertransaksi DI BAGIAN ITU sebelum periode (Petshop: struk/grosir; Klinik: invoice). Baru gabungan = belum pernah di bagian mana pun = definisi laporan Akuisisi.
  Karena itu baru Petshop + baru Klinik bisa lebih besar dari baru gabungan (pemilik lama klinik yang pertama kali belanja petshop = baru di Petshop, lama di gabungan).
- Kedatangan klinik hanya di Klinik.

## Selisih dengan laporan yang sudah ada

Laporan Transaksi per Cabang, Pelanggan per Hari, Akuisisi, Pelanggan Teratas MASIH memuat CS KAMO PUSAT sebagai pelanggan. Dashboard sengaja berbeda untuk hitungan pelanggan
(1 pelanggan unik, rata-rata belanja per pelanggan, 5 teratas); transaksi, omzet dan per unit tetap sama dengan laporan. Usulan (belum dikerjakan): terapkan pengecualian yang sama ke laporan-laporan itu.

## Tata letak

Tiga kolom sama tinggi (Total gabungan | Petshop | Klinik) berisi baris label-nilai; selisih ▲▼ hanya tampil bila periode sebelumnya punya transaksi; tidak ada placeholder "—" untuk selisih;
definisi panjang di `<details>` tertutup; baris "Hari ini" satu baris.

## Bukti

`/opt/data/kamo-cost-missing-evidence/ship-dashboard-ringkasan-v2/` (native PG: scripts/test-dashboard-ringkasan-transaksi-postgres.py; hosted probe rolled-back; screenshot).
