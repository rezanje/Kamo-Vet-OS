import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SALE = "55555555-5555-4555-8555-555555555555";
const BR_DC = "92d0ea42-cb6c-4c9d-b049-b6c6cbb19031";
const state = vi.hoisted(() => ({
  sale: null as Record<string, unknown> | null,
  identitas: null as Record<string, unknown> | null,
  branchEq: [] as string[],
  selected: [] as string[],
}));

vi.mock("@/components/PrintButton", () => ({ PrintButton: () => <button>Cetak</button>, AutoPrint: () => null }));
vi.mock("@/components/ClearKasirDraft", () => ({ ClearKasirDraft: () => null }));
vi.mock("@/components/ClearPosDraft", () => ({ ClearPosDraft: () => null }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    storage: { from: () => ({ createSignedUrl: async () => ({ data: null }) }) },
    from: (table: string) => {
      const q: Record<string, unknown> = {
        select: (cols: string) => { state.selected.push(`${table}:${cols}`); return q; },
        eq: (c: string, v: unknown) => { if (table === "branches") state.branchEq.push(`${c}=${String(v)}`); return q; },
        is: () => q, order: () => q,
        maybeSingle: async () => ({ data: table === "sales" ? state.sale : table === "branches" ? state.identitas : null, error: null }),
        then: (res: (v: unknown) => unknown) => res({ data: [{ nama: "Pasir Lala", qty: 2, satuan: "pcs", harga: 25_000, item_discount_type: null, item_discount_value: 0, promo_discount: 0, promos: null }], error: null }),
      };
      return q;
    },
  }),
}));

import Page from "./page";

beforeEach(() => {
  state.branchEq = []; state.selected = [];
  state.identitas = { alamat: "Jl. Raya Tajur 88, Bogor", telepon: "0251-8340123", logo_path: null };
  state.sale = {
    id: SALE, no_struk: "ST-0001", cashier_name: "Kasir Demo", cashier_id: null, branch_id: BR_DC, shift_id: null,
    subtotal: 50_000, discount: 0, diskon_kategori: 0, total: 50_000, merchant_fee_total: 0, metode_bayar: "cash", bayar: 50_000, kembali: 0,
    payment_plan: null, payments_finalized_at: null, voided_at: null, sale_payments: [], poin_earned: 0, poin_digunakan: 0,
    voucher_code: null, created_at: "2026-11-06T03:00:00Z", customers: null, branches: { name: "Kamo Petshop Cimanggu", code: "CMGG" },
  };
});

const render = async () => renderToStaticMarkup(await Page({ params: Promise.resolve({ saleId: SALE }), searchParams: Promise.resolve({}) }));
const kop = (html: string) => (html.match(/<div data-kop-struk[\s\S]*?<hr|<div data-kop-struk[\s\S]*?border-top/)?.[0] ?? html.slice(html.indexOf("data-kop-struk"), html.indexOf("data-kop-struk") + 700)).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("struk POS back office: kop cabang penerbit struk", () => {
  it("memuat nama cabang struk + alamat dan telepon cabang itu", async () => {
    const html = await render();
    expect(html).toContain("data-kop-struk");
    expect(kop(html)).toContain("Kamo Petshop Cimanggu");
    expect(kop(html)).toContain("Jl. Raya Tajur 88, Bogor · Telp. 0251-8340123");
    expect(html.match(/data-kop-struk(?!-)/g)).toHaveLength(1);
  });
  it("identitas dibaca dari branch_id milik PENJUALAN itu", async () => {
    await render();
    expect(state.branchEq).toEqual([`id=${BR_DC}`]);
    expect(state.selected.some((s) => s.startsWith("sales:") && /branch_id/.test(s))).toBe(true);
  });
  it("cabang belum punya alamat/telepon: hanya nama cabang, tanpa baris kosong", async () => {
    state.identitas = { alamat: null, telepon: null, logo_path: null };
    const html = await render();
    expect(html).not.toContain("data-kop-struk-kontak");
    expect(html).toContain("Kamo Petshop Cimanggu");
  });
  it("penjualan tanpa branch_id: tidak membaca identitas; angka struk tidak berubah", async () => {
    state.sale = { ...state.sale!, branch_id: null };
    const html = await render();
    expect(state.branchEq).toEqual([]);
    expect(html).not.toContain("data-kop-struk-kontak");
    expect(html).toContain("Rp 50.000");
    expect(html).toContain("ST-0001");
  });
});
