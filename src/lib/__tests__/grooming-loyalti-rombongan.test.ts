import { beforeEach, expect, it, vi } from "vitest";

// Grooming loyalti V1 in clinic group payment (rombongan): the loyalty voucher discounts ONE cheapest eligible grooming line across ALL pets;
// the whole discount and the code ride on that pet's invoice only (a sibling invoice carrying the code would be a second redemption, refused by the database).
// (copied harness from clinic-group-campaign.test.ts) ("pembayaran rombongan"): one arrival = one use of the campaign
// code. The discount is shared across the pets' invoices like a voucher, but the code itself
// rides on ONE invoice (posted first), so the database counts and caps it once.
const state = vi.hoisted(() => ({ posts: [] as { visit: string; invoice: Record<string, unknown> }[], capReached: false, kampanye: {} as Record<string, unknown> }));
const loyalti = vi.hoisted(() => ({ jawab: null as null | { kode: string; customerId: string | null; potongan: number; baris: number | null }, tanya: [] as unknown[] }));
// bacaKodeLoyaltiPemilik meniru RPC loyalti_grooming_kode_pemilik: kode LYL hanya terbaca bila milik pelanggan rombongan (RLS putaran 6: tidak ada select tabel untuk kode LYL).
vi.mock("@/lib/grooming-loyalti-server", () => ({
  bacaPotonganKodeLoyalti: async (_c: unknown, i: { rows: unknown[] }) => { loyalti.tanya.push(i); return loyalti.jawab; },
  bacaKodeLoyaltiPemilik: async (_c: unknown, customerId: unknown, kode: unknown) => {
    const k = String(kode ?? "").toUpperCase();
    return Object.values(state.kampanye).flatMap((kk) => {
      const r = kk as { code: string; promo_id: string | null; is_active: boolean; max_uses: number; vouchers: { code: string } };
      if (!r.code.startsWith("LYL-") || LYL.customer_id !== customerId || (k !== r.code && k !== r.vouchers.code)) return [];
      return [{ voucher: LYL, kampanye: { code: r.code, voucher_code: r.vouchers.code, promo_id: r.promo_id, is_active: r.is_active, max_uses: r.max_uses } }];
    });
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); } }));
vi.mock("@/lib/shift", () => ({ getOpenShift: async () => ({ id: "shift" }) }));
vi.mock("@/lib/tindakan", () => ({ bolehBayar: () => true, kategoriBerisiko: () => [] }));
vi.mock("@/lib/consent-server", () => ({ bacaAturanConsent: async () => [] }));
vi.mock("@/lib/jurnal-guard", () => ({ cekPeriode: async () => null }));
vi.mock("@/lib/pajak", () => ({ getPajakSettings: async () => ({}), tambahPpn: (dpp: number) => ({ tax: 0, total: dpp }) }));
vi.mock("@/lib/clinic-payment", () => ({ resolveClinicSalesperson: async () => null }));
vi.mock("@/lib/poin-klinik", () => ({ RUPIAH_PER_POIN: 1, bacaPoinPelanggan: async () => ({ saldo: 0, rupiahPerPoin: null }), poinTerpakai: () => 0, catatPoinKlinik: async () => undefined, catatPoinNota: async () => undefined }));
vi.mock("@/lib/customer-tier", () => ({ recomputeCustomerTier: async () => true }));
vi.mock("@/lib/wa-engine", () => ({ kirimStrukWa: vi.fn() }));
vi.mock("@/lib/rombongan-server", () => ({ bacaRombongan: async () => ({ customerId: "customer", customerName: "Owner",
  baris: [{ visitId: "pet-a", hewan: "Alpha", invoiceNo: null }, { visitId: "pet-b", hewan: "Beta", invoiceNo: null }] }) }));
// Pet A: Rp100.000 of item-a; pet B: Rp50.000 of item-b. The code's promo (20%) only covers item-b.
vi.mock("@/lib/tagihan-klinik", async (original) => ({ ...await original<typeof import("@/lib/tagihan-klinik")>(),
  barisTagihanVisit: async (_s: unknown, visitId: string) => [visitId === "pet-a"
    ? { deskripsi: "Rawat A", qty: 1, harga: 100000, jenis: "jasa", item_id: "item-a", satuan: null }
    : { deskripsi: "Rawat B", qty: 1, harga: 50000, jenis: "jasa", item_id: "item-b", satuan: null }],
  hitungPotonganKlinik: async (_s: unknown, opts: { rows: { item_id: string; harga: number }[]; promoKampanyeId?: string | null }) => {
    const kena = opts.promoKampanyeId === "promo-b" && opts.rows.some((r) => r.item_id === "item-b");
    return { promo: kena ? 10000 : 0, voucher: 0, golongan: 0, total: kena ? 10000 : 0, tolakVoucher: null,
      ...(opts.promoKampanyeId ? { promoKampanyeTerpakai: kena, promoKampanyeTersedia: true } : {}) };
  } }));
