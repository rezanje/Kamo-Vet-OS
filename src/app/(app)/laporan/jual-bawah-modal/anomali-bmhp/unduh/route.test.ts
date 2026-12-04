import ExcelJS from "exceljs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BarisSumberBmhp, FilterAnomali } from "@/lib/anomali-bmhp";
import { susunAnomali } from "@/lib/anomali-bmhp";

const mock = vi.hoisted(() => ({ akses: true, panggilan: [] as unknown[][], sumber: [] as BarisSumberBmhp[], galat: "" }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/anomali-bmhp-server", async (original) => ({
  ...(await original<typeof import("@/lib/anomali-bmhp-server")>()),
  periksaAksesAnomaliBmhp: async () => mock.akses,
  muatAnomaliBmhp: async (_c: unknown, dari: string, sampai: string, cabang: string, filter: FilterAnomali) => {
    mock.panggilan.push([dari, sampai, cabang, filter]);
    if (mock.galat) throw new Error(mock.galat);
    return susunAnomali(mock.sumber, filter);
  },
}));
import { GET } from "./route";

const komp = (name: string, qty: number, unit: string, cost: number) => ({ name, qty, unit, cost, factor: 1, base_qty: qty, item_id: name });
const baris = (id: string, item: string, harga: number, k: ReturnType<typeof komp>[]): BarisSumberBmhp => ({
  id, invoiceId: "inv" + id, visitId: "vis" + id, invoiceNo: "INV-" + id, tanggal: "2026-11-05", cabangId: "b1", cabang: "Granada", item, qty: 1, harga,
  hpp: k.reduce((s, x) => s + x.cost, 0), servicePerformers: { doctor_name: "DRH DIAN" }, bmhpComponents: { version: 1, cost: 0, components: k },
});

beforeEach(() => { mock.akses = true; mock.panggilan = []; mock.galat = ""; mock.sumber = [
  baris("1", "Kastrasi Cat", 350000, [komp("Alkohol 5 Liter", 1, "BTL", 95448), komp("Claneksi Sirup 60 ml", 1, "1ML", 70079), komp("Lain", 1, "PCS", 100000)]),
  baris("2", "=CMD()", 100000, [komp("Obat", 1, "1ML", 95000)]),
  baris("3", "Murah", 100000, [komp("Obat", 1, "1ML", 10000)]),
  baris("4", "Vaksin Rabies", 100000, [komp("Vaksin", 1, "VIAL", 99000)]),
]; });
const muat = async (res: Response) => { const b = new ExcelJS.Workbook(); await b.xlsx.load(Buffer.from(await res.arrayBuffer()) as unknown as ArrayBuffer); return b; };

describe("unduh Excel Anomali BMHP", () => {
  it("akses ditolak = 403 dan data tidak dibaca", async () => {
    mock.akses = false;
    expect((await GET(new Request("http://x/laporan/jual-bawah-modal/anomali-bmhp/unduh"))).status).toBe(403);
    expect(mock.panggilan).toEqual([]);
  });
  it("berkas xlsx: baris terfilter, rincian komponen, kolom Hasil cek dokter kosong, ringkasan dan keterangan", async () => {
    const res = await GET(new Request("http://x/laporan/jual-bawah-modal/anomali-bmhp/unduh?dari=2026-11-01&sampai=2026-11-30&min=50&cabang=" + "b1"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain("anomali-bmhp-2026-11-01-2026-11-30.xlsx");
    expect(mock.panggilan[0].slice(0, 3)).toEqual(["2026-11-01", "2026-11-30", ""]); // id cabang bukan UUID diabaikan
    const book = await muat(res);
    const sheet = book.getWorksheet("Anomali BMHP")!;
    expect(sheet.rowCount).toBe(3); // judul + 2 baris (>=50%, tanpa vaksin)
    const judul = (sheet.getRow(1).values as unknown[]).slice(1);
    expect(judul[judul.length - 1]).toBe("Hasil cek dokter");
    expect(judul).toContain("% HPP");
    const r2 = sheet.getRow(2);
    expect(String(r2.getCell(4).value)).toBe("'=CMD()"); // 95% teratas, rumus diberi petik
    expect(r2.getCell(9).value).toBe(95);
    const r3 = sheet.getRow(3);
    expect(r3.getCell(2).value).toBe("INV-1");
    expect(r3.getCell(7).value).toBe(350000);
    expect(r3.getCell(8).value).toBe(265527);
    expect(r3.getCell(9).value).toBe(75.9);
    expect(String(r3.getCell(12).value)).toBe("Lain");
    expect(String(r3.getCell(15).value)).toContain("Claneksi Sirup 60 ml — 1 1ML — Rp 70.079");
    expect(String(r3.getCell(14).value)).toContain("Satu botol/kemasan utuh");
    expect(r3.getCell(16).value ?? "").toBe("");
    const ringkas = JSON.stringify(book.getWorksheet("Ringkasan")!.getSheetValues());
    expect(ringkas).toContain("Per cabang");
    expect(ringkas).toContain("Per dokter pelaksana");
    expect(ringkas).toContain("Per item");
    expect(ringkas).toContain("dugaan");
    expect(ringkas).toContain("Sertakan vaksin");
  });
  it("filter dari URL: vaksin ikut, hanya rugi, minimal %", async () => {
    mock.sumber.push(baris("5", "Rugi", 100000, [komp("Obat", 1, "1ML", 100000)]));
    const book = await muat(await GET(new Request("http://x/u?dari=2026-11-01&sampai=2026-11-30&min=50&vaksin=1&kelompok=rugi")));
    expect(mock.panggilan[0][3]).toEqual({ persenMin: 50, denganVaksin: true, kelompok: "rugi" });
    expect(book.getWorksheet("Anomali BMHP")!.rowCount).toBe(2);
  });
  it("galat pembacaan = 500 tanpa berkas parsial; rentang terlalu panjang = 400", async () => {
    mock.galat = "Data laporan gagal dibaca: x";
    expect((await GET(new Request("http://x/u"))).status).toBe(500);
    mock.galat = "Rentang tanggal terlalu panjang (maksimal 93 hari). Persempit rentang.";
    const res = await GET(new Request("http://x/u"));
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).toContain("maksimal 93 hari");
  });
});
