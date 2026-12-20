import { describe, expect, it } from "vitest";
import {
  LAPORAN_BOM_PATH, PERAN_LIHAT_NILAI_BOM, bacaFilterLaporanBom, barisExcelBom, bomBolehBaca, bomBolehLihatNilai, kolomExcelBom, namaBerkasBom,
  ratakanDokumen, ringkasBom, rekonJurnalBom, saringBaris, type BomLapDokumen,
} from "@/lib/bahan-operasional-medis-laporan";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const G1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const G2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const I1 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const I2 = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const U1 = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const U2 = "ffffffff-ffff-4fff-8fff-ffffffffffff";

const dok = (o: Partial<BomLapDokumen> & { id: string; no_dok: string }): BomLapDokumen => ({
  branch_id: A, warehouse_id: G1, tanggal: "2026-12-10", catatan: null, total_nilai: 0, beban_code: "740024", dibuat_oleh: U1, dibuat_nama: "Sinta",
  created_at: "2026-12-10T08:00:00Z", status: "aktif", batal_nama: null, batal_at: null, batal_alasan: null, lines: [], ...o,
});
const baris = (o: { item_id: string; nama: string; satuan?: string; qty: number; qty_dasar?: number; nilai: number; kode?: string | null; unit_dasar?: string | null }) => ({
  satuan: "pcs", qty_dasar: o.qty, kode: "K-" + o.nama, unit_dasar: o.satuan ?? "pcs", ...o,
});

const DOKUMEN: BomLapDokumen[] = [
  dok({ id: "d1", no_dok: "PBO-2612-0001", total_nilai: 3000, catatan: "rekap sore", lines: [
    baris({ item_id: I1, nama: "Sarung tangan", qty: 10, nilai: 2000 }), baris({ item_id: I2, nama: "Spuit 3cc", qty: 5, nilai: 1000 }),
  ] }),
  dok({ id: "d2", no_dok: "PBO-2612-0002", branch_id: B, warehouse_id: G2, dibuat_oleh: U2, dibuat_nama: "Budi", tanggal: "2026-12-11", total_nilai: 500, lines: [
    baris({ item_id: I1, nama: "Sarung tangan", qty: 2, nilai: 500 }),
  ] }),
  dok({ id: "d3", no_dok: "PBO-2612-0003", total_nilai: 700, status: "batal", batal_nama: "Reza", batal_at: "2026-12-12T03:00:00Z", batal_alasan: "salah input", lines: [
    baris({ item_id: I2, nama: "Spuit 3cc", qty: 7, nilai: 700 }),
  ] }),
];
const CAB = new Map([[A, "Kamo Satu"], [B, "Kamo Dua"]]);
const GUD = new Map([[G1, "Gudang Klinik 1"], [G2, "Gudang Klinik 2"]]);

describe("hak lihat", () => {
  it("nilai/HPP hanya Owner, Admin, Admin Umum, Finance (sama dengan Rincian BMHP); Staf dan Dokter hanya jumlah", () => {
    expect([...PERAN_LIHAT_NILAI_BOM].sort()).toEqual(["ADMIN", "ADMIN_UMUM", "FINANCE", "OWNER"]);
    for (const r of ["OWNER", "ADMIN", "ADMIN_UMUM", "FINANCE"]) expect(bomBolehLihatNilai(r)).toBe(true);
    for (const r of ["STAFF", "DOCTOR", "ADMIN_ONLINE", "", null, undefined]) expect(bomBolehLihatNilai(r as string)).toBe(false);
  });
  it("baca data: Owner/Finance selalu; peran lain hanya yang dicentang di setelan; setelan tak terbaca = tertolak (cermin RLS)", () => {
    expect(bomBolehBaca("OWNER", null)).toBe(true);
    expect(bomBolehBaca("FINANCE", null)).toBe(true);
    expect(bomBolehBaca("STAFF", { peran: ["ADMIN", "STAFF"] })).toBe(true);
    expect(bomBolehBaca("DOCTOR", { peran: ["ADMIN", "STAFF"] })).toBe(false);
    expect(bomBolehBaca("ADMIN", null)).toBe(false);
    expect(bomBolehBaca("ADMIN_ONLINE", { peran: ["ADMIN_ONLINE"] })).toBe(false);
    expect(bomBolehBaca(null, { peran: ["ADMIN"] })).toBe(false);
  });
  it("jalur laporan tetap", () => { expect(LAPORAN_BOM_PATH).toBe("/laporan/bahan-operasional-medis"); });
});

