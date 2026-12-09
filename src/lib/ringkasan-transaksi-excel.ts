// Unduh Excel kartu Dashboard "Ringkasan Transaksi & Pelanggan" (permintaan Andri, 30 Nov 2026).
//
// Berkas dibentuk dari data kartu yang SAMA dengan layar (muatRingkasanTransaksi, dibaca ulang di server dengan sesi pengguna),
// bukan dari angka kiriman browser. Angka ditulis sebagai ANGKA sungguhan (bukan teks) dengan format Rupiah, dibulatkan persis
// seperti di layar. Teks dari data (nama pelanggan, nama cabang) lewat amankanSel supaya tidak dibaca Excel sebagai rumus.
// Pustaka dan gaya sama dengan unduhan lain (exceljs, kepala biru tua, panes beku, lebar kolom tetap).
import ExcelJS from "exceljs";
import { amankanSel } from "./laporan-kategori-penjualan";
import type { KartuRingkasan, RingkasanCabang } from "./ringkasan-transaksi-server";
import {
  BAGIAN_SEMUA, KANAL_SEMUA, bagi, LABEL_BAGIAN, LABEL_KANAL, UNIT_BAGIAN, turunan,
  type AngkaCakupan, type Bagian, type PelangganTeratas, type Ringkasan, type TurunanCakupan,
} from "./ringkasan-transaksi";

export type KartuLengkap = Extract<NonNullable<KartuRingkasan>, { sekarang: unknown }>;

export const NAMA_LEMBAR = { ringkasan: "Ringkasan", perCabang: "Per Cabang", teratas: "5 Pelanggan Teratas", definisi: "Definisi" } as const;
export const FORMAT_RUPIAH = '"Rp "#,##0';
export const FORMAT_BILANGAN = "#,##0";
export const FORMAT_DESIMAL = "#,##0.0";
export const FORMAT_PERSEN = "0%";
export const TIPE_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const SATUAN_CATATAN = "Satuan: transaksi = invoice/struk · pelanggan = pemilik · kedatangan = pemilik + cabang + hari";
const BATAS_TEKS = 32_000; // batas Excel 32.767 karakter per sel

type Fmt = "rp" | "bil" | "des" | "persen";
type Nilai = number | null | undefined; // null = "—" (pembagi nol, sama dengan layar), undefined = sel kosong
const NUMFMT: Record<Fmt, string> = { rp: FORMAT_RUPIAH, bil: FORMAT_BILANGAN, des: FORMAT_DESIMAL, persen: FORMAT_PERSEN };

/** Pembulatan sama dengan layar: Rupiah/bilangan utuh, rata-rata per pelanggan satu desimal, porsi persen utuh. */
const bulat = (n: number) => Math.round(n);
const satuDesimal = (n: number) => Math.round(n * 10) / 10;
const persenUtuh = (n: number) => Math.round(n * 100) / 100;

/** Teks aman untuk sel: bukan rumus (amankanSel), tanpa karakter kontrol XML terlarang, dan tidak melebihi batas sel Excel. */
export function teksSel(nilai: string): string {
  const bersih = nilai.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "");
  return amankanSel(bersih.length > BATAS_TEKS ? bersih.slice(0, BATAS_TEKS) : bersih);
}

