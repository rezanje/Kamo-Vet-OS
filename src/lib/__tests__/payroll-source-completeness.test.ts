import { expect, it, vi } from "vitest";

const komisi = vi.hoisted(() => ({ baris: [] as unknown[], barisHitung: [] as unknown[] }));
vi.mock("../komisi-data", () => ({ komisiPeriode: async () => ({ hasil: [], baris: komisi.baris, barisHitung: komisi.barisHitung }) }));
import { kumpulkanDataGaji } from "../payroll-data";

const rules = {
  id: true, telat_mulai_menit: 1, telat_blok_menit: 5, telat_nominal_per_blok: 0,
  telat_maks: 0, bolos_per_hari: 0, lembur_per_jam: 0,
};

function fixture(fail = "", truncate = "", extra: Record<string, Record<string, unknown>[]> = {}) {
  const reads: { table: string; from: number }[] = [];
  const tables: Record<string, Record<string, unknown>[]> = {
    payroll_settings: [rules],
    employees: [{ id: "employee", nama: "Fictional", jabatan: "Dokter", status: "Aktif" }],
    employee_base_salaries: [{ employee_id: "employee", gaji_pokok: 1000 }],
    employee_schedules: [{ id: "schedule", employee_id: "employee", tanggal: "2026-10-01", work_shifts: { is_libur: false, jam_masuk: "08:00" } }],
    attendance: [{ id: "attendance", employee_id: "employee", tanggal: "2026-10-01", jam_masuk: "08:00" }],
    leave_requests: Array.from({ length: 501 }, (_, i) => ({ id: `leave-${i}`, employee_id: "employee", tanggal_mulai: "2026-10-02", tanggal_selesai: "2026-10-02", status: "Disetujui" })),
    overtime_requests: [],
    employee_salary_components: [{ id: "component", employee_id: "employee", nominal: null, salary_components: { tipe: "tunjangan", nominal: 500, is_active: true } }],
    cash_advances: [], reimbursements: [],
    ...extra,
  };
  const client = { from(table: string) {
    let rows = tables[table] ?? [];
    const q = {
      select: () => q,
      eq: (key: string, value: unknown) => { rows = rows.filter(row => row[key] === value); return q; },
      in: (key: string, values: string[]) => { rows = rows.filter(row => values.includes(String(row[key]))); return q; },
      gte: (key: string, value: string) => { rows = rows.filter(row => String(row[key]) >= value); return q; },
      lte: (key: string, value: string) => { rows = rows.filter(row => String(row[key]) <= value); return q; },
      then: (resolve: (value: unknown) => unknown) => resolve({ data: rows, error: table === fail ? { message: "fixture error" } : null }),
      is: (key: string, value: null) => { rows = rows.filter(row => row[key] == value); return q; },
      order: (key: string) => { rows = [...rows].sort((a, b) => String(a[key]).localeCompare(String(b[key]))); return q; },
      maybeSingle: async () => ({ data: rows[0] ?? null, error: table === fail ? { message: "fixture error" } : null }),
      range: async (from: number, to: number) => {
        reads.push({ table, from });
        return { data: table === truncate ? [] : rows.slice(from, to + 1), count: rows.length,
          error: table === fail ? { message: "fixture error" } : null };
      },
    };
    return q;
  } };
  return { client, reads };
}

it("reads all source pages and includes configured pay without a 500-row cutoff", async () => {
  const { client, reads } = fixture();
  const [result] = await kumpulkanDataGaji(client, "2026-10");
  expect(result.rincian.tunjangan).toBe(500);
  expect(result.rincian.total).toBe(1500);
  expect(reads.filter(read => read.table === "leave_requests").map(read => read.from)).toEqual([0, 500]);
});

it.each(["employees", "employee_schedules", "attendance", "leave_requests", "overtime_requests", "employee_salary_components", "cash_advances", "reimbursements"])("blocks payroll when %s fails", async table => {
  await expect(kumpulkanDataGaji(fixture(table).client, "2026-10")).rejects.toThrow("belum dapat dimuat lengkap");
});

it("blocks payroll when a source returns fewer rows than its verified count", async () => {
  await expect(kumpulkanDataGaji(fixture("", "employee_salary_components").client, "2026-10"))
    .rejects.toThrow("belum dimuat lengkap");
});

