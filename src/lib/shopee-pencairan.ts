// Pembaca berkas "Income" / pencairan Shopee (xlsx) — murni, tanpa akses database.
// Nama kolom BELUM terverifikasi dengan berkas nyata: lihat shopee-pencairan-kolom.ts (alias). Bila kolom wajib tidak ketemu,
// pesan "kolom tidak dikenali" memuat header yang ditemukan supaya mudah ditambahkan aliasnya.
import ExcelJS from "exceljs";
import { BATAS_FILE_SHOPEE, bacaAngkaShopee, nilaiSel, periksaIsiZip, tanggalIso } from "./shopee-import";
import { KOLOM_BIAYA, KOLOM_WAJIB, NAMA_TAMPIL, kunciDariHeader, normKolom, type KunciKolom } from "./shopee-pencairan-kolom";

const BATAS_BARIS = 5000;
const BARIS_CARI_HEADER = 40;
const BARIS_RINGKASAN = /^(total|jumlah|subtotal|sub total|grand total|ringkasan|summary|catatan|note)\b/i;

export type BarisPencairan = {
  /** Nomor baris di sheet. */
  baris: number;
  orderNo: string;
  /** YYYY-MM-DD */
  tanggalDana: string | null;
  /** Dana yang diterima untuk pesanan ini (Total Penghasilan / Jumlah Dilepaskan). */
  dana: number;
  /** Total biaya menurut berkas bila kolom biaya ada; null bila tidak ada. Hanya tampilan — potongan yang dibukukan = total order − dana. */
  potonganFile: number | null;
  totalOrderFile: number | null;
  pembeli: string;
  galat: string | null;
};
export type HasilBacaPencairan = {
  baris: BarisPencairan[];
  error: string | null;
  sheet: string | null;
  /** Header yang ditemukan (untuk pesan "kolom tidak dikenali"). */
  kolomDitemukan: string[];
  /** Baris ringkasan/total yang dilewati. */
  dilewati: number;
  /** Nomor pesanan yang muncul lebih dari sekali. */
  ganda: string[];
};

type Kandidat = { sheet: ExcelJS.Worksheet; barisHeader: number; kolom: Map<KunciKolom, number>; skor: number; teks: string[] };

function cariHeader(ws: ExcelJS.Worksheet): Kandidat | null {
  let terbaik: Kandidat | null = null;
  const batas = Math.min(BARIS_CARI_HEADER, ws.rowCount);
  for (let r = 1; r <= batas; r++) {
    const kolom = new Map<KunciKolom, number>();
    const teks: string[] = [];
    ws.getRow(r).eachCell({ includeEmpty: false }, (cell, col) => {
      const t = String(nilaiSel(cell)).trim();
      if (!t) return;
      teks.push(t);
      const k = kunciDariHeader(t);
      if (k && !kolom.has(k)) kolom.set(k, col);
    });
    const skor = kolom.size * 1000 + teks.length;
    if (!terbaik || skor > terbaik.skor) terbaik = { sheet: ws, barisHeader: r, kolom, skor, teks };
  }
  return terbaik;
}

const lengkap = (k: Kandidat) => KOLOM_WAJIB.every(w => k.kolom.has(w));

