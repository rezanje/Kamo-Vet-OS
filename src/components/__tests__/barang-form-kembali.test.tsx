// @vitest-environment jsdom
// Permintaan Andri 28 Nov: cari barang → buka → (simpan / kembali) tidak boleh mereset daftar Barang & Jasa.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("@/app/(app)/pos/sku/actions", () => ({ simpanBarang: vi.fn() }));
import { BarangForm, type BarangRow } from "@/app/(app)/pos/sku/BarangForm";
import { rememberListUrl } from "@/lib/back-state";

const editing = { id: "item-1", name: "Pentacat", unit: "PCS", item_type: "Persediaan", sell_price: 1000, buy_price: 500,
  units: [], tiers: [], min_stock: 0, min_buy: 0, min_sell_qty: 0, default_discount: 0, is_active: true } as unknown as BarangRow;

afterEach(() => { window.sessionStorage.clear(); });

async function renderForm() {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.history.replaceState(null, "", "/pos/sku/item-1");
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  await act(async () => root.render(<BarangForm editing={editing} categories={[]} brands={[]} satuanMaster={[{ id: "pcs", nama: "PCS" }]} />));
  return { host, done: async () => { await act(async () => root.unmount()); host.remove(); } };
}

it("form mengirim alamat daftar berfilter terakhir sebagai `kembali`, dan Batal menuju ke sana", async () => {
  rememberListUrl(window.sessionStorage, "/pos/sku", "view=all&cari=pentacat&jenis=&induk=&hal=2");
  const { host, done } = await renderForm();
  try {
    const data = new FormData(host.querySelector("form")!);
    expect(data.get("kembali")).toBe("/pos/sku?view=all&cari=pentacat&jenis=&induk=&hal=2");
    const batal = [...host.querySelectorAll("a")].find((a) => a.textContent === "Batal");
    expect(batal?.getAttribute("href")).toBe("/pos/sku?view=all&cari=pentacat&jenis=&induk=&hal=2");
  } finally { await done(); }
});

it("tanpa jejak daftar: `kembali` = daftar polos (perilaku lama)", async () => {
  const { host, done } = await renderForm();
  try {
    expect(new FormData(host.querySelector("form")!).get("kembali")).toBe("/pos/sku");
  } finally { await done(); }
});
