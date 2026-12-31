import { beforeEach, describe, expect, it, vi } from "vitest";

// Kasus nyata 30 Des 2026: voucher grooming loyalti (LYLV-*) menebus grooming Rp90.000, tetapi lantai HPP membagi potongannya ke semua baris sehingga obat di atas HPP ditolak.
// Aksi server kasir petshop dijalankan sampai struk; potongan voucher hanya boleh mengurangi baris grooming yang ditebus.
const st = vi.hoisted(() => ({ headers: [] as Record<string, unknown>[], posted: 0, biayaAnthel: 11543, poin: 0 }));
const BARANG: Record<string, { nama: string; item_type: string; sell_price: number }> = vi.hoisted(() => ({
  groom: { nama: "Grooming VET Lengkap", item_type: "Jasa", sell_price: 90000 }, jasa: { nama: "Konsultasi", item_type: "Jasa", sell_price: 70000 },
  coatex: { nama: "Coatex Efa Caps", item_type: "Persediaan", sell_price: 8000 }, anthel: { nama: "Anthel Cat", item_type: "Persediaan", sell_price: 18000 },
}));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw Error(`REDIRECT:${url}`); } }));
vi.mock("@/lib/jurnal-guard", () => ({ cekPeriode: async () => null }));
vi.mock("@/lib/penjual", () => ({ penjualValid: async () => true }));
vi.mock("@/lib/no-dokumen", () => ({ nomorBerikutnya: async () => ({ nomor: "POS-LYL" }) }));
vi.mock("@/lib/quest-hook", () => ({ processQuestProgress: async () => {} }));
vi.mock("@/lib/customer-tier", () => ({ recomputeCustomerTier: async () => {} }));
vi.mock("@/lib/harga-cabang", () => ({ loadHargaCabang: async () => new Map(), hargaCabang: (_m: unknown, _i: string, _u: string, price: number) => price, applyHargaCabang: (options: unknown) => options }));
vi.mock("@/lib/promo-hitung", async original => ({ ...await original<typeof import("@/lib/promo-hitung")>(), loadPromoAktif: async () => [] }));
vi.mock("@/lib/satuan", async original => ({ ...await original<typeof import("@/lib/satuan")>(),
  loadUnitOptions: async (_c: unknown, ids: string[]) => new Map(ids.map(id => [id, [{ unit: "pcs", factor: 1, sell_price: BARANG[id].sell_price, buy_price: 0 }]])) }));
vi.mock("@/lib/sale-fifo-quote", () => ({ quoteSaleLineCosts: async (_s: unknown, _w: string, rows: { item_id: string; qty: number }[]) =>
  rows.map(r => (r.item_id === "coatex" ? 5348 * r.qty : r.item_id === "anthel" ? st.biayaAnthel * r.qty : null)) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: "actor" } } }) },
  rpc: async (name: string, v: Record<string, unknown>) => {
    if (name === "loyalti_grooming_kode_pemilik") return { error: null, data: [{
      voucher: { id: "v1", code: "LYLV-AAAAAAAAAAAA", tipe: "nominal", nilai: 300000, is_active: true, valid_from: null, valid_until: null, max_potongan: null, min_belanja: 0, boleh_gabung_promo: true, customer_id: "customer", category_id: null },
      kampanye: { code: "LYL-AAAA-AAAA", voucher_code: "LYLV-AAAAAAAAAAAA", promo_id: null, is_active: true, max_uses: 1 } }] };
    if (name === "loyalti_grooming_potongan") {
      const i = (v.p_lines as { item_id: string }[]).findIndex(l => l.item_id === "groom");
      return { error: null, data: { loyalti: true, kode: "LYL-AAAA-AAAA", customer_id: "customer", potongan: i < 0 ? 0 : 90000, baris: i < 0 ? null : String(i + 1) } };
    }
    if (name === "cashier_post_stock_atomic") st.posted++;
    return { data: { sale_id: v.p_sale_id, finalized: true, checked: true }, error: null };
  },
  from(table: string) {
    let lookup = false;
    const data = table === "items" ? Object.entries(BARANG).map(([id, b]) => ({ id, name: b.nama, unit: "pcs", min_sell_qty: 1, is_active: true, buy_price: 0, ...b })) : [];
    const single = () => ({ error: null, data: table === "sales" && lookup ? null : table === "cashier_shifts" ? { id: "shift", branch_id: "branch" }
      : table === "customers" ? { points: st.poin, total_spending: 0, category_id: null, customer_categories: null } : table === "warehouses" ? { id: "wh" } : table === "campaign_codes" || table === "vouchers" ? null : { id: table === "sales" ? "sale" : "line" } });
    const q: Record<string, unknown> = {};
    for (const m of ["eq", "in", "is", "not", "like", "ilike", "lte", "gte", "gt", "or", "neq", "order", "limit", "range", "update", "delete"]) q[m] = () => q;
    q.select = (f: string) => { lookup = String(f).includes("checkout_fingerprint"); return q; };
    q.insert = (v: Record<string, unknown>) => { if (table === "sales") st.headers.push(v); return q; };
    q.single = async () => single(); q.maybeSingle = async () => single();
    q.then = (res: (v: unknown) => unknown) => Promise.resolve({ data, count: data.length, error: null }).then(res);
    return q;
  },
}) }));
import { checkoutKasir } from "@/app/kasir/checkout";

const baris = (item_id: string, qty = 1) => ({ item_id, nama: BARANG[item_id].nama, qty, harga: BARANG[item_id].sell_price, satuan: "pcs", target_species: "Universal" });
async function bayar(cart: unknown[], kode: string, extra: Record<string, string> = {}) {
  const f = new FormData();
  Object.entries({ customerId: "customer", salespersonId: "seller", metode: "Debit", operationalShiftId: "shift", checkout_key: "checkout-lyl", voucherCode: kode, cart: JSON.stringify(cart), ...extra }).forEach(([k, v]) => f.set(k, v));
  return decodeURIComponent(await checkoutKasir(f).then(() => "tanpa redirect", (e: Error) => e.message));
}
beforeEach(() => { st.headers = []; st.posted = 0; st.biayaAnthel = 11543; st.poin = 0; });

describe("kasir petshop: voucher grooming loyalti + obat", () => {
  // grooming di posisi pertama: aksi server memindahkannya ke akhir, jadi indeks baris yang ditebus harus mengikuti
  const keranjang = [baris("groom"), baris("coatex", 7), baris("anthel"), baris("jasa")];
  it("obat di atas HPP lolos sampai struk; diskon struk tetap 90.000", async () => {
    expect(await bayar(keranjang, "LYL-AAAA-AAAA")).toContain("/struk/sale");
    expect(st.headers[0]).toMatchObject({ subtotal: 234000, discount: 90000, total: 144000, voucher_code: "LYLV-AAAAAAAAAAAA" });
    expect(st.posted).toBe(1);
  });
  it("obat yang benar-benar di bawah HPP tetap ditolak sebelum struk dibuat", async () => {
    st.biayaAnthel = 18001;
    expect(await bayar(keranjang, "LYL-AAAA-AAAA")).toContain("Harga neto Anthel Cat di bawah batas aman HPP FIFO");
    expect(st.headers).toEqual([]); expect(st.posted).toBe(0);
  });
  it("poin tetap dibagi ke semua sisa baris (40% dari sisa = Anthel 10.800): ditolak", async () => {
    st.poin = 57600;
    expect(await bayar(keranjang, "LYL-AAAA-AAAA", { poinDigunakan: "57600" })).toContain("di bawah batas aman HPP FIFO");
    expect(st.headers).toEqual([]);
  });
});
