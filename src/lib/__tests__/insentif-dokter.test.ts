import { describe, expect, it } from "vitest";
import { atribusiPenjual, type BarisPenjual } from "../laporan-tenaga-penjual";
import {
  ALASAN_BASIS_OMSET, ALASAN_NILAI_NOL, ALASAN_PENJUAL_LAMA, ALASAN_TIDAK_DI_DAFTAR,
  bangunIndeksItem, cocokkanDokter, hitungInsentifDokter, kunciLonggar, labelPersen,
  normalisasiItem, normalisasiNamaDokter, susunBarisExcelInsentif,
} from "../insentif-dokter";
import { INSENTIF_DOKTER, INSENTIF_ITEM_NOMINAL } from "../insentif-dokter-config";

// Fixture fiktif: nama dan dokumen tidak merujuk data nyata.

const DAFTAR_DOKTER = [
  { nama: "DRH. ANLISIA RAHMAWATI", kategori: "B", persen: 0.3 },
  { nama: "DRH. RAHMI MAULIDYA", kategori: "A", persen: 0.2 },
  { nama: "DRH RAIS HAMIDY", kategori: "X", persen: 0.105 },
  { nama: "DRH. TIDAK ADA", kategori: "Z", persen: 0.07 },
] as const;
const DAFTAR_ITEM = [
  { item: "Infus IV", A: 13528.32, B: 20292.48 },
  { item: "Promo Vaccine Pentacat", A: 10000, B: 15000 },
  { item: "Cabut Gigi", A: 12620.4, B: 18930.6 },
];
const KARYAWAN = [
  { id: "anl", nama: "DRH. ANLISIA RAHMAWATI" },
  { id: "rah", nama: "DRH. RAHMI MAULIDYA" },
  { id: "rais", nama: "DRH. RAIS HAMIDY" }, // berbeda titik dari berkas sumber
  { id: "tanpa", nama: "DRH. TANPA KATEGORI" },
  { id: "kasir", nama: "Kasir Fiktif" },
];

function baris(over: Partial<BarisPenjual> & { id: string }): BarisPenjual {
  return {
    dokumenId: "inv-" + over.id, dokumen: "INV-" + over.id, href: "/x", waktu: "2026-11-05T03:00:00Z", tanggal: "2026-11-05",
    kanal: "Klinik", jenis: "Jasa", cabangId: "cmgg", cabang: "Cimanggu", pelanggan: "Pemilik", pasien: "Milo",
    item: "Infus IV", qty: 1, bruto: 100000, netto: 100000, dokterId: "anl", stafId: null, penjualId: null, retur: false, ...over,
  };
}

const hitung = (rows: BarisPenjual[], extra: { dokterId?: string } = {}) =>
  hitungInsentifDokter({ atribusi: atribusiPenjual(rows), karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER, daftarItem: DAFTAR_ITEM, ...extra });
const blok = (h: ReturnType<typeof hitung>, id: string) => h.dokter.find((d) => d.employeeId === id)!;

describe("normalisasi nama", () => {
  it("nama dokter: titik, spasi tepi/ganda, dan huruf besar/kecil tidak membedakan", () => {
    expect(normalisasiNamaDokter("DRH. RAIS HAMIDY ")).toBe(normalisasiNamaDokter("drh  rais hamidy"));
    expect(normalisasiNamaDokter("DRH RAIS HAMIDY")).toBe("drh rais hamidy");
    expect(normalisasiNamaDokter("DRH. M DWI")).not.toBe(normalisasiNamaDokter("DRH. M"));
  });
  it("nama item: trim, huruf kecil, spasi ganda dirapatkan; tanda baca TIDAK dihapus", () => {
    expect(normalisasiItem("  Infus   IV ")).toBe("infus iv");
    expect(normalisasiItem("Infus-IV")).not.toBe(normalisasiItem("Infus IV"));
    expect(kunciLonggar("Infus-IV")).toBe(kunciLonggar("infus iv"));
  });
});

