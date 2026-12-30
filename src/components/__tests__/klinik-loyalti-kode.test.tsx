// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Layar bayar klinik dengan KODE LOYALTI: (1) tagihan tunggal: potongan = jawaban database (satu baris grooming termurah), 0 selama belum dijawab / gagal (total lebih tinggi);
// kode berasal dari `bekal` (server memuat HANYA kode pemilik kunjungan ini); (2) rombongan: layar TIDAK memotong apa pun dan memberi catatan (potongan dihitung server per rombongan).
const aksi = vi.hoisted(() => ({ potongan: vi.fn() }));
vi.mock("@/components/useClinicDraft", () => ({ useClinicDraft: ({ requestKey }: { requestKey: string }) => ({ submissionKey: requestKey, submit: vi.fn(), capture: vi.fn(), attachForm: vi.fn(), discard: vi.fn(), recovered: false, storageError: "", saveError: "" }) }));
vi.mock("@/components/SubmitButton", () => ({ SubmitButton: () => null }));
vi.mock("@/app/(app)/klinik/pembayaran/[visitId]/actions", () => ({ bayarVisit: vi.fn(), bayarRombongan: vi.fn() }));
vi.mock("@/app/kasir/loyalti-actions", () => ({ potonganKodeLoyaltiCabang: aksi.potongan, kodeLoyaltiPemilikKasir: vi.fn(), statusLoyaltiKasir: vi.fn() }));
import { PembayaranForm } from "@/app/(app)/klinik/pembayaran/[visitId]/PembayaranForm";
import { LunasiRombonganForm } from "@/app/(app)/klinik/pembayaran/[visitId]/LunasiRombonganForm";

let host: HTMLDivElement; let root: Root;
const VOUCHER = { code: "LYLV-AAAAAAAAAAAA", tipe: "nominal" as const, nilai: 150000, is_active: true, valid_from: null, valid_until: "2027-06-30", max_potongan: null, min_belanja: 0, boleh_gabung_promo: true, customer_id: "cust-a", category_id: null };
const KODE = { code: "LYL-AAAA-AAAA", voucher_code: "LYLV-AAAAAAAAAAAA", promo_id: null, is_active: true, max_uses: 1 };
const bekal = { promos: [], aturanDiskon: [], golonganPersen: 0, infoBarang: {}, vouchers: [VOUCHER], kodeKampanye: [KODE], hariIni: "2026-12-10", customerId: "cust-a", categoryId: null, poinSaldo: 0, rupiahPerPoin: 1, branchId: "b1" };
const props = { visitId: "visit", requestKey: "request", patient: { photo: null, name: "Mochi", species: "Kucing", owner: "Pemilik A", phone: "", address: "", dokter: "Dokter", jenisLayanan: "Grooming", noInvoice: "(baru)", tanggal: "2026-12-10" },
  initialObat: [], initialJasa: [{ deskripsi: "Grooming Basic", qty: 1, harga: 100000, item_id: "g1" }], catatanResep: null, bekal,
  salespeople: [{ id: "groomer", nama: "Groomer", jabatan: "Groomer" }], initialSalespersonId: "groomer" };

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  sessionStorage.clear(); localStorage.clear(); vi.clearAllMocks();
  aksi.potongan.mockResolvedValue({ potongan: 60000 });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
async function ketik(kode: string) {
  const input = [...host.querySelectorAll<HTMLInputElement>("input.fi")].find((i) => i.placeholder === "opsional")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, kode);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
}
const teks = () => host.textContent ?? "";
const info = () => host.querySelector('[data-testid="info-voucher-loyalti"]')?.textContent ?? null;
const catatan = () => host.querySelector('[data-testid="catatan-kode-loyalti"]')?.textContent ?? null;
const tunda = <T,>() => { let selesai!: (v: T) => void; const p = new Promise<T>((r) => { selesai = r; }); return { p, selesai }; };

