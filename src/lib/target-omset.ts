// Kartu "Target Omset Bulan Ini" di Dashboard (permintaan Andri, 8 Des 2026) — logika murni, dites di __tests__/target-omset.test.ts.
//
// SUMBER ANGKA (jangan dihitung ulang di aplikasi): fungsi database `dashboard_target_omset` (migrasi 20261225400000), hanya baca.
//   OMZET  = definisi kartu "Ringkasan Transaksi" / laporan Transaksi per Cabang: dokumen tidak batal (struk kasir, invoice klinik, faktur grosir)
//            dikurangi retur/refund, tanggal 1 s/d hari ini menurut WIB.
//   TARGET = tabel sales_targets (menu Penjualan > Target), basis "omzet", cakupan cabang atau perusahaan; karyawan/kategori/laba diabaikan.
//            Pemanggil yang boleh membaca SEMUA cabang dan ada target perusahaan -> target perusahaan yang dipakai (aturan sama dengan laporan
//            Operasional & Penjualan); selain itu jumlah target cabang yang boleh dibaca pemanggil. Tidak ada target = "belum diisi" (tidak ada angka karangan).
// Di sini hanya: membaca hasil fungsi dengan ketat, dan menghitung kecepatan (persen, sisa, laju harian, proyeksi) dari omzet + target + tanggal.
import { PERAN_RINGKASAN, bolehLihatRingkasan } from "./ringkasan-transaksi";

export const FUNGSI_TARGET_OMSET = "dashboard_target_omset";
/** Peran yang melihat omzet di Dashboard — daftar yang sama dengan kartu Ringkasan Transaksi dan fungsi database. */
export const PERAN_TARGET_OMSET = PERAN_RINGKASAN;
export const bolehLihatTargetOmset = bolehLihatRingkasan;
/**
 * Peran yang diberi tautan ke layar Target: Owner dan Admin. Layar itu bisa dibuka Finance (hanya baca) dan menu Penjualan hanya diberikan ke Admin/Finance
 * (role_modules), jadi Admin Umum — walau kebijakan tulis sales_targets mengizinkannya — tidak diberi tautan yang mungkin tertutup baginya.
 */
export const PERAN_ISI_TARGET = ["OWNER", "ADMIN"] as const;
export const bolehIsiTarget = (role: string | null | undefined): boolean => (PERAN_ISI_TARGET as readonly string[]).includes((role ?? "").toUpperCase());
export const HREF_TARGET = "/penjualan/target";

/** Batas "sedikit tertinggal": proyeksi akhir bulan minimal segini dari target. Di bawahnya = tertinggal. */
export const BATAS_SEDIKIT_TERTINGGAL = 0.9;

export type DasarTarget = "perusahaan" | "cabang" | "belum_ada";
export type CabangTarget = { id: string; nama: string; omzet: number; trx: number; target: number | null };
export type DataTargetOmset = {
  /** Tanggal WIB (YYYY-MM-DD) yang dipakai fungsi; awal = tanggal 1 bulan itu; periode = YYYY-MM. */
  hari: string; awal: string; periode: string;
  semuaCabang: boolean;
  omzetTotal: number; omzetTanpaCabang: number;
  dasar: DasarTarget; target: number | null;
  /** Omzet yang dibandingkan dengan target (cabang tanpa target tidak ikut bila target = jumlah target cabang). */
  omzetDibandingkan: number; omzetTanpaTarget: number;
  cabang: CabangTarget[];
};

export class TargetOmsetTidakLengkap extends Error {}

const angka = (v: unknown, nama: string): number => {
  const n = Number(v);
  if (v === null || v === undefined || v === "" || typeof v === "boolean" || !Number.isFinite(n)) throw new TargetOmsetTidakLengkap(`Target omset tidak lengkap (${nama}).`);
  return n;
};
const angkaAtauNull = (v: unknown, nama: string): number | null => (v === null || v === undefined ? null : angka(v, nama));
const tanggal = (v: unknown, nama: string): string => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new TargetOmsetTidakLengkap(`Target omset tidak lengkap (${nama}).`);
  return v;
};

