// Pipeline CRM bertahap (di atas Follow up pelanggan). Bagian MURNI (tanpa database): nama tahap, aturan tombol, saringan URL,
// validasi isian, bentuk hasil fungsi database, baris Excel. Semua aturan hitung (tahap sekarang, Datang otomatis, terlambat) ada di
// fungsi database `marketing_pipeline_*` dan dibuktikan lewat uji PostgreSQL; di sini hanya yang dipakai tampilan.
//
// DAFTAR TAHAP = USULAN BAWAAN (belum dikonfirmasi Andri). Ganti nama/urutan HANYA di TAHAP_PAPAN, TAHAP_TUTUP dan AKSI_TAHAP di bawah;
// angka (percobaan, hari) harus sama dengan clinic_private.marketing_pipeline_cfg() di migrasi 20261222300000.
import { TAB_FOLLOWUP, tanggalPendek, type JenisLog, type TabId } from "./marketing-followup";

export const FUNGSI_PIPELINE = {
  daftar: "marketing_pipeline_daftar",
  hitung: "marketing_pipeline_hitung",
  tindak: "marketing_pipeline_tindak",
  riwayat: "marketing_pipeline_riwayat",
  pindah: "marketing_pipeline_move",
} as const;
export const TAB_PIPELINE = "pipeline";
export const HALAMAN_PIPELINE = `/crm/follow-up?tab=${TAB_PIPELINE}`;

// ───────────── tahap ─────────────
export const TAHAP_PAPAN = [
  { id: "Baru", label: "Baru", arti: "Kandidat dari daftar Lama tidak balik, Grooming, Hari ini dan Pelanggan baru yang belum dihubungi.", warna: "#475569", latar: "#f1f5f9" },
  { id: "Dihubungi", label: "Dihubungi", arti: "Sudah dihubungi tetapi belum menjawab (Tidak diangkat = percobaan ke-N).", warna: "#b45309", latar: "#fffbeb" },
  { id: "Menjawab", label: "Menjawab", arti: "Menjawab: Tertarik atau Nanti (dengan tanggal tindak lanjut).", warna: "#1d4ed8", latar: "#eff6ff" },
  { id: "Booking", label: "Booking", arti: "Sudah janji datang pada tanggal booking.", warna: "#7c3aed", latar: "#f5f3ff" },
  { id: "Datang", label: "Datang", arti: "Otomatis: pelanggan yang sama bertransaksi sesudah dihubungi (klinik atau petshop).", warna: "#15803d", latar: "#e8f5ee" },
  { id: "Selesai", label: "Selesai", arti: "Ditutup: dari Datang (manual, atau otomatis 14 hari sesudah Datang).", warna: "#166534", latar: "#dcfce7" },
] as const;
export const TAHAP_TUTUP = [
  { id: "Tidak berminat", label: "Tidak berminat", arti: "Menolak. Tidak dihubungi lagi selama 90 hari." },
  { id: "Nomor salah", label: "Nomor salah", arti: "Nomor tidak valid. Tidak dihubungi lagi selama 90 hari." },
  { id: "Tidak menjawab", label: "Tidak menjawab", arti: "Tidak diangkat 3 kali berturut-turut." },
] as const;
export type TahapPapan = (typeof TAHAP_PAPAN)[number]["id"];
export type TahapTutup = (typeof TAHAP_TUTUP)[number]["id"];
export type TahapId = Exclude<TahapPapan, "Baru"> | TahapTutup;
export const SEMUA_TAHAP: readonly TahapId[] = [...TAHAP_PAPAN.filter(t => t.id !== "Baru").map(t => t.id as TahapId), ...TAHAP_TUTUP.map(t => t.id)];
export const TAHAP_BUKA: readonly TahapId[] = ["Dihubungi", "Menjawab", "Booking"];
export const adalahTahap = (v: unknown): v is TahapId => (SEMUA_TAHAP as readonly unknown[]).includes(v);
export const labelTahap = (id: string): string => [...TAHAP_PAPAN, ...TAHAP_TUTUP].find(t => t.id === id)?.label ?? id;
export const lencanaTahap = (id: string): { warna: string; latar: string } => {
  const t = TAHAP_PAPAN.find(x => x.id === id);
  return t ? { warna: t.warna, latar: t.latar } : { warna: "#991b1b", latar: "#fef2f2" };
};

