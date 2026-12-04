# BRIEF REVIEW INDEPENDEN — Panel Selisih Langsung SO ("PR B", PR #665)

Tanggal 4 Des 2026. Repo rezanje/Kamo-Vet-OS, cabang `feat/so-selisih-langsung`, **DRAFT PR #665** menarget `main` (dibangun di atas main b391f113 yang sudah memuat #660 dan #661). Worktree `/opt/data/kamo-wt-so-selisih`. Folder bukti `/opt/data/kamo-cost-missing-evidence/ship-so-selisih-langsung/` (hasil resmi di `final2/`).
**Jangan merge, jangan apply ke hosted** sebelum review ini. Pekerjaan ini tidak menulis ke hosted sama sekali (tidak ada koneksi hosted).

## 1. Ringkasan untuk pemilik (bahasa awam)
- **Apa**: saat petugas sedang menghitung stok opname, Owner (dan Finance) bisa langsung melihat "kalau SO ini diposting sekarang, selisihnya berapa": barang minus, barang plus, nilai modal (HPP), nilai jual, selisih bersih, berapa yang **terjual sejak dikunci**, dan barang **belum dihitung** (ditampilkan terpisah, tidak dianggap nol). Ada saringan (minus saja / plus saja) dan unduh Excel/CSV.
- **Aman**: murni baca. Tidak mengubah stok, jurnal, harga, atau hasil SO. Layar hitung petugas tidak berubah dan tetap buta stok sistem. Kepala toko/kasir/admin/dokter/Admin Online tidak menerima angka apa pun.
- **Angkanya PERKIRAAN**: dihitung dari lapisan stok saat ini; angka resmi tetap kuitansi saat SO diposting. Panel diberi label "PERKIRAAN".
- **Dibuktikan**: 600 SO acak dibandingkan dengan posting nyata: 512 diposting, **semua angka sama persis**; 67 ditolak posting dan panel sudah memberi tahu alasan yang sama; tidak ada yang meleset. Panel 3000 barang < 0,4 detik. 67 mutan (perusakan sengaja) terbunuh semua, 18 mutan aplikasi terbunuh semua. CI "Technical checks" hijau pada head yang tepat.
- **Yang perlu diputuskan**: (a) Finance tidak punya modul POS, jadi halaman untuk Finance ada di Laporan (`/laporan/hasil-opname/selisih`), Owner juga punya panel di detail SO; (b) "ACC" sebelum apply (bukan oleh pembuat); (c) urutan merge dengan PR #662/#663/#664 (bagian 7).

## 2. Berkas
| Berkas | Isi |
|---|---|
| `supabase/migrations/20261224500000_so_selisih_langsung.sql` (274 baris, tanpa begin/commit sendiri, `set local lock_timeout='10s'`) | HANYA menambah satu fungsi `public.opname_selisih_langsung(uuid) returns jsonb` (STABLE, SECURITY DEFINER, `search_path` kosong). 13 jangkar teks pada `stock_out_fifo`, `opname_surplus_cost`, `post_opname_atomic` membuat migrasi **menolak dipasang** bila aturan penilaian di jalur posting berubah. Check instalasi: STABLE+DEFINER+search_path, gerbang peran/cabang/status ada, tidak ada pernyataan tulis, ACL (anon/PUBLIC/service_role tanpa EXECUTE). |
| `supabase/tests/so_selisih_langsung.sql` | 111 pernyataan: bagian A–H, R (600 kasus acak vs posting nyata), X (silang dengan laporan saja; hanya jalan bila `opname_laporan_hitung` ada) |
| `scripts/test-so-selisih-langsung-postgres.py` | runner: green / baseline / mutations / conc / perf / neighbours / **crosscheck** |
| `scripts/test-cegah-selisih-so-postgres.py` | 1 baris: rantai uji hanya migrasi **sebelum** kandidat (bagian 5, tetangga) |
| `docs/evidence/2026-12-04-so-selisih-langsung/KONTRAK.md`, `ROLLBACK.sql`, `HOSTED-PROBE.sql` | kontrak kolom, rollback (drop function), probe hosted rollback-only (BELUM dijalankan) |
| `src/lib/opname-selisih-langsung.ts` | pembaca RPC ketat, saringan, urutan, rupiah, baris Excel (sel teks diamankan dari rumus) |
| `src/app/(app)/pos/opname/[id]/SelisihLangsungPanel.tsx`, `SelisihLangsungTabel.tsx`, `page.tsx` (+6 baris) | panel Owner di detail SO Terbuka |
| `src/app/(app)/laporan/hasil-opname/selisih/page.tsx`, `[id]/page.tsx`, `[id]/unduh/route.ts` (+ tautan di `hasil-opname/page.tsx`) | halaman Owner+Finance + Excel/CSV server-side |
| 3 berkas vitest baru + 3 tes lama disesuaikan + `admin-online-peran-lain.snapshot.json` | bagian 5 |

