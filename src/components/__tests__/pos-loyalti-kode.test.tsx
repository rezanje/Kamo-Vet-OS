// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POS_DRAFT_KEY } from "@/lib/pos-draft";

// POS back-office dengan KODE LOYALTI: sama dengan kasir petshop (potongan dari jawaban database; 0 selama belum dijawab / gagal; kode hanya milik pelanggan terpilih).
const aksi = vi.hoisted(() => ({ kodePemilik: vi.fn(), potongan: vi.fn(), status: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/kasir/checkout", () => ({ checkoutKasir: vi.fn() }));
vi.mock("@/app/kasir/actions", () => ({ tambahCustomerKasir: vi.fn() }));
vi.mock("@/app/(app)/pos/transaksi/actions", () => ({ checkoutSale: vi.fn() }));
vi.mock("@/app/kasir/loyalti-actions", () => ({ kodeLoyaltiPemilikKasir: aksi.kodePemilik, potonganKodeLoyaltiCabang: aksi.potongan, statusLoyaltiKasir: aksi.status, potonganKodeLoyaltiKasir: vi.fn() }));
import { PosClient } from "@/app/(app)/pos/transaksi/PosClient";

let host: HTMLDivElement; let root: Root;
const VOUCHER_PEMILIK = { id: "v-a", code: "LYLV-AAAAAAAAAAAA", tipe: "nominal" as const, nilai: 150000, is_active: true, valid_from: null, valid_until: "2027-06-30", max_potongan: null, min_belanja: 0, boleh_gabung_promo: true, customer_id: "customer", category_id: null };
const KODE_PEMILIK = { code: "LYL-AAAA-AAAA", voucher_code: "LYLV-AAAAAAAAAAAA", promo_id: null, is_active: true, max_uses: 1 };
const STATUS = { aktif: true, ambang: 6, stempel: 5, bebas: 0, menujuVoucher: 0, berhak: true, kartuMulai: "2026-12-01", kartuBerakhir: "2027-05-30", gratisDiterima: 0, riwayat: [], voucher: [{ kode: "LYL-AAAA-AAAA", berlakuSampai: "2027-06-30" }] };
const posProps = {
  items: [{ id: "item", name: "Grooming Basic", sell_price: 100_000, target_species: "Kucing", units: [{ unit: "pcs", factor: 1, sell_price: 100_000, buy_price: 50_000 }] }],
  customers: [{ id: "customer", name: "Alfi", phone: "08123456789", points: 0, pets: [], golongan: null }],
  branches: [{ id: "branch", code: "BR", name: "Cabang Uji" }], hariIni: "2026-12-10", kodeKampanye: [], voucherKampanye: [],
};
const seed = (voucher: string) => sessionStorage.setItem(POS_DRAFT_KEY, JSON.stringify({ version: 1, savedAt: Date.now(), customerId: "customer", salespersonId: "", metode: "Tunai", bayar: 0, branchId: "branch", petId: "", discount: 0, voucher,
  cart: [{ item_id: "item", nama: "Grooming Basic", qty: 1, harga: 100_000, target_species: "Kucing", satuan: "pcs", faktor: 1 }] }));
async function render(voucher: string) {
  seed(voucher);
  await act(async () => { root.render(<PosClient {...posProps} />); });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
}
const tagihan = () => Number((host.textContent ?? "").match(/Tagihan barang\s*Rp\s*([0-9.]+)/)![1].replace(/\./g, ""));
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

describe("POS back-office: kode loyalti", () => {
  it("potongan = jawaban database (60.000), cabang = cabang yang dipilih; kode pemilik dimuat untuk pelanggan terpilih", async () => {
    await render("LYL-AAAA-AAAA");
    expect(aksi.kodePemilik).toHaveBeenCalledWith("customer");
    expect(aksi.potongan).toHaveBeenCalledTimes(1);
    expect(aksi.potongan.mock.calls[0].slice(0, 3)).toEqual(["LYLV-AAAAAAAAAAAA", "customer", "branch"]);
    expect(tagihan()).toBe(40000);
  });
  it("kolom pembayaran menyebut grooming yang dipotong dan jumlahnya; tanpa baris dari database: tanpa nama", async () => {
    aksi.potongan.mockResolvedValue({ potongan: 60000, baris: 0 });
    await render("LYL-AAAA-AAAA");
    const info = () => host.querySelector('[data-testid="info-voucher-loyalti"]')?.textContent ?? "";
    expect(info()).toContain("Voucher grooming gratis \u00b7 Grooming Basic- Rp 60.000");
    expect(info()).toContain("Hanya memotong 1 grooming; obat dan layanan lain tetap dibayar.");
    expect(tagihan()).toBe(40000);
    await act(async () => root.unmount()); root = createRoot(host); aksi.potongan.mockResolvedValue({ potongan: 60000 });
    await render("LYL-AAAA-AAAA");
    expect(info()).toContain("Voucher grooming gratis- Rp 60.000");
    expect(tagihan()).toBe(40000);
  });
  it("tidak ada baris layak: alasan disebut, total penuh; gagal membaca: bukan penolakan; kode ditolak: tanpa keterangan loyalti", async () => {
    const catatan = () => host.querySelector('[data-testid="catatan-kode-loyalti"]')?.textContent ?? null;
    const ulang = async () => { await act(async () => root.unmount()); root = createRoot(host); await render("LYL-AAAA-AAAA"); };
    aksi.potongan.mockResolvedValue({ potongan: 0, baris: null });
    await ulang();
    expect(catatan()).toContain("tanpa promo atau diskon lain"); expect(tagihan()).toBe(100000);
    aksi.potongan.mockResolvedValue(null);
    await ulang();
    expect(catatan()).toContain("dihitung saat disimpan"); expect(tagihan()).toBe(100000);
    aksi.potongan.mockResolvedValue({ potongan: 60000, baris: 0 });
    aksi.kodePemilik.mockResolvedValue({ vouchers: [{ ...VOUCHER_PEMILIK, valid_until: "2026-12-01" }], kodeKampanye: [KODE_PEMILIK] });
    await ulang();
    expect(catatan()).toBeNull(); expect(host.querySelector('[data-testid="info-voucher-loyalti"]')).toBeNull(); expect(tagihan()).toBe(100000);
  });
  it("belum dijawab: total PENUH (potongan 0); sesudah jawaban turun", async () => {
    const t = tunda<{ potongan: number }>(); aksi.potongan.mockReturnValue(t.p);
    await render("LYL-AAAA-AAAA");
    expect(tagihan()).toBe(100000);
    await act(async () => { t.selesai({ potongan: 60000 }); await t.p; });
    expect(tagihan()).toBe(40000);
  });
  it("database gagal: total penuh", async () => {
    aksi.potongan.mockResolvedValue(null);
    await render("LYL-AAAA-AAAA");
    expect(tagihan()).toBe(100000);
  });
  it("chip kartu menampilkan kode; kode biasa: nol panggilan potongan", async () => {
    await render("HEMAT10");
    expect(aksi.potongan).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="chip-grooming-loyalti"]')?.textContent).toContain("LYL-AAAA-AAAA");
  });
});
