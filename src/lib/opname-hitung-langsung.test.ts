import { describe, expect, it } from "vitest";
import {
  bacaHitungLangsung, bacaIsian, biayaKurang, bulat2, hitungBaris, hitungTotal, type DataBarang, type DataHitung,
} from "./opname-hitung-langsung";

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const brg = (o: Partial<DataBarang> & { n?: number } = {}): DataBarang => ({
  item_id: ID(o.n ?? 1), stok: 10, harga_jual: 1000, beli: 0, valid: true, nilai_lapisan: 1000, lap: [[10, 100]], ...o,
});

describe("bulat2: round(a*b,2) setengah menjauhi nol seperti numeric PostgreSQL", () => {
  it("batas setengah sen persis (tanpa galat pecahan biner)", () => {
    expect(bulat2(1.5, 0.01)).toBe(0.02); // 0.015 -> 0.02
    expect(bulat2(3, 0.005)).toBe(0.02); // 0.015
    expect(bulat2(0.001, 12.345)).toBe(0.01); // 0.012345
    expect(bulat2(5, 0.001)).toBe(0.01); // 0.005 -> 0.01
    expect(bulat2(1, 12.345)).toBe(12.35);
    expect(bulat2(7, 12.345678)).toBe(86.42); // 86.419746
    expect(bulat2(2, 0.333333)).toBe(0.67);
    expect(bulat2(0, 5)).toBe(0);
  });
  it("tidak mengulang kesalahan double: 1.005*100 dst", () => {
    expect(bulat2(1, 1.005)).toBe(1.01); // numeric: 1.005 -> 1.01 (double biasa memberi 1.00)
    expect(bulat2(1.15, 1)).toBe(1.15);
    expect(bulat2(100, 0.285)).toBe(28.5);
  });
});

describe("biayaKurang: cermin stock_out_fifo (sumber opname)", () => {
  it("FIFO murni lintas lapisan dan biaya tidak dibulatkan", () => {
    const b = brg({ lap: [[3, 100], [4, 120], [5, 90]], stok: 12 });
    const k = biayaKurang(b, "fifo", 5); // 3x100 + 2x120
    expect(k.biaya).toBe(540);
    expect(k.hppSatuan).toBe(108);
    expect(k.sumber).toBe("FIFO lapisan gudang");
    expect(k.kosong).toBe(false);
  });
  it("lapisan Rp0 ditaksir biaya lapisan berbiaya TERAKHIR yang terpakai", () => {
    const b = brg({ lap: [[3, 0], [5, 100], [4, 77]], stok: 12 });
    const k = biayaKurang(b, "fifo", 8); // 3 Rp0 + 5x100 -> unit Rp0 ditaksir 100
    expect(k.biaya).toBe(5 * 100 + 3 * 100);
    expect(k.sumber).toMatch(/lapisan Rp0/);
  });
  it("hanya lapisan Rp0: harga masuk terakhir yang diketahui (kn), lalu harga beli master, lalu kosong", () => {
    expect(biayaKurang(brg({ lap: [[4, 0]], kn: 40, beli: 25, stok: 4 }), "fifo", 1).biaya).toBe(40);
    expect(biayaKurang(brg({ lap: [[4, 0]], beli: 25, stok: 4 }), "fifo", 1).biaya).toBe(25);
    const kosong = biayaKurang(brg({ lap: [[4, 0]], stok: 4 }), "fifo", 1);
    expect(kosong.biaya).toBe(0);
    expect(kosong.kosong).toBe(true);
  });
  it("kekurangan lapisan (stok != jumlah lapisan) ditaksir biaya terakhir yang diketahui", () => {
    const b = brg({ lap: [[2, 50], [3, 80]], stok: 9 });
    const k = biayaKurang(b, "fifo", 7); // 2x50 + 3x80 + 2 kurang x 80
    expect(k.biaya).toBe(100 + 240 + 160);
    expect(k.sumber).toMatch(/kekurangan lapisan/);
  });
  it("tanpa lapisan sama sekali: kn, lalu master", () => {
    expect(biayaKurang(brg({ lap: undefined, kn: 12, stok: 3 }), "fifo", 2).biaya).toBe(24);
    expect(biayaKurang(brg({ lap: [], beli: 9, stok: 3 }), "fifo", 2).biaya).toBe(18);
  });
  it("rata-rata bergerak: qty x HPP efektif gudang", () => {
    const k = biayaKurang(brg({ lap: undefined, avg: 140 }), "moving_average", 3);
    expect(k.biaya).toBe(420);
    expect(k.sumber).toMatch(/rata-rata bergerak/);
  });
  it("pecahan tidak hilang", () => {
    const b = brg({ lap: [[7, 12.345678], [5, 3.333333], [9, 0.987654]], stok: 21 });
    const k = biayaKurang(b, "fifo", 9); // 7x12.345678 + 2x3.333333
    expect(k.biaya).toBeCloseTo(7 * 12.345678 + 2 * 3.333333, 9);
  });
});

