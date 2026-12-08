// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// Perintah Andri 8 Des 2026: angka Rupiah laporan SO parsial (LSP) juga untuk Admin dan Admin Umum.
// Keputusan siapa melihat nilai ada di DATABASE (baca/daftar_opname_laporan -> nilai_terlihat / ringkasan_nilai); layar tidak menebak peran.
// Yang dijaga di sini: (1) jawaban database untuk Admin/Admin Umum (nilai lengkap) ditampilkan penuh dan keterangan layar menyebut peran yang benar,
// (2) jawaban tanpa nilai tetap tanpa satu pun Rupiah, (3) layar tidak punya gerbang peran sendiri untuk nilai, (4) banner tutup shift tetap tanpa modal.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/app/(app)/pos/opname/actions", () => ({ ubahLaporan: async () => {}, batalkanLaporan: async () => {} }));
import { LaporanTampil } from "@/app/(app)/pos/opname/[id]/LaporanTampil";
import { DaftarLaporan } from "@/app/(app)/pos/opname/DaftarLaporan";
import { parseLaporan, type LaporanLengkap } from "@/lib/opname-laporan";
import { parseRingkasanSoParsial } from "@/lib/so-parsial-closing";

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
let root: Root, host: HTMLDivElement;
beforeEach(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const qty = { jumlah_barang: 2, jumlah_dihitung: 2, jumlah_belum_dihitung: 0, jumlah_minus: 1, jumlah_plus: 1, jumlah_sama: 0, qty_minus: 3, qty_plus: 3, jumlah_bendera: 0, jumlah_bergerak_sejak_kunci: 0, jumlah_berubah: null };
const nilai = { hpp_minus: -300, hpp_plus: 300, hpp_neto: 0, jual_minus: -3000, jual_plus: 3000, jual_neto: 0, jumlah_hpp_kosong: 0 };
const laporan = (n: boolean): LaporanLengkap => {
  const rev = { nomor: 1, jenis: "simpan" as const, tanggal: "2026-12-08", alasan: null, disimpan_oleh_nama: "Contoh Kasir", disimpan_at: "2026-12-08T03:00:00Z", ringkasan: qty, ...(n ? { ringkasan_nilai: nilai } : {}) };
  const baris = (i: number, kode: string, sel: number) => ({ item_id: U(i), kode, nama: `Barang contoh ${kode}`, satuan: "PCS", qty_sistem: 10, qty_fisik: 10 + sel, selisih: sel, stok_saat_simpan: 10, terjual_sejak_kunci: 0, masuk_sejak_kunci: 0, dikunci_at: null, belum_dihitung: false, bendera: [] as string[],
    ...(n ? { hpp_satuan: 100, nilai_hpp: sel * 100, hpp_sumber: "fifo", harga_jual: 1000, nilai_jual: sel * 1000 } : {}) });
  return { nilai_terlihat: n, laporan: { id: U(1), order_id: U(2), no_opname: "OPO.CONTOH", no_bukti: "LSP.00001", tanggal: "2026-12-08", status: "aktif", revisi_terakhir: 1, warehouse_id: U(3), gudang: "Gudang contoh", cabang: "Cabang contoh", dibuat_oleh_nama: "Contoh Kasir", dibuat_at: "2026-12-08T03:00:00Z", batal_at: null, batal_oleh_nama: null, batal_alasan: null },
    revisi_daftar: [rev], revisi: rev, baris: [baris(5, "A", -3), baris(6, "B", 3)] };
};
const show = (d: LaporanLengkap) => act(async () => root.render(<LaporanTampil data={parseLaporan(d)!} kembali="pos" bolehKelola={false} orderId={U(2)} />));

it("jawaban database dengan nilai (Owner, Finance, Admin, Admin Umum) tampil penuh: modal kurang/lebih/neto, nilai jual, modal dan nilai per barang", async () => {
  await show(laporan(true));
  expect(host.querySelectorAll("[data-nilai]").length).toBe(4);
  for (const t of ["Perkiraan modal kurang", "Perkiraan modal lebih", "Neto modal", "Nilai jual neto", "Modal/sat", "Nilai modal", "Nilai jual", "−Rp 300", "Rp 3.000"]) expect(host.textContent).toContain(t);
});

it("keterangan nilai menyebut peran yang benar: Owner, Finance, Admin dan Admin Umum (bukan lagi 'Hanya Owner dan Finance')", async () => {
  await show(laporan(true));
  const ket = host.querySelector("[data-ket-nilai]")!.textContent!;
  expect(ket).toContain("Owner, Finance, Admin, dan Admin Umum");
  expect(ket).not.toContain("Hanya Owner dan Finance");
  expect(ket).toContain("PERKIRAAN");
});

it("jawaban tanpa nilai (kasir/staf/dokter): tidak ada satu pun Rupiah, tidak ada keterangan nilai", async () => {
  await show(laporan(false));
  expect(host.querySelectorAll("[data-nilai]").length).toBe(0);
  expect(host.querySelector("[data-ket-nilai]")).toBeNull();
  expect(host.textContent).not.toContain("Rp");
  expect(host.textContent).toContain("Barang contoh A");
});

it("daftar laporan: ringkasan_nilai dari database => kolom Neto modal; tanpa ringkasan_nilai => tanpa kolom dan tanpa Rp", async () => {
  const baris = (n: boolean) => ({ laporan_id: U(1), order_id: U(2), no_opname: "OPO.CONTOH", no_bukti: "LSP.00001", tanggal: "2026-12-08", status: "aktif" as const, revisi_terakhir: 1, warehouse_id: U(3), gudang: "G", cabang: "C", disimpan_at: "2026-12-08T03:00:00Z", ringkasan: qty, ...(n ? { ringkasan_nilai: nilai } : {}) });
  await act(async () => root.render(<DaftarLaporan data={{ total: 1, baris: [baris(true)] }} />));
  expect(host.textContent).toContain("Neto modal");
  await act(async () => root.render(<DaftarLaporan data={{ total: 1, baris: [baris(false)] }} />));
  expect(host.textContent).not.toContain("Neto modal"); expect(host.textContent).not.toContain("Rp");
});

it("jawaban tanpa nilai yang tetap memuat kolom nilai ditolak (jangan tampilkan), jawaban dengan nilai lengkap diterima", () => {
  const bocor = laporan(false) as unknown as { revisi: Record<string, unknown> }; bocor.revisi.ringkasan_nilai = nilai;
  expect(parseLaporan(bocor)).toBeNull();
  expect(parseLaporan(laporan(true))).not.toBeNull();
});

const baca = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");
const tanpaKomentar = (t: string) => t.split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");

it("layar tidak punya gerbang peran sendiri untuk nilai: DaftarLaporan/LaporanTampil tidak menyebut peran; nilai_terlihat tidak dibuat di halaman", () => {
  for (const f of ["src/app/(app)/pos/opname/DaftarLaporan.tsx", "src/app/(app)/pos/opname/[id]/LaporanTampil.tsx"]) {
    expect(tanpaKomentar(baca(f)), f).not.toMatch(/\b(OWNER|FINANCE|ADMIN_UMUM|ADMIN_ONLINE)\b|role\s*===|\.role\b/);
  }
  for (const f of ["src/app/(app)/pos/opname/[id]/page.tsx", "src/app/kasir/opname/[id]/page.tsx"]) {
    expect(tanpaKomentar(baca(f)), f).not.toMatch(/nilai_terlihat\s*[=:]/);
  }
});

it("banner tutup shift (#672) tetap tanpa modal untuk semua peran, termasuk Admin: modal/HPP dalam bentuk apa pun ditolak parser, tanpa pengecualian peran", () => {
  const total = { jumlah_barang: 2, jumlah_dihitung: 2, jumlah_minus: 1, qty_minus: 3, jumlah_plus: 1, qty_plus: 3, jumlah_bendera: 0 };
  const raw = (nilaiX: Record<string, number>) => ({ total_laporan: 0, total, nilai: { jual_minus: -3000, jual_plus: 3000, jual_neto: 0, ...nilaiX }, baris: [] });
  expect(parseRingkasanSoParsial(raw({}))).not.toBeNull();
  for (const k of ["hpp_minus", "hpp_plus", "hpp_neto", "nilai_hpp"]) expect(parseRingkasanSoParsial(raw({ [k]: -300 })), k).toBeNull();
  const kode = tanpaKomentar(baca("src/components/RingkasanSoParsial.tsx")) + tanpaKomentar(baca("src/lib/so-parsial-closing.ts"));
  expect(kode).not.toMatch(/\b(OWNER|FINANCE)\b.*(modal|hpp)/i); // tidak ada cabang "Owner/Finance melihat modal" di banner
});
