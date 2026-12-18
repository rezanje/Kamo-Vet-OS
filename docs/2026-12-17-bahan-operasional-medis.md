# Input Bahan Operasional Medis — DESIGN (17 Des 2026, diperbarui 18 Des 2026)

## PEMBARUAN 18 Des 2026 — keputusan Andri (menggantikan bagian "kategori khusus" di bawah)
1. **Daftar putih per barang, bukan kategori.** Tabel `bahan_ops_medis_item (item_id, dual_bmhp)`. Barang tidak di daftar = status **Tidak**; `dual_bmhp=false` = **Ya (hanya Bahan Operasional)**; `dual_bmhp=true` = **Ya (juga boleh di BMHP)**. Hanya barang di daftar yang bisa diinput di Bahan Operasional Medis; barang lain (mis. spuit) **ditolak oleh fungsi database** (`BOM_DAFTAR: ... tidak ada di daftar Bahan Operasional Medis, jadi tidak bisa diinput di sini`), bukan hanya disembunyikan.
2. **Kenapa bukan kategori barang** (dicek 18 Des, hanya baca): `items.category_id` dipakai diskon golongan pelanggan (`category_discounts`), aturan komisi (`commission_rules`), target penjualan (`sales_targets`), penugasan SO per kategori (`opname_petugas`), voucher, keluarga varian, laporan penjualan/stok per kategori, filter kategori POS & pemilihan promo, dan pembagian daftar Jasa/Tindakan/Obat di layar klinik. Memindahkan ~50 barang ke kategori baru akan mengubah semua itu. (Pada data hosted 18 Des: 0 baris diskon-kategori, komisi, target, voucher, SO per kategori memakai kategori; tetapi aturan itu bisa dibuat kapan saja, dan laporan per kategori + filter POS/promo/klinik langsung berubah.) Tidak ada pemetaan akun/HPP/stok per kategori. Maka dipakai tabel khusus dengan kontrol di layar edit barang.
3. **Kontrol tanpa kode:** Owner mengubah status satu barang di **Pengaturan Bahan Operasional Medis** (cari barang) atau di **layar edit barang** (Barang & Jasa > barang > "Bahan Operasional Medis": Tidak / Ya (hanya Bahan Operasional) / Ya (juga boleh di BMHP)). Satu RPC `bahan_ops_medis_item_set` (Owner saja, jejak `bahan_ops_medis_log`: siapa, kapan, status lama/baru). Barang susulan, tunggal maupun dual, = ubah statusnya; tanpa kode dan tanpa migrasi.
4. **SEKSI TERPISAH — mengubah alur klinik yang ada (perlu izin eksplisit Reza):** trigger `k03_bahan_ops_medis_bukan_bmhp` pada `prescription_items` menolak barang berstatus "hanya Bahan Operasional" sebagai komponen BMHP BARU, dengan pesan `BMHP_INVALID: "<barang>" dicatat lewat Bahan Operasional Medis, bukan BMHP tindakan`. **Hanya aktif bila setelan.aktif=true**; fitur mati (keadaan saat dipasang) = BMHP persis seperti sekarang. Barang dual tidak pernah diblokir. Komponen yang sudah tersimpan tidak diperiksa ulang, tidak diubah, tidak ada backfill. Pemilih BMHP di layar dokter/rawat inap menyembunyikan barang terblokir hanya saat fitur aktif (`bahan_ops_medis_bmhp_diblokir()`). Tidak dicakup: koreksi Owner sesudah tagihan terbit (`invoice_items`, jalur Owner khusus) dan penjualan barang sebagai "obat" ke pasien.
5. **Akun beban = 740024 "Beban Operasional Medis"** (keputusan Andri 18 Des; sudah ada di COA hosted, tidak dibuat oleh migrasi). Default di Pengaturan Owner (bisa diganti); fitur tetap MATI sampai Owner mengaktifkan.
6. **Usulan isi daftar:** `docs/seed/2026-12-18-bahan-operasional-medis-daftar-usulan.sql` (51 barang: 31 hanya Bahan Operasional + 20 dual dari kebutuhan nomor 10, 15, 16, 17). TIDAK dijalankan otomatis; dry-run default; menunggu ACC Reza/Andri.

(Teks di bawah ini adalah desain awal 17 Des; bagian kategori khusus dan pengecualian BMHP sudah digantikan oleh pembaruan di atas.)

Status: DESAIN + DRAFT. Belum ada migrasi dipasang, belum ada yang dirilis. Semua angka di bawah dibaca langsung dari database hosted (hanya baca).

