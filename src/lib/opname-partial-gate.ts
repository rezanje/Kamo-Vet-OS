import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Pagar darurat SO partial (C0): SO sebagian (perintah opname yang punya daftar barang) tidak boleh lagi disimpan sebagai penyesuaian stok
 * sampai mode laporan-saja ada. PENGAMANNYA adalah trigger database (OPNAME_PARTIAL_LAPORAN pada opname_results); semua yang ada di sini hanya
 * kenyamanan: pesan yang ramah dan tombol yang tidak menyesatkan, jadi kegagalan membaca di sini TIDAK pernah membuka jalan posting.
 */
export const KODE_PARTIAL_LAPORAN = "OPNAME_PARTIAL_LAPORAN";
/** Kalimat resmi dari database (sama persis dengan pesan trigger tanpa kode). */
export const PESAN_PARTIAL_SIMPAN = "SO partial hanya laporan; tidak bisa disimpan sebagai penyesuaian stok. Gunakan SO global untuk penyesuaian.";
/** Keterangan di layar hitung (pengganti tombol Simpan semua & sesuaikan stok). */
export const PESAN_PARTIAL_TOMBOL = "SO partial hanya laporan, belum bisa disimpan sebagai penyesuaian. Fitur laporan sedang disiapkan.";
/** Peringatan di layar buat perintah SO: daftar barang (otomatis / pilih sendiri) = SO sebagian = laporan saja. */
export const PERINGATAN_BUAT_SO_SEBAGIAN = "Perhatian: SO sebagian (daftar barang otomatis atau pilih sendiri) hanya LAPORAN. Hitungan dicatat, tetapi stok dan jurnal TIDAK berubah. Untuk menyesuaikan stok pilih Seluruh gudang (SO global).";
export const PETUNJUK_PARTIAL_HITUNG = "Kamu tetap bisa menghitung dan menekan Kunci pada setiap barang: hitungan yang sudah dikunci tersimpan. Stok dan jurnal tidak berubah.";

/** Pesan dari database untuk pagar SO partial -> kalimat tanpa kode; selain itu null (pesan lain tidak disentuh). */
export function pesanPagarPartial(message: string | null | undefined): string | null {
  const text = String(message ?? "");
  if (!text.startsWith(`${KODE_PARTIAL_LAPORAN}:`)) return null;
  return text.slice(KODE_PARTIAL_LAPORAN.length + 1).trim() || PESAN_PARTIAL_SIMPAN;
}

/**
 * Apakah pagar SO partial menyala? Gagal baca / jawaban tak dikenal / fungsi belum ada = TRUE (pagar dianggap menyala; database tetap yang memutuskan).
 * Hanya jawaban boolean false yang eksplisit (sakelar darurat dimatikan Owner lewat SQL) menghapus pesan/tombol terkunci.
 */
export async function pagarPartialAktif(db: Pick<SupabaseClient, "rpc">): Promise<boolean> {
  try {
    const { data, error } = await db.rpc("opname_partial_gate_aktif");
    if (error || typeof data !== "boolean") return true;
    return data;
  } catch {
    return true;
  }
}
