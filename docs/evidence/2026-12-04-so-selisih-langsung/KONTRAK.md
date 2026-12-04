# KONTRAK — `public.opname_selisih_langsung(p_order_id uuid) returns jsonb`

Migrasi `20261224500000_so_selisih_langsung.sql` (PR B, Andri 4 Des 2026). **Fungsi baca saja**: STABLE, SECURITY DEFINER, `search_path` kosong,
tanpa satu pun pernyataan tulis. EXECUTE hanya `authenticated` (anon dan PUBLIC tidak). Dipakai oleh panel di `/pos/opname/[id]` dan halaman laporan (Owner/Finance); layar hitung memakai saudaranya `opname_hitung_langsung`. PR "laporan saja" (#664) TIDAK memanggil fungsi ini (staf yang menyimpan laporan bukan Owner/Finance): ia memakai salinan aturan penilaian sendiri `opname_laporan_hitung`; kesamaan kedua salinan dijaga uji `--crosscheck` (lihat bagian "Dua salinan" di bawah).

## Siapa boleh / kapan (putaran "hitung langsung" menggantikan "layar hitung buta")
Keputusan pemilik (Andri, 4 Des 2026, "Saya minta SO nya real time"): petugas yang BOLEH MENGHITUNG di SO itu melihat stok sistem, HPP dan harga jual; berlaku untuk SEMUA SO (sebagian dan global).
Ini **sengaja melebarkan keterlihatan HPP** dari Owner/Finance ke petugas hitung dan menggantikan aturan "layar hitung buta stok sistem" (meeting 14 Agustus).
Satu gerbang internal `opname_selisih_gerbang(uuid)` (tanpa EXECUTE klien) dipakai KEDUA fungsi baca (`opname_selisih_langsung` dan `opname_hitung_langsung`).

| Kondisi | Hasil |
|---|---|
| OWNER aktif, cabang gudang boleh | `peran_lihat`=OWNER, semua barang |
| FINANCE aktif, cabang boleh; bila peran FINANCE punya baris `role_modules`, wajib modul `laporan` (sama dengan `read_opname_price_report`) | `FINANCE`, semua barang |
| PETUGAS = lolos gerbang simpan laporan SO `opname_laporan_akses(gudang,false)`: `stock_document_access(cabang,'pos')` ATAU shift petshop terbuka miliknya di cabang gudang itu (gerbang yang sama dengan `opname_posting_access` dan `cancel_opname_draft`; diuji paritasnya) | `PETUGAS`, semua barang, KECUALI sakelar di bawah |
| Sakelar "wajib petugas" (#662, tabel `opname_petugas_aturan.wajib`) MENYALA untuk SO itu | hanya OWNER, atau petugas AKTIF yang ditugaskan di SO itu (profil aktif), dan HANYA barang dalam kategori tugasnya (tugas "semua barang" = semua). Petugas yang tidak ditugaskan = `42501`. Sakelar mati, atau tabel #662 belum ada = semua yang boleh menghitung. |
| Admin Online, akun nonaktif, anon, tanpa login, cabang lain, peran tanpa hak hitung, FINANCE tanpa modul laporan, id tidak ada/NULL | galat `42501`, **tanpa data apa pun** |
| SO berstatus `Selesai`/`Batal` | galat `P0001` `OPNAME_SELISIH_BUKAN_TERBUKA` (pakai `read_opname_price_report`) |

Migrasi menolak dipasang bila gerbang laporan/posting/batal-draf tidak lagi berbunyi sama (`SO_SELISIH_SOURCE_CHANGED`), supaya "siapa boleh menghitung" dan "siapa boleh melihat nilai" tidak bisa menyimpang diam-diam.

## Di mana angka tampil
- **Layar hitung** `/kasir/opname/[id]` (SEMUA yang boleh menghitung): tabel Excel-like (kolom Sistem, Hitungan, Selisih, HPP satuan, Nilai HPP, Harga jual, Nilai jual) yang dihitung ULANG PER KETUKAN di peramban dari data `opname_hitung_langsung`; total minus/plus/neto/belum dihitung; kartu per barang di HP. Lihat bagian `opname_hitung_langsung` di bawah.
- `/pos/opname/[id]` (Owner/Finance; SO Terbuka): panel selisih terpisah di bawah rincian SO, tersembunyi untuk peran PETUGAS (layar hitungnya sudah memuat angka yang sama).
- `/laporan/hasil-opname/selisih` (daftar SO terbuka) dan `/laporan/hasil-opname/selisih/[id]` + `.../unduh?format=xlsx|csv`: untuk **Owner dan Finance** (Excel/CSV tetap hanya Owner/Finance). Halaman mengalihkan peran lain ke /laporan; database penentu terakhir.
- Panel tersembunyi bila fungsi belum terpasang (PGRST202/42883) atau ditolak (42501).

## Bentuk jawaban
```
{ "versi": 1,
  "ringkasan": { ... },        -- total, lihat di bawah
  "baris":     [ { ... } ] }   -- satu elemen per barang; urutan: yang sudah dihitung dulu (kode), lalu belum dihitung (kode); kode memakai collation "C"
```
jsonb (bukan TABLE) agar tidak terkena batas 1000 baris PostgREST. Angka adalah jsonb numeric (ketelitian penuh).

### `baris[]` — per barang
| Kunci | Tipe | Arti |
|---|---|---|
| `item_id`, `kode`, `nama`, `satuan` | uuid/teks | identitas barang (`satuan` = `items.unit`, satuan stok dasar) |
| `belum_dihitung` | bool | `true` = barang masuk cakupan tetapi belum punya hitungan terkunci. Baris ini **tidak** membawa selisih/nilai (semua `null`), hanya `potensi_*` |
| `arah` | `kurang`/`lebih`/`sama`/`null` | `null` bila belum dihitung |
| `qty_sistem_saat_kunci` | numeric/null | foto stok sistem pada kunci PERTAMA = `coalesce(opname_count_baselines.qty_sistem, opname_counts.qty_sistem)` (persis rumus `post_opname_atomic`) |
| `qty_hitung` | numeric/null | `opname_counts.qty_fisik` (hanya yang sudah DIKUNCI) |
| `selisih_qty` | numeric/null | `qty_hitung − qty_sistem_saat_kunci` (negatif = minus/kurang) |
| `stok_sekarang` | numeric | `stock.qty` gudang SO saat ini |
| `bergerak_sejak_kunci` | numeric/null | `stok_sekarang − qty_sistem_saat_kunci` |
| `terjual_sejak_kunci` | numeric/null | `−sum(qty)` mutasi `stock_moves.created_at > kunci pertama` dengan `source ~ ^(sale\|sales-\|wholesale\|retur-jual\|retur-klinik\|klinik\|pesanan-selesai)` (penjualan + pemakaian klinik, **neto** retur/batal) |
| `masuk_sejak_kunci` | numeric/null | `sum(qty)` mutasi masuk (qty>0) bukan keluarga penjualan (penerimaan, pembelian, pindah masuk) sejak kunci pertama |
| `keluar_lain_sejak_kunci` | numeric/null | `−sum(qty)` mutasi keluar (qty<0) bukan keluarga penjualan (pindah keluar, retur beli, penyesuaian) sejak kunci pertama |
| `kunci_pertama_at` | timestamptz/null | `coalesce(opname_count_baselines.first_locked_at, opname_counts.locked_at)` |
| `hpp_satuan_estimasi` | numeric/null | PERKIRAAN HPP per unit: kurang = nilai/qty; lebih = `opname_surplus_cost().unit_cost` |
| `hpp_sumber` | teks/null | kurang: `FIFO lapisan gudang` / `FIFO lapisan; lapisan Rp0 ditaksir ...` / `FIFO lapisan; kekurangan lapisan ditaksir ...` / `HPP rata-rata bergerak gudang`; lebih: sumber `opname_surplus_cost` (`HPP rata-rata lapisan gudang`, `harga masuk terakhir gudang`, `HPP rata-rata gudang lain`, `harga beli master`, `tanpa harga`, ...) |
| `nilai_hpp_estimasi` | numeric/null | **bertanda**: kurang = −biaya keluar (tidak dibulatkan, seperti `hpp_selisih_keluar`), lebih = `round(selisih × hpp_satuan, 2)` (seperti jurnal posting), sama = 0 |
| `harga_jual` | numeric | `item_branch_prices(cabang gudang, items.unit)`, fallback `items.sell_price` (rumus `capture_opname_price_report`) |
| `nilai_jual` | numeric/null | **bertanda**: `selisih_qty × harga_jual` |
| `potensi_nilai_hpp`, `potensi_nilai_jual` | numeric/null | hanya baris belum dihitung: nilai lapisan sekarang dan `max(stok,0) × harga_jual` bila dihitung seandainya diperlakukan nol — **informasi, tidak masuk total** |
| `flag_hpp_kosong` | bool | kurang: biaya 0 → posting akan DITOLAK ("Harga modal barang X belum ada"); lebih: diposting tanpa harga (`tanpa harga`); belum dihitung: stok>0 tetapi lapisan bernilai 0 |
| `flag_perlu_ulang` | bool | kurang dan `stok_sekarang < jumlah kurang` → posting akan menolak "hitungan perlu diulang" (nilai tetap ditaksir; kekurangan lapisan ditaksir biaya terakhir) |
| `flag_di_luar_lingkup` | bool | SO sebagian: hitungan untuk barang yang tidak ada di daftar → posting akan menolak "di luar lingkup" |
| `flag_barang_tidak_valid` | bool | barang dihitung tetapi nonaktif/bukan Persediaan/harga negatif → posting akan menolak |

### `ringkasan` — total (hanya baris yang SUDAH dihitung kecuali disebut lain)
`cakupan` (`sebagian`/`global`), `status`, `order_id`, `no_opname`, `tanggal_mulai`, `gudang_id`, `gudang`, `cabang_id`, `metode_biaya` (`fifo`/`moving_average`), `dihitung_pada`, `perkiraan` (selalu `true`), `catatan`.
- jumlah: `jumlah_dihitung`, `jumlah_kurang`, `jumlah_lebih`, `jumlah_sama`, `jumlah_belum_dihitung`, `jumlah_belum_dihitung_stok_nol` (global: barang bergudang stok 0 tanpa hitungan; tidak jadi baris).
- besaran POSITIF: `minus_qty`, `minus_hpp`, `minus_jual`, `plus_qty`, `plus_hpp`, `plus_jual`.
- BERTANDA (negatif = kurang): `neto_qty`, `neto_hpp = round(sum(nilai_hpp_estimasi),2)`, `neto_jual`.
  Kesetaraan dengan posting (diuji): `minus_hpp = shortage_value`, `plus_hpp = surplus_value`, `neto_hpp = −net_variance` pada kuitansi `post_opname_atomic`; `neto_hpp` = saldo bersih akun Persediaan jurnal opname (dibulatkan 2 desimal).
- sejak kunci: `terjual_sejak_kunci_qty`, `masuk_sejak_kunci_qty`, `keluar_lain_sejak_kunci_qty`, `jumlah_bergerak_sejak_kunci`.
- belum dihitung (TIDAK masuk minus/plus/neto): `belum_dihitung_qty`, `belum_dihitung_potensi_hpp`, `belum_dihitung_potensi_jual`, `jumlah_hpp_kosong_belum_dihitung`.
- bendera: `jumlah_hpp_kosong_kurang`, `jumlah_hpp_kosong_lebih`, `jumlah_perlu_ulang`, `jumlah_di_luar_lingkup`, `jumlah_barang_tidak_valid`,
  `posting_akan_ditolak` (bool) dan `alasan_posting_ditolak` (array teks).

## Aturan penilaian (disalin hanya-baca dari jalur posting; migrasi menolak dipasang bila sumbernya berubah)
- **Kurang** — `stock_out_fifo` live (sumber `'opname'`): lapisan `qty_left>0` urut `exp_date NULLS LAST, tanggal, created_at, id`; biaya = Σ ambil×biaya; unit dari lapisan Rp0 dan kekurangan lapisan
  ditaksir `last_pos` (biaya lapisan berbiaya>0 TERAKHIR yang terpakai) → bila tidak ada: harga masuk terakhir yang diketahui (lapisan/mutasi masuk, bukan yang dibalik/batal) ≤ hari ini → `items.buy_price`>0 → 0.
  Metode `moving_average`: qty × `inventory_effective_unit_cost`.
- **Lebih** — `opname_surplus_cost()` dipanggil langsung (bukan disalin).
- Tidak ada pelonggaran HPP/COST_MISSING/P03: biaya 0 = `flag_hpp_kosong` dan `posting_akan_ditolak`.

## Batas yang jujur
- PERKIRAAN: lapisan berubah (pembelian/penjualan) sampai SO diposting; angka final = kuitansi posting.
- Hanya hitungan yang sudah DIKUNCI terlihat (isian yang baru diketik ada di browser petugas).
- Fungsi tidak mengunci baris stok (pembaca biasa): hasil = keadaan terkomit saat panggilan; pembacaan tidak menunda kasir dan tidak ditunda kasir (diuji, `--conc`).
- Hasil SO sebagian yang SUDAH diposting (22 SO sejak 1 Nov) tidak dapat dibaca (status Selesai).

## Dua salinan aturan penilaian HPP - wajib tetap sama
Aturan nilai HPP (kurang = FIFO versi live `stock_out_fifo`, lebih = `opname_surplus_cost`, rata-rata bergerak = `inventory_effective_unit_cost`) kini ada di **dua** tempat selain posting itu sendiri:
1. `opname_selisih_langsung(uuid)` - panel (PR ini), dibuktikan sama dengan posting nyata oleh bagian R suite (600 kasus acak, nilai per nilai + jurnal + mutasi stok).
2. `opname_laporan_hitung(uuid,jsonb)` - snapshot "SO sebagian = laporan saja" (migrasi `20261224410000_so_partial_laporan.sql`, PR #664).

Pembuktian permanen bahwa keduanya sama: `python3 -I scripts/test-so-selisih-langsung-postgres.py --pg-bin DIR --crosscheck` (bagian X di `supabase/tests/so_selisih_langsung.sql`).
Runner merakit rantai = semua migrasi sebelum kandidat + `*_so_pagar_tambal.sql` + `*_so_partial_laporan.sql` (dari worktree bila sudah merge ke main, kalau belum dari git ref `SL_LAPORAN_REF`,
bawaan `origin/feat/so-partial-laporan`), lalu membandingkan baris demi baris pada `SL_XCASES` (bawaan 300) kasus acak: selisih, nilai HPP, HPP satuan, harga jual, nilai jual, terjual/masuk sejak kunci, bendera HPP kosong.
Kontrol negatif: perubahan aturan di salah satu salinan (urutan FIFO, kekurangan lapisan, rata-rata lapisan lebih, harga master) harus membuat uji MERAH.
- Satu-satunya selisih yang diizinkan: laporan saja membulatkan nilai baris ke 2 desimal dan HPP satuan ke 6 desimal; panel (seperti posting) tidak membulatkan nilai kurang per baris. Perbandingan dilakukan sesudah pembulatan yang sama. Total laporan (jumlah nilai bulat) bisa beda di bawah Rp0,01 x jumlah baris dari total panel/posting.
- Kedua fungsi juga menjaga diri: migrasi masing-masing menolak dipasang bila teks `stock_out_fifo` / `opname_surplus_cost` / `post_opname_atomic` berubah (jangkar teks). Bila ada PR yang mengubah aturan penilaian, jangkar itu gagal dulu; perbarui kedua salinan + jalankan `--crosscheck`, jangan hanya melonggarkan jangkar.
- Sesudah kedua PR merge ke main, `--crosscheck` memakai file dari worktree (tanpa git ref) dan sebaiknya dijalankan oleh siapa pun yang mengubah salah satu fungsi. PR laporan menyatakan akan mengganti `opname_laporan_hitung` dengan keluaran panel ini; bila itu dilakukan, bagian X ini tidak diperlukan lagi (satu salinan saja).


## `public.opname_hitung_langsung(p_order_id uuid) returns jsonb` (data layar hitung, putaran real-time)
STABLE, SECURITY DEFINER, `search_path` kosong, tanpa pernyataan tulis, EXECUTE hanya `authenticated`, gerbang = `opname_selisih_gerbang` (tabel "Siapa boleh" di atas).
Tidak menghitung selisih sendiri: memberi peramban **bahan** agar selisih dan nilai dihitung per ketukan tanpa menunggu server. `{versi, order_id, no_opname, status, cakupan, metode_biaya, peran_lihat, disaring_petugas, diambil_pada, barang[]}`; per barang (jsonb_strip_nulls):
`item_id`, `stok` (stok sekarang, BOLEH MINUS), `harga_jual` (harga cabang), `beli`, `valid` (aktif, Persediaan, harga tidak minus: bila tidak, posting akan menolaknya), `nilai_lapisan`, `lap` ([sisa, biaya] urut FEFO/FIFO persis posting; hanya metode FIFO),
`kn` (harga masuk terakhir yang diketahui; hanya bila lapisan kosong atau ada lapisan Rp0), `avg` (rata-rata bergerak; hanya metode itu), `sur` + `sur_sumber` (HPP satuan untuk selisih LEBIH, sumber sama dengan `opname_surplus_cost`),
`kunci` {`hitung`, `sistem`(foto kunci PERTAMA), `sejak`, `terjual`, `masuk`, `keluar_lain`} bila sudah dikunci, `foto` {sistem, sejak, ...} bila dibuka kuncinya (foto pertama tetap menjadi pembanding).
Cakupan: SO sebagian = barang SO itu + yang sudah dihitung; SO global = semua baris stok gudang (termasuk stok nol dan MINUS) + yang sudah dihitung. Hasil disaring kategori bila sakelar #662 menyala untuk petugas.

Rumus peramban `src/lib/opname-hitung-langsung.ts` (satu-satunya salinan sisi klien): sistem = foto kunci bila terkunci, bila tidak stok sekarang; selisih = hitungan - sistem (sistem minus: 0 terhadap -83 = +83 LEBIH);
kurang = FIFO langkah demi langkah di atas `lap` (kekurangan lapisan memakai `kn`/`beli` persis posting) atau `avg`; lebih = `sur`. Pembuktian: bagian N/G/R suite native membandingkan nilai per nilai dengan posting nyata, dan berkas
`src/lib/__fixtures__/opname-hitung-langsung.cases.json` (>=150 kasus, dibuat dari PostgreSQL native) dijalankan ulang oleh vitest terhadap kode TypeScript.
Batas jujur: isian yang BELUM dikunci hidup hanya di layar petugas (tidak disimpan); "hitungan hanya tersimpan saat Kunci" tidak berubah. Stok sistem baris yang belum dikunci diperbarui tiap 20 detik; barang yang stoknya berubah ditandai kuning (angka di layar mengikuti stok terbaru; yang SUDAH dikunci membeku pada foto kunci pertama dan menampilkan "terjual sejak kunci").


## Peringatan "posting akan ditolak" (putaran review #665) - dan batasnya
`ringkasan.posting_akan_ditolak` / `alasan_posting_ditolak` (panel) dan `peringatan[]` + `barang[].tak_konsisten` (data hitung) memperingatkan penyebab yang DIKETAHUI posting akan menolak:
hasil belum ada, harga modal kosong pada selisih kurang, hitungan perlu diulang, hitungan di luar lingkup, barang tidak valid, **saldo stok tidak sama dengan jumlah lapisan atau biaya lapisan minus pada barang dihitung**, **gudang tidak aktif**,
**cabang tidak aktif**, **SO sudah punya hasil/posting parsial lama**. Stok sistem MINUS tanpa lapisan BUKAN penyebab (posting menerimanya; saldo minus = 0 lapisan).
Batas jujur (klaim "posting berhasil <=> panel aman" TIDAK dibuat): angka memakai tanggal HARI INI sedangkan posting memakai tanggal yang diketik (biaya terakhir bisa beda atau menolak); periode tutup buku tidak diperiksa;
tidak ada banner = tidak ada penyebab yang dikenal, bukan jaminan. Kata "perkiraan" dan batas ini tertulis di `catatan` dan di layar.
Unduhan Excel/CSV: hanya `peran_lihat` OWNER/FINANCE (PETUGAS = 403 walau RPC mengizinkannya melihat di layar hitung).
Layar hitung gudang non-RETAIL di POS (`pos/opname/[id]/page.tsx`) menampilkan qty sistem kepada penghitung: sesuai keputusan pemilik 4 Des 2026.
