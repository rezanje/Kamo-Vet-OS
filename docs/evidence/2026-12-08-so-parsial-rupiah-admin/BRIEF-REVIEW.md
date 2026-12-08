# SO parsial (LSP): angka Rupiah juga untuk Admin dan Admin Umum — brief tinjauan

Perintah Andri 8 Des 2026: "untuk SO parsial minimal level admin dimunculkan aja angka rupiahnya".
Migrasi `20261225200000_so_parsial_rupiah_admin.sql` (nomor di atas max hosted `20261225100000` saat dibuat; diperiksa ulang tepat sebelum apply).

## Keputusan yang diambil (bila Andri ingin lain, ini yang perlu dibalik)
| Siapa | Sebelum | Sesudah |
|---|---|---|
| Owner, Finance | modal + nilai jual | sama (tidak berubah) |
| **Admin, Admin Umum** | qty saja | **modal (kurang/lebih/neto, per barang) DAN nilai jual** |
| Admin Online | ditolak | ditolak (tidak berubah) |
| Kasir/staf, dokter | qty saja | qty saja (tidak berubah) |
| anon / akun nonaktif / cabang lain | ditolak | ditolak (tidak berubah) |

- Yang dimunculkan = sama persis dengan yang dilihat Owner: ringkasan (perkiraan modal kurang, lebih, neto; nilai jual kurang, lebih, neto), kolom per barang (modal/sat, nilai modal, nilai jual) di detail laporan, dan kolom "Neto modal" di daftar. Jawaban Admin identik byte demi byte dengan jawaban Owner (diuji).
- **Modal ikut ditampilkan** (bukan hanya nilai jual). Alasan: kalimat perintah "angka rupiahnya"; modal laporan memang perkiraan HPP yang sudah tersimpan; Admin sudah melihat HPP di layar hitung real-time #665 (keputusan Andri 4 Des: petugas SO melihat HPP) dan di laporan Jual di bawah modal / Rincian BMHP. Bila yang diinginkan hanya nilai jual untuk Admin, itu perubahan kecil di dua fungsi baca (buang kunci modal untuk peran itu).
- **Akses Grup tetap dihormati**: Admin/Admin Umum yang peran-modulnya terdaftar TANPA modul `laporan` tetap qty saja (aturan sama dengan Finance). Di hosted saat ini Admin punya modul laporan dan Admin Umum tidak punya baris modul (= bawaan, ya), jadi semua Admin dan Admin Umum aktif melihat angka.
- Pagar baca laporan #664 (`opname_laporan_akses`) TIDAK diubah: Admin yang tidak punya modul `pos` (dan tanpa shift petshop terbuka) tetap tidak bisa membuka laporan sama sekali; cabang tetap lewat `user_can_access_branch`.

