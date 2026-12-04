import { describe, expect, it } from "vitest";
import {
  adalahRugi, adalahVaksin, bacaFilterAnomali, bacaModeTampilan, barisExcelItem, barisExcelKomponen, KOLOM_ITEM_BMHP, KOLOM_KOMPONEN_BMHP, OPSI_URUTAN_BMHP, potongHalaman, ringkasPerItem, bacaKomponenBmhp, barisExcelAnomali, bentukBaris, jumlahHari, median, namaPelaksana,
  penandaHppBedaKomponen, penandaKemasanUtuh, ringkasAnomali, susunAnomali, warnaPersen, KOLOM_ANOMALI_BMHP,
  type BarisSumberBmhp, type FilterAnomali,
} from "@/lib/anomali-bmhp";

type Komp = { name: string; qty: number; unit: string; cost: number; item_id?: string };
let urut = 0;
function baris(over: Partial<BarisSumberBmhp> & { komp?: Komp[]; item?: string }): BarisSumberBmhp {
  urut += 1;
  const komp = over.komp ?? [{ name: "Obat A", qty: 1, unit: "1ML", cost: 1000, item_id: "a" }];
  return {
    id: `i${urut}`, invoiceId: `inv${urut}`, visitId: `v${urut}`, invoiceNo: `INV-${String(urut).padStart(4, "0")}`, tanggal: "2026-11-10",
    cabangId: "b1", cabang: "Granada", item: "Item", qty: 1, harga: 100000, hpp: komp.reduce((s, k) => s + k.cost, 0),
    bmhpComponents: { version: 1, cost: komp.reduce((s, k) => s + k.cost, 0), components: komp.map((k) => ({ ...k, factor: 1, base_qty: k.qty, item_id: k.item_id ?? k.name })) },
    servicePerformers: { doctor_name: "DRH DIAN", staff_name: null }, ...over,
  };
}
// Filter ketat gaya lama (anomali saja, urut % menurun) supaya aturan penanda/ambang tetap teruji; bawaan layar baru = semua baris.
const F: FilterAnomali = { persenMin: 70, denganVaksin: false, kelompok: "semua", cari: "", dokter: "", urut: "persen_tinggi" };

describe("bacaKomponenBmhp / baris BMHP", () => {
  it("bukan baris BMHP: null, '[]', teks, objek tanpa components", () => {
    for (const v of [null, undefined, [], "[]", {}, { components: "x" }, 5]) expect(bacaKomponenBmhp(v)).toBeNull();
    expect(bentukBaris(baris({ bmhpComponents: [] }))).toBeNull();
    expect(bentukBaris(baris({ bmhpComponents: null }))).toBeNull();
  });
  it("harga 0 atau qty 0 bukan baris laporan", () => {
    expect(bentukBaris(baris({ harga: 0 }))).toBeNull();
    expect(bentukBaris(baris({ qty: 0 }))).toBeNull();
  });
  it("% HPP memakai total jual = qty x harga (HPP adalah total seluruh qty)", () => {
    const b = bentukBaris(baris({ qty: 3, harga: 50000, hpp: 90000 }))!;
    expect(b.totalJual).toBe(150000);
    expect(b.persen).toBe(60);
    const satu = bentukBaris(baris({ qty: 1, harga: 350000, hpp: 304084 }))!;
    expect(satu.persen).toBe(86.9); // Kastrasi Cat Granada: 304.084 / 350.000
  });
  it("komponen terurut menurut biaya, porsi dari jumlah komponen, terbesar = pertama", () => {
    const b = bentukBaris(baris({ komp: [
      { name: "Syringe", qty: 1, unit: "PCS", cost: 700 }, { name: "Micropore", qty: 10, unit: "PCS", cost: 221970 }, { name: "Revolution", qty: 4, unit: "0.1 ml", cost: 36730 },
    ] }))!;
    expect(b.komponen.map((k) => k.nama)).toEqual(["Micropore", "Revolution", "Syringe"]);
    expect(b.terbesar?.nama).toBe("Micropore");
    expect(b.terbesar?.porsi).toBe(85.6);
    expect(b.jumlahKomponen).toBe(259400);
  });
  it("dokter pelaksana: nama dokter, lalu staf, lalu '-'", () => {
    expect(namaPelaksana({ doctor_name: "DRH A", staff_name: "S" })).toBe("DRH A");
    expect(namaPelaksana({ doctor_name: null, staff_name: "Gofur" })).toBe("Gofur");
    expect(namaPelaksana(null)).toBe("-");
    expect(namaPelaksana({})).toBe("-");
  });
});

