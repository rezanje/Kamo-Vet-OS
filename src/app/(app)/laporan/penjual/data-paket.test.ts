import { beforeEach, expect, it, vi } from "vitest";
import { bikinKlienTiruan } from "@/test-support/klien-tiruan";
import { atribusiPenjual, rekapPerItem, rekapTenagaPenjual } from "@/lib/laporan-tenaga-penjual";
import { olahLaporanPenjual } from "./olah";

// Item Grup/paket klinik di laporan Penjualan per Tenaga Penjual: satu baris kepala (nama item Grup, harga paket),
// baris isi tetap ada bernilai nol, total tidak berubah. Data fiktif.
const state = vi.hoisted(() => ({ klien: null as unknown }));
vi.mock("@/lib/branch-access", () => ({ allowedBranchIds: async () => null }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => state.klien }));

import { ambilTenagaPenjual } from "./data";

const RENTANG = { dari: "2026-11-01", sampai: "2026-11-30" };
const PAKET = "paket-pentacat";
const visit = { branch_id: "cab", doctor_id: "dokter", branches: { name: "Cabang Uji" }, customers: { name: "Pemilik" }, pets: { name: "Milo" } };
const invoice = (id: string, no: string, total: number) => ({
  id, visit_id: `v-${id}`, invoice_no: no, created_at: "2026-11-10T03:00:00Z", total, salesperson_id: null, voided_at: null, visits: visit,
});
const baris = (id: string, invoiceId: string, deskripsi: string, qty: number, harga: number, extra: Record<string, unknown> = {}) => ({
  id, invoice_id: invoiceId, deskripsi, qty, harga, jenis: "obat", diskon_persen: 0, item_id: `itm-${id}`, compound_recipe_id: null,
  service_performers: { version: 1, doctor_id: "dokter", staff_id: null }, salesperson_id: null, package_item_id: null, package_qty: null, ...extra,
});
const employees = [
  { id: "dokter", nama: "Drh. Fiktif", jabatan: "Dokter", status: "Aktif", profile_id: null, branches: { name: "Cabang Uji" } },
  { id: "perawat", nama: "Perawat Fiktif", jabatan: "Perawat", status: "Aktif", profile_id: null, branches: { name: "Cabang Uji" } },
];
const items = [{ id: PAKET, name: "Promo Vaccine Pentacat", code: "100904" }];

// Invoice paket: harga paket 245.000 disebar ke dua isi (sama seperti data nyata) + satu baris biasa.
const invoicePaket = invoice("inv-paket", "INV-PAKET", 250000);
const isiPaket = [
  baris("isi-1", "inv-paket", "Vaccine Tetracat", 1, 150000, { package_item_id: PAKET, package_qty: 1 }),
  baris("isi-2", "inv-paket", "Vaccine FeLV", 1, 95000, { package_item_id: PAKET, package_qty: 1 }),
  baris("biasa", "inv-paket", "Konsultasi", 1, 5000, { jenis: "jasa", item_id: null }),
];
const tanpaPaket = isiPaket.map(b => ({ ...b, package_item_id: null, package_qty: null }));

let tiruan: ReturnType<typeof bikinKlienTiruan>;
const pasang = (invoice_items: unknown[], extra: Record<string, unknown[]> = {}) => {
  tiruan = bikinKlienTiruan({ sales: [], sale_items: [], invoices: [invoicePaket], invoice_items: invoice_items as never, employees, branches: [{ id: "cab", name: "Cabang Uji" }], items, ...extra } as never);
  state.klien = tiruan.client;
};
const jumlah = (rows: { netto: number; bruto: number }[]) => ({ netto: rows.reduce((a, r) => a + r.netto, 0), bruto: rows.reduce((a, r) => a + r.bruto, 0) });

beforeEach(() => { state.klien = null; });

it("satu baris kepala bernama item Grup membawa harga paket; isinya tetap ada dengan netto 0", async () => {
  pasang(isiPaket);
  const { rows } = await ambilTenagaPenjual(RENTANG);
  const kepala = rows.filter(r => r.jenis === "Paket");
  expect(kepala).toHaveLength(1);
  expect(kepala[0]).toMatchObject({
    item: "Promo Vaccine Pentacat", namaItem: "Promo Vaccine Pentacat", kode: "100904", itemId: PAKET, qty: 1,
    netto: 245000, bruto: 245000, dokterId: "dokter", dokumen: "INV-PAKET", kanal: "Klinik", retur: false,
  });
  for (const nama of ["Vaccine Tetracat", "Vaccine FeLV"]) {
    expect(rows.find(r => r.item === nama)).toMatchObject({ qty: 1, netto: 0, bruto: 0, jenis: "Obat" });
  }
  // Baris biasa di invoice yang sama tidak berubah.
  expect(rows.find(r => r.item === "Konsultasi")).toMatchObject({ netto: 5000, bruto: 5000, jenis: "Jasa" });
});