/** Baca hasil fungsi database. Bentuk yang tidak lengkap = galat (kartu menampilkan keterangan, bukan angka setengah benar). */
export function bacaTargetOmset(raw: unknown): DataTargetOmset {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new TargetOmsetTidakLengkap("Target omset tidak lengkap (hasil kosong).");
  const d = raw as Record<string, unknown>;
  const dasar = d.dasar;
  if (dasar !== "perusahaan" && dasar !== "cabang" && dasar !== "belum_ada") throw new TargetOmsetTidakLengkap("Target omset tidak lengkap (dasar target).");
  if (typeof d.semua_cabang !== "boolean") throw new TargetOmsetTidakLengkap("Target omset tidak lengkap (cakupan cabang).");
  if (!Array.isArray(d.cabang)) throw new TargetOmsetTidakLengkap("Target omset tidak lengkap (daftar cabang).");
  const target = angkaAtauNull(d.target, "target");
  if ((dasar === "belum_ada") !== (target === null)) throw new TargetOmsetTidakLengkap("Target omset tidak lengkap (dasar dan target tidak cocok).");
  const hari = tanggal(d.hari, "tanggal");
  return {
    hari, awal: tanggal(d.awal, "awal bulan"), periode: String(d.periode ?? hari.slice(0, 7)),
    semuaCabang: d.semua_cabang,
    omzetTotal: angka(d.omzet_total, "omzet"), omzetTanpaCabang: angka(d.omzet_tanpa_cabang, "omzet tanpa cabang"),
    dasar, target,
    omzetDibandingkan: angka(d.omzet_dibandingkan, "omzet pembanding"), omzetTanpaTarget: angka(d.omzet_tanpa_target, "omzet tanpa target"),
    cabang: d.cabang.map((c, i) => {
      const x = (c ?? {}) as Record<string, unknown>;
      if (typeof x.id !== "string" || typeof x.nama !== "string") throw new TargetOmsetTidakLengkap(`Target omset tidak lengkap (cabang ${i + 1}).`);
      return { id: x.id, nama: x.nama, omzet: angka(x.omzet, `omzet ${x.nama}`), trx: angka(x.trx, `transaksi ${x.nama}`), target: angkaAtauNull(x.target, `target ${x.nama}`) };
    }),
  };
}

// ── Hitungan kecepatan ────────────────────────────────────────────────────────────────────────────────────────────────

export type StatusLaju = "tanpa-target" | "tercapai" | "di-jalur" | "sedikit-tertinggal" | "tertinggal";

export type Laju = {
  /** Hari ke-N bulan ini (tanggal hari ini, ikut dihitung walau belum selesai) dan jumlah hari bulan itu. */
  hariKe: number; hariDalamBulan: number;
  /** Hari setelah hari ini sampai akhir bulan (0 di hari terakhir). */
  sisaHari: number;
  /** Persen waktu terpakai = hariKe / hariDalamBulan. */
  persenWaktu: number;
  omzet: number; target: number | null;
  /** omzet / target (persen, 1 desimal; bisa > 100; null tanpa target). */
  persen: number | null;
  /** Sisa menuju target (tidak negatif) dan kelebihan di atas target (tidak negatif). */
  sisaTarget: number | null; lebihTarget: number | null;
  /** Laju harian rata-rata sejauh ini (omzet / hariKe). */
  lajuSekarang: number;
  /** Sisa target / sisa hari. null: tanpa target, target sudah tercapai, atau tidak ada sisa hari (hari terakhir). */
  lajuDibutuhkan: number | null;
  /** Proyeksi akhir bulan = omzet / hariKe x hariDalamBulan (garis lurus) dan persennya terhadap target. */
  proyeksi: number; persenProyeksi: number | null;
  status: StatusLaju;
};

const bulatPersen = (x: number) => Math.round(x * 10) / 10;

export function hariDalamBulan(tanggalIso: string): number {
  const t = Number(tanggalIso.slice(0, 4)), b = Number(tanggalIso.slice(5, 7));
  return new Date(Date.UTC(t, b, 0)).getUTCDate();
}

/** Hitung kecepatan satu omzet terhadap satu target pada tanggal `hari` (WIB, YYYY-MM-DD). Target kosong / nol / negatif = tanpa target. */
export function hitungLaju(omzet: number, target: number | null | undefined, hari: string): Laju {
  const hariKe = Math.max(1, Number(hari.slice(8, 10)));
  const hdb = hariDalamBulan(hari);
  const sisaHari = Math.max(0, hdb - hariKe);
  const proyeksi = (omzet / hariKe) * hdb;
  const punya = typeof target === "number" && Number.isFinite(target) && target > 0;
  const dasar = {
    hariKe, hariDalamBulan: hdb, sisaHari, persenWaktu: bulatPersen((hariKe / hdb) * 100),
    omzet, lajuSekarang: omzet / hariKe, proyeksi,
  };
  if (!punya) {
    return { ...dasar, target: null, persen: null, sisaTarget: null, lebihTarget: null, lajuDibutuhkan: null, persenProyeksi: null, status: "tanpa-target" };
  }
  const sisaTarget = Math.max(0, target - omzet);
  const status: StatusLaju = omzet >= target ? "tercapai"
    : proyeksi >= target ? "di-jalur"
      : proyeksi >= target * BATAS_SEDIKIT_TERTINGGAL ? "sedikit-tertinggal" : "tertinggal";
  return {
    ...dasar, target,
    persen: bulatPersen((omzet / target) * 100),
    sisaTarget, lebihTarget: Math.max(0, omzet - target),
    lajuDibutuhkan: sisaTarget > 0 && sisaHari > 0 ? sisaTarget / sisaHari : null,
    persenProyeksi: bulatPersen((proyeksi / target) * 100),
    status,
  };
}

