/**
 * Pembaca cepat Rincian Penjualan per Transaksi dan Pelanggan Teratas (migrasi 20261231300000): satu panggilan fungsi database per rentang,
 * bukan halaman 500 baris lewat RLS per baris yang melewati batas 8 detik untuk sebulan penuh.
 * `null` = fungsi belum terpasang; pemanggil memakai pembaca lama. Galat lain dilempar, tidak ada hasil sebagian.
 */
import { BATAS_BACA_LAPORAN, petaBerbatas } from "./konkuren-batas";
import { batasTanggalWIB } from "./laporan-transaksi";
import { fungsiBelumAda, rentangHari } from "./laporan-struk-kasir";
import { larik, urutId } from "./laporan-operasional-penjualan";

export const RINCI_RPC = "laporan_penjualan_rinci";
export const TERATAS_RPC = "laporan_pelanggan_teratas";

type Klien = { rpc?: (nama: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }> };
type Dokumen = { id: string };
export type PelangganTeratas = { id: string; nama: string; hp: string | null; golongan: string | null; trx: number; total: number; terakhir: string | null };

async function panggil(klien: Klien, nama: string, args: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  const { data, error } = await klien.rpc!(nama, args);
  if (error) {
    if (fungsiBelumAda(error, nama)) return null;
    throw Object.assign(new Error(`Data laporan gagal dibaca: ${error.message}`), { code: error.code });
  }
  // Fungsi asli selalu menjawab objek; jawaban lain bukan hasil fungsi ini, jadi pembaca lama yang dipakai (sama dengan laporan-operasional-penjualan).
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  return data as Record<string, unknown>;
}

function pastikanUnik(baris: Dokumen[]): void {
  if (new Set(baris.map((b) => b.id)).size !== baris.length) throw new Error("Data laporan gagal dibaca: dokumen terbaca dua kali. Muat ulang laporan.");
}

/** Struk dan invoice klinik pada dari..sampai (tanggal WIB, kedua ujung ikut), urut id. */
export async function bacaPenjualanRinciCepat(supabase: unknown, { dari, sampai, cabangId = "" }: { dari: string; sampai: string; cabangId?: string }):
Promise<{ sales: Dokumen[]; invoices: Dokumen[] } | null> {
  const klien = supabase as Klien;
  if (typeof klien.rpc !== "function") return null;
  const baca = async (r: { dari: string; sampai: string }) => {
    const { mulai, akhir } = batasTanggalWIB(r.dari, r.sampai);
    const d = await panggil(klien, RINCI_RPC, { p_mulai: mulai, p_akhir: akhir, p_cabang: cabangId || null });
    return d && { sales: larik<Dokumen>(d, "sales", "n_sales"), invoices: larik<Dokumen>(d, "invoices", "n_invoices") };
  };
  const rentang = rentangHari(dari, sampai);
  if (!rentang.length) return { sales: [], invoices: [] };
  // Rentang pertama sendirian: bila fungsi belum ada, berhenti tanpa membanjiri database.
  const pertama = await baca(rentang[0]);
  if (!pertama) return null;
  const sisa = await petaBerbatas(rentang.slice(1), BATAS_BACA_LAPORAN, async (r) => {
    const hasil = await baca(r);
    if (!hasil) throw new Error(`Data laporan gagal dibaca: fungsi ${RINCI_RPC} hilang di tengah pembacaan`);
    return hasil;
  });
  const semua = [pertama, ...sisa];
  const sales = urutId(semua.flatMap((h) => h.sales)), invoices = urutId(semua.flatMap((h) => h.invoices));
  pastikanUnik(sales);
  pastikanUnik(invoices);
  return { sales, invoices };
}

/** Semua pelanggan yang bertransaksi pada dari..sampai (tanggal WIB). Satu panggilan: pelanggan unik tidak bisa dijumlah antar-rentang. */
export async function bacaPelangganTeratasCepat(supabase: unknown, dari: string, sampai: string): Promise<PelangganTeratas[] | null> {
  const klien = supabase as Klien;
  if (typeof klien.rpc !== "function") return null;
  if (dari > sampai) return [];
  const d = await panggil(klien, TERATAS_RPC, { p_dari: dari, p_sampai: sampai });
  if (!d) return null;
  const rows = larik<PelangganTeratas>(d, "rows", "n");
  pastikanUnik(rows);
  return rows;
}

/** Sampai sebanyak ini daftar tampil satu layar dengan unduhan seperti biasa; di atasnya dibagi halaman dan unduhan dibuat server (selalu lengkap). */
export const BARIS_SATU_LAYAR = 1000;
export const BARIS_PER_LEMBAR = 200;

export function bagiLembar<T>(rows: T[], diminta: unknown): { berhalaman: boolean; isi: T[]; hal: number; totalHal: number; awal: number } {
  if (rows.length <= BARIS_SATU_LAYAR) return { berhalaman: false, isi: rows, hal: 1, totalHal: 1, awal: 0 };
  const totalHal = Math.ceil(rows.length / BARIS_PER_LEMBAR);
  const n = Number(diminta);
  const hal = Number.isSafeInteger(n) && n > 0 ? Math.min(n, totalHal) : 1;
  const awal = (hal - 1) * BARIS_PER_LEMBAR;
  return { berhalaman: true, isi: rows.slice(awal, awal + BARIS_PER_LEMBAR), hal, totalHal, awal };
}
