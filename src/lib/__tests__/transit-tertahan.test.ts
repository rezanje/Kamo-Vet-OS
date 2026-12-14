import { describe, expect, it } from "vitest";
import { batasWaktuTransit, muatTransitTertahan, umurTransit } from "../transit-tertahan";

const sekarang = new Date("2026-12-14T10:00:00Z");

function db(hasil: Record<string, { data: unknown; error: unknown }>) {
  const panggilan: Record<string, [string, unknown][]> = {};
  return {
    panggilan,
    from(table: string) {
      const filters: [string, unknown][] = (panggilan[table] = []);
      const q = {
        select: () => q,
        eq: (c: string, v: unknown) => { filters.push(["eq:" + c, v]); return q; },
        in: (c: string, v: unknown) => { filters.push(["in:" + c, v]); return q; },
        lt: (c: string, v: unknown) => { filters.push(["lt:" + c, v]); return q; },
        order: () => q,
        limit: () => Promise.resolve(hasil[table]),
      };
      return q;
    },
  };
}

describe("barang transit tertahan", () => {
  it("batas = 24 jam sebelum sekarang", () => {
    expect(batasWaktuTransit(sekarang)).toBe("2026-12-13T10:00:00.000Z");
  });

  it("umur ditulis dalam hari dan jam", () => {
    expect(umurTransit(24)).toBe("1 hari");
    expect(umurTransit(51)).toBe("2 hari 3 jam");
  });

  it("menggabungkan pemindahan dan permintaan, asal-tujuan benar, paling lama di atas", async () => {
    const klien = db({
      stock_transfers: { error: null, data: [{
        id: "t1", no_pemindahan: "IT.2026.12.00001", status: "Sedang dikirim", created_at: "2026-12-13T04:00:00Z",
        from: { code: "GU", name: "Gudang Utama" }, to: [{ code: "BTR", name: "Toko Bintaro" }],
        stock_transfer_items: [{ qty: "3", items: { code: "A", name: "Royal Canin 2kg" } }],
      }] },
      stock_requests: { error: null, data: [{
        id: "r1", no_request: "PR-001", status: "Dikirim", shipped_at: "2026-12-11T10:00:00Z", created_at: "2026-12-10T10:00:00Z",
        branches: { code: "KLN", name: "Klinik Kemang" }, warehouses: { code: "GU", name: "Gudang Utama" },
        stock_request_items: [{ nama: "Spuit 3cc", qty_dikirim: 10, qty_diminta: 12 }],
      }] },
    });
    const rows = await muatTransitTertahan(klien, sekarang);
    expect(rows.map(r => [r.nomor, r.jenis, r.asal, r.tujuan, r.jam])).toEqual([
      ["PR-001", "Permintaan", "Gudang Utama", "Klinik Kemang", 72],
      ["IT.2026.12.00001", "Pemindahan", "Gudang Utama", "Toko Bintaro", 30],
    ]);
    expect(rows[0].barang).toEqual([{ nama: "Spuit 3cc", qty: 10 }]);
    expect(rows[1].barang).toEqual([{ nama: "Royal Canin 2kg", qty: 3 }]);
    expect(klien.panggilan.stock_transfers).toContainEqual(["eq:proses", "Kirim Barang"]);
    expect(klien.panggilan.stock_transfers).toContainEqual(["lt:created_at", "2026-12-13T10:00:00.000Z"]);
    expect(klien.panggilan.stock_requests).toContainEqual(["lt:shipped_at", "2026-12-13T10:00:00.000Z"]);
  });

  it("galat baca dilempar, bukan dianggap kosong", async () => {
    const klien = db({ stock_transfers: { data: null, error: { message: "offline" } }, stock_requests: { data: [], error: null } });
    await expect(muatTransitTertahan(klien, sekarang)).rejects.toThrow(/gagal dibaca/);
  });
});
