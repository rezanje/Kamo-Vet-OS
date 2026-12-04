// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DraftUserProvider, PreservedForm } from "@/components/LocalTransactionDraft";
import { LingkupPicker } from "@/app/kasir/opname/baru/LingkupPicker";
import { PERINGATAN_BUAT_SO_SEBAGIAN } from "@/lib/opname-partial-gate";
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ refresh: vi.fn() }) }));

// Tambal pagar SO (F1/F2 + peringatan): layar buat perintah memberi tahu bahwa SO sebagian (daftar barang) hanya laporan; SO global (seluruh gudang) tidak diberi peringatan itu.
let root: Root, host: HTMLDivElement;
beforeEach(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); sessionStorage.clear(); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
const noop = async () => {};
const render = (defaultMode?: "auto" | "penuh" | "parsial") => act(async () => root.render(
  <DraftUserProvider userId="u"><PreservedForm action={noop}><LingkupPicker scope="opname-create:w" items={[{ id: "i", code: "A", name: "Obat A", kategori: "Obat" }]} defaultMode={defaultMode} /></PreservedForm></DraftUserProvider>));
const klik = (label: string) => act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(label))!.click(); });
const peringatan = () => host.querySelector('[data-testid="peringatan-so-sebagian"]');

it("mode bawaan (daftar otomatis): peringatan SO sebagian = laporan saja tampil", async () => {
  await render();
  expect(peringatan()).toBeTruthy();
  expect(peringatan()!.textContent).toContain("hanya LAPORAN");
  expect(peringatan()!.textContent).toContain("stok dan jurnal TIDAK berubah");
  expect(peringatan()!.textContent).toContain("Seluruh gudang (SO global)");
  expect(peringatan()!.textContent).toContain(PERINGATAN_BUAT_SO_SEBAGIAN);
});

it("Pilih sendiri: peringatan tetap tampil; Seluruh gudang (global): peringatan hilang; kembali ke otomatis: tampil lagi", async () => {
  await render("auto");
  await klik("Pilih sendiri"); expect(peringatan()).toBeTruthy();
  await klik("Seluruh gudang"); expect(peringatan()).toBeNull();
  expect(host.querySelector<HTMLInputElement>('input[name="lingkup_items"]')!.value).toBe("");
  await klik("pilihan awal otomatis"); expect(peringatan()).toBeTruthy();
});

it("gudang klinik/DC (bawaan Seluruh gudang): tidak ada peringatan sampai petugas memilih daftar", async () => {
  await render("penuh");
  expect(peringatan()).toBeNull();
  await klik("Pilih sendiri"); expect(peringatan()).toBeTruthy();
});
