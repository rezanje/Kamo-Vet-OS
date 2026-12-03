import { describe, expect, it, vi } from "vitest";
import { bacaRencanaLoyalti, bacaStatusLoyalti, catatLoyalti } from "../grooming-loyalti-server";
import { LOYALTI_NONAKTIF } from "../grooming-loyalti";

const klien = (rpc: (n: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>) => ({ rpc: vi.fn(rpc) });
const rows = [{ item_id: "i1", qty: 1, harga: 60000 }];

describe("bacaRencanaLoyalti: semua kegagalan = tidak ada gratis", () => {
  it("tanpa pemilik atau cabang tidak memanggil database", async () => {
    const c = klien(async () => ({ data: null, error: null }));
    expect(await bacaRencanaLoyalti(c, { customerId: null, branchId: "b", rows })).toEqual(LOYALTI_NONAKTIF);
    expect(await bacaRencanaLoyalti(c, { customerId: "c", branchId: undefined, rows })).toEqual(LOYALTI_NONAKTIF);
    expect(c.rpc).not.toHaveBeenCalled();
  });
  it("galat RPC, fungsi belum ada (PGRST202), dan pengecualian jaringan", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await bacaRencanaLoyalti(klien(async () => ({ data: null, error: { code: "PGRST202", message: "x" } })), { customerId: "c", branchId: "b", rows })).toEqual(LOYALTI_NONAKTIF);
    expect(spy).not.toHaveBeenCalled();
    expect(await bacaRencanaLoyalti(klien(async () => ({ data: null, error: { code: "42501", message: "LG_AKSES" } })), { customerId: "c", branchId: "b", rows })).toEqual(LOYALTI_NONAKTIF);
    expect(await bacaRencanaLoyalti(klien(async () => { throw new Error("jaringan"); }), { customerId: "c", branchId: "b", rows })).toEqual(LOYALTI_NONAKTIF);
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });
  it("galat RPC yang disertai data pun tidak pernah menghasilkan rencana aktif", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await bacaRencanaLoyalti(klien(async () => ({ data: { aktif: true, gratis: [{ ref: "0", nilai: 60000 }] }, error: { code: "XX", message: "putus" } })), { customerId: "c", branchId: "b", rows });
    expect(r.aktif).toBe(false); expect(r.gratis).toEqual([]);
    spy.mockRestore();
  });
  it("mengirim baris yang sudah dibersihkan dan membaca jawaban sah", async () => {
    const c = klien(async () => ({ data: { aktif: true, ambang: 6, stempel: 5, ke: 6, berhak: true, gratis: [{ ref: "0", nilai: 60000 }] }, error: null }));
    const r = await bacaRencanaLoyalti(c, { customerId: "c", branchId: "b", rows: [...rows, { item_id: null, qty: 1, harga: 5 }] });
    expect(r.gratis).toHaveLength(1);
    const arg = c.rpc.mock.calls[0][1] as { p_lines: unknown[]; p_customer: string };
    expect(arg.p_lines).toHaveLength(1); expect(arg.p_customer).toBe("c");
  });
});

describe("catatLoyalti", () => {
  it("tanpa dokumen: tidak memanggil", async () => { const c = klien(async () => ({ data: null, error: null })); await catatLoyalti(c, "klinik", null); expect(c.rpc).not.toHaveBeenCalled(); });
  it("berhasil sekali: satu panggilan", async () => { const c = klien(async () => ({ data: {}, error: null })); await catatLoyalti(c, "petshop", "d1"); expect(c.rpc).toHaveBeenCalledTimes(1); expect(c.rpc.mock.calls[0][1]).toEqual({ p_sumber: "petshop", p_dokumen: "d1" }); });
  it("gagal: dicoba dua kali lalu diam (tidak melempar, transaksi tidak digagalkan)", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const c = klien(async () => ({ data: null, error: { code: "XX", message: "putus" } }));
    await expect(catatLoyalti(c, "klinik", "d1")).resolves.toBeUndefined();
    expect(c.rpc).toHaveBeenCalledTimes(2); spy.mockRestore();
  });
  it("PGRST202 (database belum diperbarui): satu panggilan, diam", async () => { const c = klien(async () => ({ data: null, error: { code: "PGRST202" } })); await catatLoyalti(c, "klinik", "d1"); expect(c.rpc).toHaveBeenCalledTimes(1); });
});

describe("bacaStatusLoyalti", () => {
  it("tidak aktif / galat / bentuk aneh = status nonaktif", async () => {
    for (const data of [null, "x", { aktif: false }, { aktif: "ya" }]) expect((await bacaStatusLoyalti(klien(async () => ({ data, error: null })), "c")).aktif).toBe(false);
    expect((await bacaStatusLoyalti(klien(async () => ({ data: null, error: { message: "x" } })), "c")).aktif).toBe(false);
    expect((await bacaStatusLoyalti(klien(async () => { throw new Error("x"); }), "c")).aktif).toBe(false);
    expect((await bacaStatusLoyalti(klien(async () => ({ data: { aktif: true }, error: null })), null)).aktif).toBe(false);
  });
  it("membaca kartu dan riwayat", async () => {
    const r = await bacaStatusLoyalti(klien(async () => ({ data: { aktif: true, ambang: 6, stempel: 3, ke: 4, berhak: false, kartu_mulai: "2026-11-01", kartu_berakhir: "2027-04-30", gratis_diterima: 1, riwayat: [{ tanggal: "2026-11-01", jenis: "stempel", sumber: "klinik", cabang: "K1", item: "Grooming", nilai_gratis: 0 }] }, error: null })), "c");
    expect(r).toMatchObject({ aktif: true, ambang: 6, stempel: 3, ke: 4, gratisDiterima: 1 }); expect(r.riwayat).toHaveLength(1);
  });
});
