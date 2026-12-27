import { describe, expect, it } from "vitest";
import { bulatkan, hitungBpjs } from "../bpjs";
import { CONFIG_AWAL, type AturanLembur, type ConfigBpjs, type ConfigLembur } from "../config";
import { hitungFormula, periksaFormula, VARIABEL_LEMBUR } from "../formula";
import { hitungKehadiran, parseAturanKomponen, tarifJenjang, type HariHadir } from "../komponen";
import { hitungLembur } from "../lembur";
import { hitungPph, kategoriTer, persenTer, TABEL_TER } from "../pajak";
import { bulanUp, bulanUpmk, hitungPesangon } from "../pesangon";
import { hitungProrata, profilProrata } from "../prorata";
import { bulanPenuh, rentangSlip, tanggalSah } from "../tanggal";
import { hitungThr, hitungTunjanganCuti } from "../thr";

const orang = { id: "uji", jabatan: "Groomer", departemen: null };
describe("tanggal & formula", () => {
  it("rentang slip", () => {
    expect(rentangSlip("2026-02", 1)).toEqual({ awal: "2026-02-01", akhir: "2026-02-28" });
    expect(rentangSlip("2026-01", 26)).toEqual({ awal: "2025-12-26", akhir: "2026-01-25" });
    expect(tanggalSah("2026-02-30")).toBe(false);
    expect(bulanPenuh("2026-01-31", "2026-02-28")).toBe(1); expect(bulanPenuh("2026-01-15", "2026-02-14")).toBe(0);
  });
  it("formula aman dan urutan operasinya benar", () => {
    expect(hitungFormula("(GAJI_POKOK + TUNJANGAN_TETAP) / 173 * 2", { GAJI_POKOK: 1_700_000, TUNJANGAN_TETAP: 30_000 })).toBe(20_000);
    expect(periksaFormula("process.exit()", VARIABEL_LEMBUR)).toBeTruthy(); expect(periksaFormula("GAJI_POKOK/", VARIABEL_LEMBUR)).toBeTruthy(); expect(periksaFormula("GAJI_POKOK/173", VARIABEL_LEMBUR)).toBeNull();
  });
});

const at = (x: Partial<AturanLembur> = {}): AturanLembur => ({ id: "a", nama: "UJI", tipe: "pemerintah_1", jenisHari: "semua", hari: [0, 1, 2, 3, 4, 5, 6], basis: "gp_173", nominal: 0, formula: "", minMenit: 0, cakupan: [{ jenis: "semua", nilai: [] }], perJam: 1, intervalMenit: null, tingkat: [{ jam: null, jenis: "pengali", nilai: 1 }], ...x });
describe("lembur", () => {
  const cfg = (a: AturanLembur[], x: Partial<ConfigLembur> = {}): ConfigLembur => ({ ...CONFIG_AWAL.lembur, aktif: true, minMenit: 0, pengakuan: [], aturan: a, ...x });
  const h = (c: ConfigLembur, jam: number | number[], libur = false) => hitungLembur({ config: c, karyawan: orang, gajiPokok: 1_730_000, tunjanganTetap: 0, pengajuan: [jam].flat().map((j) => ({ tanggal: "2026-06-03", jam: j })), libur: new Map([["2026-06-03", libur]]) });
  it("PP 35/2021 Ps 31: hari kerja 3 jam = 1,5 + 2 + 2 = 5,5× upah sejam", () => expect(h(cfg([at()]), 3).total).toBe(55_000));
  it("hari libur 6 hari kerja: 9 jam = 7×2 + 3 + 4 = 21×", () => expect(h(cfg([at({ tipe: "pemerintah_3" })]), 9, true).total).toBe(210_000));
  it("hari libur 5 hari kerja: 10 jam = 8×2 + 3 + 4 = 23×", () => expect(h(cfg([at({ tipe: "pemerintah_2" })]), 10, true).total).toBe(230_000));
  it("dua pengajuan sehari digabung sebelum masuk tangga jam", () => { const r = h(cfg([at()]), [1, 1]); expect(r.total).toBe(35_000); expect(r.rincian).toHaveLength(1); });
  it("batas minimal inklusif", () => { expect(h(cfg([at()], { minMenit: 60 }), 0.9).total).toBe(0); expect(h(cfg([at()], { minMenit: 60 }), 1).total).toBe(15_000); });
  it("pengakuan: ujung rentang termasuk, di luar rentang apa adanya", () => {
    const c = cfg([at({ tipe: "custom" })], { pengakuan: [{ dariMenit: 61, sampaiMenit: 119, diakuiMenit: 60 }] });
    expect(h(c, 1.5).jam).toBe(1); expect(h(c, 119 / 60).jam).toBe(1); expect(h(c, 2).jam).toBe(2); expect(h(c, 1).jam).toBe(1);
  });
  it("custom: interval, rate rupiah per N jam, dan jumlah tetap harian", () => {
    expect(h(cfg([at({ tipe: "custom", intervalMenit: 30 })]), 1.9).total).toBe(15_000);
    expect(h(cfg([at({ tipe: "custom", perJam: 2, tingkat: [{ jam: null, jenis: "nominal", nilai: 50_000 }] })]), 3).total).toBe(75_000);
    expect(h(cfg([at({ tipe: "custom", basis: "nominal_harian", nominal: 40_000, tingkat: [] })]), 5).total).toBe(40_000);
  });
  it("aturan pertama yang cocok dipakai; tanpa aturan dilaporkan, bukan Rp 0 diam-diam", () => {
    expect(h(cfg([at({ jenisHari: "libur" }), at({ nama: "dua" })]), 1).rincian[0].aturan).toBe("dua");
    expect(h(cfg([at({ hari: [0] })]), 1).tanpaAturan).toEqual(["2026-06-03"]);
  });
});

