// Unduh Excel Dashboard Marketing (permintaan Andri, 1 Des 2026): satu berkas per blok (promo, pelanggan, terlaris, hasil follow up),
// dibentuk di server dari data yang sama dengan layar (muatBlokUnduh, sesi pengguna). Angka ditulis sebagai ANGKA (bukan teks); kolom
// rupiah tidak ada sama sekali untuk peran yang tidak melihat omzet; TANPA nomor HP. Teks dari data lewat teksSel (bukan rumus).
import ExcelJS from "exceljs";
import { FORMAT_BILANGAN, FORMAT_PERSEN, FORMAT_RUPIAH, TIPE_XLSX, teksSel } from "./ringkasan-transaksi-excel";
import {
  JENIS_PROMO, JENIS_TRANSAKSI, LABEL_JENIS_FOLLOWUP, LABEL_JENIS_PROMO, LABEL_JENIS_TRANSAKSI, bagi, tahapCorong, tahapKlinik,
  type HasilFollowUp, type MetrikCorong, type Pelanggan, type Promo, type Terlaris,
} from "./marketing-dashboard";

export { TIPE_XLSX };
export type BlokUnduh = "promo" | "pelanggan" | "terlaris" | "hasil";
export const NAMA_LEMBAR_MARKETING = {
  promo: ["Ringkasan", "Promo", "Voucher", "Kampanye", "Definisi"],
  pelanggan: ["Ringkasan", "Tren", "Aktif", "Baru", "Lama", "Tidur", "Definisi"],
  terlaris: ["Ringkasan", "Semua", "Petshop", "Klinik", "Definisi"],
  hasil: ["Funnel", "Funnel Klinik", "Detail Kontak", "Detail Klinik", "Definisi"],
} as const;

type Fmt = "rp" | "bil" | "persen" | "teks" | "tgl";
type Kolom = { judul: string; fmt: Fmt; lebar?: number };
type Sel = string | number | null | undefined;
const NUMFMT: Record<Fmt, string | undefined> = { rp: FORMAT_RUPIAH, bil: FORMAT_BILANGAN, persen: "0.0%", teks: undefined, tgl: undefined };
void FORMAT_PERSEN;

const KEPALA_ISI: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF17365D" } };
const KEPALA_FONT: Partial<ExcelJS.Font> = { bold: true, color: { argb: "FFFFFFFF" } };

/** Sheet dengan baris judul + info, lalu tabel (kepala biru tua, panes beku, filter otomatis, lebar tetap). */
function lembar(book: ExcelJS.Workbook, nama: string, judul: string, info: [string, string][], kolom: Kolom[], baris: Sel[][]) {
  const s = book.addWorksheet(nama);
  s.addRow([teksSel(judul)]).font = { bold: true, size: 13 };
  for (const [k, v] of info) { const r = s.addRow([teksSel(k), teksSel(v)]); r.getCell(1).font = { bold: true }; }
  s.addRow([]);
  const awal = s.rowCount + 1;
  const kepala = s.addRow(kolom.map((k) => k.judul));
  kolom.forEach((_, i) => { const c = kepala.getCell(i + 1); c.font = KEPALA_FONT; c.fill = KEPALA_ISI; c.alignment = { vertical: "middle", horizontal: i === 0 ? "left" : "center", wrapText: true }; });
  kepala.height = 22;
  for (const b of baris) {
    const r = s.addRow([]);
    kolom.forEach((k, i) => {
      const v = b[i];
      const c = r.getCell(i + 1);
      if (v === null || v === undefined) { if (k.fmt !== "teks" && v === null) { c.value = "—"; c.alignment = { horizontal: "right" }; } return; }
      if (typeof v === "number") {
        if (!Number.isFinite(v)) { c.value = "—"; c.alignment = { horizontal: "right" }; return; }
        c.value = k.fmt === "persen" ? Math.round(v * 1000) / 1000 : Math.round(v * 100) / 100;
        const f = NUMFMT[k.fmt]; if (f) c.numFmt = f;
        c.alignment = { horizontal: "right" };
      } else c.value = teksSel(String(v));
    });
  }
  kolom.forEach((k, i) => { s.getColumn(i + 1).width = k.lebar ?? (i === 0 ? 34 : 16); });
  s.views = [{ state: "frozen", ySplit: awal }];
  if (baris.length > 0) s.autoFilter = { from: { row: awal, column: 1 }, to: { row: awal, column: kolom.length } };
  return s;
}

