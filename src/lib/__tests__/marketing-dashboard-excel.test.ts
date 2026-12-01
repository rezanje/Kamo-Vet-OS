import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { bacaHasilFollowUp, bacaPelanggan, bacaPromo, bacaTerlaris } from "../marketing-dashboard";
import { berkasHasil, berkasPelanggan, berkasPromo, berkasTerlaris, namaBerkasMarketing } from "../marketing-dashboard-excel";
import { hasilMentah, metrikMentah, pelangganMentah, promoMentah, terlarisMentah } from "./fixtures/marketing-mentah";

const utama = { dari: "2026-11-01", sampai: "2026-11-30", label: "Bulan ini" };
const konteks = (uang = true, cabang = "") => ({ utama, cabang, tanggalUnduh: "2026-12-01 10:00 WIB", uang });
async function buka(bytes: Uint8Array) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(bytes) as unknown as ExcelJS.Buffer);
  return wb;
}
const semuaTeks = (wb: ExcelJS.Workbook) => {
  const t: string[] = [];
  wb.eachSheet((s) => s.eachRow((r) => r.eachCell((c) => t.push(String(c.value ?? "")))));
  return t.join("\n");
};
const kepala = (wb: ExcelJS.Workbook, sheet: string) => {
  const s = wb.getWorksheet(sheet)!;
  let hasil: string[] = [];
  s.eachRow((r) => { const v = (r.values as unknown[]).slice(1).map(String); if (hasil.length === 0 && v.length >= 3 && r.getCell(1).fill && (r.getCell(1).fill as ExcelJS.FillPattern).fgColor?.argb === "FF17365D") hasil = v; });
  return hasil;
};

const detailKontak = (u: Record<string, unknown> = {}) => ({ customer_id: "c1", nama: "Ani", tgl_kontak: "2026-11-02", jenis: "lama_tidak_balik", hasil: "Tertarik", cabang: "Kamo Ciawi", staf: "Siti", jumlah_kontak: 2, matang: true, kembali: true,
  tgl_transaksi: "2026-11-05", bagian: "Klinik", jenis_transaksi: ["vaksin", "berobat"], nilai: 350_000, ...u });

describe("Excel: Hasil Follow Up", () => {
  const h = () => bacaHasilFollowUp(hasilMentah({ detail_kontak: [detailKontak(), detailKontak({ customer_id: "c2", nama: "=HYPERLINK(\"x\")", hasil: "Nomor salah", kembali: false, matang: false, jenis_transaksi: [], nilai: null, tgl_transaksi: null })],
    detail_klinik: [{ customer_id: "c3", nama: "Budi", jenis: "Kontrol", tgl_jadwal: "2026-11-10", status: "Terkirim", diingatkan: true, jumlah_jadwal: 1, cabang: "Kamo Ciawi", matang: true, kembali: true, tgl_transaksi: "2026-11-11", bagian: "Klinik", jenis_transaksi: ["berobat"], nilai: 200_000 }] }))!;
  it("sheet Funnel, Funnel Klinik, Detail Kontak, Detail Klinik, Definisi; angka tertulis sebagai ANGKA", async () => {
    const wb = await buka(await berkasHasil(h(), konteks()));
    expect(wb.worksheets.map((s) => s.name)).toEqual(["Funnel", "Funnel Klinik", "Detail Kontak", "Detail Klinik", "Definisi"]);
    const fun = wb.getWorksheet("Funnel")!;
    let baris: ExcelJS.Row | undefined;
    fun.eachRow((r) => { if (r.getCell(1).value === "SEMUA") baris = r; });
    expect(baris).toBeDefined();
    const vals = (baris!.values as unknown[]).slice(1);
    expect(vals[1]).toBe(10); expect(typeof vals[1]).toBe("number");
    expect(vals[3]).toBe(6); expect(vals[4]).toBeCloseTo(0.6);
    expect(vals[14]).toBe(4); expect(vals[15]).toBeCloseTo(0.5);
    expect(vals[17]).toBe(1_000_000);
  });
  it("memuat baris pembanding (lama tidak balik, tidak dihubungi) dengan angkanya", async () => {
    const t = semuaTeks(await buka(await berkasHasil(h(), konteks())));
    expect(t).toMatch(/Pembanding \(lama tidak balik, tidak dihubungi\)\n20 dari 200 kembali dalam 14 hari/);
  });
  it("memuat tahap booking 'BELUM TERBACA' bila tabel booking kosong dan label korelasi", async () => {
    const t = semuaTeks(await buka(await berkasHasil(h(), konteks())));
    expect(t).toMatch(/BELUM TERBACA/);
    expect(t).toMatch(/KORELASI, bukan bukti sebab-akibat/);
  });
  it("detail per pelanggan: tanggal kontak, hasil, status, tanggal transaksi, jenis, nilai; TANPA nomor HP", async () => {
    const wb = await buka(await berkasHasil(h(), konteks()));
    const t = semuaTeks(wb);
    expect(t).toMatch(/Tanggal kontak/); expect(t).toMatch(/Tanggal transaksi/); expect(t).toMatch(/Vaksin, Berobat/);
    expect(t).toMatch(/Belum matang/); expect(t).toMatch(/Datang/);
    expect(t).not.toMatch(/0812|\+62|628\d{6}/);
  });
  it("teks yang diawali rumus tidak menjadi rumus", async () => {
    const wb = await buka(await berkasHasil(h(), konteks()));
    let rumus = false;
    wb.eachSheet((s) => s.eachRow((r) => r.eachCell((c) => { if (c.type === ExcelJS.ValueType.Formula) rumus = true; })));
    expect(rumus).toBe(false);
  });
  it("peran tanpa uang: tidak ada kolom Rp sama sekali", async () => {
    const h2 = bacaHasilFollowUp(hasilMentah({ lihat_omzet: false, detail_kontak: [detailKontak({ nilai: null })], kontak: { ...hasilMentah().kontak, total: metrikMentah("total", { omzet: null, jenis_transaksi: { vaksin: { pelanggan: 1, omzet: null } } }) } }))!;
    const wb = await buka(await berkasHasil(h2, konteks(false)));
    expect(semuaTeks(wb)).not.toMatch(/\(Rp\)/);
    expect(kepala(wb, "Funnel").some((x) => /Rp/.test(x))).toBe(false);
  });
  it("kontak kosong: berkas tetap sah, persen tampil sebagai —", async () => {
    const kosong = bacaHasilFollowUp(hasilMentah({ kontak: { ...hasilMentah().kontak, total: metrikMentah("total", { unik: 0, kontak: 0, menjawab: 0, matang: 0, belum_matang: 0, matang_menjawab: 0, kembali: 0, omzet: 0, jenis_transaksi: {} }), per_jenis: [], per_cabang: [], per_staf: [] } }))!;
    const wb = await buka(await berkasHasil(kosong, konteks()));
    const t = semuaTeks(wb);
    expect(t).toMatch(/—/); expect(t).not.toMatch(/NaN|Infinity|undefined/);
  });
});