describe("filter", () => {
  const sumber = [
    baris({ item: "A50", harga: 100000, hpp: 50000 }), baris({ item: "A69", harga: 100000, hpp: 69000 }), baris({ item: "A70", harga: 100000, hpp: 70000 }),
    baris({ item: "A85", harga: 100000, hpp: 85000 }), baris({ item: "A100", harga: 100000, hpp: 100000 }), baris({ item: "A120", harga: 100000, hpp: 120000 }),
    baris({ item: "Vaksin Rabies", harga: 100000, hpp: 90000 }), baris({ item: "Vaccine Tricat", harga: 100000, hpp: 95000 }),
  ];
  const nama = (f: Partial<FilterAnomali>) => susunAnomali(sumber, { ...F, ...f }).baris.map((b) => b.item);
  it("minimal % HPP: batas termasuk, urut % menurun", () => {
    expect(nama({ persenMin: 70 })).toEqual(["A120", "A100", "A85", "A70"]);
    expect(nama({ persenMin: 50 })).toEqual(["A120", "A100", "A85", "A70", "A69", "A50"]);
    expect(nama({ persenMin: 90 })).toEqual(["A120", "A100"]);
    expect(nama({ persenMin: 100 })).toEqual(["A120", "A100"]);
  });
  it("vaksin dikecualikan bawaan, ikut bila dicentang", () => {
    expect(nama({ persenMin: 90 })).not.toContain("Vaksin Rabies");
    expect(nama({ persenMin: 90, denganVaksin: true })).toEqual(["A120", "A100", "Vaccine Tricat", "Vaksin Rabies"]);
    expect(adalahVaksin("Vaksin Rabies")).toBe(true);
    expect(adalahVaksin("Vaccine Tricat")).toBe(true);
    expect(adalahVaksin("Vitamin")).toBe(false);
  });
  it("Hanya rugi: HPP >= harga (selisih di bawah Rp 1 dianggap sama)", () => {
    expect(nama({ persenMin: 50, kelompok: "rugi" })).toEqual(["A120", "A100"]);
    const hampir = bentukBaris(baris({ harga: 90956, hpp: 90955.76 }))!; // INV-202611-1067 Granada
    expect(hampir.persen).toBe(100);
    expect(adalahRugi(hampir)).toBe(true);
    expect(adalahRugi({ hpp: 99998, totalJual: 100000 })).toBe(false);
  });
  it("ringkasan total baris BMHP dihitung sebelum filter", () => {
    expect(susunAnomali(sumber, { ...F, persenMin: 100 }).totalBarisBmhp).toBe(8);
  });
  it("parameter URL: bawaan = SEMUA baris (0%), vaksin ikut, urut HPP tertinggi; nilai tak dikenal kembali ke bawaan", () => {
    const bawaan = { persenMin: 0, denganVaksin: true, kelompok: "semua", cari: "", dokter: "", urut: "hpp_tinggi" };
    expect(bacaFilterAnomali({})).toEqual(bawaan);
    expect(bacaFilterAnomali({ min: "85", vaksin: "1", kelompok: "x", urut: "ngawur" })).toEqual(bawaan);
    expect(bacaFilterAnomali({ min: "0", vaksin: "" })).toEqual(bawaan);
    expect(bacaFilterAnomali({ min: "90", vaksin: "0", kelompok: "rugi", cari: "  Kastrasi ", dokter: " dian ", urut: "nama" }))
      .toEqual({ persenMin: 90, denganVaksin: false, kelompok: "rugi", cari: "Kastrasi", dokter: "dian", urut: "nama" });
    expect(bacaModeTampilan(undefined)).toBe("baris"); expect(bacaModeTampilan("item")).toBe("item"); expect(bacaModeTampilan("x")).toBe("baris");
  });
  it("Semua (0%) memuat baris murah juga; cari nama item dan dokter menyaring tanpa membedakan huruf besar/kecil", () => {
    expect(nama({ persenMin: 0 })).toHaveLength(6);
    expect(nama({ persenMin: 0, denganVaksin: true })).toHaveLength(8);
    expect(nama({ persenMin: 0, cari: "a8" })).toEqual(["A85"]);
    expect(nama({ persenMin: 0, cari: "VAKS", denganVaksin: true })).toEqual(["Vaksin Rabies"]);
    expect(nama({ persenMin: 0, cari: "VAKS", denganVaksin: false })).toEqual([]);
    const dua = [baris({ item: "X", servicePerformers: { doctor_name: "DRH BUDI" } }), baris({ item: "Y" })];
    expect(susunAnomali(dua, { ...F, persenMin: 0, dokter: "budi" }).baris.map((b) => b.item)).toEqual(["X"]);
    expect(susunAnomali(dua, { ...F, persenMin: 0, dokter: "dian" }).baris.map((b) => b.item)).toEqual(["Y"]);
    expect(susunAnomali(dua, { ...F, persenMin: 0, dokter: "budi" }).totalBarisBmhp).toBe(2);
  });
  it("jumlah hari inklusif", () => { expect(jumlahHari("2026-11-01", "2026-11-30")).toBe(30); expect(jumlahHari("2026-11-05", "2026-11-05")).toBe(1); });
  it("warna: >=100 merah, >=80 oranye, >=70 kuning, lainnya tanpa", () => {
    expect(warnaPersen(100)?.teks).toBe("#b91c1c"); expect(warnaPersen(120)?.teks).toBe("#b91c1c");
    expect(warnaPersen(80)?.teks).toBe("#c2410c"); expect(warnaPersen(99.9)?.teks).toBe("#c2410c");
    expect(warnaPersen(70)?.teks).toBe("#854d0e"); expect(warnaPersen(79.9)?.teks).toBe("#854d0e");
    expect(warnaPersen(69.9)).toBeNull();
  });
});

