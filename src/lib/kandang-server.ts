import type { createClient } from "./supabase/server";
import type { Keterisian, PapanKandang } from "./kandang";
import { isMissingRpc } from "./inpatient-stay";

type Db = Awaited<ReturnType<typeof createClient>>;

/**
 * Kandang beserta penghuninya. null = tidak terbaca (fitur belum terpasang, izin, atau koneksi):
 * layar lama tetap jalan tanpa bagian kandang, dan tidak pernah menampilkan "kosong" yang palsu.
 */
export async function muatPapanKandang(db: Db, branchId?: string | null): Promise<PapanKandang | null> {
  try {
    const { data, error } = await db.rpc("clinic_cage_board", { p_branch_id: branchId || null });
    const papan = data as PapanKandang | null;
    return error || !Array.isArray(papan?.kandang) || !Array.isArray(papan?.tanpa_kandang) ? null : papan;
  } catch { return null; }
}

export async function muatKeterisian(db: Db, dari: string, sampai: string, branchId?: string | null): Promise<Keterisian | null> {
  try {
    const { data, error } = await db.rpc("clinic_cage_occupancy", { p_dari: dari, p_sampai: sampai, p_branch_id: branchId || null });
    const hasil = data as Keterisian | null;
    return error || !Array.isArray(hasil?.per_hari) || !Array.isArray(hasil?.per_cabang) ? null : hasil;
  } catch { return null; }
}

/**
 * Pasang kandang setelah pasien berhasil masuk. Pasien TIDAK dibatalkan bila kandangnya keburu terisi:
 * kembaliannya "kandang=gagal" supaya halaman tujuan meminta staf memilih ulang.
 */
export async function pasangKandangSaatMasuk(db: Db, stayId: string, formData: FormData): Promise<string> {
  const cageId = String(formData.get("kandang_id") ?? "").trim();
  if (!cageId || cageId === "nanti") return "";
  try {
    const { error } = await db.rpc("clinic_cage_assign", { p_stay_id: stayId, p_cage_id: cageId, p_berbagi: formData.get("kandang_berbagi") === "1" });
    if (!error) return "";
    if (isMissingRpc(error)) return "";
  } catch { /* sama dengan gagal: staf diminta memilih ulang */ }
  return "&kandang=gagal";
}
