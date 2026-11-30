// Ringkasan Transaksi & Pelanggan di Dashboard (permintaan Andri, 29 Nov 2026) — logika murni, dites di
// __tests__/ringkasan-transaksi.test.ts dan __tests__/dashboard-ringkasan-silang-laporan.test.ts.
//
// SATUAN (jangan dicampur; tiap angka di layar diberi label satuannya):
//   - TRANSAKSI  = satu DOKUMEN: struk kasir / pesanan online / invoice klinik / faktur grosir (batal tidak ikut).
//                  Dua hewan satu pemilik = dua invoice = dua transaksi.
//   - PELANGGAN  = satu PEMILIK berkartu (customer_id), unik per periode. Dokumen tanpa pemilik TIDAK dihitung pelanggan.
//   - KEDATANGAN = satu pemilik + cabang + hari (definisi rombongan): tiga hewan satu pemilik hari itu = 1 kedatangan.
//
// Definisi omzet / transaksi / pelanggan baru sama dengan laporan Transaksi per Cabang, Pelanggan per Hari, dan Akuisisi
// (lib/laporan-transaksi.ts, lib/retensi.ts); angkanya dijumlah di database (fungsi dashboard_ringkasan_transaksi).

import { KANAL_SEMUA, LABEL_KANAL, type Kanal } from "./laporan-transaksi";

/** Peran yang sudah melihat omzet di Dashboard (sudut Keuangan bawaan). Database menegakkan daftar yang sama. */
export const PERAN_RINGKASAN = ["OWNER", "ADMIN", "ADMIN_UMUM", "FINANCE"] as const;

export function bolehLihatRingkasan(role: string | null | undefined): boolean {
  return (PERAN_RINGKASAN as readonly string[]).includes((role ?? "").toUpperCase());
}

export const FUNGSI_RINGKASAN = "dashboard_ringkasan_transaksi";

export const PERIODE = ["hari-ini", "7-hari", "bulan-ini", "bulan-lalu"] as const;
export type Periode = (typeof PERIODE)[number];
export const PERIODE_BAWAAN: Periode = "bulan-ini";
export const LABEL_PERIODE: Record<Periode, string> = {
  "hari-ini": "Hari ini",
  "7-hari": "7 hari terakhir",
  "bulan-ini": "Bulan ini",
  "bulan-lalu": "Bulan lalu",
};

export function bacaPeriode(raw: string | string[] | null | undefined): Periode {
  const v = String(Array.isArray(raw) ? raw[0] : raw ?? "").toLowerCase();
  return (PERIODE as readonly string[]).includes(v) ? (v as Periode) : PERIODE_BAWAAN;
}

export type Rentang = { dari: string; sampai: string };
export type RentangBerlabel = Rentang & { label: string };

const msHari = 86_400_000;
const nilaiHari = (t: string) => Date.UTC(Number(t.slice(0, 4)), Number(t.slice(5, 7)) - 1, Number(t.slice(8, 10)));
const teksHari = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const geser = (t: string, n: number) => teksHari(nilaiHari(t) + n * msHari);
const hariTerakhirBulan = (tahun: number, bulan0: number) => new Date(Date.UTC(tahun, bulan0 + 1, 0)).getUTCDate();
const dd = (n: number) => String(n).padStart(2, "0");

function awalBulanLalu(hariIni: string): { dari: string; sampai: string } {
  const tahun = Number(hariIni.slice(0, 4)), bulan0 = Number(hariIni.slice(5, 7)) - 1;
  const t = bulan0 === 0 ? tahun - 1 : tahun, b = bulan0 === 0 ? 11 : bulan0 - 1;
  return { dari: `${t}-${dd(b + 1)}-01`, sampai: `${t}-${dd(b + 1)}-${dd(hariTerakhirBulan(t, b))}` };
}

/**
 * Rentang periode terpilih dan pembandingnya (rentang sama panjang tepat sebelumnya, atau bulan lalu pada tanggal yang sama untuk "Bulan ini"
 * — sama dengan buildPeriod di Operation & Sales). `hariIni` = tanggal WIB (YYYY-MM-DD).
 */
