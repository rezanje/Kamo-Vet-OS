import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import {
  bacaBerkasTransfer, bacaCsvTransfer, bacaNominal, buatTemplateTransferCsv, buatTemplateTransferXlsx, cocokkanRekening, hashBerkas,
  headerTransfer, kunciPermintaan, MAKS_BARIS_TRANSFER, periksaBaris, type BarisMentah, type KonteksPemeriksaan, type RekeningImpor,
} from "../transfer-impor";

const rek = (id: string, nama: string, kode: string, extra: Partial<RekeningImpor> = {}): RekeningImpor =>
  ({ id, nama, coa_code: kode, jenis: "Bank", no_rekening: null, branch_id: null, cabang: null, is_active: true, ...extra });
const DAFTAR: RekeningImpor[] = [
  rek("a", "Bank BCA Toko (1740260461)", "120001"),
  rek("b", "Bank BCA Gudang (4270242486)", "120003"),
  rek("c", "Kas Kecil", "110003", { jenis: "Kas" }),
  rek("d", "Kas Toko CMS", "110006", { jenis: "Kas", branch_id: "br-cms", cabang: "Ciomas" }),
  rek("x", "Rekening Lama", "120099", { is_active: false }),
  rek("k1", "Kas Sama", "110090"), rek("k2", "kas  sama", "110091"),
];
const ctx = (extra: Partial<KonteksPemeriksaan> = {}): KonteksPemeriksaan => ({
  rekening: DAFTAR, hariIni: "2026-12-03", ditutupSampai: "2026-10-31", sudahAda: [], cabangBoleh: () => null, ...extra,
});
const mentah = (extra: Partial<BarisMentah> = {}): BarisMentah => ({
  baris: 2, tanggal: "2026-12-01", asal: "Bank BCA Toko", tujuan: "120003", nominal: "1.500.000", keterangan: "Setor", referensi: "", biaya: "", selError: [], ...extra,
});

describe("bacaNominal", () => {
  it.each([
    ["1.234.567,89", 1234567.89], ["1234567.89", 1234567.89], ["1,234,567.89", 1234567.89], ["1234567,89", 1234567.89],
    ["1500000", 1500000], ["1.500.000", 1500000], ["1,500,000", 1500000], ["Rp 1.500.000", 1500000], ["Rp. 2.000", 2000],
    ["1.234", 1234], ["1,234", 1234], ["1.5", 1.5], ["0,5", 0.5], [1500000, 1500000], [1234567.89, 1234567.89],
  ])("reads %s", (input, expected) => {
    const r = bacaNominal(input);
    expect("nilai" in r && r.nilai).toBe(expected);
  });
  it("reports the interpretation when a separator is used", () => {
    const r = bacaNominal("1.234");
    expect(r).toMatchObject({ nilai: 1234 });
    expect("catatan" in r && r.catatan).toContain("dibaca Rp 1.234");
    expect("catatan" in (bacaNominal("1500000") as object) && (bacaNominal("1500000") as { catatan: string | null }).catatan).toBeNull();
  });
  it.each(["", "abc", "-5", "1.2.3", "1.234.56", "1,2,34", "12345.678", "1.234,567", "1,234.5,6", "Rp", "1.", "12e3", "(100)"])("rejects %j", (input) => {
    expect(bacaNominal(input)).toHaveProperty("error");
  });
  it("rejects more than 2 decimals and non-finite numbers", () => {
    expect(bacaNominal(10.123)).toHaveProperty("error");
    expect(bacaNominal(Number.NaN)).toHaveProperty("error");
  });
});

