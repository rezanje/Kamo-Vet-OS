import ExcelJS from "exceljs";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import {
  bacaBerkasTransfer, bacaCsvTransfer, bacaNominal, buatTemplateTransferCsv, buatTemplateTransferXlsx, cocokkanRekening, hashBerkas,
  cocokkanCabang, headerTransfer, isiKunci, kunciPermintaan, labelRekening, MAKS_BARIS_TRANSFER, periksaBaris, type BarisMentah, type CabangImpor, type KonteksPemeriksaan, type RekeningImpor,
} from "../transfer-impor";


/** Aturan data validation apa adanya dari XML sheet pertama (yang dibaca Excel), bukan dari model exceljs. */
async function bacaValidasiXlsx(bytes: Uint8Array): Promise<{ sqref: string; type: string; operator: string | null; formula1: string; allowBlank: boolean; errorStyle: string | null }[]> {
  const zip = await JSZip.loadAsync(bytes);
  const xml = await zip.file("xl/worksheets/sheet1.xml")!.async("string");
  const hasil: { sqref: string; type: string; operator: string | null; formula1: string; allowBlank: boolean; errorStyle: string | null }[] = [];
  for (const m of xml.matchAll(/<dataValidation ([^>]*)>(.*?)<\/dataValidation>/g)) {
    const a = (n: string) => new RegExp(`${n}="([^"]*)"`).exec(m[1])?.[1] ?? null;
    const dekode = (t: string) => t.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
    hasil.push({ sqref: a("sqref")!, type: a("type")!, operator: a("operator"), formula1: dekode(/<formula1>(.*?)<\/formula1>/.exec(m[2])?.[1] ?? ""), allowBlank: a("allowBlank") === "1", errorStyle: a("errorStyle") });
  }
  return hasil;
}

const rek = (id: string, nama: string, kode: string, extra: Partial<RekeningImpor> = {}): RekeningImpor =>
  ({ id, nama, coa_code: kode, jenis: "Bank", no_rekening: null, branch_id: null, cabang: null, is_active: true, ...extra });
