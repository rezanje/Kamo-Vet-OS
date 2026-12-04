// Pembungkus RPC Grooming Loyalti (V1: kode voucher) untuk server action kasir/klinik. Kegagalan membaca = "bukan kode loyalti"
// (perilaku lama persis). Database tetap yang memutuskan: trigger komit menolak kode yang tidak sah atau potongan yang tidak pas.

import { parseKodeLoyalti, type KodeLoyalti, type StatusKartu } from "./grooming-loyalti";
import type { VoucherRow } from "./voucher";
import type { KodeKampanye } from "./kode-kampanye";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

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
  // Hanya kode berawalan LYL-/LYLV- (kode kampanye / kode voucher mentah loyalti) yang bertanya ke database: kode biasa = nol panggilan tambahan (perilaku lama persis, flag hidup atau mati).
  if (!/^LYLV?-/i.test(String(input.kode).trim())) return null;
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

/** Satu kode loyalti milik pelanggan: baris voucher mentahnya + kode kampanyenya (bentuk yang dulu dibaca langsung dari tabel vouchers / campaign_codes). */
export type BarisKodePemilik = { voucher: VoucherRow; kampanye: KodeKampanye };

const angkaAman = (x: unknown): number => { const n = Number(x); return Number.isFinite(n) ? n : 0; };
const teksAman = (x: unknown): string | null => (typeof x === "string" && x.length > 0 ? x : null);

/**
 * Kode loyalti milik SATU pelanggan lewat RPC loyalti_grooming_kode_pemilik (putaran 6, m3): tabel vouchers/campaign_codes tidak lagi dapat dibaca langsung untuk kode LYL oleh kasir/dokter.
 * kode kosong = daftar kode AKTIF pemilik itu (layar); kode terisi = satu kode (kampanye LYL-... atau voucher mentah LYLV-...) YANG MILIK pelanggan itu, status apa pun.
 * Gagal baca / bukan login / pelanggan kosong = daftar kosong (kode tidak dikenali; database tetap yang memutuskan saat bayar).
 */
export async function bacaKodeLoyaltiPemilik(supabase: AnyClient, customerId: string | null | undefined, kode?: string | null): Promise<BarisKodePemilik[]> {
  if (!customerId) return [];
  try {
    const { data, error } = await supabase.rpc("loyalti_grooming_kode_pemilik", { p_customer: customerId, p_kode: kode ?? null });
    if (error || !Array.isArray(data)) return [];
    return (data as Record<string, unknown>[]).flatMap((r) => {
      const v = r?.voucher as Record<string, unknown> | undefined; const k = r?.kampanye as Record<string, unknown> | undefined;
      const vcode = teksAman(v?.code); const kcode = teksAman(k?.code);
      if (!v || !k || !vcode || !kcode) return [];
      const voucher: VoucherRow & { id?: string } = {
        ...(teksAman(v.id) ? { id: String(v.id) } : {}), code: vcode, tipe: String(v.tipe ?? "nominal"), nilai: angkaAman(v.nilai), is_active: v.is_active === true,
        valid_from: teksAman(v.valid_from), valid_until: teksAman(v.valid_until), max_potongan: v.max_potongan === null || v.max_potongan === undefined ? null : angkaAman(v.max_potongan),
        min_belanja: angkaAman(v.min_belanja), boleh_gabung_promo: v.boleh_gabung_promo === true, customer_id: teksAman(v.customer_id), category_id: teksAman(v.category_id) };
      const kampanye: KodeKampanye = { code: kcode, voucher_code: teksAman(k.voucher_code), promo_id: teksAman(k.promo_id), is_active: k.is_active === true, max_uses: k.max_uses === null || k.max_uses === undefined ? null : angkaAman(k.max_uses) };
      return [{ voucher, kampanye }];
    });
  } catch { return []; }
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
