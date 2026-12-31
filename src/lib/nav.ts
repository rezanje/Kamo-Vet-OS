// Navigation + tile config.
//
// Penggolongan modul & urutan tile MENGIKUTI Accurate Online, sesuai spek klien
// `Dokumen/UI ERP KAMO 2026.pdf` (keputusan boss 2026-07-28). Tile yang dicoret ✗
// di PDF tidak dibawa ke sini. Tile bertanda "khusus VetOS" adalah tambahan di
// luar Accurate (klinik, POS kasir, quest, dll) dan ditaruh di akhir grup.
//
// `href` is set only on tiles that have a real page; the rest render as
// "dalam pengembangan" until their module lands. Audit lengkap gap-nya:
// `docs/GAP-MENU-ACCURATE-2026-07.md`.

export type Module = { id: string; label: string; icon: string };

export type Tile = {
  label: string;
  icon: string;
  bg: string;
  fg: string;
  href?: string; // real route, if built
  nw?: boolean; // "Baru" badge
  p2?: boolean; // Fase 2 (disabled)
};

// Urutan sidebar: modul khusus VetOS (operasional harian) dulu, lalu 10 modul
// Accurate persis urutan sidebar-nya di PDF.
export const MODULES: Module[] = [
  { id: "dashboard", label: "Dashboard", icon: "ti-layout-dashboard" },
  { id: "klinik", label: "Klinik", icon: "ti-stethoscope" },
  { id: "crm", label: "CRM", icon: "ti-heart-handshake" },
  { id: "hris", label: "HRIS", icon: "ti-users" },
  { id: "pengaturan", label: "Pengaturan", icon: "ti-settings" },
  { id: "perusahaan", label: "Perusahaan", icon: "ti-building-skyscraper" },
  { id: "buku-besar", label: "Buku Besar", icon: "ti-book-2" },
  { id: "kas-bank", label: "Kas & Bank", icon: "ti-building-bank" },
  { id: "penjualan", label: "Penjualan", icon: "ti-receipt-2" },
  { id: "pembelian", label: "Pembelian", icon: "ti-shopping-cart" },
  { id: "pos", label: "Persediaan", icon: "ti-forklift" },
  { id: "aset-tetap", label: "Aset Tetap", icon: "ti-building-warehouse" },
  { id: "pajak", label: "Pajak", icon: "ti-receipt-tax" },
  { id: "laporan", label: "Daftar Laporan", icon: "ti-chart-pie" },
];

// Prefix URL lama yang tidak lagi jadi modul sidebar, tapi anak-anaknya masih
// dipakai — dipakai Breadcrumb supaya judulnya tidak jadi slug mentah.
const PATH_ALIAS: Record<string, string> = {
  keuangan: "Daftar Laporan",
  kasir: "POS Petshop",
  me: "Dashboard Pribadi",
  okr: "OKR",
};

export const MODULE_LABEL: Record<string, string> = {
  ...PATH_ALIAS,
  ...Object.fromEntries(MODULES.map((m) => [m.id, m.label])),
};

// Hak akses per peran pindah ke `lib/akses.ts` (migrasi 0101) supaya sidebar dan
// middleware memakai satu aturan yang sama, dan pemilik bisa mengubahnya lewat
// layar Akses Grup tanpa ganti kode.

const G = { bg: "#e8f5ee", fg: "#16a34a" }; // green  — transaksi
const B = { bg: "#eff6ff", fg: "#2563eb" }; // blue   — master data
const P = { bg: "#f3f0ff", fg: "#7c3aed" }; // purple — tools & log
const R = { bg: "#fef2f2", fg: "#dc2626" }; // red
const A = { bg: "#fffbeb", fg: "#d97706" }; // amber

