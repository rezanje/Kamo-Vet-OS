# PLAN-RILIS — Bahan Operasional Medis (17 Des 2026)

Status: DRAFT. Belum ada migrasi dipasang di hosted, belum ada merge, belum ada pesan terkirim.

## Kenapa perlu izin Reza
Fitur baru + jurnal baru (Dr akun beban / Cr 170001) + objek DB baru + 1 trigger tambahan di `prescription_items`.
Aturan repo (AGENTS.md): satu merge per slot rilis 13.00 / 21.00 WIB. Tidak ada merge/pasang tanpa izin Reza.

## Urutan (setelah izin)
1. **Keputusan akun beban** (Reza/akuntan): buat akun baru (usul 740024 Beban Bahan Operasional Medis) lewat layar COA, atau pilih akun yang ada. Migrasi TIDAK membuat akun.
2. **PR-A (DB, draft)** — terapkan migrasi `20261226200000_bahan_operasional_medis.sql` oleh Owner Supabase (aditif; fitur MATI: `aktif=false`, `beban_code=null`). Cek ulang nomor migrasi > hosted max dan PR lain yang membuka migrasi baru tepat sebelum pasang.
   Baca-balik setelah pasang: 6 tabel ada, RLS aktif, setelan `aktif=false`, md5 fungsi lama tidak berubah (digest).
3. **PR-B (aplikasi, ditumpuk)** — merge di slot 13.00 atau 21.00 WIB, SHA-pinned, CI "Technical checks" hijau pada head persis; verifikasi Production versi = SHA merge.
4. **Aktivasi (Owner, tanpa deploy):** Pengaturan Bahan Operasional Medis -> pilih akun beban, tandai kategori "Bahan Operasional Medis", peran yang boleh, lalu centang Aktif.
5. **Data awal (Owner):** buat/ubah kategori barang -> pindahkan barang sarung tangan/spuit/alkohol/kapas/masker/kasa ke kategori itu (lewat master barang; bukan migrasi). Spuit/jarum yang sudah jadi BMHP tindakan tertentu tetap BMHP (satu barang tidak boleh keduanya).
6. **UAT 1 klinik (pilot):** 1 perawat catat 1 dokumen kecil; cek stok turun tepat, jurnal Dr beban/Cr 170001 sama dengan biaya FIFO, laporan buku besar; Owner batalkan dokumen uji; stok & jurnal kembali. Baru buka untuk semua klinik.

## Rollback
- Sebelum ada dokumen: `docs/rollback/2026-12-17-bahan-operasional-medis.sql` (menolak bila ada dokumen).
- Sesudah ada dokumen: matikan saklar `aktif`, batalkan dokumen (Owner). Jangan menghapus tabel/jurnal.
- Aplikasi: revert merge PR-B (halaman hilang; DB tetap aman karena saklar mati).

## Belum dicakup (tahap berikut, tercatat)
- Laporan per cabang/tanggal/barang/pencatat + unduh Excel (app-only; pola kamo-list-totals-app-only).
- Pagar DB agar barang kategori khusus tidak bisa dijual lewat POS/obat klinik (sekarang hanya disaring di pemilih aplikasi; BMHP baru sudah dijaga DB).
- Akses khusus per akun (Akses Grup) belum dipakai: gerbang DB memakai peran di setelan + modul Klinik.
