// Unduhan CSV/Excel Penjualan Online per produk: isi = ringkasan di layar, seluruh hasil saringan, hanya untuk akun aktif non-Admin Online, sel anti-rumus.
import { beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import { klienPenjualanOnline, orderTiruan, type OrderTiruan } from "@/test-support/klien-penjualan-online";

const state = vi.hoisted(() => ({ klien: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => state.klien }));

import { GET } from "./route";

const pasang = (tabel: OrderTiruan[], opsi: Parameters<typeof klienPenjualanOnline>[1] = {}) => { const k = klienPenjualanOnline(tabel, opsi); state.klien = k.db; return k.catatan; };
const minta = (qs: string) => GET(new Request(`http://x/penjualan/online/unduh?${qs}`));

beforeEach(() => { state.klien = null; });

describe("GET /penjualan/online/unduh", () => {
  it("format salah = 400 tanpa membaca database", async () => {
    pasang([orderTiruan(1)]);
    expect((await minta("format=pdf")).status).toBe(400);
    expect((await minta("")).status).toBe(400);
  });
  it("tanpa sesi = 401; akun nonaktif dan Admin Online = 403 tanpa berkas dan tanpa data", async () => {
    pasang([orderTiruan(1)], { user: false });
    expect((await minta("format=csv")).status).toBe(401);
    pasang([orderTiruan(1)], { profil: { role: "ADMIN_ONLINE", is_active: true } });
    const r = await minta("format=csv");
    expect(r.status).toBe(403); expect(r.headers.get("Content-Disposition")).toBeNull(); expect(await r.text()).not.toContain("Bolt");
    pasang([orderTiruan(1)], { profil: { role: "OWNER", is_active: false } });
    expect((await minta("format=xlsx")).status).toBe(403);
    pasang([orderTiruan(1)], { profil: null });
    expect((await minta("format=xlsx")).status).toBe(403);
  });
  it("CSV: BOM, kolom, satu baris per produk, baris JUMLAH = total harga di layar; seluruh himpunan (1.200 order)", async () => {
    pasang(Array.from({ length: 1200 }, (_, i) => orderTiruan(i)));
    const r = await minta("format=csv");
    expect(r.status).toBe(200);
    expect(r.headers.get("Content-Type")).toContain("text/csv");
    expect(r.headers.get("Content-Disposition")).toContain("penjualan-online-per-produk");
    expect(r.headers.get("Cache-Control")).toBe("private, no-store");
    const bytes = new Uint8Array(await r.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // BOM UTF-8 untuk Excel Indonesia (text() membuangnya saat dibaca)
    const t = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes).replace(/^\uFEFF/, "");
    const baris = t.trim().split("\r\n");
    expect(baris[0]).toBe('"Kode / SKU","Produk","Satuan jual","Jumlah order","Qty","Total harga"');
    expect(baris[1]).toBe('"BOLT","Bolt","pcs","600","1200","12000000"');
    expect(baris[2]).toBe('"JIO","Jio","pcs","600","1200","12000000"');
    expect(baris[3]).toBe('"JUMLAH","","","","2400","24000000"');
    expect(baris).toHaveLength(4);
  });
  it("saringan dari alamat dipakai (tanggal/channel/status) dan nama berkas memuat rentang", async () => {
    pasang([orderTiruan(1), orderTiruan(2, { created_at: "2026-11-01T03:00:00Z" }), orderTiruan(3, { channel: "Tokopedia" })]);
    const r = await minta("format=csv&dari=2026-12-01&sampai=2026-12-09&channel=Shopee");
    expect(r.headers.get("Content-Disposition")).toContain("penjualan-online-per-produk-2026-12-01-sd-2026-12-09.csv");
    const t = await r.text();
    expect(t).toContain('"BOLT","Bolt","pcs","1","2","20000"');
    expect(t).not.toContain('"JIO"');
  });
  it("Excel: dua sheet (Per produk, Ringkasan) dengan angka numerik, jumlah, saringan dan definisi", async () => {
    pasang([orderTiruan(1), orderTiruan(2), orderTiruan(3, { voided_at: "2026-12-06T00:00:00Z" })]);
    const r = await minta("format=xlsx&channel=Shopee");
    expect(r.status).toBe(200);
    expect(r.headers.get("Content-Type")).toContain("spreadsheetml");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(await r.arrayBuffer()) as unknown as Parameters<typeof wb.xlsx.load>[0]);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Per produk", "Ringkasan"]);
    const s = wb.getWorksheet("Per produk")!;
    expect(s.getRow(1).values).toEqual([undefined, "Kode / SKU", "Produk", "Satuan jual", "Jumlah order", "Qty", "Total harga"]);
    expect(s.getRow(2).getCell(6).value).toBe(20000);
    expect(typeof s.getRow(2).getCell(5).value).toBe("number");
    expect(s.getRow(4).getCell(1).value).toBe("JUMLAH"); expect(s.getRow(4).getCell(6).value).toBe(40000);
    const ket = wb.getWorksheet("Ringkasan")!;
    const sel = ket.getSheetValues().flat().map(String).join(" | ");
    expect(sel).toContain("Shopee"); expect(sel).toContain("Order dibatalkan (tidak dihitung)"); expect(sel).toContain("jumlah kolom Total");
    const batalRow = ket.getSheetValues().find((v) => Array.isArray(v) && v[1] === "Order dibatalkan (tidak dihitung)") as unknown[];
    expect(batalRow[2]).toBe(1);
  });
  it("nama barang berawalan rumus tidak dieksekusi (CSV dan Excel)", async () => {
    pasang([orderTiruan(1, { sale_items: [{ item_id: "x", nama: "=HYPERLINK(\"http://x\")", satuan: "pcs", qty: 1, harga: 10000, items: { code: "+SUM(A1)" } }], total: 10000 })]);
    const csv = await (await minta("format=csv")).text();
    expect(csv).toContain("\"'=HYPERLINK(");
    expect(csv).toContain("\"'+SUM(A1)\"");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(await (await minta("format=xlsx")).arrayBuffer()) as unknown as Parameters<typeof wb.xlsx.load>[0]);
    expect(String(wb.getWorksheet("Per produk")!.getRow(2).getCell(2).value).startsWith("'=")).toBe(true);
  });
  it("galat baca = 500 tanpa membocorkan teks database dan tanpa berkas sebagian", async () => {
    pasang([orderTiruan(1)], { galatRingkasan: true });
    const r = await minta("format=csv");
    expect(r.status).toBe(500);
    expect(r.headers.get("Content-Disposition")).toBeNull();
    expect(await r.text()).not.toContain("boom");
  });
});
