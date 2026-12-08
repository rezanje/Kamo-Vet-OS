// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { FormHTMLAttributes, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// PENYESUAIAN-MODAL-WAJIB: layar Penyesuaian Baru. Baris yang menambah stok punya kolom "Modal per unit" (isian otomatis, boleh diubah,
// wajib bila barang belum punya modal), Simpan tertahan sampai semua baris tambah punya modal yang layak, dan Enter tidak pernah memposting.
const s = vi.hoisted(() => ({ simpan: 0, hints: [] as { ids: string[] }[], hintAnswer: null as unknown, forms: [] as FormData[] }));
vi.mock("@/app/(app)/pos/penyesuaian/actions", () => ({
  ambilModalPenyesuaian: async (_wh: string, ids: string[]) => { s.hints.push({ ids }); return s.hintAnswer; },
  simpanPenyesuaian: async (data: FormData) => { s.simpan++; s.forms.push(data); },
}));
vi.mock("@/components/SubmitButton", () => ({ SubmitButton: ({ children, disabled }: { children: ReactNode; disabled?: boolean }) => <button type="submit" disabled={disabled}>{children}</button> }));
vi.mock("@/components/LocalTransactionDraft", () => ({
  LocalTransactionDraft: () => null,
  PreservedForm: ({ action, children, ...props }: { action: (d: FormData) => void | Promise<void>; children: ReactNode } & Omit<FormHTMLAttributes<HTMLFormElement>, "action">) =>
    <form {...props} onSubmit={(e) => { e.preventDefault(); void action(new FormData(e.currentTarget)); }}>{children}</form>,
}));
import { BarisForm } from "@/app/(app)/pos/penyesuaian/baru/BarisForm";
import { FormPenyesuaian } from "@/app/(app)/pos/penyesuaian/baru/FormPenyesuaian";
import { simpanPenyesuaian } from "@/app/(app)/pos/penyesuaian/actions";

const WH = "11111111-1111-4111-8111-111111111111";
const A = "22222222-2222-4222-8222-222222222222"; // modal diketahui
const B = "33333333-3333-4333-8333-333333333333"; // tanpa modal
const C = "44444444-4444-4444-8444-444444444444"; // akan dikurangi
const BARANG = [
  { item_id: A, code: "A1", nama: "Barang A", unit: "PCS", qty: 10 },
  { item_id: B, code: "B1", nama: "Barang B", unit: "PCS", qty: 3 },
  { item_id: C, code: "C1", nama: "Barang C", unit: "PCS", qty: 8 },
];
const HINT_ADA = { hints: [{ item_id: A, unit_cost: 120, sumber: "lapisan stok terakhir gudang" }] };
const HINT_KOSONG = { hints: [{ item_id: B, unit_cost: null, sumber: null }] };

