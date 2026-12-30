import ExcelJS from "exceljs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BomLapDokumen } from "@/lib/bahan-operasional-medis-laporan";

const state = vi.hoisted(() => ({ akses: {} as Record<string, unknown>, muat: [] as unknown[][], dokumen: [] as unknown[], jurnal: null as unknown[] | null }));
vi.mock("@/lib/bahan-operasional-medis-laporan-server", () => ({
  siapkanLaporanBom: async () => state.akses,
  muatLaporanBom: async (...a: unknown[]) => { state.muat.push(a); return { dokumen: state.dokumen, gudang: new Map([["g1", "Gudang Klinik"]]), jurnal: state.jurnal, galatJurnal: "" }; },
}));
import { GET } from "./route";

const U1 = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const I1 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const dok = (o: Partial<BomLapDokumen>): BomLapDokumen => ({
  id: "d1", no_dok: "PBO-2612-0001", branch_id: "b1", warehouse_id: "g1", tanggal: "2026-12-10", catatan: "=CMD()", total_nilai: 2000, beban_code: "740024", dibuat_oleh: U1,
  dibuat_nama: "Sinta", created_at: "2026-12-10T08:00:00Z", status: "aktif", batal_nama: null, batal_at: null, batal_alasan: null,
  lines: [{ item_id: I1, nama: "Sarung tangan", satuan: "pcs", qty: 10, qty_dasar: 10, nilai: 2000, kode: "SG-1", unit_dasar: "pcs" }], ...o,
});
const owner = () => ({ ok: true, role: "OWNER", lihatNilai: true, branches: [{ id: "b1", name: "Kamo Satu" }], setelan: { beban_code: "740024" }, supabase: {} });
const muat = async (res: Response) => { const b = new ExcelJS.Workbook(); await b.xlsx.load(Buffer.from(await res.arrayBuffer()) as unknown as ArrayBuffer); return b; };
const url = (q = "") => new Request(`http://x/laporan/bahan-operasional-medis/unduh?${q}`);

beforeEach(() => {
  state.akses = owner(); state.muat = [];
  state.dokumen = [dok({}), dok({ id: "d2", no_dok: "PBO-2612-0002", total_nilai: 700, status: "batal", batal_nama: "Reza", batal_alasan: "salah input", lines: [{ item_id: I1, nama: "Sarung tangan", satuan: "pcs", qty: 7, qty_dasar: 7, nilai: 700, kode: "SG-1", unit_dasar: "pcs" }] })];
  state.jurnal = [{ sumber: "bahan-ops-medis", debit: 2700, kredit: 0 }, { sumber: "bahan-ops-medis-batal", debit: 0, kredit: 700 }];
});

describe("unduh Excel Bahan Operasional Medis", () => {
  it("tanpa login 401, tanpa hak 403, peran ditolak 403 dan data tidak dibaca", async () => {
    state.akses = { ok: false, alasan: "login" }; expect((await GET(url())).status).toBe(401);
    state.akses = { ok: false, alasan: "akses" }; expect((await GET(url())).status).toBe(403);
    state.akses = { ok: false, alasan: "peran" }; expect((await GET(url())).status).toBe(403);
    expect(state.muat).toEqual([]);
  });
  it("Owner: nama berkas Bahan-Operasional-Medis-2026-12.xlsx, kolom sama dengan layar, status aktif menyembunyikan batal, rumus diberi petik", async () => {
    const res = await GET(url("dari=2026-12-01&sampai=2026-12-31&cabang=bukan-uuid"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain('filename="Bahan-Operasional-Medis-2026-12.xlsx"');
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect((state.muat[0][1] as Record<string, string>).cabang).toBe(""); // bukan cabang akses -> diabaikan
    const book = await muat(res);
    const r = book.getWorksheet("Rincian")!;
    expect((r.getRow(1).values as unknown[]).slice(1)).toEqual(["Tanggal pakai", "No. dokumen", "Cabang", "Gudang", "Barang", "Kode", "Jumlah", "Satuan", "HPP satuan (Rp)", "Nilai biaya (Rp)", "Pembuat", "Waktu dicatat", "Catatan", "Status", "Dibatalkan oleh", "Alasan batal"]);
    expect(r.rowCount).toBe(2);
    expect(r.getRow(2).getCell(2).value).toBe("PBO-2612-0001");
    expect(r.getRow(2).getCell(7).value).toBe(10);
    expect(r.getRow(2).getCell(9).value).toBe(200);
    expect(r.getRow(2).getCell(10).value).toBe(2000);
    expect(String(r.getRow(2).getCell(13).value)).toBe("'=CMD()");
    expect(book.worksheets.map((w) => w.name)).toEqual(["Rincian", "Rekap per barang", "Rekap per cabang", "Ringkasan"]);
    const rb = book.getWorksheet("Rekap per barang")!;
    expect(rb.getRow(2).getCell(5).value).toBe(2000);
    expect(rb.getRow(3).getCell(1).value).toBe("Total");
    const ring = book.getWorksheet("Ringkasan")!;
    const teks = (ring.getSheetValues() as unknown[][]).filter(Boolean).map((v) => v.slice(1).join(" | "));
    expect(teks.some((t) => t.startsWith("Selisih dokumen - jurnal (Rp) | 0"))).toBe(true);
  });
  it("status semua memuat baris batal dengan alasan; total di rekap tetap aktif saja", async () => {
    const book = await muat(await GET(url("dari=2026-12-01&sampai=2026-12-31&status=semua")));
    const r = book.getWorksheet("Rincian")!;
    expect(r.rowCount).toBe(3);
    expect(r.getRow(3).getCell(14).value).toBe("Batal");
    expect(r.getRow(3).getCell(16).value).toBe("salah input");
    expect(book.getWorksheet("Rekap per barang")!.getRow(2).getCell(5).value).toBe(2000);
  });
  it("Staf/Dokter: tidak ada kolom HPP/nilai, tidak ada angka rupiah di rekap maupun ringkasan, jurnal tidak diminta", async () => {
    state.akses = { ...owner(), role: "STAFF", lihatNilai: false };
    state.jurnal = null;
    const res = await GET(url("dari=2026-12-01&sampai=2026-12-31&status=semua"));
    expect(state.muat[0][3]).toBe(false);
    const book = await muat(res);
    const kolom = (book.getWorksheet("Rincian")!.getRow(1).values as unknown[]).slice(1) as string[];
    expect(kolom).toHaveLength(14);
    expect(kolom.join("|")).not.toMatch(/HPP|Nilai biaya/);
    const semuaSel: string[] = [];
    book.eachSheet((w) => w.eachRow((row) => (row.values as unknown[]).slice(1).forEach((v) => semuaSel.push(String(v)))));
    expect(semuaSel).not.toContain("2000");
    expect(semuaSel).not.toContain("200");
    expect(semuaSel.join("|")).not.toMatch(/Rp\)|jurnal/i);
    expect(book.getWorksheet("Rekap per barang")!.getRow(1).cellCount).toBe(4);
  });
  it("nama berkas rentang bebas = dari_sd_sampai", async () => {
    const res = await GET(url("dari=2026-12-05&sampai=2026-12-15"));
    expect(res.headers.get("content-disposition")).toContain("Bahan-Operasional-Medis-2026-12-05_sd_2026-12-15.xlsx");
  });
});
