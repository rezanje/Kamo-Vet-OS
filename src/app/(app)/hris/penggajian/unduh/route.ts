// Ekspor payroll: XLSX (lembar "Isian slip" bisa di-import lagi) atau CSV ringkasan. Data sama dengan layar.
import ExcelJS from "exceljs";
import { NextResponse } from "next/server";
import { amankanSel } from "@/lib/laporan-kategori-penjualan";
import { bolehKelolaPayroll } from "@/lib/master-guard";
import { KEPALA_IMPOR } from "@/lib/penggajian/ekspor";
import { periodeSah } from "@/lib/penggajian/tanggal";
import { createClient } from "@/lib/supabase/server";
import { muatRun, muatSlipBulanan, type KaryawanSlip } from "../data";

type Sel = string | number;
type Lembar = { nama: string; kepala: readonly string[]; baris: Sel[][]; angka: number[] };
const HEADERS = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const gagal = (error: string, status: number) => NextResponse.json({ error }, { status, headers: HEADERS });

function ringkasan(rows: KaryawanSlip[]): Lembar {
  const nama = (f: (r: KaryawanSlip) => { nama: string }[]) => [...new Set(rows.flatMap((r) => f(r).map((b) => b.nama)))];
  const plus = nama((r) => r.slip.pendapatan), minus = nama((r) => r.slip.potongan);
  const jml = (b: { nama: string; nominal: number }[], n: string) => b.filter((x) => x.nama === n).reduce((a, x) => a + x.nominal, 0);
  return { nama: "Ringkasan", kepala: ["Nomor slip", "NIK", "Karyawan", "Jabatan", "Lokasi kantor", "Bank", "Nomor rekening", "Atas nama", "Status", ...plus, "Total pendapatan", ...minus.map((n) => `${n} (potongan)`), "Total potongan", "Take home pay", "Transfer", "Tunai"],
    angka: Array.from({ length: plus.length + minus.length + 5 }, (_, i) => i + 10),
    baris: rows.map((r) => [r.nomor, r.nik ?? "", r.nama, r.jabatan ?? "", r.cabang ?? "", r.profil.bankNama, r.profil.bankRekening, r.profil.bankAtasNama, r.dibayar ? "Sudah Bayar" : "Siap Bayar",
      ...plus.map((n) => jml(r.slip.pendapatan, n)), r.slip.totalPendapatan, ...minus.map((n) => jml(r.slip.potongan, n)), r.slip.totalPotongan, r.slip.total, r.slip.transfer, r.slip.tunai]) };
}
const isian = (rows: KaryawanSlip[]): Lembar => ({ nama: "Isian slip", kepala: KEPALA_IMPOR, angka: [7, 8, 9, 10],
  baris: rows.flatMap((r) => [["Pendapatan", r.slip.pendapatan], ["Potongan", r.slip.potongan]].flatMap(([jenis, b]) => (b as KaryawanSlip["slip"]["pendapatan"]).filter((x) => x.kunci).map((x): Sel[] =>
    [r.slipId, x.kunci!, r.nama, x.nama, jenis as string, x.tag, x.ubahPengali ? x.pengali ?? 0 : "", x.nominal, x.ubahPengali ? x.pengali ?? 0 : "", x.nominal]))) });
const pajak = (rows: KaryawanSlip[]): Lembar => ({ nama: "Perhitungan pajak", angka: [5, 6, 7, 8], kepala: ["Nomor slip", "NIK", "Karyawan", "Status PTKP", "Premi ditanggung perusahaan", "THR/bonus bulan yang sama", "Penghasilan bruto", "PPh dipotong", "Cara hitung"],
  baris: rows.filter((r) => r.hitung.pph).map((r) => { const p = r.hitung.pph!, b = r.slip.potongan.find((x) => x.kunci === "pph21"); return [r.nomor, r.nik ?? "", r.nama, r.profil.ptkp, p.premi, p.slipLain, p.bruto, b?.nominal ?? 0, b?.diubah ? `Diisi manual (${p.keterangan})` : p.keterangan]; }) });
const prorata = (rows: KaryawanSlip[]): Lembar => ({ nama: "Perhitungan pro rata", angka: [4, 5, 6, 7], kepala: ["Nomor slip", "NIK", "Karyawan", "Gaji pokok penuh", "Hari dibayar", "Hari pembagi", "Gaji pokok dibayar", "Keterangan"],
  baris: rows.filter((r) => r.hitung.prorata).map((r) => { const p = r.hitung.prorata!; return [r.nomor, r.nik ?? "", r.nama, p.penuh, p.hariDibayar, p.hariPembagi, p.nilai, p.keterangan ?? ""]; }) });
const csv = (l: Lembar) => "\uFEFF" + [l.kepala, ...l.baris].map((r) => r.map((v) => (typeof v === "number" ? String(v) : `"${String(amankanSel(v)).replaceAll('"', '""')}"`)).join(",")).join("\r\n");

export async function GET(request: Request) {
  if (!await bolehKelolaPayroll()) return gagal("Hanya pemilik usaha yang bisa mengunduh data gaji", 403);
  const q = new URL(request.url).searchParams, run = q.get("run"), periode = q.get("periode"), jenis = q.get("jenis") ?? "gaji", format = q.get("format") === "csv" ? "csv" : "xlsx";
  if (!["gaji", "pajak", "prorata"].includes(jenis)) return gagal("Jenis unduhan tidak dikenal", 400);
  const supabase = await createClient();
  let rows: KaryawanSlip[], nama: string;
  if (run) {
    const d = /^[0-9a-f-]{36}$/i.test(run) ? await muatRun(supabase, run) : null;
    if (!d) return gagal("Slip tidak ditemukan", 404);
    rows = d.rows; nama = `${d.run.nama.replace(/[^a-zA-Z0-9]+/g, "-")}-${d.run.periode}`;
  } else {
    if (!periodeSah(periode)) return gagal("Periode tidak valid", 400);
    const grup = q.get("grup");
    rows = (await muatSlipBulanan(supabase, periode)).filter((r) => !grup || r.grup === grup); nama = periode;
  }
  const karyawan = q.get("karyawan")?.split(",");
  if (karyawan) rows = rows.filter((r) => karyawan.includes(r.employeeId));
  const lembar = jenis === "pajak" ? [pajak(rows)] : jenis === "prorata" ? [prorata(rows)] : [ringkasan(rows), ...(format === "xlsx" ? [isian(rows)] : [])];
  const unduh = { ...HEADERS, "Content-Disposition": `attachment; filename="payroll-${jenis}-${nama}.${format}"` };
  if (format === "csv") return new NextResponse(csv(lembar[0]), { headers: { ...unduh, "Content-Type": "text/csv; charset=utf-8" } });
  const book = new ExcelJS.Workbook();
  for (const l of lembar) {
    const s = book.addWorksheet(l.nama, { views: [{ state: "frozen", ySplit: 1 }] });
    s.addRow([...l.kepala]).font = { bold: true };
    s.addRows(l.baris.map((r) => r.map(amankanSel)));
    l.kepala.forEach((k, i) => { const c = s.getColumn(i + 1); c.width = Math.min(34, Math.max(14, k.length + 3)); if (l.angka.includes(i + 1)) c.numFmt = "#,##0.##"; });
    // Kolom pembanding import: dibaca sistem, tidak perlu dilihat pengguna.
    if (l.nama === "Isian slip") for (const i of [1, 2, 9, 10]) s.getColumn(i).hidden = true;
  }
  return new NextResponse(new Uint8Array(await book.xlsx.writeBuffer()), { headers: { ...unduh, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" } });
}
