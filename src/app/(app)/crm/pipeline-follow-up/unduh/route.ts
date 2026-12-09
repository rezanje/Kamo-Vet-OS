import ExcelJS from "exceljs";
import { createClient } from "@/lib/supabase/server";
import { reportCsv } from "@/lib/csv-report";
import { amankanSel } from "@/lib/laporan-kategori-penjualan";
import { adalahUuid, pesanGalat } from "@/lib/followup-pipeline";

// Unduhan daftar Pipeline Follow-up (Excel/CSV). Hanya Owner dan Admin Umum (petugas cabang TIDAK bisa mengunduh). Nomor lengkap HANYA untuk Owner; Admin Umum menerima nomor tersamar.
// Hak diputuskan DATABASE (followup_ekspor); setiap unduhan tercatat di audit. Maks 5000 baris.
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const KOLOM = ["Cabang", "Segmen", "Nama segmen", "Pelanggan", "Nomor HP", "Hewan", "Status", "Kelompok", "Petugas", "Jatuh tempo", "Jumlah kontak", "Kontak terakhir"];
type Baris = { cabang: string; segmen: string; segmen_nama: string; nama: string; hp: string | null; hewan: string | null; status: string; kelompok: string; petugas: string | null; jatuh_tempo: string | null; jumlah_kontak: number; kontak_terakhir: string | null };

export async function GET(request: Request) {
  try {
    const q = new URL(request.url).searchParams;
    const format = q.get("format");
    if (format !== "csv" && format !== "xlsx") return Response.json({ error: "Format unduhan tidak didukung" }, { status: 400, headers });
    const cabang = q.get("cabang") ?? "";
    if (cabang && !adalahUuid(cabang)) return Response.json({ error: "Cabang tidak valid" }, { status: 400, headers });
    const segmen = q.get("segmen") ?? "";
    if (segmen && !/^[A-Za-z][A-Za-z0-9]{0,5}$/.test(segmen)) return Response.json({ error: "Segmen tidak valid" }, { status: 400, headers });
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("followup_ekspor", { p_cabang: cabang || null, p_segmen: segmen || null, p_status: q.get("status") || "aktif" });
    if (error) {
      const kode = String(error.code ?? "");
      return Response.json({ error: pesanGalat(error) }, { status: kode === "42501" ? 403 : kode === "PGRST202" || kode === "42883" ? 503 : kode === "P0001" ? 400 : 500, headers });
    }
    const j = data as { nomor_penuh: boolean; jumlah: number; baris: Baris[] } | null;
    if (!j || !Array.isArray(j.baris)) return Response.json({ error: "Jawaban tidak valid" }, { status: 500, headers });
    const sel = (b: Baris): (string | number)[] => [b.cabang, b.segmen, b.segmen_nama, b.nama, b.hp ?? "", b.hewan ?? "", b.status, b.kelompok, b.petugas ?? "", (b.jatuh_tempo ?? "").slice(0, 10), b.jumlah_kontak, (b.kontak_terakhir ?? "").slice(0, 16).replace("T", " ")];
    const nama = `pipeline-follow-up-${new Date().toISOString().slice(0, 10)}`;
    if (format === "xlsx") {
      const book = new ExcelJS.Workbook();
      const sheet = book.addWorksheet("Daftar", { views: [{ state: "frozen", ySplit: 1 }] });
      sheet.addRow([...KOLOM]); sheet.getRow(1).font = { bold: true };
      for (const b of j.baris) sheet.addRow(sel(b).map((v) => (typeof v === "string" ? amankanSel(v) : v)));
      book.addWorksheet("Keterangan").addRows([["Laporan", "Pipeline Follow-up Pelanggan"], ["Jumlah baris", j.jumlah], ["Nomor HP", j.nomor_penuh ? "Lengkap (data pribadi: jangan dibagikan)" : "Tersamar"]]);
      const buffer = await book.xlsx.writeBuffer();
      return new Response(new Uint8Array(buffer), { headers: { ...headers, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${nama}.xlsx"` } });
    }
    return new Response(reportCsv([...KOLOM], j.baris.map(sel)), { headers: { ...headers, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${nama}.csv"` } });
  } catch {
    return Response.json({ error: "Unduhan belum bisa dibuat. Coba lagi." }, { status: 500, headers });
  }
}
