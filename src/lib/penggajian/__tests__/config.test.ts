import { describe, expect, it } from "vitest";
import { CONFIG_AWAL, KUNCI_CONFIG, masukCakupan, parseConfig, pembulatanUntuk, type AturanLembur } from "../config";

const k = { id: "11111111-1111-4111-8111-111111111111", jabatan: "Groomer", departemen: "Klinik" };
const aturan = (x: Partial<AturanLembur> = {}): AturanLembur => ({ id: "a", nama: "UJI", tipe: "custom", jenisHari: "semua", hari: [1], basis: "gp_173", nominal: 0, formula: "", minMenit: 0, cakupan: [{ jenis: "semua", nilai: [] }], perJam: 1, intervalMenit: null, tingkat: [{ jam: null, jenis: "pengali", nilai: 1 }], ...x });

describe("Atur Slip Gaji: validasi", () => {
  it("tunjangan cuti: kena pajak wajib Ya/Tidak dan tersimpan", () => {
    expect(parseConfig("tunjangan_cuti", { ...CONFIG_AWAL.tunjangan_cuti, kenaPajak: false }).kenaPajak).toBe(false);
    expect(() => parseConfig("tunjangan_cuti", { ...CONFIG_AWAL.tunjangan_cuti, kenaPajak: undefined })).toThrow("kena pajak");
  });
  it.each(KUNCI_CONFIG)("isian awal tab %s sah dan tidak berubah setelah disimpan", (kunci) => expect(parseConfig(kunci, CONFIG_AWAL[kunci])).toEqual(CONFIG_AWAL[kunci]));
  it("semua saklar awal mati", () => {
    for (const c of [CONFIG_AWAL.lembur, CONFIG_AWAL.prorata, CONFIG_AWAL.pajak, CONFIG_AWAL.pembulatan, CONFIG_AWAL.tunjangan_cuti]) expect(c.aktif).toBe(false);
    expect(CONFIG_AWAL.bpjs.kesehatan || CONFIG_AWAL.bpjs.ketenagakerjaan).toBe(false);
  });
  it("cakupan beberapa baris: cocok salah satu cukup, huruf besar/kecil diabaikan", () => {
    const c = [{ jenis: "karyawan" as const, nilai: ["lain"] }, { jenis: "jabatan" as const, nilai: ["groomer"] }];
    expect(masukCakupan(c, k)).toBe(true);
    expect(masukCakupan(c, { ...k, jabatan: null })).toBe(false);
  });
  it("menolak cakupan kosong", () => {
    expect(() => parseConfig("lembur", { ...CONFIG_AWAL.lembur, aturan: [aturan({ cakupan: [] })] })).toThrow("minimal satu baris");
    expect(() => parseConfig("lembur", { ...CONFIG_AWAL.lembur, aturan: [aturan({ cakupan: [{ jenis: "jabatan", nilai: [] }] })] })).toThrow("minimal satu");
  });
  it("rentang pengakuan lembur tidak boleh tumpang tindih", () => {
    const p = (a: number, b: number) => ({ dariMenit: a, sampaiMenit: b, diakuiMenit: 60 });
    expect(() => parseConfig("lembur", { ...CONFIG_AWAL.lembur, pengakuan: [p(1, 60), p(60, 90)] })).toThrow("tumpang tindih");
    expect(parseConfig("lembur", { ...CONFIG_AWAL.lembur, pengakuan: [p(61, 90), p(1, 60)] }).pengakuan[0].dariMenit).toBe(1);
  });
  it("lembur aktif wajib punya pengaturan, dan tangga custom berakhir di jam seterusnya", () => {
    expect(() => parseConfig("lembur", { ...CONFIG_AWAL.lembur, aktif: true, aturan: [] })).toThrow();
    expect(() => parseConfig("lembur", { ...CONFIG_AWAL.lembur, aturan: [aturan({ tingkat: [{ jam: 1, jenis: "pengali", nilai: 1 }] })] })).toThrow();
  });
  it("profil terakhir THR/pro rata harus untuk semua karyawan", () => {
    const p = { ...CONFIG_AWAL.prorata.profil[0], cakupan: [{ jenis: "jabatan" as const, nilai: ["Groomer"] }] };
    expect(() => parseConfig("prorata", { aktif: true, profil: [p] })).toThrow("semua karyawan");
  });
  it("BPJS aktif butuh UMP domisili; basis Default tidak bisa dihapus", () => {
    const b = { ...CONFIG_AWAL.bpjs, kesehatan: true, domisili: "DKI Jakarta", akunUtang: "300001", akunBebanKesehatan: "700001", akunBebanKetenagakerjaan: "700002" };
    expect(() => parseConfig("bpjs", b)).toThrow("Isi dulu UMP DKI Jakarta");
    expect(parseConfig("bpjs", { ...b, ump: [{ provinsi: "DKI Jakarta", total: 5_000_000 }] }).ump).toHaveLength(1);
    expect(() => parseConfig("bpjs", { ...CONFIG_AWAL.bpjs, basisLain: [] })).toThrow("Default");
  });
  it("pembulatan menurut jenis periode", () => {
    const c = { aktif: true, periode: "tetap" as const, satuan: 10, jenis: "atas" as const };
    expect(pembulatanUntuk(c, "tetap")).toBe(c); expect(pembulatanUntuk(c, "tidak_tetap")).toBeUndefined();
    expect(pembulatanUntuk({ ...c, periode: "semua" }, "tidak_tetap")).toBeDefined(); expect(pembulatanUntuk({ ...c, aktif: false }, "tetap")).toBeUndefined();
  });
});
