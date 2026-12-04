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
const blokir = async () => (await DaftarHitung({ orderId: "o", warehouseId: "w" })).props.blokirSimpan;

it("SO sebagian + pagar menyala: layar hitung diberi blokirSimpan=true", async () => { expect(await blokir()).toBe(true); expect(fixture.gateCalls).toBe(1); });
it("SO sebagian + sakelar darurat dimatikan (false eksplisit): tidak diblokir (perilaku lama)", async () => { fixture.gate = false; expect(await blokir()).toBe(false); });
it("SO sebagian + pagar tidak terbaca (galat / fungsi belum ada / melempar / klien tanpa rpc): dianggap menyala", async () => {
  for (const mode of ["error", "throws", "absent"] as const) { fixture.gateMode = mode; expect(await blokir()).toBe(true); }
});
it("SO global (tanpa daftar barang): tidak pernah diblokir dan pagar tidak dibaca", async () => { fixture.scoped = false; expect(await blokir()).toBe(false); expect(fixture.gateCalls).toBe(0); });
