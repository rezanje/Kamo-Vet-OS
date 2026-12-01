import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ID = "fe7455fb-5a5f-4956-9934-b62901c74a5a";
const BR_DC = "92d0ea42-cb6c-4c9d-b049-b6c6cbb19031";
const state = vi.hoisted(() => ({
  invoice: null as Record<string, unknown> | null,
  identitas: null as Record<string, unknown> | null,
  branchEq: [] as string[],
  selected: [] as string[],
}));

vi.mock("@/components/ActivityHistoryLink", () => ({ ActivityHistoryLink: () => null }));
vi.mock("@/components/RelatedDocuments", () => ({ DocumentBackLink: () => null, DocumentLink: ({ children }: { children: unknown }) => <span>{children as string}</span> }));
vi.mock("@/components/TransactionHistoryPanel", () => ({ TransactionHistoryPanel: () => null }));
vi.mock("@/lib/transaction-history-server", () => ({ loadActorNames: async () => ({ names: new Map(), error: false }) }));
vi.mock("./WholesaleCorrectionForm", () => ({ WholesaleCorrectionForm: () => null }));
vi.mock("./FakturLineEdit", () => ({ FakturLineEdit: () => null }));
vi.mock("./ReceiptDeleteForm", () => ({ ReceiptDeleteForm: () => null }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: "https://s.test/logo-dc.png" } }) }) },
    from: (table: string) => {
      const rows = () => table === "sales_invoices" ? [state.invoice]
        : table === "sales_invoice_items" ? [{ id: "a", nama: "Pasir Lala", qty: 2, harga: 25_000, diskon: 0, satuan: "PCS", hpp: 10_000, order_item_id: null }] : [];
      const q: Record<string, unknown> = {
        select: (cols: string) => { state.selected.push(`${table}:${cols}`); return q; },
        eq: (c: string, v: unknown) => { if (table === "branches") state.branchEq.push(`${c}=${String(v)}`); return q; },
        in: () => q, order: () => q,
        range: async () => ({ data: rows(), error: null, count: rows().length }),
        maybeSingle: async () => ({ data: table === "sales_invoices" ? state.invoice : table === "branches" ? state.identitas : table === "profiles" ? { role: "OWNER", is_active: true } : null, error: null }),
        then: (res: (v: unknown) => unknown) => res({ data: rows(), error: null }),
      };
      return q;
    },
  }),
}));

import Page from "./page";

beforeEach(() => {
  state.branchEq = []; state.selected = [];
  state.identitas = { alamat: "Jl. Raya Tajur 88, Bogor", telepon: "0251-8340123", logo_path: `cabang-logo/${BR_DC}/1700000000000-ab12cd34.png` };
  state.invoice = {
    id: ID, no_faktur: "FJ.2026.11.00002", order_id: null, branch_id: BR_DC, tanggal: "2026-11-06", jatuh_tempo: "2026-11-20",
    total: 50_000, dpp: 50_000, ppn: 0, carried_paid: 0, returned_ar: 0, revision: 1, status: "berjalan", voided_on: null, void_reason: null,
    replaces_invoice_id: null, catatan: null, kategori: null, opening_batch_id: null,
    customers: { name: "AA Petshop Group" }, branches: { name: "DC", code: "DC" }, sales_orders: null,
  };
});

const render = async () => renderToStaticMarkup(await Page({ params: Promise.resolve({ id: ID }), searchParams: Promise.resolve({}) }));
const kop = (html: string) => (html.match(/<div data-kop="cabang"[\s\S]*?(?=<div style="display:flex)/)?.[0] ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("detail faktur penjualan: kop cabang penerbit faktur", () => {
  it("menampilkan logo, nama cabang, alamat dan telepon cabang faktur di atas nomor faktur", async () => {
    const html = await render();
    expect(html).toContain('src="https://s.test/logo-dc.png"');
    expect(kop(html)).toContain("DC");
    expect(kop(html)).toContain("Jl. Raya Tajur 88, Bogor · Telp. 0251-8340123");
    expect(html.indexOf('data-kop="cabang"')).toBeLessThan(html.indexOf("FJ.2026.11.00002"));
    expect(html.match(/data-kop="cabang"/g)).toHaveLength(1);
  });
  it("identitas dibaca dari branch_id faktur", async () => {
    await render();
    expect(state.branchEq).toEqual([`id=${BR_DC}`]);
  });
  it("pembacaan faktur meminta kolom branch_id", async () => {
    await render();
    expect(state.selected.some((c) => c.startsWith("sales_invoices:") && /(^|[:,])branch_id(,|$)/.test(c))).toBe(true);
  });
  it("cabang tanpa identitas: nama cabang + logo bawaan, tanpa baris kontak; halaman tetap memuat angka faktur", async () => {
    state.identitas = { alamat: null, telepon: null, logo_path: null };
    const html = await render();
    expect(html).toContain("data-kop-logo-bawaan");
    expect(html).not.toContain("data-kop-kontak");
    expect(html).toContain("Rp 50.000");
    expect(html).toContain("Cetak / PDF");
  });
});