describe("penanda (dugaan)", () => {
  it("Satu botol/kemasan utuh: satuan BTL/BOX/PACK/Liter dengan biaya besar", () => {
    const k = bacaKomponenBmhp({ components: [{ name: "Alkohol 5 Liter", qty: 1, unit: "BTL", cost: 95448 }, { name: "Claneksi Sirup 60 ml", qty: 1, unit: "1ML", cost: 70079 }] })!;
    expect(penandaKemasanUtuh(k, 350000)?.label).toBe("Satu botol/kemasan utuh");
    expect(penandaKemasanUtuh(k, 350000)?.detail).toContain("Alkohol 5 Liter");
    // kemasan murah terhadap harga jual: tidak ditandai
    expect(penandaKemasanUtuh(k, 5_000_000)).toBeNull();
  });
  it("habis pakai (micropore/alkohol) menghabiskan >= 60% harga jual ditandai walau satuan PCS", () => {
    const k = bacaKomponenBmhp({ components: [{ name: "Micropore 3M Sedang", qty: 10, unit: "PCS", cost: 221970 }] })!;
    expect(penandaKemasanUtuh(k, 259400)?.label).toBe("Satu botol/kemasan utuh");
    const kecil = bacaKomponenBmhp({ components: [{ name: "Micropore 3M Sedang", qty: 1, unit: "PCS", cost: 22000 }] })!;
    expect(penandaKemasanUtuh(kecil, 259400)).toBeNull();
  });
  it("barang obat biasa (satuan ML/PCS) tidak ditandai sebagai kemasan utuh", () => {
    const k = bacaKomponenBmhp({ components: [{ name: "Zoletil 50", qty: 1, unit: "1ML", cost: 79853 }] })!;
    expect(penandaKemasanUtuh(k, 90956)).toBeNull();
  });
  it("HPP tersimpan beda dari jumlah komponen (> Rp 1)", () => {
    expect(penandaHppBedaKomponen(183827.05, 49417.25)?.kode).toBe("hpp_beda_komponen");
    expect(penandaHppBedaKomponen(1000.5, 1000)).toBeNull();
  });

  // 30 baris "Obat Tetes Kutu Teal 0.4" biasa (Revolution + syringe) dan 1 baris dengan Micropore.
  const biasa = (n: number) => Array.from({ length: n }, () => baris({
    item: "Obat Tetes Kutu Teal 0.4", harga: 110000, komp: [{ name: "Revolution", qty: 4, unit: "0.1 ml", cost: 36000, item_id: "rev" }, { name: "Syringe", qty: 1, unit: "PCS", cost: 700, item_id: "syr" }],
  }));
  it("Komponen tidak lazim: jarang muncul di item yang sama + porsi biaya >= 40% (Micropore di Obat Tetes Kutu)", () => {
    const aneh = baris({ item: "Obat Tetes Kutu Teal 0.4", harga: 259400, komp: [
      { name: "Revolution", qty: 4, unit: "0.1 ml", cost: 36727, item_id: "rev" }, { name: "Syringe", qty: 1, unit: "PCS", cost: 701, item_id: "syr" }, { name: "Micropore 3M Sedang", qty: 10, unit: "PCS", cost: 221970, item_id: "mic" },
    ] });
    const hasil = susunAnomali([...biasa(30), aneh], F).baris;
    expect(hasil).toHaveLength(1);
    const kode = hasil[0].penanda.map((p) => p.kode);
    expect(kode).toContain("komponen_tidak_lazim");
    expect(kode).toContain("kemasan_utuh");
    expect(hasil[0].penanda.find((p) => p.kode === "komponen_tidak_lazim")?.detail).toContain("Micropore");
    expect(hasil[0].penanda.find((p) => p.kode === "komponen_tidak_lazim")?.detail).toContain("1 dari 31");
  });
  it("Komponen tidak lazim tidak dipakai bila pembanding < 10 baris atau komponen muncul di >= 5% baris", () => {
    const aneh = (item: string) => baris({ item, harga: 100000, komp: [{ name: "Micropore", qty: 1, unit: "PCS", cost: 90000, item_id: "mic" }] });
    const sedikit = susunAnomali([...biasa(5).map((b) => ({ ...b, item: "Langka" })), aneh("Langka")], F).baris;
    expect(sedikit[0].penanda.map((p) => p.kode)).not.toContain("komponen_tidak_lazim");
    // 3 dari 33 = 9% >= 5%
    const sering = susunAnomali([...biasa(30), aneh("Obat Tetes Kutu Teal 0.4"), aneh("Obat Tetes Kutu Teal 0.4"), aneh("Obat Tetes Kutu Teal 0.4")], F).baris;
    expect(sering).toHaveLength(3);
    for (const b of sering) expect(b.penanda.map((p) => p.kode)).not.toContain("komponen_tidak_lazim");
  });
  it("Komponen biasa dengan porsi kecil tidak ditandai walau jarang (porsi < 40%)", () => {
    const b = baris({ item: "Obat Tetes Kutu Teal 0.4", harga: 110000, komp: [{ name: "Revolution", qty: 4, unit: "0.1 ml", cost: 80000, item_id: "rev" }, { name: "Plester", qty: 1, unit: "PCS", cost: 5000, item_id: "plr" }] });
    const hasil = susunAnomali([...biasa(30), b], F).baris;
    expect(hasil.find((x) => x.id === b.id)?.penanda.map((p) => p.kode) ?? []).not.toContain("komponen_tidak_lazim");
  });
  it("Jumlah komponen jauh di atas biasanya: qty >= 2x median (dibagi qty baris)", () => {
    const wajar = (n: number) => Array.from({ length: n }, () => baris({ item: "Ulas Darah", harga: 85000, komp: [{ name: "Pewarna", qty: 5, unit: "1ML", cost: 20000, item_id: "pw" }] }));
    const banyak = baris({ item: "Ulas Darah", harga: 85000, komp: [{ name: "Pewarna", qty: 20, unit: "1ML", cost: 80670, item_id: "pw" }] });
    const hasil = susunAnomali([...wajar(9), banyak], F).baris;
    expect(hasil).toHaveLength(1);
    expect(hasil[0].penanda.map((p) => p.kode)).toContain("jumlah_di_atas_biasa");
    expect(hasil[0].penanda.find((p) => p.kode === "jumlah_di_atas_biasa")?.detail).toContain("median 5");
    // 1,9x median: tidak ditandai
    const hampir = baris({ item: "Ulas Darah", harga: 85000, komp: [{ name: "Pewarna", qty: 9, unit: "1ML", cost: 72000, item_id: "pw" }] });
    expect(susunAnomali([...wajar(9), hampir], F).baris[0].penanda.map((p) => p.kode)).not.toContain("jumlah_di_atas_biasa");
    // qty baris 2: komponen qty 10 per 2 unit = 5 per unit = median, tidak ditandai
    const dua = baris({ item: "Ulas Darah", qty: 2, harga: 42500, hpp: 80000, komp: [{ name: "Pewarna", qty: 10, unit: "1ML", cost: 80000, item_id: "pw" }] });
    expect(susunAnomali([...wajar(9), dua], F).baris.find((b) => b.id === dua.id)?.penanda.map((p) => p.kode) ?? []).not.toContain("jumlah_di_atas_biasa");
  });
  it("Jumlah komponen: komponen murah (porsi < 15%) tidak ditandai walau qty jauh di atas median (mis. spuit)", () => {
    const wajar = (n: number) => Array.from({ length: n }, () => baris({ item: "Injeksi Z", harga: 100000, komp: [{ name: "Obat Z", qty: 1, unit: "1ML", cost: 90000, item_id: "z" }, { name: "Syringe", qty: 1, unit: "PCS", cost: 700, item_id: "syr" }] }));
    const banyak = baris({ item: "Injeksi Z", harga: 100000, komp: [{ name: "Obat Z", qty: 1, unit: "1ML", cost: 90000, item_id: "z" }, { name: "Syringe", qty: 5, unit: "PCS", cost: 3500, item_id: "syr" }] });
    expect(susunAnomali([...wajar(9), banyak], F).baris.every((b) => !b.penanda.some((p) => p.kode === "jumlah_di_atas_biasa"))).toBe(true);
  });
  it("ambang memakai angka asli dengan toleransi Rp 1 (79,993% tidak lolos 80%; 99,9997% lolos 100%)", () => {
    const hampir80 = baris({ item: "Tetes Mata", harga: 30000, hpp: 23997.92, komp: [{ name: "Floxa", qty: 1, unit: "PCS", cost: 23997.92, item_id: "f" }] });
    const hampir100 = baris({ item: "Injeksi Obat Bius 2Kg", harga: 90956, hpp: 90955.76, komp: [{ name: "Zoletil", qty: 1, unit: "1ML", cost: 90955.76, item_id: "zz" }] });
    expect(susunAnomali([hampir80], { ...F, persenMin: 80 }).baris).toHaveLength(0);
    expect(susunAnomali([hampir80], { ...F, persenMin: 70 }).baris).toHaveLength(1);
    expect(susunAnomali([hampir100], { ...F, persenMin: 100 }).baris).toHaveLength(1);
  });
  it("median", () => { expect(median([])).toBe(0); expect(median([3, 1, 2])).toBe(2); expect(median([1, 2, 3, 10])).toBe(2.5); });
  it("pembanding mencakup baris di bawah ambang % dan vaksin (frekuensi tidak bias oleh filter)", () => {
    const murah = Array.from({ length: 30 }, () => baris({ item: "Injeksi X", harga: 500000, komp: [{ name: "Obat X", qty: 1, unit: "1ML", cost: 1000, item_id: "x" }] }));
    const aneh = baris({ item: "Injeksi X", harga: 100000, komp: [{ name: "Revolution", qty: 1, unit: "1ML", cost: 90000, item_id: "rev" }] });
    const hasil = susunAnomali([...murah, aneh], F).baris;
    expect(hasil).toHaveLength(1);
    expect(hasil[0].penanda.map((p) => p.kode)).toContain("komponen_tidak_lazim");
  });
});

