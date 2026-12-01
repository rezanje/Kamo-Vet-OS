import { bolehBukaPath } from "@/lib/akses";
import { aturanEfektif, bacaAkses } from "@/lib/akses-akun";
import { createClient } from "@/lib/supabase/server";

export const PATH_INSENTIF_DOKTER = "/laporan/gaji/insentif-dokter";

export type HasilAkses = { ok: true } | { ok: false; status: 401 | 403; pesan: string };

/**
 * Insentif dokter = data penggajian: hanya OWNER dan FINANCE aktif yang juga punya izin menu
 * (modul Laporan > Rekap Gaji, termasuk akses khusus akun). Dipakai halaman, cetak, dan unduhan.
 * Rincian per tenaga penjual yang dibaca di belakangnya tetap tunduk pada izin cabang akun itu.
 */
export async function periksaAksesInsentifDokter(): Promise<HasilAkses> {
  try {
    const supabase = await createClient();
    const { data: { user }, error } = await supabase.auth.getUser();
    if (error || !user) return { ok: false, status: 401, pesan: "Sesi tidak ditemukan. Masuk ulang." };
    const { data: profile, error: profileError } = await supabase.from("profiles").select("role,is_active").eq("id", user.id).maybeSingle();
    if (profileError || !profile || profile.is_active !== true) return { ok: false, status: 403, pesan: "Akun aktif untuk laporan insentif dokter belum dapat diverifikasi." };
    if (!["OWNER", "FINANCE"].includes(profile.role)) return { ok: false, status: 403, pesan: "Laporan insentif dokter hanya untuk OWNER dan FINANCE." };
    const akses = await bacaAkses(supabase, { role: profile.role });
    if (akses.rulesError || !Array.isArray(akses.rules)) return { ok: false, status: 403, pesan: "Hak akses laporan belum dapat diverifikasi. Muat ulang." };
    if (!bolehBukaPath(profile.role, PATH_INSENTIF_DOKTER, aturanEfektif(profile.role, akses))) return { ok: false, status: 403, pesan: "Akses laporan insentif dokter tidak diizinkan." };
    return { ok: true };
  } catch (error) {
    console.error("Akses laporan insentif dokter gagal diperiksa:", error);
    return { ok: false, status: 403, pesan: "Akses laporan insentif dokter belum dapat diverifikasi." };
  }
}
