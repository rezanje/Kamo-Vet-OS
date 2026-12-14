// @vitest-environment jsdom
// Keluhan Andri 14 Des 2026: Rincian Penjualan rentang 1 Nov–12 Des gagal dibaca, kartu galat menggantikan
// seluruh halaman (filter hilang) dan tab/menu terus membuka alamat yang sama. Kartu galat sekarang membawa
// filter ringkas supaya pengguna bisa memilih rentang yang lebih kecil, dan tidak membuat alamat gagal diingat.
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ pathname: "/laporan/penjualan-rinci", search: "", refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
  useRouter: () => ({ refresh: nav.refresh, push: vi.fn() }),
}));
vi.mock("next/link", () => ({
  default: ({ prefetch, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: boolean }) => <a {...props} data-prefetch={String(prefetch)} />,
}));

import ReportError from "./error";
import { LAST_PAGE_URL_KEY, lastPageUrl } from "@/lib/menu-last-path";

let root: Root;
let host: HTMLDivElement;
const reset = vi.fn();
const GAGAL = "dari=2026-11-01&sampai=2026-12-12&tampil=1";

async function render(search: string, pathname = "/laporan/penjualan-rinci") {
  nav.pathname = pathname; nav.search = search;
  await act(async () => root.render(<ReportError error={new Error("rahasia internal")} reset={reset} />));
}
const q = (sel: string) => host.querySelector(sel)!;
const link = (teks: string) => [...host.querySelectorAll<HTMLAnchorElement>("a")].find((a) => a.textContent?.includes(teks))!;
const params = (href: string) => new URLSearchParams(href.split("?")[1] ?? "");

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-14T03:00:00Z")); // 10.00 WIB
  sessionStorage.clear(); reset.mockClear(); nav.refresh.mockClear();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); });

