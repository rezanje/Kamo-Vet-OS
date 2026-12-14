import { describe, expect, it } from "vitest";
import {
  bacaFilterTransit, bucketUmur, HALAMAN_TRANSIT, hitungPeringatan, ringkasTransit, saringTransit, susunTransit, umurHari, umurJam,
  type DokPemindahan, type DokPermintaan, type LapisBiaya,
} from "../stok-transit";

const SEKARANG = new Date("2026-12-14T08:00:00.000Z");
const jam = (n: number) => new Date(SEKARANG.getTime() - n * 3600_000).toISOString();

describe("umur kiriman transit", () => {
  it("umur dihitung dari waktu kirim sebenarnya, per hari penuh (24 jam)", () => {
    expect(umurJam(jam(0), SEKARANG)).toBe(0);
    expect(umurJam(jam(30), SEKARANG)).toBe(30);
    expect(umurHari(jam(23.9), SEKARANG)).toBe(0);
    expect(umurHari(jam(24), SEKARANG)).toBe(1);
    expect(umurHari(jam(47), SEKARANG)).toBe(1);
    expect(umurHari(jam(24 * 42 + 1), SEKARANG)).toBe(42);
  });
  it("waktu di masa depan atau tidak terbaca tidak pernah jadi umur negatif/NaN", () => {
    expect(umurJam(jam(-5), SEKARANG)).toBe(0);
    expect(umurJam("bukan tanggal", SEKARANG)).toBe(0);
    expect(umurHari(null, SEKARANG)).toBe(0);
  });
  it("kuning hanya bila LEBIH dari 1 hari penuh, merah hanya bila LEBIH dari 3 hari", () => {
    expect(bucketUmur(jam(24), SEKARANG)).toBe("baru");
    expect(bucketUmur(jam(24.01), SEKARANG)).toBe("lewat1");
    expect(bucketUmur(jam(72), SEKARANG)).toBe("lewat1");
    expect(bucketUmur(jam(72.01), SEKARANG)).toBe("lewat3");
    expect(bucketUmur(jam(5), SEKARANG)).toBe("baru");
  });
});

// Bentuk baris sesuai kolom nyata Production (PostgREST: relasi to-one berupa objek).
const gudang = (id: string, code: string, name: string, cabang: string, cabangId = "cab-" + id) => ({ id, code, name, branch_id: cabangId, branches: { id: cabangId, name: cabang } });
const DC = gudang("w-dc", "DC_VET_CMGG", "DC VET CMGG", "Kamo DC Cimanggu", "cab-dc");
const WH_CIAW = gudang("w-ciaw", "WH_VET_CIAW", "WH VET CIAW", "Kamo Pets Clinic Ciawi", "cab-ciaw");
const WH_TKI = gudang("w-tki", "WH_VET_TKI", "WH VET TKI", "Kamo Pets Clinic TKI", "cab-tki");
const brg = (id: string, code: string, name: string, unit = "PCS") => ({ id, code, name, unit });

