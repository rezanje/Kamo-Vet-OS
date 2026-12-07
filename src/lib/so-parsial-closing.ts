import type { SupabaseClient } from "@supabase/supabase-js";
import { ringkasanNilaiOk, ringkasanQtyOk, type RingkasanNilai, type RingkasanQty } from "@/lib/opname-laporan";

/**
 * Ringkasan SO PARSIAL di layar TUTUP SHIFT kasir (permintaan Andri 7 Des 2026): INFORMASI saja. Tidak ada yang diposting, stok dan jurnal tidak berubah.
 * Semua angka dan hak melihat ditentukan DATABASE (fungsi ringkasan_so_parsial_tutup_shift, hanya membaca); berkas ini hanya mem-parse jawabannya secara ketat.
 * Sengaja TERPISAH dari alert "Selisih stok opname" (operational-alerts-server): alert itu membaca hasil SO global yang diposting dan tidak diubah.
 *
 * KEPUTUSAN PEMILIK (7 Des 2026): total Rupiah PERKIRAAN (modal kurang / lebih / neto) juga tampil ke KASIR untuk tanggal dan cabangnya sendiri.
 * Yang tetap hanya Owner/Finance: kolom nilai per barang di laporan (#664). Saklar ada di dua tempat: konstanta di bawah (tampilan) dan
 * c_kasir_lihat_rupiah di fungsi database (hak melihat); keduanya harus dibalik bersama bila pemilik berubah pikiran.
 */
export const TAMPILKAN_RUPIAH_SO_PARSIAL_KASIR = true;
/** Batas 'MELEWATI BATAS' khusus banner SO parsial (keputusan Andri 7 Des 2026). Bukan batas alert "Selisih stok opname" (tetap di operational_alert_settings). */
export const AMBANG_MELEWATI_BATAS_SO_PARSIAL = 300_000;
export const BATAS_BARIS_PENUTUPAN = 10;

export type BarangSelisih = { kode: string; nama: string; satuan: string | null; selisih: number };
export type BarisSoParsial = {
  laporan_id: string; order_id: string; no_bukti: string; tanggal: string; gudang: string | null; cabang: string | null; revisi_terakhir: number;
  ringkasan: RingkasanQty;
  /** Barang yang ada selisihnya (nama dan pcs saja; TANPA modal/harga per barang). */
  barang: BarangSelisih[];
};
export type TotalSoParsial = { jumlahBarang: number; jumlahDihitung: number; jumlahMinus: number; qtyMinus: number; jumlahPlus: number; qtyPlus: number; jumlahBendera: number };
export type RingkasanSoParsial = {
  nilaiTerlihat: boolean;
  /** Laporan AKTIF (batal tidak dihitung, revisi dihitung sekali dengan isi revisi terakhir) pada tanggal itu. */
  totalLaporan: number;
  total: TotalSoParsial;
  /** Total PERKIRAAN satu cabang satu hari; null bila peran tidak boleh (tidak pernah ada nilai per barang). */
  nilai: RingkasanNilai | null;
  baris: BarisSoParsial[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const strN = (v: unknown) => v === null || v === undefined || typeof v === "string";
const barangOk = (b: unknown): b is BarangSelisih => isRec(b) && typeof b.kode === "string" && typeof b.nama === "string" && strN(b.satuan) && num(b.selisih)
  && !["hpp_satuan", "nilai_hpp", "harga_jual", "nilai_jual", "hpp"].some((k) => k in b);

/** Jawaban fungsi database -> ringkasan, atau null bila bentuknya tidak dikenal / ada nilai yang tidak seharusnya ada (per baris, per barang, atau untuk peran tanpa hak). */
export function parseRingkasanSoParsial(raw: unknown): RingkasanSoParsial | null {
  if (!isRec(raw) || typeof raw.nilai_terlihat !== "boolean" || !num(raw.total_laporan) || !isRec(raw.total) || !Array.isArray(raw.baris)) return null;
  const nilaiTerlihat = raw.nilai_terlihat;
  const t = raw.total;
  if (!["jumlah_barang", "jumlah_dihitung", "jumlah_minus", "qty_minus", "jumlah_plus", "qty_plus", "jumlah_bendera"].every((k) => num(t[k]))) return null;
  if (nilaiTerlihat ? !ringkasanNilaiOk(raw.nilai) : "nilai" in raw) return null;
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
    nilaiTerlihat,
    totalLaporan: raw.total_laporan,
    total: {
      jumlahBarang: t.jumlah_barang as number, jumlahDihitung: t.jumlah_dihitung as number, jumlahMinus: t.jumlah_minus as number, qtyMinus: t.qty_minus as number,
      jumlahPlus: t.jumlah_plus as number, qtyPlus: t.qty_plus as number, jumlahBendera: t.jumlah_bendera as number,
    },
    nilai: nilaiTerlihat ? (raw.nilai as RingkasanNilai) : null,
    baris,
  };
}

/** Modal kurang (perkiraan, jumlah semua laporan aktif satu cabang satu hari) SAMA DENGAN ATAU LEBIH dari Rp300.000. */
export function melewatiAmbang(r: RingkasanSoParsial): boolean {
  if (!r.nilaiTerlihat || !r.nilai) return false;
  return Math.abs(r.nilai.hpp_minus) >= AMBANG_MELEWATI_BATAS_SO_PARSIAL;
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

/** Tampil ke peran yang boleh membuka daftar laporan SO (/pos/opname). */
export const bolehBukaDaftarSo = (role: string | null | undefined) => role === "OWNER" || role === "ADMIN";
