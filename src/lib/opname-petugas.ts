import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Petugas SO lewat akun pengguna (PR A). Semua pembacaan di sini AMAN GAGAL: fungsi database belum terpasang, jaringan putus, atau akun
 * tidak berhak -> hasil kosong dan layar lama tetap berjalan (kolom teks bebas "Dikerjakan oleh" tidak pernah dihapus). Yang memutuskan
 * siapa boleh menugaskan dan siapa boleh mengunci adalah database; kode di sini hanya tampilan dan pesan ramah.
 */
type Db = Pick<SupabaseClient, "rpc">;

export type PetugasBaris = {
  id: string;
  user_id: string | null;
  nama: string;
  peran_akun: string;
  category_id: string | null;
  kategori: string | null;
  status: "aktif" | "dicabut";
  ditugaskan_oleh_nama: string | null;
  /** Boleh dicabut oleh akun ini? Petugas pilihan Owner/Admin hanya boleh dicabut Owner/Admin/Admin Umum (database memutuskan). */
  boleh_cabut?: boolean;
  ditugaskan_at: string | null;
  dicabut_at: string | null;
  dicabut_alasan: string | null;
  baris_terkunci: number;
  kunci_pertama: string | null;
  kunci_terakhir: string | null;
};
export type RiwayatSakelar = { lama: boolean; baru: boolean; oleh_nama: string | null; at: string | null };
/** boleh_atur = tambah/cabut petugas (Owner/Admin/Admin Umum/pembuat SO); boleh_sakelar = nyalakan/matikan wajib petugas (hanya Owner/Admin/Admin Umum). */
export type PetugasInfo = { wajib: boolean; boleh_atur: boolean; boleh_sakelar?: boolean; petugas: PetugasBaris[]; riwayat_sakelar?: RiwayatSakelar[] };
export type CalonPetugas = { user_id: string; full_name: string; role: string };

const LABEL_PERAN: Record<string, string> = {
  OWNER: "Owner", ADMIN: "Admin", ADMIN_UMUM: "Admin Umum", FINANCE: "Finance", STAFF: "Staf", DOCTOR: "Dokter", ADMIN_ONLINE: "Admin Online",
};
export const labelPeran = (role: string) => LABEL_PERAN[role] ?? role;

/** Kode galat database -> kalimat untuk staf (kode di depan dibuang; pesan lain tidak disentuh = null). */
const KODE = [
  "OPNAME_PETUGAS_WAJIB", "OPNAME_BUKA_ALASAN", "OPNAME_PETUGAS_BUKAN_PENGATUR", "OPNAME_PETUGAS_AKSES", "OPNAME_PETUGAS_TERTUTUP", "OPNAME_PETUGAS_AKUN",
  "OPNAME_PETUGAS_ADMIN_ONLINE", "OPNAME_PETUGAS_BEDA_CABANG", "OPNAME_PETUGAS_KATEGORI", "OPNAME_PETUGAS_CELAH", "OPNAME_PETUGAS_INPUT",
  "OPNAME_PETUGAS_SAKELAR", "OPNAME_PETUGAS_DILINDUNGI", "OPNAME_PEMBUAT_BEKU",
] as const;
export function pesanPetugas(message: string | null | undefined): string | null {
  const text = String(message ?? "");
  const kode = KODE.find((k) => text.startsWith(`${k}:`));
  return kode ? text.slice(kode.length + 1).trim() : null;
}

/** Fungsi database belum terpasang (aplikasi baru, database lama): jangan tampilkan galat, pakai perilaku lama. */
export function fungsiBelumAda(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "PGRST202" || error.code === "42883" || /could not find the function|does not exist/i.test(String(error.message ?? ""));
}

export async function bacaPetugas(db: Db, orderId: string): Promise<PetugasInfo | null> {
  try {
    const { data, error } = await db.rpc("opname_petugas_baca", { p_order: orderId });
    if (error || !data || typeof data !== "object" || !Array.isArray((data as PetugasInfo).petugas)) return null;
    const d = data as PetugasInfo;
    return {
      wajib: d.wajib === true, boleh_atur: d.boleh_atur === true, boleh_sakelar: d.boleh_sakelar === true, petugas: d.petugas,
      riwayat_sakelar: Array.isArray(d.riwayat_sakelar) ? d.riwayat_sakelar : [],
    };
  } catch { return null; }
}

export async function calonPetugas(db: Db, warehouseId: string): Promise<CalonPetugas[]> {
  try {
    const { data, error } = await db.rpc("opname_calon_petugas", { p_warehouse: warehouseId });
    if (error || !Array.isArray(data)) return [];
    return (data as CalonPetugas[]).filter((c) => typeof c?.user_id === "string");
  } catch { return []; }
}

/** order_id -> nama petugas aktif (urut abjad). Gagal baca = kosong. */
export async function ringkasPetugas(db: Db, orderIds: string[]): Promise<Record<string, string[]>> {
  const ids = [...new Set(orderIds)].slice(0, 500);
  if (!ids.length) return {};
  try {
    const { data, error } = await db.rpc("opname_petugas_ringkas", { p_orders: ids });
    if (error || !Array.isArray(data)) return {};
    return Object.fromEntries((data as { order_id: string; nama: string[] }[]).filter((r) => r && Array.isArray(r.nama)).map((r) => [r.order_id, r.nama]));
  } catch { return {}; }
}

/** item_id -> nama pengunci terakhir (dari jejak server; baris lama tanpa jejak: locked_by). */
export async function dikunciOleh(db: Db, orderId: string): Promise<Record<string, string>> {
  try {
    const { data, error } = await db.rpc("opname_dikunci_oleh", { p_order: orderId });
    if (error || !Array.isArray(data)) return {};
    return Object.fromEntries((data as { item_id: string; nama: string }[]).filter((r) => r?.item_id && r.nama).map((r) => [r.item_id, r.nama]));
  } catch { return {}; }
}

/** "Santhi, Dimas +2" */
export function ringkasNama(names: string[], maks = 2): string {
  const bersih = names.map((n) => n.trim()).filter(Boolean);
  if (bersih.length <= maks) return bersih.join(", ");
  return `${bersih.slice(0, maks).join(", ")} +${bersih.length - maks}`;
}

/**
 * Teks "Dikerjakan oleh": nama petugas akun lebih dulu; teks bebas lama tetap tampil (ditambahkan, tidak dihapus) bila ada.
 * Tidak ada keduanya = "—".
 */
export function dikerjakanOleh(petugasAktif: string[], teksLama: string | null | undefined, ringkas = false): string {
  const nama = ringkas ? ringkasNama(petugasAktif) : petugasAktif.join(", ");
  const teks = (teksLama ?? "").trim();
  if (nama && teks) return `${nama} · catatan: ${teks}`;
  return nama || teks || "—";
}

/** Entri formulir `petugas` = "<userId>" atau "<userId>|<categoryId>". Salah bentuk dibuang. */
export function urai(entries: FormDataEntryValue[]): { userId: string; categoryId: string | null }[] {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const seen = new Set<string>();
  const out: { userId: string; categoryId: string | null }[] = [];
  for (const raw of entries) {
    const [u, c] = String(raw).split("|");
    const userId = (u ?? "").trim(); const categoryId = (c ?? "").trim() || null;
    if (!uuid.test(userId) || (categoryId !== null && !uuid.test(categoryId))) continue;
    const key = `${userId}|${categoryId ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key); out.push({ userId, categoryId });
  }
  return out.slice(0, 40);
}