describe("bacaFilterLaporanBom", () => {
  const hariIni = "2026-12-20";
  it("bawaan = bulan berjalan penuh, status aktif, tanpa filter lain", () => {
    expect(bacaFilterLaporanBom({}, hariIni)).toEqual({ dari: "2026-12-01", sampai: "2026-12-31", cabang: "", gudang: "", barang: "", pembuat: "", status: "aktif" });
  });
  it("tanggal terbalik ditukar, tanggal ngawur kembali ke bawaan, UUID ngawur dibuang, status ngawur = aktif", () => {
    const f = bacaFilterLaporanBom({ dari: "2026-12-15", sampai: "2026-12-05", cabang: "x'; drop", gudang: G1, barang: "bukan-uuid", pembuat: U1, status: "hapus" }, hariIni);
    expect(f).toEqual({ dari: "2026-12-05", sampai: "2026-12-15", cabang: "", gudang: G1, barang: "", pembuat: U1, status: "aktif" });
    expect(bacaFilterLaporanBom({ dari: "kemarin", sampai: "2026-13-45" }, hariIni).dari).toBe("2026-12-01");
    expect(bacaFilterLaporanBom({ status: "batal" }, hariIni).status).toBe("batal");
    expect(bacaFilterLaporanBom({ status: "semua" }, hariIni).status).toBe("semua");
  });
  it("rentang lebih dari 366 hari dipersempit ke 366 hari terakhir sampai tanggal akhir", () => {
    const f = bacaFilterLaporanBom({ dari: "2020-01-01", sampai: "2026-12-31" }, hariIni);
    expect(f.sampai).toBe("2026-12-31");
    expect(f.dari).toBe("2025-12-31");
  });
});

describe("ratakanDokumen + saringBaris", () => {
  const semua = ratakanDokumen(DOKUMEN, CAB, GUD);
  it("satu baris per barang per dokumen, HPP satuan = nilai / jumlah, nama cabang/gudang terpetakan", () => {
    expect(semua).toHaveLength(4);
    const r = semua[0];
    expect(r).toMatchObject({ no_dok: "PBO-2612-0001", cabang: "Kamo Satu", gudang: "Gudang Klinik 1", barang: "Sarung tangan", qty: 10, hppSatuan: 200, nilai: 2000, pembuat: "Sinta", status: "aktif", catatan: "rekap sore" });
    expect(semua[3]).toMatchObject({ status: "batal", batalOleh: "Reza", alasanBatal: "salah input" });
  });
  it("cabang/gudang tak dikenal tetap tampil sebagai '-' tanpa melempar galat", () => {
    expect(ratakanDokumen(DOKUMEN, new Map(), new Map())[0]).toMatchObject({ cabang: "-", gudang: "-" });
  });
  it("status bawaan 'aktif' menyembunyikan dokumen batal; 'batal' hanya batal; 'semua' keduanya", () => {
    const f = { gudang: "", barang: "", pembuat: "" };
    expect(saringBaris(semua, { ...f, status: "aktif" }).map((r) => r.no_dok)).toEqual(["PBO-2612-0001", "PBO-2612-0001", "PBO-2612-0002"]);
    expect(saringBaris(semua, { ...f, status: "batal" }).map((r) => r.no_dok)).toEqual(["PBO-2612-0003"]);
    expect(saringBaris(semua, { ...f, status: "semua" })).toHaveLength(4);
  });
  it("filter gudang, barang, pembuat bersifat DAN", () => {
    expect(saringBaris(semua, { gudang: G2, barang: "", pembuat: "", status: "semua" })).toHaveLength(1);
    expect(saringBaris(semua, { gudang: "", barang: I1, pembuat: "", status: "semua" })).toHaveLength(2);
    expect(saringBaris(semua, { gudang: "", barang: "", pembuat: U2, status: "semua" }).map((r) => r.no_dok)).toEqual(["PBO-2612-0002"]);
    expect(saringBaris(semua, { gudang: G2, barang: I2, pembuat: "", status: "semua" })).toHaveLength(0);
  });
});

