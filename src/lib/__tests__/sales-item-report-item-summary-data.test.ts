import { beforeEach, expect, it, vi } from "vitest";
import { clientFixture } from "./fixtures/hpp-report-client";
const mocks = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
import { ringkasItem } from "../laporan-kategori-penjualan";
import { ambilPenjualanBarang } from "../../app/(app)/laporan/penjualan-barang/data";

// Kategori + sub kategori pada rincian penjualan per barang. Angka (nilai, qty, jumlah baris)
// tidak boleh berubah dibanding laporan sebelum kolom kategori ada.
const invoice = { id: "inv", visit_id: "visit", invoice_no: "INV-1", created_at: "2026-10-28T05:00:00Z",
  paid_status: "Lunas", subtotal: 175000, discount: 0, voided_at: null,
  visits: { branch_id: "b1", branches: { name: "Klinik Satu" }, customers: { name: "Pemilik" }, pets: { name: "Mimi" } } };
const bmhp = { version: 1, cost: 1500, components: [{ item_id: "kasa", name: "Kasa", qty: 3, unit: "lembar", base_qty: 3, cost: 500 }] };
const baris = (id: string, over: Record<string, unknown>) => ({ id, deskripsi: id, qty: 1, harga: 0, diskon_persen: 0, jenis: "obat",
  item_id: null, compound_recipe_id: null, bmhp_components: null, service_performers: null, invoices: invoice, ...over });
const lines = [
  baris("Operasi steril", { jenis: "jasa", item_id: "i-tind", harga: 100000, bmhp_components: bmhp }),
  baris("Obat pulang", { item_id: "i-obat", qty: 2, harga: 5000 }),
  baris("Puyer batuk", { compound_recipe_id: "r1", harga: 20000 }),
  baris("Jasa Konsultasi Poli Umum", { jenis: "jasa", harga: 30000 }),
  baris("Barang tanpa kategori", { item_id: "i-nocat", harga: 15000 }),
];
const categories = [
  { id: "c-tind", name: "TINDAKAN", parent_id: null }, { id: "c-bedah", name: "Operasi", parent_id: "c-tind" },
  { id: "c-bedah2", name: "Operasi Besar", parent_id: "c-bedah" },
  { id: "c-obat", name: "OBAT & VITAMIN", parent_id: null },
];
const items = [
  { id: "i-tind", code: "J0020", category_id: "c-bedah2" }, { id: "i-obat", code: "100904", category_id: "c-obat" },
  { id: "i-nocat", code: "X1", category_id: null },
];
const filters = { dari: "2026-10-28", sampai: "2026-10-28", kanal: "Klinik" as const, jenis: "Semua", q: "" };
const jalankan = async (options: Parameters<typeof clientFixture>[0] = {}, extra: Record<string, unknown> = {}) => {
  const fixture = clientFixture({ ...options, tables: { invoice_items: lines, item_categories: categories, items, ...options.tables } });
  mocks.createClient.mockResolvedValue(fixture.client);
  return { result: await ambilPenjualanBarang({ ...filters, ...extra }), records: fixture.records };
};
beforeEach(() => { mocks.createClient.mockReset(); vi.spyOn(console, "error").mockImplementation(() => {}); });

it("baris membawa id barang; ringkasan per item dari data nyata berjumlah sama dengan rincian dan ringkasan kategori", async () => {
  const { result } = await jalankan();
  expect(result.rows.filter(row => !row.indukId).map(row => [row.nama, row.itemId ?? null])).toEqual([
    ["Barang tanpa kategori", "i-nocat"], ["Jasa Konsultasi Poli Umum", null], ["Obat pulang", "i-obat"], ["Operasi steril", "i-tind"], ["Puyer batuk", null],
  ]);
  const item = ringkasItem(result.rows);
  expect(item.items.map(i => [i.nama, i.kode, i.kategori, i.subKategori, i.qty, i.nilai])).toEqual([
    ["Barang tanpa kategori", "X1", "TANPA KATEGORI", "", 1, 15000],
    ["Jasa Konsultasi Poli Umum", "", "LAINNYA", "", 1, 30000],
    ["Obat pulang", "100904", "OBAT & VITAMIN", "", 2, 10000],
    ["Operasi steril", "J0020", "TINDAKAN", "Operasi", 1, 100000],
    ["Puyer batuk", "", "RACIKAN", "", 1, 20000],
  ]);
  expect([item.totalNilai, item.totalQty, item.totalBaris]).toEqual([result.nilaiTotal, result.qtyTotal, 5]);
  expect([item.totalNilai, item.totalQty, item.totalBaris]).toEqual([result.ringkasan.totalNilai, result.ringkasan.totalQty, result.ringkasan.totalBaris]);
});