## Objek yang berubah (semua di satu migrasi, satu transaksi, tanpa DML)
1. BARU `public.opname_laporan_nilai_boleh(text)`: privat (tanpa EXECUTE untuk klien), DEFINER, STABLE, search_path kosong. `OWNER`/`FINANCE_NILAI` -> ya; `STAF` + profil aktif ADMIN/ADMIN_UMUM (dan Akses Grup tidak menutup `laporan`) -> ya; selain itu tidak. Tidak membaca modal/lapisan stok.
2. `baca_opname_laporan` dan `daftar_opname_laporan`: `create or replace`, ACL sama (EXECUTE hanya authenticated); satu kalimat gerbang diganti (`nilai := opname_laporan_nilai_boleh(akses)`; di daftar dihitung sekali per gudang, bukan per baris). `deny_admin_online` tetap baris pertama.
3. TIDAK berubah (dibuktikan md5 hosted dan digest native): `opname_laporan_akses` (juga dipakai gerbang #665 dan #672), simpan/ubah/batalkan (ubah dan batal tetap hanya Owner), `ringkasan_so_parsial_tutup_shift` (#672: hanya nilai jual, tanpa modal, untuk semua peran, termasuk Owner), panel selisih langsung #665 (Admin tetap kelas PETUGAS), `post_opname_atomic`. Tidak ada tabel/kolom/trigger/kebijakan/hak tabel yang disentuh. Laporan sebagian tetap tidak mengubah stok, lapisan, jurnal.
- Migrasi punya pagar awal (md5 tiga fungsi yang dikaji harus sama dengan hosted; jika orang lain mengubahnya migrasi menolak tanpa menulis apa pun) dan pemeriksaan akhir (fungsi klien DEFINER+STABLE+search_path kosong, gerbang nilai tanpa EXECUTE klien, gerbang lama tidak tertinggal).

## Bukti
- Native PG17: suite `so_parsial_rupiah_admin.sql` (62 asersi; fixture: Owner, Finance, Admin A, Admin Umum A, Admin cabang B, Admin Umum cabang B, Admin nonaktif, Admin Online, kasir shift terbuka, kasir cabang lain, dokter, Owner nonaktif, anon, service_role dengan sub Admin), RED sebelum migrasi (17 asersi gagal, tepat yang tentang Admin/Admin Umum), GREEN sesudah. Identity: tepat dua fungsi diganti + satu baru, sisanya (10 fungsi tetangga) byte-identik, trigger/kebijakan/kolom/constraint/index/ACL tabel identik. Aplikasi kedua kali menolak. Tanpa #664 menolak. Pagar md5 menolak bila `opname_laporan_akses` diubah orang lain. ROLLBACK native mengembalikan digest persis. `guard_all/fence_all` 0/0.
- Mutan: 26 mutan pada teks migrasi, semua harus terbunuh (termasuk Admin Online/staf/dokter ditambahkan ke daftar peran, Akses Grup dibuang/dibalik, gerbang lama dikembalikan, gerbang dapat dipanggil klien, klaim jwt `role` diabaikan, argumen gerbang konstan). Yang dianggap setara (alasan di runner): menghapus `deny_admin_online` dari baca/daftar (ditutup lapis `opname_laporan_akses`); hitung nilai di luar cabang `v is not null`.
- Tetangga: suite #664 (204 asersi), #665 (233; 2 asersi lama gagal di kedua sisi, bukan karena kandidat) dan #672 (66) memberi hasil yang sama dengan dan tanpa kandidat.
- Aplikasi: 7 tes baru (`opname-laporan-rupiah-admin.test.tsx`): jawaban nilai penuh tampil, keterangan menyebut Owner/Finance/Admin/Admin Umum, jawaban tanpa nilai tanpa satu pun "Rp", daftar, parser menolak kolom nilai bocor, layar tidak punya gerbang peran sendiri, banner tutup shift tetap tanpa modal. Satu-satunya perubahan layar: kalimat keterangan nilai.
- Hosted (sebelum apply): satu transaksi yang dibatalkan: matriks SEBELUM/SESUDAH di profil nyata (semua Admin, Admin Umum, Finance, Admin Online, 2 Owner, 3 dokter, 3 staf) terhadap 9 laporan nyata. Lihat laporan rilis.

## Risiko dan batas
- Angka modal adalah PERKIRAAN yang tersimpan saat laporan disimpan (bukan hitung ulang); Admin melihat laporan yang sama dengan Owner, jadi bila modal kosong tampil bendera "Modal tak ditemukan".
- Layar belum dilihat dengan login Admin sungguhan (tidak ada kredensial); yang dibuktikan: jawaban DB di profil nyata (hosted, dibatalkan) dan render komponen dengan jawaban Admin (contoh).
- Aturan "HPP hanya Owner/Finance" tidak dipakai lagi untuk laporan ini; tetap berlaku di laporan HPP, closing HPP, laporan harga opname (tidak disentuh).
- Rollback: `docs/rollback/2026-12-08-so-parsial-rupiah-admin-ROLLBACK.sql` (definisi persis hosted sebelum perubahan; tidak ada data yang perlu dipulihkan).
