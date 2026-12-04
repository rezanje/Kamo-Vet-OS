// Kode kampanye (C05): nama lain untuk voucher ATAU promo yang sudah ada.
//
// Kasir mengetik kodenya di kolom voucher yang sama. Kode yang terikat voucher
// memakai syarat & rumus voucher itu apa adanya; kode yang terikat promo membuat
// promo itu ikut dipotong di transaksi ini (juga promo yang tidak "potong
// otomatis"). Batas pemakaian dijaga database saat struk/invoice disimpan, jadi
// dua kasir yang bersamaan tidak bisa melewati batas.
import { normalizeKode } from "./voucher";
import { bacaKodeLoyaltiPemilik } from "./grooming-loyalti-server";
import type { PromoHitung } from "./promo-hitung";

export type KodeKampanye = {
  code: string;
  /** Kode voucher tujuan (salah satu dari voucher_code / promo_id terisi). */
  voucher_code: string | null;
  promo_id: string | null;
  is_active: boolean;
  max_uses?: number | null;
};

export type KodeTerbaca = {
  /** Kode yang diketik, sudah dinormalkan. */
  kode: string | null;
  kampanye: KodeKampanye | null;
  /** Voucher yang benar-benar dihitung (kode voucher langsung atau tujuan kampanye). */
  voucherCode: string | null;
  promoId: string | null;
};

export function bacaKode(raw: unknown, daftar: KodeKampanye[]): KodeTerbaca {
  const kode = normalizeKode(raw) || null;
  const kampanye = kode ? daftar.find((k) => k.code === kode) ?? null : null;
  if (!kampanye) return { kode, kampanye: null, voucherCode: kode, promoId: null };
  return { kode, kampanye, voucherCode: kampanye.voucher_code, promoId: kampanye.promo_id };
}

/** Promo milik kode kampanye ikut dipotong di transaksi ini saja. */
export function promoDenganKode(promos: PromoHitung[], promoId: string | null): PromoHitung[] {
  if (!promoId) return promos;
  return promos.map((p) => (p.id === promoId && !p.autoApply ? { ...p, autoApply: true } : p));
}

/**
 * Alasan kode kampanye ditolak sebelum syarat vouchernya diperiksa.
 * `promoTerpakai` = promo tujuan benar-benar memotong minimal satu baris.
 */
export function pesanKampanyeDitolak(k: KodeKampanye, promoTersedia: boolean, promoTerpakai: boolean): string | null {
  if (!k.is_active) return `Kode ${k.code} sedang dinonaktifkan`;
  if (k.promo_id) {
    if (!promoTersedia) return `Promo untuk kode ${k.code} tidak berlaku di cabang ini hari ini`;
    if (!promoTerpakai) return `Kode ${k.code} belum memberi potongan untuk barang di keranjang`;
  }
  return null;
}

/**
 * Keputusan pemilik 29 Okt: voucher yang tertaut ke kode kampanye AKTIF hanya boleh dipakai
 * lewat kode kampanyenya. Database menolak hal yang sama (pesan yang sama), layar dan server
 * aksi hanya memberi tahu lebih awal.
 */
export const PESAN_VOUCHER_LEWAT_KAMPANYE = "Voucher ini hanya bisa dipakai lewat kode kampanye";

/** Layar: kode yang diketik adalah voucher mentah milik kampanye aktif di daftar. */
export function pesanVoucherLewatKampanye(terbaca: KodeTerbaca, daftarAktif: KodeKampanye[]): string | null {
  if (terbaca.kampanye || !terbaca.voucherCode) return null;
  const kode = terbaca.voucherCode;
  return daftarAktif.some((k) => k.is_active && k.voucher_code !== null && normalizeKode(k.voucher_code) === kode)
    ? PESAN_VOUCHER_LEWAT_KAMPANYE : null;
}

/**
 * Server: periksa langsung ke master apakah voucher mentah ini milik kampanye aktif.
 * Gagal baca = tolak dengan pesan jelas (tidak diam-diam meloloskan; database juga menjaga).
 */
