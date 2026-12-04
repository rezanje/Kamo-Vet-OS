// Laporan Promo, Voucher & Diskon (/laporan/promo): penjumlahan dilakukan database
// (fungsi public.laporan_promo_diskon dan public.laporan_promo_kampanye, migrasi 20261224300000).
// Sebelumnya halaman mengunduh SELURUH struk (+item) dan invoice di periode lalu menjumlah di server aplikasi
// (bulan penuh = 28+ halaman berurutan, puluhan detik, sering gagal waktu). Definisi angka sama dengan halaman lama:
// `olahPromoDiskonLama` di bawah ADALAH rumus lama (dipakai sebagai cadangan bila fungsi belum terpasang dan sebagai
// pembanding di uji emas, src/lib/__tests__/laporan-promo-emas.test.ts).
import { isCompletedSale, type SaleCompletion } from "./sale-payment-reporting";
import { diskonSale, kumpulKampanye, type KampanyeAkum, type KampanyeInput, type KampanyeInvoice, type KampanyeKode, type KampanyeSale } from "./laporan-kampanye";
import { completeReportQuery, completeReportQueryParalel } from "./report-query";
import { tanggalWIB } from "./tanggal";
import { fungsiBelumAda } from "./laporan-struk-kasir";

export const FUNGSI_PROMO_DISKON = "laporan_promo_diskon";
export const FUNGSI_PROMO_KAMPANYE = "laporan_promo_kampanye";

type Rel<T> = T | T[] | null;
const one = <T,>(r: Rel<T>): T | null => (Array.isArray(r) ? (r[0] ?? null) : r);

export type DiskonCabang = {
  cabang: string; branchId: string | null;
  kotor: number; item: number; golongan: number; poin: number; lain: number; total: number;
  omzet: number; trx: number;
};
export type PromoPakai = { id: string; baris: number; potongan: number; nilaiBaris: number };
export type VoucherPakai = { kode: string; trx: number; nilai: number; cabang: string[] };
export type PromoDiskon = {
  salesN: number; invoicesN: number;
  /** Tanggal WIB (YYYY-MM-DD) struk paling lama di periode; null bila tidak ada struk. */
  strukTerlama: string | null;
  /** Jumlah promo_discount seluruh baris struk (termasuk baris tanpa promo_id). */
  promoTercatat: number;
  /** Urut potongan terbesar; seri sama = urutan pertama muncul. */
  cabang: DiskonCabang[];
  /** Urut pertama muncul. */
  voucher: VoucherPakai[];
  /** Urut pertama muncul (halaman mengurutkan ulang dengan sort stabil). */
  promo: PromoPakai[];
};

export type PromoSaleItem = {
  qty: number; harga: number; item_discount_type: string | null; item_discount_value: number | null;
  promo_id: string | null; promo_discount: number | null;
};
export type PromoSale = SaleCompletion & {
  id: string; total: number; subtotal: number; discount: number; diskon_kategori: number | null;
  poin_digunakan: number | null; voucher_code: string | null; created_at: string;
  branch_id: string | null; branches: Rel<{ name: string }>; sale_items: PromoSaleItem[] | null;
};
export type PromoInvoice = {
  total: number; subtotal: number; discount: number; voucher_code: string | null; created_at: string;
  visits: Rel<{ branch_id: string | null; branches: Rel<{ name: string }> }>;
};

