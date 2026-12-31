import ExcelJS from "exceljs";
import { NextResponse } from "next/server";
import { bolehBukaPath } from "@/lib/akses";
import { aturanEfektif, bacaAkses } from "@/lib/akses-akun";
import { amankanSel } from "@/lib/laporan-kategori-penjualan";
import { klasifikasiGalatLaporan, statusGalatLaporan } from "@/lib/laporan-galat";
import { hariIniWIB } from "@/lib/tanggal";
import type { createClient } from "@/lib/supabase/server";

type Klien = Awaited<ReturnType<typeof createClient>>;
type Sel = string | number | Date;
export type KolomExcel = { judul: string; lebar: number; format?: string };

/** null = boleh; selain itu jawaban penolakannya. Hak buka = akses efektif akun, sama dengan halamannya. */
export async function tolakUnduh(supabase: Klien, path: string): Promise<NextResponse | null> {
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return NextResponse.json({ error: "Sesi tidak ditemukan" }, { status: 401 });
  const [{ data: profile, error: profileError }, akses] = await Promise.all([
    supabase.from("profiles").select("role").eq("id", user.id).maybeSingle(),
    bacaAkses(supabase),
  ]);
  if (profileError || akses.rulesError || !profile?.role || !bolehBukaPath(profile.role, path, aturanEfektif(profile.role, akses))) {
    return NextResponse.json({ error: "Akses laporan tidak diizinkan" }, { status: 403 });
  }
  return null;
}

export function rentangUnduh(params: URLSearchParams): { dari: string; sampai: string } | null {
  const sah = (t: string) => /^\d{4}-\d{2}-\d{2}$/.test(t);
  const hariIni = hariIniWIB();
  const dari = params.get("dari") || `${hariIni.slice(0, 8)}01`, sampai = params.get("sampai") || hariIni;
  return sah(dari) && sah(sampai) ? { dari, sampai } : null;
}

export function jawabGalatUnduh(error: unknown): NextResponse {
  const { kode, pesan } = klasifikasiGalatLaporan(error);
  return NextResponse.json({ error: pesan }, { status: statusGalatLaporan(kode) });
}

/** Berkas dua lembar: seluruh baris + ringkasan. Teks yang bisa dibaca sebagai rumus diamankan. */
export async function jawabExcel(nama: string, lembar: string, kolom: KolomExcel[], baris: Sel[][], ringkasan: Sel[][]): Promise<NextResponse> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(lembar, { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.addRow(kolom.map((k) => k.judul));
  sheet.getRow(1).font = { bold: true };
  sheet.addRows(baris.map((b) => b.map(amankanSel)));
  kolom.forEach((k, i) => {
    sheet.getColumn(i + 1).width = k.lebar;
    if (k.format) sheet.getColumn(i + 1).numFmt = k.format;
  });
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: kolom.length } };
  const info = book.addWorksheet("Ringkasan");
  info.addRows(ringkasan.map((b) => b.map(amankanSel)));
  info.getColumn(1).width = 34;
  info.getColumn(2).width = 40;
  info.getColumn(2).numFmt = "#,##0.##";
  const buffer = await book.xlsx.writeBuffer();
  return new NextResponse(new Uint8Array(buffer), { headers: {
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename="${nama}.xlsx"`,
  } });
}
