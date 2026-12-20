// @vitest-environment jsdom
// Form "Koreksi tindakan setelah bayar": tagihan dan rekam medis berdampingan, pilih baris + pengganti (termasuk paket), lihat akibat uang, simpan.
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { HasilKoreksi, KonteksKoreksi } from "@/lib/koreksi-tindakan";

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const calls = vi.hoisted(() => ({ quote: [] as FormData[], save: [] as FormData[], saveReply: { ok: true } as { ok: boolean; pesan?: string } }));
const HASIL: HasilKoreksi = { status: "OK", state: "A", invoice_id: U(2), invoice_no: "INV-9", total_before: 350000, total_after: 300000, received: 350000, paid_to_invoice: 300000, selisih: -50000,
  still_due: 0, paid_status: "Lunas", advance: { id: U(8), no_uang_muka: "UMK-1", amount: 50000 } };
vi.mock("../actions", () => ({
  pratinjauKoreksiTindakan: async (f: FormData) => { calls.quote.push(f); return { ok: true, hasil: { ...HASIL, dry: true } }; },
  simpanKoreksiTindakan: async (f: FormData) => { calls.save.push(f); return calls.saveReply.ok ? { ok: true, hasil: HASIL } : { ok: false, pesan: calls.saveReply.pesan }; },
}));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
import { KoreksiTindakanForm } from "../KoreksiTindakanForm";

const KONTEKS: KonteksKoreksi = {
  invoice_id: U(2), invoice_no: "INV-9", visit_id: U(1), total: 350000, paid_status: "Lunas", state: "A", received: 350000, parts: [{ method: "QRIS", amount: 350000 }], refuse: null, has_customer: true,
  invoice_lines: [
    { id: U(10), deskripsi: "Vaksin Rabies", qty: 1, harga: 150000, jenis: "jasa", item_id: null, prescription_item_id: U(20), package_item_id: null, package_name: null, locked: false },
    { id: U(11), deskripsi: "Vaksin FeLV", qty: 1, harga: 200000, jenis: "jasa", item_id: null, prescription_item_id: U(21), package_item_id: null, package_name: null, locked: false },
  ],
  record_rows: [
    { id: U(20), nama: "Vaksin Rabies", qty: 1, harga: 150000, jenis: "jasa", withdrawn: false, on_invoice: true },
    { id: U(21), nama: "Vaksin FeLV", qty: 1, harga: 200000, jenis: "jasa", withdrawn: false, on_invoice: true },
    { id: U(22), nama: "FeLV lama (tertinggal)", qty: 1, harga: 200000, jenis: "jasa", withdrawn: false, on_invoice: false },
  ],
};
const KATALOG = [{ id: U(30), kode: "JS-1", nama: "Jasa Konsultasi", satuan: "kali", harga: 50000, jasa: true, stok: null }];
const PAKET = [{ id: U(40), nama: "Pentacat", harga: 150000, resep: { id: U(40), name: "Pentacat", komponen: [
  { item_id: U(41), name: "Jasa Pentacat", item_type: "Jasa", base_unit: "kali", qty: 1, unit: "kali", factor: 1 },
  { item_id: U(42), name: "Vaksin Pentacat", item_type: "Persediaan", base_unit: "pcs", qty: 1, unit: "pcs", factor: 1 },
] } }];
const HARGA = { [U(41)]: { satuan: "kali", harga: 100000, units: [] }, [U(42)]: { satuan: "pcs", harga: 50000, units: [] } };

let root: Root, host: HTMLDivElement;
const btn = (t: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim().includes(t))!;
const cb = (label: string) => host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
async function ketik(sel: string, v: string) { await act(async () => { const i = host.querySelector<HTMLInputElement>(sel)!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(i, v); i.dispatchEvent(new Event("input", { bubbles: true })); }); }
async function render(konteks = KONTEKS) {
  await act(async () => root.render(<KoreksiTindakanForm visitId={U(1)} invoiceId={U(2)} konteks={konteks} katalog={KATALOG} paket={PAKET} hargaItem={HARGA} requestKey="kunci-9" kembaliHref="/klinik/pembayaran/v" />));
}
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); calls.quote = []; calls.save = []; calls.saveReply = { ok: true };
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await render();
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