function definisi(book: ExcelJS.Workbook, judul: string, baris: string[]) {
  const s = book.addWorksheet("Definisi");
  s.addRow([teksSel(judul)]).font = { bold: true, size: 13 };
  for (const b of baris) { const r = s.addRow([teksSel(b)]); r.alignment = { wrapText: true, vertical: "top" }; }
  s.getColumn(1).width = 130;
}

const ASCII = (t: string) => t.normalize("NFKD").replace(/[^\x20-\x7e]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
export function namaBerkasMarketing(blok: BlokUnduh, utama: { dari: string; sampai: string }, cabang: string): string {
  const periode = utama.dari === utama.sampai ? utama.dari : `${utama.dari}-sd-${utama.sampai}`;
  const judul = { promo: "Promo-Voucher", pelanggan: "Pelanggan", terlaris: "Terlaris", hasil: "Hasil-Follow-Up" }[blok];
  return `Marketing-${judul}_${periode}_${ASCII(cabang).slice(0, 40) || "Semua-cabang"}.xlsx`;
}

type Konteks = { utama: { dari: string; sampai: string; label: string }; cabang: string; tanggalUnduh: string; uang: boolean };
const infoDasar = (k: Konteks): [string, string][] => [
  ["Periode", `${k.utama.label} (${k.utama.dari === k.utama.sampai ? k.utama.dari : `${k.utama.dari} s/d ${k.utama.sampai}`})`],
  ["Cabang", k.cabang || "Semua cabang"], ["Tanggal unduh", k.tanggalUnduh],
];
/** Buang kolom rupiah untuk peran tanpa akses omzet. */
function saring(kolom: Kolom[], baris: Sel[][], uang: boolean): [Kolom[], Sel[][]] {
  if (uang) return [kolom, baris];
  const simpan = kolom.map((k) => k.fmt !== "rp");
  return [kolom.filter((_, i) => simpan[i]), baris.map((b) => b.filter((_, i) => simpan[i]))];
}

// ───────────── promo ─────────────
export async function berkasPromo(p: Promo, k: Konteks): Promise<Uint8Array> {
  const book = new ExcelJS.Workbook(); book.creator = "Kamo Group";
  const ring: Kolom[] = [{ judul: "Jenis", fmt: "teks" }, { judul: "Jumlah promo/kode terpakai", fmt: "bil" }, { judul: "Kali dipakai (dokumen)", fmt: "bil" }, { judul: "Omzet dokumen (Rp)", fmt: "rp" }, { judul: "Potongan (Rp)", fmt: "rp" }, { judul: "Rata-rata nilai (Rp)", fmt: "rp" }];
  const [rk, rb] = saring(ring, JENIS_PROMO.map((j) => [LABEL_JENIS_PROMO[j], p.blok[j].jumlah, p.blok[j].dipakai, p.blok[j].omzet, p.blok[j].diskon, p.blok[j].rata]), k.uang);
  lembar(book, "Ringkasan", "Efektivitas promo & voucher", [...infoDasar(k), ["Dokumen pada periode (kasir + klinik)", String(p.dokumen)],
    ["Promo aktif belum terpakai", String(p.aktifTanpaPakai.promo)], ["Voucher aktif belum terpakai", String(p.aktifTanpaPakai.voucher)]], rk, rb);
  const kol: Kolom[] = [{ judul: "Nama / kode", fmt: "teks", lebar: 42 }, { judul: "Tipe / keterangan", fmt: "teks", lebar: 28 }, { judul: "Status", fmt: "teks" }, { judul: "Kali dipakai (dokumen)", fmt: "bil" },
    { judul: "Baris kena", fmt: "bil" }, { judul: "Omzet dokumen (Rp)", fmt: "rp" }, { judul: "Potongan (Rp)", fmt: "rp" }, { judul: "Rata-rata nilai (Rp)", fmt: "rp" }];
  const lembarNama = { promo: "Promo", voucher: "Voucher", kampanye: "Kampanye" } as const;
  for (const j of JENIS_PROMO) {
    const [kk, bb] = saring(kol, p.blok[j].baris.map((b) => [b.nama, b.tipe, b.status, b.dipakai, b.barisKena, b.omzet, b.diskon, b.rata]), k.uang);
    lembar(book, lembarNama[j], LABEL_JENIS_PROMO[j], infoDasar(k), kk, bb);
  }
  definisi(book, "Definisi", [
    "Kali dipakai = jumlah dokumen (struk kasir selesai + invoice klinik tidak batal) yang memakai promo/voucher/kode; satu dokumen dihitung sekali per promo.",
    "Omzet dokumen = total dokumen setelah retur struk / refund klinik. Potongan promo = potongan per baris yang tercatat (sama dengan laporan Promo); potongan voucher dan kampanye = diskon dokumen di luar diskon baris dan poin (batas atas: menyatu dengan diskon manual).",
    "Kode kampanye hanya dihitung bila struk sudah final pembayarannya (sama dengan database). Struk batal / rencana pembayaran belum final tidak dihitung.",
    "Rupiah hanya untuk peran yang melihat omzet (Owner, Admin, Admin Umum, Finance).",
  ]);
  return new Uint8Array(await book.xlsx.writeBuffer());
}

// ───────────── pelanggan ─────────────
export async function berkasPelanggan(daftar: Pelanggan[], k: Konteks): Promise<Uint8Array> {
  const book = new ExcelJS.Workbook(); book.creator = "Kamo Group";
  const p = daftar[0];
  const ring: Kolom[] = [{ judul: "Angka", fmt: "teks", lebar: 40 }, { judul: "Nilai", fmt: "bil" }, { judul: "Keterangan", fmt: "teks", lebar: 70 }];
  const baris: Sel[][] = [
    ["Pelanggan aktif", p.aktif, "bertransaksi di periode, per pemilik"], ["Pelanggan baru", p.baru, "transaksi pertamanya jatuh di periode"], ["Pelanggan lama (repeat)", p.lama, "sudah bertransaksi sebelum periode"],
    ["Datang 2 hari berbeda atau lebih", p.repeat, "di dalam periode"], [`Tidur > ${p.tidurHari} hari`, p.tidur, `terakhir bertransaksi lebih dari ${p.tidurHari} hari sebelum ${p.acuan}`],
    ["Tidur > 60 hari", p.tidurBucket["60"], ""], ["Tidur > 90 hari", p.tidurBucket["90"], ""], ["Tidur > 180 hari", p.tidurBucket["180"], ""],
    ["Aktif periode sebelumnya", p.periodeLalu.aktif, `${p.periodeLalu.dari} s/d ${p.periodeLalu.sampai}`], ["   di antaranya bertransaksi lagi", p.periodeLalu.kembali, "retensi = baris ini ÷ baris di atasnya"],
    ["Retensi (kembali ÷ aktif periode lalu)", bagi(p.periodeLalu.kembali, p.periodeLalu.aktif), ""],
    ["Transaksi pelanggan berpemilik", p.trx, ""], ["Omzet pelanggan berpemilik (Rp)", p.omzet, "setelah retur"],
  ];
  const [rk, rb] = saring(ring.map((c, i) => (i === 1 ? { ...c, fmt: "bil" as Fmt } : c)), baris.map((b) => b), true);
  const lembarRing = lembar(book, "Ringkasan", "Pelanggan", infoDasar(k), rk, rb.filter((b) => k.uang || !String(b[0]).includes("(Rp)")));
  // persen dan rupiah pada baris tertentu
  lembarRing.eachRow((row) => {
    const label = String(row.getCell(1).value ?? "");
    if (label.startsWith("Retensi")) row.getCell(2).numFmt = "0.0%";
    if (label.includes("(Rp)")) row.getCell(2).numFmt = FORMAT_RUPIAH;
  });
  const tk: Kolom[] = [{ judul: p.trenMingguan ? "Minggu mulai (Senin)" : "Tanggal", fmt: "teks" }, { judul: "Pelanggan aktif", fmt: "bil" }, { judul: "Pelanggan baru", fmt: "bil" }, { judul: "Transaksi", fmt: "bil" }, { judul: "Omzet (Rp)", fmt: "rp" }];
  const [tk2, tb2] = saring(tk, p.tren.map((t) => [t.t, t.aktif, t.baru, t.trx, t.omzet]), k.uang);
  lembar(book, "Tren", "Tren pelanggan", infoDasar(k), tk2, tb2);
  const dk: Kolom[] = [{ judul: "Nama pelanggan", fmt: "teks", lebar: 36 }, { judul: "Transaksi di periode", fmt: "bil" }, { judul: "Omzet di periode (Rp)", fmt: "rp" }, { judul: "Transaksi pertama", fmt: "teks" }, { judul: "Transaksi terakhir", fmt: "teks" },
    { judul: "Hari diam", fmt: "bil" }, { judul: "Cabang pertama", fmt: "teks", lebar: 28 }];
  const nama: Record<string, string> = { aktif: "Aktif", baru: "Baru", lama: "Lama", tidur: "Tidur" };
  for (const d of daftar) {
    if (!d.detailJenis) continue;
    const [kk, bb] = saring(dk, d.detail.map((r) => [r.nama, r.trx, r.omzet, r.pertama, r.terakhir, r.hariDiam, r.cabang]), k.uang);
    lembar(book, nama[d.detailJenis], `Pelanggan ${nama[d.detailJenis].toLowerCase()} (${d.detailTotal} orang${d.detailTotal > d.detail.length ? `, ${d.detail.length} pertama` : ""})`, infoDasar(k), kk, bb);
  }
  definisi(book, "Definisi", [
    "Satuan = pemilik berkartu (customer_id), bukan hewan. Dokumen = struk kasir/online selesai + invoice klinik tidak batal + faktur grosir hidup; akun tampungan CS KAMO PUSAT tidak dihitung pelanggan.",
    "Baru = transaksi pertamanya jatuh di periode (definisi laporan Akuisisi). Lama = sudah bertransaksi sebelum periode. Repeat = datang pada 2 hari berbeda atau lebih dalam periode.",
    "Tidur = terakhir bertransaksi lebih dari N hari (60/90/180) sebelum tanggal acuan; cabang = cabang transaksi pertama (definisi laporan Retensi). Nomor HP tidak ada di berkas ini: lihat CRM › Follow Up.",
    "Retensi = pelanggan aktif periode sebelumnya (rentang sama panjang) yang bertransaksi lagi di periode ini. Riwayat transaksi rinci tercatat sejak 1 Nov 2026.",
  ]);
  return new Uint8Array(await book.xlsx.writeBuffer());
}

// ───────────── terlaris ─────────────
export async function berkasTerlaris(t: Terlaris, k: Konteks): Promise<Uint8Array> {
  const book = new ExcelJS.Workbook(); book.creator = "Kamo Group";
  const rk: Kolom[] = [{ judul: "Bagian", fmt: "teks" }, { judul: "Jumlah terjual", fmt: "bil" }, { judul: "Omzet (Rp)", fmt: "rp" }, { judul: "Jenis barang/layanan", fmt: "bil" }];
  const [r1, r2] = saring(rk, (["semua", "Petshop", "Klinik"] as const).map((b) => [b === "semua" ? "Semua" : b, t.hasil[b].qty, t.hasil[b].omzet, t.hasil[b].jumlahBarang]), k.uang);
  lembar(book, "Ringkasan", "Produk & layanan terlaris", [...infoDasar(k), ["Biaya bukan dagangan (ongkir, registrasi, voucher)", `${t.biayaLain.baris} baris${k.uang && t.biayaLain.omzet !== null ? `, Rp ${Math.round(t.biayaLain.omzet).toLocaleString("id-ID")}` : ""}`]], r1, r2);
  const kol: Kolom[] = [{ judul: "Peringkat jumlah", fmt: "bil" }, { judul: "Barang / layanan", fmt: "teks", lebar: 44 }, { judul: "Jenis", fmt: "teks" }, { judul: "Jumlah terjual", fmt: "bil" }, { judul: "Omzet (Rp)", fmt: "rp" }, { judul: "Transaksi", fmt: "bil" }];
  const lembarNama = { semua: "Semua", Petshop: "Petshop", Klinik: "Klinik" } as const;
  for (const b of ["semua", "Petshop", "Klinik"] as const) {
    const [kk, bb] = saring(kol, t.hasil[b].perQty.map((r, i) => [i + 1, r.nama, r.layanan ? "Layanan" : "Barang", r.qty, r.omzet, r.trx]), k.uang);
    lembar(book, lembarNama[b], `Terlaris — ${lembarNama[b]} (urut jumlah)`, infoDasar(k), kk, bb);
  }
  definisi(book, "Definisi", [
    "Petshop = baris struk kasir + online selesai (faktur grosir belum ikut); Klinik = baris invoice klinik tidak batal. Nilai baris = jumlah × harga − potongan baris (diskon manual menang atas promo).",
    "Biaya bukan dagangan (ongkir, registrasi, voucher, biaya admin) dan barang bernilai nol tidak ikut peringkat. Barang tanpa kode dikelompokkan menurut nama.",
    "Rupiah hanya untuk peran yang melihat omzet. Dihitung di database (menggantikan pembacaan ribuan baris di aplikasi).",
  ]);
  return new Uint8Array(await book.xlsx.writeBuffer());
}

// ───────────── hasil follow up ─────────────
const KOLOM_FUNNEL: Kolom[] = [
  { judul: "Kelompok", fmt: "teks", lebar: 34 }, { judul: "Dihubungi (pelanggan)", fmt: "bil" }, { judul: "Kontak tercatat", fmt: "bil" }, { judul: "Menjawab", fmt: "bil" }, { judul: "% menjawab", fmt: "persen" },
  { judul: "Tertarik", fmt: "bil" }, { judul: "Nanti", fmt: "bil" }, { judul: "Tidak berminat", fmt: "bil" }, { judul: "Tidak diangkat", fmt: "bil" }, { judul: "Nomor salah", fmt: "bil" },
  { judul: "Booking", fmt: "bil" }, { judul: "% booking (dari matang)", fmt: "persen" }, { judul: "Kontak matang", fmt: "bil" }, { judul: "Belum matang", fmt: "bil" },
  { judul: "Datang & transaksi", fmt: "bil" }, { judul: "% datang (dari matang)", fmt: "persen" }, { judul: "% datang dari yang menjawab", fmt: "persen" }, { judul: "Omzet (Rp)", fmt: "rp" },
  { judul: "Rata-rata per pelanggan (Rp)", fmt: "rp" }, { judul: "Omzet per kontak matang (Rp)", fmt: "rp" },
  ...JENIS_TRANSAKSI.flatMap((j): Kolom[] => [{ judul: `${LABEL_JENIS_TRANSAKSI[j]} (pelanggan)`, fmt: "bil" }, { judul: `${LABEL_JENIS_TRANSAKSI[j]} (Rp)`, fmt: "rp" }]),
];
const barisFunnel = (label: string, m: MetrikCorong): Sel[] => {
  const t = tahapCorong(m);
  return [label, m.unik, m.kontak, m.menjawab, t.persenMenjawab, m.tertarik, m.nanti, m.tidakBerminat, m.tidakDiangkat, m.nomorSalah, m.booking, t.persenBooking, m.matang, m.belumMatang,
    m.kembali, t.persenKembali, t.persenKembaliDariMenjawab, m.omzet, t.rataPerPelanggan, t.omzetPerKontak,
    ...JENIS_TRANSAKSI.flatMap((j): Sel[] => [m.jenisTransaksi[j]?.pelanggan ?? 0, m.jenisTransaksi[j]?.omzet ?? (m.omzet === null ? null : 0)])];
};
const KOLOM_KLINIK: Kolom[] = [
  { judul: "Kelompok", fmt: "teks", lebar: 34 }, { judul: "Dijadwalkan (pelanggan)", fmt: "bil" }, { judul: "Sudah diingatkan", fmt: "bil" }, { judul: "% diingatkan", fmt: "persen" }, { judul: "Selesai manual (staf)", fmt: "bil" },
  { judul: "Jadwal matang", fmt: "bil" }, { judul: "Belum matang", fmt: "bil" }, { judul: "Datang kembali (±7 hari)", fmt: "bil" }, { judul: "% datang (dari matang)", fmt: "persen" },
  { judul: "Datang: diingatkan", fmt: "bil" }, { judul: "Matang: diingatkan", fmt: "bil" }, { judul: "% datang: diingatkan", fmt: "persen" },
  { judul: "Datang: belum diingatkan", fmt: "bil" }, { judul: "Matang: belum diingatkan", fmt: "bil" }, { judul: "% datang: belum diingatkan", fmt: "persen" },
  { judul: "Omzet (Rp)", fmt: "rp" }, { judul: "Rata-rata per pelanggan (Rp)", fmt: "rp" },
  ...JENIS_TRANSAKSI.flatMap((j): Kolom[] => [{ judul: `${LABEL_JENIS_TRANSAKSI[j]} (pelanggan)`, fmt: "bil" }, { judul: `${LABEL_JENIS_TRANSAKSI[j]} (Rp)`, fmt: "rp" }]),
];
const barisKlinik = (label: string, m: MetrikCorong): Sel[] => {
  const t = tahapKlinik(m);
  return [label, m.unik, m.diingatkan, t.persenDiingatkan, m.selesaiManual, m.matang, m.belumMatang, m.kembali, t.persenKembali, m.kembaliDiingatkan, m.matangDiingatkan, t.persenKembaliDiingatkan,
    m.kembaliBelumDiingatkan, m.matangBelumDiingatkan, t.persenKembaliBelumDiingatkan, m.omzet, t.omzetPerPelanggan,
    ...JENIS_TRANSAKSI.flatMap((j): Sel[] => [m.jenisTransaksi[j]?.pelanggan ?? 0, m.jenisTransaksi[j]?.omzet ?? (m.omzet === null ? null : 0)])];
};

export async function berkasHasil(h: HasilFollowUp, k: Konteks): Promise<Uint8Array> {
  const book = new ExcelJS.Workbook(); book.creator = "Kamo Group";
  const info: [string, string][] = [...infoDasar(k), ["Jendela datang", `${h.hari} hari sesudah tanggal kontak`], ["Sifat angka", "KORELASI, bukan bukti sebab-akibat (pelanggan bisa datang tanpa dihubungi)"],
    ["Booking online", h.bookingTabel > 0 ? "dicocokkan lewat nomor HP" : "BELUM TERBACA: belum ada satu pun booking online tercatat di sistem"],
    ["Pembanding (lama tidak balik, tidak dihubungi)", h.kontak.pembanding.matang ? `${h.kontak.pembanding.kembali} dari ${h.kontak.pembanding.populasi} kembali dalam ${h.hari} hari` : "belum matang"]];
  const barisK: Sel[][] = [barisFunnel("SEMUA", h.kontak.total)];
  const tambah = (kelompok: string, daftar: MetrikCorong[], terjemah?: Record<string, string>) => {
    for (const m of daftar) barisK.push(barisFunnel(`${kelompok}: ${terjemah?.[m.kunci] ?? m.label}`, m));
  };
  tambah("Jenis follow up", h.kontak.perJenis, LABEL_JENIS_FOLLOWUP); tambah("Cabang", h.kontak.perCabang); tambah("Staf pencatat", h.kontak.perStaf);
  const [fk, fb] = saring(KOLOM_FUNNEL, barisK, k.uang);
  lembar(book, "Funnel", "Hasil Follow Up — corong marketing", info, fk, fb);
  const barisC: Sel[][] = [barisKlinik("SEMUA", h.klinik.total)];
  for (const m of h.klinik.perJenis) barisC.push(barisKlinik(`Jenis jadwal: ${m.label}`, m));
  for (const m of h.klinik.perCabang) barisC.push(barisKlinik(`Cabang: ${m.label}`, m));
  const [ck, cb] = saring(KOLOM_KLINIK, barisC, k.uang);
  lembar(book, "Funnel Klinik", "Pengingat klinik (follow_ups)", info, ck, cb);
  const dk: Kolom[] = [{ judul: "Pelanggan", fmt: "teks", lebar: 34 }, { judul: "Tanggal kontak", fmt: "teks" }, { judul: "Jenis follow up", fmt: "teks", lebar: 24 }, { judul: "Hasil kontak", fmt: "teks" }, { judul: "Staf pencatat", fmt: "teks", lebar: 24 },
    { judul: "Cabang", fmt: "teks", lebar: 26 }, { judul: "Jumlah kontak", fmt: "bil" }, { judul: "Status", fmt: "teks" }, { judul: "Tanggal transaksi", fmt: "teks" }, { judul: "Bagian", fmt: "teks" }, { judul: "Jenis transaksi", fmt: "teks", lebar: 36 }, { judul: "Nilai (Rp)", fmt: "rp" }];
  const status = (r: { matang: boolean; kembali: boolean }) => (r.kembali ? "Datang" : r.matang ? "Tidak datang" : "Belum matang");
  const jt = (a: string[]) => a.map((j) => LABEL_JENIS_TRANSAKSI[j as keyof typeof LABEL_JENIS_TRANSAKSI] ?? j).join(", ");
  const [dk2, db2] = saring(dk, h.detailKontak.map((r) => [r.nama, r.tglKontak, LABEL_JENIS_FOLLOWUP[r.jenis] ?? r.jenis, r.hasil, r.staf, r.cabang, r.jumlahKontak, status(r), r.tglTransaksi, r.bagian, jt(r.jenisTransaksi), r.nilai]), k.uang);
  lembar(book, "Detail Kontak", `Detail per pelanggan — kontak marketing (${h.detailKontak.length} baris; tanpa nomor HP)`, info, dk2, db2);
  const ck2: Kolom[] = [{ judul: "Pelanggan", fmt: "teks", lebar: 34 }, { judul: "Jenis jadwal", fmt: "teks" }, { judul: "Tanggal jadwal", fmt: "teks" }, { judul: "Jumlah jadwal", fmt: "bil" }, { judul: "Status jadwal", fmt: "teks" }, { judul: "Sudah diingatkan", fmt: "teks" },
    { judul: "Cabang", fmt: "teks", lebar: 26 }, { judul: "Status datang", fmt: "teks" }, { judul: "Tanggal transaksi", fmt: "teks" }, { judul: "Bagian", fmt: "teks" }, { judul: "Jenis transaksi", fmt: "teks", lebar: 36 }, { judul: "Nilai (Rp)", fmt: "rp" }];
  const [dc2, dcb] = saring(ck2, h.detailKlinik.map((r) => [r.nama, r.jenis, r.tglJadwal, r.jumlahJadwal, r.status, r.diingatkan ? "ya" : "belum", r.cabang, status(r), r.tglTransaksi, r.bagian, jt(r.jenisTransaksi), r.nilai]), k.uang);
  lembar(book, "Detail Klinik", `Detail per pelanggan — pengingat klinik (${h.detailKlinik.length} baris; tanpa nomor HP)`, info, dc2, dcb);
  definisi(book, "Definisi — Hasil Follow Up", [
    "KORELASI, bukan bukti sebab-akibat: pelanggan yang dihubungi bisa saja datang tanpa dihubungi. Pembanding: pelanggan 'lama tidak balik' yang tidak dihubungi (marketing) dan yang belum diingatkan (klinik).",
    "Satuan = pelanggan (pemilik). Dihubungi berkali-kali di periode dihitung sekali: kontak PERTAMA di periode; jumlah seluruh kontak di kolom 'Kontak tercatat'. Akun tampungan CS KAMO PUSAT tidak dihitung.",
    `Menjawab = hasil Tertarik / Nanti / Tidak berminat; tidak menjawab = Tidak diangkat / Nomor salah. Datang & transaksi = transaksi PERTAMA pemilik yang sama sesudah waktu kontak dan paling lama ${h.hari} hari sesudah tanggal kontak (hewan boleh beda).`,
    "Transaksi = struk kasir/online selesai, invoice klinik tidak batal, faktur grosir hidup. Transaksi sebelum kontak, batal, dan transaksi kedua dst tidak dihitung. Faktur grosir hanya berisi tanggal: yang bertanggal sama dengan kontak tidak dihitung.",
    "Belum matang = tanggal kontak (atau jadwal + 7 hari untuk klinik) + jendela belum lewat: tetap masuk Dihubungi, tidak masuk persen datang. Persen datang = datang ÷ kontak matang.",
    "Jenis transaksi per baris: Vaksin (kategori VAKSIN*/PROMO VACCINE atau nama vaksin pada jasa/paket), Grooming (jasa/paket grooming), Berobat (konsultasi, tindakan, rawat inap, obat, BMHP klinik), Belanja produk (petshop dan barang dagangan di klinik), Lainnya (registrasi, ongkir, voucher). Omzet satu transaksi dibagi ke jenis sebanding nilai baris; satu transaksi bisa memuat beberapa jenis.",
    "Pengingat klinik: jadwal follow up dokter (follow_ups) bertanggal di periode, status Batal dibuang, satu pelanggan satu baris (jadwal paling awal). Datang = transaksi pemilik yang sama antara 7 hari sebelum dan 7 hari sesudah tanggal jadwal, selain transaksi kunjungan asal. 'Selesai' diisi manual staf; 'diingatkan' = tombol WhatsApp ditekan (reminded_at).",
    "Booking online: tabel bookings menyimpan nomor HP, bukan pelanggan; dicocokkan lewat nomor HP ternormalisasi (booking sesudah kontak, bukan ditolak/batal). Bila tabel booking kosong tahap ini 'belum terbaca'.",
    "Berkas ini tidak memuat nomor HP. Rupiah hanya untuk peran yang melihat omzet.",
  ]);
  return new Uint8Array(await book.xlsx.writeBuffer());
}
