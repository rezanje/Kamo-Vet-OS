import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

// Hasil SO tersimpan: kolom "Dikunci oleh" per barang dari jejak server; hanya muncul bila datanya ada (tampilan lama tidak berubah).
const s = vi.hoisted(() => ({ pengunci: null as null | { item_id: string; nama: string }[] }));
vi.mock("../../app/(app)/pos/koreksi-stok/StockCorrectionPanel", () => ({ StockCorrectionPanel: () => null }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  rpc: async (name: string) => name === "opname_dikunci_oleh" ? (s.pengunci ? { data: s.pengunci, error: null } : { data: null, error: { code: "PGRST202", message: "missing" } }) : { data: null, error: null },
  from(table: string) {
    let single = false;
    const q = { select: () => q, eq: () => q, order: () => q, limit: () => q, range: () => q, maybeSingle: () => { single = true; return q; },
      then(resolve: (v: unknown) => unknown) {
        if (table === "opname_results") return Promise.resolve({ data: { id: "r1", no_hasil: "OPR.00001", tanggal: "2026-12-03", sales_invoices: null }, error: null }).then(resolve);
        if (table === "opname_result_items") return Promise.resolve({ data: [
          { id: "a", item_id: "i1", qty_sistem: 10, qty_fisik: 8, selisih: -2, items: { code: "I1", name: "Pakan A", unit: "PCS" } },
          { id: "b", item_id: "i2", qty_sistem: 5, qty_fisik: 5, selisih: 0, items: { code: "I2", name: "Pakan B", unit: "PCS" } },
        ], error: null, count: 2 }).then(resolve);
        void single;
        return Promise.resolve({ data: [], error: null }).then(resolve);
      } };
    return q;
  },
}) }));
import { HasilView } from "@/app/(app)/pos/opname/[id]/HasilView";

const render = async () => renderToStaticMarkup(await HasilView({ orderId: "o1" }));
beforeEach(() => { s.pengunci = null; });

it("ada jejak pengunci: kolom Dikunci oleh dengan nama per barang (— bila barang itu tidak punya data)", async () => {
  s.pengunci = [{ item_id: "i1", nama: "Santhi Yanithasari" }];
  const html = await render();
  expect(html).toContain("<th>Dikunci oleh</th>");
  expect((html.match(/data-dikunci-oleh[^>]*>([^<]*)</g) ?? []).map((x) => x.replace(/.*>/, "").replace("<", ""))).toEqual(["Santhi Yanithasari", "—"]);
});

it("database lama / tanpa jejak: tabel hasil persis seperti dulu (tanpa kolom tambahan)", async () => {
  const html = await render();
  expect(html).not.toContain("Dikunci oleh"); expect(html).not.toContain("data-dikunci-oleh");
  expect(html).toContain("Pakan A"); expect(html).toContain("<th>Satuan</th>");
});
