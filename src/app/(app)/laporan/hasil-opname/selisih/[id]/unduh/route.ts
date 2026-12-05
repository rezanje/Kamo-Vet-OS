// PR B: unduhan Excel/CSV panel Selisih Langsung SO. Dibentuk di server dari jawaban RPC `opname_selisih_langsung` yang SAMA dengan panel
// (saringan minus/plus/sama/belum/bendera/bergerak + cari dihitung ulang di server dengan fungsi yang sama dengan layar), jadi tidak bisa menyimpang dari layar
// dan tidak mempercayai angka dari browser. Hak: database; PETUGAS SO (yang boleh menghitung) kini juga boleh MEMBACA RPC tetapi Excel/CSV tetap hanya Owner/Finance
// (`peran_lihat` diperiksa di sini: PETUGAS = 403 tanpa berkas); peran lain ditolak database 403 tanpa data. Sel teks diamankan dari rumus (amankanSel);
// sel angka tetap angka. Hanya membaca.
import ExcelJS from "exceljs";
import { createClient } from "@/lib/supabase/server";
import { reportCsv } from "@/lib/csv-report";
import { amankanSel } from "@/lib/laporan-kategori-penjualan";
import {
  ARAH_FILTER, bacaSelisihLangsung, barisBelumDihitung, barisExcel, filterDariQuery, KOLOM_EXCEL, KOLOM_EXCEL_ANGKA, ringkasFilter, saringBaris, urutkanBaris,
} from "@/lib/opname-selisih-langsung";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Sel = string | number;

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const q = new URL(request.url).searchParams;
    const format = q.get("format");
    if (format !== "csv" && format !== "xlsx") return Response.json({ error: "Format unduhan tidak didukung" }, { status: 400, headers });
    if (!UUID.test(id)) return Response.json({ error: "Perintah opname tidak valid" }, { status: 400, headers });
    const filter = filterDariQuery({ arah: q.get("arah"), cari: q.get("cari") });
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("opname_selisih_langsung", { p_order_id: id });
    if (error) {
      const kode = String(error.code ?? "");
      if (kode === "42501") return Response.json({ error: "Panel selisih hanya untuk Owner dan Finance" }, { status: 403, headers });
      if (kode === "PGRST202" || kode === "42883") return Response.json({ error: "Panel selisih belum tersedia (database belum diperbarui)" }, { status: 503, headers });
      if (kode === "P0001" && String(error.message).includes("OPNAME_SELISIH_BUKAN_TERBUKA")) return Response.json({ error: "SO ini sudah tidak terbuka; angka perkiraan hanya untuk SO yang masih terbuka" }, { status: 409, headers });
      return Response.json({ error: "Selisih belum bisa dibaca. Coba lagi." }, { status: 500, headers });
    }
    const h = bacaSelisihLangsung(data);
    if (!h) return Response.json({ error: "Jawaban selisih tidak valid" }, { status: 500, headers });
    const r = h.ringkasan;
    // Keputusan pemilik 4 Des 2026: petugas melihat angka di layar hitung, tetapi unduhan Excel/CSV tetap hanya Owner dan Finance.
    if (r.peran_lihat !== "OWNER" && r.peran_lihat !== "FINANCE") return Response.json({ error: "Unduhan selisih hanya untuk Owner dan Finance" }, { status: 403, headers });
    const sesuai = urutkanBaris(saringBaris(h.baris, filter), "kode");
    const belum = barisBelumDihitung(h.baris);
    const t = ringkasFilter(sesuai);
    const arahLabel = ARAH_FILTER.find((a) => a.nilai === filter.arah)?.label ?? "Semua";
    const info: Sel[][] = [
      ["Laporan", "Pantau Selisih SO (PERKIRAAN, belum diposting)"], ["Perintah", r.no_opname], ["Gudang", r.gudang], ["Cakupan", r.cakupan === "sebagian" ? "SO sebagian" : "SO penuh"],
      ["Dihitung pada", r.dihitung_pada], ["Metode biaya", r.metode_biaya === "moving_average" ? "Rata-rata bergerak" : "FIFO"],
      ["Catatan", r.catatan], ["Saringan", arahLabel], ["Cari", filter.cari || "—"], ["Baris sesuai saringan", sesuai.length],
      ["Total minus (sesuai saringan): qty", t.minusQty], ["Total minus: nilai HPP", t.minusHpp], ["Total minus: nilai harga jual", t.minusJual],
      ["Total plus (sesuai saringan): qty", t.plusQty], ["Total plus: nilai HPP", t.plusHpp], ["Total plus: nilai harga jual", t.plusJual],
      ["Neto HPP (sesuai saringan)", t.netoHpp], ["Neto harga jual (sesuai saringan)", t.netoJual],
      ["Seluruh SO: minus HPP", r.minus_hpp], ["Seluruh SO: plus HPP", r.plus_hpp], ["Seluruh SO: neto HPP", r.neto_hpp], ["Seluruh SO: neto harga jual", r.neto_jual],
      ["Belum dihitung (barang)", r.jumlah_belum_dihitung], ["Belum dihitung: potensi HPP (tidak masuk total)", r.belum_dihitung_potensi_hpp], ["Belum dihitung: potensi harga jual (tidak masuk total)", r.belum_dihitung_potensi_jual],
      ["Posting akan ditolak", r.posting_akan_ditolak ? `Ya: ${r.alasan_posting_ditolak.join("; ")}` : "Tidak"],
      ["Peringatan posting (tidak memblokir)", r.peringatan_posting.length ? r.peringatan_posting.join("; ") : "Tidak ada"],
    ];
    const nama = `selisih-langsung-${r.no_opname.replace(/[^A-Za-z0-9.-]/g, "-")}`;
    if (format === "xlsx") {
      const book = new ExcelJS.Workbook();
      const tambah = (judul: string, rows: Sel[][]) => {
        const sheet = book.addWorksheet(judul, { views: [{ state: "frozen", ySplit: 1 }] });
        sheet.addRow([...KOLOM_EXCEL]); sheet.getRow(1).font = { bold: true };
        sheet.addRows(rows);
        KOLOM_EXCEL.forEach((_, i) => {
          const isAngka = KOLOM_EXCEL_ANGKA.includes(i);
          sheet.getColumn(i + 1).width = isAngka ? 18 : i === 1 ? 34 : 24;
          if (isAngka) sheet.getColumn(i + 1).numFmt = "#,##0.########";
        });
        if (rows.length) sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: KOLOM_EXCEL.length } };
      };
      tambah("Selisih langsung", sesuai.map(barisExcel));
      tambah("Belum dihitung", belum.map(barisExcel));
      book.addWorksheet("Ringkasan dan filter").addRows(info.map((row) => row.map(amankanSel)));
      const bytes = await book.xlsx.writeBuffer();
      return new Response(new Uint8Array(bytes), { headers: { ...headers,
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${nama}.xlsx"` } });
    }
    const csv = reportCsv([...KOLOM_EXCEL], sesuai.map(barisExcel));
    return new Response(csv + reportCsv(["Belum dihitung (tidak dianggap nol)"], []).replace(/^\uFEFF/, "") + reportCsv([...KOLOM_EXCEL], belum.map(barisExcel)).replace(/^\uFEFF/, "")
      + reportCsv(["Ringkasan dan filter"], info).replace(/^\uFEFF/, ""), { headers: { ...headers, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${nama}.csv"` } });
  } catch {
    return Response.json({ error: "Unduhan selisih belum bisa dibuat. Coba lagi." }, { status: 500, headers });
  }
}