describe("ringkasBom", () => {
  const semua = ratakanDokumen(DOKUMEN, CAB, GUD);
  it("total hanya dokumen aktif; nilai batal dilaporkan terpisah dan tidak masuk total", () => {
    const r = ringkasBom(semua);
    expect(r.totalNilai).toBe(3500);
    expect(r.jumlahDokumen).toBe(2);
    expect(r.jumlahBaris).toBe(3);
    expect(r.nilaiBatal).toBe(700);
    expect(r.dokumenBatal).toBe(1);
  });
  it("rekap per barang menjumlah jumlah (satuan dasar) dan nilai, urut nilai terbesar; barang batal tidak ikut", () => {
    const r = ringkasBom(semua);
    expect(r.perBarang).toEqual([
      { item_id: I1, barang: "Sarung tangan", kode: "K-Sarung tangan", satuan: "pcs", qty: 12, nilai: 2500, baris: 2 },
      { item_id: I2, barang: "Spuit 3cc", kode: "K-Spuit 3cc", satuan: "pcs", qty: 5, nilai: 1000, baris: 1 },
    ]);
    expect(r.perBarang.reduce((n, b) => n + b.nilai, 0)).toBe(r.totalNilai);
  });
  it("rekap per cabang: nilai, dokumen, baris; jumlahnya sama dengan total", () => {
    const r = ringkasBom(semua);
    expect(r.perCabang).toEqual([
      { branch_id: A, cabang: "Kamo Satu", nilai: 3000, dokumen: 1, baris: 2 },
      { branch_id: B, cabang: "Kamo Dua", nilai: 500, dokumen: 1, baris: 1 },
    ]);
    expect(r.perCabang.reduce((n, c) => n + c.nilai, 0)).toBe(r.totalNilai);
  });
  it("satuan input berbeda untuk barang yang sama dijumlah lewat satuan dasar (1 box = 10 pcs)", () => {
    const d = [dok({ id: "x1", no_dok: "PBO-2612-0010", total_nilai: 1200, lines: [{ item_id: I1, nama: "Sarung tangan", satuan: "box", qty: 1, qty_dasar: 10, nilai: 1000, kode: "K1", unit_dasar: "pcs" }] }),
      dok({ id: "x2", no_dok: "PBO-2612-0011", total_nilai: 200, lines: [{ item_id: I1, nama: "Sarung tangan", satuan: "pcs", qty: 2, qty_dasar: 2, nilai: 200, kode: "K1", unit_dasar: "pcs" }] })];
    const r = ringkasBom(ratakanDokumen(d, CAB, GUD));
    expect(r.perBarang).toHaveLength(1);
    expect(r.perBarang[0]).toMatchObject({ qty: 12, satuan: "pcs", nilai: 1200 });
  });
  it("tanpa desimal hanyut: 0,1 + 0,2 dan nilai sen dijumlah persis", () => {
    const d = [dok({ id: "y1", no_dok: "PBO-2612-0020", total_nilai: 0.3, lines: [baris({ item_id: I1, nama: "A", qty: 0.1, nilai: 0.1 }), baris({ item_id: I2, nama: "B", qty: 0.2, nilai: 0.2 })] })];
    const r = ringkasBom(ratakanDokumen(d, CAB, GUD));
    expect(r.totalNilai).toBe(0.3);
  });
  it("kosong aman", () => {
    expect(ringkasBom([])).toMatchObject({ totalNilai: 0, jumlahDokumen: 0, jumlahBaris: 0, nilaiBatal: 0, perBarang: [], perCabang: [] });
  });
});