describe("pro rata", () => {
  const p = CONFIG_AWAL.prorata.profil[0];
  const h = (x: Partial<typeof p>, i: Partial<Parameters<typeof hitungProrata>[0]> = {}) => hitungProrata({ config: { ...p, ...x }, gajiPokok: 3_000_000, awal: "2026-06-01", akhir: "2026-06-30", masuk: null, berhenti: null, perubahan: [], libur: new Map(), ...i });
  it("sebulan penuh tidak berubah", () => expect(h({})).toMatchObject({ nilai: 3_000_000, berubah: false }));
  it("kalender: masuk tanggal 16 = 15/30", () => expect(h({ basis: "hari_kalender" }, { masuk: "2026-06-16" }).nilai).toBe(1_500_000));
  it("berhenti: tanggal berhenti dihitung atau tidak", () => {
    expect(h({ basis: "hari_kalender" }, { berhenti: "2026-06-10" }).hariDibayar).toBe(10);
    expect(h({ basis: "hari_kalender", tanggalBerhentiDihitung: false }, { berhenti: "2026-06-10" }).hariDibayar).toBe(9);
  });
  it("hari kerja, day off, manual, dan gaji penuh", () => {
    expect(h({ basis: "hari_kerja", mingguKerja: 6 }, { masuk: "2026-06-16" })).toMatchObject({ hariDibayar: 13, hariPembagi: 26 });
    expect(h({ basis: "hari_kalender", kurangiDayOff: true }, { masuk: "2026-06-16", libur: new Map([["2026-06-17", true]]) }).hariDibayar).toBe(12);
    expect(h({ basis: "manual", hariManual: 25 }, { masuk: "2026-06-16" }).hariPembagi).toBe(25);
    expect(h({ masukKeluar: "penuh" }, { masuk: "2026-06-16" }).nilai).toBe(3_000_000);
  });
  it("sudah berhenti sebelum periode = Rp 0", () => expect(h({ masukKeluar: "penuh" }, { berhenti: "2026-05-20" }).nilai).toBe(0));
  it("promosi proporsional vs gaji baru", () => {
    const perubahan = [{ berlaku: "2026-06-16", gajiLama: 2_000_000 }];
    expect(h({ basis: "hari_kalender" }, { perubahan }).nilai).toBe(2_500_000); expect(h({ promosi: "gaji_baru" }, { perubahan }).nilai).toBe(3_000_000);
  });
  it("profil khusus menang atas Default", () => {
    const c = { aktif: true, profil: [{ ...p, id: "g", nama: "Groomer", cakupan: [{ jenis: "jabatan" as const, nilai: ["Groomer"] }] }, p] };
    expect(profilProrata(c, orang).id).toBe("g"); expect(profilProrata(c, { ...orang, jabatan: "Kasir" }).id).toBe("default");
  });
});

