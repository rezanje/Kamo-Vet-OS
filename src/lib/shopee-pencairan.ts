// Pembaca berkas "Income" / pencairan Shopee (xlsx) — murni, tanpa akses database.
// Diverifikasi terhadap berkas Income nyata (akun bogorpetonline, 15 Des 2026): sheet "Penghasilan", 3 baris header (2 baris judul kelompok
// + baris nama kolom), tiap order muncul sebagai baris "Order" DAN baris "Sku" (per produk, nilai uang berulang) — hanya baris "Order" dipakai.
// Belum terverifikasi: akun lain, berkas berbahasa Inggris. Alias: shopee-pencairan-kolom.ts. Bila kolom wajib tidak ketemu,
// pesan "kolom tidak dikenali" memuat header yang ditemukan supaya mudah ditambahkan aliasnya.
import ExcelJS from "exceljs";
import { BATAS_FILE_SHOPEE, bacaAngkaShopee, nilaiSel, periksaIsiZip, tanggalIso } from "./shopee-import";
import { KOLOM_WAJIB, NAMA_TAMPIL, adalahKolomBiaya, kunciDariHeader, normKolom, type KunciKolom } from "./shopee-pencairan-kolom";

// Berkas nyata 1 bulan 1 akun = 6187 baris (order + sku, 54 kolom, 1,6 MB); batas ukuran berkas (5 MB) tetap berlaku.
const BATAS_BARIS = 20000;
const BARIS_CARI_HEADER = 40;
// Berkas Income nyata: 1 sheet = 15,8 MB setelah dibuka (1,6 MB terkompresi) — di atas batas 15 MB impor pesanan. Batas upload 5 MB tetap menjaga rasio.
const BATAS_ISI_PENCAIRAN = { entri: 64 * 1024 * 1024, total: 100 * 1024 * 1024 };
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
  /** Baris per-SKU ("Lihat berdasarkan" = Sku) yang diabaikan supaya order tidak terhitung dua kali. */
  barisSkuDiabaikan: number;
  /** Nomor pesanan yang muncul lebih dari sekali. */
  ganda: string[];
};

type Kandidat = { sheet: ExcelJS.Worksheet; barisHeader: number; kolom: Map<KunciKolom, number>; kolomBiaya: number[]; skor: number; teks: string[] };
const SHEET_UTAMA = ["penghasilan", "income"];
const NILAI_ORDER = new Set(["order", "pesanan"]);

function cariHeader(ws: ExcelJS.Worksheet): Kandidat | null {
  let terbaik: Kandidat | null = null;
  const batas = Math.min(BARIS_CARI_HEADER, ws.rowCount);
  for (let r = 1; r <= batas; r++) {
    const kolom = new Map<KunciKolom, number>();
    const teks: string[] = [];
    const kolomBiaya: number[] = [];
    ws.getRow(r).eachCell({ includeEmpty: false }, (cell, col) => {
      const t = String(nilaiSel(cell)).trim();
      if (!t) return;
      teks.push(t);
      const k = kunciDariHeader(t);
      if (k && !kolom.has(k)) kolom.set(k, col);
      if (adalahKolomBiaya(t)) kolomBiaya.push(col);
    });
    const skor = kolom.size * 1000 + teks.length;
    if (!terbaik || skor > terbaik.skor) terbaik = { sheet: ws, barisHeader: r, kolom, kolomBiaya, skor, teks };
  }
  return terbaik;
}

const lengkap = (k: Kandidat) => KOLOM_WAJIB.every(w => k.kolom.has(w));

export async function bacaPencairanShopeeXlsx(file: Uint8Array | Buffer): Promise<HasilBacaPencairan> {
  const gagal = (error: string, kolomDitemukan: string[] = [], sheet: string | null = null): HasilBacaPencairan => ({ baris: [], error, sheet, kolomDitemukan, dilewati: 0, barisSkuDiabaikan: 0, ganda: [] });
  if (file.length > BATAS_FILE_SHOPEE) return gagal("File lebih dari 5 MB. Ekspor dengan rentang tanggal yang lebih pendek.");
  const zipGalat = periksaIsiZip(file, BATAS_ISI_PENCAIRAN);
  if (zipGalat) return gagal(zipGalat);
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(file as unknown as Parameters<typeof wb.xlsx.load>[0]); } catch { return gagal("File tidak bisa dibaca. Gunakan file .xlsx laporan penghasilan (Income) dari Shopee."); }
  if (wb.worksheets.length === 0) return gagal("File tidak berisi sheet.");

  // Sheet "Penghasilan" (berkas nyata) / "Income" didahulukan; kalau tidak ada, sheet pertama yang punya kolom wajib.
  // Sheet Summary / Adjustment / Shipping Fee Discrepancy / Seller Fee tidak punya kolom dana per order, jadi tak terpilih.
  const prioritas = (w: ExcelJS.Worksheet) => { const i = SHEET_UTAMA.indexOf(normKolom(w.name)); return i < 0 ? SHEET_UTAMA.length : i; };
  const urut = [...wb.worksheets].sort((a, b) => prioritas(a) - prioritas(b));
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
  let dilewati = 0, barisSku = 0, barisOrder = 0;
  const punyaLihat = kolom.has("lihat");
  ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber <= barisHeader) return;
    const get = (k: KunciKolom) => (kolom.has(k) ? nilaiSel(row.getCell(kolom.get(k)!)) : "");
    const orderNo = String(get("orderNo")).trim();
    if (!orderNo) return;
    if (BARIS_RINGKASAN.test(orderNo)) { dilewati++; return; }
    if (punyaLihat) {
      // Berkas nyata: tiap order = 1 baris "Order" + >=1 baris "Sku" dengan nomor pesanan & nilai uang yang sama. Hanya "Order" dipakai.
      if (!NILAI_ORDER.has(normKolom(get("lihat")))) { barisSku++; return; }
      barisOrder++;
    }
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
      const bagian = pilih.kolomBiaya.map(c => { const raw = nilaiSel(row.getCell(c)); if (String(raw).trim() === "") return 0; return bacaAngkaShopee(raw).value; });
      if (bagian.length && bagian.every(Number.isFinite)) potonganFile = bagian.reduce((a, b) => a + b, 0);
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

  if (punyaLihat && barisOrder === 0 && barisSku > 0) {
    return { ...gagal(`Berkas hanya berisi baris per-SKU (kolom "Lihat berdasarkan" bukan "Order"): ${barisSku} baris. Ekspor laporan penghasilan dengan tampilan per Order, atau gunakan berkas asli dari Shopee tanpa diubah.`, pilih.teks, ws.name), dilewati, barisSkuDiabaikan: barisSku };
  }
  if (hasil.length === 0) return { ...gagal("Tidak ada baris pesanan di berkas.", pilih.teks, ws.name), dilewati, barisSkuDiabaikan: barisSku };
  const hitung = new Map<string, number>();
  for (const b of hasil) hitung.set(b.orderNo, (hitung.get(b.orderNo) ?? 0) + 1);
  const ganda = [...hitung].filter(([, n]) => n > 1).map(([k]) => k);
  return { baris: hasil, error: null, sheet: ws.name, kolomDitemukan: pilih.teks, dilewati, barisSkuDiabaikan: barisSku, ganda };
}