// Angka yang harus sama dengan clinic_private.marketing_pipeline_cfg()
export const MAKS_PERCOBAAN = 3;
export const BOOKING_MAKS_HARI = 60;
export const TINDAK_MAKS_HARI = 180;
export const BATAS_CATATAN_PIPELINE = 500;
export const JENDELA_DATANG = [7, 14, 30] as const;
export const PERIODE_PIPELINE = [30, 90, 180, 0] as const; // 0 = semua
export const BATAS_KARTU_PER_TAHAP = 100;

export const JENIS_PIPELINE = TAB_FOLLOWUP.map(t => ({ jenis: t.jenis, label: t.label, tab: t.id }));
export const tabDariJenis = (jenis: string | null | undefined): TabId => TAB_FOLLOWUP.find(t => t.jenis === jenis)?.id ?? "lama";
export const adalahJenis = (v: unknown): v is JenisLog => TAB_FOLLOWUP.some(t => t.jenis === v);

// ───────────── tombol per tahap (cermin matriks transisi di fungsi database) ─────────────
export type AksiPipeline = { ke: "Menjawab" | "Booking" | "Selesai" | "Tidak berminat" | "Nomor salah" | "Tidak menjawab"; label: string; utama?: boolean; tanggal?: "booking" | "tindak" | null };
const KE_MENJAWAB: AksiPipeline = { ke: "Menjawab", label: "Tandai menjawab", tanggal: "tindak" };
const KE_BOOKING: AksiPipeline = { ke: "Booking", label: "Tandai Booking", utama: true, tanggal: "booking" };
const KE_TIDAK_BERMINAT: AksiPipeline = { ke: "Tidak berminat", label: "Tidak berminat" };
const KE_NOMOR_SALAH: AksiPipeline = { ke: "Nomor salah", label: "Nomor salah" };
const KE_TIDAK_MENJAWAB: AksiPipeline = { ke: "Tidak menjawab", label: "Tidak menjawab" };
export const AKSI_TAHAP: Record<TahapId, readonly AksiPipeline[]> = {
  Dihubungi: [KE_BOOKING, KE_MENJAWAB, KE_TIDAK_BERMINAT, KE_NOMOR_SALAH, KE_TIDAK_MENJAWAB],
  Menjawab: [KE_BOOKING, { ...KE_MENJAWAB, label: "Atur tindak lanjut" }, KE_TIDAK_BERMINAT, KE_NOMOR_SALAH, KE_TIDAK_MENJAWAB],
  Booking: [{ ...KE_BOOKING, label: "Ubah tanggal Booking", utama: false }, { ...KE_MENJAWAB, label: "Batal Booking" }, KE_TIDAK_BERMINAT, KE_TIDAK_MENJAWAB],
  Datang: [{ ke: "Selesai", label: "Tandai Selesai", utama: true, tanggal: null }],
  Selesai: [], "Tidak berminat": [], "Nomor salah": [], "Tidak menjawab": [],
};
export const adalahAksiPindah = (v: unknown): v is AksiPipeline["ke"] => typeof v === "string" && ["Menjawab", "Booking", "Selesai", "Tidak berminat", "Nomor salah", "Tidak menjawab"].includes(v);
/** Tahap Selesai tidak dicatat lagi di kartu; tahap tutup lain boleh (membuka episode baru). */
export const bolehCatatLagi = (tahap: string): boolean => tahap !== "Selesai";

