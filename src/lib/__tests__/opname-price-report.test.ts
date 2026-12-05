import type { SupabaseClient } from "@supabase/supabase-js";
import ExcelJS from "exceljs";
import { describe, expect, it, vi } from "vitest";
import { clientFixture } from "./fixtures/hpp-report-client";
import { barisKurangTanpaHarga, hppLabel, loadOpnamePriceReport, methodLabel, opnameFilters, opnameSummary, selisihJualHpp } from "../opname-price-report";

const state = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => state.client }));
import { GET } from "@/app/(app)/laporan/hasil-opname/unduh/route";

const ORDER = "ec500000-0000-4000-8000-000000000001";
const RESULT = "ec500000-0000-4000-8000-000000000002";
const itemA = "ec500000-0000-4000-8000-000000000003";
const itemB = "ec500000-0000-4000-8000-000000000004";
const period = { dari: "2026-10-01", sampai: "2026-10-31", order: ORDER };
const snapshot = { version: 1, method: "fifo", scope: "Sebagian", branch_id: "b1", warehouse_id: "w1", correction_revision: null,
  rows: [
    { item_id: itemA, code: "I05-A", name: "=SUM(1,1)", unit: "PCS", qty_sistem: 10, qty_fisik: 8, selisih: -2,
      qty_stok_setelah: 8, nilai_lapisan_setelah: "1300", modal_satuan: "100", sumber_modal: "HPP FIFO selisih keluar per unit",
      hpp_selisih_keluar: "200", nilai_selisih_modal: "-200", sumber_nilai_modal: "HPP FIFO keluar yang dijurnal",
      harga_jual_cabang: "0", nilai_selisih_jual: "0" },
    { item_id: itemB, code: "I05-B", name: "Bahan B", unit: "PCS", qty_sistem: 0, qty_fisik: 2, selisih: 2,
      qty_stok_setelah: 2, nilai_lapisan_setelah: "100", modal_satuan: "50", sumber_modal: "Biaya masuk/acuan PO yang dijurnal per unit",
      hpp_selisih_keluar: null, nilai_selisih_modal: "100", sumber_nilai_modal: "Biaya masuk dari acuan PO yang dijurnal",
      harga_jual_cabang: "70", nilai_selisih_jual: "140" },
  ] };

const recapRow = (result_id: string, extra: Record<string, unknown> = {}) => ({ result_id, snapshot: true, method: "fifo", revision: null, rows: 2,
  plus_count: 1, minus_count: 1, plus_modal: "100", minus_modal: "-200", plus_jual: "140", minus_jual: "0", modal_missing: 0, ...extra });

function fixture(options: { role?: string; active?: boolean; snapshot?: unknown; deniedBranch?: string; resultCount?: number; errorTable?: string; otherBranch?: boolean;
  journals?: Record<string, unknown>[]; recap?: (ids: string[]) => unknown; recapError?: boolean } = {}) {
  const rows = Array.from({ length: options.resultCount ?? 1 }, (_, n) => ({ id: n ? `result-${n}` : RESULT, order_id: ORDER,
    no_hasil: n ? `OPR-${n}` : "OPR-I05", tanggal: "2026-10-25",
    opname_orders: { no_opname: "OPO-I05", warehouse_id: "w1", warehouses: { name: "VET", branch_id: "b1" } } }));
  if (options.otherBranch) rows.push({ id: "other-result", order_id: "other-order", no_hasil: "OPR-OTHER", tanggal: "2026-10-25",
    opname_orders: { no_opname: "OPO-OTHER", warehouse_id: "w2", warehouses: { name: "OTHER", branch_id: "b2" } } });
  const base = clientFixture({ role: options.role, active: options.active, deniedBranch: options.deniedBranch, errorTable: options.errorTable,
    tables: { opname_results: rows, warehouses: [{ id: "w1", branch_id: "b1", name: "VET" }, { id: "w2", branch_id: "b2", name: "OTHER" }],
      journal_entries: options.journals ?? [] } });
  const rpc = base.client.rpc.bind(base.client);
  const recapCalls: string[][] = [];
  (base.client as unknown as { rpc: (name: string, args: unknown) => unknown }).rpc = (name, args) => {
    if (name === "read_opname_price_report") return Promise.resolve({ data: "snapshot" in options ? options.snapshot : snapshot, error: null });
    if (name === "read_opname_price_recap") {
      const ids = (args as { p_result_ids: string[] }).p_result_ids; recapCalls.push(ids);
      if (options.recapError) return Promise.resolve({ data: null, error: { message: "denied" } });
      return Promise.resolve({ data: options.recap ? options.recap(ids) : ids.map(id => recapRow(id)), error: null });
    }
    return rpc(name as never, args as never);
  };
  state.client = base.client;
  return { ...base, recapCalls };
}

