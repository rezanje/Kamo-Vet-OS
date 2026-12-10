import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import React from "react";
import { roundTripClient, filterOf, type Call } from "@/lib/__tests__/helpers/round-trip-client";
import { RingkasanPelangganKlinik } from "@/components/RingkasanPelangganKlinik";

// Aldi 10 Des 2026: form Rekam Medis menampilkan ringkasan pelanggan seperti strip DATA CUSTOMER di kasir petshop.
const s = vi.hoisted(() => ({
  rt: null as null | ReturnType<typeof import("@/lib/__tests__/helpers/round-trip-client").roundTripClient>,
  visit: {} as Record<string, unknown>, custError: false, loyalti: null as unknown,
}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); }, redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); } }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => s.rt!.client }));
vi.mock("@/app/(app)/klinik/rekam-medis/[visitId]/RekamForm", () => ({ RekamForm: () => null }));
vi.mock("@/app/(app)/klinik/rekam-medis/[visitId]/RacikanInline", () => ({ RacikanInline: () => null }));
vi.mock("@/app/(app)/klinik/rawat-inap/actions", () => ({ admitInpatient: vi.fn(), continueToInpatient: vi.fn() }));
import Page from "@/app/(app)/klinik/rekam-medis/[visitId]/page";

const baseVisit = () => ({
  id: "visit-a", pet_id: "pet-a", branch_id: "branch-a", legacy_source_key: null, archived_at: null, poli: "Grooming", status: "Selesai",
  dokter: "Agung", doctor_id: "agung", keluhan: "Grooming", created_at: "2026-11-10T03:00:00Z", source: null, pemeriksa_id: null,
  checked_in_at: null, service_started_at: null, service_finished_at: null, checked_out_at: null, service_provider_id: null, customer_id: "cust-a",
  pets: { name: "Belang", species: "Kucing", breed: null, weight: 4, photo_url: null, created_at: "2026-01-01T00:00:00Z" },
  customers: { name: "a jumbo", phone: "085694496481", address: null, tier: null },
});
function respond(call: Call) {
  if (call.kind === "auth") return {};
  if (call.kind === "rpc") return call.name === "loyalti_grooming_status" && s.loyalti ? { data: s.loyalti } : { data: false };
  switch (call.name) {
    case "visits":
      if (filterOf(call, "eq", "id") === "visit-a" && call.single) {
        return { data: call.ops.some(([op, args]) => op === "select" && String(args[0]).startsWith("id, pet_id")) ? s.visit : { customer_id: "cust-a", branch_id: "branch-a", created_at: "2026-11-10T03:00:00Z", continued_from_visit_id: null } };
      }
      return { data: [] };
    case "customers":
      if (call.single && filterOf(call, "eq", "id") === "cust-a") {
        return s.custError ? { data: null, error: { message: "gagal" } } : {
          data: { id: "cust-a", name: "a jumbo", phone: "085694496481", points: 540, tier: null, kategori: "Umum", category_id: null, review_catatan: null,
            customer_categories: null, customer_review_statuses: null },
        };
      }
      return { data: [] };
    case "sales":
      if (filterOf(call, "eq", "customer_id") === "cust-a") return { data: Array.from({ length: 9 }, () => ({ total: 50000, payment_plan: null, payments_finalized_at: "2026-11-01T00:00:00Z", voided_at: null })) };
      return { data: [] };
    case "medical_records": return { data: [{ id: "record-a", visit_id: "visit-a", anamnesis: "A", diagnosis: "D", therapy: "T", clinical_revision: 1 }] };
    case "invoices":
      if (filterOf(call, "eq", "visits.customer_id") === "cust-a") return { data: [{ total: 90000 }] };
      return { data: [{ id: "inv-a", voided_at: null, paid_status: "Lunas", invoice_items: [] }] };
    case "employees": return { data: [{ id: "agung", nama: "Agung", jabatan: "Groomer" }] };
    case "profiles": return { data: { role: "OWNER", is_active: true } };
    default: return undefined;
  }
}

function cari(node: unknown): Record<string, unknown> | null {
  let out: Record<string, unknown> | null = null;
  const walk = (n: unknown) => {
    if (!n || typeof n !== "object" || out) return;
    if (Array.isArray(n)) return n.forEach(walk);
    const el = n as { type?: unknown; props?: Record<string, unknown> };
    if (el.type === RingkasanPelangganKlinik) { out = el.props!; return; }
    if (el.props) walk(el.props.children);
  };
  walk(node);
  return out;
}
const open = async () => { s.rt = roundTripClient(respond); return cari(await Page({ params: Promise.resolve({ visitId: "visit-a" }), searchParams: Promise.resolve({}) })); };

beforeEach(() => { s.visit = baseVisit(); s.custError = false; s.loyalti = null; });

it("rekam medis memuat ringkasan pelanggan: poin, kategori, total & rata-rata transaksi (petshop + klinik lunas)", async () => {
  const p = await open();
  expect(p).not.toBeNull();
  const cust = p!.cust as { points: number; kategori: string; trx: number; belanja: number };
  expect(cust.points).toBe(540); expect(cust.kategori).toBe("Umum");
  expect(cust.trx).toBe(10); expect(cust.belanja).toBe(540000);
  expect(p!.loyalti).toBeNull();
});

it("Grooming Loyalti aktif: chip ringkas klinik ikut (tanpa kode voucher)", async () => {
  s.loyalti = { aktif: true, ambang: 6, stempel: 0, bebas: 0, menuju_voucher: 5, berhak: false, voucher: [{ kode: "LYLV-RAHASIA", berlaku_sampai: "2027-01-01" }], riwayat: [] };
  const p = await open();
  const html = renderToStaticMarkup(<RingkasanPelangganKlinik {...(p as React.ComponentProps<typeof RingkasanPelangganKlinik>)} />);
  expect(html).toContain("Voucher grooming gratis tersedia");
  expect(html).not.toContain("LYLV-RAHASIA");
});

it("gagal membaca pelanggan: kotak tidak tampil, halaman tetap terbuka", async () => {
  s.custError = true;
  expect(await open()).toBeNull();
});

it("pemilik impor belum diverifikasi (nama 'drive download'): tidak ada ringkasan", async () => {
  s.visit = { ...baseVisit(), customers: { name: "drive-download 2024", phone: null, address: null, tier: null } };
  expect(await open()).toBeNull();
  expect(s.rt!.calls.some((c) => c.name === "sales")).toBe(false);
});

it("hanya membaca: tidak ada tulis ke database", async () => {
  await open();
  expect(s.rt!.calls.some((c) => c.ops.some(([op]) => ["insert", "update", "upsert", "delete"].includes(op)))).toBe(false);
});

it("tampilan sama dengan kasir petshop: nama, poin, tier, kategori, total & rata-rata", () => {
  const html = renderToStaticMarkup(<RingkasanPelangganKlinik loyalti={{ tampil: true, gratis: false, judul: "Grooming ke-1 dari 6", rincian: "5 grooming lagi sebelum voucher gratis terbit." }}
    cust={{ id: "c", name: "a jumbo", phone: "085694496481", points: 540, tier: null, kategori: "Umum", trx: 10, belanja: 540000, catatanInternal: "Kucing galak" }} />);
  for (const t of ["DATA PELANGGAN", "a jumbo", "085694496481", "Grooming ke-1 dari 6", "540 Poin", "New", "Umum", "10x · Rp 540.000", "Rp 54.000", "Rata-rata transaksi", "Kucing galak"]) {
    expect(html).toContain(t);
  }
});
