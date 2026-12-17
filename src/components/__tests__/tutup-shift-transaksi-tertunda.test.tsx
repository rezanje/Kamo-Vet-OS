// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

// Layar TUTUP SHIFT kasir: struk setengah jadi (payment_plan terisi, belum final) harus kelihatan dan bisa dibatalkan kasir sendiri,
// bukan hanya pesan buntu "Pembayaran masih diproses. Selesaikan transaksi sebelum menutup shift."
type Row = Record<string, unknown>;
const fx = vi.hoisted(() => ({ sales: [] as Row[], shift: null as Row | null }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT:${u}`); } }));
vi.mock("next/link", () => ({ default: ({ children, href }: React.PropsWithChildren<{ href: string }>) => <a href={href}>{children}</a> }));
vi.mock("@/app/kasir/actions", () => ({ tutupShiftKasir: async () => undefined, batalkanTransaksiTertundaKasir: async () => undefined }));
vi.mock("@/lib/so-parsial-closing", () => ({ muatRingkasanSoParsial: async () => null }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: "kasir-a" } } }) },
  from(table: string) {
    // Filter kolom null/tidak-null ditiru supaya daftar tertunda benar-benar hasil query, bukan seluruh isi tabel.
    const filter: ((r: Row) => boolean)[] = [];
    const q: Record<string, unknown> = {
      select: () => q, eq: () => q, lte: () => q, order: () => q,
      is: (col: string, v: null) => { if (v === null) filter.push((r) => r[col] == null); return q; },
      not: (col: string, op: string, v: null) => { if (op === "is" && v === null) filter.push((r) => r[col] != null); return q; },
      maybeSingle: async () => ({ data: table === "cashier_shifts" ? fx.shift : null, error: null }),
      then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: table === "sales" ? fx.sales.filter((r) => filter.every((f) => f(r))) : [], error: null }).then(resolve),
    };
    return q;
  },
}) }));

import TutupShiftPage from "@/app/kasir/tutup/page";

const teks = (html: string) => new DOMParser().parseFromString(html, "text/html").body.textContent!.replace(/\s+/g, " ");
const selesai: Row = { id: "s-ok", payment_plan: [{ amount: 1000, method: "Tunai" }], payments_finalized_at: "2026-12-16T12:00:00Z", voided_at: null, no_struk: "POS-20261216-0001", total: "1000", metode_bayar: "Tunai", created_at: "2026-12-16T12:00:00Z", sale_items: [] };
const tertunda: Row = { id: "s-rdgf", cashier_id: "kasir-a", payment_plan: [{ amount: 22000, method: "Tunai" }], payments_finalized_at: null, voided_at: null, no_struk: "POS-20261216-0073-RDGF", total: "22000", metode_bayar: "Tunai", created_at: "2026-12-16T12:40:39Z",
  sale_items: [{ nama: "ANC Can Kitten 400g", qty: 1 }, { nama: "Whiskas Pouch Junior", qty: 1 }] };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-17T02:00:00Z"));
  fx.shift = { id: "shift-1", branch_id: "b1", opening_balance: 0, opened_at: "2026-12-16T01:24:00Z", branches: { name: "Kamo Petshop Cimanggu", code: "CMGG" } };
  fx.sales = [selesai, tertunda];
});

it("struk tertunda tampil lengkap (nomor, total, barang) dengan tombol batalkan dan penjelasan", async () => {
  const h = renderToStaticMarkup(await TutupShiftPage({ searchParams: Promise.resolve({ error: "Pembayaran masih diproses. Selesaikan transaksi sebelum menutup shift." }) }));
  const t = teks(h);
  expect(t).toContain("Transaksi tertunda");
  expect(t).toContain("POS-20261216-0073-RDGF");
  expect(t).toContain("Rp22.000");
  expect(t).toContain("ANC Can Kitten 400g ×1");
  expect(t).toContain("Batalkan transaksi tertunda");
  const doc = new DOMParser().parseFromString(h, "text/html");
  expect(doc.querySelector('input[name="saleId"][value="s-rdgf"]')).not.toBeNull();
  expect(doc.querySelector('input[name="shiftId"][value="shift-1"]')).not.toBeNull();
  // struk yang sudah selesai tidak ikut daftar
  expect(t).not.toContain("POS-20261216-0001");
});

it("tanpa struk tertunda: bagian itu tidak muncul sama sekali (layar tutup shift tidak berubah)", async () => {
  fx.sales = [selesai];
  const h = renderToStaticMarkup(await TutupShiftPage({ searchParams: Promise.resolve({}) }));
  expect(teks(h)).not.toContain("Transaksi tertunda");
  expect(teks(h)).toContain("TUTUP SHIFT");
});

it("pesan sukses sesudah pembatalan terlihat", async () => {
  fx.sales = [selesai];
  const h = renderToStaticMarkup(await TutupShiftPage({ searchParams: Promise.resolve({ ok: "Transaksi tertunda POS-20261216-0073-RDGF dibatalkan." }) }));
  expect(teks(h)).toContain("Transaksi tertunda POS-20261216-0073-RDGF dibatalkan.");
});

it("struk menggantung milik kasir lain: tampil read-only dengan arahan minta pemilik nota atau Owner, tanpa tombol batalkan", async () => {
  fx.sales = [{ ...tertunda, cashier_id: "kasir-b" }];
  const h = renderToStaticMarkup(await TutupShiftPage({ searchParams: Promise.resolve({}) }));
  expect(teks(h)).toContain("POS-20261216-0073-RDGF");
  expect(teks(h)).toContain("minta pemilik nota atau Owner".replace("minta", "Minta"));
  expect(new DOMParser().parseFromString(h, "text/html").querySelector('input[name="saleId"]')).toBeNull();
});