describe("Excel: promo, pelanggan, terlaris", () => {
  it("promo: sheet Ringkasan/Promo/Voucher/Kampanye/Definisi dan angka numerik", async () => {
    const wb = await buka(await berkasPromo(bacaPromo(promoMentah())!, konteks()));
    expect(wb.worksheets.map((s) => s.name)).toEqual(["Ringkasan", "Promo", "Voucher", "Kampanye", "Definisi"]);
    const s = wb.getWorksheet("Promo")!;
    let ada = false;
    s.eachRow((r) => { if (r.getCell(1).value === "Diskon Natal") { ada = true; expect(r.getCell(4).value).toBe(10); expect(r.getCell(6).value).toBe(1_000_000); } });
    expect(ada).toBe(true);
  });
  it("promo tanpa uang: tidak ada kolom Rp", async () => {
    const wb = await buka(await berkasPromo(bacaPromo(promoMentah({ lihat_omzet: false }))!, konteks(false)));
    expect(semuaTeks(wb)).not.toMatch(/\(Rp\)/);
  });
  it("pelanggan: Ringkasan, Tren, rincian dan Definisi", async () => {
    const aktif = bacaPelanggan(pelangganMentah({ detail_jenis: "aktif", detail_total: 1, detail: [{ customer_id: "c", nama: "Budi", trx: 2, omzet: 100, pertama: "2026-11-01", terakhir: "2026-11-09", cabang: "Kamo Ciawi", hari_diam: 21 }] }))!;
    const wb = await buka(await berkasPelanggan([aktif], konteks()));
    expect(wb.worksheets.map((s) => s.name)).toEqual(["Ringkasan", "Tren", "Aktif", "Definisi"]);
    const t = semuaTeks(wb);
    expect(t).toMatch(/Retensi/); expect(t).toMatch(/Budi/);
  });
  it("pelanggan tanpa uang: rupiah hilang", async () => {
    const p = bacaPelanggan(pelangganMentah({ lihat_omzet: false, omzet: null, tren: [{ t: "2026-11-01", aktif: 1, baru: 1, trx: 1, omzet: null }] }))!;
    expect(semuaTeks(await buka(await berkasPelanggan([p], konteks(false))))).not.toMatch(/\(Rp\)/);
  });
  it("terlaris: tiga bagian", async () => {
    const wb = await buka(await berkasTerlaris(bacaTerlaris(terlarisMentah())!, konteks()));
    expect(wb.worksheets.map((s) => s.name)).toEqual(["Ringkasan", "Semua", "Petshop", "Klinik", "Definisi"]);
    expect(semuaTeks(wb)).toMatch(/Whiskas 1kg/);
  });
});

describe("namaBerkasMarketing", () => {
  it("aman untuk nama berkas", () => {
    expect(namaBerkasMarketing("hasil", utama, "Kamo Ciawi/../x")).toMatch(/^Marketing-Hasil-Follow-Up_2026-11-01-sd-2026-11-30_[A-Za-z0-9-]+\.xlsx$/);
    expect(namaBerkasMarketing("promo", { dari: "2026-11-01", sampai: "2026-11-01" }, "")).toBe("Marketing-Promo-Voucher_2026-11-01_Semua-cabang.xlsx");
  });
});
