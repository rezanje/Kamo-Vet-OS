// OKR & Task Manager (permintaan Aldi, 30 Nov 2026: pindahan dashboard OKR Google Sheet ke ERP, progres otomatis dari data ERP).
// Logika murni — dites di __tests__/okr.test.ts. Tabel & fungsi tulis: migrasi 20261222000000_okr_task_manager.sql.
//
// PROGRES (sama dengan dashboard lama di Apps Script): (berjalan − awal) ÷ (target − awal), dibatasi 0–100%.
//   Contoh Nov 2026 ALL PETSHOP rata-rata transaksi: awal 62.853, target 68.500, berjalan 67.734 → 86,44%.
//   Target turun (target < awal, mis. rasio biaya) ikut benar karena pembilang & penyebut sama-sama negatif.
//   Target = awal: tercapai (100%) bila berjalan ≥ target, selain itu 0%. Angka kosong = progres kosong (—), bukan 0.
//
// SUMBER ANGKA: 'manual' = diketik orang. Selain itu dihitung dari fungsi database dashboard_ringkasan_transaksi untuk bulan
// objective (tanggal 1 s/d hari ini bila bulan berjalan, s/d akhir bulan bila sudah lewat) — definisi sama dengan kartu
// "Ringkasan Transaksi & Pelanggan" di Dashboard: Petshop = Kasir (POS) + Online + Grosir; Klinik = invoice klinik.
// "Customer" di sheet lama = jumlah TRANSAKSI (struk/invoice) — dicek dari angka sheet: 448 transaksi/hari × 29 hari ≈ 13.012.

import { bagi, type AngkaCakupan, type Ringkasan } from "./ringkasan-transaksi";

export const PERAN_OKR = ["OWNER", "ADMIN", "ADMIN_UMUM", "FINANCE"] as const;
export function bolehOkr(role: string | null | undefined): boolean {
  return (PERAN_OKR as readonly string[]).includes((role ?? "").toUpperCase());
}

export const NAMA_BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"] as const;

export const STATUS_TUGAS = ["Belum Dimulai", "Dalam Proses", "Selesai", "Tidak selesai"] as const;
export type StatusTugas = (typeof STATUS_TUGAS)[number];

/** Unit yang dipakai di sheet lama; isian bebas tetap boleh (huruf besar). */
export const UNIT_UMUM = ["ALL PETSHOP", "ALL KLINIK", "GROUP"] as const;

type Cakupan = "petshop" | "klinik" | "grup";
type Ukuran = "rata_trx" | "trx" | "trx_per_hari" | "omzet" | "omzet_per_hari" | "pelanggan" | "pelanggan_baru" | "kedatangan" | "kedatangan_per_hari";

export type InfoSumber = { label: string; cakupan: Cakupan; ukuran: Ukuran; rupiah: boolean };