it("jumlah netto/bruto per invoice dan per orang identik dengan sebelum ada baris kepala", async () => {
  pasang(isiPaket);
  const baru = (await ambilTenagaPenjual(RENTANG)).rows;
  pasang(tanpaPaket);
  const lama = (await ambilTenagaPenjual(RENTANG)).rows;
  expect(lama.filter(r => r.jenis === "Paket")).toHaveLength(0);
  expect(jumlah(baru)).toEqual(jumlah(lama));
  expect(jumlah(baru).netto).toBe(250000);
  const perOrang = (rows: typeof baru) => Object.fromEntries(rekapTenagaPenjual(atribusiPenjual(rows)).orang.map(o => [o.employeeId, [o.netto, o.bruto, o.diskon]]));
  expect(perOrang(baru)).toEqual(perOrang(lama));
  const totalBaru = rekapTenagaPenjual(atribusiPenjual(baru)).total;
  const totalLama = rekapTenagaPenjual(atribusiPenjual(lama)).total;
  expect({ netto: totalBaru.netto, bruto: totalBaru.bruto, diskon: totalBaru.diskon, transaksi: totalBaru.transaksi })
    .toEqual({ netto: totalLama.netto, bruto: totalLama.bruto, diskon: totalLama.diskon, transaksi: totalLama.transaksi });
});

it("jumlah paket memakai package_qty dan tiap paket di invoice yang sama jadi kepala sendiri", async () => {
  pasang([
    baris("a1", "inv-paket", "Vaccine Tetracat", 2, 100000, { package_item_id: PAKET, package_qty: 2 }),
    baris("a2", "inv-paket", "Vaccine FeLV", 2, 25000, { package_item_id: PAKET, package_qty: 2 }),
    baris("b1", "inv-paket", "Tabung EDTA", 1, 1000, { package_item_id: "paket-lain", package_qty: 1 }),
  ], { items: [...items, { id: "paket-lain", name: "Hematologi - Kolega", code: "100831" }], invoices: [{ ...invoicePaket, total: 251000 }] });
  const { rows } = await ambilTenagaPenjual(RENTANG);
  expect(rows.filter(r => r.jenis === "Paket").map(r => [r.item, r.qty, r.netto]).sort()).toEqual([["Hematologi - Kolega", 1, 1000], ["Promo Vaccine Pentacat", 2, 250000]]);
  expect(rows.find(r => r.item === "Vaccine Tetracat")).toMatchObject({ qty: 2, netto: 0 });
});

it("isi paket beratribusi berbeda: satu kepala per atribusi, total tiap orang tidak bergeser", async () => {
  pasang([
    baris("c1", "inv-paket", "Vaccine Tetracat", 1, 150000, { package_item_id: PAKET, package_qty: 1 }),
    baris("c2", "inv-paket", "Vaccine FeLV", 1, 100000, { package_item_id: PAKET, package_qty: 1, service_performers: { version: 1, doctor_id: null, staff_id: "perawat" } }),
  ]);
  const { rows } = await ambilTenagaPenjual(RENTANG);
  const kepala = rows.filter(r => r.jenis === "Paket");
  expect(kepala).toHaveLength(2);
  const perOrang = Object.fromEntries(rekapTenagaPenjual(atribusiPenjual(rows)).orang.map(o => [o.employeeId, o.netto]));
  expect(perOrang).toEqual({ dokter: 150000, perawat: 100000 });
  expect(new Set(rows.map(r => r.id)).size).toBe(rows.length);
});

it("baris biasa tanpa package_item_id tidak berubah; nama item Grup tak terbaca = tampil seperti semula", async () => {
  pasang(tanpaPaket);
  const biasa = (await ambilTenagaPenjual(RENTANG)).rows;
  expect(biasa).toHaveLength(3);
  expect(biasa.map(r => r.netto).sort((a, b) => a - b)).toEqual([5000, 95000, 150000]);
  pasang(isiPaket, { items: [] });
  const takTerbaca = (await ambilTenagaPenjual(RENTANG)).rows;
  expect(takTerbaca.filter(r => r.jenis === "Paket")).toHaveLength(0);
  expect(takTerbaca.map(r => r.netto)).toEqual(biasa.map(r => r.netto));   // urutan id sama di kedua pembacaan
});