/** RUMUS LAMA halaman (dipindah apa adanya): struk selesai + invoice klinik tak batal -> diskon per cabang, promo otomatis, pemakaian voucher. */
export function olahPromoDiskonLama(salesMentah: readonly PromoSale[], invoices: readonly PromoInvoice[]): PromoDiskon {
  const sales = salesMentah.filter(isCompletedSale);
  const perCabang = new Map<string, DiskonCabang>();
  const kosong = (cabang: string, branchId: string | null): DiskonCabang => ({
    cabang, branchId, kotor: 0, item: 0, golongan: 0, poin: 0, lain: 0, total: 0, omzet: 0, trx: 0,
  });
  let promoTercatat = 0;
  const promoPakai = new Map<string, { baris: number; potongan: number; nilaiBaris: number }>();
  const pakaiVoucher = new Map<string, { trx: number; nilai: number; cabang: Set<string> }>();
  const catatVoucher = (kode: string | null, nilai: number, cabang: string) => {
    if (!kode) return;
    const cur = pakaiVoucher.get(kode) ?? { trx: 0, nilai: 0, cabang: new Set<string>() };
    cur.trx++;
    cur.nilai += nilai;
    cur.cabang.add(cabang);
    pakaiVoucher.set(kode, cur);
  };

  for (const s of sales) {
    const cabang = one(s.branches)?.name ?? "—";
    const row = perCabang.get(cabang) ?? kosong(cabang, s.branch_id);
    const items = s.sale_items ?? [];
    const { item: diskonItem, golongan, poin, lain } = diskonSale(s);

    row.kotor += Number(s.subtotal) || 0;
    row.item += diskonItem;
    row.golongan += golongan;
    row.poin += poin;
    row.lain += lain;
    row.total += diskonItem + golongan + poin + lain;
    row.omzet += Number(s.total) || 0;
    row.trx++;
    perCabang.set(cabang, row);

    for (const l of items) {
      const nilai = Number(l.promo_discount) || 0;
      promoTercatat += nilai;
      if (!l.promo_id) continue;
      const cur = promoPakai.get(l.promo_id) ?? { baris: 0, potongan: 0, nilaiBaris: 0 };
      cur.baris++;
      cur.potongan += nilai;
      cur.nilaiBaris += (Number(l.qty) || 0) * (Number(l.harga) || 0);
      promoPakai.set(l.promo_id, cur);
    }
    catatVoucher(s.voucher_code, Number(s.total) || 0, cabang);
  }

  for (const inv of invoices) {
    const v = one(inv.visits);
    const cabang = one(v?.branches ?? null)?.name ?? "—";
    const row = perCabang.get(cabang) ?? kosong(cabang, v?.branch_id ?? null);
    const d = Number(inv.discount) || 0;
    row.kotor += Number(inv.subtotal) || 0;
    row.lain += d;
    row.total += d;
    row.omzet += Number(inv.total) || 0;
    row.trx++;
    perCabang.set(cabang, row);
    catatVoucher(inv.voucher_code, Number(inv.total) || 0, cabang);
  }

  const strukTerlama = sales.length ? sales.map((s) => tanggalWIB(s.created_at)).sort()[0] : null;
  return {
    salesN: sales.length, invoicesN: invoices.length, strukTerlama, promoTercatat,
    cabang: [...perCabang.values()].sort((a, b) => b.total - a.total),
    voucher: [...pakaiVoucher].map(([kode, v]) => ({ kode, trx: v.trx, nilai: v.nilai, cabang: [...v.cabang] })),
    promo: [...promoPakai].map(([id, v]) => ({ id, ...v })),
  };
}

type Mentah = Record<string, unknown>;
const GALAT = "Hasil laporan promo dari database tidak lengkap";
const obj = (v: unknown, nama: string): Mentah => {
  if (v && typeof v === "object" && !Array.isArray(v)) return v as Mentah;
  throw new Error(`${GALAT} (${nama}).`);
};
const arr = (v: unknown, nama: string): unknown[] => {
  if (Array.isArray(v)) return v;
  throw new Error(`${GALAT} (${nama}).`);
};
const angka = (v: unknown, nama: string): number => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  if (!Number.isFinite(n)) throw new Error(`${GALAT} (${nama}).`);
  return n;
};
const teks = (v: unknown, nama: string): string => {
  if (typeof v === "string") return v;
  throw new Error(`${GALAT} (${nama}).`);
};
const teksAtauNull = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** Validasi ketat hasil fungsi: bagian yang hilang = galat (bukan angka nol diam-diam). */
export function bacaPromoDiskon(data: unknown): PromoDiskon {
  const d = obj(data, "hasil");
  return {
    salesN: angka(d.sales_n, "sales_n"), invoicesN: angka(d.invoices_n, "invoices_n"),
    strukTerlama: teksAtauNull(d.struk_terlama), promoTercatat: angka(d.promo_tercatat, "promo_tercatat"),
    cabang: arr(d.cabang, "cabang").map((x) => {
      const c = obj(x, "cabang");
      return {
        cabang: teks(c.cabang, "cabang.cabang"), branchId: teksAtauNull(c.branch_id),
        kotor: angka(c.kotor, "kotor"), item: angka(c.item, "item"), golongan: angka(c.golongan, "golongan"),
        poin: angka(c.poin, "poin"), lain: angka(c.lain, "lain"), total: angka(c.total, "total"),
        omzet: angka(c.omzet, "omzet"), trx: angka(c.trx, "trx"),
      };
    }),
    voucher: arr(d.voucher, "voucher").map((x) => {
      const v = obj(x, "voucher");
      return { kode: teks(v.kode, "voucher.kode"), trx: angka(v.trx, "voucher.trx"), nilai: angka(v.nilai, "voucher.nilai"), cabang: arr(v.cabang, "voucher.cabang").map((n) => teks(n, "voucher.cabang")) };
    }),
    promo: arr(d.promo, "promo").map((x) => {
      const p = obj(x, "promo");
      return { id: teks(p.id, "promo.id"), baris: angka(p.baris, "promo.baris"), potongan: angka(p.potongan, "promo.potongan"), nilaiBaris: angka(p.nilai_baris, "promo.nilai_baris") };
    }),
  };
}

export function bacaKampanyeAkum(data: unknown): KampanyeAkum[] {
  return arr(data, "kampanye").map((x) => {
    const k = obj(x, "kampanye");
    return {
      code: teks(k.code, "kampanye.code"),
      semua: angka(k.semua, "semua"), pos: angka(k.pos, "pos"), klinik: angka(k.klinik, "klinik"), tidak: angka(k.tidak, "tidak"),
      omzetPos: angka(k.omzet_pos, "omzet_pos"), omzetKlinik: angka(k.omzet_klinik, "omzet_klinik"),
      promoPos: angka(k.promo_pos, "promo_pos"), diskon: angka(k.diskon, "diskon"),
      cabang: arr(k.cabang, "kampanye.cabang").map((c) => { const o = obj(c, "kampanye.cabang"); return { nama: teks(o.nama, "cabang.nama"), n: angka(o.n, "cabang.n") }; }),
    };
  });
}

