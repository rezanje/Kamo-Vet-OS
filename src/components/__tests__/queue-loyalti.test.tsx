import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { roundTripClient, type Call, type Reply } from "@/lib/__tests__/helpers/round-trip-client";

// Grooming Loyalti di Antrian klinik (Andri 8 Des 2026: "di daftar pasien tidak muncul apa-apa").
// Lencana kecil HANYA untuk pemilik dengan voucher gratis atau tinggal 1 grooming; dibaca dengan SATU RPC untuk semua baris yang tampil.
const s = vi.hoisted(() => ({
  rt: null as null | ReturnType<typeof import("@/lib/__tests__/helpers/round-trip-client").roundTripClient>,
  rows: [] as Record<string, unknown>[],
  role: "STAFF",
  lencana: {} as Record<string, unknown>,
  rpcError: null as null | { code?: string; message: string },
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => s.rt!.client }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); } }));
vi.mock("@/lib/operational-branch", () => ({ resolveOperationalBranch: async () => null, availableOperationalBranches: async () => [] }));
vi.mock("@/lib/operational-branch-server", () => ({ requireOperationalBranch: async () => ({ id: "branch-a", name: "Cimanggis" }) }));
vi.mock("@/app/(app)/klinik/antrian/LiveRefresh", () => ({ LiveRefresh: () => null }));
vi.mock("@/lib/tanggal", async (original) => ({ ...await original<typeof import("@/lib/tanggal")>(), hariIniWIB: () => "2026-12-08" }));
import Page from "@/app/(app)/klinik/antrian/page";

const A = "a0000000-0000-4000-8000-000000000001";
const B = "b0000000-0000-4000-8000-000000000002";
const C = "c0000000-0000-4000-8000-000000000003";

function visit(id: string, customerId: string | null, createdAt: string, extra: Record<string, unknown> = {}) {
  return {
    id, customer_id: customerId, status: "Menunggu", created_at: createdAt, branch_id: "branch-a", poli: "Grooming", dokter: null, keluhan: null,
    queue_number: `Q-${id}`, called_at: null, checked_in_at: null, service_started_at: null, service_finished_at: null, checked_out_at: null,
    pets: { name: `Pet ${id}`, species: "Kucing", breed: null, dob: null, photo_url: null },
    customers: { name: `Pemilik ${id}`, phone: "0811000" + id.length, customer_review_statuses: null },
    branches: { code: "VET_CMGG" }, inpatient_records: [], ...extra,
  };
}

function apply(call: Call): Reply {
  if (call.kind === "rpc" && call.name === "loyalti_grooming_lencana") {
    return s.rpcError ? { data: null, error: s.rpcError } : { data: s.lencana };
  }
  if (call.name === "profiles") return call.ops.some(([op]) => op === "in") ? { data: [{ id: "u1", full_name: "Pengarsip" }] } : { data: { role: s.role, is_active: true } };
  if (call.name !== "visits") return { data: [] };
  const time = (v: unknown) => Date.parse(String(v));
  return { data: s.rows.filter((row) => call.ops.every(([op, args]) => {
    const [column, value] = args as [string, unknown];
    switch (op) {
      case "in": return (value as unknown[]).includes(row[column]);
      case "eq": return row[column] === value;
      case "neq": return row[column] !== value;
      case "gte": return time(row[column]) >= time(value);
      case "lt": return time(row[column]) < time(value);
      default: return true;
    }
  })) };
}
const lencanaCalls = () => s.rt!.calls.filter((c) => c.kind === "rpc" && c.name === "loyalti_grooming_lencana");
async function render(params: Record<string, string> = {}) {
  s.rt = roundTripClient(apply, { userId: "staff-pagi" });
  return renderToStaticMarkup(await Page({ searchParams: Promise.resolve(params) }));
}
const badge = (html: string) => html.match(/data-testid="lencana-grooming-loyalti" data-lencana="(voucher|satu)"/g) ?? [];