describe("hitungBaris", () => {
  it("belum diisi = BELUM DIHITUNG, bukan nol: tanpa selisih/nilai, hanya potensi", () => {
    const h = hitungBaris(brg(), "fifo", null);
    expect(h.dihitung).toBe(false);
    expect(h.selisih).toBeNull();
    expect(h.nilaiHpp).toBeNull();
    expect(h.nilaiJual).toBeNull();
    expect(h.arah).toBeNull();
    expect(h.potensiHpp).toBe(1000);
    expect(h.potensiJual).toBe(10 * 1000);
    expect(h.hppKosong).toBe(false);
  });
  it("nol diketik = dihitung (hilang semua), bukan 'belum dihitung'", () => {
    const h = hitungBaris(brg(), "fifo", 0);
    expect(h.dihitung).toBe(true);
    expect(h.arah).toBe("kurang");
    expect(h.selisih).toBe(-10);
    expect(h.nilaiHpp).toBe(-1000);
    expect(h.nilaiJual).toBe(-10000);
  });
  it("kurang / lebih / sama dengan tanda dan nilai", () => {
    const kurang = hitungBaris(brg(), "fifo", 7);
    expect(kurang).toMatchObject({ arah: "kurang", selisih: -3, nilaiHpp: -300, nilaiJual: -3000, hppSatuan: 100 });
    const lebih = hitungBaris(brg({ sur: 100 }), "fifo", 13);
    expect(lebih).toMatchObject({ arah: "lebih", selisih: 3, nilaiHpp: 300, nilaiJual: 3000, hppSatuan: 100 });
    const sama = hitungBaris(brg(), "fifo", 10);
    expect(sama).toMatchObject({ arah: "sama", selisih: 0, nilaiHpp: 0, nilaiJual: 0 });
  });
  it("lebih tanpa harga: HPP kosong (posting tetap jalan tanpa harga) ditandai bermasalah", () => {
    const h = hitungBaris(brg({ sur: 0 }), "fifo", 12);
    expect(h.hppKosong).toBe(true);
    expect(h.bermasalah).toBe(true);
    expect(h.nilaiHpp).toBe(0);
  });
  it("kurang tanpa harga: HPP kosong (posting lolos dengan nilai Rp 0, dicatat untuk Finance)", () => {
    const h = hitungBaris(brg({ lap: [[10, 0]], nilai_lapisan: 0 }), "fifo", 5);
    expect(h.hppKosong).toBe(true);
    expect(h.bermasalah).toBe(true);
  });
  it("hitungan perlu diulang: stok sekarang lebih kecil dari jumlah kurang (barang terkunci, penjualan sesudah kunci)", () => {
    const h = hitungBaris(brg({ stok: 2, kunci: { hitung: 3, sistem: 10, sejak: null, terjual: 8, masuk: 0, keluar_lain: 0 } }), "fifo", null);
    expect(h.perluUlang).toBe(true);
    expect(h.bermasalah).toBe(true);
    expect(h.selisih).toBe(-7);
  });
  it("barang TERKUNCI membeku: sistem = foto kunci pertama, tidak ikut stok yang bergerak, mengabaikan isian", () => {
    const kunci = { hitung: 6, sistem: 10, sejak: null, terjual: 0, masuk: 0, keluar_lain: 0 };
    const sebelum = hitungBaris(brg({ stok: 10, kunci }), "fifo", 99);
    const sesudah = hitungBaris(brg({ stok: 7, kunci: { ...kunci, terjual: 3 }, lap: [[7, 100]] }), "fifo", 99);
    expect(sebelum.selisih).toBe(-4);
    expect(sesudah.selisih).toBe(-4);
    expect(sesudah.sistem).toBe(10);
    expect(sesudah.terjual).toBe(3);
    expect(sesudah.bergerak).toBe(-3);
    expect(sesudah.hitungan).toBe(6);
  });
  it("barang BELUM dikunci: sistem ikut stok sekarang (bergerak saat ada penjualan)", () => {
    expect(hitungBaris(brg({ stok: 10 }), "fifo", 8).selisih).toBe(-2);
    expect(hitungBaris(brg({ stok: 7, lap: [[7, 100]] }), "fifo", 8).selisih).toBe(1);
  });
  it("sesudah Buka kunci: foto kunci pertama bertahan, hitungan baru dibanding foto (bukan stok sekarang)", () => {
    const b = brg({ stok: 7, lap: [[7, 100]], foto: { sistem: 10, sejak: null, terjual: 3, masuk: 0, keluar_lain: 0 } });
    const h = hitungBaris(b, "fifo", 6);
    expect(h.selisih).toBe(-4);
    expect(h.nilaiHpp).toBe(-400);
    expect(h.terkunci).toBe(false);
    expect(h.terjual).toBe(3);
  });
  it("isian negatif atau tak sah diperlakukan belum dihitung", () => {
    expect(hitungBaris(brg(), "fifo", -1).dihitung).toBe(false);
    expect(hitungBaris(brg(), "fifo", Number.NaN).dihitung).toBe(false);
  });
});

