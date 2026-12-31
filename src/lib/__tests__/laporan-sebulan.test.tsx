// @vitest-environment jsdom
// Sebulan penuh di Rincian Penjualan & Pelanggan Teratas: dibaca lewat fungsi database, layar dibagi halaman, Excel memuat semuanya.
import React from "react";
import ExcelJS from "exceljs";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  rpc: [] as { nama: string; args: Record<string, unknown> }[], from: [] as string[],
  error: null as null | { code?: string; message: string }, peran: "OWNER" as string | null,
  sales: [] as Record<string, unknown>[], invoices: [] as Record<string, unknown>[], teratas: [] as Record<string, unknown>[], potong: false,
}));
vi.mock("next/link", () => ({ default: ({ children, href }: React.PropsWithChildren<{ href: string }>) => <a href={href}>{children}</a> }));
vi.mock("@/components/LaporanPage", () => ({
  LaporanPage: ({ ringkasan, children, unduhTampilan }: { ringkasan: React.ReactNode; children: React.ReactNode; unduhTampilan?: boolean }) => <main data-unduh={String(unduhTampilan)}>{ringkasan}{children}</main>,
  KartuAngka: ({ items }: { items: { label: string; nilai: string }[] }) => <div>{items.map((i) => <p key={i.label}>{i.label}: {i.nilai}</p>)}</div>,
  TabelKosong: () => <tr><td>kosong</td></tr>,
}));
vi.mock("@/lib/akses-akun", () => ({ bacaAkses: async () => ({ rules: [], rulesError: null }), aturanEfektif: () => [] }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: db.peran ? { id: "u" } : null }, error: null }) },
  rpc: async (nama: string, args: Record<string, unknown>) => {
    db.rpc.push({ nama, args });
    if (db.error) return { data: null, error: db.error };
    if (nama === "laporan_pelanggan_teratas") return { data: { n: db.teratas.length, rows: db.teratas }, error: null };
    const di = (r: Record<string, unknown>) => Date.parse(String(r.created_at)) >= Date.parse(String(args.p_mulai)) && Date.parse(String(r.created_at)) <= Date.parse(String(args.p_akhir));
    const sales = db.sales.filter(di), invoices = db.invoices.filter(di);
    return { data: { n_sales: sales.length + (db.potong ? 1 : 0), n_invoices: invoices.length, sales, invoices }, error: null };
  },
  from(table: string) {
    db.from.push(table);
    const data = table === "branches" ? [{ id: "b1", name: "Cabang A" }] : table === "profiles" ? [{ id: "u", role: db.peran, full_name: "X" }] : [];
    const hasil = { data, error: null, count: data.length };
    const q: Record<string, unknown> = { range: async () => hasil, maybeSingle: async () => ({ data: data[0] ?? null, error: null }), then: (ok: (v: unknown) => unknown) => Promise.resolve(hasil).then(ok) };
    for (const m of ["select", "eq", "is", "in", "order", "gte", "lte"]) q[m] = () => q;
    return q;
  },
}) }));

import RinciPage from "@/app/(app)/laporan/penjualan-rinci/page";
import TeratasPage from "@/app/(app)/laporan/pelanggan-teratas/page";
import { GET as unduhRinci } from "@/app/(app)/laporan/penjualan-rinci/unduh/route";
import { GET as unduhTeratas } from "@/app/(app)/laporan/pelanggan-teratas/unduh/route";

const DES = { dari: "2026-12-01", sampai: "2026-12-31" };
const id = (n: number) => `s${String(n).padStart(5, "0")}`;
const struk = (n: number, o: Record<string, unknown> = {}) => ({
  id: id(n), branch_id: "b1", no_struk: `STR-${n}`, cashier_name: "BUDI", cashier_id: "u", total: 1000, merchant_fee_total: 0, metode_bayar: "Tunai", channel: null, marketplace_status: null,
  // jam tersebar 1–31 Des WIB, termasuk menit pertama dan terakhir tiap hari
  created_at: new Date(Date.parse("2026-12-01T00:00:00+07:00") + (n % 31) * 86_400_000 + (n % 2 ? 86_399_000 : 0)).toISOString(),
  payment_plan: null, payments_finalized_at: null, voided_at: null, sale_payments: [], branches: { name: "Cabang A" }, customers: { name: "P" }, ...o });
const pelanggan = (n: number) => ({ id: id(n), nama: n === 0 ? "=SUM(A1)" : `Pelanggan ${n}`, hp: null, golongan: null, trx: 2, total: 10_000 - n, terakhir: "2026-12-28" });
const buka = async (Page: unknown, sp: Record<string, string>) => {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(await (Page as (p: unknown) => Promise<React.ReactElement>)({ searchParams: Promise.resolve({ ...DES, tampil: "1", ...sp }) }));
  return host;
};
const excel = async (r: Response) => { const b = new ExcelJS.Workbook(); await b.xlsx.load(await r.arrayBuffer()); return b; };

beforeEach(() => { Object.assign(db, { rpc: [], from: [], error: null, peran: "OWNER", sales: [], invoices: [], teratas: [], potong: false }); });

it("Rincian Penjualan: 31 hari dibaca per 7 hari tanpa celah/dobel, tidak menyentuh tabel lewat halaman; total dari semua baris", async () => {
  db.sales = Array.from({ length: 1234 }, (_, n) => struk(n));
  db.sales.push(struk(9000, { voided_at: "2026-12-02T00:00:00Z" }));
  const h = await buka(RinciPage, {});
  expect(db.rpc.map((r) => String(r.args.p_mulai).slice(0, 10))).toEqual(["2026-12-01", "2026-12-08", "2026-12-15", "2026-12-22", "2026-12-29"]);
  expect(db.from).not.toContain("sales");
  expect(db.from).not.toContain("invoices");
  expect(h.textContent).toContain("Jumlah transaksi: 1234x");
  expect(h.textContent).toContain("Total tagihan: Rp 1.234.000");
  expect(h.querySelectorAll("tbody tr")).toHaveLength(200);
  expect(h.querySelector("main")!.dataset.unduh).toBe("false");
  expect(h.textContent).toContain("Halaman 1 dari 7");
});

