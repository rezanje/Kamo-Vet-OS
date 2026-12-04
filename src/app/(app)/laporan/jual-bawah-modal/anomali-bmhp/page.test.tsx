import { beforeEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { BarisSumberBmhp, FilterAnomali } from "@/lib/anomali-bmhp";
import { susunAnomali } from "@/lib/anomali-bmhp";

const state = vi.hoisted(() => ({ akses: true, panggilan: [] as unknown[][], sumber: [] as BarisSumberBmhp[], galat: "" }));
vi.mock("@/lib/anomali-bmhp-server", async (original) => ({
  ...(await original<typeof import("@/lib/anomali-bmhp-server")>()),
  periksaAksesAnomaliBmhp: async () => state.akses,
  muatAnomaliBmhp: async (_c: unknown, dari: string, sampai: string, cabang: string, filter: FilterAnomali) => {
    state.panggilan.push([dari, sampai, cabang, filter]);
    if (state.galat) throw new Error(state.galat);
    return susunAnomali(state.sumber, filter);
  },
}));
vi.mock("@/lib/jual-bawah-modal-server", async (original) => ({
  ...(await original<typeof import("@/lib/jual-bawah-modal-server")>()),
  muatCabangLaporan: async () => [{ id: "b1", name: "Granada" }],
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: unknown }) => <a href={href}>{children as never}</a> }));
vi.mock("@/components/LaporanPage", () => ({
  LaporanPage: ({ siap, children, ringkasan, filter, aksi }: { siap: boolean; children?: unknown; ringkasan?: unknown; filter?: unknown; aksi?: unknown }) => <div>{aksi as never}{filter as never}{siap ? <>{ringkasan as never}{children as never}</> : "BELUM"}</div>,
  KartuAngka: ({ items }: { items: { label: string; nilai: string }[] }) => <div>{items.map((i) => `${i.label}=${i.nilai}`).join("|")}</div>,
  TabelKosong: ({ pesan }: { pesan: string }) => <tr><td>{pesan}</td></tr>,
}));
import Page from "./page";

const komp = (nama: string, qty: number, unit: string, cost: number) => ({ name: nama, qty, unit, cost, factor: 1, base_qty: qty, item_id: nama });
const sumber = (o: Partial<BarisSumberBmhp> & { komponen: ReturnType<typeof komp>[] }): BarisSumberBmhp => ({
  id: "x" + Math.random(), invoiceId: "inv1", visitId: "vis1", invoiceNo: "INV-202611-0130", tanggal: "2026-11-05", cabangId: "b1", cabang: "Granada",
  item: "Kastrasi Cat", qty: 1, harga: 350000, hpp: o.komponen.reduce((s, k) => s + k.cost, 0), servicePerformers: { doctor_name: "DRH DIAN" },
  bmhpComponents: { version: 1, cost: 0, components: o.komponen }, ...o,
});

beforeEach(() => { state.akses = true; state.panggilan = []; state.galat = ""; state.sumber = []; });
const render = async (sp: Record<string, string>) => renderToStaticMarkup(await Page({ searchParams: Promise.resolve(sp) }));