describe("pencocokan dokter", () => {
  it("mencocokkan nama berbeda titik dan melaporkan dokter yang tidak ada di karyawan", () => {
    const c = cocokkanDokter(KARYAWAN, DAFTAR_DOKTER);
    expect(c.perKaryawan.get("rais")?.kategori).toBe("X");
    expect(c.tidakCocok.map((d) => d.nama)).toEqual(["DRH. TIDAK ADA"]);
    expect(c.perKaryawan.has("tanpa")).toBe(false);
  });
  it("nama yang cocok dengan dua karyawan ditandai ganda dan nama kembar di daftar dilaporkan", () => {
    const c = cocokkanDokter([...KARYAWAN, { id: "rais2", nama: "drh rais hamidy" }], [...DAFTAR_DOKTER, { nama: "Drh Anlisia Rahmawati ", kategori: "A", persen: 0.2 }]);
    expect(c.ganda).toEqual([{ dokter: DAFTAR_DOKTER[2], karyawanIds: ["rais", "rais2"] }]);
    expect(c.kembarDiDaftar).toEqual(["Drh Anlisia Rahmawati "]);
  });
  it("konfigurasi nyata: 27 dokter, kategori sah, persen V/X/Y/Z > 0, nama item unik", () => {
    expect(INSENTIF_DOKTER).toHaveLength(27);
    expect(INSENTIF_ITEM_NOMINAL).toHaveLength(243);
    for (const d of INSENTIF_DOKTER) {
      expect(["A", "B", "V", "X", "Y", "Z"]).toContain(d.kategori);
      if (["V", "X", "Y", "Z"].includes(d.kategori)) expect(d.persen).toBeGreaterThan(0);
    }
    expect(cocokkanDokter([], INSENTIF_DOKTER).kembarDiDaftar).toEqual([]);
    expect(bangunIndeksItem().kembar).toEqual([]);
    for (const i of INSENTIF_ITEM_NOMINAL) expect(i.B).toBeGreaterThanOrEqual(i.A);
  });
});

describe("kategori A/B: nominal tetap x qty", () => {
  it("B memakai kolom B x qty, A memakai kolom A; nama item dinormalisasi", () => {
    const h = hitung([
      baris({ id: "1", item: "  infus  iv ", qty: 2 }),
      baris({ id: "2", dokterId: "rah", item: "Infus IV", qty: 3 }),
    ]);
    const anl = blok(h, "anl");
    expect(anl.kategori).toBe("B");
    expect(anl.baris).toHaveLength(1);
    expect(anl.baris[0]).toMatchObject({ tarif: 20292.48, insentif: 40585, status: "ada" });
    expect(blok(h, "rah").baris[0]).toMatchObject({ tarif: 13528.32, insentif: 40585 });
    expect(anl.total).toBe(40585);
    expect(h.totalSemua).toBe(81170);
  });

  it("kepala paket cocok dengan nama Grup; isi paket (netto 0) tidak dapat dan masuk kelompok Tidak ada insentif dengan alasan", () => {
    const h = hitung([
      baris({ id: "kepala", item: "Promo Vaccine Pentacat", jenis: "Paket", qty: 2, netto: 300000, itemId: "p", namaItem: "Promo Vaccine Pentacat" }),
      baris({ id: "isi1", item: "Infus IV", qty: 2, netto: 0, bruto: 0 }), // isi bernama sama dengan item daftar, tetapi netto 0
      baris({ id: "isi2", item: "Vaksin Pentacat", qty: 2, netto: 0, bruto: 0 }),
    ]);
    const anl = blok(h, "anl");
    expect(anl.baris.map((r) => [r.item, r.insentif])).toEqual([["Promo Vaccine Pentacat", 30000]]);
    expect(anl.tidakAda.map((r) => [r.item, r.alasan])).toEqual([
      ["Infus IV", ALASAN_NILAI_NOL], ["Vaksin Pentacat", ALASAN_NILAI_NOL],
    ]);
    expect(anl.total).toBe(30000);
  });

  it("item tidak ada di daftar: insentif 0, kelompok Tidak ada insentif, dilaporkan terbesar dulu; nama mirip ditandai tanpa dibayar", () => {
    const h = hitung([
      baris({ id: "1", item: "Rontgen", netto: 500000 }),
      baris({ id: "2", item: "Infus-IV", netto: 90000 }),
      baris({ id: "3", item: "Rontgen", netto: 100000, dokumen: "INV-3" }),
    ]);
    const anl = blok(h, "anl");
    expect(anl.baris).toHaveLength(0);
    expect(anl.total).toBe(0);
    expect(anl.tidakAda).toHaveLength(3);
    expect(anl.tidakAda.every((r) => r.insentif === 0 && r.status === "tidak")).toBe(true);
    expect(anl.tidakAda.find((r) => r.item === "Infus-IV")?.alasan).toContain("mirip: Infus IV");
    expect(anl.tidakAda.find((r) => r.item === "Rontgen")?.alasan).toBe(ALASAN_TIDAK_DI_DAFTAR);
    expect(h.peringatan.itemTidakDiDaftar.map((i) => [i.item, i.netto, i.baris, i.mirip])).toEqual([
      ["Rontgen", 600000, 2, undefined], ["Infus-IV", 90000, 1, "Infus IV"],
    ]);
  });

  it("retur/refund mengurangi qty item asalnya (insentif dibalik)", () => {
    const h = hitung([
      baris({ id: "1", item: "Infus IV", qty: 3 }),
      baris({ id: "r", item: "Retur · Infus IV", namaItem: "Infus IV", qty: -1, netto: -100000, retur: true }),
    ]);
    const anl = blok(h, "anl");
    expect(anl.baris.map((r) => r.insentif)).toEqual([60877, -20292]);
    expect(anl.total).toBe(40585);
  });

  it("refund paket tanpa qty tercatat sebagai peringatan", () => {
    const h = hitung([baris({ id: "rp", item: "Refund · Promo Vaccine Pentacat", namaItem: "Promo Vaccine Pentacat", qty: 0, netto: -150000, retur: true })]);
    expect(h.peringatan.refundPaketTanpaQty).toBe(1);
    expect(blok(h, "anl").total).toBe(0);
  });
});