it("semua halaman bersama-sama memuat tiap transaksi tepat sekali", async () => {
  db.sales = Array.from({ length: 1234 }, (_, n) => struk(n));
  const nomor: (string | null)[] = [];
  for (let hal = 1; hal <= 7; hal++) nomor.push(...[...(await buka(RinciPage, { hal: String(hal) })).querySelectorAll("tbody tr td:first-child")].map((t) => t.textContent));
  expect(nomor).toHaveLength(1234);
  expect(new Set(nomor).size).toBe(1234);
});

it("sampai 1.000 baris: satu layar dan unduhan seperti biasa", async () => {
  db.sales = Array.from({ length: 1000 }, (_, n) => struk(n));
  const h = await buka(RinciPage, {});
  expect(h.querySelectorAll("tbody tr")).toHaveLength(1000);
  expect(h.querySelector("main")!.dataset.unduh).toBe("true");
  expect(h.textContent).not.toContain("Unduh Excel");
});

it("cabang terpilih dikirim sebagai id; tetap di tautan halaman dan unduhan", async () => {
  db.sales = Array.from({ length: 1001 }, (_, n) => struk(n));
  const h = await buka(RinciPage, { cabang: "Cabang A" });
  expect(db.rpc.every((r) => r.args.p_cabang === "b1")).toBe(true);
  const href = [...h.querySelectorAll("a")].map((a) => a.getAttribute("href")!);
  expect(href.filter((x) => x.includes("cabang=Cabang+A"))).toHaveLength(2);
});

it("hitungan tidak cocok, batas waktu, atau izin: gagal, bukan angka sebagian; hanya fungsi yang belum ada memakai pembaca lama", async () => {
  db.sales = [struk(1)];
  db.potong = true;
  await expect(buka(RinciPage, {})).rejects.toThrow("tidak cocok");
  db.potong = false;
  db.error = { code: "57014", message: "canceling statement due to statement timeout" };
  await expect(buka(RinciPage, {})).rejects.toThrow("timeout");
  await expect(buka(TeratasPage, {})).rejects.toThrow("timeout");
  expect(db.from).not.toContain("sales");
  db.error = { code: "PGRST202", message: "Could not find the function public.laporan_penjualan_rinci" };
  await buka(RinciPage, {});
  expect(db.from).toContain("sales");
});

it("Excel Rincian Penjualan memuat semua baris, angka asli, jam WIB", async () => {
  db.sales = Array.from({ length: 1234 }, (_, n) => struk(n, n === 0 ? { cashier_name: "=1+1" } : {}));
  const r = await unduhRinci(new Request(`http://x/laporan/penjualan-rinci/unduh?dari=${DES.dari}&sampai=${DES.sampai}`));
  expect(r.status).toBe(200);
  const b = await excel(r), s = b.getWorksheet("Rincian penjualan")!;
  expect(s.rowCount).toBe(1235);
  const baris = s.getRows(2, 1234)!.find((x) => x.getCell(1).value === "STR-0")!;
  expect(baris.getCell(12).value).toBe(1000);
  expect((baris.getCell(2).value as Date).toISOString()).toBe("2026-12-01T00:00:00.000Z");
  expect(baris.getCell(13).value).toBe("'=1+1");
  const info = Object.fromEntries(b.getWorksheet("Ringkasan")!.getRows(1, 14)!.map((x) => [x.getCell(1).value, x.getCell(2).value]));
  expect(info).toMatchObject({ "Jumlah transaksi": 1234, "Total tagihan (Rp)": 1_234_000 });
});

it("Pelanggan Teratas: satu panggilan, total semua pelanggan, peringkat berlanjut antar halaman, Excel lengkap", async () => {
  db.teratas = Array.from({ length: 1500 }, (_, n) => pelanggan(n));
  const h = await buka(TeratasPage, { hal: "2" });
  expect(db.rpc).toEqual([{ nama: "laporan_pelanggan_teratas", args: { p_dari: DES.dari, p_sampai: DES.sampai } }]);
  expect(h.textContent).toContain("Pelanggan belanja: 1500 orang");
  expect(h.textContent).toContain("Jumlah transaksi: 3000x");
  expect(h.querySelector("tbody tr td")!.textContent).toBe("201");
  const b = await excel(await unduhTeratas(new Request(`http://x/laporan/pelanggan-teratas/unduh?dari=${DES.dari}&sampai=${DES.sampai}`)));
  const s = b.getWorksheet("Pelanggan teratas")!;
  expect(s.rowCount).toBe(1501);
  expect(s.getCell("B2").value).toBe("'=SUM(A1)");
});

it("unduhan: tanpa sesi 401, Admin Online 403, tanggal rusak 400, batas waktu 504", async () => {
  const minta = (q = "") => unduhRinci(new Request(`http://x/laporan/penjualan-rinci/unduh?${q}`));
  expect((await minta("dari=abc")).status).toBe(400);
  db.error = { code: "57014", message: "canceling statement due to statement timeout" };
  expect((await minta()).status).toBe(504);
  db.peran = "ADMIN_ONLINE";
  expect((await minta()).status).toBe(403);
  db.peran = null;
  expect((await unduhTeratas(new Request("http://x/laporan/pelanggan-teratas/unduh"))).status).toBe(401);
});