beforeEach(() => {
  s.role = "STAFF"; s.lencana = {}; s.rpcError = null;
  s.rows = [
    visit("v1", A, "2026-12-08T02:00:00Z"),
    visit("v2", B, "2026-12-08T02:10:00Z"),
    visit("v3", C, "2026-12-08T02:20:00Z"),
    visit("v4", A, "2026-12-08T02:30:00Z"),   // pemilik A membawa hewan kedua
    visit("v5", null, "2026-12-08T02:40:00Z"),
    visit("lama", B, "2026-12-07T05:00:00Z"),   // sisa hari sebelumnya, belum selesai
  ];
});

it("lencana hanya pada pemilik dengan voucher / tinggal 1 grooming; pemilik lain tanpa lencana; teks tanpa kode", async () => {
  s.lencana = { [A]: "voucher", [B]: "satu" };
  const html = await render();
  expect(html).toContain("Voucher grooming gratis");
  expect(html).toContain("1 grooming lagi \u2192 voucher");
  // A: v1 + v4 (dua baris), B: v2 + baris sisa kemarin; C dan tanpa pelanggan: tidak ada
  expect(badge(html)).toHaveLength(4);
  expect(html).not.toContain("LYL-");
  // nomor HP tetap seperti sebelumnya (sudah ada di layar ini), tidak ada tambahan kolom nomor
  expect(html.match(/0811000/g)?.length).toBe(6);
});

it("SATU RPC untuk semua baris yang tampil (hari ini + sisa kemarin), pelanggan unik, tanpa pelanggan kosong", async () => {
  s.lencana = { [A]: "voucher" };
  await render();
  const calls = lencanaCalls();
  expect(calls).toHaveLength(1);
  const arg = (calls[0].ops[0][1][0] as { p_customers: string[] }).p_customers;
  expect([...arg].sort()).toEqual([A, B, C]);
});

it("program mati / fungsi belum terpasang / galat: layar sama seperti sebelumnya (tanpa lencana, tanpa error)", async () => {
  const err = vi.spyOn(console, "error").mockImplementation(() => {});
  s.lencana = {};
  expect(badge(await render())).toHaveLength(0);
  s.rpcError = { code: "PGRST202", message: "not found" };
  const html = await render();
  expect(badge(html)).toHaveLength(0);
  expect(html).toContain("Pemilik v1");
  s.rpcError = { code: "42501", message: "LG_AKSES" };
  expect(badge(await render())).toHaveLength(0);
  err.mockRestore();
});

it("200 baris antrian = tetap SATU panggilan, dan tidak menambah pembacaan tabel", async () => {
  s.rows = Array.from({ length: 200 }, (_, i) => visit(`r${i}`, `d0000000-0000-4000-8000-${String(i).padStart(12, "0")}`, "2026-12-08T03:00:00Z"));
  s.lencana = { "d0000000-0000-4000-8000-000000000007": "satu", "d0000000-0000-4000-8000-000000000150": "voucher" };
  const html = await render();
  expect(lencanaCalls()).toHaveLength(1);
  expect(((lencanaCalls()[0].ops[0][1][0]) as { p_customers: string[] }).p_customers).toHaveLength(200);
  expect(badge(html)).toHaveLength(2);
  const visitReads = s.rt!.calls.filter((c) => c.name === "visits").length;
  expect(visitReads).toBe(3);   // sama seperti sebelum lencana: daftar, ringkasan hari, sisa
});

it("tanpa baris: nol panggilan (halaman kosong tidak memanggil RPC)", async () => {
  s.rows = [];
  await render();
  expect(lencanaCalls()).toHaveLength(0);
});

it("tab Diarsipkan (Owner) tidak memanggil RPC dan tidak menampilkan lencana, barisnya tetap tampil", async () => {
  s.role = "OWNER";
  s.rows = [visit("arsip1", A, "2026-12-01T02:00:00Z", { archived_at: "2026-12-02T00:00:00Z", archived_by: "u1", archive_reason: "uji" })];
  s.lencana = { [A]: "voucher" };
  const html = await render({ filter: "diarsipkan" });
  expect(html).toContain("Pemilik arsip1");
  expect(lencanaCalls()).toHaveLength(0);
  expect(badge(html)).toHaveLength(0);
});
