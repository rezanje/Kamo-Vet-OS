// @vitest-environment jsdom
// m1 (review 2): layar kasir tidak memanggil rencanaLoyaltiKasir bila program mati / keranjang tanpa item program; info ringan (infoLoyaltiKasir) menjadi gerbangnya.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { kasirDraftKey } from "@/lib/pos-draft";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/kasir/checkout", () => ({ checkoutKasir: vi.fn() }));
const act_ = vi.hoisted(() => ({ info: vi.fn(), rencana: vi.fn() }));
vi.mock("@/app/kasir/actions", () => ({
  tambahCustomerKasir: vi.fn(),
  infoLoyaltiKasir: (...a: unknown[]) => act_.info(...a),
  rencanaLoyaltiKasir: (...a: unknown[]) => act_.rencana(...a),
}));
vi.mock("@/app/kasir/promo-quote", () => ({ quotePromoGuard: vi.fn(async () => ({ excluded: [], notes: [], waiverPromoIds: [] })) }));
import { KasirClient } from "@/app/kasir/KasirClient";

const context = "lg:branch:shift";
const pcs = (price: number) => [{ unit: "PCS", factor: 1, sell_price: price, buy_price: 1000 }];
const items = [
  { id: "groom", code: "g", name: "Grooming Standar", itemType: "Persediaan" as const, harga: 60000, kategori: "Grooming", stok: 100, satuan: pcs(60000) },
  { id: "obat", code: "o", name: "Obat", itemType: "Persediaan" as const, harga: 20000, kategori: "Pakan", stok: 100, satuan: pcs(20000) },
];
const CUSTOMER = { id: "cust", name: "Budi", phone: "", points: 0, tier: null, kategori: "", trx: 0, belanja: 0 };
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  act_.info.mockReset(); act_.rencana.mockReset();
  act_.rencana.mockResolvedValue({ gratis: [0], chip: { tampil: false, gratis: false, judul: "", rincian: "" } });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); sessionStorage.clear(); host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); sessionStorage.clear(); });
const tunggu = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
/** Negatif harus pasti: tunggu info selesai DAN debounce rencana (350 ms) lewat, dengan jeda longgar agar mesin lambat tidak membuat tes lolos palsu. */
async function pastikanTidakAda() { await vi.waitFor(() => expect(act_.info).toHaveBeenCalled(), { timeout: 5000 }); await tunggu(2500); }
async function render(ids: string[]) {
  const cart = ids.map((id, i) => { const it = items.find((x) => x.id === id)!; return { row_key: `r${i}`, item_id: id, nama: it.name, qty: 1, harga: it.harga, hargaNormal: it.harga, satuan: "PCS", faktor: 1, item_type: it.itemType, target_species: "Kucing" }; });
  sessionStorage.setItem(kasirDraftKey(context), JSON.stringify({ version: 1, savedAt: Date.now(), checkoutKey: "lg-draft", customerId: "cust", salespersonId: "", metode: "Transfer", bayar: 0, cart, diskon: 0, diskonPct: false, poin: 0, voucher: "" }));
  await act(async () => root.render(<KasirClient branchName="Uji" items={items} customers={[CUSTOMER]} vouchers={[]} hariIni="2026-11-04" draftContext={context} shiftId="shift" promoHitung={[]} />));
  await tunggu(1200);
}

it("program MATI (info aktif=false): rencana TIDAK dipanggil walau keranjang memuat grooming", async () => {
  act_.info.mockResolvedValue({ aktif: false, itemHitung: [] });
  await render(["groom"]);
  await pastikanTidakAda();
  expect(act_.rencana).not.toHaveBeenCalled();
});
it("info gagal (galat jaringan / fungsi belum ada): rencana TIDAK dipanggil (perilaku lama)", async () => {
  act_.info.mockRejectedValue(new Error("putus"));
  await render(["groom"]);
  await pastikanTidakAda();
  expect(act_.rencana).not.toHaveBeenCalled();
});
it("program HIDUP tetapi keranjang tanpa item program: rencana TIDAK dipanggil", async () => {
  act_.info.mockResolvedValue({ aktif: true, itemHitung: ["groom"] });
  await render(["obat"]);
  await pastikanTidakAda();
  expect(act_.rencana).not.toHaveBeenCalled();
});
it("program HIDUP dan keranjang memuat item program: rencana dipanggil sekali untuk pemilik itu", async () => {
  act_.info.mockResolvedValue({ aktif: true, itemHitung: ["groom"] });
  await render(["groom"]);
  await vi.waitFor(() => expect(act_.rencana).toHaveBeenCalledTimes(1), { timeout: 5000 });
  expect(act_.rencana.mock.calls[0][0]).toBe("cust");
});
