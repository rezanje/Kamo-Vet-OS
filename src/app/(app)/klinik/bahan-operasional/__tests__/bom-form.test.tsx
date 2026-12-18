// @vitest-environment jsdom
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({
  catat: [] as { request_key: string; warehouse_id: string; tanggal: string; catatan: string; rows: unknown }[],
  batal: [] as { doc_id: string; alasan: string; request_key: string }[],
  hasil: { ok: true, pesan: "Tersimpan: PBO-2612-0001." } as { ok: true; pesan: string } | { ok: false; error: string; kode: string | null },
  refresh: 0,
}));
vi.mock("../actions", () => ({
  catatBom: async (x: (typeof s.catat)[number]) => { s.catat.push(x); return s.hasil; },
  batalBom: async (x: (typeof s.batal)[number]) => { s.batal.push(x); return s.hasil; },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => { s.refresh++; } }) }));
import { BatalBom } from "../BatalBom";
import { BomForm } from "../BomForm";

const G1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", I1 = "11111111-1111-4111-8111-111111111111", I2 = "22222222-2222-4222-8222-222222222222";
const BARANG = [
  { id: I1, code: "G", nama: "Gloves", satuan: "BOX", stok: 0, units: [{ unit: "BOX", factor: 1 }, { unit: "PAIR", factor: 0.1 }] },
  { id: I2, code: "S", nama: "Spuit 3 ML", satuan: "PCS", stok: 0, units: [] },
];
let root: Root, host: HTMLDivElement;
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); s.catat = []; s.batal = []; s.refresh = 0; s.hasil = { ok: true, pesan: "Tersimpan: PBO-2612-0001." };
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const render = (node: React.ReactNode) => act(async () => root.render(node));
const form = (owner = false) => <BomForm gudang={[{ id: G1, name: "WH VET A", branch_id: "b" }]} barang={BARANG} stok={{ [G1]: { [I1]: 7.5, [I2]: 100 } }} hariIni="2026-12-17" mundurHari={1} owner={owner} />;
async function ketik(el: HTMLInputElement | HTMLSelectElement, v: string) {
  await act(async () => {
    const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, v);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
}
const sel = (label: string) => host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
const inp = (label: string) => host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
const tombol = (teks: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.includes(teks))!;
const klik = (b: HTMLButtonElement) => act(async () => { b.click(); await Promise.resolve(); });

describe("BomForm", () => {
  it("tidak ada <form>; Enter di isian dibatalkan dan tidak menyimpan", async () => {
    await render(form());
    expect(host.querySelector("form")).toBeNull();
    await ketik(sel("Barang"), I1); await ketik(inp("Jumlah"), "2");
    const ev = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    await act(async () => { inp("Jumlah").dispatchEvent(ev); });
    expect(ev.defaultPrevented).toBe(true);
    expect(s.catat).toHaveLength(0);
  });
  it("menunjukkan stok tersedia per barang dan satuan kecil", async () => {
    await render(form());
    await ketik(sel("Barang"), I1);
    expect(host.textContent).toContain("7,5 BOX");
    expect([...sel("Satuan").options].map(o => o.textContent)).toEqual(["BOX", "PAIR"]);
  });
  it("Simpan mengirim gudang, tanggal, catatan, dan baris; sukses mengosongkan isian dan menyegarkan layar", async () => {
    await render(form());
    await ketik(sel("Barang"), I1); await ketik(inp("Jumlah"), "5"); await ketik(sel("Satuan"), "PAIR");
    await klik(tombol("Tambah barang"));
    const sat = host.querySelectorAll<HTMLSelectElement>('select[aria-label="Barang"]');
    await ketik(sat[1], I2); await ketik(host.querySelectorAll<HTMLInputElement>('input[aria-label="Jumlah"]')[1], "12");
    await klik(tombol("Simpan pemakaian"));
    expect(s.catat).toHaveLength(1);
    expect(s.catat[0]).toMatchObject({ warehouse_id: G1, tanggal: "2026-12-17", catatan: "", rows: [{ item_id: I1, qty: "5", unit: "PAIR" }, { item_id: I2, qty: "12", unit: "" }] });
    expect(host.textContent).toContain("Tersimpan: PBO-2612-0001.");
    expect(s.refresh).toBe(1);
    expect(host.querySelectorAll('select[aria-label="Barang"]')).toHaveLength(1);
    expect(inp("Jumlah").value).toBe("");
  });
  it("gagal: pesan tampil, isian tetap, kunci yang sama dipakai untuk kirim ulang, kunci baru setelah diubah", async () => {
    s.hasil = { ok: false, error: "Gloves: Stok tidak cukup.", kode: "BOM_STOK" };
    await render(form());
    await ketik(sel("Barang"), I1); await ketik(inp("Jumlah"), "50");
    await klik(tombol("Simpan pemakaian"));
    expect(host.textContent).toContain("Gloves: Stok tidak cukup.");
    expect(inp("Jumlah").value).toBe("50");
    expect(s.refresh).toBe(0);
    await klik(tombol("Simpan pemakaian"));
    expect(s.catat[1].request_key).toBe(s.catat[0].request_key);
    await ketik(inp("Jumlah"), "7");
    await klik(tombol("Simpan pemakaian"));
    expect(s.catat[2].request_key).not.toBe(s.catat[0].request_key);
  });
  it("tanggal non-Owner dibatasi mundur sesuai setelan; Owner tanpa batas bawah", async () => {
    await render(form(false));
    const t = host.querySelector<HTMLInputElement>('input[type="date"]')!;
    expect(t.min).toBe("2026-12-16"); expect(t.max).toBe("2026-12-17");
    await act(async () => root.render(form(true)));
    expect(host.querySelector<HTMLInputElement>('input[type="date"]')!.min).toBe("");
  });
  it("tanpa gudang atau daftar barang kosong: pesan, bukan formulir", async () => {
    await render(<BomForm gudang={[]} barang={BARANG} stok={{}} hariIni="2026-12-17" mundurHari={1} owner={false} />);
    expect(host.textContent).toContain("tidak punya gudang klinik");
    await act(async () => root.render(<BomForm gudang={[{ id: G1, name: "W", branch_id: "b" }]} barang={[]} stok={{}} hariIni="2026-12-17" mundurHari={1} owner={false} />));
    expect(host.textContent).toContain("Daftar Bahan Operasional Medis masih kosong");
  });
});

describe("BatalBom", () => {
  it("tombol Ya, batalkan baru aktif setelah alasan >= 5 huruf; Enter tidak mengirim", async () => {
    await render(<BatalBom docId={I1} noDok="PBO-2612-0001" />);
    await klik(tombol("Batalkan"));
    const ya = tombol("Ya, batalkan");
    expect(ya.disabled).toBe(true);
    const alasan = host.querySelector<HTMLInputElement>("input")!;
    await ketik(alasan, "ab");
    expect(tombol("Ya, batalkan").disabled).toBe(true);
    await ketik(alasan, "salah input");
    const ev = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    await act(async () => { alasan.dispatchEvent(ev); });
    expect(ev.defaultPrevented).toBe(true); expect(s.batal).toHaveLength(0);
    await klik(tombol("Ya, batalkan"));
    expect(s.batal).toEqual([{ doc_id: I1, alasan: "salah input", request_key: expect.any(String) }]);
    expect(s.refresh).toBe(1);
  });
  it("gagal: pesan tampil dan layar tidak disegarkan", async () => {
    s.hasil = { ok: false, error: "Hanya Owner yang boleh melakukan ini.", kode: "BOM_OWNER" };
    await render(<BatalBom docId={I1} noDok="PBO-2612-0001" />);
    await klik(tombol("Batalkan")); await ketik(host.querySelector<HTMLInputElement>("input")!, "salah input");
    await klik(tombol("Ya, batalkan"));
    expect(host.textContent).toContain("Hanya Owner");
    expect(s.refresh).toBe(0);
  });
});

describe("pagar statis folder bahan-operasional", () => {
  const dir = join(process.cwd(), "src/app/(app)/klinik/bahan-operasional");
  const berkas = (d: string): string[] => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? (n === "__tests__" ? [] : berkas(p)) : [p]; });
  const tanpaKomentar = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  it("tidak ada <form> penulis di komponen/halaman", () => {
    for (const f of berkas(dir).filter(x => /\.tsx$/.test(x))) expect(tanpaKomentar(readFileSync(f, "utf8")), f).not.toMatch(/<form[\s>]/);
  });
  it("aksi server hanya memanggil RPC bahan_ops_medis_* (batal, catat, item_set, setel) dan tidak menulis tabel langsung", () => {
    const t = tanpaKomentar(readFileSync(join(dir, "actions.ts"), "utf8"));
    expect([...t.matchAll(/\.rpc\("([a-z_]+)"/g)].map(m => m[1]).sort()).toEqual(["bahan_ops_medis_batal", "bahan_ops_medis_catat", "bahan_ops_medis_item_set", "bahan_ops_medis_setel"]);
    expect(t).not.toMatch(/\.(insert|update|delete|upsert)\(/);
  });
});
