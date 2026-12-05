import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
  const html = await render({ dari: "2026-11-01", sampai: "2026-11-30", tampilkan: "semua", versi: "lengkap" }, CetakPage as unknown as typeof Page);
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
  const cetak = await render({ tampilkan: "semua", versi: "lengkap" }, CetakPage as unknown as typeof Page);
  expect(cetak).toContain("Dihitung dari isian Penjual");
  expect(cetak).toContain(CATATAN);
  expect(cetak).toContain("Rp 110.250");
});

// ── Versi dokter (bawaan cetak) vs Versi lengkap (Finance) ─────────────────────
const Cetak = CetakPage as unknown as typeof Page;
const jumlah = (html: string, potong: string) => html.split(potong).length - 1;

describe("cetak: versi dokter (bawaan) dan versi lengkap (Finance)", () => {
  beforeEach(() => {
    state.rows = [
      baris({ id: "1", dokumen: "INV-202611-0001" }), // B: Infus IV 2 x 20.292,48 = 40.585
      baris({ id: "2", dokumen: "INV-202611-0002", item: "Rontgen Tidak Terdaftar", netto: 250000 }),
      baris({ id: "3", dokumen: "INV-202611-0003", item: "Vaksin Isi Paket", netto: 0, bruto: 0 }),
      baris({ id: "4", dokumen: "INV-202611-0004", dokterId: "suci", item: "Konsultasi", netto: 620988.64, pelanggan: "Hari", pasien: "Mio" }),
      baris({ id: "5", dokumen: "INV-202611-0005", dokterId: "suci", item: "Syringe Paket", netto: 0, bruto: 0 }),
    ];
  });
  const sp = { dari: "2026-11-01", sampai: "2026-11-30" };

  it("bawaan = versi dokter mengikuti desain acuan: A4 lanskap, judul, subtitle, strip info, strip angka, tabel, bar hasil, catatan, footer", async () => {
    const html = await render({ ...sp, dokter: "suci" }, Cetak);
    expect(html).toContain("@page{size:A4 landscape;margin:10mm}");
    expect(html).toContain("RINCIAN INSENTIF DOKTER");
    expect(html).toContain("KAMO PETS CLINIC CIMANGGU • PERIODE 1–30 NOVEMBER 2026");
    for (const k of ["Dokter", "Cabang", "Total omset terhitung", "Total insentif", "Transaksi pembentuk insentif",
      "Tanggal", "No. dokumen", "Pelanggan / pasien", "Item", "Qty", "Nilai netto", "Perhitungan", "Insentif dokter"]) expect(html, k).toContain(k);
    expect(html).toContain("DRH. SUCI KHARISMA");
    // permintaan Mba Anisa: tanpa sel Kategori / Tarif insentif / Persentase; persentase hanya di bar PERHITUNGAN bawah
    const lembar = html.slice(html.indexOf("data-lembar-dokter"));
    for (const k of ["Kategori", "Tarif insentif", "Persentase", "dari omset cabang", "Nominal per tindakan"]) expect(lembar, k).not.toContain(k);
    expect(lembar.match(/10,5%/g)).toHaveLength(1);
    expect(html.slice(html.indexOf("data-hasil"))).toContain("10,5%");
    const info = html.slice(html.indexOf("strip info"), html.indexOf("strip angka"));
    expect(info.match(/class="sel"/g)).toHaveLength(2);
    expect(html.slice(html.indexOf("strip angka"), html.indexOf("Transaksi pembentuk insentif")).match(/class="sel"/g)).toHaveLength(2);
    expect(html).toContain("Rp 620.988,64"); // omset (strip angka, tabel dan bar perhitungan)
    expect(html).toContain("Rp 620.988,64 × 10,5%");
    expect(html).toContain("Rp 65.204"); // 10,5% x 620.988,64 = 65.203,8 -> 65.204
    expect(html).toContain("INV-202611-0004");
    expect(html).toContain("Hari / Mio");
    expect(html).toContain("05 Nov");
    expect(html).toContain("Total dihitung dari 1 baris transaksi bernilai di atas. Nilai insentif dibulatkan ke rupiah.");
    expect(html.replace(/\u00a0/g, " ")).toContain("KAMO PETS CLINIC  •  LAPORAN INSENTIF DOKTER");
    expect(html).toContain("Dokumen ringkasan");
    expect(html).toMatch(/Dicetak \d{2} (Jan|Feb|Mar|Apr|Mei|Jun|Jul|Agu|Sep|Okt|Nov|Des) \d{4} \d{2}:\d{2} WIB/);
    // label di atas angka, tidak menumpuk: label dan angka berada di elemen blok terpisah
    expect(html).toContain('<span class="lab">Total insentif</span><span class="besar hijau"');
  });

  it("versi dokter tidak memuat teks internal Finance, baris Rp 0, atau kelompok Tidak ada insentif sama sekali", async () => {
    const html = await render({ ...sp, dokter: "suci" }, Cetak);
    for (const k of ["Tampilkan:", "Catatan: Omset", "TOTAL INSENTIF SEMUA DOKTER", "PERINGATAN DATA", "TIDAK ADA INSENTIF", "Tidak ada insentif", "Masuk basis omset cabang",
      "Status / alasan", "Syringe Paket", "Nilai netto Rp 0", "Laporan Insentif Dokter", "tidak mendapat insentif", "Rp0", "Rp 0 ", "komponen paket"]) {
      expect(html, k).not.toContain(k);
    }
    expect(html).not.toContain("*");
    expect(html).not.toContain("dihitung dari isian Penjual");
    const ab = await render({ ...sp, dokter: "anl" }, Cetak);
    expect(ab).not.toContain("Rontgen Tidak Terdaftar");
    expect(ab).not.toContain("Vaksin Isi Paket");
    expect(ab).not.toContain("tidak mendapat insentif");
    expect(ab).not.toContain("Tidak ada insentif");
  });

  it("petunjuk matikan Headers and footers, tombol Cetak dan tautan Versi lengkap hanya di layar (no-print)", async () => {
    const html = await render({ ...sp, dokter: "suci" }, Cetak);
    const bagian = html.slice(html.indexOf('class="no-print"'), html.indexOf("data-lembar-dokter"));
    expect(bagian).toContain("Headers and footers");
    expect(bagian).toContain("Cetak");
    expect(bagian).toContain("Versi lengkap (Finance)");
    expect(bagian).toContain("versi=lengkap");
    expect(html.slice(html.indexOf("data-lembar-dokter"))).not.toContain("Headers and footers");
  });

  it("kategori A/B: strip angka, rekap per item (item, jumlah, insentif per unit, total), bar hasil; tanpa rincian bawaan", async () => {
    const html = await render({ ...sp, dokter: "anl" }, Cetak);
    const lembarAB = html.slice(html.indexOf("data-lembar-dokter"));
    for (const k of ["Kategori", "Tarif insentif", "Persentase", "Nominal per tindakan"]) expect(lembarAB, k).not.toContain(k);
    expect(lembarAB.replace(/style="[^"]*"/g, "")).not.toContain("%"); // A/B: tidak ada baris persentase sama sekali
    expect(html.slice(html.indexOf("strip angka"), html.indexOf("Tindakan pembentuk insentif")).match(/class="sel"/g)).toHaveLength(1); // hanya Total insentif
    expect(html).toContain("Tindakan pembentuk insentif");
    for (const k of ["Item", "Jumlah", "Insentif per unit", "Total"]) expect(html, k).toContain(k);
    expect(html).toContain("Rp 20.292,48"); // per unit
    expect(html).toContain("Rp 40.585");
    expect(html).not.toContain("Rincian per transaksi");
    expect(html).not.toContain("Pelanggan / pasien");
    const rinci = await render({ ...sp, dokter: "anl", rincian: "1" }, Cetak);
    expect(rinci).toContain("Rincian per transaksi");
    expect(rinci).toContain("Pelanggan / pasien");
    expect(rinci).toContain("Rp 40.585");
  });

  it("tanpa saringan dokter: satu lembar per dokter, tiap lembar mulai halaman baru, total sama dengan versi lengkap", async () => {
    const html = await render(sp, Cetak);
    expect(jumlah(html, "data-lembar-dokter=")).toBe(2);
    expect(html).toContain("page-break-before:always");
    expect(html).toContain("DRH. ANLISIA RAHMAWATI");
    expect(html).toContain("DRH. SUCI KHARISMA");
    expect(html).not.toContain("TOTAL INSENTIF SEMUA DOKTER");
    const lengkap = await render({ ...sp, versi: "lengkap" }, Cetak);
    for (const angka of ["Rp 40.585", "Rp 65.204"]) { expect(html).toContain(angka); expect(lengkap).toContain(angka); }
  });

  it("isian Penjual: tanda bintang pada item dan satu catatan kaki, hanya bila ada", async () => {
    state.rows = [
      baris({ id: "4", dokumen: "INV-202611-0004", dokterId: "suci", netto: 1000000 }),
      baris({ id: "9", dokumen: "INV-202611-0009", dokterId: null, penjualId: "suci", item: "Obat Racik", netto: 50000 }),
    ];
    const html = await render({ ...sp, dokter: "suci" }, Cetak);
    expect(html).toContain("Obat Racik*");
    expect(jumlah(html, "* dihitung dari isian Penjual")).toBe(1);
    expect(html).toContain("Rp 110.250");
  });

  it("beberapa cabang: satu blok per cabang (omset x persen = insentif) dan satu kotak total akhir", async () => {
    state.rows = [
      baris({ id: "4", dokterId: "suci", netto: 1000000 }),
      baris({ id: "5", dokterId: "suci", netto: 2000000, cabangId: "grn", cabang: "Granada" }),
    ];
    const html = await render({ ...sp, dokter: "suci" }, Cetak);
    expect(jumlah(html, "data-cabang=")).toBe(2);
    expect(html).toContain("Rp 1.000.000,00 × 10,5%");
    expect(html).toContain("Rp 2.000.000,00 × 10,5%");
    expect(html).toContain("Rp 105.000");
    expect(html).toContain("Rp 210.000");
    expect(html).toContain("Total insentif dokter");
    expect(html).toContain("Rp 315.000");
    expect(html).toContain("Rp 3.000.000,00"); // total omset terhitung
  });

  it("versi lengkap tetap berisi tata letak lama: lanskap, kedua kelompok, peringatan data, total semua dokter, catatan omset", async () => {
    const html = await render({ ...sp, versi: "lengkap", tampilkan: "semua" }, Cetak);
    expect(html).toContain("@page{size:A4 landscape;margin:10mm}");
    for (const k of ["Laporan Insentif Dokter", "Tampilkan: Semua", "ADA INSENTIF", "TIDAK ADA INSENTIF", "Masuk basis omset cabang", "Status / alasan",
      "Pelanggan / pasien", "PERINGATAN DATA", "TOTAL INSENTIF SEMUA DOKTER", "Catatan: Omset V/X/Y/Z", "Nilai netto Rp 0", "Rontgen Tidak Terdaftar"]) {
      expect(html, k).toContain(k);
    }
    expect(html).toContain("Versi dokter (sederhana)");
  });

  it("halaman utama: Cetak / PDF (bawaan versi dokter) dan tautan terpisah Cetak versi lengkap (Finance); Excel tidak berubah", async () => {
    const html = await render({ ...sp, dokter: "suci" });
    expect(html).toContain("Cetak / PDF");
    expect(html).toContain("Cetak versi lengkap (Finance)");
    expect(html).toContain("/laporan/gaji/insentif-dokter/cetak?");
    expect(html).toContain("versi=lengkap");
    expect(html).toContain("/laporan/gaji/insentif-dokter/unduh?");
    const biasa = html.match(/href="([^"]*cetak\?[^"]*)"[^>]*>Cetak \/ PDF</);
    expect(biasa?.[1]).toBeTruthy();
    expect(biasa![1]).not.toContain("versi=lengkap");
  });
});
