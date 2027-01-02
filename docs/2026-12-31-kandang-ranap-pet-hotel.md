# Nomor kandang ranap & pet hotel, keterisian, dan catat cepat

Permintaan klinik: ketersediaan dan nomor kandang, angka keterisian, serta pemantauan sekali ketuk (31 Des 2026).

## Yang ada
- **Daftar kandang** per cabang: `/klinik/rawat-inap/kandang/atur` (Owner/Admin). Nomor diisi KAMO; tidak ada data awal. Kandang tidak dihapus, hanya dinonaktifkan.
- **Papan kandang**: `/klinik/rawat-inap/kandang`. Kosong/terisi, pasien tanpa kandang, keterisian per cabang dan per hari (maks 93 hari).
- **Pilih kandang saat masuk** di tiga formulir (rekam medis, lanjut setelah DP, DP lalu ranap). Pasang kandang terjadi setelah pasien berhasil masuk; bila kandang keburu terisi pasien tetap masuk dan staf diminta memilih ulang.
- **Anti dobel**: kandang terisi ditolak kecuali petugas mencentang berbagi. Kunci baris di database menangani dua petugas bersamaan.
- **Catat cepat** ranap: `/klinik/rawat-inap/[id]/cepat`. Masuk ke catatan harian yang sama sebagai `monitoring`. Tidak dihitung sebagai laporan harian/visit dokter, tidak menyentuh stok, tagihan, atau komisi.
- Pet hotel tetap memakai Catat Visit; di atasnya kini tampil kandang, alergi, dan makanan.

## Hitungan keterisian
Hari kandang terisi dibagi hari kandang tersedia. Kandang yang diisi dua hewan dihitung satu. Hari masuk dan hari pulang ikut dihitung. Kandang baru dihitung sejak didaftarkan; kandang nonaktif tidak dihitung selama nonaktif. Laporan kapasitas manual di Pengaturan > Operasional Klinik tidak diubah.

## Urutan rilis
1. Pasang migrasi `20261231990000_kandang_ranap_pet_hotel.sql` (menambah saja, memeriksa dirinya sendiri).
2. Baru rilis aplikasi. Aplikasi tanpa migrasi tetap jalan seperti dulu (bagian kandang tersembunyi), kecuali menu Kandang yang menampilkan pesan belum aktif.

Batal: balikkan aplikasi dulu; langkah database ada di kepala berkas migrasi.

## Tes
`python3 scripts/test-kandang-postgres.py` (juga `--baseline`, `--mutants`) dan vitest `kandang.test.ts`, `kandang-actions.test.tsx`.

## Sengaja tidak dibuat
Tombol kirim kabar ke pemilik; QR kandang (menunggu keputusan).
