# BRIEF REVIEW — PR A "Petugas SO lewat akun pengguna" (DRAFT #662, branch feat/so-petugas)

Reviewer: independen (bukan penulis). Jangan merge, jangan pasang ke hosted. Semua klaim di bawah dibuktikan oleh uji yang bisa dijalankan ulang (perintah di bagian 6).

## 1. Permintaan dan batas
Andri (4 Des 2026): "siapa yang mengerjakan melalui add akun pengguna" untuk SO; "GO SISTEM SO TERBARU SO ACC SEMUA". Desain: `ship-so-petugas-selisih/DESIGN.md` bagian C.
Batas keras: tabel/kolom/fungsi BARU saja; `post_opname_atomic` dan semua fungsi posting/kunci lama TIDAK diedit (digest fungsi lama identik); SO global memposting persis seperti sekarang; fitur tanpa pemakaian = tidak ada efek (kecuali baris jejak). PR lain (pagar #660 live, force 300000, tambal+laporan-saja 400000/410000, selisih 500000) tidak disentuh; nomor migrasi saya 20261224600000 (hosted max 20261224200000).

## 2. Apa yang ditambahkan (migrasi `20261224600000_so_petugas.sql`, 1 transaksi)
| Objek | Fungsi |
|---|---|
| `opname_petugas` | satu baris = satu akun ditugaskan pada satu SO; `lingkup` semua/kategori (+`category_id`, FK RESTRICT supaya lingkup tidak diam-diam melebar); status aktif/dicabut (dicabut = ditandai, tidak dihapus); ditugaskan_oleh/at; dicabut_oleh/at/alasan; `nama`+`peran_akun` snapshot. Unik: satu penugasan aktif per (SO, akun, kategori). Trigger `opname_petugas_protect` membekukan identitas, melarang DELETE/TRUNCATE dan mengaktifkan ulang yang dicabut. |
| `opname_petugas_aturan` | sakelar "wajib petugas" PER SO. Tidak ada baris = MATI (bawaan). |
| `opname_count_log` | jejak hanya-tambah (update/delete/truncate ditolak, juga superuser): kunci / ubah / buka per barang, `oleh` = `auth.uid()` dari SERVER (bukan `locked_by` kiriman klien), nama, jumlah fisik, foto stok, jam, alasan Buka. Tanpa FK (jejak harus bertahan). |
| `opname_counts_z_log` (AFTER I/U/D) | mengisi jejak. Aplikasi lama yang menulis tabel langsung ikut tercatat; ON CONFLICT DO NOTHING tidak mencatat; UPDATE tanpa perubahan nilai tidak mencatat; penghapusan ikutan (SO induk dihapus) bukan "Buka". |
| `opname_counts_d_petugas_wajib` (BEFORE I/U/D) | penegak sakelar. Tanpa baris sakelar / wajib=false: kembali segera (satu baca PK). |
| 9 RPC | `opname_tugaskan`, `opname_cabut_tugas`, `opname_petugas_wajib`, `opname_calon_petugas`, `opname_petugas_baca`, `opname_petugas_ringkas`, `opname_dikunci_oleh`, `opname_jejak_kunci` (SECURITY DEFINER, `search_path=''`, `deny_admin_online`, EXECUTE hanya authenticated) + `opname_buka_kunci` (SECURITY INVOKER: hanya menyampaikan alasan ke trigger lalu menghapus baris dengan hak pemanggil). |
| internal | `opname_petugas_gerbang(uuid,text)`, `opname_petugas_celah(uuid)` + 4 fungsi trigger: tanpa EXECUTE untuk klien. |
| keamanan tabel | RLS menyala, TANPA kebijakan, semua hak dicabut dari PUBLIC/anon/authenticated/service_role, pagar Admin Online (tulis + baca) hanya untuk 3 tabel baru (`fence_all`/`guard_all` tidak dijalankan). |

## 3. Aturan (keputusan yang perlu kamu uji, bukan hanya baca)
- **Boleh ditugaskan:** akun AKTIF, bukan Admin Online, yang punya `user_branches` pada cabang gudang SO, ATAU peran OWNER/ADMIN (akun pusat). Dokter/Finance/Admin Umum ikut bila terdaftar di cabang itu. (Default dari tugas; Andri belum menjawab: lihat bagian 8.)
- **Boleh menugaskan / mencabut / memasang sakelar:** akun aktif dengan akses ke cabang gudang itu DAN (peran OWNER/ADMIN/ADMIN_UMUM ATAU pembuat SO). Kode TIDAK punya peran "kepala toko" (cek: enum `user_role` = OWNER/ADMIN/ADMIN_UMUM/FINANCE/STAFF/DOCTOR/ADMIN_ONLINE; `employees.jabatan` teks bebas): kepala toko yang membuat SO otomatis boleh; akibat samping: kasir pembuat SO juga boleh menugaskan siapa saja di cabangnya. Hanya SO berstatus Terbuka.
- **Membaca jejak (`opname_jejak_kunci`):** Owner/Admin/Admin Umum/Finance/pembuat SO. Daftar petugas dan "dikunci oleh": siapa pun dengan akses cabang.
- **Sakelar ON** ditolak bila ada barang dalam cakupan SO tanpa petugas aktif (SO global: wajib ada petugas "semua barang"; SO sebagian: tiap barang dalam daftar tercakup, barang tanpa kategori hanya oleh petugas "semua"); mencabut petugas yang membuat celah saat ON ditolak (seluruh tindakan dibatalkan).
- **Sakelar ON** = hanya petugas dengan cakupan yang meliputi barang itu (atau Owner) boleh mengunci, mengubah, membuka. Buka WAJIB alasan ≥3 huruf untuk semua (Owner juga). Admin yang bukan petugas DITOLAK (hanya Owner yang selalu lolos). `auth.uid()` kosong (SQL editor/DBA) tidak diperiksa. Akun petugas dinonaktifkan = kehilangan hak.
- **Jalur posting:** `post_opname_atomic` meng-insert `opname_counts ... ON CONFLICT DO NOTHING` untuk barang yang hitungannya diketik saat Simpan tanpa dikunci, atas nama pemanggil. Dengan sakelar ON: baris yang SUDAH terkunci tidak diperiksa (ON CONFLICT), baris BARU hanya boleh oleh petugas yang berhak atau Owner (kalau tidak, seluruh posting gagal utuh, tanpa efek). Dibuktikan S13 + CONC 4/5.
- **Kunci urutan:** RPC mengambil baris `opname_orders` FOR UPDATE lebih dulu (sama dengan `guard_completed_opname_counts` pada setiap tulisan hitungan) lalu tabel petugas; penegak hanya membaca. Tidak ada urutan terbalik (CONC 1-6, termasuk Buka vs posting, dua petugas serentak).

## 4. Aplikasi
`src/lib/opname-petugas.ts` (pembaca aman-gagal: fungsi belum ada/jaringan/tanpa hak = kosong; pemetaan pesan kode->kalimat), `petugas-actions.ts` (tugaskan/cabut/sakelar), `PetugasPicker` (dialog pilih akun + lingkup kategori), `PetugasPanelView/PetugasPanel` (panel di detail), halaman daftar+detail+buat (kantor dan kasir), `HitungForm` ("Dikunci oleh", alasan Buka hanya saat wajib petugas menyala), `HasilView` (kolom Dikunci oleh bila ada data), `actions.ts` (buatPerintah meneruskan petugas SESUDAH SO+lingkup tersimpan; kegagalan petugas TIDAK membatalkan SO tetapi dikatakan; bukaKunci lewat RPC dengan fallback hapus-langsung bila fungsi belum ada; pesan petugas diteruskan ramah di kunci/buka/simpan). Kolom teks bebas "Dikerjakan oleh" tetap disimpan dan tampil (nama akun lebih dulu, `· catatan: teks lama` ditambahkan).

## 5. Titik serang yang perlu dicoba (saya sudah mencobanya; coba lagi dengan cara lain)
1. Klien memalsukan `locked_by` -> jejak tetap mencatat pelaku sebenarnya (S10, M16).
2. Admin bukan petugas mengunci saat ON (S8). Petugas kategori lain mengunci barang kategori lain (S8, M08/M09).
3. Petugas dicabut/nonaktif tetap menulis (S8, M07/M11). Akun cabang lain / nonaktif / Admin Online ditugaskan (S2).
4. Menghapus SO induk saat ON oleh bukan petugas (cascade) -> tidak diperiksa dan bukan "Buka" (S10, M14/M21).
5. Tulis langsung ke 3 tabel baru atau panggil fungsi internal sebagai Owner/anon/service_role (S10, M68-M71).
6. Buka lewat RPC memakai hak PEMANGGIL (INVOKER) bukan hak pemilik (S10, M53).
7. Race: cabut vs kunci, sakelar vs kunci, tugaskan vs posting, Buka vs posting (CONC 1-6).

## 6. Bukti dan cara menjalankan ulang
```
flock /opt/data/kamo-heavy-test.lock timeout 1800 python3 -I scripts/test-so-petugas-postgres.py --pg-bin /opt/data/kamo-pg-harness/bin [--baseline|--diff|--mutations|--conc|--neighbours] --json out.json
```
- default: identitas (fungsi lama 0 berubah; fungsi baru tepat 15; trigger baru tepat 9 (2 di opname_counts); kolom baru tepat 28 pada 3 tabel baru, TIDAK ada kolom baru di opname_counts/opname_orders; kebijakan/constraint/indeks hanya milik tabel baru), suite SQL `supabase/tests/so_petugas.sql` (199 pernyataan: gerbang peran 11 persona x 8 fungsi, kelayakan akun, kategori, cabut, SO tertutup, proteksi baris, sakelar+celah, penegakan, Buka+alasan, jejak, tabel tertutup bagi klien, posting global), pemasangan ulang gagal-tertutup, ROLLBACK.sql terbukti di klon native (digest fungsi/trigger/kebijakan/kolom/constraint/indeks sama dengan rantai sebelum kandidat; SO global menghitung-membuka-memposting lagi), pagar Admin Online.
- `--baseline`: rantai TANPA kandidat -> suite MERAH (>100 gagal).
- `--diff`: 240 kasus acak SO GLOBAL (FIFO banyak lapisan, lapisan Rp0, kekurangan lapisan, tanpa harga, surplus, jual/terima sesudah kunci, buka-ulang, drain) pada rantai tanpa vs dengan kandidat dalam 3 keadaan (tanpa petugas / petugas + sakelar OFF / petugas + sakelar ON dengan poster Owner): hasil, teks galat, jurnal, deskripsi, hasil per baris, mutasi, FIFO takes, lapisan, stok, status, kuitansi, nomor OPR IDENTIK.
- `--mutations`: 77 mutan teks migrasi, semua harus mati oleh suite (mutan yang membuang token cek-pasang menyimpan token dalam komentar atau mematikan cek-nya; yang gagal dipasang dicatat terpisah di `mutants-detail.json`).
- `--conc`: 6 balapan dengan sesi independen dan kunci nyata.
- `--neighbours`: 9 suite opname lama pada worktree origin/main murni vs worktree ini (selisih dicantumkan, tidak disembunyikan).
- Aplikasi: 9 berkas vitest baru (pemilih/dialog di layar buat SO, panel, nama di daftar dan detail kantor+kasir, HitungForm, HasilView, server action) + semua berkas vitest bertema opname lama hijau; eslint bersih; tsc terarah (berkas saya + dependensinya) rc=0; tsc seluruh proyek dan `next build` = CI (tsc penuh di box ini dibunuh OOM).

## 7. Risiko dan yang BELUM diverifikasi
- Layar nyata (login) BELUM dicoba: semua klaim layar dari render uji. Tidak ada apply ke hosted; tidak ada pembacaan data hosted pada PR ini.
- Sakelar ON + poster non-petugas yang mengetik hitungan baru saat Simpan -> posting ditolak (disengaja; Owner selalu bisa). Bisa menghambat toko bila petugas tidak masuk: Owner/penanggung jawab harus menugaskan ulang (SO tetap Terbuka). Bawaan MATI.
- Alasan Buka hanya ditanyakan di layar saat sakelar ON (window.prompt); sakelar OFF tidak menambah pertanyaan, jejak tetap mencatat siapa/kapan, alasan kosong. Aplikasi LAMA yang menghapus langsung tercatat tanpa alasan; pada SO ON penghapusan langsung tanpa alasan ditolak database.
- Jejak tidak membedakan kunci "langsung" dari baris yang dibuat jalur posting (dicatat atas nama poster). `nama` petugas adalah snapshot saat penugasan (ganti nama akun tidak mengubahnya).
- `opname_petugas_ringkas` dibatasi 500 SO per panggilan (halaman daftar memakai satu halaman). `item_categories` yang dipakai penugasan tidak bisa dihapus (RESTRICT).
- Kasir pembuat SO bisa menugaskan siapa pun di cabangnya (tidak ada peran kepala toko di kode).
- Pembaca/tampilan SO lama (sebelum fitur) tidak punya jejak; "dikunci oleh" jatuh ke `locked_by` (100% terisi di data 60 hari).
- Rollback: kembalikan aplikasi dulu, lalu `ROLLBACK.sql` (menghapus jejak PERMANEN; ekspor dulu bila perlu).

## 8. Pertanyaan untuk Andri (tidak memblokir PR)
1. Boleh ditugaskan: cabang yang sama + Owner/Admin (default sekarang). Perlu Finance/Admin Umum pusat juga?
2. Admin yang bukan petugas perlu boleh mengunci saat ON? (sekarang hanya Owner yang selalu lolos).
3. Alasan Buka perlu ditanyakan SELALU (bukan hanya saat ON)?
4. Sakelar ON per SO cukup, atau perlu sakelar global "semua SO baru wajib petugas"?
5. Perlu nama petugas di memo jurnal / cetakan (tahap 2: menyentuh `post_opname_atomic`)?

## 9. Urutan pasang (setelah ACC, bukan bagian PR ini)
Renumber di atas hosted max -> apply DB (additive; app lama tetap jalan) -> readback + verifikasi pagar Admin Online -> merge app -> uji layar nyata oleh Reza/Andri di satu cabang kecil dulu. SO Terbuka saat pasang tidak berubah perilaku (sakelar mati).