describe("cocokkanRekening", () => {
  it("matches code, exact name (case/space-insensitive), name without account number and the account number", () => {
    for (const q of ["120001", " bank bca toko (1740260461) ", "Bank BCA Toko", "1740260461"]) expect(cocokkanRekening(q, DAFTAR)).toMatchObject({ rekening: { id: "a" } });
  });
  it("rejects unknown, inactive and ambiguous", () => {
    expect(cocokkanRekening("BCA Nowhere", DAFTAR)).toHaveProperty("error");
    expect((cocokkanRekening("Rekening Lama", DAFTAR) as { error: string }).error).toContain("tidak aktif");
    expect((cocokkanRekening("Kas Sama", DAFTAR) as { error: string }).error).toContain("ambigu");
    expect(cocokkanRekening("", DAFTAR)).toHaveProperty("error");
  });
});

describe("periksaBaris", () => {
  it("accepts a valid row and resolves accounts, branches and amount", () => {
    const [r] = periksaBaris([mentah()], ctx());
    expect(r.errors).toEqual([]);
    expect(r).toMatchObject({ tanggal: "2026-12-01", asalId: "a", tujuanId: "b", nominal: 1500000, biaya: 0, antarCabang: false });
    expect(r.notes[0]).toContain("dibaca Rp 1.500.000");
  });
  it.each([
    ["2026-12-04", "masa depan"], ["03/12/2027", "masa depan"], ["2026-10-31", "ditutup"], ["2026-02-30", "tidak valid"], ["kemarin", "tidak valid"], ["", "kosong"],
  ])("rejects date %j", (tanggal, pesan) => {
    expect(periksaBaris([mentah({ tanggal })], ctx())[0].errors.join(" ")).toContain(pesan);
  });
  it("accepts DD/MM/YYYY, Excel dates and serial numbers", () => {
    expect(periksaBaris([mentah({ tanggal: "03/12/2026" })], ctx())[0].tanggal).toBe("2026-12-03");
    expect(periksaBaris([mentah({ tanggal: new Date(Date.UTC(2026, 11, 2)) })], ctx())[0].tanggal).toBe("2026-12-02");
    expect(periksaBaris([mentah({ tanggal: 46358 })], ctx())[0].tanggal).toBe("2026-12-02");
  });
  it("rejects same source and destination, unknown/inactive/ambiguous accounts", () => {
    expect(periksaBaris([mentah({ asal: "120001", tujuan: "Bank BCA Toko" })], ctx())[0].errors).toContain("Rekening asal dan tujuan tidak boleh sama.");
    expect(periksaBaris([mentah({ asal: "Tidak ada" })], ctx())[0].errors[0]).toContain("tidak ditemukan");
    expect(periksaBaris([mentah({ tujuan: "Rekening Lama" })], ctx())[0].errors[0]).toContain("tidak aktif");
    expect(periksaBaris([mentah({ tujuan: "Kas Sama" })], ctx())[0].errors[0]).toContain("ambigu");
  });
  it.each(["0", "-1", "abc", "", "1.2.3"])("rejects nominal %j", (nominal) => {
    expect(periksaBaris([mentah({ nominal })], ctx())[0].errors.length).toBeGreaterThan(0);
  });
  it("rejects nominal above the ledger ceiling and Excel error cells", () => {
    expect(periksaBaris([mentah({ nominal: 2e12 })], ctx())[0].errors).toContain("Nominal terlalu besar.");
    expect(periksaBaris([mentah({ selError: ["Nominal: sel berisi error Excel #N/A"] })], ctx())[0].errors[0]).toContain("#N/A");
  });
  it("reads optional admin fee and rejects a bad one", () => {
    expect(periksaBaris([mentah({ biaya: "6.500" })], ctx())[0].biaya).toBe(6500);
    expect(periksaBaris([mentah({ biaya: "x" })], ctx())[0].errors[0]).toContain("Biaya admin");
  });
  it("flags branch access problems from the shared guard and marks inter-branch transfers", () => {
    const [ok] = periksaBaris([mentah({ asal: "Kas Toko CMS", tujuan: "Kas Kecil" })], ctx());
    expect(ok.antarCabang).toBe(true);
    const [bad] = periksaBaris([mentah({ asal: "Kas Toko CMS", tujuan: "Kas Kecil" })], ctx({ cabangBoleh: (id) => (id === "br-cms" ? "tidak ada akses." : null) }));
    expect(bad.errors.join(" ")).toContain("tidak ada akses");
  });
  it("limits reference + description to 1000 characters", () => {
    expect(periksaBaris([mentah({ keterangan: "x".repeat(995), referensi: "ABCDEF" })], ctx())[0].errors.join(" ")).toContain("1.000");
  });
  it("warns about duplicates inside the file and against already posted transfers, without blocking", () => {
    const rows = periksaBaris([mentah({ baris: 2 }), mentah({ baris: 3 }), mentah({ baris: 4, nominal: "2.000.000" })],
      ctx({ sudahAda: [{ no_transfer: "TF.2026.12.00001", tanggal: "2026-12-01", from_account_id: "a", to_account_id: "b", jumlah: 2000000 }] }));
    expect(rows[0].warnings[0]).toContain("baris 3");
    expect(rows[1].warnings[0]).toContain("baris 2");
    expect(rows[2].warnings.join(" ")).toContain("TF.2026.12.00001");
    expect(rows.every((r) => r.errors.length === 0)).toBe(true);
  });
});