it("refund isi paket membalik nilainya di baris kepala; total refund sama dengan sebelumnya", async () => {
  const refunds = [{ id: "rf-1", invoice_id: "inv-paket", tanggal: "2026-11-12", clinic_refund_items: [{ id: "rfi-1", invoice_item_id: "isi-1", qty: 1 }] }];
  pasang(isiPaket, { clinic_refunds: refunds });
  const baru = (await ambilTenagaPenjual(RENTANG)).rows;
  pasang(tanpaPaket, { clinic_refunds: refunds });
  const lama = (await ambilTenagaPenjual(RENTANG)).rows;
  expect(jumlah(baru)).toEqual(jumlah(lama));
  expect(baru.find(r => r.id === "refund-rfi-1")).toMatchObject({ qty: -1, netto: 0, retur: true });
  expect(baru.find(r => r.id === "refund-paket-rfi-1")).toMatchObject({ item: "Refund · Promo Vaccine Pentacat", netto: -150000, qty: 0, retur: true });
  const perOrang = (rows: typeof baru) => Object.fromEntries(rekapTenagaPenjual(atribusiPenjual(rows)).orang.map(o => [o.employeeId, o.netto]));
  expect(perOrang(baru)).toEqual(perOrang(lama));
});

it("jalur cepat (fungsi baca-saja) memakai asal paket dari pembacaan terpisah", async () => {
  const dbItems = isiPaket.map(b => Object.fromEntries(Object.entries(b).filter(([k]) => k !== "package_item_id" && k !== "package_qty")));
  const rpc = () => ({
    data: {
      n_invoice: 1, n_item: dbItems.length, demo: [], racikan: [], refunds: [],
      invoices: [{ ...invoicePaket, paid_status: "paid", subtotal: 250000, discount: 0, n_item: dbItems.length }],
      items: dbItems.map(b => ({ ...b, bmhp_components: null })),
    },
    error: null,
  });
  tiruan = bikinKlienTiruan({
    sales: [], sale_items: [], invoices: [], invoice_items: isiPaket as never, employees, items, branches: [{ id: "cab", name: "Cabang Uji" }],
  } as never, { laporan_invoice_klinik: rpc, laporan_struk_kasir: () => ({ data: { n_struk: 0, n_item: 0, sales: [], items: [] }, error: null }) });
  state.klien = tiruan.client;
  const { rows } = await ambilTenagaPenjual({ dari: "2026-11-08", sampai: "2026-11-14" });   // satu rentang 7 hari = satu panggilan fungsi
  expect(rows.filter(r => r.jenis === "Paket").map(r => [r.item, r.netto])).toEqual([["Promo Vaccine Pentacat", 245000]]);
  expect(jumlah(rows).netto).toBe(250000);
});

it("Rekap per item: kepala paket dan isinya terpisah, tetap urut A-Z, total netto sama", async () => {
  pasang(isiPaket);
  const { rows } = await ambilTenagaPenjual(RENTANG);
  const perItem = rekapPerItem(atribusiPenjual(rows));
  expect(perItem.map(r => r.item)).toEqual(["Konsultasi", "Promo Vaccine Pentacat", "Vaccine FeLV", "Vaccine Tetracat"]);
  expect(Object.fromEntries(perItem.map(r => [r.item, [r.qty, r.netto, r.jenis]]))).toMatchObject({
    "Promo Vaccine Pentacat": [1, 245000, "Paket"], "Vaccine Tetracat": [1, 0, "Obat"], "Vaccine FeLV": [1, 0, "Obat"],
  });
  expect(perItem.reduce((a, r) => a + r.netto, 0)).toBe(250000);
  // Ringkasan halaman/unduhan: kolom jenis Paket memuat nilai paket.
  const siap = olahLaporanPenjual({ rows, faktur: [], namaKaryawan: new Map([["dokter", "Drh. Fiktif"]]) },
    { kanal: "", peran: "", jenis: "", tampilan: "rekap-item", cabangId: "", karyawanId: "" });
  expect(siap.total.netto).toBe(250000);
  expect(siap.total.perJenis).toMatchObject({ Paket: 245000, Obat: 0, Jasa: 5000 });
});
