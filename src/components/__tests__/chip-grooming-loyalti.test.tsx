// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chipLoyalti, type StatusKartu } from "@/lib/grooming-loyalti";
import { ChipGroomingLoyalti } from "../ChipGroomingLoyalti";

// Chip Grooming Loyalti: PENDEK, TEGAS (Andri 7 Des 2026). (A) DAPAT GRATIS = spanduk hijau penuh + kode besar + satu tombol; (B) MAU DAPAT = strip kuning satu baris + 6 titik stempel;
// (C) sesudah kode terpasang = satu baris sukses; tombol tidak pernah mengirim form (kamo-enter-submit-form-guard).
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const kartu = (over: Partial<StatusKartu> = {}): StatusKartu => ({ aktif: true, ambang: 6, stempel: 3, bebas: 3, menujuVoucher: 2, berhak: false, kartuBerakhir: "2027-04-12", voucher: [], ...over });
const gratisKartu = (over: Partial<StatusKartu> = {}) => kartu({ stempel: 5, menujuVoucher: 0, berhak: true, voucher: [{ kode: "LYL-AB12-CD34", berlakuSampai: "2027-03-07" }], ...over });

let host: HTMLDivElement; let root: Root;
const tampil = async (el: React.ReactElement) => { await act(async () => { root.render(el); }); };
const q = (sel: string) => host.querySelector<HTMLElement>(sel);
const tombol = () => Array.from(host.querySelectorAll<HTMLButtonElement>("button"));
const teks = () => host.textContent ?? "";

beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); });

describe("ChipGroomingLoyalti: umum", () => {
  it("tidak tampil bila program mati (fitur OFF = tidak ada apa pun)", async () => {
    await tampil(<ChipGroomingLoyalti chip={chipLoyalti(kartu({ aktif: false }))} />);
    expect(host.innerHTML).toBe("");
  });
  it("role=status dan data-testid bawaan/kustom tetap ada di kedua keadaan", async () => {
    await tampil(<ChipGroomingLoyalti chip={chipLoyalti(kartu())} />);
    expect(q('[data-testid="chip-grooming-loyalti"]')?.getAttribute("role")).toBe("status");
    await tampil(<ChipGroomingLoyalti chip={chipLoyalti(gratisKartu())} testId="chip-grooming-loyalti-klinik" />);
    expect(q('[data-testid="chip-grooming-loyalti-klinik"]')?.getAttribute("role")).toBe("status");
  });
});

