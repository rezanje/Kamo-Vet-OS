import { describe, expect, it } from "vitest";
import { batasiVoucherLoyalti, chipLoyalti, parseKodeLoyalti, type StatusKartu, sisaBarisLoyalti, PESAN_LYL_TANPA_BARIS, PESAN_LYL_DISKON_LAIN } from "./grooming-loyalti";

const kartu = (over: Partial<StatusKartu> = {}): StatusKartu => ({ aktif: true, ambang: 6, stempel: 2, bebas: 2, menujuVoucher: 3, berhak: false, kartuBerakhir: "2027-04-30", voucher: [], ...over });

describe("parseKodeLoyalti (gagal aman: bukan kode loyalti = tidak membatasi)", () => {
  it.each([null, undefined, 5, "x", [], {}, { loyalti: false }, { loyalti: "true" }, { loyalti: true }, { loyalti: true, kode: "" }, { loyalti: false, kode: "LYL-AAAA-BBBB", potongan: 5 }, { loyalti: "true", kode: "LYL-AAAA-BBBB", potongan: 5 }, { loyalti: 1, kode: "LYL-AAAA-BBBB", potongan: 5 }])("jawaban %j = null", (raw) => {
    expect(parseKodeLoyalti(raw)).toBeNull();
  });
  it("membaca jawaban sah dan membulatkan potongan 2 desimal; potongan negatif / NaN menjadi 0", () => {
    expect(parseKodeLoyalti({ loyalti: true, kode: "LYL-AAAA-BBBB", customer_id: "c1", potongan: 40000.555, baris: 2 })).toEqual({ kode: "LYL-AAAA-BBBB", customerId: "c1", potongan: 40000.56, baris: 2 });
    expect(parseKodeLoyalti({ loyalti: true, kode: "LYL-AAAA-BBBB", potongan: -5 })?.potongan).toBe(0);
    expect(parseKodeLoyalti({ loyalti: true, kode: "LYL-AAAA-BBBB", potongan: "abc" })?.potongan).toBe(0);
    expect(parseKodeLoyalti({ loyalti: true, kode: "LYL-AAAA-BBBB", potongan: 10 })?.baris).toBeNull();
  });
});

describe("batasiVoucherLoyalti", () => {
  const kl = { kode: "LYL-AAAA-BBBB", customerId: "c1", potongan: 40000, baris: 1 };
  it("bukan kode loyalti: potongan lama tidak berubah", () => { expect(batasiVoucherLoyalti(160000, null)).toBe(160000); });
  it("kode loyalti: tidak pernah melebihi nilai wajib database, tidak pernah melebihi hitungan lama", () => {
    expect(batasiVoucherLoyalti(160000, kl)).toBe(40000);
    expect(batasiVoucherLoyalti(25000, kl)).toBe(25000);
  });
  it("database menjawab 0 (tidak ada baris layak) = 0, bukan nilai penuh", () => {
    expect(batasiVoucherLoyalti(160000, { ...kl, potongan: 0, baris: null })).toBe(0);
  });
  it("potongan negatif / NaN diperlakukan 0", () => { expect(batasiVoucherLoyalti(-10, kl)).toBe(0); });
});

describe("chipLoyalti", () => {
  it("program mati atau ambang < 2: tidak tampil", () => {
    expect(chipLoyalti(kartu({ aktif: false })).tampil).toBe(false);
    expect(chipLoyalti(kartu({ ambang: 1 })).tampil).toBe(false);
  });
  it("tanpa kode: hitung mundur menuju voucher", () => {
    const c = chipLoyalti(kartu());
    expect(c.tampil).toBe(true); expect(c.gratis).toBe(false); expect(c.judul).toBe("Grooming ke-3 dari 6"); expect(c.rincian).toContain("3 grooming lagi");
  });
  it("ada kode aktif: kodenya DITAMPILKAN agar kasir dapat mengetiknya", () => {
    const c = chipLoyalti(kartu({ berhak: true, voucher: [{ kode: "LYL-AAAA-BBBB", berlakuSampai: "2027-04-30" }] }));
    expect(c.gratis).toBe(true); expect(c.rincian).toContain("LYL-AAAA-BBBB"); expect(c.rincian).toContain("kolom kode voucher");
  });
});

describe("voucher berdiri sendiri: sisa baris yang tidak boleh disentuh potongan lain", () => {
  it("sisa = harga kotor baris - potongan voucher (tidak pernah negatif, bulat)", () => {
    expect(sisaBarisLoyalti(1, 60000, 60000)).toBe(0);
    expect(sisaBarisLoyalti(1, 60000, 40000)).toBe(20000);
    expect(sisaBarisLoyalti(2, 60000, 60000)).toBe(60000);
    expect(sisaBarisLoyalti(1, 60000, 90000)).toBe(0);
    expect(sisaBarisLoyalti(1, 60000, -5)).toBe(60000);
  });
  it("masukan tidak valid = 0 (tidak pernah melonggarkan lantai karena NaN)", () => {
    expect(sisaBarisLoyalti(Number.NaN, 60000, 0)).toBe(0);
    expect(sisaBarisLoyalti(1, 0, 0)).toBe(0);
  });
  it("pesan untuk kasir tersedia dan menyebut voucher berdiri sendiri", () => {
    expect(PESAN_LYL_TANPA_BARIS).toContain("berdiri sendiri");
    expect(PESAN_LYL_DISKON_LAIN).toContain("berdiri sendiri");
  });
});

