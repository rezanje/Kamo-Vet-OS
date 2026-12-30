// Tab Dashboard → Marketing (tahap 1): empat KPI lama tetap, blok baru dari fungsi database, filter dari URL, peran, galat terisolasi.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, href, ...r }: { children: React.ReactNode; href: string }) => <a href={href} {...r}>{children}</a> }));
vi.mock("@/lib/dashboard", () => ({ getDashboard: vi.fn() }));
vi.mock("@/lib/pending-work", () => ({ loadPendingWork: async () => [] }));
vi.mock("@/components/Charts", () => ({ Donut: () => null, LineChart: () => null, CashFlowChart: () => null }));

import { CAB, hasilMentah, pelangganMentah, promoMentah, terlarisMentah } from "@/lib/__tests__/fixtures/marketing-mentah";

const sesi = vi.hoisted(() => ({ role: "OWNER", boleh: true, rpc: [] as { nama: string; args: Record<string, unknown> }[], galat: {} as Record<string, { code?: string }>, tabel: [] as string[] }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) },
    from(tabel: string) {
      sesi.tabel.push(tabel);
      const q: Record<string, unknown> = {
        select: () => q, eq: () => q, not: () => q, or: () => q, gt: () => q, gte: () => q, order: () => q,
        maybeSingle: async () => ({ data: { role: sesi.role, is_active: true }, error: null }),
        then: (res: (v: unknown) => unknown) => Promise.resolve({ data: tabel === "branches" ? [{ id: CAB, name: "Kamo Ciawi" }] : [], count: 3, error: null }).then(res),
      };
      return q;
    },
    rpc: async (nama: string, args: Record<string, unknown>) => {
      sesi.rpc.push({ nama, args });
      if (sesi.galat[nama]) return { data: null, error: sesi.galat[nama] };
      switch (nama) {
        case "marketing_followup_allowed": return { data: sesi.boleh, error: null };
        case "get_my_submenu_policy": return { data: [], error: null };
        case "poin_beredar": return { data: [{ total: 2696494, pelanggan: 10491 }], error: null };
        case "marketing_followup_ringkas": return { data: { lama: 11, grooming: 4, hari_ini: 2 }, error: null };
        case "marketing_followup_daftar": return { data: { total: 9 }, error: null };
        case "marketing_dashboard_pelanggan": return { data: pelangganMentah(), error: null };
        case "marketing_dashboard_promo": return { data: promoMentah(), error: null };
        case "marketing_dashboard_terlaris": return { data: terlarisMentah(), error: null };
        case "marketing_dashboard_hasil_followup": return { data: hasilMentah(), error: null };
        default: return { data: null, error: { code: "42883" } };
      }
    },
  }),
}));

import Dashboard from "@/app/(app)/page";

async function render(sp: Record<string, string>) {
  const luar = await Dashboard({ searchParams: Promise.resolve({ sudut: "marketing", ...sp }) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const el = luar as any;
  const isi = typeof el?.type === "function" ? await el.type(el.props) : el;
  return renderToStaticMarkup(isi);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-30T05:00:00Z"));
  sesi.role = "OWNER"; sesi.boleh = true; sesi.rpc = []; sesi.galat = {}; sesi.tabel = [];
});

describe("Dashboard → Marketing", () => {
  it("empat KPI lama tetap + empat blok baru; tidak ada lagi pembacaan sale_items di aplikasi", async () => {
    const h = await render({});
    for (const k of ["Promo aktif", "Voucher aktif", "Pelanggan baru bulan ini", "Poin beredar"]) expect(h).toContain(k);
    expect(h).toContain("2.696.494");
    for (const b of ["promo", "pelanggan", "terlaris", "hasil"]) expect(h).toContain(`data-blok="${b}"`);
    expect(sesi.tabel).not.toContain("sale_items");
    expect(h).toContain("Marketing · Bulan ini");
  });
  it("filter dari URL diteruskan ke fungsi database", async () => {
    await render({ rp: "bulan-lalu", rc: CAB, tidur: "180", n: "30" });
    const a = (n: string) => sesi.rpc.filter((r) => r.nama === n).map((r) => r.args);
    expect(a("marketing_dashboard_pelanggan")[0]).toMatchObject({ p_dari: "2026-10-01", p_sampai: "2026-10-31", p_cabang: CAB, p_tidur: 180 });
    expect(a("marketing_dashboard_hasil_followup")[0]).toMatchObject({ p_cabang: CAB, p_hari: 30 });
    expect(a("marketing_dashboard_terlaris")[0]).toMatchObject({ p_cabang: CAB });
  });
  it("kartu Perlu follow up memakai cabang/ambang terpilih dan menautkan ke /crm/follow-up dengan ?param", async () => {
    const h = await render({ rc: CAB, tidur: "180" });
    expect(h).toContain(`/crm/follow-up?tab=lama&amp;hari=180&amp;cabang=${CAB}`);
    expect(h).toContain(`/crm/follow-up?tab=grooming&amp;cabang=${CAB}`);
    const daftar = sesi.rpc.filter((r) => r.nama === "marketing_followup_daftar");
    expect(daftar).toHaveLength(3);
    expect(daftar.every((r) => r.args.p_cabang === CAB)).toBe(true);
    expect(daftar.find((r) => r.args.p_tab === "lama")!.args.p_hari).toBe(180);
  });
  it("Admin Online: hanya KPI lama, tidak ada pembacaan fungsi marketing_dashboard_*", async () => {
    sesi.role = "ADMIN_ONLINE"; sesi.boleh = false;
    const h = await render({});
    expect(h).toContain("Promo aktif");
    expect(h).not.toContain("data-blok=");
    expect(sesi.rpc.filter((r) => r.nama.startsWith("marketing_dashboard_"))).toEqual([]);
  });
  it("peran tanpa akses Follow up pelanggan: tidak ada blok Hasil Follow Up dan fungsinya tidak dipanggil", async () => {
    sesi.role = "FINANCE"; sesi.boleh = false;
    const h = await render({});
    expect(h).toContain('data-blok="promo"'); expect(h).not.toContain('data-blok="hasil"');
    expect(sesi.rpc.map((r) => r.nama)).not.toContain("marketing_dashboard_hasil_followup");
  });
  it("galat satu fungsi tidak menjatuhkan halaman", async () => {
    sesi.galat = { marketing_dashboard_promo: { code: "57014" }, marketing_dashboard_terlaris: { code: "XX000" } };
    const h = await render({});
    expect(h).toContain('data-blok-galat="Efektivitas promo &amp; voucher"'); expect(h).toContain('data-blok-galat="Produk &amp; layanan terlaris"');
    expect(h).toContain('data-blok="pelanggan"'); expect(h).toContain("Promo aktif");
  });
  it("parameter liar tidak sampai ke database", async () => {
    await render({ rc: "'; drop table x;--", tidur: "999", n: "abc", rp: "x" });
    const p = sesi.rpc.find((r) => r.nama === "marketing_dashboard_pelanggan")!.args;
    expect(p).toMatchObject({ p_cabang: null, p_tidur: 90 });
  });
});
