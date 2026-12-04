import { describe, expect, it } from "vitest";
import { atribusiPenjual, rekapTenagaPenjual, type BarisPenjual } from "../laporan-tenaga-penjual";
import {
  ALASAN_BASIS_OMSET, ALASAN_NILAI_NOL, ALASAN_NOMINAL, alasanAlias, alasanAliasCabang, ALASAN_TIDAK_DI_DAFTAR,
  CATATAN_OMSET_VXYZ, PENANDA_DARI_PENJUAL, PENANDA_DARI_PENJUAL_TIDAK,
  bangunIndeksItem, cocokkanDokter, hitungInsentifDokter, kunciLonggar, labelPersen,
  normalisasiItem, normalisasiNamaDokter, susunBarisExcelInsentif,
} from "../insentif-dokter";
import { INSENTIF_ALIAS_ITEM, INSENTIF_ALIAS_ITEM_CABANG, INSENTIF_DOKTER, INSENTIF_ITEM_NOMINAL } from "../insentif-dokter-config";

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
  it("konfigurasi nyata: 29 dokter, kategori sah, persen V/X/Y/Z > 0, nama item unik", () => {
    expect(INSENTIF_DOKTER).toHaveLength(29);
    expect(INSENTIF_ITEM_NOMINAL).toHaveLength(254);
    for (const d of INSENTIF_DOKTER) {
      expect(["A", "B", "V", "X", "Y", "Z"]).toContain(d.kategori);
      if (["V", "X", "Y", "Z"].includes(d.kategori)) expect(d.persen).toBeGreaterThan(0);
    }
    expect(cocokkanDokter([], INSENTIF_DOKTER).kembarDiDaftar).toEqual([]);
    expect(bangunIndeksItem().kembar).toEqual([]);
    expect(bangunIndeksItem().aliasBermasalah).toEqual([]);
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

  it("peran Dokter + isian Penjual (tanpa pelaksana) masuk omset; peran Non-dokter dokter itu tidak", () => {
    const h = hitung([
      baris({ id: "1", dokterId: null, penjualId: "rais", netto: 800000 }),
      baris({ id: "2", dokterId: null, stafId: "rais", netto: 800000 }),
      baris({ id: "3", dokterId: "rais", netto: 100000 }),
    ]);
    const rais = blok(h, "rais");
    expect(rais.perCabang[0]).toMatchObject({ omset: 900000, jumlahBaris: 2, insentif: 94500 });
    expect(rais.perCabang[0].lines.map((r) => r.alasan).sort()).toEqual([ALASAN_BASIS_OMSET, `${ALASAN_BASIS_OMSET} · ${PENANDA_DARI_PENJUAL}`].sort());
    expect(rais.tidakAda).toEqual([]);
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

describe("tabel alias nama item (sistem -> daftar)", () => {
  const ITEM = [
    { item: "Injeksi Multivitamin", A: 4850, B: 7275 },
    { item: "Obat tetes kutu 0.1", A: 4254.28, B: 6381.42 },
    { item: "Kimia Darah Comprehensive Vs2 - Kolega", A: 11800.6, B: 17700.9 },
    { item: "Kimia Darah Lengkap - Kolega", A: 22084.4, B: 33126.6 },
  ];
  const ALIAS = [
    { sistem: "Injeksi Multi Vitamin", daftar: "Injeksi Multivitamin" },
    { sistem: "Obat Tetes Kutu Teal 0.1", daftar: "Obat tetes kutu 0.1" },
    { sistem: "Kimia Darah - Kolega", daftar: "Kimia Darah Comprehensive Vs2 - Kolega" },
  ];
  const hitungAlias = (rows: BarisPenjual[], alias = ALIAS, daftarItem = ITEM) =>
    hitungInsentifDokter({ atribusi: atribusiPenjual(rows), karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER, daftarItem, daftarAlias: alias, daftarAliasCabang: [] });

  it("nama sistem beralias dihitung dengan nominal item daftar x qty (B kolom B, A kolom A), tanpa ditandai mirip", () => {
    const h = hitungAlias([
      baris({ id: "1", item: "Injeksi Multi Vitamin", qty: 2 }),
      baris({ id: "2", dokterId: "rah", item: "injeksi  multi vitamin", qty: 3 }),
      baris({ id: "3", item: "Obat Tetes Kutu Teal 0.1", qty: 1 }),
    ]);
    expect(blok(h, "anl").baris.map((r) => [r.item, r.tarif, r.insentif, r.alasan])).toEqual([
      ["Injeksi Multi Vitamin", 7275, 14550, alasanAlias("Injeksi Multivitamin")],
      ["Obat Tetes Kutu Teal 0.1", 6381.42, 6381, alasanAlias("Obat tetes kutu 0.1")],
    ]);
    expect(blok(h, "rah").baris[0]).toMatchObject({ tarif: 4850, insentif: 14550 });
    expect(blok(h, "anl").tidakAda).toEqual([]);
    expect(h.peringatan.itemTidakDiDaftar).toEqual([]);
    expect(h.peringatan.aliasBermasalah).toEqual([]);
  });

  it("tanpa alias nama yang sama tidak dihitung dan ditandai mirip; dengan alias tidak lagi (spasi beda = mirip)", () => {
    const rows = [baris({ id: "1", item: "Injeksi Multi Vitamin", qty: 1 })];
    const tanpa = hitungAlias(rows, []);
    expect(blok(tanpa, "anl").total).toBe(0);
    expect(blok(tanpa, "anl").tidakAda[0].alasan).toContain("mirip: Injeksi Multivitamin");
    expect(tanpa.peringatan.itemTidakDiDaftar[0]).toMatchObject({ item: "Injeksi Multi Vitamin", mirip: "Injeksi Multivitamin" });
    const dengan = hitungAlias(rows);
    expect(blok(dengan, "anl").total).toBe(7275);
    expect(dengan.peringatan.itemTidakDiDaftar).toEqual([]);
    expect(blok(dengan, "anl").tidakAda.some((r) => r.mirip)).toBe(false);
  });

  it("alias hanya berlaku untuk nama yang dipetakan: tetangga (Emergency/ukuran lain/Lengkap) tetap tidak dihitung", () => {
    const h = hitungAlias([
      baris({ id: "1", item: "Injeksi Multi Vitamin Emergency" }),
      baris({ id: "2", item: "Obat Tetes Kutu Teal 0.2" }),
      baris({ id: "3", item: "Kimia Darah Lengkap - Kolega" }), // nama persis di daftar: tetap dihitung lewat nama
    ]);
    expect(blok(h, "anl").baris.map((r) => [r.item, r.alasan])).toEqual([["Kimia Darah Lengkap - Kolega", ALASAN_NOMINAL]]);
    expect(blok(h, "anl").tidakAda.map((r) => r.item)).toEqual(["Injeksi Multi Vitamin Emergency", "Obat Tetes Kutu Teal 0.2"]);
  });

  it("alias didahulukan daripada nama persis; retur/refund dari nama beralias membalik insentif", () => {
    const itemDobel = [...ITEM, { item: "Injeksi Multi Vitamin", A: 1, B: 2 }];
    const h = hitungAlias([baris({ id: "1", item: "Injeksi Multi Vitamin", qty: 1 })], ALIAS, itemDobel);
    expect(blok(h, "anl").baris[0]).toMatchObject({ tarif: 7275, insentif: 7275 });
    const r = hitungAlias([
      baris({ id: "1", item: "Injeksi Multi Vitamin", qty: 3 }),
      baris({ id: "r", item: "Retur · Injeksi Multi Vitamin", namaItem: "Injeksi Multi Vitamin", qty: -1, netto: -50000, retur: true }),
    ]);
    expect(blok(r, "anl").total).toBe(14550);
  });

  it("kategori V/X/Y/Z tidak terpengaruh alias: tetap persen omset", () => {
    const h = hitungAlias([baris({ id: "1", dokterId: "rais", item: "Injeksi Multi Vitamin", qty: 2, netto: 100000 })]);
    expect(blok(h, "rais").baris).toEqual([]);
    expect(blok(h, "rais").total).toBe(10500);
  });

  it("alias bermasalah dilaporkan, bukan ditebak: tujuan tidak ada di daftar, atau satu nama sistem dua tujuan", () => {
    const h = hitungAlias([baris({ id: "1", item: "Kimia Darah - Kolega" }), baris({ id: "2", item: "Hematologi - Kolega" })], [
      { sistem: "Kimia Darah - Kolega", daftar: "Kimia Darah Comprehensive Vs2 - Kolega" },
      { sistem: "kimia darah - kolega", daftar: "Kimia Darah Lengkap - Kolega" },
      { sistem: "Hematologi - Kolega", daftar: "Hematologi HM 5 - Kolega" }, // tidak ada di daftar tes
    ]);
    expect(h.peringatan.aliasBermasalah.map((a) => [a.sistem, a.daftar])).toEqual([
      ["kimia darah - kolega", "Kimia Darah Lengkap - Kolega"],
      ["Hematologi - Kolega", "Hematologi HM 5 - Kolega"],
    ]);
    expect(blok(h, "anl").baris.map((r) => r.item)).toEqual(["Kimia Darah - Kolega"]);
    expect(blok(h, "anl").tidakAda.map((r) => r.item)).toEqual(["Hematologi - Kolega"]);
  });
});

describe("konfigurasi nyata: alias Mba Anisa dan nominal Grooming", () => {
  const indeks = bangunIndeksItem();
  const ALIAS_SISTEM = (nama: string) => INSENTIF_ALIAS_ITEM.find((a) => normalisasiItem(a.sistem) === normalisasiItem(nama))?.daftar;

  it("setiap tujuan alias ada di daftar, nama sistem unik, dan alias tidak menimpa nama persis lain", () => {
    expect(indeks.aliasBermasalah).toEqual([]);
    const sumber = INSENTIF_ALIAS_ITEM.map((a) => normalisasiItem(a.sistem));
    expect(new Set(sumber).size).toBe(sumber.length);
    for (const a of INSENTIF_ALIAS_ITEM) expect(indeks.tepat.has(normalisasiItem(a.daftar))).toBe(true);
  });

  it("sembilan butir Mba Anisa (butir 1 = nominal Grooming): arah sistem -> daftar", () => {
    expect(ALIAS_SISTEM("Injeksi Multi Vitamin")).toBe("Injeksi Multivitamin");
    expect(ALIAS_SISTEM("Vaksinasi F4")).toBe("Vaccine F4 (bogor)");
    expect(ALIAS_SISTEM("Vaksinasi Rabies 10Ds DF")).toBe("Vaccine Rabies 10ds DF (bogor)");
    expect(ALIAS_SISTEM("Promo Kastrasi Cat (Bogor)")).toBe("Promo Kastrasi Cat Bogor");
    expect(ALIAS_SISTEM("Kimia Darah - Kolega")).toBe("Kimia Darah Comprehensive Vs2 - Kolega");
    expect(ALIAS_SISTEM("Hematologi - Kolega")).toBe("Hematologi HM 5 - Kolega");
    expect(ALIAS_SISTEM("Promo Vaccine Pentacat (1-HCPCh + FeLV)")).toBe("Promo Vaccine Pentacat");
    expect(ALIAS_SISTEM("Promo Vaccine Tricat Bandung")).toBe("Promo Vaccine Tricat (bandung)");
  });

  it("obat tetes kutu: 20 ukuran 0.1-2.0, satu per satu (bukan pola), ukuran lain tidak beralias", () => {
    const ukuran = [...Array(9)].map((_, i) => `0.${i + 1}`).concat([...Array(10)].map((_, i) => `1.${i}`), ["2.0"]);
    expect(ukuran).toHaveLength(20);
    for (const u of ukuran) expect(ALIAS_SISTEM(`Obat Tetes Kutu Teal ${u}`)).toBe(`Obat tetes kutu ${u}`);
    expect(INSENTIF_ALIAS_ITEM.filter((a) => /tetes kutu/i.test(a.sistem))).toHaveLength(20);
    expect(ALIAS_SISTEM("Obat Tetes Kutu Teal 2.1")).toBeUndefined();
    expect(ALIAS_SISTEM("Tetes Kutu")).toBeUndefined();
  });

  const hitungNyata = (rows: BarisPenjual[]) => hitungInsentifDokter({ atribusi: atribusiPenjual(rows), karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER });
  const GROOMING = ["Grooming VET Lengkap + CU", "Grooming Anjing Sehat <10kg", "Grooming Anjing Sehat >10kg", "Grooming Anjing Kutu Jamur <10kg", "Grooming Anjing Kutu Jamur >10kg", "Grooming Kering", "Grooming Dog Large Kutu Jamur"];

  it("Grooming VET Lengkap + CU, 4 ukuran Grooming Anjing, Grooming Kering, dan Grooming Dog Large Kutu Jamur: Rp 5.000 x qty untuk A dan B", () => {
    for (const nama of GROOMING) {
      const h = hitungNyata([
        baris({ id: "b", item: nama, qty: 3, netto: 300000 }),
        baris({ id: "a", dokterId: "rah", item: nama, qty: 2, netto: 200000 }),
      ]);
      expect(blok(h, "anl").baris[0]).toMatchObject({ tarif: 5000, insentif: 15000, status: "ada" }); // B
      expect(blok(h, "rah").baris[0]).toMatchObject({ tarif: 5000, insentif: 10000, status: "ada" }); // A
    }
  });

  it("Grooming: kategori X tetap persen omset (bukan 5.000); varian yang tidak diminta (Kucing Lengkap) tidak dihitung", () => {
    const h = hitungNyata([
      baris({ id: "x", dokterId: "rais", item: "Grooming VET Lengkap + CU", qty: 2, netto: 200000 }),
      baris({ id: "v1", item: "Grooming VET Lengkap + CU Surken", netto: 75000 }),
      baris({ id: "v2", item: "Grooming Kucing Lengkap", netto: 50000 }),
    ]);
    expect(blok(h, "rais").baris).toEqual([]);
    expect(blok(h, "rais").total).toBe(21000); // 10,5% x 200.000
    expect(blok(h, "anl").baris.map((r) => [r.item, r.insentif])).toEqual([["Grooming VET Lengkap + CU Surken", 5000]]); // batch kedelapan
    expect(blok(h, "anl").tidakAda.map((r) => r.item)).toEqual(["Grooming Kucing Lengkap"]);
  });

  it("nama beralias pada konfigurasi nyata dihitung (Injeksi Multi Vitamin) dan tidak masuk daftar item belum terdaftar", () => {
    const h = hitungNyata([baris({ id: "1", item: "Injeksi Multi Vitamin", qty: 2 }), baris({ id: "2", item: "Injeksi Multi Vitamin Garuda" })]);
    expect(blok(h, "anl").baris[0]).toMatchObject({ tarif: 7275, insentif: 14550 });
    expect(h.peringatan.itemTidakDiDaftar.map((i) => i.item)).toEqual(["Injeksi Multi Vitamin Garuda"]);
  });

  const BATCH2: [string, string][] = [
    ["Obat Racik Penambah Darah", "Obat Penambah darah"],
    ["Promo Vaccine F4", "Promo Vaccine F4 (bogor)"],
    ["Promo Vaccine Rabies 10ds DF", "Promo Vaccine Rabies 10ds DF (bogor)"],
    ["Promo Vaccine DHPPI", "Promo Vaccine Eurican 4 (bogor)"],
    ["Vaccine DHPPI", "Vaccine Eurican 4 (bogor)"],
    ["Promo Vaccine Eurican 6", "Promo Vaccine Eurican 6 (bogor)"],
    ["Vaccine Eurican 6", "Vaccine Eurican 6 (bogor)"],
    ["Tetes Mata", "Obat Tetes Mata"],
    ["Teskit FIV FeLV", "Teskit Aquris"],
  ];

  it("batch kedua Mba Anisa (butir 1-2, 4-10): arah sistem -> daftar dan nominal A/B dari item daftar", () => {
    for (const [sistem, daftar] of BATCH2) {
      expect(ALIAS_SISTEM(sistem)).toBe(daftar);
      const tujuan = INSENTIF_ITEM_NOMINAL.find((i) => normalisasiItem(i.item) === normalisasiItem(daftar))!;
      const h = hitungNyata([
        baris({ id: "b", item: sistem, qty: 2, netto: 100000 }),
        baris({ id: "a", dokterId: "rah", item: sistem, qty: 3, netto: 150000 }),
      ]);
      expect(blok(h, "anl").baris[0]).toMatchObject({ tarif: tujuan.B, status: "ada", alasan: alasanAlias(tujuan.item) });
      expect(blok(h, "rah").baris[0]).toMatchObject({ tarif: tujuan.A, status: "ada", alasan: alasanAlias(tujuan.item) });
      expect(h.peringatan.itemTidakDiDaftar).toEqual([]);
    }
    expect(bangunIndeksItem().aliasBermasalah).toEqual([]);
  });

  it("Obat Racik Penambah Darah hanya mengalias namanya sendiri: racikan lain tidak ikut dan tetap menurut nama persis", () => {
    const h = hitungNyata([
      baris({ id: "1", item: "Obat Racik Penambah Darah", qty: 1, netto: 50000 }),
      baris({ id: "2", item: "Obat Racik Kapsul Vitamin", qty: 1, netto: 50000 }), // ada di daftar dengan nama persis
      baris({ id: "3", item: "Obat Racik Kapsul Antigiardia 3", qty: 1, netto: 50000 }), // tidak ada di daftar dan tidak beralias
      baris({ id: "4", item: "Obat Racik Penambah Darah 2", qty: 1, netto: 50000 }), // varian lain: tidak beralias
    ]);
    const b = blok(h, "anl");
    expect(b.baris.map((r) => [r.item, r.tarif])).toEqual([["Obat Racik Penambah Darah", 6728.4], ["Obat Racik Kapsul Vitamin", 7083]]);
    expect(b.tidakAda.map((r) => r.item).sort()).toEqual(["Obat Racik Kapsul Antigiardia 3", "Obat Racik Penambah Darah 2"]);
  });

  it("pasangan yang tidak ada di daftar dilaporkan sebagai alias bermasalah, tidak ditebak (ejaan salah 'tetea'/'aquris' tidak dipakai)", () => {
    const indeks2 = bangunIndeksItem(INSENTIF_ITEM_NOMINAL, [
      { sistem: "Tetes Mata", daftar: "Obat tetea mata" },
      { sistem: "Teskit FIV FeLV", daftar: "Teskit Aquaris" },
    ]);
    expect(indeks2.aliasBermasalah.map((a) => a.sistem)).toEqual(["Tetes Mata", "Teskit FIV FeLV"]);
    expect(indeks2.alias.size).toBe(0);
    // Pada konfigurasi nyata ejaan tujuan sah: "Obat Tetes Mata" dan "Teskit Aquris" ada persis satu kali di daftar.
    for (const nama of ["Obat Tetes Mata", "Teskit Aquris"]) {
      expect(INSENTIF_ITEM_NOMINAL.filter((i) => normalisasiItem(i.item) === normalisasiItem(nama))).toHaveLength(1);
    }
    expect(ALIAS_SISTEM("Tetes Mata Plus")).toBeUndefined();
  });

  const BATCH3: [string, string][] = [
    ["Vaksinasi feLV", "Vaccine FELV"],
    ["Injeksi Multi Vitamin Emergency", "Injeksi Multivitamin Emergency"],
    ["Rawat Inap Anjing 10Kg +", "Rawat Inap Anjing 10kg+"],
    ["Promo Vaccine Tricat Bogor", "Promo Vaccine Tricat (bogor)"],
    ["Promo Oh Cat (Bogor)", "Promo OH (cat) Bogor"],
  ];

  it("batch ketiga Mba Anisa (5 butir): arah sistem -> daftar, ejaan persis, nominal A/B dari item daftar", () => {
    for (const [sistem, daftar] of BATCH3) {
      expect(ALIAS_SISTEM(sistem)).toBe(daftar);
      expect(INSENTIF_ITEM_NOMINAL.filter((i) => normalisasiItem(i.item) === normalisasiItem(daftar))).toHaveLength(1);
      const tujuan = INSENTIF_ITEM_NOMINAL.find((i) => normalisasiItem(i.item) === normalisasiItem(daftar))!;
      const h = hitungNyata([
        baris({ id: "b", item: sistem, qty: 2, netto: 100000 }),
        baris({ id: "a", dokterId: "rah", item: sistem, qty: 3, netto: 150000 }),
      ]);
      expect(blok(h, "anl").baris[0]).toMatchObject({ tarif: tujuan.B, status: "ada", alasan: alasanAlias(tujuan.item) });
      expect(blok(h, "rah").baris[0]).toMatchObject({ tarif: tujuan.A, status: "ada", alasan: alasanAlias(tujuan.item) });
      expect(h.peringatan.itemTidakDiDaftar).toEqual([]);
    }
    expect(bangunIndeksItem().aliasBermasalah).toEqual([]);
  });

  it("batch ketiga: varian yang tidak diminta tidak ikut (Rawat Inap Anjing 10Kg + 10 / Intensive 10+, Injeksi Multi Vitamin TKI; Vaccine Tricat biasa tetap menurut nama persis)", () => {
    expect(ALIAS_SISTEM("Rawat Inap Anjing 10Kg + 10")).toBeUndefined();
    expect(ALIAS_SISTEM("Rawat Inap Anjing Intensive 10+")).toBeUndefined();
    expect(ALIAS_SISTEM("Injeksi Multi Vitamin TKI")).toBeUndefined();
    const h = hitungNyata([
      baris({ id: "1", item: "Rawat Inap Anjing Intensive 10+", netto: 50000 }),
      baris({ id: "2", item: "Injeksi Multi Vitamin TKI", netto: 50000 }),
    ]);
    expect(blok(h, "anl").baris).toEqual([]);
    expect(blok(h, "anl").tidakAda.map((r) => r.item).sort()).toEqual(["Injeksi Multi Vitamin TKI", "Rawat Inap Anjing Intensive 10+"]);
  });

  it("Grooming Kering: nominal tetap Rp 5.000 x qty (A dan B) sebagai nama persis, bukan alias; varian Grooming lain belum", () => {
    expect(INSENTIF_ITEM_NOMINAL.find((i) => i.item === "Grooming Kering")).toMatchObject({ A: 5000, B: 5000 });
    expect(ALIAS_SISTEM("Grooming Kering")).toBeUndefined();
    const h = hitungNyata([
      baris({ id: "k", item: "Grooming Kering", qty: 2, netto: 100000 }),
      baris({ id: "s", item: "Grooming VET Lengkap + CU Surken", qty: 1, netto: 100000 }),
    ]);
    expect(blok(h, "anl").baris.map((r) => [r.item, r.alasan, r.insentif])).toEqual([["Grooming Kering", ALASAN_NOMINAL, 10000], ["Grooming VET Lengkap + CU Surken", ALASAN_NOMINAL, 5000]]);
    expect(blok(h, "anl").tidakAda).toEqual([]);
  });
});

describe("alias khusus cabang (id cabang + nama sistem -> daftar)", () => {
  const CMGG = "3c9fa638-c99d-4bb7-925b-e28b6bdb4564"; // Kamo Pets Clinic Cimanggu
  const GRDA = "73218196-99b8-4e2a-81dc-ecc6851cdbf6"; // Kamo Pets Clinic Granada
  const TIGA = ["Hematologi Hm5", "Kimia Darah Comprehensive Vs2", "Kimia Darah Lengkap"] as const;
  const dok = (rows: BarisPenjual[], extra: Partial<Parameters<typeof hitungInsentifDokter>[0]> = {}) =>
    hitungInsentifDokter({ atribusi: atribusiPenjual(rows), karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER, ...extra });
  const nominal = (nama: string) => INSENTIF_ITEM_NOMINAL.find((i) => i.item === nama)!;
  const bCmgg = (id: string, item: string, over: Partial<BarisPenjual> = {}) => baris({ id, item, cabangId: CMGG, cabang: "Kamo Pets Clinic Cimanggu", ...over });

  it("konfigurasi nyata: tiga pasangan Cimanggu mengarah ke baris CMGG / GRDA yang ada di daftar, nominal sesuai berkas", () => {
    const cm = INSENTIF_ALIAS_ITEM_CABANG.filter((a) => a.cabangId === CMGG);
    expect(cm.filter((a) => a.sistem !== "Hematologi Bandung").map((a) => [a.sistem, a.daftar])).toEqual([
      ["Hematologi Hm5", "Hematologi Hm5 CMGG / GRDA"],
      ["Kimia Darah Comprehensive Vs2", "Kimia Darah Comprehensive Vs2 CMGG / GRDA"],
      ["Kimia Darah Lengkap", "Kimia Darah Lengkap CMGG / GRDA"],
    ]);
    expect(nominal("Hematologi Hm5 CMGG / GRDA")).toMatchObject({ A: 28283.8, B: 42425.7 });
    expect(nominal("Kimia Darah Comprehensive Vs2 CMGG / GRDA")).toMatchObject({ A: 41800.6, B: 62700.9 });
    expect(nominal("Kimia Darah Lengkap CMGG / GRDA")).toMatchObject({ A: 45084.4, B: 67626.6 });
    expect(bangunIndeksItem().aliasBermasalah).toEqual([]);
    // Granada belum diminta: tidak ada di tabel alias cabang (cabang lain: lihat blok "Hematologi Bandung" di bawah).
    expect(INSENTIF_ALIAS_ITEM_CABANG.some((a) => a.cabangId === GRDA)).toBe(false);
    // (cabang, nama sistem) unik dan tidak ada yang meniru alias umum.
    const kunci = INSENTIF_ALIAS_ITEM_CABANG.map((a) => `${a.cabangId}|${normalisasiItem(a.sistem)}`);
    expect(new Set(kunci).size).toBe(kunci.length);
  });

  it("Cimanggu: tiga nama dihitung dengan baris CMGG / GRDA (B kolom B, A kolom A) x qty, dengan alasan alias khusus cabang", () => {
    const rows = TIGA.flatMap((t, i) => [bCmgg(`b${i}`, t, { qty: 2, dokterId: "anl" }), bCmgg(`a${i}`, t, { qty: 1, dokterId: "rah" })]);
    const h = dok(rows);
    const tujuan = ["Hematologi Hm5 CMGG / GRDA", "Kimia Darah Comprehensive Vs2 CMGG / GRDA", "Kimia Darah Lengkap CMGG / GRDA"].map(nominal);
    expect(blok(h, "anl").baris.map((r) => [r.item, r.tarif, r.insentif, r.alasan])).toEqual(
      TIGA.map((t, i) => [t, tujuan[i].B, Math.round(tujuan[i].B * 2), alasanAliasCabang(tujuan[i].item)]));
    expect(blok(h, "rah").baris.map((r) => [r.tarif, r.insentif])).toEqual(tujuan.map((t) => [t.A, Math.round(t.A)]));
    expect(h.peringatan.itemTidakDiDaftar).toEqual([]);
  });

  it("cabang lain: nama yang sama tetap menurut daftar biasa (Hm5 / Vs2 pakai baris normal; Kimia Darah Lengkap lewat alias umum batch 14)", () => {
    const h = dok(TIGA.map((t, i) => baris({ id: `x${i}`, item: t, cabangId: "bogor", cabang: "Bogor" })));
    expect(blok(h, "anl").baris.map((r) => [r.item, r.tarif, r.alasan])).toEqual([
      ["Hematologi Hm5", nominal("Hematologi Hm5").B, ALASAN_NOMINAL],
      ["Kimia Darah Comprehensive Vs2", nominal("Kimia Darah Comprehensive Vs2").B, ALASAN_NOMINAL],
      ["Kimia Darah Lengkap", nominal("Paket Kimia Darah Comp n Hematologi Hm5").B, alasanAlias("Paket Kimia Darah Comp n Hematologi Hm5")],
    ]);
    expect(blok(h, "anl").tidakAda).toEqual([]);
  });

  it("Granada TIDAK punya alias cabang (belum diminta): Hm5/Vs2 menurut daftar biasa, Kimia Darah Lengkap lewat alias umum; baris tanpa id cabang ikut alias umum", () => {
    const h = dok([
      ...TIGA.map((t, i) => baris({ id: `g${i}`, item: t, cabangId: GRDA, cabang: "Kamo Pets Clinic Granada" })),
      baris({ id: "n", item: "Kimia Darah Lengkap", cabangId: null, cabang: "?" }),
    ]);
    const paket = nominal("Paket Kimia Darah Comp n Hematologi Hm5").B;
    expect(blok(h, "anl").baris.map((r) => r.tarif)).toEqual([nominal("Hematologi Hm5").B, nominal("Kimia Darah Comprehensive Vs2").B, paket, paket]);
    expect(blok(h, "anl").tidakAda).toEqual([]);
  });

  it("alias cabang mendahului alias umum dan nama persis; alias umum lain di Cimanggu tetap jalan; nama dinormalisasi", () => {
    const ITEM = [
      { item: "Hematologi Hm5", A: 100, B: 150 },
      { item: "Hematologi Hm5 CMGG / GRDA", A: 200, B: 300 },
      { item: "Hematologi HM 5 - Kolega", A: 10, B: 15 },
      { item: "Kimia Darah Comprehensive Vs2 - Kolega", A: 11, B: 17 },
    ];
    const UMUM = [{ sistem: "Hematologi Hm5", daftar: "Hematologi HM 5 - Kolega" }, { sistem: "Kimia Darah - Kolega", daftar: "Kimia Darah Comprehensive Vs2 - Kolega" }];
    const CAB = [{ cabangId: "cmgg", cabang: "Cimanggu", sistem: "Hematologi Hm5", daftar: "Hematologi Hm5 CMGG / GRDA" }];
    const rows = [
      baris({ id: "1", item: "  hematologi  HM5 ", cabangId: "cmgg" }), // spasi/huruf beda: tetap cocok
      baris({ id: "2", item: "Hematologi Hm5", cabangId: "lain" }),
      baris({ id: "3", item: "Kimia Darah - Kolega", cabangId: "cmgg" }),
    ];
    const h = dok(rows, { daftarItem: ITEM, daftarAlias: UMUM, daftarAliasCabang: CAB });
    expect(blok(h, "anl").baris.map((r) => [r.dokumen, r.tarif, r.alasan])).toEqual([
      ["INV-1", 300, alasanAliasCabang("Hematologi Hm5 CMGG / GRDA")], // cabang menang atas alias umum dan nama persis
      ["INV-2", 15, alasanAlias("Hematologi HM 5 - Kolega")], // cabang lain: alias umum seperti biasa
      ["INV-3", 17, alasanAlias("Kimia Darah Comprehensive Vs2 - Kolega")], // alias umum di Cimanggu tidak terganggu
    ]);
    // Tanpa tabel alias cabang: perilaku lama (alias umum untuk Hm5 di semua cabang).
    const lama = dok(rows, { daftarItem: ITEM, daftarAlias: UMUM, daftarAliasCabang: [] });
    expect(blok(lama, "anl").baris.map((r) => r.tarif)).toEqual([15, 15, 17]);
  });

  it("kategori V/X/Y/Z tidak terpengaruh; isi paket (netto 0) tidak dapat insentif, kepala paket (nama Grup) dapat", () => {
    const h = dok([bCmgg("v", "Kimia Darah Lengkap", { dokterId: "rais", qty: 1, netto: 200000 })]);
    expect(blok(h, "rais").total).toBe(Math.round(200000 * 0.105));
    const p = dok([
      bCmgg("kepala", "Kimia Darah Lengkap", { netto: 300000 }),
      bCmgg("isi1", "Hematologi Hm5", { netto: 0 }),
      bCmgg("isi2", "Kimia Darah Comprehensive Vs2", { netto: 0 }),
    ]);
    expect(blok(p, "anl").baris.map((r) => r.item)).toEqual(["Kimia Darah Lengkap"]);
    expect(blok(p, "anl").tidakAda.map((r) => [r.item, r.alasan]).sort()).toEqual([
      ["Hematologi Hm5", ALASAN_NILAI_NOL], ["Kimia Darah Comprehensive Vs2", ALASAN_NILAI_NOL]]);
  });

  it("retur dari nama beralias cabang membalik insentif baris asalnya", () => {
    const h = dok([bCmgg("1", "Kimia Darah Lengkap", { qty: 1 }), bCmgg("2", "Retur · Kimia Darah Lengkap", { qty: -1, netto: -100000, retur: true, namaItem: "Kimia Darah Lengkap" })]);
    expect(blok(h, "anl").total).toBe(0);
    expect(blok(h, "anl").baris).toHaveLength(2);
  });

  it("alias cabang bermasalah dilaporkan, bukan ditebak: tujuan tidak ada, atau satu nama di cabang itu dua tujuan", () => {
    const i = bangunIndeksItem(DAFTAR_ITEM, [], [
      { cabangId: "c", cabang: "Cab", sistem: "Infus IV", daftar: "Tidak Ada" },
      { cabangId: "c", cabang: "Cab", sistem: "Cabut Gigi", daftar: "Infus IV" },
      { cabangId: "c", cabang: "Cab", sistem: "Cabut  gigi", daftar: "Promo Vaccine Pentacat" },
    ]);
    expect(i.aliasBermasalah.map((a) => [a.sistem, a.daftar])).toEqual([["Cab: Infus IV", "Tidak Ada"], ["Cab: Cabut  gigi", "Promo Vaccine Pentacat"]]);
    expect(i.aliasCabang.get("c")?.size).toBe(1);
  });
});

describe("alias global batch keempat: Vaksinasi DHPPI", () => {
  const indeks = bangunIndeksItem();
  const tujuan = INSENTIF_ITEM_NOMINAL.find((i) => i.item === "Vaccine Eurican 4 (bogor)")!;
  it("Vaksinasi DHPPI -> Vaccine Eurican 4 (bogor) di semua cabang (alias umum, bukan alias cabang); tetangga tidak ikut", () => {
    expect(INSENTIF_ALIAS_ITEM.find((a) => normalisasiItem(a.sistem) === "vaksinasi dhppi")?.daftar).toBe("Vaccine Eurican 4 (bogor)");
    expect(tujuan).toMatchObject({ A: 20300, B: 30450 });
    expect(indeks.aliasBermasalah).toEqual([]);
    const h = hitungInsentifDokter({
      atribusi: atribusiPenjual([
        baris({ id: "1", item: "Vaksinasi DHPPI", qty: 2, cabangId: "cmgg" }),
        baris({ id: "2", item: "Vaksinasi DHPPI", dokterId: "rah", cabangId: "bogor" }),
        baris({ id: "3", item: "Vaksinasi Eurican 4" }),
      ]),
      karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER,
    });
    expect(blok(h, "anl").baris.map((r) => [r.dokumen, r.tarif, r.insentif, r.alasan])).toEqual([["INV-1", 30450, 60900, alasanAlias("Vaccine Eurican 4 (bogor)")]]);
    expect(blok(h, "rah").baris.map((r) => [r.tarif, r.insentif])).toEqual([[20300, 20300]]);
    expect(blok(h, "anl").tidakAda.map((r) => r.item).sort()).toEqual(["Vaksinasi Eurican 4"]); // "Vaksinasi DHPPI+L4" dapat alias sendiri di batch ketujuh
  });
});

describe("batch kelima: nominal Grooming Dog dan 5 alias global", () => {
  const indeks = bangunIndeksItem();
  const ALIAS_SISTEM = (nama: string) => INSENTIF_ALIAS_ITEM.find((a) => normalisasiItem(a.sistem) === normalisasiItem(nama))?.daftar;
  const nominal = (nama: string) => INSENTIF_ITEM_NOMINAL.find((i) => i.item === nama)!;
  const PASANGAN: [string, string][] = [
    ["Teskit Combo FPV, FCOV, GIA", "Testkit Combo FPV, FCOB, GIA"],
    ["Obat Racik Kapsul Antigiardia", "Obat Racik Kapsul Antibiotic"],
    ["Obat Racik Kapsul Antigiardia 1", "Obat Racik Kapsul Antibiotic 1"],
    ["Obat Racik Kapsul Antigiardia 2", "Obat Racik Kapsul Antibiotic 2"],
    ["Pemerikasan Mikroskopis", "Pemeriksaan Mikroskopis"],
  ];

  it("Grooming Dog Large Kutu Jamur: nominal tetap Rp 5.000 x qty untuk A dan B (nama persis, bukan alias); kategori X tetap persen", () => {
    expect(nominal("Grooming Dog Large Kutu Jamur")).toMatchObject({ A: 5000, B: 5000 });
    expect(ALIAS_SISTEM("Grooming Dog Large Kutu Jamur")).toBeUndefined();
    expect(indeks.aliasBermasalah).toEqual([]);
    const h = hitungInsentifDokter({
      atribusi: atribusiPenjual([
        baris({ id: "b", item: "Grooming Dog Large Kutu Jamur", qty: 2, netto: 230000 }),
        baris({ id: "a", dokterId: "rah", item: "Grooming Dog Large Kutu Jamur", qty: 1, netto: 115000 }),
        baris({ id: "x", dokterId: "rais", item: "Grooming Dog Large Kutu Jamur", qty: 1, netto: 100000 }),
        baris({ id: "k", item: "Grooming Kucing Lengkap", netto: 50000 }),
        baris({ id: "s", item: "Grooming VET Lengkap + CU Surken", netto: 75000 }),
      ]),
      karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER,
    });
    expect(blok(h, "anl").baris.map((r) => [r.item, r.tarif, r.insentif, r.alasan])).toEqual([["Grooming Dog Large Kutu Jamur", 5000, 10000, ALASAN_NOMINAL], ["Grooming VET Lengkap + CU Surken", 5000, 5000, ALASAN_NOMINAL]]); // Surken: batch kedelapan
    expect(blok(h, "rah").baris.map((r) => [r.tarif, r.insentif])).toEqual([[5000, 5000]]);
    expect(blok(h, "rais").baris).toEqual([]);
    expect(blok(h, "rais").total).toBe(10500); // 10,5% x 100.000
    expect(blok(h, "anl").tidakAda.map((r) => r.item)).toEqual(["Grooming Kucing Lengkap"]);
  });

  it("lima pasangan: arah sistem -> daftar, ejaan persis, tujuan ada di daftar dengan nominal A/B dari berkas", () => {
    expect(indeks.aliasBermasalah).toEqual([]);
    for (const [sistem, daftar] of PASANGAN) {
      expect(ALIAS_SISTEM(sistem)).toBe(daftar);
      expect(indeks.tepat.has(normalisasiItem(daftar))).toBe(true);
      // nama sistem bukan nama persis di daftar (kalau ya, alias tidak perlu)
      expect(indeks.tepat.has(normalisasiItem(sistem))).toBe(false);
    }
    expect(nominal("Testkit Combo FPV, FCOB, GIA")).toMatchObject({ A: 35332, B: 52998 });
    expect(nominal("Obat Racik Kapsul Antibiotic")).toMatchObject({ A: 4845, B: 7267.5 });
    expect(nominal("Obat Racik Kapsul Antibiotic 1")).toMatchObject({ A: 5583, B: 8374.5 });
    expect(nominal("Obat Racik Kapsul Antibiotic 2")).toMatchObject({ A: 6913, B: 10369.5 });
    expect(nominal("Pemeriksaan Mikroskopis")).toMatchObject({ A: 3403.6, B: 5105.4 });
  });

  it("dihitung: B memakai kolom B, A kolom A, x qty, di semua cabang, dengan alasan alias", () => {
    for (const [sistem, daftar] of PASANGAN) {
      const t = nominal(daftar);
      const h = hitungInsentifDokter({
        atribusi: atribusiPenjual([
          baris({ id: "b", item: sistem, qty: 2, cabangId: "cmgg" }),
          baris({ id: "a", dokterId: "rah", item: sistem, qty: 3, cabangId: "bogor" }),
        ]),
        karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER,
      });
      expect(blok(h, "anl").baris[0]).toMatchObject({ tarif: t.B, insentif: Math.round(t.B * 2), status: "ada", alasan: alasanAlias(daftar) });
      expect(blok(h, "rah").baris[0]).toMatchObject({ tarif: t.A, insentif: Math.round(t.A * 3), status: "ada", alasan: alasanAlias(daftar) });
      expect(blok(h, "anl").tidakAda).toEqual([]);
    }
  });

  it("racikan: hanya Antigiardia, 1, dan 2 yang beralias; racikan lain (Antigiardia 3, Antidiare, Sirup Antibiotik, Antibiotic tanpa alias) tidak berubah", () => {
    const h = hitungInsentifDokter({
      atribusi: atribusiPenjual([
        baris({ id: "1", item: "Obat Racik Kapsul Antigiardia 3", netto: 50000 }), // tidak ada di daftar
        baris({ id: "2", item: "Obat Racik Kapsul Antidiare", netto: 50000 }), // nama persis
        baris({ id: "3", item: "Obat Racik Kapsul Antibiotic 1", netto: 50000 }), // nama persis tujuan
        baris({ id: "4", item: "Obat Racik Sirup Antigiardia", netto: 50000 }), // tidak ada di daftar
      ]),
      karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER,
    });
    const b = blok(h, "anl");
    expect(b.baris.map((r) => [r.item, r.tarif, r.alasan])).toEqual([
      ["Obat Racik Kapsul Antidiare", 8065.5, ALASAN_NOMINAL],
      ["Obat Racik Kapsul Antibiotic 1", 8374.5, ALASAN_NOMINAL],
    ]);
    expect(b.tidakAda.map((r) => r.item).sort()).toEqual(["Obat Racik Kapsul Antigiardia 3", "Obat Racik Sirup Antigiardia"]);
  });

  it("Pemeriksaan Mikroskopis (ejaan benar) cocok persis tanpa alias; kategori X tetap persen; varian Emergency dialiaskan di batch kesembilan", () => {
    const h = hitungInsentifDokter({
      atribusi: atribusiPenjual([
        baris({ id: "1", item: "Pemerikasan Mikroskopis Emergency", netto: 60000 }),
        baris({ id: "2", item: "Pemeriksaan Mikroskopis", netto: 45000 }),
        baris({ id: "3", dokterId: "rais", item: "Pemerikasan Mikroskopis", netto: 100000 }),
      ]),
      karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER,
    });
    expect(blok(h, "anl").baris.map((r) => [r.item, r.tarif, r.alasan])).toEqual([
      ["Pemerikasan Mikroskopis Emergency", 14526.6, alasanAlias("Pemeriksaan Mikroskopis Emergency")],
      ["Pemeriksaan Mikroskopis", 5105.4, ALASAN_NOMINAL],
    ]);
    expect(blok(h, "anl").tidakAda).toEqual([]);
    expect(blok(h, "rais").baris).toEqual([]);
    expect(blok(h, "rais").total).toBe(10500);
  });
});

describe("nominal tetap USG Cat", () => {
  const indeks = bangunIndeksItem();
  const nominal = (nama: string) => INSENTIF_ITEM_NOMINAL.find((i) => i.item === nama);

  it("USG Cat: A Rp 13.000 dan B Rp 19.500 per pcs, nama persis dan tidak beralias; USG lain tidak berubah", () => {
    expect(INSENTIF_ITEM_NOMINAL.filter((i) => normalisasiItem(i.item) === normalisasiItem("USG Cat"))).toHaveLength(1);
    expect(nominal("USG Cat")).toMatchObject({ A: 13000, B: 19500 });
    expect(INSENTIF_ALIAS_ITEM.some((a) => normalisasiItem(a.sistem) === normalisasiItem("USG Cat"))).toBe(false);
    expect(indeks.aliasBermasalah).toEqual([]);
    expect(nominal("USG Cat Emergency")).toMatchObject({ A: 26000, B: 39000 });
    expect(nominal("USG Dog")).toMatchObject({ A: 26000, B: 39000 });
    expect(nominal("USG Dog Emergency")).toMatchObject({ A: 52000, B: 78000 });
  });

  it("dihitung per qty: B memakai 19.500, A memakai 13.000, di semua cabang; kategori X tetap persen", () => {
    const h = hitungInsentifDokter({
      atribusi: atribusiPenjual([
        baris({ id: "b", item: "USG Cat", qty: 2, netto: 400000 }),
        baris({ id: "a", dokterId: "rah", item: "USG Cat", qty: 3, netto: 600000, cabangId: "bogor" }),
        baris({ id: "x", dokterId: "rais", item: "USG Cat", qty: 1, netto: 200000 }),
      ]),
      karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER,
    });
    expect(blok(h, "anl").baris.map((r) => [r.item, r.tarif, r.insentif, r.alasan])).toEqual([["USG Cat", 19500, 39000, ALASAN_NOMINAL]]);
    expect(blok(h, "rah").baris.map((r) => [r.item, r.tarif, r.insentif, r.alasan])).toEqual([["USG Cat", 13000, 39000, ALASAN_NOMINAL]]);
    expect(blok(h, "rais").baris).toEqual([]);
    expect(blok(h, "rais").total).toBe(21000); // 10,5% x 200.000
  });

  it("varian USG lain tetap memakai nominalnya sendiri; nama USG yang tidak ada di daftar tidak ikut USG Cat", () => {
    const h = hitungInsentifDokter({
      atribusi: atribusiPenjual([
        baris({ id: "1", item: "USG Cat Emergency", qty: 1, netto: 300000 }),
        baris({ id: "2", item: "USG Dog", qty: 1, netto: 300000 }),
        baris({ id: "3", item: "USG Kucing", qty: 1, netto: 200000 }),
        baris({ id: "4", item: "USG Cat 2", qty: 1, netto: 200000 }),
      ]),
      karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER,
    });
    const b = blok(h, "anl");
    expect(b.baris.map((r) => [r.item, r.tarif])).toEqual([["USG Cat Emergency", 39000], ["USG Dog", 39000]]);
    expect(b.tidakAda.map((r) => r.item).sort()).toEqual(["USG Cat 2", "USG Kucing"]);
  });
});

describe("batch keenam: 6 alias global Vaccine/Promo DHPPI+L4, Tetracat, F4, Lahiran Normal, Rabies 10Ds DF", () => {
  const indeks = bangunIndeksItem();
  const ALIAS_SISTEM = (nama: string) => INSENTIF_ALIAS_ITEM.find((a) => normalisasiItem(a.sistem) === normalisasiItem(nama))?.daftar;
  const nominal = (nama: string) => INSENTIF_ITEM_NOMINAL.find((i) => i.item === nama)!;
  const PASANGAN: [string, string][] = [
    ["Vaccine DHPPI+L4", "Vaccine Eurican 6 (bogor)"],
    ["Promo Vaccine DHPPI+L4", "Promo Vaccine Eurican 6 (bogor)"],
    ["Vaccine Tetracat", "Vaccine F4 (bogor)"],
    ["Vaccine F4", "Vaccine F4 (bogor)"],
    ["Tindakan Lahiran Normal (Per 1 Anak)", "TIndakan Lahiran Normal ( per 1 anak)"],
    ["Vaccine Rabies 10Ds DF", "Vaccine Rabies 10ds DF (bogor)"],
  ];

  it("enam pasangan: arah sistem -> daftar, string tujuan persis ada di daftar, nama sistem bukan nama persis di daftar, tanpa alias bermasalah", () => {
    expect(indeks.aliasBermasalah).toEqual([]);
    for (const [sistem, daftar] of PASANGAN) {
      expect(ALIAS_SISTEM(sistem)).toBe(daftar);
      expect(INSENTIF_ITEM_NOMINAL.some((i) => i.item === daftar)).toBe(true);
      expect(indeks.tepat.has(normalisasiItem(sistem))).toBe(false);
    }
    expect(nominal("Vaccine Eurican 6 (bogor)")).toMatchObject({ A: 21500, B: 32250 });
    expect(nominal("Promo Vaccine Eurican 6 (bogor)")).toMatchObject({ A: 11700, B: 17550 });
    expect(nominal("Vaccine F4 (bogor)")).toMatchObject({ A: 18073.4, B: 27110.1 });
    expect(nominal("TIndakan Lahiran Normal ( per 1 anak)")).toMatchObject({ A: 20000, B: 30000 });
    expect(nominal("Vaccine Rabies 10ds DF (bogor)")).toMatchObject({ A: 19537.4, B: 29306.1 });
  });

  it("dihitung: B kolom B, A kolom A, x qty, di semua cabang, dengan alasan alias", () => {
    for (const [sistem, daftar] of PASANGAN) {
      const t = nominal(daftar);
      const h = hitungInsentifDokter({
        atribusi: atribusiPenjual([
          baris({ id: "b", item: sistem, qty: 2, cabangId: "cmgg" }),
          baris({ id: "a", dokterId: "rah", item: sistem, qty: 3, cabangId: "bogor" }),
        ]),
        karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER,
      });
      expect(blok(h, "anl").baris[0]).toMatchObject({ tarif: t.B, insentif: Math.round(t.B * 2), status: "ada", alasan: alasanAlias(daftar) });
      expect(blok(h, "rah").baris[0]).toMatchObject({ tarif: t.A, insentif: Math.round(t.A * 3), status: "ada", alasan: alasanAlias(daftar) });
      expect(blok(h, "anl").tidakAda).toEqual([]);
    }
  });

  it("selisih huruf besar/kecil dan spasi ganda tidak membedakan; tetangga (Vaccine Tetracat 2, Rabies DF, Lahiran lain) tidak ikut", () => {
    const h = hitungInsentifDokter({
      atribusi: atribusiPenjual([
        baris({ id: "1", item: "vaccine  dhppi+l4" }),
        baris({ id: "2", item: "Tindakan  Lahiran Normal ( per 1 anak)" }),
        baris({ id: "3", item: "Vaccine Tetracat 2" }),
        baris({ id: "4", item: "Vaccine Rabies DF" }),
        baris({ id: "5", item: "Tindakan Lahiran Normal (Per 2 Anak)" }),
      ]),
      karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER,
    });
    const b = blok(h, "anl");
    expect(b.baris.map((r) => [r.dokumen, r.tarif])).toEqual([["INV-1", 32250], ["INV-2", 30000]]);
    expect(b.tidakAda.map((r) => r.item).sort()).toEqual(["Tindakan Lahiran Normal (Per 2 Anak)", "Vaccine Rabies DF", "Vaccine Tetracat 2"]);
  });
});

describe("batch ketujuh: 3 alias global Vaccine F3, Vaksinasi DHPPI+L4, Teskit FIP", () => {
  const indeks = bangunIndeksItem();
  const ALIAS_SISTEM = (nama: string) => INSENTIF_ALIAS_ITEM.find((a) => normalisasiItem(a.sistem) === normalisasiItem(nama))?.daftar;
  const nominal = (nama: string) => INSENTIF_ITEM_NOMINAL.find((i) => i.item === nama)!;
  const PASANGAN: [string, string][] = [
    ["Vaccine F3", "Vaccine F3 (bogor)"],
    ["Vaksinasi DHPPI+L4", "Vaccine Eurican 6 (bogor)"],
    ["Teskit FIP", "Teskit Aquris"],
  ];

  it("tiga pasangan: arah sistem -> daftar, string tujuan persis ada di daftar, nama sistem bukan nama persis di daftar, tanpa alias bermasalah", () => {
    expect(indeks.aliasBermasalah).toEqual([]);
    for (const [sistem, daftar] of PASANGAN) {
      expect(ALIAS_SISTEM(sistem)).toBe(daftar);
      expect(INSENTIF_ITEM_NOMINAL.some((i) => i.item === daftar)).toBe(true);
      expect(indeks.tepat.has(normalisasiItem(sistem))).toBe(false);
    }
    expect(nominal("Vaccine F3 (bogor)")).toMatchObject({ A: 18073.4, B: 27110.1 });
    expect(nominal("Vaccine Eurican 6 (bogor)")).toMatchObject({ A: 21500, B: 32250 });
    expect(nominal("Teskit Aquris")).toMatchObject({ A: 10000, B: 15000 });
  });

  it("dihitung: B kolom B, A kolom A, x qty, di semua cabang, dengan alasan alias", () => {
    for (const [sistem, daftar] of PASANGAN) {
      const t = nominal(daftar);
      const h = hitungInsentifDokter({
        atribusi: atribusiPenjual([
          baris({ id: "b", item: sistem, qty: 2, cabangId: "cmgg" }),
          baris({ id: "a", dokterId: "rah", item: sistem, qty: 3, cabangId: "bogor" }),
        ]),
        karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER,
      });
      expect(blok(h, "anl").baris[0]).toMatchObject({ tarif: t.B, insentif: Math.round(t.B * 2), status: "ada", alasan: alasanAlias(daftar) });
      expect(blok(h, "rah").baris[0]).toMatchObject({ tarif: t.A, insentif: Math.round(t.A * 3), status: "ada", alasan: alasanAlias(daftar) });
      expect(blok(h, "anl").tidakAda).toEqual([]);
    }
  });

  it("beberapa nama sistem berbagi satu entri daftar tanpa hitung ganda: Teskit FIP + Teskit FIV FeLV, Vaksinasi DHPPI+L4 + Vaccine DHPPI+L4 + Vaccine Eurican 6", () => {
    const h = hitungInsentifDokter({
      atribusi: atribusiPenjual([
        baris({ id: "1", item: "Teskit FIP", qty: 1 }),
        baris({ id: "2", item: "Teskit FIV FeLV", qty: 2 }),
        baris({ id: "3", item: "Vaksinasi DHPPI+L4", qty: 1 }),
        baris({ id: "4", item: "Vaccine DHPPI+L4", qty: 1 }),
        baris({ id: "5", item: "Vaccine Eurican 6", qty: 1 }),
      ]),
      karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER,
    });
    const b = blok(h, "anl");
    expect(b.baris.map((r) => [r.dokumen, r.tarif, r.insentif])).toEqual([
      ["INV-1", 15000, 15000], ["INV-2", 15000, 30000],
      ["INV-3", 32250, 32250], ["INV-4", 32250, 32250], ["INV-5", 32250, 32250],
    ]);
    expect(b.tidakAda).toEqual([]);
    expect(b.baris.reduce((n, r) => n + (r.insentif ?? 0), 0)).toBe(15000 + 30000 + 3 * 32250);
  });

  it("selisih huruf besar/kecil dan spasi ganda tidak membedakan; tetangga (Vaccine Rabies DF, Teskit FPV, Teskit CPV) tidak ikut", () => {
    const h = hitungInsentifDokter({
      atribusi: atribusiPenjual([
        baris({ id: "1", item: "vaccine  f3" }),
        baris({ id: "2", item: "teskit fip" }),
        baris({ id: "3", item: "Vaksinasi  dhppi+l4" }),
        baris({ id: "4", item: "Vaccine Rabies DF" }),
        baris({ id: "5", item: "Teskit FPV" }),
        baris({ id: "6", item: "Teskit CPV" }),
      ]),
      karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER,
    });
    const b = blok(h, "anl");
    expect(b.baris.map((r) => [r.dokumen, r.tarif])).toEqual([["INV-1", 27110.1], ["INV-2", 15000], ["INV-3", 32250], ["INV-5", 15000]]);
    expect(b.tidakAda.map((r) => r.item).sort()).toEqual(["Teskit CPV", "Vaccine Rabies DF"]); // "Teskit FPV" dapat alias di batch kesembilan
  });
});

describe("batch kedelapan: nominal Grooming VET Lengkap + CU Surken + 3 alias global Vaksinasi F3 / Tricat / Eurican 6", () => {
  const indeks = bangunIndeksItem();
  const ALIAS_SISTEM = (nama: string) => INSENTIF_ALIAS_ITEM.find((a) => normalisasiItem(a.sistem) === normalisasiItem(nama))?.daftar;
  const nominal = (nama: string) => INSENTIF_ITEM_NOMINAL.find((i) => i.item === nama)!;
  const PASANGAN: [string, string][] = [
    ["Vaksinasi F3", "Vaccine F3 (bogor)"],
    ["Vaksinasi Tricat", "Vaccine Tricat (bogor)"],
    ["Vaksinasi Eurican 6", "Vaccine Eurican 6 (bogor)"],
  ];

  it("Grooming VET Lengkap + CU Surken: nominal tetap Rp 5.000 x qty untuk A dan B (nama persis, bukan alias); kategori X tetap persen; Kucing Lengkap belum", () => {
    expect(nominal("Grooming VET Lengkap + CU Surken")).toMatchObject({ A: 5000, B: 5000 });
    expect(nominal("Grooming VET Lengkap + CU")).toMatchObject({ A: 5000, B: 5000 }); // item lama tidak berubah
    expect(ALIAS_SISTEM("Grooming VET Lengkap + CU Surken")).toBeUndefined();
    expect(indeks.aliasBermasalah).toEqual([]);
    const h = hitungInsentifDokter({
      atribusi: atribusiPenjual([
        baris({ id: "b", item: "Grooming VET Lengkap + CU Surken", qty: 2, netto: 150000 }),
        baris({ id: "a", dokterId: "rah", item: "Grooming VET Lengkap + CU Surken", qty: 1, netto: 75000 }),
        baris({ id: "x", dokterId: "rais", item: "Grooming VET Lengkap + CU Surken", qty: 1, netto: 100000 }),
        baris({ id: "o", item: "Grooming VET Lengkap + CU", qty: 1, netto: 70000 }),
        baris({ id: "k", item: "Grooming Kucing Lengkap", netto: 50000 }),
      ]),
      karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER,
    });
    expect(blok(h, "anl").baris.map((r) => [r.item, r.tarif, r.insentif, r.alasan])).toEqual([
      ["Grooming VET Lengkap + CU Surken", 5000, 10000, ALASAN_NOMINAL],
      ["Grooming VET Lengkap + CU", 5000, 5000, ALASAN_NOMINAL],
    ]);
    expect(blok(h, "rah").baris.map((r) => [r.tarif, r.insentif])).toEqual([[5000, 5000]]);
    expect(blok(h, "rais").baris).toEqual([]);
    expect(blok(h, "rais").total).toBe(10500); // 10,5% x 100.000
    expect(blok(h, "anl").tidakAda.map((r) => r.item)).toEqual(["Grooming Kucing Lengkap"]);
  });

  it("tiga pasangan: arah sistem -> daftar, string tujuan persis ada di daftar (bogor, bukan bandung), nama sistem bukan nama persis di daftar, tanpa alias bermasalah", () => {
    expect(indeks.aliasBermasalah).toEqual([]);
    for (const [sistem, daftar] of PASANGAN) {
      expect(ALIAS_SISTEM(sistem)).toBe(daftar);
      expect(INSENTIF_ITEM_NOMINAL.some((i) => i.item === daftar)).toBe(true);
      expect(indeks.tepat.has(normalisasiItem(sistem))).toBe(false);
    }
    expect(nominal("Vaccine F3 (bogor)")).toMatchObject({ A: 18073.4, B: 27110.1 });
    expect(nominal("Vaccine Tricat (bogor)")).toMatchObject({ A: 19500, B: 29250 });
    expect(nominal("Vaccine Eurican 6 (bogor)")).toMatchObject({ A: 21500, B: 32250 });
  });

  it("dihitung: B kolom B, A kolom A, x qty, di semua cabang, dengan alasan alias", () => {
    for (const [sistem, daftar] of PASANGAN) {
      const t = nominal(daftar);
      const h = hitungInsentifDokter({
        atribusi: atribusiPenjual([
          baris({ id: "b", item: sistem, qty: 2, cabangId: "cmgg" }),
          baris({ id: "a", dokterId: "rah", item: sistem, qty: 3, cabangId: "bogor" }),
        ]),
        karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER,
      });
      expect(blok(h, "anl").baris[0]).toMatchObject({ tarif: t.B, insentif: Math.round(t.B * 2), status: "ada", alasan: alasanAlias(daftar) });
      expect(blok(h, "rah").baris[0]).toMatchObject({ tarif: t.A, insentif: Math.round(t.A * 3), status: "ada", alasan: alasanAlias(daftar) });
      expect(blok(h, "anl").tidakAda).toEqual([]);
    }
  });

  it("beberapa nama sistem berbagi satu entri daftar tanpa hitung ganda: Vaksinasi F3 + Vaccine F3, Vaksinasi Eurican 6 + Vaccine Eurican 6 + Vaksinasi DHPPI+L4", () => {
    const h = hitungInsentifDokter({
      atribusi: atribusiPenjual([
        baris({ id: "1", item: "Vaksinasi F3", qty: 1 }),
        baris({ id: "2", item: "Vaccine F3", qty: 1 }),
        baris({ id: "3", item: "Vaksinasi Eurican 6", qty: 2 }),
        baris({ id: "4", item: "Vaccine Eurican 6", qty: 1 }),
        baris({ id: "5", item: "Vaksinasi DHPPI+L4", qty: 1 }),
        baris({ id: "6", item: "Vaksinasi Tricat", qty: 1 }),
      ]),
      karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER,
    });
    const b = blok(h, "anl");
    expect(b.baris.map((r) => [r.dokumen, r.tarif, r.insentif])).toEqual([
      ["INV-1", 27110.1, 27110], ["INV-2", 27110.1, 27110],
      ["INV-3", 32250, 64500], ["INV-4", 32250, 32250], ["INV-5", 32250, 32250],
      ["INV-6", 29250, 29250],
    ]);
    expect(b.tidakAda).toEqual([]);
    expect(b.baris).toHaveLength(6); // satu baris terjual = satu baris insentif
  });

  it("selisih huruf besar/kecil dan spasi ganda tidak membedakan; tetangga (Vaksinasi Tricat Bandung, Vaksinasi Eurican 4) tidak ikut", () => {
    const h = hitungInsentifDokter({
      atribusi: atribusiPenjual([
        baris({ id: "1", item: "vaksinasi  f3" }),
        baris({ id: "2", item: "VAKSINASI TRICAT" }),
        baris({ id: "3", item: "vaksinasi eurican  6" }),
        baris({ id: "4", item: "Vaccine Tricat" }),
        baris({ id: "6", item: "Vaksinasi Tricat Bandung" }),
        baris({ id: "7", item: "Vaksinasi Eurican 4" }),
      ]),
      karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER,
    });
    const b = blok(h, "anl");
    expect(b.baris.map((r) => [r.dokumen, r.tarif])).toEqual([["INV-1", 27110.1], ["INV-2", 29250], ["INV-3", 32250], ["INV-4", 29250]]); // INV-4 'Vaccine Tricat' polos: alias batch kedua belas (entri (bandung)), bukan (bogor)
    expect(b.tidakAda.map((r) => r.item).sort()).toEqual(["Vaksinasi Eurican 4", "Vaksinasi Tricat Bandung"]); // "Promo Vaccine F3" sejak batch ketiga belas beralias ke (bogor)
  });
});

describe("isian Penjual (tanpa pelaksana) milik dokter A/B dihitung untuk dokter itu", () => {
  const A_B_LIST = [
    { nama: "DRH. NURSETA RAIS MAHENDRA", kategori: "A", persen: 0 },
    { nama: "DRH. BUDI BEE", kategori: "B", persen: 0 },
    { nama: "DRH RAIS HAMIDY", kategori: "X", persen: 0.105 },
  ] as const;
  const KAR = [
    { id: "nur", nama: "DRH. NURSETA RAIS MAHENDRA" },
    { id: "bee", nama: "DRH. BUDI BEE" },
    { id: "rais", nama: "DRH. RAIS HAMIDY" },
    { id: "elo", nama: "ELO SUPRIYATNA SUPENA" },
    { id: "tanpa", nama: "DRH. TANPA KATEGORI" },
    { id: "kasir", nama: "Kasir Fiktif" },
  ];
  const ITEM = [{ item: "Pasang Kateter Emergency", A: 56355, B: 84532.5 }, { item: "Infus IV", A: 13528.32, B: 20292.48 }];
  const h = (rows: BarisPenjual[]) => hitungInsentifDokter({ atribusi: atribusiPenjual(rows), karyawan: KAR, daftarDokter: A_B_LIST, daftarItem: ITEM });
  const b = (id: string, over: Partial<BarisPenjual> = {}) => baris({ id, dokterId: null, ...over });
  const blk = (hasil: ReturnType<typeof h>, id: string) => hasil.dokter.find((d) => d.employeeId === id)!;

  it("contoh INV-202611-1158: Pasang Kateter Emergency, Nurseta A, netto 490.000, penjual saja -> Ada insentif 56.355 dengan penanda", () => {
    const hasil = h([b("1158", { dokumen: "INV-202611-1158", item: "Pasang Kateter Emergency", namaItem: "Pasang Kateter Emergency", netto: 490000, bruto: 490000, penjualId: "nur" })]);
    const nur = blk(hasil, "nur");
    expect(nur.baris).toHaveLength(1);
    expect(nur.baris[0]).toMatchObject({ dokumen: "INV-202611-1158", status: "ada", tarif: 56355, insentif: 56355, basis: "Nominal tetap per item", dariPenjual: true });
    expect(nur.baris[0].alasan).toBe(`${ALASAN_NOMINAL} · ${PENANDA_DARI_PENJUAL}`);
    expect(nur.tidakAda).toEqual([]);
    expect(nur.total).toBe(56355);
    expect(hasil.totalSemua).toBe(56355);
  });

  it("qty dikalikan dan kategori B memakai kolom B; retur membalik", () => {
    const hasil = h([
      b("1", { item: "Infus IV", qty: 3, penjualId: "bee" }),
      b("2", { item: "Retur · Infus IV", namaItem: "Infus IV", qty: -1, netto: -100000, retur: true, penjualId: "bee" }),
    ]);
    expect(blk(hasil, "bee").total).toBe(Math.round(20292.48 * 3) - Math.round(20292.48));
    expect(blk(hasil, "bee").baris.every((r) => r.alasan.endsWith(PENANDA_DARI_PENJUAL))).toBe(true);
  });

  it("pelaksana menang: baris dengan Dokter/Non-dokter tidak dihitung lagi lewat Penjual (tidak ganda)", () => {
    // atribusiPenjual memberi peran Penjual hanya bila tidak ada pelaksana; di sini penjualId diisi tetapi dokterId juga ada.
    const hasil = h([b("1", { dokterId: "bee", penjualId: "nur", item: "Infus IV" }), b("2", { dokterId: null, stafId: "kasir", penjualId: "nur", item: "Infus IV" })]);
    expect(hasil.dokter.map((d) => d.employeeId)).toEqual(["bee"]);
    expect(blk(hasil, "bee").baris).toHaveLength(1);
    expect(blk(hasil, "bee").baris[0].dariPenjual).toBeUndefined();
    expect(blk(hasil, "bee").baris[0].alasan).toBe(ALASAN_NOMINAL);
    expect(hasil.totalSemua).toBe(Math.round(20292.48));
  });

  it("penjual yang bukan dokter berkategori tetap di luar insentif (staf, dokter tanpa kategori)", () => {
    const hasil = h([b("1", { penjualId: "elo", item: "Infus IV" }), b("2", { penjualId: "tanpa", item: "Infus IV" }), b("3", { penjualId: "kasir", item: "Infus IV" })]);
    expect(hasil.dokter).toEqual([]);
    expect(hasil.totalSemua).toBe(0);
  });

  it("baris isi paket netto 0 dari Penjual tidak mendapat insentif; item di luar daftar tampil sebagai tidak ada insentif dan masuk peringatan", () => {
    const hasil = h([
      b("1", { item: "Infus IV", netto: 0, bruto: 0, penjualId: "nur" }),
      b("2", { item: "Item Baru Asing", netto: 200000, penjualId: "nur" }),
    ]);
    const nur = blk(hasil, "nur");
    expect(nur.total).toBe(0);
    expect(nur.baris).toEqual([]);
    expect(nur.tidakAda.map((r) => r.alasan)).toEqual([
      `${ALASAN_NILAI_NOL} · ${PENANDA_DARI_PENJUAL_TIDAK}`,
      `${ALASAN_TIDAK_DI_DAFTAR} · ${PENANDA_DARI_PENJUAL_TIDAK}`,
    ]);
    expect(hasil.peringatan.itemTidakDiDaftar).toMatchObject([{ item: "Item Baru Asing", netto: 200000, baris: 1 }]);
  });

  it("V/X/Y/Z: baris Penjual masuk omset cabang dokumennya dengan penanda, persen x omset; contoh Fahmi Y 8,75% Rp 50.000 = 4.375", () => {
    const DOK = [{ nama: "DRH. MUKHAMMAD FAHMI SOBRI", kategori: "Y", persen: 0.0875 }] as const;
    const kar = [{ id: "fhm", nama: "DRH. MUKHAMMAD FAHMI SOBRI" }];
    const hasil = hitungInsentifDokter({ atribusi: atribusiPenjual([b("1626", { dokumen: "INV-202611-1626", item: "Obat Racik Sirup Antimuntah", netto: 50000, bruto: 50000, cabangId: "grd", cabang: "Garuda", penjualId: "fhm" })]), karyawan: kar, daftarDokter: DOK, daftarItem: ITEM });
    const fhm = hasil.dokter[0];
    expect(fhm.perCabang).toHaveLength(1);
    expect(fhm.perCabang[0]).toMatchObject({ cabang: "Garuda", omset: 50000, insentif: 4375, jumlahBaris: 1 });
    expect(fhm.perCabang[0].lines[0]).toMatchObject({ dokumen: "INV-202611-1626", status: "ada", basis: "Omset cabang", dariPenjual: true, alasan: `${ALASAN_BASIS_OMSET} · ${PENANDA_DARI_PENJUAL}` });
    expect(fhm.tidakAda).toEqual([]);
    expect(hasil.totalSemua).toBe(4375);
    // Excel memuat baris dengan penanda di kolom Alasan
    expect(susunBarisExcelInsentif(hasil, "semua").some((r) => String(r[3]).includes(PENANDA_DARI_PENJUAL) && r[11] === 50000)).toBe(true);
  });

  it("V/X/Y/Z: isian Penjual per cabang dokumen, netto 0 tidak masuk omset, retur Penjual mengurangi, pelaksana menang, penjual non-dokter tetap di luar", () => {
    const hasil = h([
      b("1", { dokterId: "rais", netto: 100000, cabangId: "a", cabang: "Aaa" }),
      b("2", { penjualId: "rais", netto: 300000, cabangId: "b", cabang: "Bbb" }),
      b("3", { penjualId: "rais", netto: 0, bruto: 0, cabangId: "b", cabang: "Bbb" }),
      b("4", { item: "Retur · Infus IV", namaItem: "Infus IV", penjualId: "rais", netto: -50000, qty: -1, retur: true, cabangId: "b", cabang: "Bbb" }),
      b("5", { dokterId: "bee", penjualId: "rais", netto: 999000, cabangId: "b", cabang: "Bbb" }),
      b("6", { penjualId: "elo", netto: 777000, cabangId: "b", cabang: "Bbb" }),
    ]);
    const rais = blk(hasil, "rais");
    expect(rais.perCabang.map((c) => [c.cabang, c.omset, c.jumlahBaris])).toEqual([["Aaa", 100000, 1], ["Bbb", 250000, 2]]);
    expect(rais.total).toBe(Math.round(100000 * 0.105) + Math.round(250000 * 0.105));
    expect(rais.tidakAda.map((r) => r.alasan)).toEqual([`${ALASAN_NILAI_NOL} · ${PENANDA_DARI_PENJUAL_TIDAK}`]);
    expect(hasil.dokter.some((d) => d.employeeId === "elo")).toBe(false);
  });

  it("catatan omset V/X/Y/Z memuat kalimat yang diminta", () => {
    expect(CATATAN_OMSET_VXYZ).toBe("Omset V/X/Y/Z = penjualan sebagai Dokter + isian Penjual (dokumen lama); berbeda dari kolom Dokter di laporan Penjualan per Tenaga Penjual");
  });

  it("identitas: omset V/X/Y/Z per dokter per cabang = penjualan sebagai Dokter (laporan Penjualan per Tenaga Penjual) + baris peran Penjual dokter itu", () => {
    const rows = [
      b("1", { dokterId: "rais", netto: 100000, cabangId: "a", cabang: "Aaa" }),
      b("2", { dokterId: "rais", netto: 0, bruto: 0, cabangId: "a", cabang: "Aaa" }),
      b("3", { penjualId: "rais", netto: 40000, cabangId: "a", cabang: "Aaa" }),
      b("4", { penjualId: "rais", netto: 60000, cabangId: "b", cabang: "Bbb" }),
      b("5", { dokterId: "rais", penjualId: "rais", netto: 500000, cabangId: "b", cabang: "Bbb" }),
      b("6", { item: "Retur · Infus IV", namaItem: "Infus IV", dokterId: "rais", netto: -20000, qty: -1, retur: true, cabangId: "b", cabang: "Bbb" }),
      b("7", { stafId: "elo", penjualId: "rais", netto: 900000, cabangId: "b", cabang: "Bbb" }),
    ];
    const at = atribusiPenjual(rows);
    const rekap = (id: string, cabangId: string, peran: "Dokter" | "Penjual") =>
      rekapTenagaPenjual(at.filter((x) => x.baris.cabangId === cabangId && x.employeeId === id)).orang.find((r) => r.employeeId === id)?.perPeran[peran] ?? 0;
    const hasil = h(rows);
    for (const c of blk(hasil, "rais").perCabang) {
      const id = c.cabangId!;
      expect(c.omset - (rekap("rais", id, "Dokter") + rekap("rais", id, "Penjual"))).toBe(0);
    }
    expect(blk(hasil, "rais").perCabang.map((c) => c.omset)).toEqual([140000, 540000]);
  });

  it("penanda tampil di Excel (kolom Alasan) untuk baris yang dihitung", () => {
    const hasil = h([b("1", { item: "Infus IV", penjualId: "nur" })]);
    const baris = susunBarisExcelInsentif(hasil, "semua");
    expect(baris.some((r) => String(r[3]).includes(PENANDA_DARI_PENJUAL))).toBe(true);
  });

  it("saringan dokter memperlakukan baris Penjual seperti baris dokter itu", () => {
    const hasil = hitungInsentifDokter({ atribusi: atribusiPenjual([b("1", { item: "Infus IV", penjualId: "nur" }), b("2", { item: "Infus IV", penjualId: "bee" })]), karyawan: KAR, daftarDokter: A_B_LIST, daftarItem: ITEM, dokterId: "nur" });
    expect(hasil.dokter.map((d) => d.employeeId)).toEqual(["nur"]);
    expect(hasil.totalSemua).toBe(Math.round(13528.32));
  });
});

describe("batch kesembilan: alias global Pemerikasan Mikroskopis Emergency dan Teskit FPV", () => {
  const indeks = bangunIndeksItem();
  const alias = (nama: string) => INSENTIF_ALIAS_ITEM.filter((a) => normalisasiItem(a.sistem) === normalisasiItem(nama));
  const nominal = (nama: string) => INSENTIF_ITEM_NOMINAL.find((i) => i.item === nama)!;
  const PASANGAN: [string, string][] = [
    ["Pemerikasan Mikroskopis Emergency", "Pemeriksaan Mikroskopis Emergency"],
    ["Teskit FPV", "Teskit Aquris"],
  ];

  it("arah sistem -> daftar, tepat satu kunci per nama sistem, tujuan persis ada di daftar, nama sistem bukan nama persis di daftar, tanpa alias bermasalah", () => {
    expect(indeks.aliasBermasalah).toEqual([]);
    for (const [sistem, daftar] of PASANGAN) {
      expect(alias(sistem).map((a) => a.daftar)).toEqual([daftar]);
      expect(INSENTIF_ITEM_NOMINAL.some((i) => i.item === daftar)).toBe(true);
      expect(indeks.tepat.has(normalisasiItem(sistem))).toBe(false);
    }
    expect(nominal("Pemeriksaan Mikroskopis Emergency")).toMatchObject({ A: 9684.4, B: 14526.6 });
    expect(nominal("Teskit Aquris")).toMatchObject({ A: 10000, B: 15000 });
  });

  it("dihitung: B kolom B, A kolom A, x qty, di semua cabang, dengan alasan alias", () => {
    for (const [sistem, daftar] of PASANGAN) {
      const t = nominal(daftar);
      const h = hitungInsentifDokter({
        atribusi: atribusiPenjual([
          baris({ id: "b", item: sistem, qty: 2, cabangId: "cmgg" }),
          baris({ id: "a", dokterId: "rah", item: sistem, qty: 3, cabangId: "bogor" }),
        ]),
        karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER,
      });
      expect(blok(h, "anl").baris[0]).toMatchObject({ tarif: t.B, insentif: Math.round(t.B * 2), status: "ada", alasan: alasanAlias(daftar) });
      expect(blok(h, "rah").baris[0]).toMatchObject({ tarif: t.A, insentif: Math.round(t.A * 3), status: "ada", alasan: alasanAlias(daftar) });
      expect(blok(h, "anl").tidakAda).toEqual([]);
    }
  });

  it("ejaan benar dan beberapa nama sistem Teskit berbagi satu entri tanpa hitung ganda; Teskit CPV tidak ikut", () => {
    const h = hitungInsentifDokter({
      atribusi: atribusiPenjual([
        baris({ id: "1", item: "Pemeriksaan Mikroskopis Emergency" }),
        baris({ id: "2", item: "Pemerikasan Mikroskopis Emergency" }),
        baris({ id: "3", item: "Teskit FPV" }),
        baris({ id: "4", item: "Teskit FIP" }),
        baris({ id: "5", item: "Teskit FIV FeLV" }),
        baris({ id: "6", item: "teskit  fpv" }),
        baris({ id: "7", item: "Teskit CPV" }),
      ]),
      karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER,
    });
    const b = blok(h, "anl");
    expect(b.baris.map((r) => [r.dokumen, r.tarif, r.insentif])).toEqual([
      ["INV-1", 14526.6, 14527], ["INV-2", 14526.6, 14527], ["INV-3", 15000, 15000], ["INV-4", 15000, 15000], ["INV-5", 15000, 15000], ["INV-6", 15000, 15000],
    ]);
    expect(b.tidakAda.map((r) => r.item)).toEqual(["Teskit CPV"]);
  });

  it("baris isian Penjual dokter A/B untuk alias baru juga dihitung dengan penanda; Pasang Kateter Emergency ada di daftar", () => {
    expect(INSENTIF_ITEM_NOMINAL.find((i) => i.item === "Pasang Kateter Emergency")).toMatchObject({ A: 56355, B: 84532.5 });
    const h = hitungInsentifDokter({
      atribusi: atribusiPenjual([
        baris({ id: "1", dokterId: null, penjualId: "rah", item: "Teskit FPV" }),
        baris({ id: "2", dokterId: null, penjualId: "anl", item: "Pasang Kateter Emergency", netto: 490000 }),
      ]),
      karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER,
    });
    expect(blok(h, "rah").baris[0]).toMatchObject({ insentif: 10000, status: "ada", dariPenjual: true });
    expect(blok(h, "anl").baris[0]).toMatchObject({ insentif: 84533, status: "ada", dariPenjual: true });
  });
});

describe("batch kesepuluh: Promo Oh Cat (BDG) dan Hematologi Bandung per cabang (Mba Anisa 2 Des 2026)", () => {
  const ID = {
    garuda: "82ce32e6-cea7-4237-92cf-3fd30a21e299", gerlong: "28172b64-82a0-43d9-bd2c-719ff7abeb6b", tki: "1f8d0ea4-b9c2-4ce2-bab4-87bb7167d5b9",
    pejuang: "407e6b33-77ee-481b-9b54-116edaa6c915", cimanggu: "3c9fa638-c99d-4bb7-925b-e28b6bdb4564", ciawi: "78d6e24f-b23c-4356-a425-16060a343db6",
    ciomas: "983098d6-4904-47ab-8f63-6f2b869d1034", surken: "2f037bdb-853a-4338-afe9-0e5b11a36a44", panduraya: "ac213708-16c4-4a4a-baee-613147e10fbd",
  };
  const GRANADA = "73218196-99b8-4e2a-81dc-ecc6851cdbf6";
  const nominal = (nama: string) => INSENTIF_ITEM_NOMINAL.find((i) => i.item === nama)!;
  const HM5 = nominal("Hematologi Hm5"), HM5C = nominal("Hematologi Hm5 CMGG / GRDA");
  const dok = (rows: BarisPenjual[]) => hitungInsentifDokter({ atribusi: atribusiPenjual(rows), karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER });
  const HB = (id: string, cabangId: string | null, over: Partial<BarisPenjual> = {}) => baris({ id, item: "Hematologi Bandung", cabangId, cabang: "x", ...over });

  it("konfigurasi nyata: nominal daftar dan pasangan per cabang persis seperti permintaan", () => {
    expect(HM5).toMatchObject({ A: 18000, B: 27000 });
    expect(HM5C).toMatchObject({ A: 28283.8, B: 42425.7 });
    expect(nominal("Promo OH (cat) Bandung")).toMatchObject({ A: 61739.8, B: 92609.7 });
    expect(INSENTIF_ALIAS_ITEM.filter((a) => a.sistem === "Promo Oh Cat (BDG)")).toEqual([{ sistem: "Promo Oh Cat (BDG)", daftar: "Promo OH (cat) Bandung" }]);
    const hb = INSENTIF_ALIAS_ITEM_CABANG.filter((a) => a.sistem === "Hematologi Bandung");
    expect(Object.fromEntries(hb.map((a) => [a.cabangId, a.daftar]))).toEqual({
      [ID.garuda]: "Hematologi Hm5", [ID.gerlong]: "Hematologi Hm5", [ID.tki]: "Hematologi Hm5", [ID.pejuang]: "Hematologi Hm5",
      [ID.ciawi]: "Hematologi Hm5", [ID.ciomas]: "Hematologi Hm5", [ID.surken]: "Hematologi Hm5", [ID.panduraya]: "Hematologi Hm5",
      [ID.cimanggu]: "Hematologi Hm5 CMGG / GRDA",
    });
    expect(hb).toHaveLength(9);
    expect(bangunIndeksItem().aliasBermasalah).toEqual([]);
    const kunci = INSENTIF_ALIAS_ITEM_CABANG.map((a) => `${a.cabangId}|${normalisasiItem(a.sistem)}`);
    expect(new Set(kunci).size).toBe(kunci.length);
  });

  it("delapan cabang kelompok 2 dan 4 memakai Hematologi Hm5 polos; Cimanggu memakai baris CMGG / GRDA (A dan B)", () => {
    for (const [nama, id] of Object.entries(ID)) {
      const polos = nama !== "cimanggu";
      const h = dok([HB("b", id, { qty: 2 }), HB("a", id, { dokterId: "rah", qty: 3 })]);
      const t = polos ? HM5 : HM5C;
      expect(blok(h, "anl").baris.map((r) => [r.tarif, r.insentif]), nama).toEqual([[t.B, Math.round(t.B * 2)]]);
      expect(blok(h, "rah").baris.map((r) => [r.tarif, r.insentif]), nama).toEqual([[t.A, Math.round(t.A * 3)]]);
      expect(blok(h, "anl").baris[0].alasan).toBe(alasanAliasCabang(t.item));
      expect(h.peringatan.itemTidakDiDaftar, nama).toEqual([]);
    }
  });

  it("cabang di luar kelompok (Granada, cabang lain, tanpa id cabang) TIDAK dipetakan: tetap 'tidak di daftar'", () => {
    const h = dok([HB("g", GRANADA), HB("x", "bogor"), HB("n", null)]);
    expect(blok(h, "anl").baris).toEqual([]);
    expect(blok(h, "anl").tidakAda.map((r) => r.item)).toEqual(["Hematologi Bandung", "Hematologi Bandung", "Hematologi Bandung"]);
    expect(h.peringatan.itemTidakDiDaftar).toEqual([expect.objectContaining({ item: "Hematologi Bandung", baris: 3 })]);
  });

  it("alias Cimanggu lama (nama sistem Hematologi Hm5) tetap jalan; Hematologi Hm5 di cabang kelompok 2 tetap menurut nama persis", () => {
    const h = dok([baris({ id: "1", item: "Hematologi Hm5", cabangId: ID.cimanggu }), baris({ id: "2", item: "Hematologi Hm5", cabangId: ID.garuda })]);
    expect(blok(h, "anl").baris.map((r) => [r.dokumen, r.tarif, r.alasan])).toEqual([
      ["INV-1", HM5C.B, alasanAliasCabang(HM5C.item)],
      ["INV-2", HM5.B, ALASAN_NOMINAL],
    ]);
  });

  it("Promo Oh Cat (BDG): alias umum di semua cabang ke Promo OH (cat) Bandung; Promo Oh Cat (Bogor) tetap ke entri Bogor; nama dinormalisasi", () => {
    const t = nominal("Promo OH (cat) Bandung"), bogor = nominal("Promo OH (cat) Bogor");
    const h = dok([
      baris({ id: "1", item: "Promo Oh Cat (BDG)", cabangId: ID.garuda, qty: 2 }),
      baris({ id: "2", item: "  promo oh cat (bdg) ", cabangId: ID.gerlong }),
      baris({ id: "3", item: "Promo Oh Cat (Bogor)", cabangId: ID.cimanggu }),
    ]);
    expect(blok(h, "anl").baris.map((r) => [r.dokumen, r.tarif, r.insentif, r.alasan])).toEqual([
      ["INV-1", t.B, Math.round(t.B * 2), alasanAlias(t.item)],
      ["INV-2", t.B, Math.round(t.B), alasanAlias(t.item)],
      ["INV-3", bogor.B, Math.round(bogor.B), alasanAlias(bogor.item)], // alias lama ke entri Bogor, tidak berubah
    ]);
    expect(h.peringatan.itemTidakDiDaftar).toEqual([]);
  });

  it("kategori V/X/Y/Z tidak terpengaruh; isi paket (netto 0) tidak dapat insentif, kepala paket dapat; retur membalik", () => {
    const v = dok([HB("v", ID.garuda, { dokterId: "rais", netto: 225000 })]);
    expect(blok(v, "rais").total).toBe(Math.round(225000 * 0.105));
    const p = dok([HB("kepala", ID.tki, { netto: 300000 }), HB("isi", ID.tki, { netto: 0 })]);
    expect(blok(p, "anl").baris.map((r) => r.item)).toEqual(["Hematologi Bandung"]);
    expect(blok(p, "anl").tidakAda.map((r) => [r.item, r.alasan])).toEqual([["Hematologi Bandung", ALASAN_NILAI_NOL]]);
    const r = dok([HB("1", ID.ciawi), HB("2", ID.ciawi, { item: "Retur · Hematologi Bandung", qty: -1, netto: -225000, retur: true, namaItem: "Hematologi Bandung" })]);
    expect(blok(r, "anl").total).toBe(0);
    expect(blok(r, "anl").baris).toHaveLength(2);
  });

  it("alias cabang Hematologi Bandung mendahului alias umum/nama persis bila keduanya ada", () => {
    const ITEM = [{ item: "Hematologi Hm5", A: 100, B: 150 }, { item: "Hematologi Bandung", A: 1, B: 2 }];
    const h = hitungInsentifDokter({
      atribusi: atribusiPenjual([HB("1", ID.garuda), HB("2", "lain")]), karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER, daftarItem: ITEM,
      daftarAlias: [{ sistem: "Hematologi Bandung", daftar: "Hematologi Bandung" }],
      daftarAliasCabang: INSENTIF_ALIAS_ITEM_CABANG.filter((a) => a.cabangId === ID.garuda),
    });
    expect(blok(h, "anl").baris.map((r) => [r.dokumen, r.tarif])).toEqual([["INV-1", 150], ["INV-2", 2]]);
  });
});

describe("batch kesebelas: Promo Kastrasi (BDG) -> Promo Kastrasi Cat Bandung (Mba Anisa 2 Des 2026)", () => {
  const CIMANGGU = "3c9fa638-c99d-4bb7-925b-e28b6bdb4564", GARUDA = "82ce32e6-cea7-4237-92cf-3fd30a21e299";
  const nominal = (nama: string) => INSENTIF_ITEM_NOMINAL.find((i) => i.item === nama)!;
  const dok = (rows: BarisPenjual[]) => hitungInsentifDokter({ atribusi: atribusiPenjual(rows), karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER });

  it("konfigurasi nyata: satu alias global, tujuan ada di daftar (A 41.559,2 / B 62.338,8), tidak bentrok", () => {
    expect(nominal("Promo Kastrasi Cat Bandung")).toMatchObject({ A: 41559.2, B: 62338.8 });
    expect(INSENTIF_ALIAS_ITEM.filter((a) => /kastrasi/i.test(a.sistem) && /bdg|bandung/i.test(a.sistem))).toEqual([
      { sistem: "Promo Kastrasi (BDG)", daftar: "Promo Kastrasi Cat Bandung" },
    ]);
    expect(INSENTIF_ALIAS_ITEM.filter((a) => a.sistem === "Promo Kastrasi Cat (Bogor)")).toEqual([{ sistem: "Promo Kastrasi Cat (Bogor)", daftar: "Promo Kastrasi Cat Bogor" }]);
    expect(INSENTIF_ALIAS_ITEM_CABANG.filter((a) => /kastrasi/i.test(a.sistem))).toEqual([]);
    expect(bangunIndeksItem().aliasBermasalah).toEqual([]);
  });

  it("nama sistem dengan DUA spasi ('Promo Kastrasi  (BDG)'), huruf besar/kecil dan spasi tepi: A dan B, semua cabang", () => {
    const t = nominal("Promo Kastrasi Cat Bandung");
    const h = dok([
      baris({ id: "1", item: "Promo Kastrasi  (BDG)", cabangId: GARUDA, qty: 2 }),
      baris({ id: "2", item: " promo kastrasi (bdg) ", cabangId: CIMANGGU }),
      baris({ id: "3", item: "Promo Kastrasi  (BDG)", cabangId: null, dokterId: "rah" }),
    ]);
    expect(blok(h, "anl").baris.map((r) => [r.dokumen, r.tarif, r.insentif, r.alasan])).toEqual([
      ["INV-1", t.B, Math.round(t.B * 2), alasanAlias(t.item)],
      ["INV-2", t.B, Math.round(t.B), alasanAlias(t.item)],
    ]);
    expect(blok(h, "rah").baris.map((r) => [r.tarif, r.insentif])).toEqual([[t.A, Math.round(t.A)]]);
    expect(h.peringatan.itemTidakDiDaftar).toEqual([]);
  });

  it("tidak melebar: Promo Kastrasi Cat (Bogor) tetap ke entri Bogor; 'Kastrasi Cat (Bandung)' dan varian lain tidak dipetakan oleh alias ini", () => {
    const bogor = nominal("Promo Kastrasi Cat Bogor"), bdg = nominal("Promo Kastrasi Cat Bandung");
    const h = dok([
      baris({ id: "1", item: "Promo Kastrasi Cat (Bogor)" }),
      baris({ id: "2", item: "Promo Kastrasi Cat (BDG)" }),
      baris({ id: "3", item: "Promo Kastrasi Dog (BDG)" }),
    ]);
    expect(blok(h, "anl").baris.map((r) => [r.dokumen, r.tarif])).toEqual([["INV-1", bogor.B]]);
    expect(blok(h, "anl").tidakAda.map((r) => r.item)).toEqual(["Promo Kastrasi Cat (BDG)", "Promo Kastrasi Dog (BDG)"]);
    expect(bdg.B).not.toBe(bogor.B);
  });

  it("retur membalik insentif, kategori V tetap menurut omset", () => {
    const t = nominal("Promo Kastrasi Cat Bandung");
    const r = dok([
      baris({ id: "1", item: "Promo Kastrasi  (BDG)" }),
      baris({ id: "2", item: "Retur · Promo Kastrasi  (BDG)", qty: -1, netto: -400000, retur: true, namaItem: "Promo Kastrasi  (BDG)" }),
    ]);
    expect(blok(r, "anl").total).toBe(0);
    expect(blok(r, "anl").baris).toHaveLength(2);
    const v = dok([baris({ id: "v", item: "Promo Kastrasi  (BDG)", dokterId: "rais", netto: 400000 })]);
    expect(blok(v, "rais").total).toBe(Math.round(400000 * 0.105));
    expect(t.A).toBe(41559.2);
  });
});

describe("batch kedua belas: Vaccine Eurican 4, Vaccine Tricat, Aquris Teskit CPV (Mba Anisa 2 Des 2026)", () => {
  const nominal = (nama: string) => INSENTIF_ITEM_NOMINAL.find((i) => i.item === nama)!;
  const dok = (rows: BarisPenjual[]) => hitungInsentifDokter({ atribusi: atribusiPenjual(rows), karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER });
  const PASANGAN = [
    ["Vaccine Eurican 4", "Vaccine Eurican 4 (Bandung)", 20300, 30450],
    ["Vaccine Tricat", "Vaccine Tricat (bandung)", 19500, 29250],
    ["Aquris Teskit CPV", "Teskit Aquris", 10000, 15000],
  ] as const;

  it("konfigurasi nyata: satu alias global per nama sistem, ejaan daftar persis, tidak bentrok dengan alias lama", () => {
    for (const [sistem, daftar, A, B] of PASANGAN) {
      expect(nominal(daftar)).toMatchObject({ A, B });
      expect(INSENTIF_ALIAS_ITEM.filter((a) => normalisasiItem(a.sistem) === normalisasiItem(sistem))).toEqual([{ sistem, daftar }]);
    }
    expect(INSENTIF_ALIAS_ITEM.find((a) => a.sistem === "Vaccine DHPPI")?.daftar).toBe("Vaccine Eurican 4 (bogor)");
    expect(INSENTIF_ALIAS_ITEM.find((a) => a.sistem === "Vaksinasi Tricat")?.daftar).toBe("Vaccine Tricat (bogor)");
    expect(INSENTIF_ALIAS_ITEM.find((a) => a.sistem === "Teskit FPV")?.daftar).toBe("Teskit Aquris");
    expect(INSENTIF_ALIAS_ITEM.find((a) => a.sistem === "Teskit CPV")).toBeUndefined();
    expect(INSENTIF_ALIAS_ITEM_CABANG.filter((a) => PASANGAN.some(([s]) => normalisasiItem(s) === normalisasiItem(a.sistem)))).toEqual([]);
    expect(bangunIndeksItem().aliasBermasalah).toEqual([]);
  });

  it("A dan B dihitung sekali per baris di cabang mana pun; nama dinormalisasi; qty mengalikan", () => {
    for (const [sistem, daftar, A, B] of PASANGAN) {
      const h = dok([
        baris({ id: "1", item: sistem, qty: 2, cabangId: "garuda" }),
        baris({ id: "2", item: `  ${sistem.toUpperCase()} `, cabangId: null, dokterId: "rah" }),
      ]);
      expect(blok(h, "anl").baris.map((r) => [r.dokumen, r.tarif, r.insentif, r.alasan]), sistem).toEqual([["INV-1", B, Math.round(B * 2), alasanAlias(daftar)]]);
      expect(blok(h, "rah").baris.map((r) => [r.tarif, r.insentif]), sistem).toEqual([[A, Math.round(A)]]);
      expect(h.peringatan.itemTidakDiDaftar, sistem).toEqual([]);
    }
  });

  it("tidak melebar: Teskit CPV polos, Vaccine Eurican 6, Vaksinasi Eurican 4 tidak ikut alias baru", () => {
    const h = dok([
      baris({ id: "1", item: "Teskit CPV" }),
      baris({ id: "2", item: "Vaksinasi Eurican 4" }),
      baris({ id: "3", item: "Vaccine Eurican 6" }),
      baris({ id: "4", item: "Vaccine DHPPI" }),
    ]);
    expect(blok(h, "anl").baris.map((r) => [r.dokumen, r.tarif])).toEqual([["INV-3", nominal("Vaccine Eurican 6 (bogor)").B], ["INV-4", nominal("Vaccine Eurican 4 (bogor)").B]]);
    expect(blok(h, "anl").tidakAda.map((r) => r.item)).toEqual(["Teskit CPV", "Vaksinasi Eurican 4"]);
  });

  it("Aquris Teskit CPV tidak ganda: satu baris terjual = satu baris dihitung, retur membalik", () => {
    const h = dok([
      baris({ id: "1", item: "Aquris Teskit CPV", netto: 150000 }),
      baris({ id: "2", item: "Retur · Aquris Teskit CPV", qty: -1, netto: -150000, retur: true, namaItem: "Aquris Teskit CPV" }),
    ]);
    expect(blok(h, "anl").baris).toHaveLength(2);
    expect(blok(h, "anl").total).toBe(0);
    const satu = dok([baris({ id: "1", item: "Aquris Teskit CPV", netto: 150000 })]);
    expect(blok(satu, "anl").baris).toHaveLength(1);
    expect(blok(satu, "anl").total).toBe(15000);
  });
});

describe("batch ketiga belas: Promo Vaccine F3, Vaksinasi Rabies DF (Mba Anisa 2 Des 2026)", () => {
  const nominal = (nama: string) => INSENTIF_ITEM_NOMINAL.find((i) => i.item === nama)!;
  const dok = (rows: BarisPenjual[]) => hitungInsentifDokter({ atribusi: atribusiPenjual(rows), karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER });
  const PASANGAN = [
    ["promo vaccine f3", "Promo Vaccine F3 (bogor)", 5173.4, 7760.1],
    ["Vaksinasi Rabies DF", "Vaccine Rabies DF (bogor)", 14374, 21561],
  ] as const;

  it("konfigurasi nyata: satu alias global per nama sistem, ejaan daftar persis, tidak bentrok dengan alias lama", () => {
    for (const [sistem, daftar, A, B] of PASANGAN) {
      expect(nominal(daftar)).toMatchObject({ A, B });
      const cocok = INSENTIF_ALIAS_ITEM.filter((a) => normalisasiItem(a.sistem) === normalisasiItem(sistem));
      expect(cocok.map((a) => a.daftar), sistem).toEqual([daftar]);
    }
    expect(INSENTIF_ALIAS_ITEM.find((a) => a.sistem === "Vaksinasi Rabies 10Ds DF")?.daftar).toBe("Vaccine Rabies 10ds DF (bogor)");
    expect(INSENTIF_ALIAS_ITEM.find((a) => a.sistem === "Promo Vaccine Rabies 10ds DF")?.daftar).toBe("Promo Vaccine Rabies 10ds DF (bogor)");
    expect(INSENTIF_ALIAS_ITEM_CABANG.filter((a) => PASANGAN.some(([s]) => normalisasiItem(s) === normalisasiItem(a.sistem)))).toEqual([]);
    expect(bangunIndeksItem().aliasBermasalah).toEqual([]);
  });

  it("A dan B dihitung sekali per baris di cabang mana pun; nama dinormalisasi; qty mengalikan", () => {
    for (const [sistem, daftar, A, B] of PASANGAN) {
      const h = dok([
        baris({ id: "1", item: sistem, qty: 2, cabangId: "garuda" }),
        baris({ id: "2", item: `  ${sistem.toUpperCase()} `, cabangId: null, dokterId: "rah" }),
      ]);
      expect(blok(h, "anl").baris.map((r) => [r.dokumen, r.tarif, r.insentif, r.alasan]), sistem).toEqual([["INV-1", B, Math.round(B * 2), alasanAlias(daftar)]]);
      expect(blok(h, "rah").baris.map((r) => [r.tarif, r.insentif]), sistem).toEqual([[A, Math.round(A)]]);
      expect(h.peringatan.itemTidakDiDaftar, sistem).toEqual([]);
    }
  });

  it("tidak melebar: Vaksinasi Rabies 10Ds DF tetap ke entri 10ds, Vaccine Rabies DF polos menurut nama persis", () => {
    const h = dok([
      baris({ id: "1", item: "Vaksinasi Rabies 10Ds DF" }),
      baris({ id: "2", item: "Vaksinasi Rabies DF" }),
      baris({ id: "3", item: "Vaccine Rabies DF" }),
    ]);
    expect(blok(h, "anl").baris.map((r) => [r.dokumen, r.tarif])).toEqual([["INV-1", nominal("Vaccine Rabies 10ds DF (bogor)").B], ["INV-2", nominal("Vaccine Rabies DF (bogor)").B]]);
    expect(blok(h, "anl").tidakAda.map((r) => r.item)).toEqual(["Vaccine Rabies DF"]);
  });
});

describe("nominal tetap baru: Wellness - Vaksin Pertama (Mba Anisa 2 Des 2026)", () => {
  const nominal = (nama: string) => INSENTIF_ITEM_NOMINAL.filter((i) => normalisasiItem(i.item) === normalisasiItem(nama));
  const dok = (rows: BarisPenjual[]) => hitungInsentifDokter({ atribusi: atribusiPenjual(rows), karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER });

  it("konfigurasi nyata: satu entri, A 13.952 / B 20.928, bukan alias, Parasit Care tidak berubah", () => {
    expect(nominal("Wellness - Vaksin Pertama")).toEqual([expect.objectContaining({ A: 13952, B: 20928 })]);
    expect(INSENTIF_ALIAS_ITEM.some((a) => normalisasiItem(a.sistem) === normalisasiItem("Wellness - Vaksin Pertama"))).toBe(false);
    expect(nominal("Wellness - Parasit Care <4kg")).toEqual([expect.objectContaining({ A: 24804.2, B: 37206.3 })]);
    expect(bangunIndeksItem().aliasBermasalah).toEqual([]);
  });

  it("A dan B per qty sekali per baris; nama dinormalisasi; retur membalik; varian lain tidak ikut", () => {
    const h = dok([
      baris({ id: "1", item: "Wellness - Vaksin Pertama", qty: 2, cabangId: "garuda" }),
      baris({ id: "2", item: "  WELLNESS - VAKSIN PERTAMA ", cabangId: null, dokterId: "rah" }),
      baris({ id: "3", item: "Wellness - Vaksin Kedua" }),
    ]);
    expect(blok(h, "anl").baris.map((r) => [r.dokumen, r.tarif, r.insentif])).toEqual([["INV-1", 20928, 41856]]);
    expect(blok(h, "rah").baris.map((r) => [r.tarif, r.insentif])).toEqual([[13952, 13952]]);
    expect(blok(h, "anl").tidakAda.map((r) => r.item)).toEqual(["Wellness - Vaksin Kedua"]);
    const r = dok([
      baris({ id: "1", item: "Wellness - Vaksin Pertama", netto: 290000 }),
      baris({ id: "2", item: "Retur · Wellness - Vaksin Pertama", qty: -1, netto: -290000, retur: true, namaItem: "Wellness - Vaksin Pertama" }),
    ]);
    expect(blok(r, "anl").baris).toHaveLength(2);
    expect(blok(r, "anl").total).toBe(0);
  });
});

describe("batch keempat belas: Kimia Darah Lengkap, Scaling Gigi Cat (Mba Anisa 2 Des 2026)", () => {
  const CMGG = "3c9fa638-c99d-4bb7-925b-e28b6bdb4564"; // Kamo Pets Clinic Cimanggu
  const nominal = (nama: string) => INSENTIF_ITEM_NOMINAL.find((i) => i.item === nama)!;
  const dok = (rows: BarisPenjual[]) => hitungInsentifDokter({ atribusi: atribusiPenjual(rows), karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER });
  const PASANGAN = [
    ["Kimia Darah Lengkap", "Paket Kimia Darah Comp n Hematologi Hm5", 23000, 34500],
    ["Scaling Gigi Cat", "Scalling Gigi Cat", 86094.6, 129141.9],
  ] as const;

  it("konfigurasi nyata: satu alias global per nama sistem, ejaan daftar persis (Scalling dua L), alias cabang Cimanggu utuh", () => {
    for (const [sistem, daftar, A, B] of PASANGAN) {
      expect(INSENTIF_ITEM_NOMINAL.filter((i) => i.item === daftar), daftar).toHaveLength(1);
      expect(nominal(daftar)).toMatchObject({ A, B });
      const cocok = INSENTIF_ALIAS_ITEM.filter((a) => normalisasiItem(a.sistem) === normalisasiItem(sistem));
      expect(cocok.map((a) => a.daftar), sistem).toEqual([daftar]);
    }
    expect(INSENTIF_ALIAS_ITEM_CABANG.filter((a) => a.cabangId === CMGG && a.sistem === "Kimia Darah Lengkap").map((a) => a.daftar)).toEqual(["Kimia Darah Lengkap CMGG / GRDA"]);
    expect(INSENTIF_ALIAS_ITEM_CABANG.some((a) => normalisasiItem(a.sistem) === normalisasiItem("Scaling Gigi Cat"))).toBe(false);
    expect(bangunIndeksItem().aliasBermasalah).toEqual([]);
  });

  it("Scaling Gigi Cat: A dan B sekali per baris di cabang mana pun; nama dinormalisasi; qty mengalikan; Scalling Gigi Cat 50% tidak ikut", () => {
    const h = dok([
      baris({ id: "1", item: "Scaling Gigi Cat", qty: 2, cabangId: "garuda" }),
      baris({ id: "2", item: "  SCALING  GIGI CAT ", cabangId: null, dokterId: "rah" }),
      baris({ id: "3", item: "Scaling Gigi Cat 50%" }),
    ]);
    expect(blok(h, "anl").baris.map((r) => [r.dokumen, r.tarif, r.insentif, r.alasan])).toEqual([["INV-1", 129141.9, Math.round(129141.9 * 2), alasanAlias("Scalling Gigi Cat")]]);
    expect(blok(h, "anl").tidakAda.map((r) => r.item)).toEqual(["Scaling Gigi Cat 50%"]);
    expect(blok(h, "rah").baris.map((r) => [r.tarif, r.insentif])).toEqual([[86094.6, Math.round(86094.6)]]);
  });

  it("Kimia Darah Lengkap: Cimanggu tetap menang (CMGG / GRDA, alias cabang); cabang lain ke Paket Kimia Darah Comp n Hematologi Hm5 (alias umum)", () => {
    const h = dok([
      baris({ id: "1", item: "Kimia Darah Lengkap", cabangId: CMGG, cabang: "Kamo Pets Clinic Cimanggu" }),
      baris({ id: "2", item: "Kimia Darah Lengkap", cabangId: "bogor", cabang: "Bogor", dokterId: "rah" }),
      baris({ id: "3", item: "Kimia Darah Lengkap", cabangId: CMGG, cabang: "Kamo Pets Clinic Cimanggu", dokterId: "rah" }),
    ]);
    expect(blok(h, "anl").baris.map((r) => [r.dokumen, r.tarif, r.alasan])).toEqual([["INV-1", 67626.6, alasanAliasCabang("Kimia Darah Lengkap CMGG / GRDA")]]);
    expect(blok(h, "rah").baris.map((r) => [r.dokumen, r.tarif, r.alasan])).toEqual([
      ["INV-2", 23000, alasanAlias("Paket Kimia Darah Comp n Hematologi Hm5")],
      ["INV-3", 45084.4, alasanAliasCabang("Kimia Darah Lengkap CMGG / GRDA")],
    ]);
  });

  it("Kimia Darah Lengkap sebagai kepala paket dengan isi netto 0: isi tidak dapat insentif (aturan nilai nol tetap)", () => {
    const h = dok([
      baris({ id: "1", item: "Kimia Darah Lengkap", cabangId: "bogor", cabang: "Bogor", netto: 150000 }),
      baris({ id: "2", item: "Kimia Darah Lengkap", cabangId: "bogor", cabang: "Bogor", netto: 0 }),
    ]);
    expect(blok(h, "anl").baris.map((r) => r.dokumen)).toEqual(["INV-1"]);
    expect(blok(h, "anl").tidakAda.map((r) => [r.dokumen, r.alasan])).toEqual([["INV-2", ALASAN_NILAI_NOL]]);
  });
});

describe("dokter baru: DRH ERINA BIDARI UTOMO kategori Z (Mba Anisa 2 Des 2026)", () => {
  const erina = { id: "erina", nama: "DRH ERINA BIDARI UTOMO" };
  const jalan = (rows: BarisPenjual[], karyawan = [...KARYAWAN, erina]) => hitungInsentifDokter({ atribusi: atribusiPenjual(rows), karyawan, daftarDokter: INSENTIF_DOKTER });
  it("konfigurasi nyata: satu entri Z 7%, tercocok ke karyawan lewat normalisasi nama (huruf/spasi/titik)", () => {
    expect(INSENTIF_DOKTER.filter((d) => normalisasiNamaDokter(d.nama) === normalisasiNamaDokter("DRH ERINA BIDARI UTOMO"))).toEqual([{ nama: "DRH ERINA BIDARI UTOMO", kategori: "Z", persen: 0.07 }]);
    const c = cocokkanDokter([erina, { id: "e2", nama: " drh. erina  bidari utomo " }], INSENTIF_DOKTER);
    expect(c.ganda.map((g) => g.karyawanIds)).toEqual([["erina", "e2"]]);
    expect(cocokkanDokter([erina], INSENTIF_DOKTER).ganda).toEqual([]);
  });
  it("omset per cabang x 7% (peran Dokter + isian Penjual)", () => {
    const h = jalan([
      baris({ id: "1", dokterId: "erina", item: "Obat X", netto: 1000000, cabangId: "surken", cabang: "Surken" }),
      baris({ id: "2", dokterId: "erina", item: "Obat Y", netto: 500000, cabangId: "surken", cabang: "Surken" }),
      baris({ id: "3", dokterId: "erina", item: "Obat Z", netto: 2000000, cabangId: "ciawi", cabang: "Ciawi" }),
      baris({ id: "4", dokterId: null, penjualId: "erina", item: "Obat P", netto: 9000000, cabangId: "surken", cabang: "Surken" }),
    ]);
    const b = h.dokter.find((d) => d.nama === "DRH ERINA BIDARI UTOMO")!;
    expect(b.kategori).toBe("Z");
    expect(b.perCabang.map((c) => [c.cabang, c.omset, c.insentif])).toEqual([["Ciawi", 2000000, 140000], ["Surken", 10500000, 735000]]);
    expect(b.total).toBe(875000);
  });
});

describe("dokter baru: DRH LUTHFIAH RUSYDA AINI kategori Z (Mba Anisa 2 Des 2026)", () => {
  const luthfiah = { id: "luthfiah", nama: "DRH LUTHFIAH RUSYDA AINI" };
  const luthfiyyah = { id: "luthfiyyah", nama: "DRH. LUTHFIYYAH INDAH PERTIWI" };
  it("konfigurasi nyata: dua dokter berbeda, masing-masing satu entri Z 7%, tidak saling cocok", () => {
    const cari = (n: string) => INSENTIF_DOKTER.filter((d) => normalisasiNamaDokter(d.nama) === normalisasiNamaDokter(n));
    expect(cari("DRH LUTHFIAH RUSYDA AINI")).toEqual([{ nama: "DRH LUTHFIAH RUSYDA AINI", kategori: "Z", persen: 0.07 }]);
    expect(cari("DRH. LUTHFIYYAH INDAH PERTIWI")).toEqual([{ nama: "DRH LUTHFIYYAH INDAH PERTIWI", kategori: "Z", persen: 0.07 }]);
    const c = cocokkanDokter([luthfiah, luthfiyyah], INSENTIF_DOKTER);
    expect(c.ganda).toEqual([]);
    expect(c.kembarDiDaftar).toEqual([]);
    expect(c.perKaryawan.get("luthfiah")?.nama).toBe("DRH LUTHFIAH RUSYDA AINI");
    expect(c.perKaryawan.get("luthfiyyah")?.nama).toBe("DRH LUTHFIYYAH INDAH PERTIWI");
  });
  it("omset per cabang x 7% untuk masing-masing; tidak tertukar", () => {
    const rows = [
      baris({ id: "1", dokterId: "luthfiah", netto: 1000000, cabangId: "pandu", cabang: "Panduraya" }),
      baris({ id: "2", dokterId: "luthfiyyah", netto: 2000000, cabangId: "gerlong", cabang: "Gerlong" }),
    ];
    const h = hitungInsentifDokter({ atribusi: atribusiPenjual(rows), karyawan: [...KARYAWAN, luthfiah, luthfiyyah], daftarDokter: INSENTIF_DOKTER });
    const b = (n: string) => h.dokter.find((d) => d.nama === n)!;
    expect(b("DRH LUTHFIAH RUSYDA AINI")).toMatchObject({ kategori: "Z", total: 70000 });
    expect(b("DRH LUTHFIAH RUSYDA AINI").perCabang.map((c) => [c.cabang, c.omset, c.insentif])).toEqual([["Panduraya", 1000000, 70000]]);
    expect(b("DRH. LUTHFIYYAH INDAH PERTIWI")).toMatchObject({ kategori: "Z", total: 140000 });
  });
});

describe("batch kelima belas: nominal Hematologi Surken, alias Promo Vaccine Pentacat F4 (Mba Anisa 2 Des 2026)", () => {
  const nominal = (nama: string) => INSENTIF_ITEM_NOMINAL.filter((i) => normalisasiItem(i.item) === normalisasiItem(nama));
  const dok = (rows: BarisPenjual[]) => hitungInsentifDokter({ atribusi: atribusiPenjual(rows), karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER });
  const F4 = "Promo Vaccine Pentacat (1-HCPCh + FeLV) F4";

  it("konfigurasi nyata: Hematologi Surken satu entri A 13.283 / B 20.928 (angka persis), bukan alias; alias F4 satu tujuan, alias lama utuh", () => {
    expect(nominal("Hematologi Surken")).toEqual([expect.objectContaining({ A: 13283, B: 20928 })]);
    expect(INSENTIF_ALIAS_ITEM.some((a) => normalisasiItem(a.sistem) === normalisasiItem("Hematologi Surken"))).toBe(false);
    expect(INSENTIF_ALIAS_ITEM.filter((a) => normalisasiItem(a.sistem) === normalisasiItem(F4)).map((a) => a.daftar)).toEqual(["Promo Vaccine Pentacat"]);
    expect(INSENTIF_ALIAS_ITEM.find((a) => a.sistem === "Promo Vaccine Pentacat (1-HCPCh + FeLV)")?.daftar).toBe("Promo Vaccine Pentacat");
    expect(nominal("Promo Vaccine Pentacat")).toEqual([expect.objectContaining({ A: 12250, B: 18375 })]);
    expect(INSENTIF_ALIAS_ITEM_CABANG.some((a) => [normalisasiItem(F4), normalisasiItem("Hematologi Surken")].includes(normalisasiItem(a.sistem)))).toBe(false);
    expect(bangunIndeksItem().aliasBermasalah).toEqual([]);
    expect(bangunIndeksItem().kembar).toEqual([]);
  });

  it("A dan B per qty sekali per baris di cabang mana pun; nama dinormalisasi; varian lain tidak ikut", () => {
    const h = dok([
      baris({ id: "1", item: "Hematologi Surken", qty: 2, cabangId: "surken" }),
      baris({ id: "2", item: "  HEMATOLOGI  SURKEN ", cabangId: null, dokterId: "rah" }),
      baris({ id: "3", item: "Hematologi Bandung" }),
      baris({ id: "4", item: F4, qty: 2 }),
      baris({ id: "5", item: "Promo Vaccine Pentacat (1-HCPCh + FeLV)" }),
      baris({ id: "6", item: "Promo Vaccine Pentacat (1-HCPCh + FeLV) F5" }),
    ]);
    expect(blok(h, "anl").baris.map((r) => [r.dokumen, r.tarif, r.insentif, r.alasan])).toEqual([
      ["INV-1", 20928, 41856, ALASAN_NOMINAL],
      ["INV-4", 18375, 36750, alasanAlias("Promo Vaccine Pentacat")],
      ["INV-5", 18375, 18375, alasanAlias("Promo Vaccine Pentacat")],
    ]);
    expect(blok(h, "rah").baris.map((r) => [r.tarif, r.insentif])).toEqual([[13283, 13283]]);
    expect(blok(h, "anl").tidakAda.map((r) => r.item)).toEqual(["Hematologi Bandung", "Promo Vaccine Pentacat (1-HCPCh + FeLV) F5"]);
  });
});

describe("batch keenam belas: alias Rawat Inap Anjing 0-5Kg dan 5-10Kg (Mba Anisa 4 Des 2026)", () => {
  const nominal = (nama: string) => INSENTIF_ITEM_NOMINAL.filter((i) => normalisasiItem(i.item) === normalisasiItem(nama));
  const dok = (rows: BarisPenjual[]) => hitungInsentifDokter({ atribusi: atribusiPenjual(rows), karyawan: KARYAWAN, daftarDokter: DAFTAR_DOKTER });
  const SISTEM = "Rawat Inap Anjing 0-5Kg";
  const SISTEM2 = "Rawat Inap Anjing 5-10Kg";

  it("konfigurasi nyata: satu alias global ke daftar 0-5 kg (A 6.665,8 / B 9.998,7); tetangga tidak ikut; indeks bersih", () => {
    expect(INSENTIF_ALIAS_ITEM.filter((a) => normalisasiItem(a.sistem) === normalisasiItem(SISTEM)).map((a) => a.daftar)).toEqual(["Rawat Inap Anjing 0-5 kg"]);
    expect(nominal("Rawat Inap Anjing 0-5 kg")).toEqual([expect.objectContaining({ A: 6665.8, B: 9998.7 })]);
    expect(INSENTIF_ALIAS_ITEM.filter((a) => normalisasiItem(a.sistem) === normalisasiItem(SISTEM2)).map((a) => a.daftar)).toEqual(["Rawat Inap Anjing 5-10 kg"]);
    expect(nominal("Rawat Inap Anjing 5-10 kg")).toEqual([expect.objectContaining({ A: 10808, B: 16212 })]);
    for (const tetangga of ["Rawat Inap Anjing Intensive 0-5Kg", "Rawat Inap Anjing Intensive 5-10Kg", "Rawat Inap Anjing 10Kg + 10"]) {
      expect(INSENTIF_ALIAS_ITEM.some((a) => normalisasiItem(a.sistem) === normalisasiItem(tetangga))).toBe(false);
    }
    expect(INSENTIF_ALIAS_ITEM_CABANG.some((a) => [normalisasiItem(SISTEM), normalisasiItem(SISTEM2)].includes(normalisasiItem(a.sistem)))).toBe(false);
    expect(nominal("Rawat Inap Anjing Intensive 0-5Kg")).toEqual([expect.objectContaining({ A: 16808, B: 25212 })]);
    expect(bangunIndeksItem().aliasBermasalah).toEqual([]);
    expect(bangunIndeksItem().kembar).toEqual([]);
  });

  it("A dan B per qty sekali per baris di cabang mana pun; nama dinormalisasi; 5-10Kg ikut alias; Intensive tetap menurut nama persis", () => {
    const h = dok([
      baris({ id: "1", item: SISTEM, qty: 2, cabangId: "surken" }),
      baris({ id: "2", item: "  RAWAT INAP  ANJING 0-5KG ", cabangId: null, dokterId: "rah" }),
      baris({ id: "3", item: SISTEM2, qty: 2 }),
      baris({ id: "4", item: "Rawat Inap Anjing Intensive 0-5Kg" }),
    ]);
    expect(blok(h, "anl").baris.map((r) => [r.dokumen, r.tarif, r.insentif, r.alasan])).toEqual([
      ["INV-1", 9998.7, 19997, alasanAlias("Rawat Inap Anjing 0-5 kg")],
      ["INV-3", 16212, 32424, alasanAlias("Rawat Inap Anjing 5-10 kg")],
      ["INV-4", 25212, 25212, ALASAN_NOMINAL],
    ]);
    expect(blok(h, "rah").baris.map((r) => [r.tarif, r.insentif])).toEqual([[6665.8, 6666]]);
    expect(blok(h, "anl").tidakAda).toEqual([]);
  });
});
