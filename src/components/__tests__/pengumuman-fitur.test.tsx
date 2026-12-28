// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({ path: "/", push: vi.fn(), paham: vi.fn(async () => true) }));
vi.mock("next/navigation", () => ({ usePathname: () => s.path, useRouter: () => ({ push: s.push }) }));
vi.mock("@/lib/pengumuman-actions", () => ({ pahamiPengumuman: s.paham }));
import { PengumumanBanner } from "../PengumumanBanner";
import { bacaTur, tulisTur } from "@/lib/tur-store";

const H = "/pengaturan/cabang";
const P = (id: string) => ({ id, judul: `Fitur ${id}`, isi: "Isi", langkah: [
  { halaman: H, sasaran: "Pilih di peta", keterangan: "Tekan peta" },
  { halaman: H, sasaran: "Simpan", keterangan: "Tekan simpan" },
] });

let wadah: HTMLDivElement; let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  // jsdom tidak menghitung tata letak: semua elemen dianggap terlihat, posisinya dibedakan lewat data-top.
  Element.prototype.getClientRects = () => [{}] as unknown as DOMRectList;
  Element.prototype.getBoundingClientRect = function () { return { top: Number(this.getAttribute("data-top") ?? 0), left: 50, width: 80, height: 20 } as DOMRect; };
  Element.prototype.scrollIntoView = vi.fn();
  s.path = "/"; s.push.mockClear(); s.paham.mockReset().mockResolvedValue(true);
  wadah = document.createElement("div"); document.body.append(wadah); root = createRoot(wadah);
});
afterEach(async () => { await act(async () => { root.unmount(); tulisTur(null); }); document.body.replaceChildren(); vi.useRealTimers(); });

const Baris = ({ n }: { n: number }) => <form onSubmit={(e) => e.preventDefault()}><button type="button" data-top={n * 100}>Pilih di peta</button><button type="submit" data-top={n * 100 + 30}>Simpan</button></form>;
const render = async (daftar = [P("a")], userId = "u1") => {
  await act(async () => root.render(<><PengumumanBanner userId={userId} daftar={daftar} />{s.path === H && <><Baris n={1} /><Baris n={2} /></>}</>));
  await tunggu();
};
const tunggu = () => act(async () => { await vi.advanceTimersByTimeAsync(350); });
const tombol = (teks: string, ke = 0) => [...document.querySelectorAll("button")].filter((b) => b.textContent === teks)[ke] as HTMLButtonElement;
const klik = async (b: HTMLElement) => { await act(async () => b.click()); await tunggu(); };
const sorot = () => (document.querySelector(".tur-sorot") as HTMLElement | null)?.style.top ?? null;

it("Udah paham menyembunyikan banner dan mencatat ke akun; pengumuman berikutnya muncul", async () => {
  await render([P("b1"), P("b2")]);
  expect(wadah.textContent).toContain("Fitur b1");
  expect(wadah.textContent).toContain("1 pengumuman lagi");
  await klik(tombol("Udah paham"));
  expect(s.paham).toHaveBeenCalledWith("b1");
  expect(wadah.textContent).not.toContain("Fitur b1");
  expect(wadah.textContent).toContain("Fitur b2");
});

it("gagal mencatat: banner kembali dengan pesan", async () => {
  s.paham.mockResolvedValue(false);
  await render([P("c")]);
  await klik(tombol("Udah paham"));
  expect(wadah.querySelector("[role=alert]")?.textContent).toMatch(/Belum tersimpan/);
  expect(wadah.textContent).toContain("Fitur c");
});

it("walkthrough: buka halaman, sorot tombol, maju saat ditekan, Simpan disorot di baris yang sama, lalu paham", async () => {
  await render([P("d")]);
  await klik(tombol("Lihat caranya"));
  expect(s.push).toHaveBeenCalledWith(H);
  expect(document.body.textContent).toContain("ada di halaman lain");
  s.path = H; await render([P("d")]);
  expect(document.body.textContent).toContain("Langkah 1 dari 2");
  expect(sorot()).toBe("94px");
  await klik(tombol("Pilih di peta", 1)); // baris kedua, bukan yang disorot
  expect(document.body.textContent).toContain("Langkah 2 dari 2");
  expect(sorot()).toBe("224px");
  await klik(tombol("Simpan", 1));
  expect(document.body.textContent).toContain("Selesai");
  await klik(tombol("Udah paham"));
  expect(s.paham).toHaveBeenCalledWith("d");
  expect(document.querySelector(".tur-kartu")).toBeNull();
  expect(wadah.querySelector(".tur-banner")).toBeNull();
});

it("tombol tidak ketemu: ada petunjuk dan tetap bisa Lanjut; Escape menutup tanpa menandai paham", async () => {
  s.path = H;
  await act(async () => tulisTur({ userId: "u1", id: "e", judul: "E", ke: 0, coba: false, langkah: [{ halaman: H, sasaran: "Tombol gaib", keterangan: "x" }] }));
  await render([P("e")]);
  await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
  expect(document.body.textContent).toContain("belum kelihatan");
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
  expect(bacaTur()).toBeNull();
  expect(s.paham).not.toHaveBeenCalled();
  expect(wadah.querySelector(".tur-banner")).not.toBeNull();
});

it("percobaan admin tidak dicatat, dan walkthrough akun lain di tab yang sama diabaikan", async () => {
  await act(async () => tulisTur({ userId: "u1", id: "f", judul: "F", ke: 1, coba: true, langkah: [{ halaman: H, sasaran: "", keterangan: "x" }] }));
  await render([], "u2");
  expect(document.querySelector(".tur-kartu")).toBeNull();
  await render([], "u1");
  await klik(tombol("Tutup"));
  expect(s.paham).not.toHaveBeenCalled();
});