export async function cekVoucherLewatKampanye(supabase: AnyClient, voucherCode: string | null, opsi: { customerId?: string | null } = {}): Promise<string | null> {
  if (!voucherCode) return null;
  // Voucher mentah loyalti (LYLV-) tidak terbaca lewat select (RLS, putaran 6): cari lewat RPC pemilik. Tanpa pemilik = tidak diketahui; database menolak voucher mentah tanpa kode kampanye saat simpan.
  if (/^LYLV-/i.test(voucherCode)) {
    const milik = await bacaKodeLoyaltiPemilik(supabase, opsi.customerId, voucherCode);
    return milik.some((b) => b.kampanye.is_active && b.voucher.code.toUpperCase() === voucherCode.toUpperCase()) ? PESAN_VOUCHER_LEWAT_KAMPANYE : null;
  }
  const { data, error } = await supabase.from("campaign_codes")
    .select("code, vouchers!inner(code)").eq("is_active", true).eq("vouchers.code", voucherCode).limit(1);
  if (error || !Array.isArray(data)) return "Kode voucher belum dapat diperiksa. Coba lagi.";
  return data.length > 0 ? PESAN_VOUCHER_LEWAT_KAMPANYE : null;
}

/** Pesan database (batas pemakaian dll.) diteruskan apa adanya bila memang pesan kampanye. */
export function pesanGagalKampanye(message: string | null | undefined): string | null {
  if (!message) return null;
  const m = /KODE_KAMPANYE:\s*(.+)$/.exec(message);
  return m ? m[1].trim() : null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

type Baris = { code: string; voucher_id: string | null; promo_id: string | null; is_active: boolean; max_uses: number | null; vouchers: { code: string } | { code: string }[] | null };
const kolom = "code, voucher_id, promo_id, is_active, max_uses, vouchers(code)";

function keKode(r: Baris): KodeKampanye {
  const v = Array.isArray(r.vouchers) ? r.vouchers[0] : r.vouchers;
  return { code: r.code, voucher_code: v?.code ?? null, promo_id: r.promo_id, is_active: !!r.is_active, max_uses: r.max_uses };
}

/**
 * Satu kode, dibaca server saat bayar. null = bukan kode kampanye.
 * Gagal baca diperlakukan "bukan kode kampanye": kodenya lalu dicari sebagai voucher
 * biasa dan ditolak bila tidak ada — tidak pernah memberi potongan yang salah, dan
 * voucher biasa tetap jalan sebelum langkah database C05 diterapkan.
 */
export async function bacaKodeKampanye(supabase: AnyClient, kode: string | null, opsi: { customerId?: string | null } = {}): Promise<KodeKampanye | null> {
  if (!kode) return null;
  // Kode loyalti (LYL-) tidak terbaca lewat select (RLS, putaran 6): hanya yang MILIK pelanggan transaksi ini, lewat RPC. Tanpa pelanggan = tidak ditemukan.
  if (kode.toUpperCase().startsWith(AWALAN_KODE_LOYALTI)) {
    return (await bacaKodeLoyaltiPemilik(supabase, opsi.customerId, kode)).find((b) => b.kampanye.code.toUpperCase() === kode.toUpperCase())?.kampanye ?? null;
  }
  const { data, error } = await supabase.from("campaign_codes").select(kolom).eq("code", kode).maybeSingle();
  if (error || !data) return null;
  return keKode(data as Baris);
}

/**
 * Semua kode aktif untuk layar kasir (hanya tampilan; server memeriksa ulang).
 * Grooming Loyalti: kode berawalan LYL- (satu kode = satu pelanggan) TIDAK ada di daftar umum; hanya kode milik pemilik yang sedang dipilih
 * (`pemilikLoyalti`) yang ikut. Kode semua pelanggan tidak boleh pernah dikirim ke satu layar kasir.
 */
export const AWALAN_KODE_LOYALTI = "LYL-";
export async function loadKodeKampanyeAktif(supabase: AnyClient, opsi: { pemilikLoyalti?: string | null } = {}): Promise<KodeKampanye[]> {
  const { data, error } = await supabase.from("campaign_codes").select(kolom).eq("is_active", true).not("code", "like", `${AWALAN_KODE_LOYALTI}%`).order("code").limit(1000);
  if (error) return [];
  const umum = ((data ?? []) as Baris[]).map(keKode);
  if (!opsi.pemilikLoyalti) return umum;
  return [...umum, ...(await loadKodeLoyaltiPemilik(supabase, opsi.pemilikLoyalti))];
}

/** Kode kampanye loyalti AKTIF milik satu pelanggan saja. Putaran 6 (m3): lewat RPC loyalti_grooming_kode_pemilik (bukan select langsung; RLS). Gagal baca = daftar kosong. */
export async function loadKodeLoyaltiPemilik(supabase: AnyClient, customerId: string): Promise<KodeKampanye[]> {
  return (await bacaKodeLoyaltiPemilik(supabase, customerId)).map((b) => b.kampanye);
}
