// @vitest-environment jsdom
// Ruas induk breadcrumb (mis. "Barang & Jasa" di /pos/sku/<id>) adalah jalan kembali ke daftar:
// harus membawa pencarian/filter terakhir, sedangkan akar modul tetap tautan polos.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: boolean }) => {
    const attrs = { ...props };
    delete attrs.prefetch;
    return <a {...attrs}>{children}</a>;
  },
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/pos/sku/0b6f2c1e-1111-4222-8333-944455556666" }));

import { Breadcrumb } from "@/components/Breadcrumb";
import { rememberListUrl } from "@/lib/back-state";

afterEach(() => { window.sessionStorage.clear(); document.body.innerHTML = ""; });

async function render() {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.history.replaceState(null, "", "/pos/sku/0b6f2c1e-1111-4222-8333-944455556666");
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<Breadcrumb />));
  const hrefs = [...host.querySelectorAll("a")].map((a) => a.getAttribute("href"));
  await act(async () => root.unmount());
  return hrefs;
}

it("ruas daftar membawa filter terakhir; akar modul tetap polos", async () => {
  rememberListUrl(window.sessionStorage, "/pos/sku", "view=all&cari=pentacat&hal=2");
  rememberListUrl(window.sessionStorage, "/pos", "x=1");
  const hrefs = await render();
  expect(hrefs).toContain("/pos/sku?view=all&cari=pentacat&hal=2");
  expect(hrefs).toContain("/pos");
  expect(hrefs).not.toContain("/pos?x=1");
});

it("tanpa catatan: ruas daftar = alamat polos (perilaku lama)", async () => {
  const hrefs = await render();
  expect(hrefs).toContain("/pos/sku");
});
