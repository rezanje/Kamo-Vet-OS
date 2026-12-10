import { describe, expect, it } from "vitest";
import {
  DEFINISI_KERANJANG, DEFINISI_TOTAL, SARINGAN_KOSONG, bacaSaringanOnline, batasWaktuSaringan, kueriSaringan, labelSaringan, qtyTampil, ringkasJual, ringkasKeranjang, type PesananJual,
} from "../online-ringkasan";

const baris = (o: Partial<PesananJual["lines"][number]> = {}) => ({ itemId: "i1", kode: "SKU1", nama: "Whiskas 1kg", satuan: "pcs", qty: 1, harga: 10000, ...o });
const pesanan = (id: string, lines: PesananJual["lines"], total?: number): PesananJual => ({
  id, lines, total: total ?? lines.reduce((a, l) => a + l.qty * l.harga, 0),
});

describe("ringkasJual: jumlah pesanan, produk berbeda, total qty, total harga", () => {
  it("kosong = semua nol", () => {
    expect(ringkasJual([])).toMatchObject({ pesanan: 0, produk: 0, qty: 0, total: 0, selisihBaris: 0, produkRinci: [] });
  });
  it("menghitung per pesanan: produk = item_id berbeda, qty = jumlah qty baris, total = total order (sama dengan kolom Total di daftar)", () => {
    const r = ringkasJual([
      pesanan("a", [baris({ qty: 2, harga: 10000 }), baris({ itemId: "i2", kode: "SKU2", nama: "Royal Canin", qty: 1, harga: 50000 })]),
      pesanan("b", [baris({ qty: 3, harga: 9000 })]),
    ]);
    expect(r.pesanan).toBe(2);
    expect(r.produk).toBe(2);
    expect(r.qty).toBe(6);
    expect(r.total).toBe(20000 + 50000 + 27000);
    expect(r.selisihBaris).toBe(0);
  });
  it("rincian per produk: qty dan total dijumlah lintas pesanan, urut kode lalu nama, hitung jumlah pesanan", () => {
    const r = ringkasJual([
      pesanan("a", [baris({ itemId: "i2", kode: "B-2", nama: "Bravo", qty: 1, harga: 5000 }), baris({ qty: 2, harga: 10000 })]),
      pesanan("b", [baris({ qty: 3, harga: 9000 })]),
    ]);
    expect(r.produkRinci.map((p) => [p.kode, p.nama, p.pesanan, p.qty, p.total])).toEqual([
      ["B-2", "Bravo", 1, 1, 5000],
      ["SKU1", "Whiskas 1kg", 2, 5, 47000],
    ]);
  });
  it("jumlah rincian per produk selalu sama dengan total harga (invarian rekonsiliasi)", () => {
    const r = ringkasJual([pesanan("a", [baris({ qty: 2, harga: 12345.5 }), baris({ itemId: "i3", kode: null, nama: "X", qty: 4, harga: 777 })]), pesanan("b", [baris({ qty: 1, harga: 1 })])]);
    expect(Math.round(r.produkRinci.reduce((a, p) => a + p.total, 0) * 100) / 100).toBe(r.total);
    expect(r.produkRinci.reduce((a, p) => a + p.qty, 0)).toBe(r.qty);
  });
  it("satu produk dua satuan: satuan digabung, qty tetap dijumlah apa adanya (satuan jual, bukan satuan dasar)", () => {
    const r = ringkasJual([pesanan("a", [baris({ satuan: "pcs", qty: 2 }), baris({ satuan: "box", qty: 1 })])]);
    expect(r.produk).toBe(1);
    expect(r.produkRinci[0].satuan).toBe("box, pcs");
    expect(r.produkRinci[0].qty).toBe(3);
  });
  it("produk tanpa item_id (barang sudah dihapus) dikelompokkan per nama, tidak dilebur ke satu 'kosong'", () => {
    const r = ringkasJual([pesanan("a", [baris({ itemId: null, kode: null, nama: "Pasir A", qty: 1 }), baris({ itemId: null, kode: null, nama: "pasir a ", qty: 2 }), baris({ itemId: null, kode: null, nama: "Pasir B" })])]);
    expect(r.produk).toBe(2);
    expect(r.produkRinci.find((p) => p.nama.startsWith("Pasir A"))?.qty).toBe(3);
  });
  it("total order yang beda dari jumlah barisnya dilaporkan di selisihBaris (tidak disembunyikan)", () => {
    const r = ringkasJual([pesanan("a", [baris({ qty: 1, harga: 10000 })], 9500)]);
    expect(r.total).toBe(9500);
    expect(r.selisihBaris).toBe(-500);
  });
  it("angka NaN/negatif/teks dari database tidak merusak total", () => {
    const r = ringkasJual([pesanan("a", [baris({ qty: Number("x"), harga: 10 })], 100), { id: "b", total: Number("y"), lines: [baris({ qty: 2, harga: Number("z") })] }]);
    expect(r.pesanan).toBe(2);
    expect(Number.isFinite(r.total) && Number.isFinite(r.qty)).toBe(true);
    expect(r.total).toBe(100);
  });
  it("qty pecahan dijumlah tanpa selisih floating-point", () => {
    expect(ringkasJual([pesanan("a", [baris({ qty: 0.1 }), baris({ qty: 0.2 })])]).qty).toBe(0.3);
    expect(qtyTampil(0.3)).toBe("0,3");
    expect(qtyTampil(1234)).toBe("1.234");
  });
  it("definisi yang ditampilkan menyebut sumber yang sama dengan kolom Total dan satuan qty", () => {
    const t = DEFINISI_TOTAL.join(" ");
    expect(t).toMatch(/kolom Total/i);
    expect(t).toMatch(/setelah diskon/i);
    expect(t).toMatch(/satuan/i);
    expect(t).toMatch(/dibatalkan|void/i);
  });
});

