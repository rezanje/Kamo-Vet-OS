import { describe, expect, it } from "vitest";
import { hitungGaji, jurnalPenggajian, pecahKas, type InputGaji } from "../../payroll";
import { CONFIG_AWAL, type PayrollConfigTersimpan } from "../config";
import { barisKomponenRun, susunRun, ubahBarisRun, type BarisRun } from "../run";
import { GAJI_POKOK_KOSONG, hitungKomponenSlip, susunSlip, type BarisRincian, type Isian } from "../susun-slip";
import { tampilkanRun, tampilkanSlip, type PayrollBaris } from "../tampilan";

const input: Omit<InputGaji, "komponen"> = { gajiPokok: 4_000_000, jamLembur: 2, reimburse: 50_000, komisi: 100_000, kasbon: [], penyesuaian: 0,
  aturan: { telat_mulai_menit: 1, telat_blok_menit: 5, telat_nominal_per_blok: 0, telat_maks: 0, bolos_per_hari: 100_000, lembur_per_jam: 20_000 }, jadwal: [], absen: [], tanggalCuti: [] };
const tetap: BarisRincian = { name: "Tunjangan UJI", type: "tunjangan", basis: null, ratePercent: null, amount: 500_000, source: null, scope: null, tetap: true, kenaPajak: true, kunci: "komp:x" };
const susun = (config: PayrollConfigTersimpan, x: Partial<Parameters<typeof susunSlip>[0]> = {}) => susunSlip({ input, komponen: [tetap], config, karyawan: { id: "u", jabatan: null, departemen: null }, profil: undefined, isian: new Map(), gajiPenuh: 4_000_000, prorata: null,
  lembur: [{ tanggal: "2026-06-03", jam: 2 }], libur: new Map(), periode: "2026-06", akhir: "2026-06-30", berhenti: null, brutoSlipLain: 0, ...x });
const isian = (kunci: string, x: Partial<Isian>) => new Map([[kunci, { kunci, pengali: null, nominal: null, catatan: null, ...x }]]);

describe("slip bulanan", () => {
  it("pengaturan kosong ATAU semua saklar mati = persis hitungan lama", () => {
    const lama = hitungGaji({ ...input, komponen: [{ tipe: "tunjangan", nominal: 500_000 }] });
    for (const c of [{}, CONFIG_AWAL]) { const r = susun(c); expect(r.rincian).toEqual(lama); expect(r.baris).toEqual([tetap]); expect(r.rincianHitung.peringatan).toBeUndefined(); }
  });
  const bpjs = { ...CONFIG_AWAL.bpjs, kesehatan: true, ketenagakerjaan: true, domisili: "DKI Jakarta", ump: [{ provinsi: "DKI Jakarta", total: 1_000_000 }] };
  it("BPJS → PPh → pembulatan; jumlah baris tampil = take home pay", () => {
    const r = susun({ bpjs, pajak: { ...CONFIG_AWAL.pajak, aktif: true }, pembulatan: { aktif: true, periode: "semua", satuan: 1000, jenis: "atas" } }, { profil: { employee_id: "u", ptkp: "TK/0", wp_luar_negeri: false, ikut_kesehatan: true, ikut_ketenagakerjaan: true, ikut_pensiun: true, bpjs_ump_provinsi: null, bpjs_basis_lain: null, tgl_berhenti: null } });
    expect(r.rincian.total % 1000).toBe(0);
    expect(r.rincianHitung.pph!.bruto).toBe(4_000_000 + 40_000 + 100_000 + 500_000 + r.rincianHitung.pph!.premi);
    const g = r.rincian, t = tampilkanSlip({ id: "s", employee_id: "u", status: "draft", gaji_pokok: g.gajiPokok, total: g.total, upah_lembur: g.upahLembur, jam_lembur: 2, komisi: g.komisi, reimburse: g.reimburse, penyesuaian: 0, potongan_telat: g.potonganTelat, potongan_bolos: g.potonganBolos, menit_telat: 0, hari_bolos: 0, hari_kerja: 0, hari_hadir: 0, cicilan_kasbon: 0, dibayar_tunai: 1_000_000, catatan: null, component_breakdown: r.baris, rincian_hitung: r.rincianHitung } as PayrollBaris);
    expect(t.totalPendapatan - t.totalPotongan).toBeCloseTo(t.total, 5); expect(t.tunai + t.transfer).toBe(t.total);
  });
  it("gaji pokok Rp 0 diperingatkan tanpa menahan dan tanpa mengubah angka; gaji terisi tidak", () => {
    const kosong = { ...input, gajiPokok: 0 }, r = susun({}, { input: kosong, gajiPenuh: 0 });
    expect(r.rincianHitung.peringatan).toEqual([{ blokir: false, teks: GAJI_POKOK_KOSONG }]);
    expect(r.rincian).toEqual(hitungGaji({ ...kosong, komponen: [{ tipe: "tunjangan", nominal: 500_000 }] }));
    expect(susun({}).rincianHitung.peringatan).toBeUndefined();
  });
  it("Desember menahan pembayaran sampai PPh diisi", () => {
    const c = { pajak: { ...CONFIG_AWAL.pajak, aktif: true } };
    expect(susun(c, { periode: "2026-12", akhir: "2026-12-31" }).rincianHitung.peringatan?.some((p) => p.blokir)).toBe(true);
    const r = susun(c, { periode: "2026-12", akhir: "2026-12-31", isian: isian("pph21", { nominal: 75_000 }) });
    expect(r.rincianHitung.peringatan).toBeUndefined(); expect(r.baris.find((b) => b.kunci === "pph21")).toMatchObject({ amount: 75_000, diubah: true });
  });
  it("lembur manual menang atas tab Lembur; lembur tanpa aturan menahan", () => {
    const lembur = { ...CONFIG_AWAL.lembur, aktif: true, aturan: [] };
    expect(susun({ lembur }).rincianHitung.peringatan?.[0].blokir).toBe(true);
    const r = susun({ lembur }, { isian: isian("lembur", { nominal: 99_000 }) }); expect(r.rincian.upahLembur).toBe(99_000); expect(r.rincianHitung.peringatan).toBeUndefined();
  });
  it("cutoff N hari hanya menghitung N hari terakhir", () => {
    const m = { nama: "Makan UJI", tipe: "tunjangan", nominal: 10_000, is_active: true, calculation_basis: "fixed", sales_source: "semua", sales_scope: "employee", rate_percent: 0, tipe_komponen: "kehadiran", kena_pajak: false, aturan: { statusHari: "semua", hari: [0, 1, 2, 3, 4, 5, 6] } };
    const absen = ["2026-06-20", "2026-06-21", "2026-06-30"].map((tanggal) => ({ tanggal, jamMasuk: "08:00", jamPulang: "17:00", branchId: null }));
    const h = (cutoffHari: number | null) => hitungKomponenSlip({ komponen: [{ componentId: "x", master: m, nominal: 10_000, ratePercent: 0, asal: "template", turnover: null }], manual: [], isian: new Map(), gajiPokok: 0, jadwal: [], absen, akhir: "2026-06-30", cutoffHari })[0].amount;
    expect([h(null), h(10), h(1)]).toEqual([30_000, 20_000, 10_000]);
  });
});