describe("I05 posted price report", () => {
  const journal = (id: string, lines: { debit: number; credit: number; code: string }[]) => ({
    id, no_jurnal: `JRN-${id}`, tanggal: "2026-10-25", branch_id: "b1", source: "opname", source_ref: "OPR-I05", voided_at: null,
    journal_lines: lines.map(line => ({ debit: line.debit, credit: line.credit, coa_accounts: { code: line.code, name: line.code } })),
  });

  it("reconciles original gain and shortage against source journal 1301, independent of report filter", async () => {
    const journals = [
      journal("gain", [{ debit: 100, credit: 0, code: "170001" }, { debit: 0, credit: 100, code: "720010" }]),
      journal("loss", [{ debit: 200, credit: 0, code: "720010" }, { debit: 0, credit: 200, code: "170001" }]),
    ];
    const { client, records } = fixture({ journals });
    const report = await loadOpnamePriceReport(client, { ...period, arah: "lebih" });
    expect(report.shown).toHaveLength(1);
    expect(report.journalReview).toMatchObject({ status: "cocok", expectedGain: "100", expectedLoss: "200", ledgerGain: "100", ledgerLoss: "200" });
    expect(report.journalReview?.journals.map(row => row.id)).toEqual(["gain", "loss"]);
    expect(records).toContainEqual(expect.objectContaining({ table: "journal_entries", method: "eq", args: ["source_ref", "OPR-I05"] }));
  });

  it("marks absent, wrong-branch, unbalanced and incomplete source journals for review", async () => {
    expect((await loadOpnamePriceReport(fixture().client, period)).journalReview?.status).toBe("perlu-periksa");
    const wrongBranch = journal("wrong", [{ debit: 100, credit: 0, code: "170001" }, { debit: 0, credit: 100, code: "720010" }]);
    wrongBranch.branch_id = "b2";
    expect((await loadOpnamePriceReport(fixture({ journals: [wrongBranch] }).client, period)).journalReview?.status).toBe("perlu-periksa");
    const unbalanced = journal("broken", [{ debit: 100, credit: 0, code: "170001" }]);
    expect((await loadOpnamePriceReport(fixture({ journals: [unbalanced] }).client, period)).journalReview?.status).toBe("perlu-periksa");
    await expect(loadOpnamePriceReport(fixture({ errorTable: "journal_entries" }).client, period)).rejects.toThrow("Data laporan gagal dibaca");
  });

  it("preserves the selected original snapshot, mode and plus/minus totals", async () => {
    const { client } = fixture();
    const modal = await loadOpnamePriceReport(client, period);
    expect(modal.selected?.resultNo).toBe("OPR-I05");
    expect(modal.scope).toBe("Sebagian");
    expect(modal.rows[0]).toMatchObject({ unitCost: "100", modalDifference: "-200", branchPrice: "0", stockValueAfter: "1300" });
    // F1-a: HPP dan harga jual dihitung berdampingan, bukan bergantian.
    expect(modal.modal).toEqual({ plus: "100", minus: "-200", net: "-100", unavailable: 0 });
    expect(modal.jual).toEqual({ plus: "140", minus: "0", net: "140", unavailable: 0 });
    const plusOnly = await loadOpnamePriceReport(client, { ...period, dasar: "jual", arah: "lebih" });
    expect(plusOnly.filters).not.toHaveProperty("dasar");
    expect(plusOnly.shown.map(row => row.code)).toEqual(["I05-B"]);
    expect(plusOnly.modal).toMatchObject({ plus: "100", minus: "0", net: "100" });
    expect(plusOnly.jual).toMatchObject({ plus: "140", minus: "0", net: "140" });
  });

  it("accepts exact decimal stock differences without binary float drift", async () => {
    const decimalRow = { ...snapshot.rows[0], qty_sistem: 0.3, qty_fisik: 0.2, selisih: -0.1,
      modal_satuan: "100", nilai_selisih_modal: "-10", nilai_selisih_jual: "0" };
    const report = await loadOpnamePriceReport(fixture({ snapshot: { ...snapshot, rows: [decimalRow] } }).client, period);
    expect(report.rows[0]).toMatchObject({ systemQty: 0.3, physicalQty: 0.2, difference: -0.1, modalDifference: "-10" });
  });

  it("denies inactive/non-finance roles and branch failures before exposing snapshot", async () => {
    for (const role of ["STAFF", "DOCTOR", "ADMIN"]) {
      const { client, records } = fixture({ role });
      await expect(loadOpnamePriceReport(client, period)).rejects.toMatchObject({ status: 403 });
      expect(records.some(row => row.table === "opname_results")).toBe(false);
    }
    await expect(loadOpnamePriceReport(fixture({ role: "FINANCE", active: false }).client, period)).rejects.toMatchObject({ status: 403 });
    await expect(loadOpnamePriceReport(fixture({ deniedBranch: "b1" }).client, { ...period, cabang: "b1" })).rejects.toMatchObject({ status: 403 });
  });

  it("filters unauthorized branches in the source query before counting or exposing results", async () => {
    const { client, records } = fixture({ role: "FINANCE", deniedBranch: "b2", otherBranch: true });
    const report = await loadOpnamePriceReport(client, period);
    expect(report.entries.map(row => row.resultNo)).toEqual(["OPR-I05"]);
    expect(report.branches.map(row => row.id)).toEqual(["b1"]);
    expect(records).toContainEqual(expect.objectContaining({ table: "opname_results", method: "in", args: ["opname_orders.warehouse_id", ["w1"]] }));
    await expect(loadOpnamePriceReport(client, { ...period, cabang: "b2" })).rejects.toMatchObject({ status: 403 });
  });

  it("shows legacy unavailability and fails closed on drift, duplicates and incomplete reads", async () => {
    const legacy = await loadOpnamePriceReport(fixture({ snapshot: null }).client, period);
    expect(legacy).toMatchObject({ legacy: true, rows: [], selected: expect.any(Object) });
    await expect(loadOpnamePriceReport(fixture({ snapshot: { ...snapshot, branch_id: "b2" } }).client, period)).rejects.toThrow("tidak sesuai");
    await expect(loadOpnamePriceReport(fixture({ resultCount: 2 }).client, period)).rejects.toThrow("ganda");
    await expect(loadOpnamePriceReport(fixture({ errorTable: "opname_results" }).client, period)).rejects.toThrow();
    expect(() => opnameFilters({ dari: "2026-02-30", sampai: "2026-10-31" })).toThrow();
    expect(opnameSummary([{ ...legacy.rows[0], modalDifference: "0.1", saleDifference: "0.1" }, { ...legacy.rows[0], modalDifference: "0.2", saleDifference: "0.2" }], "modal").net).toBe("0.3");
  });

  it("exports the same filtered rows as CSV and native Excel without executing item names", async () => {
    fixture();
    const query = `dari=2026-10-01&sampai=2026-10-31&order=${ORDER}&dasar=modal&arah=kurang`;
    const csv = await GET(new Request(`https://example.test/laporan/hasil-opname/unduh?${query}&format=csv`));
    expect(csv.status).toBe(200);
    expect(csv.headers.get("Cache-Control")).toBe("private, no-store");
    const body = await csv.text();
    expect(body).toContain("'\u003dSUM(1,1)");
    expect(body).toContain("Rekap periode");
    expect(body).toContain("HPP FIFO satuan");
    expect(body).toContain("Harga jual cabang");
    expect(body).toContain("I05-A"); expect(body).not.toContain("I05-B");
    expect(body).toContain("Ringkasan dan filter");
    const excel = await GET(new Request(`https://example.test/laporan/hasil-opname/unduh?${query}&format=xlsx`));
    expect(excel.status).toBe(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(await excel.arrayBuffer()) as never);
    expect(workbook.getWorksheet("Hasil opname")?.rowCount).toBe(2);
    // amankanSel: nama barang berawalan "=" disimpan sebagai teks, bukan rumus.
    expect(workbook.getWorksheet("Hasil opname")?.getCell("H2").value).toBe("'=SUM(1,1)");
    const header = (workbook.getWorksheet("Hasil opname")?.getRow(1).values as unknown[]).slice(1);
    expect(header).toEqual(expect.arrayContaining(["HPP FIFO satuan", "Nilai selisih HPP FIFO", "Harga jual cabang", "Nilai selisih harga jual", "Selisih jual − HPP"]));
    const row2 = (workbook.getWorksheet("Hasil opname")?.getRow(2).values as unknown[]).slice(1);
    expect(row2.slice(12, 17)).toEqual([100, -200, 0, 0, 200]);
    expect((workbook.getWorksheet("Rekap periode")?.getRow(2).values as unknown[]).slice(1)).toEqual(["Satu", "VET", 1, 0, 0, 1, 100, 140, 1, -200, 0, -100, 140, 240]);
  });

  it("does not export made-up legacy costs", async () => {
    fixture({ snapshot: null });
    const response = await GET(new Request(`https://example.test/laporan/hasil-opname/unduh?dari=2026-10-01&sampai=2026-10-31&order=${ORDER}&format=csv`));
    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });
});