it("H02: applies the linked payslip template and an explicit employee exception", async () => {
  const master = (nama: string, nominal: number) => ({ nama, tipe: "tunjangan", nominal, is_active: true, calculation_basis: "fixed", sales_source: "semua", sales_scope: "employee", rate_percent: 0 });
  const { client } = fixture("", "", {
    employee_salary_components: [{ id: "esc", employee_id: "employee", component_id: "meal", nominal: 300, rate_percent_override: null, salary_components: master("Makan", 100) }],
    employee_payslip_templates: [{ id: "link", employee_id: "employee", template_id: "groomer" }],
    payslip_template_components: [
      { id: "t1", template_id: "groomer", component_id: "meal", nominal: 200, rate_percent: null, salary_components: master("Makan", 100) },
      { id: "t2", template_id: "groomer", component_id: "transport", nominal: null, rate_percent: null, salary_components: master("Transport", 50) },
    ],
  });
  const [result] = await kumpulkanDataGaji(client, "2026-10");
  expect(result.rincian.tunjangan).toBe(350);
  expect(result.componentBreakdown.map(c => [c.name, c.amount, c.origin])).toEqual([["Makan", 300, "pengecualian"], ["Transport", 50, "template"]]);
});

it("H03: employee-scope turnover credits a two-performer service like commission does (per-actor rows)", async () => {
  const line = { tanggal: "2026-10-05", sumber: "klinik", branchId: "b", itemId: "jasa", kategoriIds: [], laba: null };
  // Source row: one revenue line, no single owner. Calculation rows: the saved split policy.
  komisi.baris = [{ ...line, employeeId: null, qty: 1, omzet: 100_000, commissionPolicy: "split" }];
  komisi.barisHitung = [{ ...line, employeeId: "employee", qty: 0.6, omzet: 60_000 }, { ...line, employeeId: "nurse", qty: 0.4, omzet: 40_000 }];
  const turnover = { nama: "Omzet", tipe: "tunjangan", nominal: 0, is_active: true, calculation_basis: "net_turnover", sales_source: "klinik", sales_scope: "employee", rate_percent: 10 };
  const { client } = fixture("", "", {
    employee_salary_components: [{ id: "esc", employee_id: "employee", component_id: "omzet", nominal: null, rate_percent_override: null, salary_components: turnover }],
  });
  try {
    const [result] = await kumpulkanDataGaji(client, "2026-10");
    expect(result.componentBreakdown).toEqual([expect.objectContaining({ basis: 60_000, amount: 6_000 })]);
  } finally { komisi.baris = []; komisi.barisHitung = []; }
});

it("insentif dokter periode ini masuk slip sebagai satu baris tunjangan dan menambah total", async () => {
  const { client } = fixture();
  const insentif = new Map([["employee", { employeeId: "employee", nama: "Fictional", kategori: "X" as const, persen: 0.105, omset: 2_000_000, total: 210_000 }]]);
  const [result] = await kumpulkanDataGaji(client, "2026-10", new Map(), insentif);
  expect(result.rincian.tunjangan).toBe(500 + 210_000);
  expect(result.rincian.total).toBe(1500 + 210_000);
  expect(result.insentifDokter).toBe(210_000);
  expect(result.componentBreakdown.at(-1)).toEqual(expect.objectContaining({
    name: "Insentif dokter (kategori X · 10,5% omset)", type: "tunjangan", amount: 210_000, source: "insentif_dokter",
  }));
});

it("tanpa insentif dokter slip tidak mendapat baris insentif", async () => {
  const [result] = await kumpulkanDataGaji(fixture().client, "2026-10", new Map(), new Map());
  expect(result.insentifDokter).toBe(0);
  expect(result.componentBreakdown.some(c => c.source === "insentif_dokter")).toBe(false);
});

it("default aman di slip: insentif minus tidak memotong total gaji", async () => {
  const insentif = new Map([["employee", { employeeId: "employee", nama: "Fictional", kategori: "A" as const, persen: 0, omset: null, total: -20_000 }]]);
  const [result] = await kumpulkanDataGaji(fixture().client, "2026-10", new Map(), insentif);
  expect(result.rincian.total).toBe(1500);
  expect(result.insentifDokter).toBe(0);
  expect(result.insentifMinus).toBe(-20_000);
});