/** Daftar sumber otomatis. HARUS sama dengan cek constraint okr_*_sumber_ck di migrasi (dites). */
export const SUMBER_OTOMATIS = {
  petshop_rata_trx: { label: "Petshop · rata-rata belanja per transaksi", cakupan: "petshop", ukuran: "rata_trx", rupiah: true },
  petshop_trx: { label: "Petshop · jumlah transaksi sebulan", cakupan: "petshop", ukuran: "trx", rupiah: false },
  petshop_trx_per_hari: { label: "Petshop · transaksi per hari", cakupan: "petshop", ukuran: "trx_per_hari", rupiah: false },
  petshop_omzet: { label: "Petshop · omzet sebulan", cakupan: "petshop", ukuran: "omzet", rupiah: true },
  petshop_omzet_per_hari: { label: "Petshop · omzet per hari", cakupan: "petshop", ukuran: "omzet_per_hari", rupiah: true },
  petshop_pelanggan: { label: "Petshop · pelanggan unik (berkartu)", cakupan: "petshop", ukuran: "pelanggan", rupiah: false },
  petshop_pelanggan_baru: { label: "Petshop · pelanggan baru", cakupan: "petshop", ukuran: "pelanggan_baru", rupiah: false },
  klinik_rata_trx: { label: "Klinik · rata-rata tagihan per invoice", cakupan: "klinik", ukuran: "rata_trx", rupiah: true },
  klinik_trx: { label: "Klinik · jumlah invoice sebulan", cakupan: "klinik", ukuran: "trx", rupiah: false },
  klinik_trx_per_hari: { label: "Klinik · invoice per hari", cakupan: "klinik", ukuran: "trx_per_hari", rupiah: false },
  klinik_omzet: { label: "Klinik · omzet sebulan", cakupan: "klinik", ukuran: "omzet", rupiah: true },
  klinik_omzet_per_hari: { label: "Klinik · omzet per hari", cakupan: "klinik", ukuran: "omzet_per_hari", rupiah: true },
  klinik_pelanggan: { label: "Klinik · pemilik unik (berkartu)", cakupan: "klinik", ukuran: "pelanggan", rupiah: false },
  klinik_pelanggan_baru: { label: "Klinik · pemilik/pasien baru", cakupan: "klinik", ukuran: "pelanggan_baru", rupiah: false },
  klinik_kedatangan: { label: "Klinik · kedatangan sebulan", cakupan: "klinik", ukuran: "kedatangan", rupiah: false },
  klinik_kedatangan_per_hari: { label: "Klinik · kedatangan per hari", cakupan: "klinik", ukuran: "kedatangan_per_hari", rupiah: false },
  grup_rata_trx: { label: "Gabungan · rata-rata belanja per transaksi", cakupan: "grup", ukuran: "rata_trx", rupiah: true },
  grup_trx: { label: "Gabungan · jumlah transaksi sebulan", cakupan: "grup", ukuran: "trx", rupiah: false },
  grup_omzet: { label: "Gabungan · omzet sebulan", cakupan: "grup", ukuran: "omzet", rupiah: true },
  grup_pelanggan: { label: "Gabungan · pelanggan unik (berkartu)", cakupan: "grup", ukuran: "pelanggan", rupiah: false },
  grup_pelanggan_baru: { label: "Gabungan · pelanggan baru", cakupan: "grup", ukuran: "pelanggan_baru", rupiah: false },
} as const satisfies Record<string, InfoSumber>;

export type SumberOtomatis = keyof typeof SUMBER_OTOMATIS;
export type Sumber = "manual" | SumberOtomatis;
export const SUMBER_OKR: readonly Sumber[] = ["manual", ...(Object.keys(SUMBER_OTOMATIS) as SumberOtomatis[])];

export function bacaSumber(v: unknown): Sumber {
  const s = String(v ?? "");
  return (SUMBER_OKR as readonly string[]).includes(s) ? (s as Sumber) : "manual";
}
export const labelSumber = (s: Sumber) => (s === "manual" ? "Manual (diketik)" : SUMBER_OTOMATIS[s].label);

// ── Periode ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const dd = (n: number) => String(n).padStart(2, "0");
export const hariDalamBulan = (tahun: number, bulan: number) => new Date(Date.UTC(tahun, bulan, 0)).getUTCDate();

export type RentangBulan = {
  dari: string; sampai: string;
  /** Hari yang sudah berjalan di bulan itu (bulan lalu = semua hari, bulan depan = 0). */
  hariBerjalan: number;
  hariSebulan: number;
  status: "lewat" | "berjalan" | "belum";
};

/** Rentang tanggal satu bulan OKR dilihat dari `hariIni` (YYYY-MM-DD, WIB). Bulan berjalan dipotong sampai hari ini. */
export function rentangBulan(tahun: number, bulan: number, hariIni: string): RentangBulan {
  const hariSebulan = hariDalamBulan(tahun, bulan);
  const awal = `${tahun}-${dd(bulan)}-01`;
  const akhir = `${tahun}-${dd(bulan)}-${dd(hariSebulan)}`;
  if (hariIni > akhir) return { dari: awal, sampai: akhir, hariBerjalan: hariSebulan, hariSebulan, status: "lewat" };
  if (hariIni < awal) return { dari: awal, sampai: awal, hariBerjalan: 0, hariSebulan, status: "belum" };
  return { dari: awal, sampai: hariIni, hariBerjalan: Number(hariIni.slice(8, 10)), hariSebulan, status: "berjalan" };
}

