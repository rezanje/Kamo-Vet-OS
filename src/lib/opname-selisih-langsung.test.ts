// PR B (Andri 4 Des 2026): panel selisih langsung SO. Aturan layar: pembacaan jawaban RPC yang ketat (bentuk salah = null, tidak menebak),
// penyaringan minus/plus/sama/belum dihitung/bendera/bergerak, pencarian, total untuk tampilan terfilter, baris Excel, dan teks peringatan.
import { describe, expect, it } from "vitest";
import {
  bacaSelisihLangsung, barisBelumDihitung, barisExcel, filterDariQuery, KOLOM_EXCEL, ringkasFilter, rupiahSelisih, saringBaris, selisihQty, urutkanBaris,
  type BarisSelisih,
} from "./opname-selisih-langsung";

const baris = (o: Partial<BarisSelisih> & { kode: string }): Record<string, unknown> => ({
  item_id: `id-${o.kode}`, nama: `Barang ${o.kode}`, satuan: "PCS", belum_dihitung: false, arah: "kurang",
  qty_sistem_saat_kunci: 10, qty_hitung: 8, selisih_qty: -2, stok_sekarang: 7, bergerak_sejak_kunci: -3, terjual_sejak_kunci: 3, masuk_sejak_kunci: 0, keluar_lain_sejak_kunci: 0,
  kunci_pertama_at: "2026-12-04T01:00:00Z", hpp_satuan_estimasi: 100, hpp_sumber: "FIFO lapisan gudang", nilai_hpp_estimasi: -200, harga_jual: 150, nilai_jual: -300,
  potensi_nilai_hpp: null, potensi_nilai_jual: null, flag_hpp_kosong: false, flag_perlu_ulang: false, flag_di_luar_lingkup: false, flag_barang_tidak_valid: false, ...o,
});
const ring = (o: Record<string, unknown> = {}) => ({
  cakupan: "global", status: "Terbuka", order_id: "o1", no_opname: "OPO.00001", gudang_id: "w1", gudang: "Gudang A", cabang_id: "b1", metode_biaya: "fifo", dihitung_pada: "2026-12-04T02:00:00Z",
  perkiraan: true, catatan: "PERKIRAAN: …", jumlah_dihitung: 3, jumlah_kurang: 1, jumlah_lebih: 1, jumlah_sama: 1, jumlah_belum_dihitung: 1, jumlah_belum_dihitung_stok_nol: 2,
  minus_qty: 2, minus_hpp: 200, minus_jual: 300, plus_qty: 1, plus_hpp: 50, plus_jual: 80, neto_qty: -1, neto_hpp: -150, neto_jual: -220,
  terjual_sejak_kunci_qty: 3, masuk_sejak_kunci_qty: 0, keluar_lain_sejak_kunci_qty: 0, jumlah_bergerak_sejak_kunci: 1,
  belum_dihitung_qty: 5, belum_dihitung_potensi_hpp: 300, belum_dihitung_potensi_jual: 500, jumlah_hpp_kosong_kurang: 0, jumlah_hpp_kosong_lebih: 0, jumlah_hpp_kosong_belum_dihitung: 0,
  jumlah_perlu_ulang: 0, jumlah_di_luar_lingkup: 0, jumlah_barang_tidak_valid: 0, posting_akan_ditolak: false, alasan_posting_ditolak: [], tanggal_mulai: "2026-12-01", ...o,
});
const lengkap = () => ({
  versi: 1, ringkasan: ring(), baris: [
    baris({ kode: "A1" }),
    baris({ kode: "B2", arah: "lebih", selisih_qty: 1, qty_hitung: 11, nilai_hpp_estimasi: 50, nilai_jual: 80, bergerak_sejak_kunci: 0, terjual_sejak_kunci: 0, stok_sekarang: 10 }),
    baris({ kode: "C3", arah: "sama", selisih_qty: 0, qty_hitung: 10, nilai_hpp_estimasi: 0, nilai_jual: 0, bergerak_sejak_kunci: 0, terjual_sejak_kunci: 0, stok_sekarang: 10, flag_hpp_kosong: false }),
    baris({ kode: "D4", belum_dihitung: true, arah: null, qty_sistem_saat_kunci: null, qty_hitung: null, selisih_qty: null, bergerak_sejak_kunci: null, terjual_sejak_kunci: null, masuk_sejak_kunci: null, keluar_lain_sejak_kunci: null,
      kunci_pertama_at: null, hpp_satuan_estimasi: null, hpp_sumber: null, nilai_hpp_estimasi: null, nilai_jual: null, potensi_nilai_hpp: 300, potensi_nilai_jual: 500, stok_sekarang: 5 }),
  ],
});

