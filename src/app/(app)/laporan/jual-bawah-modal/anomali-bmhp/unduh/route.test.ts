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

describe("unduh Excel Rincian BMHP", () => {
  it("akses ditolak = 403 dan data tidak dibaca", async () => {
    mock.akses = false;
    expect((await GET(new Request("http://x/laporan/jual-bawah-modal/anomali-bmhp/unduh"))).status).toBe(403);
    expect(mock.panggilan).toEqual([]);
  });
  it("berkas xlsx: baris terfilter, rincian komponen, kolom Hasil cek dokter kosong, ringkasan dan keterangan", async () => {
    const res = await GET(new Request("http://x/laporan/jual-bawah-modal/anomali-bmhp/unduh?dari=2026-11-01&sampai=2026-11-30&min=50&vaksin=0&urut=persen_tinggi&cabang=" + "b1"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain("rincian-bmhp-2026-11-01-2026-11-30.xlsx");
    expect(mock.panggilan[0].slice(0, 3)).toEqual(["2026-11-01", "2026-11-30", ""]); // id cabang bukan UUID diabaikan
    const book = await muat(res);
    const sheet = book.getWorksheet("Per baris nota")!;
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
    expect(ringkas).toContain("Rincian BMHP");
    expect(ringkas).toContain("Urutan");
  });
  it("tanpa parameter: SEMUA baris BMHP (vaksin ikut), lembar rata per komponen, per baris nota, per item, ringkasan", async () => {
    const book = await muat(await GET(new Request("http://x/u?dari=2026-11-01&sampai=2026-11-30")));
    expect(mock.panggilan[0][3]).toEqual({ persenMin: 0, denganVaksin: true, kelompok: "semua", cari: "", dokter: "", urut: "hpp_tinggi" });
    expect(book.worksheets.map((w) => w.name)).toEqual(["Rincian BMHP", "Per baris nota", "Per item", "Ringkasan"]);
    const nota = book.getWorksheet("Per baris nota")!;
    expect(nota.rowCount).toBe(1 + 4); // judul + 4 baris nota (tidak ada yang tersaring)
    const rata = book.getWorksheet("Rincian BMHP")!;
    expect(rata.rowCount).toBe(1 + 6); // judul + 3 + 1 + 1 + 1 komponen
    const judul = (rata.getRow(1).values as unknown[]).slice(1);
    expect(judul).toEqual(expect.arrayContaining(["Komponen", "Qty komponen", "Satuan", "Biaya komponen (Rp)", "Porsi biaya (%)", "Dokter pelaksana"]));
    const komponenKastrasi = [2, 3, 4].map((n) => String(rata.getRow(n).getCell(11).value));
    expect(komponenKastrasi).toEqual(["Lain", "Alkohol 5 Liter", "Claneksi Sirup 60 ml"]); // urut HPP baris tertinggi (Kastrasi 265.527 > vaksin 99.000)
    expect(rata.getRow(2).getCell(2).value).toBe("INV-1");
    expect(rata.getRow(2).getCell(5).value).toBe("DRH DIAN");
    expect(rata.getRow(2).getCell(14).value).toBe(100000);
    // 'Hasil cek dokter' tetap di lembar per baris nota
    const jn = (nota.getRow(1).values as unknown[]).slice(1); expect(jn[jn.length - 1]).toBe("Hasil cek dokter");
    expect(book.getWorksheet("Per item")!.rowCount).toBe(1 + 4);
    // jumlah baris komponen di ringkasan = baris lembar rata
    expect(JSON.stringify(book.getWorksheet("Ringkasan")!.getSheetValues())).toContain("[null,\"Jumlah baris komponen (lembar Rincian BMHP)\",6]");
  });
  it.each([
    ["hpp_tinggi", ["INV-1", "INV-4", "INV-2", "INV-3"]], ["hpp_rendah", ["INV-3", "INV-2", "INV-4", "INV-1"]],
    ["persen_tinggi", ["INV-4", "INV-2", "INV-1", "INV-3"]], ["persen_rendah", ["INV-3", "INV-1", "INV-2", "INV-4"]],
    ["nama", ["INV-2", "INV-1", "INV-3", "INV-4"]], ["tanggal", ["INV-1", "INV-2", "INV-3", "INV-4"]],
  ])("Excel mengikuti urutan %s di kedua lembar baris", async (urut, invoice) => {
    const book = await muat(await GET(new Request(`http://x/u?dari=2026-11-01&sampai=2026-11-30&urut=${urut}`)));
    const nota = book.getWorksheet("Per baris nota")!;
    expect([2, 3, 4, 5].map((n) => String(nota.getRow(n).getCell(2).value))).toEqual(invoice);
    const rata = book.getWorksheet("Rincian BMHP")!;
    const unik: string[] = []; for (let n = 2; n <= rata.rowCount; n++) { const v = String(rata.getRow(n).getCell(2).value); if (!unik.includes(v)) unik.push(v); }
    expect(unik).toEqual(invoice);
  });
  it("cari item dan dokter diteruskan dari URL", async () => {
    await GET(new Request("http://x/u?dari=2026-11-01&sampai=2026-11-30&cari=kastrasi&dokter=dian&urut=nama"));
    expect(mock.panggilan[0][3]).toMatchObject({ cari: "kastrasi", dokter: "dian", urut: "nama" });
  });
  it("filter dari URL: vaksin ikut, hanya rugi, minimal %", async () => {
    mock.sumber.push(baris("5", "Rugi", 100000, [komp("Obat", 1, "1ML", 100000)]));
    const book = await muat(await GET(new Request("http://x/u?dari=2026-11-01&sampai=2026-11-30&min=50&vaksin=1&kelompok=rugi")));
    expect(mock.panggilan[0][3]).toMatchObject({ persenMin: 50, denganVaksin: true, kelompok: "rugi" });
    expect(book.getWorksheet("Per baris nota")!.rowCount).toBe(2);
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
