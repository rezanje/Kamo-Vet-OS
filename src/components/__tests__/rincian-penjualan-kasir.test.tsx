// @vitest-environment jsdom
// Kolom opsional "Kasir" di Rincian Penjualan per Transaksi (permintaan Mba Anisa, Finance):
// untuk POS, online, klinik, dan grosir; "-" bila dokumen tidak mencatat penginputnya.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ sales: [] as Record<string, unknown>[], invoices: [] as Record<string, unknown>[], fakturs: [] as Record<string, unknown>[], profiles: [] as Record<string, unknown>[], profileFails: false }));
vi.mock("next/link", () => ({ default: ({ children, href }: React.PropsWithChildren<{ href: string }>) => <a href={href}>{children}</a> }));
vi.mock("@/components/LaporanPage", () => ({
  LaporanPage: ({ filter, ringkasan, children }: { filter: React.ReactNode; ringkasan: React.ReactNode; children: React.ReactNode }) => <main>{filter}{ringkasan}{children}</main>,
  KartuAngka: ({ items }: { items: { label: string; nilai: string }[] }) => <div>{items.map((i) => <div key={i.label}>{i.label}: {i.nilai}</div>)}</div>,
  TabelKosong: ({ kolom }: { kolom: number }) => <tr><td colSpan={kolom}>kosong</td></tr>,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  from(table: string) {
    const data = () => table === "sales" ? db.sales : table === "invoices" ? db.invoices : table === "sales_invoices" ? db.fakturs
      : table === "profiles" ? db.profiles : table === "branches" ? [{ id: "b1", name: "Cimanggu" }] : [];
    const result = () => table === "profiles" && db.profileFails ? { data: null, error: { message: "denied" }, count: null } : { data: data(), error: null, count: data().length };
    const q = { select: () => q, eq: () => q, is: () => q, in: () => q, not: () => q, order: () => q, limit: () => q, gt: () => q, gte: () => q, lte: () => q, ilike: () => q,
      range: async () => result(), maybeSingle: async () => ({ data: data()[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve) };
    return q;
  },
}) }));

import PenjualanRinciPage from "@/app/(app)/laporan/penjualan-rinci/page";
import { inspectReportTables, applyReportColumns } from "@/lib/report-columns";
import { displayTable } from "@/lib/report-display-export";

const rentang = { dari: "2026-11-21", sampai: "2026-11-21", tampil: "1" };
const sale = (o: Record<string, unknown> = {}) => ({ id: "s1", branch_id: "b1", no_struk: "STR-1", cashier_name: "BUDI", cashier_id: "u-budi", total: 100_000, merchant_fee_total: 0, metode_bayar: "Tunai", channel: null, marketplace_status: null, created_at: "2026-11-21T03:00:00Z", payment_plan: null, payments_finalized_at: null, voided_at: null, sale_payments: [], branches: { name: "Cimanggu" }, customers: { name: "Pak A" }, ...o });
const inv = (o: Record<string, unknown> = {}) => ({ id: "i1", invoice_no: "INV-1", cashier_name: "ANISA", cashier_profile_id: "u-anisa", total: 250_000, metode_bayar: "Tunai", paid_status: "Lunas", created_at: "2026-11-21T04:00:00Z", visit_id: "v1", visits: { branch_id: "b1", branches: { name: "Cimanggu" }, customers: { name: "Pak B" } }, ...o });
const faktur = (o: Record<string, unknown> = {}) => ({ id: "f1", no_faktur: "FJ-1", branch_id: "b1", customer_id: "c", tanggal: "2026-11-21", dpp: 500_000, ppn: 0, total: 500_000, status: "lunas", kategori: "umum", voided_on: null, opening_batch_id: null, replaces_invoice_id: null, created_by: "u-rina", branches: { name: "Cimanggu" }, customers: { name: "Toko C" }, ...o });

beforeEach(() => { db.sales = []; db.invoices = []; db.fakturs = []; db.profiles = [{ id: "u-online", full_name: "Citra Online" }, { id: "u-rina", full_name: "Rina Grosir" }]; db.profileFails = false; });