const kirim460: DokPemindahan = {
  id: "t460", no_pemindahan: "IT.2026.11.00460", tanggal: "2026-11-19", created_at: "2026-11-19T06:30:48.305Z", status: "Diterima Sebagian",
  keterangan: null, from: DC, to: WH_CIAW, pembuat: { full_name: "Amanda" },
  stock_transfer_items: [
    { item_id: "i1", qty: 100, selected_qty: 10, satuan: "BOX", faktor: 10, items: brg("i1", "A1", "Royal Canin 2kg", "PCS") },
    { item_id: "i2", qty: 58, selected_qty: 58, satuan: "PCS", faktor: 1, items: brg("i2", "B2", "Vitamin B", "PCS") },
  ],
};
const terima460 = [
  { id: "r1", source_transfer_id: "t460", stock_transfer_items: [{ item_id: "i1", qty: 100 }, { item_id: "i2", qty: 50 }] },
  { id: "r2", source_transfer_id: "t460", stock_transfer_items: [{ item_id: "i2", qty: 6 }] },
];
const kirim284: DokPemindahan = {
  id: "t284", no_pemindahan: "IT.2026.12.00284", tanggal: "2026-12-09", created_at: "2026-12-13T10:30:55.159Z", status: "Sedang dikirim",
  keterangan: "urgent", from: gudang("w-cmgg", "WH_VET_CMGG", "WH VET CMGG", "Kamo Pets Clinic Cimanggu"), to: WH_TKI, pembuat: null,
  stock_transfer_items: [{ item_id: "i3", qty: 60, selected_qty: 60, satuan: "PCS", faktor: 1, items: brg("i3", "C3", "Obat C") }],
};
const prm: DokPermintaan = {
  id: "p1", no_request: "PRM-20261207-0002", status: "Dikirim", shipped_at: "2026-12-09T15:36:55.579Z", created_at: "2026-12-07T03:09:38.975Z",
  sender: DC, tujuan: { id: "cab-pj", name: "Hpy Pets Clinic Pejuang" }, pengirim: { full_name: "AMANDA NOVITA SUKMANA" },
  stock_request_items: [
    { item_id: "i1", nama: "Royal Canin 2kg", satuan: "BOX", faktor: 10, qty_dikirim: 3, items: brg("i1", "A1", "Royal Canin 2kg") },
    { item_id: null, nama: "Barang terhapus", satuan: "PCS", faktor: 1, qty_dikirim: 2, items: null },
    { item_id: "i9", nama: "Tidak dikirim", satuan: "PCS", faktor: 1, qty_dikirim: 0, items: brg("i9", "Z9", "Tidak dikirim") },
  ],
};
// Lapis biaya di gudang transit: harga pokok yang dibawa saat barang keluar dari gudang asal.
const lapis = (ref: string, item: string, qty: number, cost: number, source = "transfer"): LapisBiaya => ({ source_ref: ref, source, item_id: item, qty_in: qty, unit_cost: cost });
const LAPIS: LapisBiaya[] = [
  lapis("IT.2026.11.00460", "i1", 60, 1000), lapis("IT.2026.11.00460", "i1", 40, 2000), // rata-rata tertimbang 1400
  lapis("IT.2026.11.00460", "i2", 58, 500),
  lapis("IT.2026.12.00284", "i3", 60, 100),
  lapis("PRM-20261207-0002", "i1", 30, 1500, "kirim-permintaan"),
];