const ASCII = (t: string) => t.normalize("NFKD").replace(/[^\x20-\x7e]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** Ringkasan-Dashboard_<periode>_<cabang>.xlsx — hanya ASCII aman untuk nama berkas dan header Content-Disposition. */
export function namaBerkasRingkasan(data: KartuLengkap, semuaCabang = false): string {
  const { dari, sampai } = data.utama;
  const periode = dari === sampai ? dari : `${dari}-sd-${sampai}`;
  if (semuaCabang) return `Ringkasan-Dashboard_${periode}_Per-cabang.xlsx`;
  const cabang = data.cabang ? ASCII(namaCabang(data)).slice(0, 40) || "Cabang" : "Semua-cabang";
  return `Ringkasan-Dashboard_${periode}_${cabang}.xlsx`;
}

export const namaCabang = (data: KartuLengkap) =>
  data.cabang ? data.cabangPilihan.find((c) => c.id === data.cabang)?.name ?? "Cabang terpilih" : "Semua cabang";

const rpTeks = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");

// ── gaya (sama dengan promo-excel / unduhan laporan lain) ─────────────────────────────────────────────────────────────
const KEPALA_ISI: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF17365D" } };
const KEPALA_FONT: Partial<ExcelJS.Font> = { bold: true, color: { argb: "FFFFFFFF" } };
const SEKSI_ISI: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDCE6F1" } };

function gayaKepala(row: ExcelJS.Row, kolom: number) {
  for (let c = 1; c <= kolom; c++) {
    const sel = row.getCell(c);
    sel.font = KEPALA_FONT; sel.fill = KEPALA_ISI;
    sel.alignment = { vertical: "middle", horizontal: c === 1 ? "left" : "right", wrapText: true };
  }
}
function gayaSeksi(row: ExcelJS.Row, kolom: number) {
  for (let c = 1; c <= kolom; c++) { row.getCell(c).font = { bold: true }; row.getCell(c).fill = SEKSI_ISI; }
}

function taruhNilai(sel: ExcelJS.Cell, nilai: Nilai, fmt: Fmt) {
  if (nilai === undefined) return;
  if (nilai === null) { sel.value = "—"; sel.alignment = { horizontal: "right" }; return; }
  const n = fmt === "rp" || fmt === "bil" ? bulat(nilai) : fmt === "des" ? satuDesimal(nilai) : persenUtuh(nilai);
  sel.value = n; sel.numFmt = NUMFMT[fmt]; sel.alignment = { horizontal: "right" };
}

// ── baris metrik satu cakupan (Total gabungan / Petshop / Klinik) ────────────────────────────────────────────────────
type Cakupan = { a: AngkaCakupan; t: TurunanCakupan };
type BarisMetrik = { label: string; satuan: string; fmt: Fmt; ambil: (c: Cakupan, nama: "Total" | Bagian) => Nilai };

const METRIK_TRANSAKSI: BarisMetrik[] = [
  { label: "Jumlah transaksi", satuan: "per invoice / struk", fmt: "bil", ambil: ({ a }) => a.trx },
  { label: "Omzet", satuan: "setelah retur", fmt: "rp", ambil: ({ a }) => a.omzet },
  { label: "Rata-rata nilai transaksi", satuan: "omzet ÷ jumlah transaksi", fmt: "rp", ambil: ({ t }) => t.rataPerTrx },
  { label: "Transaksi atas pemilik (berkartu)", satuan: "per invoice / struk", fmt: "bil", ambil: ({ a }) => a.trxBerpemilik },
  { label: "Omzet atas pemilik (berkartu)", satuan: "dasar rata-rata belanja per pelanggan", fmt: "rp", ambil: ({ a }) => a.omzetBerpemilik },
  { label: "Transaksi tanpa pemilik / akun tampungan", satuan: "akun tampungan CS KAMO PUSAT + dokumen tanpa pemilik", fmt: "bil", ambil: ({ t }) => t.tampungan.trx },
  { label: "Omzet tanpa pemilik / akun tampungan", satuan: "omzet = atas pemilik + tampungan/tanpa pemilik", fmt: "rp", ambil: ({ t }) => t.tampungan.omzet },
  { label: "   di antaranya akun tampungan (CS KAMO PUSAT): transaksi", satuan: "per invoice / struk", fmt: "bil", ambil: ({ a }) => a.trxTampungan },
  { label: "   di antaranya tanpa pemilik sama sekali: transaksi", satuan: "per invoice / struk", fmt: "bil", ambil: ({ a }) => a.trxTanpaPemilik },
];
const METRIK_PELANGGAN: BarisMetrik[] = [
  { label: "Pelanggan unik", satuan: "per pemilik (bukan per hewan)", fmt: "bil", ambil: ({ a }) => a.pelangganUnik },
  { label: "Pelanggan baru", satuan: "belum pernah bertransaksi sebelum periode ini", fmt: "bil", ambil: ({ a }) => a.pelangganBaru },
  { label: "Pelanggan lama", satuan: "sudah pernah bertransaksi sebelum periode ini", fmt: "bil", ambil: ({ a }) => a.pelangganLama },
  { label: "Porsi pelanggan baru", satuan: "pelanggan baru ÷ pelanggan unik", fmt: "persen", ambil: ({ t }) => t.porsiBaru },
  { label: "Rata-rata belanja per pelanggan", satuan: "omzet pemilik ÷ pelanggan unik", fmt: "rp", ambil: ({ t }) => t.rataBelanjaPerPelanggan },
  { label: "Rata-rata transaksi per pelanggan", satuan: "transaksi pemilik ÷ pelanggan unik", fmt: "des", ambil: ({ t }) => t.rataTrxPerPelanggan },
];

function tulisInfo(sheet: ExcelJS.Worksheet, data: KartuLengkap, tanggalUnduh: string, semuaCabang: boolean) {
  const { utama } = data;
  sheet.addRow([teksSel("Ringkasan Transaksi & Pelanggan")]).font = { bold: true, size: 14 };
  const info: [string, string][] = [
    ["Periode", `${utama.label} (${utama.dari === utama.sampai ? utama.dari : `${utama.dari} s/d ${utama.sampai}`})`],
    ["Cabang", semuaCabang ? "Semua cabang (angka tiap cabang: lihat sheet Per Cabang)" : namaCabang(data)],
    ["Tanggal unduh", tanggalUnduh],
    ["Satuan", SATUAN_CATATAN],
  ];
  for (const [k, v] of info) {
    const row = sheet.addRow([teksSel(k), teksSel(v)]);
    row.getCell(1).font = { bold: true };
  }
}

function tulisMetrik(sheet: ExcelJS.Worksheet, data: KartuLengkap) {
  const r = data.sekarang;
  const t = turunan(r);
  const total: Cakupan = { a: r, t };
  const cakupan: [Cakupan, Cakupan, Cakupan] = [total, { a: r.bagian.Petshop, t: t.bagian.Petshop }, { a: r.bagian.Klinik, t: t.bagian.Klinik }];

  const kepala = sheet.addRow(["Angka", "Total gabungan", LABEL_BAGIAN.Petshop, LABEL_BAGIAN.Klinik, "Satuan / keterangan"]);
  gayaKepala(kepala, 5); kepala.height = 20;
  const tulisSeksi = (judul: string, satuan: string, baris: BarisMetrik[], tambahan?: () => void) => {
    const seksi = sheet.addRow([teksSel(judul), null, null, null, teksSel(satuan)]); gayaSeksi(seksi, 5);
    for (const m of baris) {
      const row = sheet.addRow([teksSel(m.label), null, null, null, teksSel(m.satuan)]);
      (["Total", "Petshop", "Klinik"] as const).forEach((nama, i) => taruhNilai(row.getCell(2 + i), m.ambil(cakupan[i], nama), m.fmt));
    }
    tambahan?.();
  };
  tulisSeksi("Transaksi", "per invoice / struk", METRIK_TRANSAKSI);
  tulisSeksi("Pelanggan", "per pemilik (bukan per hewan)", METRIK_PELANGGAN, () => {
    const row = sheet.addRow([teksSel("   di antaranya belanja di Petshop dan Klinik"), null, null, null, teksSel("pemilik yang belanja di keduanya (hanya Total gabungan)")]);
    taruhNilai(row.getCell(2), r.pelangganKeduanya, "bil");
  });
  // Kunjungan klinik: hanya milik Klinik (kolom Total/Petshop dibiarkan kosong, sama dengan kartu).
  const seksiKlinik = sheet.addRow([teksSel("Kunjungan klinik"), null, null, null, teksSel("per kedatangan (pemilik + cabang + hari)")]); gayaSeksi(seksiKlinik, 5);
  const klinik: [string, string, Fmt, Nilai][] = [
    ["Kedatangan klinik", `dari ${Math.round(r.kunjunganHewan).toLocaleString("id-ID")} kunjungan hewan`, "bil", r.kunjunganKlinik],
    ["Rata-rata nilai per kedatangan", "omzet klinik ÷ kedatangan", "rp", t.nilaiPerKedatangan],
    ["Invoice per kedatangan", "invoice klinik ÷ kedatangan", "des", t.tagihanPerKedatangan],
    ["Kunjungan hewan", "per hewan (pembanding, bukan kedatangan)", "bil", r.kunjunganHewan],
  ];
  for (const [label, satuan, fmt, nilai] of klinik) {
    const row = sheet.addRow([teksSel(label), null, null, null, teksSel(satuan)]);
    taruhNilai(row.getCell(4), nilai, fmt);
  }
}

function tulisPerUnit(sheet: ExcelJS.Worksheet, data: KartuLengkap) {
  const r = data.sekarang; const t = turunan(r);
  sheet.addRow([]);
  const kepala = sheet.addRow(["Per unit (per invoice / struk)", "Transaksi", "Omzet", "Rata-rata per transaksi", "Bagian"]);
  gayaKepala(kepala, 5); kepala.height = 20;
  for (const k of KANAL_SEMUA) {
    const bagian = BAGIAN_SEMUA.find((b) => UNIT_BAGIAN[b].includes(k)) ?? "";
    const row = sheet.addRow([teksSel(LABEL_KANAL[k]), null, null, null, teksSel(bagian)]);
    taruhNilai(row.getCell(2), r.kanal[k].trx, "bil");
    taruhNilai(row.getCell(3), r.kanal[k].omzet, "rp");
    taruhNilai(row.getCell(4), t.rataPerTrxKanal[k], "rp");
  }
  sheet.addRow([teksSel("Klinik sudah termasuk grooming klinik. Grooming yang dijual lewat kasir masuk Kasir (POS).")]).font = { italic: true, color: { argb: "FF64748B" } };
}

function tulisHariIni(sheet: ExcelJS.Worksheet, data: KartuLengkap) {
  const h = data.hariIni;
  if (!h) return; // periode terpilih sudah "hari ini" / tidak terbaca: kartu juga tidak menampilkan barisnya
  const t = turunan(h);
  sheet.addRow([]);
  const kepala = sheet.addRow([`Hari ini (${h.dari})`, "Total gabungan", null, null, "Satuan / keterangan"]);
  gayaKepala(kepala, 5); kepala.height = 20;
  const baris: [string, Nilai, Fmt, string][] = [
    ["Jumlah transaksi", h.trx, "bil", "per invoice / struk"],
    ["Omzet", h.omzet, "rp", "setelah retur"],
    ["Rata-rata per transaksi", t.rataPerTrx, "rp", "omzet ÷ jumlah transaksi"],
    ["Pelanggan (pemilik)", h.pelangganUnik, "bil", "per pemilik"],
    ["   di antaranya Petshop", h.bagian.Petshop.pelangganUnik, "bil", "per pemilik"],
    ["   di antaranya Klinik", h.bagian.Klinik.pelangganUnik, "bil", "per pemilik"],
    ["Kedatangan klinik", h.kunjunganKlinik, "bil", "pemilik + cabang + hari"],
  ];
  for (const [label, nilai, fmt, satuan] of baris) {
    const row = sheet.addRow([teksSel(label), null, null, null, teksSel(satuan)]);
    taruhNilai(row.getCell(2), nilai, fmt);
  }
}

/** Kalimat rekonsiliasi yang sama dengan catatan di bawah kartu. */
export function kalimatRekonsiliasi(data: KartuLengkap): string {
  const r = data.sekarang; const t = turunan(r);
  return `CS KAMO PUSAT dan struk tanpa pemilik, tidak dihitung pelanggan (transaksi dan omzetnya tetap masuk jumlah transaksi, omzet, dan per unit). `
    + `Omzet ${rpTeks(r.omzet)} = pelanggan ${rpTeks(r.omzetBerpemilik)} + tampungan/tanpa pemilik ${rpTeks(t.tampungan.omzet)}.`;
}

function susunRingkasan(book: ExcelJS.Workbook, data: KartuLengkap, tanggalUnduh: string, semuaCabang: boolean) {
  const sheet = book.addWorksheet(NAMA_LEMBAR.ringkasan, { views: [{ state: "frozen", xSplit: 1 }] });
  sheet.columns = [{ width: 52 }, { width: 22 }, { width: 22 }, { width: 22 }, { width: 60 }];
  tulisInfo(sheet, data, tanggalUnduh, semuaCabang);
  sheet.addRow([]);
  const kosong = data.sekarang.trx === 0 && data.sekarang.kunjunganHewan === 0;
  if (kosong) sheet.addRow([teksSel("Belum ada transaksi pada periode dan cabang ini.")]).font = { italic: true, color: { argb: "FFB45309" } };
  tulisMetrik(sheet, data);
  tulisPerUnit(sheet, data);
  tulisHariIni(sheet, data);
  if (!kosong) {
    sheet.addRow([]);
    const cat = sheet.addRow([teksSel(kalimatRekonsiliasi(data))]);
    cat.font = { italic: true, color: { argb: "FF64748B" } };
  }
}

function susunTeratas(book: ExcelJS.Workbook, data: KartuLengkap) {
  const sheet = book.addWorksheet(NAMA_LEMBAR.teratas, { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = [{ width: 18 }, { width: 10 }, { width: 44 }, { width: 14 }, { width: 22 }];
  gayaKepala(sheet.addRow(["Kelompok", "Peringkat", "Nama pelanggan", "Transaksi", "Total belanja"]), 5);
  const r = data.sekarang;
  const kelompok: [string, PelangganTeratas[]][] = [["Total gabungan", r.top], [LABEL_BAGIAN.Petshop, r.bagian.Petshop.top], [LABEL_BAGIAN.Klinik, r.bagian.Klinik.top]];
  for (const [nama, daftar] of kelompok) {
    if (daftar.length === 0) { sheet.addRow([teksSel(nama), null, teksSel("Belum ada pelanggan berkartu.")]); continue; }
    daftar.forEach((p, i) => {
      const row = sheet.addRow([teksSel(nama), i + 1, teksSel(p.nama), null, null]);
      taruhNilai(row.getCell(4), p.trx, "bil"); taruhNilai(row.getCell(5), p.omzet, "rp");
      row.getCell(2).alignment = { horizontal: "right" };
    });
  }
  sheet.addRow([]);
  sheet.addRow([teksSel("Per pemilik, total belanja (omzet setelah retur). Semua bagian, tanpa CS KAMO PUSAT dan transaksi tanpa pemilik.")]).font = { italic: true, color: { argb: "FF64748B" } };
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 5 } };
}

const DEFINISI: [string, string][] = [
  ["Transaksi", "Satu invoice/struk (kasir, pesanan online, invoice klinik, faktur grosir); yang batal tidak ikut. Dua hewan satu pemilik = dua invoice = dua transaksi."],
  ["Pelanggan", "Satu pemilik berkartu, unik per periode. Dokumen tanpa pemilik tidak dihitung pelanggan."],
  ["Kedatangan", "Satu pemilik + cabang + hari: tiga hewan satu pemilik pada hari yang sama = satu kedatangan."],
  ["Petshop / Klinik", "Petshop = Kasir (POS) + Online + faktur Grosir; Klinik = invoice klinik (termasuk grooming klinik). Pelanggan unik gabungan bukan penjumlahan Petshop + Klinik: pemilik yang belanja di keduanya dihitung satu."],
  ["Pelanggan baru / lama", "Gabungan: belum pernah bertransaksi di cabang mana pun sebelum periode ini. Petshop/Klinik: belum pernah bertransaksi di bagian itu sebelum periode ini."],
  ["Omzet", "Setelah retur, dalam Rupiah. Definisi sama dengan laporan Transaksi per Cabang, Pelanggan per Hari dan Akuisisi."],
  ["CS KAMO PUSAT", "Akun tampungan (kartu awal-awal) dan transaksi tanpa pemilik tidak dihitung pelanggan, pelanggan baru/lama, rata-rata belanja, maupun 5 pelanggan teratas, tetapi tetap masuk jumlah transaksi, omzet, dan per unit. Karena itu hitungan pelanggan di sini bisa lebih kecil daripada laporan lain yang masih memuat CS KAMO PUSAT."],
  ["5 pelanggan teratas", "Memakai omzet yang sama (setelah retur), jadi bisa berbeda dari laporan Pelanggan Teratas yang hanya memuat invoice klinik lunas."],
  ["Pembulatan", "Angka di file dibulatkan seperti di layar: Rupiah dan jumlah ke bilangan utuh, rata-rata transaksi per pelanggan dan invoice per kedatangan satu desimal, porsi pelanggan baru persen utuh. Sel berisi angka sungguhan (bisa dijumlah), bukan teks."],
  ["Per Cabang", "Hanya pada unduhan \"semua cabang\": satu baris per cabang aktif yang boleh dibaca akun ini, periode sama dengan kartu, lalu baris TOTAL SEMUA CABANG. Pelanggan unik di total = pemilik unik lintas cabang, bukan jumlah kolom."],
  ["Tidak ada di file", "Selisih ▲▼ dibanding periode pembanding, serta kartu Dashboard lain (Pendapatan, Laba, Saldo Kas & Bank, Piutang, Laba/Rugi, Beban, Arus kas)."],
];

function susunDefinisi(book: ExcelJS.Workbook, data: KartuLengkap) {
  const sheet = book.addWorksheet(NAMA_LEMBAR.definisi, { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = [{ width: 26 }, { width: 120 }];
  gayaKepala(sheet.addRow(["Istilah", "Penjelasan"]), 2);
  sheet.getRow(1).getCell(2).alignment = { vertical: "middle", horizontal: "left" };
  const baris: [string, string][] = [["Satuan", SATUAN_CATATAN], ...DEFINISI.slice(0, 7), ["Rekonsiliasi", kalimatRekonsiliasi(data)], ...DEFINISI.slice(7)];
  for (const [k, v] of baris) {
    const row = sheet.addRow([teksSel(k), teksSel(v)]);
    row.getCell(1).font = { bold: true };
    row.getCell(1).alignment = { vertical: "top" };
    row.getCell(2).alignment = { vertical: "top", wrapText: true };
  }
}


// ── Sheet "Per Cabang": satu baris per cabang + TOTAL SEMUA CABANG ─────────────────────────────────────────────────────
type KolomCabang = { judul: string; lebar: number; fmt: Fmt; ambil: (r: Ringkasan, t: ReturnType<typeof turunan>) => Nilai };
const TOTAL_PETSHOP_KLINIK = (judul: string, fmt: Fmt, f: (a: AngkaCakupan, t: TurunanCakupan) => Nilai): KolomCabang[] => [
  { judul: `${judul} – Total`, lebar: 18, fmt, ambil: (r, t) => f(r, t) },
  { judul: `${judul} – Petshop`, lebar: 18, fmt, ambil: (r, t) => f(r.bagian.Petshop, t.bagian.Petshop) },
  { judul: `${judul} – Klinik`, lebar: 18, fmt, ambil: (r, t) => f(r.bagian.Klinik, t.bagian.Klinik) },
];
export const KOLOM_PER_CABANG: KolomCabang[] = [
  ...TOTAL_PETSHOP_KLINIK("Transaksi", "bil", (a) => a.trx),
  ...TOTAL_PETSHOP_KLINIK("Omzet", "rp", (a) => a.omzet),
  ...TOTAL_PETSHOP_KLINIK("Rata-rata per transaksi", "rp", (_a, t) => t.rataPerTrx),
  ...TOTAL_PETSHOP_KLINIK("Pelanggan unik", "bil", (a) => a.pelangganUnik),
  { judul: "Pelanggan baru", lebar: 14, fmt: "bil", ambil: (r) => r.pelangganBaru },
  { judul: "Pelanggan lama", lebar: 14, fmt: "bil", ambil: (r) => r.pelangganLama },
  { judul: "Rata-rata belanja per pelanggan", lebar: 20, fmt: "rp", ambil: (_r, t) => t.rataBelanjaPerPelanggan },
  { judul: "Rata-rata transaksi per pelanggan", lebar: 20, fmt: "des", ambil: (_r, t) => t.rataTrxPerPelanggan },
  { judul: "Kedatangan klinik", lebar: 14, fmt: "bil", ambil: (r) => r.kunjunganKlinik },
  { judul: "Kunjungan hewan", lebar: 14, fmt: "bil", ambil: (r) => r.kunjunganHewan },
  { judul: "Rata-rata nilai per kedatangan", lebar: 20, fmt: "rp", ambil: (_r, t) => t.nilaiPerKedatangan },
  { judul: "Transaksi tanpa pemilik / tampungan", lebar: 18, fmt: "bil", ambil: (_r, t) => t.tampungan.trx },
  { judul: "Omzet tanpa pemilik / tampungan", lebar: 20, fmt: "rp", ambil: (_r, t) => t.tampungan.omzet },
];
export const LABEL_TOTAL_SEMUA = "TOTAL SEMUA CABANG";
export const LABEL_TANPA_CABANG = "Tanpa cabang / cabang nonaktif";

/** Transaksi/omzet total yang tidak termasuk satu pun cabang aktif (dokumen tanpa cabang atau cabang nonaktif). 0 bila semua terbagi habis. */
export function selisihTanpaCabang(total: Ringkasan, perCabang: readonly RingkasanCabang[]) {
  const jumlah = (f: (r: Ringkasan) => number) => perCabang.reduce((a, c) => a + f(c.hasil), 0);
  return {
    trx: total.trx - jumlah((r) => r.trx), omzet: total.omzet - jumlah((r) => r.omzet),
    petshopTrx: total.bagian.Petshop.trx - jumlah((r) => r.bagian.Petshop.trx), petshopOmzet: total.bagian.Petshop.omzet - jumlah((r) => r.bagian.Petshop.omzet),
    klinikTrx: total.bagian.Klinik.trx - jumlah((r) => r.bagian.Klinik.trx), klinikOmzet: total.bagian.Klinik.omzet - jumlah((r) => r.bagian.Klinik.omzet),
  };
}

function susunPerCabang(book: ExcelJS.Workbook, data: KartuLengkap, perCabang: readonly RingkasanCabang[]) {
  const sheet = book.addWorksheet(NAMA_LEMBAR.perCabang, { views: [{ state: "frozen", xSplit: 1, ySplit: 1 }] });
  sheet.columns = [{ width: 34 }, ...KOLOM_PER_CABANG.map((k) => ({ width: k.lebar }))];
  const kepala = sheet.addRow(["Cabang", ...KOLOM_PER_CABANG.map((k) => k.judul)]);
  gayaKepala(kepala, KOLOM_PER_CABANG.length + 1); kepala.height = 44;
  const tulisBaris = (nama: string, r: Ringkasan | null, tebal = false) => {
    const row = sheet.addRow([teksSel(nama)]);
    if (r) { const t = turunan(r); KOLOM_PER_CABANG.forEach((k, i) => taruhNilai(row.getCell(2 + i), k.ambil(r, t), k.fmt)); }
    if (tebal) { for (let c = 1; c <= KOLOM_PER_CABANG.length + 1; c++) { row.getCell(c).font = { bold: true }; row.getCell(c).fill = SEKSI_ISI; } }
    return row;
  };
  for (const c of perCabang) tulisBaris(c.nama, c.hasil);

  const total = data.sekarang;
  const sel = selisihTanpaCabang(total, perCabang);
  const adaSelisih = [sel.trx, sel.omzet, sel.petshopTrx, sel.petshopOmzet, sel.klinikTrx, sel.klinikOmzet].some((n) => Math.round(n) !== 0);
  if (adaSelisih) {
    // Hanya transaksi dan omzet yang bisa diturunkan dari selisih; angka pelanggan tidak bisa dibagi per cabang, jadi dibiarkan kosong.
    const row = sheet.addRow([teksSel(LABEL_TANPA_CABANG)]);
    const isi: [number, number, Fmt][] = [[2, sel.trx, "bil"], [3, sel.petshopTrx, "bil"], [4, sel.klinikTrx, "bil"], [5, sel.omzet, "rp"], [6, sel.petshopOmzet, "rp"], [7, sel.klinikOmzet, "rp"]];
    for (const [kol, nilai, fmt] of isi) taruhNilai(row.getCell(kol), nilai, fmt);
    taruhNilai(row.getCell(8), bagi(sel.omzet, sel.trx), "rp"); taruhNilai(row.getCell(9), bagi(sel.petshopOmzet, sel.petshopTrx), "rp"); taruhNilai(row.getCell(10), bagi(sel.klinikOmzet, sel.klinikTrx), "rp");
  }
  tulisBaris(LABEL_TOTAL_SEMUA, total, true);

  sheet.addRow([]);
  const catat = (teks: string) => { sheet.addRow([teksSel(teks)]).font = { italic: true, color: { argb: "FF64748B" } }; };
  const jTrx = perCabang.reduce((a, c) => a + c.hasil.trx, 0) + (adaSelisih ? sel.trx : 0);
  const jOmzet = perCabang.reduce((a, c) => a + c.hasil.omzet, 0) + (adaSelisih ? sel.omzet : 0);
  catat(`Rekonsiliasi: jumlah transaksi seluruh baris cabang${adaSelisih ? " (termasuk baris Tanpa cabang)" : ""} = ${Math.round(jTrx).toLocaleString("id-ID")}, total ${Math.round(total.trx).toLocaleString("id-ID")}; `
    + `omzet ${rpTeks(jOmzet)}, total ${rpTeks(total.omzet)}.`);
  catat("Pelanggan unik, pelanggan baru dan lama pada baris TOTAL = pemilik unik lintas cabang, BUKAN jumlah kolom di atasnya: pemilik yang belanja di 2 cabang dihitung 1 di total (dan 1 di tiap cabang). Jumlah kolom bisa lebih besar dari total.");
  catat("Pelanggan baru = belum punya transaksi di cabang mana pun sebelum periode ini; di baris cabang, pemilik itu tampil sebagai baru di tiap cabang tempat ia belanja pertama kali pada periode ini.");
  catat("Cabang tanpa transaksi tetap tampil dengan 0. Hanya cabang aktif yang boleh dibaca akun ini yang muncul; selisih ke total (dokumen tanpa cabang / cabang nonaktif) ditampilkan di baris Tanpa cabang.");
  catat("CS KAMO PUSAT dan struk tanpa pemilik tidak dihitung pelanggan, tetapi transaksi dan omzetnya tetap masuk jumlah transaksi, omzet, dan per unit.");
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: KOLOM_PER_CABANG.length + 1 } };
}

/** Susun berkas .xlsx dari data kartu. `tanggalUnduh` = teks tanggal/jam WIB (diberikan pemanggil supaya uji deterministik). */
export async function susunBerkasRingkasan(data: KartuLengkap, opsi: { tanggalUnduh: string; perCabang?: readonly RingkasanCabang[] }): Promise<Uint8Array> {
  const book = new ExcelJS.Workbook();
  book.creator = "Kamo Group";
  susunRingkasan(book, data, opsi.tanggalUnduh, !!opsi.perCabang);
  if (opsi.perCabang) susunPerCabang(book, data, opsi.perCabang);
  susunTeratas(book, data);
  susunDefinisi(book, data);
  return new Uint8Array(await book.xlsx.writeBuffer());
}