## 1. Untuk Andri (bahasa biasa)

**Masalahnya.** Sarung tangan, spuit, alkohol, kapas dipakai untuk banyak pasien sekaligus, jadi tidak bisa dicatat per tindakan seperti BMHP.
Sekarang barang-barang itu hanya ada sebagai stok biasa di kategori *ALKES* / *PERLINDUNGAN* (di bawah "Bahan Medis Habis Pakai"), sehingga:
(a) pemakaian harian tidak punya tempat input, stok di gudang klinik tidak turun, biayanya tidak masuk laporan; dan
(b) barang-barang itu muncul di daftar BMHP dokter dan di daftar jual klinik, padahal bukan untuk dijual atau ditempel ke satu tindakan.

**Yang dibuat.**
1. **Kategori khusus "Bahan Operasional Medis"** (Owner bisa menandai lebih dari satu kategori). Barang di kategori ini **tidak muncul di pilihan BMHP** dan **tidak muncul di daftar jual klinik**, sehingga tidak terhitung dua kali.
2. **Layar "Bahan Operasional Medis"** di menu Klinik: admin klinik / perawat pilih tanggal, gudang klinik, lalu isi barang + jumlah yang dipakai (boleh satuan kecil, mis. pasang sarung tangan dari box) dan catatan. Satu simpan = satu dokumen bernomor, bisa memuat banyak barang (cocok untuk rekap akhir hari).
3. **Satu simpan melakukan dua hal sekaligus (atomik):** stok gudang klinik berkurang (FIFO, biaya dari pembelian sebenarnya) **dan** biayanya masuk **Beban Bahan Operasional Medis** (jurnal: Beban Bahan Operasional Medis di debit, Persediaan di kredit). Gagal di mana pun = tidak ada yang tersimpan.
4. **Stok masuk** tetap lewat pembelian / pemindahan yang sudah ada. **Stok tidak boleh minus**: kalau stok kurang, layar menolak dan menyuruh catat pembelian/pemindahan dulu.
5. **Salah input?** Hanya **Owner** yang bisa membatalkan dokumen, wajib alasan. Pembatalan mengembalikan stok ke biaya aslinya dan membalik jurnal; riwayat tetap tampil. Tidak ada edit diam-diam.
6. **Laporan** per cabang/tanggal/barang/pencatat + unduh Excel, supaya Finance dan Owner bisa melihat biaya bahan operasional bulan ini (tahap berikutnya, lihat §4).
7. **Fitur dimatikan dulu** (saklar di pengaturan). Rilis menunggu izin Reza karena fitur baru + jurnal (§4).

**Yang sengaja tidak dilakukan:** tidak mengubah BMHP yang sudah jalan, tidak mengubah laporan lama, tidak memindahkan barang lama ke kategori baru secara otomatis (Owner yang memilih barangnya).

### Pertanyaan untuk Andri / Reza (maks. 5, saya pakai usulan ini kalau belum dijawab)
1. **Akun biaya.** (SUDAH DIPUTUSKAN 18 Des: 740024 "Beban Operasional Medis", sudah ada; teks lama berikut tidak berlaku.) Belum ada akun "Beban Bahan Operasional Medis". Usul: buat akun baru **740024** di bawah *Beban Operasional* (kode berikutnya yang kosong). Alternatif: pakai 740001 *Beban Perlengkapan Toko* (dipakai juga oleh Inventaris Operasional). Kode final = keputusan Reza/akuntan; migrasi tidak membuat akun sendiri.
2. **Siapa yang boleh input?** Usul: Owner, Admin, Admin Umum, dan Staf klinik (perawat). Batal/koreksi: Owner saja. FINANCE hanya lihat laporan. Daftar peran bisa diubah Owner.
3. **Bentuk input.** Usul: satu dokumen per simpan, boleh banyak barang; rekap harian dibuat dari laporan. Cukup, atau harus ada "satu rekap per hari per klinik" yang dikunci?
4. **Barang yang dipindah ke kategori baru.** Usul: sarung tangan, spuit/syringe, alkohol, kapas, kasa, masker dipindah (Owner pilih). Spuit/jarum yang sudah dipakai sebagai BMHP tindakan tertentu (mis. vaksin) tetap BMHP; satu barang tidak boleh keduanya.
5. **Mundur tanggal & stok nol.** Usul: stok minus ditolak; tanggal boleh mundur maksimal 1 hari untuk non-Owner (Owner: periode yang belum ditutup).

