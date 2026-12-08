import ExcelJS from "exceljs";
import { createClient } from "@/lib/supabase/server";
import { reportCsv } from "@/lib/csv-report";
import { amankanSel } from "@/lib/laporan-kategori-penjualan";
import { KOLOM_EXCEL, KOLOM_EXCEL_ANGKA, argumenRpc, bacaFilterSegmen, bacaJawabanSegmen, barisExcel, pesanGalatSegmen, ringkasSaringan } from "@/lib/grooming-loyalti-segmen";

// Unduhan Excel/CSV Segmen Grooming. Dibentuk di server dari jawaban RPC `loyalti_grooming_segmen` (p_ekspor) dengan saringan yang sama dengan layar; tidak mempercayai angka dari browser.
// Hak diputuskan DATABASE: hanya Owner/Admin/Admin Umum (Finance dan peran lain 403 tanpa berkas dan tanpa data). Berkas memuat nomor HP LENGKAP (data pribadi). Sel teks diamankan dari rumus; hanya membaca.
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
type Sel = string | number;

export async function GET(request: Request) {
  try {
    const q = new URL(request.url).searchParams;
    const format = q.get("format");
    if (format !== "csv" && format !== "xlsx") return Response.json({ error: "Format unduhan tidak didukung" }, { status: 400, headers });
    const f = bacaFilterSegmen(Object.fromEntries(q.entries()));
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("loyalti_grooming_segmen", argumenRpc(f, { ekspor: true }));
    if (error) {
      const kode = String(error.code ?? "");
      const status = kode === "42501" ? 403 : kode === "PGRST202" || kode === "42883" ? 503 : kode === "P0001" ? 400 : 500;
      return Response.json({ error: pesanGalatSegmen(error) }, { status, headers });
    }
    const j = bacaJawabanSegmen(data);
    // Pagar tambahan: hanya jawaban yang membawa nomor lengkap (peran yang berhak unduh) yang dijadikan berkas.
    if (!j) return Response.json({ error: "Jawaban segmen tidak valid" }, { status: 500, headers });
    if (!j.nomor_penuh) return Response.json({ error: pesanGalatSegmen({ message: "LG_AKSES_UNDUH" }) }, { status: 403, headers });
    const cabangNama = f.cabang ? j.per_cabang.find((c) => c.cabang_id === f.cabang)?.cabang ?? null : null;
    const info: Sel[][] = [
      ["Laporan", "Segmen Grooming (CRM > Grooming Loyalti)"], ["Tanggal data", j.hari], ["Saringan", ringkasSaringan(f, cabangNama)], ["Jumlah baris", j.baris.length], ["Total sesuai saringan", j.total],
      ["Pelanggan aktif (bertransaksi sejak sistem berjalan)", j.ringkasan.pelanggan_aktif], ["Belum pernah grooming (aktif)", j.ringkasan.belum_pernah_aktif], ["Persen belum pernah (aktif)", `${j.ringkasan.pct_belum_aktif}%`],
      ["Program loyalti", j.program_aktif ? "Aktif" : "Belum dinyalakan: stempel = perkiraan dari nota lunas + sheet impor"],
      ["Batas data", "Grooming sebelum sistem berjalan (31 Okt 2026) yang tidak ada di sheet impor tidak terlihat; pelanggan dicocokkan lewat nomor HP."],
      ["Catatan", "Berkas ini memuat nomor HP lengkap (data pribadi): jangan dibagikan di luar tim."],
    ];
    const nama = `segmen-grooming-${j.hari}`;
    if (format === "xlsx") {
      const book = new ExcelJS.Workbook();
      const sheet = book.addWorksheet("Segmen", { views: [{ state: "frozen", ySplit: 1 }] });
      sheet.addRow([...KOLOM_EXCEL]);
      sheet.getRow(1).font = { bold: true };
      for (const b of j.baris) sheet.addRow(barisExcel(b).map((v, i) => (KOLOM_EXCEL_ANGKA.has(i) ? v : amankanSel(v))));
      [28, 18, 26, 9, 12, 12, 12, 12, 14, 30, 16, 10, 10, 10, 16, 16, 8, 8].forEach((w, i) => { sheet.getColumn(i + 1).width = w; });
      sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: KOLOM_EXCEL.length } };
      book.addWorksheet("Keterangan").addRows(info.map((r) => r.map((v) => (typeof v === "string" ? amankanSel(v) : v))));
      const buffer = await book.xlsx.writeBuffer();
      return new Response(new Uint8Array(buffer), { headers: { ...headers, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${nama}.xlsx"` } });
    }
    const csv = reportCsv([...KOLOM_EXCEL], j.baris.map((b) => barisExcel(b)));
    return new Response(csv, { headers: { ...headers, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${nama}.csv"` } });
  } catch {
    return Response.json({ error: "Unduhan belum bisa dibuat. Coba lagi." }, { status: 500, headers });
  }
}