describe("kunci idempotensi dan header", () => {
  const [r] = periksaBaris([mentah()], ctx());
  it("is stable for the same file/row and changes with file, row or content", () => {
    const h = hashBerkas(new TextEncoder().encode("a"));
    expect(kunciPermintaan(h, r)).toBe(kunciPermintaan(h, { ...r }));
    expect(kunciPermintaan(h, r).length).toBeLessThanOrEqual(120);
    expect(kunciPermintaan(h, r)).not.toBe(kunciPermintaan(hashBerkas(new TextEncoder().encode("b")), r));
    expect(kunciPermintaan(h, r)).not.toBe(kunciPermintaan(h, { ...r, baris: 3 }));
    expect(kunciPermintaan(h, r)).not.toBe(kunciPermintaan(h, { ...r, nominal: 1 }));
  });
  it("builds the same header shape as the transfer form, branch following each account", () => {
    const [c] = periksaBaris([mentah({ asal: "Kas Toko CMS", tujuan: "Kas Kecil", referensi: "BK-1" })], ctx());
    expect(headerTransfer(c)).toEqual({
      tanggal: "2026-12-01", from_account_id: "d", to_account_id: "c", jumlah: 1500000, biaya_admin: 0,
      branch_id: "br-cms", to_branch_id: null, keterangan: "Setor (Ref: BK-1)",
    });
  });
});

