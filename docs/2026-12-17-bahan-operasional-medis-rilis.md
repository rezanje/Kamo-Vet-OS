# PLAN-RILIS — Bahan Operasional Medis (17 Des 2026)

Status: DRAFT. Belum ada migrasi dipasang di hosted, belum ada merge, belum ada pesan terkirim.

## Kenapa perlu izin Reza
Fitur baru + jurnal baru (Dr akun beban / Cr 170001) + objek DB baru + 1 trigger tambahan di `prescription_items` (SEKSI TERPISAH: mengubah alur BMHP klinik begitu fitur diaktifkan; perlu izin eksplisit Reza untuk bagian ini).
Aturan repo (AGENTS.md): satu merge per slot rilis 13.00 / 21.00 WIB. Tidak ada merge/pasang tanpa izin Reza.

## Urutan (setelah izin)
1. **Akun beban: SUDAH DIPUTUSKAN (18 Des, Andri): 740024 "Beban Operasional Medis"** dan akun itu SUDAH ADA di COA hosted (dicek hanya-baca). Tidak ada langkah/migrasi pembuat akun. Di Pengaturan, akun 740024 terpilih sebagai default bila ada & aktif (Owner tetap bisa memilih akun lain dan harus menekan Simpan). Bila akun itu nonaktif/hilang: Pengaturan menampilkan peringatan dan pencatatan ditolak dengan pesan `BOM_AKUN: akun beban 740024 tidak ditemukan atau tidak aktif di COA`.
2. **PR-A (DB, draft)** — terapkan migrasi `20261226200000_bahan_operasional_medis.sql` oleh Owner Supabase (aditif; fitur MATI: `aktif=false`, `beban_code=null`; akun 740024 baru terpilih Owner di Pengaturan). Cek ulang nomor migrasi > hosted max dan PR lain yang membuka migrasi baru tepat sebelum pasang.
   Baca-balik setelah pasang: 6 tabel ada, RLS aktif, setelan `aktif=false`, md5 fungsi lama tidak berubah (digest).
3. **PR-B (aplikasi, ditumpuk)** — merge di slot 13.00 atau 21.00 WIB, SHA-pinned, CI "Technical checks" hijau pada head persis; verifikasi Production versi = SHA merge.
4. **Aktivasi (Owner, tanpa deploy):** Pengaturan Bahan Operasional Medis -> pilih akun beban, atur daftar barang, peran yang boleh, lalu centang Aktif (inilah saat aturan BMHP baru berlaku).
5. **Data awal (Owner):** setelah daftar di-ACC Reza/Andri, jalankan `docs/seed/2026-12-18-bahan-operasional-medis-daftar-usulan.sql` (dry-run dulu) atau atur barang satu per satu di Pengaturan / layar edit barang (status Tidak / Ya hanya Bahan Operasional / Ya juga BMHP). Sebelum Aktif dicentang BMHP tidak berubah; sesudahnya barang "hanya Bahan Operasional" tidak bisa jadi BMHP baru.
6. **UAT 1 klinik (pilot):** 1 perawat catat 1 dokumen kecil; cek stok turun tepat, jurnal Dr beban/Cr 170001 sama dengan biaya FIFO, laporan buku besar; Owner batalkan dokumen uji; stok & jurnal kembali. Baru buka untuk semua klinik.

## Rollback
- Sebelum ada dokumen: `docs/rollback/2026-12-17-bahan-operasional-medis.sql` (menolak bila ada dokumen).
- Sesudah ada dokumen: matikan saklar `aktif`, batalkan dokumen (Owner). Jangan menghapus tabel/jurnal.
- Aplikasi: revert merge PR-B (halaman hilang; DB tetap aman karena saklar mati).

## Belum dicakup (tahap berikut, tercatat)
- Laporan per cabang/tanggal/barang/pencatat + unduh Excel (app-only; pola kamo-list-totals-app-only).
- Pagar DB agar barang kategori khusus tidak bisa dijual lewat POS/obat klinik (sekarang hanya disaring di pemilih aplikasi; BMHP baru sudah dijaga DB).
- Akses khusus per akun (Akses Grup) belum dipakai: gerbang DB memakai peran di setelan + modul Klinik.
