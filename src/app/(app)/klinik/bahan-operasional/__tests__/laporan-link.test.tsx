import { beforeEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const state = vi.hoisted(() => ({ role: "OWNER", aksesOk: true, aksesGalat: false, aksesPath: "" }));
vi.mock("@/lib/bahan-operasional-medis-server", () => ({
  loadBomContext: async () => ({ supabase: {}, user: { id: "u" }, role: state.role, branches: [{ id: "b1", name: "Satu" }], branch: { id: "b1", name: "Satu" } }),
  loadBomBarang: async () => ({ gudang: [], barang: [], stok: {} }),
  loadBomSetelan: async () => ({ aktif: true, beban_code: "740024", peran: ["STAFF"], mundur_hari: 1 }),
  loadBomRiwayat: async () => [],
}));
vi.mock("@/lib/stok-analisis-server", () => ({
  periksaAksesStok: async (_c: unknown, path: string) => { state.aksesPath = path; if (state.aksesGalat) throw new Error("x"); return { ok: state.aksesOk, role: state.role, aturan: [] }; },
}));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: unknown }) => <a href={href}>{children as never}</a> }));
vi.mock("./../BomForm", () => ({ BomForm: () => <div>form</div> }));
vi.mock("./../BatalBom", () => ({ BatalBom: () => <div>batal</div> }));
import Page from "../page";

const render = async () => renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }));
beforeEach(() => { state.role = "OWNER"; state.aksesOk = true; state.aksesGalat = false; state.aksesPath = ""; });

it("tautan Laporan ke /laporan/bahan-operasional-medis tampil bila akun boleh membukanya", async () => {
  const html = await render();
  expect(html).toContain('href="/laporan/bahan-operasional-medis"');
  expect(state.aksesPath).toBe("/laporan/bahan-operasional-medis");
});
it("tidak tampil bila akun tidak boleh membuka laporan (mis. Staf tanpa modul Laporan)", async () => {
  state.role = "STAFF"; state.aksesOk = false;
  expect(await render()).not.toContain("/laporan/bahan-operasional-medis");
});
it("pemeriksaan hak gagal: halaman tetap tampil tanpa tautan", async () => {
  state.aksesGalat = true;
  const html = await render();
  expect(html).not.toContain("/laporan/bahan-operasional-medis");
  expect(html).toContain("CATAT PEMAKAIAN");
});
