// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { LazyDetails } from "@/components/LazyDetails";
import { transactionDraftName } from "@/components/TransactionDraft";

let root: Root, host: HTMLDivElement;
beforeEach(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); sessionStorage.clear(); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const render = (props: Partial<React.ComponentProps<typeof LazyDetails>> = {}) =>
  act(async () => root.render(<LazyDetails summary="Bayar" userId="u1" scopes={["payable-settle:f1"]} {...props}><input name="isi" /></LazyDetails>));

it("isi form belum dipasang sampai dibuka, lalu tetap terpasang", async () => {
  await render();
  expect(host.querySelector('input[name="isi"]')).toBeNull();
  const details = host.querySelector("details")!;
  await act(async () => { details.open = true; details.dispatchEvent(new Event("toggle")); });
  expect(host.querySelector('input[name="isi"]')).not.toBeNull();
  await act(async () => { details.open = false; details.dispatchEvent(new Event("toggle")); });
  expect(host.querySelector('input[name="isi"]')).not.toBeNull();
});

it("defaultOpen langsung memasang dan membuka", async () => {
  await render({ defaultOpen: true });
  expect(host.querySelector("details")!.open).toBe(true);
  expect(host.querySelector('input[name="isi"]')).not.toBeNull();
});

it("draf / kunci kirim tersimpan langsung memasang form supaya pemulihan tidak hilang", async () => {
  sessionStorage.setItem(transactionDraftName("u1", "transaction", "payable-settle:f1"), "{}");
  await render();
  expect(host.querySelector('input[name="isi"]')).not.toBeNull();
  await act(async () => root.unmount()); root = createRoot(host); sessionStorage.clear();
  sessionStorage.setItem("vetos:correction-key:v1:u1:payable-settle:f1", "kunci");
  await render();
  expect(host.querySelector('input[name="isi"]')).not.toBeNull();
});

it("draf milik pengguna atau scope lain tidak memasang form", async () => {
  sessionStorage.setItem(transactionDraftName("u2", "transaction", "payable-settle:f1"), "{}");
  sessionStorage.setItem(transactionDraftName("u1", "transaction", "payable-settle:f2"), "{}");
  await render();
  expect(host.querySelector('input[name="isi"]')).toBeNull();
});
