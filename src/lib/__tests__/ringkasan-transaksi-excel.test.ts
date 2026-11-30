import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import {
  FORMAT_RUPIAH, KOLOM_PER_CABANG, LABEL_TANPA_CABANG, LABEL_TOTAL_SEMUA, NAMA_LEMBAR, kalimatRekonsiliasi, namaBerkasRingkasan, selisihTanpaCabang, susunBerkasRingkasan, teksSel,
  type KartuLengkap,
} from "../ringkasan-transaksi-excel";
import { bacaRingkasan } from "../ringkasan-transaksi";
import type { KartuRingkasan, RingkasanCabang } from "../ringkasan-transaksi-server";
import { cakupanKosong, KANAL_NOL, mentah } from "./fixtures/ringkasan-mentah";

const CAB = "11111111-1111-4111-8111-111111111111";
const CAB2 = "22222222-2222-4222-8222-222222222222";

const kartu = (sekarang: Record<string, unknown> = mentah(), ubah: Partial<KartuLengkap> = {}): KartuLengkap => ({
  periode: "bulan-ini", cabang: "", cabangPilihan: [{ id: CAB, name: "Kamo Ciawi" }, { id: CAB2, name: "Kamo Cimanggu" }],
  utama: { dari: "2026-11-01", sampai: "2026-11-30", label: "Bulan ini" },
  pembanding: { dari: "2026-10-01", sampai: "2026-10-30", label: "bulan lalu tgl 1–30" },
  sekarang: bacaRingkasan(sekarang), sebelum: null,
  hariIni: bacaRingkasan(mentah({ dari: "2026-11-30", sampai: "2026-11-30", trx: 3, omzet: 450000, pelanggan_unik: 2, kunjungan_klinik: 1, bagian: { Petshop: cakupanKosong({ pelanggan_unik: 1 }), Klinik: cakupanKosong({ pelanggan_unik: 1 }) } })),
  ...ubah,
});
const TGL = "2026-11-30 14:03 WIB";

async function baca(bytes: Uint8Array) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(Buffer.from(bytes) as never);
  return book;
}
const nilai = (sel: ExcelJS.Cell) => sel.value as string | number | null;
/** Baris pertama yang selnya A berisi `label`. */
function baris(sheet: ExcelJS.Worksheet, label: string): ExcelJS.Row {
  let ketemu: ExcelJS.Row | undefined;
  sheet.eachRow((r) => { if (!ketemu && nilai(r.getCell(1)) === label) ketemu = r; });
  if (!ketemu) throw new Error(`baris "${label}" tidak ada`);
  return ketemu;
}
const angka = (sheet: ExcelJS.Worksheet, label: string) => [2, 3, 4].map((c) => nilai(baris(sheet, label).getCell(c)));
const semuaTeks = (sheet: ExcelJS.Worksheet) => {
  const out: string[] = [];
  sheet.eachRow((r) => r.eachCell((c) => { if (typeof c.value === "string") out.push(c.value); }));
  return out;
};

