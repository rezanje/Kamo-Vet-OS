// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { SearchableItemPicker } from "@/components/SearchableItemPicker";

let host: HTMLDivElement;
let root: Root;
const items = Array.from({ length: 1205 }, (_, index) => ({ id: `item-${index}`, code: `SKU-${index}`, name: `Produk ${index}` }));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

it("searches code and name across the complete catalog", async () => {
  let selected = "";
  await act(async () => root.render(<SearchableItemPicker items={items} value={selected} onChange={(id) => { selected = id; }} />));
  const input = host.querySelector<HTMLInputElement>("input")!;
  await act(async () => { input.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "SKU-1204"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(document.querySelector("[role=option]")!.textContent).toContain("Produk 1204");
  expect(document.querySelector("[role=option]")!.textContent).toContain("Kode: SKU-1204");
  expect(document.querySelector("[role=listbox]")!.textContent).not.toContain("Kode: SKU-4");
  await act(async () => (document.querySelector<HTMLButtonElement>('button[role="option"]')!).click());
  expect(selected).toBe("item-1204");
});

it("syncs restored and cleared values, and selects with keyboard without submitting", async () => {
  let selected = "item-1204";
  const onChange = (id: string) => { selected = id; };
  await act(async () => root.render(<SearchableItemPicker items={items} value={selected} onChange={onChange} />));
  const input = host.querySelector<HTMLInputElement>("input")!;
  expect(input.value).toBe("Produk 1204");
  selected = "item-1001";
  await act(async () => root.render(<SearchableItemPicker items={items} value={selected} onChange={onChange} />));
  expect(host.querySelector<HTMLInputElement>("input")!.value).toBe("Produk 1001");
  selected = "";
  await act(async () => root.render(<SearchableItemPicker items={items} value={selected} onChange={onChange} />));
  const restoredInput = host.querySelector<HTMLInputElement>("input")!;
  await act(async () => { restoredInput.focus(); restoredInput.dispatchEvent(new Event("focus", { bubbles: true })); });
  expect(restoredInput.getAttribute("aria-expanded")).toBe("true");
  await act(async () => { restoredInput.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", code: "ArrowDown", keyCode: 40, bubbles: true })); });
  await act(async () => { restoredInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true, cancelable: true })); });
  expect(selected).toBe("item-0");
  await act(async () => { restoredInput.focus(); restoredInput.blur(); await new Promise((resolve) => setTimeout(resolve, 120)); });
  expect(restoredInput.getAttribute("aria-expanded")).toBe("false");
  selected = "";
  await act(async () => root.render(<SearchableItemPicker items={items} value={selected} onChange={onChange} />));
  expect(host.querySelector<HTMLInputElement>("input")!.value).toBe("");
});

it('shows selected name and code separately instead of prefixing the name field',async()=>{
 await act(async()=>root.render(<SearchableItemPicker items={items} value="item-1204" onChange={()=>{}}/>));
 expect(host.querySelector('input')!.value).toBe('Produk 1204');
 expect(host.querySelector('[data-item-code]')!.textContent).toBe('Kode: SKU-1204');
});
it('exposes additional results beyond the first fifty without requiring a new search',async()=>{
 await act(async()=>root.render(<SearchableItemPicker items={items} value="" onChange={()=>{}}/>));
 await act(async()=>host.querySelector('input')!.focus());
 const more=[...document.querySelectorAll('button')].find(b=>b.textContent?.includes('Tampilkan lebih banyak'));
 expect(more).toBeDefined();await act(async()=>more!.click());
 expect(document.querySelectorAll('[role=option]')).toHaveLength(100);
});

const ketikCari = async (input: HTMLInputElement, text: string) => act(async () => { input.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text); input.dispatchEvent(new Event("input", { bubbles: true })); });
const tekanEnter = async (input: HTMLInputElement) => { const ev = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }); await act(async () => { input.dispatchEvent(ev); }); return ev; };

it("opt-in clearable: X muncul hanya bila ada pilihan, memanggil onChange('') dan onClear; tanpa opt-in tidak ada X", async () => {
  let selected = "item-3", cleared = 0;
  const render = (clearable: boolean) => act(async () => root.render(<SearchableItemPicker items={items} value={selected} clearable={clearable} onChange={(id) => { selected = id; }} onClear={() => { cleared++; }} />));
  await render(false);
  expect(host.querySelector("button[aria-label^='Hapus pilihan']")).toBeNull();
  await render(true);
  await act(async () => host.querySelector<HTMLButtonElement>("button[aria-label='Hapus pilihan Barang']")!.click());
  expect(selected).toBe(""); expect(cleared).toBe(1);
  selected = ""; await render(true);
  expect(host.querySelector<HTMLInputElement>("input")!.value).toBe("");
  expect(host.querySelector("button[aria-label^='Hapus pilihan']")).toBeNull();
});

it("item disabled: tampil dengan catatan, tidak bisa dipilih lewat klik maupun Enter", async () => {
  let selected = "";
  const list = [{ id: "a", code: "A-1", name: "Habis", note: "stok 0", disabled: true }, { id: "b", code: "B-1", name: "Ada", note: "Stok 5" }];
  await act(async () => root.render(<SearchableItemPicker items={list} value={selected} enterPicksFirst onChange={(id) => { selected = id; }} />));
  const input = host.querySelector<HTMLInputElement>("input")!;
  await act(async () => { input.focus(); });
  const [habis, ada] = [...document.querySelectorAll<HTMLElement>("[role=option]")];
  expect(habis.getAttribute("aria-disabled")).toBe("true"); expect(habis.textContent).toContain("stok 0"); expect(ada.getAttribute("aria-disabled")).toBeNull();
  await act(async () => habis.click());
  expect(selected).toBe("");
  await ketikCari(input, "-1"); // kedua item cocok; Enter memilih yang pertama BISA dipilih
  await tekanEnter(input);
  expect(selected).toBe("b");
});

it("tanpa enterPicksFirst, Enter tanpa baris tersorot tidak memilih (perilaku lama)", async () => {
  let selected = "";
  await act(async () => root.render(<SearchableItemPicker items={items} value={selected} onChange={(id) => { selected = id; }} />));
  const input = host.querySelector<HTMLInputElement>("input")!;
  await ketikCari(input, "SKU-12");
  const ev = await tekanEnter(input);
  expect(ev.defaultPrevented).toBe(true); expect(selected).toBe("");
});
