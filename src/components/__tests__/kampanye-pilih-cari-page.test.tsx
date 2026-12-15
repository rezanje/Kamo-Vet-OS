// @vitest-environment jsdom
// Dropdown "Ditautkan ke" di Kode Kampanye harus bisa dicari dengan mengetik,
// tapi formulirnya tetap mengirim `target` = "voucher:<uuid>" / "promo:<uuid>".
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("@/app/(app)/crm/kampanye/actions", () => ({ simpanKodeKampanye: vi.fn(), aturStatusKodeKampanye: vi.fn() }));
vi.mock("@/lib/master-guard", () => ({ bolehKelolaMaster: async () => true }));
vi.mock("@/lib/promo-kadaluarsa", () => ({ nonaktifkanPromoKadaluarsa: async () => undefined }));
const VID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", PID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  rpc() { return Promise.resolve({ data: [], error: null }); },
  from(table: string) {
    const q = { select() { return q; }, order() {
      const rows: Record<string, Record<string, unknown>[]> = {
        campaign_codes: [],
        vouchers: [{ id: VID, code: "BODDISC10", is_active: false, valid_until: null }, { id: "v2", code: "LYLV-JUBP-8HA7", is_active: true, valid_until: null }],
        promos: [{ id: PID, name: "Diskon Semua Pet Food", is_active: true, auto_apply: true, valid_until: null }],
      };
      return Promise.resolve({ data: rows[table] ?? [], error: null });
    } };
    return q;
  } }) }));
import Page from "@/app/(app)/crm/kampanye/page";

let root: Root, host: HTMLDivElement;
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await act(async () => root.render(await Page({ searchParams: Promise.resolve({}) })));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); document.body.innerHTML = ""; });

it("replaces the native select with a typeahead but keeps the posted field `target`", async () => {
  expect(host.querySelector("select[name=target]")).toBeNull();
  const input = host.querySelector<HTMLInputElement>("input[role=combobox]")!;
  expect(input.getAttribute("aria-label")).toBe("Ditautkan ke");
  await act(async () => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "pet fo");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => document.querySelector<HTMLButtonElement>("[role=option]")!.click());
  const form = host.querySelector<HTMLFormElement>("form")!;
  expect(new FormData(form).get("target")).toBe(`promo:${PID}`);
  expect(new FormData(form).get("is_active")).toBe("1");
  expect(new FormData(form).has("id")).toBe(true);
});

it("shows (nonaktif) vouchers under their own heading", async () => {
  await act(async () => host.querySelector<HTMLInputElement>("input[role=combobox]")!.focus());
  expect([...document.querySelectorAll("[data-group-heading]")].map(h => h.textContent)).toEqual(["Voucher (potongan total transaksi)", "Promo barang"]);
  expect([...document.querySelectorAll("[role=option]")].map(o => o.textContent)).toContain("BODDISC10 (nonaktif)");
});
