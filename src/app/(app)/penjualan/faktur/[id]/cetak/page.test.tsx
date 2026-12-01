import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ID = "fe7455fb-5a5f-4956-9934-b62901c74a5a";
const state = vi.hoisted(() => ({
  invoice: null as Record<string, unknown> | null,
  items: [] as Record<string, unknown>[],
  receipts: [] as Record<string, unknown>[],
  company: { nama_perusahaan: "PT Kamo Group", alamat: "Jl. Fiktif 1", npwp: null } as Record<string, unknown> | null,
  selected: [] as string[],
  // Identitas cabang (kolom branches.alamat/telepon/logo_path) dan jejak pembacaannya.
  identitas: { alamat: null, telepon: null, logo_path: null } as Record<string, unknown> | null,
  branchEq: [] as string[],
  signed: [] as string[],
  signedUrl: "https://s.test/logo-dc.png" as string | null,
}));

vi.mock("@/components/PrintButton", () => ({ PrintButton: ({ label }: { label: string }) => <button>{label}</button> }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    storage: { from: () => ({ createSignedUrl: async (p: string) => { state.signed.push(p); return { data: state.signedUrl ? { signedUrl: state.signedUrl } : null }; } }) },
    from: (table: string) => {
      const q = {
        select: (cols: string) => { state.selected.push(`${table}:${cols}`); return q; },
        eq: (c: string, v: unknown) => { if (table === "branches") state.branchEq.push(`${c}=${String(v)}`); return q; }, order: () => q,
        range: async () => {
          const rows = table === "sales_invoice_items" ? state.items : state.receipts;
          return { data: rows, error: null, count: rows.length };
        },
        maybeSingle: async () => ({ data: table === "sales_invoices" ? state.invoice : table === "branches" ? state.identitas : state.company, error: null }),
      };
      return q;
    },
  }),
}));

import Page from "./page";

const BR_DC = "92d0ea42-cb6c-4c9d-b049-b6c6cbb19031";
const LOGO_DC = `cabang-logo/${BR_DC}/1700000000000-ab12cd34.png`;

beforeEach(() => {
  state.selected = []; state.branchEq = []; state.signed = [];
  state.identitas = { alamat: null, telepon: null, logo_path: null }; state.signedUrl = "https://s.test/logo-dc.png";
  state.invoice = {
    id: ID, branch_id: BR_DC, no_faktur: "FJ.2026.11.00002", tanggal: "2026-11-06", jatuh_tempo: "2026-11-06",
    total: 1_889_600, dpp: 1_889_600, ppn: 0, carried_paid: 0, returned_ar: 0, status: "berjalan",
    customers: { name: "AA Petshop Group", phone: "0812", address: "Bogor", npwp: null },
    branches: { name: "DC", code: "DC" },
  };
  state.items = [
    { id: "a", nama: "Pasir Lala 5,5L Pink", qty: 35, harga: 14_206, diskon: 0, satuan: "PCS" },
    { id: "b", nama: "Pasir Lala 25L Coffee", qty: 2, harga: 67_000, diskon: 0, satuan: "PCS" },
  ];
  state.receipts = [];
});

const render = async () => renderToStaticMarkup(await Page({ params: Promise.resolve({ id: ID }) }));

it("prints a customer-facing invoice without internal cost (HPP)", async () => {
  const html = await render();
  expect(html).toContain("FAKTUR PENJUALAN");
  expect(html).toContain("FJ.2026.11.00002");
  expect(html).toContain("AA Petshop Group");
  expect(html).toContain("Pasir Lala 5,5L Pink");
  expect(html).toContain("Rp 497.210");
  expect(html).toContain("Cetak / Simpan PDF");
  expect(html).not.toMatch(/HPP/i);
  expect(state.selected.some((s) => s.startsWith("sales_invoice_items:") && s.includes("hpp"))).toBe(false);
});

it("shows payments, returns and the remaining balance", async () => {
  state.invoice = { ...state.invoice!, returned_ar: 89_600 };
  state.receipts = [{ id: "r1", jumlah: 1_000_000 }];
  const html = await render();
  expect(html).toContain("Sudah dibayar");
  expect(html).toContain("Retur barang");
  expect(html).toContain("Rp 800.000");
  expect(html).toContain("BELUM LUNAS");
});

it("marks a fully paid invoice as LUNAS", async () => {
  state.receipts = [{ id: "r1", jumlah: 1_889_600 }];
  const html = await render();
  expect(html).toContain("LUNAS");
  expect(html).not.toContain("BELUM LUNAS");
});

