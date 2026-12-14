// Siapa boleh membuka Stok Transit: sama dengan laporan stok lain, tanpa katalog sub-menu baru (tanpa migrasi).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ADMIN_ONLINE } from "../admin-online";
import { bolehBukaPath } from "../akses";
import { TILES } from "../nav";
import { buildReportCatalog } from "../report-catalog";
import { HALAMAN_TRANSIT, PERAN_TRANSIT } from "../stok-transit";
import { SUBMENU_ENTRIES, submenuIzinkan, submenuOfPath } from "../submenu-access";

describe("Stok Transit: akses", () => {
  it("ada di menu Daftar Laporan dan memakai sub-menu Stok Slow Moving yang sudah ada (tidak menambah katalog sub-menu)", () => {
    expect(TILES.laporan.filter((t) => t.href === HALAMAN_TRANSIT).map((t) => t.label)).toEqual(["Stok Transit"]);
    expect(submenuOfPath(HALAMAN_TRANSIT)?.id).toBe("laporan.stok-slow-moving");
    expect(SUBMENU_ENTRIES.some((e) => e.routes.includes(HALAMAN_TRANSIT))).toBe(false); // bukan entri baru
    // Akses Grup terbatas: perlu sub-menu Stok Slow Moving; tanpa itu ditolak.
    expect(submenuIzinkan("laporan", HALAMAN_TRANSIT, ["laporan.stok-slow-moving"])).toBe(true);
    expect(submenuIzinkan("laporan", HALAMAN_TRANSIT, ["laporan.penjualan-rinci"])).toBe(false);
  });
  it("tidak ada migrasi baru yang menyebut Stok Transit (aplikasi saja)", () => {
    const dir = join(__dirname, "../../../supabase/migrations");
    const menyebut = readdirSync(dir).filter((n) => n.endsWith(".sql") && /stok-transit|stok_transit/i.test(readFileSync(join(dir, n), "utf8")));
    expect(menyebut).toEqual([]);
  });
  it("peran pembuka halaman = pengelola stok yang sama dengan laporan Slow Moving / Harus Order", () => {
    expect([...PERAN_TRANSIT]).toEqual(["OWNER", "ADMIN", "ADMIN_UMUM", "FINANCE"]);
  });
  it("jalur bawaan: OWNER/ADMIN/FINANCE terbuka; kasir (STAFF) tertutup; Admin Online selalu tertutup, juga dengan query/variasi", () => {
    expect(bolehBukaPath("OWNER", HALAMAN_TRANSIT, [])).toBe(true);
    expect(bolehBukaPath("ADMIN", HALAMAN_TRANSIT, [])).toBe(true);
    expect(bolehBukaPath("FINANCE", HALAMAN_TRANSIT, [])).toBe(true);
    expect(bolehBukaPath("STAFF", HALAMAN_TRANSIT, [])).toBe(false);
    for (const p of [HALAMAN_TRANSIT, `${HALAMAN_TRANSIT}?tampil=1`, `${HALAMAN_TRANSIT}/`, HALAMAN_TRANSIT.toUpperCase(), "/laporan/stok-slow-moving", `${HALAMAN_TRANSIT}/../../penjualan/online`]) {
      expect(bolehBukaPath(ADMIN_ONLINE, p, []), p).toBe(false);
    }
  });
  it("Akses Grup yang menutup modul laporan menutup halaman ini juga", () => {
    expect(bolehBukaPath("ADMIN", HALAMAN_TRANSIT, [{ role: "ADMIN", module_id: "klinik" }])).toBe(false);
    expect(bolehBukaPath("ADMIN", HALAMAN_TRANSIT, [{ role: "ADMIN", module_id: "laporan" }])).toBe(true);
    expect(bolehBukaPath("ADMIN", HALAMAN_TRANSIT, [{ role: "ADMIN", module_id: "laporan", submenus: ["laporan.penjualan-rinci"] }])).toBe(false);
  });
  it("katalog laporan: masuk kelompok Persediaan; peran tanpa hak melihatnya terkunci", () => {
    const owner = buildReportCatalog("OWNER", []).find((r) => r.key === HALAMAN_TRANSIT)!;
    expect(owner.groups).toEqual(["Persediaan"]);
    expect(owner.status).toBe("available");
    const staff = buildReportCatalog("STAFF", []).find((r) => r.key === HALAMAN_TRANSIT);
    expect(staff?.href).toBeUndefined();
  });
});
