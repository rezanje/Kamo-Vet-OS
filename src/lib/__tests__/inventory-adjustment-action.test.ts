import { beforeEach, expect, it, vi } from "vitest";

// I02: the adjustment screen posts through one atomic RPC; it never writes stock,
// documents or journals step by step from the app.
const db = vi.hoisted(() => ({
  role: "OWNER",
  rpcs: [] as { name: string; args: Record<string, unknown> }[],
  writes: [] as string[],
  result: { data: { adjustment_id: "adj-1", no_adj: "PS.2026.10.00001" } as unknown, error: null as { message: string } | null },
  hints: { data: [] as unknown, error: null as { message: string } | null },
}));
vi.mock("next/navigation", () => ({ redirect: (path: string) => { throw new Error(`REDIRECT:${path}`); } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: "fixture-user" } } }) },
  rpc: async (name: string, args: Record<string, unknown>) => { db.rpcs.push({ name, args }); return name === "inventory_adjustment_cost_hints" ? db.hints : db.result; },
  from(table: string) {
    const row = table === "profiles" ? { role: db.role } : table === "accounting_locks" ? { closed_until: null } : null;
    const query = {
      select: () => query, eq: () => query, in: () => query,
      insert: () => { db.writes.push(`${table}:insert`); return query; },
      update: () => { db.writes.push(`${table}:update`); return query; },
      maybeSingle: async () => ({ data: row, error: null }),
    };
    return query;
  },
}) }));
import { ambilModalPenyesuaian, simpanPenyesuaian } from "@/app/(app)/pos/penyesuaian/actions";

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries({ warehouse_id: "wh-1", tanggal: "2026-10-30", alasan: "rusak", keterangan: "kemasan sobek",
    baris: JSON.stringify([{ item_id: "item-a", qty_baru: 3 }, { item_id: "item-b", qty_baru: -1 }]), request_key: "req-1", ...fields })) data.set(key, value);
  return data;
}

beforeEach(() => {
  db.role = "OWNER"; db.rpcs = []; db.writes = [];
  db.result = { data: { adjustment_id: "adj-1", no_adj: "PS.2026.10.00001" }, error: null };
  db.hints = { data: [], error: null };
});

it("posts the whole adjustment through the atomic RPC with the form's request key", async () => {
  await expect(simpanPenyesuaian(form({}))).rejects.toThrow("REDIRECT:/pos/penyesuaian/adj-1?success=");
  expect(db.rpcs).toEqual([{ name: "post_inventory_adjustment_atomic", args: {
    p_request_key: "req-1", p_warehouse_id: "wh-1", p_tanggal: "2026-10-30", p_alasan: "rusak", p_keterangan: "kemasan sobek",
    p_rows: [{ item_id: "item-a", qty_baru: 3 }],
  } }]);
  expect(db.writes).toEqual([]);
});

it("shows the database refusal and does not claim success", async () => {
  db.result = { data: null, error: { message: "Akun persediaan 1301 / selisih 5902 belum tersedia atau tidak aktif. Penyesuaian tidak diposting." } };
  await expect(simpanPenyesuaian(form({}))).rejects.toThrow(/REDIRECT:\/pos\/penyesuaian\/baru\?wh=wh-1&error=.*5902/);
});

it("requires a request key and an authorised role before calling the database", async () => {
  await expect(simpanPenyesuaian(form({ request_key: "" }))).rejects.toThrow("REDIRECT:/pos/penyesuaian/baru?wh=wh-1&error=");
  db.role = "STAFF";
  await expect(simpanPenyesuaian(form({}))).rejects.toThrow("REDIRECT:/pos/penyesuaian/baru?wh=wh-1&error=");
  expect(db.rpcs).toEqual([]);
});

// PENYESUAIAN-MODAL-WAJIB: baris yang menambah stok membawa modal per unit (yang tampil di layar) ke database.
const WH = "11111111-1111-4111-8111-111111111111";
const IT_A = "22222222-2222-4222-8222-222222222222";
const IT_B = "33333333-3333-4333-8333-333333333333";