export const TILES: Record<string, Tile[]> = {
  // ── Modul khusus VetOS (tidak ada di Accurate) ──────────────────────────────
  klinik: [
    { label: "Registrasi pasien", icon: "ti-user-plus", ...G, href: "/klinik/registrasi" },
    { label: "Antrian digital", icon: "ti-list-numbers", ...G, href: "/klinik/antrian" },
    { label: "Rekam medis", icon: "ti-medical-cross", ...G, href: "/klinik/rekam-medis" },
    { label: "Impor rekam medis", icon: "ti-file-import", ...B, nw: true, href: "/klinik/rekam-medis/impor" },
    { label: "Rawat inap", icon: "ti-bed", ...G, href: "/klinik/rawat-inap" },
    { label: "Kandang", icon: "ti-layout-grid", ...G, nw: true, href: "/klinik/rawat-inap/kandang" },
    // Pet Hotel (permintaan Andri, 1 Des 2026): jadwal feeding, catat visit, dokumentasi, laporan. Masuk lewat Rawat Inap tipe Pet hotel.
    { label: "Pet hotel", icon: "ti-paw", ...G, nw: true, href: "/klinik/pet-hotel" },
    { label: "Racik obat", icon: "ti-flask", ...G, href: "/klinik/racik" },
    { label: "Aturan Klinik DEMO", icon: "ti-adjustments", ...G, href: "/klinik/aturan-demo" },
    { label: "Form Persetujuan Rawat Inap", icon: "ti-file-check", ...G, href: "/klinik/persetujuan" },
    { label: "Follow up", icon: "ti-calendar-event", ...A, href: "/klinik/follow-up" },
    { label: "Bahan operasional medis", icon: "ti-first-aid-kit", ...G, nw: true, href: "/klinik/bahan-operasional" },
    { label: "Bahan baku klinik", icon: "ti-flask-2", ...B, href: "/klinik/bahan-baku" },
    { label: "Katalog racikan resmi", icon: "ti-book", ...B, href: "/klinik/katalog-racikan" },
    { label: "Jadwal dokter", icon: "ti-calendar-event", ...B, nw: true, href: "/klinik/jadwal-dokter" },
    { label: "Maintenance alat medis", icon: "ti-tool", ...B, nw: true, href: "/klinik/maintenance" },
    { label: "Booking online", icon: "ti-calendar-plus", ...G, nw: true, href: "/klinik/booking" },
  ],
  crm: [
    // Kode voucher tidak lagi berdiri sendiri di menu — pintunya lewat Promo,
    // di mana keduanya sudah dipasangkan sebagai tab.
    { label: "Promo & Voucher", icon: "ti-speakerphone", ...G, href: "/crm/promo" },
    { label: "Pelanggan", icon: "ti-users-group", ...B, href: "/crm/pelanggan" },
    { label: "Kategori Pelanggan", icon: "ti-crown", ...B, href: "/crm/kategori-pelanggan" },
    // Grooming Loyalti (Andri, 7 Des 2026: "yang berkaitan dengan loyalti pindahkan ke CRM"): satu pintu; tab Pengaturan dan Laporan ada di dalam halamannya.
    // Hak buka TETAP hak lama (pengaturan.grooming-loyalti / laporan.grooming-loyalti): lihat lib/rute-pindah.ts.
    { label: "Grooming Loyalti", icon: "ti-scissors", ...B, nw: true, href: "/crm/grooming-loyalti" },
    // Follow up pelanggan (permintaan Pak Andri, 15 Nov 2026): lama tidak balik, pengingat grooming, follow up hari ini.
    { label: "Follow up pelanggan", icon: "ti-message-heart", ...A, nw: true, href: "/crm/follow-up" },
    // Pipeline Follow-up (Andri, 9 Des 2026): daftar kerja per cabang, naskah, catat hasil, STOP/izin, template pesan. Menu hidup hanya bila Owner menyalakannya; hak buka = hak Follow up pelanggan (lib/rute-pindah.ts).
    { label: "Pipeline follow-up", icon: "ti-list-check", ...A, nw: true, href: "/crm/pipeline-follow-up" },
    // Komplain Pelanggan (permintaan Pak Andri, 24 Nov 2026): daftar, dashboard, kategori. Hak ditentukan database, bukan modul (lihat SELALU_BOLEH di akses.ts).
    { label: "Komplain pelanggan", icon: "ti-message-report", ...A, nw: true, href: "/crm/komplain" },
    { label: "Dashboard komplain", icon: "ti-chart-bar", ...A, nw: true, href: "/crm/komplain/dashboard" },
    { label: "Status Ulasan", icon: "ti-star-half", ...B, nw: true, href: "/crm/status-ulasan" },
    { label: "Retention (WA)", icon: "ti-brand-whatsapp", ...P },
    { label: "Owner dashboard", icon: "ti-dashboard", ...P },
  ],
  hris: [
    { label: "Karyawan", icon: "ti-user-circle", ...B, href: "/hris/karyawan" },
    { label: "Absensi", icon: "ti-map-pin-check", ...G, href: "/hris/absensi" },
    { label: "Jadwal", icon: "ti-calendar-time", ...G, href: "/hris/jadwal" },
    { label: "Slip Gaji", icon: "ti-moneybag", ...G, href: "/hris/penggajian" },
    { label: "Menu Karyawan", icon: "ti-id-badge", ...G, href: "/me" },
    { label: "Cuti & lembur", icon: "ti-beach", ...G, href: "/hris/cuti" },
    { label: "Pengajuan (koreksi absen/lembur/kasbon/reimburse)", icon: "ti-file-check", ...G, href: "/hris/pengajuan" },
    { label: "KPI karyawan", icon: "ti-chart-dots", ...P, href: "/hris/kpi" },
    { label: "Komponen gaji", icon: "ti-coin", ...B, href: "/hris/komponen-gaji" },
    { label: "Master shift", icon: "ti-clock-hour-8", ...B, href: "/hris/shift" },
    { label: "Verifikasi wajah", icon: "ti-scan-eye", bg: "#f3f4f6", fg: "#9ca3af", p2: true },
  ],

  // ── 10 modul Accurate ───────────────────────────────────────────────────────
  pengaturan: [
    { label: "Preferensi", icon: "ti-adjustments", ...A },
    { label: "Akses Grup", icon: "ti-users-plus", ...A, href: "/pengaturan/akses-grup" },
    { label: "Pengguna", icon: "ti-shield", ...A, href: "/pengaturan/pengguna" },
    { label: "Penomoran", icon: "ti-list-numbers", ...A, nw: true, href: "/pengaturan/penomoran" },
    { label: "Desain Cetakan", icon: "ti-printer", ...A },
    { label: "Penyetuju Transaksi", icon: "ti-user-check", ...A, nw: true, href: "/pengaturan/penyetuju" },
    { label: "Cabang & gudang", icon: "ti-building-store", ...B, href: "/pengaturan/cabang" },
    { label: "Konfigurasi loyalty", icon: "ti-star", ...B, href: "/pengaturan/tier" },
    { label: "Aturan gaji", icon: "ti-adjustments-dollar", ...B, href: "/pengaturan/gaji" },
    { label: "Operasional Klinik", icon: "ti-activity-heartbeat", ...A, nw: true, href: "/pengaturan/operasional-klinik" },
    { label: "Alert Operasional", icon: "ti-bell-ringing", ...R, nw: true, href: "/pengaturan/alert-operasional" },
    { label: "WA Engine (7 trigger)", icon: "ti-brand-whatsapp", ...B, href: "/pengaturan/wa-engine" },
    { label: "Pengumuman Fitur", icon: "ti-speakerphone", ...A, nw: true, href: "/pengaturan/pengumuman" },
  ],
  perusahaan: [
    { label: "Cabang", icon: "ti-building-community", ...B, href: "/perusahaan/cabang" },
    { label: "Gudang", icon: "ti-building-warehouse", ...B, href: "/perusahaan/gudang" },
    { label: "Transaksi Berulang", icon: "ti-repeat", ...G, href: "/keuangan/jurnal-berulang" },
    { label: "Proses Akhir Bulan", icon: "ti-calendar-stats", ...G, href: "/keuangan/tutup-buku" },
    { label: "Transaksi Favorit", icon: "ti-star", ...P },
    { label: "Persetujuan (Approval)", icon: "ti-file-check", ...P, href: "/pengaturan/penyetuju" },
    { label: "Kalender", icon: "ti-calendar", ...P },
    { label: "Log Aktifitas", icon: "ti-history", ...P, href: "/perusahaan/log-aktifitas" },
  ],
  "buku-besar": [
    { label: "Akun Perkiraan", icon: "ti-clipboard-list", ...B, href: "/keuangan/coa" },
    // "Pencatatan Beban" dihapus dari menu (meeting 14 Agustus): fungsinya sama
    // dengan Kas Keluar / Petty Cash. Riwayat bebannya digabung ke layar itu.
    { label: "Pencatatan Gaji", icon: "ti-cash", ...G, href: "/hris/penggajian" },
    { label: "Jurnal Umum", icon: "ti-table", ...G, href: "/keuangan/jurnal" },
    { label: "Monitor Anggaran", icon: "ti-device-desktop-analytics", ...P, href: "/buku-besar/monitor-anggaran" },
    { label: "Transfer Anggaran", icon: "ti-arrows-transfer-down", ...G, href: "/buku-besar/transfer-anggaran" },
    { label: "Anggaran", icon: "ti-chart-arrows-vertical", ...A, href: "/buku-besar/anggaran" },
    { label: "Histori Akun", icon: "ti-history", ...P, href: "/keuangan/buku-besar" },
    { label: "Log Aktifitas Jurnal", icon: "ti-file-search", ...P, href: "/buku-besar/log" },
    // "Jurnal Berulang" dihapus dari menu (meeting 14 Agustus): layar yang sama
    // sudah berdiri sebagai "Transaksi Berulang" di modul Perusahaan.
    { label: "Saldo Awal", icon: "ti-flag", ...G, href: "/keuangan/saldo-awal" },
    { label: "Saldo Awal per Faktur", icon: "ti-file-invoice", ...G, nw: true, href: "/keuangan/saldo-awal-faktur" },
    { label: "Tutup Buku", icon: "ti-lock", ...G, href: "/keuangan/tutup-buku" },
    { label: "Sinkronisasi Jurnal", icon: "ti-refresh-dot", ...A, href: "/keuangan/sinkron" },
  ],
  "kas-bank": [
    // Accurate: "Pembayaran" = bayar hutang pemasok, "Penerimaan" = terima piutang pelanggan.
    // Kas Masuk/Keluar dipisah sendiri: uang kas TANPA faktur (petty cash).
    { label: "Pembayaran Hutang", icon: "ti-cash", ...G, href: "/keuangan/hutang" },
    { label: "Penerimaan Piutang", icon: "ti-cash-banknote", ...G, href: "/keuangan/piutang" },
    { label: "Kas Keluar (Petty Cash)", icon: "ti-cash-off", ...G, href: "/kas-bank/kas-keluar" },
    { label: "Kas Masuk", icon: "ti-wallet", ...G, href: "/kas-bank/kas-masuk" },
    { label: "Rekap Setoran", icon: "ti-cash-banknote", ...G, nw: true, href: "/kas-bank/setoran" },
    { label: "Transfer Bank", icon: "ti-building-bank", ...G, href: "/kas-bank/transfer" },
    { label: "Rekonsiliasi Bank", icon: "ti-checkbox", ...P, href: "/keuangan/rekonsiliasi" },
    { label: "Daftar Rekening", icon: "ti-wallet", ...B, href: "/kas-bank/rekening" },
    { label: "Peta Rekening Pembayaran", icon: "ti-arrows-split", ...B, href: "/kas-bank/peta" },
    { label: "Payment Gateway", icon: "ti-credit-card", ...B },
    { label: "Arus Kas", icon: "ti-arrows-exchange", ...P, href: "/keuangan/arus-kas" },
  ],
  penjualan: [
    { label: "Penawaran Penjualan", icon: "ti-file-text", ...G, href: "/penjualan/penawaran" },
    { label: "Pesanan Penjualan", icon: "ti-shopping-bag", ...G, href: "/penjualan/pesanan" },
    { label: "Pengiriman Pesanan", icon: "ti-truck", ...G, href: "/penjualan/pengiriman" },
    { label: "Uang Muka Penjualan", icon: "ti-coin", ...G, href: "/penjualan/uang-muka" },
    { label: "Faktur Penjualan", icon: "ti-receipt-2", ...G, href: "/penjualan/faktur" },
    // Penerimaan dicatat dari baris fakturnya — satu layar, tidak perlu cari-cari
    // fakturnya dua kali. Dibuka langsung pada status "Belum lunas" (semua tanggal) supaya
    // tagihan lama — termasuk saldo awal per faktur — langsung terlihat, tidak tersaring
    // rentang bawaan bulan berjalan (di tanggal 1 rentang itu hanya satu hari).
    { label: "Penerimaan Penjualan", icon: "ti-cash-banknote", ...G, href: "/penjualan/faktur?status=belum" },
    { label: "Retur Penjualan", icon: "ti-arrow-back-up", ...G, href: "/penjualan/retur" },
    // Retur atas Faktur Penjualan grosir (N01/J01): barang kembali, piutang/kredit pelanggan dikoreksi.
    { label: "Retur Faktur Penjualan", icon: "ti-receipt-refund", ...G, href: "/penjualan/retur-grosir" },
    { label: "Komisi Penjual", icon: "ti-percentage", ...A, href: "/penjualan/komisi" },
    { label: "Target Penjualan", icon: "ti-target", ...A, href: "/penjualan/target" },
    { label: "Penjualan Online", icon: "ti-world", ...G, nw: true, href: "/penjualan/online" },
  ],
  pembelian: [
    { label: "Pesanan Pembelian", icon: "ti-file-invoice", ...G, href: "/pembelian" },
    { label: "Penerimaan Barang", icon: "ti-package-import", ...G, href: "/pembelian/penerimaan" },
    { label: "Uang Muka Pembelian", icon: "ti-cash-banknote", ...G, href: "/pembelian/uang-muka" },
    { label: "Faktur Pembelian", icon: "ti-receipt", ...G, href: "/pembelian/faktur" },
    { label: "Faktur Langsung (tanpa PO)", icon: "ti-receipt-2", ...G, nw: true, href: "/pembelian/faktur/langsung" },
    { label: "Pembayaran Pembelian", icon: "ti-cash", ...G, href: "/keuangan/hutang" },
    { label: "Retur Pembelian", icon: "ti-truck-return", ...G, href: "/pembelian/retur" },
    { label: "Kategori Pemasok", icon: "ti-tag", ...B, href: "/pembelian/kategori-pemasok" },
    { label: "Pemasok", icon: "ti-building-store", ...B, href: "/pembelian?tab=supplier" },
    { label: "Perintah Pembayaran", icon: "ti-send", ...G, href: "/pembelian/perintah-bayar" },
    { label: "Permintaan Koreksi", icon: "ti-message-2", ...G, nw: true, href: "/pembelian/koreksi" },
  ],
  // id `pos` dipertahankan supaya route /pos/* lama tidak perlu dipindah.
  pos: [
    { label: "Permintaan Barang", icon: "ti-clipboard-text", ...G, href: "/pos/permintaan" },
    { label: "Pemindahan Barang", icon: "ti-transfer", ...G, href: "/pos/pemindahan" },
    { label: "Penerimaan Barang Klinik", icon: "ti-package-import", ...G, href: "/klinik/penerimaan" },
    { label: "Penyesuaian Persediaan", icon: "ti-adjustments-alt", ...G, nw: true, href: "/pos/penyesuaian" },
    // Dua tile ini pola Accurate untuk manufaktur; di VetOS keduanya dilayani satu
    // layar Produksi Own Brand (resep → bahan keluar → barang jadi masuk).
    { label: "Pekerjaan Pesanan", icon: "ti-clipboard-check", ...G, nw: true, href: "/pos/produksi" },
    { label: "Penambahan Bahan Baku", icon: "ti-package-import", ...G, href: "/klinik/bahan-baku" },
    { label: "Penyelesaian Pesanan", icon: "ti-checklist", ...G, nw: true, href: "/pos/produksi" },
    { label: "Perintah Stok Opname", icon: "ti-clipboard-list", ...G, href: "/pos/opname" },
    { label: "Hasil Stok Opname", icon: "ti-clipboard-check", ...G, href: "/pos/opname" },
    // Inventaris Operasional (23 Nov 2026): perlengkapan cabang (sapu, ember, alat pel) — jumlah saja, tanpa jurnal/penyusutan.
    { label: "Inventaris Operasional", icon: "ti-bucket", ...G, nw: true, href: "/pos/inventaris-operasional" },
    { label: "Barang & Jasa", icon: "ti-package", ...B, href: "/pos/sku" },
    { label: "Keluarga Varian", icon: "ti-packages", ...B, nw: true, href: "/pos/sku/varian" },
    { label: "Impor Barang", icon: "ti-file-spreadsheet", ...B, nw: true, href: "/pos/sku/impor" },
    { label: "Harga Jual", icon: "ti-tag", ...B, nw: true, href: "/pos/harga" },
    { label: "Gudang", icon: "ti-building-warehouse", ...B, href: "/pengaturan/cabang" },
    { label: "Satuan Barang", icon: "ti-scale-outline", ...B, href: "/pos/satuan" },
    { label: "Kategori Barang", icon: "ti-category", ...B, href: "/pos/kategori" },
    { label: "Merek Barang", icon: "ti-badge", ...B, href: "/pos/merek" },
    { label: "Barang Stok Minimum", icon: "ti-alert-triangle", ...P, nw: true, href: "/pos/stok-minimum" },
    { label: "Stok per Gudang", icon: "ti-stack", ...P, href: "/pos/stok" },
    { label: "Kartu Stok", icon: "ti-history", ...P, nw: true, href: "/pos/kartu-stok" },
    { label: "Monitor Expired", icon: "ti-calendar-x", ...R, nw: true, href: "/pos/expired" },
    { label: "Transaksi POS", icon: "ti-cash-register", ...G, href: "/pos/transaksi" },
    { label: "Shift Kasir", icon: "ti-clock-dollar", ...G, href: "/pos/shift" },
    { label: "Riwayat Tutup Shift", icon: "ti-history", ...A, nw: true, href: "/pos/shift/riwayat" },
    { label: "Pengeluaran", icon: "ti-receipt-2", ...G, href: "/pos/expense" },
    { label: "Quest Staff", icon: "ti-trophy", ...A, href: "/pos/quest" },
  ],
  "aset-tetap": [
    { label: "Aset Tetap", icon: "ti-building", ...B, href: "/keuangan/aset" },
    { label: "Kategori Aset", icon: "ti-category", ...B, href: "/keuangan/kategori-aset" },
    { label: "Kategori Aset Tetap Pajak", icon: "ti-receipt-tax", ...B, href: "/keuangan/kategori-aset-pajak" },
    // Perubahan, disposisi, dan pindah aset dikerjakan dari halaman detail aset —
    // ketiganya butuh aset yang dipilih dulu, jadi tile-nya mengarah ke daftarnya.
    { label: "Perubahan Aset Tetap", icon: "ti-edit", ...G, href: "/keuangan/aset" },
    { label: "Disposisi Aset Tetap", icon: "ti-trash", ...G, href: "/keuangan/aset" },
    { label: "Pindah Aset", icon: "ti-arrows-transfer-down", ...G, href: "/keuangan/aset" },
  ],
  pajak: [
    { label: "Mode PKP & tarif PPN", icon: "ti-settings", ...B, href: "/pengaturan/pajak" },
    { label: "Rekap PPN", icon: "ti-receipt-tax", ...G, href: "/keuangan/ppn" },
    { label: "Berkas Pajak per Masa", icon: "ti-file-invoice", ...G, nw: true, href: "/pajak/faktur" },
    { label: "Email Faktur Pajak", icon: "ti-mail-forward", ...P },
  ],
  laporan: [
    // Laporan operasional yang diminta tim (2026-08-01) — di luar laporan
    // keuangan standar Accurate, jadi ditaruh paling atas karena paling sering dibuka.
    { label: "Operation & Sales", icon: "ti-dashboard", ...A, nw: true, href: "/laporan/operasional-penjualan" },
    // Dashboard stok (permintaan Pak Andri, 13 Nov 2026): dari riwayat penjualan, semua gudang digabung.
    { label: "Stok Slow Moving / Berlebih", icon: "ti-snowflake", ...A, nw: true, href: "/laporan/stok-slow-moving" },
    { label: "Stok Harus Order", icon: "ti-shopping-cart", ...A, nw: true, href: "/laporan/stok-harus-order" },
    // Obral Owner (Andri, 14 Nov 2026): barang persediaan yang dijual di bawah modal dengan alasan.
    { label: "Penjualan di Bawah Modal", icon: "ti-discount-2", ...A, nw: true, href: "/laporan/jual-bawah-modal" },
    // Rincian BMHP (permintaan Mba Anisa, Finance, Des 2026; dulu "Anomali BMHP"): semua tindakan klinik ber-BMHP beserta komponennya; anomali hanya sorotan. Rute tetap /laporan/jual-bawah-modal/anomali-bmhp (memakai sub-menu Penjualan di Bawah Modal). Hanya OWNER/ADMIN/ADMIN_UMUM/FINANCE (dijaga halaman).
    { label: "Rincian BMHP", icon: "ti-list-details", ...A, nw: true, href: "/laporan/jual-bawah-modal/anomali-bmhp" },
    { label: "Pelanggan Teratas", icon: "ti-trophy", ...A, nw: true, href: "/laporan/pelanggan-teratas" },
    { label: "Jadwal Anabul", icon: "ti-calendar-heart", ...A, nw: true, href: "/laporan/jadwal-anabul" },
    { label: "Rekap Absensi", icon: "ti-clock-check", ...A, nw: true, href: "/laporan/absensi" },
    { label: "Rekap Gaji", icon: "ti-moneybag", ...A, nw: true, href: "/laporan/gaji" },
    // Insentif Dokter (permintaan Mba Anisa, Finance, 1 Des 2026): rincian per dokter, Excel + cetak/PDF. Hanya OWNER/FINANCE (dijaga halaman); path di bawah /laporan/gaji agar memakai sub-menu Rekap Gaji.
    { label: "Insentif Dokter", icon: "ti-stethoscope", ...A, nw: true, href: "/laporan/gaji/insentif-dokter" },
    { label: "Rincian Penjualan", icon: "ti-list-details", ...A, nw: true, href: "/laporan/penjualan-rinci" },
    { label: "Rincian Penjualan per Barang", icon: "ti-package", ...A, nw: true, href: "/laporan/penjualan-barang" },
    { label: "Penjualan per Kasir", icon: "ti-cash-register", ...A, nw: true, href: "/laporan/penjualan-kasir" },
    { label: "Transaksi per Cabang", icon: "ti-building-store", ...A, nw: true, href: "/laporan/transaksi-cabang" },
    { label: "Pelanggan per Hari", icon: "ti-users-group", ...A, nw: true, href: "/laporan/pelanggan-harian" },
    { label: "Akuisisi Pelanggan", icon: "ti-user-plus", ...A, nw: true, href: "/laporan/akuisisi" },
    { label: "Pembelian per Pemasok & Barang", icon: "ti-truck-delivery", ...R, nw: true, href: "/laporan/pembelian" },
    { label: "Penjualan per Tenaga Penjual", icon: "ti-user-dollar", ...A, nw: true, href: "/laporan/penjual" },
    { label: "Daftar Anamnesa & Penyakit", icon: "ti-report-medical", ...A, nw: true, href: "/laporan/anamnesa" },
    { label: "Retensi Pelanggan", icon: "ti-user-exclamation", ...A, nw: true, href: "/laporan/retensi" },
    { label: "Promo, Voucher & Diskon", icon: "ti-discount", ...A, nw: true, href: "/laporan/promo" },
    { label: "Rekap Klinik", icon: "ti-stethoscope", ...A, nw: true, href: "/laporan/rekap-klinik" },
    // Laporan Bahan Operasional Medis (permintaan Andri, 20 Des 2026): rincian per baris, rekap per barang/cabang, cek jurnal akun beban, Excel. Murni baca. Hak buka = hak Penjualan di Bawah Modal (lihat lib/rute-pindah.ts); nilai/HPP hanya Owner/Admin/Admin Umum/Finance, Staf/Dokter hanya jumlah.
    { label: "Bahan Operasional Medis", icon: "ti-first-aid-kit", ...A, nw: true, href: "/laporan/bahan-operasional-medis" },
    // A4 (meeting 12 Nov 2026): dasar insentif visit dokter/paramedis rawat inap.
    { label: "Laporan Visit Rawat Inap", icon: "ti-stethoscope", ...A, nw: true, href: "/laporan/visit" },
    { label: "Member & Poin", icon: "ti-users", ...A, nw: true, href: "/laporan/member" },
    { label: "Nilai KPI Karyawan", icon: "ti-chart-dots", ...A, nw: true, href: "/laporan/kpi" },
    // OKR (Andri, 1 Des 2026): pengganti Google Sheet OKR 2026. Hak (okr.lihat/okr.kelola) ditentukan database (lihat SELALU_BOLEH di akses.ts).
    { label: "OKR", icon: "ti-target-arrow", ...A, nw: true, href: "/okr" },
    { label: "Laba Rugi", icon: "ti-chart-bar", ...G, href: "/keuangan/laba-rugi" },
    { label: "Neraca", icon: "ti-scale", ...G, href: "/keuangan/neraca" },
    { label: "Neraca Saldo", icon: "ti-list-check", ...G, href: "/keuangan/neraca-saldo" },
    { label: "Laba Ditahan", icon: "ti-pig-money", ...G, nw: true, href: "/keuangan/laba-ditahan" },
    { label: "Buku Besar", icon: "ti-book", ...G, href: "/keuangan/buku-besar" },
    { label: "Arus Kas", icon: "ti-arrows-exchange", ...G, href: "/keuangan/arus-kas" },
    { label: "Rincian Arus Kas per Rekening", icon: "ti-building-bank", ...G, nw: true, href: "/keuangan/arus-kas/rincian" },
    { label: "Piutang (AR)", icon: "ti-clock-hour-4", ...A, href: "/keuangan/piutang" },
    { label: "Buku Besar Pembantu Piutang", icon: "ti-book-2", ...A, nw: true, href: "/keuangan/piutang/pembantu" },
    { label: "Hutang (AP)", icon: "ti-clock-dollar", ...R, href: "/keuangan/hutang" },
    { label: "Buku Besar Pembantu Hutang", icon: "ti-book-2", ...R, nw: true, href: "/keuangan/hutang/pembantu" },
    { label: "Laporan HPP", icon: "ti-report", ...G },
    { label: "Shift Kasir (selisih kas)", icon: "ti-clock-dollar", ...G, href: "/pos/shift" },
    { label: "Riwayat Tutup Shift", icon: "ti-history", ...A, nw: true, href: "/pos/shift/riwayat" },
    { label: "SPT PPN / PPNBM", icon: "ti-file-dollar", ...P },
    { label: "SPT PPh Ps.21", icon: "ti-file-description", ...P },
    { label: "Bukti Potong PPh Ps.21", icon: "ti-file-certificate", ...P },
  ],
};