describe("THR & tunjangan cuti", () => {
  const c = CONFIG_AWAL.thr, h = (masuk: string | null, x: Partial<(typeof c.profil)[0]> = {}) => hitungThr({ config: { minBulan: 1, profil: [{ ...c.profil[0], pengali: 1, basis: "gaji_pokok_tetap", progresif: false, tingkat: [], ...x }] }, karyawan: orang, masuk, tanggal: "2026-03-15", gajiPokok: 3_000_000, tunjanganTetap: 600_000 }).nilai;
  it("≥12 bulan penuh, <12 bulan pro rata, <1 bulan nol", () => {
    expect(h("2025-03-15")).toBe(3_600_000); expect(h("2025-09-15", { prorata: "bulan" })).toBe(1_800_000); expect(h("2026-03-01")).toBe(0); expect(h(null)).toBe(0);
    expect(h("2025-12-15", { prorata: "hari" })).toBe(Math.round((3_600_000 * 91) / 365));
  });
  it("progresif memakai tingkat tertinggi yang tercapai", () => { const t = { progresif: true, tingkat: [{ minTahun: 3, pengali: 1.5 }, { minTahun: 5, pengali: 2 }] }; expect(h("2022-03-15", t)).toBe(5_400_000); expect(h("2021-03-15", t)).toBe(7_200_000); expect(h("2024-03-15", t)).toBe(3_600_000); });
  it("tunjangan cuti mati = nol", () => {
    const i = { masuk: "2024-01-01", tanggal: "2026-01-01", gajiPokok: 2_000_000, tunjanganTetap: 0 }, cuti = { aktif: true, minBulan: 12, pengali: 0.5, basis: "gaji_pokok" as const, kenaPajak: true };
    expect(hitungTunjanganCuti({ config: cuti, ...i }).nilai).toBe(1_000_000); expect(hitungTunjanganCuti({ config: { ...cuti, aktif: false }, ...i }).nilai).toBe(0);
  });
});

describe("PPh 21 TER (PP 58/2023)", () => {
  it("kategori PTKP", () => expect(["TK/0", "TK/1", "K/0", "TK/2", "TK/3", "K/1", "K/2", "K/3"].map((s) => kategoriTer(s as "TK/0")).join("")).toBe("AAABBBBC"));
  it("batas tabel", () => {
    expect([persenTer("A", 5_400_000), persenTer("A", 5_400_001), persenTer("B", 6_200_000), persenTer("B", 6_200_001), persenTer("C", 6_600_000), persenTer("C", 6_600_001)]).toEqual([0, 0.25, 0, 0.25, 0, 0.25]);
    expect([TABEL_TER.A.length, TABEL_TER.B.length, TABEL_TER.C.length]).toEqual([44, 40, 41]);
    for (const t of Object.values(TABEL_TER)) { t.slice(1).forEach(([b, p], i) => { expect(b).toBeGreaterThan(t[i][0]); expect(p).toBeGreaterThan(t[i][1]); }); expect(t.at(-1)).toEqual([Infinity, 34]); }
  });
  it("contoh resmi: bruto 30.080.000 (K/0, TER A) 13% = 3.910.400", () => expect(hitungPph({ bruto: 30_080_000, ptkp: "K/0", luarNegeri: false, masaTerakhir: false }).nilai).toBe(3_910_400));
  it("masa terakhir atau PTKP kosong tidak ditebak; luar negeri 20%", () => {
    expect(hitungPph({ bruto: 10_000_000, ptkp: "TK/0", luarNegeri: false, masaTerakhir: true })).toMatchObject({ nilai: 0, perluManual: true });
    expect(hitungPph({ bruto: 10_000_000, ptkp: null, luarNegeri: false, masaTerakhir: false }).perluManual).toBe(true);
    expect(hitungPph({ bruto: 10_000_000, ptkp: null, luarNegeri: true, masaTerakhir: false })).toMatchObject({ nilai: 2_000_000, perluManual: false });
  });
});

describe("BPJS", () => {
  const c: ConfigBpjs = { ...CONFIG_AWAL.bpjs, kesehatan: true, ketenagakerjaan: true, domisili: "DKI Jakarta", ump: [{ provinsi: "DKI Jakarta", total: 5_000_000 }, { provinsi: "Banten", total: 3_000_000 }], basisLain: [{ id: "default", nama: "Default", total: 4_000_000 }, { id: "x", nama: "UJI", total: 7_000_000 }],
    persen: { kes_perusahaan: 4, kes_karyawan: 1, jht_perusahaan: 3.7, jht_karyawan: 2, jp_perusahaan: 2, jp_karyawan: 1, jkk: 0.24, jkm: 0.3 }, batasKesehatan: 12_000_000, batasPensiun: 10_000_000 };
  const p = { kesehatan: true, ketenagakerjaan: true, pensiun: true, provinsi: null, basisLain: null };
  it("di bawah UMP memakai UMP domisili, atau UMP karyawan", () => { expect(hitungBpjs(c, 2_000_000, 0, p).iuran.kes_karyawan).toBe(50_000); expect(hitungBpjs(c, 2_000_000, 0, { ...p, provinsi: "Banten" }).iuran.kes_karyawan).toBe(30_000); });
  it("batas atas kesehatan dan pensiun", () => { const h = hitungBpjs(c, 20_000_000, 0, p); expect(h.basis).toEqual({ kesehatan: 12_000_000, ketenagakerjaan: 20_000_000, pensiun: 10_000_000 }); expect(h.karyawan).toBe(120_000 + 400_000 + 100_000); expect(h.premiKenaPajak).toBe(480_000 + 48_000 + 60_000); });
  it("basis UMP dan pengali lainnya", () => { const d = { ...c, basisKesehatan: "ump" as const, basisKetenagakerjaan: "lain" as const }; expect(hitungBpjs(d, 9_000_000, 0, p).basis).toMatchObject({ kesehatan: 5_000_000, ketenagakerjaan: 4_000_000 }); expect(hitungBpjs(d, 9_000_000, 0, { ...p, basisLain: "x" }).basis.ketenagakerjaan).toBe(7_000_000); });
  it("tidak ikut = nol; pembulatan", () => { expect(hitungBpjs(c, 5_000_000, 0, { ...p, kesehatan: false, pensiun: false }).karyawan).toBe(100_000); expect([bulatkan(1234.565, "tidak"), bulatkan(1231, "atas", 10), bulatkan(1239, "bawah", 10), bulatkan(1235, "terdekat", 10), bulatkan(1230, "atas", 10)]).toEqual([1234.57, 1240, 1230, 1240, 1230]); });
});

