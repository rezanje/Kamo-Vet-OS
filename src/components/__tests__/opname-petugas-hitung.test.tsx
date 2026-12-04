// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// Layar hitung: "Dikunci oleh" per barang terkunci (nama dari jejak server) dan alasan Buka bila SO mewajibkan petugas. Kolom hitungan tidak berubah.
const s = vi.hoisted(() => ({ bukaCalls: [] as unknown[][], kunciCalls: 0, bukaResult: { ok: true } as { ok: boolean; pesan?: string } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/components/LocalTransactionDraft", () => ({ PreservedForm: ({ children }: { children: ReactNode }) => <form>{children}</form>, LocalTransactionDraft: () => null }));
vi.mock("@/app/(app)/pos/opname/actions", () => ({
  kunciBaris: async (_o: string, _i: string, qty: number) => { s.kunciCalls++; return { ok: true, qtyFisik: qty }; },
  bukaKunci: async (...a: unknown[]) => { s.bukaCalls.push(a); return s.bukaResult; },
  periksaJumlahTakWajar: async () => ({ ok: true, janggal: [] }), muatUlangStok: async () => ({ ok: true }), simpanHasil: async () => {},
}));
import { HitungForm } from "@/app/kasir/opname/[id]/HitungForm";

const rows = [{ item_id: "i1", code: "I1", name: "Pakan A", unit: "PCS", kategori: "Pakan", sell_price: 0 }, { item_id: "i2", code: "I2", name: "Pakan B", unit: "PCS", kategori: "Pakan", sell_price: 0 }];
let root: Root, host: HTMLDivElement;
beforeEach(() => { s.bukaCalls = []; s.kunciCalls = 0; s.bukaResult = { ok: true }; Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { vi.restoreAllMocks(); await act(async () => root.unmount()); host.remove(); });
const render = (props: Record<string, unknown> = {}) => act(async () => root.render(<HitungForm orderId="order" rows={rows} terkunci={{ i1: 5 }} {...props} />));
const tombol = (nama: string) => [...host.querySelectorAll("tbody button")].find((b) => b.textContent?.trim() === nama)!;
const klik = (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); });

it("barang terkunci menampilkan 'Dikunci oleh <nama>' di kolom nama; kolom hitungan tidak berubah; barang belum dikunci tanpa keterangan", async () => {
  await render({ dikunciOleh: { i1: "Santhi Yanithasari" } });
  const baris = [...host.querySelectorAll<HTMLTableRowElement>("tbody tr")];
  expect(baris[0].cells[1].querySelector("[data-dikunci-oleh]")?.textContent).toBe("Dikunci oleh Santhi Yanithasari");
  expect(baris[0].cells[4].textContent).toBe("5PCS");
  expect(baris[1].querySelector("[data-dikunci-oleh]")).toBeNull();
});

it("tanpa data pengunci (database lama / gagal baca): tidak ada keterangan, layar seperti dulu", async () => {
  await render();
  expect(host.querySelector("[data-dikunci-oleh]")).toBeNull();
  expect(host.querySelector<HTMLTableRowElement>("tbody tr")!.cells[4].textContent).toBe("5PCS");
});

it("barang yang baru dikunci di layar ini diberi keterangan 'kamu'", async () => {
  await render({ terkunci: {} });
  await act(async () => {
    const input = host.querySelector<HTMLInputElement>("tbody input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "3");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await klik(tombol("Kunci"));
  expect(s.kunciCalls).toBe(1);
  expect(host.querySelector("[data-dikunci-oleh]")?.textContent).toBe("Dikunci oleh kamu");
});

it("wajib petugas MATI: Buka tidak bertanya alasan; bukaKunci dipanggil tanpa alasan (perilaku lama)", async () => {
  const prompt = vi.spyOn(window, "prompt").mockReturnValue("tidak dipakai");
  await render({ dikunciOleh: { i1: "Santhi" } });
  await klik(tombol("Buka"));
  expect(prompt).not.toHaveBeenCalled();
  expect(s.bukaCalls).toEqual([["order", "i1", undefined]]);
  expect(host.querySelector("[data-dikunci-oleh]")).toBeNull();
});

it("wajib petugas MENYALA: Buka meminta alasan dan meneruskannya (dipangkas)", async () => {
  const prompt = vi.spyOn(window, "prompt").mockReturnValue("  salah hitung rak 3  ");
  await render({ wajibPetugas: true });
  await klik(tombol("Buka"));
  expect(prompt).toHaveBeenCalledTimes(1); expect(String(prompt.mock.calls[0][0])).toContain("Pakan A");
  expect(s.bukaCalls).toEqual([["order", "i1", "salah hitung rak 3"]]);
});

it("wajib petugas MENYALA: dibatalkan atau alasan terlalu pendek -> tidak memanggil bukaKunci, kunci tetap", async () => {
  const prompt = vi.spyOn(window, "prompt").mockReturnValue(null);
  await render({ wajibPetugas: true });
  await klik(tombol("Buka"));
  expect(s.bukaCalls).toEqual([]);
  prompt.mockReturnValue("ab");
  await klik(tombol("Buka"));
  expect(s.bukaCalls).toEqual([]);
  expect(host.textContent).toContain("mewajibkan alasan (minimal 3 huruf)");
  expect(host.querySelector<HTMLTableRowElement>("tbody tr")!.cells[4].textContent).toBe("5PCS");
});

it("penolakan database (bukan petugas) ditampilkan sebagai pesan dan barang tetap terkunci", async () => {
  vi.spyOn(window, "prompt").mockReturnValue("alasan sah");
  s.bukaResult = { ok: false, pesan: "SO ini mewajibkan petugas. Akun kamu bukan petugas." };
  await render({ wajibPetugas: true });
  await klik(tombol("Buka"));
  expect(host.textContent).toContain("SO ini mewajibkan petugas. Akun kamu bukan petugas.");
  expect(host.querySelector<HTMLTableRowElement>("tbody tr")!.cells[4].textContent).toBe("5PCS");
});
