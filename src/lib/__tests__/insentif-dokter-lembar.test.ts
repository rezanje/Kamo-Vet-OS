import { describe, expect, it } from "vitest";
import { atribusiPenjual, type BarisPenjual } from "../laporan-tenaga-penjual";
import { hitungInsentifDokter, susunBarisExcelInsentif } from "../insentif-dokter";
import {
  angkaQty, labelDicetak, labelPeriode, labelSubjudul, labelTarif, namaKlinik, rupiahDesimal, rupiahUtuh, susunLembarDokter, susunLembarSemua, tanggalPendek,
} from "../insentif-dokter-lembar";

// Fixture fiktif: nama dan dokumen tidak merujuk data nyata. Lembar dokter hanya PENYAJIAN: total harus sama dengan hitungInsentifDokter.

const DOKTER = [
  { nama: "DRH. ANLISIA RAHMAWATI", kategori: "B", persen: 0.3 },
  { nama: "DRH. DIAN FIKTIF", kategori: "Z", persen: 0.07 },
  { nama: "DRH. YANTI FIKTIF", kategori: "Y", persen: 0.0875 },
  { nama: "DRH. KOSONG FIKTIF", kategori: "Z", persen: 0.07 },
] as const;
const ITEM = [
  { item: "Infus IV", A: 13528.32, B: 20292.48 },
  { item: "Cabut Gigi", A: 12620.4, B: 18930.6 },
];
const KARYAWAN = [
  { id: "anl", nama: "DRH. ANLISIA RAHMAWATI" },
  { id: "dian", nama: "DRH. DIAN FIKTIF" },
  { id: "yanti", nama: "DRH. YANTI FIKTIF" },
  { id: "kosong", nama: "DRH. KOSONG FIKTIF" },
];

function baris(over: Partial<BarisPenjual> & { id: string }): BarisPenjual {
  return {
    dokumenId: "inv-" + over.id, dokumen: "INV-202611-" + over.id.padStart(4, "0"), href: "/x", waktu: "2026-11-05T03:00:00Z", tanggal: "2026-11-05",
    kanal: "Klinik", jenis: "Jasa", cabangId: "cmgg", cabang: "Cimanggu", pelanggan: "Pemilik Rahasia", pasien: "Pasien Rahasia",
    item: "Infus IV", qty: 1, bruto: 100000, netto: 100000, dokterId: "anl", stafId: null, penjualId: null, retur: false, ...over,
  };
}
const hitung = (rows: BarisPenjual[], dokterId?: string) =>
  hitungInsentifDokter({ atribusi: atribusiPenjual(rows), karyawan: KARYAWAN, daftarDokter: DOKTER, daftarItem: ITEM, dokterId });
const blk = (h: ReturnType<typeof hitung>, id: string) => h.dokter.find((d) => d.employeeId === id)!;

const CONTOH: BarisPenjual[] = [
  baris({ id: "1531", dokterId: "dian", item: "Konsultasi", netto: 300000, tanggal: "2026-11-02" }),
  baris({ id: "1531b", dokumenId: "inv-1531", dokumen: "INV-202611-1531", dokterId: "dian", item: "Obat Racik", netto: 200000, tanggal: "2026-11-02" }),
  baris({ id: "1540", dokterId: "dian", item: "Vaksin Paket", jenis: "Paket", netto: 120988.64, tanggal: "2026-11-10" }),
  baris({ id: "1540b", dokumenId: "inv-1540", dokumen: "INV-202611-1540", dokterId: "dian", item: "Syringe", netto: 0, bruto: 0, tanggal: "2026-11-10" }),
  baris({ id: "1541", dokterId: "dian", item: "Tabung EDTA", netto: 0, bruto: 0, tanggal: "2026-11-10" }),
  baris({ id: "1542", dokterId: "anl", item: "Infus IV", qty: 3, tanggal: "2026-11-03" }),
  baris({ id: "1543", dokterId: "anl", item: "Rontgen Tidak Terdaftar", netto: 250000, tanggal: "2026-11-03" }),
  baris({ id: "1544", dokterId: "yanti", item: "Konsultasi", netto: 1000000, cabangId: "ciawi", cabang: "Ciawi" }),
  baris({ id: "1545", dokterId: "yanti", item: "Konsultasi", netto: 500000 }),
];