// ───────────── saringan URL ─────────────
export type FilterPipeline = {
  cabang: string; jenis: "" | JenisLog; staf: string; periode: (typeof PERIODE_PIPELINE)[number]; hari: (typeof JENDELA_DATANG)[number];
  tahap: "" | TahapId; cari: string; riwayat: string;
};
export const FILTER_PIPELINE_AWAL: FilterPipeline = { cabang: "", jenis: "", staf: "", periode: 90, hari: 30, tahap: "", cari: "", riwayat: "" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function bacaFilterPipeline(sp: Record<string, string | string[] | undefined>): FilterPipeline {
  const satu = (k: string) => { const v = sp[k]; return (Array.isArray(v) ? v[0] : v) ?? ""; };
  const cabang = satu("cabang").trim();
  const periode = Number(satu("periode")); const hari = Number(satu("hari"));
  return {
    cabang: cabang === "kosong" || UUID.test(cabang) ? cabang : "",
    jenis: adalahJenis(satu("jenis")) ? (satu("jenis") as JenisLog) : "",
    staf: UUID.test(satu("staf").trim()) ? satu("staf").trim() : "",
    periode: satu("periode") !== "" && (PERIODE_PIPELINE as readonly number[]).includes(periode) ? (periode as FilterPipeline["periode"]) : FILTER_PIPELINE_AWAL.periode,
    hari: satu("hari") !== "" && (JENDELA_DATANG as readonly number[]).includes(hari) ? (hari as FilterPipeline["hari"]) : FILTER_PIPELINE_AWAL.hari,
    tahap: adalahTahap(satu("tahap")) ? (satu("tahap") as TahapId) : "",
    cari: satu("cari").replace(/\s+/g, " ").trim().slice(0, 60),
    riwayat: UUID.test(satu("riwayat").trim()) ? satu("riwayat").trim() : "",
  };
}

/** Query string yang hanya memuat nilai bukan bawaan (selalu `tab=pipeline`). */
export function tautanPipeline(f: FilterPipeline, ubah: Partial<FilterPipeline> = {}): string {
  const n = { ...f, ...ubah };
  const p = new URLSearchParams();
  p.set("tab", TAB_PIPELINE);
  if (n.cabang) p.set("cabang", n.cabang);
  if (n.jenis) p.set("jenis", n.jenis);
  if (n.staf) p.set("staf", n.staf);
  if (n.periode !== FILTER_PIPELINE_AWAL.periode) p.set("periode", String(n.periode));
  if (n.hari !== FILTER_PIPELINE_AWAL.hari) p.set("hari", String(n.hari));
  if (n.tahap) p.set("tahap", n.tahap);
  if (n.cari) p.set("cari", n.cari);
  if (n.riwayat) p.set("riwayat", n.riwayat);
  return `/crm/follow-up?${p.toString()}`;
}

export const tambahHariIso = (iso: string, n: number): string => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
/** Awal periode (tanggal mulai episode) untuk saringan; null = semua. */
export const awalPeriode = (periode: number, hariIni: string): string | null => (periode > 0 ? tambahHariIso(hariIni, -(periode - 1)) : null);

// ───────────── bentuk hasil fungsi database ─────────────
export type KartuPipeline = {
  customer_id: string; pet_id: string | null; nama: string; hewan: string[]; cabang_id: string | null; cabang: string | null; jenis: JenisLog;
  tahap: TahapId; tahap_simpan: TahapId; hasil: string | null; percobaan: number | null; tanggal_booking: string | null; tindak_lanjut: string | null;
  terlambat_hari: number | null; terakhir_at: string; mulai_at: string; oleh_id: string | null; oleh: string | null; datang_at: string | null; kontak: number; catatan: string | null;
};
export type HasilPapan = {
  hari_ini: string; jendela: number; total: number; tahap: Record<TahapId, number>; terlambat: number; hari_ini_n: number; ditampilkan: number;
  cabang: { id: string | null; nama: string | null; jumlah: number }[]; staf: { id: string | null; nama: string | null; jumlah: number }[]; baris: KartuPipeline[];
};
export type BarisTindak = {
  customer_id: string; pet_id: string | null; nama: string; hp: string | null; wa: string | null; cabang_id: string | null; cabang: string | null; jenis: JenisLog;
  tahap: TahapId; hasil: string | null; percobaan: number | null; tanggal_booking: string | null; tindak_lanjut: string; terlambat_hari: number;
  terakhir_at: string; oleh_id: string | null; oleh: string | null; catatan: string | null;
};
export type HasilTindak = { hari_ini: string; total: number; terlambat: number; hari_ini_n: number; akan_datang: number; baris: BarisTindak[] };
export type PeristiwaRiwayat = {
  id: string; at: string; dari: string; ke: TahapId; hasil: string | null; percobaan: number | null; tanggal_booking: string | null; tindak_lanjut: string | null;
  catatan: string | null; jenis: JenisLog; oleh: string | null; dari_kontak: boolean; episode_baru: boolean;
};
export type HasilRiwayat = {
  hari_ini: string; customer_id: string; nama: string; tahap: TahapId | null; tahap_simpan: TahapId | null; tindak_lanjut: string | null; terlambat_hari: number | null;
  datang: { at: string; tanggal: string } | null; baris: PeristiwaRiwayat[];
};
export type JumlahBaru = { lama: number; grooming: number; hari_ini: number; baru: number };

const ada = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const objek = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** null bila bentuknya tidak dikenal (pemanggil menampilkan galat, tidak menebak). */
export function bacaHasilPapan(data: unknown): HasilPapan | null {
  if (!objek(data) || !Array.isArray(data.baris) || !ada(data.total) || !ada(data.terlambat) || !ada(data.hari_ini_n) || typeof data.hari_ini !== "string" || !objek(data.tahap)) return null;
  if (!Array.isArray(data.cabang) || !Array.isArray(data.staf)) return null;
  for (const t of SEMUA_TAHAP) if (!ada(data.tahap[t])) return null;
  for (const r of data.baris as unknown[]) {
    if (!objek(r) || typeof r.customer_id !== "string" || typeof r.nama !== "string" || !adalahTahap(r.tahap) || !Array.isArray(r.hewan)) return null;
  }
  return data as unknown as HasilPapan;
}
export function bacaHasilTindak(data: unknown): HasilTindak | null {
  if (!objek(data) || !Array.isArray(data.baris) || !ada(data.total) || !ada(data.terlambat) || !ada(data.hari_ini_n) || !ada(data.akan_datang) || typeof data.hari_ini !== "string") return null;
  for (const r of data.baris as unknown[]) {
    if (!objek(r) || typeof r.customer_id !== "string" || typeof r.nama !== "string" || !adalahTahap(r.tahap) || typeof r.tindak_lanjut !== "string" || !ada(r.terlambat_hari)) return null;
  }
  return data as unknown as HasilTindak;
}
export function bacaHasilRiwayat(data: unknown): HasilRiwayat | null {
  if (!objek(data) || !Array.isArray(data.baris) || typeof data.customer_id !== "string" || typeof data.nama !== "string" || typeof data.hari_ini !== "string") return null;
  if (data.tahap != null && !adalahTahap(data.tahap)) return null;
  for (const r of data.baris as unknown[]) {
    if (!objek(r) || typeof r.id !== "string" || !adalahTahap(r.ke) || typeof r.at !== "string") return null;
  }
  return data as unknown as HasilRiwayat;
}
export function bacaJumlahBaru(data: unknown): JumlahBaru | null {
  const d = data as Partial<JumlahBaru> | null;
  if (!d || ![d.lama, d.grooming, d.hari_ini, d.baru].every(ada)) return null;
  return { lama: d.lama!, grooming: d.grooming!, hari_ini: d.hari_ini!, baru: d.baru! };
}

// ───────────── teks tampilan ─────────────
export function teksTindakLanjut(tindak: string | null, terlambat: number | null | undefined): { teks: string; nada: "merah" | "kuning" | "biasa" } | null {
  if (!tindak) return null;
  if (terlambat == null) return { teks: `Tindak lanjut ${tanggalPendek(tindak)}`, nada: "biasa" };
  if (terlambat > 0) return { teks: `Terlambat ${terlambat.toLocaleString("id-ID")} hari (${tanggalPendek(tindak)})`, nada: "merah" };
  if (terlambat === 0) return { teks: "Tindak lanjut hari ini", nada: "kuning" };
  return { teks: `Tindak lanjut ${tanggalPendek(tindak)} (${(-terlambat).toLocaleString("id-ID")} hari lagi)`, nada: "biasa" };
}
export const teksPercobaan = (tahap: string, n: number | null | undefined): string | null =>
  n && tahap === "Dihubungi" ? `Percobaan ke-${n} dari ${MAKS_PERCOBAAN}` : n && tahap === "Tidak menjawab" ? `Tidak diangkat ${n} kali` : null;
export const ringkasHewanKartu = (hewan: string[]): string => (hewan.length ? hewan.join(", ") : "Hewan tidak tercatat");

// ───────────── isian pindah tahap ─────────────
export type IsianPindah = { ke: AksiPipeline["ke"]; tanggalBooking: string; tindakLanjut: string; hasil: "" | "Tertarik" | "Nanti"; catatan: string };
const TGL = /^\d{4}-\d{2}-\d{2}$/;
/** Pesan galat berbahasa Indonesia, atau null bila sah. Cermin validasi fungsi database (yang tetap menjadi penjaga terakhir). */
export function periksaPindah(i: IsianPindah, hariIni: string): string | null {
  if (i.catatan.trim().length > BATAS_CATATAN_PIPELINE) return `Catatan maksimal ${BATAS_CATATAN_PIPELINE} huruf.`;
  if (i.ke === "Booking") {
    if (!TGL.test(i.tanggalBooking)) return "Isi tanggal booking.";
    if (i.tanggalBooking < hariIni) return "Tanggal booking tidak boleh sudah lewat.";
    if (i.tanggalBooking > tambahHariIso(hariIni, BOOKING_MAKS_HARI)) return `Tanggal booking paling jauh ${BOOKING_MAKS_HARI} hari dari sekarang.`;
    return null;
  }
  if (i.ke === "Menjawab") {
    if (i.hasil === "Nanti" && !TGL.test(i.tindakLanjut)) return "Hasil Nanti wajib punya tanggal tindak lanjut.";
    if (i.tindakLanjut) {
      if (!TGL.test(i.tindakLanjut)) return "Tanggal tindak lanjut tidak sah.";
      if (i.tindakLanjut < hariIni) return "Tanggal tindak lanjut tidak boleh sudah lewat.";
      if (i.tindakLanjut > tambahHariIso(hariIni, TINDAK_MAKS_HARI)) return `Tanggal tindak lanjut paling jauh ${TINDAK_MAKS_HARI} hari dari sekarang.`;
    }
  }
  return null;
}

// ───────────── Excel (tanpa nomor HP; barisnya dibentuk di marketing-pipeline-server.ts supaya exceljs tidak ikut ke browser) ─────────────
export const KOLOM_EXCEL_PIPELINE = [
  "Tahap", "Nama pelanggan", "Hewan", "Cabang", "Jenis daftar", "Hasil kontak terakhir", "Percobaan", "Tanggal booking", "Tindak lanjut",
  "Terlambat (hari)", "Mulai dihubungi", "Kontak terakhir", "Datang pada", "Staf terakhir", "Jumlah kontak", "Catatan",
] as const;
