// @vitest-environment jsdom
// Layar input penjualan online: total berjalan di form manual (produk, qty, total harga), Enter tidak pernah menyimpan,
// ringkasan impor Shopee (isi file vs akan/sudah disimpan, selisih disorot, tanpa <form>).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bacaShopeeXlsx } from "@/lib/shopee-import";
import type { CatalogItem } from "@/lib/shopee-import-match";

const mocks = vi.hoisted(() => ({ pratinjau: vi.fn(), simpan: vi.fn(), buat: vi.fn() }));
vi.mock("@/app/(app)/penjualan/online/impor/actions", () => ({ pratinjauImporShopee: mocks.pratinjau, simpanImporShopee: mocks.simpan }));
vi.mock("@/app/(app)/penjualan/online/actions", () => ({ buatPenjualanOnline: mocks.buat, recoverUnitPosting: vi.fn() }));
import { OnlineForm } from "@/app/(app)/penjualan/online/baru/OnlineForm";
import { ShopeeImportWorkspace } from "@/app/(app)/penjualan/online/impor/ShopeeImportWorkspace";

const sel = (c: HTMLElement, q: string) => c.querySelector<HTMLElement>(q)!;
const teks = (e: Element | null) => (e?.textContent ?? "").replace(/\s+/g, " ");
const klik = async (el: HTMLElement) => { await act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); }); };
async function pasang(tree: React.ReactNode) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const c = document.createElement("div"); document.body.append(c);
  const root = createRoot(c);
  await act(async () => root.render(tree));
  return { c, dispose: async () => { await act(async () => root.unmount()); c.remove(); } };
}
const isi = async (el: HTMLInputElement, v: string) => { await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, v); el.dispatchEvent(new Event("input", { bubbles: true })); }); };

describe("Form order online manual: total berjalan di bawah keranjang", () => {
  const units = [{ unit: "pcs", factor: 1, sell_price: 10000, buy_price: 5 }, { unit: "box", factor: 12, sell_price: 100000, buy_price: 60 }];
  const items = [{ id: "i1", code: "S1", name: "Bolt", sell_price: 10000, units }, { id: "i2", code: "S2", name: "Jio", sell_price: 5000, units: [{ unit: "pcs", factor: 1, sell_price: 5000, buy_price: 3 }] }];
  const kartu = (c: HTMLElement, label: string) => teks(c.querySelector(`[data-keranjang] [data-kartu="${label}"]`)).replace(label, "").replace(/(barang master berbeda|satuan per baris|qty × harga diisi)/, "").trim();
  beforeEach(() => { sessionStorage.clear(); mocks.buat.mockReset(); });

  it("awal: nol dan tidak ada peringatan baris kosong; setelah memilih barang, mengubah qty & harga, dan menambah baris angkanya mengikuti", async () => {
    const { c, dispose } = await pasang(<OnlineForm warehouses={[]} items={items} />);
    try {
      expect([kartu(c, "Produk"), kartu(c, "Total qty"), kartu(c, "Total harga")]).toEqual(["0", "0", "Rp 0"]);
      expect(c.querySelector("[data-baris-diabaikan]")).toBeNull();
      await isi(sel(c, 'input[aria-label="Barang online 1"]') as HTMLInputElement, "S1 — Bolt");
      expect([kartu(c, "Produk"), kartu(c, "Total qty"), kartu(c, "Total harga")]).toEqual(["1", "1", "Rp 10.000"]);
      const qty = sel(c, 'input[title="Qty"]') as HTMLInputElement;
      await isi(qty, "3");
      expect([kartu(c, "Total qty"), kartu(c, "Total harga")]).toEqual(["3", "Rp 30.000"]);
      await klik([...c.querySelectorAll<HTMLButtonElement>("button")].find((b) => /tambah baris/i.test(b.textContent ?? ""))!);
      await isi(sel(c, 'input[aria-label="Barang online 2"]') as HTMLInputElement, "S2 — Jio");
      expect([kartu(c, "Produk"), kartu(c, "Total qty"), kartu(c, "Total harga")]).toEqual(["2", "4", "Rp 35.000"]);
      // sama dengan kartu Total Order dan dengan yang dikirim ke server
      expect(teks(c)).toMatch(/Total Order\s*Rp 35\.000/);
      const kirim = JSON.parse((sel(c, 'input[name="items"]') as HTMLInputElement).value) as { qty: number; harga: number }[];
      expect(kirim.reduce((a, r) => a + r.qty * r.harga, 0)).toBe(35000);
    } finally { await dispose(); }
  });
  it("baris berisi teks yang belum cocok SKU: tidak dihitung dan diberi tahu berapa barisnya", async () => {
    const { c, dispose } = await pasang(<OnlineForm warehouses={[]} items={items} />);
    try {
      await isi(sel(c, 'input[aria-label="Barang online 1"]') as HTMLInputElement, "barang ngasal");
      expect(kartu(c, "Total harga")).toBe("Rp 0");
      expect(teks(c.querySelector("[data-baris-diabaikan]"))).toContain("1 baris belum dipilih dari master SKU");
    } finally { await dispose(); }
  });
  it("definisi angka tampil di bawah keranjang", async () => {
    const { c, dispose } = await pasang(<OnlineForm warehouses={[]} items={items} />);
    try { expect(teks(c.querySelector("[data-keranjang]"))).toMatch(/harga yang diisi.*satuan/i); } finally { await dispose(); }
  });
  it("Enter di isian mana pun (pembeli, no. order, qty, harga, tanggal, channel) dibatalkan; Enter di tombol dibiarkan", async () => {
    const { c, dispose } = await pasang(<OnlineForm warehouses={[]} items={items} />);
    try {
      const enter = (el: Element) => { const e = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }); el.dispatchEvent(e); return e.defaultPrevented; };
      for (const q of ['input[name="buyer_name"]', 'input[name="external_ref"]', 'input[title="Qty"]', 'input[title="Harga jual"]', 'input[name="tanggal"]', 'select[name="channel"]']) {
        expect(enter(sel(c, q)), q).toBe(true);
      }
      expect(enter([...c.querySelectorAll("button")].find((b) => /simpan order/i.test(b.textContent ?? ""))!)).toBe(false);
      expect(mocks.buat).not.toHaveBeenCalled();
    } finally { await dispose(); }
  });
});

