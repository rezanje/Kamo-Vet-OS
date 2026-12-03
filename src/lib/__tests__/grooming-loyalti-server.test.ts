import { describe, expect, it, vi } from "vitest";
import { bacaPotonganKodeLoyalti, bacaStatusLoyalti, catatLoyalti } from "../grooming-loyalti-server";

const klien = (rpc: (n: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>) => ({ rpc: vi.fn(rpc) });
const rows = [{ item_id: "i1", qty: 1, harga: 60000 }];
const sah = { loyalti: true, kode: "LYL-AAAA-BBBB", customer_id: "c", potongan: 60000, baris: 1 };

describe("bacaPotonganKodeLoyalti: semua kegagalan = bukan kode loyalti (database tetap menolak diskon yang tidak pas)", () => {
  it("tanpa kode, pemilik, atau cabang tidak memanggil database", async () => {
    const c = klien(async () => ({ data: null, error: null }));
    expect(await bacaPotonganKodeLoyalti(c, { kode: null, customerId: "c", branchId: "b", rows })).toBeNull();
    expect(await bacaPotonganKodeLoyalti(c, { kode: "X", customerId: null, branchId: "b", rows })).toBeNull();
    expect(await bacaPotonganKodeLoyalti(c, { kode: "X", customerId: "c", branchId: undefined, rows })).toBeNull();
    expect(c.rpc).not.toHaveBeenCalled();
  });
  it("galat RPC, PGRST202 (belum terpasang), dan pengecualian jaringan", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await bacaPotonganKodeLoyalti(klien(async () => ({ data: null, error: { code: "PGRST202", message: "x" } })), { kode: "X", customerId: "c", branchId: "b", rows })).toBeNull();
    expect(spy).not.toHaveBeenCalled();
    expect(await bacaPotonganKodeLoyalti(klien(async () => ({ data: sah, error: { code: "42501", message: "LG_AKSES" } })), { kode: "X", customerId: "c", branchId: "b", rows })).toBeNull();
    expect(await bacaPotonganKodeLoyalti(klien(async () => { throw new Error("jaringan"); }), { kode: "X", customerId: "c", branchId: "b", rows })).toBeNull();
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });
  it("mengirim baris bersih, memetakan indeks baris kembali ke daftar asal (baris tanpa item disaring)", async () => {
    const c = klien(async () => ({ data: { ...sah, baris: 2 }, error: null }));
    const r = await bacaPotonganKodeLoyalti(c, { kode: "LYL-AAAA-BBBB", customerId: "c", branchId: "b",
      rows: [{ item_id: null, qty: 1, harga: 5000 }, { item_id: "a", qty: 1, harga: 70000, promo: 5000 }, { item_id: "b", qty: 0, harga: 1 }, { item_id: "g", qty: 1, harga: 60000 }] });
    expect(r).toEqual({ kode: "LYL-AAAA-BBBB", customerId: "c", potongan: 60000, baris: 3 });
    const args = c.rpc.mock.calls[0][1] as { p_lines: { item_id: string; promo_discount: number }[] };
    expect(args.p_lines.map((l) => l.item_id)).toEqual(["a", "g"]); expect(args.p_lines[0].promo_discount).toBe(5000);
  });
  it("bukan kode loyalti (loyalti=false) = null", async () => {
    expect(await bacaPotonganKodeLoyalti(klien(async () => ({ data: { loyalti: false }, error: null })), { kode: "HEMAT10", customerId: "c", branchId: "b", rows })).toBeNull();
  });
});

describe("catatLoyalti", () => {
  it("tanpa dokumen tidak memanggil; sukses sekali; gagal dicoba dua kali dan tidak melempar", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const c = klien(async () => ({ data: null, error: null }));
    await catatLoyalti(c, "klinik", null); expect(c.rpc).not.toHaveBeenCalled();
    await catatLoyalti(c, "petshop", "d1"); expect(c.rpc).toHaveBeenCalledTimes(1);
    const g = klien(async () => ({ data: null, error: { code: "XX", message: "putus" } }));
    await expect(catatLoyalti(g, "klinik", "d1")).resolves.toBeUndefined(); expect(g.rpc).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });
});

describe("bacaStatusLoyalti", () => {
  it("gagal / mati / bentuk asing = nonaktif", async () => {
    expect((await bacaStatusLoyalti(klien(async () => ({ data: { aktif: false }, error: null })), "c")).aktif).toBe(false);
    expect((await bacaStatusLoyalti(klien(async () => ({ data: { aktif: true }, error: { message: "x" } })), "c")).aktif).toBe(false);
    expect((await bacaStatusLoyalti(klien(async () => { throw new Error("x"); }), "c")).aktif).toBe(false);
    expect((await bacaStatusLoyalti(klien(async () => ({ data: null, error: null })), null)).aktif).toBe(false);
  });
  it("membaca kode aktif dan menghitung mundur", async () => {
    const s = await bacaStatusLoyalti(klien(async () => ({ data: { aktif: true, ambang: 6, stempel: 5, bebas: 5, menuju_voucher: 0, berhak: true, kartu_mulai: "2026-11-01", kartu_berakhir: "2027-04-30", tebus_total: 1,
      voucher: [{ kode: "LYL-AAAA-BBBB", berlaku_sampai: "2027-04-30" }, { kode: "" }], riwayat: [] }, error: null })), "c");
    expect(s.aktif).toBe(true); expect(s.voucher).toEqual([{ kode: "LYL-AAAA-BBBB", berlakuSampai: "2027-04-30" }]); expect(s.berhak).toBe(true); expect(s.gratisDiterima).toBe(1);
  });
});