describe("bacaSelisihLangsung", () => {
  it("jawaban sah dibaca; angka dari teks/angka jadi number; baris belum dihitung tidak membawa selisih", () => {
    const h = bacaSelisihLangsung(lengkap());
    expect(h).not.toBeNull();
    expect(h!.baris).toHaveLength(4);
    expect(h!.ringkasan.minus_hpp).toBe(200);
    expect(h!.baris[3].belum_dihitung).toBe(true);
    expect(h!.baris[3].selisih_qty).toBeNull();
    expect(h!.baris[3].nilai_hpp_estimasi).toBeNull();
    expect(h!.baris[3].potensi_nilai_hpp).toBe(300);
  });
  it("angka berbentuk teks desimal diterima", () => {
    const raw = lengkap(); (raw.ringkasan as Record<string, unknown>).minus_hpp = "1893.02";
    expect(bacaSelisihLangsung(raw)!.ringkasan.minus_hpp).toBe(1893.02);
  });
  it.each([
    ["bukan objek", null], ["bentuk teks", "x"], ["versi lain", { ...lengkap(), versi: 2 }], ["tanpa ringkasan", { versi: 1, baris: [] }], ["tanpa baris", { versi: 1, ringkasan: ring() }],
    ["ringkasan tanpa minus_hpp", { versi: 1, baris: [], ringkasan: (() => { const r = ring(); delete (r as Record<string, unknown>).minus_hpp; return r; })() }],
    ["ringkasan angka NaN", { versi: 1, baris: [], ringkasan: ring({ minus_hpp: "abc" }) }],
    ["baris tanpa kode", { versi: 1, ringkasan: ring(), baris: [{ ...baris({ kode: "A" }), kode: undefined }] }],
    ["baris belum_dihitung bukan boolean", { versi: 1, ringkasan: ring(), baris: [{ ...baris({ kode: "A" }), belum_dihitung: "ya" }] }],
    ["baris flag bukan boolean", { versi: 1, ringkasan: ring(), baris: [{ ...baris({ kode: "A" }), flag_hpp_kosong: 1 }] }],
    ["baris dihitung tanpa selisih", { versi: 1, ringkasan: ring(), baris: [{ ...baris({ kode: "A" }), selisih_qty: null }] }],
    ["baris belum dihitung membawa selisih (dianggap nol)", { versi: 1, ringkasan: ring(), baris: [{ ...baris({ kode: "A" }), belum_dihitung: true, arah: null, qty_hitung: null, qty_sistem_saat_kunci: null, nilai_hpp_estimasi: null, nilai_jual: null }] }],
    ["baris belum dihitung membawa nilai HPP", { versi: 1, ringkasan: ring(), baris: [{ ...baris({ kode: "A" }), belum_dihitung: true, arah: null, qty_hitung: null, qty_sistem_saat_kunci: null, selisih_qty: null, nilai_jual: null }] }],
    ["baris dihitung tanpa nilai HPP", { versi: 1, ringkasan: ring(), baris: [{ ...baris({ kode: "A" }), nilai_hpp_estimasi: null }] }],
    ["cakupan tak dikenal", { versi: 1, baris: [], ringkasan: ring({ cakupan: "lain" }) }],
    ["alasan bukan daftar teks", { versi: 1, baris: [], ringkasan: ring({ alasan_posting_ditolak: [1] }) }],
  ])("ditolak: %s", (_n, raw) => { expect(bacaSelisihLangsung(raw)).toBeNull(); });
});

