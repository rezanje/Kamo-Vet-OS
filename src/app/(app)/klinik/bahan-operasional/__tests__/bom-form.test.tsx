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

const G1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", I1 = "11111111-1111-4111-8111-111111111111", I2 = "22222222-2222-4222-8222-222222222222", I3 = "33333333-3333-4333-8333-333333333333";
const BARANG = [
  { id: I1, code: "GLV-01", nama: "Gloves", satuan: "BOX", stok: 0, units: [{ unit: "BOX", factor: 1 }, { unit: "PAIR", factor: 0.1 }] },
  { id: I2, code: "SPT-03", nama: "Spuit 3 ML", satuan: "PCS", stok: 0, units: [] },
  { id: I3, code: "KPS-09", nama: "Kapas Steril", satuan: "PACK", stok: 0, units: [] },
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
const combos = () => [...host.querySelectorAll<HTMLInputElement>('input[role="combobox"][aria-label="Barang"]')];
const opsi = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
async function fokus(el: HTMLInputElement) { await act(async () => { el.focus(); el.dispatchEvent(new FocusEvent("focus", { bubbles: true })); }); }
async function tekan(el: HTMLElement, key: string) { const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }); await act(async () => { el.dispatchEvent(ev); }); return ev; }
/** Pilih barang di baris ke-i lewat kotak cari: fokus, ketik, klik opsi. */
async function pilih(cari: string, i = 0) {
  const c = combos()[i]; await fokus(c); await ketik(c, cari);
  const o = opsi().find(x => x.textContent?.includes(cari))!;
  await act(async () => { o.click(); });
}
const sel = (label: string) => host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
const inp = (label: string) => host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
const tombol = (teks: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.includes(teks))!;
const klik = (b: HTMLButtonElement) => act(async () => { b.click(); await Promise.resolve(); });