export function bacaPeriodeOkr(tahunRaw: unknown, bulanRaw: unknown, hariIni: string): { tahun: number; bulan: number } {
  const t = Number(Array.isArray(tahunRaw) ? tahunRaw[0] : tahunRaw);
  const b = Number(Array.isArray(bulanRaw) ? bulanRaw[0] : bulanRaw);
  return {
    tahun: Number.isInteger(t) && t >= 2020 && t <= 2100 ? t : Number(hariIni.slice(0, 4)),
    bulan: Number.isInteger(b) && b >= 1 && b <= 12 ? b : Number(hariIni.slice(5, 7)),
  };
}

// ── Angka otomatis ─────────────────────────────────────────────────────────────────────────────────────────────────────

function cakupan(r: Ringkasan, c: Cakupan): AngkaCakupan {
  return c === "petshop" ? r.bagian.Petshop : c === "klinik" ? r.bagian.Klinik : r;
}

/** Angka berjalan satu sumber otomatis dari ringkasan bulan itu. Pembagi 0 / bulan belum mulai = null ("—"). */
export function nilaiOtomatis(sumber: SumberOtomatis, r: Ringkasan, hariBerjalan: number): number | null {
  const info: InfoSumber = SUMBER_OTOMATIS[sumber];
  const a = cakupan(r, info.cakupan);
  switch (info.ukuran) {
    case "rata_trx": return bagi(a.omzet, a.trx);
    case "trx": return a.trx;
    case "trx_per_hari": return bagi(a.trx, hariBerjalan);
    case "omzet": return a.omzet;
    case "omzet_per_hari": return bagi(a.omzet, hariBerjalan);
    case "pelanggan": return a.pelangganUnik;
    case "pelanggan_baru": return a.pelangganBaru;
    case "kedatangan": return r.kunjunganKlinik;
    case "kedatangan_per_hari": return bagi(r.kunjunganKlinik, hariBerjalan);
  }
}

/** Ukuran yang menumpuk sepanjang bulan (jumlah, bukan rata-rata): di bulan berjalan dibandingkan dengan target sebulan penuh. */
export function ukuranMenumpuk(sumber: Sumber): boolean {
  if (sumber === "manual") return false;
  const u = SUMBER_OTOMATIS[sumber].ukuran;
  return u === "trx" || u === "omzet" || u === "pelanggan" || u === "pelanggan_baru" || u === "kedatangan";
}

/** Perkiraan akhir bulan untuk ukuran menumpuk: angka berjalan ÷ hari berjalan × hari sebulan. */
export function proyeksiAkhirBulan(berjalan: number | null, rentang: RentangBulan): number | null {
  if (berjalan === null || rentang.status !== "berjalan" || rentang.hariBerjalan <= 0) return null;
  return (berjalan / rentang.hariBerjalan) * rentang.hariSebulan;
}

// ── Progres ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export function hitungProgres(awal: number | null, target: number | null, berjalan: number | null): number | null {
  if (target === null || berjalan === null || !Number.isFinite(target) || !Number.isFinite(berjalan)) return null;
  const a = awal !== null && Number.isFinite(awal) ? awal : 0;
  if (target === a) return berjalan >= target ? 100 : 0;
  const p = ((berjalan - a) / (target - a)) * 100;
  return Math.max(0, Math.min(100, p));
}

export type WarnaProgres = "hijau" | "kuning" | "merah" | "abu";
export function warnaProgres(p: number | null): WarnaProgres {
  if (p === null) return "abu";
  if (p >= 80) return "hijau";
  if (p >= 40) return "kuning";
  return "merah";
}

export const rerata = (xs: readonly (number | null)[]): number | null => {
  const ada = xs.filter((x): x is number => x !== null && Number.isFinite(x));
  return ada.length ? ada.reduce((s, x) => s + x, 0) / ada.length : null;
};

// ── Baris dari database ────────────────────────────────────────────────────────────────────────────────────────────────

