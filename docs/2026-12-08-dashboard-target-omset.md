# Dashboard: Target Omset Bulan Ini (permintaan Andri, 8 Des 2026)

Kartu di Dashboard (tampilan Keuangan), tepat di bawah empat angka ringkas dan di atas "Ringkasan Transaksi & Pelanggan".

## Definisi (satu sumber, tidak dihitung ulang di aplikasi)
- **Omzet** = definisi kartu "Ringkasan Transaksi" dan laporan "Transaksi per Cabang": struk kasir (POS + online), invoice klinik, dan faktur grosir yang
  tidak batal, dikurangi retur/refund, tanggal 1 sampai hari ini menurut **WIB**. Klinik (cabang "Kamo Pets Clinic …") dan petshop sama-sama dihitung.
- **Target** = tabel `sales_targets` (menu Penjualan > Target), basis **omzet**, baris per cabang atau per perusahaan. Baris per karyawan, per kategori,
  atau berbasis laba **diabaikan**.
  - Peran yang boleh membaca **semua** cabang aktif dan ada target perusahaan (cabang kosong): target perusahaan dipakai (aturan sama dengan laporan Operasional & Penjualan).
  - Selain itu: jumlah target cabang yang boleh dibaca peran itu. Omzet yang dibandingkan hanya dari cabang yang punya target; omzet cabang tanpa target disebut terpisah.
  - Tidak ada target = kartu menulis "Target <bulan> belum diisi" (+ tautan ke Penjualan > Target untuk Owner, Admin, dan Admin Umum; Finance diminta menghubungi Owner/Admin). Tidak ada angka karangan.
- **Persen tercapai** = omzet ÷ target. **Sisa target** = target − omzet (tidak negatif). **Hari berlalu** = tanggal hari ini (hari ini ikut dihitung walau belum selesai);
  **sisa hari** = hari dalam bulan − hari berlalu.
- **Laju harian yang dibutuhkan** = sisa target ÷ sisa hari (di hari terakhir: seluruh sisa target harus tercapai hari itu; bila sudah tercapai: tidak ada).
- **Proyeksi akhir bulan** = omzet ÷ hari berlalu × hari dalam bulan (garis lurus).
- **Status** (kata + ikon + warna): Tercapai (omzet ≥ target) · Di jalur (proyeksi ≥ target) · Sedikit di bawah jalur (proyeksi ≥ 90% target) · Tertinggal (< 90%).
- Daftar **per cabang** (batang kemajuan, yang paling tertinggal di atas) muncul bila peran itu bisa melihat lebih dari satu cabang.

## Siapa yang melihat
Peran yang sama dengan kartu Ringkasan Transaksi: OWNER, ADMIN, ADMIN_UMUM, FINANCE (aktif). Admin Online, staf, dokter: tidak (database menolak, kartu tidak tampil).
Cabang dibatasi persis seperti RLS (`user_can_access_branch`). Hanya baca; tidak ada penulisan.

## Teknis
- Migrasi `20261225400000_dashboard_target_omset.sql`: fungsi baru `public.dashboard_target_omset(p_hari date default null) returns jsonb` (STABLE, SECURITY DEFINER, search_path kosong,
  Admin Online ditolak, EXECUTE hanya `authenticated`). Aplikasi lama tidak memanggilnya; aplikasi baru menyembunyikan kartu bila fungsi belum ada.
- Uji native: `scripts/test-dashboard-target-omset-postgres.py` (omzet per cabang == `dashboard_ringkasan_transaksi` untuk setiap pengguna × header cabang × tanggal; aturan target; pagar; mutan).
- Rollback: `docs/rollback/2026-12-08-dashboard-target-omset-ROLLBACK.sql`.