it("menampilkan tagihan dan rekam medis berdampingan, baris rekam medis yang tertinggal ditandai, dan satu nomor tagihan", () => {
  expect(host.textContent).toContain("Tagihan sekarang"); expect(host.textContent).toContain("Rekam medis");
  expect(host.textContent).toContain("Vaksin FeLV × 1"); expect(host.textContent).toContain("FeLV lama (tertinggal)");
  expect(host.textContent).toContain("tidak ada di tagihan");
  expect(host.textContent).toContain("INV-9"); expect(host.textContent).toContain("tidak ada tagihan baru");
  expect(host.textContent).not.toMatch(/RPC|journal|idempot/i);
});
it("langkah 1-3: tandai baris, pilih paket pengganti, lihat akibat, simpan; kunci dan muatan benar", async () => {
  expect(btn("Simpan koreksi").disabled).toBe(true);
  await act(async () => cb("Ganti atau buang Vaksin FeLV").click());
  await ketik("#cari-pengganti", "penta");
  await act(async () => (host.querySelector("[role=listbox] button") as HTMLButtonElement).click());
  expect(host.querySelector("[data-testid=akibat-uang]")!.textContent).toContain("Rp 300.000");      // 150.000 tetap + paket 150.000
  expect(host.querySelector("[data-testid=akibat-uang]")!.textContent).toMatch(/Kelebihan Rp 50\.000 disimpan sebagai Uang Muka/);
  await ketik("#alasan-koreksi", "Salah item, seharusnya Pentacat");
  expect(btn("Simpan koreksi").disabled).toBe(true);                                                 // belum ada pratinjau
  await act(async () => btn("Lihat akibat uang").click());
  expect(calls.quote.length).toBe(1);
  expect(host.querySelector("[data-testid=hasil-pratinjau]")!.textContent).toContain("UMK-1");
  await act(async () => host.querySelector<HTMLInputElement>("input[type=checkbox]:not([aria-label])")!.click());
  expect(btn("Simpan koreksi").disabled).toBe(false);
  await act(async () => btn("Simpan koreksi").click());
  expect(calls.save.length).toBe(1);
  const f = calls.save[0];
  expect([f.get("invoice_id"), f.get("reason"), f.get("request_key")]).toEqual([U(2), "Salah item, seharusnya Pentacat", "kunci-9"]);
  expect(JSON.parse(String(f.get("remove")))).toEqual([{ invoice_item_id: U(11) }]);
  const add = JSON.parse(String(f.get("add"))) as { item_id: string; qty: number; price: number; package_item_id: string; package_qty: number }[];
  expect(add.length).toBe(2); expect(add.every((a) => a.package_item_id === U(40) && a.package_qty === 1)).toBe(true);
  expect(add.reduce((a, b) => a + b.qty * b.price, 0)).toBe(150000);
  expect(host.textContent).toContain("Koreksi INV-9 tersimpan"); expect(host.textContent).toContain("UMK-1");
  expect(host.querySelector("a[href='/kas-bank/refund']")).not.toBeNull();
});
it("baris rekam medis yatim dapat ditarik (dikirim sebagai prescription_item_id)", async () => {
  await act(async () => cb("Tarik dari penagihan FeLV lama (tertinggal)").click());
  await ketik("#cari-pengganti", "konsul");
  await act(async () => (host.querySelector("[role=listbox] button") as HTMLButtonElement).click());
  await ketik("#alasan-koreksi", "Rekam medis tertinggal");
  await act(async () => btn("Lihat akibat uang").click());
  expect(JSON.parse(String(calls.quote[0].get("remove")))).toEqual([{ prescription_item_id: U(22) }]);
});
it("tidak boleh mengosongkan semua baris: tombol pratinjau dan simpan terkunci, ada penjelasan", async () => {
  await act(async () => cb("Ganti atau buang Vaksin Rabies").click());
  await act(async () => cb("Ganti atau buang Vaksin FeLV").click());
  expect(host.textContent).toMatch(/Semua baris tidak boleh dikosongkan/);
  expect(btn("Lihat akibat uang").disabled).toBe(true); expect(btn("Simpan koreksi").disabled).toBe(true);
});
it("galat simpan tampil sebagai pesan jelas dan form tetap terbuka (tidak dianggap tersimpan)", async () => {
  await act(async () => cb("Ganti atau buang Vaksin FeLV").click());
  await ketik("#cari-pengganti", "konsul");
  await act(async () => (host.querySelector("[role=listbox] button") as HTMLButtonElement).click());
  await ketik("#alasan-koreksi", "Salah item"); await act(async () => btn("Lihat akibat uang").click());
  await act(async () => host.querySelector<HTMLInputElement>("input[type=checkbox]:not([aria-label])")!.click());
  calls.saveReply = { ok: false, pesan: "Buka shift klinik Anda dulu." };
  await act(async () => btn("Simpan koreksi").click());
  expect(host.querySelector("[role=alert]")!.textContent).toContain("Buka shift klinik Anda dulu.");
  expect(host.textContent).not.toContain("Koreksi INV-9 tersimpan");
  expect(btn("Simpan koreksi")).toBeTruthy();
});
it("keadaan B (penerimaan sudah dibatalkan): peringatan jangan tagih ulang tampil di form", async () => {
  await act(async () => root.unmount()); root = createRoot(host);
  await render({ ...KONTEKS, state: "B", paid_status: "Belum Lunas" });
  expect(host.textContent).toMatch(/Jangan tagih ulang/);
});
it("uang muka kwitansi yang sama ikut dicatat ulang: dijelaskan di form (nomor + jumlah); tidak tampil bila tidak ada", async () => {
  expect(host.querySelector("[data-testid=uang-muka-ikut]")).toBeNull();
  await act(async () => root.unmount()); root = createRoot(host);
  await render({ ...KONTEKS, received: 390000, received_invoice: 350000, advance_carry: 40000, advance_carry_nos: ["UMK-7"] });
  const p = host.querySelector("[data-testid=uang-muka-ikut]")!;
  expect(p.textContent).toContain("UMK-7"); expect(p.textContent).toContain("Rp 40.000");
});
