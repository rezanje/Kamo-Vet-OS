// Unduhan Pipeline Follow-up: hak diputuskan database (followup_ekspor), validasi sebelum RPC, sel tanpa rumus, header privat.
import { beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";

const rpc = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc }) }));
import { GET } from "./route";

const CAB = "b0000000-0000-4000-8000-000000000004";
const baris = (o: Record<string, unknown> = {}) => ({ cabang: "Ciawi", segmen: "G5a", segmen_nama: "Grooming telat", nama: "Rina", hp: "081200000005", hewan: "Doby", status: "Ditugaskan", kelompok: "kerja", petugas: "Admin Ciawi", jatuh_tempo: "2026-12-14", jumlah_kontak: 0, kontak_terakhir: null, ...o });
const minta = (qs: string) => GET(new Request(`http://x/crm/pipeline-follow-up/unduh?${qs}`));
beforeEach(() => { rpc.mockReset(); });

describe("GET unduh pipeline follow-up", () => {
  it("format/cabang/segmen tidak sah = 400 TANPA memanggil RPC", async () => {
    expect((await minta("format=pdf")).status).toBe(400); expect((await minta("")).status).toBe(400);
    expect((await minta("format=csv&cabang=x")).status).toBe(400); expect((await minta("format=csv&segmen=G1;drop")).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("petugas cabang / Finance: database menolak -> 403, tanpa berkas dan tanpa isi", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "FU_AKSES: hanya Owner dan Admin Umum" } });
    const r = await minta("format=csv");
    expect(r.status).toBe(403); expect(r.headers.get("content-type")).toContain("application/json");
    expect(await r.text()).not.toMatch(/0812|Rina/);
  });
  it("CSV: BOM, header privat, rumus diamankan, argumen diteruskan; hanya jawaban database", async () => {
    rpc.mockResolvedValue({ data: { nomor_penuh: false, jumlah: 1, baris: [baris({ nama: "=HYPERLINK(\"x\")", hp: "••••0005" })] }, error: null });
    const r = await minta(`format=csv&cabang=${CAB}&segmen=G5a&status=Dihubungi`);
    expect(rpc).toHaveBeenCalledWith("followup_ekspor", { p_cabang: CAB, p_segmen: "G5a", p_status: "Dihubungi" });
    expect(r.status).toBe(200); expect(r.headers.get("cache-control")).toBe("private, no-store"); expect(r.headers.get("content-disposition")).toMatch(/\.csv"$/);
    const buf = new Uint8Array(await r.clone().arrayBuffer());
    expect([...buf.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const t = await r.text();
 expect(t).toContain("\"'=HYPERLINK(\"\"x\"\")\""); expect(t).toContain("••••0005");
  });
  it("Excel: lembar Daftar + Keterangan; nomor tersamar dinyatakan di Keterangan", async () => {
    rpc.mockResolvedValue({ data: { nomor_penuh: false, jumlah: 1, baris: [baris({ hp: "••••0005" })] }, error: null });
    const r = await minta("format=xlsx");
    expect(r.status).toBe(200);
    const book = new ExcelJS.Workbook(); await book.xlsx.load(await r.arrayBuffer());
    expect(book.getWorksheet("Daftar")!.getRow(2).getCell(5).value).toBe("••••0005");
    expect(JSON.stringify(book.getWorksheet("Keterangan")!.getSheetValues())).toContain("Tersamar");
  });
  it("jawaban database tidak valid: 500", async () => {
    rpc.mockResolvedValue({ data: { nope: 1 }, error: null });
    expect((await minta("format=csv")).status).toBe(500);
  });
  it("galat tak terduga: 500 tanpa membocorkan pesan internal", async () => {
    rpc.mockImplementation(async () => { await Promise.resolve(); return Promise.reject(new Error("rahasia internal")); });
    const r = await minta("format=csv");
    expect(r.status).toBe(500); expect(await r.text()).not.toContain("rahasia");
  });
});
