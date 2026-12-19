import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
import { TileGrid } from "../ModuleHome";
import { RoleMenuProvider } from "../RoleMenuContext";
import { StaffKlinikHome } from "../StaffKlinikHome";
import { BOM_PATH, bomBolehCatat } from "@/lib/bahan-operasional-medis";
import { bolehBukaPath } from "@/lib/akses";

const HREF = `href="${BOM_PATH}"`;
// Keadaan produksi 19 Des 2026 (hanya dibaca): STAFF = role v2 dengan modul klinik; DOCTOR = legacy dengan modul klinik.
const aturan = [
  { role: "STAFF", module_id: "__role_v2__" }, { role: "STAFF", module_id: "klinik" }, { role: "STAFF", module_id: "crm" },
  { role: "DOCTOR", module_id: "klinik" }, { role: "DOCTOR", module_id: "dashboard" },
];
const setelan = { aktif: true, peran: ["ADMIN", "ADMIN_UMUM", "STAFF", "FINANCE"] };

describe("bomBolehCatat (menu & layar mengikuti setelan.peran)", () => {
  it("Owner selalu; peran tercentang saat aktif; Dokter tidak dicentang tidak", () => {
    expect(bomBolehCatat("OWNER", null)).toBe(true);
    expect(bomBolehCatat("OWNER", { aktif: false, peran: [] })).toBe(true);
    for (const r of ["ADMIN", "ADMIN_UMUM", "STAFF", "FINANCE"]) expect(bomBolehCatat(r, setelan)).toBe(true);
    expect(bomBolehCatat("DOCTOR", setelan)).toBe(false);
    expect(bomBolehCatat("DOCTOR", { aktif: true, peran: ["DOCTOR"] })).toBe(true);
  });
  it("gagal tertutup: setelan tak terbaca, fitur mati, peran kosong/tak dikenal", () => {
    expect(bomBolehCatat("STAFF", null)).toBe(false);
    expect(bomBolehCatat("STAFF", undefined)).toBe(false);
    expect(bomBolehCatat("STAFF", { aktif: false, peran: ["STAFF"] })).toBe(false);
    expect(bomBolehCatat(null, setelan)).toBe(false);
    expect(bomBolehCatat("ADMIN_ONLINE", setelan)).toBe(false);
  });
});

describe("tile Klinik", () => {
  const render = (role: string, sembunyikan: string[]) => renderToStaticMarkup(
    <RoleMenuProvider role={role} rules={aturan}><TileGrid moduleId="klinik" sembunyikanHref={sembunyikan} /></RoleMenuProvider>);
  it("hak buka halaman tetap hak Klinik (rekam-medis) untuk STAFF v2 dan DOCTOR: bukan penyebab", () => {
    expect(bolehBukaPath("STAFF", BOM_PATH, aturan)).toBe(true);
    expect(bolehBukaPath("DOCTOR", BOM_PATH, aturan)).toBe(true);
  });
  it("RED sebelum perbaikan: Dokter yang tak dicentang tetap melihat tile; kini disembunyikan server", () => {
    expect(render("DOCTOR", [])).toContain(HREF);
    expect(render("DOCTOR", [BOM_PATH])).not.toContain(HREF);
    expect(render("DOCTOR", [BOM_PATH])).toContain('href="/klinik/rekam-medis"');
  });
  it("STAFF (v2) melihat tile bila tidak disembunyikan", () => {
    expect(render("STAFF", [])).toContain(HREF);
  });
});

describe("layar sambutan STAFF (hardcoded, bukan TILES)", () => {
  it("RED sebelum perbaikan: tidak pernah memuat Bahan operasional medis", () => {
    const html = renderToStaticMarkup(<StaffKlinikHome fullName="Nurse" />);
    expect(html).not.toContain(HREF);
  });
  it("tautan muncul hanya bila server menyatakan boleh", () => {
    expect(renderToStaticMarkup(<StaffKlinikHome fullName="Nurse" bahanOperasional={false} />)).not.toContain(HREF);
    const html = renderToStaticMarkup(<StaffKlinikHome fullName="Nurse" bahanOperasional />);
    expect(html).toContain(HREF); expect(html).toContain("Bahan operasional medis");
    expect(html).toContain('href="/klinik/racik"'); // daftar lama utuh
  });
});