describe("berkas Excel Ringkasan — isi sama dengan kartu", () => {
  it("tiga lembar bernama Ringkasan, 5 Pelanggan Teratas, Definisi (urut itu) tanpa lembar Per Cabang", async () => {
    const book = await baca(await susunBerkasRingkasan(kartu(), { tanggalUnduh: TGL }));
    expect(book.worksheets.map((s) => s.name)).toEqual(["Ringkasan", "5 Pelanggan Teratas", "Definisi"]);
    expect(NAMA_LEMBAR.teratas).toBe("5 Pelanggan Teratas");
  });

  it("judul, periode, cabang, tanggal unduh dan catatan satuan", async () => {
    const s = (await baca(await susunBerkasRingkasan(kartu(), { tanggalUnduh: TGL }))).getWorksheet("Ringkasan")!;
    expect(nilai(s.getCell("A1"))).toBe("Ringkasan Transaksi & Pelanggan");
    expect(nilai(baris(s, "Periode").getCell(2))).toBe("Bulan ini (2026-11-01 s/d 2026-11-30)");
    expect(nilai(baris(s, "Cabang").getCell(2))).toBe("Semua cabang");
    expect(nilai(baris(s, "Tanggal unduh").getCell(2))).toBe(TGL);
    expect(nilai(baris(s, "Satuan").getCell(2))).toBe("Satuan: transaksi = invoice/struk · pelanggan = pemilik · kedatangan = pemilik + cabang + hari");
  });

  it("filter cabang dan periode terbawa ke judul dan nama berkas; satu hari tidak memakai 's/d'", async () => {
    const k = kartu(mentah({ cabang: CAB }), { cabang: CAB, periode: "hari-ini", utama: { dari: "2026-11-30", sampai: "2026-11-30", label: "Hari ini" }, hariIni: null });
    const s = (await baca(await susunBerkasRingkasan(k, { tanggalUnduh: TGL }))).getWorksheet("Ringkasan")!;
    expect(nilai(baris(s, "Cabang").getCell(2))).toBe("Kamo Ciawi");
    expect(nilai(baris(s, "Periode").getCell(2))).toBe("Hari ini (2026-11-30)");
    expect(namaBerkasRingkasan(k)).toBe("Ringkasan-Dashboard_2026-11-30_Kamo-Ciawi.xlsx");
    expect(namaBerkasRingkasan(kartu())).toBe("Ringkasan-Dashboard_2026-11-01-sd-2026-11-30_Semua-cabang.xlsx");
    expect(namaBerkasRingkasan(kartu(), true)).toBe("Ringkasan-Dashboard_2026-11-01-sd-2026-11-30_Per-cabang.xlsx");
  });

  it("nama berkas hanya ASCII aman walau nama cabang berisi karakter aneh atau cabang tidak ada di daftar", () => {
    const aneh = kartu(mentah(), { cabang: CAB, cabangPilihan: [{ id: CAB, name: "Kamo/Pets \"Ciawi\"\r\n é ../x" }] });
    expect(namaBerkasRingkasan(aneh)).toMatch(/^Ringkasan-Dashboard_2026-11-01-sd-2026-11-30_[A-Za-z0-9-]+\.xlsx$/);
    expect(namaBerkasRingkasan(kartu(mentah(), { cabang: CAB, cabangPilihan: [] }))).toBe("Ringkasan-Dashboard_2026-11-01-sd-2026-11-30_Cabang-terpilih.xlsx");
    expect(namaBerkasRingkasan(kartu(mentah(), { cabang: CAB, cabangPilihan: [{ id: CAB, name: "日本語" }] }))).toBe("Ringkasan-Dashboard_2026-11-01-sd-2026-11-30_Cabang.xlsx");
  });

  it("setiap angka Total / Petshop / Klinik sama dengan kartu dan bertipe ANGKA", async () => {
    const s = (await baca(await susunBerkasRingkasan(kartu(), { tanggalUnduh: TGL }))).getWorksheet("Ringkasan")!;
    expect(angka(s, "Jumlah transaksi")).toEqual([18, 10, 8]);
    expect(angka(s, "Omzet")).toEqual([2_300_000, 1_100_000, 1_200_000]);
    expect(angka(s, "Rata-rata nilai transaksi")).toEqual([127778, 110000, 150000]);
    expect(angka(s, "Transaksi atas pemilik (berkartu)")).toEqual([12, 6, 6]);
    expect(angka(s, "Omzet atas pemilik (berkartu)")).toEqual([1_800_000, 700_000, 1_100_000]);
    expect(angka(s, "Transaksi tanpa pemilik / akun tampungan")).toEqual([6, 4, 2]);
    expect(angka(s, "Omzet tanpa pemilik / akun tampungan")).toEqual([500_000, 400_000, 100_000]);
    expect(angka(s, "   di antaranya akun tampungan (CS KAMO PUSAT): transaksi")).toEqual([2, 2, 0]);
    expect(angka(s, "   di antaranya tanpa pemilik sama sekali: transaksi")).toEqual([4, 2, 2]);
    expect(angka(s, "Pelanggan unik")).toEqual([6, 4, 3]);
    expect(angka(s, "Pelanggan baru")).toEqual([2, 1, 1]);
    expect(angka(s, "Pelanggan lama")).toEqual([4, 3, 2]);
    expect(angka(s, "Porsi pelanggan baru")).toEqual([0.33, 0.25, 0.33]);
    expect(angka(s, "Rata-rata belanja per pelanggan")).toEqual([300_000, 175_000, 366_667]);
    expect(angka(s, "Rata-rata transaksi per pelanggan")).toEqual([2, 1.5, 2]);
    expect(nilai(baris(s, "   di antaranya belanja di Petshop dan Klinik").getCell(2))).toBe(1);
    for (const label of ["Jumlah transaksi", "Omzet", "Rata-rata belanja per pelanggan"]) for (const c of [2, 3, 4]) expect(typeof nilai(baris(s, label).getCell(c))).toBe("number");
  });

  it("kunjungan klinik hanya di kolom Klinik; kolom Total/Petshop kosong", async () => {
    const s = (await baca(await susunBerkasRingkasan(kartu(), { tanggalUnduh: TGL }))).getWorksheet("Ringkasan")!;
    expect(angka(s, "Kedatangan klinik")).toEqual([null, null, 4]);
    expect(angka(s, "Kunjungan hewan")).toEqual([null, null, 8]);
    expect(angka(s, "Rata-rata nilai per kedatangan")).toEqual([null, null, 300_000]);
    expect(angka(s, "Invoice per kedatangan")).toEqual([null, null, 2]);
  });

  it("format sel: Rupiah sebagai angka berformat, bilangan #,##0, persen, desimal; bukan teks 'Rp ...'", async () => {
    const s = (await baca(await susunBerkasRingkasan(kartu(), { tanggalUnduh: TGL }))).getWorksheet("Ringkasan")!;
    expect(FORMAT_RUPIAH).toBe('"Rp "#,##0');
    expect(baris(s, "Omzet").getCell(2).numFmt).toBe(FORMAT_RUPIAH);
    expect(baris(s, "Rata-rata belanja per pelanggan").getCell(3).numFmt).toBe(FORMAT_RUPIAH);
    expect(baris(s, "Jumlah transaksi").getCell(2).numFmt).toBe("#,##0");
    expect(baris(s, "Porsi pelanggan baru").getCell(2).numFmt).toBe("0%");
    expect(baris(s, "Rata-rata transaksi per pelanggan").getCell(2).numFmt).toBe("#,##0.0");
    expect(semuaTeks(s).filter((t) => /^Rp\s?[\d.]+$/.test(t))).toEqual([]);
  });

  it("pembagi nol tampil '—' seperti layar, tidak pernah NaN/Infinity", async () => {
    const k = kartu(mentah({ trx: 0, omzet: 0, trx_berpemilik: 0, omzet_berpemilik: 0, trx_tampungan: 0, omzet_tampungan: 0, trx_tanpa_pemilik: 0, omzet_tanpa_pemilik: 0, pelanggan_unik: 0, pelanggan_baru: 0, pelanggan_lama: 0, kunjungan_klinik: 0, kunjungan_hewan: 0, top: [], pelanggan_keduanya: 0, kanal: KANAL_NOL, bagian: { Petshop: cakupanKosong(), Klinik: cakupanKosong() } }), { hariIni: null });
    const s = (await baca(await susunBerkasRingkasan(k, { tanggalUnduh: TGL }))).getWorksheet("Ringkasan")!;
    expect(angka(s, "Rata-rata nilai transaksi")).toEqual(["—", "—", "—"]);
    expect(angka(s, "Rata-rata belanja per pelanggan")).toEqual(["—", "—", "—"]);
    expect(angka(s, "Jumlah transaksi")).toEqual([0, 0, 0]);
    expect(semuaTeks(s)).toContain("Belum ada transaksi pada periode dan cabang ini.");
    expect(semuaTeks(s).some((t) => /NaN|Infinity/.test(t))).toBe(false);
  });

  it("tabel per unit: Kasir (POS), Online, Klinik, Grosir (Faktur Penjualan) dengan transaksi, omzet, rata-rata", async () => {
    const s = (await baca(await susunBerkasRingkasan(kartu(), { tanggalUnduh: TGL }))).getWorksheet("Ringkasan")!;
    const unit = (nama: string) => [2, 3, 4, 5].map((c) => nilai(baris(s, nama).getCell(c)));
    expect(unit("Kasir (POS)")).toEqual([8, 900_000, 112_500, "Petshop"]);
    expect(unit("Online")).toEqual([2, 200_000, 100_000, "Petshop"]);
    expect(unit("Klinik")).toEqual([8, 1_200_000, 150_000, "Klinik"]);
    expect(unit("Grosir (Faktur Penjualan)")).toEqual([0, 0, "—", "Petshop"]);
  });

  it("baris Hari ini ada bila kartu punya hariIni, dan hilang bila tidak", async () => {
    const dengan = (await baca(await susunBerkasRingkasan(kartu(), { tanggalUnduh: TGL }))).getWorksheet("Ringkasan")!;
    const h = (label: string) => nilai(baris(dengan, label).getCell(2));
    expect(nilai(baris(dengan, "Hari ini (2026-11-30)").getCell(2))).toBe("Total gabungan");
    // baris bertanda sama dengan metrik di atas: ambil yang SESUDAH judul "Hari ini"
    let mulai = 0; dengan.eachRow((r, n) => { if (nilai(r.getCell(1)) === "Hari ini (2026-11-30)") mulai = n; });
    const lewat = (label: string) => { for (let n = mulai + 1; n <= dengan.rowCount; n++) if (nilai(dengan.getRow(n).getCell(1)) === label) return nilai(dengan.getRow(n).getCell(2)); return undefined; };
    expect(lewat("Jumlah transaksi")).toBe(3);
    expect(lewat("Omzet")).toBe(450_000);
    expect(lewat("Rata-rata per transaksi")).toBe(150_000);
    expect(lewat("Pelanggan (pemilik)")).toBe(2);
    expect(lewat("   di antaranya Petshop")).toBe(1);
    expect(lewat("   di antaranya Klinik")).toBe(1);
    expect(lewat("Kedatangan klinik")).toBe(1);
    expect(h("Jumlah transaksi")).toBe(18);
    const tanpa = (await baca(await susunBerkasRingkasan(kartu(mentah(), { hariIni: null }), { tanggalUnduh: TGL }))).getWorksheet("Ringkasan")!;
    expect(semuaTeks(tanpa).some((t) => t.startsWith("Hari ini"))).toBe(false);
  });

  it("catatan rekonsiliasi: omzet = pelanggan + tampungan/tanpa pemilik, dan CS KAMO PUSAT, di Ringkasan dan Definisi", async () => {
    const k = kartu();
    expect(kalimatRekonsiliasi(k)).toContain("Omzet Rp 2.300.000 = pelanggan Rp 1.800.000 + tampungan/tanpa pemilik Rp 500.000.");
    expect(kalimatRekonsiliasi(k)).toContain("CS KAMO PUSAT");
    const book = await baca(await susunBerkasRingkasan(k, { tanggalUnduh: TGL }));
    expect(semuaTeks(book.getWorksheet("Ringkasan")!)).toContain(kalimatRekonsiliasi(k));
    const def = semuaTeks(book.getWorksheet("Definisi")!);
    expect(def).toContain(kalimatRekonsiliasi(k));
    expect(def.some((t) => t.includes("Satuan: transaksi = invoice/struk"))).toBe(true);
    expect(def.some((t) => t.includes("Akun tampungan") && t.includes("CS KAMO PUSAT"))).toBe(true);
    expect(def.some((t) => t.includes("Kartu Dashboard lain") || t.includes("kartu Dashboard lain"))).toBe(true);
  });

  it("gaya sama dengan unduhan lain: kepala biru tua tebal, panes beku, lebar kolom", async () => {
    const book = await baca(await susunBerkasRingkasan(kartu(), { tanggalUnduh: TGL }));
    const t = book.getWorksheet("5 Pelanggan Teratas")!;
    expect(t.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
    expect(t.getRow(1).getCell(1).font?.bold).toBe(true);
    expect((t.getRow(1).getCell(1).fill as ExcelJS.FillPattern).fgColor?.argb).toBe("FF17365D");
    expect(t.getColumn(3).width).toBeGreaterThanOrEqual(40);
    expect(book.getWorksheet("Ringkasan")!.getColumn(1).width).toBeGreaterThanOrEqual(50);
    expect(book.getWorksheet("Ringkasan")!.views[0]).toMatchObject({ state: "frozen", xSplit: 1 });
  });
});

describe("5 Pelanggan Teratas", () => {
  it("Total, Petshop, Klinik: nama, transaksi (angka), total belanja (angka Rupiah)", async () => {
    const s = (await baca(await susunBerkasRingkasan(kartu(), { tanggalUnduh: TGL }))).getWorksheet("5 Pelanggan Teratas")!;
    const baru: (string | number | null)[][] = [];
    s.eachRow((r, n) => { if (n > 1 && typeof nilai(r.getCell(2)) === "number") baru.push([1, 2, 3, 4, 5].map((c) => nilai(r.getCell(c)))); });
    expect(baru).toEqual([
      ["Total gabungan", 1, "Ibu Ani", 5, 900_000], ["Total gabungan", 2, "Pak Budi", 3, 450_000],
      ["Petshop", 1, "Pak Budi", 3, 450_000], ["Klinik", 1, "Ibu Ani", 5, 900_000],
    ]);
    const baris1 = s.getRow(2);
    expect(baris1.getCell(5).numFmt).toBe(FORMAT_RUPIAH);
    expect(typeof nilai(baris1.getCell(4))).toBe("number");
  });

  it("kelompok kosong menulis keterangan, bukan baris angka palsu", async () => {
    const k = kartu(mentah({ top: [], bagian: { Petshop: cakupanKosong({ trx: 1 }), Klinik: cakupanKosong({ trx: 1 }) } }));
    const s = (await baca(await susunBerkasRingkasan(k, { tanggalUnduh: TGL }))).getWorksheet("5 Pelanggan Teratas")!;
    expect(semuaTeks(s).filter((t) => t === "Belum ada pelanggan berkartu.")).toHaveLength(3);
  });

  it("rumus berbahaya di nama pelanggan dan cabang diberi awalan ' (bukan rumus), nama biasa tidak diubah", async () => {
    const jahat = ["=HYPERLINK(\"http://x\",\"klik\")", "+1+1", "-2+3", "@SUM(A1)", "\t=1+1", "\r=1", "  =cmd|' /C calc'!A0", "=", "-"];
    const top = [...jahat, "Budi - Toko", "Ani"].slice(0, 11).map((nama, i) => ({ customer_id: `c${i}`, nama, trx: 1, omzet: 1000 }));
    const k = kartu(mentah({ top }), { cabang: CAB, cabangPilihan: [{ id: CAB, name: "=cmd|calc" }] });
    const book = await baca(await susunBerkasRingkasan(k, { tanggalUnduh: TGL }));
    const s = book.getWorksheet("5 Pelanggan Teratas")!;
    const nama: string[] = []; s.eachRow((r, n) => { if (n > 1 && typeof nilai(r.getCell(2)) === "number" && nilai(r.getCell(1)) === "Total gabungan") nama.push(String(nilai(r.getCell(3)))); });
    expect(nama).toHaveLength(11);
    for (const n of nama.slice(0, 9)) expect(n.startsWith("'")).toBe(true);
    expect(nama.slice(9)).toEqual(["Budi - Toko", "Ani"]);
    // tidak ada sel berbentuk rumus di seluruh berkas
    for (const sheet of book.worksheets) sheet.eachRow((r) => r.eachCell((c) => { expect(c.type).not.toBe(ExcelJS.ValueType.Formula); expect(typeof c.value === "object" && c.value !== null && "formula" in c.value).toBe(false); }));
    expect(nilai(baris(book.getWorksheet("Ringkasan")!, "Cabang").getCell(2))).toBe("'=cmd|calc");
  });

  it("nama sangat panjang dipotong di batas aman Excel dan karakter kontrol XML dibuang; berkas tetap terbaca", async () => {
    const panjang = "A".repeat(40_000);
    expect(teksSel(panjang).length).toBe(32_000);
    expect(teksSel("Ani\u0000\u0008\u000bBudi")).toBe("AniBudi");
    expect(teksSel("Ani\tBudi")).toBe("Ani\tBudi");
    const k = kartu(mentah({ top: [{ customer_id: "c1", nama: panjang, trx: 2, omzet: 5 }, { customer_id: "c2", nama: "Ibu\u0000Dewi", trx: 1, omzet: 4 }] }));
    const s = (await baca(await susunBerkasRingkasan(k, { tanggalUnduh: TGL }))).getWorksheet("5 Pelanggan Teratas")!;
    expect(String(nilai(s.getRow(2).getCell(3))).length).toBe(32_000);
    expect(nilai(s.getRow(3).getCell(3))).toBe("IbuDewi");
  });
});

// ── Per Cabang ────────────────────────────────────────────────────────────────────────────────────────────────────────
const mentahCabang = (trx: number, omzet: number, ubah: Record<string, unknown> = {}) => mentah({
  trx, omzet, trx_berpemilik: trx, omzet_berpemilik: omzet, trx_tampungan: 0, omzet_tampungan: 0, trx_tanpa_pemilik: 0, omzet_tanpa_pemilik: 0,
  pelanggan_unik: 2, pelanggan_baru: 1, pelanggan_lama: 1, pelanggan_keduanya: 0, kunjungan_klinik: 0, kunjungan_hewan: 0, top: [],
  kanal: { POS: { trx, omzet }, Online: { trx: 0, omzet: 0 }, Klinik: { trx: 0, omzet: 0 }, Grosir: { trx: 0, omzet: 0 } },
  bagian: { Petshop: cakupanKosong({ trx, omzet, trx_berpemilik: trx, omzet_berpemilik: omzet, pelanggan_unik: 2, pelanggan_baru: 1, pelanggan_lama: 1 }), Klinik: cakupanKosong() },
  ...ubah,
});
const cabang = (id: string, nama: string, m: Record<string, unknown>): RingkasanCabang => ({ id, nama, hasil: bacaRingkasan(m) });
const KOLOM = Object.fromEntries(KOLOM_PER_CABANG.map((k, i) => [k.judul, i + 2])) as Record<string, number>;

describe("sheet Per Cabang (unduhan semua cabang)", () => {
  // total 18 trx / 2.300.000 = Ciawi 10 / 1.100.000 + Cimanggu 8 / 1.200.000 (klinik)
  const dua = [
    cabang(CAB, "Kamo Ciawi", mentahCabang(10, 1_100_000)),
    cabang(CAB2, "Kamo Cimanggu", mentah({
      trx: 8, omzet: 1_200_000, trx_berpemilik: 6, omzet_berpemilik: 1_100_000, trx_tampungan: 0, omzet_tampungan: 0, trx_tanpa_pemilik: 2, omzet_tanpa_pemilik: 100_000,
      pelanggan_unik: 3, pelanggan_baru: 1, pelanggan_lama: 2, kunjungan_klinik: 4, kunjungan_hewan: 8, top: [],
      kanal: { POS: nol(), Online: nol(), Klinik: { trx: 8, omzet: 1_200_000 }, Grosir: nol() },
      bagian: { Petshop: cakupanKosong(), Klinik: cakupanKosong({ trx: 8, omzet: 1_200_000, trx_berpemilik: 6, omzet_berpemilik: 1_100_000, trx_tanpa_pemilik: 2, omzet_tanpa_pemilik: 100_000, pelanggan_unik: 3, pelanggan_baru: 1, pelanggan_lama: 2 }) },
    })),
  ];
  function nol() { return { trx: 0, omzet: 0 }; }
  const bangun = async (per: RingkasanCabang[], k = kartu()) => (await baca(await susunBerkasRingkasan(k, { tanggalUnduh: TGL, perCabang: per }))).getWorksheet("Per Cabang")!;

  it("empat lembar dengan urutan Ringkasan, Per Cabang, 5 Pelanggan Teratas, Definisi; Ringkasan menyebut semua cabang", async () => {
    const book = await baca(await susunBerkasRingkasan(kartu(), { tanggalUnduh: TGL, perCabang: dua }));
    expect(book.worksheets.map((s) => s.name)).toEqual(["Ringkasan", "Per Cabang", "5 Pelanggan Teratas", "Definisi"]);
    expect(String(nilai(baris(book.getWorksheet("Ringkasan")!, "Cabang").getCell(2)))).toContain("Semua cabang");
    expect(semuaTeks(book.getWorksheet("Definisi")!).some((t) => t.includes("TOTAL SEMUA CABANG"))).toBe(true);
  });

  it("satu baris per cabang dengan kolom Transaksi/Omzet/Rata-rata/Pelanggan Total-Petshop-Klinik, baru/lama, kedatangan, tampungan", async () => {
    const s = await bangun(dua);
    expect(nilai(s.getCell("A1"))).toBe("Cabang");
    expect(KOLOM_PER_CABANG.map((k) => k.judul)).toEqual([
      "Transaksi – Total", "Transaksi – Petshop", "Transaksi – Klinik", "Omzet – Total", "Omzet – Petshop", "Omzet – Klinik",
      "Rata-rata per transaksi – Total", "Rata-rata per transaksi – Petshop", "Rata-rata per transaksi – Klinik",
      "Pelanggan unik – Total", "Pelanggan unik – Petshop", "Pelanggan unik – Klinik", "Pelanggan baru", "Pelanggan lama",
      "Rata-rata belanja per pelanggan", "Rata-rata transaksi per pelanggan", "Kedatangan klinik", "Kunjungan hewan", "Rata-rata nilai per kedatangan",
      "Transaksi tanpa pemilik / tampungan", "Omzet tanpa pemilik / tampungan",
    ]);
    KOLOM_PER_CABANG.forEach((k, i) => expect(nilai(s.getRow(1).getCell(i + 2))).toBe(k.judul));
    const ciawi = baris(s, "Kamo Ciawi"); const cim = baris(s, "Kamo Cimanggu");
    const sel = (r: ExcelJS.Row, kolom: string) => nilai(r.getCell(KOLOM[kolom]));
    expect([sel(ciawi, "Transaksi – Total"), sel(ciawi, "Transaksi – Petshop"), sel(ciawi, "Transaksi – Klinik")]).toEqual([10, 10, 0]);
    expect([sel(ciawi, "Omzet – Total"), sel(ciawi, "Omzet – Petshop"), sel(ciawi, "Omzet – Klinik")]).toEqual([1_100_000, 1_100_000, 0]);
    expect([sel(ciawi, "Rata-rata per transaksi – Total"), sel(ciawi, "Rata-rata per transaksi – Klinik")]).toEqual([110_000, "—"]);
    expect([sel(cim, "Transaksi – Total"), sel(cim, "Transaksi – Petshop"), sel(cim, "Transaksi – Klinik")]).toEqual([8, 0, 8]);
    expect([sel(cim, "Pelanggan unik – Total"), sel(cim, "Pelanggan unik – Petshop"), sel(cim, "Pelanggan unik – Klinik")]).toEqual([3, 0, 3]);
    expect([sel(cim, "Pelanggan baru"), sel(cim, "Pelanggan lama")]).toEqual([1, 2]);
    expect(sel(cim, "Rata-rata belanja per pelanggan")).toBe(366_667);
    expect(sel(cim, "Rata-rata transaksi per pelanggan")).toBe(2);
    expect([sel(cim, "Kedatangan klinik"), sel(cim, "Kunjungan hewan"), sel(cim, "Rata-rata nilai per kedatangan")]).toEqual([4, 8, 300_000]);
    expect([sel(cim, "Transaksi tanpa pemilik / tampungan"), sel(cim, "Omzet tanpa pemilik / tampungan")]).toEqual([2, 100_000]);
    for (let c = 2; c <= 4; c++) expect(typeof nilai(ciawi.getCell(c))).toBe("number");
    expect(ciawi.getCell(KOLOM["Omzet – Total"]).numFmt).toBe(FORMAT_RUPIAH);
  });

  it("baris TOTAL SEMUA CABANG = angka kartu (pelanggan unik lintas cabang, bukan jumlah kolom) dan di bawah baris cabang", async () => {
    const s = await bangun(dua);
    const total = baris(s, LABEL_TOTAL_SEMUA);
    expect(total.number).toBeGreaterThan(baris(s, "Kamo Cimanggu").number);
    expect(nilai(total.getCell(KOLOM["Transaksi – Total"]))).toBe(18);
    expect(nilai(total.getCell(KOLOM["Omzet – Total"]))).toBe(2_300_000);
    expect(nilai(total.getCell(KOLOM["Pelanggan unik – Total"]))).toBe(6); // kartu: 6; jumlah kolom cabang: 2 + 3 = 5 (+ lintas cabang)
    expect(total.getCell(1).font?.bold).toBe(true);
    const teks = semuaTeks(s).join("\n");
    expect(teks).toContain("BUKAN jumlah kolom");
    expect(teks).toContain("pemilik yang belanja di 2 cabang dihitung 1");
  });

  it("rekonsiliasi: jumlah baris cabang = total kartu dicetak; tidak ada baris 'Tanpa cabang' bila habis terbagi", async () => {
    const s = await bangun(dua);
    expect(semuaTeks(s).join("\n")).toContain("Rekonsiliasi: jumlah transaksi seluruh baris cabang = 18, total 18; omzet Rp 2.300.000, total Rp 2.300.000.");
    expect(() => baris(s, LABEL_TANPA_CABANG)).toThrow();
    expect(selisihTanpaCabang(kartu().sekarang, dua)).toEqual({ trx: 0, omzet: 0, petshopTrx: 0, petshopOmzet: 0, klinikTrx: 0, klinikOmzet: 0 });
  });

  it("selisih ke total (dokumen tanpa cabang / cabang nonaktif) tampil sebagai baris 'Tanpa cabang' dengan transaksi dan omzet saja", async () => {
    const s = await bangun([dua[0]]); // Cimanggu tidak ada: 8 trx / 1.200.000 klinik jadi selisih
    const r = baris(s, LABEL_TANPA_CABANG);
    expect(nilai(r.getCell(KOLOM["Transaksi – Total"]))).toBe(8);
    expect(nilai(r.getCell(KOLOM["Transaksi – Petshop"]))).toBe(0);
    expect(nilai(r.getCell(KOLOM["Transaksi – Klinik"]))).toBe(8);
    expect(nilai(r.getCell(KOLOM["Omzet – Total"]))).toBe(1_200_000);
    expect(nilai(r.getCell(KOLOM["Rata-rata per transaksi – Total"]))).toBe(150_000);
    expect(nilai(r.getCell(KOLOM["Pelanggan unik – Total"]))).toBeNull();
    expect(baris(s, LABEL_TOTAL_SEMUA).number).toBeGreaterThan(r.number);
    expect(semuaTeks(s).join("\n")).toContain("(termasuk baris Tanpa cabang) = 18, total 18");
    // baris TOTAL tetap angka kartu (bukan jumlah baris cabang yang hanya 10 / Rp 1.100.000)
    const total = baris(s, LABEL_TOTAL_SEMUA);
    expect(nilai(total.getCell(KOLOM["Transaksi – Total"]))).toBe(18);
    expect(nilai(total.getCell(KOLOM["Omzet – Total"]))).toBe(2_300_000);
    expect(nilai(total.getCell(KOLOM["Pelanggan unik – Total"]))).toBe(6);
  });

  it("cabang tanpa transaksi tetap tampil dengan 0 dan '—' pada rata-rata", async () => {
    const kosong = cabang("33333333-3333-4333-8333-333333333333", "Kamo Loji", mentah({ trx: 0, omzet: 0, trx_berpemilik: 0, omzet_berpemilik: 0, trx_tampungan: 0, omzet_tampungan: 0, trx_tanpa_pemilik: 0, omzet_tanpa_pemilik: 0, pelanggan_unik: 0, pelanggan_baru: 0, pelanggan_lama: 0, pelanggan_keduanya: 0, kunjungan_klinik: 0, kunjungan_hewan: 0, top: [], kanal: KANAL_NOL, bagian: { Petshop: cakupanKosong(), Klinik: cakupanKosong() } }));
    const s = await bangun([...dua, kosong]);
    const r = baris(s, "Kamo Loji");
    expect(nilai(r.getCell(KOLOM["Transaksi – Total"]))).toBe(0);
    expect(nilai(r.getCell(KOLOM["Omzet – Total"]))).toBe(0);
    expect(nilai(r.getCell(KOLOM["Rata-rata per transaksi – Total"]))).toBe("—");
  });

  it("nama cabang berawalan rumus diamankan; header dibekukan dan ada filter", async () => {
    const s = await bangun([cabang(CAB, "=1+1", mentahCabang(1, 10)), dua[1]]);
    expect(nilai(s.getRow(2).getCell(1))).toBe("'=1+1");
    expect(s.views[0]).toMatchObject({ state: "frozen", xSplit: 1, ySplit: 1 });
    expect(s.autoFilter).toBeTruthy();
    expect(s.getRow(1).getCell(1).font?.bold).toBe(true);
  });

  it("tanpa perCabang tidak ada lembar Per Cabang", async () => {
    const book = await baca(await susunBerkasRingkasan(kartu(), { tanggalUnduh: TGL }));
    expect(book.getWorksheet("Per Cabang")).toBeUndefined();
  });
});

describe("tipe", () => {
  it("KartuRingkasan lengkap dapat dipakai", () => {
    const k: KartuRingkasan = kartu();
    expect(k && k.galat === undefined).toBe(true);
  });
});