describe("BomForm", () => {
  it("tidak ada <form>; Enter di isian dibatalkan dan tidak menyimpan", async () => {
    await render(form());
    expect(host.querySelector("form")).toBeNull();
    await pilih("Gloves"); await ketik(inp("Jumlah"), "2");
    const ev = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    await act(async () => { inp("Jumlah").dispatchEvent(ev); });
    expect(ev.defaultPrevented).toBe(true);
    expect(s.catat).toHaveLength(0);
  });
  it("menunjukkan stok tersedia per barang dan satuan kecil", async () => {
    await render(form());
    await pilih("Gloves");
    expect(host.textContent).toContain("7,5 BOX");
    expect([...sel("Satuan").options].map(o => o.textContent)).toEqual(["BOX", "PAIR"]);
  });
  it("Simpan mengirim gudang, tanggal, catatan, dan baris; sukses mengosongkan isian dan menyegarkan layar", async () => {
    await render(form());
    await pilih("Gloves"); await ketik(inp("Jumlah"), "5"); await ketik(sel("Satuan"), "PAIR");
    await klik(tombol("Tambah barang"));
    await pilih("Spuit", 1); await ketik(host.querySelectorAll<HTMLInputElement>('input[aria-label="Jumlah"]')[1], "12");
    await klik(tombol("Simpan pemakaian"));
    expect(s.catat).toHaveLength(1);
    expect(s.catat[0]).toMatchObject({ warehouse_id: G1, tanggal: "2026-12-17", catatan: "", rows: [{ item_id: I1, qty: "5", unit: "PAIR" }, { item_id: I2, qty: "12", unit: "" }] });
    expect(host.textContent).toContain("Tersimpan: PBO-2612-0001.");
    expect(s.refresh).toBe(1);
    expect(combos()).toHaveLength(1);
    expect(combos()[0].value).toBe("");
    expect(inp("Jumlah").value).toBe("");
  });
  it("gagal: pesan tampil, isian tetap, kunci yang sama dipakai untuk kirim ulang, kunci baru setelah diubah", async () => {
    s.hasil = { ok: false, error: "Gloves: Stok tidak cukup.", kode: "BOM_STOK" };
    await render(form());
    await pilih("Gloves"); await ketik(inp("Jumlah"), "50");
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

describe("BomForm: pilih barang dengan mengetik", () => {
  it("Barang bukan <select> lagi, melainkan kotak cari (combobox)", async () => {
    await render(form());
    expect(host.querySelector('select[aria-label="Barang"]')).toBeNull();
    expect(combos()).toHaveLength(1);
  });
  it("mengetik menyaring daftar menurut nama atau kode, tanpa peduli huruf besar/kecil", async () => {
    await render(form());
    const c = combos()[0]; await fokus(c);
    expect(opsi()).toHaveLength(3);
    await ketik(c, "gloVES");
    expect(opsi().map(o => o.textContent)).toEqual([expect.stringContaining("Gloves")]);
    await ketik(c, "spt-03");
    expect(opsi().map(o => o.textContent)).toEqual([expect.stringContaining("Spuit 3 ML")]);
    await ketik(c, "zzz");
    expect(opsi()).toHaveLength(0);
    expect(document.body.textContent).toContain("Tidak ada hasil");
  });
  it("tiap opsi menampilkan stok di gudang terpilih; stok 0 ditandai dan tidak bisa dipilih", async () => {
    await render(form());
    await fokus(combos()[0]);
    const per = Object.fromEntries(opsi().map(o => [o.textContent!.split(/Kode|Stok|stok/)[0].trim(), o.textContent!]));
    expect(per["Gloves"]).toContain("7,5 BOX");
    expect(per["Spuit 3 ML"]).toContain("100 PCS");
    expect(per["Kapas Steril"]).toContain("stok 0, tidak bisa dicatat");
    const kapas = opsi().find(o => o.textContent?.includes("Kapas"))!;
    expect(kapas.getAttribute("aria-disabled")).toBe("true");
    await act(async () => { kapas.click(); });
    await klik(tombol("Simpan pemakaian"));
    expect((s.catat[0].rows as { item_id: string }[])[0].item_id).toBe("");
  });
  it("Enter memilih hasil teratas (atau yang disorot) tanpa mengirim apa pun; Esc menutup daftar", async () => {
    await render(form());
    const c = combos()[0]; await fokus(c); await ketik(c, "spu");
    const ev = await tekan(c, "Enter");
    expect(ev.defaultPrevented).toBe(true);
    expect(c.value).toBe("Spuit 3 ML");
    expect(s.catat).toHaveLength(0);
    expect(opsi()).toHaveLength(0);
    await fokus(c); await ketik(c, "g"); expect(opsi().length).toBeGreaterThan(0);
    await tekan(c, "Escape");
    expect(opsi()).toHaveLength(0);
    expect(s.catat).toHaveLength(0);
  });
  it("Enter di kotak cari tidak pernah menyimpan, walau tidak ada hasil", async () => {
    await render(form());
    const c = combos()[0]; await fokus(c); await ketik(c, "zzz");
    const ev = await tekan(c, "Enter");
    expect(ev.defaultPrevented).toBe(true);
    expect(s.catat).toHaveLength(0);
  });
  it("tombol X mengosongkan barang, jumlah, dan satuan baris itu saja", async () => {
    await render(form());
    await pilih("Gloves"); await ketik(inp("Jumlah"), "5"); await ketik(sel("Satuan"), "PAIR");
    await klik(tombol("Tambah barang"));
    await pilih("Spuit", 1); await ketik(host.querySelectorAll<HTMLInputElement>('input[aria-label="Jumlah"]')[1], "9");
    const x = host.querySelector<HTMLButtonElement>('button[aria-label="Hapus pilihan Barang"]')!;
    expect(x).not.toBeNull();
    await klik(x);
    expect(combos()[0].value).toBe("");
    expect(host.querySelectorAll<HTMLInputElement>('input[aria-label="Jumlah"]')[0].value).toBe("");
    expect(host.querySelectorAll<HTMLSelectElement>('select[aria-label="Satuan"]')[0].disabled).toBe(true);
    expect(combos()[1].value).toBe("Spuit 3 ML");
    expect(host.querySelectorAll<HTMLInputElement>('input[aria-label="Jumlah"]')[1].value).toBe("9");
  });
  it("tombol X tidak tampil bila belum ada pilihan", async () => {
    await render(form());
    expect(host.querySelector('button[aria-label="Hapus pilihan Barang"]')).toBeNull();
  });
  it("ganti barang mengembalikan satuan ke bawaan", async () => {
    await render(form());
    await pilih("Gloves"); await ketik(sel("Satuan"), "PAIR");
    expect(sel("Satuan").value).toBe("PAIR");
    await pilih("Spuit");
    expect(sel("Satuan").value).toBe("");
    expect([...sel("Satuan").options].map(o => o.textContent)).toEqual(["PCS"]);
  });
  it("Hapus baris pada satu-satunya baris mengosongkannya (tidak disabled); pada banyak baris menghapus baris", async () => {
    await render(form());
    await pilih("Gloves"); await ketik(inp("Jumlah"), "3");
    const hapus = () => [...host.querySelectorAll<HTMLButtonElement>('button[aria-label="Hapus baris"]')];
    expect(hapus()[0].disabled).toBe(false);
    await klik(hapus()[0]);
    expect(combos()).toHaveLength(1);
    expect(combos()[0].value).toBe("");
    expect(inp("Jumlah").value).toBe("");
    await klik(tombol("Tambah barang"));
    expect(combos()).toHaveLength(2);
    await klik(hapus()[1]);
    expect(combos()).toHaveLength(1);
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
