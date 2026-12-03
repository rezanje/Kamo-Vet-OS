import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

// Rincian pembayaran pembelian (Keuangan → Hutang): pilihan Semua / Sudah dibayar saja,
// rentang tanggal, dan total dibayar pada periode.
const db = vi.hoisted(() => ({ rows: {} as Record<string, unknown[]>, paymentFilters: [] as [string, string, unknown][], failPayments: false }));

vi.mock("@/lib/tanggal", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/tanggal")>(), hariIniWIB: () => "2026-11-15" }));
vi.mock("@/components/PilihRekening", async importOriginal => ({ ...await importOriginal<typeof import("@/components/PilihRekening")>(), loadRekeningAktif: async () => [] }));
vi.mock("@/components/LocalTransactionDraft", async importOriginal => ({ ...await importOriginal<typeof import("@/components/LocalTransactionDraft")>(), TransactionForm: ({ children }: { children: React.ReactNode }) => <form>{children}</form> }));
vi.mock("next/link", () => ({ default: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props}>{children}</a> }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: "actor" } } }) },
  from: (table: string) => {
    const query: Record<string, unknown> = {};
    const mine: [string, string, unknown][] = [];
    const chain = () => query;
    for (const m of ["select", "eq", "neq", "is", "in", "order", "range", "gt"]) query[m] = chain;
    for (const m of ["gte", "lte"]) query[m] = (col: string, v: unknown) => { if (table === "purchase_invoice_payments") { db.paymentFilters.push([m, col, v]); mine.push([m, col, v]); } return query; };
    query.maybeSingle = async () => ({ data: null, error: null });
    query.then = (resolve: (value: unknown) => unknown) => {
      if (table === "purchase_invoice_payments" && db.failPayments) return Promise.resolve({ data: null, count: null, error: { message: "boom" } }).then(resolve);
      let data = db.rows[table] ?? [];
      if (table === "purchase_invoice_payments") {
        // Seperti database: hanya baris dalam rentang yang diminta.
        const gte = mine.find(f => f[0] === "gte")?.[2] as string | undefined;
        const lte = mine.find(f => f[0] === "lte")?.[2] as string | undefined;
        data = (data as { tanggal: string }[]).filter(r => (!gte || r.tanggal >= gte) && (!lte || r.tanggal <= lte));
      }
      return Promise.resolve({ data, count: data.length, error: null }).then(resolve);
    };
    return query;
  },
}) }));

import HutangPage from "@/app/(app)/keuangan/hutang/page";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/\s+/g, " ");
const render = async (sp: Record<string, string>) => renderToStaticMarkup(await HutangPage({ searchParams: Promise.resolve(sp) }));

const inv = (id: string, no: string, tanggal: string, total: number, paid: number[], extra: Record<string, unknown> = {}) => ({
  id, no_faktur: no, no_faktur_pemasok: null, tanggal, jatuh_tempo: tanggal, total, po_id: null, supplier_id: "s", branch_id: "b1", opening_batch_id: null,
  suppliers: { nama: "PT Fiksi" }, purchase_orders: null, purchase_invoice_payments: paid.map(amount => ({ amount })), ...extra,
});
const pay = (id: string, invoice_id: string, tanggal: string, amount: number, extra: Record<string, unknown> = {}) => ({
  id, invoice_id, tanggal, amount, metode: "Transfer", catatan: null, dari_uang_muka: 0, journal_id: null, voided_at: null, reversal_of: null, replaces_payment_id: null,
  purchase_invoices: { no_faktur: invoice_id === "i-nov-lunas" ? "FB.NOV.LUNAS" : "FB.NOV.SISA", branch_id: "b1", suppliers: { nama: "PT Fiksi" } }, ...extra,
});

beforeEach(() => {
  db.paymentFilters = [];
  db.failPayments = false;
  db.rows = {
    branches: [{ id: "b1", name: "Kamo Petshop Fiksi" }],
    purchase_invoices: [
      inv("i-nov-lunas", "FB.NOV.LUNAS", "2026-11-02", 1_000_000, [1_000_000]),
      inv("i-nov-sisa", "FB.NOV.SISA", "2026-11-10", 600_000, [200_000]),
      inv("i-okt-sisa", "FB.OKT.SISA", "2026-10-05", 300_000, []),
    ],
    purchase_invoice_payments: [
      pay("p1", "i-nov-lunas", "2026-11-03", 1_000_000),
      pay("p2", "i-nov-sisa", "2026-11-12", 200_000, { catatan: "cicilan 1" }),
      pay("p3", "i-nov-lunas", "2026-10-20", 777_777, { purchase_invoices: { no_faktur: "FB.NOV.LUNAS", branch_id: "b1", suppliers: { nama: "PT Fiksi" } } }),
      pay("p4", "i-nov-sisa", "2026-11-05", 50_000, { voided_at: "2026-11-06T01:00:00Z" }),
      pay("p5", "i-nov-sisa", "2026-11-06", -50_000, { reversal_of: "p4" }),
    ],
  };
});

