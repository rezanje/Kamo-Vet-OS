# BRIEF REVIEW: banner SO parsial di layar TUTUP SHIFT (informasi saja)

Permintaan Andri (7 Des 2026): saat tutup shift kasir, tampilkan informasi SO parsial hari itu: berapa KURANG, LEBIH, NETO (balance). Hanya informasi.

## Keputusan pemilik yang tercatat (jangan diubah tanpa persetujuan)
1. "Closing" = TUTUP SHIFT KASIR (layar yang difoto ke grup + laporan shift untuk atasan). Bukan alert operasional global.
2. Banner MERAH tebal bila ada selisih kurang (berapa pun nilainya); abu-abu tenang bila tidak ada laporan / tidak ada selisih; AMBAR bila hanya ada lebih.
3. **Modal/HPP TIDAK dicantumkan untuk peran mana pun** ("modalnya jangan dicantumkan"). Rupiah yang tampil = **NILAI JUAL** (harga jual x selisih): kurang, lebih, neto. Kasir, Owner, Finance melihat angka yang sama. Fungsi database tidak menghitung, membaca, atau mengirim modal/HPP sama sekali.
4. 'MELEWATI BATAS' bila **nilai jual** kurang >= Rp300.000 per cabang per hari (konstanta `AMBANG_MELEWATI_BATAS_SO_PARSIAL`). Batas alert global `stock_opname_variance` (operational_alert_settings) TIDAK disentuh.
5. Tetap informasi: stok dan jurnal tidak berubah. Banner tidak punya form/tombol submit; Enter tidak bisa menutup banner atau mengirim penutupan.

## Layar yang dipasangi
| Layar | Siapa | Catatan |
|---|---|---|
| `/kasir/tutup` (form tutup shift, shift terbuka) | kasir | banner "HARI INI" di LUAR `<form>` |
| `/kasir/tutup/[shiftId]` ("Shift Ditutup", layar yang difoto) | pembuka shift | tanggal = tanggal tutup shift (WIB) |
| `/pos/shift/[id]` (laporan shift dari Riwayat Tutup Shift) | Owner/Finance/atasan | tautan "Buka daftar laporan SO" hanya Owner/Admin/Admin Umum (Finance tidak punya modul pos) |
Klinik tidak dipasangi (tidak ada SO). Layar yang ada tetapi bukan "closing" harian toko: `/kasir/setoran`, `/kas-bank/setoran` (setoran kas), `/api/cron/akhir-bulan`, `/keuangan/tutup-buku`, `/keuangan/closing-hpp` (tutup buku/HPP bulanan), `/laporan/operasional-penjualan` (alert global, TIDAK diubah). Catatan: kartu "Rincian Tutup Shift" yang sudah ada memuat "MODAL AWAL" = uang awal laci kasir, bukan modal barang; tidak disentuh.

## Perubahan
* DB (migrasi 20261224800000, **belum dipasang di hosted**): SATU fungsi baca `ringkasan_so_parsial_tutup_shift(p_branch, p_tanggal, p_limit=10)`: SECURITY DEFINER, STABLE, `search_path=''`, `deny_admin_online`, EXECUTE hanya `authenticated`. Mengembalikan total satu cabang satu hari (laporan aktif, batal dikecualikan, revisi terakhir sekali), total NILAI JUAL (`jual_minus`, `jual_plus`, `jual_neto`), dan daftar nomor bukti LSP (maks 10) dengan nama barang selisih + pcs. Kunci jawaban hanya `total_laporan, total, nilai, baris`. Kode fungsi tidak menyebut hpp, modal, buy_price, unit_cost, atau stock_layers (diperiksa saat pasang dan oleh suite).
* Pagar: Admin Online ditolak; anon/tanpa profil/nonaktif ditolak; cabang di luar jangkauan ditolak; OWNER/FINANCE/ADMIN/ADMIN_UMUM yang lolos pagar baca #664 (`opname_laporan_akses`); kasir/staf HANYA bila ia pembuka shift petshop di cabang itu dan tanggalnya = hari ini (shift terbuka) atau tanggal tutup shiftnya sendiri (Asia/Jakarta).
* Aplikasi: `src/lib/so-parsial-closing.ts` (parser ketat: menolak jawaban yang memuat kunci modal/HPP/harga, loader yang tidak pernah melempar), `src/components/RingkasanSoParsial.tsx` (komponen sinkron), 3 halaman di atas. `opname-laporan.ts`: hanya `export` satu validator.
* Tidak diubah: `operational-alerts-server.ts` (`opnameMinusPerBranch`), `operational_alert_settings`, tabel/RPC #664, stok, jurnal.
* Aplikasi lebih dulu dari migrasi aman: RPC belum ada (PGRST202/42883) = banner tidak tampil (bukan "Tidak ada SO parsial"); ditolak/galat lain = satu kalimat abu-abu; layar tutup shift tetap utuh.

