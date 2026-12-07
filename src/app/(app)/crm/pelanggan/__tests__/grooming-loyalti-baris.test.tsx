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
  it("mau dapat: kalimat pendek + 6 titik (2 terisi) + masa berlaku kartu kecil; tanpa kalimat panjang", async () => {
    status.nilai = dasar;
    const t = await tampil("c1");
    expect(t).toContain("Grooming ke-3 \u2022 3 lagi GRATIS"); expect(t).toContain("Kartu s/d 30 Apr 2027");
    expect(t).not.toMatch(/menuju voucher|ambang|kartu berlaku sampai/);
    expect(host!.querySelector('[data-testid="kartu-grooming-loyalti"]')).not.toBeNull();
    expect(host!.querySelectorAll('[data-testid="titik-stempel"]')).toHaveLength(6);
    expect(host!.querySelectorAll('[data-testid="titik-stempel"][data-terisi="true"]')).toHaveLength(2);
  });
  it("ada kode aktif: GRATIS GROOMING + kodenya tampil + tombol SALIN (type=button) di kartu pelanggan; gratis diterima", async () => {
    status.nilai = { ...dasar, stempel: 5, bebas: 5, menujuVoucher: 0, berhak: true, gratisDiterima: 1, voucher: [{ kode: "LYL-AAAA-BBBB", berlakuSampai: "2027-04-30" }] };
    const t = await tampil("c2");
    expect(t).toContain("GRATIS GROOMING"); expect(t).toContain("LYL-AAAA-BBBB"); expect(t).toContain("s/d 30 Apr 2027"); expect(t).toContain("Gratis diterima: 1");
    const b = host!.querySelector<HTMLButtonElement>("button")!;
    expect(b.type).toBe("button"); expect(b.textContent).toContain("SALIN");
  });
  it("dasar baris selalu data-testid kartu-grooming-loyalti dan role=status", async () => {
    status.nilai = dasar;
    await tampil("c3");
    expect(host!.querySelector('[data-testid="kartu-grooming-loyalti"]')?.getAttribute("role")).toBe("status");
  });
});
