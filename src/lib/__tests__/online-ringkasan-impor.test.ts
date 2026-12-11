import { describe, expect, it } from "vitest";
import type { ShopeeLine, ShopeeOrder } from "../shopee-import";
import { analisisImpor, type CatalogItem } from "../shopee-import-match";
import { DEFINISI_IMPOR, ringkasImpor } from "../online-ringkasan-impor";

const item = (id: string, code: string, name: string, sell_price: number, stock = 100): CatalogItem => ({ id, code, name, sell_price, stock });
const CATALOG: CatalogItem[] = [item("i-bolt", "BOLT-800", "Bolt Ikan 800gr", 21000), item("i-jio", "JIO-500", "Jio Dryfood 500gr", 16500)];
const line = (o: Partial<ShopeeLine> = {}): ShopeeLine => ({ baris: 2, skuInduk: "", skuRef: "BOLT-800", namaProduk: "Bolt", variasi: "", qty: 1, hargaAwal: 21000, harga: 21000, subtotal: 21000, ...o });
const sum = (ls: ShopeeLine[]) => ls.reduce((a, l) => a + l.qty * l.harga, 0);
const order = (no: string, lines: ShopeeLine[], o: Partial<ShopeeOrder> = {}): ShopeeOrder => ({
  orderNo: no, status: "Perlu Dikirim", statusPembatalan: "", importable: true, dataValid: true, skipReason: null, tanggal: "2026-11-05", buyer: "b",
  metodeBayar: "ShopeePay", lines, subtotalBarang: sum(lines), totalPembayaran: sum(lines) + 5000,
  rincian: { voucherPenjual: 0, voucherShopee: 0, koin: 0, kartuKredit: 0, ongkirPembeli: 5000, potonganOngkir: 0, perkiraanOngkir: 0 }, selisih: 0, ...o,
});
const opts = (o = {}) => ({ existing: {}, overrides: {}, konfirmasi: new Set<string>(), sertakan: new Set<string>(), ...o });

// 5 pesanan: A,B siap; C belum cocok (perlu periksa); D dibatalkan (dilewati); E sudah diimpor (duplikat).
const ORDERS = [
  order("A-001", [line({ qty: 2, harga: 21000 }), line({ skuRef: "JIO-500", namaProduk: "Jio", qty: 1, harga: 16000 })]),
  order("B-002", [line({ qty: 3, harga: 20000 })]),
  order("C-003", [line({ skuRef: "TAK-ADA", namaProduk: "Barang misterius", qty: 4, harga: 5000 })]),
  order("D-004", [line({ qty: 1, harga: 21000 })], { status: "Dibatalkan", importable: false, skipReason: "Dibatalkan — dilewati, tidak diimpor" }),
  order("E-005", [line({ skuRef: "JIO-500", namaProduk: "Jio", qty: 5, harga: 16500 })]),
];
const analisis = () => analisisImpor(ORDERS, CATALOG, opts({ existing: { "E-005": { noStruk: "ONL-1", voided: false } } }));

describe("ringkasImpor — pratinjau", () => {
  const r = ringkasImpor(analisis(), {});
  it("tahap pratinjau; isi file = semua pesanan di file (apa pun statusnya)", () => {
    expect(r.tahap).toBe("pratinjau");
    expect(r.file.pesanan).toBe(5);
    expect(r.file.qty).toBe(2 + 1 + 3 + 4 + 1 + 5);
    expect(r.file.total).toBe(42000 + 16000 + 60000 + 20000 + 21000 + 82500);
    // SKU Shopee berbeda: BOLT-800, JIO-500, TAK-ADA
    expect(r.file.produk).toBe(3);
  });
  it("akan disimpan = hanya pesanan siap (A,B): barang master berbeda, qty, total yang akan diposting", () => {
    expect(r.disimpan).toMatchObject({ pesanan: 2, produk: 2, qty: 6, total: 42000 + 16000 + 60000 });
  });
  it("sisanya dipilah dengan alasan: perlu diperiksa, sudah diimpor, dilewati; qty dan nilainya lengkap", () => {
    expect(r.kategori.perluPeriksa).toMatchObject({ pesanan: 1, qty: 4, total: 20000 });
    expect(r.kategori.sudahAda).toMatchObject({ pesanan: 1, qty: 5, total: 82500 });
    expect(r.kategori.dilewati).toMatchObject({ pesanan: 1, qty: 1, total: 21000 });
    expect(r.kategori.gagal.pesanan).toBe(0);
  });
  it("INVARIAN: isi file = Σ semua kelompok (qty, total, pesanan) dan selisih = file − disimpan", () => {
    const k = Object.values(r.kategori);
    for (const f of ["pesanan", "qty", "total"] as const) expect(k.reduce((a, x) => a + x[f], 0)).toBe(r.file[f]);
    expect(r.selisih).toEqual({ pesanan: 3, qty: r.file.qty - r.disimpan.qty, total: r.file.total - r.disimpan.total });
    expect(r.cocok).toBe(false);
  });
  it("Total Pembayaran Shopee (termasuk ongkir/voucher) dilaporkan terpisah dari total harga barang", () => {
    expect(r.file.bayarShopee).toBe(ORDERS.reduce((a, o) => a + (o.totalPembayaran ?? 0), 0));
    expect(r.file.total).not.toBe(r.file.bayarShopee);
  });
  it("file yang semuanya siap: selisih nol dan cocok = true", () => {
    const ok = ringkasImpor(analisisImpor(ORDERS.slice(0, 2), CATALOG, opts()), {});
    expect(ok.selisih).toEqual({ pesanan: 0, qty: 0, total: 0 });
    expect(ok.cocok).toBe(true);
  });
  it("overrides memilih barang manual → pesanan C jadi siap dan ikut total posting", () => {
    const a = analisisImpor(ORDERS, CATALOG, opts({ existing: { "E-005": { noStruk: "ONL-1", voided: false } }, overrides: { "C-003|0": "i-jio" }, konfirmasi: new Set(["C-003|0"]) }));
    const x = ringkasImpor(a, {});
    expect(x.disimpan.pesanan).toBe(3);
    expect(x.kategori.perluPeriksa.pesanan).toBe(0);
  });
});

