import { describe, expect, it } from "vitest";
import { batasiVoucherLoyalti, chipLoyalti, parseKodeLoyalti, tanggalPendek, type StatusKartu } from "./grooming-loyalti";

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

describe("chipLoyalti (pendek & tegas, Andri 7 Des 2026)", () => {
  it("program mati atau ambang < 2: tidak tampil", () => {
    expect(chipLoyalti(kartu({ aktif: false })).tampil).toBe(false);
    expect(chipLoyalti(kartu({ ambang: 1 })).tampil).toBe(false);
  });
  it("MAU DAPAT: satu baris pendek 'Grooming ke-4 • 2 lagi GRATIS' + data titik stempel; tanpa kalimat penjelasan", () => {
    const c = chipLoyalti(kartu({ stempel: 3, menujuVoucher: 2 }));
    expect(c.tampil).toBe(true); expect(c.gratis).toBe(false);
    expect(c.judul).toBe("Grooming ke-4 \u2022 2 lagi GRATIS");
    expect(c).toMatchObject({ ke: 4, ambang: 6, stempel: 3, lagi: 2, kode: [] });
    expect(c.rincian).toBe("Kartu s/d 30 Apr 2027");
    expect(c.rincian.length).toBeLessThan(30);
  });
  it("MAU DAPAT tanpa masa berlaku kartu: rincian kosong", () => {
    expect(chipLoyalti(kartu({ kartuBerakhir: null })).rincian).toBe("");
  });
  it("MAU DAPAT, kode sudah habis dipakai (lagi 0): tetap satu baris pendek, tidak 'ke-7'", () => {
    const c = chipLoyalti(kartu({ stempel: 6, menujuVoucher: 0 }));
    expect(c.ke).toBe(6); expect(c.lagi).toBe(0); expect(c.judul).toBe("Grooming ke-6 \u2022 GRATIS segera terbit");
  });
  it("DAPAT GRATIS: judul 'GRATIS GROOMING', kode + tanggal pendek di data; aturan satu-pakai hanya di rincian kecil", () => {
    const c = chipLoyalti(kartu({ berhak: true, voucher: [{ kode: "LYL-AB12-CD34", berlakuSampai: "2027-03-07" }] }));
    expect(c.gratis).toBe(true); expect(c.judul).toBe("GRATIS GROOMING");
    expect(c.kode).toEqual([{ kode: "LYL-AB12-CD34", sampai: "7 Mar 2027" }]);
    expect(c.rincian).toBe("Satu kali pakai, hanya untuk pemilik ini.");
    expect(c.judul + c.rincian).not.toContain("kolom");
  });
  it("beberapa kode aktif: semuanya ada di data (kasir dapat memilih)", () => {
    const c = chipLoyalti(kartu({ berhak: true, voucher: [{ kode: "LYL-AAAA-BBBB", berlakuSampai: "2027-04-30" }, { kode: "LYL-CCCC-DDDD", berlakuSampai: "2027-05-01" }] }));
    expect(c.kode.map((k) => k.kode)).toEqual(["LYL-AAAA-BBBB", "LYL-CCCC-DDDD"]);
  });
});

describe("tanggalPendek", () => {
  it.each([["2027-03-07", "7 Mar 2027"], ["2026-12-31", "31 Des 2026"], ["2027-05-01T00:00:00Z", "1 Mei 2027"], ["2027-08-17", "17 Agu 2027"]])("%s -> %s", (iso, hasil) => { expect(tanggalPendek(iso)).toBe(hasil); });
  it("bentuk asing dikembalikan apa adanya (tidak melempar)", () => { expect(tanggalPendek("besok")).toBe("besok"); expect(tanggalPendek("2027-13-40")).toBe("2027-13-40"); });
});
