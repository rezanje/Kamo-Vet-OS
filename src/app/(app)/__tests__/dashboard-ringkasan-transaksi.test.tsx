// Permintaan Andri 29 Nov 2026: ringkasan rata-rata transaksi & data pelanggan di Dashboard. Kartu hanya untuk peran yang sudah melihat omzet,
// mengikuti filter periode/cabang di URL, dan tidak boleh menjatuhkan Dashboard.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const CAB = "11111111-1111-4111-8111-111111111111";
const st = vi.hoisted(() => ({ role: "OWNER", rpc: vi.fn(), rpcAda: true }));
const nol = { trx: 0, omzet: 0 };
const hasil = (ubah: Record<string, unknown> = {}) => ({
  dari: "2026-11-01", sampai: "2026-11-30", cabang: null,
  kanal: { POS: { trx: 6, omzet: 600000 }, Online: nol, Klinik: { trx: 8, omzet: 1_200_000 }, Grosir: nol },
  trx: 14, omzet: 1_800_000, trx_berpemilik: 14, omzet_berpemilik: 1_800_000, trx_tanpa_pemilik: 0, omzet_tanpa_pemilik: 0,
  pelanggan_unik: 6, pelanggan_baru: 2, pelanggan_lama: 4, kunjungan_klinik: 4, kunjungan_hewan: 8, top: [{ customer_id: "c1", nama: "Ibu Ani", trx: 5, omzet: 900000 }],
  ...ubah,
});

vi.mock("@/lib/dashboard", () => ({ getDashboard: async () => ({
  labaRugi: { pendapatan: 1, hpp: 0, pengeluaran: 0, laba: 1 }, beban: [], arusKas: [], penjualan: { total: 1, lunas: 1, belumLunas: 0 },
  pembelian: { total: 0, lunas: 0, belumLunas: 0 }, poPerluTinjau: 0, trenPenjualan: [], saldoKas: 0,
}) }));
vi.mock("@/lib/pending-work", () => ({ loadPendingWork: async () => [] }));
vi.mock("@/lib/stok-analisis-server", () => ({ muatKartuStok: async () => null }));
vi.mock("@/lib/marketing-followup-server", () => ({ muatKartuMarketing: async () => null }));
vi.mock("@/components/Charts", () => ({ Donut: () => null, LineChart: () => null, CashFlowChart: () => null }));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => {
  const query: Record<string, unknown> = {
    select: () => query, eq: () => query,
    maybeSingle: async () => ({ data: { role: st.role }, error: null }),
    order: async () => ({ data: [{ id: CAB, name: "Kamo Ciawi" }], error: null }),
  };
  return { auth: { getUser: async () => ({ data: { user: { id: "u" } } }) }, from: () => query, ...(st.rpcAda ? { rpc: st.rpc } : {}) };
} }));

import Dashboard from "../page";

const render = async (sp: Record<string, string> = {}) => renderToStaticMarkup(await Dashboard({ searchParams: Promise.resolve(sp) }));

beforeEach(() => {
  st.role = "OWNER"; st.rpcAda = true;
  st.rpc.mockReset();
  st.rpc.mockImplementation(async () => ({ data: hasil(), error: null }));
  vi.spyOn(console, "error").mockImplementation(() => {});
});

it("OWNER melihat kartu di sudut Keuangan, bawaan bulan ini + Semua cabang, dengan label satuan", async () => {
  const h = await render();
  expect(h).toContain("Ringkasan Transaksi &amp; Pelanggan");
  expect(h).toContain("Bulan ini");
  expect(h).toContain("Semua cabang");
  expect(h).toContain("Rata-rata nilai transaksi");
  expect(h).toContain("per pemilik (bukan per hewan)");
  expect(h).toContain("per kedatangan");
  expect(h).toContain("Rp 128.571"); // 1.800.000 ÷ 14
  // kartu berada di bawah KPI ringkas dan di atas grafik (layout dashboard tidak berubah)
  expect(h.indexOf("Pendapatan (tahun ini)")).toBeLessThan(h.indexOf("data-ringkasan-transaksi"));
  expect(h.indexOf("data-ringkasan-transaksi")).toBeLessThan(h.indexOf("Laba / Rugi tahun ini"));
  const dipanggil = st.rpc.mock.calls.filter((c) => c[0] === "dashboard_ringkasan_transaksi");
  expect(dipanggil).toHaveLength(3); // periode, pembanding, hari ini
});

it("ADMIN, ADMIN_UMUM, dan FINANCE melihat kartu", async () => {
  for (const role of ["ADMIN", "ADMIN_UMUM", "FINANCE"]) {
    st.role = role;
    expect(await render({ sudut: "keuangan" })).toContain("data-ringkasan-transaksi");
  }
});

it("peran tanpa hak omzet (STAFF, DOCTOR, ADMIN_ONLINE) tidak melihat kartu meski membuka ?sudut=keuangan, dan database tidak dipanggil", async () => {
  for (const role of ["STAFF", "DOCTOR", "ADMIN_ONLINE"]) {
    st.role = role;
    st.rpc.mockClear();
    const h = await render({ sudut: "keuangan" });
    expect(h).not.toContain("data-ringkasan-transaksi");
    expect(h).not.toContain("Ringkasan Transaksi");
    expect(st.rpc.mock.calls.filter((c) => c[0] === "dashboard_ringkasan_transaksi")).toHaveLength(0);
  }
});

it("filter periode dan cabang dari URL diteruskan ke database", async () => {
  const h = await render({ rp: "hari-ini", rc: CAB });
  const args = st.rpc.mock.calls.filter((c) => c[0] === "dashboard_ringkasan_transaksi").map((c) => c[1]);
  expect(args).toHaveLength(2);
  expect(args.every((a) => a.p_cabang === CAB)).toBe(true);
  expect(h).toContain("Hari ini");
  expect(h).toMatch(/· Kamo Ciawi · selisih/);
});

it("periode kosong dan nol pelanggan: kartu tampil tanpa NaN", async () => {
  st.rpc.mockImplementation(async () => ({ data: hasil({
    kanal: { POS: nol, Online: nol, Klinik: nol, Grosir: nol }, trx: 0, omzet: 0, trx_berpemilik: 0, omzet_berpemilik: 0,
    pelanggan_unik: 0, pelanggan_baru: 0, pelanggan_lama: 0, kunjungan_klinik: 0, kunjungan_hewan: 0, top: [],
  }), error: null }));
  const h = await render();
  expect(h).toContain("Belum ada transaksi pada periode dan cabang ini.");
  for (const buruk of ["NaN", "Infinity", "undefined"]) expect(h).not.toContain(buruk);
});

it("fungsi database belum terpasang: Dashboard tampil seperti semula tanpa kartu", async () => {
  st.rpc.mockImplementation(async () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function public.dashboard_ringkasan_transaksi" } }));
  const h = await render();
  expect(h).not.toContain("data-ringkasan-transaksi");
  expect(h).toContain("Pendapatan (tahun ini)");
});

it("galat membaca ringkasan tidak menjatuhkan Dashboard; kartu menampilkan keterangan", async () => {
  st.rpc.mockImplementation(async () => ({ data: null, error: { code: "57014", message: "statement timeout" } }));
  const h = await render();
  expect(h).toContain("data-ringkasan-transaksi-galat");
  expect(h).toContain("Pendapatan (tahun ini)");
});