// ---------- Impor Shopee ----------
const FIXTURE = join(__dirname, "../../lib/__tests__/fixtures/shopee-order-toship-sample.xlsx");
const BR = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2", WH = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const JIO = "11111111-1111-4111-8111-111111111111", DIG = "22222222-2222-4222-8222-222222222222", HAIR = "33333333-3333-4333-8333-333333333333";
const O2 = "2611050FIKTIF2", O3 = "2611050FIKTIF3";
const CATALOG: CatalogItem[] = [
  { id: JIO, code: "JIO-500", name: "Jio Dryfood 500gr", sell_price: 16500, stock: 10 },
  { id: DIG, code: "MRV-DIG", name: "Mr.Vet Digestion Care T1 1kg", sell_price: 80000, stock: 5 },
  { id: HAIR, code: "MRV-HAIR", name: "Mr.Vet Hair & Skin Care T2 1kg", sell_price: 80000, stock: 5 },
];
const CABANG = [{ id: BR, name: "Kamo Panduraya", gudang: { id: WH, name: "WH PDRY", branch_id: BR, branch_name: "Kamo Panduraya", type: "RETAIL" } }];
const rp = (n: number) => `Rp ${Math.round(n).toLocaleString("id-ID")}`;

async function mountImpor() {
  const m = await pasang(<ShopeeImportWorkspace cabang={CABANG} terkunci defaultBranchId={BR} isOwner={false} />);
  const input = sel(m.c, 'input[type="file"]') as HTMLInputElement;
  const f = new File([readFileSync(FIXTURE)], "Order.toship.xlsx");
  await act(async () => { Object.defineProperty(input, "files", { value: [f], configurable: true }); input.dispatchEvent(new Event("change", { bubbles: true })); });
  await klik([...m.c.querySelectorAll<HTMLButtonElement>("button")].find((b) => /pratinjau/i.test(b.textContent ?? ""))!);
  return m;
}
const grup = (c: HTMLElement, g: string) => Object.fromEntries([...c.querySelectorAll(`[data-grup="${g}"] [data-kartu]`)].map((k) => [k.getAttribute("data-kartu"), [...k.querySelectorAll("div")][1]?.textContent]));