export type BarisObjective = {
  id: string; tahun: number; bulan: number; unit: string; objective: string;
  nilai_awal: number | null; target: number | null; nilai_manual: number | null; sumber: Sumber; urutan: number;
};
export type BarisKr = {
  id: string; objective_id: string; unit: string; key_result: string;
  nilai_awal: number | null; target: number | null; nilai_manual: number | null; sumber: Sumber; urutan: number;
};
export type BarisTugas = {
  id: string; tahun: number; bulan: number; key_result_id: string | null; kode_kr_lama: string | null;
  tugas: string; pic: string | null; status: StatusTugas; tenggat: string | null; tenggat_teks: string | null;
  laporan: string | null; tautan: string | null; urutan: number;
};

const angkaAtauNull = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const teksAtauNull = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

export function bacaObjective(r: Record<string, unknown>): BarisObjective {
  return {
    id: String(r.id), tahun: Number(r.tahun), bulan: Number(r.bulan), unit: String(r.unit ?? ""), objective: String(r.objective ?? ""),
    nilai_awal: angkaAtauNull(r.nilai_awal), target: angkaAtauNull(r.target), nilai_manual: angkaAtauNull(r.nilai_manual),
    sumber: bacaSumber(r.sumber), urutan: Number(r.urutan ?? 0),
  };
}
export function bacaKr(r: Record<string, unknown>): BarisKr {
  return {
    id: String(r.id), objective_id: String(r.objective_id), unit: String(r.unit ?? ""), key_result: String(r.key_result ?? ""),
    nilai_awal: angkaAtauNull(r.nilai_awal), target: angkaAtauNull(r.target), nilai_manual: angkaAtauNull(r.nilai_manual),
    sumber: bacaSumber(r.sumber), urutan: Number(r.urutan ?? 0),
  };
}
export function bacaTugas(r: Record<string, unknown>): BarisTugas {
  const st = String(r.status ?? "");
  return {
    id: String(r.id), tahun: Number(r.tahun), bulan: Number(r.bulan), key_result_id: teksAtauNull(r.key_result_id), kode_kr_lama: teksAtauNull(r.kode_kr_lama),
    tugas: String(r.tugas ?? ""), pic: teksAtauNull(r.pic),
    status: ((STATUS_TUGAS as readonly string[]).includes(st) ? st : "Belum Dimulai") as StatusTugas,
    tenggat: teksAtauNull(r.tenggat), tenggat_teks: teksAtauNull(r.tenggat_teks), laporan: teksAtauNull(r.laporan), tautan: teksAtauNull(r.tautan),
    urutan: Number(r.urutan ?? 0),
  };
}

/** Satu baris yang sudah dihitung: angka berjalan (manual atau otomatis) + progres. */
export type Terhitung = {
  berjalan: number | null;
  /** true = angka dari ERP; false = diketik. */
  otomatis: boolean;
  /** Sumber otomatis tetapi angkanya tidak bisa dihitung (peran tanpa akses omzet / galat): `berjalan` = angka manual cadangan. */
  cadangan: boolean;
  progres: number | null;
  proyeksi: number | null;
};

export function hitungBaris(
  b: { nilai_awal: number | null; target: number | null; nilai_manual: number | null; sumber: Sumber },
  ringkasan: Ringkasan | null,
  rentang: RentangBulan,
): Terhitung {
  if (b.sumber === "manual") {
    return { berjalan: b.nilai_manual, otomatis: false, cadangan: false, progres: hitungProgres(b.nilai_awal, b.target, b.nilai_manual), proyeksi: null };
  }
  if (!ringkasan || rentang.status === "belum") {
    return { berjalan: b.nilai_manual, otomatis: false, cadangan: true, progres: hitungProgres(b.nilai_awal, b.target, b.nilai_manual), proyeksi: null };
  }
  const berjalan = nilaiOtomatis(b.sumber, ringkasan, rentang.hariBerjalan);
  return {
    berjalan, otomatis: true, cadangan: false,
    progres: hitungProgres(b.nilai_awal, b.target, berjalan),
    proyeksi: ukuranMenumpuk(b.sumber) ? proyeksiAkhirBulan(berjalan, rentang) : null,
  };
}

// ── Ringkasan tugas ────────────────────────────────────────────────────────────────────────────────────────────────────