async function render(extra: Record<string, string> = {}) {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(await PenjualanRinciPage({ searchParams: Promise.resolve({ ...rentang, ...extra }) }));
  return host;
}
const kolomKasir = (table: HTMLTableElement) => {
  const rows = [...table.tBodies[0].rows];
  return Object.fromEntries(rows.map((r) => [r.cells[0].textContent, r.cells[12]?.textContent]));
};

it("kolom Kasir ada sebagai kolom opsional terakhir, di semua jenis transaksi", async () => {
  db.sales = [sale(), sale({ id: "s2", no_struk: "ONL-1", channel: "Shopee", marketplace_status: "cair", cashier_name: null, cashier_id: "u-online" })];
  db.invoices = [inv()];
  db.fakturs = [faktur()];
  const host = await render();
  const table = host.querySelector("table")!;
  const heads = [...table.tHead!.rows[0].cells];
  expect(heads).toHaveLength(13);
  expect(heads[12].textContent).toBe("Kasir");
  expect(heads[12].hasAttribute("data-report-optional")).toBe(true);
  expect(heads.slice(0, 12).some((h) => h.hasAttribute("data-report-optional"))).toBe(false);
  expect(kolomKasir(table)).toEqual({ "STR-1": "BUDI", "ONL-1": "Citra Online", "INV-1": "ANISA", "FJ-1": "Rina Grosir" });
});

it("memakai - bila dokumen tidak mencatat penginputnya atau namanya tidak bisa dibaca", async () => {
  db.sales = [sale({ cashier_name: null, cashier_id: null }), sale({ id: "s2", no_struk: "ONL-2", channel: "Tokopedia", marketplace_status: "cair", cashier_name: null, cashier_id: "u-hilang" })];
  db.invoices = [inv({ cashier_name: "  ", cashier_profile_id: null })];
  db.fakturs = [faktur({ created_by: null })];
  expect(kolomKasir((await render()).querySelector("table")!)).toEqual({ "STR-1": "-", "ONL-2": "-", "INV-1": "-", "FJ-1": "-" });
  db.profileFails = true;
  db.sales = [sale({ cashier_name: null, cashier_id: "u-online" })];
  expect(kolomKasir((await render()).querySelector("table")!)).toMatchObject({ "STR-1": "-" });
});

it("bawaan: Kasir tidak ikut layar/unduhan/cetak; dipilih: ikut; angka, urutan, dan jumlah baris tidak berubah", async () => {
  db.sales = [sale()]; db.invoices = [inv()]; db.fakturs = [faktur()];
  const host = await render();
  const table = host.querySelector("table")!;
  const semua = displayTable(table);
  const [t] = inspectReportTables(host).tables;
  expect(t.optional).toEqual([12]);
  const restore = applyReportColumns([t], {});
  const bawaan = displayTable(table);
  expect(bawaan[0]).toEqual(semua[0].slice(0, 12));
  expect(bawaan.map((r) => r[0])).toEqual(["No. Dokumen", "INV-1", "STR-1", "FJ-1"]);
  restore();
  const kolom = (rows: string[][]) => rows.map((r) => r.slice(0, 12));
  applyReportColumns([t], { [t.key + "+"]: [12] });
  const dipilih = displayTable(table);
  expect(dipilih[0]).toHaveLength(13);
  expect(kolom(dipilih)).toEqual(kolom(semua));
  // Ringkasan (jumlah dan total) sama persis dengan atau tanpa kolom Kasir.
  expect(host.textContent).toContain("Jumlah transaksi: 3x");
  expect(host.textContent).toContain("Rp 850.000");
});

it("saringan jenis tetap bekerja dan baris kosong memakai lebar 13 kolom", async () => {
  db.sales = [sale()]; db.invoices = [inv()];
  const host = await render({ kanal: "Klinik" });
  expect(kolomKasir(host.querySelector("table")!)).toEqual({ "INV-1": "ANISA" });
  db.sales = []; db.invoices = [];
  const kosong = await render();
  expect(kosong.querySelector("tbody td")!.getAttribute("colspan")).toBe("13");
});
