// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
import { KartuRingkasanTransaksi } from "../KartuRingkasanTransaksi";
import { TombolUnduhRingkasan } from "../TombolUnduhRingkasan";
import { bacaRingkasan } from "@/lib/ringkasan-transaksi";
import type { KartuRingkasan } from "@/lib/ringkasan-transaksi-server";
import { mentah } from "@/lib/__tests__/fixtures/ringkasan-mentah";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const CAB = "11111111-1111-4111-8111-111111111111";
let host: HTMLDivElement; let root: Root;
const fetchMock = vi.fn();
beforeEach(() => {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock);
  URL.createObjectURL = vi.fn(() => "blob:x"); URL.revokeObjectURL = vi.fn();
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const tombol = (teks: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(teks)) as HTMLButtonElement;
const klik = async (b: HTMLButtonElement) => { await act(async () => { b.click(); }); };
const dukung = (status: number, badan: BodyInit | null, header: Record<string, string> = {}) => new Response(badan, { status, headers: header });

describe("tombol Unduh Excel di kartu", () => {
  const kartu = (ubah: Partial<Extract<NonNullable<KartuRingkasan>, { sekarang: unknown }>> = {}): KartuRingkasan => ({
    periode: "7-hari", cabang: CAB, cabangPilihan: [{ id: CAB, name: "Kamo Ciawi" }],
    utama: { dari: "2026-11-24", sampai: "2026-11-30", label: "7 hari terakhir" }, pembanding: { dari: "2026-11-17", sampai: "2026-11-23", label: "7 hari sebelumnya" },
    sekarang: bacaRingkasan(mentah()), sebelum: null, hariIni: null, ...ubah,
  });

  it("kartu menampilkan dua tombol di baris filter, setelah Terapkan, di dalam form (type=button, tidak mengirim form)", () => {
    const html = renderToStaticMarkup(<KartuRingkasanTransaksi data={kartu()} />);
    const form = html.slice(html.indexOf("data-ringkasan-filter"), html.indexOf("</form>"));
    expect(form.indexOf("Terapkan")).toBeGreaterThan(-1);
    expect(form.indexOf("Unduh Excel</button>")).toBeGreaterThan(form.indexOf("Terapkan"));
    expect(form).toContain("Unduh Excel (semua cabang)");
    expect((form.match(/type="button"/g) ?? []).length).toBe(2);
    expect(form.match(/type="submit"/g)).toHaveLength(1);
  });

  it("keadaan galat kartu: tidak ada tombol unduh (tidak ada data untuk diunduh)", () => {
    const galat: KartuRingkasan = { galat: "gagal", periode: "bulan-ini", cabang: "", cabangPilihan: [] };
    expect(renderToStaticMarkup(<KartuRingkasanTransaksi data={galat} />)).not.toContain("Unduh Excel");
  });

  it("klik 'Unduh Excel' meminta periode dan cabang yang SEDANG tampil (bukan pilihan form) dan memicu unduhan dengan nama dari server", async () => {
    fetchMock.mockResolvedValue(dukung(200, "xlsx", { "Content-Disposition": 'attachment; filename="Ringkasan-Dashboard_2026-11-24-sd-2026-11-30_Kamo-Ciawi.xlsx"' }));
    const klikAnchor = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { (klikAnchor as unknown as { dl?: string }).dl = this.download; });
    await act(async () => root.render(<TombolUnduhRingkasan periode="7-hari" cabang={CAB} />));
    await klik(tombol("Unduh Excel"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, opsi] = fetchMock.mock.calls[0];
    expect(url).toBe(`/api/dashboard/ringkasan-unduh?rp=7-hari&rc=${CAB}`);
    expect(opsi).toMatchObject({ credentials: "same-origin", cache: "no-store" });
    expect(klikAnchor).toHaveBeenCalledTimes(1);
    expect((klikAnchor as unknown as { dl?: string }).dl).toBe("Ringkasan-Dashboard_2026-11-24-sd-2026-11-30_Kamo-Ciawi.xlsx");
    expect(host.querySelector("[role=alert]")).toBeNull();
    klikAnchor.mockRestore();
  });

  it("'semua cabang' mengirim semua=1 + periode, TANPA filter cabang", async () => {
    fetchMock.mockResolvedValue(dukung(200, "x"));
    const k = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await act(async () => root.render(<TombolUnduhRingkasan periode="bulan-lalu" cabang={CAB} />));
    await klik(tombol("(semua cabang)"));
    expect(fetchMock.mock.calls[0][0]).toBe("/api/dashboard/ringkasan-unduh?rp=bulan-lalu&semua=1");
    k.mockRestore();
  });

  it("Semua cabang di layar: tidak ada rc", async () => {
    fetchMock.mockResolvedValue(dukung(200, "x"));
    const k = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await act(async () => root.render(<TombolUnduhRingkasan periode="bulan-ini" cabang="" />));
    await klik(tombol("Unduh Excel"));
    expect(fetchMock.mock.calls[0][0]).toBe("/api/dashboard/ringkasan-unduh?rp=bulan-ini");
    k.mockRestore();
  });

  it("selama menunggu: tombol menampilkan 'Menyiapkan…', dinonaktifkan, klik ganda tidak mengirim dua permintaan; sesudah selesai kembali normal", async () => {
    let selesai!: (r: Response) => void;
    fetchMock.mockReturnValue(new Promise<Response>((r) => { selesai = r; }));
    const k = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await act(async () => root.render(<TombolUnduhRingkasan periode="bulan-ini" cabang="" />));
    const utama = tombol("Unduh Excel");
    await klik(utama);
    expect(host.textContent).toContain("Menyiapkan…");
    expect([...host.querySelectorAll("button")].every((b) => b.disabled)).toBe(true);
    await klik(utama); await klik(tombol("Menyiapkan…"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => { selesai(dukung(200, "x")); });
    expect(host.textContent).not.toContain("Menyiapkan…");
    expect([...host.querySelectorAll("button")].some((b) => b.disabled)).toBe(false);
    k.mockRestore();
  });

  it("galat server: pesan biasa dari server tampil (role=alert), tidak ada unduhan, tombol aktif lagi", async () => {
    fetchMock.mockResolvedValue(dukung(403, JSON.stringify({ error: "Unduhan ini hanya untuk Owner, Admin, Admin Umum, dan Finance." }), { "Content-Type": "application/json" }));
    const k = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await act(async () => root.render(<TombolUnduhRingkasan periode="bulan-ini" cabang="" />));
    await klik(tombol("Unduh Excel"));
    expect(host.querySelector("[role=alert]")?.textContent).toBe("Unduhan ini hanya untuk Owner, Admin, Admin Umum, dan Finance.");
    expect(k).not.toHaveBeenCalled();
    expect(tombol("Unduh Excel").disabled).toBe(false);
    k.mockRestore();
  });

  it("badan galat bukan JSON atau jaringan putus: pesan umum yang jelas, tanpa teks teknis", async () => {
    const k = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await act(async () => root.render(<TombolUnduhRingkasan periode="bulan-ini" cabang="" />));
    fetchMock.mockResolvedValueOnce(dukung(502, "<html>Bad gateway</html>"));
    await klik(tombol("Unduh Excel"));
    expect(host.querySelector("[role=alert]")?.textContent).toBe("Unduhan gagal. Coba lagi sebentar lagi.");
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await klik(tombol("Unduh Excel"));
    expect(host.querySelector("[role=alert]")?.textContent).toBe("Unduhan gagal. Periksa koneksi lalu coba lagi.");
    expect(host.textContent).not.toContain("TypeError");
    // percobaan berikutnya yang berhasil menghapus pesan galat
    fetchMock.mockResolvedValueOnce(dukung(200, "x"));
    await klik(tombol("Unduh Excel"));
    expect(host.querySelector("[role=alert]")).toBeNull();
    k.mockRestore();
  });

  it("nama berkas dari header yang tidak aman diabaikan (pakai nama bawaan)", async () => {
    fetchMock.mockResolvedValue(dukung(200, "x", { "Content-Disposition": 'attachment; filename="../../evil.exe"' }));
    let nama = "";
    const k = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { nama = this.download; });
    await act(async () => root.render(<TombolUnduhRingkasan periode="bulan-ini" cabang="" />));
    await klik(tombol("Unduh Excel"));
    expect(nama).toBe("Ringkasan-Dashboard.xlsx");
    k.mockRestore();
  });
});
