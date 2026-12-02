import ExcelJS from "exceljs";
import { beforeEach, expect, it, vi } from "vitest";
import type { BarisPenjual } from "@/lib/laporan-tenaga-penjual";

// Fixture fiktif.

const state = vi.hoisted(() => ({ akses: { ok: true } as { ok: boolean; status?: number; pesan?: string }, rows: [] as unknown[] }));
vi.mock("../akses", () => ({ periksaAksesInsentifDokter: async () => state.akses }));
vi.mock("../../../penjual/data", () => {
  const namaKaryawan = new Map([["anl", "DRH. ANLISIA RAHMAWATI"], ["suci", "DRH SUCI KHARISMA"]]);
  const cabangOptions = [{ id: "cmgg", name: "Cimanggu" }];
  return {
    ambilOpsiFilterPenjual: async () => ({ karyawan: [], namaKaryawan, cabangOptions, pesanError: "" }),
    ambilTenagaPenjual: async () => ({ rows: state.rows, karyawan: [], namaKaryawan, cabangOptions, faktur: [], selisihDokumen: 0, returTanpaSumber: 0, pesanError: "" }),
  };
});

import { GET } from "./route";

function baris(over: Partial<BarisPenjual> & { id: string }): BarisPenjual {
  return {
    dokumenId: "inv" + over.id, dokumen: "INV-" + over.id, href: "/x", waktu: "2026-11-05T03:00:00Z", tanggal: "2026-11-05",
    kanal: "Klinik", jenis: "Jasa", cabangId: "cmgg", cabang: "Cimanggu", pelanggan: "Pemilik Fiktif", pasien: "Milo",
    item: "Infus IV", qty: 2, bruto: 100000, netto: 100000, dokterId: "anl", stafId: null, penjualId: null, retur: false, ...over,
  };
}

async function buka(response: Response) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await response.arrayBuffer());
  const isi = (nama: string) => (book.getWorksheet(nama)?.getSheetValues() ?? []).filter(Boolean).map((row) => (row as unknown[]).slice(1).map((v) => v ?? ""));
  return { book, isi };
}

const url = (q = "") => new Request(`https://contoh.test/laporan/gaji/insentif-dokter/unduh?dari=2026-11-01&sampai=2026-11-30${q}`);

beforeEach(() => {
  state.akses = { ok: true };
  state.rows = [
    baris({ id: "1" }),
    baris({ id: "2", item: "Rontgen Tidak Terdaftar", netto: 250000 }),
    baris({ id: "3", item: "Vaksin Isi Paket", netto: 0, bruto: 0 }),
    baris({ id: "4", dokterId: "suci", netto: 1000000 }),
  ];
});

it("xlsx: metadata saringan, kolom Status insentif + alasan, dua kelompok, total dokter dan total semua", async () => {
  const res = await GET(url());
  expect(res.status).toBe(200);
  expect(res.headers.get("Content-Type")).toContain("spreadsheetml");
  expect(res.headers.get("Content-Disposition")).toContain("insentif-dokter-2026-11-01-2026-11-30.xlsx");
  const { book, isi } = await buka(res);
  expect(book.worksheets.map((w) => w.name)).toEqual(["Filter", "Rincian insentif", "Peringatan data"]);
  const filter = isi("Filter").map((r) => r.join("|")).join("\n");
  expect(filter).toContain("Dari tanggal WIB|2026-11-01");
  expect(filter).toContain("Cabang|Semua cabang yang dapat diakses");
  expect(filter).toContain("Total insentif semua dokter (kelompok Ada insentif)|145585");
  expect(filter).toContain("Catatan omset V/X/Y/Z|Omset V/X/Y/Z = penjualan sebagai Dokter + isian Penjual (dokumen lama); berbeda dari kolom Dokter di laporan Penjualan per Tenaga Penjual");
  const rincian = isi("Rincian insentif");
  expect(rincian[0]).toContain("Status insentif");
  const status = rincian.slice(1).map((r) => r[2]);
  expect(status).toContain("Ada insentif");
  expect(status).toContain("Tidak ada insentif");
  expect(rincian.some((r) => String(r[3]).includes("Item tidak ada di daftar nominal insentif"))).toBe(true);
  expect(rincian.some((r) => r[3] === "Masuk basis omset cabang")).toBe(true);
  expect(rincian.find((r) => String(r[9]).startsWith("TOTAL INSENTIF DRH. ANLISIA"))?.[14]).toBe(40585);
  expect(rincian.at(-1)?.[14]).toBe(145585);
  const peringatan = isi("Peringatan data").map((r) => r.join("|")).join("\n");
  expect(peringatan).toContain("Item bernilai tidak ada di daftar nominal A/B");
  expect(peringatan).toContain("Rontgen Tidak Terdaftar");
});

it("filter Tampilkan Ada/Tidak ada insentif membatasi baris Excel; total tetap", async () => {
  const ada = (await buka(await GET(url("&tampilkan=ada")))).isi("Rincian insentif").slice(1).map((r) => r[2]);
  expect(ada).not.toContain("Tidak ada insentif");
  const res = await GET(url("&tampilkan=tidak"));
  const rincian = (await buka(res)).isi("Rincian insentif").slice(1);
  expect(rincian.map((r) => r[2])).not.toContain("Ada insentif");
  expect(rincian.at(-1)?.[14]).toBe(145585);
});

it("akses ditolak: tanpa sesi 401, bukan OWNER/FINANCE 403", async () => {
  state.akses = { ok: false, status: 401, pesan: "Sesi tidak ditemukan." };
  expect((await GET(url())).status).toBe(401);
  state.akses = { ok: false, status: 403, pesan: "hanya OWNER dan FINANCE" };
  expect((await GET(url())).status).toBe(403);
});

it("xlsx: isian Penjual dokter V/X/Y/Z masuk omset dan ditandai di kolom Alasan", async () => {
  state.rows = [
    baris({ id: "4", dokterId: "suci", netto: 1000000 }),
    baris({ id: "9", dokterId: null, penjualId: "suci", item: "Obat Racik", netto: 50000 }),
  ];
  const { isi } = await buka(await GET(url()));
  const rincian = isi("Rincian insentif");
  expect(rincian.some((r) => r[3] === "Masuk basis omset cabang · Dihitung dari isian Penjual" && r[11] === 50000)).toBe(true);
  expect(rincian.some((r) => String(r[9]).startsWith("OMSET CABANG") && r[11] === 1050000 && r[14] === 110250)).toBe(true);
});