describe("kop faktur penjualan (cabang penerbit faktur)", () => {
  const kopTeks = (html: string) => (html.match(/<div data-kop="cabang"[\s\S]*?(?=<div style="text-align:right")/)?.[0] ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

  it("memuat logo cabang, nama, alamat dan telepon milik cabang faktur", async () => {
    state.identitas = { alamat: "Jl. Raya Tajur 88, Bogor", telepon: "0251-8340123", logo_path: LOGO_DC };
    const html = await render();
    expect(html).toContain('data-kop="cabang"');
    expect(html).toContain('src="https://s.test/logo-dc.png"');
    expect(html).not.toContain("data-kop-logo-bawaan");
    expect(kopTeks(html)).toContain("PT Kamo Group");
    expect(kopTeks(html)).toContain("Jl. Raya Tajur 88, Bogor · Telp. 0251-8340123");
    expect(kopTeks(html)).toContain("Cabang DC");
  });

  it("membaca identitas dari branch_id FAKTUR (cabang penerbit), bukan cabang lain; tautan logo hanya untuk jalur milik cabang itu", async () => {
    state.identitas = { alamat: "Jl. A", telepon: null, logo_path: LOGO_DC };
    await render();
    expect(state.branchEq).toEqual([`id=${BR_DC}`]);
    expect(state.signed).toEqual([LOGO_DC]);
    state.signed = []; state.branchEq = [];
    state.identitas = { alamat: "Jl. A", telepon: null, logo_path: `cabang-logo/3c9fa638-c99d-4bb7-925b-e28b6bdb4564/1700000000000-ab12cd34.png` };
    const html = await render();
    expect(state.signed).toEqual([]);
    expect(html).toContain("data-kop-logo-bawaan");
    expect(kopTeks(html)).toContain("Jl. A");
  });

  it("pembacaan faktur meminta kolom branch_id (kunci cabang penerbit)", async () => {
    await render();
    expect(state.selected.some((c) => c.startsWith("sales_invoices:") && /(^|[:,])branch_id(,|$)/.test(c))).toBe(true);
  });

  it("faktur tanpa branch_id: tidak membaca identitas cabang apa pun, faktur tetap tercetak", async () => {
    state.invoice = { ...state.invoice!, branch_id: null };
    state.identitas = { alamat: "Jl. Tidak Boleh", telepon: "0000", logo_path: null };
    const html = await render();
    expect(state.branchEq).toEqual([]);
    expect(html).not.toContain("Jl. Tidak Boleh");
    expect(html).toContain("FAKTUR PENJUALAN");
  });

  it("alamat cabang kosong: memakai alamat perusahaan; alamat cabang terisi mengalahkan alamat perusahaan", async () => {
    state.identitas = { alamat: null, telepon: "0251-1", logo_path: null };
    let html = await render();
    expect(kopTeks(html)).toContain("Jl. Fiktif 1 · Telp. 0251-1");
    state.identitas = { alamat: "Jl. Cabang 9", telepon: null, logo_path: null };
    html = await render();
    expect(kopTeks(html)).toContain("Jl. Cabang 9");
    expect(kopTeks(html)).not.toContain("Jl. Fiktif 1");
    expect(kopTeks(html)).not.toContain("Telp.");
  });

  it("perusahaan belum diisi dan cabang belum punya identitas: nama cabang saja + logo bawaan, tanpa baris kosong atau 'Cabang' ganda", async () => {
    state.company = { nama_perusahaan: null, alamat: null, npwp: null };
    const html = await render();
    expect(html).toContain("data-kop-logo-bawaan");
    expect(html).not.toContain("data-kop-kontak");
    expect(html).not.toContain("data-kop-cabang-baris");
    expect(html).not.toContain("data-kop-npwp");
    expect(kopTeks(html).trim()).toBe("DC");
  });

  it("NPWP perusahaan ikut di kop bila ada; baris cabang tidak mengulang nama bila nama perusahaan kosong", async () => {
    state.company = { nama_perusahaan: "PT Kamo Group", alamat: null, npwp: "01.234.567.8-901.000" };
    const html = await render();
    expect(kopTeks(html)).toContain("NPWP 01.234.567.8-901.000");
    expect(html.match(/data-kop="cabang"/g)).toHaveLength(1);
  });

  it("kop hanya satu (tidak ada kop lama berdampingan) dan blok kanan 'FAKTUR PENJUALAN' tetap", async () => {
    state.identitas = { alamat: "Jl. Raya Tajur 88", telepon: "0251", logo_path: LOGO_DC };
    const html = await render();
    expect(html.match(/data-kop="cabang"/g)).toHaveLength(1);
    expect(html.match(/Jl\. Fiktif 1/g) ?? []).toHaveLength(0);
    expect(html.match(/PT Kamo Group/g)).toHaveLength(1);
    expect(html.match(/FAKTUR PENJUALAN/g)).toHaveLength(1);
  });

  it("gagal membaca identitas cabang tidak menggagalkan cetak; angka dan baris tidak berubah", async () => {
    state.identitas = { alamat: "Jl. A", telepon: "1", logo_path: LOGO_DC };
    state.signedUrl = null;
    const html = await render();
    expect(html).toContain("data-kop-logo-bawaan");
    expect(kopTeks(html)).toContain("Jl. A · Telp. 1");
    expect(html).toContain("Rp 497.210"); expect(html).toContain("Rp 134.000"); expect(html).toContain("Rp 1.889.600");
  });

  it("CSS cetak A4 tetap: @page A4 margin 14mm dan kop berada di dalam .faktur-doc", async () => {
    const html = await render();
    expect(html).toContain("@page { size: A4; margin: 14mm; }");
    const doc = html.slice(html.indexOf('class="faktur-doc"'));
    expect(doc.indexOf('data-kop="cabang"')).toBeGreaterThan(-1);
    expect(doc.indexOf('data-kop="cabang"')).toBeLessThan(doc.indexOf("FAKTUR PENJUALAN"));
  });
});