it("shows the Tampilkan selector with Semua / Sudah dibayar saja and the date range, defaulting to the current month", async () => {
  const html = await render({ tampil: "1" });
  expect(html).toContain('name="tampilan"');
  expect(html).toContain('value="semua"');
  expect(html).toContain('value="dibayar"');
  expect(html).toContain("Sudah dibayar saja");
  expect(html).toContain('name="dari"');
  expect(html).toContain('value="2026-11-01"');
  expect(html).toContain('value="2026-11-30"');
  expect(html).toContain('name="tampil"');
});

it("Sudah dibayar saja: lists live payments in the range with a total that excludes cancelled and reversal rows", async () => {
  const html = await render({ tampil: "1", tampilan: "dibayar", dari: "2026-11-01", sampai: "2026-11-30" });
  const t = text(html);
  expect(db.paymentFilters).toEqual(expect.arrayContaining([["gte", "tanggal", "2026-11-01"], ["lte", "tanggal", "2026-11-30"]]));
  expect(t).toContain("RINCIAN PEMBAYARAN PEMBELIAN");
  expect(t).toContain("TOTAL DIBAYAR PADA PERIODE Rp 1.200.000 2 pembayaran");
  expect(t).toContain("FB.NOV.LUNAS");
  expect(t).toContain("FB.NOV.SISA");
  expect(t).toContain("cicilan 1");
  expect(t).toContain("Kamo Petshop Fiksi");
  expect(t).toContain("Lunas");
  expect(t).toContain("Sisa Rp 400.000");
  expect(t).toContain("Total dibayar · 2 pembayaran Rp 1.200.000");
  expect(t).not.toContain("777.777"); // dibayar 20 Okt: di luar periode
  expect(t).not.toContain("UMUR HUTANG");
  expect(t).not.toContain("Total faktur pada periode");
});

it("Sudah dibayar saja: another range changes the total and an unbounded range sums everything live", async () => {
  expect(text(await render({ tampil: "1", tampilan: "dibayar", dari: "2026-10-01", sampai: "2026-10-31" }))).toContain("TOTAL DIBAYAR PADA PERIODE Rp 777.777 1 pembayaran");
  expect(text(await render({ tampil: "1", tampilan: "dibayar", dari: "", sampai: "" }))).toContain("TOTAL DIBAYAR PADA PERIODE Rp 1.977.777 3 pembayaran");
  const kosong = text(await render({ tampil: "1", tampilan: "dibayar", dari: "2026-09-01", sampai: "2026-09-30" }));
  expect(kosong).toContain("TOTAL DIBAYAR PADA PERIODE Rp 0 0 pembayaran");
  expect(kosong).toContain("Belum ada pembayaran pembelian pada periode ini.");
});

it("Semua: lists invoices dated in the range (paid and unpaid) with period totals and the paid total, and flags unpaid invoices outside the range", async () => {
  const html = await render({ tampil: "1", dari: "2026-11-01", sampai: "2026-11-30" });
  const t = text(html);
  expect(t).toContain("DAFTAR FAKTUR & PEMBAYARAN");
  expect(t).toContain("FB.NOV.LUNAS");
  expect(t).toContain("FB.NOV.SISA");
  expect(t).not.toContain("FB.OKT.SISA");
  expect(t).toContain("TOTAL DIBAYAR PADA PERIODE Rp 1.200.000 2 pembayaran");
  expect(t).toContain("Total faktur pada periode Rp 1.600.000 2 faktur · 1 lunas");
  expect(t).toContain("Sisa hutang faktur periode Rp 400.000");
  expect(t).toContain("Ada 1 faktur belum lunas di luar periode ini (sisa Rp 300.000)");
  expect(html).toContain("/keuangan/hutang?tampil=1&amp;tampilan=semua&amp;dari=&amp;sampai=");
  // Faktur lunas tidak punya tombol Bayar; yang masih sisa punya.
  expect((html.match(/>\s*Bayar\s*</g) ?? []).length).toBe(1);
  // Umur hutang tetap posisi seluruh hutang berjalan (tidak ikut periode).
  expect(t).toContain("TOTAL HUTANG Rp 700.000");
});

it("Semua with an unbounded range lists every invoice and no outside-range notice", async () => {
  const t = text(await render({ tampil: "1", dari: "", sampai: "" }));
  expect(t).toContain("FB.OKT.SISA");
  expect(t).toContain("Total faktur pada periode Rp 1.900.000 3 faktur · 1 lunas");
  expect(t).not.toContain("di luar periode ini");
});

it("a payment read failure shows a message instead of a partial total and keeps the page up", async () => {
  db.failPayments = true;
  const t = text(await render({ tampil: "1", tampilan: "dibayar", dari: "2026-11-01", sampai: "2026-11-30" }));
  expect(t).toContain("TOTAL DIBAYAR PADA PERIODE Belum dapat dimuat");
  expect(t).toContain("total tidak ditampilkan");
  expect(t).not.toContain("Rp 1.200.000");
  const semua = text(await render({ tampil: "1", dari: "2026-11-01", sampai: "2026-11-30" }));
  expect(semua).toContain("FB.NOV.SISA");
});

it("still waits for Tampilkan before reading anything", async () => {
  const t = text(await render({}));
  expect(t).toContain("Laporan belum ditampilkan");
  expect(db.paymentFilters).toEqual([]);
});
