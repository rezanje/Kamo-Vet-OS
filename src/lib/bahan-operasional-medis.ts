// Bahan Operasional Medis (17 Des 2026, permintaan Andri): pemakaian sarung tangan, spuit, alkohol, kapas, dst. yang
// dipakai untuk banyak pasien (bukan BMHP per tindakan) dicatat sebagai stok keluar gudang klinik + beban operasional.
// Fungsi murni di sini dites di __tests__/bahan-operasional-medis.test.ts; akses, FIFO, jurnal, dan batal ditegakkan
// di database (migrasi 20261226200000_bahan_operasional_medis.sql).

export const BOM_PATH = "/klinik/bahan-operasional";
export const BOM_PENGATURAN_PATH = `${BOM_PATH}/pengaturan`;

export type BomBranch = { id: string; name: string };
export type BomGudang = { id: string; name: string; branch_id: string };
export type BomUnit = { unit: string; factor: number };
export type BomBarang = { id: string; code: string | null; nama: string; satuan: string; stok: number; units: BomUnit[] };
export type BomBaris = { item_id: string; qty: number; unit: string | null };
export type BomDokumen = {
  id: string; no_dok: string; tanggal: string; catatan: string | null; total_nilai: number; beban_code: string; dibuat_nama: string;
  created_at: string; status: "aktif" | "batal"; batal_nama: string | null; batal_alasan: string | null;
  lines: { item_id: string; nama: string; satuan: string; qty: number; nilai: number }[];
};
/** Status barang di daftar Bahan Operasional Medis: tidak ada di daftar / hanya Bahan Operasional / juga boleh di BMHP. */
export type BomStatus = "tidak" | "bo" | "dual";
export const BOM_STATUS: readonly BomStatus[] = ["tidak", "bo", "dual"];
export const BOM_STATUS_LABEL: Record<BomStatus, string> = { tidak: "Tidak", bo: "Ya (hanya Bahan Operasional)", dual: "Ya (juga boleh di BMHP)" };
export const BOM_STATUS_CATATAN: Record<BomStatus, string> = {
  tidak: "Bukan bahan operasional: tidak bisa dicatat di layar Bahan Operasional Medis; BMHP seperti biasa.",
  bo: "Dicatat lewat Bahan Operasional Medis. Setelah fitur aktif, barang ini tidak bisa lagi dipilih sebagai BMHP baru (riwayat BMHP lama tidak berubah).",
  dual: "Dicatat lewat Bahan Operasional Medis dan tetap boleh dipilih sebagai BMHP (tiap pemakaian dokumen sendiri, tidak dihitung dobel).",
};
export const bacaStatus = (v: unknown): BomStatus | null => (BOM_STATUS as readonly unknown[]).includes(v) ? v as BomStatus : null;
/** Status -> argumen RPC bahan_ops_medis_item_set. */
export const statusKeRpc = (s: BomStatus) => ({ p_aktif: s !== "tidak", p_dual_bmhp: s === "dual" });
export const statusDariBaris = (row: { dual_bmhp?: boolean | null } | null | undefined): BomStatus => !row ? "tidak" : row.dual_bmhp ? "dual" : "bo";
export type BomItemDaftar = { item_id: string; code: string | null; name: string; unit: string; status: BomStatus; nonaktif?: boolean };
export type BomSetelan = { aktif: boolean; beban_code: string | null; peran: string[]; mundur_hari: number };
/** Akun beban yang diputuskan Andri/Reza 18 Des: 740024 "Beban Operasional Medis" (sudah ada di COA; migrasi tidak membuat akun). Hanya DEFAULT pilihan di Pengaturan; Owner tetap bisa memilih akun lain. */
export const BOM_AKUN_DEFAULT = "740024";
/** Akun yang tampil terpilih di Pengaturan: yang tersimpan; bila belum diatur, 740024 kalau ada & aktif di daftar akun beban. */
export const akunAwal = (tersimpan: string | null, akun: { code: string }[]): string => tersimpan ?? (akun.some(a => a.code === BOM_AKUN_DEFAULT) ? BOM_AKUN_DEFAULT : "");
/**
 * Siapa yang MELIHAT menu dan layar pencatatan: Owner, atau peran yang dicentang di Pengaturan (setelan.peran) selagi fitur aktif.
 * Hanya tampilan; keputusan sebenarnya tetap di database (bahan_ops_medis_pelaku). `setelan` null = tidak terbaca (RLS menolak
 * peran di luar daftar atau belum ada setelan) => tersembunyi untuk selain Owner.
 */