it("passes the typed/auto-filled cost per unit of an increasing line to the RPC and keeps a decreasing line without cost", async () => {
  await expect(simpanPenyesuaian(form({ baris: JSON.stringify([{ item_id: "item-a", qty_baru: 20, unit_cost: 150.5 }, { item_id: "item-b", qty_baru: 1 }]) }))).rejects.toThrow("REDIRECT:/pos/penyesuaian/adj-1?success=");
  expect(db.rpcs).toHaveLength(1);
  expect(db.rpcs[0].args.p_rows).toEqual([{ item_id: "item-a", qty_baru: 20, unit_cost: 150.5 }, { item_id: "item-b", qty_baru: 1 }]);
});

it("refuses a cost that is not a number before calling the database (no silent replacement)", async () => {
  for (const bad of ["250", true, [1], { a: 1 }]) {
    db.rpcs = [];
    await expect(simpanPenyesuaian(form({ baris: JSON.stringify([{ item_id: "item-a", qty_baru: 20, unit_cost: bad }]) }))).rejects.toThrow(/REDIRECT:\/pos\/penyesuaian\/baru\?wh=wh-1&error=Modal%20per%20unit%20harus%20berupa%20angka/);
    expect(db.rpcs).toEqual([]);
  }
});

it("passes a zero or negative cost on to the database, which refuses it with its own clear message (the app never rewrites it)", async () => {
  db.result = { data: null, error: { message: 'Modal per unit untuk "Catto 400gr Tuna" harus lebih dari Rp 0 (isi harga beli per PCS). Tidak ada yang disimpan.' } };
  await expect(simpanPenyesuaian(form({ baris: JSON.stringify([{ item_id: "item-a", qty_baru: 20, unit_cost: 0 }]) }))).rejects.toThrow(/error=Modal%20per%20unit%20untuk%20%22Catto%20400gr%20Tuna%22%20harus%20lebih%20dari%20Rp%200/);
  expect(db.rpcs[0].args.p_rows).toEqual([{ item_id: "item-a", qty_baru: 20, unit_cost: 0 }]);
});

it("shows the database message for an item without any known cost (P0001) as is, not a generic message", async () => {
  const pesan = 'Modal barang "RC hypoallergenic 400gr" belum ada (belum ada lapisan stok, pembelian, atau harga beli yang berharga). Isi kolom "Modal per unit" (harga beli per PCS) lalu simpan lagi. Tidak ada yang disimpan.';
  db.result = { data: null, error: { message: pesan } };
  await expect(simpanPenyesuaian(form({}))).rejects.toThrow(`error=${encodeURIComponent(pesan)}`);
});

it("does not claim success when the database answers without an adjustment id and has no message", async () => {
  db.result = { data: null, error: null };
  await expect(simpanPenyesuaian(form({}))).rejects.toThrow(/error=Penyesuaian%20belum%20terkonfirmasi/);
});

it("loads known costs through the database rule (one RPC, ids validated, numbers converted)", async () => {
  db.hints = { data: [{ item_id: IT_A, unit_cost: "120.0000", sumber: "lapisan stok terakhir gudang" }, { item_id: IT_B, unit_cost: null, sumber: null }], error: null };
  const r = await ambilModalPenyesuaian(WH, [IT_A, IT_B, IT_A]);
  expect(r).toEqual({ hints: [{ item_id: IT_A, unit_cost: 120, sumber: "lapisan stok terakhir gudang" }, { item_id: IT_B, unit_cost: null, sumber: null }] });
  expect(db.rpcs).toEqual([{ name: "inventory_adjustment_cost_hints", args: { p_warehouse_id: WH, p_item_ids: [IT_A, IT_B] } }]);
});

it("rejects malformed cost lookups without calling the database and passes the database refusal on", async () => {
  const banyak = Array.from({ length: 201 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
  for (const [wh, ids] of [["x", [IT_A]], [WH, []], [WH, ["nope"]], [WH, banyak]] as [string, string[]][]) {
    expect("error" in (await ambilModalPenyesuaian(wh, ids))).toBe(true);
  }
  expect(db.rpcs).toEqual([]);
  db.hints = { data: null, error: { message: "Hanya owner/admin/finance aktif yang bisa melihat modal barang" } };
  expect(await ambilModalPenyesuaian(WH, [IT_A])).toEqual({ error: "Hanya owner/admin/finance aktif yang bisa melihat modal barang" });
});