export function susunPeriode(periode: Periode, hariIni: string): { utama: RentangBerlabel; pembanding: RentangBerlabel } {
  if (periode === "hari-ini") {
    const kemarin = geser(hariIni, -1);
    return { utama: { dari: hariIni, sampai: hariIni, label: "Hari ini" }, pembanding: { dari: kemarin, sampai: kemarin, label: "kemarin" } };
  }
  if (periode === "7-hari") {
    const dari = geser(hariIni, -6);
    return { utama: { dari, sampai: hariIni, label: "7 hari terakhir" }, pembanding: { dari: geser(dari, -7), sampai: geser(dari, -1), label: "7 hari sebelumnya" } };
  }
  const lalu = awalBulanLalu(hariIni);
  if (periode === "bulan-lalu") {
    const tahun = Number(lalu.dari.slice(0, 4)), bulan0 = Number(lalu.dari.slice(5, 7)) - 1;
    const t = bulan0 === 0 ? tahun - 1 : tahun, b = bulan0 === 0 ? 11 : bulan0 - 1;
    return {
      utama: { ...lalu, label: "Bulan lalu" },
      pembanding: { dari: `${t}-${dd(b + 1)}-01`, sampai: `${t}-${dd(b + 1)}-${dd(hariTerakhirBulan(t, b))}`, label: "2 bulan lalu" },
    };
  }
  // Bulan ini s/d hari ini, dibanding bulan lalu pada rentang tanggal yang sama (1..hari ke-N, dipotong bila bulan lalu lebih pendek).
  const hariKe = Number(hariIni.slice(8, 10));
  const batas = Math.min(hariKe, Number(lalu.sampai.slice(8, 10)));
  return {
    utama: { dari: `${hariIni.slice(0, 8)}01`, sampai: hariIni, label: "Bulan ini" },
    pembanding: { dari: lalu.dari, sampai: `${lalu.dari.slice(0, 8)}${dd(batas)}`, label: `bulan lalu tgl 1–${batas}` },
  };
}

// ── Bentuk hasil fungsi database ───────────────────────────────────────────────────────────────────────────────────────

export type PelangganTeratas = { customerId: string; nama: string; trx: number; omzet: number };
export type KanalAngka = { trx: number; omzet: number };
export type Ringkasan = {
  dari: string; sampai: string; cabang: string | null;
  kanal: Record<Kanal, KanalAngka>;
  /** TRANSAKSI = dokumen. */
  trx: number; omzet: number;
  trxBerpemilik: number; omzetBerpemilik: number;
  trxTanpaPemilik: number; omzetTanpaPemilik: number;
  /** PEMILIK unik. */
  pelangganUnik: number; pelangganBaru: number; pelangganLama: number;
  /** KEDATANGAN klinik, dan kunjungan per hewan sebagai pembanding. */
  kunjunganKlinik: number; kunjunganHewan: number;
  top: PelangganTeratas[];
};

export class RingkasanTidakLengkap extends Error {}

const angka = (v: unknown, nama: string): number => {
  const n = Number(v);
  if (v === null || v === undefined || v === "" || typeof v === "boolean" || !Number.isFinite(n)) throw new RingkasanTidakLengkap(`Ringkasan transaksi tidak lengkap (${nama}).`);
  return n;
};

/** Baca hasil RPC dengan ketat: angka hilang/NaN = galat, bukan 0 diam-diam. */
export function bacaRingkasan(data: unknown): Ringkasan {
  const d = data as Record<string, unknown> | null;
  if (!d || typeof d !== "object" || !d.kanal || typeof d.kanal !== "object" || !Array.isArray(d.top)) throw new RingkasanTidakLengkap("Ringkasan transaksi tidak tersedia.");
  const k = d.kanal as Record<string, { trx?: unknown; omzet?: unknown } | undefined>;
  const kanal = {} as Record<Kanal, KanalAngka>;
  for (const nama of KANAL_SEMUA) kanal[nama] = { trx: angka(k[nama]?.trx, `${nama} transaksi`), omzet: angka(k[nama]?.omzet, `${nama} omzet`) };
  return {
    dari: String(d.dari ?? ""), sampai: String(d.sampai ?? ""), cabang: typeof d.cabang === "string" ? d.cabang : null,
    kanal,
    trx: angka(d.trx, "transaksi"), omzet: angka(d.omzet, "omzet"),
    trxBerpemilik: angka(d.trx_berpemilik, "transaksi berpemilik"), omzetBerpemilik: angka(d.omzet_berpemilik, "omzet berpemilik"),
    trxTanpaPemilik: angka(d.trx_tanpa_pemilik, "transaksi tanpa pemilik"), omzetTanpaPemilik: angka(d.omzet_tanpa_pemilik, "omzet tanpa pemilik"),
    pelangganUnik: angka(d.pelanggan_unik, "pelanggan"), pelangganBaru: angka(d.pelanggan_baru, "pelanggan baru"), pelangganLama: angka(d.pelanggan_lama, "pelanggan lama"),
    kunjunganKlinik: angka(d.kunjungan_klinik, "kunjungan klinik"), kunjunganHewan: angka(d.kunjungan_hewan, "kunjungan hewan"),
    top: (d.top as Record<string, unknown>[]).map((t) => ({
      customerId: String(t.customer_id ?? ""), nama: typeof t.nama === "string" && t.nama ? t.nama : "(tanpa nama)", trx: angka(t.trx, "top transaksi"), omzet: angka(t.omzet, "top omzet"),
    })),
  };
}

