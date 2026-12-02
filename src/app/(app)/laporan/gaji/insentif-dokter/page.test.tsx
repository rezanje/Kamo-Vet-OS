import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { BarisPenjual } from "@/lib/laporan-tenaga-penjual";

// Fixture fiktif: nama orang dan dokumen di sini tidak merujuk data nyata.

const state = vi.hoisted(() => ({ rows: [] as unknown[], akses: { ok: true } as { ok: boolean; status?: number; pesan?: string }, dipanggil: 0 }));

vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
vi.mock("@/components/PrintButton", () => ({ PrintButton: () => <button>Cetak</button> }));
vi.mock("@/components/LaporanPage", () => ({
  LaporanPage: ({ ringkasan, children, siap, filter }: { ringkasan: React.ReactNode; children: React.ReactNode; siap: boolean; filter: React.ReactNode }) =>
    <main><form>{filter}</form>{siap ? <>{ringkasan}{children}</> : "BELUM DITAMPILKAN"}</main>,
  KartuAngka: ({ items }: { items: { label: string; nilai: string }[] }) => <ul>{items.map((k) => <li key={k.label}>{k.label}: {k.nilai}</li>)}</ul>,
  TabelKosong: ({ pesan }: { pesan: string }) => <tr><td>{pesan}</td></tr>,
}));
vi.mock("./akses", () => ({ periksaAksesInsentifDokter: async () => state.akses, PATH_INSENTIF_DOKTER: "/laporan/gaji/insentif-dokter" }));
vi.mock("../../penjual/data", () => {
  const namaKaryawan = new Map([["anl", "DRH. ANLISIA RAHMAWATI"], ["suci", "DRH. SUCI KHARISMA"]]);
  const cabangOptions = [{ id: "cmgg", name: "Cimanggu" }];
  return {
    ambilOpsiFilterPenjual: async () => ({ karyawan: [], namaKaryawan, cabangOptions, pesanError: "" }),
    ambilTenagaPenjual: async () => { state.dipanggil += 1; return { rows: state.rows, karyawan: [], namaKaryawan, cabangOptions, faktur: [], selisihDokumen: 0, returTanpaSumber: 0, pesanError: "" }; },
  };
});

import Page from "./page";
import CetakPage from "./cetak/page";

function baris(over: Partial<BarisPenjual> & { id: string }): BarisPenjual {
  return {
    dokumenId: "inv" + over.id, dokumen: "INV-" + over.id, href: "/x", waktu: "2026-11-05T03:00:00Z", tanggal: "2026-11-05",
    kanal: "Klinik", jenis: "Jasa", cabangId: "cmgg", cabang: "Cimanggu", pelanggan: "Pemilik Fiktif", pasien: "Milo",
    item: "Infus IV", qty: 2, bruto: 100000, netto: 100000, dokterId: "anl", stafId: null, penjualId: null, retur: false, ...over,
  };
}

const render = (sp: Record<string, string> = {}, Komponen: typeof Page = Page) =>
  Komponen({ searchParams: Promise.resolve({ tampil: "1", ...sp }) }).then(renderToStaticMarkup);

beforeEach(() => {
  state.akses = { ok: true }; state.dipanggil = 0;
  state.rows = [
    baris({ id: "1" }), // B: Infus IV, 2 x 20.292,48 = 40.585
    baris({ id: "2", item: "Rontgen Tidak Terdaftar", netto: 250000 }),
    baris({ id: "3", item: "Vaksin Isi Paket", netto: 0, bruto: 0 }),
    baris({ id: "4", dokterId: "suci", netto: 1000000 }), // X 10,5%
  ];
});

it("A1: tanpa Tampilkan tidak menarik baris penjualan", async () => {
  const html = await Page({ searchParams: Promise.resolve({ dokter: "anl" }) }).then(renderToStaticMarkup);
  expect(state.dipanggil).toBe(0);
  expect(html).toContain("BELUM DITAMPILKAN");
  expect(html).toContain('name="tampilkan"');
});