describe("saringBaris / ringkasFilter / urutkanBaris", () => {
  const h = bacaSelisihLangsung({ ...lengkap(), baris: [...lengkap().baris, baris({ kode: "E5", flag_hpp_kosong: true, nilai_hpp_estimasi: 0, hpp_satuan_estimasi: 0 })] })!;
  const kode = (r: BarisSelisih[]) => r.map((x) => x.kode);
  it("minus saja = hanya baris dihitung dengan selisih negatif (belum dihitung tidak ikut)", () => { expect(kode(saringBaris(h.baris, { arah: "minus", cari: "" }))).toEqual(["A1", "E5"]); });
  it("plus saja", () => { expect(kode(saringBaris(h.baris, { arah: "plus", cari: "" }))).toEqual(["B2"]); });
  it("sama saja", () => { expect(kode(saringBaris(h.baris, { arah: "sama", cari: "" }))).toEqual(["C3"]); });
  it("belum dihitung saja", () => { expect(kode(saringBaris(h.baris, { arah: "belum", cari: "" }))).toEqual(["D4"]); });
  it("semua = baris dihitung saja (belum dihitung selalu terpisah, tidak pernah dianggap nol)", () => { expect(kode(saringBaris(h.baris, { arah: "semua", cari: "" }))).toEqual(["A1", "B2", "C3", "E5"]); });
  it("bendera = baris dengan flag apa pun", () => { expect(kode(saringBaris(h.baris, { arah: "bendera", cari: "" }))).toEqual(["E5"]); });
  it("bergerak sejak kunci", () => { expect(kode(saringBaris(h.baris, { arah: "bergerak", cari: "" }))).toEqual(["A1", "E5"]); });
  it("cari memotong nama/kode tanpa membedakan huruf besar kecil", () => {
    expect(kode(saringBaris(h.baris, { arah: "semua", cari: "  barang b2 " }))).toEqual(["B2"]);
    expect(kode(saringBaris(h.baris, { arah: "minus", cari: "e5" }))).toEqual(["E5"]);
  });
  it("ringkasFilter menjumlahkan HANYA baris terfilter dan membedakan kurang/lebih", () => {
    const r = ringkasFilter(saringBaris(h.baris, { arah: "semua", cari: "" }));
    expect(r).toMatchObject({ jumlah: 4, minusQty: 4, minusHpp: 200, minusJual: 600, plusQty: 1, plusHpp: 50, plusJual: 80, netoHpp: -150, netoJual: -520 });
  });
  it("urutkan: nilai HPP kurang terbesar dulu, lalu kode", () => {
    const rows = bacaSelisihLangsung({ versi: 1, ringkasan: ring(), baris: [baris({ kode: "A" , nilai_hpp_estimasi: -10}), baris({ kode: "B", nilai_hpp_estimasi: -500 }), baris({ kode: "C", arah: "lebih", selisih_qty: 2, nilai_hpp_estimasi: 900 })] })!.baris;
    expect(kode(urutkanBaris(rows, "nilai"))).toEqual(["C", "B", "A"]);
    expect(kode(urutkanBaris(rows, "kode"))).toEqual(["A", "B", "C"]);
  });
  it("barisBelumDihitung memisahkan barang belum dihitung", () => { expect(kode(barisBelumDihitung(h.baris))).toEqual(["D4"]); });
  it("selisihQty memberi tanda", () => { expect(selisihQty(-2)).toBe("−2"); expect(selisihQty(3)).toBe("+3"); expect(selisihQty(0)).toBe("0"); expect(selisihQty(null)).toBe("—"); });
});

describe("rupiahSelisih", () => {
  it("memberi tanda minus tipografis dan 2 desimal hanya bila perlu", () => {
    expect(rupiahSelisih(-1157.25)).toBe("−Rp 1.157,25");
    expect(rupiahSelisih(4114964)).toBe("Rp 4.114.964");
    expect(rupiahSelisih(0)).toBe("Rp 0");
    expect(rupiahSelisih(null)).toBe("—");
  });
});

describe("filterDariQuery", () => {
  it("nilai tak dikenal jatuh ke 'semua'; cari dipotong 80 huruf", () => {
    expect(filterDariQuery({ arah: "minus", cari: "x" })).toEqual({ arah: "minus", cari: "x" });
    expect(filterDariQuery({ arah: "ngawur", cari: "  " })).toEqual({ arah: "semua", cari: "" });
    expect(filterDariQuery({ cari: "a".repeat(200) }).cari).toHaveLength(80);
  });
});

describe("barisExcel", () => {
  it("kolom dan baris sejajar; angka tetap angka; teks berawalan rumus diamankan; baris belum dihitung tanpa nilai", () => {
    const h = bacaSelisihLangsung({ versi: 1, ringkasan: ring(), baris: [baris({ kode: "=CMD()", nama: "+Racun" }), ...lengkap().baris.slice(3)] })!;
    const a = barisExcel(h.baris[0]);
    expect(a).toHaveLength(KOLOM_EXCEL.length);
    expect(a[0]).toBe("'=CMD()");
    expect(a[1]).toBe("'+Racun");
    expect(typeof a[KOLOM_EXCEL.indexOf("Selisih qty")]).toBe("number");
    expect(a[KOLOM_EXCEL.indexOf("Nilai HPP (perkiraan)")]).toBe(-200);
    const b = barisExcel(h.baris[1]);
    expect(b[KOLOM_EXCEL.indexOf("Selisih qty")]).toBe("");
    expect(b[KOLOM_EXCEL.indexOf("Nilai HPP (perkiraan)")]).toBe("");
  });
});