// ── Angka turunan ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** Pembagian aman: pembagi 0 (periode kosong, nol pelanggan, nol kedatangan) = null, ditampilkan "—", tidak pernah NaN/Infinity. */
export function bagi(atas: number, bawah: number): number | null {
  return bawah > 0 && Number.isFinite(atas) && Number.isFinite(bawah) ? atas / bawah : null;
}

export type Turunan = {
  /** Omzet ÷ transaksi (per DOKUMEN). */
  rataPerTrx: number | null;
  rataPerTrxKanal: Record<Kanal, number | null>;
  /** Omzet dokumen berpemilik ÷ pemilik unik (per PEMILIK). */
  rataBelanjaPerPelanggan: number | null;
  /** Transaksi berpemilik ÷ pemilik unik. */
  rataTrxPerPelanggan: number | null;
  /** Pemilik baru ÷ pemilik unik (0–1). */
  porsiBaru: number | null;
  /** Invoice klinik ÷ kedatangan klinik (per KEDATANGAN). */
  tagihanPerKedatangan: number | null;
  /** Omzet klinik ÷ kedatangan klinik. */
  nilaiPerKedatangan: number | null;
};

export function turunan(r: Ringkasan): Turunan {
  const rataPerTrxKanal = {} as Record<Kanal, number | null>;
  for (const k of KANAL_SEMUA) rataPerTrxKanal[k] = bagi(r.kanal[k].omzet, r.kanal[k].trx);
  return {
    rataPerTrx: bagi(r.omzet, r.trx),
    rataPerTrxKanal,
    rataBelanjaPerPelanggan: bagi(r.omzetBerpemilik, r.pelangganUnik),
    rataTrxPerPelanggan: bagi(r.trxBerpemilik, r.pelangganUnik),
    porsiBaru: bagi(r.pelangganBaru, r.pelangganUnik),
    tagihanPerKedatangan: bagi(r.kanal.Klinik.trx, r.kunjunganKlinik),
    nilaiPerKedatangan: bagi(r.kanal.Klinik.omzet, r.kunjunganKlinik),
  };
}

/** Selisih persen dibanding pembanding; pembanding kosong/nol = tidak bisa dibandingkan (null), bukan "+∞%". */
export function selisihPersen(sekarang: number | null, sebelum: number | null): number | null {
  if (sekarang === null || sebelum === null || !Number.isFinite(sekarang) || !Number.isFinite(sebelum) || sebelum === 0) return null;
  return ((sekarang - sebelum) / Math.abs(sebelum)) * 100;
}

// ── Kedatangan klinik (definisi rombongan: lib/rombongan-server.ts bacaRombongan) ─────────────────────────────────────────
export type KunjunganRingkas = { customerId: string | null; cabangId: string | null; tanggal: string };

/**
 * Jumlah KEDATANGAN dari daftar kunjungan (yang tidak diarsipkan): pemilik + cabang + hari WIB yang sama = 1. Kunjungan tanpa pemilik
 * tidak punya dasar untuk disatukan (sama seperti bacaRombongan), jadi dihitung satu per satu. Dipakai untuk menguji fungsi database.
 */
export function hitungKedatangan(kunjungan: readonly KunjunganRingkas[]): number {
  const kunci = new Set<string>();
  let tanpaPemilik = 0;
  for (const k of kunjungan) {
    if (!k.customerId) { tanpaPemilik++; continue; }
    kunci.add(`${k.customerId}|${k.cabangId ?? ""}|${k.tanggal}`);
  }
  return kunci.size + tanpaPemilik;
}

export { KANAL_SEMUA, LABEL_KANAL };
export type { Kanal };