describe("susunTransit: sisa transit per barang (dikirim - diterima)", () => {
  const hasil = susunTransit({ pemindahan: [kirim460, kirim284], terima: terima460, permintaan: [prm], lapis: LAPIS }, SEKARANG);
  const per = (nomor: string) => hasil.find((b) => b.nomor === nomor)!;

  it("kiriman sebagian: hanya barang yang masih tersisa tampil, qty dalam satuan dasar, penerimaan dijumlah", () => {
    const b = per("IT.2026.11.00460");
    expect(b.jenis).toBe("pemindahan");
    expect(b.href).toBe("/pos/pemindahan/t460");
    expect(b.item).toHaveLength(1);
    expect(b.item[0]).toMatchObject({ kode: "B2", nama: "Vitamin B", dikirim: 58, diterima: 56, sisa: 2, satuan: "PCS" });
    expect(b.totalSisa).toBe(2);
    expect(b.jumlahItemSisa).toBe(1);
    expect(b.jumlahItemDokumen).toBe(2);
    expect(b.status).toBe("Diterima Sebagian");
  });
  it("nilai = sisa x HPP saat dikirim (rata-rata tertimbang lapis dokumen itu), bukan harga sekarang", () => {
    expect(per("IT.2026.11.00460").item[0].nilai).toBe(1000); // 2 x 500
    expect(per("IT.2026.11.00460").nilai).toBe(1000);
    expect(per("IT.2026.12.00284").nilai).toBe(6000); // 60 x 100
  });
  it("dari/ke menyebut gudang DAN cabang; pembuat kosong menjadi tanda strip", () => {
    const b = per("IT.2026.12.00284");
    expect(b.asal).toEqual({ gudang: "WH VET CMGG", kode: "WH_VET_CMGG", cabang: "Kamo Pets Clinic Cimanggu", cabangId: "cab-w-cmgg" });
    expect(b.tujuan).toEqual({ gudang: "WH VET TKI", kode: "WH_VET_TKI", cabang: "Kamo Pets Clinic TKI", cabangId: "cab-tki" });
    expect(b.pengirim).toBeNull();
    expect(per("IT.2026.11.00460").pengirim).toBe("Amanda");
  });
  it("umur memakai waktu kirim sebenarnya (created_at), bukan tanggal dokumen yang bisa mundur", () => {
    const b = per("IT.2026.12.00284");
    expect(b.dikirimPada).toBe("2026-12-13T10:30:55.159Z");
    expect(b.tanggalDokumen).toBe("2026-12-09");
    expect(b.umurHari).toBe(0);
    expect(b.bucket).toBe("baru");
    expect(per("IT.2026.11.00460").umurHari).toBe(25);
    expect(per("IT.2026.11.00460").bucket).toBe("lewat3");
  });
  it("permintaan stok: qty dikirim x faktor, tujuan = cabang peminta, rincian tanpa barang qty 0, barang tanpa master tetap tampil", () => {
    const b = per("PRM-20261207-0002");
    expect(b.jenis).toBe("permintaan");
    expect(b.href).toBe("/pos/permintaan/p1");
    expect(b.dikirimPada).toBe("2026-12-09T15:36:55.579Z");
    expect(b.tanggalDokumen).toBeNull();
    expect(b.asal.gudang).toBe("DC VET CMGG");
    expect(b.tujuan).toEqual({ gudang: null, kode: null, cabang: "Hpy Pets Clinic Pejuang", cabangId: "cab-pj" });
    expect(b.pengirim).toBe("AMANDA NOVITA SUKMANA");
    expect(b.item.map((i) => [i.nama, i.sisa, i.dikirim, i.diterima])).toEqual([["Royal Canin 2kg", 30, 30, 0], ["Barang terhapus", 2, 2, 0]]);
    expect(b.jumlahItemDokumen).toBe(2);
    expect(b.item[0].nilai).toBe(45000); // 30 x 1500
    expect(b.item[1].nilai).toBeNull(); // tanpa lapis biaya -> tidak dikarang
    expect(b.nilaiLengkap).toBe(false);
    expect(b.nilai).toBe(45000);
  });
  it("urut: paling lama dulu", () => {
    expect(hasil.map((b) => b.nomor)).toEqual(["IT.2026.11.00460", "PRM-20261207-0002", "IT.2026.12.00284"]);
  });
  it("dokumen berstatus transit tetapi sisanya 0 tidak disembunyikan: ditandai tidak sinkron", () => {
    const habis = susunTransit({
      pemindahan: [{ ...kirim284, stock_transfer_items: [{ ...kirim284.stock_transfer_items![0], qty: 5 }] }],
      terima: [{ id: "r", source_transfer_id: "t284", stock_transfer_items: [{ item_id: "i3", qty: 5 }] }], permintaan: [], lapis: [],
    }, SEKARANG);
    expect(habis).toHaveLength(1);
    expect(habis[0].totalSisa).toBe(0);
    expect(habis[0].statusTidakSinkron).toBe(true);
    expect(per("IT.2026.11.00460").statusTidakSinkron).toBe(false);
  });
  it("pecahan tidak meninggalkan sisa debu floating-point", () => {
    const b = susunTransit({
      pemindahan: [{ ...kirim284, stock_transfer_items: [{ ...kirim284.stock_transfer_items![0], qty: 0.3 }] }],
      terima: [{ id: "r", source_transfer_id: "t284", stock_transfer_items: [{ item_id: "i3", qty: 0.1 }, { item_id: "i3", qty: 0.2 }] }], permintaan: [], lapis: [],
    }, SEKARANG)[0];
    expect(b.totalSisa).toBe(0);
  });
  it("angka numeric dari database bisa berupa string", () => {
    const b = susunTransit({
      pemindahan: [{ ...kirim284, stock_transfer_items: [{ ...kirim284.stock_transfer_items![0], qty: "60.0000" as unknown as number }] }],
      terima: [], permintaan: [], lapis: [{ ...lapis("IT.2026.12.00284", "i3", 0, 0), qty_in: "60.0000" as unknown as number, unit_cost: "100.5" as unknown as number }],
    }, SEKARANG)[0];
    expect(b.totalSisa).toBe(60);
    expect(b.nilai).toBe(6030);
  });
});

