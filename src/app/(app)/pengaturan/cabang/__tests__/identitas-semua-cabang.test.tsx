import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  signedPaths: [] as string[],
  identitasGagal: false,
}));
const ROWS = [
  { id: "92d0ea42-cb6c-4c9d-b049-b6c6cbb19031", code: "DC", name: "DC", type: "DC", is_active: true, lat: null, lng: null, radius_m: 50 },
  { id: "2fb8b6a7-4378-4e89-83bb-b6504351943c", code: "TKI", name: "Kamo Petshop TKI/Kopo", type: "PETSHOP", is_active: true, lat: null, lng: null, radius_m: 50 },
  { id: "1f8d0ea4-b9c2-4ce2-bab4-87bb7167d5b9", code: "VET_TKI", name: "Kamo Pets Clinic TKI", type: "KLINIK", is_active: true, lat: null, lng: null, radius_m: 50 },
  { id: "824ca7e5-a9f5-4862-b797-7e874775f141", code: "OFFICE", name: "Office", type: "OFFICE", is_active: true, lat: null, lng: null, radius_m: 50 },
  { id: "2828890b-c562-4d62-9081-4d54c831b2b3", code: "B2C", name: "B2C", type: "ONLINE", is_active: true, lat: null, lng: null, radius_m: 50 },
];

vi.mock("next/link", () => ({ default: ({ children, ...p }: Record<string, unknown>) => <a {...(p as object)}>{children as string}</a> }));
vi.mock("@/lib/master-guard", () => ({ bolehKelolaMaster: async () => true }));
vi.mock("../actions", () => ({ simpanAturanGroomingCabang: async () => undefined, simpanLokasiCabang: async () => undefined }));
vi.mock("../IdentitasCabangForm", () => ({ IdentitasCabangForm: ({ branch }: { branch: { code: string; alamat: string | null } }) => <div data-form-identitas={branch.code}>{branch.alamat}</div> }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    storage: { from: () => ({ createSignedUrls: async (p: string[]) => { state.signedPaths.push(...p); return { data: [] }; } }) },
    from: (table: string) => {
      const rows = () => table === "branches" ? ROWS.map((r) => ({ ...r, alamat: r.code === "DC" ? "Jl. Raya Tajur 88" : null, telepon: null, logo_path: null })) : [];
      const q: Record<string, unknown> = {
        select: (cols: string) => { if (state.identitasGagal && table === "branches" && cols.includes("alamat")) return { then: (res: (v: unknown) => unknown) => res({ data: null, error: { message: "boom" } }) }; return q; },
        order: () => q,
        then: (res: (v: unknown) => unknown) => res({ data: rows(), error: null }),
      };
      return q;
    },
  }),
}));

import Page from "../page";

beforeEach(() => { state.signedPaths = []; state.identitasGagal = false; });
const render = async () => renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }));

describe("Pengaturan > Cabang: identitas dokumen untuk SEMUA jenis cabang", () => {
  it("DC, petshop, klinik, office dan online semuanya punya form identitas (bukan hanya klinik)", async () => {
    const html = await render();
    for (const code of ["DC", "TKI", "VET_TKI", "OFFICE", "B2C"]) expect(html).toContain(`data-form-identitas="${code}"`);
    expect(html.match(/data-form-identitas=/g)).toHaveLength(5);
    expect(html).toContain("Jl. Raya Tajur 88");
  });
  it("teks bantuan tidak lagi mengatakan hanya klinik dan menyebut Faktur Penjualan", async () => {
    const html = await render();
    expect(html).not.toContain("Hanya cabang klinik yang ditampilkan");
    expect(html).toContain("Faktur Penjualan");
    expect(html).toContain("termasuk DC dan petshop");
  });
  it("gagal membaca identitas: pesan galat, tanpa form (tidak menimpa data kosong)", async () => {
    state.identitasGagal = true;
    const html = await render();
    expect(html).toContain("Identitas cabang belum dapat dimuat");
    expect(html).not.toContain("data-form-identitas");
  });
});
