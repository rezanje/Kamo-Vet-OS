import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ ok: true, role: "OWNER" as string | null, path: "" }));
vi.mock("@/lib/stok-analisis-server", () => ({
  periksaAksesStok: async (_c: unknown, path: string) => { state.path = path; return { ok: state.ok, role: state.role, aturan: [] }; },
}));
import { HALAMAN_ANOMALI_BMHP, periksaAksesAnomaliBmhp } from "@/lib/anomali-bmhp-server";
import { submenuIzinkan, submenuOfPath } from "@/lib/submenu-access";
import { TILES } from "@/lib/nav";

beforeEach(() => { state.ok = true; state.role = "OWNER"; state.path = ""; });
const cek = () => periksaAksesAnomaliBmhp({} as never);

describe("akses Anomali BMHP", () => {
  it("OWNER, ADMIN, ADMIN_UMUM, FINANCE boleh", async () => {
    for (const r of ["OWNER", "ADMIN", "ADMIN_UMUM", "FINANCE"]) { state.role = r; expect(await cek(), r).toBe(true); }
    expect(state.path).toBe("/laporan/jual-bawah-modal/anomali-bmhp");
  });
  it("peran lain ditolak walau sub-menu terbuka", async () => {
    for (const r of ["DOCTOR", "STAFF", "KASIR", "CS", "HRD", "PETSHOP", null]) { state.role = r; expect(await cek(), String(r)).toBe(false); }
  });
  it("sub-menu ditutup Akses Grup = ditolak (gagal tertutup), termasuk OWNER", async () => {
    state.ok = false;
    for (const r of ["OWNER", "FINANCE"]) { state.role = r; expect(await cek(), r).toBe(false); }
  });
  it("ada di menu Daftar Laporan (Rincian BMHP) dan memakai sub-menu Akses Grup 'Penjualan di Bawah Modal' (tanpa katalog sub-menu baru)", () => {
    expect(TILES.laporan.some((t) => t.href === HALAMAN_ANOMALI_BMHP && t.label === "Rincian BMHP")).toBe(true);
    expect(submenuOfPath(HALAMAN_ANOMALI_BMHP)?.id).toBe("laporan.jual-bawah-modal");
    expect(submenuOfPath(`${HALAMAN_ANOMALI_BMHP}/unduh`)?.id).toBe("laporan.jual-bawah-modal");
    // ADMIN dengan daftar sub-menu terbatas yang berisi Penjualan di Bawah Modal boleh; tanpa itu ditolak.
    expect(submenuIzinkan("laporan", HALAMAN_ANOMALI_BMHP, ["laporan.jual-bawah-modal"])).toBe(true);
    expect(submenuIzinkan("laporan", HALAMAN_ANOMALI_BMHP, ["laporan.penjualan-rinci"])).toBe(false);
  });
});
