import ExcelJS from "exceljs";
import { NextResponse } from "next/server";
import { KOLOM_EXCEL, KETERANGAN_RIWAYAT, TAB_FOLLOWUP, bacaFilter } from "@/lib/marketing-followup";
import { MarketingError, barisExcelFollowUp, muatDaftarMarketing, periksaAksesMarketing } from "@/lib/marketing-followup-server";
import { amankanSel } from "@/lib/laporan-kategori-penjualan";
import { KOLOM_EXCEL_PIPELINE, TAB_PIPELINE, TAHAP_PAPAN, TAHAP_TUTUP, bacaFilterPipeline, labelTahap } from "@/lib/marketing-pipeline";
import { barisExcelPipeline, muatPapan } from "@/lib/marketing-pipeline-server";
import { TIPE_XLSX, teksSel } from "@/lib/ringkasan-transaksi-excel";
import { createClient } from "@/lib/supabase/server";

// Unduh Excel daftar yang sedang disaring; ?tab=pipeline = Excel Pipeline CRM (tanpa nomor HP) (hanya OWNER dan ADMIN yang punya akses halamannya). Maks. 500 baris per cabang.
export async function GET(request: Request) {
  const supabase = await createClient();
  const akses = await periksaAksesMarketing(supabase);
  if (!akses.ok || !akses.bolehUnduh) return NextResponse.json({ error: "Unduhan tidak diizinkan" }, { status: 403 });
  const params = Object.fromEntries(new URL(request.url).searchParams);
  if (params.tab === TAB_PIPELINE) return unduhPipeline(supabase, params);
  const filter = bacaFilter(params);
  let data;
  try { data = await muatDaftarMarketing(supabase, filter, { limit: 500 }); }
  catch (e) { return NextResponse.json({ error: e instanceof MarketingError ? e.message : "Daftar belum dapat dimuat." }, { status: 500 }); }

  const tab = TAB_FOLLOWUP.find(t => t.id === filter.tab)!;
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(tab.label.slice(0, 31), { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.addRow([...KOLOM_EXCEL]);
  sheet.getRow(1).font = { bold: true };
  for (const b of data.baris) sheet.addRow(barisExcelFollowUp(b));
  [24, 24, 22, 16, 14, 12, 8, 16, 10, 40, 22, 16, 30, 18].forEach((lebar, i) => { sheet.getColumn(i + 1).width = lebar; });
  sheet.getColumn(8).numFmt = "#,##0";
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: KOLOM_EXCEL.length } };
  const info: (string | number)[][] = [
    ["Follow up pelanggan: " + tab.label], ["Tanggal data", data.hari_ini], ["Jumlah baris", data.baris.length], ["Total sesuai saringan", data.total],
    ["Status", filter.status], ["Tanpa nomor HP sah (tidak ikut)", data.tanpa_nomor],
    ["Keterangan", KETERANGAN_RIWAYAT], ["Catatan", "Berisi nomor HP pelanggan (data pribadi): jangan dibagikan di luar tim marketing."],
  ];
  book.addWorksheet("Keterangan").addRows(info.map(r => r.map(amankanSel)));
  const buffer = await book.xlsx.writeBuffer();
  return new NextResponse(new Uint8Array(buffer), { headers: {
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename="follow-up-${filter.tab}-${data.hari_ini}.xlsx"`,
  } });
}

const HEADER = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

/** Excel Pipeline CRM: kartu sesuai saringan (maks. 500 per tahap). Angka dibaca ulang di server dengan sesi pengguna; TIDAK ada nomor HP. */
async function unduhPipeline(supabase: Awaited<ReturnType<typeof createClient>>, params: Record<string, string>) {
  const filter = bacaFilterPipeline(params);
  let papan;
  try { papan = await muatPapan(supabase, filter, { limit: 500 }); }
  catch (e) { return NextResponse.json({ error: e instanceof MarketingError ? e.message : "Pipeline belum dapat dimuat." }, { status: 500, headers: HEADER }); }
  const urut = [...TAHAP_PAPAN.filter(t => t.id !== "Baru").map(t => t.id), ...TAHAP_TUTUP.map(t => t.id)] as string[];
  const baris = [...papan.baris].sort((a, b) => urut.indexOf(a.tahap) - urut.indexOf(b.tahap));
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Pipeline", { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.addRow([...KOLOM_EXCEL_PIPELINE]);
  sheet.getRow(1).font = { bold: true };
  for (const b of baris) sheet.addRow(barisExcelPipeline(b));
  [14, 26, 22, 22, 18, 20, 11, 14, 14, 12, 14, 14, 14, 18, 10, 40].forEach((lebar, i) => { sheet.getColumn(i + 1).width = lebar; });
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: KOLOM_EXCEL_PIPELINE.length } };
  const info: (string | number)[][] = [
    ["Pipeline CRM"], ["Tanggal data", papan.hari_ini], ["Jumlah baris", baris.length], ["Total pelanggan sesuai saringan", papan.total], ["Terlambat", papan.terlambat], ["Tindak lanjut hari ini", papan.hari_ini_n],
    ...urut.map(t => [`Jumlah ${labelTahap(t)}`, papan.tahap[t as keyof typeof papan.tahap]]),
    ["Jendela Datang", `${filter.hari} hari sesudah kontak pertama`], ["Aturan Datang", "Transaksi pertama pelanggan yang sama (klinik, petshop, grosir; tidak dibatalkan) sesudah kontak pertama dan paling lambat sekian hari sesudahnya."],
    ["Catatan", "Berkas ini TIDAK memuat nomor HP. Isi pribadi pelanggan: jangan dibagikan di luar tim marketing."],
  ];
  book.addWorksheet("Keterangan").addRows(info.map(r => r.map(v => (typeof v === "string" ? teksSel(v) : v))));
  const buffer = await book.xlsx.writeBuffer();
  return new NextResponse(new Uint8Array(buffer), { headers: { ...HEADER, "Content-Type": TIPE_XLSX, "Content-Disposition": `attachment; filename="pipeline-crm-${papan.hari_ini}.xlsx"` } });
}
