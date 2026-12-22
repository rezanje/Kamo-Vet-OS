// Filter ringkas di kartu galat laporan (src/app/(app)/laporan/error.tsx).
//
// Keluhan Andri 14 Des 2026: Rincian Penjualan rentang 1 Nov–12 Des gagal dibaca; kartu galat menggantikan
// seluruh halaman sehingga formulir tanggal ikut hilang. Kartu galat sekarang menampilkan rentang yang gagal
// dan formulir kecil untuk memilih rentang lain. Logika murni di sini; tidak menyentuh rumus laporan.

import { geserHari } from "./tanggal";
import { PARAM_TAMPIL } from "./report-gate";

/** Laporan di bawah /laporan yang punya saringan name="dari"/"sampai" (dijaga tes terhadap page.tsx). */
export const RUTE_RENTANG_DARI_SAMPAI: readonly string[] = [
  "/laporan/akuisisi", "/laporan/anamnesa", "/laporan/bahan-operasional-medis", "/laporan/hasil-opname", "/laporan/jual-bawah-modal", "/laporan/member",
  "/laporan/pelanggan-harian", "/laporan/pelanggan-teratas", "/laporan/pembelian", "/laporan/penjual",
  "/laporan/penjualan-barang", "/laporan/penjualan-kasir", "/laporan/penjualan-rinci", "/laporan/promo",
  "/laporan/rekap-klinik", "/laporan/transaksi-cabang", "/laporan/visit",
];
/** Operasional & Penjualan memakai from/to + preset. */
const RUTE_FROM_TO = "/laporan/operasional-penjualan";

/**
 * Parameter yang boleh ikut ke rentang baru: pilihan cabang/jenis saja. Daftar putih, bukan daftar hitam:
 * pencarian (nama/nomor telepon pelanggan), nomor halaman tabel dan pesan sekali pakai tidak ikut.
 */
const PARAM_IKUT = ["cabang", "cabang_id", "kanal", "jenis", "status", "metode", "kategori", "branch", "channel"] as const;
const BATAS_NILAI = 80;

export type RentangLaporan = {
  kunciDari: "dari" | "from";
  kunciSampai: "sampai" | "to";
  /** Tanggal valid di URL; null bila tidak ada / rusak (jangan dikarang). */
  dari: string | null;
  sampai: string | null;
};

export function tanggalValid(nilai: string | null | undefined): nilai is string {
  if (typeof nilai !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(nilai)) return false;
  const d = new Date(`${nilai}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === nilai;
}

function bersih(path: string): string {
  return path.split(/[?#]/)[0].replace(/\/+$/, "") || "/";
}

/** Jenis filter tanggal laporan ini, atau null bila laporan tidak memakai rentang tanggal. */
export function rentangLaporanDariUrl(pathname: string, params: URLSearchParams): RentangLaporan | null {
  const path = bersih(pathname);
  const ambil = (k: string) => { const v = params.get(k); return tanggalValid(v) ? v : null; };
  if (path === RUTE_FROM_TO || (params.has("from") && params.has("to") && !params.has("dari"))) {
    return { kunciDari: "from", kunciSampai: "to", dari: ambil("from"), sampai: ambil("to") };
  }
  if (RUTE_RENTANG_DARI_SAMPAI.includes(path) || params.has("dari") || params.has("sampai")) {
    return { kunciDari: "dari", kunciSampai: "sampai", dari: ambil("dari"), sampai: ambil("sampai") };
  }
  return null;
}

/** Pilihan cabang/jenis yang dibawa ke rentang baru (urutan URL asli dipertahankan). */
export function parameterIkut(params: URLSearchParams): [string, string][] {
  const hasil: [string, string][] = [];
  for (const [k, v] of params.entries()) {
    if ((PARAM_IKUT as readonly string[]).includes(k) && v.length <= BATAS_NILAI && !hasil.some(([x]) => x === k)) hasil.push([k, v]);
  }
  return hasil;
}

/** Alamat laporan yang sama dengan rentang baru; selalu membawa tampil=1 supaya langsung ditampilkan. */
export function bangunHrefRentang(pathname: string, params: URLSearchParams, rentang: RentangLaporan, dari: string, sampai: string): string {
  const q = new URLSearchParams();
  for (const [k, v] of parameterIkut(params)) q.set(k, v);
  if (rentang.kunciDari === "from") q.set("preset", "custom");
  q.set(rentang.kunciDari, dari);
  q.set(rentang.kunciSampai, sampai);
  q.set(PARAM_TAMPIL, "1");
  return `${bersih(pathname)}?${q.toString()}`;
}

export type Rentang = { dari: string; sampai: string };

/** Pintasan rentang dari tanggal WIB hari ini (YYYY-MM-DD). */
export function rentangPintas(hariIni: string): { hariIni: Rentang; tujuhHari: Rentang; bulanIni: Rentang } {
  return {
    hariIni: { dari: hariIni, sampai: hariIni },
    tujuhHari: { dari: geserHari(hariIni, -6), sampai: hariIni },
    bulanIni: { dari: `${hariIni.slice(0, 8)}01`, sampai: hariIni },
  };
}

const BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
/** "2026-11-01" → "1 Nov 2026". */
export function labelTanggal(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${BULAN[m - 1]} ${y}`;
}