describe("stok SISTEM minus (mis. sesudah pembalikan): selisih terhadap angka minus, tanpa NaN, baris tidak disembunyikan", () => {
  const minus = (o: Partial<DataBarang> = {}) => brg({ stok: -83, lap: undefined, nilai_lapisan: 0, sur: 50, harga_jual: 1000, ...o });
  it("hitungan 0 terhadap sistem -83 = LEBIH 83, bernilai HPP lebih x 83", () => {
    const h = hitungBaris(minus(), "fifo", 0);
    expect(h.sistem).toBe(-83);
    expect(h).toMatchObject({ dihitung: true, arah: "lebih", selisih: 83, nilaiHpp: 4150, nilaiJual: 83000, hppSatuan: 50, perluUlang: false, hppKosong: false });
    expect(Number.isFinite(h.nilaiHpp!) && Number.isFinite(h.nilaiJual!)).toBe(true);
  });
  it("hitungan 5 terhadap sistem -83 = lebih 88; tidak pernah 'kurang' (tidak ada lapisan yang perlu dikeluarkan)", () => {
    const h = hitungBaris(minus(), "fifo", 5);
    expect(h).toMatchObject({ arah: "lebih", selisih: 88, nilaiHpp: 4400 });
  });
  it("sudah dikunci: foto kunci -83 membeku, hitungan 0 -> +83 walau stok bergerak", () => {
    const h = hitungBaris(minus({ stok: -80, kunci: { hitung: 0, sistem: -83, sejak: null, terjual: 0, masuk: 3, keluar_lain: 0 } }), "fifo", null);
    expect(h).toMatchObject({ sistem: -83, selisih: 83, arah: "lebih", bergerak: 3, terkunci: true });
  });
  it("belum dihitung: baris tetap ada, stok sistem -83 tampil, potensi tidak minus (nol), bukan HPP kosong", () => {
    const h = hitungBaris(minus(), "fifo", null);
    expect(h).toMatchObject({ dihitung: false, sistem: -83, stok: -83, potensiHpp: 0, potensiJual: 0, hppKosong: false, bermasalah: false });
  });
  it("tanpa harga lebih: HPP kosong bertanda, tetap angka (bukan NaN)", () => {
    const h = hitungBaris(minus({ sur: undefined }), "fifo", 0);
    expect(h.hppKosong).toBe(true);
    expect(h.nilaiHpp).toBe(0);
  });
  it("total: baris minus dihitung sebagai plus, dihitung dalam jumlahSistemMinus, belum dihitung tidak mengurangi stok total", () => {
    const t = hitungTotal([hitungBaris(minus({ n: 1 } as never), "fifo", 0), hitungBaris(minus({ item_id: ID(2) }), "fifo", null), hitungBaris(brg({ n: 3 }), "fifo", 7)]);
    expect(t).toMatchObject({ jumlahLebih: 1, plusQty: 83, plusHpp: 4150, plusJual: 83000, jumlahKurang: 1, minusQty: 3, jumlahBelum: 1, belumQty: 0, jumlahSistemMinus: 2 });
    expect(t.netoQty).toBe(80);
    expect(Object.values(t).every((v) => Number.isFinite(v))).toBe(true);
  });
  it("bacaHitungLangsung menerima stok dan foto kunci negatif", () => {
    const j = { versi: 1, order_id: ID(9), no_opname: "x", status: "Terbuka", cakupan: "global", metode_biaya: "fifo", peran_lihat: "PETUGAS", disaring_petugas: false, diambil_pada: "",
      barang: [{ item_id: ID(1), stok: "-83", harga_jual: 1000, beli: 0, valid: true, nilai_lapisan: 0, sur: 50, kunci: { hitung: 0, sistem: "-83", sejak: null, terjual: 0, masuk: 0, keluar_lain: 0 } }] };
    const r = bacaHitungLangsung(j);
    expect(r?.barang[0].stok).toBe(-83);
    expect(r?.barang[0].kunci?.sistem).toBe(-83);
  });
});