describe("klinik, tagihan tunggal: kode loyalti", () => {
  it("potongan = jawaban database: 60.000 (bukan 100.000 / 150.000); cabang dan pemilik dari bekal; harga bersih per baris dikirim", async () => {
    await act(async () => { root.render(<PembayaranForm {...props} />); });
    await ketik("LYL-AAAA-AAAA");
    expect(aksi.potongan).toHaveBeenCalledTimes(1);
    expect(aksi.potongan.mock.calls[0].slice(0, 3)).toEqual(["LYLV-AAAAAAAAAAAA", "cust-a", "b1"]);
    expect(aksi.potongan.mock.calls[0][3]).toEqual([{ item_id: "g1", qty: 1, harga: 100000, promo: 0, diskon_persen: 0 }]);
    expect(info()).toContain("Voucher grooming gratis");
    expect(teks()).toContain("- Rp 60.000");
    expect(host.querySelector<HTMLInputElement>('input[name="voucherCode"]')!.value).toBe("LYL-AAAA-AAAA");
  });
  it("sebelum database menjawab: TIDAK ada potongan di layar (total penuh); sesudah jawaban muncul", async () => {
    const t = tunda<{ potongan: number }>(); aksi.potongan.mockReturnValue(t.p);
    await act(async () => { root.render(<PembayaranForm {...props} />); });
    await ketik("LYL-AAAA-AAAA");
    expect(teks()).not.toContain("Potongan voucher"); expect(info()).toBeNull();
    await act(async () => { t.selesai({ potongan: 60000 }); await t.p; });
    expect(teks()).toContain("- Rp 60.000");
  });
  it("database gagal / bukan loyalti: tidak ada potongan di layar", async () => {
    aksi.potongan.mockResolvedValue(null);
    await act(async () => { root.render(<PembayaranForm {...props} />); });
    await ketik("LYL-AAAA-AAAA");
    expect(teks()).not.toContain("Potongan voucher"); expect(info()).toBeNull();
  });
  it("ada promo otomatis pada baris grooming (voucher berdiri sendiri): layar tetap menanyakan baris tebus dari harga KOTOR (promo 0); baris itu dikeluarkan dari promo, jadi tidak ada potongan promo di nota", async () => {
    aksi.potongan.mockResolvedValue({ potongan: 60000, baris: 0 });
    const promo = { id: "p", name: "Member Bronze", itemIds: ["g1"], minQty: null, maxQty: null, kelipatan: false, autoApply: true, discountType: "nominal" as const, discountValue: 27000 };
    await act(async () => { root.render(<PembayaranForm {...props} bekal={{ ...bekal, promos: [promo] }} />); });
    await ketik("LYL-AAAA-AAAA");
    expect(aksi.potongan).toHaveBeenCalled();
    expect(aksi.potongan.mock.calls[0][3]).toEqual([{ item_id: "g1", qty: 1, harga: 100000, promo: 0, diskon_persen: 0 }]);   // harga kotor, tanpa promo
    expect(info()).toContain("Voucher grooming gratis");
    expect(teks()).toContain("- Rp 60.000");
    expect(teks()).not.toContain("Member Bronze");   // promo tidak mengenai baris yang ditebus
  });
  it("promo otomatis ada tetapi database menjawab TIDAK ada baris bersih (baris null): potongan 0 (total penuh), tidak pernah memotong nilai penuh voucher", async () => {
    aksi.potongan.mockResolvedValue({ potongan: 0, baris: null });
    const promo = { id: "p", name: "Member Bronze", itemIds: ["g1"], minQty: null, maxQty: null, kelipatan: false, autoApply: true, discountType: "nominal" as const, discountValue: 27000 };
    await act(async () => { root.render(<PembayaranForm {...props} bekal={{ ...bekal, promos: [promo] }} />); });
    await ketik("LYL-AAAA-AAAA");
    expect(teks()).not.toContain("Potongan voucher"); expect(info()).toBeNull();
  });
  it("pelanggan / cabang tidak diketahui: 0 + catatan (tidak pernah memotong nilai penuh voucher)", async () => {
    await act(async () => { root.render(<PembayaranForm {...props} bekal={{ ...bekal, branchId: null }} />); });
    await ketik("LYL-AAAA-AAAA");
    expect(aksi.potongan).not.toHaveBeenCalled();
    expect(teks()).not.toContain("Potongan voucher"); expect(info()).toBeNull();
    expect(host.querySelector('[data-testid="catatan-kode-loyalti"]')).not.toBeNull();
  });
  it("kode tidak ada di bekal (pemilik lain / daftar umum): ditolak di layar, tanpa panggilan database", async () => {
    await act(async () => { root.render(<PembayaranForm {...props} bekal={{ ...bekal, vouchers: [], kodeKampanye: [] }} />); });
    await ketik("LYL-AAAA-AAAA");
    expect(aksi.potongan).not.toHaveBeenCalled();
    expect(teks()).not.toContain("Potongan voucher"); expect(info()).toBeNull();
  });
  it("obat + 2 grooming: hanya grooming yang disebut database yang ditulis dan dipotong; baris lain tetap dibayar", async () => {
    aksi.potongan.mockResolvedValue({ potongan: 60000, baris: 2 });   // urutan kirim: obat, Lengkap, Basic
    await act(async () => { root.render(<PembayaranForm {...props} initialObat={[{ deskripsi: "Anthel Cat", qty: 1, harga: 18000, item_id: "o1" }]}
      initialJasa={[{ deskripsi: "Grooming Lengkap", qty: 1, harga: 150000, item_id: "g2" }, { deskripsi: "Grooming Basic", qty: 1, harga: 60000, item_id: "g1" }]} />); });
    await ketik("LYL-AAAA-AAAA");
    expect(aksi.potongan.mock.calls[0][3].map((l: { item_id: string }) => l.item_id)).toEqual(["o1", "g2", "g1"]);
    expect(info()).toContain("Voucher grooming gratis \u00b7 Grooming Basic- Rp 60.000");
    expect(info()).toContain("Hanya memotong 1 grooming; obat dan layanan lain tetap dibayar.");
    expect(teks()).toContain("Rp 168.000");   // 228.000 - 60.000
    expect(catatan()).toBeNull();
  });
  it("database tidak menyebut barisnya: jumlah tampil tanpa nama layanan (tidak ditebak)", async () => {
    await act(async () => { root.render(<PembayaranForm {...props} />); });
    await ketik("LYL-AAAA-AAAA");
    expect(info()).toMatch(/Voucher grooming gratis- Rp 60\.000/);
    expect(info()).not.toContain("Grooming Basic");
  });
  it("tidak ada baris layak: alasannya disebut; gagal membaca: catatan lama, bukan penolakan", async () => {
    aksi.potongan.mockResolvedValue({ potongan: 0, baris: null });
    await act(async () => { root.render(<PembayaranForm {...props} />); });
    await ketik("LYL-AAAA-AAAA");
    expect(catatan()).toContain("tanpa promo atau diskon lain");
    await act(async () => root.unmount()); root = createRoot(host); aksi.potongan.mockResolvedValue(null);
    await act(async () => { root.render(<PembayaranForm {...props} />); });
    await ketik("LYL-AAAA-AAAA");
    expect(catatan()).toContain("dihitung saat disimpan");
  });
  it("kode biasa (voucher HEMAT): nol panggilan loyalti, potongan seperti semula", async () => {
    const hemat = { ...VOUCHER, code: "HEMAT10", tipe: "persen" as const, nilai: 10, customer_id: null, boleh_gabung_promo: true };
    await act(async () => { root.render(<PembayaranForm {...props} bekal={{ ...bekal, vouchers: [hemat], kodeKampanye: [] }} />); });
    await ketik("HEMAT10");
    expect(aksi.potongan).not.toHaveBeenCalled();
    expect(teks()).toContain("- Rp 10.000");
    expect(teks()).toContain("Potongan voucher"); expect(info()).toBeNull(); expect(catatan()).toBeNull();
  });
});

