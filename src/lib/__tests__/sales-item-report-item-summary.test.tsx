import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ExcelJS from "exceljs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clientFixture } from "./fixtures/hpp-report-client";
import type { Baris } from "../../app/(app)/laporan/penjualan-barang/data";
import { pilihanRingkasan, ringkasItem, ringkasKategori } from "../laporan-kategori-penjualan";
const mocks = vi.hoisted(() => ({ createClient: vi.fn(), load: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("../../app/(app)/laporan/penjualan-barang/data", async importOriginal => ({ ...await importOriginal<typeof import("../../app/(app)/laporan/penjualan-barang/data")>(), ambilPenjualanBarang: mocks.load }));
vi.mock("next/link", () => ({ default: ({ children, href }: React.PropsWithChildren<{ href: string }>) => <a href={href}>{children}</a> }));
import { GET } from "../../app/(app)/laporan/penjualan-barang/unduh/route";
import Page from "../../app/(app)/laporan/penjualan-barang/page";

// Ringkasan per item: pilihan di samping "Ringkasan per kategori". Hanya tampilan/unduhan; angka rincian tidak berubah.
const dasar = { waktu: "2026-10-04T05:00:00Z", href: "/x", kanal: "Klinik" as const, cabang: "Klinik A", cabangId: "b1", pelanggan: "Pemilik", hewan: "Kucing", status: "Lunas", diskon: 0, pelaksana: "—" };
const baris = (id: string, over: Partial<Baris>): Baris => ({ ...dasar, id, dokumen: `INV-${id}`, jenis: "Obat", nama: id, kode: "", kategori: "LAINNYA", subKategori: "", qty: 1, harga: 0, nilai: 0, ...over });
const rows: Baris[] = [
  baris("a1", { nama: "vitamin c", itemId: "i-vit", kode: "100904", kategori: "OBAT & VITAMIN", qty: 2, harga: 5000, nilai: 10000 }),
  baris("a2", { nama: "Vitamin C", itemId: "i-vit", kode: "100904", kategori: "OBAT & VITAMIN", qty: 3, harga: 5000, nilai: 15000 }),
  baris("b1", { nama: "Operasi steril", jenis: "Jasa", itemId: "i-op", kode: "J0020", kategori: "TINDAKAN", subKategori: "Operasi", harga: 100000, nilai: 100000 }),
  baris("b1-bmhp-0", { indukId: "b1", nama: "BMHP · Kasa", jenis: "Jasa", kode: "J0020", kategori: "TINDAKAN", subKategori: "Operasi", qty: 3, satuan: "lembar", hpp: 500 }),
  baris("c1", { nama: "Puyer batuk", jenis: "Racikan", kategori: "RACIKAN", nilai: 20000 }),
  baris("c2", { nama: "Puyer batuk", jenis: "Racikan", kategori: "RACIKAN", nilai: 22000 }),
  baris("d1", { nama: "Pakan 10", kanal: "Grosir", itemId: "i-pakan", kode: "P10", kategori: "PAKAN", qty: 1, satuan: "pcs", nilai: 30000 }),
  baris("d2", { nama: "Pakan 10", kanal: "Grosir", itemId: "i-pakan", kode: "P10", kategori: "PAKAN", qty: 1, satuan: "dus", nilai: 300000 }),
  baris("e1", { nama: "Pakan 2", kode: "P2", kategori: "PAKAN", nilai: 5000 }),
  baris("f1", { nama: "Jasa Konsultasi", jenis: "Jasa", nilai: 30000 }),
  baris("f2", { nama: "Jasa Konsultasi", jenis: "Obat", nilai: 1000 }),
];
const nilaiTotal = rows.filter(r => !r.indukId).reduce((a, r) => a + r.nilai, 0);
const qtyTotal = rows.filter(r => !r.indukId).reduce((a, r) => a + r.qty, 0);

describe("ringkasItem (fungsi murni)", () => {
  const hasilItem = ringkasItem(rows);
  it("mengelompokkan per id barang (nama beda huruf besar kecil tetap satu), cadangan nama + satuan", () => {
    expect(hasilItem.items.map(i => [i.nama, i.satuan, i.baris, i.qty, i.nilai])).toEqual([
      ["Jasa Konsultasi", "", 2, 2, 31000],
      ["Operasi steril", "", 1, 1, 100000],
      ["Pakan 2", "", 1, 1, 5000],
      ["Pakan 10", "dus", 1, 1, 300000],
      ["Pakan 10", "pcs", 1, 1, 30000],
      ["Puyer batuk", "", 2, 2, 42000],
      ["Vitamin C", "", 2, 5, 25000],
    ]);
    expect(hasilItem.items.find(i => i.nama === "Vitamin C")).toMatchObject({ kode: "100904", kategori: "OBAT & VITAMIN", subKategori: "" });
    expect(hasilItem.items.find(i => i.nama === "Operasi steril")).toMatchObject({ kode: "J0020", kategori: "TINDAKAN", subKategori: "Operasi", jenis: "Jasa" });
    expect(hasilItem.items.find(i => i.nama === "Jasa Konsultasi")!.jenis).toBe("Jasa, Obat");
  });
  it("urut A-Z tanpa peduli huruf besar kecil dan angka dibaca sebagai angka (Pakan 2 sebelum Pakan 10)", () => {
    const nama = hasilItem.items.map(i => i.nama);
    expect(nama.indexOf("Pakan 2")).toBeLessThan(nama.indexOf("Pakan 10"));
    expect(ringkasItem([baris("x", { nama: "zebra", nilai: 1 }), baris("y", { nama: "Apel", nilai: 1 }), baris("z", { nama: "bola", nilai: 1 })]).items.map(i => i.nama)).toEqual(["Apel", "bola", "zebra"]);
  });
  it("satuan berbeda untuk barang yang sama tetap terpisah dan berdampingan", () => {
    const nama = hasilItem.items.map(i => `${i.nama}|${i.satuan}`);
    expect(nama.indexOf("Pakan 10|pcs") - nama.indexOf("Pakan 10|dus")).toBe(1);
  });
  it("jumlah akhir sama dengan total rincian dan total ringkasan per kategori; baris anak BMHP diabaikan", () => {
    expect(hasilItem.totalNilai).toBe(nilaiTotal);
    expect(hasilItem.totalQty).toBe(qtyTotal);
    expect(hasilItem.totalBaris).toBe(10);
    const kategori = ringkasKategori(rows);
    expect([hasilItem.totalNilai, hasilItem.totalQty, hasilItem.totalBaris]).toEqual([kategori.totalNilai, kategori.totalQty, kategori.totalBaris]);
    expect(hasilItem.items.reduce((a, i) => a + i.nilai, 0)).toBe(nilaiTotal);
    expect(hasilItem.items.some(i => i.nama.startsWith("BMHP"))).toBe(false);
  });
  it("penjumlahan desimal eksak dan hasil kosong jujur", () => {
    const desimal = ringkasItem([0.1, 0.2, 0.3].map((n, i) => baris(`q${i}`, { nama: "Sirup", itemId: "s", qty: n, nilai: n })));
    expect(desimal.items[0]).toMatchObject({ qty: 0.6, nilai: 0.6 });
    expect(ringkasItem([])).toEqual({ items: [], totalQty: 0, totalNilai: 0, totalBaris: 0 });
  });
  it("pilihanRingkasan: hanya item yang mengganti bawaan kategori", () => {
    expect([pilihanRingkasan(undefined), pilihanRingkasan(""), pilihanRingkasan("ngawur"), pilihanRingkasan("kategori"), pilihanRingkasan("item")]).toEqual(["kategori", "kategori", "kategori", "kategori", "item"]);
  });
});

const hasil = () => ({ rows, cabangOptions: [{ id: "b1", name: "Klinik A" }], pelaksanaOptions: [], pesanError: "", nilaiTotal, qtyTotal, ringkasan: ringkasKategori(rows), kategoriOptions: ["OBAT & VITAMIN", "TINDAKAN"] });
const params = "dari=2026-10-01&sampai=2026-10-04&kanal=Klinik&jenis=Semua";
beforeEach(() => {
  mocks.createClient.mockResolvedValue(clientFixture().client);
  mocks.load.mockReset().mockResolvedValue(hasil());
});
const halaman = async (sp: Record<string, string> = {}) => renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ tampil: "1", dari: "2026-10-01", sampai: "2026-10-04", kanal: "Klinik", jenis: "Semua", ...sp }) }));
const bagian = (html: string, dari: string) => html.slice(html.indexOf(dari), html.indexOf("Rincian per baris"));

