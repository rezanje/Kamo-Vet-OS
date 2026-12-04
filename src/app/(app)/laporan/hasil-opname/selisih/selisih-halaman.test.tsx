// PR B: halaman Pantau Selisih di bawah Laporan (agar FINANCE, yang tidak punya modul POS, bisa membukanya). Peran selain OWNER/FINANCE dialihkan; angka tetap dari database.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const st = vi.hoisted(() => ({ role: "FINANCE" as string | null, active: true, user: true, orders: [] as unknown[], ordersError: null as unknown, rpc: { data: null, error: { code: "42501", message: "x" } } as { data: unknown; error: unknown }, reads: [] as unknown[][] }));
vi.mock("next/link", () => ({ default: ({ children, ...p }: { children: unknown; href: string }) => <a {...p}>{children as never}</a> }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw Error(`REDIRECT:${u}`); }, useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/(app)/pos/opname/[id]/SelisihLangsungPanel", () => ({ SelisihLangsungPanel: async ({ orderId }: { orderId: string }) => (st.rpc.error ? null : <div>PANEL {orderId}</div>) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: st.user ? { id: "u1" } : null } }) },
  from: (t: string) => { const q = { select: (...a: unknown[]) => { st.reads.push([t, ...a]); return q; }, eq: (...a: unknown[]) => { st.reads.push([t, "eq", ...a]); return q; }, order: () => q, limit: () => q,
    maybeSingle: async () => ({ data: st.role ? { role: st.role, is_active: st.active } : null, error: null }),
    then: (res: (v: unknown) => unknown) => Promise.resolve({ data: st.orders, error: st.ordersError }).then(res) }; return q; } }) }));

import Daftar from "./page";
import Rincian from "./[id]/page";

const OID = "11111111-1111-4111-8111-111111111111";
beforeEach(() => { st.role = "FINANCE"; st.active = true; st.user = true; st.orders = []; st.ordersError = null; st.rpc = { data: null, error: null }; st.reads = []; });
const rendah = async (el: Promise<unknown>) => { try { return renderToStaticMarkup((await el) as never); } catch (e) { return String((e as Error).message); } };

describe("halaman Pantau Selisih di Laporan", () => {
  it.each(["OWNER", "FINANCE"])("%s: daftar SO terbuka dengan tautan ke rincian", async (role) => {
    st.role = role; st.orders = [{ id: OID, no_opname: "OPO.00035", tanggal_mulai: "2026-12-03", penanggung_jawab: "Budi", warehouses: { name: "WH VET" } }];
    const html = await rendah(Daftar());
    expect(html).toContain("OPO.00035"); expect(html).toContain(`href="/laporan/hasil-opname/selisih/${OID}"`); expect(html).toContain("WH VET");
    expect(st.reads).toContainEqual(["opname_orders", "eq", "status", "Terbuka"]);
  });
  it.each(["STAFF", "ADMIN", "DOCTOR", "ADMIN_ONLINE", "ADMIN_UMUM"])("%s: dialihkan ke /laporan, tanpa membaca daftar SO", async (role) => {
    st.role = role;
    expect(await rendah(Daftar())).toBe("REDIRECT:/laporan");
    expect(await rendah(Rincian({ params: Promise.resolve({ id: OID }) }))).toBe("REDIRECT:/laporan");
    expect(st.reads.some((r) => r[0] === "opname_orders")).toBe(false);
  });
  it("akun nonaktif dan tanpa login ditolak", async () => {
    st.active = false; expect(await rendah(Daftar())).toBe("REDIRECT:/laporan");
    st.active = true; st.user = false; expect(await rendah(Daftar())).toBe("REDIRECT:/login");
  });
  it("kosong dan galat daftar: pesan, tanpa tabel", async () => {
    expect(await rendah(Daftar())).toContain("Tidak ada SO yang masih terbuka");
    st.ordersError = { code: "x" }; const h = await rendah(Daftar()); expect(h).toContain("belum dapat dimuat"); expect(h).not.toContain("<table");
  });
  it("rincian: panel dipasang; bila panel tidak tersedia (42501/SO selesai/belum diperbarui) tampil pesan; id bukan uuid tidak memanggil panel", async () => {
    expect(await rendah(Rincian({ params: Promise.resolve({ id: OID }) }))).toContain(`PANEL ${OID}`);
    st.rpc = { data: null, error: { code: "42501", message: "x" } };
    expect(await rendah(Rincian({ params: Promise.resolve({ id: OID }) }))).toContain("tidak tersedia");
    st.rpc = { data: null, error: null };
    expect(await rendah(Rincian({ params: Promise.resolve({ id: "bukan-uuid" }) }))).not.toContain("PANEL");
  });
});
