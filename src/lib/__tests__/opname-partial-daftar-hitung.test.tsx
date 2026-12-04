import { beforeEach, expect, it, vi } from "vitest";

// DaftarHitung memberi tahu layar hitung apakah tombol simpan harus dikunci: hanya SO sebagian (ada daftar barang) dan hanya bila pagar menyala/tak terbaca.
const fixture = vi.hoisted(() => ({ scoped: true, gate: true as unknown, gateMode: "answer" as "answer" | "error" | "throws" | "absent", gateCalls: 0 }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => {
  const client: Record<string, unknown> = {
    from(table: string) {
      let start = 0, end = 499;
      const rows = () => {
        if (table === "opname_order_items") return fixture.scoped ? [{ id: "line-1", item_id: "has-stock", items: { code: "SKU-1", name: "First variant", unit: "PCS", sell_price: 100, item_categories: { name: "TEST" } } }] : [];
        if (table === "stock") return [{ id: "stock-1", item_id: "has-stock", items: { code: "SKU-1", name: "First variant", unit: "PCS", sell_price: 100, item_categories: { name: "TEST" } } }];
        return [];
      };
      const q = { select: () => q, eq: () => q, in: () => q, order: () => q, range: (from: number, to: number) => { start = from; end = to; return q; },
        then: (resolve: (value: unknown) => unknown) => { const all = rows(); return Promise.resolve({ data: all.slice(start, end + 1), count: all.length, error: null }).then(resolve); } };
      return q;
    },
  };
  if (fixture.gateMode !== "absent") client.rpc = async (name: string) => {
    if (name !== "opname_partial_gate_aktif") return { data: null, error: null };
    fixture.gateCalls++;
    if (fixture.gateMode === "throws") throw Error("network");
    return fixture.gateMode === "error" ? { data: null, error: { code: "PGRST202", message: "missing" } } : { data: fixture.gate, error: null };
  };
  return client;
} }));
import { DaftarHitung } from "@/app/kasir/opname/[id]/DaftarHitung";

beforeEach(() => { fixture.scoped = true; fixture.gate = true; fixture.gateMode = "answer"; fixture.gateCalls = 0; });
const layar = async () => (await DaftarHitung({ orderId: "o", warehouseId: "w" })).props as { blokirSimpan?: boolean; modeLaporan?: boolean };

// PR C (SO sebagian = laporan saja): layar hitung SO sebagian memakai mode laporan (tombol Simpan laporan) dan tidak lagi dikunci; sakelar darurat tidak dibaca di layar.
it("SO sebagian: layar hitung diberi modeLaporan=true dan TIDAK diblokir (apa pun jawaban sakelar), sakelar tidak dibaca", async () => {
  for (const mode of ["answer", "error", "throws", "absent"] as const) { fixture.gateMode = mode; const p = await layar(); expect(p.modeLaporan).toBe(true); expect(p.blokirSimpan).toBeFalsy(); }
  fixture.gate = false; fixture.gateMode = "answer"; expect((await layar()).modeLaporan).toBe(true);
  expect(fixture.gateCalls).toBe(0);
});
it("SO global (tanpa daftar barang): tidak mode laporan, tidak diblokir, sakelar tidak dibaca (tombol Simpan semua & sesuaikan stok seperti sebelumnya)", async () => {
  fixture.scoped = false; const p = await layar(); expect(p.modeLaporan).toBe(false); expect(p.blokirSimpan).toBeFalsy(); expect(fixture.gateCalls).toBe(0);
});
