import type { SupabaseClient } from "@supabase/supabase-js";
import { ringkasanQtyOk, type RingkasanQty } from "@/lib/opname-laporan";
import { isAdminRole } from "@/lib/peran-admin";

/**
 * Ringkasan SO PARSIAL di layar TUTUP SHIFT kasir (permintaan Andri 7 Des 2026): INFORMASI saja. Tidak ada yang diposting, stok dan jurnal tidak berubah.
 * Semua angka dan hak baca ditentukan DATABASE (fungsi ringkasan_so_parsial_tutup_shift, hanya membaca); berkas ini hanya mem-parse jawabannya secara ketat.
 * Sengaja TERPISAH dari alert "Selisih stok opname" (operational-alerts-server): alert itu membaca hasil SO global yang diposting dan tidak diubah.
 *
 * KEPUTUSAN PEMILIK (7 Des 2026): Rupiah yang tampil = NILAI JUAL (harga jual x selisih) untuk semua peran, termasuk kasir. MODAL / HPP TIDAK PERNAH
 * dihitung, dikirim, atau ditampilkan di layar ini (fungsi database tidak membacanya; parser menolak jawaban yang memuatnya).
 */
/**
 * Batas 'MELEWATI BATAS' khusus banner SO parsial. Sejak 10 Des 2026 (Andri memilih "neto", kasus LSP.00030 WH CMS: kurang Rp553.000, lebih Rp556.000 tidak boleh merah)
 * batas dihitung atas SELISIH BERSIH NILAI JUAL satu cabang satu hari = kurang dikurangi lebih, BUKAN atas sisi kurang saja. Bukan batas alert "Selisih stok opname".
 */
export const AMBANG_MELEWATI_BATAS_SO_PARSIAL = 300_000;
export const BATAS_BARIS_PENUTUPAN = 10;