let root: Root, host: HTMLDivElement;
beforeEach(() => { Object.assign(s, { simpan: 0, hints: [], hintAnswer: HINT_ADA, forms: [] }); Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const tampil = (peran: string) => act(async () => root.render(<FormPenyesuaian action={simpanPenyesuaian}><input name="keterangan" /><BarisForm barang={BARANG} scope="t" warehouseId={WH} peran={peran} /></FormPenyesuaian>));
const ketik = (el: HTMLInputElement, v: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
const jumlah = (id: string) => host.querySelectorAll<HTMLInputElement>("tbody tr")[BARANG.findIndex((b) => b.item_id === id)].querySelector<HTMLInputElement>("td:nth-child(4) input")!;
const modalEl = (id: string) => host.querySelectorAll<HTMLInputElement>("tbody tr")[BARANG.findIndex((b) => b.item_id === id)].querySelector<HTMLInputElement>('input[aria-label^="Modal per"]');
const kirim = () => JSON.parse(host.querySelector<HTMLInputElement>('input[name="baris"]')!.value) as { item_id: string; qty_baru: number; unit_cost?: number }[];
const simpanBtn = () => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Simpan penyesuaian")) as HTMLButtonElement;
const enter = async (el: Element, init: KeyboardEventInit = {}) => {
  const ev = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init });
  await act(async () => { el.dispatchEvent(ev); });
  return ev.defaultPrevented;
};

describe("kolom Modal per unit", () => {
  it("baris tambah mengambil modal terakhir sekali, mengisi otomatis (boleh diubah) dan mengirim angka yang tampil", async () => {
    await tampil("ADMIN");
    expect(modalEl(A)).toBeNull();
    await ketik(jumlah(A), "13");           // +3
    expect(s.hints).toEqual([{ ids: [A] }]);
    expect(modalEl(A)!.value).toBe("120");
    expect(host.textContent).toContain("Otomatis dari lapisan stok terakhir gudang");
    expect(host.textContent).toContain("Nilai persediaan bertambah: Rp 360");
    expect(kirim()).toEqual([{ item_id: A, qty_baru: 13, unit_cost: 120 }]);
    expect(simpanBtn().disabled).toBe(false);
    await ketik(jumlah(A), "14");           // mengubah jumlah tidak mengambil ulang
    expect(s.hints).toHaveLength(1);
    await ketik(modalEl(A)!, "150.5");
    expect(kirim()).toEqual([{ item_id: A, qty_baru: 14, unit_cost: 150.5 }]);
    expect(host.textContent).toContain("Nilai persediaan bertambah: Rp 602");
  });

  it("barang tanpa modal di mana pun: kolom WAJIB (Simpan tertahan) sampai diisi", async () => {
    s.hintAnswer = HINT_KOSONG;
    await tampil("OWNER");
    await ketik(jumlah(B), "9");
    expect(modalEl(B)!.value).toBe(""); expect(modalEl(B)!.placeholder).toBe("wajib diisi");
    expect(simpanBtn().disabled).toBe(true);
    expect(host.textContent).toContain("Isi modal per unit untuk 1 barang yang belum punya modal");
    await ketik(modalEl(B)!, "2500");
    expect(simpanBtn().disabled).toBe(false);
    expect(kirim()).toEqual([{ item_id: B, qty_baru: 9, unit_cost: 2500 }]);
    await ketik(modalEl(B)!, "0");
    expect(simpanBtn().disabled).toBe(true); expect(host.textContent).toContain("Modal harus antara Rp 0,01 dan Rp 1.000.000.000 per PCS");
    await ketik(modalEl(B)!, "");
    expect(simpanBtn().disabled).toBe(true);
  });

  it("peran selain Owner/Admin/Admin Umum/Finance: pesan 'Minta Finance/Admin mengisi.', kolom terkunci, tidak bisa simpan", async () => {
    s.hintAnswer = HINT_KOSONG;
    await tampil("STAFF");
    await ketik(jumlah(B), "9");
    expect(host.textContent).toContain("Modal barang ini belum ada. Minta Finance/Admin mengisi.");
    expect(modalEl(B)!.disabled).toBe(true);
    expect(simpanBtn().disabled).toBe(true);
  });

  it("modal terakhir gagal dimuat: peran yang boleh harus mengisi sendiri", async () => {
    s.hintAnswer = { error: "Hanya owner/admin/finance aktif yang bisa melihat modal barang" };
    await tampil("ADMIN_UMUM");
    await ketik(jumlah(A), "13");
    expect(simpanBtn().disabled).toBe(true);
    expect(host.textContent).toContain("Modal terakhir tidak bisa dimuat");
    await ketik(modalEl(A)!, "100");
    expect(simpanBtn().disabled).toBe(false);
    expect(kirim()).toEqual([{ item_id: A, qty_baru: 13, unit_cost: 100 }]);
  });

  it("baris kurang tidak meminta modal dan tidak mengirim unit_cost; dokumen campuran hanya membawa modal di baris tambah", async () => {
    await tampil("ADMIN");
    await ketik(jumlah(C), "5");            // -3
    expect(s.hints).toEqual([]);
    expect(modalEl(C)).toBeNull(); expect(host.textContent).toContain("modal dari stok (FIFO)");
    expect(kirim()).toEqual([{ item_id: C, qty_baru: 5 }]);
    expect(simpanBtn().disabled).toBe(false);
    await ketik(jumlah(A), "11");
    expect(kirim()).toEqual([{ item_id: A, qty_baru: 11, unit_cost: 120 }, { item_id: C, qty_baru: 5 }]);
  });

  it("modal yang sedang dimuat tidak diminta dua kali saat baris lain ikut bertambah", async () => {
    let lepas: (v: unknown) => void = () => {};
    s.hintAnswer = new Promise((r) => { lepas = r; });
    await tampil("ADMIN");
    await ketik(jumlah(A), "13");
    await ketik(jumlah(B), "9");
    expect(s.hints).toEqual([{ ids: [A] }, { ids: [B] }]);
    await act(async () => { lepas({ hints: [] }); });
  });

  it("selama modal dimuat Simpan tertahan", async () => {
    let lepas: (v: unknown) => void = () => {};
    s.hintAnswer = new Promise((r) => { lepas = r; });
    await tampil("ADMIN");
    await ketik(jumlah(A), "13");
    expect(simpanBtn().disabled).toBe(true); expect(host.textContent).toContain("Menunggu modal terakhir dimuat");
    await act(async () => { lepas(HINT_ADA); });
    expect(simpanBtn().disabled).toBe(false);
  });
});

describe("Enter tidak pernah memposting penyesuaian", () => {
  it("Enter di jumlah baru, modal per unit, keterangan dan kotak cari dibatalkan; hanya tombol Simpan yang memposting", async () => {
    await tampil("ADMIN");
    await ketik(jumlah(A), "13");
    const isian = [jumlah(A), modalEl(A)!, host.querySelector<HTMLInputElement>('input[name="keterangan"]')!, host.querySelector<HTMLInputElement>('input[placeholder^="Cari"]')!];
    for (const el of isian) expect(await enter(el)).toBe(true);
    const form = host.querySelector("form")!;
    expect(s.simpan).toBe(0);
    // Enter di tombol dibiarkan (tindakan eksplisit); klik Simpan memposting satu kali
    expect(await enter(simpanBtn())).toBe(false);
    await act(async () => { form.requestSubmit(); });
    expect(s.simpan).toBe(1);
    expect(JSON.parse(String(s.forms[0].get("baris")))).toEqual([{ item_id: A, qty_baru: 13, unit_cost: 120 }]);
  });
});
