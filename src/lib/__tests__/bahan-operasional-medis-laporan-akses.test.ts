import { describe, expect, it } from "vitest";
import { bolehBukaPath, type AturanTersimpan } from "@/lib/akses";
import { LAPORAN_BOM_PATH } from "@/lib/bahan-operasional-medis-laporan";
import { TILES } from "@/lib/nav";
import { buildReportCatalog } from "@/lib/report-catalog";

const sub = (role: string, submenus: string[]): AturanTersimpan => [{ role, module_id: "laporan", submenus }];

describe("hak buka laporan Bahan Operasional Medis (tanpa sub-menu katalog baru, tanpa migrasi)", () => {
  it("Owner, Admin, Finance (bawaan) boleh; Staf (hanya modul Klinik) dan Admin Online tidak", () => {
    for (const r of ["OWNER", "ADMIN", "FINANCE"]) expect(bolehBukaPath(r, LAPORAN_BOM_PATH, [])).toBe(true);
    expect(bolehBukaPath("STAFF", LAPORAN_BOM_PATH, [])).toBe(false);
    expect(bolehBukaPath("ADMIN_ONLINE", LAPORAN_BOM_PATH, [])).toBe(false);
  });
  it("unduhan dan query ikut aturan yang sama", () => {
    expect(bolehBukaPath("FINANCE", `${LAPORAN_BOM_PATH}/unduh?status=semua`, [])).toBe(true);
    expect(bolehBukaPath("STAFF", `${LAPORAN_BOM_PATH}/unduh`, [])).toBe(false);
  });
  it("mengikuti sub-menu Penjualan di Bawah Modal di Akses Grup: dicentang = boleh, tak dicentang = tertutup", () => {
    expect(bolehBukaPath("FINANCE", LAPORAN_BOM_PATH, sub("FINANCE", ["laporan.jual-bawah-modal"]))).toBe(true);
    expect(bolehBukaPath("FINANCE", LAPORAN_BOM_PATH, sub("FINANCE", ["laporan.penjualan-rinci"]))).toBe(false);
  });
  it("penulisan aneh (huruf besar, garis miring ganda) gagal tertutup", () => {
    expect(bolehBukaPath("FINANCE", "/LAPORAN/bahan-operasional-medis", [])).toBe(false);
    expect(bolehBukaPath("FINANCE", "/laporan//bahan-operasional-medis", [])).toBe(false);
  });
});

describe("menu", () => {
  it("tile 'Bahan Operasional Medis' ada tepat satu di grup Laporan dan menuju halaman laporan", () => {
    const t = TILES.laporan.filter((x) => x.label === "Bahan Operasional Medis");
    expect(t).toHaveLength(1);
    expect(t[0].href).toBe(LAPORAN_BOM_PATH);
  });
  it("katalog laporan memuatnya (Klinik) untuk Finance dan Owner", () => {
    for (const role of ["OWNER", "FINANCE"]) {
      const row = buildReportCatalog(role, []).find((r) => r.href === LAPORAN_BOM_PATH);
      expect(row, role).toBeTruthy();
      expect(row?.groups).toContain("Klinik");
      expect(row?.status).toBe("available");
    }
  });
});
