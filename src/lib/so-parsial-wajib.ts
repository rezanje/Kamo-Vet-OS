import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * SO PARSIAL WAJIB untuk TUTUP SHIFT petshop (permintaan Andri 21 Des 2026).
 * PENENTU = DATABASE (trigger pada cashier_shifts + fungsi so_parsial_wajib_cek, migrasi 20261227100000). Berkas ini hanya: memetakan kode galat database
 * menjadi kalimat, membaca jawaban fungsi yang SAMA untuk layar, dan memanggil pencatat alasan Owner/Admin. Kegagalan membaca di sini TIDAK pernah membuka
 * jalan menutup shift: database tetap memutuskan saat UPDATE tutup.
 */
export const KODE_SO_WAJIB = "SO_PARSIAL_WAJIB";
export const KODE_ALASAN_WAJIB = "SO_PARSIAL_ALASAN_WAJIB";
export const KODE_CEK_GAGAL = "SO_PARSIAL_CEK_GAGAL";
export const KODE_FIELD_BEKU = "SO_PARSIAL_WAJIB_FIELD_BEKU";
/** Satu kalimat resmi (sama persis dengan pesan database sesudah kode). */
export const KALIMAT_SO_WAJIB = "Buat SO parsial hari ini dulu";
export const TAUTAN_BUAT_SO = "/kasir/opname/baru";
export const MIN_ALASAN = 10;
export const MAKS_ALASAN = 500;
export const PESAN_ALASAN_PENDEK = `Belum ada SO parsial hari ini. Tulis alasan menutup tanpa SO (${MIN_ALASAN}-${MAKS_ALASAN} karakter), lalu tutup lagi.`;

export type KeputusanSoWajib = "TIDAK_BERLAKU" | "BOLEH" | "BOLEH_ALASAN" | "ALASAN_WAJIB" | "BLOKIR";
export type StatusSoWajib = { keputusan: KeputusanSoWajib; berlaku: boolean; wajib: boolean; adaSo: boolean; punyaPenjualan: boolean; peranAdmin: boolean; pencarianGagal: boolean };

const KEPUTUSAN: readonly string[] = ["TIDAK_BERLAKU", "BOLEH", "BOLEH_ALASAN", "ALASAN_WAJIB", "BLOKIR"];
const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Galat database -> pesan ramah + penanda untuk tombol "Buat SO parsial". Pesan lain dikembalikan apa adanya tanpa kode teknis di depannya. */
export function petakanGalatSoWajib(message: string | null | undefined): { pesan: string; butuhSo: boolean; butuhAlasan: boolean } | null {
  const teks = String(message ?? "");
  if (teks.startsWith(`${KODE_SO_WAJIB}:`)) return { pesan: KALIMAT_SO_WAJIB, butuhSo: true, butuhAlasan: false };
  if (teks.startsWith(`${KODE_ALASAN_WAJIB}:`)) return { pesan: PESAN_ALASAN_PENDEK, butuhSo: false, butuhAlasan: true };
  if (teks.startsWith(`${KODE_CEK_GAGAL}:`)) return { pesan: "Pemeriksaan SO parsial hari ini belum berhasil. Coba lagi sebentar lagi; shift belum ditutup.", butuhSo: false, butuhAlasan: false };
  if (teks.startsWith(`${KODE_FIELD_BEKU}:`)) return { pesan: "Data shift ini tidak bisa diubah selagi aturan SO parsial wajib berlaku.", butuhSo: false, butuhAlasan: false };
  return null;
}

/** Jawaban so_parsial_wajib_cek -> status, atau null bila bentuknya tidak dikenal (dianggap tidak terbaca). */
export function parseStatusSoWajib(raw: unknown): StatusSoWajib | null {
  if (!isRec(raw) || typeof raw.keputusan !== "string" || !KEPUTUSAN.includes(raw.keputusan)) return null;
  const b = (k: string) => raw[k] === true;
  return { keputusan: raw.keputusan as KeputusanSoWajib, berlaku: b("berlaku"), wajib: b("wajib"), adaSo: b("ada_so"), punyaPenjualan: b("punya_penjualan"), peranAdmin: b("peran_admin"), pencarianGagal: b("pencarian_gagal") };
}

/**
 * Status untuk layar tutup shift. null = fungsi belum terpasang di database (aplikasi lebih dulu dari migrasi): tidak ada banner, BUKAN "boleh".
 * "gagal" = tidak terbaca: layar tidak menampilkan apa pun khusus, penutupan tetap diputuskan database.
 */
export async function muatStatusSoWajib(db: Pick<SupabaseClient, "rpc">, shiftId: string): Promise<StatusSoWajib | "gagal" | null> {
  try {
    const { data, error } = await db.rpc("so_parsial_wajib_cek", { p_shift_id: shiftId, p_kunci: false });
    if (error && (error.code === "PGRST202" || error.code === "42883")) return null;
    if (error) return "gagal";
    return parseStatusSoWajib(data) ?? "gagal";
  } catch { return "gagal"; }
}

/**
 * Sebelum menutup: bila database bilang ALASAN_WAJIB (Owner/Admin/Admin Umum, belum ada SO hari itu), alasan dari form dicatat dulu lewat so_parsial_wajib_catat_alasan.
 * Mengembalikan pesan galat (shift tidak ditutup) atau null (lanjut menutup; database tetap memutuskan).
 */
export async function siapkanAlasanSoWajib(db: Pick<SupabaseClient, "rpc">, shiftId: string, alasanForm: unknown): Promise<string | null> {
  const status = await muatStatusSoWajib(db, shiftId);
  if (status === null || status === "gagal" || status.keputusan !== "ALASAN_WAJIB") return null;
  const alasan = String(alasanForm ?? "").trim();
  if (alasan.length < MIN_ALASAN || alasan.length > MAKS_ALASAN) return PESAN_ALASAN_PENDEK;
  try {
    const { error } = await db.rpc("so_parsial_wajib_catat_alasan", { p_shift_id: shiftId, p_alasan: alasan });
    if (error) return petakanGalatSoWajib(error.message)?.pesan ?? error.message.replace(/^[A-Z_]+:\s*/, "");
  } catch { return "Alasan belum tersimpan. Coba lagi; shift belum ditutup."; }
  return null;
}

/** Hanya untuk layar: tombol tutup dimatikan dan tombol "Buat SO parsial" tampil. Database tetap menolak walau ini diabaikan. */
export const tutupDiblokir = (s: StatusSoWajib | "gagal" | null): boolean => !!s && s !== "gagal" && s.keputusan === "BLOKIR";
export const perluAlasan = (s: StatusSoWajib | "gagal" | null): boolean => !!s && s !== "gagal" && s.keputusan === "ALASAN_WAJIB";

export type PengaturanSoWajib = { aktif: boolean; berlakuMulai: string | null; diubahOlehNama: string | null; diubahAt: string | null };
export function parsePengaturanSoWajib(raw: unknown): PengaturanSoWajib | null {
  if (!isRec(raw) || typeof raw.aktif !== "boolean") return null;
  const s = (v: unknown) => (typeof v === "string" ? v : null);
  return { aktif: raw.aktif, berlakuMulai: s(raw.berlaku_mulai), diubahOlehNama: s(raw.diubah_oleh_nama), diubahAt: s(raw.diubah_at) };
}
export async function muatPengaturanSoWajib(db: Pick<SupabaseClient, "rpc">): Promise<PengaturanSoWajib | null> {
  try {
    const { data, error } = await db.rpc("so_parsial_wajib_status");
    return error ? null : parsePengaturanSoWajib(data);
  } catch { return null; }
}
