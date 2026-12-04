# Hasil uji (native PG17 sekali-pakai, rantai migrasi penuh sampai 20261224200000 (#660) + kandidat; fixture fiktif; tidak pernah hosted)

Dijalankan ULANG pada teks migrasi final (commit 0fe73a86; commit sesudahnya hanya dokumen). sha256:
- `supabase/migrations/20261224300000_so_force_reversal.sql` = `f39b74707a74972b7188dd18e6110880cf8d16685bf39b52adc24c9384148f53` (8 hex: `f39b7470`)
- `supabase/tests/so_force_reversal.sql` = `f73724320485fe57c0ae4c38b15ce21df335ad6c6d428b7f292ba2ed31450880`
- `scripts/test-so-force-reversal-postgres.py` = `f597e610d7c39a3ec48fd5e8df8f547a2decc838a091706f13f72278f714037a`

| mode | hasil |
|---|---|
| (hijau) | 22 pemeriksaan lulus: identitas katalog (tidak ada fungsi/trigger/policy/kolom/constraint/index/ACL lama berubah; tepat 5 fungsi baru + 1 tabel), ACL, fence Admin Online netral, suite SQL **218 assert**, migrasi dua kali gagal tertutup, penjaga sumber (md5 `stock_correction_source/access`), ROLLBACK.sql (kosong / dengan baris audit / idempoten) |
| `--baseline` | MERAH tanpa migrasi: gagal pada pemanggilan pertama fungsi yang tidak ada |
| `--concurrency` | 6 balapan sesi nyata + kontrol akhir lulus (klik ganda; paksa vs jual dua arah; ACC jadi basi oleh penjualan -> baris dilewati; jual vs saldo minus -> pagar jual yang tidak diubah menolak; urutan terbaru→terlama di bawah kunci) |
| `--neighbours` | 9 suite SQL tetangga: hasil IDENTIK dengan/tanpa migrasi (koreksi_so_per_baris 188, so_surplus_hpp 151, so_kasbon_neto 121 hijau; dua suite lain gagal sama persis di kedua sisi karena batas harness) |
| `--mutations` | **104 mutan terbunuh semua** (98 suite, 3 pemeriksaan pasang, 2 ACL, 1 konkurensi); 8 mutan ekuivalen dilaporkan terpisah (bertahan sesuai prediksi: lihat label E1–E8 di log) |
| `xcheck.py` | simulasi python (dry-run) == fungsi SQL: 19 baris di 13 dokumen sama persis (kelas, nilai, stok, minus, takes, jurnal SCV/SCR), 1 dokumen ditolak beban karyawan, 2 baris terblokir dengan kode yang sama, invarian |
| vitest 50 berkas yang membaca `supabase/migrations` | 705 lulus (termasuk penjaga `stok-kurang.test.ts` yang memaksa pesan "tidak cukup" diputuskan) |

Catatan jujur: `npm test` penuh lokal tidak dituntaskan (mesin dibebani agen lain, banyak timeout 5 detik tak terkait); bukti penuh = CI "Technical checks" pada head PR.