describe("ringkasan", () => {
  const sumber = [
    baris({ item: "A", cabang: "Granada", harga: 100000, hpp: 80000, servicePerformers: { doctor_name: "DRH X" } }),
    baris({ item: "A", cabang: "Granada", harga: 100000, hpp: 100000, servicePerformers: { doctor_name: "DRH X" } }),
    baris({ item: "B", cabang: "Bogor", qty: 2, harga: 50000, hpp: 90000, servicePerformers: { doctor_name: "DRH Y" } }),
  ];
  it("kartu: jumlah, total jual, total HPP, % rata-rata berbobot nilai", () => {
    const r = ringkasAnomali(susunAnomali(sumber, F).baris);
    expect(r.baris).toBe(3); expect(r.totalJual).toBe(300000); expect(r.totalHpp).toBe(270000); expect(r.persenRata).toBe(90);
  });
  it("per cabang, dokter, item; terurut menurut jumlah baris", () => {
    const r = ringkasAnomali(susunAnomali(sumber, F).baris);
    expect(r.perCabang.map((x) => [x.nama, x.baris])).toEqual([["Granada", 2], ["Bogor", 1]]);
    expect(r.perDokter[0]).toMatchObject({ nama: "DRH X", baris: 2, totalHpp: 180000, persen: 90 });
    expect(r.perItem.map((x) => x.nama)).toEqual(["A", "B"]);
  });
  it("hanya 10 teratas per kelompok", () => {
    const banyak = Array.from({ length: 15 }, (_, i) => baris({ item: `Item ${i}`, harga: 100000, hpp: 90000 }));
    expect(ringkasAnomali(susunAnomali(banyak, F).baris).perItem).toHaveLength(10);
  });
  it("kosong tidak membagi nol", () => { expect(ringkasAnomali([])).toMatchObject({ baris: 0, totalJual: 0, totalHpp: 0, persenRata: 0, perCabang: [] }); });
});

