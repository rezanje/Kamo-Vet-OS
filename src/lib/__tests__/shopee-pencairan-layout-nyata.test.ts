// Tata letak berkas Income Shopee NYATA (diverifikasi 15 Des 2026, akun bogorpetonline) — tapi isinya SINTETIS/palsu (fixtures/shopee-penghasilan-sintetis.ts).
// Belum terverifikasi: akun lain, berkas berbahasa Inggris (hanya alias, diuji di sini dengan berkas buatan sendiri).
import { describe, expect, it } from "vitest";
import { periksaIsiZip } from "../shopee-import";
import { bacaPencairanShopeeXlsx } from "../shopee-pencairan";
import { cocokkanPencairan, type SaleRef } from "../shopee-pencairan-cocok";
import { bangunBerkasPenghasilan, type OrderSintetis } from "./fixtures/shopee-penghasilan-sintetis";

const ORDERS: OrderSintetis[] = [
  { no: "SYN0001", dana: 82486, harga: 115500, admin: 10973, proses: 1250, xtra: 15015, promoXtra: 5198, pph: 578, pembeli: "pembeli_a", skuRows: 2 },
  { no: "SYN0002", dana: 8500, harga: 10000, admin: 1000, proses: 500, tanggalDana: "2026-12-11", pembeli: "pembeli_b" },
  { no: "SYN0003", dana: 0, harga: 9000, pembeli: "pembeli_c" }, // retur: dana nol
];

describe("berkas tata letak nyata (SINTETIS)", () => {
  it("membaca sheet Penghasilan: 3 baris header, hanya baris Order, jumlah & total benar", async () => {
    const r = await bacaPencairanShopeeXlsx(await bangunBerkasPenghasilan({ orders: ORDERS }));
    expect(r.error).toBeNull();
    expect(r.sheet).toBe("Penghasilan");
    expect(r.baris.map(b => b.orderNo)).toEqual(["SYN0001", "SYN0002", "SYN0003"]);
    expect(r.baris.map(b => b.baris)).toEqual([4, 7, 9]); // baris 4: order+2 sku (5,6); 7: order+sku (8); 9: order
    expect(r.barisSkuDiabaikan).toBe(4);
    expect(r.ganda).toEqual([]);
    expect(r.baris.reduce((a, b) => a + b.dana, 0)).toBe(90986);
    expect(r.baris.reduce((a, b) => a + (b.totalOrderFile ?? 0), 0)).toBe(134500);
    expect(r.baris.map(b => b.tanggalDana)).toEqual(["2026-12-10", "2026-12-11", "2026-12-10"]);
    expect(r.baris.map(b => b.pembeli)).toEqual(["pembeli_a", "pembeli_b", "pembeli_c"]);
    expect(r.kolomDitemukan).toContain("Lihat berdasarkan");
  });
  it("potongan menurut berkas = jumlah semua kolom biaya (Administrasi, Proses, XTRA per ukuran, Layanan Promo XTRA, PPh 22)", async () => {
    const r = await bacaPencairanShopeeXlsx(await bangunBerkasPenghasilan({ orders: ORDERS }));
    expect(r.baris.map(b => b.potonganFile)).toEqual([33014, 1500, 0]);
    expect(115500 - 82486).toBe(33014);
  });
  it("baris retur dana 0 tetap terbaca (bukan galat) dan masuk daftar", async () => {
    const r = await bacaPencairanShopeeXlsx(await bangunBerkasPenghasilan({ orders: ORDERS }));
    expect(r.baris[2]).toMatchObject({ orderNo: "SYN0003", dana: 0, galat: null });
  });
  it("angka berupa teks numerik dibaca sama", async () => {
    const r = await bacaPencairanShopeeXlsx(await bangunBerkasPenghasilan({ orders: ORDERS, angkaSebagaiTeks: true }));
    expect(r.error).toBeNull();
    expect(r.baris.map(b => [b.dana, b.totalOrderFile, b.potonganFile])).toEqual([[82486, 115500, 33014], [8500, 10000, 1500], [0, 9000, 0]]);
  });
  it("Sku tanpa baris Order untuk satu order tidak membuat order baru; sheet pengecoh (Seller Fee/Summary) tidak dipilih", async () => {
    const r = await bacaPencairanShopeeXlsx(await bangunBerkasPenghasilan({ orders: ORDERS, namaSheet: "Sheet9" }));
    expect(r.error).toBeNull();
    expect(r.sheet).toBe("Sheet9"); // tetap ketemu lewat kolom wajib, bukan Seller Fee
    expect(r.baris).toHaveLength(3);
  });
  it("nomor pesanan ganda di baris Order terdeteksi; baris Sku berulang TIDAK dianggap ganda", async () => {
    const r = await bacaPencairanShopeeXlsx(await bangunBerkasPenghasilan({ orders: [ORDERS[0], ORDERS[1], ORDERS[1]] }));
    expect(r.ganda).toEqual(["SYN0002"]);
    const tanpaGanda = await bacaPencairanShopeeXlsx(await bangunBerkasPenghasilan({ orders: [{ ...ORDERS[0], skuRows: 5 }] }));
    expect(tanpaGanda.ganda).toEqual([]);
    expect(tanpaGanda.baris).toHaveLength(1);
  });
  it("berkas hanya berisi baris Sku -> galat jelas, tidak ada baris", async () => {
    const r = await bacaPencairanShopeeXlsx(await bangunBerkasPenghasilan({ orders: ORDERS, hanyaSku: true }));
    expect(r.baris).toEqual([]);
    expect(r.error).toMatch(/per-SKU/);
    expect(r.error).toMatch(/Lihat berdasarkan/);
    expect(r.barisSkuDiabaikan).toBe(4);
  });
  it("berkas Inggris buatan sendiri ('View by' / 'Order') memakai penyaringan yang sama (alias, belum diverifikasi berkas asli)", async () => {
    const r = await bacaPencairanShopeeXlsx(await bangunBerkasPenghasilan({ orders: ORDERS, kolomLihat: "View by" }));
    expect(r.error).toBeNull();
    expect(r.baris).toHaveLength(3);
    expect(r.barisSkuDiabaikan).toBe(4);
  });
  it("tanpa kolom 'Lihat berdasarkan' semua baris dibaca apa adanya (kompatibel dengan format lama)", async () => {
    const r = await bacaPencairanShopeeXlsx(await bangunBerkasPenghasilan({ orders: ORDERS, kolomLihat: null, hanyaSku: true }));
    expect(r.error).toBeNull();
    expect(r.baris.map(b => b.orderNo)).toEqual(["SYN0001", "SYN0001", "SYN0002", "SYN0003"]);
    expect(r.ganda).toEqual(["SYN0001"]);
  });
  it("tanggal dilepas kosong -> galat baris (tidak ditebak)", async () => {
    const r = await bacaPencairanShopeeXlsx(await bangunBerkasPenghasilan({ orders: [{ ...ORDERS[1], tanggalDana: null }] }));
    expect(r.baris[0].galat).toMatch(/tanggal dana kosong/);
  });
});

