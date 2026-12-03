// Pembungkus RPC Grooming Loyalti (V1: kode voucher) untuk server action kasir/klinik. Kegagalan membaca = "bukan kode loyalti"
// (perilaku lama persis). Database tetap yang memutuskan: trigger komit menolak kode yang tidak sah atau potongan yang tidak pas.

import { parseKodeLoyalti, type KodeLoyalti, type StatusKartu } from "./grooming-loyalti";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

export type SumberLoyalti = "klinik" | "petshop";

export type BarisKodeLoyalti = {
  item_id: string | null; qty: number; harga: number;
  /** klinik: diskon persen baris */ diskon_persen?: number | null;
  /** potongan promo pada baris (rupiah) */ promo?: number | null;
  /** petshop: diskon bawaan barang */ item_discount_value?: number | null; item_discount_type?: string | null;
  promo_id?: string | null;
};

/** Apakah kode yang diketik adalah kode voucher loyalti, dan berapa potongan yang diwajibkan database untuk keranjang ini (satu baris grooming termurah; `baris` = indeks 0-based pada input.rows). */
export async function bacaPotonganKodeLoyalti(
  supabase: AnyClient,
  input: { kode: string | null | undefined; customerId: string | null | undefined; branchId: string | null | undefined; rows: readonly BarisKodeLoyalti[] },
): Promise<KodeLoyalti | null> {
  if (!input.kode || !input.customerId || !input.branchId) return null;
  const asal: number[] = [];   // urutan di daftar terkirim -> indeks di input.rows
  const lines = input.rows.slice(0, 200).flatMap((r, i) => {
    if (!r.item_id || !(Number(r.qty) > 0) || !(Number(r.harga) > 0)) return [];
    asal.push(i);
    return [{ item_id: r.item_id, qty: Number(r.qty), harga: Number(r.harga), diskon_persen: Number(r.diskon_persen) || 0, promo_discount: Number(r.promo) || 0,
      item_discount_value: Number(r.item_discount_value) || 0, item_discount_type: r.item_discount_type ?? null, promo_id: r.promo_id ?? null }];
  });
  try {
    const { data, error } = await supabase.rpc("loyalti_grooming_potongan", { p_kode: input.kode, p_customer: input.customerId, p_branch: input.branchId, p_lines: lines });
    if (error) {
      if (error.code !== "PGRST202") console.error("[loyalti] potongan gagal:", error.message ?? error);
      return null;
    }
    const kl = parseKodeLoyalti(data);
    // baris dipetakan kembali ke indeks 0-based pada input.rows (bukan daftar yang disaring)
    return kl && kl.baris !== null ? { ...kl, baris: asal[kl.baris - 1] ?? null } : kl;
  } catch (e) {
    console.error("[loyalti] potongan galat:", e instanceof Error ? e.message : e);
    return null;
  }
}

/** Catat dokumen yang baru disimpan (idempoten; dicoba dua kali). Buku besar juga terisi di dalam transaksi bayar oleh pemicu database; ini hanya jaring pengaman. */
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

export type StatusLoyalti = StatusKartu & { kartuMulai: string | null; riwayat: { tanggal: string; jenis: string; sumber: string; cabang: string | null; item: string | null; nilaiGratis: number }[]; gratisDiterima: number };
export const STATUS_NONAKTIF: StatusLoyalti = { aktif: false, ambang: 0, stempel: 0, bebas: 0, menujuVoucher: 0, berhak: false, kartuMulai: null, kartuBerakhir: null, voucher: [], riwayat: [], gratisDiterima: 0 };

export async function bacaStatusLoyalti(supabase: AnyClient, customerId: string | null | undefined): Promise<StatusLoyalti> {
  if (!customerId) return STATUS_NONAKTIF;
  try {
    const { data, error } = await supabase.rpc("loyalti_grooming_status", { p_customer: customerId });
    if (error || !data || typeof data !== "object" || (data as { aktif?: unknown }).aktif !== true) return STATUS_NONAKTIF;
    const d = data as Record<string, unknown>;
    const n = (x: unknown) => (Number.isFinite(Number(x)) ? Number(x) : 0);
    const s = (x: unknown) => (typeof x === "string" && x ? x : null);
    return {
      aktif: true, ambang: n(d.ambang), stempel: n(d.stempel), bebas: n(d.bebas), menujuVoucher: n(d.menuju_voucher), berhak: d.berhak === true,
      kartuMulai: s(d.kartu_mulai), kartuBerakhir: s(d.kartu_berakhir), gratisDiterima: n(d.tebus_total),
      voucher: Array.isArray(d.voucher) ? (d.voucher as Record<string, unknown>[]).flatMap((v) => { const kode = s(v.kode); return kode ? [{ kode, berlakuSampai: String(v.berlaku_sampai ?? "") }] : []; }) : [],
      riwayat: Array.isArray(d.riwayat) ? (d.riwayat as Record<string, unknown>[]).map((r) => ({
        tanggal: String(r.tanggal ?? ""), jenis: String(r.jenis ?? ""), sumber: String(r.sumber ?? ""), cabang: s(r.cabang), item: s(r.item), nilaiGratis: n(r.nilai_gratis) })) : [],
    };
  } catch {
    return STATUS_NONAKTIF;
  }
}