describe("pembacaan berkas", () => {
  const csv = (isi: string) => bacaCsvTransfer(isi);
  it("reads semicolon and comma CSV with BOM, header aliases and skips blank rows", () => {
    const a = csv("\uFEFFTanggal;Rekening Asal;Rekening Tujuan;Nominal;Keterangan\r\n2026-12-01;BCA;Kas;1.000.000;ok\r\n;;;;\r\n03/12/2026;A;B;2000;\r\n");
    expect(a.errors).toEqual([]);
    expect(a.rows.map((r) => [r.baris, r.asal, r.nominal])).toEqual([[2, "BCA", "1.000.000"], [4, "A", "2000"]]);
    const b = csv("tgl,dari,ke,jumlah,catatan,ref\n2026-12-01,\"BCA, Toko\",Kas,5,x,R1");
    expect(b.rows[0]).toMatchObject({ asal: "BCA, Toko", tujuan: "Kas", referensi: "R1", keterangan: "x" });
  });
  it("reports missing required columns, empty and oversize files", () => {
    expect(csv("Tanggal;Nominal\n1;2").errors[0]).toContain("Rekening Asal");
    expect(csv("").errors).toEqual(["Berkas kosong."]);
    expect(csv("Tanggal;Rekening Asal;Rekening Tujuan;Nominal\n").errors[0]).toContain("belum berisi");
    const banyak = Array.from({ length: MAKS_BARIS_TRANSFER + 1 }, (_, i) => `2026-12-01;A;B;${i + 1}`).join("\n");
    expect(csv("Tanggal;Rekening Asal;Rekening Tujuan;Nominal\n" + banyak).errors[0]).toContain("Maksimal 200");
    const pas = Array.from({ length: MAKS_BARIS_TRANSFER }, (_, i) => `2026-12-01;A;B;${i + 1}`).join("\n");
    expect(csv("Tanggal;Rekening Asal;Rekening Tujuan;Nominal\n" + pas).rows).toHaveLength(MAKS_BARIS_TRANSFER);
  });
  it("round-trips the generated xlsx template (headers + accounts sheet) and reads filled xlsx cells", async () => {
    const tpl = await buatTemplateTransferXlsx(DAFTAR);
    const book = new ExcelJS.Workbook(); await book.xlsx.load(Buffer.from(tpl) as never);
    expect(book.worksheets.map((s) => s.name)).toEqual(["Transfer", "Daftar rekening", "Petunjuk"]);
    expect(book.getWorksheet("Transfer")!.getRow(1).values).toEqual([undefined, "Tanggal", "Rekening Asal", "Rekening Tujuan", "Nominal", "Keterangan", "Nomor Referensi", "Biaya Admin"]);
    expect(book.getWorksheet("Transfer")!.rowCount).toBe(1);
    const daftar = book.getWorksheet("Daftar rekening")!;
    expect(daftar.rowCount).toBe(1 + DAFTAR.filter((r) => r.is_active).length);
    expect(JSON.stringify(daftar.getSheetValues())).not.toContain("Rekening Lama");
    const sheet = book.getWorksheet("Transfer")!;
    sheet.addRow([new Date(Date.UTC(2026, 11, 1)), "Bank BCA Toko", "120003", 1234567.89, "Setor", "R-9", 6500]);
    sheet.addRow(["", "", "", "", "", "", ""]);
    sheet.addRow(["02/12/2026", "Kas Kecil", "Bank BCA Toko", "1.500.000", "", "", ""]);
    const bytes = new Uint8Array(await book.xlsx.writeBuffer());
    const r = await bacaBerkasTransfer(bytes, "isi.xlsx");
    expect(r.errors).toEqual([]);
    expect(r.rows).toHaveLength(2);
    expect(periksaBaris(r.rows, ctx()).map((x) => [x.errors.length, x.nominal, x.biaya, x.tanggal])).toEqual([[0, 1234567.89, 6500, "2026-12-01"], [0, 1500000, 0, "2026-12-02"]]);
  });
  it("rejects wrong extensions and mismatched content", async () => {
    expect((await bacaBerkasTransfer(new Uint8Array([1, 2]), "a.pdf")).errors[0]).toContain(".xlsx");
    expect((await bacaBerkasTransfer(new Uint8Array([1, 2, 3]), "a.xlsx")).errors[0]).toContain("tidak valid");
    expect((await bacaBerkasTransfer(new Uint8Array([0x50, 0x4b, 3]), "a.csv")).errors[0]).toContain("Excel");
    expect((await bacaBerkasTransfer(new Uint8Array([0x50, 0x4b, 3, 4]), "a.xlsx")).errors[0]).toContain("dapat dibaca");
    expect((await bacaBerkasTransfer(new Uint8Array(0), "a.csv")).errors[0]).toBe("Berkas kosong.");
  });
  it("csv template is a header-only, Excel-friendly file", () => {
    expect(buatTemplateTransferCsv()).toBe("\uFEFFTanggal;Rekening Asal;Rekening Tujuan;Nominal;Keterangan;Nomor Referensi;Biaya Admin\r\n");
  });
});
