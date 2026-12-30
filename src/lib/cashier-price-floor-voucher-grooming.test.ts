import { describe, expect, it } from "vitest";
import { cashierPriceFloorIssue, priceFloorFindings } from "./cashier-price-floor";

// Cermin VOUCHER_GROOMING_BARIS di database (assert_invoice_price_floor, cashier_post_stock_atomic).
const jasa = (harga: number, qty = 1) => ({ nama: "Grooming", item_type: "Jasa", qty, harga });
const obat = (nama: string, harga: number, qty = 1, extra = {}) => ({ nama, item_type: "Persediaan", qty, harga, ...extra });
const nyata = [jasa(90000), obat("Coatex", 8000, 7), obat("Anthel", 18000), jasa(70000)];
const hpp = [null, 5348 * 7, 11543, null];
const voucher = { index: 0, potongan: 90000 };

describe("voucher grooming loyalti pada lantai HPP", () => {
  it("kasus nyata: tanpa penanda baris ditolak (rumus porsi), dengan penanda baris lolos", () => {
    expect(priceFloorFindings(nyata, 144000, hpp).map(f => f.nama)).toEqual(["Coatex", "Anthel"]);
    expect(cashierPriceFloorIssue(nyata, 144000, hpp, [], [], voucher)).toBeNull();
  });
  it("di bawah HPP tetap ditolak memakai harga penuh baris; tepat HPP lolos", () => {
    expect(priceFloorFindings(nyata, 144000, [null, 5348 * 7, 18000.01, null], [], voucher)).toMatchObject([{ nama: "Anthel", kind: "below", net: 18000 }]);
    expect(priceFloorFindings(nyata, 144000, [null, 56000, 18000, null], [], voucher)).toEqual([]);
  });
  it("poin/diskon lain tetap dibagi menurut porsi sisa", () => {
    expect(priceFloorFindings(nyata, 144000 - 57600, [null, 0, 11543, null], [], voucher)).toMatchObject([{ nama: "Anthel", net: 10800 }]);
    expect(cashierPriceFloorIssue(nyata, 144000 - 14400, hpp, [], [], voucher)).toBeNull();
  });
  it("grooming 2 unit: sisa barisnya ikut menanggung diskon lain", () => {
    expect(priceFloorFindings([jasa(90000, 2), obat("Anthel", 18000)], 198000 - 90000 - 43200, [null, 11543], [], voucher)).toMatchObject([{ nama: "Anthel", net: 10800 }]);
  });
  it("potongan dibatasi pengurangan struk: tidak pernah menaikkan nilai barang", () => {
    expect(priceFloorFindings([jasa(90000), obat("Anthel", 11000)], 101000 - 50000, [null, 11543], [], voucher)).toMatchObject([{ nama: "Anthel", kind: "below", net: 11000 }]);
    expect(priceFloorFindings([jasa(90000), obat("Anthel", 11000)], 101000, [null, 11543], [], voucher)).toMatchObject([{ net: 11000 }]);
  });
  it("barang Rp0 tetap ditolak; indeks tidak dikenal atau null = rumus lama", () => {
    expect(cashierPriceFloorIssue([jasa(90000), obat("Anthel", 0), jasa(70000)], 70000, [null, 11543, null], [], [], voucher)).toContain("nol");
    for (const v of [null, { index: -1, potongan: 90000 }, { index: 9, potongan: 90000 }, { index: 0, potongan: Number.NaN }]) {
      expect(priceFloorFindings(nyata, 144000, hpp, [], v).map(f => f.nama)).toEqual(["Coatex", "Anthel"]);
    }
  });
});
