// Pembaca/penulis sisi server untuk Pipeline CRM. Semua hitungan (tahap sekarang, Datang otomatis, terlambat) di fungsi SQL
// `marketing_pipeline_*`; penulisan hanya lewat RPC `marketing_pipeline_move` dan `marketing_log_contact` (Sudah dihubungi).
// Gerbang akses = sama dengan halaman Follow up (periksaAksesMarketing). Tidak ada pengiriman WhatsApp.
import { FUNGSI_RINGKAS } from "./marketing-followup";
import { MarketingError } from "./marketing-followup-server";
import {
  FUNGSI_PIPELINE, BATAS_KARTU_PER_TAHAP, JENIS_PIPELINE, awalPeriode, bacaHasilPapan, bacaHasilRiwayat, bacaHasilTindak, bacaJumlahBaru, labelTahap, periksaPindah,
  type FilterPipeline, type HasilPapan, type HasilRiwayat, type HasilTindak, type IsianPindah, type JumlahBaru, type KartuPipeline,
} from "./marketing-pipeline";
import { teksSel } from "./ringkasan-transaksi-excel";
import { hariIniWIB } from "./tanggal";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

const PESAN_GALAT_PIPELINE: [RegExp, string][] = [
  [/MARKETING_DITOLAK|ADMIN_ONLINE/, "Akun Anda belum diberi akses Follow up pelanggan. Minta Owner mencentangnya di Akses Grup."],
  [/MARKETING_CABANG_DITOLAK/, "Cabang pelanggan ini tidak boleh Anda akses."],
  [/MARKETING_KUNCI_DIPAKAI/, "Permintaan ini sudah dipakai dengan isi berbeda. Muat ulang halaman lalu coba lagi."],
  [/MARKETING_PIPELINE_BOOKING_TANGGAL/, "Isi tanggal booking."],
  [/MARKETING_PIPELINE_BOOKING_RENTANG/, "Tanggal booking harus dari hari ini sampai 60 hari ke depan."],
  [/MARKETING_PIPELINE_TINDAK_WAJIB/, "Hasil Nanti wajib punya tanggal tindak lanjut."],
  [/MARKETING_PIPELINE_TINDAK_RENTANG/, "Tanggal tindak lanjut harus dari hari ini sampai 180 hari ke depan."],
  [/MARKETING_PIPELINE_TUTUP/, "Kasus ini sudah ditutup. Catat kontak baru (Catat kontak lagi) untuk membukanya lagi."],
  [/MARKETING_PIPELINE_TRANSISI/, "Perpindahan tahap itu tidak diizinkan dari tahap sekarang. Muat ulang halaman."],
  [/MARKETING_PIPELINE_BELUM_ADA/, "Pelanggan ini belum ada di pipeline. Catat kontak (Sudah dihubungi) dulu."],
  [/MARKETING_PIPELINE_(TAHAP|HASIL|BOOKING_HANYA|TINDAK_HANYA|TINDAK_BOOKING)/, "Isian tidak sesuai tahap tujuan. Muat ulang halaman lalu coba lagi."],
  [/MARKETING_CATATAN/, "Catatan maksimal 500 huruf."],
  [/MARKETING_PELANGGAN/, "Data pelanggan tidak ditemukan. Muat ulang halaman."],
];
export const pesanGalatPipeline = (message: string | undefined | null): string =>
  PESAN_GALAT_PIPELINE.find(([re]) => re.test(String(message ?? "")))?.[1] ?? "Belum bisa disimpan. Muat ulang halaman lalu coba lagi.";

function galatBaca(error: { code?: string; message?: string }): MarketingError {
  if (error.code === "PGRST202" || error.code === "42883") return new MarketingError("Fungsi pipeline belum terpasang di database.");
  if (/MARKETING_DITOLAK|ADMIN_ONLINE/.test(error.message ?? "")) return new MarketingError(pesanGalatPipeline(error.message));
  return new MarketingError("Pipeline belum dapat dimuat. Muat ulang sebentar lagi.");
}

const cabangArg = (f: FilterPipeline) => ({ p_cabang: f.cabang && f.cabang !== "kosong" ? f.cabang : null, p_cabang_kosong: f.cabang === "kosong" });

/** Papan: kartu per tahap + jumlah per tahap (satu panggilan database). */
export async function muatPapan(client: AnyClient, f: FilterPipeline, opsi: { limit?: number; hariIni?: string } = {}): Promise<HasilPapan> {
  const { data, error } = await client.rpc(FUNGSI_PIPELINE.daftar, {
    ...cabangArg(f), p_jenis: f.jenis || null, p_staf: f.staf || null, p_dari: awalPeriode(f.periode, opsi.hariIni ?? hariIniWIB()), p_sampai: null,
    p_tahap: f.tahap || null, p_cari: f.cari || null, p_hari: f.hari, p_limit: opsi.limit ?? BATAS_KARTU_PER_TAHAP,
  });
  if (error) throw galatBaca(error);
  const hasil = bacaHasilPapan(data);
  if (!hasil) throw new MarketingError("Data pipeline belum dapat dibaca lengkap. Muat ulang.");
  return hasil;
}