describe("flag saldo tidak konsisten (review #665 M1)", () => {
  it("diterima dari jawaban, jawaban lama tanpa kunci = false, dihitung sebagai bendera dan punya teks alasan; ringkasan jumlahnya dibaca (default 0)", async () => {
    const { punyaBendera, alasanBendera } = await import("./opname-selisih-langsung");
    const raw = lengkap();
    (raw.baris[0] as Record<string, unknown>).flag_saldo_tak_konsisten = true;
    (raw.ringkasan as Record<string, unknown>).jumlah_saldo_tak_konsisten = 1;
    const h = bacaSelisihLangsung(raw)!;
    expect(h.baris[0].flag_saldo_tak_konsisten).toBe(true);
    expect(h.baris[1].flag_saldo_tak_konsisten).toBe(false);
    expect(h.ringkasan.jumlah_saldo_tak_konsisten).toBe(1);
    expect(punyaBendera(h.baris[0])).toBe(true);
    expect(punyaBendera(h.baris[1])).toBe(false);
    expect(alasanBendera(h.baris[0]).join(" ")).toContain("Saldo stok tidak sama dengan jumlah lapisan");
    const lama = bacaSelisihLangsung(lengkap())!;
    expect(lama.ringkasan.jumlah_saldo_tak_konsisten).toBe(0);
  });
});

// SO-KURANG-TANPA-HPP (Mba Anisa 5 Des 2026): barang kurang tanpa harga modal LOLOS posting (nilai Rp 0) dan diberitahukan, bukan ditolak.
describe("SO-KURANG-TANPA-HPP: pemberitahuan tak-memblokir", () => {
  const kosong = (kode: string, o: Record<string, unknown> = {}) => baris({ kode, flag_hpp_kosong: true, nilai_hpp_estimasi: 0, hpp_satuan_estimasi: 0, ...o });
  it("peringatan_posting dibaca; server lama tanpa kunci ini = daftar kosong; bentuk salah = jawaban tidak sah", async () => {
    const msg = "2 barang kurang tanpa harga modal: lolos dengan nilai Rp 0, isi HPP nanti";
    expect(bacaSelisihLangsung({ ...lengkap(), ringkasan: ring({ peringatan_posting: [msg] }) })!.ringkasan.peringatan_posting).toEqual([msg]);
    expect(bacaSelisihLangsung(lengkap())!.ringkasan.peringatan_posting).toEqual([]);
    expect(bacaSelisihLangsung({ ...lengkap(), ringkasan: ring({ peringatan_posting: [1] }) })).toBeNull();
    expect(bacaSelisihLangsung({ ...lengkap(), ringkasan: ring({ peringatan_posting: "teks" }) })).toBeNull();
  });
  it("barisKurangTanpaHarga: hanya baris DIHITUNG, arah kurang, bendera HPP kosong (lebih tanpa harga, sama, belum dihitung, kurang berharga tidak ikut)", async () => {
    const { barisKurangTanpaHarga } = await import("./opname-selisih-langsung");
    const h = bacaSelisihLangsung({ ...lengkap(), baris: [kosong("K1"), kosong("K2", { arah: "lebih", selisih_qty: 3, qty_hitung: 13 }), baris({ kode: "K3" }), kosong("K4", { belum_dihitung: true, arah: null, qty_sistem_saat_kunci: null, qty_hitung: null, selisih_qty: null, nilai_hpp_estimasi: null, nilai_jual: null }), kosong("K5", { arah: "sama", selisih_qty: 0, qty_hitung: 10 })] })!;
    expect(barisKurangTanpaHarga(h.baris).map((b) => b.kode)).toEqual(["K1"]);
  });
  it("alasan bendera untuk kurang tanpa harga: lolos dengan nilai Rp 0 (bukan 'posting akan ditolak'); saldo tak konsisten tetap 'posting akan ditolak'", async () => {
    const { alasanBendera } = await import("./opname-selisih-langsung");
    const h = bacaSelisihLangsung({ ...lengkap(), baris: [kosong("K1"), baris({ kode: "S1", flag_saldo_tak_konsisten: true })] })!;
    const a = alasanBendera(h.baris[0]).join(" ");
    expect(a).toContain("lolos dengan nilai Rp 0"); expect(a).not.toContain("ditolak");
    expect(alasanBendera(h.baris[1]).join(" ")).toContain("posting akan ditolak");
  });
  it("baris Excel memuat teks baru untuk kurang tanpa harga di kolom Peringatan", () => {
    const h = bacaSelisihLangsung({ ...lengkap(), baris: [kosong("K1")] })!;
    expect(barisExcel(h.baris[0]).join("|")).toContain("lolos dengan nilai Rp 0 (isi HPP nanti)");
  });
});