describe("batas isi zip", () => {
  it("batas per-bagian bisa dilonggarkan (sheet Penghasilan nyata 15,8 MB terbuka) dan pesan memuat batas yang dipakai", async () => {
    const f = await bangunBerkasPenghasilan({ orders: ORDERS });
    expect(periksaIsiZip(f)).toBeNull();
    expect(periksaIsiZip(f, { entri: 1000, total: 1e9 })).toMatch(/lebih dari 0 MB/);
    expect(periksaIsiZip(f, { entri: 1e9, total: 1000 })).toMatch(/lebih dari 0 MB/);
  });
});

describe("pencocokan memakai Harga Produk berkas sebagai pembanding", () => {
  const sale = (ref: string, total: number): SaleRef => ({ id: `id-${ref}`, external_ref: ref, no_struk: null, total, branch_id: "b1", branch_name: "Toko A",
    marketplace_status: "piutang", voided_at: null, disbursed_at: null, created_at: "2026-12-01T00:00:00Z" });
  it("Harga Produk berkas ≠ total sistem -> anomali 'nilai beda', baris dikirim dengan potongan dari berkas sehingga database menolaknya", async () => {
    const baca = await bacaPencairanShopeeXlsx(await bangunBerkasPenghasilan({ orders: ORDERS }));
    const sales = [sale("SYN0001", 115500), sale("SYN0002", 12000), sale("SYN0003", 9000)];
    const p = cocokkanPencairan({ baris: baca.baris, sales, belumCair: sales, hariIni: "2026-12-15" });
    expect(p.kelompok.cocok.map(x => x.orderNo)).toEqual(["SYN0001"]);
    expect(p.kelompok.anomali.map(x => [x.orderNo, x.alasan])).toEqual([
      ["SYN0002", expect.stringMatching(/^Nilai beda: Harga Produk di berkas Rp 10\.000 ≠ total order di sistem Rp 12\.000/)],
      ["SYN0003", "Dana nol."],
    ]);
    const b10 = p.batch.find(b => b.tanggal === "2026-12-10")!;
    expect(b10.lines).toEqual([{ order_ref: "SYN0001", dana: 82486, potongan: 33014 }, { order_ref: "SYN0003", dana: 0, potongan: 9000 }]);
    const b11 = p.batch.find(b => b.tanggal === "2026-12-11")!;
    // dana 8500 + potongan 1500 = 10000 (total berkas) ≠ 12000 (total sistem) -> DB: total_tidak_cocok. bolehKonfirmasi false (tidak ada yang cocok).
    expect(b11.lines).toEqual([{ order_ref: "SYN0002", dana: 8500, potongan: 1500 }]);
    expect(b11.bolehKonfirmasi).toBe(false);
  });
  it("Harga Produk sama dengan total sistem -> tidak ada anomali; order yang sudah cair tidak diperiksa", async () => {
    const baca = await bacaPencairanShopeeXlsx(await bangunBerkasPenghasilan({ orders: ORDERS.slice(0, 2) }));
    const sales = [sale("SYN0001", 115500), { ...sale("SYN0002", 99999), marketplace_status: "cair" }];
    const p = cocokkanPencairan({ baris: baca.baris, sales, belumCair: [], hariIni: "2026-12-15" });
    expect(p.kelompok.cocok.map(x => x.orderNo)).toEqual(["SYN0001"]);
    expect(p.kelompok.sudahCair.map(x => x.orderNo)).toEqual(["SYN0002"]);
    expect(p.kelompok.anomali).toEqual([]);
  });
});