describe("slip tidak tetap", () => {
  const b = (x: Partial<BarisRun>): BarisRun => ({ id: "a", nama: "THR UJI", tipe: "tunjangan", nominal: 1_001, kenaPajak: true, asal: "auto", otomatis: 1_001, ...x });
  it("total, bruto pajak, pembulatan dibuat ulang bukan ditumpuk", () => {
    const c = { aktif: true, periode: "tidak_tetap" as const, satuan: 10, jenis: "atas" as const }, r = susunRun([b({}), b({ id: "p", tipe: "potongan", nominal: 100, kenaPajak: false })], c);
    expect(r).toMatchObject({ total: 910, brutoPajak: 1_001 }); expect(susunRun(r.baris, c)).toEqual(r); expect(susunRun([b({})], { ...c, periode: "tetap" }).total).toBe(1_001);
    const t = tampilkanRun({ baris: r.baris, total: r.total, dibayar_tunai: 0 }); expect(t.totalPendapatan - t.totalPotongan).toBe(910);
  });
  it("potongan melebihi pendapatan ditolak; kosongkan isian = kembali otomatis", () => {
    expect(() => susunRun([b({ tipe: "potongan" })], undefined)).toThrow("Potongan");
    const u = ubahBarisRun(b({}), { nominal: 5_000 }); expect(u).toMatchObject({ nominal: 5_000, diubah: true }); expect(ubahBarisRun(u, { nominal: null })).toMatchObject({ nominal: 1_001, diubah: false });
    expect(ubahBarisRun(b({ pengali: 0, tarif: 0, jenjang: [{ sampai: 5, tarif: 100 }, { sampai: null, tarif: 200 }] }), { pengali: 6 }).nominal).toBe(1_200);
  });
  it("komponen kehadiran ditolak", () => expect(() => barisKomponenRun({ componentId: "x", nominal: 1, ratePercent: 0, asal: "template", master: { nama: "M", tipe: "tunjangan", nominal: 1, is_active: true, calculation_basis: "fixed", sales_source: "", sales_scope: "", rate_percent: 0, tipe_komponen: "kehadiran" } })).toThrow("slip tetap"));
});

describe("jurnal", () => {
  const seimbang = (l: { debit: number; credit: number }[]) => expect(l.reduce((s, x) => s + x.debit - x.credit, 0)).toBe(0);
  it("iuran masuk utang, beban perusahaan terpisah, kas tunai/transfer dipecah, tetap seimbang", () => {
    const l = jurnalPenggajian("110101", 3_000_000, [{ akun: "110401", jumlah: 200_000 }], [{ akunUtang: "300009", jumlah: 100_000 }, { akunUtang: "300009", jumlah: 250_000, beban: "710009" }]);
    seimbang(l); expect(l.find((x) => x.code === "300009")!.credit).toBe(350_000); expect(l.find((x) => x.code === "710009")!.debit).toBe(250_000);
    const p = pecahKas(l, "110101", "110001", 500_000); seimbang(p); expect(p.find((x) => x.code === "110101")!.credit).toBe(2_500_000);
    expect(() => pecahKas(l, "110101", "110001", 9_000_000)).toThrow("melebihi"); expect(pecahKas(l, "110101", "110001", 0)).toBe(l);
  });
});
