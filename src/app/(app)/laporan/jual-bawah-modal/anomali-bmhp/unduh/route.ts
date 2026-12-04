import ExcelJS from "exceljs";
import { NextResponse } from "next/server";
import {
  barisExcelAnomali, barisExcelItem, barisExcelKomponen, bacaFilterAnomali, KETERANGAN_PENANDA, KOLOM_ANOMALI_BMHP, KOLOM_ITEM_BMHP, KOLOM_KOMPONEN_BMHP,
  OPSI_URUTAN_BMHP, ringkasAnomali, ringkasPerItem, type RingkasanKelompok,
} from "@/lib/anomali-bmhp";
import { muatAnomaliBmhp, periksaAksesAnomaliBmhp } from "@/lib/anomali-bmhp-server";
import { rentangBawahModal } from "@/lib/jual-bawah-modal-server";
import { amankanSel } from "@/lib/laporan-kategori-penjualan";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const supabase = await createClient();
  if (!(await periksaAksesAnomaliBmhp(supabase))) return NextResponse.json({ error: "Akses laporan tidak diizinkan" }, { status: 403 });
  const params = new URL(request.url).searchParams;
  const { dari, sampai } = rentangBawahModal({ dari: params.get("dari"), sampai: params.get("sampai") });
  const cabangMentah = (params.get("cabang") ?? "").trim();
  const cabang = /^[0-9a-f-]{36}$/i.test(cabangMentah) ? cabangMentah : "";
  const filter = bacaFilterAnomali({
    min: params.get("min"), vaksin: params.get("vaksin"), kelompok: params.get("kelompok"), cari: params.get("cari"), dokter: params.get("dokter"), urut: params.get("urut"),
  });
  let hasil;
  try { hasil = await muatAnomaliBmhp(supabase, dari, sampai, cabang, filter); }
  catch (e) {
    const pesan = e instanceof Error && e.message.startsWith("Rentang tanggal") ? e.message : "Laporan belum dapat dimuat. Coba lagi.";
    return NextResponse.json({ error: pesan }, { status: pesan.startsWith("Rentang") ? 400 : 500 });
  }
  const { baris, totalBarisBmhp } = hasil;
  const ringkas = ringkasAnomali(baris);

  const book = new ExcelJS.Workbook();
  // Lembar 1: rata, satu baris per KOMPONEN (induk diulang). Lembar 2: satu baris per baris nota (+ "Hasil cek dokter"). Lembar 3: per item.
  const rata = book.addWorksheet("Rincian BMHP", { views: [{ state: "frozen", ySplit: 1 }] });
  rata.addRow([...KOLOM_KOMPONEN_BMHP]);
  rata.getRow(1).font = { bold: true };
  for (const b of baris) for (const r of barisExcelKomponen(b)) rata.addRow(r);
  [12, 18, 18, 34, 24, 8, 14, 14, 14, 8, 34, 10, 10, 14, 10].forEach((lebar, i) => { rata.getColumn(i + 1).width = lebar; });
  [7, 8, 9, 14].forEach((n) => { rata.getColumn(n).numFmt = "#,##0.00"; });
  rata.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: KOLOM_KOMPONEN_BMHP.length } };

  const sheet = book.addWorksheet("Per baris nota", { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.addRow([...KOLOM_ANOMALI_BMHP]);
  sheet.getRow(1).font = { bold: true };
  for (const b of baris) sheet.addRow(barisExcelAnomali(b));
  [12, 18, 18, 34, 6, 14, 14, 14, 8, 16, 24, 28, 10, 50, 70, 30].forEach((lebar, i) => { sheet.getColumn(i + 1).width = lebar; });
  [6, 7, 8, 10].forEach((n) => { sheet.getColumn(n).numFmt = "#,##0.00"; });
  sheet.getColumn(15).alignment = { wrapText: true, vertical: "top" };
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: KOLOM_ANOMALI_BMHP.length } };

  const lembarItem = book.addWorksheet("Per item", { views: [{ state: "frozen", ySplit: 1 }] });
  lembarItem.addRow([...KOLOM_ITEM_BMHP]);
  lembarItem.getRow(1).font = { bold: true };
  for (const r of ringkasPerItem(baris, filter.urut)) lembarItem.addRow(barisExcelItem(r));
  [34, 10, 14, 16, 14, 14, 12, 12, 12, 14, 80].forEach((lebar, i) => { lembarItem.getColumn(i + 1).width = lebar; });
  [3, 4, 5, 6].forEach((n) => { lembarItem.getColumn(n).numFmt = "#,##0.00"; });
  lembarItem.getColumn(11).alignment = { wrapText: true, vertical: "top" };

  const rangkum = book.addWorksheet("Ringkasan");
  const info: (string | number)[][] = [
    ["Rincian BMHP"], ["Dari", dari], ["Sampai", sampai], ["Cabang", cabang || "Semua cabang"],
    ["Minimal % HPP", filter.persenMin === 0 ? "Semua" : filter.persenMin], ["Sertakan vaksin", filter.denganVaksin ? "Ya" : "Tidak"],
    ["Cari item", filter.cari || "(semua)"], ["Dokter", filter.dokter || "(semua)"], ["Urutan", OPSI_URUTAN_BMHP.find((o) => o.nilai === filter.urut)?.label ?? filter.urut],
    ["Kelompok", filter.kelompok === "rugi" ? "Hanya HPP >= harga" : "Semua baris"],
    ["Jumlah baris nota", ringkas.baris], ["Jumlah baris komponen (lembar Rincian BMHP)", baris.reduce((n, b) => n + b.komponen.length, 0)], ["Total jual (Rp)", ringkas.totalJual], ["Total HPP BMHP (Rp)", ringkas.totalHpp],
    ["% HPP rata-rata (total HPP / total jual)", ringkas.persenRata], ["Semua baris BMHP pada periode (sebelum filter)", totalBarisBmhp],
    ["Keterangan", `% HPP = HPP baris / (qty x harga satuan, sebelum diskon). ${KETERANGAN_PENANDA}`], [],
  ];
  const tambahTabel = (judul: string, kolom: string, daftar: RingkasanKelompok[]) => {
    info.push([judul], [kolom, "Baris", "Total jual (Rp)", "Total HPP (Rp)", "% HPP"]);
    for (const k of daftar) info.push([k.nama, k.baris, k.totalJual, k.totalHpp, k.persen]);
    info.push([]);
  };
  tambahTabel("Per cabang (10 teratas)", "Cabang", ringkas.perCabang);
  tambahTabel("Per dokter pelaksana (10 teratas)", "Dokter", ringkas.perDokter);
  tambahTabel("Per item (10 teratas)", "Item", ringkas.perItem);
  rangkum.addRows(info.map((r) => r.map((v) => (typeof v === "string" ? amankanSel(v) : v))));
  rangkum.getColumn(1).width = 44; [2, 3, 4, 5].forEach((n) => { rangkum.getColumn(n).width = 18; });

  const buffer = await book.xlsx.writeBuffer();
  return new NextResponse(new Uint8Array(buffer), { headers: {
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename="rincian-bmhp-${dari}-${sampai}.xlsx"`,
  } });
}