describe("(A) DAPAT GRATIS: spanduk tegas", () => {
  it("dua baris singkat: 'GRATIS GROOMING' + kode; tanggal pendek; tanpa kalimat penjelasan", async () => {
    await tampil(<ChipGroomingLoyalti chip={chipLoyalti(gratisKartu())} />);
    const t = teks();
    expect(t).toContain("GRATIS GROOMING"); expect(t).toContain("LYL-AB12-CD34"); expect(t).toContain("s/d 7 Mar 2027");
    expect(t).not.toMatch(/Ketik kode|kolom|pembayaran grooming|Satu kali pakai|hanya untuk pemilik/);
    expect(t.length).toBeLessThan(70);
    expect(q('[data-testid="chip-grooming-loyalti"]')?.getAttribute("data-keadaan")).toBe("gratis");
  });
  it("kode di elemen monospace sendiri (mudah dibaca/ditandai)", async () => {
    await tampil(<ChipGroomingLoyalti chip={chipLoyalti(gratisKartu())} />);
    const el = q('[data-testid="chip-kode"]')!;
    expect(el.textContent).toBe("LYL-AB12-CD34"); expect(el.style.fontFamily).toContain("monospace");
  });
  it("aturan 'satu kali pakai' disembunyikan di tombol (i); terbuka hanya saat diketuk; tombol (i) type=button + aria-expanded", async () => {
    await tampil(<ChipGroomingLoyalti chip={chipLoyalti(gratisKartu())} />);
    const info = host.querySelector<HTMLButtonElement>('button[aria-label="Aturan kode"]')!;
    expect(info.type).toBe("button"); expect(info.getAttribute("aria-expanded")).toBe("false");
    expect(teks()).not.toContain("Satu kali pakai");
    await act(async () => { info.click(); });
    expect(info.getAttribute("aria-expanded")).toBe("true"); expect(teks()).toContain("Satu kali pakai, hanya untuk pemilik ini.");
    await act(async () => { info.click(); });
    expect(teks()).not.toContain("Satu kali pakai");
  });
  it("tanpa onPakai (klinik): tombol SALIN menyalin kode ke clipboard lalu berubah jadi TERSALIN", async () => {
    const tulis = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText: tulis }, configurable: true });
    await tampil(<ChipGroomingLoyalti chip={chipLoyalti(gratisKartu())} />);
    const salin = tombol().find((b) => /SALIN/.test(b.textContent ?? ""))!;
    expect(salin.type).toBe("button");
    await act(async () => { salin.click(); await Promise.resolve(); });
    expect(tulis).toHaveBeenCalledWith("LYL-AB12-CD34");
    expect(teks()).toContain("TERSALIN");
  });
  it("clipboard tidak tersedia/ditolak: tidak melempar, memberi petunjuk singkat, kode tetap terlihat", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn().mockRejectedValue(new Error("ditolak")) }, configurable: true });
    (document as unknown as { execCommand: () => boolean }).execCommand = () => false;
    await tampil(<ChipGroomingLoyalti chip={chipLoyalti(gratisKartu())} />);
    await act(async () => { tombol().find((b) => /SALIN/.test(b.textContent ?? ""))!.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(teks()).toContain("LYL-AB12-CD34"); expect(teks()).toMatch(/Gagal menyalin/);
  });
  it("dengan onPakai (kasir/POS): tombol PAKAI mengisi kolom kode dengan kode ini, tanpa menyentuh clipboard", async () => {
    const tulis = vi.fn(); Object.defineProperty(navigator, "clipboard", { value: { writeText: tulis }, configurable: true });
    const pakai = vi.fn();
    await tampil(<ChipGroomingLoyalti chip={chipLoyalti(gratisKartu())} onPakai={pakai} />);
    const b = tombol().find((x) => /PAKAI/.test(x.textContent ?? ""))!;
    expect(b.type).toBe("button");
    await act(async () => { b.click(); });
    expect(pakai).toHaveBeenCalledTimes(1); expect(pakai).toHaveBeenCalledWith("LYL-AB12-CD34"); expect(tulis).not.toHaveBeenCalled();
  });
  it("TIDAK PERNAH mengirim form: klik tombol di dalam <form> tidak memicu submit (semua tombol type=button)", async () => {
    const kirim = vi.fn((e: React.FormEvent) => e.preventDefault());
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn().mockResolvedValue(undefined) }, configurable: true });
    for (const pakai of [undefined, vi.fn()]) {
      await tampil(<form onSubmit={kirim}><ChipGroomingLoyalti chip={chipLoyalti(gratisKartu())} onPakai={pakai} /></form>);
      expect(tombol().length).toBeGreaterThanOrEqual(2);
      for (const b of tombol()) expect(b.type).toBe("button");
      for (const b of tombol()) await act(async () => { b.click(); await Promise.resolve(); });
    }
    expect(kirim).not.toHaveBeenCalled();
  });
  it("kode huruf besar-kecil beda di kolom = tetap dianggap terpasang", async () => {
    await tampil(<ChipGroomingLoyalti chip={chipLoyalti(gratisKartu())} onPakai={vi.fn()} kodeTerisi="  lyl-ab12-cd34 " />);
    expect(q('[data-testid="chip-grooming-loyalti"]')?.getAttribute("data-terpasang")).toBe("true");
    expect(tombol().some((b) => /PAKAI/.test(b.textContent ?? ""))).toBe(false);
  });
  it("beberapa kode aktif: tiap kode punya tombolnya sendiri", async () => {
    const c = chipLoyalti(gratisKartu({ voucher: [{ kode: "LYL-AAAA-BBBB", berlakuSampai: "2027-04-30" }, { kode: "LYL-CCCC-DDDD", berlakuSampai: "2027-05-01" }] }));
    const pakai = vi.fn();
    await tampil(<ChipGroomingLoyalti chip={c} onPakai={pakai} />);
    const pakaiBtn = tombol().filter((b) => /PAKAI/.test(b.textContent ?? ""));
    expect(pakaiBtn).toHaveLength(2);
    await act(async () => { pakaiBtn[1].click(); });
    expect(pakai).toHaveBeenCalledWith("LYL-CCCC-DDDD");
  });
});

describe("(C) kode sudah diketik dan potongan terpasang", () => {
  it("potongan > 0: satu baris sukses 'Gratis terpasang – potongan Rp100.000'; tombol PAKAI hilang", async () => {
    await tampil(<ChipGroomingLoyalti chip={chipLoyalti(gratisKartu())} onPakai={vi.fn()} kodeTerisi="LYL-AB12-CD34" potongan={100000} />);
    expect(q('[data-testid="chip-terpasang"]')?.textContent).toBe("Gratis terpasang \u2013 potongan Rp100.000");
    expect(tombol().some((b) => /PAKAI/.test(b.textContent ?? ""))).toBe(false);
  });
  it("potongan 0 / belum dijawab: tidak mengklaim terpasang (tidak ada baris sukses)", async () => {
    await tampil(<ChipGroomingLoyalti chip={chipLoyalti(gratisKartu())} onPakai={vi.fn()} kodeTerisi="LYL-AB12-CD34" potongan={0} />);
    expect(q('[data-testid="chip-terpasang"]')).toBeNull();
  });
  it("potongan ada tetapi kolom berisi kode lain: tidak ada baris sukses", async () => {
    await tampil(<ChipGroomingLoyalti chip={chipLoyalti(gratisKartu())} onPakai={vi.fn()} kodeTerisi="HEMAT10" potongan={5000} />);
    expect(q('[data-testid="chip-terpasang"]')).toBeNull();
    expect(tombol().some((b) => /PAKAI/.test(b.textContent ?? ""))).toBe(true);
  });
  it("tanpa data potongan (halaman klinik): tidak ada baris sukses", async () => {
    await tampil(<ChipGroomingLoyalti chip={chipLoyalti(gratisKartu())} />);
    expect(q('[data-testid="chip-terpasang"]')).toBeNull();
  });
});

