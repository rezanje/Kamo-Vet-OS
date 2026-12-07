// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KASIR_DRAFT_KEY } from "@/lib/pos-draft";

// Layar kasir petshop dengan KODE LOYALTI (LYL-...): (1) kode milik pelanggan terpilih baru dikenal sesudah pelanggan dipilih (daftar umum tidak membawanya),
// (2) potongan di layar = jawaban database (satu baris grooming termurah), 0 selama belum dijawab / gagal (total lebih tinggi, tidak pernah lebih rendah),
// (3) chip menampilkan kode, (4) kode biasa: nol panggilan loyalti.
const aksi = vi.hoisted(() => ({ kodePemilik: vi.fn(), potongan: vi.fn(), status: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/kasir/checkout", () => ({ checkoutKasir: vi.fn() }));
vi.mock("@/app/kasir/actions", () => ({ tambahCustomerKasir: vi.fn() }));
vi.mock("@/app/kasir/loyalti-actions", () => ({ kodeLoyaltiPemilikKasir: aksi.kodePemilik, potonganKodeLoyaltiKasir: aksi.potongan, statusLoyaltiKasir: aksi.status }));
import { KasirClient } from "@/app/kasir/KasirClient";

let host: HTMLDivElement; let root: Root;
const context = "cashier:branch:shift";
const key = `${KASIR_DRAFT_KEY}:${context}`;
const VOUCHER_PEMILIK = { id: "v-a", code: "LYLV-AAAAAAAAAAAA", tipe: "nominal" as const, nilai: 150000, is_active: true, valid_from: null, valid_until: "2027-06-30", max_potongan: null, min_belanja: 0, boleh_gabung_promo: true, customer_id: "cust-a", category_id: null };
const KODE_PEMILIK = { code: "LYL-AAAA-AAAA", voucher_code: "LYLV-AAAAAAAAAAAA", promo_id: null, is_active: true, max_uses: 1 };
const STATUS = { aktif: true, ambang: 6, stempel: 5, bebas: 0, menujuVoucher: 0, berhak: true, kartuMulai: "2026-12-01", kartuBerakhir: "2027-05-30", gratisDiterima: 0, riwayat: [], voucher: [{ kode: "LYL-AAAA-AAAA", berlakuSampai: "2027-06-30" }] };
const props = {
  branchName: "Cabang Uji", draftContext: context, shiftId: "shift", hariIni: "2026-12-10", vouchers: [],
  items: [{ id: "g1", code: "GRO1", name: "Grooming Basic", itemType: "Jasa" as const, harga: 100000, kategori: "GROOMING", stok: null }],
  customers: [{ id: "cust-a", name: "Pemilik A", phone: "08123456789", points: 0, tier: null, kategori: "Umum", trx: 1, belanja: 15000 }],
  salespeople: [{ id: "seller", nama: "Andri", jabatan: "Kasir" }],
};
const draft = (voucher: string) => ({ version: 1, savedAt: Date.now(), checkoutKey: "ck", customerId: "cust-a", salespersonId: "seller", metode: "Tunai", diskon: 0, diskonPct: false, poin: 0, voucher, bayar: 0,
  cart: [{ item_id: "g1", nama: "Grooming Basic", qty: 1, harga: 100000, item_type: "Jasa", row_key: "r1" }] });
async function render(voucher: string) {
  sessionStorage.setItem(key, JSON.stringify(draft(voucher)));
  await act(async () => { root.render(<KasirClient {...props} />); });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
}
const jumlah = (teks: string) => Number(teks.replace(/[^0-9]/g, ""));
const total = () => jumlah(host.querySelector<HTMLElement>('span[style*="font-size: 19px"]')!.textContent ?? "");
const tunda = <T,>() => { let selesai!: (v: T) => void; const p = new Promise<T>((r) => { selesai = r; }); return { p, selesai }; };

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  sessionStorage.clear(); vi.clearAllMocks();
  aksi.kodePemilik.mockResolvedValue({ vouchers: [VOUCHER_PEMILIK], kodeKampanye: [KODE_PEMILIK] });
  aksi.status.mockResolvedValue(STATUS);
  aksi.potongan.mockResolvedValue({ potongan: 60000 });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

describe("kasir petshop: kode loyalti", () => {
  it("potongan di layar = jawaban database (60.000 dari voucher 150.000); kode pemilik dimuat hanya untuk pelanggan terpilih", async () => {
    await render("LYL-AAAA-AAAA");
    expect(aksi.kodePemilik).toHaveBeenCalledWith("cust-a");
    expect(aksi.potongan).toHaveBeenCalledTimes(1);
    expect(aksi.potongan.mock.calls[0].slice(0, 2)).toEqual(["LYLV-AAAAAAAAAAAA", "cust-a"]);
    expect(aksi.potongan.mock.calls[0][2]).toMatchObject([{ item_id: "g1", qty: 1, harga: 100000, promo: 0, promo_id: null }]);
    expect(total()).toBe(40000);
  });
  it("sebelum database menjawab: potongan 0, total PENUH (aman, tidak lebih rendah dari server); sesudah jawaban: total turun", async () => {
    const t = tunda<{ potongan: number }>(); aksi.potongan.mockReturnValue(t.p);
    await render("LYL-AAAA-AAAA");
    expect(total()).toBe(100000);
    await act(async () => { t.selesai({ potongan: 60000 }); await t.p; });
    expect(total()).toBe(40000);
  });
  it("database gagal / bukan kode loyalti (null): potongan tetap 0, total penuh", async () => {
    aksi.potongan.mockResolvedValue(null);
    await render("LYL-AAAA-AAAA");
    expect(total()).toBe(100000);
    aksi.potongan.mockRejectedValue(new Error("jaringan"));
    sessionStorage.clear(); await act(async () => root.unmount()); root = createRoot(host);
    await render("LYL-AAAA-AAAA");
    expect(total()).toBe(100000);
  });
  it("tanpa kode pemilik (daftar umum kosong, jawaban kosong): kode LYL- tidak dikenal, tidak ada potongan, tidak ada panggilan potongan", async () => {
    aksi.kodePemilik.mockResolvedValue({ vouchers: [], kodeKampanye: [] });
    await render("LYL-AAAA-AAAA");
    expect(aksi.potongan).not.toHaveBeenCalled();
    expect(total()).toBe(100000);
  });
  it("chip kartu menampilkan kode voucher aktif (kasir dapat mengetiknya)", async () => {
    await render("");
    const chip = host.querySelector('[data-testid="chip-grooming-loyalti"]');
    expect(chip?.textContent).toContain("LYL-AAAA-AAAA");
  });
  it("chip GRATIS: tombol PAKAI mengisi kolom kode, total turun sesuai database, muncul 'Gratis terpasang – potongan', checkout tidak dipanggil", async () => {
    const checkout = (await import("@/app/kasir/checkout")).checkoutKasir as unknown as ReturnType<typeof vi.fn>;
    await render("");
    const kolom = () => host.querySelector<HTMLInputElement>('input[placeholder="mis. HEMAT10"]')!;
    expect(kolom().value).toBe(""); expect(total()).toBe(100000);
    expect(host.querySelector('[data-testid="chip-terpasang"]')).toBeNull();
    const pakai = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-testid="chip-grooming-loyalti"] button')).find((b) => /PAKAI/.test(b.textContent ?? ""))!;
    await act(async () => { pakai.click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(kolom().value).toBe("LYL-AAAA-AAAA");
    expect(total()).toBe(40000);
    expect(host.querySelector('[data-testid="chip-terpasang"]')?.textContent).toBe("Gratis terpasang \u2013 potongan Rp60.000");
    expect(checkout).not.toHaveBeenCalled();
  });
  it("kode sudah diketik tetapi database belum menjawab: tidak mengklaim terpasang", async () => {
    const t = tunda<{ potongan: number }>(); aksi.potongan.mockReturnValue(t.p);
    await render("LYL-AAAA-AAAA");
    expect(host.querySelector('[data-testid="chip-terpasang"]')).toBeNull();
    await act(async () => { t.selesai({ potongan: 60000 }); await t.p; });
    expect(host.querySelector('[data-testid="chip-terpasang"]')?.textContent).toContain("Rp60.000");
  });
  it("kode biasa (HEMAT10) di kolom: tidak ada baris terpasang; chip tetap menawarkan PAKAI", async () => {
    await render("HEMAT10");
    expect(host.querySelector('[data-testid="chip-terpasang"]')).toBeNull();
    expect(host.querySelector('[data-testid="chip-grooming-loyalti"]')?.textContent).toContain("PAKAI");
  });
  it("program loyalti mati: tidak ada chip sama sekali", async () => {
    aksi.status.mockResolvedValue({ ...STATUS, aktif: false, voucher: [] });
    await render("");
    expect(host.querySelector('[data-testid="chip-grooming-loyalti"]')).toBeNull();
  });
  it("kode biasa: nol panggilan potongan loyalti dan nol kode loyalti dimuat tanpa pelanggan", async () => {
    await render("HEMAT10");
    expect(aksi.potongan).not.toHaveBeenCalled();
  });
});