/** Tindak lanjut jatuh tempo hari ini + terlambat (tidak ikut saringan periode/jenis/tahap: tidak boleh ada yang tersembunyi). */
export async function muatTindak(client: AnyClient, f: FilterPipeline, opsi: { limit?: number } = {}): Promise<HasilTindak> {
  const { data, error } = await client.rpc(FUNGSI_PIPELINE.tindak, { ...cabangArg(f), p_staf: f.staf || null, p_depan: 0, p_limit: opsi.limit ?? 200, p_hari: f.hari });
  if (error) throw galatBaca(error);
  const hasil = bacaHasilTindak(data);
  if (!hasil) throw new MarketingError("Daftar tindak lanjut belum dapat dibaca lengkap. Muat ulang.");
  return hasil;
}

export async function muatRiwayatPelanggan(client: AnyClient, customerId: string, hari: number): Promise<HasilRiwayat | { galat: string }> {
  const { data, error } = await client.rpc(FUNGSI_PIPELINE.riwayat, { p_customer_id: customerId, p_hari: hari });
  if (error) return { galat: /MARKETING_CABANG_DITOLAK/.test(error.message ?? "") ? pesanGalatPipeline(error.message) : "Riwayat pelanggan belum dapat dimuat." };
  const hasil = bacaHasilRiwayat(data);
  return hasil ?? { galat: "Riwayat pelanggan belum dapat dibaca lengkap." };
}

/** Kolom "Baru" = jumlah kandidat di empat daftar yang belum dihubungi (fungsi ringkas yang sama dengan kartu Dashboard). null = tidak terbaca. */
export async function muatJumlahBaru(client: AnyClient): Promise<JumlahBaru | null> {
  try {
    const { data, error } = await client.rpc(FUNGSI_RINGKAS);
    return error ? null : bacaJumlahBaru(data);
  } catch { return null; }
}

export type PindahInput = IsianPindah & { customerId: string; kunci: string };
export type PindahHasil = { ok: true; sudahAda: boolean } | { ok: false; pesan: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function pindahTahap(client: AnyClient, i: PindahInput, hariIni: string = hariIniWIB()): Promise<PindahHasil> {
  if (!UUID.test(i.customerId) || !UUID.test(i.kunci)) return { ok: false, pesan: "Data tidak lengkap. Muat ulang halaman lalu coba lagi." };
  const salah = periksaPindah(i, hariIni);
  if (salah) return { ok: false, pesan: salah };
  try {
    const { data, error } = await client.rpc(FUNGSI_PIPELINE.pindah, {
      p_customer_id: i.customerId, p_ke: i.ke, p_tanggal_booking: i.ke === "Booking" ? i.tanggalBooking : null,
      p_tindak_lanjut: i.ke === "Menjawab" && i.tindakLanjut ? i.tindakLanjut : null, p_catatan: i.catatan.trim() || null, p_request_key: i.kunci,
      p_hasil: i.ke === "Menjawab" && i.hasil ? i.hasil : null,
    });
    if (error) return { ok: false, pesan: pesanGalatPipeline(error.message) };
    return { ok: true, sudahAda: (data as { already_applied?: boolean } | null)?.already_applied === true };
  } catch { return { ok: false, pesan: pesanGalatPipeline("") }; }
}

// ───────────── Excel ─────────────
const tglWib = (iso: string | null | undefined): string => {
  if (!iso) return "";
  const t = Date.parse(iso);
  return Number.isNaN(t) ? "" : new Date(t + 7 * 3_600_000).toISOString().slice(0, 10);
};
/** Satu baris Excel pipeline. Teks lewat teksSel (anti rumus Excel + karakter kontrol; helper unduhan Dashboard PR #621). TIDAK memuat nomor HP. */
export function barisExcelPipeline(k: KartuPipeline): (string | number)[] {
  const jenis = JENIS_PIPELINE.find(t => t.jenis === k.jenis)?.label ?? k.jenis;
  return [
    labelTahap(k.tahap), k.nama, k.hewan.join(", "), k.cabang ?? "Tanpa cabang", jenis, k.hasil ?? "", k.percobaan ?? "", k.tanggal_booking ?? "", k.tindak_lanjut ?? "",
    k.terlambat_hari != null && k.terlambat_hari > 0 ? k.terlambat_hari : "", tglWib(k.mulai_at), tglWib(k.terakhir_at), tglWib(k.datang_at), k.oleh ?? "", k.kontak, k.catatan ?? "",
  ].map(v => (typeof v === "string" ? teksSel(v) : v));
}
