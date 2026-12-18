# PLAN-RILIS: Template Pesan Pipeline v3 (draf, belum aktif)

PR 1/2 = aplikasi (#713, app-only). PR 2/2 = DB (draf, TIDAK dipasang). Kedua PR DRAFT, tidak di-merge, tanpa waiter/penjadwal.

## Kategori
**D FITUR + menyentuh pesan pelanggan.** Perlu izin Reza sebelum apa pun dirilis. Urutan sesuai aturan: **DB dulu** (ACC Reza + backup + readback), lalu aplikasi di slot 13.00 atau 21.00 WIB.
Pesan pelanggan BARU berubah hanya pada langkah aktivasi (bagian bawah), yang menunggu "go" Andri per segmen. Memasang PR 1 dan PR 2 saja tidak mengubah satu pesan pun.

## Keputusan Andri yang dipegang (18 Des)
1. Tanpa baris "balas STOP" (11 Des dipertahankan; penutup STOP di Excel v3 ditolak).
2. Segmen V1 dan V1b SAAT INI tetap; tidak ada V1a/V1b/V1c. V1 memakai kata lama ("sekitar {tanggal}"), karena V1 mencampur jadwal lewat dan 0-14 hari (kata "sudah lewat" milik V1a salah untuk jadwal yang belum tiba). V1b memakai teks V1c v3 (15-30 hari lagi).
3. Jeda 7 hari per pelanggan, jam kirim, urutan prioritas SAAT INI: tidak disentuh (tidak ada satu baris pun di PR ini yang menulis followup_setting / followup_segmen.prioritas).
4. Hanya variabel yang tersedia sekarang. DITUNDA: {nama_cs}, {masa_berlaku}, {aturan_stempel}, {produk_terakhir}, {opsi_antar}, {promo}. Kalimatnya ditulis tanpa bagian itu (lihat `DITUNDA_V3` di `src/lib/followup-template-v3.ts`: daftar klausa yang dibuang, untuk dipasang kembali kelak).
5. C3 tetap mati; G8 ditahan (syarat: bukan rawat inap/tindakan 14 hari, hewan aktif); L_LAMA tetap; L_BARU/L_GROOMING/L_KLINIK dipensiunkan (pengganti C4 / G5a+G5b / V1+V1b) hanya saat aktivasi.

## Isi PR 2 (DB, additive)
- 16 draf `D3_*` di `followup_template` (aktif=false, versi 1) + riwayat + audit. `followup_segmen.template_kode` TIDAK diubah: kartu tetap memakai naskah lama.
- Fungsi baru (tidak ada fungsi lama yang diganti): `fu_sapaan`, `fu_unit`, `fu_render_v3`, `fu_bersih` (internal) dan `followup_evaluasi_segmen` (baca; Owner/Admin Umum/Admin pusat).
- Pagar salah-nyala: draf tidak bisa disimpan lewat layar Template pesan (daftar variabel `followup_template_simpan` belum memuat {sapaan} dst.) dan tidak ada segmen yang menunjuknya.

## Urutan rilis (bila disetujui)
1. Reza ACC. Backup baris `followup_template`/`_riwayat` + definisi fungsi (ROLLBACK.sql di folder ini). Nomor migrasi dicek ulang terhadap hosted max dan PR terbuka tepat sebelum pasang (sekarang 20261226600000 > hosted 20261226100000, #705 ...300000, #710 ...400000, #711 ...500000).
2. Pasang migrasi; readback: 16 draf nonaktif, 32 naskah, 5 fungsi baru, digest objek lama tidak berubah; guard_all/fence_all 0/0.
3. App (#713) di slot 13.00/21.00 WIB: panel Draf v3 + skrip balasan di kartu + evaluasi.

## AKTIVASI (migrasi terpisah, BELUM ditulis; per segmen setelah go Andri; pilot V1, V3, G1 di Cimanggu + Ciawi)
Satu migrasi kecil per gelombang yang (a) mengganti `fu_naskah` agar kode `D3_*` dirender oleh `fu_render_v3` (sapaan dari `fu_sapaan(customers.name)`, unit dari `fu_unit(cabang, jenis segmen)`, tanggal/bulan_tahun/n_hari dari `followup_kasus.alasan`), memblokir kartu bila `kurang` tidak kosong; (b) melebarkan daftar variabel `followup_template_simpan` / `followup_template_pratinjau`; (c) menunjuk `followup_segmen.template_kode` segmen pilot ke `D3_<segmen>` dan mengaktifkan drafnya. Kembali = tunjuk lagi kode lama (naskah lama tidak pernah dihapus).
Syarat go: Keputusan sheet Excel terisi untuk bagian yang dipakai, tes ke nomor tim sendiri, evaluator mingguan ditunjuk.

## Tidak berubah
Pemilihan kasus, aturan kontak, jeda 7 hari, jam kirim, kelompok kontrol, pengirim WhatsApp (api_wa_aktif=false), izin/STOP, naskah yang dipakai kartu hari ini.

## Rollback
`ROLLBACK.sql` (hanya selama draf belum diaktifkan). App-only PR 1: revert satu commit.

## Risiko
- Layar Template pesan akan memuat 32 naskah (16 lama + 16 draf berjudul "[DRAF v3]"). Draf tidak dapat disimpan di sana.
- `{jenis_vaksin}` berasal dari catatan teks bebas dokter di pengingat vaksin (34 dari 66 jadwal menunggu berisi catatan, isi campur: "vaksin pertama", "tetra", "booster f4"). Dirapikan (kata "vaksin" di depan dibuang) dan dilewati bila kosong, tetapi bisa tampil janggal bila catatan dokter panjang atau berisi hal lain.
- Alamat cabang kosong di Loji, Office, DC, B2C (bukan cabang pilot): pesan ditandai `kurang` dan tidak boleh dikirim.