describe("F1-a period recap, method labels and period download", () => {
  it("aggregates every document per branch/warehouse with HPP and sale values side by side", async () => {
    const { client, recapCalls } = fixture({ resultCount: 3, recap: ids => ids.map((id, n) => n === 0 ? recapRow(id)
      : n === 1 ? recapRow(id, { plus_count: 0, minus_count: 2, plus_modal: "0", minus_modal: "-50.5", plus_jual: "0", minus_jual: "-80", revision: 1 })
      : recapRow(id, { snapshot: false, method: null, rows: 0, plus_count: 0, minus_count: 0, plus_modal: "0", minus_modal: "0", plus_jual: "0", minus_jual: "0" })) });
    const report = await loadOpnamePriceReport(client, { dari: period.dari, sampai: period.sampai });
    expect(recapCalls).toEqual([report.entries.map(row => row.resultId)]);
    expect(report.recap.groups).toHaveLength(1);
    expect(report.recap.groups[0]).toMatchObject({ branch: "Satu", warehouse: "VET", documents: 3, withoutSnapshot: 1, corrected: 1, plusCount: 1, minusCount: 3,
      modal: { plus: "100", minus: "-250.5", net: "-150.5", unavailable: 0 }, jual: { plus: "140", minus: "-80", net: "60" }, gap: "210.5" });
    expect(report.recap.total).toMatchObject({ documents: 3, modal: { net: "-150.5" }, jual: { net: "60" } });
    expect(report.recap.methods).toEqual(["fifo"]);
  });

  it("marks HPP unavailable when a document lacks journaled HPP, and reads nothing for an empty period", async () => {
    const missing = await loadOpnamePriceReport(fixture({ recap: ids => ids.map(id => recapRow(id, { method: "moving_average", modal_missing: 1 })) }).client, { dari: period.dari, sampai: period.sampai });
    expect(missing.recap.total.modal).toEqual({ plus: null, minus: null, net: null, unavailable: 1 });
    expect(missing.recap.total.gap).toBeNull();
    expect(missing.recap.methods).toEqual(["moving_average"]);
    const empty = fixture({ resultCount: 0 });
    const none = await loadOpnamePriceReport(empty.client, { dari: period.dari, sampai: period.sampai });
    expect(empty.recapCalls).toEqual([]);
    expect(none.recap).toMatchObject({ groups: [], methods: [], total: { documents: 0 } });
  });

  it("fails closed when the recap is denied, incomplete or malformed", async () => {
    await expect(loadOpnamePriceReport(fixture({ recapError: true }).client, period)).rejects.toMatchObject({ status: 403 });
    await expect(loadOpnamePriceReport(fixture({ recap: () => [] }).client, period)).rejects.toThrow("tidak lengkap");
    await expect(loadOpnamePriceReport(fixture({ recap: ids => ids.map(id => recapRow(id, { plus_modal: "abc" })) }).client, period)).rejects.toThrow();
    await expect(loadOpnamePriceReport(fixture({ recap: ids => [...ids, ...ids].map(id => recapRow(id)) }).client, period)).rejects.toThrow();
  });

  it("labels HPP by costing method instead of a fixed FIFO label", () => {
    expect(methodLabel("fifo")).toBe("FIFO");
    expect(methodLabel("moving_average")).toBe("average");
    expect(hppLabel(["moving_average"])).toBe("HPP average");
    expect(hppLabel(["fifo", "moving_average", "fifo"])).toBe("HPP FIFO/average");
    expect(hppLabel([])).toBe("HPP");
    expect(selisihJualHpp("140", "-100")).toBe("240");
    expect(selisihJualHpp("140", null)).toBeNull();
  });

  it("accepts average snapshots carrying the journaled HPP", async () => {
    const average = { ...snapshot, method: "moving_average", rows: snapshot.rows.map(row => ({ ...row, sumber_modal: "HPP average selisih keluar per unit" })) };
    const report = await loadOpnamePriceReport(fixture({ snapshot: average }).client, period);
    expect(report.method).toBe("moving_average");
    expect(report.modal).toMatchObject({ plus: "100", minus: "-200", unavailable: 0 });
  });

  it("downloads the period recap without choosing a document (CSV and Excel)", async () => {
    fixture({ resultCount: 2, recap: ids => ids.map(id => recapRow(id, { method: "moving_average" })) });
    const csv = await GET(new Request("https://example.test/laporan/hasil-opname/unduh?dari=2026-10-01&sampai=2026-10-31&format=csv"));
    expect(csv.status).toBe(200);
    expect(csv.headers.get("Content-Disposition")).toContain("rekap-hasil-opname-2026-10-01-2026-10-31.csv");
    const body = await csv.text();
    expect(body).toContain("Rekap periode"); expect(body).toContain("Lebih (HPP average)"); expect(body).not.toContain("I05-A");
    const excel = await GET(new Request("https://example.test/laporan/hasil-opname/unduh?dari=2026-10-01&sampai=2026-10-31&format=xlsx"));
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(await excel.arrayBuffer()) as never);
    expect(workbook.getWorksheet("Hasil opname")).toBeUndefined();
    const total = workbook.getWorksheet("Rekap periode")!.getRow(3).values as unknown[];
    expect(total.slice(1)).toEqual(["Total", "", 2, 0, 0, 2, 200, 280, 2, -400, 0, -200, 280, 480]);
    const bad = await GET(new Request("https://example.test/laporan/hasil-opname/unduh?dari=2026-10-01&sampai=2026-10-31&format=pdf"));
    expect(bad.status).toBe(400);
  });

  it("does not expose the period recap to roles outside OWNER/FINANCE", async () => {
    const { records } = fixture({ role: "ADMIN" });
    const response = await GET(new Request("https://example.test/laporan/hasil-opname/unduh?dari=2026-10-01&sampai=2026-10-31&format=csv"));
    expect(response.status).toBe(403);
    expect(records.some(row => row.table === "opname_results")).toBe(false);
  });
});

