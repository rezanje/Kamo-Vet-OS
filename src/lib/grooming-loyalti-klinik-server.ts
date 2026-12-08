// Pembungkus RPC lencana Grooming Loyalti untuk daftar klinik. SATU panggilan untuk semua baris yang terlihat (tanpa N+1).
// Gagal membaca / fungsi belum terpasang / program mati = peta kosong: layar persis seperti sebelumnya.

import { BATAS_LENCANA, parseLencanaLoyalti, type LencanaLoyalti } from "./grooming-loyalti-klinik";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

export async function bacaLencanaLoyalti(supabase: AnyClient, customerIds: readonly (string | null | undefined)[]): Promise<Map<string, LencanaLoyalti>> {
  const unik = [...new Set(customerIds.filter((x): x is string => typeof x === "string" && x.length > 0))].slice(0, BATAS_LENCANA);
  if (unik.length === 0) return new Map();
  try {
    const { data, error } = await supabase.rpc("loyalti_grooming_lencana", { p_customers: unik });
    if (error) {
      if (error.code !== "PGRST202") console.error("[loyalti] lencana gagal:", error.message ?? error);
      return new Map();
    }
    return parseLencanaLoyalti(data);
  } catch (e) {
    console.error("[loyalti] lencana galat:", e instanceof Error ? e.message : e);
    return new Map();
  }
}