## Bukti
* RED dulu: vitest lib (7 dari 11 gagal sebelum diubah), halaman (6 dari 7 gagal sebelum dipasang), SQL suite (42 asersi gagal pada rantai tanpa kandidat; 5 gagal pada kandidat versi sebelumnya yang masih memuat modal).
* vitest baru: 11 (lib) + 12 (komponen) + 7 (halaman); eslint bersih pada berkas yang disentuh; `tsc --noEmit` rc=0; `peran-admin-sebaran` hijau.
* Native PostgreSQL 17 (rantai penuh 509 migrasi + kandidat), `scripts/test-so-parsial-tutup-shift-postgres.py`:
  * suite `supabase/tests/so_parsial_tutup_shift.sql`: 53 asersi hijau (isi dihitung tangan dan oleh jumlah baris: kurang 3 barang/5 pcs, lebih 1/3 pcs, nilai jual kurang -5000, lebih 3000, neto -2000; batal/kemarin/cabang B/belum disimpan tidak ikut; revisi sekali; kunci jawaban persis; tidak ada hpp/modal/harga dalam jawaban; matriks peran: Owner, Finance, Admin, Admin Umum, kasir shift terbuka/tutup hari ini/tutup kemarin/tutup 01:00 WIB, kasir cabang B, staf dua cabang, staf tanpa shift, dokter, staf shift klinik, Admin Online, Owner nonaktif, anon, tanpa profil, klaim jwt service_role/anon, ADMIN tanpa modul pos);
  * identitas: hanya SATU fungsi baru; tidak ada fungsi/trigger/policy/kolom/constraint/index/ACL tabel yang berubah; fungsi #664 byte-identik; dipasang dua kali = gagal tertutup; tanpa tabel #664 = gagal tertutup;
  * ROLLBACK native: semua digest kembali sama dengan rantai sebelum kandidat;
  * 'tidak ada tulisan': md5 seluruh tabel sama sebelum/sesudah semua panggilan; fungsi STABLE;
  * Admin Online: guard_all()/fence_all() 0/0; tidak ada fungsi SECURITY DEFINER klien tanpa deny_admin_online;
  * mutan: 43 dari 43 mati (39 pada putaran penuh + 4 diulang setelah anchor diperbaiki); termasuk mutan yang MENAMBAH modal ke keluaran (nama kunci hpp_minus dan nama netral), membaca harga beli per barang, membaca lapisan stok; varian dengan pemeriksaan pasang dilonggarkan supaya suite sendiri yang membunuhnya; 3 mutan setara dibuang (alasan di docstring runner);
  * tetangga: suite #664 `so_partial_laporan.sql` hijau dengan jumlah asersi sama dengan dan tanpa kandidat.

## Belum terbukti / risiko
* Belum diuji di layar live (migrasi belum dipasang; harus ada go terpisah). Pratinjau memakai data contoh.
* `tanggal` yang dipakai = tanggal laporan (kolom "Tanggal" di daftar laporan, diisi penghitung), bukan jam simpan. Laporan disimpan hari ini dengan tanggal mundur tidak muncul di banner hari ini.
* Nilai jual = harga jual saat laporan disimpan x selisih (angka dari #664), bukan pembukuan. Satuan "pcs" di banner = jumlah mentah semua satuan (kg/pcs/dll dijumlah), sesuai contoh pemilik.
* Suite penuh vitest di mesin ini gagal lingkungan (Node 26, storage); CI yang menghakimi.

## Cara pasang (setelah go terpisah)
Migrasi hanya menambah satu fungsi; pastikan nomor > max hosted (saat ditulis 20261224700000), jalankan migrasi, lalu app deploy (urutan bebas, app aman tanpa fungsi). Rollback: `ROLLBACK.sql` (satu `drop function`).
