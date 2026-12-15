// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SearchableSelectField } from "@/components/SearchableSelectField";

let host: HTMLDivElement;
let root: Root;
const V = "Voucher (potongan total transaksi)", P = "Promo barang";
const options = [
  { value: "voucher:11111111-1111-1111-1111-111111111111", label: "BODDISC10 (nonaktif)", group: V },
  { value: "voucher:22222222-2222-2222-2222-222222222222", label: "LYLV-JUBP-8HA7", group: V },
  { value: "promo:33333333-3333-3333-3333-333333333333", label: "Diskon Semua Pet Food · otomatis", group: P },
  { value: "promo:44444444-4444-4444-4444-444444444444", label: "Gratis Grooming Kucing (nonaktif)", group: P },
];
const onSubmit = vi.fn((e: Event) => e.preventDefault());

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  onSubmit.mockClear();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await act(async () => root.render(
    <form onSubmit={onSubmit as never}>
      <SearchableSelectField name="target" options={options} required placeholder="Pilih voucher atau promo" ariaLabel="Ditautkan ke" />
      <button type="submit">Buat</button>
    </form>));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); document.body.innerHTML = ""; });

const input = () => host.querySelector<HTMLInputElement>("input[role=combobox]")!;
const hidden = () => host.querySelector<HTMLInputElement>('input[type=hidden][name="target"]')!;
const type = async (text: string) => act(async () => {
  input().focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), text);
  input().dispatchEvent(new Event("input", { bubbles: true }));
});
const key = async (k: string) => act(async () => { input().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const optionTexts = () => [...document.querySelectorAll("[role=option]")].map(o => o.textContent);

it("posts nothing chosen as empty value under the same field name", () => {
  expect(hidden().value).toBe("");
});

it("matches any part of a name, ignoring case and accents", async () => {
  await type("pet fo");
  expect(optionTexts()).toEqual(["Diskon Semua Pet Food · otomatis"]);
  await type("DISC");
  expect(optionTexts()).toEqual(["BODDISC10 (nonaktif)"]);
  await type("jubp");
  expect(optionTexts()).toEqual(["LYLV-JUBP-8HA7"]);
});

it("keeps both groups visible with their headings and shows the nonaktif tag", async () => {
  await act(async () => input().focus());
  const heads = [...document.querySelectorAll("[data-group-heading]")].map(h => h.textContent);
  expect(heads).toEqual([V, P]);
  expect(optionTexts()).toContain("BODDISC10 (nonaktif)");
  await type("nonaktif");
  expect(optionTexts()).toEqual(["BODDISC10 (nonaktif)", "Gratis Grooming Kucing (nonaktif)"]);
  expect([...document.querySelectorAll("[data-group-heading]")].map(h => h.textContent)).toEqual([V, P]);
});

it("hides the heading of a group that has no match", async () => {
  await type("lylv");
  expect([...document.querySelectorAll("[data-group-heading]")].map(h => h.textContent)).toEqual([V]);
});

it("selects with arrows + Enter, posts the exact kind:uuid value and does not submit", async () => {
  await type("a");
  await key("ArrowDown"); await key("ArrowDown"); await key("Enter");
  expect(hidden().value).toMatch(/^(voucher|promo):[0-9a-f-]{36}$/);
  expect(onSubmit).not.toHaveBeenCalled();
  const fd = new FormData(host.querySelector("form")!);
  expect(fd.get("target")).toBe(hidden().value);
  expect(input().value.length).toBeGreaterThan(0);
});

it("Enter picks the highlighted option and exact value for LYLV", async () => {
  await type("lylv");
  await key("ArrowDown"); await key("Enter");
  expect(hidden().value).toBe("voucher:22222222-2222-2222-2222-222222222222");
  expect(input().value).toBe("LYLV-JUBP-8HA7");
});

it("Enter while the list is closed never submits the form", async () => {
  await key("Escape");
  const ev = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  await act(async () => { input().dispatchEvent(ev); });
  expect(ev.defaultPrevented).toBe(true);
  expect(onSubmit).not.toHaveBeenCalled();
});

it("Escape closes the list", async () => {
  await type("a");
  expect(document.querySelector("[role=listbox]")).not.toBeNull();
  await key("Escape");
  expect(document.querySelector("[role=listbox]")).toBeNull();
});

it("clicking an option selects it", async () => {
  await type("kucing");
  await act(async () => document.querySelector<HTMLButtonElement>("[role=option]")!.click());
  expect(hidden().value).toBe("promo:44444444-4444-4444-4444-444444444444");
});

it("clearing the text clears the posted value and blocks submit (required)", async () => {
  await type("lylv"); await key("ArrowDown"); await key("Enter");
  await type("");
  expect(hidden().value).toBe("");
  expect(input().validity.valueMissing || input().validationMessage !== "").toBe(true);
});

it("restores a saved defaultValue (edit mode) and lists all options when reopened", async () => {
  await act(async () => root.render(
    <form><SearchableSelectField key="edit" name="target" options={options} defaultValue="promo:33333333-3333-3333-3333-333333333333" /></form>));
  expect(hidden().value).toBe("promo:33333333-3333-3333-3333-333333333333");
  expect(input().value).toBe("Diskon Semua Pet Food · otomatis");
  await act(async () => input().focus());
  expect(optionTexts()).toHaveLength(4);
});
