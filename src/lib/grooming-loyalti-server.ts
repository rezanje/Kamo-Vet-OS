// Pembungkus RPC Grooming Loyalti untuk server action kasir/klinik. SEMUA kegagalan berarti "tidak ada gratis" (perilaku lama persis):
// flag rilis mati, fungsi belum terpasang (aplikasi lebih dulu dari database), cabang tidak boleh dibuka, atau galat jaringan.
// Database tetap menolak diskon yang bukan jatah sistem (batas diskon di discount_explained_cap), jadi kegagalan di sini tidak pernah membuka diskon.

import { LOYALTI_NONAKTIF, barisUntukRencana, parseRencana, type BarisLoyalti, type RencanaLoyalti } from "./grooming-loyalti";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

export type SumberLoyalti = "klinik" | "petshop";

/** Rencana gratis untuk keranjang ini (menyinkron buku besar pemilik di database). Tanpa pemilik / cabang = tidak ada gratis. */
export async function bacaRencanaLoyalti(
  supabase: AnyClient,
  input: { customerId: string | null | undefined; branchId: string | null | undefined; rows: readonly BarisLoyalti[]; tanggal?: string | null; awalan?: string },
): Promise<RencanaLoyalti> {
  if (!input.customerId || !input.branchId) return LOYALTI_NONAKTIF;
  const lines = barisUntukRencana(input.rows, input.awalan ?? "");
  try {
    const { data, error } = await supabase.rpc("loyalti_grooming_rencana", {
      p_customer: input.customerId, p_branch: input.branchId, p_tanggal: input.tanggal ?? null, p_lines: lines,
    });
    if (error) {
      // PGRST202 = fungsi belum ada (aplikasi dipasang sebelum database): diam. Lainnya dicatat.
      if (error.code !== "PGRST202") console.error("[loyalti] rencana gagal:", error.message ?? error);
      return LOYALTI_NONAKTIF;
    }
    return parseRencana(data);
  } catch (e) {
    console.error("[loyalti] rencana galat:", e instanceof Error ? e.message : e);
    return LOYALTI_NONAKTIF;
  }
}

/** Catat dokumen yang baru disimpan (idempoten; dicoba dua kali). Gagal = disinkron otomatis pada pembacaan berikutnya, tidak menggagalkan transaksi. */
export async function catatLoyalti(supabase: AnyClient, sumber: SumberLoyalti, dokumenId: string | null | undefined): Promise<void> {
  if (!dokumenId) return;
  for (let percobaan = 0; percobaan < 2; percobaan++) {
    try {
      const { error } = await supabase.rpc("loyalti_grooming_catat", { p_sumber: sumber, p_dokumen: dokumenId });
      if (!error) return;
      if (error.code === "PGRST202") return;
      console.error("[loyalti] catat gagal:", error.message ?? error);
    } catch (e) {
      console.error("[loyalti] catat galat:", e instanceof Error ? e.message : e);
    }
  }
}

export type StatusLoyalti = {
  aktif: boolean; ambang: number; stempel: number; ke: number; berhak: boolean; kartuMulai: string | null; kartuBerakhir: string | null; gratisDiterima: number;
  riwayat: { tanggal: string; jenis: string; sumber: string; cabang: string | null; item: string | null; nilaiGratis: number }[];
};
export const STATUS_NONAKTIF: StatusLoyalti = { aktif: false, ambang: 0, stempel: 0, ke: 0, berhak: false, kartuMulai: null, kartuBerakhir: null, gratisDiterima: 0, riwayat: [] };

export async function bacaStatusLoyalti(supabase: AnyClient, customerId: string | null | undefined): Promise<StatusLoyalti> {
  if (!customerId) return STATUS_NONAKTIF;
  try {
    const { data, error } = await supabase.rpc("loyalti_grooming_status", { p_customer: customerId });
    if (error || !data || typeof data !== "object" || (data as { aktif?: unknown }).aktif !== true) return STATUS_NONAKTIF;
    const d = data as Record<string, unknown>;
    const n = (x: unknown) => (Number.isFinite(Number(x)) ? Number(x) : 0);
    const s = (x: unknown) => (typeof x === "string" && x ? x : null);
    return {
      aktif: true, ambang: n(d.ambang), stempel: n(d.stempel), ke: n(d.ke), berhak: d.berhak === true, kartuMulai: s(d.kartu_mulai), kartuBerakhir: s(d.kartu_berakhir), gratisDiterima: n(d.gratis_diterima),
      riwayat: Array.isArray(d.riwayat) ? (d.riwayat as Record<string, unknown>[]).map((r) => ({
        tanggal: String(r.tanggal ?? ""), jenis: String(r.jenis ?? ""), sumber: String(r.sumber ?? ""), cabang: s(r.cabang), item: s(r.item), nilaiGratis: n(r.nilai_gratis) })) : [],
    };
  } catch {
    return STATUS_NONAKTIF;
  }
}
