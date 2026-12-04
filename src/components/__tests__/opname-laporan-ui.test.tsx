// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// Layar SO sebagian = LAPORAN SAJA: tombol "Simpan laporan" (bukan "Simpan semua & sesuaikan stok"), tampilan laporan (kolom nilai hanya bila database mengirim),
// tombol ubah/batal hanya untuk Owner dan hanya laporan aktif revisi terbaru.
const s = vi.hoisted(() => ({ kunci: 0, simpanHasil: 0, simpanLaporan: 0 }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/components/LocalTransactionDraft", () => ({
  PreservedForm: ({ children, onSubmit, action }: { children: ReactNode; onSubmit?: (e: never) => void; action?: unknown }) => <form data-action={action === undefined ? "none" : (action as { name?: string }).name} onSubmit={(e) => { onSubmit?.(e as never); }}>{children}</form>,
  LocalTransactionDraft: () => null,
}));
vi.mock("@/app/(app)/pos/opname/actions", () => {
  const simpanHasil = async () => { s.simpanHasil++; };
  const simpanLaporan = async () => { s.simpanLaporan++; };
  const ubahLaporan = async () => {};
  const batalkanLaporan = async () => {};
  return {
    kunciBaris: async (_o: string, _i: string, qty: number) => { s.kunci++; return { ok: true, qtyFisik: qty }; },
    bukaKunci: async () => ({ ok: true }), periksaJumlahTakWajar: async () => ({ ok: true, janggal: [] }), muatUlangStok: async () => ({ ok: true }),
    simpanHasil, simpanLaporan, ubahLaporan, batalkanLaporan,
  };
});
import { HitungForm } from "@/app/kasir/opname/[id]/HitungForm";
import { LaporanTampil } from "@/app/(app)/pos/opname/[id]/LaporanTampil";
import type { LaporanLengkap } from "@/lib/opname-laporan";

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
let root: Root, host: HTMLDivElement;
beforeEach(() => { s.kunci = 0; s.simpanHasil = 0; s.simpanLaporan = 0; Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const rows = [{ item_id: "item", code: "ITEM", name: "Fictional item", unit: "PCS", kategori: "Fictional", sell_price: 0 }];
const renderForm = (props: Record<string, unknown>) => act(async () => root.render(<HitungForm orderId="order" rows={rows} terkunci={{ item: 4 }} {...props} />));
const submitButton = () => [...host.querySelectorAll<HTMLButtonElement>("button[type=submit]")][0];

it("SO sebagian (modeLaporan): tombol 'Simpan laporan' aktif, form memakai simpanLaporan, tidak ada 'Simpan semua & sesuaikan stok', keterangan laporan tampil", async () => {
  await renderForm({ modeLaporan: true });
  expect(submitButton().textContent).toContain("Simpan laporan");
  expect(submitButton().textContent).not.toContain("Simpan semua");
  expect(submitButton().disabled).toBe(false);
  expect(host.querySelector("form")!.getAttribute("data-action")).toBe("simpanLaporan");
  expect(host.textContent).toContain("stok, jurnal, dan modal TIDAK berubah");
  expect(host.querySelector("[data-mode-laporan]")).toBeTruthy();
  expect(host.textContent).not.toContain("belum bisa disimpan sebagai penyesuaian");
});

it("modeLaporan mengalahkan blokirSimpan: tombol tetap aktif (laporan), pesan 'fitur sedang disiapkan' hilang", async () => {
  await renderForm({ modeLaporan: true, blokirSimpan: true });
  expect(submitButton().disabled).toBe(false);
  expect(host.textContent).not.toContain("Fitur laporan sedang disiapkan");
});

it("SO global (tanpa modeLaporan): tombol lama 'Simpan semua & sesuaikan stok', form memakai simpanHasil, tanpa keterangan laporan", async () => {
  await renderForm({});
  expect(submitButton().textContent).toContain("Simpan semua & sesuaikan stok");
  expect(host.querySelector("form")!.getAttribute("data-action")).toBe("simpanHasil");
  expect(host.querySelector("[data-mode-laporan]")).toBeNull();
});

it("tanpa hitungan terkunci/isian tombol Simpan laporan nonaktif; menghitung dan Kunci tetap bekerja", async () => {
  await act(async () => root.render(<HitungForm orderId="order" rows={rows} terkunci={{}} modeLaporan />));
  expect(submitButton().disabled).toBe(true);
  await act(async () => {
    const input = host.querySelector<HTMLInputElement>("tbody input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "3");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => [...host.querySelectorAll("tbody button")].find((b) => b.textContent?.trim() === "Kunci")!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  expect(s.kunci).toBe(1);
  expect(submitButton().disabled).toBe(false);
});

const qty = { jumlah_barang: 2, jumlah_dihitung: 2, jumlah_belum_dihitung: 0, jumlah_minus: 1, jumlah_plus: 1, jumlah_sama: 0, qty_minus: 2, qty_plus: 4, jumlah_bendera: 1, jumlah_bergerak_sejak_kunci: 1, jumlah_berubah: null };
const nilaiR = { hpp_minus: -200, hpp_plus: 448, hpp_neto: 248, jual_minus: -2000, jual_plus: 4000, jual_neto: 2000, jumlah_hpp_kosong: 0 };
const mk = (o: { nilai: boolean; status?: "aktif" | "batal"; nomor?: number; terakhir?: number }): LaporanLengkap => {
  const rev = (n: number, jenis: "simpan" | "edit") => ({ nomor: n, jenis, tanggal: "2026-12-04", alasan: jenis === "edit" ? "salah hitung rak" : null, disimpan_oleh_nama: "Owner Fiktif", disimpan_at: "2026-12-04T03:00:00Z", ringkasan: qty, ...(o.nilai ? { ringkasan_nilai: nilaiR } : {}) });
  const terakhir = o.terakhir ?? 1;
  return {
    nilai_terlihat: o.nilai,
    laporan: { id: U(1), order_id: U(2), no_opname: "OPO.1", no_bukti: "LSP.00001", tanggal: "2026-12-04", status: o.status ?? "aktif", revisi_terakhir: terakhir, warehouse_id: U(3), gudang: "Gudang", cabang: "Cabang", dibuat_oleh_nama: "Owner Fiktif", dibuat_at: "2026-12-04T03:00:00Z",
      batal_at: o.status === "batal" ? "2026-12-05T03:00:00Z" : null, batal_oleh_nama: o.status === "batal" ? "Owner Fiktif" : null, batal_alasan: o.status === "batal" ? "dihitung salah gudang" : null },
    revisi_daftar: Array.from({ length: terakhir }, (_, i) => rev(i + 1, i === 0 ? "simpan" : "edit")),
    revisi: rev(o.nomor ?? terakhir, (o.nomor ?? terakhir) === 1 ? "simpan" : "edit"),
    baris: [
      { item_id: U(5), kode: "A", nama: "Barang A", satuan: "PCS", qty_sistem: 10, qty_fisik: 8, selisih: -2, stok_saat_simpan: 7, terjual_sejak_kunci: 3, masuk_sejak_kunci: 0, dikunci_at: null, belum_dihitung: false, bendera: ["bergerak_sejak_kunci"], ...(o.nilai ? { hpp_satuan: 100, nilai_hpp: -200, hpp_sumber: "FIFO lapisan sekarang", harga_jual: 1000, nilai_jual: -2000 } : {}) },
      { item_id: U(6), kode: "B", nama: "Barang B", satuan: "PCS", qty_sistem: 6, qty_fisik: 10, selisih: 4, stok_saat_simpan: 6, terjual_sejak_kunci: 0, masuk_sejak_kunci: 0, dikunci_at: null, belum_dihitung: false, bendera: [], ...(o.nilai ? { hpp_satuan: 112, nilai_hpp: 448, hpp_sumber: "FIFO", harga_jual: 1000, nilai_jual: 4000 } : {}) },
    ],
  };
};
const show = (data: LaporanLengkap, bolehKelola: boolean, kembali: "pos" | "kasir" = "pos") => act(async () => root.render(<LaporanTampil data={data} kembali={kembali} bolehKelola={bolehKelola} orderId={U(2)} />));

it("Laporan untuk Owner/Finance: kolom nilai (modal, nilai jual) dan ringkasan modal tampil; catatan 'perkiraan' ada", async () => {
  await show(mk({ nilai: true }), false);
  expect(host.textContent).toContain("LSP.00001");
  expect(host.querySelectorAll("[data-nilai]").length).toBe(4);
  expect(host.textContent).toContain("Nilai modal");
  expect(host.textContent).toContain("−Rp 200");
  expect(host.textContent).toContain("PERKIRAAN");
  expect(host.textContent).toContain("Stok bergerak sejak dikunci");
  expect(host.textContent).toContain("Laku sejak kunci");
});

it("Laporan untuk peran lain (nilai_terlihat=false): TIDAK ada kolom/ringkasan nilai sama sekali, qty tetap tampil", async () => {
  await show(mk({ nilai: false }), false, "kasir");
  expect(host.querySelectorAll("[data-nilai]").length).toBe(0);
  expect(host.textContent).not.toContain("Nilai modal");
  expect(host.textContent).not.toContain("Nilai jual");
  expect(host.textContent).not.toContain("Modal/sat");
  expect(host.textContent).not.toContain("Rp");
  expect(host.textContent).toContain("Barang A");
  expect(host.textContent).toContain("Selisih kurang");
});

it("Tombol Ubah/Batalkan hanya untuk Owner, hanya laporan aktif revisi terbaru", async () => {
  await show(mk({ nilai: true }), false);
  expect(host.querySelector("[data-kelola-owner]")).toBeNull();
  await show(mk({ nilai: true }), true);
  expect(host.querySelector("[data-kelola-owner]")).toBeTruthy();
  expect(host.querySelector("[data-aksi=ubah]")).toBeTruthy();
  expect(host.querySelector("[data-aksi=batal]")).toBeTruthy();
  await show(mk({ nilai: true, status: "batal" }), true);
  expect(host.querySelector("[data-kelola-owner]")).toBeNull();
  expect(host.querySelector("[data-laporan-batal]")!.textContent).toContain("DIBATALKAN");
  expect(host.textContent).toContain("dihitung salah gudang");
  await show(mk({ nilai: true, nomor: 1, terakhir: 2 }), true);
  expect(host.querySelector("[data-kelola-owner]")).toBeNull();
  expect(host.querySelector("[data-revisi-lama]")!.textContent).toContain("revisi 2");
});

it("Riwayat revisi: urut terbaru dulu, alasan edit tampil, revisi lama bisa dibuka lewat tautan ?revisi=", async () => {
  await show(mk({ nilai: true, terakhir: 3 }), true);
  const baris = [...host.querySelectorAll("[data-riwayat] tbody tr")].map((r) => r.textContent ?? "");
  expect(baris).toHaveLength(3);
  expect(baris[0]).toContain("3 (terbaru)");
  expect(baris[2]).toContain("Disimpan pertama kali");
  expect(baris[0]).toContain("Diubah Owner: salah hitung rak");
  const href = [...host.querySelectorAll<HTMLAnchorElement>("[data-riwayat] a")].map((a) => a.getAttribute("href"));
  expect(href).toContain(`/pos/opname/${U(2)}?revisi=1`);
});

it("Form ubah: tombol Simpan revisi mati sampai ada hitungan yang berubah DAN alasan 3+ karakter; hanya baris yang berubah dikirim; batal butuh alasan", async () => {
  await show(mk({ nilai: true }), true);
  const klik = (sel: string) => act(async () => (host.querySelector(sel) as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true })));
  const isi = (el: HTMLInputElement | HTMLTextAreaElement, v: string) => act(async () => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, v); el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await klik("[data-aksi=ubah]");
  const kirim = () => host.querySelector<HTMLButtonElement>("[data-kirim=ubah]")!;
  expect(kirim().disabled).toBe(true);
  const inputs = [...host.querySelectorAll<HTMLInputElement>("[data-form=ubah] tbody input")];
  expect(inputs).toHaveLength(2);
  await isi(inputs[0], "9");
  expect(kirim().disabled).toBe(true);
  await isi(host.querySelector<HTMLTextAreaElement>("#alasan-ubah")!, "ab");
  expect(kirim().disabled).toBe(true);
  await isi(host.querySelector<HTMLTextAreaElement>("#alasan-ubah")!, "salah hitung rak");
  expect(kirim().disabled).toBe(false);
  expect(JSON.parse((host.querySelector("[data-form=ubah] input[name=fisik]") as HTMLInputElement).value)).toEqual({ [U(5)]: 9 });
  await isi(inputs[1], "10");
  expect(JSON.parse((host.querySelector("[data-form=ubah] input[name=fisik]") as HTMLInputElement).value)).toEqual({ [U(5)]: 9 });
  await isi(inputs[0], "-3");
  expect(kirim().disabled).toBe(true);
  await klik("[data-aksi=batal]");
  expect(host.querySelector("[data-form=ubah]")).toBeNull();
  expect(host.querySelector<HTMLButtonElement>("[data-kirim=batal]")!.disabled).toBe(true);
  await isi(host.querySelector<HTMLTextAreaElement>("#alasan-batal")!, "dobel hitung");
  expect(host.querySelector<HTMLButtonElement>("[data-kirim=batal]")!.disabled).toBe(false);
  expect(host.querySelector("[data-form=batal] input[name=laporan_id]")).toBeTruthy();
});
