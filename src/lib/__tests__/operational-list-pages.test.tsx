import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]>, failedTable: "", calls: [] as { table: string; orders: string[]; filters: [string, unknown][]; range?: [number, number] }[],
  rpcCalls: [] as { name: string; args: Record<string, unknown> }[], jumlahOverride: undefined as number | undefined,
  cabangAktif: null as string | null, ubahJawaban: null as null | ((data: Record<string, unknown>) => unknown) }));
vi.stubGlobal("React", React);
type Baris = Record<string, unknown> & { pets?: { name?: string }; customers?: { name?: string; phone?: string }; inpatient_records?: { discharged_at: string | null }[] };
// Tiruan RPC daftar_rekam_medis_halaman: saringan yang sama dengan SQL (pet, cabang + impor, rawat-jalan, cari), satu halaman.
function halamanRekamMedis(args: Record<string, unknown>) {
  const semua = (fixture.tables.visits ?? []) as Baris[];
  const lingkup = semua.filter((r) => (!args.p_pet || r.pet_id === args.p_pet)
    && (!args.p_cabang || r.branch_id === args.p_cabang || (r.branch_id == null && !!r.legacy_source_key)));
  const cari = typeof args.p_cari === "string" ? args.p_cari.trim().toLowerCase() : "";
  const saring = lingkup.filter((r) => (args.p_tampilan === "semua" || !(r.inpatient_records ?? []).some((i) => i.discharged_at == null))
    && (!cari || [r.pets?.name, r.customers?.name, r.customers?.phone].some((t) => String(t ?? "").toLowerCase().includes(cari))));
  const offset = args.p_offset as number, batas = args.p_batas as number;
  const data: Record<string, unknown> = {
    jumlah: fixture.jumlahOverride ?? saring.length,
    ringkasan: { riwayat: lingkup.length, hewan: new Set(lingkup.map((r) => r.pet_id)).size, impor: lingkup.filter((r) => r.legacy_source_key).length },
    batas, offset, baris: saring.slice(offset, offset + batas),
  };
  return fixture.ubahJawaban ? fixture.ubahJawaban(data) : data;
}
vi.mock("@/lib/supabase/server", () => {
  const client = () => ({
  auth: { getUser: async () => ({ data: { user: { id: "owner" } } }) },
  async rpc(name: string, args: Record<string, unknown>) {
    fixture.rpcCalls.push({ name, args });
    if (name !== "daftar_rekam_medis_halaman") return { data: false, error: null };
    if (fixture.failedTable === "visits") return { data: null, error: { message: "private DB detail" } };
    return { data: halamanRekamMedis(args), error: null };
  },
  from(table: string) {
    const call = { table, orders: [] as string[], filters: [] as [string, unknown][], range: undefined as [number, number] | undefined };
    fixture.calls.push(call);
    let counted = false;
    let head = false;
    let orFilter = "";
    let limit = 1000;
    const query = {
      select(_fields: string, opts?: { count: string; head?: boolean }) { counted = opts?.count === "exact"; head = !!opts?.head; return query; },
      // Cukup untuk filter nama dari filterCariPelanggan: name.ilike."*kata*".
      or(filter: string) { orFilter = filter; return query; },
      in(field: string, values: unknown[]) { call.filters.push([field, { in: values }]); return query; },
      order(field: string) { call.orders.push(field); return query; },
      eq(field: string, value: unknown) { call.filters.push([field, value]); return query; },
      limit(value: number) { limit = value; return query; },
      range(from: number, to: number) { call.range = [from, to]; return query; },
      maybeSingle: async () => ({ data: { role: "OWNER" }, error: null }),
      then(resolve: (v: unknown) => void) {
        const kata = /name\.ilike\."\*(.*?)\*"/.exec(orFilter)?.[1]?.toLowerCase();
        const source = (fixture.tables[table] ?? []).filter((r) => call.filters.every(([key, value]) =>
          value && typeof value === "object" && "in" in value ? (value.in as unknown[]).includes(r[key]) : r[key] === value)
          && (!kata || String(r.name ?? "").toLowerCase().includes(kata)));
        const [from, to] = call.range ?? [0, limit - 1];
        return Promise.resolve({ data: fixture.failedTable === table ? null : head ? null : source.slice(from, to + 1), count: counted ? source.length : null, error: fixture.failedTable === table ? { message: "private DB detail" } : null }).then(resolve);
      },
    };
    return query;
  },
  });
  return { createClient: async () => client(), createClientLintasCabang: async () => ({ client: client(), cabangAktif: fixture.cabangAktif }), createClientRekamMedis: async () => ({ client: client(), cabangAktif: fixture.cabangAktif }) };
});
vi.mock("next/link", () => ({ default: ({ children, href, ...props }: React.PropsWithChildren<{ href: string }>) => <a href={href} {...props}>{children}</a> }));
vi.mock("../../app/(app)/pos/stok/ResetSimulasiForm", () => ({ ResetSimulasiForm: () => null }));
import CustomersPage from "../../app/(app)/crm/pelanggan/page";
import MedicalPage from "../../app/(app)/klinik/rekam-medis/page";
import StockPage from "../../app/(app)/pos/stok/page";