describe("pesangon PP 35/2021 Ps 40", () => {
  it("tabel bulan", () => { expect([0.5, 1, 7.9, 8, 20].map(bulanUp)).toEqual([1, 2, 8, 9, 9]); expect([2.9, 3, 6, 21, 24].map(bulanUpmk)).toEqual([0, 2, 3, 8, 10]); });
  const i = { config: { up: true, upmk: true, uph: true, pkwt: true }, masuk: "2020-01-01", berhenti: "2026-01-01", upah: 4_000_000, pengaliUp: 1, pengaliUpmk: 1, sisaCuti: 5, hariKerjaSebulan: 25, hakLain: 0, pkwt: false };
  it("6 tahun: UP 7, UPMK 3, UPH sisa cuti", () => expect(hitungPesangon(i)).toMatchObject({ up: 28_000_000, upmk: 12_000_000, uph: 800_000, pkwt: 0 }));
  it("PKWT 6 bulan = setengah upah, tanpa UP/UPMK", () => expect(hitungPesangon({ ...i, pkwt: true, sisaCuti: 0, masuk: "2025-07-01" }).total).toBe(2_000_000));
});

describe("komponen kehadiran & output", () => {
  const d = (tanggal: string, x: Partial<HariHadir> = {}): HariHadir => ({ tanggal, jamMasuk: "08:00", jamPulang: "17:00", branchId: "b1", shiftMasuk: "08:00", shiftPulang: "17:00", libur: false, ...x });
  const absen = [d("2026-06-01"), d("2026-06-02", { jamMasuk: "09:30" }), d("2026-06-03", { jamPulang: null }), d("2026-06-07", { libur: true }), d("2026-06-04", { jamMasuk: null })];
  const a = { statusHari: "semua" as const, hari: [0, 1, 2, 3, 4, 5, 6], fullShift: false, per: "hari" as const, batas: null, lokasi: [], formula: "" }, ctx = { nominal: 10_000, gajiPokok: 0, hariKerja: 26 };
  it("menyaring hari, full shift, batas, formula, dan jumlah ketikan HR", () => {
    expect(hitungKehadiran(a, absen, ctx)).toEqual({ jumlah: 4, nilai: 40_000 }); expect(hitungKehadiran({ ...a, statusHari: "kerja" }, absen, ctx).jumlah).toBe(3); expect(hitungKehadiran({ ...a, statusHari: "libur" }, absen, ctx).jumlah).toBe(1);
    expect(hitungKehadiran({ ...a, fullShift: true, statusHari: "kerja" }, absen, ctx).jumlah).toBe(1); expect(hitungKehadiran({ ...a, batas: 2 }, absen, ctx).jumlah).toBe(2); expect(hitungKehadiran({ ...a, lokasi: ["lain"] }, absen, ctx).jumlah).toBe(0);
    expect(hitungKehadiran({ ...a, formula: "HADIR * NOMINAL / 2" }, absen, { ...ctx, diketik: 10 })).toEqual({ jumlah: 10, nilai: 50_000 });
  });
  it("jenjang", () => { const j = [{ sampai: 10, tarif: 1000 }, { sampai: null, tarif: 1500 }]; expect([0, 10, 11].map((n) => tarifJenjang(j, n))).toEqual([1000, 1000, 1500]); expect(() => parseAturanKomponen("output_berjenjang", { jenjang: [{ sampai: 10, tarif: 1 }] })).toThrow("seterusnya"); });
});
