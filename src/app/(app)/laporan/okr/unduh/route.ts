import ExcelJS from "exceljs";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { hariIniWIB } from "@/lib/tanggal";
import { amankanSel } from "@/lib/laporan-kategori-penjualan";
import { bacaPeriodeOkr, KOLOM_EXCEL_KR, KOLOM_EXCEL_OKR, KOLOM_EXCEL_TUGAS, labelSumber, NAMA_BULAN } from "@/lib/okr";
import { muatDaftarBulan, muatOkr, periksaSesiOkr, type DataOkr } from "@/lib/okr-server";

// Unduh Excel OKR: satu bulan (?bulan=1..12) atau setahun (?bulan=semua). Tiga lembar: OKR, Key Result, Task — bentuk kolom
// mengikuti sheet lama (DATA_OKR / DATA_KR / DATA_TASKS) + angka berjalan & progres yang sudah dihitung.
export async function GET(request: Request) {
  const supabase = await createClient();
  const sesi = await periksaSesiOkr(supabase);
  if (!sesi.ok) return NextResponse.json({ error: "Unduhan tidak diizinkan" }, { status: 403 });
  const url = new URL(request.url);
  const hariIni = hariIniWIB();
  const setahun = url.searchParams.get("bulan") === "semua";
  const { tahun, bulan } = bacaPeriodeOkr(url.searchParams.get("tahun"), setahun ? null : url.searchParams.get("bulan"), hariIni);

  const bulanDiambil = setahun
    ? (await muatDaftarBulan(supabase)).filter((x) => x.tahun === tahun).map((x) => x.bulan).sort((a, b) => a - b)
    : [bulan];
  let semua: DataOkr[];
  try { semua = await Promise.all(bulanDiambil.map((b) => muatOkr(supabase, sesi.role, tahun, b, hariIni))); }
  catch { return NextResponse.json({ error: "Data OKR belum dapat dimuat." }, { status: 500 }); }

  const book = new ExcelJS.Workbook();
  const lembar = (nama: string, kolom: readonly string[], lebar: number[]) => {
    const sh = book.addWorksheet(nama, { views: [{ state: "frozen", ySplit: 1 }] });
    sh.addRow([...kolom]);
    sh.getRow(1).font = { bold: true };
    lebar.forEach((w, i) => { sh.getColumn(i + 1).width = w; });
    sh.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: kolom.length } };
    return sh;
  };
  const shO = lembar("OKR", KOLOM_EXCEL_OKR, [7, 11, 14, 40, 14, 14, 14, 11, 40]);
  const shK = lembar("Key Result", KOLOM_EXCEL_KR, [7, 11, 36, 14, 60, 14, 14, 14, 11, 40]);
  const shT = lembar("Task", KOLOM_EXCEL_TUGAS, [7, 11, 50, 60, 12, 14, 18, 60, 40]);
  const pr = (p: number | null) => (p === null ? "" : Math.round(p * 100) / 100);
  const n = (x: number | null) => (x === null ? "" : x);
  const t = (x: string | null | undefined) => amankanSel(x ?? "");

  for (const d of semua) {
    const nb = NAMA_BULAN[d.bulan - 1];
    for (const o of d.objectives) {
      shO.addRow([d.tahun, nb, t(o.unit), t(o.objective), n(o.nilai_awal), n(o.target), n(o.hitung.berjalan), pr(o.hitung.progres),
        o.sumber === "manual" ? "Manual" : `Otomatis ERP: ${labelSumber(o.sumber)}`]);
    }
    for (const k of d.krs) {
      shK.addRow([d.tahun, nb, t(k.objective ? `${k.objective.unit} — ${k.objective.objective}` : ""), t(k.unit), t(k.key_result),
        n(k.nilai_awal), n(k.target), n(k.hitung.berjalan), pr(k.hitung.progres), k.sumber === "manual" ? "Manual" : `Otomatis ERP: ${labelSumber(k.sumber)}`]);
    }
    for (const x of d.tugas) {
      shT.addRow([d.tahun, nb, t(x.kr?.key_result ?? (x.kode_kr_lama ? `(KR lama ${x.kode_kr_lama})` : "")), t(x.tugas), t(x.pic), x.status,
        t(x.tenggat ?? x.tenggat_teks ?? ""), t(x.laporan), t(x.tautan)]);
    }
  }
  for (const c of [5, 6, 7]) shO.getColumn(c).numFmt = "#,##0.##";
  for (const c of [6, 7, 8]) shK.getColumn(c).numFmt = "#,##0.##";
  const info: (string | number)[][] = [
    ["Dashboard OKR & Task Manager — Kamo Vet OS"],
    ["Periode", setahun ? `Tahun ${tahun}` : `${NAMA_BULAN[bulan - 1]} ${tahun}`],
    ["Tanggal unduh", hariIni],
    ["Progress %", "(current − start) ÷ (target − start), dibatasi 0–100"],
    ["Angka otomatis ERP", "Petshop = Kasir + Online + Grosir; Klinik = invoice klinik; bulan berjalan dihitung s/d hari ini, semua cabang"],
  ];
  book.addWorksheet("Keterangan").addRows(info.map((r) => r.map(amankanSel)));
  const buffer = await book.xlsx.writeBuffer();
  const nama = setahun ? `okr-${tahun}` : `okr-${tahun}-${String(bulan).padStart(2, "0")}`;
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${nama}.xlsx"`,
    },
  });
}