export async function bacaPencairanShopeeXlsx(file: Uint8Array | Buffer): Promise<HasilBacaPencairan> {
  const gagal = (error: string, kolomDitemukan: string[] = [], sheet: string | null = null): HasilBacaPencairan => ({ baris: [], error, sheet, kolomDitemukan, dilewati: 0, ganda: [] });
  if (file.length > BATAS_FILE_SHOPEE) return gagal("File lebih dari 5 MB. Ekspor dengan rentang tanggal yang lebih pendek.");
  const zipGalat = periksaIsiZip(file);
  if (zipGalat) return gagal(zipGalat);
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(file as unknown as Parameters<typeof wb.xlsx.load>[0]); } catch { return gagal("File tidak bisa dibaca. Gunakan file .xlsx laporan penghasilan (Income) dari Shopee."); }
  if (wb.worksheets.length === 0) return gagal("File tidak berisi sheet.");

  // Sheet bernama "Income" didahulukan; kalau tidak ada, sheet pertama yang punya kolom wajib.
  const urut = [...wb.worksheets].sort((a, b) => Number(normKolom(b.name) === "income") - Number(normKolom(a.name) === "income"));
  const cands = urut.map(cariHeader).filter((k): k is Kandidat => !!k);
  const pilih = cands.find(lengkap);
  if (!pilih) {
    const dekat = [...cands].sort((a, b) => b.skor - a.skor)[0];
    const hilang = KOLOM_WAJIB.filter(w => !dekat?.kolom.has(w)).map(w => NAMA_TAMPIL[w] ?? w);
    const ada = dekat?.teks ?? [];
    return gagal(`Kolom tidak dikenali. Kolom yang belum ketemu: ${hilang.join("; ") || "-"}. Header yang ditemukan di berkas: ${ada.join(" | ") || "(tidak ada)"}. Kabari tim agar nama kolomnya ditambahkan.`, ada, dekat?.sheet.name ?? null);
  }
  const { sheet: ws, kolom, barisHeader } = pilih;
  if (ws.rowCount > BATAS_BARIS) return gagal(`File berisi lebih dari ${BATAS_BARIS} baris. Ekspor dengan rentang yang lebih pendek.`, pilih.teks, ws.name);

  const hasil: BarisPencairan[] = [];
  let dilewati = 0;
  ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber <= barisHeader) return;
    const get = (k: KunciKolom) => (kolom.has(k) ? nilaiSel(row.getCell(kolom.get(k)!)) : "");
    const orderNo = String(get("orderNo")).trim();
    if (!orderNo) return;
    if (BARIS_RINGKASAN.test(orderNo)) { dilewati++; return; }
    const galat: string[] = [];

    const danaRaw = get("dana");
    const danaN = bacaAngkaShopee(danaRaw);
    let dana = danaN.value;
    if (String(danaRaw).trim() === "") { galat.push("dana kosong"); dana = NaN; }
    else if (danaN.ambigu) galat.push(`dana "${String(danaRaw).slice(0, 20)}" angka tidak jelas: tulis 1000 atau 1.000`);
    else if (!Number.isFinite(dana)) galat.push("dana bukan angka");

    const tglRaw = String(get("tanggalDana")).trim();
    const tanggalDana = tglRaw ? tanggalIso(tglRaw) : null;
    if (!tanggalDana) galat.push(tglRaw ? `tanggal dana "${tglRaw.slice(0, 20)}" tidak terbaca` : "tanggal dana kosong");

    const angkaOpsional = (k: KunciKolom): number | null => {
      if (!kolom.has(k)) return null;
      const raw = get(k);
      if (String(raw).trim() === "") return 0;
      const n = bacaAngkaShopee(raw);
      return Number.isFinite(n.value) ? n.value : NaN;
    };
    let potonganFile: number | null = null;
    const total = angkaOpsional("potonganTotal");
    if (total !== null) potonganFile = total;
    else {
      const bagian = KOLOM_BIAYA.map(angkaOpsional).filter((x): x is number => x !== null);
      if (bagian.length) potonganFile = bagian.reduce((a, b) => a + b, 0);
    }
    if (potonganFile !== null && !Number.isFinite(potonganFile)) { potonganFile = null; }
    const totalOrderFile = angkaOpsional("totalOrder");

    hasil.push({
      baris: rowNumber, orderNo, tanggalDana, dana: Number.isFinite(dana) ? dana : 0,
      potonganFile: potonganFile === null ? null : Math.abs(potonganFile),
      totalOrderFile: totalOrderFile !== null && Number.isFinite(totalOrderFile) ? totalOrderFile : null,
      pembeli: String(get("pembeli")).trim(), galat: galat.length ? galat.join("; ") : null,
    });
  });

  if (hasil.length === 0) return { ...gagal("Tidak ada baris pesanan di berkas.", pilih.teks, ws.name), dilewati };
  const hitung = new Map<string, number>();
  for (const b of hasil) hitung.set(b.orderNo, (hitung.get(b.orderNo) ?? 0) + 1);
  const ganda = [...hitung].filter(([, n]) => n > 1).map(([k]) => k);
  return { baris: hasil, error: null, sheet: ws.name, kolomDitemukan: pilih.teks, dilewati, ganda };
}
