// Fungsi murni laporan Grooming Loyalti: rentang lebar, pemilihan voucher (terbit ATAU ditebus di rentang), pembacaan jawaban yang rusak.
import { describe, expect, it } from "vitest";
import { awalRentangLebar, bacaLaporan, geserHari, pilihVoucher, type BarisVoucher } from "@/lib/laporan-grooming-loyalti";

const v = (o: Partial<BarisVoucher>): BarisVoucher => ({ kode: "K", pemilik: null, terbit: "2026-12-01", berlakuSampai: "2027-05-01", cabang: "C", status: "aktif", ditebusTanggal: null, nilai: 300000, nilaiDitebus: 0, anomaliStempelBatal: false, ...o });
const selisih = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86400000;

describe("rentang lebar", () => {
  it("geserHari lintas bulan/tahun/kabisat", () => {
    expect(geserHari("2026-12-10", -365)).toBe("2025-12-10"); expect(geserHari("2026-03-01", -1)).toBe("2026-02-28"); expect(geserHari("2028-03-01", -1)).toBe("2028-02-29"); expect(geserHari("2026-12-31", 1)).toBe("2027-01-01");
    expect(geserHari("bukan-tanggal", 5)).toBe("bukan-tanggal");
  });
  it("rentang pendek mundur setahun; rentang panjang dibatasi 800 hari agar RPC tidak menolak", () => {
    expect(awalRentangLebar("2026-12-10", "2026-12-10")).toBe("2025-12-10");
    const a = awalRentangLebar("2024-01-01", "2026-12-11"); expect(selisih(a, "2026-12-11")).toBeLessThanOrEqual(800);
    expect(awalRentangLebar("2026-12-01", "2026-12-11") <= "2026-12-01").toBe(true);
  });
});

describe("pilihVoucher", () => {
  const krisna = v({ kode: "LYL-JUBP-8HA7", terbit: "2026-12-09", status: "ditebus", ditebusTanggal: "2026-12-10", nilaiDitebus: 90000 });
  const lama = v({ kode: "LYL-OLD", terbit: "2026-06-01", status: "ditebus", ditebusTanggal: "2026-11-30", nilaiDitebus: 50000 });
  const baru = v({ kode: "LYL-NEW", terbit: "2026-12-10" });
  it("gabung terbit-di-rentang dan ditebus-di-rentang tanpa dobel, urut terbit lalu kode", () => {
    const r = pilihVoucher([baru, krisna], [lama, krisna, baru], "2026-12-09", "2026-12-11");
    expect(r.map((x) => x.kode)).toEqual(["LYL-JUBP-8HA7", "LYL-NEW"]);
  });
  it("voucher ditebus sebelum rentang tidak ikut; ditebus di rentang ikut walau terbit jauh sebelumnya", () => {
    expect(pilihVoucher([], [lama, krisna], "2026-12-10", "2026-12-10").map((x) => x.kode)).toEqual(["LYL-JUBP-8HA7"]);
    expect(pilihVoucher([], [lama, krisna], "2026-11-30", "2026-11-30").map((x) => x.kode)).toEqual(["LYL-OLD"]);
    expect(pilihVoucher([], [lama, krisna], "2026-12-11", "2026-12-12")).toEqual([]);
  });
  it("rentang lebar tidak tersedia (null): hanya voucher terbit di rentang", () => {
    expect(pilihVoucher([baru], null, "2026-12-10", "2026-12-10").map((x) => x.kode)).toEqual(["LYL-NEW"]);
  });
});

describe("bacaLaporan tahan jawaban aneh", () => {
  it("bukan objek = null; kunci hilang = 0 / kosong; angka teks tetap terbaca; status tak dikenal = aktif", () => {
    expect(bacaLaporan(null)).toBeNull(); expect(bacaLaporan("x")).toBeNull(); expect(bacaLaporan([])).toBeNull();
    const kosong = bacaLaporan({})!;
    expect(kosong).toEqual({ aktif: true, perBulan: [], voucher: [], anomali: { kodeTanpaTebus: 0, stempelPendukungBatal: 0 }, belumTercatat: 0 });
    const l = bacaLaporan({ aktif: false, per_bulan: [{ bulan: "2026-12", cabang: "C", hitungan: "3", voucher_ditebus: "1", nilai_ditebus: "90000.00" }], voucher_rinci: [{ kode: "K", status: "aneh" }] })!;
    expect(l.aktif).toBe(false); expect(l.perBulan[0]).toMatchObject({ hitungan: 3, gratis: 1, nilaiGratis: 90000 }); expect(l.voucher[0].status).toBe("aktif");
  });
  it("baris harian digabung per bulan + cabang; cabang berbeda tetap terpisah; urut bulan lalu cabang", () => {
    const h = (bulan: string, cabang: string, hitungan: number, vd = 0, nd = 0) => ({ bulan, cabang, hitungan, voucher_ditebus: vd, nilai_ditebus: nd, promo_dikecualikan: 0, periode_tidak_dihitung: 0, voucher_terbit: 4 });
    const l = bacaLaporan({ per_bulan: [h("2026-12", "B", 1), h("2026-11", "A", 2), h("2026-12", "A", 3, 1, 90000), h("2026-12", "A", 4)] })!;
    expect(l.perBulan.map((r) => `${r.bulan}|${r.cabang}|${r.hitungan}|${r.gratis}|${r.nilaiGratis}|${r.voucherTerbit}`)).toEqual(["2026-11|A|2|0|0|4", "2026-12|A|7|1|90000|4", "2026-12|B|1|0|0|4"]);
  });
});