## 2. Fakta yang ditemukan (read-only, hosted, 17 Des)
- Kategori kandidat: ALKES (88 barang aktif) dan PERLINDUNGAN (31) di bawah root "BAHAN MEDIS HABIS PAKAI" (root-nya sendiri 0 barang). Tidak ada kategori khusus operasional medis. Ada kategori lain "BB/ATK/UMUM OPERASIONAL INTERNAL" (non-medis).
- Barang sasaran sudah ada & bertipe Persediaan: Gloves (ALK-00061, BOX_10, 156 box di 10 gudang VET), Sarung Tangan Tanos, Syringe Onemed 1/3/5/10 ML, Needle 18–27, Alkohol 5 Liter, alkohol 100ml, Kapas 1kg, Kasa Gulung, Masker Altamed. `buy_price` master = 0 untuk semua, **tetapi lapisan stok FIFO di gudang VET semuanya berbiaya > 0** (tidak ada lapisan Rp0), jadi biaya pakai FIFO nyata, bukan master.
- Gudang klinik: tipe `VET`, 10 aktif (`WH_VET_*`), satu per cabang.
- Aliran keluar non-jual yang sudah ada: `post_inventory_adjustment_atomic` (Penyesuaian: set jumlah baru, alasan rusak/hilang/kadaluarsa/temuan/lainnya, hanya OWNER/ADMIN/ADMIN_UMUM, jurnal Dr 720010 Beban Selisih Stok / Cr 170001). Cocok untuk koreksi hitungan, **bukan** untuk pemakaian harian (bukan "jumlah dipakai", tanpa akun beban khusus, perawat tidak boleh). Opname serupa. "Inventaris Operasional" (`operational_inventory_*`) hanya kuantitas barang tanpa gudang (sapu, ember), pembelian via kas keluar ke 740001: **tidak** memotong stok gudang, jadi bukan tempat yang tepat. Maka dibuat fungsi baru yang menambah (tidak mengubah fungsi live).
- BMHP: biaya masuk 600001 HPP Penjualan Barang / Cr 170001 (`klinik-hpp`, 3.229 jurnal), dan daftar BMHP dokter = semua barang Persediaan aktif (`obatItems` di halaman rekam medis; DB hanya mengecek aktif + Persediaan). Itu sebabnya perlu pengecualian di dua tempat (aplikasi + trigger tambahan di DB).
- COA BEBAN yang ada: 600001 HPP Penjualan Barang, 720010 Beban Selisih Stok, 740001 Beban Perlengkapan Toko, 740002 Beban ATK, 740013 Beban Kebutuhan Grooming, 740016 Beban Kebutuhan RT, … (tertinggi 740023). Tidak ada akun medis.
- Tidak ada PR terbuka/merged yang menyentuh fitur ini; 2 tugas eksternal di registri (stok di input penjualan klinik #63, produk langsung lunas #66) tidak tumpang tindih.

## 3. Lampiran teknis

### Model (semua tabel baru, aditif; tanpa ALTER ke tabel panas)
| Objek | Isi |
|---|---|
| `bahan_ops_medis_settings` (1 baris) | `aktif bool default false` (saklar rilis), `beban_code text null` (akun biaya; null = fitur menolak), `peran text[]` default `{ADMIN,ADMIN_UMUM,STAFF}`, `mundur_hari int default 1`, `izinkan_minus bool default false` (tidak dipakai di slice 1, ditolak) |
| `bahan_ops_medis_kategori` | `category_id pk -> item_categories`; hanya Owner (RPC); inilah "kategori khusus" |
| `bahan_ops_medis_doc` | `no_dok` (PBO-YYMM-####), branch, warehouse, tanggal, catatan, `total_nilai`, `beban_code` (disalin, tidak berubah walau setelan berganti), `journal_id`, pencatat, `status aktif/batal`, `batal_oleh/at/alasan/journal_id` |
| `bahan_ops_medis_line` | doc, item, nama, satuan input, qty input, faktor, qty dasar, `nilai`, `takes jsonb` (bukti FIFO: lapisan, qty, biaya, exp) |
| `bahan_ops_medis_request` | kunci idempotensi per pelaku + payload (klik ganda mengembalikan dokumen pertama; payload beda = ditolak) |
| `bahan_ops_medis_log` | append-only: setelan/kategori berubah, batal |

### RPC (SECURITY DEFINER, `search_path=''`, `deny_admin_online()`, tanpa hak tulis langsung)
- `bahan_ops_medis_catat(p_request_key, p_warehouse_id, p_tanggal, p_catatan, p_rows jsonb[{item_id,qty,unit}])`
  urutan kunci: advisory idempotensi -> setelan (aktif, beban_code) -> profil/peran/hak cabang -> gudang (aktif, tipe VET) -> `accounting_locks` + `inventory_assert_open_date` + batas mundur -> item (aktif, Persediaan, **category_id in bahan_ops_medis_kategori**, tidak ganda) -> stok & lapisan `for update`, cek stok >= qty dan stok = sum(lapisan) -> per baris `stock_out_fifo(wh,item,qty,'bahan-ops-medis',no_dok,tanggal)`; shortfall<>0 atau biaya<=0 = batal total -> jurnal lewat `opname_posting_journal(tanggal,branch,'bahan-ops-medis',no_dok,...)` Dr akun beban / Cr `170001` per cabang, direkonsiliasi dengan `wholesale_assert_journal` (sudah di dalamnya).
- `bahan_ops_medis_batal(p_doc_id, p_alasan, p_request_key)` — **OWNER saja**, alasan >= 5 huruf; kunci dokumen `for update`; `stock_in_fifo` per lapisan asli (`takes`) pada biaya aslinya (source `bahan-ops-medis-batal`), jurnal pembalik (source `bahan-ops-medis-batal`), tanggal pembalik = hari ini (periode terbuka), ditolak bila periode tanggal asli/hari ini terkunci. Tidak ada edit: koreksi = batal + catat ulang.
- `bahan_ops_medis_setel(...)` / `bahan_ops_medis_kategori_set(...)` — OWNER; akun harus BEBAN, aktif, bukan header, bukan akun kas/bank/persediaan; kategori harus ada.
- Pembaca: tabel dibaca lewat RLS (hak peran + hak cabang); total/filter dihitung di aplikasi (pola `kamo-list-totals-app-only`).

### Pagar (guard)
- **Pengecualian BMHP (DB):** trigger BEFORE INSERT/UPDATE baru `a05_bahan_ops_medis_bukan_bmhp` pada `prescription_items`: bila `bmhp_components` diubah/diisi dan memuat `item_id` yang kategorinya ada di `bahan_ops_medis_kategori` -> `BMHP_INVALID: barang operasional medis bukan BMHP`. Daftar yang tidak berubah (riwayat lama) tetap lolos. Fungsi BMHP live **tidak diubah**.
- **Pengecualian jual:** slice 1 hanya di aplikasi (`splitClinicItems` menyaring kategori operasional dari `obat`/`bahan`); pagar DB untuk baris obat/POS = slice berikut (tercatat, bukan di PR ini).
- Barang di luar kategori khusus tidak bisa dicatat di sini (mencegah dipakai membuang stok jual ke beban).
- Admin Online ditolak; pagar Admin Online (trigger tulis + kebijakan baca) dipasang hanya pada 6 tabel baru; sengaja TIDAK memanggil `guard_all()`/`fence_all()` global karena keduanya menulis ulang fungsi/tabel lama (diuji: digest objek lama sebelum = sesudah).
- Immutability: dokumen/baris tidak bisa UPDATE/DELETE langsung (kecuali kolom batal lewat izin transaksi RPC); log append-only.
- Periode: `inventory_assert_open_date` + trigger `check_period_lock` jurnal; mundur > `mundur_hari` hanya Owner.
- Idempotensi & race: dua sesi klik ganda = satu dokumen; dua dokumen berebut stok terakhir = satu menang, satu STOK_KURANG.

### Layar (PR-B)
- `/klinik/bahan-operasional`: form (tanggal, gudang klinik cabang, baris barang dengan stok tersisa & satuan, catatan) + Riwayat 30 hari + tombol Batal (Owner, alasan). Bukan `<form>` untuk penulis (Enter dicegah), pola kamo-followup.
- `/klinik/bahan-operasional/pengaturan` (Owner): saklar, akun beban, kategori khusus, peran.
- Akses via `RUTE_PINDAH` ke rute klinik yang sudah ada (tanpa katalog submenu), tile di `nav.ts`, label di `tabs.ts`.
- Pesan galat: tabel kode -> kalimat (tidak menampilkan kalimat DB mentah).
- Laporan + Excel `/laporan/bahan-operasional-medis` (tahap berikut, app-only, pola kamo-list-totals-app-only).

### Rilis (lihat PLAN-RILIS.md)
Fitur baru + jurnal baru => **izin Reza** wajib, satu merge per slot 13.00/21.00 WIB, migrasi dipasang Owner (Supabase) sebelum merge, saklar `aktif` tetap false sampai akun beban dibuat dan UAT selesai.