it("peran tanpa akses: ditolak dan data tidak dibaca", async () => {
  state.akses = false;
  expect(await render({ tampil: "1" })).toContain("belum diizinkan");
  expect(state.panggilan).toEqual([]);
});
it("belum menekan Tampilkan: tidak membaca laporan", async () => {
  expect(await render({})).toContain("BELUM");
  expect(state.panggilan).toEqual([]);
});
it("bawaan: semua baris (0%), vaksin ikut, urut HPP tertinggi; filter diteruskan ke pembaca", async () => {
  await render({ tampil: "1", dari: "2026-11-01", sampai: "2026-11-30", cabang: "b1", min: "80", vaksin: "0", kelompok: "rugi", cari: "kastrasi", dokter: "dian", urut: "nama" });
  expect(state.panggilan).toEqual([["2026-11-01", "2026-11-30", "b1", { persenMin: 80, denganVaksin: false, kelompok: "rugi", cari: "kastrasi", dokter: "dian", urut: "nama" }]]);
  state.panggilan = [];
  await render({ tampil: "1", dari: "2026-11-01", sampai: "2026-11-30", cabang: "tidak-ada" });
  expect(state.panggilan).toEqual([["2026-11-01", "2026-11-30", "", { persenMin: 0, denganVaksin: true, kelompok: "semua", cari: "", dokter: "", urut: "hpp_tinggi" }]]);
});
it("tabel: tautan invoice, % berwarna, komponen selalu terbuka (tanpa lipatan), penanda dugaan sebagai sorotan, penanda dugaan, kartu ringkasan, unduhan", async () => {
  state.sumber = [sumber({ komponen: [komp("Alkohol 5 Liter", 1, "BTL", 95448), komp("Claneksi Sirup 60 ml", 1, "1ML", 70079), komp("Lain", 1, "PCS", 138557)] })];
  const html = await render({ tampil: "1", dari: "2026-11-01", sampai: "2026-11-30" });
  expect(html).toContain("/klinik/pembayaran/vis1/invoice?invoice_id=inv1");
  expect(html).toContain("INV-202611-0130");
  expect(html).toContain("86,9%");
  expect(html).toContain("#c2410c"); // >= 80 oranye
  expect(html).toContain("Rp 304.084");
  expect(html).toContain("DRH DIAN");
  expect(html).toContain("Lain");
  expect(html).not.toContain("<details");
  expect(html).toContain("data-komponen-bmhp");
  expect(html).toContain("Alkohol 5 Liter");
  expect(html).toContain("Rp 95.448");
  expect(html).toContain("Rp 138.557");
  expect(html).toContain("Satu botol/kemasan utuh");
  expect(html).toContain("dugaan, bukan kesimpulan");
  expect(html).toContain("Baris BMHP (sesuai filter)=1");
  expect(html).toContain("Total jual=Rp 350.000");
  expect(html).toContain("Total HPP BMHP=Rp 304.084");
  expect(html).toContain("% HPP rata-rata=86,9%");
  expect(html).toContain("Per cabang");
  expect(html).toContain("Per dokter pelaksana");
  expect(html).toContain("Per item");
  expect(html).toContain("/laporan/jual-bawah-modal/anomali-bmhp/unduh?");
  expect(html).toContain("min=0");
  expect(html).toContain("vaksin=1");
  expect(html).toContain("urut=hpp_tinggi");
  expect(html).toContain("Sertakan vaksin");
  expect(html).toContain("Hanya HPP ≥ harga");
  });
