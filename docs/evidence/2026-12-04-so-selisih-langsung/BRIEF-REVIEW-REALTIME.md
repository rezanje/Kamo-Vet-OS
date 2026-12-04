# BRIEF RE-REVIEW TERFOKUS — "SO hitung langsung (real time, seperti Excel)" di atas PR #665

Tanggal 4 Des 2026. Repo rezanje/Kamo-Vet-OS, cabang `feat/so-selisih-langsung` (DRAFT PR #665), head `55654da6 (kode; commit dokumen penutup sesudahnya hanya mengubah dokumen)`. Worktree `/opt/data/kamo-wt-so-selisih`. Bukti: `/opt/data/kamo-cost-missing-evidence/ship-so-selisih-langsung/final3/`.
**Jangan merge, jangan apply ke hosted** sebelum review ini. Tidak ada koneksi/penulisan ke hosted dalam pekerjaan ini.
Baca dulu `docs/evidence/2026-12-04-so-selisih-langsung/DELTA-REAL-TIME.md` (daftar SEMUA perubahan putaran ini), `KONTRAK.md` (kontrak terbaru) dan `MERGE-662.md`.

## 1. Ringkasan untuk pemilik (awam)
- **Yang berubah**: petugas yang BOLEH menghitung di sebuah SO sekarang melihat di layar hitungnya kolom Sistem / Hitungan / Selisih / HPP / Harga jual / Nilai yang terhitung SEKETIKA saat mengetik (seperti Excel), plus total minus, plus, neto, dan "belum dihitung". Berlaku untuk SEMUA SO (sebagian dan global).
- **Keputusan Andri yang diwujudkan**: petugas melihat stok sistem; nilai (HPP, harga jual, Rupiah) terlihat untuk SEMUA petugas SO, tidak hanya Owner/Finance; berlaku untuk semua SO. **Ini sengaja melebarkan keterlihatan HPP** (sebelumnya hanya Owner/Finance dan layar hitung buta). Siapa boleh dijaga DATABASE, bukan hanya tampilan: sama persis dengan siapa yang boleh menyimpan hitungan.
- **Minus**: selisih kurang merah dengan tanda minus dan kata "kurang"; barang yang stok sistemnya sendiri minus (contoh Whiskas Junior Mackarel 80gr Granada = -83) tampil "Sistem -83", hitungan 0 = lebih 83, dinilai, tidak disembunyikan.
- **Real time vs per-Kunci**: yang diketik dihitung seketika di layar tetapi TIDAK disimpan; hitungan hanya tersimpan saat tombol Kunci (aturan lama tidak berubah). Barang yang sudah dikunci membeku pada foto stok saat kunci pertama (selisih tidak berubah saat ada penjualan; tampil "terjual sejak kunci"). Stok barang yang belum dikunci diperbarui tiap 20 detik dan barang yang stoknya bergerak disorot kuning.
- **Peringatan**: layar dan panel memperingatkan penyebab posting akan ditolak yang sekarang dikenal (saldo stok tak sama dengan lapisan, gudang/cabang nonaktif, SO dengan hasil lama, HPP kosong, hitungan perlu diulang). Angkanya PERKIRAAN (tanggal hari ini; tutup buku tidak diperiksa).
- **Excel/CSV** tetap hanya Owner/Finance (rute unduh kini menolak petugas).

## 2. Cara membaca diff (fokus)
| Area | Berkas | Catatan reviewer |
|---|---|---|
| Gerbang | migrasi: `opname_selisih_gerbang` | pelebaran HPP; paritas dengan gerbang simpan; sakelar #662 lewat `to_regclass` (dua IF bersarang) |
| Data hitung | migrasi: `opname_hitung_langsung` | payload memuat `lap` (biaya per lapisan), `beli`, `avg`, `sur`, `kn` = **biaya mentah** ikut ke peramban petugas (bukan hanya angka di layar) |
| Peringatan | migrasi: saldo/lapisan, gudang/cabang, hasil lama | cermin penegak posting; jangkar teks di install check |
| Rumus klien | `src/lib/opname-hitung-langsung.ts` | satu salinan sisi klien; dibuktikan fixtures native + R 600 + N |
| UI | `HitungTabelLangsung.tsx`, `useHitungLangsung.ts`, `HitungForm.tsx` (+props) | tabel Excel-like + kartu HP; titik sambung `infoBarang` untuk #662 |
| Rute unduh | `unduh/route.ts` (+test) | PETUGAS 403 |

## 3. Bukti (native PostgreSQL 17, rantai migrasi penuh + kandidat, data fiktif)
Semua dijalankan ulang pada kode `55654da6` (migrasi tidak berubah sesudah `a2cdd04b`), runner `scripts/test-so-selisih-langsung-postgres.py`, log mentah di `final3/dev-*.log|json`:
| Uji | Hasil |
|---|---|
| GREEN SQL (rantai migrasi penuh + kandidat, rantai TANPA #662) | **222 pernyataan lulus**, 0 gagal; acak R **600 kasus panel vs posting nyata: 0 beda** (523 diposting, 64 ditolak posting dan sudah diperingatkan panel, sisanya dilewati karena HPP kosong); IDENTITY: tidak ada fungsi lama berubah, hanya 3 fungsi baru (`opname_selisih_langsung`, `opname_hitung_langsung`, gerbang internal `opname_selisih_gerbang`); trigger/policy/kolom/indeks sama |
| GREEN bagian C,N,P,G dengan #662 dipasang SESUDAH kandidat | 146 pernyataan lulus (sakelar wajib petugas ON/OFF, paritas dengan penegak simpan) |
| Rollback native | semua fungsi dan skema sama dengan rantai sebelum kandidat |
| Fixtures (rumus klien vs native) | 394 kasus native ditangkap ke `src/lib/__fixtures__/opname-hitung-langsung.cases.json` (kurang 119, lebih 212, lebih-HPP-kosong 40, kurang-perlu-ulang 23; termasuk stok sistem minus); vitest 37 tes lulus terhadap berkas ini |
| RED terhadap migrasi #665 sebelumnya (`b4f62bdf`, `SL_PREV_REF`) | suite baru GAGAL 91 pernyataan (petugas ditolak, fungsi data tidak ada); 131 pernyataan lama tetap lulus -> 3/3 |
| Konkurensi nyata | 5/5: panel dan `opname_hitung_langsung` tidak menunggu kunci baris penjualan (0,10 dtk); posting berjalan tidak ditunggu; sesudah posting panel menolak (SO Selesai); stok = lapisan, neraca nol |
| Perf (4500 barang, 9000 lapisan, 3000 hitungan terkunci, peran authenticated) | 8/8. Panel **1350 ms CPU** (median; target < 2000), data hitung **1780 ms CPU** (target < 3000), tanpa tulis, payload panel 3,36 MB, payload data hitung **1,42 MB**; skala 3000 baris: nilai panel == posting nyata |
| Silang permanen vs `opname_laporan_hitung` (#664) | 9/9: 60 kasus acak, 0 beda; kontrol negatif M12/M19/M24/M63 membuatnya merah |
| Mutan SQL | **58/58** (M01-M08, G07-G18, H01-H25, **S01-S13** baru) + **59/59** (M09-M62 lama) terbunuh = 117/117, 0 selamat |
| Mutan aplikasi | A01-A18 **18/18** + B01-B17 **17/17** terbunuh (vitest per mutan) |
| Vitest pada cabang ini (9 berkas opname) | 116 tes lulus; 6 galat CI putaran sebelumnya (3 tipe + 3 tes) diperbaiki (lihat DELTA bagian F) |
| Pohon gabungan #662 (`merge-check/so-selisih-plus-petugas`) | eslint bersih pada 46 berkas; `tsc -p` terbatas pada 46 berkas itu bersih; vitest 30 berkas / **299 tes lulus** (termasuk `HitungLangsungPetugas.test.tsx`) |
| CI GitHub Actions "Technical checks" | lihat bagian akhir PR (head tepat); `4783e38a` hijau; head akhir dicatat di PROGRESS.md |

**Temuan putaran ini (diperbaiki, RED-dulu bila SQL)**: (1) CI merah di `b431345b` (tipe props `infoBarang`, fixture tanpa `peringatan`, tes unduhan tanpa `peran_lihat`); (2) **regresi perf** 10,7 dtk CPU akibat bendera saldo/lapisan per baris tanpa indeks -> set-based 1,35 dtk; (3) `--red-prev` memakai ref yang sama dengan kandidat setelah push; (4) runner crosscheck mode attach. Rincian: `DELTA-REAL-TIME.md` bagian F.
**Tidak dijalankan ulang putaran ini**: `--neighbours` (6/6 pada putaran sebelumnya; migrasi hanya berubah di dua ekspresi bendera dan dua CTE), HOSTED-PROBE, uji peramban nyata.

## 4. Risiko dan hal yang belum diverifikasi
1. **Pelebaran HPP**: petugas yang lolos gerbang simpan dapat membaca biaya lapisan lewat respons RPC (devtools). Keputusan pemilik; bila ingin dibatasi, batasi ke "boleh menghitung" yang lebih sempit (mis. hanya petugas yang ditugaskan), bukan melonggarkan lagi.
2. **Payload**: 4500 baris ~ 1,42 MB (data hitung) / 3,36 MB (panel Owner/Finance) per muat; polling tiap 20 detik per layar terbuka. Di hosted (<= 574 baris stok per gudang) kecil. Tidak ada cache sisi server.
3. **Indeks `purchase_invoice_layer_proofs(layer_id)`** (review M2) tidak dibuat (bukan syarat; hosted 867 baris).
4. **Tampilan layar sebenarnya** (peramban nyata dengan Supabase/JWT nyata) BELUM diverifikasi: hanya pratinjau dengan data contoh (5 foto dikirim ke grup) + jsdom. PostgREST/JWT asli tidak diuji; fungsi diuji dengan klaim JWT disimulasikan di native.
5. **Periode tutup buku** dan tanggal posting yang berbeda tidak dimodelkan dalam peringatan (dinyatakan di `catatan`).
6. `tsc` penuh lokal OOM di mesin ini; bukti tipe = `tsc -p` terbatas pada berkas yang berubah (bersih) + CI Actions pada head tepat.
7. HOSTED-PROBE.sql belum dijalankan dan belum diperluas untuk `opname_hitung_langsung`; disarankan sebelum apply.
8. #662 bergabung dengan penyelesaian `MERGE-662.md` (cabang `merge-check/so-selisih-plus-petugas`, tidak ada PR; gabungan bersih tanpa konflik teks karena penyelesaian union sudah dibawa; diperiksa lokal: eslint, tsc terbatas, vitest 299 tes). CI Actions pada cabang gabungan hanya jalan bila ada PR/trigger push; bila tidak, bukti = lokal.
9. **Performa**: pada skala ekstrem (4500 baris) satu panggilan data hitung ~1,8 dtk CPU; polling 20 dtk x banyak HP serempak pada gudang sebesar itu akan membebani database. Hosted (<= 574 baris stok per gudang) kira-kira 0,2 dtk. Bila gudang tumbuh: tambah indeks/cache, atau perlebar interval polling.

## 5. Yang diminta ke reviewer
Verifikasi (a) paritas "boleh simpan <=> boleh lihat" (matriks P), (b) tidak ada tulis, (c) fixtures vs rumus klien, (d) mutan gerbang dan peringatan terbunuh, (e) rute unduh menolak petugas, (f) dokumen tidak melebih-lebihkan (klaim "posting berhasil <=> panel aman" sudah dilunakkan).