## 3. Keputusan Andri yang diwujudkan
| Keputusan | Wujud |
|---|---|
| Tampilkan selisih langsung saat hitung: minus qty, minus HPP, minus nilai jual, plus, neto, terjual sejak kunci, belum dihitung terpisah | `ringkasan` + `baris` (kontrak kolom di KONTRAK.md); belum dihitung tidak masuk total, tidak dianggap nol (`potensi_*` hanya informasi) |
| Saringan minus/plus + Excel | panel + halaman laporan; Excel/CSV dibentuk di server dari RPC yang sama, mengikuti saringan |
| Nilai HPP/harga jual dilihat Owner dan Finance saja | gerbang di DATABASE (bukan hanya UI): peran lain `42501` tanpa data |
| Layar hitung petugas tetap buta | tes penjaga: layar hitung tidak mengimpor modul panel (mutan A13 terbunuh) |
| Tanpa pelonggaran HPP | biaya 0 = `flag_hpp_kosong` + `posting_akan_ditolak` (tidak ada fallback baru di luar aturan posting) |

## 4. Desain dan alasan
- **Satu fungsi baca, tanpa tabel/kolom/trigger baru** → rollback = drop function; identity check: tidak ada fungsi lama berubah (definisi+ACL+config+pemilik); trigger/kebijakan/kolom/constraint/indeks/relasi sama.
- **jsonb tunggal, bukan TABLE**: tidak terkena batas 1000 baris PostgREST (3000 baris = 3,2 MB).
- **Foto kunci PERTAMA**: `coalesce(opname_count_baselines.qty_sistem, opname_counts.qty_sistem)` persis rumus `post_opname_atomic`.
- **Penilaian**: kurang = salinan hanya-baca `stock_out_fifo` live (FEFO `exp_date nulls last`; lapisan Rp0 dan kekurangan lapisan ditaksir biaya lapisan berbiaya terakhir → harga masuk terakhir yang diketahui (bukan yang dibalik/batal) → harga beli master; rata-rata bergerak = qty × `inventory_effective_unit_cost`); lebih = `opname_surplus_cost()`. Tingkat "rata-rata lapisan gudang" dihitung set-based demi kecepatan (pemanggilan per baris terukur 20× lebih lambat); tingkat lain memanggil fungsi aslinya hanya bila perlu.
- **Tanpa kunci baris stok**: panel tidak menunda kasir dan tidak ditunda kasir (diuji dua sesi nyata).
- **Hanya SO Terbuka**: sesudah posting angka dari lapisan sekarang tidak berarti; SO Selesai/Batal → `OPNAME_SELISIH_BUKAN_TERBUKA` (yang sudah dijurnal dibaca di laporan hasil opname).
- **Panel tersembunyi** bila fungsi belum terpasang (PGRST202/42883; aplikasi lebih dulu dari migrasi) atau peran ditolak (42501): tidak merusak halaman SO yang ada.