describe("baris Excel", () => {
  it("kolom sama dengan judul, kolom 'Hasil cek dokter' kosong, teks berawalan rumus diberi petik", () => {
    const b = susunAnomali([baris({ item: "=HYPERLINK(\"x\")", harga: 100000, hpp: 90000 })], F).baris[0];
    const row = barisExcelAnomali(b);
    expect(row).toHaveLength(KOLOM_ANOMALI_BMHP.length);
    expect(KOLOM_ANOMALI_BMHP[KOLOM_ANOMALI_BMHP.length - 1]).toBe("Hasil cek dokter");
    expect(row[row.length - 1]).toBe("");
    expect(row[3]).toBe("'=HYPERLINK(\"x\")");
    expect(row[8]).toBe(90);
    expect(String(row[14])).toContain("Obat A");
  });
});

describe("urutan (Urutkan)", () => {
  const sumber = [
    baris({ item: "Cuci Luka", harga: 100000, hpp: 40000, tanggal: "2026-11-03" }), baris({ item: "Bedah", harga: 500000, hpp: 300000, tanggal: "2026-11-01" }),
    baris({ item: "Antibiotik", harga: 50000, hpp: 45000, tanggal: "2026-11-09" }), baris({ item: "Zebra", harga: 1000000, hpp: 100000, tanggal: "2026-11-05" }),
  ];
  const urut = (u: FilterAnomali["urut"]) => susunAnomali(sumber, { ...F, persenMin: 0, urut: u }).baris.map((b) => b.item);
  it("semua enam pilihan terdaftar dan bawaan = HPP tertinggi", () => {
    expect(OPSI_URUTAN_BMHP.map((o) => o.nilai)).toEqual(["hpp_tinggi", "hpp_rendah", "persen_tinggi", "persen_rendah", "tanggal", "nama"]);
    expect(OPSI_URUTAN_BMHP.map((o) => o.label)).toEqual(["HPP BMHP tertinggi", "HPP BMHP terendah", "% HPP tertinggi", "% HPP terendah", "Tanggal terbaru", "Nama item A-Z"]);
  });
  it("HPP BMHP tertinggi / terendah", () => {
    expect(urut("hpp_tinggi")).toEqual(["Bedah", "Zebra", "Antibiotik", "Cuci Luka"]);
    expect(urut("hpp_rendah")).toEqual(["Cuci Luka", "Antibiotik", "Zebra", "Bedah"]);
  });
  it("% HPP tertinggi / terendah", () => {
    expect(urut("persen_tinggi")).toEqual(["Antibiotik", "Bedah", "Cuci Luka", "Zebra"]); // 90, 60, 40, 10
    expect(urut("persen_rendah")).toEqual(["Zebra", "Cuci Luka", "Bedah", "Antibiotik"]);
  });
  it("tanggal terbaru dan nama item A-Z", () => {
    expect(urut("tanggal")).toEqual(["Antibiotik", "Zebra", "Cuci Luka", "Bedah"]);
    expect(urut("nama")).toEqual(["Antibiotik", "Bedah", "Cuci Luka", "Zebra"]);
  });
  it("seri dipecah tanggal terbaru, lalu nomor invoice, lalu id (stabil, tidak bergantung urutan masuk)", () => {
    const a = baris({ item: "Sama", hpp: 5000, tanggal: "2026-11-01", invoiceNo: "INV-B", id: "2" });
    const b = baris({ item: "Sama", hpp: 5000, tanggal: "2026-11-08", invoiceNo: "INV-Z", id: "1" });
    const c = baris({ item: "Sama", hpp: 5000, tanggal: "2026-11-01", invoiceNo: "INV-A", id: "3" });
    for (const u of ["hpp_tinggi", "hpp_rendah", "persen_tinggi", "persen_rendah", "nama"] as const) {
      const x = susunAnomali([a, b, c], { ...F, persenMin: 0, urut: u }).baris.map((r) => r.invoiceNo);
      const y = susunAnomali([c, b, a], { ...F, persenMin: 0, urut: u }).baris.map((r) => r.invoiceNo);
      expect(x, u).toEqual(["INV-Z", "INV-A", "INV-B"]); expect(y, u).toEqual(x);
    }
    const t1 = susunAnomali([a, b, c], { ...F, persenMin: 0, urut: "tanggal" }).baris.map((r) => r.invoiceNo);
    expect(t1).toEqual(["INV-Z", "INV-A", "INV-B"]);
  });
  it("Per item mengikuti urutan: rata-rata HPP, rata-rata %, nama, tanggal terakhir", () => {
    const dua = [...sumber, baris({ item: "Bedah", harga: 500000, hpp: 100000, tanggal: "2026-11-12" })]; // Bedah rata HPP 200000, rata % 40
    const item = (u: FilterAnomali["urut"]) => ringkasPerItem(susunAnomali(dua, { ...F, persenMin: 0, urut: u }).baris, u).map((r) => r.item);
    expect(item("hpp_tinggi")).toEqual(["Bedah", "Zebra", "Antibiotik", "Cuci Luka"]);
    expect(item("hpp_rendah")).toEqual(["Cuci Luka", "Antibiotik", "Zebra", "Bedah"]);
    expect(item("persen_tinggi")).toEqual(["Antibiotik", "Bedah", "Cuci Luka", "Zebra"]); // 90, 40, 40, 10 (seri Bedah/Cuci Luka: jumlah baris lebih banyak dulu)
    expect(item("persen_rendah")[0]).toBe("Zebra"); expect(item("persen_rendah")[3]).toBe("Antibiotik");
    expect(item("nama")).toEqual(["Antibiotik", "Bedah", "Cuci Luka", "Zebra"]);
    expect(item("tanggal")).toEqual(["Bedah", "Antibiotik", "Zebra", "Cuci Luka"]);
  });
});

