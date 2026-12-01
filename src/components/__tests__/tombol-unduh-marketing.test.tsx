// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TombolUnduhMarketing } from "../TombolUnduhMarketing";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement; let root: Root;
const fetchMock = vi.fn();
beforeEach(() => {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock);
  URL.createObjectURL = vi.fn(() => "blob:x"); URL.revokeObjectURL = vi.fn();
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const tombol = () => host.querySelector("button") as HTMLButtonElement;
const klik = async () => { await act(async () => { tombol().click(); }); };
const res = (status: number, badan: BodyInit | null, header: Record<string, string> = {}) => new Response(badan, { status, headers: header });

describe("TombolUnduhMarketing", () => {
  it("meminta href yang diberikan dan memicu unduhan dengan nama dari server", async () => {
    fetchMock.mockResolvedValue(res(200, "x", { "Content-Disposition": 'attachment; filename="Marketing-Hasil-Follow-Up_2026-11-01-sd-2026-11-30_Semua-cabang.xlsx"' }));
    const klikAnchor = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { (klikAnchor as unknown as { dl?: string }).dl = this.download; });
    await act(async () => root.render(<TombolUnduhMarketing blok="hasil" href="/api/dashboard/marketing-unduh?blok=hasil&n=30" />));
    expect(tombol().type).toBe("button");
    await klik();
    expect(fetchMock).toHaveBeenCalledWith("/api/dashboard/marketing-unduh?blok=hasil&n=30", expect.objectContaining({ credentials: "same-origin", cache: "no-store" }));
    expect(klikAnchor).toHaveBeenCalledTimes(1);
    expect((klikAnchor as unknown as { dl?: string }).dl).toBe("Marketing-Hasil-Follow-Up_2026-11-01-sd-2026-11-30_Semua-cabang.xlsx");
    expect(host.querySelector("[data-unduh-marketing-galat]")).toBeNull();
    klikAnchor.mockRestore();
  });
  it("nama berkas berbahaya dari header diabaikan (nama bawaan)", async () => {
    fetchMock.mockResolvedValue(res(200, "x", { "Content-Disposition": 'attachment; filename="../../etc/passwd"' }));
    const klikAnchor = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { (klikAnchor as unknown as { dl?: string }).dl = this.download; });
    await act(async () => root.render(<TombolUnduhMarketing blok="promo" href="/x" />));
    await klik();
    expect((klikAnchor as unknown as { dl?: string }).dl).toBe("Dashboard-Marketing.xlsx");
    klikAnchor.mockRestore();
  });
  it("galat server: pesan dari server ditampilkan (role=alert), tombol aktif lagi", async () => {
    fetchMock.mockResolvedValue(res(403, JSON.stringify({ error: "Akun Anda belum diberi akses Follow up pelanggan." }), { "Content-Type": "application/json" }));
    await act(async () => root.render(<TombolUnduhMarketing blok="hasil" href="/x" />));
    await klik();
    expect(host.querySelector("[role=alert]")?.textContent).toMatch(/belum diberi akses/);
    expect(tombol().disabled).toBe(false);
  });
  it("badan galat bukan JSON: pesan umum; jaringan putus: pesan koneksi", async () => {
    fetchMock.mockResolvedValueOnce(res(500, "<html>"));
    await act(async () => root.render(<TombolUnduhMarketing blok="hasil" href="/x" />));
    await klik();
    expect(host.querySelector("[role=alert]")?.textContent).toMatch(/Unduhan gagal/);
    fetchMock.mockRejectedValueOnce(new Error("net"));
    await klik();
    expect(host.querySelector("[role=alert]")?.textContent).toMatch(/koneksi/);
  });
  it("klik ganda saat menyiapkan hanya satu permintaan", async () => {
    let selesai: (r: Response) => void = () => {};
    fetchMock.mockReturnValue(new Promise<Response>((r) => { selesai = r; }));
    await act(async () => root.render(<TombolUnduhMarketing blok="hasil" href="/x" />));
    await act(async () => { tombol().click(); });
    expect(tombol().disabled).toBe(true); expect(tombol().textContent).toMatch(/Menyiapkan/);
    await act(async () => { tombol().click(); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => { selesai(res(500, "x")); });
  });
});