describe("klinik, rombongan: kode loyalti", () => {
  const rprops = { visitId: "visit", requestKey: "rk", contextKey: "ctx", jumlahPasien: 2, total: 160000, tertahan: [], bekal };
  it("layar tidak memotong apa pun (total 160.000 tetap), memberi catatan, dan tidak memanggil database", async () => {
    await act(async () => { root.render(<LunasiRombonganForm {...rprops} />); });
    await ketik("LYL-AAAA-AAAA");
    expect(catatan()).toContain("hanya memotong 1 grooming termurah");
    expect(catatan()).toContain("obat dan layanan lain tetap dibayar"); expect(catatan()).toContain("total di layar belum memotongnya");
    expect(teks()).not.toContain("Potongan voucher");
    expect(teks()).toContain("Rp 160.000");
    expect(host.querySelector<HTMLInputElement>('input[name="voucherCode"]')!.value).toBe("LYL-AAAA-AAAA");
    expect(aksi.potongan).not.toHaveBeenCalled();
  });
  it("kode biasa pada rombongan: potongan seperti semula, tanpa catatan loyalti", async () => {
    const hemat = { ...VOUCHER, code: "HEMAT10", tipe: "persen" as const, nilai: 10, customer_id: null, boleh_gabung_promo: true };
    await act(async () => { root.render(<LunasiRombonganForm {...rprops} bekal={{ ...bekal, vouchers: [hemat], kodeKampanye: [] }} />); });
    await ketik("HEMAT10");
    expect(host.querySelector('[data-testid="catatan-kode-loyalti"]')).toBeNull();
    expect(teks()).toContain("- Rp 16.000");
  });
});