## 5. Bukti (native PostgreSQL 17.11, rantai migrasi penuh + kandidat, data fiktif). Semua di `final2/`
- **RED dulu** (`baseline.log`): pada rantai tanpa kandidat suite gagal 101 dari 110 pernyataan (9 pernyataan regresi lulus juga di rantai lama); fungsi tidak ada. Migrasi ditulis SESUDAH RED.
- **GREEN** (`green.log`, 11 pemeriksaan): suite **111/111**; IDENTITY (tidak ada fungsi lama berubah/hilang; satu-satunya fungsi baru `opname_selisih_langsung(uuid)`; `post_opname_atomic`/`stock_out_fifo`/`stock_in_fifo`/`opname_surplus_cost`/`issue_stock_document_recorded`/`opname_posting_journal`/`inventory_effective_unit_cost`/`read_opname_price_report` byte-identik); migrasi kedua kali gagal tertutup; ROLLBACK native (semua digest sama dengan sebelum kandidat); Admin Online `guard_all()/fence_all()` = 0/0 dan tidak ada fungsi DEFINER klien tanpa `deny_admin_online`; survei pemanggil hanya kode aplikasi.
- **Acak vs posting nyata (bagian R, `SL_RCASES=600`, setseed tetap)**: tiap kasus punya gudang sendiri (1–4 barang, 0–3 lapisan biaya Rp0/pecahan/kedaluwarsa acak, riwayat habis, harga master, harga cabang, hitungan kurang/lebih/sama/belum, penjualan/terima/retur/klinik/pindah sesudah kunci, 30% SO sebagian). Hasil: **512 diposting → semua nilai sama persis** (selisih qty, HPP per baris, nilai jual, harga jual, total kurang/lebih/neto = kuitansi, saldo akun Persediaan jurnal, mutasi stok nyata); **67 ditolak posting → panel sudah `posting_akan_ditolak=true` dengan alasan cocok**; 21 dilewati karena fixture tak terbentuk (tercatat, tidak dihitung lulus); **905 baris selisih** dibandingkan nilai per nilai. Aturan: posting berhasil ⇔ panel bilang aman.
- **Konkurensi nyata** (`conc.log`, 4 pemeriksaan): panel saat penjualan menahan baris stok → tidak menunggu (0,04 dtk), penjualan komit normal; panel saat posting SO yang sama berjalan (belum komit) → tidak menunggu; sesudah komit panel menolak `OPNAME_SELISIH_BUKAN_TERBUKA`; sesudah semua balapan stok == lapisan dan neraca saldo nol.
- **Performa** (`perf.log`, 6 pemeriksaan, setelah `ANALYZE` seperti produksi): 3000 baris dihitung + 1500 belum dihitung: CPU backend **median 370 ms** (target < 2000 ms), wall 400–450 ms; keluaran 4500 baris (3,2 MB) satu jsonb; **tidak ada tulis** (snapshot md5 stock/lapisan/mutasi/hitungan/baseline/jurnal/activity identik); skala: total panel HPP kurang 183.762,00 / lebih 142.924,12 = posting nyata. (Run lama dengan 1 gagal "output shape" = bug pemeriksa lama yang sudah diperbaiki; hasil resmi 6/6.)
- **Mutan 67/67 terbunuh** (`mutations.log`, `mutants-detail.json`; 66 oleh suite, 1 gagal-pasang oleh install check). M67 (label sumber surplus tingkat-2 salah) yang sebelumnya selamat kini **terbunuh** oleh pernyataan A1 yang menegaskan `hpp_sumber = 'HPP rata-rata lapisan gudang'`. Cakupan: gerbang peran/modul/cabang/status, rumus selisih/foto kunci pertama, urutan FIFO/FEFO, lapisan Rp0, fallback biaya, kekurangan lapisan, pembulatan, rata-rata bergerak, harga cabang, jendela sejak kunci, belum dihitung (global/sebagian), total, bendera, ACL, volatilitas, search_path.
- **Mutan aplikasi 18/18 terbunuh** (`app-mutants.json`, dijalankan ulang pasca-rebase).
- **Silang permanen dengan "laporan saja"** (`crosscheck.log`, 9 pemeriksaan): bagian 6.
- **Tetangga** (`neighbours.log`, 6/6 PASS): 5 runner opname pada pohon main murni b391f113 vs pohon ini; **tidak ada baris FAIL yang muncul hanya dengan kandidat**. Catatan jujur: 3 runner lama (`test-opname-posting`, `test-opname-posting-native`, `test-so-surplus-hpp`) `rc=1` baik tanpa maupun dengan kandidat, karena lingkungan (tidak ada Docker, `psql` tidak di PATH untuk runner lama, prasyarat data hosted); tidak terkait PR ini. `so-partial-pagar` rc=0 (91 pernyataan), `cegah-selisih-so` rc=0 (196 pernyataan).
- **Aplikasi**: vitest 6 berkas / 75 tes lulus (pembaca RPC, saringan, Excel aman rumus, panel, halaman laporan, tiga tes lama yang memuat halaman SO); **CI "Technical checks" hijau** pada head yang tepat (bagian 9). `tsc --noEmit` lokal OOM di mesin ini: CI adalah buktinya.

