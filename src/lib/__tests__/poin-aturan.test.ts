import { describe, expect, it, vi } from "vitest";
import { poinDidapat } from "../harga-golongan";
import { bacaRupiahPerPoinUmum, pilihRupiahPerPoin, rupiahPerPoinDariPersen } from "../poin-aturan";
import { bacaPoinPelanggan } from "../poin-klinik";

const poin = (total: number, persen: unknown) => poinDidapat(total, rupiahPerPoinDariPersen(persen));
const klien = (tier: unknown, customer: unknown = null, error: unknown = null) => ({
  from: (table: string) => ({ select: () => ({ eq: () => ({ maybeSingle: async () =>
    table === "tier_settings" ? { data: tier, error } : { data: customer, error: null } }) }) }),
});

describe("persen poin", () => {
  it("0,5% dan 2% sesuai permintaan; 0,1% = perilaku lama", () => {
    expect(poin(100_000, 0.5)).toBe(500);
    expect(poin(100_000, "2.00")).toBe(2000);
    for (const t of [999, 1_000, 1_999, 250_000, 12_345_678]) expect(poin(t, 0.1)).toBe(Math.floor(t / 1000));
  });
  it("tepat untuk semua persen dua desimal", () => {
    for (let bp = 1; bp <= 2000; bp++) for (const t of [1_000, 10_000, 37_500, 99_999, 87_654_321]) {
      expect(poin(t, bp / 100)).toBe(Math.floor((t * bp) / 10_000));
    }
  });
  it("0% tidak memberi poin; kosong jatuh ke angka lama", () => {
    expect(poin(100_000, 0)).toBe(0);
    expect(poin(100_000, null)).toBe(100);
  });
  it("aturan golongan menang hanya bila aktif dan terisi", () => {
    expect(pilihRupiahPerPoin({ rupiah_per_poin: 40, is_active: true }, 200)).toBe(40);
    expect(pilihRupiahPerPoin({ rupiah_per_poin: null, is_active: true }, 200)).toBe(200);
    expect(pilihRupiahPerPoin({ rupiah_per_poin: 40, is_active: false }, 200)).toBe(200);
    expect(pilihRupiahPerPoin(null, 200)).toBe(200);
  });
  it("petshop dan klinik membaca angka masing-masing", async () => {
    const c = klien({ poin_petshop_persen: 0.5, poin_klinik_persen: 2 }, { points: 7, customer_categories: null });
    expect(await bacaRupiahPerPoinUmum(c, "petshop")).toBe(200);
    expect(await bacaPoinPelanggan(c, "x")).toEqual({ saldo: 7, rupiahPerPoin: 50 });
  });
  it("gagal baca tidak menahan pembayaran", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await bacaRupiahPerPoinUmum(klien(null, null, { message: "x" }), "klinik")).toBe(1000);
    expect(log).toHaveBeenCalled(); log.mockRestore();
  });
});
