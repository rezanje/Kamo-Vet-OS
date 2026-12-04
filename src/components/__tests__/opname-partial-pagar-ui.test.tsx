// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// Layar hitung: SO sebagian (pagar menyala) tidak punya tombol "Simpan semua & sesuaikan stok" yang bisa ditekan; menghitung dan Kunci tetap jalan.
const s = vi.hoisted(() => ({ kunci: 0, simpan: 0 }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/components/LocalTransactionDraft", () => ({
  PreservedForm: ({ children, onSubmit }: { children: ReactNode; onSubmit?: (e: never) => void }) => <form onSubmit={(e) => { onSubmit?.(e as never); }}>{children}</form>,
  LocalTransactionDraft: () => null,
}));
vi.mock("@/app/(app)/pos/opname/actions", () => ({
  kunciBaris: async (_o: string, _i: string, qty: number) => { s.kunci++; return { ok: true, qtyFisik: qty }; },
  bukaKunci: async () => ({ ok: true }), periksaJumlahTakWajar: async () => ({ ok: true, janggal: [] }), muatUlangStok: async () => ({ ok: true }),
  simpanHasil: async () => { s.simpan++; },
}));
import { HitungForm } from "@/app/kasir/opname/[id]/HitungForm";

const rows = [{ item_id: "item", code: "ITEM", name: "Fictional item", unit: "PCS", kategori: "Fictional", sell_price: 0 }];
let root: Root, host: HTMLDivElement;
beforeEach(() => { s.kunci = 0; s.simpan = 0; Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
const render = (blokirSimpan?: boolean, terkunci: Record<string, number> = {}) => act(async () => root.render(<HitungForm orderId="order" rows={rows} terkunci={terkunci} blokirSimpan={blokirSimpan} />));
const submitButton = () => [...host.querySelectorAll<HTMLButtonElement>("button[type=submit]")].find((b) => b.textContent?.includes("Simpan semua"));

it("SO global (tanpa blokir): tombol Simpan semua & sesuaikan stok ada dan bisa ditekan setelah ada hitungan; tidak ada keterangan SO partial", async () => {
  await render(undefined, { item: 4 });
  expect(submitButton()).toBeTruthy();
  expect(submitButton()!.disabled).toBe(false);
  expect(host.textContent).not.toContain("SO partial hanya laporan");
  expect(host.querySelector("input[name=tanggal]")).toBeTruthy();
});

it("SO sebagian (pagar menyala): tombol simpan dinonaktifkan dan keterangan resmi tampil", async () => {
  await render(true, { item: 4 });
  const b = submitButton();
  expect(b).toBeTruthy();
  expect(b!.disabled).toBe(true);
  expect(b!.getAttribute("aria-disabled")).toBe("true");
  expect(host.textContent).toContain("SO partial hanya laporan, belum bisa disimpan sebagai penyesuaian. Fitur laporan sedang disiapkan.");
  expect(host.textContent).toContain("menekan Kunci pada setiap barang");
});

it("SO sebagian: menghitung dan Kunci tetap bekerja (hitungan tersimpan lewat kunciBaris)", async () => {
  await render(true);
  await act(async () => {
    const input = host.querySelector<HTMLInputElement>("tbody input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "3");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => [...host.querySelectorAll("tbody button")].find((b) => b.textContent?.trim() === "Kunci")!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  expect(s.kunci).toBe(1);
  expect(host.querySelector<HTMLTableRowElement>("tbody tr")?.cells[4]?.textContent).toBe("3PCS");
  expect(host.textContent).toContain("1 terkunci");
});

it("SO sebagian: barang yang diisi tetapi belum dikunci diberi tahu bahwa harus dikunci (tidak ada tombol simpan semua)", async () => {
  await render(true);
  await act(async () => {
    const input = host.querySelector<HTMLInputElement>("tbody input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "5");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(host.textContent).toContain("belum dikunci");
  expect(host.textContent).toContain("Tekan Kunci agar tersimpan");
});

it("SO sebagian: form tidak pernah mengirim simpanHasil meskipun disubmit paksa (mis. Enter pada isian)", async () => {
  await render(true, { item: 4 });
  await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(s.simpan).toBe(0);
  expect(host.textContent).toContain("SO partial hanya laporan");
});

it("SO global: submit tetap diteruskan seperti sebelumnya (tidak diblokir)", async () => {
  await render(false, { item: 4 });
  expect(submitButton()!.disabled).toBe(false);
  expect(host.textContent).not.toContain("SO partial hanya laporan");
});