### Perbaikan tetangga: runner `cegah-selisih-so`
Penyebab: runner itu merakit rantai "semua migrasi kecuali kandidatnya (`20261217100000_cegah_selisih_so`)", sehingga mode `--baseline` memasang migrasi LEBIH BARU (termasuk migrasi PR ini) di rantai tanpa `opname_count_baselines`. Migrasi ini memang fail-closed bila tabel itu tidak ada (`SO_SELISIH_SOURCE_CHANGED`) — dan itu **sengaja tidak dilonggarkan**. Perbaikan: satu baris di `build_chain` runner cegah (`f.name < CAND`), pola yang sama dengan runner #660/tambal. Dibuktikan: runner cegah hijau default (16 pemeriksaan, 196 pernyataan) dan `--baseline` rc=0 (`final2/cegah*.log`), dan 6/6 tetangga PASS. Runner PR ini sendiri juga hanya merakit migrasi `< CAND`.

## 6. Dua salinan aturan penilaian — silang permanen
PR #664 (laporan saja, `opname_laporan_hitung`) menyalin aturan yang sama; pembuatnya hanya melakukan lintas-cek manual 12/12. Sekarang permanen: `python3 -I scripts/test-so-selisih-langsung-postgres.py --pg-bin DIR --crosscheck`.
- Rantai = migrasi `< kandidat` + `20261224400000_so_pagar_tambal` + `20261224410000_so_partial_laporan` (dari worktree bila sudah di main, kalau belum dari git ref `origin/feat/so-partial-laporan`; md5 masukan tercatat di log: tambal f8d73447…, laporan 3fa1a7d4…).
- 300 kasus acak (generator yang sama dengan R): tiap baris dihitung dibandingkan nilai per nilai (selisih, nilai HPP, HPP satuan, harga jual, nilai jual, terjual/masuk sejak kunci, bendera HPP kosong): **289 kasus dibandingkan, 0 beda** (sisanya fixture tak terbentuk, tercatat).
- **Temuan nyata dari silang ini**: laporan saja membulatkan nilai baris kurang ke 2 desimal dan HPP satuan ke 6 desimal, sedangkan panel (dan posting) tidak membulatkan nilai kurang per baris (contoh panel −132,595678 vs laporan −132,60). Itu satu-satunya selisih; diizinkan eksplisit di uji (dibandingkan sesudah pembulatan yang sama) dan didokumentasikan. Efek: total laporan (jumlah nilai bulat) bisa berbeda < Rp0,01 × jumlah baris dari kuitansi posting.
- **Kontrol negatif**: perusakan aturan di salah satu salinan (FEFO diabaikan M12, kekurangan lapisan tak dinilai M19, surplus tingkat-2 diganti harga master M24, rata-rata lapisan menghitung lapisan Rp0 M63) membuat silang MERAH (4/4).
- Kedua migrasi juga menolak dipasang bila teks `stock_out_fifo`/`opname_surplus_cost`/`post_opname_atomic` berubah (jangkar): PR yang mengubah aturan akan terbentur jangkar dulu; perbarui kedua salinan dan jalankan `--crosscheck`. Didokumentasikan di KONTRAK.md ("Dua salinan aturan penilaian HPP").
- Setelah #664 merge ke main, `--crosscheck` otomatis memakai berkas worktree. Bila #664 kelak mengganti `opname_laporan_hitung` dengan keluaran panel (rencana mereka), bagian X tak diperlukan lagi.