describe("(B) MAU DAPAT: strip kuning satu baris + titik stempel", () => {
  it("teks 'Grooming ke-4 • 2 lagi GRATIS', masa berlaku kartu kecil, tanpa kalimat", async () => {
    await tampil(<ChipGroomingLoyalti chip={chipLoyalti(kartu())} />);
    const t = teks();
    expect(t).toContain("Grooming ke-4 \u2022 2 lagi GRATIS"); expect(t).toContain("Kartu s/d 12 Apr 2027");
    expect(t).not.toMatch(/sebelum|terbit|grooming lagi/);
    expect(q('[data-testid="chip-grooming-loyalti"]')?.getAttribute("data-keadaan")).toBe("mau");
    expect(tombol()).toHaveLength(0);
  });
  it("6 titik: 3 terisi + sisanya kosong; ada label teks untuk pembaca layar (bukan hanya warna)", async () => {
    await tampil(<ChipGroomingLoyalti chip={chipLoyalti(kartu())} />);
    const titik = host.querySelectorAll('[data-testid="titik-stempel"]');
    expect(titik).toHaveLength(6);
    expect(Array.from(titik).map((d) => d.getAttribute("data-terisi"))).toEqual(["true", "true", "true", "false", "false", "false"]);
    const grup = q('[data-testid="titik-grup"]')!;
    expect(grup.getAttribute("role")).toBe("img"); expect(grup.getAttribute("aria-label")).toBe("3 dari 6 stempel");
  });
  it.each([[0, 0], [1, 1], [5, 5], [6, 6]])("stempel %i -> %i titik terisi (tidak pernah lebih dari jumlah titik)", async (stempel, isi) => {
    await tampil(<ChipGroomingLoyalti chip={chipLoyalti(kartu({ stempel, menujuVoucher: Math.max(0, 5 - stempel) }))} />);
    expect(host.querySelectorAll('[data-testid="titik-stempel"][data-terisi="true"]')).toHaveLength(isi);
  });
  it("titik terakhir (hadiah) tampil khusus dan tidak pernah dianggap terisi sebelum waktunya", async () => {
    await tampil(<ChipGroomingLoyalti chip={chipLoyalti(kartu({ stempel: 5, menujuVoucher: 0 }))} />);
    const titik = host.querySelectorAll('[data-testid="titik-stempel"]');
    expect(titik[5].getAttribute("data-hadiah")).toBe("true"); expect(titik[5].getAttribute("data-terisi")).toBe("false");
  });
});

describe("tampilan ringkas (baris kartu pelanggan CRM)", () => {
  it("mau dapat: kalimat sama + titik; 'gratis diterima' hanya bila > 0", async () => {
    await tampil(<ChipGroomingLoyalti chip={chipLoyalti(kartu())} testId="kartu-grooming-loyalti" ringkas gratisDiterima={2} />);
    expect(q('[data-testid="kartu-grooming-loyalti"]')).not.toBeNull();
    expect(teks()).toContain("Grooming ke-4 \u2022 2 lagi GRATIS"); expect(teks()).toContain("Gratis diterima: 2");
    expect(host.querySelectorAll('[data-testid="titik-stempel"]')).toHaveLength(6);
    await tampil(<ChipGroomingLoyalti chip={chipLoyalti(kartu())} testId="kartu-grooming-loyalti" ringkas gratisDiterima={0} />);
    expect(teks()).not.toContain("Gratis diterima");
  });
  it("ada kode: GRATIS GROOMING + kode + tombol SALIN", async () => {
    await tampil(<ChipGroomingLoyalti chip={chipLoyalti(gratisKartu())} testId="kartu-grooming-loyalti" ringkas />);
    expect(teks()).toContain("GRATIS GROOMING"); expect(teks()).toContain("LYL-AB12-CD34");
    expect(tombol().some((b) => /SALIN/.test(b.textContent ?? "") && b.type === "button")).toBe(true);
  });
});