function customerProps(node: React.ReactNode): { customers: { id: string }[] } | null {
  if (!React.isValidElement<{ customers?: { id: string }[]; children?: React.ReactNode }>(node)) return null;
  if (node.props.customers) return node.props as { customers: { id: string }[] };
  for (const child of React.Children.toArray(node.props.children)) { const found = customerProps(child); if (found) return found; }
  return null;
}
const tableRows = (html: string) => (html.match(/<tbody>[\s\S]*?<\/tbody>/)?.[0].match(/<tr/g) ?? []).length;

beforeEach(() => {
  fixture.calls = [];
  fixture.rpcCalls = [];
  fixture.jumlahOverride = undefined;
  fixture.cabangAktif = null;
  fixture.ubahJawaban = null;
  fixture.failedTable = "";
  fixture.tables = {
    customers: Array.from({ length: 1200 }, (_, i) => ({ id: `customer-${i}`, name: `Owner ${i}`, phone: `08${i}`, pets: [] })),
    customer_categories: [], customer_review_statuses: [],
    warehouses: [{ id: "wh-a", code: "WH-A", name: "Warehouse A", is_active: true }],
    visits: Array.from({ length: 350 }, (_, i) => ({ id: `visit-${i}`, pet_id: "pet-a", created_at: "2020-01-01T00:00:00Z", pets: { name: `Pet ${i}` }, customers: { name: `Owner ${i}`, phone: `08${i}` }, branches: { code: "A" }, medical_records: { diagnosis: "Fictional" } })),
    stock: Array.from({ length: 1200 }, (_, i) => ({ id: `stock-${i}`, warehouse_id: "wh-a", item_id: `item-${i}`, qty: 1, warehouses: { code: "WH-A" }, items: { id: `item-${i}`, code: `SKU-${i}`, name: `Item ${i}`, unit: "pcs" } })),
  };
});

