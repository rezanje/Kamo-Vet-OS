// @vitest-environment jsdom
// Penjualan per Kasir: hari dihitung 00.00–23.59 WIB; sebulan penuh dibaca per hari tanpa celah/dobel.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { buatDbPalsu, type JejakBaca, type Row } from "@/lib/__tests__/helpers/faktur-db";

const s = vi.hoisted(() => ({ sales: [] as Record<string, unknown>[], returs: [] as Record<string, unknown>[], jejak: [] as unknown[], gagal: "" }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => buatDbPalsu((tabel): Row[] => ({
  sales: s.sales, sales_returns: s.returs, profiles: [{ id: "k1", full_name: "BUDI", role: "STAFF" }, { id: "k2", full_name: "SARI", role: "STAFF" }],
  branches: [{ id: "b1", name: "Cabang A", is_active: true }],
}[tabel] ?? []), { jejak: s.jejak as JejakBaca[], gagal: () => s.gagal }) }));
vi.mock("next/link", () => ({ default: ({ children, href }: React.PropsWithChildren<{ href: string }>) => <a href={href}>{children}</a> }));

import Page from "@/app/(app)/laporan/penjualan-kasir/page";

const wib = (tanggal: string, pukul: string) => new Date(`${tanggal}T${pukul}+07:00`).toISOString();
const struk = (id: string, created_at: string, o: Record<string, unknown> = {}) => ({ id, created_at, cashier_id: "k1", total: 1000, discount: 100,
  payment_plan: null, payments_finalized_at: null, voided_at: null, branches: { name: "Cabang A" }, ...o });
const teks = async (dari: string, sampai: string) => {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ dari, sampai, tampil: "1" }) }));
  return host.textContent ?? "";
};

beforeEach(() => { Object.assign(s, { sales: [], returs: [], jejak: [], gagal: "" }); });

it("struk 00.00 sampai 23.59 WIB masuk tanggalnya sendiri, tetangganya tidak", async () => {
  s.sales = [
    struk("kemarin", wib("2026-12-09", "23:59:59")), struk("awal", wib("2026-12-10", "00:00:00")), struk("pagi", wib("2026-12-10", "06:30:00")),
    struk("akhir", wib("2026-12-10", "23:59:59.500")), struk("besok", wib("2026-12-11", "00:00:00")), struk("besokPagi", wib("2026-12-11", "06:30:00")),
  ];
  expect(await teks("2026-12-10", "2026-12-10")).toContain("Total transaksi3x");
});

it("sebulan penuh: semua struk terhitung sekali per kasir, tiap query hanya satu hari, batal dan di luar rentang tidak ikut", async () => {
  const hari = Array.from({ length: 31 }, (_, i) => `2026-12-${String(i + 1).padStart(2, "0")}`);
  s.sales = hari.flatMap((h, i) => [
    struk(`a${i}`, wib(h, "00:00:00")), struk(`z${i}`, wib(h, "23:59:59.999")), struk(`s${i}`, wib(h, "12:00:00"), { cashier_id: "k2", total: 500, discount: 0 }),
  ]);
  s.sales.push(struk("nov", wib("2026-11-30", "23:59:59")), struk("jan", wib("2027-01-01", "00:00:00")), struk("batal", wib("2026-12-05", "10:00:00"), { voided_at: "2026-12-05T04:00:00Z" }));
  s.sales.push(...Array.from({ length: 700 }, (_, i) => struk(`ramai${i}`, wib("2026-12-24", "15:00:00"))));
  s.returs = [{ id: "r1", tanggal: "2026-12-20", voided_at: null, total: 1000, sales: { cashier_id: "k1", branches: { name: "Cabang A" } } }];
  const t = await teks("2026-12-01", "2026-12-31");
  expect(t).toContain("Total transaksi793x");
  expect(t).toContain("Omset kotorRp 777.500");
  expect(t).toContain("Omset bersihRp 776.500");
  expect(t).toMatch(/BUDICabang A762xRp 762\.000− Rp 1\.000Rp 761\.000/);
  expect(t).toContain("Rp 76.200");
  const sales = (s.jejak as JejakBaca[]).filter((j) => j.tabel === "sales");
  expect(sales.filter((j) => j.dari === 0)).toHaveLength(31);
  expect(sales.filter((j) => j.dari > 0)).toHaveLength(1);
});

it("satu hari gagal dibaca = laporan gagal, bukan angka sebagian", async () => {
  s.sales = Array.from({ length: 600 }, (_, i) => struk(`r${i}`, wib("2026-12-24", "15:00:00")));
  s.gagal = "sales:lanjutan";
  await expect(teks("2026-12-01", "2026-12-31")).rejects.toThrow(/gagal dibaca/);
});