describe("format angka dan tanggal (tanpa ICU)", () => {
  it("rupiah utuh/desimal, qty, tanggal pendek, periode, subtitle, tarif dan waktu cetak WIB", () => {
    expect(rupiahUtuh(43469.2)).toBe("Rp 43.469");
    expect(rupiahUtuh(620988.64)).toBe("Rp 620.989");
    expect(rupiahUtuh(-5000)).toBe("-Rp 5.000");
    expect(rupiahDesimal(620988.6363636365)).toBe("Rp 620.988,64");
    expect(rupiahDesimal(135000)).toBe("Rp 135.000,00");
    expect(rupiahDesimal(12873.42)).toBe("Rp 12.873,42");
    expect(rupiahDesimal(-100000)).toBe("-Rp 100.000,00");
    expect(angkaQty(2)).toBe("2");
    expect(angkaQty(1.5)).toBe("1,5");
    expect(angkaQty(-1)).toBe("-1");
    expect(tanggalPendek("2026-11-05")).toBe("05 Nov");
    expect(labelPeriode("2026-11-01", "2026-11-30")).toBe("1–30 November 2026");
    expect(labelPeriode("2026-10-28", "2026-11-05")).toBe("28 Oktober – 5 November 2026");
    expect(labelPeriode("2026-12-31", "2027-01-02")).toBe("31 Desember 2026 – 2 Januari 2027");
    expect(labelPeriode("2026-11-05", "2026-11-05")).toBe("5 November 2026");
    expect(namaKlinik("Kamo Pets Clinic Cimanggu")).toBe("Kamo Pets Clinic Cimanggu");
    expect(namaKlinik("Cimanggu")).toBe("Kamo Pets Clinic Cimanggu");
    expect(labelSubjudul(["Kamo Pets Clinic Cimanggu"], "2026-11-01", "2026-11-30")).toBe("KAMO PETS CLINIC CIMANGGU • PERIODE 1–30 NOVEMBER 2026");
    expect(labelSubjudul(["A", "B"], "2026-11-01", "2026-11-30")).toBe("KAMO PETS CLINIC • PERIODE 1–30 NOVEMBER 2026");
    expect(labelTarif({ jenis: "persen", persen: 0.07 })).toBe("7% dari omset cabang");
    expect(labelTarif({ jenis: "persen", persen: 0.0875 })).toBe("8,75% dari omset cabang");
    expect(labelTarif({ jenis: "nominal", persen: 0 })).toBe("Nominal per tindakan");
    // 05 Des 2026 17:30 UTC = 06 Des 2026 00:30 WIB
    expect(labelDicetak(new Date("2026-12-05T17:30:00Z"))).toBe("06 Des 2026 00:30 WIB");
    expect(labelDicetak(new Date("2026-12-05T07:05:00Z"))).toBe("05 Des 2026 14:05 WIB");
  });
});

describe("lembar dokter V/X/Y/Z", () => {
  it("total, omset dan insentif cabang IDENTIK dengan hitungInsentifDokter (dan Excel); tidak dihitung ulang", () => {
    const h = hitung(CONTOH);
    const dian = susunLembarDokter(blk(h, "dian"));
    expect(dian.total).toBe(blk(h, "dian").total);
    expect(dian.total).toBe(43469);
    expect(dian.cabang).toHaveLength(1);
    expect(dian.cabang[0]).toMatchObject({ cabang: "Cimanggu", omset: 620988.64, persen: 0.07, insentif: 43469 });
    const { lembar } = susunLembarSemua(h);
    expect(lembar.reduce((j, l) => j + l.total, 0)).toBe(h.totalSemua);
    for (const l of lembar) expect(l.total).toBe(blk(h, l.employeeId).total);
    const excel = susunBarisExcelInsentif(h, "semua");
    expect(excel[excel.length - 1][14]).toBe(h.totalSemua);
    expect(lembar.reduce((j, l) => j + l.cabang.reduce((k, c) => k + c.insentif, 0), 0)).toBe(h.totalSemua);
  });

  it("baris Rp 0 (isi paket) dan kelompok Tidak ada insentif tidak ikut; nomor dokumen lengkap, pelanggan / pasien ada", () => {
    const dian = susunLembarDokter(blk(hitung(CONTOH), "dian"));
    const baris = dian.cabang.flatMap((c) => c.baris);
    expect(baris.map((r) => r.item)).toEqual(["Konsultasi", "Obat Racik", "Vaksin Paket"]);
    expect(baris.map((r) => r.dokumen)).toEqual(["INV-202611-1531", "INV-202611-1531", "INV-202611-1540"]);
    expect(baris[0].pelangganPasien).toBe("Pemilik Rahasia / Pasien Rahasia");
    expect(dian.jumlahBaris).toBe(3);
    expect(dian.adaDariPenjual).toBe(false);
    expect(JSON.stringify(dian)).not.toContain("Syringe");
    expect(JSON.stringify(dian)).not.toContain("Tabung EDTA");
  });

  it("satu cabang vs beberapa cabang: total per cabang dan jumlah sama dengan total dokter", () => {
    const h = hitung(CONTOH);
    const yanti = susunLembarDokter(blk(h, "yanti"));
    expect(yanti.cabang.map((c) => [c.cabang, c.omset, c.insentif])).toEqual([["Ciawi", 1000000, 87500], ["Cimanggu", 500000, 43750]]);
    expect(yanti.total).toBe(131250);
    expect(yanti.cabang.reduce((j, c) => j + c.insentif, 0)).toBe(yanti.total);
    expect(susunLembarDokter(blk(h, "dian")).cabang).toHaveLength(1);
  });

  it("isian Penjual: penanda dibawa ke baris; bendera hanya bila ada", () => {
    const h = hitung([
      baris({ id: "1", dokterId: "dian", netto: 100000 }),
      baris({ id: "2", dokterId: null, penjualId: "dian", item: "Obat Racik", netto: 50000 }),
    ]);
    const l = susunLembarDokter(blk(h, "dian"));
    expect(l.adaDariPenjual).toBe(true);
    expect(l.cabang[0].baris.filter((r) => r.dariPenjual).map((r) => r.item)).toEqual(["Obat Racik"]);
    expect(l.total).toBe(10500);
  });
});