it("menampilkan dua kelompok per dokter, omset per cabang dengan penanda basis, dan total", async () => {
  const html = await render();
  expect(state.dipanggil).toBe(1);
  expect(html).toContain("DRH. ANLISIA RAHMAWATI");
  expect(html).toContain("Kategori B");
  expect(html).toContain("ADA INSENTIF");
  expect(html).toContain("TIDAK ADA INSENTIF");
  expect(html).toContain("Rp 40.585"); // 2 x 20.292,48 dibulatkan
  expect(html).toContain("Rontgen Tidak Terdaftar");
  expect(html).toContain("Item tidak ada di daftar nominal insentif");
  expect(html).toContain("Nilai netto Rp 0");
  // V/X/Y/Z: baris pembentuk omset + penanda basis + omset x persen.
  expect(html).toContain("Masuk basis omset cabang");
  expect(html).toContain("× 10,5%");
  expect(html).toContain("Rp 105.000");
  expect(html).toContain("TOTAL INSENTIF SEMUA DOKTER");
  expect(html).toContain("Rp 145.585");
  expect(html).not.toContain("Rekap per dokter");
});

it("filter Tampilkan: Ada insentif menyembunyikan kelompok tidak ada, dan sebaliknya; total tetap", async () => {
  const ada = await render({ tampilkan: "ada" });
  expect(ada).toContain("ADA INSENTIF");
  expect(ada).not.toContain("TIDAK ADA INSENTIF");
  expect(ada).not.toContain('data-status="tidak"');
  expect(ada).not.toContain("Nilai netto Rp 0");
  expect(ada).toContain("Rp 145.585");
  const tidak = await render({ tampilkan: "tidak" });
  expect(tidak).toContain("TIDAK ADA INSENTIF");
  expect(tidak).toContain("Rontgen Tidak Terdaftar");
  expect(tidak).not.toContain('data-status="ada"');
  expect(tidak).toContain("Rp 145.585"); // total hanya dari kelompok Ada insentif
});

it("filter dokter dan cabang membatasi isi", async () => {
  const html = await render({ dokter: "suci", cabang_id: "cmgg" });
  expect(html).toContain("DRH. SUCI KHARISMA");
  expect(html).not.toContain('aria-label="Insentif DRH. ANLISIA RAHMAWATI"');
  expect(html).not.toContain('data-status="tidak"');
});

it("akun tanpa hak (bukan OWNER/FINANCE) ditolak tanpa membaca data", async () => {
  state.akses = { ok: false, status: 403, pesan: "Laporan insentif dokter hanya untuk OWNER dan FINANCE." };
  const html = await render();
  expect(html).toContain("hanya untuk OWNER dan FINANCE");
  expect(state.dipanggil).toBe(0);
  expect(await render({}, CetakPage as unknown as typeof Page)).toContain("hanya untuk OWNER dan FINANCE");
});

it("cetak/PDF memuat metadata saringan, kedua kelompok, dan total yang sama dengan layar", async () => {
  const html = await render({ dari: "2026-11-01", sampai: "2026-11-30", tampilkan: "semua" }, CetakPage as unknown as typeof Page);
  expect(html).toContain("Laporan Insentif Dokter");
  expect(html).toContain("2026-11-01 s/d 2026-11-30");
  expect(html).toContain("Semua cabang yang dapat diakses");
  expect(html).toContain("ADA INSENTIF");
  expect(html).toContain("TIDAK ADA INSENTIF");
  expect(html).toContain("Rp 145.585");
  expect(html).toContain("@page");
});

const CATATAN = "Omset V/X/Y/Z = penjualan sebagai Dokter + isian Penjual (dokumen lama); berbeda dari kolom Dokter di laporan Penjualan per Tenaga Penjual";

it("V/X/Y/Z: isian Penjual masuk omset dengan penanda, layar dan cetak memuat catatan omset", async () => {
  state.rows = [
    baris({ id: "4", dokterId: "suci", netto: 1000000 }),
    baris({ id: "9", dokterId: null, penjualId: "suci", item: "Obat Racik", netto: 50000 }),
  ];
  const layar = await render();
  expect(layar).toContain("Dihitung dari isian Penjual");
  expect(layar).toContain("Rp 1.050.000"); // omset = Dokter + Penjual
  expect(layar).toContain("Rp 110.250"); // 10,5% x 1.050.000
  expect(layar).not.toContain("dokumen lama), bukan Dokter");
  expect(layar).toContain(CATATAN);
  const cetak = await render({ tampilkan: "semua" }, CetakPage as unknown as typeof Page);
  expect(cetak).toContain("Dihitung dari isian Penjual");
  expect(cetak).toContain(CATATAN);
  expect(cetak).toContain("Rp 110.250");
});