describe("rekonJurnalBom (nilai laporan vs jurnal Dr akun beban)", () => {
  const j = (sumber: string, debit: number, kredit: number, ref = "x") => ({ sumber, debit, kredit, ref });
  it("cocok: Dr jurnal pemakaian = semua dokumen (aktif + batal) pada tanggal pakai; pembalikan batal ikut dipisah", () => {
    const r = rekonJurnalBom({ dokumen: DOKUMEN, jurnal: [j("bahan-ops-medis", 3000, 0), j("bahan-ops-medis", 500, 0), j("bahan-ops-medis", 700, 0), j("bahan-ops-medis-batal", 0, 700)] });
    expect(r).toMatchObject({ nilaiDokumen: 4200, jurnalDebet: 4200, selisih: 0, cocok: true, jurnalPembalikan: 700, jurnalBersih: 3500, nilaiAktif: 3500, selisihBersih: 0, jurnalLain: 0 });
  });
  it("selisih tampil bila jurnal kurang/lebih dan ditandai tidak cocok", () => {
    const r = rekonJurnalBom({ dokumen: DOKUMEN, jurnal: [j("bahan-ops-medis", 3000, 0), j("bahan-ops-medis", 500, 0)] });
    expect(r.selisih).toBe(4200 - 3500);
    expect(r.cocok).toBe(false);
  });
  it("jurnal sumber lain di akun yang sama dilaporkan sebagai 'lain', tidak mencampuri selisih", () => {
    const r = rekonJurnalBom({ dokumen: DOKUMEN, jurnal: [j("bahan-ops-medis", 4200, 0), j("manual", 150, 0), j("manual", 0, 50)] });
    expect(r.selisih).toBe(0);
    expect(r.jurnalLain).toBe(100);
  });
  it("pembatalan di periode berbeda dari tanggal pakai: selisih bersih muncul tetapi selisih utama tetap cocok", () => {
    const r = rekonJurnalBom({ dokumen: DOKUMEN, jurnal: [j("bahan-ops-medis", 4200, 0)] });
    expect(r.cocok).toBe(true);
    expect(r.selisihBersih).toBe(-700);
  });
  it("tanpa dokumen dan tanpa jurnal = cocok 0", () => {
    expect(rekonJurnalBom({ dokumen: [], jurnal: [] })).toMatchObject({ nilaiDokumen: 0, jurnalDebet: 0, selisih: 0, cocok: true });
  });
});

describe("Excel", () => {
  const semua = ratakanDokumen(DOKUMEN, CAB, GUD);
  it("kolom rincian lengkap untuk peran nilai; HPP satuan dan Nilai biaya TIDAK ADA untuk Staf/Dokter", () => {
    const penuh = kolomExcelBom(true);
    expect(penuh).toEqual(["Tanggal pakai", "No. dokumen", "Cabang", "Gudang", "Barang", "Kode", "Jumlah", "Satuan", "HPP satuan (Rp)", "Nilai biaya (Rp)", "Pembuat", "Waktu dicatat", "Catatan", "Status", "Dibatalkan oleh", "Alasan batal"]);
    const qty = kolomExcelBom(false);
    expect(qty).not.toContain("HPP satuan (Rp)");
    expect(qty).not.toContain("Nilai biaya (Rp)");
    expect(qty).toHaveLength(penuh.length - 2);
  });
  it("baris Excel sejajar dengan kolom, angka tetap angka, sel teks diamankan dari rumus", () => {
    const r = { ...semua[0], catatan: "=HYPERLINK(\"x\")", barang: "@cmd" };
    const v = barisExcelBom(r, true);
    expect(v).toHaveLength(kolomExcelBom(true).length);
    expect(v[6]).toBe(10);
    expect(v[8]).toBe(200);
    expect(v[9]).toBe(2000);
    expect(String(v[12]).startsWith("'")).toBe(true);
    expect(String(v[4]).startsWith("'")).toBe(true);
    const q = barisExcelBom(r, false);
    expect(q).toHaveLength(kolomExcelBom(false).length);
    expect(q).not.toContain(200);
    expect(q).not.toContain(2000);
  });
  it("nama berkas: Bahan-Operasional-Medis-<periode>.xlsx; bulan penuh = YYYY-MM, lainnya dari_sd_sampai", () => {
    expect(namaBerkasBom("2026-12-01", "2026-12-31")).toBe("Bahan-Operasional-Medis-2026-12.xlsx");
    expect(namaBerkasBom("2026-02-01", "2026-02-28")).toBe("Bahan-Operasional-Medis-2026-02.xlsx");
    expect(namaBerkasBom("2026-12-05", "2026-12-15")).toBe("Bahan-Operasional-Medis-2026-12-05_sd_2026-12-15.xlsx");
  });
});