describe("layar", () => {
  it("bawaan tetap Ringkasan per kategori; pilihan Ringkasan ada dan bawaannya Per kategori", async () => {
    const html = await halaman();
    expect(html).toContain("Ringkasan per kategori");
    expect(html).toContain("Jumlah semua kategori");
    expect(html).not.toContain("Ringkasan per item");
    expect(html).not.toContain("Jumlah semua item");
    expect(html).toContain('<select class="fi" name="ringkasan"><option value="kategori" selected="">Per kategori</option><option value="item">Per item</option></select>');
    expect(html).not.toContain("ringkasan=item");
    // Nilai ngawur jatuh ke bawaan.
    expect(await halaman({ ringkasan: "ngawur" })).toContain("Ringkasan per kategori");
  });
  it("Per item: tabel per item A-Z dengan baris 'Jumlah semua item' sama dengan total rincian", async () => {
    const html = await halaman({ ringkasan: "item" });
    expect(html).toContain('<option value="item" selected="">Per item</option>');
    expect(html).not.toContain("Jumlah semua kategori");
    const ringkas = bagian(html, "Ringkasan per item");
    for (const kepala of ["Barang / layanan", "Kode", "Kategori", "Sub kategori", "Jenis", "Baris", "Qty", "Total"]) expect(ringkas).toContain(`${kepala}</th>`);
    expect(ringkas).toContain("Jumlah semua item");
    expect(ringkas).toContain(`Rp ${nilaiTotal.toLocaleString("id-ID")}`);
    expect(ringkas.indexOf("Jasa Konsultasi")).toBeLessThan(ringkas.indexOf("Vitamin C"));
    expect(ringkas).not.toContain("BMHP");
    expect(ringkas).toContain("1 dus");
    // Total rincian pada kartu angka sama dengan jumlah akhir.
    expect(html).toContain(`Rp ${nilaiTotal.toLocaleString("id-ID")}`);
  });
  it("pilihan terbawa ke tautan halaman dan unduhan; ukuran halaman rincian tidak berubah", async () => {
    const banyak = Array.from({ length: 150 }, (_, i) => baris(`p${i}`, { nama: `Barang ${i}`, itemId: `i${i}`, nilai: 1 }));
    mocks.load.mockResolvedValue({ ...hasil(), rows: banyak, ringkasan: ringkasKategori(banyak), nilaiTotal: 150, qtyTotal: 150 });
    const item = await halaman({ ringkasan: "item" });
    expect(item).toContain("Halaman 1 dari 2");
    expect(item).toMatch(/href="[^"]*ringkasan=item[^"]*halaman=2|href="[^"]*halaman=2[^"]*ringkasan=item/);
    expect(item).toMatch(/unduh\?[^"]*ringkasan=item[^"]*format=xlsx/);
    const kategori = await halaman();
    expect(kategori).toContain("Halaman 1 dari 2");
    expect(kategori).not.toContain("ringkasan=item");
    // 100 baris rincian per halaman di kedua pilihan.
    expect((item.match(/Barang \d+<div/g) ?? []).length).toBe(100);
  });
});