describe("complete operational page sources", () => {
  it.each([
    ["customers", CustomersPage], ["visits", MedicalPage], ["stock", StockPage], ["warehouses", StockPage],
  ] as const)("shows an alert instead of empty data when %s source fails", async (table, page) => {
    fixture.failedTable = table;
    const html = renderToStaticMarkup(await page({ searchParams: Promise.resolve({}) }));
    expect(html).toContain('role="alert"');
    expect(html).not.toContain("private DB detail");
    expect(html).not.toContain("<table");
  });
  it("routes active inpatient out of default list but keeps explicit full/patient history", async () => {
    fixture.tables.visits=[{...fixture.tables.visits[0],inpatient_records:[{created_at:"2026-11-03",discharged_at:null,condition_status:"stabil"}]}];
    const normal=renderToStaticMarkup(await MedicalPage({searchParams:Promise.resolve({kelompok:"kunjungan"})}));
    expect(normal).not.toContain('href="/klinik/rekam-medis/visit-0"');
    const full=renderToStaticMarkup(await MedicalPage({searchParams:Promise.resolve({tampilan:"semua",kelompok:"kunjungan"})}));
    expect(full).toContain('href="/klinik/rekam-medis/visit-0"');
    const patient=renderToStaticMarkup(await MedicalPage({searchParams:Promise.resolve({pet:"pet-a"})}));
    expect(patient).toContain('href="/klinik/rekam-medis/visit-0"');
  });
  it("loads one 50-row page of customers with database-wide totals instead of every customer", async () => {
    const page = await CustomersPage({ searchParams: Promise.resolve({}) });
    const props = customerProps(page) as unknown as { customers: { id: string }[]; total: number; stats: { total: number }; halaman: { page: number; totalPages: number } };
    expect(props.customers).toHaveLength(50);
    expect(props.total).toBe(1200);
    expect(props.stats.total).toBe(1200);
    expect(props.halaman).toMatchObject({ page: 1, totalPages: 24 });
    const listCalls = fixture.calls.filter((c) => c.table === "customers" && c.range);
    expect(listCalls.every((c) => c.orders.at(-1) === "id" && c.range![1] - c.range![0] < 50)).toBe(true);
  });
  it("pages and searches customers on the server", async () => {
    const third = customerProps(await CustomersPage({ searchParams: Promise.resolve({ hal: "3" }) })) as unknown as { customers: { id: string }[]; halaman: { from: number } };
    expect(third.halaman.from).toBe(100);
    expect(third.customers[0].id).toBe("customer-100");
    const found = customerProps(await CustomersPage({ searchParams: Promise.resolve({ cari: "Owner 1199" }) })) as unknown as { customers: { id: string }[]; total: number; stats: { total: number } };
    expect(found.customers.map((c) => c.id)).toEqual(["customer-1199"]);
    expect(found.total).toBe(1);
    expect(found.stats.total).toBe(1200);
  });
  it("searches medical history on the server (one page request) and preserves pet scope", async () => {
    const html = renderToStaticMarkup(await MedicalPage({ searchParams: Promise.resolve({ q: " Pet 349 ", pet: "pet-a" }) }));
    expect(html).toContain("Pet 349");
    expect(html).toContain("350");
    expect(html).toContain("1 riwayat ditemukan.");
    expect(tableRows(html)).toBe(1);
    expect(fixture.calls.filter((c) => c.table === "visits")).toHaveLength(0);
    expect(fixture.rpcCalls).toEqual([{ name: "daftar_rekam_medis_halaman",
      args: { p_cabang: null, p_cari: "Pet 349", p_tampilan: "semua", p_pet: "pet-a", p_batas: 50, p_offset: 0 } }]);
  });
  it("asks the server for exactly one 50-row page (no full-list read, no 10.000-row cap)", async () => {
    fixture.tables.visits = Array.from({ length: 12_000 }, (_, i) => ({ ...fixture.tables.visits[0], id: `visit-${i}`, pet_id: `pet-${i}` }));
    const html = renderToStaticMarkup(await MedicalPage({ searchParams: Promise.resolve({ tampilan: "semua", hal: "240", kelompok: "kunjungan" }) }));
    expect(fixture.rpcCalls.map((c) => c.args)).toEqual([{ p_cabang: null, p_cari: null, p_tampilan: "semua", p_pet: null, p_batas: 50, p_offset: 11_950 }]);
    expect(tableRows(html)).toBe(50);
    expect(html).toContain('href="/klinik/rekam-medis/visit-11999"');
    expect(html).toMatch(/RIWAYAT TERSIMPAN<\/div><div[^>]*>12000</);
    expect(html).not.toContain('role="alert"');
  });
  it("re-reads page 1 when the requested page is beyond the end", async () => {
    const html = renderToStaticMarkup(await MedicalPage({ searchParams: Promise.resolve({ tampilan: "semua", hal: "99", kelompok: "kunjungan" }) }));
    expect(fixture.rpcCalls.map((c) => c.args.p_offset)).toEqual([4900, 0]);
    expect(tableRows(html)).toBe(50);
    expect(html).toContain('href="/klinik/rekam-medis/visit-0"');
  });
  type Ubah = (d: Record<string, unknown>) => unknown;
  const baris = (d: Record<string, unknown>) => d.baris as Record<string, unknown>[];
  it.each<[string, () => void]>([
    ["a total that does not match the page length", () => { fixture.jumlahOverride = 351; }],
    ["a page for another offset", () => { fixture.ubahJawaban = ((d) => ({ ...d, offset: 50 })) as Ubah; }],
    ["a different page size", () => { fixture.ubahJawaban = ((d) => ({ ...d, batas: 200 })) as Ubah; }],
    ["missing summary", () => { fixture.ubahJawaban = ((d) => ({ ...d, ringkasan: null })) as Ubah; }],
    ["a summary smaller than the total", () => { fixture.ubahJawaban = ((d) => ({ ...d, ringkasan: { riwayat: 1, hewan: 1, impor: 0 } })) as Ubah; }],
    ["a duplicated row", () => { fixture.ubahJawaban = ((d) => ({ ...d, baris: [...baris(d).slice(0, 49), baris(d)[0]] })) as Ubah; }],
    ["a row without id", () => { fixture.ubahJawaban = ((d) => ({ ...d, baris: [{ ...baris(d)[0], id: "" }, ...baris(d).slice(1)] })) as Ubah; }],
    ["a non-object answer", () => { fixture.ubahJawaban = () => []; }],
  ])("fails closed (alert, never an empty or partial list) on %s", async (_label, setup) => {
    setup();
    const html = renderToStaticMarkup(await MedicalPage({ searchParams: Promise.resolve({ tampilan: "semua", kelompok: "kunjungan" }) }));
    expect(html).toContain("Rekam medis belum dapat dimuat lengkap");
    expect(html).not.toContain("<table");
    expect(html).not.toContain("Belum ada rekam medis");
  });
  it("refuses an over-long search before calling the server", async () => {
    const html = renderToStaticMarkup(await MedicalPage({ searchParams: Promise.resolve({ q: "x".repeat(101) }) }));
    expect(html).toContain("Kata cari terlalu panjang");
    expect(fixture.rpcCalls).toHaveLength(0);
  });
  it("counts distinct animal IDs from the server summary rather than visit names", async () => {
    const html = renderToStaticMarkup(await MedicalPage({ searchParams: Promise.resolve({ kelompok: "kunjungan" }) }));
    expect(html).toMatch(/HEWAN TERCATAT<\/div><div[^>]*>1<\/div>/);
  });
  it("renders medical 50-row pages with q and pet preserved", async () => {
    const html = renderToStaticMarkup(await MedicalPage({ searchParams: Promise.resolve({ q: "Pet", pet: "pet-a", hal: "7" }) }));
    expect(tableRows(html)).toBe(50);
    expect(html).toContain("Pet 349");
    expect(html).not.toContain("Pet 0</div>");
    expect(html).toMatch(/q=Pet(?:&amp;|&)pet=pet-a(?:&amp;|&)tampilan=semua(?:&amp;|&)kelompok=kunjungan(?:&amp;|&)hal=6/);
    expect(fixture.rpcCalls.map((c) => c.args.p_offset)).toEqual([300]);
  });
  it("active branch, default (Andri 28 Nov 2026): ALL branches are listed, p_cabang null, each row labelled with its branch", async () => {
    fixture.cabangAktif = "branch-a";
    fixture.tables.visits = [
      { ...fixture.tables.visits[0], id: "visit-cabang", branch_id: "branch-a", created_at: "2026-02-01T00:00:00Z" },
      { ...fixture.tables.visits[1], id: "visit-impor", branch_id: null, branches: null, legacy_source_key: "impor::1", created_at: "2025-02-01T00:00:00Z" },
      { ...fixture.tables.visits[2], id: "visit-lain", branch_id: "branch-b", branches: { code: "B" } },
    ];
    const html = renderToStaticMarkup(await MedicalPage({ searchParams: Promise.resolve({ kelompok: "kunjungan" }) }));
    expect(fixture.rpcCalls[0].args.p_cabang).toBeNull();
    for (const id of ["visit-cabang", "visit-impor", "visit-lain"]) expect(html).toContain(`href="/klinik/rekam-medis/${id}"`);
    expect(html).toContain("Riwayat pemeriksaan semua cabang klinik");
    expect(html).toContain('aria-current="page" title="Rekam medis dari semua cabang klinik">Semua cabang</a>');
    expect(html).toMatch(/href="\/klinik\/rekam-medis\?[^"]*cabang=aktif"[^>]*>Cabang aktif saja</);
  });
  it("active branch + ?cabang=aktif: sends the branch to the server and labels branchless imports instead of hiding them", async () => {
    fixture.cabangAktif = "branch-a";
    fixture.tables.visits = [
      { ...fixture.tables.visits[0], id: "visit-cabang", branch_id: "branch-a", created_at: "2026-02-01T00:00:00Z" },
      { ...fixture.tables.visits[1], id: "visit-impor", branch_id: null, branches: null, legacy_source_key: "impor::1", created_at: "2025-02-01T00:00:00Z" },
      { ...fixture.tables.visits[2], id: "visit-lain", branch_id: "branch-b", branches: { code: "B" } },
    ];
    const html = renderToStaticMarkup(await MedicalPage({ searchParams: Promise.resolve({ kelompok: "kunjungan", cabang: "aktif" }) }));
    expect(fixture.rpcCalls[0].args.p_cabang).toBe("branch-a");
    expect(html).toContain("Riwayat pemeriksaan cabang aktif + riwayat impor (semua cabang)");
    // Pilihan cabang ikut di pencarian dan paginasi.
    expect(html).toContain('<input type="hidden" name="cabang" value="aktif"/>');
    expect(html).toContain('href="/klinik/rekam-medis/visit-cabang"');
    expect(html).toContain('href="/klinik/rekam-medis/visit-impor"');
    expect(html).not.toContain('href="/klinik/rekam-medis/visit-lain"');
    expect(html).toContain("Riwayat impor (semua cabang)");
    expect(html).toContain(">Impor</span>");
    expect(html).toContain("ikut tampil di setiap cabang");
    expect(html).toMatch(/HASIL IMPORT<\/div><div[^>]*>1</);
  });
  it("renders only selected warehouse page 24 while preserving truthful total and stable ordering", async () => {
    const html = renderToStaticMarkup(await StockPage({ searchParams: Promise.resolve({ wh: "wh-a", hal: "24" }) }));
    expect(tableRows(html)).toBe(50);
    expect(html).toContain("SKU-1199");
    expect(html).not.toContain("SKU-0</td>");
    expect(html).toContain("1200");
    const calls = fixture.calls.filter((c) => c.table === "stock");
    expect(calls.every((c) => c.orders.join(",") === "updated_at,id" && c.filters.some(([k, v]) => k === "warehouse_id" && v === "wh-a"))).toBe(true);
  });
  it("keeps all matrix quantities while rendering page 24 and preserving matrix mode", async () => {
    const html = renderToStaticMarkup(await StockPage({ searchParams: Promise.resolve({ wh: "all", hal: "24" }) }));
    expect(tableRows(html)).toBe(50);
    expect(html).toContain("1200 barang");
    expect(html).toMatch(/wh=all(?:&amp;|&)hal=23/);
    expect(fixture.calls.filter((c) => c.table === "stock").every((c) => c.orders.at(-1) === "id")).toBe(true);
  });
});