describe("kartu galat laporan yang berguna", () => {
  it("tetap role=alert, menjelaskan rentang/cabang terlalu besar, dan tidak membocorkan pesan galat", async () => {
    await render(GAGAL);
    const alert = q('[role="alert"]');
    expect(alert.textContent).toContain("Laporan belum dapat dibaca lengkap");
    expect(alert.textContent).toMatch(/rentang atau cabang terlalu besar untuk dibaca sekali/i);
    expect(alert.textContent).toMatch(/pilih (rentang|periode)[^.]*lebih kecil/i);
    expect(host.textContent).not.toContain("rahasia internal");
  });

  it("menampilkan rentang yang sedang gagal dan mengisi formulir dengan tanggal itu", async () => {
    await render(`${GAGAL}&cabang=Cimanggu&kanal=POS`);
    expect(host.textContent).toContain("Rentang 1 Nov 2026 s/d 12 Des 2026");
    const form = q("form") as HTMLFormElement;
    expect(form.getAttribute("method")?.toLowerCase()).toBe("get");
    expect(form.getAttribute("action")).toBe("/laporan/penjualan-rinci");
    expect((q('input[name="dari"]') as HTMLInputElement).value).toBe("2026-11-01");
    expect((q('input[name="sampai"]') as HTMLInputElement).value).toBe("2026-12-12");
    expect((q('input[name="dari"]') as HTMLInputElement).type).toBe("date");
  });

  it("Tampilkan = satu tombol submit eksplisit; tampil=1 dan cabang/kanal ikut sebagai input tersembunyi", async () => {
    await render(`${GAGAL}&cabang=Cimanggu&cabang_id=11111111-2222-3333-4444-555555555555&kanal=POS`);
    const tombol = [...host.querySelectorAll("form button")];
    expect(tombol).toHaveLength(1);
    expect(tombol[0].getAttribute("type")).toBe("submit");
    expect(tombol[0].textContent).toContain("Tampilkan");
    const hidden = Object.fromEntries([...host.querySelectorAll<HTMLInputElement>('form input[type="hidden"]')].map((i) => [i.name, i.value]));
    expect(hidden).toEqual({ tampil: "1", cabang: "Cimanggu", cabang_id: "11111111-2222-3333-4444-555555555555", kanal: "POS" });
  });

  it("tidak membawa pencarian/nomor telepon/halaman/pesan sekali pakai", async () => {
    await render(`${GAGAL}&q=081234567890&telepon=081234567890&halaman=4&error=abc&cabang=Cimanggu`);
    const html = host.innerHTML;
    expect(html).not.toMatch(/081234567890|halaman=|name="halaman"|error=|name="q"|name="telepon"/);
    expect(html).toContain('name="cabang"');
  });

  it("pintasan Hari ini / 7 hari terakhir / Bulan ini menghasilkan tautan WIB yang benar dan mempertahankan cabang/kanal", async () => {
    await render(`${GAGAL}&cabang=Cimanggu&kanal=POS&halaman=2`);
    const cek = (teks: string, dari: string, sampai: string) => {
      const a = link(teks);
      expect(a, teks).toBeTruthy();
      const href = a.getAttribute("href")!;
      expect(href.startsWith("/laporan/penjualan-rinci?")).toBe(true);
      const p = params(href);
      expect([p.get("dari"), p.get("sampai"), p.get("tampil"), p.get("cabang"), p.get("kanal"), p.get("halaman")]).toEqual([dari, sampai, "1", "Cimanggu", "POS", null]);
    };
    cek("Hari ini", "2026-12-14", "2026-12-14");
    cek("7 hari terakhir", "2026-12-08", "2026-12-14");
    cek("Bulan ini", "2026-12-01", "2026-12-14");
  });

  it("tanggal 'hari ini' mengikuti WIB, bukan UTC (01.00 WIB 15 Des = 18.00 UTC 14 Des)", async () => {
    vi.setSystemTime(new Date("2026-12-14T18:00:00Z"));
    await render(GAGAL);
    expect(params(link("Hari ini").getAttribute("href")!).get("dari")).toBe("2026-12-15");
    expect(params(link("Bulan ini").getAttribute("href")!).get("dari")).toBe("2026-12-01");
  });

  it("ada tautan 'Kembali ke halaman awal laporan' tanpa query, dan tombol 'Muat ulang laporan' yang mengambil ulang data server", async () => {
    await render(GAGAL);
    expect(link("Kembali ke halaman awal laporan").getAttribute("href")).toBe("/laporan/penjualan-rinci");
    const muat = [...host.querySelectorAll("button")].find((b) => b.textContent === "Muat ulang laporan")!;
    expect(muat.getAttribute("type")).toBe("button");
    await act(async () => { muat.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it("laporan tanpa rentang tanggal (bulan/periode) tidak diberi formulir tanggal, tetapi tetap bisa dimuat ulang / kembali", async () => {
    await render("periode=2026-11&tampil=1", "/laporan/absensi");
    expect(host.querySelector("form")).toBeNull();
    expect(host.textContent).not.toMatch(/Rentang (bawaan )?\d/);
    expect(link("Kembali ke halaman awal laporan").getAttribute("href")).toBe("/laporan/absensi");
    expect(host.textContent).toContain("Muat ulang laporan");
  });

  it("rute lain di bawah /laporan (mis. unduh/anomali) mengembalikan ke halamannya sendiri", async () => {
    await render("dari=2026-11-01&sampai=2026-12-12&tampil=1", "/laporan/jual-bawah-modal");
    expect(link("Kembali ke halaman awal laporan").getAttribute("href")).toBe("/laporan/jual-bawah-modal");
    expect(host.querySelector("form")!.getAttribute("action")).toBe("/laporan/jual-bawah-modal");
  });

  it("tanpa dari/sampai di URL (rentang bawaan) tetap menawarkan formulir dengan bulan ini sebagai isian", async () => {
    await render("tampil=1");
    expect((q('input[name="dari"]') as HTMLInputElement).value).toBe("2026-12-01");
    expect((q('input[name="sampai"]') as HTMLInputElement).value).toBe("2026-12-14");
    expect(host.textContent).toMatch(/Rentang bawaan|Rentang 1 Des 2026 s\/d 14 Des 2026/);
  });

  it("saat tampil: alamat yang gagal ditandai sehingga Tab / menu / Daftar Laporan tidak membukanya lagi", async () => {
    sessionStorage.setItem(LAST_PAGE_URL_KEY, JSON.stringify({ "/laporan/penjualan-rinci": `/laporan/penjualan-rinci?${GAGAL}` }));
    await render(GAGAL);
    expect(lastPageUrl(sessionStorage, "/laporan/penjualan-rinci")).toBe("/laporan/penjualan-rinci");
  });

  it("tidak ada nomor telepon / data pribadi di kartu", async () => {
    await render(`${GAGAL}&q=081234567890`);
    expect(host.textContent).not.toMatch(/\b0?8\d{8,12}\b/);
  });

  it("batas galat Next hanya reset saat PATH berubah: kartu melepas dirinya begitu query berubah (klik tab/menu ke alamat polos yang sama)", async () => {
    await render(GAGAL);
    expect(reset).not.toHaveBeenCalled();
    await render(GAGAL); // render ulang dengan query sama: tidak reset
    expect(reset).not.toHaveBeenCalled();
    await render(""); // tab/menu membuka alamat polos
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it("tautan di kartu adalah <a> biasa (muat ulang penuh), bukan navigasi klien yang tidak mereset batas galat", async () => {
    await render(GAGAL);
    for (const teks of ["Hari ini", "7 hari terakhir", "Bulan ini", "Kembali ke halaman awal laporan"]) {
      expect(link(teks).hasAttribute("data-prefetch"), teks).toBe(false);
    }
  });
});
