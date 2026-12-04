# DELTA — putaran "SO hitung langsung (real time, seperti Excel)" di atas PR #665

Untuk **re-review terfokus**: hanya yang berubah dibanding isi PR #665 yang direview sebelumnya (head `d84e6a16`). #665 BELUM diterapkan ke hosted, jadi migrasi
`20261224500000_so_selisih_langsung.sql` diubah di tempat (tanpa migrasi tambahan). Branch sudah di-rebase ke `origin/main` `a17307b1` (#663 dan #664 sudah merge; diff PR sekarang tidak lagi memuat isi keduanya).

Keputusan pemilik (Andri, 4 Des 2026): "Saya minta SO nya real time". (1) petugas melihat stok sistem; (2) nilai (HPP dan harga jual, Rupiah) terlihat untuk SEMUA petugas SO, bukan hanya Owner/Finance;
(3) berlaku untuk SEMUA SO (sebagian dan global); catatan tambahan: "yang SO live minus qty" = kurang (minus) dan stok sistem minus harus tampil benar. **Ini melebarkan keterlihatan HPP ke petugas hitung secara sadar.**
Aturan lama "layar hitung buta stok sistem" (meeting 14 Agustus) digantikan.

## A. Database (satu berkas migrasi, diubah di tempat)
| # | Perubahan | Mengapa / risiko |
|---|---|---|
| A1 | **Fungsi baru internal `opname_selisih_gerbang(uuid)`** (SECURITY DEFINER, `search_path` kosong, `lock_timeout 8s`, **tanpa EXECUTE klien**). Satu-satunya tempat keputusan "boleh lihat": `auth.uid()` ada + `authenticated`, `deny_admin_online`, gudang ada, `opname_laporan_akses(gudang,false)` -> `OWNER`/`FINANCE_NILAI`/`STAF`; selainnya `42501`. `STAF` = `PETUGAS`. | **Titik risiko utama**: inilah pelebaran HPP. Gerbang memakai fungsi yang SAMA dengan simpan laporan SO (#664) = `stock_document_access(cabang,'pos')` atau shift petshop terbuka milik sendiri di cabang gudang itu (gerbang yang sama dengan `opname_posting_access` dan `cancel_opname_draft`). Pemakai yang tidak boleh MENYIMPAN hitungan tidak boleh MELIHAT, dan sebaliknya (uji paritas). Migrasi menolak dipasang bila ketiga gerbang itu tidak lagi berbunyi sama. |
| A2 | **Sakelar "wajib petugas" (#662)** dibaca di gerbang HANYA bila tabel `opname_petugas_aturan` ada (`to_regclass`, dua IF bersarang karena PostgreSQL merencanakan satu ekspresi utuh). Sakelar ON: hanya petugas AKTIF yang ditugaskan di SO itu (profil aktif), hanya barang dalam kategori tugasnya ("semua barang" = semua); tidak ditugaskan = `42501`. Sakelar OFF atau tabel belum ada = semua yang boleh menghitung. OWNER/FINANCE tidak tersaring. | Migrasi ini TIDAK bergantung pada #662 (nomor `20261224600000` terpasang sesudahnya); diuji dengan dan tanpa #662. Install check menolak bila bentuk tabel #662 berubah. |
| A3 | `opname_selisih_langsung(uuid)`: gerbang lama (OWNER/FINANCE saja) diganti panggilan ke `opname_selisih_gerbang`; baris dan total tersaring kategori untuk petugas; keluaran + `peran_lihat`, `disaring_petugas`. **Rumus nilai tidak berubah** (byte sama selain gerbang). Grant: `revoke` dari `public, anon, authenticated, service_role`, lalu `grant execute ... to authenticated` (anon tidak pernah). | Panel Owner/Finance dan halaman laporan Finance tetap jalan (Owner/Finance lihat cabang/SO seperti semula). |
| A4 | **Fungsi baru `opname_hitung_langsung(uuid)`** (STABLE, SECURITY DEFINER, `search_path` kosong, tanpa tulis, EXECUTE hanya `authenticated`): bahan hitung untuk peramban per barang: `stok` (boleh minus), `harga_jual` (harga cabang), `lap` (lapisan sisa urut FEFO persis posting, hanya FIFO), `kn`, `beli`, `avg` (rata-rata bergerak), `sur` (+`sur_sumber`; HPP untuk selisih LEBIH, sama dengan `opname_surplus_cost`), `valid`, `kunci` (hitungan, foto kunci pertama, terjual/masuk/keluar lain sejak kunci), `foto` (kunci dibuka, foto pertama bertahan). Cakupan: SO sebagian = barang SO + yang sudah dihitung; SO global = semua baris stok gudang (nol dan minus ikut) + yang sudah dihitung + barang berfoto kunci. | Hanya baca; sama dengan panel: tidak mengunci baris stok (kasir tidak menunggu; diuji `--conc` termasuk 1b). Payload dibatasi (4500 baris, < 8 MB; lihat perf). |
| A5 | Install check diperluas (gerbang+kedua fungsi: STABLE/SECURITY DEFINER/`search_path`, tanpa pernyataan tulis, ACL, paritas tiga gerbang, bentuk tabel #662 bila ada). Komentar fungsi diperbarui. | Menjaga tidak ada pelepasan diam-diam. |
| A6 | Identity tetap: fungsi baru hanya tiga; tidak ada fungsi/trigger/policy/kolom/constraint/indeks/relasi LAMA yang berubah. Rollback `ROLLBACK.sql` menghapus ketiga fungsi (urutan: `opname_selisih_langsung`, `opname_hitung_langsung`, gerbang). | |

## B. Aplikasi (semua di `/kasir/opname/[id]`; satu komponen baru, wiring `HitungForm` minimal)
| # | Berkas | Perubahan |
|---|---|---|
| B1 | `src/lib/opname-hitung-langsung.ts` (BARU) | Rumus peramban, satu-satunya salinan sisi klien: `hitungBaris` (sistem = foto kunci bila terkunci, else stok sekarang; selisih = hitungan - sistem, sistem MINUS: 0 terhadap -83 = +83 lebih; kurang = FIFO di atas `lap` / rata-rata bergerak / kekurangan lapisan memakai `kn`/`beli`; lebih = `sur`), `hitungTotal` (minus, plus, neto, belum dihitung, bermasalah, `jumlahSistemMinus`), `bacaHitungLangsung` (pembaca ketat, angka string diterima). Belum dihitung BUKAN nol. |
| B2 | `hitung-langsung-actions.ts` (BARU) | Server action tipis `muatHitungLangsung(orderId)`: uuid dicek, RPC dipanggil; `42501`/belum terpasang/`P0001` = `ditolak` (layar kembali ke tampilan lama TANPA angka sistem); galat sementara = coba lagi. |
| B3 | `useHitungLangsung.ts` (BARU) | Hook: state per ketukan (`useMemo`), polling tiap 20 detik hanya saat tab terlihat + segar saat tab kembali, sorot barang yang stoknya bergerak sejak layar dibuka, foto sementara saat Kunci ditekan, Buka kunci mempertahankan foto pertama. Tidak ada setState di effect (lint). |
| B4 | `HitungTabelLangsung.tsx` (BARU) | Tampilan: tabel Excel-like (kolom Barang menempel/sticky, tanpa bungkus 3-4 baris), kolom Sistem / Hitungan / Selisih / HPP satuan / Nilai HPP / Harga jual / Nilai jual; badge selisih "+4 PCS · lebih" (biru) / "-3 PCS · kurang" (merah, tanda dan kata); stok sistem minus merah + "stok sistem MINUS" + banner; ringkasan total minus/plus/neto/belum; bagian "Bermasalah" (HPP kosong, hitungan perlu diulang) naik ke atas + tombol lompat + saringan; blok "Belum dihitung" terpisah di bawah tabel; kartu per barang di HP (isian besar, lencana selisih, tombol Kunci lebar); tombol bergaya tombol; unduh Excel/CSV hanya Owner/Finance. |
| B5 | `HitungForm.tsx` (diubah) | + props `langsungAwal`, `muatLangsung`; komentar "layar buta" diganti; `{langsung ? <HitungTabelLangsung/> : tabel lama}`. Nol perubahan pada Kunci/Buka/Simpan: hitungan TETAP hanya tersimpan saat Kunci (isian yang belum dikunci hanya di layar, tidak disimpan). Dirancang agar konflik dengan #662 (petugas) dan mode laporan #664 minimal. |
| B6 | `DaftarHitung.tsx`, `page.tsx` | Memuat data awal lewat RPC (`ditolak` -> `null` -> tampilan lama), meneruskan `muatLangsung`. |
| B7 | `opname-selisih-langsung.ts`, `SelisihLangsungPanel.tsx` (+test) | `peran_lihat` dibaca; panel Owner/Finance disembunyikan untuk `PETUGAS` (layar hitungnya sudah memuat angka yang sama). Halaman laporan Finance dan Excel/CSV tidak berubah. |

## C. Pengujian (semua baru/diperluas)
| Berkas | Isi |
|---|---|
| `supabase/tests/so_selisih_langsung.sql` | Bagian baru N (data hitung vs panel vs posting, beku, BUKA kunci, stok MINUS N8), P (matriks peran/cabang/sakelar ON-OFF/paritas simpan-baca, nonaktif, anon, Admin Online), Q (kategori), G1/C1 diubah (gerbang), FIX (pembuat fixture). |
| `scripts/test-so-selisih-langsung-postgres.py` | RED-prev (migrasi #665 sebelumnya GAGAL di N/P/Q), green, fixtures, mutan (M01-M08 ditulis ulang untuk gerbang baru + G07-G18 + H01-H25), perf 4500 baris + payload + tanpa-tulis, conc 1b. |
| `src/lib/__fixtures__/opname-hitung-langsung.cases.json` | >= 150 kasus dari PostgreSQL native (bahan + hasil posting nyata); dijalankan ulang di vitest terhadap kode TypeScript. |
| vitest | `opname-hitung-langsung.test.ts` (rumus, stok minus, fixtures native), `HitungLangsung.test.tsx` (mengetik menghitung ulang, belum dihitung terpisah, terkunci beku, bermasalah, polling, peran, HP, stok MINUS), `hitung-langsung-actions.test.ts`, panel Owner. |

## D. Yang SENGAJA tidak berubah
`post_opname_atomic`, `stock_out_fifo`, `stock_in_fifo`, `opname_surplus_cost`, `opname_posting_access`, `cancel_opname_draft`, `opname_laporan_akses`, `opname_counts` dan policy-nya, tombol Kunci/Buka/Simpan, aturan "hitungan hanya tersimpan saat Kunci", halaman laporan Finance, Excel/CSV (tetap hanya Owner/Finance).

## E. Hal yang paling perlu dilihat reviewer
1. `opname_selisih_gerbang` (kelas, sakelar #662, `to_regclass` + dua IF bersarang) dan paritas dengan gerbang simpan (matriks P di suite; mutan M01-M08, G07-G18).
2. Pelebaran HPP: petugas mana pun yang lolos gerbang simpan melihat HPP, nilai lapisan (`lap`), harga beli master (`beli`) lewat jawaban RPC (jawaban mentah memuat biaya lapisan; bukan hanya angka di layar). Ini konsekuensi keputusan pemilik; batasi ke "boleh menghitung" saja.
3. Kesetiaan rumus peramban terhadap posting (fixtures native + R 600 kasus + N).
4. `opname_hitung_langsung` memuat `kn`/`avg`/`sur` hanya bila relevan; pastikan stok minus tidak menghasilkan potensi minus pada "belum dihitung" (N8).
