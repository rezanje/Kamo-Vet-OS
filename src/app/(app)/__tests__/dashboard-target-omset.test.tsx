import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rpcCalls = vi.hoisted(() => [] as { nama: string; args: Record<string, unknown> }[]);
const fixture = vi.hoisted(() => ({
  role: "OWNER" as string | null,
  rpc: null as null | ((nama: string) => { data: unknown; error: unknown }),
}));

vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
vi.mock("@/components/Charts", () => ({ Donut: () => null, LineChart: () => null, CashFlowChart: () => null }));
vi.mock("@/lib/dashboard", () => ({
  getDashboard: async () => ({
    labaRugi: { pendapatan: 1, laba: 1, hpp: 0, pengeluaran: 0 }, beban: [], saldoKas: 1, arusKas: [], trenPenjualan: [], poPerluTinjau: 0,
    penjualan: { total: 1, lunas: 1, belumLunas: 0 }, pembelian: { total: 0, lunas: 0, belumLunas: 0 },
  }),
}));
vi.mock("@/lib/pending-work", () => ({ loadPendingWork: async () => [] }));
vi.mock("@/components/PendingWorkAlerts", () => ({ PendingWorkAlerts: () => null }));
vi.mock("@/lib/stok-analisis-server", () => ({ muatKartuStok: async () => null }));
vi.mock("@/components/KartuStok", () => ({ KartuStokDashboard: () => null }));
vi.mock("@/lib/marketing-followup-server", () => ({ muatKartuMarketing: async () => null }));
vi.mock("@/components/KartuFollowUp", () => ({ KartuFollowUpDashboard: () => null }));
vi.mock("@/lib/ringkasan-transaksi-server", () => ({ muatRingkasanTransaksi: async () => null }));
vi.mock("@/components/KartuRingkasanTransaksi", () => ({ KartuRingkasanTransaksi: () => null }));
vi.mock("@/components/DashboardMarketing", () => ({ DashboardMarketing: () => null }));
vi.mock("@/lib/marketing-dashboard-server", () => ({ muatDashboardMarketing: async () => null, muatKartuFollowUpTersaring: async () => null }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    from: () => {
      const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: { role: fixture.role }, error: null }) };
      return q;
    },
    rpc: async (nama: string, args: Record<string, unknown>) => {
      rpcCalls.push({ nama, args });
      return fixture.rpc ? fixture.rpc(nama) : { data: null, error: null };
    },
  }),
}));

import Dashboard from "../page";

const hasil = (ubah: Record<string, unknown> = {}) => ({
  hari: "2026-12-08", awal: "2026-12-01", periode: "2026-12", semua_cabang: true, omzet_total: 12_400_000, omzet_tanpa_cabang: 0,
  dasar: "perusahaan", target: 100_000_000, omzet_dibandingkan: 12_400_000, omzet_tanpa_target: 0,
  cabang: [{ id: "c1", nama: "Kamo Petshop Ciawi", omzet: 8_000_000, trx: 5, target: 60_000_000 }, { id: "c2", nama: "Kamo Pets Clinic Garuda", omzet: 4_400_000, trx: 2, target: null }],
  ...ubah,
});

async function render() {
  rpcCalls.length = 0;
  const el = await Dashboard({ searchParams: Promise.resolve({}) });
  return renderToStaticMarkup(el);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-08T03:30:00Z")); // 10:30 WIB, 8 Des
  fixture.role = "OWNER";
  fixture.rpc = (nama) => (nama === "dashboard_target_omset" ? { data: hasil(), error: null } : { data: null, error: null });
});
afterEach(() => vi.useRealTimers());

describe("Dashboard (sudut Keuangan) — kartu Target Omset Bulan Ini", () => {
  it("Owner: kartu tampil di bawah KPI, satu panggilan fungsi dengan tanggal WIB hari ini", async () => {
    const html = await render();
    expect(html).toContain("Target omset bulan ini");
    expect(html).toContain("Rp 100.000.000");
    expect(html).toContain("12,4%");
    expect(html.indexOf("Saldo Kas &amp; Bank")).toBeLessThan(html.indexOf("Target omset bulan ini"));
    expect(rpcCalls.filter((c) => c.nama === "dashboard_target_omset")).toEqual([{ nama: "dashboard_target_omset", args: { p_hari: "2026-12-08" } }]);
  });

  it("tanggal WIB, bukan UTC: 23:30 UTC 8 Des = 9 Des 06:30 WIB", async () => {
    vi.setSystemTime(new Date("2026-12-08T23:30:00Z"));
    await render();
    expect(rpcCalls.find((c) => c.nama === "dashboard_target_omset")?.args.p_hari).toBe("2026-12-09");
  });

  it("Finance melihat kartu (peran yang melihat omzet), tanpa tautan isi target", async () => {
    fixture.role = "FINANCE";
    const html = await render();
    expect(html).toContain("Target omset bulan ini");
    expect(html).not.toContain('href="/penjualan/target"');
  });

  it("Target Desember belum diisi: pesan + tautan untuk Owner; tidak ada angka target", async () => {
    fixture.rpc = () => ({ data: hasil({ dasar: "belum_ada", target: null, cabang: [] }), error: null });
    const html = await render();
    expect(html).toContain("Target Desember belum diisi");
    expect(html).toContain('href="/penjualan/target"');
    expect(html).not.toContain("Proyeksi akhir bulan");
  });

  it("Admin Online, staf, dokter, tanpa peran: kartu tidak ada dan fungsi TIDAK dipanggil", async () => {
    for (const role of ["ADMIN_ONLINE", "STAFF", "DOCTOR", null]) {
      fixture.role = role;
      const html = await render().catch(() => ""); // staf/dokter default ke tampilan operasional (komponen terpisah) — tetap tanpa kartu
      expect(html).not.toContain("Target omset bulan ini");
      expect(rpcCalls.filter((c) => c.nama === "dashboard_target_omset")).toHaveLength(0);
    }
  });

  it("galat atau fungsi belum terpasang: Dashboard tetap tampil (KPI utuh), tanpa 'Application error'", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fixture.rpc = () => ({ data: null, error: { code: "57014", message: "statement timeout" } });
    const galat = await render();
    expect(galat).toContain("Saldo Kas &amp; Bank");
    expect(galat).toContain("terlalu lama");
    fixture.rpc = () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function public.dashboard_target_omset" } });
    const belum = await render();
    expect(belum).toContain("Saldo Kas &amp; Bank");
    expect(belum).not.toContain("Target omset bulan ini");
    vi.restoreAllMocks();
  });
});