const LYL = { code: "LYLV-ABCDEF123456", tipe: "nominal", nilai: 200000, is_active: true, valid_from: null, valid_until: null, max_potongan: null, min_belanja: 0, boleh_gabung_promo: true, customer_id: "customer", category_id: null };
const VOUCHER = { code: "HEMAT10", tipe: "persen", nilai: 10, is_active: true, valid_from: null, valid_until: null, max_potongan: null, min_belanja: 0, boleh_gabung_promo: true, customer_id: null, category_id: null };
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: "kasir" } } }) },
  from(table: string) {
    let key: unknown = null;
    let linked: unknown = null;
    const row = () => table === "campaign_codes" ? state.kampanye[key as string] ?? null
      : table === "vouchers" ? (key === "HEMAT10" ? VOUCHER : key === "LYLV-ABCDEF123456" ? LYL : null)
      : table === "customers" ? { category_id: null }
      : table === "visits" ? { branch_id: "branch", customer_id: "customer", doctor_id: null, service_provider_id: null, poli: "Poli Umum" }
      : table === "invoices" ? { invoice_no: `INV-${key}` } : null;
    const q = {
      select: () => q, eq: (k: string, v: unknown) => { if (k === "code" || k === "id") key = v; if (k === "vouchers.code") linked = v; return q; },
      is: () => q, order: () => q, limit: () => q, in: () => q,
      maybeSingle: async () => ({ data: row(), error: null }),
      // Raw-voucher check (cekVoucherLewatKampanye): active campaign rows bound to this voucher.
      then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: table === "campaign_codes" && linked !== null
        ? Object.values(state.kampanye).filter((k) => { const r = k as { is_active: boolean; vouchers: { code: string } | null }; return r.is_active && r.vouchers?.code === linked; })
        : [], error: null }).then(resolve),
    };
    return q;
  },
  rpc: async (name: string, params: { p_visit_id: string; p_invoice: Record<string, unknown> }) => {
    // Pengaman keranjang basi (Klinik-D): versi dibaca server sebelum baris tagihan.
    if (name === "clinic_outpatient_cart_version") return { data: `v1:${"0".repeat(32)}`, error: null };
    if (name !== "clinic_post_invoice" && name !== "clinic_post_invoice_with_record") throw Error(`Unexpected RPC ${name}`);
    if (state.capReached && params.p_invoice.campaign_code) {
      return { data: null, error: { code: "P0001", message: `KODE_KAMPANYE: Kode ${params.p_invoice.campaign_code} sudah mencapai batas pemakaian (1 kali)` } };
    }
    state.posts.push({ visit: params.p_visit_id, invoice: params.p_invoice });
    return { data: `id-${params.p_visit_id}`, error: null };
  },
}) }));
import { bayarRombongan } from "@/app/(app)/klinik/pembayaran/[visitId]/actions";

beforeEach(() => {
  state.posts = []; state.capReached = false; loyalti.jawab = null; loyalti.tanya = [];
  state.kampanye = {
    "LYL-AAAA-BBBB": { code: "LYL-AAAA-BBBB", voucher_id: "v-lyl", promo_id: null, is_active: true, max_uses: 1, vouchers: { code: "LYLV-ABCDEF123456" } },
    PROMO10: { code: "PROMO10", voucher_id: "v1", promo_id: null, is_active: true, max_uses: 1, vouchers: { code: "HEMAT10" } },
  };
});
const pay = (code: string) => {
  const f = new FormData(); f.set("visitId", "visit"); f.set("requestKey", "group"); f.set("metode_bayar", "Tunai"); f.set("voucherCode", code);
  return bayarRombongan(f).then(() => "unexpected success", (e: Error) => decodeURIComponent(e.message));
};

it("kode loyalti: potongan hanya baris grooming termurah di antara semua hewan; seluruhnya jatuh pada nota hewan itu (pembawa kode), nota lain tanpa kode dan tanpa potongan", async () => {
  loyalti.jawab = { kode: "LYL-AAAA-BBBB", customerId: "customer", potongan: 50000, baris: 1 };   // baris 1 pada gabungan = Rawat B (pet-b, Rp50.000)
  expect(await pay("LYL-AAAA-BBBB")).toContain("success=rombongan&lunas=2");
  expect(state.posts.map((p) => [p.visit, p.invoice.voucher_code ?? null, p.invoice.campaign_code ?? null, p.invoice.discount, p.invoice.campaign_carrier_id ?? null])).toEqual([
    ["pet-b", "LYLV-ABCDEF123456", "LYL-AAAA-BBBB", 50000, null],
    ["pet-a", null, null, 0, null],
  ]);
  expect(loyalti.tanya.length).toBe(1);
  expect((loyalti.tanya[0] as { rows: unknown[] }).rows.length).toBe(2);
});

it("kode loyalti: potongan tidak pernah dibagi proporsional (bukan 10% / 150.000 yang dihitung mesin voucher biasa)", async () => {
  loyalti.jawab = { kode: "LYL-AAAA-BBBB", customerId: "customer", potongan: 100000, baris: 0 };   // baris 0 = pet-a (Rp100.000)
  expect(await pay("LYL-AAAA-BBBB")).toContain("success=rombongan&lunas=2");
  expect(state.posts.map((p) => [p.visit, p.invoice.discount])).toEqual([["pet-a", 100000], ["pet-b", 0]]);
});

it("database tidak menemukan baris layak (potongan 0): tidak ada potongan sama sekali", async () => {
  loyalti.jawab = { kode: "LYL-AAAA-BBBB", customerId: "customer", potongan: 0, baris: null };
  const hasil = await pay("LYL-AAAA-BBBB");
  expect(state.posts.every((p) => p.invoice.discount === 0)).toBe(true);
  expect(hasil).toBeTruthy();
});

it("kode biasa (PROMO10): bukan loyalti, potongan tetap dibagi proporsional seperti semula dan database loyalti tidak ditanya lewat jawaban", async () => {
  loyalti.jawab = null;
  expect(await pay("PROMO10")).toContain("success=rombongan&lunas=2");
  expect(state.posts.map((p) => [p.visit, p.invoice.discount])).toEqual([["pet-a", 10000], ["pet-b", 5000]]);
});