const DAFTAR: RekeningImpor[] = [
  rek("a", "Bank BCA Toko (1740260461)", "120001"),
  rek("b", "Bank BCA Gudang (4270242486)", "120003"),
  rek("c", "Kas Kecil", "110003", { jenis: "Kas" }),
  rek("d", "Kas Toko CMS", "110006", { jenis: "Kas", branch_id: "br-cms", cabang: "Ciomas" }),
  rek("e", "Kas Toko CMGG", "110007", { jenis: "Kas", branch_id: "br-cmg", cabang: "Kamo Petshop Cimanggu" }),
  rek("x", "Rekening Lama", "120099", { is_active: false }),
  rek("k1", "Kas Sama", "110090"), rek("k2", "kas  sama", "110091"),
];
const TEKS = "Pusat / tanpa cabang";
const CABANG: CabangImpor[] = [
  { id: "br-cms", name: "Ciomas", is_active: true }, { id: "br-cmg", name: "Kamo Petshop Cimanggu", is_active: true },
  { id: "br-ciawi", name: "Kamo  Petshop Ciawi", is_active: true }, { id: "br-tutup", name: "VET RE", is_active: false },
];
const ctx = (extra: Partial<KonteksPemeriksaan> = {}): KonteksPemeriksaan => ({
  rekening: DAFTAR, cabang: CABANG, hariIni: "2026-12-03", ditutupSampai: "2026-10-31", sudahAda: [], cabangBoleh: () => null, ...extra,
});
const mentah = (extra: Partial<BarisMentah> = {}): BarisMentah => ({
  baris: 2, tanggal: "2026-12-01", cabangAsal: "", asal: "Bank BCA Toko", cabangTujuan: "", tujuan: "120003", nominal: "1.500.000", keterangan: "Setor", referensi: "", biaya: "", selError: [], ...extra,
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
    expect(book.worksheets.map((s) => s.name)).toEqual(["Transfer", "Daftar rekening", "Daftar cabang", "Petunjuk"]);
    expect(book.getWorksheet("Transfer")!.getRow(1).values).toEqual([undefined, "Tanggal", "Cabang Asal", "Rekening Asal", "Cabang Tujuan", "Rekening Tujuan", "Nominal", "Keterangan", "Nomor Referensi", "Biaya Admin"]);
    const daftar = book.getWorksheet("Daftar rekening")!;
    expect(daftar.rowCount).toBe(1 + DAFTAR.filter((r) => r.is_active).length);
    expect(JSON.stringify(daftar.getSheetValues())).not.toContain("Rekening Lama");
    const sheet = book.getWorksheet("Transfer")!;
    // Template sudah berisi 200 baris siap isi (rumus cabang + dropdown): isi sel langsung seperti pemakai, bukan menambah baris.
    const isi = (r: number, v: unknown[]) => v.forEach((x, i) => { if (x !== "") sheet.getRow(r).getCell(i + 1).value = x as never; });
    isi(2, [new Date(Date.UTC(2026, 11, 1)), "", "Bank BCA Toko", "", "120003", 1234567.89, "Setor", "R-9", 6500]);
    isi(4, ["02/12/2026", "", "Kas Kecil", "Kamo Petshop Ciawi", "Bank BCA Toko", "1.500.000", "", "", ""]);
    const bytes = new Uint8Array(await book.xlsx.writeBuffer());
    const r = await bacaBerkasTransfer(bytes, "isi.xlsx");
    expect(r.errors).toEqual([]);
    expect(r.rows).toHaveLength(2);
    expect(r.rows.map((x) => [x.baris, x.cabangAsal, x.cabangTujuan])).toEqual([[2, "", ""], [4, "", "Kamo Petshop Ciawi"]]);
    expect(periksaBaris(r.rows, ctx()).map((x) => [x.errors.length, x.nominal, x.biaya, x.tanggal, x.tujuanCabangId])).toEqual([[0, 1234567.89, 6500, "2026-12-01", null], [0, 1500000, 0, "2026-12-02", "br-ciawi"]]);
  });
  it("rejects wrong extensions and mismatched content", async () => {
    expect((await bacaBerkasTransfer(new Uint8Array([1, 2]), "a.pdf")).errors[0]).toContain(".xlsx");
    expect((await bacaBerkasTransfer(new Uint8Array([1, 2, 3]), "a.xlsx")).errors[0]).toContain("tidak valid");
    expect((await bacaBerkasTransfer(new Uint8Array([0x50, 0x4b, 3]), "a.csv")).errors[0]).toContain("Excel");
    expect((await bacaBerkasTransfer(new Uint8Array([0x50, 0x4b, 3, 4]), "a.xlsx")).errors[0]).toContain("dapat dibaca");
    expect((await bacaBerkasTransfer(new Uint8Array(0), "a.csv")).errors[0]).toBe("Berkas kosong.");
  });
  it("csv template is a header-only, Excel-friendly file", () => {
    expect(buatTemplateTransferCsv()).toBe("\uFEFFTanggal;Cabang Asal;Rekening Asal;Cabang Tujuan;Rekening Tujuan;Nominal;Keterangan;Nomor Referensi;Biaya Admin\r\n");
  });
});