export function bomBolehCatat(role: string | null | undefined, setelan: Pick<BomSetelan, "aktif" | "peran"> | null | undefined): boolean {
  if (role === "OWNER") return true;
  return !!role && !!setelan && setelan.aktif && setelan.peran.includes(role);
}
export const BOM_PERAN = ["ADMIN", "ADMIN_UMUM", "STAFF", "DOCTOR", "FINANCE"] as const;
export const BOM_PERAN_LABEL: Record<string, string> = { ADMIN: "Admin", ADMIN_UMUM: "Admin Umum", STAFF: "Staf klinik / perawat", DOCTOR: "Dokter", FINANCE: "Finance" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
export const KUNCI = /^[A-Za-z0-9-]{8,160}$/;
export const TANGGAL = /^\d{4}-\d{2}-\d{2}$/;

/** Jumlah > 0, maks. 4 desimal; koma Indonesia diterima. null = kosong/tidak valid. */
export function parseJumlah(raw: unknown): number | null {
  const text = String(raw ?? "").trim().replace(/\s/g, "").replace(",", ".");
  if (!/^\d{1,7}(\.\d{1,4})?$/.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) && n > 0 && n <= 1_000_000 ? n : null;
}

export type HasilBaris = { ok: true; rows: BomBaris[] } | { ok: false; error: string };

/** Baris layar (id, jumlah teks, satuan) -> kiriman ke database. Baris kosong dilewati; barang ganda dan jumlah salah ditolak. */
export function bacaBaris(input: unknown): HasilBaris {
  if (!Array.isArray(input) || input.length > 100) return { ok: false, error: "Daftar barang tidak valid." };
  const rows: BomBaris[] = []; const seen = new Set<string>();
  for (const raw of input) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "Daftar barang tidak valid." };
    const r = raw as Record<string, unknown>;
    const id = typeof r.item_id === "string" ? r.item_id.trim() : "";
    const kosong = String(r.qty ?? "").trim() === "";
    if (!id && kosong) continue;
    if (!isUuid(id)) return { ok: false, error: "Pilih barang pada setiap baris yang diisi." };
    const qty = parseJumlah(r.qty);
    if (qty === null) return { ok: false, error: "Jumlah harus angka lebih dari 0 (maksimal 4 desimal)." };
    if (seen.has(id)) return { ok: false, error: "Barang yang sama dipilih lebih dari sekali. Gabungkan jadi satu baris." };
    seen.add(id);
    const unit = typeof r.unit === "string" && r.unit.trim() ? r.unit.trim().slice(0, 20) : null;
    rows.push({ item_id: id, qty, unit });
  }
  if (rows.length === 0) return { ok: false, error: "Isi minimal satu barang dan jumlahnya." };
  return { ok: true, rows };
}