export type BarangSelisih = { kode: string; nama: string; satuan: string | null; selisih: number };
export type BarisSoParsial = {
  laporan_id: string; order_id: string; no_bukti: string; tanggal: string; gudang: string | null; cabang: string | null; revisi_terakhir: number;
  ringkasan: RingkasanQty;
  /** Barang yang ada selisihnya (nama dan pcs saja; tanpa modal maupun harga). */
  barang: BarangSelisih[];
};
export type TotalSoParsial = { jumlahBarang: number; jumlahDihitung: number; jumlahMinus: number; qtyMinus: number; jumlahPlus: number; qtyPlus: number; jumlahBendera: number };
/** Total NILAI JUAL satu cabang satu hari: jual_minus <= 0 (kurang), jual_plus >= 0 (lebih), jual_neto = jual_minus + jual_plus. */
export type NilaiJualSoParsial = { jual_minus: number; jual_plus: number; jual_neto: number };
export type RingkasanSoParsial = {
  /** Laporan AKTIF (batal tidak dihitung, revisi dihitung sekali dengan isi revisi terakhir) pada tanggal itu. */
  totalLaporan: number;
  total: TotalSoParsial;
  nilai: NilaiJualSoParsial;
  baris: BarisSoParsial[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const strN = (v: unknown) => v === null || v === undefined || typeof v === "string";
const KUNCI_MODAL = /hpp|modal|harga|nilai_jual|nilai_hpp|buy_price|unit_cost|biaya|margin|layer/i;
const adaModal = (o: Record<string, unknown>) => Object.keys(o).some((k) => KUNCI_MODAL.test(k));
const BATAS_DALAM = 8; // bentuk jawaban yang sah paling dalam 4 tingkat
/** Kunci modal/harga di KEDALAMAN MANA PUN (tingkat atas, total, baris, ringkasan, barang, bersarang). Lebih dalam dari bentuk yang dikenal = dianggap ada (ditolak). */
function adaKunciModal(v: unknown, dalam = 0): boolean {
  if (dalam > BATAS_DALAM) return true;
  if (Array.isArray(v)) return v.some((x) => adaKunciModal(x, dalam + 1));
  if (!isRec(v)) return false;
  return Object.keys(v).some((k) => KUNCI_MODAL.test(k) || adaKunciModal(v[k], dalam + 1));
}
const barangOk = (b: unknown): b is BarangSelisih => isRec(b) && typeof b.kode === "string" && typeof b.nama === "string" && strN(b.satuan) && num(b.selisih) && !adaModal(b);

/** Jawaban fungsi database -> ringkasan, atau null bila bentuknya tidak dikenal atau memuat modal/HPP (ditolak, tidak ditampilkan). */
export function parseRingkasanSoParsial(raw: unknown): RingkasanSoParsial | null {
  if (adaKunciModal(raw)) return null; // modal/HPP/harga di mana pun dalam jawaban: ditolak, tidak ditampilkan
  if (!isRec(raw) || !num(raw.total_laporan) || !isRec(raw.total) || !isRec(raw.nilai) || !Array.isArray(raw.baris)) return null;
  const t = raw.total;
  if (!["jumlah_barang", "jumlah_dihitung", "jumlah_minus", "qty_minus", "jumlah_plus", "qty_plus", "jumlah_bendera"].every((k) => num(t[k]))) return null;
  const n = raw.nilai;
  if (!num(n.jual_minus) || !num(n.jual_plus) || !num(n.jual_neto) || Object.keys(n).length !== 3 || adaModal(t)) return null;
  const seen = new Set<string>();
  const baris: BarisSoParsial[] = [];
  for (const r of raw.baris) {
    if (!isRec(r) || !UUID.test(String(r.laporan_id)) || !UUID.test(String(r.order_id)) || typeof r.no_bukti !== "string" || !r.no_bukti || typeof r.tanggal !== "string"
      || !strN(r.gudang) || !strN(r.cabang) || !num(r.revisi_terakhir) || !ringkasanQtyOk(r.ringkasan) || !Array.isArray(r.barang) || !r.barang.every(barangOk)) return null;
    if ("ringkasan_nilai" in r) return null; // Rupiah hanya total satu cabang satu hari, tidak per laporan
    const id = String(r.laporan_id);
    if (seen.has(id)) continue; // satu laporan = satu baris, apa pun jumlah revisinya
    seen.add(id);
    baris.push(r as unknown as BarisSoParsial);
  }
  return {
    totalLaporan: raw.total_laporan,
    total: {
      jumlahBarang: t.jumlah_barang as number, jumlahDihitung: t.jumlah_dihitung as number, jumlahMinus: t.jumlah_minus as number, qtyMinus: t.qty_minus as number,
      jumlahPlus: t.jumlah_plus as number, qtyPlus: t.qty_plus as number, jumlahBendera: t.jumlah_bendera as number,
    },
    nilai: { jual_minus: n.jual_minus, jual_plus: n.jual_plus, jual_neto: n.jual_neto },
    baris,
  };
}

/**
 * Selisih bersih NILAI JUAL (rupiah bulat, seperti yang tampil di layar) satu cabang satu hari = jual_minus + jual_plus dari jawaban database.
 * Negatif = KURANG bersih, positif = LEBIH bersih, 0 = seimbang.
 */
export function selisihBersihJual(r: RingkasanSoParsial): number {
  return Math.round(r.nilai.jual_minus + r.nilai.jual_plus) || 0; // `|| 0`: hindari -0
}

/** KURANG bersih (kurang dikurangi lebih, nilai jual, jumlah semua laporan aktif satu cabang satu hari) SAMA DENGAN ATAU LEBIH dari Rp300.000. Lebih bersih tidak pernah melewati. */
export function melewatiAmbang(r: RingkasanSoParsial): boolean {
  return selisihBersihJual(r) <= -AMBANG_MELEWATI_BATAS_SO_PARSIAL;
}

/** merah = melewati batas (alert); ambar = kurang bersih di bawah batas (perhatian, bukan alarm); abu = lebih bersih, seimbang, atau tanpa selisih. */
export function jenisBannerSoParsial(r: RingkasanSoParsial): "merah" | "ambar" | "abu" {
  return melewatiAmbang(r) ? "merah" : selisihBersihJual(r) < 0 ? "ambar" : "abu";
}

/**
 * Muat ringkasan satu cabang untuk satu hari (WIB).
 * null = fungsi belum terpasang di database (aplikasi lebih dulu dari migrasi): bagian tidak tampil, BUKAN "tidak ada SO parsial".
 * "gagal" = tidak dapat dimuat / ditolak (ditampilkan terus terang, abu-abu). Dipanggil dari halaman (bukan komponen async) supaya komponen tetap sinkron.
 */
export async function muatRingkasanSoParsial(
  db: Pick<SupabaseClient, "rpc">,
  o: { branchId: string; tanggal: string; limit?: number },
): Promise<RingkasanSoParsial | "gagal" | null> {
  try {
    const { data, error } = await db.rpc("ringkasan_so_parsial_tutup_shift", { p_branch: o.branchId, p_tanggal: o.tanggal, p_limit: o.limit ?? BATAS_BARIS_PENUTUPAN });
    if (error && (error.code === "PGRST202" || error.code === "42883")) return null;
    if (error) return "gagal";
    return parseRingkasanSoParsial(data) ?? "gagal";
  } catch { return "gagal"; }
}

/** Tampil ke peran yang boleh membuka daftar laporan SO (/pos/opname): Owner dan peran setingkat admin (Admin, Admin Umum). */
export const bolehBukaDaftarSo = (role: string | null | undefined) => role === "OWNER" || isAdminRole(role);