it("HPP >= harga: merah dan penanda rugi", async () => {
  state.sumber = [sumber({ item: "Injeksi Obat Bius 2Kg", harga: 90956, komponen: [komp("Zoletil 50", 1, "1ML", 79853.08), komp("Xyla-20", 1, "1ML", 11102.68)] })];
  const html = await render({ tampil: "1", min: "100", kelompok: "rugi" });
  expect(html).toContain("#b91c1c");
  expect(html).toContain("100%");
  expect(html).toContain("▲");
});
it("tanpa baris: pesan kosong; vaksin ikut bawaan, hilang hanya bila Tanpa vaksin dipilih", async () => {
  state.sumber = [sumber({ item: "Vaksin Rabies", komponen: [komp("Vaksin", 1, "VIAL", 340000)] })];
  expect(await render({ tampil: "1" })).toContain("Vaksin Rabies");
  expect(await render({ tampil: "1", vaksin: "0" })).toContain("Tidak ada baris BMHP yang memenuhi filter");
});
it("galat pembacaan ditampilkan keras, tabel tidak tampil", async () => {
  state.galat = "Data laporan gagal dibaca: timeout";
  const html = await render({ tampil: "1" });
  expect(html).toContain("Data laporan gagal dibaca: timeout");
  expect(html).not.toContain("data-anomali-bmhp-row");
});
it("tautan kembali ke Penjualan di Bawah Modal (Obral) tampil; ditolak = tanpa tautan", async () => {
  const html = await render({});
  expect(html).toContain('href="/laporan/jual-bawah-modal"');
  expect(html).toContain("Penjualan di Bawah Modal (Obral)");
  state.akses = false;
  expect(await render({})).not.toContain('href="/laporan/jual-bawah-modal"');
});
it("label dan judul Rincian BMHP; kontrol Urutkan (6 pilihan), Tampilan, Cari item, Dokter, Minimal % HPP dengan 'Semua'", async () => {
  const html = await render({ tampil: "1" });
  expect(html).toContain("Penjualan di Bawah Modal (Obral)");
  for (const label of ["HPP BMHP tertinggi", "HPP BMHP terendah", "% HPP tertinggi", "% HPP terendah", "Tanggal terbaru", "Nama item A-Z"]) expect(html).toContain(label);
  for (const n of ['name="urut"', 'name="mode"', 'name="cari"', 'name="dokter"', 'name="min"', 'name="vaksin"']) expect(html).toContain(n);
  expect(html).toContain(">Semua</option>");
  expect(html).toContain("Per baris nota"); expect(html).toContain("Per item tindakan");
});
// Posisi teks hanya di dalam tabel hasil (kartu ringkasan juga menyebut nama item).
const urutan = (html: string, penanda: string, a: string, b: string) => { const awal = html.indexOf(penanda); return html.indexOf(a, awal) < html.indexOf(b, awal); };
it("beberapa baris: semuanya ditampilkan, tiap baris dengan daftar komponen terbuka, urutan mengikuti pilihan", async () => {
  state.sumber = [
    sumber({ item: "Murah", harga: 100000, komponen: [komp("Kapas", 1, "PCS", 5000)] }),
    sumber({ item: "Mahal", harga: 100000, komponen: [komp("Zoletil", 1, "ML", 80000), komp("Spuit", 1, "PCS", 1000)] }),
  ];
  const tinggi = await render({ tampil: "1" });
  expect(tinggi.match(/data-anomali-bmhp-row/g)).toHaveLength(2);
  expect(tinggi.match(/data-komponen-bmhp/g)).toHaveLength(2);
  expect(urutan(tinggi, "data-anomali-bmhp-row", "Mahal", "Murah")).toBe(true);
  const rendah = await render({ tampil: "1", urut: "hpp_rendah" });
  expect(urutan(rendah, "data-anomali-bmhp-row", "Murah", "Mahal")).toBe(true);
  expect(tinggi).toContain("Baris BMHP (sesuai filter)=2");
});
it("Per item tindakan: satu blok per item dengan komposisi lazim; urutan rata-rata HPP / nama", async () => {
  state.sumber = [
    sumber({ item: "Infus", harga: 100000, komponen: [komp("Cairan", 2, "BTL", 30000)] }),
    sumber({ item: "Infus", harga: 100000, komponen: [komp("Cairan", 4, "BTL", 50000)] }),
    sumber({ item: "Aaa Tindakan", harga: 100000, komponen: [komp("Kapas", 1, "PCS", 1000)] }),
  ];
  const html = await render({ tampil: "1", mode: "item" });
  expect(html.match(/data-rincian-item(?!-)/g)).toHaveLength(2);
  expect(html).toContain("Median qty per 1 qty baris");
  expect(html).toContain("2 dari 2 baris");
  expect(urutan(html, "data-rincian-item", "Infus", "Aaa Tindakan")).toBe(true); // rata-rata HPP tertinggi dulu
  const nama = await render({ tampil: "1", mode: "item", urut: "nama" });
  expect(urutan(nama, "data-rincian-item", "Aaa Tindakan", "Infus")).toBe(true);
  expect(html).not.toContain("data-anomali-bmhp-row");
});
it("halaman: 100 baris per halaman, tautan Berikutnya membawa filter; halaman terakhir menampilkan sisanya", async () => {
  state.sumber = Array.from({ length: 130 }, (_, i) => sumber({ item: `Item ${String(i).padStart(3, "0")}`, harga: 100000, komponen: [komp("Obat", 1, "ML", 1000 + i)] }));
  const h1 = await render({ tampil: "1", urut: "nama", cari: "item" });
  expect(h1.match(/data-anomali-bmhp-row/g)).toHaveLength(100);
  expect(h1).toContain("Halaman 1 dari 2");
  expect(h1).toContain("hal=2"); expect(h1).toContain("urut=nama"); expect(h1).toContain("cari=item");
  expect(h1).toContain("1–100 dari 130 baris");
  const h2 = await render({ tampil: "1", urut: "nama", hal: "2" });
  expect(h2.match(/data-anomali-bmhp-row/g)).toHaveLength(30);
  expect(h2).toContain("101–130 dari 130 baris");
  expect(h2).toContain("Baris BMHP (sesuai filter)=130"); // kartu mencakup seluruh hasil, bukan satu halaman
});
