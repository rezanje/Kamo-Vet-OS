// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { PetugasPicker } from "@/components/PetugasPicker";

// Dialog pilih petugas pada layar buat SO: akun aktif dipilih satu per satu, tiap petugas boleh dibatasi pada satu kategori;
// yang dikirim ke server adalah entri `petugas` = "<akun>" atau "<akun>|<kategori>".
const A = "10000000-0000-4000-8000-00000000000a";
const B = "10000000-0000-4000-8000-00000000000b";
const K1 = "20000000-0000-4000-8000-000000000001";
const calon = [
  { user_id: A, full_name: "Santhi Yanithasari", role: "ADMIN" },
  { user_id: B, full_name: "Dimas Cahyana", role: "STAFF" },
];
const kategori = [{ id: K1, name: "Makanan kucing" }];
let root: Root, host: HTMLDivElement;
beforeEach(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
const render = (props: Partial<Parameters<typeof PetugasPicker>[0]> = {}) => act(async () => root.render(<PetugasPicker calon={calon} kategori={kategori} {...props} />));
const click = (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
const hidden = () => [...host.querySelectorAll<HTMLInputElement>("input[type=hidden][name=petugas]")].map((i) => i.value);
const bukaDialog = () => click([...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Pilih petugas"))!);
const centang = (nama: string) => click(host.querySelector<HTMLInputElement>(`input[aria-label="Pilih ${nama}"]`)!);

it("awalnya tanpa petugas: tidak ada entri terkirim, ringkasan menyebut boleh kosong, dialog tertutup", async () => {
  await render();
  expect(hidden()).toEqual([]);
  expect(host.querySelector("[role=dialog]")).toBeNull();
  expect(host.querySelector("[data-petugas-ringkas]")?.textContent).toContain("boleh kosong");
});

it("tombol membuka dialog dengan semua akun kandidat; Selesai menutupnya", async () => {
  await render(); await bukaDialog();
  const dialog = host.querySelector("[role=dialog]")!;
  expect(dialog.getAttribute("aria-modal")).toBe("true");
  expect(dialog.textContent).toContain("Santhi Yanithasari"); expect(dialog.textContent).toContain("Dimas Cahyana");
  expect(dialog.textContent).toContain("Admin"); expect(dialog.textContent).toContain("Staf");
  await click([...dialog.querySelectorAll("button")].find((b) => b.textContent === "Selesai")!);
  expect(host.querySelector("[role=dialog]")).toBeNull();
});

it("memilih akun mengirim entri hidden; membatalkan centang menghapusnya", async () => {
  await render(); await bukaDialog(); await centang("Santhi Yanithasari"); await centang("Dimas Cahyana");
  expect(hidden()).toEqual([A, B]);
  expect(host.querySelector("[data-petugas-ringkas]")?.textContent).toContain("Santhi Yanithasari, Dimas Cahyana");
  await centang("Santhi Yanithasari");
  expect(hidden()).toEqual([B]);
});

it("petugas bisa dibatasi pada satu kategori: entri berbentuk akun|kategori; kembali ke 'Semua barang' = akun saja", async () => {
  await render(); await bukaDialog(); await centang("Dimas Cahyana");
  const pilihan = host.querySelector<HTMLSelectElement>('select[aria-label="Lingkup Dimas Cahyana"]')!;
  expect(pilihan.textContent).toContain("Semua barang di SO"); expect(pilihan.textContent).toContain("Kategori: Makanan kucing");
  await act(async () => { pilihan.value = K1; pilihan.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(hidden()).toEqual([`${B}|${K1}`]);
  expect(host.querySelector("[data-petugas-ringkas]")?.textContent).toContain("Dimas Cahyana (Makanan kucing)");
  await act(async () => { pilihan.value = ""; pilihan.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(hidden()).toEqual([B]);
});

it("pencarian menyaring daftar; tidak ada yang cocok -> keterangan", async () => {
  await render(); await bukaDialog();
  const cari = host.querySelector<HTMLInputElement>('input[aria-label="Cari akun"]')!;
  const set = (v: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(cari, v); cari.dispatchEvent(new Event("input", { bubbles: true })); });
  await set("dimas"); expect(host.querySelectorAll("input[type=checkbox]")).toHaveLength(1);
  await set("staf"); expect(host.textContent).toContain("Dimas Cahyana"); expect(host.textContent).not.toContain("Santhi Yanithasari");
  await set("zzz"); expect(host.textContent).toContain("Tidak ada akun yang cocok.");
});

it("daftar akun tidak terbaca (kosong): tombol nonaktif, SO tetap bisa dibuat tanpa petugas", async () => {
  await render({ calon: [] });
  expect(host.querySelector<HTMLButtonElement>("button")!.disabled).toBe(true);
  expect(host.textContent).toContain("SO tetap bisa dibuat tanpa petugas");
  expect(hidden()).toEqual([]);
});

it("tanpa daftar kategori tidak ada pilihan lingkup (SO tanpa kategori)", async () => {
  await render({ kategori: [] }); await bukaDialog(); await centang("Santhi Yanithasari");
  expect(host.querySelector("select")).toBeNull();
  expect(hidden()).toEqual([A]);
});

// Putaran review 1 (F2): PetugasPicker dirender DI DALAM <form action={buatPerintah}> pada /kasir/opname/baru dan /pos/opname/baru. Enter pada kotak cari
// (atau centang/pilihan) mengirim form dan membuat SO sebelum waktunya. jsdom tidak menjalankan pengiriman implisit, jadi yang diuji adalah keydown Enter
// DIBATALKAN (preventDefault) pada setiap isian di dialog; pengiriman implisit sungguhan diperiksa di peramban nyata (lihat bukti CDP di brief).
const keydown = (el: Element, key: string) => {
  const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  act(() => { el.dispatchEvent(ev); });
  return ev;
};
const dalamForm = async (props: Partial<Parameters<typeof PetugasPicker>[0]> = {}) => {
  const submits: Event[] = [];
  await act(async () => root.render(<form onSubmit={(e) => { e.preventDefault(); submits.push(e.nativeEvent); }}><PetugasPicker calon={calon} kategori={kategori} {...props} /></form>));
  return submits;
};

it("Enter pada kotak cari akun dibatalkan (tidak mengirim form pembuat SO)", async () => {
  await dalamForm(); await bukaDialog();
  const cari = host.querySelector<HTMLInputElement>('input[aria-label="Cari akun"]')!;
  expect(cari.closest("form")).not.toBeNull(); // bukti bahwa kotak cari memang di dalam form
  expect(keydown(cari, "Enter").defaultPrevented).toBe(true);
});

it("Enter pada centang akun dan pada pilihan lingkup dibatalkan juga", async () => {
  await dalamForm(); await bukaDialog(); await centang("Dimas Cahyana");
  expect(keydown(host.querySelector('input[aria-label="Pilih Dimas Cahyana"]')!, "Enter").defaultPrevented).toBe(true);
  expect(keydown(host.querySelector('select[aria-label="Lingkup Dimas Cahyana"]')!, "Enter").defaultPrevented).toBe(true);
});

it("tombol Selesai tetap bisa diaktifkan dengan Enter (keydown pada tombol tidak dibatalkan); tombol lain/huruf biasa tidak dibatalkan", async () => {
  await dalamForm(); await bukaDialog();
  const selesai = [...host.querySelectorAll("button")].find((b) => b.textContent === "Selesai")!;
  expect(keydown(selesai, "Enter").defaultPrevented).toBe(false);
  const cari = host.querySelector<HTMLInputElement>('input[aria-label="Cari akun"]')!;
  expect(keydown(cari, "a").defaultPrevented).toBe(false);
  expect(keydown(cari, "Escape").defaultPrevented).toBe(false);
});

it("sesudah Enter di kotak cari: pilihan dan daftar tetap utuh dan dialog tetap terbuka", async () => {
  const submits = await dalamForm(); await bukaDialog(); await centang("Santhi Yanithasari");
  keydown(host.querySelector('input[aria-label="Cari akun"]')!, "Enter");
  expect(host.querySelector("[role=dialog]")).not.toBeNull();
  expect(hidden()).toEqual([A]); expect(submits).toHaveLength(0);
});
