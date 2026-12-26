// Persen poin umum petshop & klinik (tier_settings, migrasi 20261226900000).
// Tanpa pengaturan apa pun: Rp1.000 = 1 poin.
export const RUPIAH_PER_POIN_DEFAULT = 1000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

export type JalurPoin = "petshop" | "klinik";
export const POIN_PERSEN_MAKS = 20;
export const POIN_PERSEN_BAWAAN = 0.1;

/** 1 poin = Rp1, jadi 0,5% = Rp200 per poin. 0% = Infinity = tidak memberi poin. */
export function rupiahPerPoinDariPersen(persen: unknown): number {
  const p = persen == null ? Number.NaN : Number(persen);
  return Number.isFinite(p) && p >= 0 ? 100 / p : RUPIAH_PER_POIN_DEFAULT;
}

/** Aturan golongan menang; golongan nonaktif / tanpa aturan sendiri ikut persen umum. */
export function pilihRupiahPerPoin(
  golongan: { rupiah_per_poin: number | null; is_active: boolean } | null | undefined,
  umum: number,
): number {
  const sendiri = golongan?.is_active ? Number(golongan.rupiah_per_poin) : 0;
  return sendiri > 0 ? sendiri : umum;
}

/** Gagal baca tidak boleh menahan pembayaran: dicatat, lalu dipakai angka lama (0,1%). */
export async function bacaRupiahPerPoinUmum(supabase: AnyClient, jalur: JalurPoin): Promise<number> {
  const { data, error } = await supabase
    .from("tier_settings").select("poin_petshop_persen, poin_klinik_persen").eq("id", 1).maybeSingle();
  if (error) console.error("Aturan poin gagal dibaca, memakai angka bawaan", error.message);
  return rupiahPerPoinDariPersen(jalur === "petshop" ? data?.poin_petshop_persen : data?.poin_klinik_persen);
}