describe("hitungTotal", () => {
  it("minus/plus/neto dan belum dihitung terpisah (tidak masuk total)", () => {
    const hs = [
      hitungBaris(brg({ n: 1 }), "fifo", 7), // -3, HPP -300, jual -3000
      hitungBaris(brg({ n: 2, sur: 50, harga_jual: 800 }), "fifo", 14), // +4, HPP +200, jual +3200
      hitungBaris(brg({ n: 3 }), "fifo", 10), // sama
      hitungBaris(brg({ n: 4 }), "fifo", null), // belum
      hitungBaris(brg({ n: 5, stok: 4, nilai_lapisan: 400 }), "fifo", null), // belum
    ];
    const t = hitungTotal(hs);
    expect(t).toMatchObject({ jumlahDihitung: 3, jumlahKurang: 1, jumlahLebih: 1, jumlahSama: 1, jumlahBelum: 2, minusQty: 3, minusHpp: 300, minusJual: 3000, plusQty: 4, plusHpp: 200, plusJual: 3200, netoQty: 1, netoHpp: -100, netoJual: 200 });
    expect(t.belumQty).toBe(14);
    expect(t.belumPotensiHpp).toBe(1400);
    expect(t.belumPotensiJual).toBe(10 * 1000 + 4 * 1000);
  });
  it("kosong: semua nol", () => {
    expect(hitungTotal([])).toMatchObject({ jumlahDihitung: 0, jumlahBelum: 0, netoHpp: 0 });
  });
  it("total dibulatkan 2 desimal seperti database", () => {
    const hs = [hitungBaris(brg({ n: 1, lap: [[10, 0.333333]], stok: 10 }), "fifo", 7)];
    expect(hitungTotal(hs).minusHpp).toBe(1);
  });
});

describe("bacaIsian", () => {
  it("angka sah, koma desimal, 6 desimal; kosong/negatif/sampah = null", () => {
    expect(bacaIsian("12")).toBe(12);
    expect(bacaIsian(" 1,5 ")).toBe(1.5);
    expect(bacaIsian("0")).toBe(0);
    expect(bacaIsian("0.1234567")).toBe(0.123457);
    expect(bacaIsian("")).toBeNull();
    expect(bacaIsian(undefined)).toBeNull();
    expect(bacaIsian("-3")).toBeNull();
    expect(bacaIsian("abc")).toBeNull();
    expect(bacaIsian("1e3")).toBeNull();
  });
});