describe("SO-KURANG-TANPA-HPP: baris kurang HPP 0 di laporan harga dan unduhan", () => {
  const SUMBER = "Tanpa harga modal (HPP 0) - lolos sementara";
  const zeroSnapshot = { ...snapshot, rows: [{ ...snapshot.rows[0], hpp_selisih_keluar: "0", modal_satuan: "0", nilai_selisih_modal: "0", sumber_modal: SUMBER, sumber_nilai_modal: SUMBER }, snapshot.rows[1]] };
  it("barisKurangTanpaHarga memilih hanya baris kurang dengan sumber 'Tanpa harga modal'", async () => {
    fixture({ snapshot: zeroSnapshot });
    const report = await loadOpnamePriceReport(state.client as SupabaseClient, period);
    expect(barisKurangTanpaHarga(report.rows).map((r) => r.code)).toEqual(["I05-A"]);
    fixture();
    expect(barisKurangTanpaHarga((await loadOpnamePriceReport(state.client as SupabaseClient, period)).rows)).toEqual([]);
  });
  it("CSV dan Excel: kolom Sumber HPP memuat teks 'lolos sementara' dan ringkasan menyebut barangnya; dokumen berharga menulis 'Tidak ada'", async () => {
    fixture({ snapshot: zeroSnapshot });
    const query = `dari=2026-10-01&sampai=2026-10-31&order=${ORDER}&arah=kurang`;
    const csv = await (await GET(new Request(`https://example.test/laporan/hasil-opname/unduh?${query}&format=csv`))).text();
    expect(csv).toContain(SUMBER); expect(csv).toContain("Barang kurang tanpa harga modal (nilai Rp 0, lolos sementara)"); expect(csv).toContain("I05-A) 2 PCS");
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(Buffer.from(await (await GET(new Request(`https://example.test/laporan/hasil-opname/unduh?${query}&format=xlsx`))).arrayBuffer()) as never);
    const sheet = book.getWorksheet("Hasil opname")!;
    const header = (sheet.getRow(1).values as unknown[]).slice(1);
    expect((sheet.getRow(2).values as unknown[]).slice(1)[header.indexOf("Sumber HPP FIFO")]).toBe(SUMBER);
    fixture();
    expect(await (await GET(new Request(`https://example.test/laporan/hasil-opname/unduh?${query}&format=csv`))).text()).toMatch(/Barang kurang tanpa harga modal \(nilai Rp 0, lolos sementara\)[^\n]*Tidak ada/);
  });
});
