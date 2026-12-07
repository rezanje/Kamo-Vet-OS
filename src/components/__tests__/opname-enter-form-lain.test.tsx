// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Layar opname LAIN yang punya bahaya sama (Enter di isian mengirim form): opname inventaris operasional (simpanOpnameOperasional),
// pembuatan perintah SO (kotak cari lingkup barang membuat SO sebelum waktunya) dan form ubah laporan SO (Owner).
const s = vi.hoisted(() => ({ operasional: 0, buat: 0, ubah: 0, batal: 0 }));
vi.mock("@/app/(app)/pos/inventaris-operasional/actions", () => ({ simpanOpnameOperasional: async () => { s.operasional++; } }));
vi.mock("@/components/SubmitButton", () => ({ SubmitButton: ({ children, disabled }: { children: ReactNode; disabled?: boolean }) => <button type="submit" disabled={disabled}>{children}</button> }));
vi.mock("@/components/LocalTransactionDraft", () => ({ LocalTransactionDraft: () => null }));
vi.mock("@/app/(app)/pos/opname/actions", () => ({ ubahLaporan: async () => { s.ubah++; }, batalkanLaporan: async () => { s.batal++; } }));
import { OpnameForm } from "@/app/(app)/pos/inventaris-operasional/opname/OpnameForm";
import { LingkupPicker } from "@/app/kasir/opname/baru/LingkupPicker";
import { LaporanKelola } from "@/app/(app)/pos/opname/[id]/LaporanKelola";
import { jagaEnterForm } from "@/lib/enter-tidak-simpan";

let root: Root, host: HTMLDivElement;
beforeEach(() => { Object.assign(s, { operasional: 0, buat: 0, ubah: 0, batal: 0 }); Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
const enter = async (el: Element, init: KeyboardEventInit = {}) => {
  const ev = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init });
  await act(async () => { el.dispatchEvent(ev); });
  return ev.defaultPrevented;
};
const ketik = (el: HTMLInputElement | HTMLTextAreaElement, v: string) => act(async () => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});

describe("opname inventaris operasional (OpnameForm)", () => {
  const ITEMS = ["a", "b", "c"].map((id) => ({ id, nama: `Barang ${id}`, satuan: "buah", qty: 3, revision: 1, updated_at: "" }));
  it("Enter di jumlah fisik, alasan selisih dan catatan dibatalkan; Enter di jumlah pindah ke baris berikutnya (Shift+Enter sebelumnya); tidak menyimpan", async () => {
    await act(async () => root.render(<OpnameForm branchId="br" requestKey="rk" items={ITEMS} />));
    const jumlah = ["a", "b", "c"].map((id) => host.querySelector<HTMLInputElement>(`#fisik-${id}`)!);
    jumlah[0].focus();
    expect(await enter(jumlah[0])).toBe(true); expect(document.activeElement).toBe(jumlah[1]);
    expect(await enter(jumlah[1])).toBe(true); expect(document.activeElement).toBe(jumlah[2]);
    expect(await enter(jumlah[2])).toBe(true); expect(document.activeElement).toBe(jumlah[2]);
    expect(await enter(jumlah[2], { shiftKey: true })).toBe(true); expect(document.activeElement).toBe(jumlah[1]);
    for (const el of [host.querySelector("input[name=alasan_a]")!, host.querySelector("input[name=catatan]")!]) expect(await enter(el)).toBe(true);
    expect(s.operasional).toBe(0);
    for (const el of jumlah) expect(el.getAttribute("enterkeyhint")).toBe("next");
  });
});

describe("pembuatan perintah SO (LingkupPicker)", () => {
  it("Enter di kotak cari barang tidak membuat SO (dibatalkan)", async () => {
    await act(async () => root.render(<form action={async () => { s.buat++; }}><LingkupPicker items={[{ id: "1", code: "A", name: "Pakan", kategori: "Pakan" }]} scope="x" defaultMode="parsial" /></form>));
    const cari = host.querySelector<HTMLInputElement>('input[placeholder^="Cari nama"]')!;
    expect(cari).toBeTruthy();
    expect(await enter(cari)).toBe(true);
    expect(s.buat).toBe(0);
  });
});

describe("ubah laporan SO (LaporanKelola, Owner)", () => {
  const baris = [1, 2].map((n) => ({ item_id: `i${n}`, kode: `K${n}`, nama: `Barang ${n}`, satuan: "PCS", qty_fisik: 5 }));
  it("Enter di isian 'Fisik baru' dibatalkan dan pindah baris; di kotak alasan (textarea) Enter tetap baris baru", async () => {
    await act(async () => root.render(<LaporanKelola orderId="o" laporanId="l" kembali="pos" baris={baris} />));
    await act(async () => host.querySelector<HTMLButtonElement>('[data-aksi="ubah"]')!.click());
    const [a, b] = [...host.querySelectorAll<HTMLInputElement>('form[data-form="ubah"] input[type=number]')];
    a.focus(); await ketik(a, "9");
    expect(await enter(a)).toBe(true); expect(document.activeElement).toBe(b);
    const alasan = host.querySelector<HTMLTextAreaElement>("#alasan-ubah")!;
    expect(await enter(alasan)).toBe(false);
    expect(s.ubah).toBe(0);
  });
});

describe("jagaEnterForm (unit)", () => {
  it("textarea, tombol dan tautan dibiarkan; input teks/angka/tanggal/kotak centang dan select dibatalkan; Enter ditahan/IME tidak melompat", async () => {
    await act(async () => root.render(<form onKeyDownCapture={jagaEnterForm}>
      <textarea id="ta" /><button type="button" id="bt">x</button><a href="#x" id="ln">x</a>
      <input id="tx" /><input id="nm" type="number" /><input id="dt" type="date" /><input id="cb" type="checkbox" /><select id="sl"><option>1</option></select>
      <input id="n1" type="number" data-hitung-fisik="1" /><input id="n0" type="number" data-hitung-fisik="0" />
    </form>));
    const e = (id: string, init: KeyboardEventInit = {}) => enter(host.querySelector("#" + id)!, init);
    for (const id of ["ta", "bt", "ln"]) expect(await e(id)).toBe(false);
    for (const id of ["tx", "nm", "dt", "cb", "sl"]) expect(await e(id)).toBe(true);
    // urutan menurut nomor atribut (bukan urutan DOM): n0 lebih dulu dari n1
    host.querySelector<HTMLInputElement>("#n0")!.focus();
    await e("n0"); expect(document.activeElement?.id).toBe("n1");
    await e("n1", { repeat: true }); expect(document.activeElement?.id).toBe("n1");
    await e("n1", { shiftKey: true }); expect(document.activeElement?.id).toBe("n0");
    // tombol lain selain Enter tidak disentuh
    const ev = new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true });
    await act(async () => { host.querySelector("#tx")!.dispatchEvent(ev); });
    expect(ev.defaultPrevented).toBe(false);
  });
});
