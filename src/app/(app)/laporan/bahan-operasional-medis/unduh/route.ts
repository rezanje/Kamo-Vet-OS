import ExcelJS from "exceljs";
import { NextResponse } from "next/server";
import { hariIniWib } from "@/lib/bahan-operasional-medis";
import {
  bacaFilterLaporanBom, barisExcelBom, kolomExcelBom, namaBerkasBom, ratakanDokumen, rekonJurnalBom, ringkasBom, saringBaris,
} from "@/lib/bahan-operasional-medis-laporan";
import { muatLaporanBom, siapkanLaporanBom } from "@/lib/bahan-operasional-medis-laporan-server";
import { amankanSel } from "@/lib/laporan-kategori-penjualan";

const BATAS = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const json = (error: string, status: number) => NextResponse.json({ error }, { status, headers: BATAS });

// Murni baca. Kolom dan filter sama dengan layar; HPP satuan / Nilai biaya / cek jurnal TIDAK dikirim untuk peran tanpa hak nilai (Staf, Dokter).
export async function GET(request: Request) {
  let akses;
  try { akses = await siapkanLaporanBom(); } catch { return json("Laporan belum dapat dimuat. Coba lagi.", 500); }
  if (!akses.ok) return akses.alasan === "login" ? json("Sesi tidak ditemukan", 401) : json("Akses laporan tidak diizinkan", 403);
  const { supabase, lihatNilai, branches, setelan } = akses;
  const params = new URL(request.url).searchParams;
  const f = bacaFilterLaporanBom(Object.fromEntries(params), hariIniWib());
  const cabangIds = branches.map((b) => b.id);
  const filter = { ...f, cabang: cabangIds.includes(f.cabang) ? f.cabang : "" };

  let hasil;
  try { hasil = await muatLaporanBom(supabase, filter, cabangIds, lihatNilai, setelan?.beban_code ? [setelan.beban_code] : []); }
  catch { return json("Laporan belum dapat dimuat. Coba lagi.", 500); }
  const semua = ratakanDokumen(hasil.dokumen, new Map(branches.map((b) => [b.id, b.name])), hasil.gudang);
  const baris = saringBaris(semua, filter);
  const ringkas = ringkasBom(baris);
  const lebar = lihatNilai ? [12, 16, 18, 22, 34, 12, 10, 9, 14, 16, 20, 17, 30, 8, 18, 30] : [12, 16, 18, 22, 34, 12, 10, 9, 20, 17, 30, 8, 18, 30];

  const book = new ExcelJS.Workbook();
  const rincian = book.addWorksheet("Rincian", { views: [{ state: "frozen", ySplit: 1 }] });
  const kolom = kolomExcelBom(lihatNilai);
  rincian.addRow(kolom); rincian.getRow(1).font = { bold: true };
  for (const b of baris) rincian.addRow(barisExcelBom(b, lihatNilai));
  lebar.forEach((w, i) => { rincian.getColumn(i + 1).width = w; });
  rincian.getColumn(7).numFmt = "#,##0.0000";
  if (lihatNilai) { rincian.getColumn(9).numFmt = "#,##0.00"; rincian.getColumn(10).numFmt = "#,##0.00"; }
  rincian.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: kolom.length } };

  const rekapBarang = book.addWorksheet("Rekap per barang", { views: [{ state: "frozen", ySplit: 1 }] });
  rekapBarang.addRow(["Barang", "Kode", "Jumlah (satuan dasar)", "Satuan", ...(lihatNilai ? ["Nilai biaya (Rp)"] : [])]); rekapBarang.getRow(1).font = { bold: true };
  for (const b of ringkas.perBarang) rekapBarang.addRow([amankanSel(b.barang), amankanSel(b.kode ?? ""), b.qty, amankanSel(b.satuan), ...(lihatNilai ? [b.nilai] : [])]);
  rekapBarang.addRow(["Total", "", "", "", ...(lihatNilai ? [ringkas.totalNilai] : [])]).font = { bold: true };
  [34, 14, 20, 10, 18].forEach((w, i) => { rekapBarang.getColumn(i + 1).width = w; });
  if (lihatNilai) rekapBarang.getColumn(5).numFmt = "#,##0.00";

  const rekapCabang = book.addWorksheet("Rekap per cabang", { views: [{ state: "frozen", ySplit: 1 }] });
  rekapCabang.addRow(["Cabang", "Dokumen", "Baris", ...(lihatNilai ? ["Nilai biaya (Rp)"] : [])]); rekapCabang.getRow(1).font = { bold: true };
  for (const c of ringkas.perCabang) rekapCabang.addRow([amankanSel(c.cabang), c.dokumen, c.baris, ...(lihatNilai ? [c.nilai] : [])]);
  rekapCabang.addRow(["Total", ringkas.jumlahDokumen, ringkas.jumlahBaris, ...(lihatNilai ? [ringkas.totalNilai] : [])]).font = { bold: true };
  [28, 12, 10, 18].forEach((w, i) => { rekapCabang.getColumn(i + 1).width = w; });
  if (lihatNilai) rekapCabang.getColumn(4).numFmt = "#,##0.00";

  const info = book.addWorksheet("Ringkasan");
  const rows: (string | number)[][] = [
    ["Bahan Operasional Medis"], ["Dari tanggal pakai", filter.dari], ["Sampai tanggal pakai", filter.sampai],
    ["Cabang", filter.cabang ? (branches.find((b) => b.id === filter.cabang)?.name ?? filter.cabang) : "Semua cabang"],
    ["Gudang", filter.gudang ? (hasil.gudang.get(filter.gudang) ?? filter.gudang) : "Semua gudang"],
    ["Barang", filter.barang ? (semua.find((b) => b.item_id === filter.barang)?.barang ?? filter.barang) : "Semua barang"],
    ["Pembuat", filter.pembuat ? (semua.find((b) => b.dibuat_oleh === filter.pembuat)?.pembuat ?? filter.pembuat) : "Semua pembuat"],
    ["Status", { aktif: "Aktif saja", batal: "Batal saja", semua: "Aktif + batal" }[filter.status]],
    ["Dokumen aktif", ringkas.jumlahDokumen], ["Baris barang aktif", ringkas.jumlahBaris], ["Dokumen batal (tidak masuk total)", ringkas.dokumenBatal],
  ];
  if (lihatNilai) {
    rows.push(["Total nilai biaya aktif (Rp)", ringkas.totalNilai], ["Nilai dokumen batal (Rp, tidak masuk total)", ringkas.nilaiBatal], []);
    if (hasil.jurnal) {
      const r = rekonJurnalBom({ dokumen: hasil.dokumen, jurnal: hasil.jurnal });
      rows.push(
        ["Cek jurnal (periode + cabang; filter gudang/barang/pembuat/status tidak ikut)"],
        ["Nilai dokumen periode, aktif + batal (Rp)", r.nilaiDokumen], ["Jurnal Dr akun beban (Rp)", r.jurnalDebet], ["Selisih dokumen - jurnal (Rp)", r.selisih],
        ["Pembalikan pembatalan, jurnal Kr (Rp)", r.jurnalPembalikan], ["Beban bersih menurut jurnal (Rp)", r.jurnalBersih], ["Total nilai laporan aktif (Rp)", r.nilaiAktif],
        ["Selisih bersih laporan - jurnal (Rp)", r.selisihBersih], ["Jurnal lain ke akun yang sama (Rp)", r.jurnalLain],
      );
    } else rows.push(["Cek jurnal", hasil.galatJurnal || "Tidak tersedia"]);
  }
  info.addRows(rows.map((r) => r.map((v) => (typeof v === "string" ? amankanSel(v) : v))));
  info.getColumn(1).width = 52; info.getColumn(2).width = 24;

  const buffer = await book.xlsx.writeBuffer();
  return new NextResponse(new Uint8Array(buffer), { headers: {
    ...BATAS,
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename="${namaBerkasBom(filter.dari, filter.sampai)}"`,
  } });
}