export type BarisCabang = CabangTarget & { laju: Laju };

/**
 * Urutan daftar cabang: yang punya target dulu, paling tertinggal (persen terendah) di atas, lalu yang tanpa target menurut nama.
 */
export function susunCabang(cabang: CabangTarget[], hari: string): BarisCabang[] {
  const baris = cabang.map((c) => ({ ...c, laju: hitungLaju(c.omzet, c.target, hari) }));
  return baris.sort((a, b) => {
    const pa = a.laju.persen, pb = b.laju.persen;
    if (pa === null && pb === null) return a.nama.localeCompare(b.nama, "id");
    if (pa === null) return 1;
    if (pb === null) return -1;
    return pa - pb || a.nama.localeCompare(b.nama, "id");
  });
}

// ── Teks ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
const NAMA_BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
export const namaBulan = (periode: string): string => `${NAMA_BULAN[Number(periode.slice(5, 7)) - 1] ?? periode} ${periode.slice(0, 4)}`;

const BULAN_PENDEK = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
/** "1–8 Des 2026" (atau "1 Des 2026" di hari pertama): rentang omzet yang dijumlah, menurut tanggal WIB. */
export function rentangHariLabel(hari: string): string {
  const d = Number(hari.slice(8, 10));
  return `${d > 1 ? "1–" : ""}${d} ${BULAN_PENDEK[Number(hari.slice(5, 7)) - 1] ?? hari.slice(5, 7)} ${hari.slice(0, 4)}`;
}

export const rp = (n: number): string => (n < 0 ? "-" : "") + "Rp " + Math.round(Math.abs(n)).toLocaleString("id-ID");
export function rpJt(n: number): string {
  const a = Math.abs(n), s = n < 0 ? "-" : "";
  if (a >= 1e9) return s + "Rp " + (a / 1e9).toFixed(2).replace(".", ",").replace(/,?0+$/, "") + " M";
  if (a >= 1e6) return s + "Rp " + (a / 1e6).toFixed(1).replace(".", ",").replace(/,0$/, "") + " jt";
  return rp(n);
}
export const persenTeks = (p: number | null): string => (p === null ? "—" : `${p.toLocaleString("id-ID", { maximumFractionDigits: 1 })}%`);

export const LABEL_STATUS: Record<StatusLaju, string> = {
  "tanpa-target": "Target belum diisi",
  "tercapai": "Target sudah tercapai",
  "di-jalur": "Di jalur — laju sekarang cukup untuk mencapai target",
  "sedikit-tertinggal": "Sedikit di bawah jalur — perlu sedikit dikejar",
  "tertinggal": "Tertinggal — laju sekarang belum cukup untuk target",
};
export const LABEL_STATUS_PENDEK: Record<StatusLaju, string> = {
  "tanpa-target": "belum ada target", "tercapai": "tercapai", "di-jalur": "di jalur", "sedikit-tertinggal": "sedikit tertinggal", "tertinggal": "tertinggal",
};
/** Warna teks/batang berkontras cukup di atas latar putih (>= 4,5:1) — arti juga ditulis dengan kata + ikon, bukan warna saja. */
export const WARNA_STATUS: Record<StatusLaju, { teks: string; batang: string; latar: string; ikon: string }> = {
  "tanpa-target": { teks: "#475569", batang: "#94a3b8", latar: "#f1f5f9", ikon: "ti-help-circle" },
  "tercapai": { teks: "#166534", batang: "#16a34a", latar: "#dcfce7", ikon: "ti-circle-check" },
  "di-jalur": { teks: "#166534", batang: "#16a34a", latar: "#dcfce7", ikon: "ti-trending-up" },
  "sedikit-tertinggal": { teks: "#92400e", batang: "#d97706", latar: "#fef3c7", ikon: "ti-alert-triangle" },
  "tertinggal": { teks: "#991b1b", batang: "#dc2626", latar: "#fee2e2", ikon: "ti-trending-down" },
};
