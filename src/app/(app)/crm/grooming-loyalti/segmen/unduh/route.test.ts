// Rute unduh Segmen Grooming: hak diputuskan database (403 tanpa berkas dan tanpa isi galat), validasi sebelum RPC, sel tanpa rumus, tidak bocor.
import { beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";

const rpc = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc }) }));

import { GET } from "./route";

const CAB = "b0000000-0000-4000-8000-000000000002";
const baris = (o: Record<string, unknown> = {}) => ({
  id: "c1", nama: "Rina", hp: "081200000005", stempel: 4, sisa: 1, berhak: false, kartu_mulai: "2026-11-01", kartu_berakhir: "2027-04-30", hampir_kedaluwarsa: false, terakhir_grooming: "2026-12-01",
  cabang_id: CAB, cabang: "Petshop Dua", unit: "klinik", pernah: true, aktif: true, nota_petshop: 0, nota_klinik: 4, belanja_petshop_90: 0, belanja_klinik_90: 300000, anjing: 1, kucing: 0, ...o,
});
const jawab = (rows: Record<string, unknown>[] = [baris()], o: Record<string, unknown> = {}) => ({
  hari: "2026-12-08", ambang: 6, kedaluwarsa_hari: 180, program_aktif: false, peran: "OWNER", nomor_penuh: true,
  ringkasan: { pelanggan_semua: 10, pelanggan_aktif: 5, belum_pernah_aktif: 3, belum_pernah_semua: 8, pct_belum_aktif: 60, pct_belum_semua: 80, unit: { petshop: { aktif: 1, belum_pernah: 1, pct: 100 }, klinik: { aktif: 3, belum_pernah: 1, pct: 33.3 }, keduanya: { aktif: 1, belum_pernah: 1, pct: 100 } },
    stempel: { s1: 0, s2: 0, s3: 0, s4: 1, s5_atau_lebih: 0 }, tinggal_1: 1, tinggal_2: 0, tinggal_3: 0, berhak: 0, hampir_kedaluwarsa: 0, aktif_punya_anjing: 1, belum_pernah_punya_anjing: 0, belum_pernah_belanja_3x: 0 },
  per_cabang: [{ cabang_id: CAB, cabang: "Petshop Dua", cabang_kode: "P2", pelanggan_aktif: 5, belum_pernah: 3, pct_belum: 60, berhak: 0, tinggal_1_sampai_3: 1 }],
  total: rows.length, halaman: 1, per: 20000, baris: rows, ...o,
});
const minta = (qs: string) => GET(new Request(`http://x/crm/grooming-loyalti/segmen/unduh?${qs}`));

beforeEach(() => rpc.mockReset());