describe("kategori V/X/Y/Z: persen x omset per cabang", () => {
  it("omset dijumlah per cabang (retur mengurangi), tiap cabang dikali persen, total = jumlah cabang", () => {
    const h = hitung([
      baris({ id: "1", dokterId: "rais", netto: 1000000 }),
      baris({ id: "2", dokterId: "rais", netto: 500000 }),
      baris({ id: "3", dokterId: "rais", netto: 2000000, cabangId: "ciawi", cabang: "Ciawi" }),
      baris({ id: "r", dokterId: "rais", item: "Refund · X", netto: -100000, retur: true }),
    ]);
    const rais = blok(h, "rais");
    expect(rais.kategori).toBe("X");
    expect(rais.perCabang.map((c) => [c.cabang, c.omset, c.persen, c.insentif, c.jumlahBaris])).toEqual([
      ["Ciawi", 2000000, 0.105, 210000, 1],
      ["Cimanggu", 1400000, 0.105, 147000, 3],
    ]);
    expect(rais.total).toBe(357000);
    expect(rais.perCabang[1].lines.every((r) => r.status === "ada" && r.alasan === ALASAN_BASIS_OMSET && r.basis === "Omset cabang")).toBe(true);
    expect(rais.baris).toEqual([]);
  });

  it("kepala paket membawa nilai, isi netto 0 tidak menambah omset dan tampil sebagai Tidak ada insentif", () => {
    const h = hitung([
      baris({ id: "k", dokterId: "rais", item: "Promo Vaccine Pentacat", jenis: "Paket", netto: 300000 }),
      baris({ id: "i", dokterId: "rais", item: "Vaksin", netto: 0, bruto: 0 }),
    ]);
    const rais = blok(h, "rais");
    expect(rais.perCabang[0]).toMatchObject({ omset: 300000, insentif: 31500, jumlahBaris: 1 });
    expect(rais.tidakAda.map((r) => r.alasan)).toEqual([ALASAN_NILAI_NOL]);
  });

  it("hanya peran Dokter; baris dokter lewat Penjual dokumen lama masuk Tidak ada insentif dengan alasan", () => {
    const h = hitung([
      baris({ id: "1", dokterId: null, penjualId: "rais", netto: 800000 }),
      baris({ id: "2", dokterId: null, stafId: "rais", netto: 800000 }),
      baris({ id: "3", dokterId: "rais", netto: 100000 }),
    ]);
    const rais = blok(h, "rais");
    expect(rais.perCabang[0].omset).toBe(100000);
    expect(rais.tidakAda.map((r) => r.alasan)).toEqual([ALASAN_PENJUAL_LAMA]);
  });
});

