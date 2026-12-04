// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// Daftar laporan SO sebagian: kolom nilai hanya bila database mengirim; gagal memuat ditampilkan terus terang; fungsi belum terpasang = bagian tidak tampil.
const s = vi.hoisted(() => ({ res: { data: null, error: null } as { data: unknown; error: null | { code: string; message: string } }, calls: [] as unknown[] }));
import { DaftarLaporan, muatDaftarLaporan } from "@/app/(app)/pos/opname/DaftarLaporan";

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const qty = { jumlah_barang: 3, jumlah_dihitung: 3, jumlah_belum_dihitung: 0, jumlah_minus: 1, jumlah_plus: 1, jumlah_sama: 1, qty_minus: 2, qty_plus: 4, jumlah_bendera: 0, jumlah_bergerak_sejak_kunci: 0, jumlah_berubah: null };
const row = (n: number, nilai: boolean, status = "aktif") => ({ laporan_id: U(n), order_id: U(n + 100), no_opname: `OPO.${n}`, no_bukti: `LSP.0000${n}`, tanggal: "2026-12-04", status, revisi_terakhir: 2, warehouse_id: U(3), gudang: "Gudang", cabang: "Cabang", disimpan_at: "2026-12-04T03:00:00Z", ringkasan: qty,
  ...(nilai ? { ringkasan_nilai: { hpp_minus: -200, hpp_plus: 448, hpp_neto: 248, jual_minus: 0, jual_plus: 0, jual_neto: 2000, jumlah_hpp_kosong: 0 } } : {}) });
let root: Root, host: HTMLDivElement;
beforeEach(() => { s.calls = []; Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
const client = { rpc: async (n: string, p: unknown) => { s.calls.push([n, p]); return s.res; } };
const render = async () => { const data = await muatDaftarLaporan(client as never); await act(async () => root.render(<DaftarLaporan data={data} />)); };

it("Owner/Finance: baris laporan dengan Neto modal; peran lain: tanpa kolom nilai", async () => {
  s.res = { data: { total: 2, baris: [row(1, true), row(2, true, "batal")] }, error: null };
  await render();
  expect(host.textContent).toContain("LSP.00001"); expect(host.textContent).toContain("Neto modal"); expect(host.textContent).toContain("Batal");
  expect(host.querySelector("a")!.getAttribute("href")).toBe(`/pos/opname/${U(101)}`);
  s.res = { data: { total: 1, baris: [row(1, false)] }, error: null };
  await render();
  expect(host.textContent).toContain("LSP.00001"); expect(host.textContent).not.toContain("Neto modal"); expect(host.textContent).not.toContain("Rp");
  expect(s.calls[0]).toEqual(["daftar_opname_laporan", { p_warehouse: null, p_limit: 50, p_offset: 0 }]);
});

it("tidak ada laporan atau fungsi belum terpasang: bagian tidak tampil; galat lain dan jawaban rusak: pesan terus terang", async () => {
  s.res = { data: { total: 0, baris: [] }, error: null }; await render(); expect(host.textContent).toBe("");
  s.res = { data: null, error: { code: "PGRST202", message: "missing" } }; await render(); expect(host.textContent).toBe("");
  s.res = { data: null, error: { code: "XX000", message: "boom detail" } }; await render(); expect(host.querySelector("[data-daftar-laporan-gagal]")).toBeTruthy(); expect(host.textContent).not.toContain("boom detail");
  s.res = { data: { aneh: 1 }, error: null }; await render(); expect(host.querySelector("[data-daftar-laporan-gagal]")).toBeTruthy();
});

it("rpc melempar (jaringan putus) atau klien tanpa rpc: pesan terus terang, halaman tidak runtuh", async () => {
  const d1 = await muatDaftarLaporan({ rpc: async () => { throw Error("network"); } } as never); expect(d1).toBe("gagal");
  const d2 = await muatDaftarLaporan({} as never); expect(d2).toBe("gagal");
});
