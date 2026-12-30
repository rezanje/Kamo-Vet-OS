import { describe, expect, it } from "vitest";
import { CONFIG_AWAL } from "../config";
import { hitungHadirPenuh, hitungPerShift, parseAturanKomponen, type HariHadir } from "../komponen";
import { hitungKomponenSlip, susunSlip, tanggalDibayarPerShift } from "../susun-slip";
import { tampilkanSlip, type PayrollBaris } from "../tampilan";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [S1, S2, FULL, MIDDLE, PANDU, LAIN] = [1, 2, 3, 4, 11, 12].map(id);
const d = (tanggal: string, x: Partial<HariHadir> = {}): HariHadir => ({ tanggal, jamMasuk: "08:00", jamPulang: "14:00", branchId: PANDU, shiftId: S1, shiftNama: "UJI Shift 1", shiftMasuk: "08:00", shiftPulang: "14:00", libur: false, ...x });
const shift = [{ id: S1, nominal: 120_000 }, { id: S2, nominal: 120_000 }, { id: FULL, nominal: 240_000 }];
const aturan = parseAturanKomponen("kehadiran", { cara: "shift", shift, lokasi: [PANDU] });

describe("uang duduk per shift", () => {
  it("nominal tetap per shift, tidak ikut lama jam absen", () => {
    const r = hitungPerShift(aturan, [d("2026-11-01"), d("2026-11-02", { jamPulang: "23:00" }), d("2026-11-03", { jamPulang: "09:00" }), d("2026-11-04", { jamPulang: null }), d("2026-11-05", { shiftId: FULL, shiftNama: "UJI Full" })]);
    expect(r).toEqual({ nilai: 4 * 120_000 + 240_000, tanpaTarif: [], keterangan: "UJI Shift 1: 4 × Rp 120.000 + UJI Full: 1 × Rp 240.000" });
  });
  it("shift tidak terdaftar, tanpa jadwal, cabang lain, cabang kosong, atau tidak absen = tidak dibayar", () => {
    const r = hitungPerShift(aturan, [d("2026-11-01", { shiftId: MIDDLE }), d("2026-11-02", { shiftId: null }), d("2026-11-03", { branchId: LAIN }), d("2026-11-04", { branchId: null }), d("2026-11-05", { jamMasuk: null })]);
    expect(r).toEqual({ nilai: 0, keterangan: "Tidak ada shift yang cocok", tanpaTarif: ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04"] });
    expect(hitungPerShift({ ...aturan, lokasi: [] }, [d("2026-11-03", { branchId: LAIN })]).nilai).toBe(120_000);
  });
  it("menolak daftar kosong, shift kosong, dobel, dan nominal nol", () => {
    const p = (s: unknown) => () => parseAturanKomponen("kehadiran", { cara: "shift", shift: s });
    expect(p([])).toThrow("minimal satu shift"); expect(p([{ id: "", nominal: 1 }])).toThrow("belum dipilih"); expect(p([shift[0], shift[0]])).toThrow("dua kali");
    expect(p([{ id: S1, nominal: 0 }])).toThrow("lebih dari 0"); expect(p([{ id: S1, nominal: -5 }])).toThrow("lebih dari 0"); expect(p([{ id: S1 }])).toThrow("lebih dari 0"); expect(() => parseAturanKomponen("kehadiran", { cara: "x" })).toThrow("Cara hitung");
  });
  it("aturan lama tanpa cara tetap per hari hadir", () => expect(parseAturanKomponen("kehadiran", { statusHari: "semua", hari: [1] })).toMatchObject({ cara: "hadir", shift: [], hari: [1] }));
});

describe("hadir penuh", () => {
  const jadwal = ["2026-11-02", "2026-11-03", "2026-11-04"].map((tanggal) => ({ tanggal, isLibur: false, jamMasuk: "08:00" })).concat({ tanggal: "2026-11-08", isLibur: true, jamMasuk: null as unknown as string });
  const semua = [d("2026-11-02"), d("2026-11-03"), d("2026-11-04")], ctx = { nominal: 100_000, telatMulai: 1, utuh: true };
  it("dibayar sekali bila semua hari kerja hadir tanpa telat; hari libur tidak dihitung", () => expect(hitungHadirPenuh(jadwal, semua, ctx)).toEqual({ nilai: 100_000, keterangan: "Hadir penuh 3 hari, tanpa telat" }));
  it("satu hari bolos atau telat = nol, dengan sebabnya", () => {
    expect(hitungHadirPenuh(jadwal, semua.slice(1), ctx)).toEqual({ nilai: 0, keterangan: "Tidak dibayar: 1 hari tidak hadir" });
    const telat = [d("2026-11-02", { jamMasuk: "08:04" }), ...semua.slice(1)];
    expect(hitungHadirPenuh(jadwal, telat, ctx)).toEqual({ nilai: 0, keterangan: "Tidak dibayar: 1 hari telat" });
    // Batas telat mengikuti Aturan gaji.
    expect(hitungHadirPenuh(jadwal, telat, { ...ctx, telatMulai: 5 }).nilai).toBe(100_000); expect(hitungHadirPenuh(jadwal, semua, { ...ctx, telatMulai: 0 }).nilai).toBe(100_000);
  });
  it("hari yang belum lewat tidak dihitung bolos", () => {
    expect(hitungHadirPenuh(jadwal, semua.slice(0, 1), { ...ctx, hariIni: "2026-11-03" })).toEqual({ nilai: 100_000, keterangan: "Hadir penuh 1 hari, tanpa telat (2 hari belum lewat)" });
    expect(hitungHadirPenuh(jadwal, [], { ...ctx, hariIni: "2026-11-02" })).toEqual({ nilai: 0, keterangan: "Belum dihitung: hari kerjanya belum lewat" });
    expect(hitungHadirPenuh(jadwal, [], { ...ctx, hariIni: "2026-11-03" }).keterangan).toBe("Tidak dibayar: 1 hari tidak hadir");
  });
  it("jadwal kosong atau tidak bekerja sebulan = nol", () => { expect(hitungHadirPenuh([], semua, ctx)).toEqual({ nilai: 0, keterangan: "Tidak dibayar: jadwal belum diisi" }); expect(hitungHadirPenuh(jadwal, semua, { ...ctx, utuh: false }).nilai).toBe(0); });
});

describe("di slip", () => {
  const master = (nama: string, a: unknown, nominal = 0) => ({ nama, tipe: "tunjangan", nominal, is_active: true, calculation_basis: "fixed", sales_source: "semua", sales_scope: "employee", rate_percent: 0, tipe_komponen: "kehadiran", kena_pajak: true, aturan: a });
  const komp = (componentId: string, nama: string, a: unknown, nominal = 0) => ({ componentId, master: master(nama, a, nominal), nominal, ratePercent: 0, asal: "template" as const, turnover: null });
  const j = (tanggal: string, shiftId = S1, x = {}) => ({ tanggal, isLibur: false, jamMasuk: "08:00", jamPulang: "14:00", shiftId, shiftNama: "UJI Shift 1", shiftBranchId: null as string | null, ...x });
  const a = (tanggal: string, branchId: string | null = PANDU) => ({ tanggal, jamMasuk: "08:00", jamPulang: "14:00", branchId });
  const diLain = parseAturanKomponen("kehadiran", { cara: "shift", shift: [{ id: S1, nominal: 90_000 }], lokasi: [LAIN] });
  const jalan = (x: Partial<Parameters<typeof hitungKomponenSlip>[0]> = {}) => hitungKomponenSlip({ komponen: [komp("p", "UJI Pandu", aturan), komp("l", "UJI Lain", diLain)], manual: [], isian: new Map(), gajiPokok: 0, akhir: "2026-11-30", cutoffHari: null,
    jadwal: [j("2026-11-02"), j("2026-11-03"), j("2026-11-04", MIDDLE)], absen: [a("2026-11-02"), a("2026-11-03", LAIN), a("2026-11-04")], ...x });
  const susun = (komponen: ReturnType<typeof jalan>) => susunSlip({ komponen, config: CONFIG_AWAL, karyawan: { id: "u", jabatan: null, departemen: null }, profil: undefined, isian: new Map(), gajiPenuh: 1_000_000, prorata: null, lembur: [], libur: new Map(), periode: "2026-11", akhir: "2026-11-30", berhenti: null, brutoSlipLain: 0,
    input: { gajiPokok: 1_000_000, jamLembur: 0, reimburse: 0, komisi: 0, kasbon: [], penyesuaian: 0, jadwal: [], absen: [], tanggalCuti: [], aturan: { telat_mulai_menit: 1, telat_blok_menit: 5, telat_nominal_per_blok: 0, telat_maks: 0, bolos_per_hari: 0, lembur_per_jam: 0 } } });

  it("dua cabang dua tarif; hanya hari yang tidak dibayar komponen MANA PUN yang diperingatkan", () => {
    const b = jalan(), r = susun(b);
    expect(b.map((x) => x.amount)).toEqual([120_000, 90_000]); expect(r.rincian.total).toBe(1_210_000);
    expect(r.rincianHitung.peringatan).toEqual([{ blokir: false, teks: "Hadir tanggal 04/11/2026 tidak dapat bayaran per shift. Cek jadwal shift dan cabangnya" }]);
  });
  it("koreksi absen tanpa cabang memakai cabang milik shift", () => {
    const k = [komp("p", "UJI Pandu", aturan)];
    expect(jalan({ komponen: k, jadwal: [j("2026-11-02", S1, { shiftBranchId: PANDU })], absen: [a("2026-11-02", null)] })[0].amount).toBe(120_000);
    expect(jalan({ komponen: k, jadwal: [j("2026-11-02")], absen: [a("2026-11-02", null)] })[0].amount).toBe(0);
  });
  it("nominal boleh diganti HR, pengali tidak; keterangan tampil di slip", () => {
    const isi = (x: object) => new Map([["komp:p", { kunci: "komp:p", pengali: null, nominal: null, catatan: null, ...x }]]);
    expect(jalan({ isian: isi({ pengali: 20 }) })[0]).toMatchObject({ amount: 120_000, diubah: false });
    const b = jalan({ isian: isi({ nominal: 50_000 }) }); expect(b[0]).toMatchObject({ amount: 50_000, otomatis: 120_000, diubah: true });
    const t = tampilkanSlip({ id: "s", gaji_pokok: 0, total: 0, component_breakdown: b, rincian_hitung: null } as unknown as PayrollBaris).pendapatan.find((x) => x.nama === "UJI Pandu");
    expect(t).toMatchObject({ ubahPengali: false, ubahNominal: true, keterangan: "UJI Shift 1: 1 × Rp 120.000" });
  });
  it("hadir penuh memakai batas telat dan rentang kerja yang dikirim", () => {
    const k = [komp("h", "UJI Kerajinan", parseAturanKomponen("kehadiran", { cara: "penuh" }), 100_000)], jadwal = [j("2026-11-02"), j("2026-11-03")], absen = [a("2026-11-02"), { ...a("2026-11-03"), jamMasuk: "08:03" }];
    expect(jalan({ komponen: k, jadwal, absen })[0].amount).toBe(0); expect(jalan({ komponen: k, jadwal, absen, telatMulai: 5 })[0].amount).toBe(100_000); expect(jalan({ komponen: k, jadwal, absen, telatMulai: 5, utuh: false })[0].amount).toBe(0);
    expect(susun(jalan({ komponen: k, jadwal, absen })).rincianHitung.peringatan).toBeUndefined();
  });
  it("shift per kehadiran yang tidak dihadiri tidak kena potongan bolos lagi; shift lain dan komponen potongan tetap", () => {
    const master = (a: unknown, tipe = "tunjangan") => ({ master: { tipe, tipe_komponen: "kehadiran", aturan: a } });
    const jadwal = [j("2026-11-02"), j("2026-11-03"), j("2026-11-04", MIDDLE), j("2026-11-05", S1, { shiftBranchId: LAIN }), j("2026-11-06", S1, { isLibur: true })];
    expect(tanggalDibayarPerShift([master(aturan)], jadwal)).toEqual(["2026-11-02", "2026-11-03"]);
    expect(tanggalDibayarPerShift([master(aturan, "potongan"), master(parseAturanKomponen("kehadiran", { cara: "penuh" }))], jadwal)).toEqual([]);
    const hitung = (bolos: number) => susunSlip({ input: { gajiPokok: 1_000_000, jadwal, absen: [a("2026-11-02")], tanggalCuti: [], tanggalPerShift: tanggalDibayarPerShift([master(aturan)], jadwal), jamLembur: 0, reimburse: 0, komisi: 0, kasbon: [], penyesuaian: 0,
      aturan: { telat_mulai_menit: 1, telat_blok_menit: 5, telat_nominal_per_blok: 0, telat_maks: 0, bolos_per_hari: bolos, lembur_per_jam: 0 } }, komponen: [], config: {}, karyawan: { id: "u", jabatan: null, departemen: null }, profil: undefined, isian: new Map(), gajiPenuh: 1_000_000, prorata: null, lembur: [], libur: new Map(), periode: "2026-11", akhir: "2026-11-30", berhenti: null, brutoSlipLain: 0 });
    // Tidak hadir 3, 4, 5 Nov: hanya tanggal 3 yang dibayar per shift, jadi dua hari lainnya tetap dipotong.
    const { rincian: g, rincianHitung } = hitung(100_000);
    expect(g).toMatchObject({ hariBolos: 3, hariBolosPerShift: 1, potonganBolos: 200_000, total: 800_000 }); expect(rincianHitung.bolosPerShift).toBe(1);
    const t = tampilkanSlip({ id: "s", employee_id: "u", status: "draft", gaji_pokok: g.gajiPokok, total: g.total, upah_lembur: 0, jam_lembur: 0, komisi: 0, reimburse: 0, penyesuaian: 0, potongan_telat: 0, potongan_bolos: g.potonganBolos, menit_telat: 0, hari_bolos: g.hariBolos, hari_kerja: 4, hari_hadir: 1, cicilan_kasbon: 0, dibayar_tunai: 0, catatan: null, component_breakdown: [], rincian_hitung: rincianHitung });
    expect(t.potongan).toMatchObject([{ id: "bolos", nominal: 200_000, keterangan: "2 hari" }]);
    expect(hitung(0).rincianHitung.bolosPerShift).toBeUndefined();
  });
});
