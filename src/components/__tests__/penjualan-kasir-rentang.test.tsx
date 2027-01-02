// @vitest-environment jsdom
// Penjualan per Kasir: hari dihitung 00.00–23.59 WIB.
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