describe("ringkasImpor — setelah simpan", () => {
  // Setelah simpan, aplikasi menandai pesanan yang tersimpan sebagai 'duplikat' di analisis (existing); hasil simpan yang jadi acuan.
  const setelah = (hasil: Record<string, { status: "ok" | "duplikat" | "dilewati" | "error" }>) => {
    const saved = Object.fromEntries(Object.entries(hasil).filter(([, h]) => h.status === "ok" || h.status === "duplikat").map(([k]) => [k, { noStruk: "ONL-X", voided: false }]));
    return ringkasImpor(analisisImpor(ORDERS, CATALOG, opts({ existing: { "E-005": { noStruk: "ONL-1", voided: false }, ...saved } })), hasil);
  };
  it("semua siap tersimpan: disimpan = A+B walau analisis kini menyebutnya 'sudah diimpor'; sudah ada hanya E", () => {
    const r = setelah({ "A-001": { status: "ok" }, "B-002": { status: "ok" } });
    expect(r.tahap).toBe("setelah-simpan");
    expect(r.disimpan).toMatchObject({ pesanan: 2, qty: 6, total: 118000 });
    expect(r.kategori.sudahAda).toMatchObject({ pesanan: 1, total: 82500 });
    expect(r.kategori.perluPeriksa.pesanan).toBe(1);
    expect(r.kategori.dilewati.pesanan).toBe(1);
  });
  it("satu gagal, satu duplikat saat simpan: tercatat terpisah dan selisih menyorot nilai yang belum masuk", () => {
    const r = setelah({ "A-001": { status: "ok" }, "B-002": { status: "error" } });
    expect(r.disimpan).toMatchObject({ pesanan: 1, qty: 3, total: 58000 });
    expect(r.kategori.gagal).toMatchObject({ pesanan: 1, qty: 3, total: 60000 });
    const dup = setelah({ "A-001": { status: "duplikat" }, "B-002": { status: "ok" } });
    expect(dup.kategori.sudahAda.pesanan).toBe(2); // A (duplikat saat simpan) + E (sudah ada sejak pratinjau)
    expect(dup.disimpan.pesanan).toBe(1);
    expect(r.cocok).toBe(false);
  });
  it("pesanan siap yang tidak sempat diproses tetap terhitung (belum tersimpan), tidak hilang dari rekonsiliasi", () => {
    const r = setelah({ "A-001": { status: "ok" } });
    expect(r.kategori.siap).toMatchObject({ pesanan: 1, total: 60000 });
    const k = Object.values(r.kategori);
    expect(k.reduce((a, x) => a + x.total, 0)).toBe(r.file.total);
  });
  it("invarian rekonsiliasi berlaku untuk setiap kombinasi hasil", () => {
    for (const sA of ["ok", "duplikat", "error", "dilewati"] as const) for (const sB of ["ok", "error"] as const) {
      const r = setelah({ "A-001": { status: sA }, "B-002": { status: sB } });
      for (const f of ["pesanan", "qty", "total"] as const) expect(Object.values(r.kategori).reduce((a, x) => a + x[f], 0)).toBe(r.file[f]);
    }
  });
});

describe("ringkasImpor — data tidak sempurna", () => {
  it("baris dengan jumlah/harga rusak (NaN) tidak membuat total NaN dan dihitung sebagai baris tak valid", () => {
    const rusak = order("R-1", [line({ qty: Number("x"), harga: 1000 }), line({ qty: 2, harga: 1000 })], { dataValid: false, importable: false, skipReason: "Data jumlah/harga tidak valid — dilewati" });
    const r = ringkasImpor(analisisImpor([rusak], CATALOG, opts()), {});
    expect(r.file.qty).toBe(2);
    expect(r.file.total).toBe(2000);
    expect(r.file.barisTakValid).toBe(1);
    expect(r.kategori.dilewati.pesanan).toBe(1);
  });
  it("tanpa Total Pembayaran di file: dihitung terpisah, bukan nol yang diam-diam", () => {
    const o = order("T-1", [line()], { totalPembayaran: null });
    const r = ringkasImpor(analisisImpor([o], CATALOG, opts()), {});
    expect(r.file.bayarShopee).toBe(0);
    expect(r.file.tanpaTotalPembayaran).toBe(1);
  });
  it("file kosong = semua nol, cocok", () => {
    const r = ringkasImpor([], {});
    expect(r.file).toMatchObject({ pesanan: 0, produk: 0, qty: 0, total: 0 });
    expect(r.cocok).toBe(true);
  });
  it("definisi memuat arti tiap angka dan menyebut sumbernya", () => {
    const t = DEFINISI_IMPOR.join(" ");
    expect(t).toMatch(/Harga Setelah Diskon/);
    expect(t).toMatch(/Total Pembayaran/);
    expect(t).toMatch(/barang master/);
  });
});
