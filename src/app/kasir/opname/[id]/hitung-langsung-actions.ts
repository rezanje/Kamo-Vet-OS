"use server";
import { createClient } from "@/lib/supabase/server";
import { bacaHitungLangsung, type DataHitung } from "@/lib/opname-hitung-langsung";

/**
 * Muat data layar hitung langsung (fungsi baca `opname_hitung_langsung`). Penegak hak ada di database: yang tidak boleh menghitung di SO itu
 * (cabang lain, Admin Online, peran tanpa hak hitung, bukan petugas saat sakelar wajib petugas menyala) menerima 42501 -> `ditolak`, layar kembali
 * ke tampilan tanpa kolom langsung. Dipanggil berkala (setiap 15-20 detik) oleh layar hitung untuk menyegarkan stok dan "terjual sejak kunci".
 */
export type MuatLangsung = { ok: true; data: DataHitung } | { ok: false; pesan: string; ditolak: boolean };

export async function muatHitungLangsung(orderId: string): Promise<MuatLangsung> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(orderId))) return { ok: false, pesan: "Perintah opname tidak sah.", ditolak: true };
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("opname_hitung_langsung", { p_order_id: orderId });
    if (error) {
      const kode = String((error as { code?: string }).code ?? "");
      const hilang = kode === "PGRST202" || kode === "42883";
      return { ok: false, pesan: hilang ? "Hitung langsung belum tersedia." : "Angka hitung langsung belum dapat dimuat. Coba lagi.", ditolak: kode === "42501" || hilang || kode === "P0001" };
    }
    const baca = bacaHitungLangsung(data);
    if (!baca) return { ok: false, pesan: "Jawaban hitung langsung tidak sah.", ditolak: false };
    return { ok: true, data: baca };
  } catch {
    return { ok: false, pesan: "Angka hitung langsung belum dapat dimuat. Coba lagi.", ditolak: false };
  }
}