describe("ringkasTransit dan saringTransit", () => {
  const semua = susunTransit({ pemindahan: [kirim460, kirim284], terima: terima460, permintaan: [prm], lapis: LAPIS }, SEKARANG);
  it("kartu ringkasan: jumlah, > 1 hari, > 3 hari, total sisa, total nilai, barang tanpa HPP", () => {
    expect(ringkasTransit(semua)).toEqual({ jumlah: 3, lebih1: 2, lebih3: 2, totalSisa: 2 + 32 + 60, totalNilai: 1000 + 45000 + 6000, barisTanpaHpp: 1 });
  });
  it("umur minimal: default 1 hari menyaring yang masih baru; 0 = semua", () => {
    expect(saringTransit(semua, { umurMin: 1 }).map((b) => b.nomor)).toEqual(["IT.2026.11.00460", "PRM-20261207-0002"]);
    expect(saringTransit(semua, { umurMin: 0 })).toHaveLength(3);
    expect(saringTransit(semua, { umurMin: 3 })).toHaveLength(2);
    expect(saringTransit(semua, { umurMin: 30 })).toHaveLength(0);
  });
  it("saring asal, tujuan, status, jenis", () => {
    expect(saringTransit(semua, { umurMin: 0, asal: "cab-dc" }).map((b) => b.nomor)).toEqual(["IT.2026.11.00460", "PRM-20261207-0002"]);
    expect(saringTransit(semua, { umurMin: 0, tujuan: "cab-tki" }).map((b) => b.nomor)).toEqual(["IT.2026.12.00284"]);
    expect(saringTransit(semua, { umurMin: 0, status: "Diterima Sebagian" }).map((b) => b.nomor)).toEqual(["IT.2026.11.00460"]);
    expect(saringTransit(semua, { umurMin: 0, status: "Dikirim" }).map((b) => b.nomor)).toEqual(["PRM-20261207-0002"]);
    expect(saringTransit(semua, { umurMin: 0, jenis: "permintaan" }).map((b) => b.nomor)).toEqual(["PRM-20261207-0002"]);
  });
});

describe("bacaFilterTransit: masukan URL dibersihkan", () => {
  it("bawaan umur lebih dari 1 hari; nilai aneh jatuh ke bawaan", () => {
    expect(bacaFilterTransit({})).toEqual({ umurMin: 1, asal: "", tujuan: "", status: "", jenis: "" });
    expect(bacaFilterTransit({ umur: "abc", status: "Hack", jenis: "x" })).toEqual({ umurMin: 1, asal: "", tujuan: "", status: "", jenis: "" });
    expect(bacaFilterTransit({ umur: "0", asal: "cab-dc", tujuan: "cab-tki", status: "Sedang dikirim", jenis: "pemindahan" }))
      .toEqual({ umurMin: 0, asal: "cab-dc", tujuan: "cab-tki", status: "Sedang dikirim", jenis: "pemindahan" });
    expect(bacaFilterTransit({ umur: "7" }).umurMin).toBe(7);
    expect(bacaFilterTransit({ umur: "-3" }).umurMin).toBe(1);
    expect(bacaFilterTransit({ umur: "999999" }).umurMin).toBe(1);
  });
});

describe("hitungPeringatan (notifikasi di aplikasi)", () => {
  it("menghitung dokumen terbuka yang LEBIH dari 1 hari dan yang lebih dari 3 hari, tanpa membaca rincian", () => {
    const h = hitungPeringatan([
      { jenis: "pemindahan", dikirimPada: jam(25) }, { jenis: "permintaan", dikirimPada: jam(73) },
      { jenis: "pemindahan", dikirimPada: jam(24) }, { jenis: "permintaan", dikirimPada: jam(1) },
    ], SEKARANG);
    expect(h).toEqual({ lebih1: 2, lebih3: 1, pemindahan: 1, permintaan: 1 });
  });
  it("halaman laporan ada di bawah modul/sub-menu laporan stok yang sudah ada", () => {
    expect(HALAMAN_TRANSIT).toBe("/laporan/stok-slow-moving/transit");
  });
});