describe("Impor Shopee: ringkasan file vs disimpan", () => {
  let orders: Awaited<ReturnType<typeof bacaShopeeXlsx>>["orders"];
  beforeEach(async () => {
    mocks.pratinjau.mockReset(); mocks.simpan.mockReset();
    orders = (await bacaShopeeXlsx(readFileSync(FIXTURE))).orders;
    mocks.pratinjau.mockResolvedValue({ orders, catalog: CATALOG, existing: {} });
  });

  it("pratinjau: kartu isi file = jumlah baris file (dihitung terpisah dari lib), akan disimpan = 0 sebelum perkiraan dikonfirmasi, selisih disorot", async () => {
    const { c, dispose } = await mountImpor();
    try {
      const semua = orders.flatMap((o) => o.lines);
      const f = grup(c, "file");
      expect(f["Jumlah pesanan"]).toBe(String(orders.length));
      expect(f["Total qty"]).toBe(String(semua.reduce((a, l) => a + l.qty, 0)).replace(/\B(?=(\d{3})+(?!\d))/g, "."));
      expect(f["Total harga"]).toBe(rp(semua.reduce((a, l) => a + l.qty * l.harga, 0)));
      expect(sel(c, "[data-ringkasan-impor]").getAttribute("data-tahap")).toBe("pratinjau");
      expect(grup(c, "disimpan")["Jumlah pesanan"]).toBe("0");
      expect(c.querySelector('[data-grup="disimpan"] [data-kartu="Total harga"]')!.getAttribute("style")).toContain("rgb(252, 165, 165)"); // disorot merah (#fca5a5)
      expect(teks(sel(c, "[data-selisih]"))).toMatch(/Selisih/);
      // sisa dirinci: dilewati (O1), perlu diperiksa (O2,O3) dengan nilai
      const dilewati = sel(c, '[data-sisa="dilewati"]'); const perlu = sel(c, '[data-sisa="perluPeriksa"]');
      expect(teks(dilewati)).toContain(rp(orders[0].lines.reduce((a, l) => a + l.qty * l.harga, 0)));
      expect(teks(perlu)).toContain(rp(orders.slice(1).flatMap((o) => o.lines).reduce((a, l) => a + l.qty * l.harga, 0)));
      expect(teks(sel(c, "[data-bayar-shopee]"))).toBe(rp(orders.reduce((a, o) => a + (o.totalPembayaran ?? 0), 0)));
    } finally { await dispose(); }
  });
  it("konfirmasi perkiraan → akan disimpan = O2+O3 dan selisih tinggal pesanan dilewati; setelah simpan (O2 ok, O3 gagal) tahap berubah dan nilai gagal dirinci", async () => {
    mocks.simpan.mockResolvedValue({ ok: false, results: [
      { orderNo: O2, status: "ok", message: "Tersimpan", documentNo: "ONL-1" }, { orderNo: O3, status: "error", message: "Stok tidak cukup" },
    ] });
    const { c, dispose } = await mountImpor();
    try {
      for (const q of [`${O2} baris 1`, `${O3} baris 1`, `${O3} baris 2`]) await klik(sel(c, `input[aria-label="Konfirmasi kecocokan ${q}"]`));
      const nilai = (o: typeof orders[number]) => o.lines.reduce((a, l) => a + l.qty * l.harga, 0);
      expect(grup(c, "disimpan")["Jumlah pesanan"]).toBe("2");
      expect(grup(c, "disimpan")["Total harga"]).toBe(rp(nilai(orders[1]) + nilai(orders[2])));
      expect(c.querySelector('[data-sisa="perluPeriksa"]')).toBeNull();
      await klik([...c.querySelectorAll<HTMLButtonElement>("button")].find((b) => /simpan semua/i.test(b.textContent ?? ""))!);
      expect(sel(c, "[data-ringkasan-impor]").getAttribute("data-tahap")).toBe("setelah-simpan");
      expect(grup(c, "disimpan")).toMatchObject({ "Jumlah pesanan": "1", "Total harga": rp(nilai(orders[1])) });
      expect(teks(sel(c, '[data-sisa="gagal"]'))).toContain(rp(nilai(orders[2])));
      expect(teks(sel(c, "[data-selisih]"))).toMatch(/Selisih isi file − sudah tersimpan/);
      // isi file tidak berubah oleh simpan
      expect(grup(c, "file")["Jumlah pesanan"]).toBe(String(orders.length));
    } finally { await dispose(); }
  });
  it("semua pesanan file tersimpan → 'Cocok' hijau dan tidak ada tabel sisa", async () => {
    mocks.pratinjau.mockResolvedValue({ orders: orders.slice(1), catalog: CATALOG, existing: {} });
    mocks.simpan.mockResolvedValue({ ok: true, results: [{ orderNo: O2, status: "ok", message: "ok", documentNo: "ONL-1" }, { orderNo: O3, status: "ok", message: "ok", documentNo: "ONL-2" }] });
    const { c, dispose } = await mountImpor();
    try {
      for (const q of [`${O2} baris 1`, `${O3} baris 1`, `${O3} baris 2`]) await klik(sel(c, `input[aria-label="Konfirmasi kecocokan ${q}"]`));
      await klik([...c.querySelectorAll<HTMLButtonElement>("button")].find((b) => /simpan semua/i.test(b.textContent ?? ""))!);
      expect(teks(sel(c, "[data-selisih]"))).toContain("Cocok: seluruh isi file sudah tersimpan");
      expect(c.querySelector("[data-sisa]")).toBeNull();
    } finally { await dispose(); }
  });
  it("ganti file/cabang menghapus ringkasan lama (tidak ada angka basi)", async () => {
    const { c, dispose } = await mountImpor();
    try {
      expect(c.querySelector("[data-ringkasan-impor]")).not.toBeNull();
      const input = sel(c, 'input[type="file"]') as HTMLInputElement;
      await act(async () => { Object.defineProperty(input, "files", { value: [new File(["x"], "lain.xlsx")], configurable: true }); input.dispatchEvent(new Event("change", { bubbles: true })); });
      expect(c.querySelector("[data-ringkasan-impor]")).toBeNull();
    } finally { await dispose(); }
  });
  it("layar impor tidak punya <form>: Enter tidak mungkin mengirim apa pun; definisi angka tampil", async () => {
    const { c, dispose } = await mountImpor();
    try {
      expect(c.querySelector("form")).toBeNull();
      expect(teks(sel(c, "[data-ringkasan-impor]"))).toMatch(/Harga Setelah Diskon.*Total Pembayaran/);
    } finally { await dispose(); }
  });
});
