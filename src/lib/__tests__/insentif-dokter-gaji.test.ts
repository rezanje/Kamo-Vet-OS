import { describe, expect, it } from "vitest";
import { hitungInsentifDokter } from "../insentif-dokter";
import {
  insentifMinusDinolkan, insentifTanpaSlip, jumlahInsentifDariRincian, komisiUntukSlip, komponenInsentifDokter, namaKomponenInsentif, ringkasInsentifUntukGaji,
  SUMBER_INSENTIF_DOKTER, type InsentifGaji,
} from "../insentif-dokter-gaji";
import type { HasilInsentif } from "../insentif-dokter";

const kosong = hitungInsentifDokter({ atribusi: [], karyawan: [] });
const hasil = (dokter: Partial<HasilInsentif["dokter"][number]>[]): HasilInsentif => ({
  ...kosong,
  dokter: dokter.map((d) => ({ employeeId: "x", nama: "X", namaSumber: "X", kategori: "A", persen: 0, baris: [], tidakAda: [], perCabang: [], total: 0, ...d })),
});
const cabang = (omset: number, insentif: number) => ({ cabangId: "c", cabang: "C", omset, persen: 0.1, insentif, jumlahBaris: 1, lines: [] });

describe("insentif dokter ke slip gaji", () => {
  it("meringkas total per dokter apa adanya dari laporan; omset dijumlah lintas cabang untuk V/X/Y/Z", () => {
    const per = ringkasInsentifUntukGaji(hasil([
      { employeeId: "v", nama: "Drh V", kategori: "V", persen: 0.1, perCabang: [cabang(1_000_000, 100_000), cabang(500_000, 50_000)], total: 150_000 },
      { employeeId: "b", nama: "Drh B", kategori: "B", persen: 0.3, total: 41_856 },
    ]));
    expect(per.get("v")).toEqual({ employeeId: "v", nama: "Drh V", kategori: "V", persen: 0.1, omset: 1_500_000, total: 150_000 });
    expect(per.get("b")).toEqual(expect.objectContaining({ kategori: "B", omset: null, total: 41_856 }));
  });

  it("nama baris slip menyebut kategori dan dasar hitungnya", () => {
    const a: InsentifGaji = { employeeId: "a", nama: "A", kategori: "A", persen: 0.3, omset: null, total: 1 };
    expect(namaKomponenInsentif(a)).toBe("Insentif dokter (kategori A · nominal per item)");
    expect(namaKomponenInsentif({ ...a, kategori: "Z", persen: 0.07, omset: 10 })).toBe("Insentif dokter (kategori Z · 7% omset)");
  });

  it("insentif nol tidak membuat baris slip", () => {
    expect(komponenInsentifDokter(undefined)).toBeNull();
    expect(komponenInsentifDokter({ employeeId: "a", nama: "A", kategori: "A", persen: 0, omset: null, total: 0 })).toBeNull();
  });

  it("insentif milik karyawan yang tidak digaji dilaporkan, bukan hilang diam-diam", () => {
    const per = new Map<string, InsentifGaji>([
      ["aktif", { employeeId: "aktif", nama: "Aktif", kategori: "A", persen: 0, omset: null, total: 10 }],
      ["keluar", { employeeId: "keluar", nama: "Keluar", kategori: "A", persen: 0, omset: null, total: 20 }],
      ["nol", { employeeId: "nol", nama: "Nol", kategori: "A", persen: 0, omset: null, total: 0 }],
    ]);
    expect(insentifTanpaSlip(per, new Set(["aktif"])).map((i) => i.employeeId)).toEqual(["keluar"]);
  });

  it("jumlah insentif dibaca ulang dari rincian slip tersimpan", () => {
    expect(jumlahInsentifDariRincian([{ source: SUMBER_INSENTIF_DOKTER, amount: 5 }, { source: "klinik", amount: 7 }])).toBe(5);
    expect(jumlahInsentifDariRincian(null)).toBe(0);
  });

  it("default aman: insentif minus tidak memotong gaji (tanpa baris slip) dan dilaporkan", () => {
    const minus: InsentifGaji = { employeeId: "a", nama: "A", kategori: "A", persen: 0, omset: null, total: -13_952 };
    expect(komponenInsentifDokter(minus)).toBeNull();
    expect(insentifMinusDinolkan(minus)).toBe(-13_952);
    expect(insentifMinusDinolkan({ ...minus, total: 5 })).toBe(0);
    expect(insentifMinusDinolkan(undefined)).toBe(0);
  });

  it("default aman: dokter berkategori insentif tidak dibayar Komisi Penjual (tidak dobel); karyawan lain tetap", () => {
    const dokter: InsentifGaji = { employeeId: "d", nama: "D", kategori: "Z", persen: 0.07, omset: 0, total: 0 };
    expect(komisiUntukSlip(50_000, dokter)).toEqual({ dibayar: 0, dilewati: 50_000 });
    expect(komisiUntukSlip(50_000, undefined)).toEqual({ dibayar: 50_000, dilewati: 0 });
    expect(komisiUntukSlip(0, dokter)).toEqual({ dibayar: 0, dilewati: 0 });
  });
});