describe("kolom Cabang Asal / Cabang Tujuan", () => {
  const cek = (extra: Partial<BarisMentah>, c: Partial<KonteksPemeriksaan> = {}) => periksaBaris([mentah(extra)], ctx(c))[0];

  it("reads the two branch columns by header, in any position, with aliases", () => {
    const a = bacaCsvTransfer("Tanggal;Cabang Asal;Rekening Asal;Cabang Tujuan;Rekening Tujuan;Nominal\n2026-12-01;Ciomas;Kas Toko CMS;Kamo Petshop Cimanggu;Bank BCA Toko;1000");
    expect(a.errors).toEqual([]);
    expect(a.rows[0]).toMatchObject({ cabangAsal: "Ciomas", asal: "Kas Toko CMS", cabangTujuan: "Kamo Petshop Cimanggu", tujuan: "Bank BCA Toko" });
    const b = bacaCsvTransfer("tgl,dari,dari cabang,ke,ke cabang,jumlah\n2026-12-01,A,Ciomas,B,Cimanggu,5");
    expect(b.rows[0]).toMatchObject({ asal: "A", cabangAsal: "Ciomas", tujuan: "B", cabangTujuan: "Cimanggu" });
  });
  it("a row with only a branch filled counts as non-empty (not silently dropped)", () => {
    const r = bacaCsvTransfer("Tanggal;Cabang Asal;Rekening Asal;Cabang Tujuan;Rekening Tujuan;Nominal\n;Ciomas;;;;");
    expect(r.rows).toHaveLength(1);
  });
  it("infers each branch from its account when the branch cell is empty (and Pusat for accounts without branch)", () => {
    const r = cek({ asal: "Kas Toko CMS", tujuan: "Kas Toko CMGG" });
    expect(r.errors).toEqual([]);
    expect(r).toMatchObject({ asalCabangId: "br-cms", asalCabangNama: "Ciomas", tujuanCabangId: "br-cmg", tujuanCabangNama: "Kamo Petshop Cimanggu", antarCabang: true, cabangDipilih: false });
    const pusat = cek({});
    expect(pusat).toMatchObject({ asalCabangId: null, asalCabangNama: "Pusat / tanpa cabang", tujuanCabangId: null, antarCabang: false });
  });
  it("accepts a branch that equals the account's branch (case/space-insensitive) and the account's own label", () => {
    const r = cek({ cabangAsal: " ciomas ", asal: "Kas Toko CMS [110006] - Ciomas", cabangTujuan: "KAMO PETSHOP CIMANGGU", tujuan: "Kas Toko CMGG" });
    expect(r.errors).toEqual([]);
    expect(r).toMatchObject({ asalId: "d", tujuanId: "e", asalCabangId: "br-cms", tujuanCabangId: "br-cmg", cabangDipilih: false });
  });
  it("rejects a branch that does not match a branch-tied account, naming both branches (source and destination separately)", () => {
    const asal = cek({ cabangAsal: "Kamo Petshop Cimanggu", asal: "Kas Toko CMS" });
    expect(asal.errors.join(" ")).toContain('Cabang asal "Kamo Petshop Cimanggu" tidak sesuai: rekening "Kas Toko CMS" milik cabang Ciomas');
    const tujuan = cek({ cabangTujuan: "Ciomas", tujuan: "Kas Toko CMGG" });
    expect(tujuan.errors.join(" ")).toContain('Cabang tujuan "Ciomas" tidak sesuai: rekening "Kas Toko CMGG" milik cabang Kamo Petshop Cimanggu');
    // Pusat eksplisit untuk rekening yang terikat cabang juga salah.
    expect(cek({ cabangAsal: "Pusat", asal: "Kas Toko CMS" }).errors.join(" ")).toContain("tidak sesuai");
  });
  it("lets an account without branch (bank/Pusat) be booked to any chosen branch, each side independently", () => {
    const r = cek({ cabangAsal: "Ciomas", asal: "Bank BCA Toko", cabangTujuan: "Kamo Petshop Ciawi", tujuan: "Bank BCA Gudang" });
    expect(r.errors).toEqual([]);
    expect(r).toMatchObject({ asalCabangId: "br-cms", tujuanCabangId: "br-ciawi", antarCabang: true, cabangDipilih: true });
    expect(headerTransfer(r)).toMatchObject({ branch_id: "br-cms", to_branch_id: "br-ciawi", from_account_id: "a", to_account_id: "b" });
    // Hanya cabang asal diisi: tujuan = Pusat (bukan ikut asal), sama seperti kolom kosong.
    expect(cek({ cabangAsal: "Ciomas", asal: "Bank BCA Toko" })).toMatchObject({ asalCabangId: "br-cms", tujuanCabangId: null, antarCabang: true });
    expect(cek({ cabangAsal: "Pusat / tanpa cabang", asal: "Bank BCA Toko" })).toMatchObject({ asalCabangId: null, cabangDipilih: false });
  });
  it("rejects unknown and inactive branches and still applies the shared access guard to the chosen branch", () => {
    expect(cek({ cabangAsal: "Cabang Fiktif" }).errors[0]).toContain('Cabang asal: Cabang "Cabang Fiktif" tidak ditemukan');
    expect(cek({ cabangTujuan: "VET RE" }).errors[0]).toContain("tidak aktif");
    const r = cek({ cabangTujuan: "Ciomas" }, { cabangBoleh: (id) => (id === "br-cms" ? "tidak ada akses." : null) });
    expect(r.errors.join(" ")).toContain('Rekening tujuan "Bank BCA Gudang (4270242486)": tidak ada akses.');
  });
  it("includes branches in the idempotency key only when chosen in the file (old files keep their keys)", () => {
    const lama = cek({ asal: "Kas Toko CMS", tujuan: "Kas Kecil" });
    const sama = cek({ cabangAsal: "Ciomas", asal: "Kas Toko CMS", tujuan: "Kas Kecil" });
    expect(isiKunci(sama)).toBe(isiKunci(lama));
    expect(JSON.parse(isiKunci(lama))).toHaveLength(6);
    const a = cek({ cabangAsal: "Ciomas" }), b = cek({ cabangAsal: "Kamo Petshop Ciawi" }), c = cek({});
    expect(isiKunci(a)).not.toBe(isiKunci(b));
    expect(isiKunci(a)).not.toBe(isiKunci(c));
    expect(JSON.parse(isiKunci(a))).toHaveLength(8);
  });
  it("cocokkanCabang: Pusat spellings, unknown, ambiguous", () => {
    for (const t of ["Pusat", "pusat / tanpa cabang", "Tanpa cabang", "-"]) expect(cocokkanCabang(t, CABANG)).toEqual({ id: null, nama: "Pusat / tanpa cabang" });
    expect(cocokkanCabang("ciomas", CABANG)).toEqual({ id: "br-cms", nama: "Ciomas" });
    expect(cocokkanCabang("x", CABANG)).toHaveProperty("error");
    const dobel: CabangImpor[] = [{ id: "1", name: "Sama", is_active: true }, { id: "2", name: "sama ", is_active: true }];
    expect((cocokkanCabang("Sama", dobel) as { error: string }).error).toContain("ambigu");
  });
  it("account labels from the dropdown resolve by their [code], even when the name contains an account number", () => {
    const bank = DAFTAR[0];
    expect(labelRekening(bank)).toBe("Bank BCA Toko (1740260461) [120001] - Pusat / tanpa cabang");
    expect(cocokkanRekening(labelRekening(bank), DAFTAR)).toMatchObject({ rekening: { id: "a" } });
    expect(cocokkanRekening(labelRekening(DAFTAR[4]), DAFTAR)).toMatchObject({ rekening: { id: "e" } });
    expect(cocokkanRekening("Nama Lain [999999] - X", DAFTAR)).toHaveProperty("error");
  });
  it("backward compatible: an old file without branch columns is read and checked as before", async () => {
    const r = bacaCsvTransfer("Tanggal;Rekening Asal;Rekening Tujuan;Nominal\n2026-12-01;Kas Toko CMS;Bank BCA Toko;1000");
    expect(r.errors).toEqual([]);
    const [x] = periksaBaris(r.rows, ctx());
    expect(x.errors).toEqual([]);
    expect(x).toMatchObject({ asalCabangId: "br-cms", tujuanCabangId: null, antarCabang: true });
  });
});