describe("bacaHitungLangsung (bentuk ketat)", () => {
  const sah: DataHitung = {
    versi: 1, order_id: ID(9), no_opname: "OPO.1", status: "Terbuka", cakupan: "global", metode_biaya: "fifo", peran_lihat: "PETUGAS", disaring_petugas: false, diambil_pada: "2026-12-04T08:00:00Z", peringatan: [],
    barang: [brg({ kunci: { hitung: 3, sistem: 5, sejak: "2026-12-04T07:00:00Z", terjual: 1, masuk: 0, keluar_lain: 0 }, kn: 7, sur: 10, sur_sumber: "HPP rata-rata lapisan gudang" })],
  };
  it("jawaban sah dibaca utuh", () => {
    const r = bacaHitungLangsung(JSON.parse(JSON.stringify(sah)));
    expect(r?.barang[0].kunci?.hitung).toBe(3);
    expect(r?.barang[0].lap).toEqual([[10, 100]]);
    expect(r?.peran_lihat).toBe("PETUGAS");
  });
  it("angka sebagai teks desimal diterima, sampah ditolak", () => {
    const j = JSON.parse(JSON.stringify(sah));
    j.barang[0].stok = "12.5";
    expect(bacaHitungLangsung(j)?.barang[0].stok).toBe(12.5);
    j.barang[0].stok = "abc";
    expect(bacaHitungLangsung(j)).toBeNull();
  });
  it("versi, peran, cakupan, lapisan negatif, kunci tak lengkap = null (layar jatuh ke tampilan lama)", () => {
    const klon = () => JSON.parse(JSON.stringify(sah));
    expect(bacaHitungLangsung(null)).toBeNull();
    expect(bacaHitungLangsung({ ...klon(), versi: 2 })).toBeNull();
    expect(bacaHitungLangsung({ ...klon(), peran_lihat: "ADMIN" })).toBeNull();
    expect(bacaHitungLangsung({ ...klon(), cakupan: "x" })).toBeNull();
    const a = klon(); a.barang[0].lap = [[-1, 5]]; expect(bacaHitungLangsung(a)).toBeNull();
    const b = klon(); b.barang[0].lap = [[1]]; expect(bacaHitungLangsung(b)).toBeNull();
    const c = klon(); delete c.barang[0].kunci.terjual; expect(bacaHitungLangsung(c)).toBeNull();
    const d = klon(); d.barang[0].valid = "ya"; expect(bacaHitungLangsung(d)).toBeNull();
    const e = klon(); e.barang[0].kn = null; expect(bacaHitungLangsung(e)).toBeNull();
  });
});

// ── Kasus dari PostgreSQL native (scripts/test-so-selisih-langsung-postgres.py --fixtures): rumus peramban == sisi server (panel) == posting nyata
import kasus from "./__fixtures__/opname-hitung-langsung.cases.json";

type Kasus = { lab: string; item: Record<string, unknown>; metode: string; sistem: number; fisik: number; exp: { selisih: number; hpp_unit: number; nilai_hpp: number; nilai_jual: number; hpp_kosong: boolean; perlu_ulang: boolean } };