export type RekapTugas = { total: number; selesai: number; proses: number; belum: number; tidak: number; terlambat: number };

/** Terlambat = belum Selesai dan tenggat (tanggal) sudah lewat dari hari ini. "Tidak selesai" tetap dihitung sendiri. */
export function tugasTerlambat(t: BarisTugas, hariIni: string): boolean {
  return t.status !== "Selesai" && t.status !== "Tidak selesai" && !!t.tenggat && t.tenggat < hariIni;
}

export function rekapTugas(tugas: readonly BarisTugas[], hariIni: string): RekapTugas {
  const r: RekapTugas = { total: 0, selesai: 0, proses: 0, belum: 0, tidak: 0, terlambat: 0 };
  for (const t of tugas) {
    r.total++;
    if (t.status === "Selesai") r.selesai++;
    else if (t.status === "Dalam Proses") r.proses++;
    else if (t.status === "Tidak selesai") r.tidak++;
    else r.belum++;
    if (tugasTerlambat(t, hariIni)) r.terlambat++;
  }
  return r;
}

/** Rekap per PIC (nama dirapikan huruf besarnya supaya "ANDRI" dan "Andri" satu orang). Urut jumlah tugas terbanyak. */
export function rekapPerPic(tugas: readonly BarisTugas[], hariIni: string): { pic: string; rekap: RekapTugas }[] {
  const per = new Map<string, BarisTugas[]>();
  for (const t of tugas) {
    const k = rapikanPic(t.pic) ?? "(tanpa PIC)";
    per.set(k, [...(per.get(k) ?? []), t]);
  }
  return [...per.entries()].map(([pic, xs]) => ({ pic, rekap: rekapTugas(xs, hariIni) }))
    .sort((a, b) => b.rekap.total - a.rekap.total || a.pic.localeCompare(b.pic));
}

export function rapikanPic(p: string | null | undefined): string | null {
  const s = (p ?? "").trim().replace(/\s+/g, " ");
  if (!s) return null;
  return s.split(" ").map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(" ");
}

// ── Form ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Angka isian dari kolom angka (input number mengirim bentuk baku "68500" / "1.54"). Koma desimal ("1,54") diterima.
 * Titik ribuan hanya dikenali bila jelas (≥ 2 kelompok, mis. "35.500.000"); "68.500" tetap 68,5 seperti input number.
 * Kosong = null. Tidak valid = NaN.
 */
export function bacaAngkaIsian(raw: unknown): number | null {
  let s = String(raw ?? "").trim().replace(/\s|Rp/gi, "");
  if (!s) return null;
  if (/^-?\d{1,3}(\.\d{3}){2,}(,\d+)?$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^-?\d*,\d+$/.test(s)) s = s.replace(",", ".");
  const n = Number(s);
  return Number.isFinite(n) ? n : Number.NaN;
}

export function validasiTautan(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  return /^https?:\/\/\S+$/i.test(s) ? s : "";
}

// ── Tampilan ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export function fmtAngka(n: number | null, rupiah = false): string {
  if (n === null || !Number.isFinite(n)) return "—";
  const bulat = Math.abs(n) >= 1000 || rupiah ? Math.round(n) : Math.round(n * 100) / 100;
  return (rupiah ? "Rp " : "") + bulat.toLocaleString("id-ID", { maximumFractionDigits: 2 });
}
export const fmtPersen = (p: number | null) => (p === null ? "—" : p.toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "%");
export const rupiahSumber = (s: Sumber) => s !== "manual" && SUMBER_OTOMATIS[s].rupiah;

// ── Excel ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const KOLOM_EXCEL_OKR = ["Tahun", "Bulan", "Unit", "Objective", "Start Value", "Target Value", "Current Value", "Progress %", "Sumber angka"] as const;
export const KOLOM_EXCEL_KR = ["Tahun", "Bulan", "Objective", "Unit", "Key Result", "Start Value", "Target Value", "Current Value", "Progress %", "Sumber angka"] as const;
export const KOLOM_EXCEL_TUGAS = ["Tahun", "Bulan", "Key Result", "Task / Aktivitas", "PIC", "Status", "Deadline", "Report", "Link bukti"] as const;
