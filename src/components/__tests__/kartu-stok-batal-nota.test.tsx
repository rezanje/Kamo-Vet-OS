// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

// Fictional fixtures only.
const fixture = vi.hoisted(() => ({ moves: [] as Record<string, unknown>[], failRead: -1, reads: 0, warehouseError: false,
  docs: {} as Record<string, Record<string, unknown>[]>, docError: "" }));
vi.mock("@/lib/permintaan", () => ({ loadKatalogPermintaan: async () => [{ id: "material-1", code: "MAT-1", name: "Fictional material", unit: "ml" }] }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  from(table: string) {
    const filters: [string, string, string][] = [];
    let start = 0, end = 999, ranged = false;
    const query = {
      select: () => query, order: () => query,
      eq: (c: string, v: string) => { filters.push(["eq", c, v]); return query; },
      lt: (c: string, v: string) => { filters.push(["lt", c, v]); return query; },
      gte: (c: string, v: string) => { filters.push(["gte", c, v]); return query; },
      lte: (c: string, v: string) => { filters.push(["lte", c, v]); return query; },
      range: (from: number, to: number) => { start = from; end = to; ranged = true; return query; },
      in: (c: string, v: string[]) => { filters.push(["in", c, JSON.stringify(v)]); return query; },
      then(resolve: (value: unknown) => unknown) {
        if (table in fixture.docs || table === fixture.docError) {
          if (table === fixture.docError) return Promise.resolve({ data: null, error: { message: "denied" } }).then(resolve);
          const f = filters.find(([op]) => op === "in")!;
          const wanted = JSON.parse(f[2]) as string[];
          return Promise.resolve({ data: fixture.docs[table].filter(r => wanted.includes(String(r[f[1]]))), error: null }).then(resolve);
        }
        if (table === "warehouses") return Promise.resolve(fixture.warehouseError ? { data: null, error: { message: "unavailable" } }
          : { data: [{ id: "wh-1", code: "WH1", name: "Fictional warehouse" }], error: null }).then(resolve);
        const read = fixture.reads++;
        if (read === fixture.failRead) return Promise.resolve({ data: null, count: null, error: { message: "unavailable" } }).then(resolve);
        const rows = fixture.moves.filter(m => filters.every(([op, c, v]) => c === "item_id" || c === "warehouse_id" ? m[c] === v
          : op === "lt" ? String(m[c]) < v : op === "gte" ? String(m[c]) >= v : String(m[c]) <= v));
        // Mirrors the hosted API row cap: an unranged read silently stops at 1000 rows.
        const page = ranged ? rows.slice(start, end + 1) : rows.slice(0, 1000);
        return Promise.resolve({ data: page, count: rows.length, error: null }).then(resolve);
      },
    };
    return query;
  },
}) }));
import KartuStokPage from "@/app/(app)/pos/kartu-stok/page";

// Fictional ids; the shape mirrors a sale edited from qty 1 to 2 (old receipt cancelled, replacement -U1).
const BATAL = "1d528f0b-cb8e-48ef-9db3-9d5c7a986121";
const LAMA = "922999ea-36b4-4715-8afd-263b4247b773";
const BARU = "94721b3a-0d52-411c-b6ed-ddcb2384ea95";
const T_EDIT = "2026-12-16T11:52:28.070095+00:00";

const move = (id: string, created_at: string, qty: number, source: string, source_ref: string) => ({
  id, created_at, item_id: "material-1", warehouse_id: "wh-1", tanggal: "2026-12-16", qty, unit_cost: 1, source, source_ref,
  warehouses: { code: "WH1", name: "Fictional warehouse" },
});
beforeEach(() => {
  fixture.moves = [
    move("c854", "2026-12-16T01:37:54.603521+00:00", -2, "sale", "POS-20261216-0003-C854"),
    move("xevx", "2026-12-16T10:37:09.504253+00:00", -1, "sale", "POS-20261216-0063-XEVX"),
    // Same transaction (same created_at): the replacement has the SMALLER id, so the stored order puts it before the cancellation.
    move("02aa", T_EDIT, -2, "sale", "POS-20261216-0063-XEVX-U1"),
    move("f251", T_EDIT, 1, "sale-void", BATAL),
  ];
  fixture.docs = {
    sale_cancellations: [{ id: BATAL, sale_id: LAMA }],
    sale_edits: [{ cancellation_id: BATAL, old_sale_id: LAMA, new_sale_id: BARU }],
    sales: [{ id: LAMA, no_struk: "POS-20261216-0063-XEVX" }, { id: BARU, no_struk: "POS-20261216-0063-XEVX-U1" }],
  };
});
async function render(params: Record<string, string>) {
  document.body.innerHTML = renderToStaticMarkup(await KartuStokPage({ searchParams: Promise.resolve(params) }));
  return document.body;
}
const rowsOf = (body: HTMLElement) => [...body.querySelectorAll("table")].at(-1)!.querySelectorAll("tbody tr");

it("shows the cancelled receipt number (linked) instead of the raw cancellation id, with the edit hint and replacement", async () => {
  const body = await render({ item: "material-1", dari: "2026-12-16", sampai: "2026-12-16" });
  expect(body.textContent).not.toContain(BATAL);
  const baris = [...rowsOf(body)].find((r) => r.textContent!.includes("Pembatalan Faktur Penjualan"))!;
  expect(baris.querySelector(`a[href="/penjualan/${LAMA}"]`)?.textContent).toBe("POS-20261216-0063-XEVX");
  expect(baris.textContent).toContain("Pembatalan nota karena diubah → digantikan POS-20261216-0063-XEVX-U1");
  expect(baris.querySelector(`a[href="/penjualan/${BARU}"]`)?.textContent).toBe("POS-20261216-0063-XEVX-U1");
});

it("lists the cancellation in its chronological place (before the replacement of the same transaction) without changing any balance", async () => {
  const body = await render({ item: "material-1", dari: "2026-12-16", sampai: "2026-12-16" });
  const sel = (r: Element, i: number) => r.querySelectorAll("td")[i]?.textContent ?? "";
  const baris = [...rowsOf(body)];
  const idx = (cocok: (r: Element) => boolean) => baris.findIndex(cocok);
  const iC854 = idx((r) => sel(r, 1) === "POS-20261216-0003-C854");
  const iBatal = idx((r) => sel(r, 2).startsWith("Pembatalan Faktur Penjualan"));
  const iU1 = idx((r) => sel(r, 1) === "POS-20261216-0063-XEVX-U1");
  expect([iC854, iBatal, iU1].every((i) => i >= 0)).toBe(true);
  expect(iC854).toBeLessThan(iBatal);
  expect(iBatal).toBeLessThan(iU1);
  // Saldo awal 0: -2, -1, +1, -2  ->  -2, -3, -2, -4. Final balance is the sum of all movements, as before.
  const saldo = [...rowsOf(body)].slice(1).map((r) => r.querySelectorAll("td")[7].textContent);
  expect(saldo).toEqual(["-2", "-3", "-2", "-4"]);
  expect(body.textContent).toContain("Saldo akhir");
});

it("keeps the raw id (no crash, no link) when the cancellation cannot be read", async () => {
  fixture.docs = { sale_cancellations: [], sale_edits: [], sales: [] };
  const body = await render({ item: "material-1", dari: "2026-12-16", sampai: "2026-12-16" });
  expect(body.textContent).toContain(BATAL);
  expect(body.textContent).not.toContain("karena diubah");
});
