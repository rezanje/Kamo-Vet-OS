// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

// Banner SO parsial di layar TUTUP SHIFT kasir (form tutup, layar sesudah tutup, dan laporan shift untuk atasan): baca saja, tidak mengganggu penutupan.
type Row = Record<string, unknown>;
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const fx = vi.hoisted(() => ({
  user: "kasir-a", role: "STAFF", shift: null as Row | null, rpc: { data: null, error: null } as { data: unknown; error: { code: string; message: string } | null },
  rpcCalls: [] as [string, unknown][], tables: [] as string[],
}));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT:${u}`); }, notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("next/link", () => ({ default: ({ children, href }: React.PropsWithChildren<{ href: string }>) => <a href={href}>{children}</a> }));
vi.mock("@/app/kasir/actions", () => ({ tutupShiftKasir: async () => undefined }));
vi.mock("@/lib/branch-access", () => ({ allowedBranchIds: async () => null }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: fx.user } } }) },
  rpc: async (n: string, p: unknown) => { fx.rpcCalls.push([n, p]); return fx.rpc; },
  from(table: string) {
    fx.tables.push(table);
    const q: Record<string, unknown> = {
      select: () => q, eq: () => q, in: () => q, gte: () => q, lte: () => q, lt: () => q, is: () => q, not: () => q, order: () => q,
      range: async () => ({ data: [], error: null, count: 0 }),
      maybeSingle: async () => ({ data: table === "cashier_shifts" ? fx.shift : table === "profiles" ? { role: fx.role } : null, error: null }),
      then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve),
    };
    return q;
  },
}) }));

import TutupForm from "@/app/kasir/tutup/page";
import KasirRingkasan from "@/app/kasir/tutup/[shiftId]/page";
import LaporanShift from "@/app/(app)/pos/shift/[id]/page";

const shiftContoh = (): Row => ({
  id: "shift-1", shift_type: "petshop", status: "closed", branch_id: U(7), opened_by: "kasir-a", opening_balance: 0, closing_balance: 100, expected_cash: 100, selisih: 0,
  closing_breakdown: { Tunai: 100 }, opened_at: "2026-12-06T23:00:00Z", closed_at: "2026-12-07T09:00:00Z", branches: { name: "Toko A", code: "A" }, profiles: { full_name: "Kasir A" },
});
const qty = { jumlah_barang: 5, jumlah_dihitung: 4, jumlah_belum_dihitung: 1, jumlah_minus: 2, jumlah_plus: 1, jumlah_sama: 1, qty_minus: 5, qty_plus: 2, jumlah_bendera: 2, jumlah_bergerak_sejak_kunci: 0, jumlah_berubah: null };
// kurang bersih Rp800.005 (>= Rp300.000): banner merah + MELEWATI BATAS (aturan selisih bersih, 10 Des 2026)
const nilai = { jual_minus: -870_005, jual_plus: 70_000, jual_neto: -800_005 };
const jawab = { total_laporan: 1, nilai, total: { jumlah_barang: 5, jumlah_dihitung: 4, jumlah_minus: 2, qty_minus: 5, jumlah_plus: 1, qty_plus: 2, jumlah_bendera: 2 },
  baris: [{ laporan_id: U(1), order_id: U(2), no_bukti: "LSP.00001", tanggal: "2026-12-07", gudang: "Gudang A", cabang: "Toko A", revisi_terakhir: 1, ringkasan: qty, barang: [{ kode: "K1", nama: "Whiskas", satuan: "PCS", selisih: -5 }] }] };
const teks = (html: string) => new DOMParser().parseFromString(html, "text/html").body.textContent!.replace(/\s+/g, " ");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-07T09:30:00Z"));
  fx.user = "kasir-a"; fx.role = "STAFF"; fx.shift = shiftContoh(); fx.rpc = { data: jawab, error: null }; fx.rpcCalls = []; fx.tables = [];
});

it("layar sesudah tutup shift: banner merah dengan tanggal tutup (WIB) dan cabang shift; satu panggilan baca", async () => {
  const h = renderToStaticMarkup(await KasirRingkasan({ params: Promise.resolve({ shiftId: "shift-1" }) }));
  expect(teks(h)).toContain("SO PARSIAL HARI INI: Selisih bersih KURANG Rp800.005");
  expect(teks(h)).toContain("kurang Rp870.005 · lebih Rp70.000 · neto −Rp800.005 · MELEWATI BATAS");
  expect(teks(h)).toContain("KURANG5 pcs2 barangRp870.005");
  // (kartu rincian kas punya "MODAL AWAL" laci: yang diperiksa hanya banner SO parsial)
  expect(new DOMParser().parseFromString(h, "text/html").querySelector("[data-so-parsial-merah]")!.textContent).not.toMatch(/modal|hpp/i);
  expect(teks(h)).toContain("RINCIAN TUTUP SHIFT");
  expect(fx.rpcCalls).toEqual([["ringkasan_so_parsial_tutup_shift", { p_branch: U(7), p_tanggal: "2026-12-07", p_limit: 10 }]]);
});

it("shift ditutup 23:30 UTC = tanggal Jakarta berikutnya", async () => {
  fx.shift = { ...shiftContoh(), opened_at: "2026-12-05T01:00:00Z", closed_at: "2026-12-05T23:30:00Z" };
  await KasirRingkasan({ params: Promise.resolve({ shiftId: "shift-1" }) });
  expect((fx.rpcCalls[0][1] as { p_tanggal: string }).p_tanggal).toBe("2026-12-06");
});

it("shift tanggal lain: judul memakai tanggal itu, bukan 'HARI INI'", async () => {
  fx.shift = { ...shiftContoh(), opened_at: "2026-12-04T01:00:00Z", closed_at: "2026-12-04T09:00:00Z" };
  const h = teks(renderToStaticMarkup(await KasirRingkasan({ params: Promise.resolve({ shiftId: "shift-1" }) })));
  expect(h).toContain("SO PARSIAL");
  expect(h).not.toContain("SO PARSIAL HARI INI");
});

it("tidak ada SO parsial: satu baris abu-abu; fungsi belum terpasang: bagian tidak tampil; ditolak: kalimat abu-abu, layar tutup tetap utuh", async () => {
  fx.rpc = { data: { total_laporan: 0, nilai: { jual_minus: 0, jual_plus: 0, jual_neto: 0 }, total: { jumlah_barang: 0, jumlah_dihitung: 0, jumlah_minus: 0, qty_minus: 0, jumlah_plus: 0, qty_plus: 0, jumlah_bendera: 0 }, baris: [] }, error: null };
  expect(teks(renderToStaticMarkup(await KasirRingkasan({ params: Promise.resolve({ shiftId: "shift-1" }) })))).toContain("Tidak ada SO parsial hari ini");
  fx.rpc = { data: null, error: { code: "PGRST202", message: "no fn" } };
  const h2 = teks(renderToStaticMarkup(await KasirRingkasan({ params: Promise.resolve({ shiftId: "shift-1" }) })));
  expect(h2).not.toContain("SO parsial"); expect(h2).not.toContain("SO PARSIAL"); expect(h2).toContain("RINCIAN TUTUP SHIFT");
  fx.rpc = { data: null, error: { code: "42501", message: "ditolak" } };
  const h3 = teks(renderToStaticMarkup(await KasirRingkasan({ params: Promise.resolve({ shiftId: "shift-1" }) })));
  expect(h3).toContain("belum dapat dimuat"); expect(h3).toContain("RINCIAN TUTUP SHIFT");
});

it("form TUTUP SHIFT (shift terbuka): banner hari ini di LUAR <form>; tombol tutup tidak terpengaruh", async () => {
  fx.shift = { ...shiftContoh(), status: "open", closed_at: null };
  const html = renderToStaticMarkup(await TutupForm({ searchParams: Promise.resolve({}) }));
  const d = new DOMParser().parseFromString(html, "text/html");
  const banner = d.querySelector("[data-so-parsial-merah]")!;
  expect(banner).toBeTruthy();
  expect(banner.closest("form")).toBeNull();
  expect(d.querySelectorAll("form").length).toBe(1);
  expect(d.querySelector("form")!.textContent).toContain("TUTUP SHIFT");
  expect(d.querySelector("form")!.querySelector("[data-so-parsial-merah]")).toBeNull();
  expect(d.querySelector("form")!.textContent).not.toContain("SO PARSIAL");
  expect(fx.rpcCalls[0]).toEqual(["ringkasan_so_parsial_tutup_shift", { p_branch: U(7), p_tanggal: "2026-12-07", p_limit: 10 }]);
});

it("laporan shift untuk atasan: banner sama; tautan ke daftar hanya Owner/Admin; klinik tidak memuat SO sama sekali", async () => {
  fx.user = "owner"; fx.role = "OWNER";
  const owner = renderToStaticMarkup(await LaporanShift({ params: Promise.resolve({ id: "shift-1" }) }));
  expect(teks(owner)).toContain("SO PARSIAL HARI INI");
  expect(owner).toContain('href="/pos/opname"');
  fx.role = "FINANCE"; fx.rpcCalls = [];
  const fin = renderToStaticMarkup(await LaporanShift({ params: Promise.resolve({ id: "shift-1" }) }));
  expect(teks(fin)).toContain("SO PARSIAL HARI INI");
  expect(fin).not.toContain("/pos/opname");
  fx.shift = { ...shiftContoh(), shift_type: "klinik" }; fx.rpcCalls = [];
  const klinik = teks(renderToStaticMarkup(await LaporanShift({ params: Promise.resolve({ id: "shift-1" }) })));
  expect(klinik).not.toContain("SO PARSIAL");
  expect(fx.rpcCalls).toEqual([]);
});

it("hanya membaca: tidak ada tabel stok/jurnal yang disentuh dan tidak ada panggilan RPC selain ringkasan", async () => {
  await KasirRingkasan({ params: Promise.resolve({ shiftId: "shift-1" }) });
  expect(fx.rpcCalls.every(([n]) => n === "ringkasan_so_parsial_tutup_shift")).toBe(true);
  expect(fx.tables.some((t) => /stock|journal|opname|operational_alert/.test(t))).toBe(false);
});