// Kode galat dari database -> kalimat untuk pengguna. Kalimat database tidak pernah ditampilkan mentah
// (tabel ini dites terhadap kode yang benar-benar ada di migrasi).
export const KALIMAT_GALAT: Record<string, string> = {
  BOM_NONAKTIF: "Fitur Bahan Operasional Medis belum diaktifkan. Hubungi Owner.",
  BOM_AKUN: "Akun beban untuk fitur ini belum diatur atau tidak aktif. Hubungi Owner.",
  BOM_AKSES: "Akun ini belum diizinkan mencatat bahan operasional medis. Hubungi Owner.",
  BOM_OWNER: "Hanya Owner yang boleh melakukan ini.",
  BOM_CABANG: "Anda tidak punya akses ke cabang ini.",
  BOM_DATA: "Data yang dikirim belum lengkap atau tidak valid. Periksa barang, jumlah, dan alasan.",
  BOM_KUNCI: "Kiriman ini sudah pernah dipakai dengan isi berbeda. Muat ulang halaman, lalu coba lagi.",
  BOM_GUDANG: "Pilih gudang klinik yang aktif.",
  BOM_TANGGAL: "Tanggal harus hari ini atau mundur sesuai batas yang diizinkan Owner.",
  BOM_PERIODE: "Periode pembukuan untuk tanggal ini sudah ditutup. Hubungi Owner.",
  BOM_BARANG: "Salah satu barang tidak aktif atau bukan barang persediaan.",
  BOM_DAFTAR: "Barang ini tidak ada di daftar Bahan Operasional Medis, jadi tidak bisa diinput di sini. Hanya barang yang didaftarkan Owner yang boleh.",
  BOM_SATUAN: "Satuan yang dipilih tidak dikenal untuk barang ini.",
  BOM_STOK: "Stok tidak cukup. Catat pembelian atau pemindahan stok dulu, lalu coba lagi.",
  BOM_STOK_TAKSELARAS: "Saldo dan lapisan stok barang ini tidak sama. Hubungi Finance/Owner untuk rekonsiliasi.",
  BOM_BIAYA: "Biaya stok barang ini belum ada atau nol. Periksa pembelian barang ini.",
  BOM_DOKUMEN: "Dokumen tidak ditemukan.",
  BOM_SUDAH_BATAL: "Dokumen ini sudah dibatalkan.",
  BOM_REKON: "Total dokumen tidak cocok dengan barisnya. Hubungi Owner.",
  BOM_JEJAK: "Riwayat tidak dapat diubah.",
  BOM_PRECONDITION: "Fitur belum terpasang lengkap di database.",
};

export function kodeGalat(message: unknown): string | null {
  const m = /\bBOM_[A-Z_]+\b/.exec(typeof message === "string" ? message : "");
  return m ? m[0] : null;
}

/** Kalimat aman untuk layar. Nama barang dari pesan database dipakai hanya untuk kode barang/stok. */
export function pesanGalat(message: unknown): string {
  const text = typeof message === "string" ? message : "";
  const kode = kodeGalat(text);
  if (!kode) {
    if (/periode|ditutup|terkunci/i.test(text)) return KALIMAT_GALAT.BOM_PERIODE;
    return "Tidak tersimpan. Muat ulang halaman lalu coba lagi.";
  }
  const dasar = KALIMAT_GALAT[kode] ?? "Tidak tersimpan. Muat ulang halaman lalu coba lagi.";
  const nama = /"([^"]{1,160})"/.exec(text)?.[1];
  if (nama && ["BOM_STOK", "BOM_DAFTAR", "BOM_BARANG", "BOM_SATUAN", "BOM_BIAYA", "BOM_STOK_TAKSELARAS"].includes(kode)) {
    const sisa = kode === "BOM_STOK" ? /tersedia ([0-9.,]+)/.exec(text)?.[1] : undefined;
    return `${nama}: ${dasar}${sisa ? ` (stok tersedia ${sisa})` : ""}`;
  }
  return dasar;
}

export const rupiah = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");
export const fmtJumlah = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 4 });
export const hariIniWib = (now = new Date()) => new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 10);

export function pilihCabang(allowed: BomBranch[], requested: string | undefined, cabangAktif: string | null): BomBranch | null {
  if (cabangAktif) return allowed.find(b => b.id === cabangAktif) ?? null;
  return allowed.find(b => b.id === requested) ?? allowed[0] ?? null;
}
