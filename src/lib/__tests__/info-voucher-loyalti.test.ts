import { describe, expect, it } from "vitest";
import { CATATAN_LYL_BELUM_DIHITUNG, CATATAN_LYL_SATU_GROOMING, CATATAN_LYL_TANPA_BARIS, infoVoucherLoyalti } from "../info-voucher-loyalti";

describe("infoVoucherLoyalti", () => {
  it("memotong: nama baris yang disebut database dan angka apa adanya", () => {
    expect(infoVoucherLoyalti({ pra: { potongan: 60000, baris: 1, terjawab: true }, potongan: 60000, namaLayanan: " Grooming Basic " }))
      .toEqual({ status: "memotong", judul: "Voucher grooming gratis \u00b7 Grooming Basic", potongan: 60000, catatan: CATATAN_LYL_SATU_GROOMING });
  });
  it.each([null, undefined, "", "  "])("baris tidak disebut (%j): tanpa nama, tidak ditebak", (namaLayanan) => {
    expect(infoVoucherLoyalti({ pra: { potongan: 60000, baris: null, terjawab: true }, potongan: 60000, namaLayanan })).toMatchObject({ judul: "Voucher grooming gratis", potongan: 60000 });
  });
  it("database menjawab tidak ada baris layak: alasan jelas", () => {
    expect(infoVoucherLoyalti({ pra: { potongan: 0, baris: null, terjawab: true }, potongan: 0, namaLayanan: null })).toEqual({ status: "tanpa_baris", catatan: CATATAN_LYL_TANPA_BARIS });
  });
  it("menunggu / gagal / tidak dapat ditanyakan: bukan penolakan", () => {
    for (const pra of [null, { potongan: 0, baris: null, terjawab: false }])
      expect(infoVoucherLoyalti({ pra, potongan: 0, namaLayanan: null })).toEqual({ status: "belum_dihitung", catatan: CATATAN_LYL_BELUM_DIHITUNG });
  });
});