const baca = async (format: string, ekstra = "") => {
  const response = await GET(new Request(`https://example.test/laporan/penjualan-barang/unduh?${params}${ekstra}&format=${format}`));
  expect(response.status).toBe(200);
  return response;
};
const lembar = (sheet: ExcelJS.Worksheet) => { const out: unknown[][] = []; sheet.eachRow(r => out.push((r.values as unknown[]).slice(1))); return out; };

describe("unduhan", () => {
  it.each(["xlsx", "accurate"])("%s: lembar 'Ringkasan per item' hanya bila dipilih; lembar kategori tetap", async format => {
    const bawaan = new ExcelJS.Workbook(); await bawaan.xlsx.load(await (await baca(format)).arrayBuffer());
    expect(bawaan.getWorksheet("Ringkasan per item")).toBeUndefined();
    expect(bawaan.getWorksheet("Ringkasan per kategori")).toBeDefined();
    const book = new ExcelJS.Workbook(); await book.xlsx.load(await (await baca(format, "&ringkasan=item")).arrayBuffer());
    expect(book.getWorksheet("Ringkasan per kategori")).toBeDefined();
    const isi = lembar(book.getWorksheet("Ringkasan per item")!);
    expect(isi[0]).toEqual(["Barang / layanan", "Kode", "Kategori", "Sub kategori", "Jenis", "Satuan", "Baris", "Kuantitas", "Total Harga"]);
    expect(isi.slice(1, -1).map(r => r[0])).toEqual(["Jasa Konsultasi", "Operasi steril", "Pakan 2", "Pakan 10", "Pakan 10", "Puyer batuk", "Vitamin C"]);
    expect(isi.at(-1)).toEqual(["Jumlah semua item", "", "", "", "", "", 10, qtyTotal, nilaiTotal]);
    expect(isi.slice(1, -1).reduce((a, r) => a + Number(r[8]), 0)).toBe(nilaiTotal);
  });
  it("CSV: bagian 'Ringkasan per item' hanya bila dipilih, kategori tetap, jumlah akhir sama dengan rincian", async () => {
    const bawaan = await (await baca("csv")).text();
    expect(bawaan).not.toContain("Ringkasan per item");
    expect(bawaan).toContain("Ringkasan per kategori");
    const csv = await (await baca("csv", "&ringkasan=item")).text();
    expect(csv).toContain("Ringkasan per kategori");
    expect(csv).toContain("Ringkasan per item");
    expect(csv).toMatch(new RegExp(`"Jumlah semua item","","","","","","10","${qtyTotal}","${nilaiTotal}"`));
  });
  it("cetak/PDF memuat ringkasan per item bila dipilih", async () => {
    expect(await (await baca("print")).text()).not.toContain("Ringkasan per item");
    const html = await (await baca("print", "&ringkasan=item")).text();
    expect(html).toContain("Ringkasan per item");
    expect(html).toContain("Jumlah semua item");
  });
});
