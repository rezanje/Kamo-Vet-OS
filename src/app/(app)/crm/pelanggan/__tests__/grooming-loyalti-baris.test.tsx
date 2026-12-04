// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const status = vi.hoisted(() => ({ nilai: { aktif: false } as Record<string, unknown> }));
vi.mock("../actions", () => ({ statusLoyaltiPelanggan: async () => status.nilai }));
import { GroomingLoyaltiBaris } from "../GroomingLoyaltiBaris";

let root: Root | null = null; let host: HTMLElement | null = null;
afterEach(() => { act(() => { root?.unmount(); }); host?.remove(); root = null; host = null; });
async function tampil(id: string) {
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
  await act(async () => { root!.render(<GroomingLoyaltiBaris id={id} />); await new Promise((r) => setTimeout(r, 10)); });
  return host.textContent ?? "";
}

describe("baris Grooming Loyalti di kartu pelanggan", () => {
  it("program mati: tidak menampilkan apa pun", async () => {
    status.nilai = { aktif: false };
    expect(await tampil("c1")).toBe("");
  });
  const dasar = { aktif: true, ambang: 6, stempel: 2, bebas: 2, menujuVoucher: 3, berhak: false, kartuMulai: "2026-11-01", kartuBerakhir: "2027-04-30", gratisDiterima: 0, voucher: [] as { kode: string; berlakuSampai: string }[], riwayat: [] };
  it("program aktif: stempel, sisa menuju voucher, dan masa berlaku kartu", async () => {
    status.nilai = dasar;
    const t = await tampil("c1");
    expect(t).toContain("2 stempel"); expect(t).toContain("3 lagi menuju voucher"); expect(t).toContain("2027-04-30");
  });
  it("ada kode aktif: kodenya tampil di kartu pelanggan", async () => {
    status.nilai = { ...dasar, stempel: 5, bebas: 5, menujuVoucher: 0, berhak: true, gratisDiterima: 1, voucher: [{ kode: "LYL-AAAA-BBBB", berlakuSampai: "2027-04-30" }] };
    const t = await tampil("c2");
    expect(t).toContain("LYL-AAAA-BBBB"); expect(t).toContain("gratis diterima: 1");
  });
});
