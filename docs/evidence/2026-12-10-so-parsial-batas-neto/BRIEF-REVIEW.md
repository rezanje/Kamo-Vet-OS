# BRIEF REVIEW: batas "MELEWATI BATAS" banner SO parsial dihitung atas SELISIH BERSIH (neto)

Permintaan Andri (10 Des 2026): banner tutup shift LSP.00030 (WH CMS) kurang 37 pcs Rp553.000, lebih 33 pcs Rp556.000, neto -4 pcs Rp3.000 tetapi MERAH "MELEWATI BATAS"
karena sisi kurang saja > Rp300.000. "Kenapa bukan dari akumulasi plus minus?" Pilihan Andri: **opsi 1, neto**.

## Keputusan (menggantikan butir 2 dan 4 BRIEF 7 Des 2026 untuk hal batas/warna; butir lain tetap)
* Selisih bersih = kurang - lebih, **nilai jual**, jumlah semua laporan aktif satu cabang satu hari (sama seperti angka yang tampil).
* **MERAH + "MELEWATI BATAS" + kalimat** "Selisih bersih kurang SO parsial melewati batas Rp300.000 (tidak memengaruhi stok/jurnal)" hanya bila **kurang bersih >= Rp300.000** (tepat Rp300.000 = melewati; Rp299.999 belum).
* **Lebih bersih TIDAK pernah merah**, sebesar apa pun. Banner abu-abu netral; bila lebih bersih >= Rp300.000 hanya ada satu catatan netral di rincian ("Catatan: selisih lebih bersih ...").
* Judul banner menyebut angka bersihnya: "Selisih bersih KURANG/LEBIH Rpxxx", lalu baris "kurang Rp.. · lebih Rp.. · neto Rp..". Tiga kotak KURANG / LEBIH / NETO (pcs, barang, Rp) tetap. Neto positif diberi tanda "+" supaya tidak terbaca seperti kurang.
* **Asumsi saya (belum dikonfirmasi Andri):** kurang bersih di bawah Rp300.000 = banner **AMBAR** (perhatian, bukan alarm). Aturan lama: merah untuk kurang berapa pun. Bila Andri mau abu-abu juga, ubah satu baris di `jenisBannerSoParsial`.
* Tidak berubah: tanpa modal/HPP di mana pun, informasi saja (tidak ada yang diposting, stok/jurnal tidak berubah), alert global Rp500 rb ("Selisih stok opname", `operational-alerts-server.ts`) tidak disentuh, tidak ada form/input/tombol submit (Enter aman).

## Di mana batas dihitung -> perubahan APLIKASI saja, TANPA migrasi DB
Fungsi `ringkasan_so_parsial_tutup_shift` hanya menjumlah `jual_minus/jual_plus/jual_neto` (tidak mengirim bendera "melewati"). Bendera dihitung di `src/lib/so-parsial-closing.ts` (`melewatiAmbang`).
Fungsi DB, hak akses (RLS/GRANT), Admin Online fence/guard, dan peran tidak disentuh, jadi tidak ada langkah DB, backup, atau rollback DB.

## File
* `src/lib/so-parsial-closing.ts`: `selisihBersihJual` (jual_minus + jual_plus, dibulatkan rupiah), `melewatiAmbang` (bersih <= -300.000), `jenisBannerSoParsial` (merah / ambar / abu).
* `src/components/RingkasanSoParsial.tsx`: warna dari `jenisBannerSoParsial`, judul "Selisih bersih ...", baris nilai untuk semua banner ber-selisih, kalimat batas baru, catatan lebih bersih, tanda + pada neto, potongan tak terputus per angka (layar sempit).
* Tes: `src/lib/__tests__/so-parsial-closing.test.ts`, `src/components/__tests__/ringkasan-so-parsial.test.tsx`, `src/components/__tests__/so-parsial-halaman-tutup-shift.test.tsx` (fixture halaman dipindah ke kurang bersih Rp800.005 supaya tetap menguji merah).

## Bukti
* RED dulu: 16 tes gagal pada kode lama (6 lib, 9 komponen, 1 halaman), hijau setelah perubahan; 42 tes pada tiga berkas, `opname-laporan-rupiah-admin` tetap hijau.
* Kasus kunci: LSP.00030 (kurang 553.000, lebih 556.000) = bukan merah; kurang 800.000 / lebih 100.000 = merah; kurang 300.000 / lebih 0 = merah (tepat batas); 299.999 = tidak; kurang 400.000 / lebih 100.000 = merah, lebih 100.001 = tidak; lebih > kurang = tidak merah; kurang 900.000 / lebih 1.000.000 = tidak merah.
* Mutan: 21 mutan (batas > vs >=, abs, hanya sisi kurang/aturan lama, tanpa pembulatan, konstanta, tiga warna tertukar, kalimat/penanda selalu tampil, catatan lebih bersih, judul tertukar, tanda +, dll.): 21 mati (satu penyintas M14 membuka celah batas catatan lebih bersih; tes ditambah, mati).
* eslint bersih pada berkas yang disentuh; `tsc --noEmit` rc=0 (heap 6 GB); CI exact-head adalah bukti akhir (lihat PR).
* Efek pada data hosted 14 hari terakhir (hanya baca, hitung ulang dari laporan SO aktif; data baru ada sejak 7 Des): 30 cabang-hari dengan laporan SO parsial. Aturan lama: banner merah (ada kurang) 19, "MELEWATI BATAS" 12. Aturan baru: merah + MELEWATI BATAS **3** (Ciomas 8 Des, Granada 8 Des, Granada 9 Des); ambar 9; abu 18. 9 dari 12 "MELEWATI BATAS" lama hilang, 0 muncul yang baru. Rincian: `/opt/data/kamo-cost-missing-evidence/ship-so-batas-neto/effect-14hari.json`.

## Belum terbukti / risiko
* Belum dilihat di layar nyata dengan login (tidak ada akun); render diuji lewat `renderToStaticMarkup` dan tes halaman.
* Warna ambar untuk kurang bersih di bawah batas = asumsi (lihat di atas).
* Efek 14 hari dihitung dengan SQL yang meniru filter fungsi (laporan aktif, revisi terakhir, tanggal laporan ATAU tanggal simpan WIB), bukan lewat RPC dengan login.
* Kalimat memakai ejaan "memengaruhi" (konsisten dengan teks lama), bukan "mempengaruhi" seperti pesan permintaan.

## Rilis
Aplikasi saja: tanpa migrasi DB dan tanpa pengaturan Vercel/Supabase. Dirilis pada jadwal 13.00 atau 21.00 WIB, setelah CI exact-head hijau dan deployment Production terakhir sukses.