describe("Per item tindakan", () => {
  it("jumlah, rata/min/maks HPP, rata/min/maks %, komposisi lazim dengan median qty per 1 qty baris", () => {
    const k = (name: string, qty: number, cost: number): Komp => ({ name, qty, unit: "PCS", cost, item_id: name });
    const s = [
      baris({ item: "Infus", qty: 1, harga: 100000, hpp: 30000, komp: [k("Spuit", 1, 1000), k("Cairan", 2, 29000)] }),
      baris({ item: "infus ", qty: 2, harga: 100000, hpp: 70000, komp: [k("Spuit", 2, 2000), k("Cairan", 8, 68000)] }),
      baris({ item: "Infus", qty: 1, harga: 100000, hpp: 50000, komp: [k("Cairan", 4, 50000)] }),
    ];
    const r = ringkasPerItem(susunAnomali(s, { ...F, persenMin: 0 }).baris);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ jumlah: 3, totalHpp: 150000, rataHpp: 50000, minHpp: 30000, maxHpp: 70000, minPersen: 30, maxPersen: 50 });
    expect(r[0].rataPersen).toBe(38.3); // (30 + 35 + 50) / 3
    const cairan = r[0].komposisi.find((x) => x.nama === "Cairan")!;
    expect(cairan).toMatchObject({ muncul: 3, medianQtyPerUnit: 4 }); // qty per 1: 2, 4, 4
    expect(r[0].komposisi.find((x) => x.nama === "Spuit")).toMatchObject({ muncul: 2, medianQtyPerUnit: 1 });
    expect(r[0].komposisi[0].nama).toBe("Cairan"); // muncul terbanyak dulu
    const row = barisExcelItem(r[0]); expect(row).toHaveLength(KOLOM_ITEM_BMHP.length); expect(String(row[10])).toContain("Cairan — median 4 PCS (muncul di 3 dari 3 baris)");
  });
  it("potong halaman: dijepit, jumlah pasti", () => {
    const d = Array.from({ length: 205 }, (_, i) => i);
    expect(potongHalaman(d, 1, 100)).toMatchObject({ halaman: 1, totalHalaman: 3, dari: 1, sampai: 100 });
    expect(potongHalaman(d, 3, 100)).toMatchObject({ dari: 201, sampai: 205 });
    expect(potongHalaman(d, 99, 100).halaman).toBe(3); expect(potongHalaman(d, NaN, 100).halaman).toBe(1);
    expect(potongHalaman([], 1, 100)).toMatchObject({ dari: 0, sampai: 0, totalHalaman: 1 });
  });
});

describe("Excel rata per komponen", () => {
  it("satu baris per komponen dengan kolom induk diulang; jumlah baris = jumlah komponen", () => {
    const b = susunAnomali([baris({ item: "Kastrasi", qty: 2, harga: 100000, hpp: 3000, komp: [{ name: "Spuit", qty: 2, unit: "PCS", cost: 1000, item_id: "s" }, { name: "=Obat", qty: 1, unit: "ML", cost: 2000, item_id: "o" }] })], { ...F, persenMin: 0 }).baris[0];
    const rows = barisExcelKomponen(b);
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(r).toHaveLength(KOLOM_KOMPONEN_BMHP.length);
    expect(rows[0].slice(0, 10)).toEqual(rows[1].slice(0, 10));
    expect(rows[0][10]).toBe("'=Obat"); // biaya terbesar dulu, awalan rumus diberi petik
    expect(rows[1].slice(10)).toEqual(["Spuit", 2, "PCS", 1000, 33.3]);
  });
});
