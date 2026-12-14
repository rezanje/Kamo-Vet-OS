import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FLAG_MUTASI_TIDAK_SAH, FLAG_NILAI_NEGATIF, rollbackInventory, valueInventory } from "../hpp-reports";
import { normalizeReportFilters } from "../hpp-reports-server";

describe("nilai persediaan per tanggal (hitung mundur kartu stok)", () => {
  const today = valueInventory(
    [{ warehouseId: "w1", itemId: "a", qty: 10 }, { warehouseId: "w1", itemId: "b", qty: 0 }],
    [{ warehouseId: "w1", itemId: "a", qtyLeft: 10, unitCost: 1000 }],
  );

  it("mengurangi mutasi sesudah tanggal: penjualan dikembalikan, pembelian dikeluarkan", () => {
    // Sesudah tanggal: beli 4 @1000 (+4), jual 6 @900 (−6) → per tanggal qty 12, nilai 10.000 − 4.000 + 5.400 = 11.400
    const rows = rollbackInventory(today, [
      { warehouseId: "w1", itemId: "a", qty: 4, unitCost: 1000 },
      { warehouseId: "w1", itemId: "a", qty: -6, unitCost: 900 },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ itemId: "a", stockQty: 12, layerQty: 12, value: 11400, pricedValue: 11400, averageCost: 950, flags: [] });
  });

  it("barang yang hari ini habis tetapi masih ada pada tanggal itu ikut muncul", () => {
    const rows = rollbackInventory(today, [{ warehouseId: "w1", itemId: "b", qty: -3, unitCost: 500 }]);
    expect(rows.find(row => row.itemId === "b")).toMatchObject({ stockQty: 3, value: 1500 });
  });

  it("barang yang baru masuk sesudah tanggal itu tidak tampil", () => {
    const rows = rollbackInventory(today, [{ warehouseId: "w1", itemId: "a", qty: 10, unitCost: 1000 }]);
    expect(rows).toEqual([]);
  });

  it("nilai negatif dan mutasi tidak sah ditandai, tidak disembunyikan", () => {
    const negatif = rollbackInventory(today, [{ warehouseId: "w1", itemId: "a", qty: 5, unitCost: 3000 }]);
    expect(negatif[0].flags).toContain(FLAG_NILAI_NEGATIF);
    const rusak = rollbackInventory(today, [{ warehouseId: "w1", itemId: "a", qty: "x", unitCost: 1 }]);
    expect(rusak[0]).toMatchObject({ value: null });
    expect(rusak[0].flags).toContain(FLAG_MUTASI_TIDAK_SAH);
  });
});

describe("filter tanggal laporan nilai persediaan", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-14T05:00:00Z")); });
  afterEach(() => vi.useRealTimers());

  it("tanggal lampau dipakai; hari ini, masa depan, atau tidak sah = posisi hari ini", () => {
    expect(normalizeReportFilters({ tanggal: "2026-12-07" }).tanggal).toBe("2026-12-07");
    expect(normalizeReportFilters({ tanggal: "2026-12-14" }).tanggal).toBe("");
    expect(normalizeReportFilters({ tanggal: "2026-12-20" }).tanggal).toBe("");
    expect(normalizeReportFilters({ tanggal: "2026-02-30" }).tanggal).toBe("");
    expect(normalizeReportFilters({}).tanggal).toBe("");
  });
});

describe("laporan nilai persediaan per tanggal (baca kartu stok)", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-14T05:00:00Z")); });
  afterEach(() => vi.useRealTimers());
  // Hari ini: 3 ml @50 = 150. Kartu stok: saldo awal 1 Agt, jual 2 @50 tgl 10 Des.
  const stock_moves = [
    { id: "m0", tanggal: "2026-08-01", warehouse_id: "w1", item_id: "i", qty: 5, unit_cost: 50 },
    { id: "m1", tanggal: "2026-12-10", warehouse_id: "w1", item_id: "i", qty: -2, unit_cost: 50 },
  ];

  it("pekan lalu = hari ini + barang yang terjual sesudahnya", async () => {
    const { loadInventoryReport } = await import("../hpp-reports-server");
    const { clientFixture } = await import("./fixtures/hpp-report-client");
    const { client } = clientFixture({ tables: { stock_moves } });
    const report = await loadInventoryReport(client, { tanggal: "2026-12-07" });
    expect(report.asOf).toBe("2026-12-07");
    expect(report.rows[0]).toMatchObject({ stockQty: 5, value: 250 });
    expect(report.summary.value).toBe(250);
    const sekarang = await loadInventoryReport(client, {});
    expect(sekarang.asOf).toBeNull();
    expect(sekarang.summary.value).toBe(150);
  });

  it("menolak tanggal sebelum kartu stok mulai atau lebih dari 93 hari ke belakang", async () => {
    const { loadInventoryReport } = await import("../hpp-reports-server");
    const { clientFixture } = await import("./fixtures/hpp-report-client");
    const awal = clientFixture({ tables: { stock_moves: [{ ...stock_moves[0], tanggal: "2026-11-01" }] } }).client;
    await expect(loadInventoryReport(awal, { tanggal: "2026-10-20" })).rejects.toThrow(/sejak 2026-11-01/);
    await expect(loadInventoryReport(awal, { tanggal: "2026-08-01" })).rejects.toThrow(/93 hari/);
  });
});