describe("lembar dokter A/B", () => {
  const h = hitung(CONTOH);
  it("rekap per item: jumlah x insentif per unit = total; total = total dokter; item di luar daftar tidak ikut dan tidak disebut", () => {
    const anl = susunLembarDokter(blk(h, "anl"));
    expect(anl.jenis).toBe("nominal");
    expect(anl.rekap).toEqual([{ item: "Infus IV", qty: 3, tarif: 20292.48, total: Math.round(20292.48 * 3), dariPenjual: false }]);
    expect(anl.total).toBe(blk(h, "anl").total);
    expect(anl.rekap.reduce((j, g) => j + g.total, 0)).toBe(anl.total);
    expect(JSON.stringify(anl)).not.toContain("Rontgen");
    expect(anl.cabang.flatMap((c) => c.baris.map((r) => r.item))).toEqual(["Infus IV"]);
    expect(anl.cabang.reduce((j, c) => j + c.baris.reduce((k, r) => k + r.nilai, 0), 0)).toBe(anl.total);
  });

  it("rincian per transaksi hanya bila rincian=1 (bawaan mati); total tidak berubah oleh opsi", () => {
    const kecil = blk(h, "anl");
    expect(susunLembarDokter(kecil).tampilRincian).toBe(false);
    expect(susunLembarDokter(kecil, { rincian: "0" }).tampilRincian).toBe(false);
    expect(susunLembarDokter(kecil, { rincian: "1" }).tampilRincian).toBe(true);
    expect(susunLembarDokter(kecil, { rincian: "1" }).total).toBe(susunLembarDokter(kecil).total);
  });

  it("retur membalik jumlah dan total di rekap; urut total terbesar dulu", () => {
    const hh = hitung([
      baris({ id: "1", dokterId: "anl", item: "Infus IV", qty: 3 }),
      baris({ id: "2", dokterId: "anl", item: "Retur · Infus IV", namaItem: "Infus IV", qty: -1, netto: -100000, retur: true }),
      baris({ id: "3", dokterId: "anl", item: "Cabut Gigi", qty: 1 }),
    ]);
    const l = susunLembarDokter(blk(hh, "anl"));
    expect(l.rekap.map((g) => [g.item, g.qty])).toEqual([["Infus IV", 2], ["Cabut Gigi", 1]]);
    expect(l.rekap.reduce((j, g) => j + g.total, 0)).toBe(blk(hh, "anl").total);
  });

  it("A/B beberapa cabang: insentif per cabang dijumlah = total", () => {
    const hh = hitung([
      baris({ id: "1", dokterId: "anl", qty: 2 }),
      baris({ id: "2", dokterId: "anl", qty: 1, cabangId: "ciawi", cabang: "Ciawi" }),
    ]);
    const l = susunLembarDokter(blk(hh, "anl"));
    expect(l.cabang.map((c) => c.cabang)).toEqual(["Ciawi", "Cimanggu"]);
    expect(l.cabang.reduce((j, c) => j + c.insentif, 0)).toBe(l.total);
  });
});

describe("susunLembarSemua", () => {
  it("tanpa saringan dokter tanpa insentif dilewati (jumlahnya dilaporkan); dengan saringan tetap tampil kosong", () => {
    const h = hitung(CONTOH);
    const semua = susunLembarSemua(h);
    expect(semua.lembar.map((l) => l.nama)).toEqual(["DRH. ANLISIA RAHMAWATI", "DRH. DIAN FIKTIF", "DRH. YANTI FIKTIF"]);
    expect(semua.dilewati).toBe(0);
    // dokter yang hanya punya baris Rp 0 tidak dicetak tanpa saringan
    const nol = hitung([...CONTOH, baris({ id: "2000", dokterId: "kosong", item: "Syringe", netto: 0, bruto: 0 })]);
    const s2 = susunLembarSemua(nol);
    expect(s2.lembar.map((l) => l.employeeId)).not.toContain("kosong");
    expect(s2.dilewati).toBe(1);
    const pilih = susunLembarSemua(hitung(CONTOH, "kosong"), { dokterDipilih: true });
    expect(pilih.lembar).toHaveLength(1);
    expect(pilih.lembar[0]).toMatchObject({ nama: "DRH. KOSONG FIKTIF", total: 0, adaIsi: false });
  });
});