## 7. Urutan merge, konflik, nomor migrasi
- **Nomor `20261224500000` dipertahankan.** Rantai numerik: 200000 (#660, di main) → 300000 (#661, di main) → 400000 (#663 tambal, draf) → 410000 (#664 laporan saja, draf) → **500000 (ini)** → 600000 (#662 petugas, draf). Migrasi ini hanya butuh objek yang sudah ada di main (post_opname_atomic, stock_out_fifo, opname_surplus_cost, opname_count_baselines, dst.); **tidak butuh** 400000/410000/600000 dan tidak mengubah fungsi apa pun, jadi tidak bentrok nama/jangkar (fungsi laporan: `opname_laporan_hitung/_nomor/_akses`, `simpan/ubah/batalkan/baca/daftar_opname_laporan`; tak ada yang sama nama). Dibuktikan: `--crosscheck` memasang tambal + laporan + kandidat berurutan dan hijau (jangkar lulus di rantai itu). Hosted: cek ulang `max(version)` sebelum apply (agen lain memakai 300000/400000/410000/600000).
- **Konflik file** (bukan SQL): `src/app/(app)/pos/opname/[id]/page.tsx` disentuh PR ini (+6 baris, panel Owner), #664 (+15) dan #662 (+10). Konflik teks hampir pasti; yang masuk belakangan rebase dan jalankan ulang vitest halaman itu. Perubahan di sini: satu impor + satu baris sisip.
- Urutan merge bebas dari sisi SQL.

## 8. Cara menyerang (urutan saran)
1. Panggil RPC sebagai STAF, ADMIN, DOKTER, ADMIN_ONLINE, kepala toko, FINANCE cabang lain, FINANCE nonaktif, Owner nonaktif, anon, tanpa login, dengan header cabang operasional lain: semua harus `42501` tanpa data.
2. SO Selesai / Batal / id acak / NULL.
3. Bandingkan satu SO nyata dengan posting: `HOSTED-PROBE.sql` (rollback-only, belum dijalankan).
4. Data kasar: barang tanpa harga, lapisan Rp0 bertumpuk, kedaluwarsa campur, stok negatif, metode rata-rata bergerak, SO sebagian dengan hitungan di luar daftar, barang nonaktif.
5. Penjualan/penerimaan/pindah gudang SESUDAH kunci pertama, lalu Buka + kunci ulang.
6. Excel: nama barang berawalan `=`, `+`, `-`, `@` (harus diawali tanda aman); filter `arah`/`cari` aneh pada route unduh.
7. Tulis lewat fungsi ini (tidak mungkin: STABLE + check instalasi melarang pernyataan tulis); panggil sebagai `service_role`/`anon` (EXECUTE ditolak).

## 9. Risiko dan batas yang jujur
- **PERKIRAAN**: lapisan stok berubah sampai SO diposting; angka final = kuitansi posting. Panel berlabel.
- **Hanya hitungan yang sudah DIKUNCI** terlihat (isian yang baru diketik ada di browser petugas).
- **Dua salinan aturan penilaian** (panel dan laporan saja) selain jalur posting: dijaga jangkar teks migrasi + uji `--crosscheck`; CI **tidak** menjalankan runner native, jadi siapa pun yang mengubah aturan penilaian wajib menjalankannya.
- **Waktu panel**: 370 ms CPU pada 3000 baris di mesin uji (bergantung statistik planner; uji sudah `ANALYZE`); dipanggil sinkron dari halaman.
- **Belum dilihat di layar** (browser): tampilan diuji vitest/jsdom, belum oleh mata manusia. **Belum diuji di hosted**; `HOSTED-PROBE.sql` menunggu perintah. SO sebagian lama yang sudah diposting (22) tidak bisa dibaca panel (status Selesai).
- Finance perlu modul **Laporan** (bukan POS); bila peran FINANCE punya baris `role_modules` tanpa `laporan`, ditolak (sama dengan `read_opname_price_report`).
- Fungsi tidak mengunci baris stok; hasil = keadaan terkomit saat panggilan.
- Rollback = `DROP FUNCTION public.opname_selisih_langsung(uuid)` (tanpa data hilang).
- `tsc` lokal OOM; vitest penuh lokal menunjukkan kegagalan lingkungan yang sama dengan main murni. CI hijau adalah bukti penentu.
