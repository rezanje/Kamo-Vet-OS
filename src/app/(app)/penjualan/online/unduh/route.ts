import ExcelJS from "exceljs";
import { createClient } from "@/lib/supabase/server";
import { isAdminOnline } from "@/lib/admin-online";
import { reportCsv } from "@/lib/csv-report";
import { amankanSel } from "@/lib/laporan-kategori-penjualan";
import { DEFINISI_TOTAL, bacaSaringanOnline, labelSaringan, type RingkasanJual } from "@/lib/online-ringkasan";
import { muatRingkasanOnline } from "@/lib/online-ringkasan-server";

// Unduhan CSV/Excel "Penjualan online per produk" — isi SAMA dengan ringkasan di layar (saringan yang sama, seluruh hasil saringan),
// untuk dicocokkan dengan Laporan Penghasilan marketplace per SKU. Hanya membaca; hak baca mengikuti RLS pengguna (cabang/peran),
// jalur ini juga tertutup untuk Admin Online (middleware + pemeriksaan di sini). Sel teks diamankan dari rumus.
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const KOLOM = ["Kode / SKU", "Produk", "Satuan jual", "Jumlah order", "Qty", "Total harga"];

const barisProduk = (r: RingkasanJual) => r.produkRinci.map((p) => [p.kode, p.nama, p.satuan, p.pesanan, p.qty, p.total] as (string | number)[]);

export async function GET(request: Request) {
  try {
    const q = new URL(request.url).searchParams;
    const format = q.get("format");
    if (format !== "csv" && format !== "xlsx") return Response.json({ error: "Format unduhan tidak didukung" }, { status: 400, headers });
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return Response.json({ error: "Sesi berakhir. Masuk kembali." }, { status: 401, headers });
    const { data: profil } = await supabase.from("profiles").select("role,is_active").eq("id", user.id).maybeSingle();
    if (!profil?.is_active || isAdminOnline(profil.role)) return Response.json({ error: "Unduhan tidak diizinkan untuk akun ini" }, { status: 403, headers });

    const saringan = bacaSaringanOnline(Object.fromEntries(q.entries()));
    const { ringkasan, dibatalkan } = await muatRingkasanOnline(supabase, saringan);
    const info: (string | number)[][] = [
      ["Laporan", "Penjualan Online per produk"], ["Saringan", labelSaringan(saringan)],
      ["Jumlah order", ringkasan.pesanan], ["Produk berbeda", ringkasan.produk], ["Total qty", ringkasan.qty], ["Total harga", ringkasan.total],
      ["Order dibatalkan (tidak dihitung)", dibatalkan],
      ...DEFINISI_TOTAL.map((d, i) => [`Arti angka ${i + 1}`, d] as (string | number)[]),
    ];
    const total: (string | number)[] = ["JUMLAH", "", "", "", ringkasan.qty, ringkasan.produkRinci.reduce((a, p) => a + p.total, 0)];
    const nama = `penjualan-online-per-produk${saringan.dari ? `-${saringan.dari}` : ""}${saringan.sampai ? `-sd-${saringan.sampai}` : ""}`;

    if (format === "xlsx") {
      const book = new ExcelJS.Workbook();
      const sheet = book.addWorksheet("Per produk", { views: [{ state: "frozen", ySplit: 1 }] });
      sheet.addRow(KOLOM);
      sheet.getRow(1).font = { bold: true };
      for (const b of barisProduk(ringkasan)) sheet.addRow(b.map(amankanSel));
      const jml = sheet.addRow(total); jml.font = { bold: true };
      [16, 44, 16, 14, 12, 18].forEach((w, i) => { sheet.getColumn(i + 1).width = w; });
      sheet.getColumn(5).numFmt = "#,##0.###"; sheet.getColumn(6).numFmt = "#,##0";
      sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: KOLOM.length } };
      book.addWorksheet("Ringkasan").addRows(info.map((r) => r.map(amankanSel)));
      const buffer = await book.xlsx.writeBuffer();
      return new Response(new Uint8Array(buffer), { headers: { ...headers, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${nama}.xlsx"` } });
    }
    const csv = reportCsv(KOLOM, [...barisProduk(ringkasan), total]);
    return new Response(csv, { headers: { ...headers, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${nama}.csv"` } });
  } catch {
    return Response.json({ error: "Unduhan belum bisa dibuat. Coba lagi." }, { status: 500, headers });
  }
}
