// Pembaca kartu "Target Omset Bulan Ini" di Dashboard (HANYA BACA). Satu panggilan fungsi database; tidak ada penarikan baris ke aplikasi.
// Galat apa pun tidak boleh menjatuhkan Dashboard: kartu menampilkan keterangan, halaman lain tetap tampil seperti semula.
import { fungsiBelumAda } from "./laporan-struk-kasir";
import { bacaTargetOmset, bolehIsiTarget, bolehLihatTargetOmset, FUNGSI_TARGET_OMSET, type DataTargetOmset } from "./target-omset";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

export type KartuTargetOmset =
  | null // peran tidak berhak / fungsi belum terpasang: kartu tidak ditampilkan
  | { galat: string }
  | { galat?: undefined; data: DataTargetOmset; bolehIsi: boolean };

export async function muatTargetOmset(supabase: AnyClient, role: string | null | undefined, hariIni: string): Promise<KartuTargetOmset> {
  if (!bolehLihatTargetOmset(role) || typeof supabase?.rpc !== "function") return null;
  try {
    const { data, error } = await supabase.rpc(FUNGSI_TARGET_OMSET, { p_hari: hariIni });
    if (error) {
      if (fungsiBelumAda(error, FUNGSI_TARGET_OMSET)) return null; // migrasi belum dipasang: kartu disembunyikan, Dashboard tetap seperti semula
      throw Object.assign(new Error(`Target omset gagal dibaca: ${error.message}`), { code: error.code });
    }
    return { data: bacaTargetOmset(data), bolehIsi: bolehIsiTarget(role) };
  } catch (error) {
    console.error("[dashboard] target omset gagal dihitung", error);
    const kode = (error as { code?: string })?.code;
    return { galat: kode === "57014" ? "Perhitungan target omset terlalu lama. Coba muat ulang halaman sebentar lagi." : "Target omset belum dapat dihitung. Coba muat ulang halaman." };
  }
}
