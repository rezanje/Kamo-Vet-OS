// @vitest-environment jsdom
// Uji gabungan #662 (petugas SO) + #665 (hitung langsung): tabel langsung menampilkan "Dikunci oleh ..." dan Buka kunci tetap meminta alasan saat wajib petugas.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

const s = vi.hoisted(() => ({ buka: [] as unknown[][] }));
vi.mock("@/components/LocalTransactionDraft", () => ({ PreservedForm: ({ children }: { children: React.ReactNode }) => <form>{children}</form>, LocalTransactionDraft: () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/(app)/pos/opname/actions", () => ({
  kunciBaris: async (_o: string, _i: string, q: number) => ({ ok: true, qtyFisik: q }),
  bukaKunci: async (...a: unknown[]) => { s.buka.push(a); return { ok: true }; },
  muatUlangStok: async () => ({ ok: true }), periksaJumlahTakWajar: async () => ({ ok: true, janggal: [] }), simpanHasil: async () => {}, simpanLaporan: async () => {},
}));
import { HitungForm } from "./HitungForm";
import type { DataHitung } from "@/lib/opname-hitung-langsung";

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
let host: HTMLDivElement, root: Root;
beforeEach(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); Object.assign(window, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }); host = document.createElement("div"); document.body.append(host); root = createRoot(host); s.buka = []; });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); });
const rows = [{ item_id: U(1), code: "A", name: "Barang A", unit: "PCS", kategori: "K", sell_price: 1000 }];
const data = (): DataHitung => ({ versi: 1, order_id: "o", no_opname: "OPO.1", status: "Terbuka", cakupan: "global", metode_biaya: "fifo", peran_lihat: "PETUGAS", disaring_petugas: false, diambil_pada: "x", peringatan: [],
  barang: [{ item_id: U(1), stok: 10, harga_jual: 1000, beli: 0, valid: true, nilai_lapisan: 1000, lap: [[10, 100]], kunci: { hitung: 6, sistem: 10, sejak: null, terjual: 0, masuk: 0, keluar_lain: 0 } }] });

it("tabel langsung: 'Dikunci oleh <nama>' tampil untuk barang terkunci (dari jejak server) bersama kolom langsung", async () => {
  await act(async () => root.render(<HitungForm orderId="o" rows={rows} terkunci={{ [U(1)]: 6 }} langsungAwal={data()} dikunciOleh={{ [U(1)]: "Sari" }} wajibPetugas />));
  expect(host.querySelector(`[data-baris="${U(1)}"] [data-dikunci-oleh]`)?.textContent).toBe("Dikunci oleh Sari");
  expect(host.querySelector(`[data-baris="${U(1)}"] [data-sel="nilai-hpp"]`)).not.toBeNull();
});
it("wajib petugas + Buka kunci di tabel langsung: meminta alasan (>=3 huruf) dan meneruskannya ke bukaKunci; alasan pendek membatalkan", async () => {
  await act(async () => root.render(<HitungForm orderId="o" rows={rows} terkunci={{ [U(1)]: 6 }} langsungAwal={data()} wajibPetugas />));
  const tombol = () => [...host.querySelectorAll<HTMLButtonElement>(`[data-baris="${U(1)}"] button`)].find((b) => /buka/i.test(b.textContent ?? ""))!;
  vi.spyOn(window, "prompt").mockReturnValueOnce("ab");
  await act(async () => { tombol().click(); });
  expect(s.buka).toHaveLength(0);
  vi.spyOn(window, "prompt").mockReturnValueOnce("salah hitung");
  await act(async () => { tombol().click(); });
  expect(s.buka).toEqual([["o", U(1), "salah hitung"]]);
});