type Hasil<T> = { data: T | null; error: { code?: string; message?: string } | null };
// Klien Supabase minimal: from() untuk jalur lama, rpc() untuk fungsi database.
type Klien = {
  from: (t: string) => { select: (...a: unknown[]) => unknown };
  rpc: (nama: string, args: Record<string, unknown>) => PromiseLike<Hasil<unknown>>;
};
type Pembaca = <T>(q: never) => Promise<{ data: T[]; error: null }>;
type Penyaring = { gte: (c: string, v: string) => Penyaring; lte: (c: string, v: string) => Penyaring; is: (c: string, v: null) => Penyaring };

/** Satu panggilan fungsi: galat lain dari "fungsi belum terpasang" dilempar dengan kodenya (57014 = batas waktu, 42501 = izin). */
async function panggil(supabase: Klien, nama: string, mulai: string, akhir: string): Promise<{ data: unknown } | { belumAda: true }> {
  const { data, error } = await supabase.rpc(nama, { p_mulai: mulai, p_akhir: akhir });
  if (error) {
    if (fungsiBelumAda(error, nama)) return { belumAda: true };
    throw Object.assign(new Error(`Data laporan gagal dibaca: ${error.message}`), { code: error.code });
  }
  return { data };
}

/** Diskon per cabang + promo otomatis + pemakaian voucher untuk periode. Cadangan: pembacaan lama bila fungsi belum terpasang. */
export async function muatPromoDiskon(
  supabase: Klien, mulai: string, akhir: string,
  bacaParalel: Pembaca = completeReportQueryParalel as unknown as Pembaca,
): Promise<PromoDiskon> {
  const r = await panggil(supabase, FUNGSI_PROMO_DISKON, mulai, akhir);
  if (!("belumAda" in r)) return bacaPromoDiskon(r.data);
  const sales = bacaParalel<PromoSale>((() => (supabase.from("sales")
    .select("id, total, subtotal, discount, diskon_kategori, poin_digunakan, voucher_code, created_at, branch_id, payment_plan, payments_finalized_at, voided_at, branches(name), sale_items(qty, harga, item_discount_type, item_discount_value, promo_id, promo_discount)", { count: "exact" }) as unknown as Penyaring)
    .gte("created_at", mulai).lte("created_at", akhir)) as never);
  const invoices = bacaParalel<PromoInvoice>((() => (supabase.from("invoices")
    .select("id, total, subtotal, discount, voucher_code, created_at, visits(branch_id, branches(name))", { count: "exact" }) as unknown as Penyaring)
    .is("voided_at", null).gte("created_at", mulai).lte("created_at", akhir)) as never);
  const [s, i] = await Promise.all([sales, invoices]);
  return olahPromoDiskonLama(s.data, i.data);
}

// Tabel/kolom kampanye belum ada di database (migrasi belum diterapkan): bagian ini saja yang dinyatakan tidak tersedia;
// galat lain tetap dilempar supaya laporan tidak diam-diam kosong.
const GALAT_SKEMA = new Set(["42P01", "42703", "PGRST204", "PGRST205"]);

export type KampanyeCepat = { tersedia: boolean; kode: KampanyeKode[]; akum: KampanyeAkum[] };

/** Kode kampanye (kecil, dibaca langsung) + penjumlah per kode dari fungsi database. Cadangan: pembacaan lama (struk/invoice pembawa kode seumur hidup). */
export async function muatKampanyeCepat(
  supabase: Klien, mulai: string, akhir: string,
  baca: Pembaca = completeReportQuery as unknown as Pembaca,
  bacaLama?: (supabase: Klien) => Promise<{ tersedia: boolean; kode: KampanyeKode[]; sales: KampanyeSale[]; invoices: KampanyeInvoice[] }>,
): Promise<KampanyeCepat> {
  try {
    const [kode, r] = await Promise.all([
      baca<KampanyeKode>(supabase.from("campaign_codes").select("id, code, voucher_id, promo_id, max_uses, is_active, note", { count: "exact" }) as never),
      panggil(supabase, FUNGSI_PROMO_KAMPANYE, mulai, akhir),
    ]);
    if (!("belumAda" in r)) return { tersedia: true, kode: kode.data, akum: bacaKampanyeAkum(r.data) };
    if (!bacaLama) throw new Error("Fungsi laporan_promo_kampanye belum terpasang");
    const lama = await bacaLama(supabase);
    if (!lama.tersedia) return { tersedia: false, kode: [], akum: [] };
    return { tersedia: true, kode: lama.kode, akum: kumpulKampanye({ kode: lama.kode, sales: lama.sales, invoices: lama.invoices, mulai, akhir } as Pick<KampanyeInput, "kode" | "sales" | "invoices" | "mulai" | "akhir">) };
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code && GALAT_SKEMA.has(code)) return { tersedia: false, kode: [], akum: [] };
    throw e;
  }
}