describe("peringatan dan saringan", () => {
  it("dokter dengan penjualan tetapi tanpa kategori dan dokter daftar yang tidak ketemu dilaporkan", () => {
    const h = hitung([
      baris({ id: "1", dokterId: "tanpa", netto: 750000 }),
      baris({ id: "2", dokterId: "tanpa", netto: 0, bruto: 0 }),
      baris({ id: "3", dokterId: null, penjualId: "kasir", netto: 10000 }),
    ]);
    expect(h.dokter).toEqual([]);
    expect(h.peringatan.tanpaKategori).toEqual([{ employeeId: "tanpa", nama: "DRH. TANPA KATEGORI", baris: 1, netto: 750000 }]);
    expect(h.peringatan.dokterTidakCocok.map((d) => d.nama)).toEqual(["DRH. TIDAK ADA"]);
  });

  it("saringan dokter hanya membawa dokter itu; dokter terpilih tanpa baris tetap tampil kosong", () => {
    const rows = [baris({ id: "1" }), baris({ id: "2", dokterId: "rah" })];
    expect(hitung(rows, { dokterId: "rah" }).dokter.map((d) => d.employeeId)).toEqual(["rah"]);
    const kosong = hitung([], { dokterId: "anl" });
    expect(kosong.dokter.map((d) => [d.employeeId, d.total])).toEqual([["anl", 0]]);
  });

  it("dokter diurutkan A-Z menurut nama", () => {
    const h = hitung([baris({ id: "1", dokterId: "rais" }), baris({ id: "2" }), baris({ id: "3", dokterId: "rah" })]);
    expect(h.dokter.map((d) => d.employeeId)).toEqual(["anl", "rah", "rais"]);
  });

  it("label persen memakai koma desimal", () => {
    expect(labelPersen(0.105)).toBe("10,5%");
    expect(labelPersen(0.0875)).toBe("8,75%");
    expect(labelPersen(0.12)).toBe("12%");
  });
});

describe("susunan Excel konsisten dengan hasil", () => {
  const rows = [
    baris({ id: "1", item: "Infus IV", qty: 2 }),
    baris({ id: "2", item: "Rontgen", netto: 90000 }),
    baris({ id: "3", dokterId: "rais", netto: 1000000 }),
    baris({ id: "4", dokterId: "rais", item: "Vaksin", netto: 0, bruto: 0 }),
  ];
  const h = hitung(rows);
  const status = (tampil: "semua" | "ada" | "tidak") => susunBarisExcelInsentif(h, tampil).map((r) => r[2]);

  it("semua: kedua kelompok, total dokter, dan total semua; jumlah kolom Insentif pada baris Ada = total", () => {
    const sel = susunBarisExcelInsentif(h, "semua");
    expect(sel.every((r) => r.length === 15)).toBe(true);
    expect(status("semua").filter((s) => s === "Ada insentif").length).toBeGreaterThan(0);
    expect(status("semua").filter((s) => s === "Tidak ada insentif")).toHaveLength(2);
    const akhir = sel[sel.length - 1];
    expect(akhir[14]).toBe(h.totalSemua);
    expect(h.totalSemua).toBe(blok(h, "anl").total + blok(h, "rais").total);
    const jumlahAda = sel.filter((r) => r[2] === "Ada insentif" && typeof r[14] === "number" && !String(r[9]).startsWith("OMSET"))
      .reduce((j, r) => j + (r[14] as number), 0);
    expect(jumlahAda).toBe(blok(h, "anl").total);
  });
  it("ada: tanpa baris Tidak ada insentif; tidak: tanpa baris Ada insentif, total tetap dari kelompok Ada", () => {
    expect(status("ada")).not.toContain("Tidak ada insentif");
    expect(status("tidak")).not.toContain("Ada insentif");
    expect(susunBarisExcelInsentif(h, "tidak").at(-1)![14]).toBe(h.totalSemua);
  });
});
