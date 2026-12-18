import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const ID = "10000000-0000-4000-8000-000000000001";
const state = vi.hoisted(() => ({ channel: null as string | null }));

vi.mock("@/components/BackLink", () => ({
  BackLink: ({ href, children }: { href: string; children: unknown }) => <a data-kembali href={href}>{children as string}</a>,
}));
vi.mock("@/components/dokumen/DokumenPanel", () => ({ DokumenPanel: () => null }));
vi.mock("@/components/TransactionHistoryPanel", () => ({ TransactionHistoryPanel: () => null }));
vi.mock("@/lib/transaction-history-server", () => ({ loadActorNames: async () => ({ names: new Map(), error: false }) }));
vi.mock("./SaleCancelForm", () => ({ SaleCancelForm: () => null }));
vi.mock("./SalePaymentCorrectionForm", () => ({ SalePaymentCorrectionForm: () => null }));
vi.mock("./SaleReceiptForms", () => ({ OnlineDisbursementCancelForm: () => null, SalePaymentEditForm: () => null, SaleReceiptCancelForm: () => null, SaleReceiveAgainForm: () => null }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    rpc: async () => ({ data: null, error: null }),
    from: (table: string) => {
      const sale = {
        id: ID, revision: 1, channel: state.channel, void_reason: null, branch_id: "b1", shift_id: null, marketplace_status: null, no_struk: "POS-20261217-0001",
        created_at: "2026-12-17T03:00:00Z", subtotal: 10_000, discount: 0, total: 10_000, merchant_fee_total: 0, metode_bayar: "Tunai", bayar: 10_000, kembali: 0,
        payment_plan: null, payments_finalized_at: null, voided_at: null, sale_payments: [], branches: { name: "DC" }, customers: null, kasir: null, sale_items: [],
      };
      const q: Record<string, unknown> = {
        select: () => q, eq: () => q, in: () => q, order: () => q, is: () => q, limit: () => q,
        maybeSingle: async () => ({ data: table === "sales" ? sale : table === "profiles" ? { role: "OWNER", is_active: true } : null, error: null }),
        then: (res: (v: unknown) => unknown) => res({ data: [], error: null, count: 0 }),
      };
      return q;
    },
  }),
}));

import { DetailPenjualan } from "./DetailPenjualan";

async function hrefKembali(sp: Record<string, unknown>, online = false) {
  const html = renderToStaticMarkup(await DetailPenjualan({ id: ID, sp: sp as never, online }));
  return html.match(/<a data-kembali="true" href="([^"]*)"/)?.[1]?.replace(/&amp;/g, "&");
}

describe("Kembali di detail penjualan mengikuti halaman asal", () => {
  it("tanpa asal: /penjualan (online: /penjualan/online)", async () => {
    expect(await hrefKembali({})).toBe("/penjualan");
  });
  it("dari Kartu Stok: kembali ke Kartu Stok lengkap dengan filternya", async () => {
    const from = "/pos/kartu-stok?item=abc&gudang=def&dari=2026-12-01";
    expect(await hrefKembali({ from })).toBe(from);
  });
  it("dari Faktur Penjualan", async () => {
    const from = "/penjualan/faktur?tampil=1&status=belum";
    expect(await hrefKembali({ from })).toBe(from);
  });
  it.each(["//evil.example/x", "https://evil.example", "javascript:alert(1)", "/\\evil.example", ["/a", "/b"]])("asal berbahaya %j diabaikan", async (from) => {
    expect(await hrefKembali({ from })).toBe("/penjualan");
  });
  it("detail order online juga mengikuti asal; tanpa asal ke /penjualan/online", async () => {
    state.channel = "shopee";
    try {
      expect(await hrefKembali({}, true)).toBe("/penjualan/online");
      expect(await hrefKembali({ from: "/penjualan/online?status=piutang" }, true)).toBe("/penjualan/online?status=piutang");
      expect(await hrefKembali({ from: "//evil.example" }, true)).toBe("/penjualan/online");
    } finally { state.channel = null; }
  });
});