describe("GET unduh segmen grooming", () => {
  it("format salah = 400 TANPA memanggil RPC", async () => {
    expect((await minta("format=pdf")).status).toBe(400);
    expect((await minta("")).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("42501 dari database (Finance, staf, Admin Online, tanpa login) = 403 tanpa berkas dan tanpa teks galat database", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "LG_AKSES_UNDUH: SECRET-DETAIL" } });
    const r = await minta("format=xlsx");
    expect(r.status).toBe(403);
    expect(r.headers.get("Content-Disposition")).toBeNull();
    const teks = await r.text();
    expect(teks).not.toContain("SECRET-DETAIL"); expect(teks).toContain("Owner, Admin, dan Admin Umum");
  });
  it("pagar kedua: jawaban tanpa nomor lengkap (Finance) tidak pernah dijadikan berkas walau database menjawab", async () => {
    rpc.mockResolvedValue({ data: jawab([baris({ hp: "••••0005" })], { nomor_penuh: false, peran: "FINANCE" }), error: null });
    const r = await minta("format=csv");
    expect(r.status).toBe(403);
    expect(await r.text()).not.toContain("0005");
  });
  it("galat lain dipetakan: fungsi belum ada 503, parameter 400, sisanya 500; teks mentah tidak bocor", async () => {
    for (const [e, s] of [[{ code: "PGRST202", message: "SECRET-A" }, 503], [{ code: "P0001", message: "LG_SEGMEN_PARAM: SECRET-B" }, 400], [{ code: "XX000", message: "SECRET-C" }, 500]] as const) {
      rpc.mockResolvedValue({ data: null, error: e });
      const r = await minta("format=csv");
      expect(r.status).toBe(s); expect(await r.text()).not.toContain("SECRET");
    }
    rpc.mockResolvedValue({ data: { aneh: true }, error: null });
    expect((await minta("format=csv")).status).toBe(500);
  });
  it("saringan dari alamat diteruskan ke RPC dengan p_ekspor=true, halaman 1; nilai asing jatuh ke bawaan", async () => {
    rpc.mockResolvedValue({ data: jawab(), error: null });
    await minta(`format=csv&segmen=tinggal_2&cabang=${CAB}&unit=klinik&anjing=ya&cari=Rina&urut=nama&hal=9`);
    expect(rpc).toHaveBeenCalledWith("loyalti_grooming_segmen", { p_segmen: "tinggal_2", p_cabang: CAB, p_unit: "klinik", p_anjing: true, p_cari: "Rina", p_urut: "nama", p_halaman: 1, p_per: 50, p_ekspor: true });
    rpc.mockClear(); await minta("format=csv&segmen=hack&cabang=x&unit=y");
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_segmen: "semua", p_cabang: null, p_unit: null, p_ekspor: true });
  });
  it("CSV: header kolom, nomor penuh, sel teks diawali = + - @ diamankan, angka tetap angka, tanpa cache", async () => {
    const jahat = ["=HYPERLINK(\"x\")", "+1+1", "-2+3", "@SUM(1)"];
    rpc.mockResolvedValue({ data: jawab(jahat.map((n, i) => baris({ id: `c${i}`, nama: n }))), error: null });
    const r = await minta("format=csv");
    expect(r.status).toBe(200);
    expect(r.headers.get("Content-Type")).toContain("text/csv");
    expect(r.headers.get("Content-Disposition")).toBe('attachment; filename="segmen-grooming-2026-12-08.csv"');
    expect(r.headers.get("Cache-Control")).toBe("private, no-store");
    expect(r.headers.get("X-Content-Type-Options")).toBe("nosniff");
    const csv = await r.text();
    expect(csv.split("\r\n")[0]).toContain("\"Nama\",\"No HP\",\"Status\"");
    expect(csv).toContain("081200000005");
    for (const n of jahat) expect(csv).toContain(`"'${n.replaceAll('"', '""')}"`);
    expect(csv).toContain(',"4","1",');   // reportCsv mengutip semua sel; teks diamankan, bukan angka diubah
  });
  it("XLSX: dua lembar, sel teks tanpa rumus, angka bertipe angka, filter otomatis, lembar keterangan memuat batas data dan peringatan nomor HP", async () => {
    rpc.mockResolvedValue({ data: jawab([baris({ nama: "=cmd|' /C calc'!A0" }), baris({ id: "c2", nama: "Budi", stempel: 0, sisa: 5, pernah: false, unit: "petshop", cabang: null, terakhir_grooming: null })]), error: null });
    const r = await minta("format=xlsx&segmen=belum_pernah&cari=Bu");
    expect(r.status).toBe(200);
    expect(r.headers.get("Content-Type")).toContain("spreadsheetml.sheet");
    const book = new ExcelJS.Workbook(); await book.xlsx.load(Buffer.from(await r.arrayBuffer()) as never);
    expect(book.worksheets.map((w) => w.name)).toEqual(["Segmen", "Keterangan"]);
    const s = book.getWorksheet("Segmen")!;
    expect(s.getRow(1).values).toContain("Sisa menuju gratis");
    expect(s.rowCount).toBe(3);
    const nama = s.getCell("A2").value;
    expect(typeof nama).toBe("string"); expect(String(nama).startsWith("'=")).toBe(true);
    expect(s.getCell("D2").value).toBe(4); expect(s.getCell("E2").value).toBe(1); expect(typeof s.getCell("O2").value).toBe("number");
    expect(s.getCell("C3").value).toBe("Belum pernah grooming");
    const info = book.getWorksheet("Keterangan")!.getSheetValues().flat().map(String).join("|");
    expect(info).toContain("Belum pernah grooming; nama memuat \"Bu\""); expect(info).toContain("31 Okt 2026"); expect(info).toContain("nomor HP lengkap");
    for (const w of book.worksheets) w.eachRow((row) => row.eachCell((c) => { expect(typeof c.value === "object" && c.value && "formula" in (c.value as object)).toBeFalsy(); }));
  });
});