describe("kasus native: TypeScript == database", () => {
  const semua = (kasus as unknown as { cases: Kasus[] }).cases;
  it("berkas kasus cukup besar dan beragam (kurang, lebih, HPP kosong, perlu diulang)", () => {
    expect(semua.length).toBeGreaterThanOrEqual(150);
    expect(semua.some((c) => c.exp.selisih < 0 && !c.exp.hpp_kosong)).toBe(true);
    expect(semua.some((c) => c.exp.selisih > 0 && !c.exp.hpp_kosong)).toBe(true);
    expect(semua.some((c) => c.exp.hpp_kosong)).toBe(true);
    expect(semua.some((c) => c.exp.perlu_ulang)).toBe(true);
    expect(semua.some((c) => Array.isArray((c.item as { lap?: unknown[] }).lap) && ((c.item as { lap: unknown[] }).lap.length >= 3))).toBe(true);
  });
  it("setiap kasus: selisih, nilai HPP, HPP satuan, nilai jual, bendera sama dengan nilai sisi server", () => {
    const beda: string[] = [];
    for (const c of semua) {
      const data = bacaHitungLangsung({ versi: 1, order_id: ID(1), no_opname: "x", status: "Terbuka", cakupan: "global", metode_biaya: c.metode, peran_lihat: "PETUGAS", disaring_petugas: false, diambil_pada: "", barang: [c.item] });
      if (!data) { beda.push(`${c.lab}: bentuk ditolak`); continue; }
      const h = hitungBaris(data.barang[0], data.metode_biaya, null);
      const adaBeda = (a: number | null, b: number, tol = 1e-6) => a === null || Math.abs(a - b) > tol * Math.max(1, Math.abs(b));
      if (h.selisih !== c.exp.selisih) beda.push(`${c.lab}: selisih ${h.selisih} vs ${c.exp.selisih}`);
      if (h.sistem !== c.sistem || h.hitungan !== c.fisik) beda.push(`${c.lab}: foto/hitungan`);
      if (c.exp.selisih > 0 ? h.nilaiHpp !== c.exp.nilai_hpp : adaBeda(h.nilaiHpp, c.exp.nilai_hpp)) beda.push(`${c.lab}: nilai HPP ${h.nilaiHpp} vs ${c.exp.nilai_hpp}`);
      if (adaBeda(h.hppSatuan, c.exp.hpp_unit)) beda.push(`${c.lab}: HPP satuan ${h.hppSatuan} vs ${c.exp.hpp_unit}`);
      if (adaBeda(h.nilaiJual, c.exp.nilai_jual)) beda.push(`${c.lab}: nilai jual ${h.nilaiJual} vs ${c.exp.nilai_jual}`);
      if (h.hppKosong !== c.exp.hpp_kosong) beda.push(`${c.lab}: hpp kosong`);
      if (h.perluUlang !== c.exp.perlu_ulang) beda.push(`${c.lab}: perlu ulang`);
    }
    expect(beda.slice(0, 5)).toEqual([]);
  });
});

describe("peringatan posting ditolak (review #665 M1)", () => {
  it("saldo stok tak sama dengan lapisan: bermasalah hanya setelah dihitung; terhitung di total", () => {
    const b = brg({ tak_konsisten: true });
    expect(hitungBaris(b, "fifo", null)).toMatchObject({ saldoTakKonsisten: false, bermasalah: false });
    const h = hitungBaris(b, "fifo", 5);
    expect(h).toMatchObject({ saldoTakKonsisten: true, bermasalah: true });
    expect(hitungTotal([h, hitungBaris(brg({ item_id: ID(2) }), "fifo", 10)])).toMatchObject({ jumlahSaldoTakKonsisten: 1, jumlahBermasalah: 1 });
  });
  it("pembaca menerima tak_konsisten dan daftar peringatan; peringatan hilang = daftar kosong; yang bukan teks dibuang", () => {
    const j = (extra: Record<string, unknown>) => ({ versi: 1, order_id: ID(9), no_opname: "x", status: "Terbuka", cakupan: "global", metode_biaya: "fifo", peran_lihat: "PETUGAS", disaring_petugas: false, diambil_pada: "",
      barang: [{ item_id: ID(1), stok: 3, harga_jual: 1, beli: 0, valid: true, nilai_lapisan: 0, tak_konsisten: true }], ...extra });
    expect(bacaHitungLangsung(j({}))?.peringatan).toEqual([]);
    expect(bacaHitungLangsung(j({}))?.barang[0].tak_konsisten).toBe(true);
    expect(bacaHitungLangsung(j({ peringatan: ["a", 5, "b"] }))?.peringatan).toEqual(["a", "b"]);
  });
});