describe("template xlsx: dropdown (data validation) dan rumus cabang", () => {
  const muat = async () => {
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(Buffer.from(await buatTemplateTransferXlsx(DAFTAR, CABANG)) as never);
    return book;
  };
  const bytesTemplate = async () => buatTemplateTransferXlsx(DAFTAR, CABANG);
  const dv = async () => new Map((await bacaValidasiXlsx(await bytesTemplate())).map((d) => [d.sqref, d]));

  it("has list validations for both branch and both account columns, fed by the helper sheets (read from the real sheet XML)", async () => {
    const model = await dv();
    const aktif = DAFTAR.filter((r) => r.is_active).length;
    const akhirCab = [TEKS, ...CABANG.filter((c) => c.is_active)].length + 1;
    expect(model.get("B2:B201")).toMatchObject({ type: "list", allowBlank: true, errorStyle: "stop", formula1: `'Daftar cabang'!$A$2:$A$${akhirCab}` });
    expect(model.get("D2:D201")).toMatchObject({ type: "list", formula1: `'Daftar cabang'!$A$2:$A$${akhirCab}` });
    expect(model.get("C2:C201")).toMatchObject({ type: "list", allowBlank: true, formula1: `'Daftar rekening'!$E$2:$E$${aktif + 1}` });
    expect(model.get("E2:E201")).toMatchObject({ type: "list", formula1: `'Daftar rekening'!$E$2:$E$${aktif + 1}` });
  });
  it("has date, nominal and admin-fee number validations", async () => {
    const model = await dv();
    expect(model.get("A2:A201")).toMatchObject({ type: "date", operator: "greaterThan", allowBlank: true, formula1: "36526" });
    expect(model.get("F2:F201")).toMatchObject({ type: "decimal", operator: "greaterThan", formula1: "0", allowBlank: true });
    expect(model.get("I2:I201")).toMatchObject({ type: "decimal", operator: "greaterThanOrEqual", formula1: "0", allowBlank: true });
    expect([...model.keys()].sort()).toEqual(["A2:A201", "B2:B201", "C2:C201", "D2:D201", "E2:E201", "F2:F201", "I2:I201"]);
  });
  it("lists exactly the active accounts (with branch) and active branches (Pusat first), labels matching the parser", async () => {
    const book = await muat();
    const rek = book.getWorksheet("Daftar rekening")!;
    const labels = rek.getColumn(5).values.slice(2) as string[];
    const aktif = DAFTAR.filter((r) => r.is_active);
    expect(labels).toHaveLength(aktif.length);
    expect(new Set(labels)).toEqual(new Set(aktif.map(labelRekening)));
    for (const l of labels) expect(cocokkanRekening(l, DAFTAR)).toHaveProperty("rekening");
    expect(labels).toContain("Kas Toko CMGG [110007] - Kamo Petshop Cimanggu");
    const cab = book.getWorksheet("Daftar cabang")!;
    expect(cab.getColumn(1).values.slice(2)).toEqual([TEKS, "Ciomas", "Kamo  Petshop Ciawi", "Kamo Petshop Cimanggu"]);
    expect(JSON.stringify(cab.getSheetValues())).not.toContain("VET RE");
  });
  it("prefills 200 formatted rows: branch cells auto-fill from the account by formula, nothing else is prefilled", async () => {
    const sheet = (await muat()).getWorksheet("Transfer")!;
    expect(sheet.rowCount).toBe(201);
    const f = sheet.getCell("B2").value as { formula: string };
    expect(f.formula).toContain("INDEX('Daftar rekening'!$D$2:");
    expect(f.formula).toContain("MATCH(C2,'Daftar rekening'!$E$2:");
    expect((sheet.getCell("D201").value as { formula: string }).formula).toContain("MATCH(E201,");
    for (const c of ["A2", "C2", "E2", "F2", "G2", "H2", "I2"]) expect(sheet.getCell(c).value).toBeNull();
  });
  it("an untouched (or only-formula) template is read as an empty file, not as 200 rows", async () => {
    const book = await muat();
    book.getWorksheet("Transfer")!.getCell("C5").value = "Kas Kecil";
    const kosong = await bacaBerkasTransfer(new Uint8Array(await (await muat()).xlsx.writeBuffer()), "t.xlsx");
    expect(kosong.errors[0]).toContain("belum berisi");
    const satu = await bacaBerkasTransfer(new Uint8Array(await book.xlsx.writeBuffer()), "t.xlsx");
    expect(satu.rows.map((r) => r.baris)).toEqual([5]);
  });
  it("reads cached formula results (what Excel stores after the user picks an account)", async () => {
    const book = await muat();
    const sheet = book.getWorksheet("Transfer")!;
    sheet.getCell("A2").value = new Date(Date.UTC(2026, 11, 1));
    sheet.getCell("B2").value = { formula: "x", result: "Ciomas" } as never;
    sheet.getCell("C2").value = "Kas Toko CMS [110006] - Ciomas";
    sheet.getCell("D2").value = { formula: "x", result: "Pusat / tanpa cabang" } as never;
    sheet.getCell("E2").value = "Bank BCA Toko (1740260461) [120001] - Pusat / tanpa cabang";
    sheet.getCell("F2").value = 5000;
    const r = await bacaBerkasTransfer(new Uint8Array(await book.xlsx.writeBuffer()), "t.xlsx");
    const [x] = periksaBaris(r.rows, ctx());
    expect(x.errors).toEqual([]);
    expect(x).toMatchObject({ asalId: "d", tujuanId: "a", asalCabangId: "br-cms", tujuanCabangId: null, antarCabang: true, nominal: 5000 });
  });
  it("Petunjuk explains the dropdowns and branch rules", async () => {
    const teks = JSON.stringify((await muat()).getWorksheet("Petunjuk")!.getSheetValues());
    for (const kata of ["Dropdown", "Cabang Asal / Tujuan", "tanpa cabang", "Berkas lama"]) expect(teks).toContain(kata);
  });
});
