// Unduhan Excel Insentif Dokter: dibentuk di server dari data & saringan yang SAMA dengan halaman (data.ts),
// jadi angka berkas = angka layar = angka cetak. Hanya OWNER/FINANCE (lihat akses.ts).
import ExcelJS from "exceljs";
import { NextResponse } from "next/server";
import { amankanSel } from "@/lib/laporan-kategori-penjualan";
import {
  CATATAN_OMSET_VXYZ, KOLOM_ANGKA_EXCEL_INSENTIF, KOLOM_EXCEL_INSENTIF, LABEL_TAMPIL, susunBarisExcelInsentif,
} from "@/lib/insentif-dokter";
import { periksaAksesInsentifDokter } from "../akses";
import { bacaInsentif, type ParamInsentif } from "../data";

const HEADERS = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

export async function GET(request: Request) {
  const akses = await periksaAksesInsentifDokter();
  if (!akses.ok) return NextResponse.json({ error: akses.pesan }, { status: akses.status });
  const params = new URL(request.url).searchParams;
  const sp: ParamInsentif = Object.fromEntries(
    ["dari", "sampai", "cabang_id", "dokter", "tampilkan"].map((k) => [k, (params.get(k) ?? "").slice(0, 120)]),
  );
  const d = await bacaInsentif(sp, true);
  if (d.pesanError || !d.hasil) return NextResponse.json({ error: d.pesanError || "Laporan belum bisa dibaca." }, { status: 400 });
  const { hasil } = d;
  const p = hasil.peringatan;

  const filter: (string | number)[][] = [
    ["Insentif Dokter"],
    ["Dari tanggal WIB", d.dari],
    ["Sampai tanggal WIB", d.sampai],
    ["Cabang", d.cabangNama],
    ["Dokter", d.dokterNama],
    ["Tampilkan", LABEL_TAMPIL[d.tampilkan]],
    ["Dokter pada rincian", hasil.dokter.length],
    ["Total insentif semua dokter (kelompok Ada insentif)", hasil.totalSemua],
    ["Catatan omset V/X/Y/Z", CATATAN_OMSET_VXYZ],
    ["Keterangan", "V/X/Y/Z = persen x omset dokter per cabang (netto penjualan peran Dokter ditambah isian Penjual tanpa pelaksana, ditandai \"Dihitung dari isian Penjual\" pada Alasan). A/B = nominal tetap per item x qty (baris tanpa pelaksana yang hanya punya isian Penjual ikut dihitung untuk dokter A/B itu, ditandai \"Dihitung dari isian Penjual\" pada Alasan). Baris dibulatkan ke rupiah. Total insentif hanya dari kelompok Ada insentif. Kolom Status insentif memuat alasan tiap baris."],
  ];
  const peringatan: (string | number)[][] = [
    ["Jenis", "Keterangan", "Jumlah / nilai"],
    ...p.dokterTidakCocok.map((x): (string | number)[] => ["Dokter pada daftar tidak ketemu di karyawan", `${x.nama} (kategori ${x.kategori})`, ""]),
    ...p.dokterGanda.map((x): (string | number)[] => ["Nama dokter cocok dengan >1 karyawan", x.nama, x.jumlah]),
    ...p.tanpaKategori.map((x): (string | number)[] => ["Karyawan dokter dengan penjualan tanpa kategori", x.nama, x.netto]),
    ...p.itemTidakDiDaftar.map((x): (string | number)[] => ["Item bernilai tidak ada di daftar nominal A/B", `${x.item}${x.mirip ? ` (mirip: ${x.mirip})` : ""} — qty ${x.qty}, ${x.baris} baris`, x.netto]),
    ...(p.refundPaketTanpaQty ? [["Refund paket tanpa qty (A/B), cek manual", "", p.refundPaketTanpaQty] as (string | number)[]] : []),
    ...[...p.namaItemKembarDiDaftar, ...p.namaDokterKembarDiDaftar].map((x): (string | number)[] => ["Nama kembar di daftar sumber", x, ""]),
    ...p.aliasBermasalah.map((x): (string | number)[] => ["Alias nama item tidak berlaku", `${x.sistem} → ${x.daftar}`, x.masalah]),
  ];

  const book = new ExcelJS.Workbook();
  const sf = book.addWorksheet("Filter");
  sf.addRows(filter.map((row) => row.map(amankanSel)));
  sf.getColumn(1).width = 44; sf.getColumn(2).width = 70;
  const sr = book.addWorksheet("Rincian insentif", { views: [{ state: "frozen", ySplit: 1 }] });
  sr.addRow([...KOLOM_EXCEL_INSENTIF]);
  sr.getRow(1).font = { bold: true };
  sr.addRows(susunBarisExcelInsentif(hasil, d.tampilkan).map((row) => row.map(amankanSel)));
  KOLOM_EXCEL_INSENTIF.forEach((kolom, index) => {
    const angka = KOLOM_ANGKA_EXCEL_INSENTIF.includes(kolom);
    sr.getColumn(index + 1).width = angka ? 16 : kolom === "Item" || kolom === "Alasan" ? 44 : 24;
    if (kolom === "Persen") sr.getColumn(index + 1).numFmt = "0.00%";
    else if (angka) sr.getColumn(index + 1).numFmt = "#,##0.##";
  });
  sr.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: KOLOM_EXCEL_INSENTIF.length } };
  const sp2 = book.addWorksheet("Peringatan data");
  sp2.addRows(peringatan.map((row) => row.map(amankanSel)));
  sp2.getRow(1).font = { bold: true };
  sp2.getColumn(1).width = 46; sp2.getColumn(2).width = 80; sp2.getColumn(3).width = 18;

  const buffer = await book.xlsx.writeBuffer();
  return new NextResponse(new Uint8Array(buffer), { headers: { ...HEADERS,
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename="insentif-dokter-${d.dari}-${d.sampai}.xlsx"`,
  } });
}