describe("saringan daftar: dibaca dari alamat, nilai asing jatuh ke bawaan", () => {
  it("kosong → tanpa saringan", () => {
    expect(bacaSaringanOnline({})).toEqual(SARINGAN_KOSONG);
  });
  it("tanggal sah, channel dari daftar, status dari daftar; sisanya dibuang", () => {
    expect(bacaSaringanOnline({ dari: "2026-12-01", sampai: "2026-12-09", channel: "Shopee", status: "piutang" })).toEqual({ dari: "2026-12-01", sampai: "2026-12-09", channel: "Shopee", status: "piutang" });
    expect(bacaSaringanOnline({ dari: "2026-13-40", sampai: "besok", channel: "Lazada", status: "x" })).toEqual(SARINGAN_KOSONG);
    expect(bacaSaringanOnline({ dari: ["2026-12-01", "2026-12-02"], channel: ["Shopee"] })).toEqual(SARINGAN_KOSONG);
    expect(bacaSaringanOnline({ dari: "2026-02-30" })).toEqual(SARINGAN_KOSONG);
  });
  it("rentang terbalik ditukar agar tidak kosong diam-diam", () => {
    expect(bacaSaringanOnline({ dari: "2026-12-09", sampai: "2026-12-01" })).toMatchObject({ dari: "2026-12-01", sampai: "2026-12-09" });
  });
  it("batas waktu memakai hari WIB: sampai tanggal itu penuh (eksklusif hari berikutnya)", () => {
    expect(batasWaktuSaringan({ ...SARINGAN_KOSONG, dari: "2026-12-01", sampai: "2026-12-31" })).toEqual({ gte: "2026-12-01T00:00:00+07:00", lt: "2027-01-01T00:00:00+07:00" });
    expect(batasWaktuSaringan(SARINGAN_KOSONG)).toEqual({ gte: null, lt: null });
  });
  it("label saringan aktif terbaca manusia", () => {
    expect(labelSaringan(SARINGAN_KOSONG)).toBe("Semua tanggal · Semua channel · Semua status");
    expect(labelSaringan({ dari: "2026-12-01", sampai: "2026-12-09", channel: "Shopee", status: "lunas" })).toBe("1 Des 2026 – 9 Des 2026 · Shopee · Lunas");
    expect(labelSaringan({ dari: "2026-12-01", sampai: null, channel: null, status: "piutang" })).toBe("Mulai 1 Des 2026 · Semua channel · Belum cair");
  });
  it("kueriSaringan hanya memuat saringan yang aktif (dipakai tautan unduh)", () => {
    expect(kueriSaringan(SARINGAN_KOSONG)).toBe("");
    expect(kueriSaringan({ dari: "2026-12-01", sampai: null, channel: "TikTok Shop", status: null })).toBe("dari=2026-12-01&channel=TikTok+Shop");
  });
});

describe("ringkasKeranjang (form order manual): sama dengan yang akan tersimpan", () => {
  const r = (o: Partial<{ item_id: string; qty: number; harga: number; satuan: string }> = {}) => ({ item_id: "i1", qty: 1, harga: 10000, satuan: "pcs", ...o });
  it("produk = item_id berbeda, qty = jumlah qty, total = Σ qty × harga", () => {
    expect(ringkasKeranjang([r({ qty: 2 }), r({ item_id: "i2", qty: 3, harga: 5000 }), r({ qty: 1 })])).toMatchObject({ produk: 2, qty: 6, total: 2 * 10000 + 3 * 5000 + 10000, barisDiabaikan: 0 });
  });
  it("baris tanpa barang master tidak dihitung (server juga membuangnya) tapi dilaporkan jumlahnya", () => {
    expect(ringkasKeranjang([r(), r({ item_id: "", qty: 9, harga: 1000 })])).toMatchObject({ produk: 1, qty: 1, total: 10000, barisDiabaikan: 1 });
  });
  it("isian kosong/NaN dihitung 0, tidak merusak total", () => {
    expect(ringkasKeranjang([r({ qty: Number.NaN }), r({ harga: Number.NaN })])).toMatchObject({ produk: 1, qty: 1, total: 0 });
    expect(ringkasKeranjang([])).toMatchObject({ produk: 0, qty: 0, total: 0 });
  });
  it("total sama dengan totalOnline() yang dipakai kartu Total Order", async () => {
    const { totalOnline } = await import("../online");
    const rows = [r({ qty: 2.5, harga: 1234 }), r({ item_id: "i9", qty: 3, harga: 99 })];
    expect(ringkasKeranjang(rows).total).toBe(Math.round(totalOnline(rows) * 100) / 100);
  });
  it("definisi keranjang menyebut harga yang diisi dan satuan", () => {
    expect(DEFINISI_KERANJANG.join(" ")).toMatch(/harga yang diisi/i);
    expect(DEFINISI_KERANJANG.join(" ")).toMatch(/satuan/i);
  });
});
