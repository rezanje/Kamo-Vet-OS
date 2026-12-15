// SEMUA berkas di sini SINTETIS (dibuat di dalam tes). Nama kolom Shopee Income yang asli BELUM terverifikasi
// (belum ada berkas nyata); alias ada di src/lib/shopee-pencairan-kolom.ts — tambah satu baris bila nama aslinya beda.
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { bacaPencairanShopeeXlsx } from "../shopee-pencairan";

type Sel = string | number | Date | null;
async function xlsx(sheets: { nama: string; baris: Sel[][] }[]): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  for (const s of sheets) { const ws = wb.addWorksheet(s.nama); for (const r of s.baris) ws.addRow(r); }
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
const HEAD = ["No. Pesanan", "Username (Pembeli)", "Tanggal Dana Dilepaskan", "Biaya Administrasi", "Biaya Layanan", "Total Penghasilan"];

describe("bacaPencairanShopeeXlsx (berkas SINTETIS)", () => {
  it("membaca sheet Income setelah baris judul/ringkasan, melewati baris total", async () => {
    const f = await xlsx([
      { nama: "Summary", baris: [["Ringkasan"], ["Total", 999]] },
      { nama: "Income", baris: [
        ["Laporan Penghasilan Shopee (SINTETIS)"], [],
        ["Periode", "01-12-2026 s/d 15-12-2026"],
        HEAD,
        ["SHP0001", "budi", "2026-12-10", 1000, 500, 8500],
        ["SHP0002", "ani", "10-12-2026", "2.000", "1.000", "17.000"],
        ["Total", "", "", 3000, 1500, 25500],
      ] },
    ]);
    const r = await bacaPencairanShopeeXlsx(f);
    expect(r.error).toBeNull();
    expect(r.baris.map(b => [b.orderNo, b.tanggalDana, b.dana, b.potonganFile, b.galat])).toEqual([
      ["SHP0001", "2026-12-10", 8500, 1500, null],
      ["SHP0002", "2026-12-10", 17000, 3000, null],
    ]);
    expect(r.dilewati).toBe(1);
    expect(r.sheet).toBe("Income");
  });

  it("alias Inggris dan huruf besar/kecil/spasi tidak berpengaruh", async () => {
    const f = await xlsx([{ nama: "Sheet1", baris: [
      ["  ORDER   ID ", "Payout Completed Date", "Total Released Amount (Rp)"],
      ["SHP0003", "2026-12-11", 5000],
    ] }]);
    const r = await bacaPencairanShopeeXlsx(f);
    expect(r.error).toBeNull();
    expect(r.baris[0]).toMatchObject({ orderNo: "SHP0003", tanggalDana: "2026-12-11", dana: 5000, potonganFile: null });
  });

  it("tanggal berupa sel tanggal Excel", async () => {
    const f = await xlsx([{ nama: "Income", baris: [HEAD, ["SHP0004", "x", new Date(Date.UTC(2026, 11, 12)), 0, 0, 1000]] }]);
    const r = await bacaPencairanShopeeXlsx(f);
    expect(r.baris[0].tanggalDana).toBe("2026-12-12");
  });

  it("header tidak dikenali -> galat 'kolom tidak dikenali' memuat header yang ditemukan", async () => {
    const f = await xlsx([{ nama: "Income", baris: [["Kolom A", "Kolom B", "Kolom C"], ["1", "2", "3"]] }]);
    const r = await bacaPencairanShopeeXlsx(f);
    expect(r.baris).toEqual([]);
    expect(r.error).toMatch(/kolom tidak dikenali/i);
    expect(r.kolomDitemukan).toEqual(expect.arrayContaining(["Kolom A", "Kolom B", "Kolom C"]));
  });

  it("kolom dana tidak ada -> kolom tidak dikenali, menyebut kolom yang hilang", async () => {
    const f = await xlsx([{ nama: "Income", baris: [["No. Pesanan", "Tanggal Dana Dilepaskan", "Hal Lain"], ["SHP0005", "2026-12-10", 1]] }]);
    const r = await bacaPencairanShopeeXlsx(f);
    expect(r.error).toMatch(/kolom tidak dikenali/i);
    expect(r.error).toMatch(/dana diterima/i);
    expect(r.kolomDitemukan).toContain("Hal Lain");
  });

  it("nomor pesanan ganda tetap dibaca dua kali dan ditandai di daftar ganda", async () => {
    const f = await xlsx([{ nama: "Income", baris: [HEAD, ["SHP0006", "a", "2026-12-10", 0, 0, 1000], ["SHP0006", "a", "2026-12-10", 0, 0, 1000], ["SHP0007", "b", "2026-12-10", 0, 0, 500]] }]);
    const r = await bacaPencairanShopeeXlsx(f);
    expect(r.baris).toHaveLength(3);
    expect(r.ganda).toEqual(["SHP0006"]);
  });

  it("angka ambigu/teks dan tanggal rusak ditandai galat per baris, bukan ditebak", async () => {
    const f = await xlsx([{ nama: "Income", baris: [HEAD,
      ["SHP0008", "a", "2026-12-10", 0, 0, "1,000"],
      ["SHP0009", "a", "bukan tanggal", 0, 0, 1000],
      ["SHP0010", "a", "2026-12-10", 0, 0, null],
    ] }]);
    const r = await bacaPencairanShopeeXlsx(f);
    expect(r.baris.map(b => b.galat).every(g => !!g)).toBe(true);
    expect(r.baris[0].galat).toMatch(/dana/i);
    expect(r.baris[1].galat).toMatch(/tanggal/i);
  });

  it("berkas bukan xlsx / kosong -> galat jelas", async () => {
    const r = await bacaPencairanShopeeXlsx(new Uint8Array([1, 2, 3]));
    expect(r.error).toBeTruthy();
    expect(r.baris).toEqual([]);
  });
});
