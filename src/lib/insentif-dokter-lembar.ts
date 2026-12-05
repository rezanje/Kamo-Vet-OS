// Lembar "Rincian Insentif Dokter" untuk DOKTER (versi cetak sederhana, permintaan Mba Anisa, Finance, Des 2026):
// "terlalu banyak tulisan tidak perlu ... ini kan akan dikirim ke masing masing nama dokter ... buat lah semudah mungkin dibacanya"
// dan "yang tidak ada insentif, tidak perlu masuk printout". Tata letak mengikuti desain acuan Mba Anisa.
//
// Logika murni, hanya PENYAJIAN dari HasilInsentif. Angka insentif TIDAK dihitung ulang di sini: total, omset dan
// insentif per cabang diambil apa adanya dari hitungInsentifDokter, jadi lembar dokter = layar = Excel = versi lengkap.
// Tidak tampil sama sekali di lembar dokter: baris Rp 0 (isi paket), seluruh kelompok "Tidak ada insentif" (juga tidak ada
// hitungannya), peringatan data, total semua dokter, catatan omset panjang.

import { labelPersen, normalisasiItem, type BarisInsentif, type BlokDokter, type HasilInsentif } from "./insentif-dokter";

export const CATATAN_DARI_PENJUAL_LEMBAR = "dihitung dari isian Penjual";

export type BarisLembar = {
  id: string;
  tanggal: string;
  dokumen: string;
  /** "Pelanggan / Pasien" (hanya pelanggan bila pasien kosong). */
  pelangganPasien: string;
  item: string;
  qty: number;
  /** V/X/Y/Z: nilai netto baris; A/B (rincian): insentif baris. */
  nilai: number;
  dariPenjual: boolean;
  retur: boolean;
};
export type CabangLembar = {
  cabangId: string | null;
  cabang: string;
  /** V/X/Y/Z: omset cabang (netto, belum dibulatkan) dan persen; A/B: null. */
  omset: number | null;
  persen: number | null;
  /** Insentif cabang itu (V/X/Y/Z: dari hitungInsentifDokter; A/B: jumlah baris insentif cabang itu). */
  insentif: number;
  baris: BarisLembar[];
};
export type RekapItemLembar = { item: string; qty: number; tarif: number | null; total: number; dariPenjual: boolean };
export type LembarDokter = {
  employeeId: string;
  nama: string;
  kategori: string;
  jenis: "persen" | "nominal";
  persen: number;
  /** Total insentif dokter = BlokDokter.total (tidak dihitung ulang). */
  total: number;
  cabang: CabangLembar[];
  /** A/B: rekap per item (insentif per satuan x jumlah), terbesar dulu. Kosong untuk V/X/Y/Z. */
  rekap: RekapItemLembar[];
  /** A/B: rincian per transaksi ikut dicetak (hanya bila rincian=1). V/X/Y/Z: selalu true (itulah tabelnya). */
  tampilRincian: boolean;
  adaDariPenjual: boolean;
  /** Jumlah baris transaksi yang dihitung (V/X/Y/Z: baris pembentuk omset; A/B: baris yang mendapat insentif). */
  jumlahBaris: number;
  /** Ada insentif sama sekali (baris yang dihitung)? */
  adaIsi: boolean;
};

const BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"] as const;
const BULAN_PANJANG = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"] as const;

const bulatAtas = (n: number): number => Math.sign(n) * Math.round(Math.abs(n));
const titikRibuan = (n: number | string): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");

/** "Rp 43.469" / "-Rp 5.000": rupiah utuh (pembulatan setengah ke atas). */
export const rupiahUtuh = (n: number): string => {
  const b = bulatAtas(n);
  return `${b < 0 ? "-" : ""}Rp ${titikRibuan(Math.abs(b))}`;
};
/** "Rp 620.988,64": dua desimal, dipakai untuk nilai netto dan omset (sama dengan desain acuan). */
export const rupiahDesimal = (n: number): string => {
  const sen = Math.round(Math.abs(n) * 100);
  return `${n < 0 && sen > 0 ? "-" : ""}Rp ${titikRibuan(Math.floor(sen / 100))},${String(sen % 100).padStart(2, "0")}`;
};
/** Jumlah (qty): koma desimal hanya bila perlu. */
export const angkaQty = (n: number): string => {
  const r = Math.round(n * 100) / 100;
  const [bulat, desimal] = Math.abs(r).toFixed(2).replace(/0+$/, "").replace(/\.$/, "").split(".");
  return `${r < 0 ? "-" : ""}${titikRibuan(Number(bulat))}${desimal ? `,${desimal}` : ""}`;
};

/** "2026-11-05" -> "05 Nov". */
export function tanggalPendek(tanggal: string): string {
  const [, bulan, hari] = tanggal.split("-");
  return `${hari} ${BULAN[Number(bulan) - 1] ?? bulan}`;
}
const tglPanjang = (t: string): string => `${Number(t.slice(8, 10))} ${BULAN_PANJANG[Number(t.slice(5, 7)) - 1]} ${t.slice(0, 4)}`;

/** "1–30 November 2026", "28 Oktober – 5 November 2026", "5 November 2026" (tanggal WIB, yyyy-mm-dd). */
export function labelPeriode(dari: string, sampai: string): string {
  if (dari === sampai) return tglPanjang(dari);
  const hari = (t: string) => String(Number(t.slice(8, 10)));
  if (dari.slice(0, 7) === sampai.slice(0, 7)) return `${hari(dari)}–${tglPanjang(sampai)}`;
  if (dari.slice(0, 4) === sampai.slice(0, 4)) return `${hari(dari)} ${BULAN_PANJANG[Number(dari.slice(5, 7)) - 1]} – ${tglPanjang(sampai)}`;
  return `${tglPanjang(dari)} – ${tglPanjang(sampai)}`;
}

/** "05 Des 2026 14:30 WIB" dari waktu absolut (WIB = UTC+7, tanpa bergantung pada ICU/zona server). */
export function labelDicetak(sekarang: Date): string {
  const w = new Date(sekarang.getTime() + 7 * 3600_000);
  const dua = (n: number) => String(n).padStart(2, "0");
  return `${dua(w.getUTCDate())} ${BULAN[w.getUTCMonth()]} ${w.getUTCFullYear()} ${dua(w.getUTCHours())}:${dua(w.getUTCMinutes())} WIB`;
}

/** Sel TARIF INSENTIF: "7% dari omset cabang" atau "Nominal per tindakan". */
export const labelTarif = (l: Pick<LembarDokter, "jenis" | "persen">): string =>
  l.jenis === "persen" ? `${labelPersen(l.persen)} dari omset cabang` : "Nominal per tindakan";

/** Nama klinik lengkap untuk subtitle/sel CABANG ("Cimanggu" -> "Kamo Pets Clinic Cimanggu"; nama yang sudah memuat "Pets Clinic" apa adanya). */
export const namaKlinik = (cabang: string): string => (/pets\s+clinic/i.test(cabang) ? cabang : `Kamo Pets Clinic ${cabang}`);

/** Subtitle: "KAMO PETS CLINIC CIMANGGU • PERIODE 1–30 NOVEMBER 2026"; lebih dari satu cabang: tanpa nama cabang. */
export function labelSubjudul(cabang: readonly string[], dari: string, sampai: string): string {
  const periode = `PERIODE ${labelPeriode(dari, sampai).toUpperCase()}`;
  return `${cabang.length === 1 ? namaKlinik(cabang[0]).toUpperCase() : "KAMO PETS CLINIC"} • ${periode}`;
}

const namaItem = (r: BarisInsentif): string => r.item.replace(/^(Retur|Refund) · /, "").trim();

const keBarisLembar = (r: BarisInsentif, nilai: number): BarisLembar => ({
  id: r.id, tanggal: r.tanggal, dokumen: r.dokumen,
  pelangganPasien: `${r.pelanggan}${r.pasien && r.pasien !== "—" ? ` / ${r.pasien}` : ""}`,
  item: r.item, qty: r.qty, nilai, dariPenjual: r.dariPenjual === true, retur: r.retur,
});
const urutBaris = (a: BarisLembar, b: BarisLembar): number =>
  a.tanggal.localeCompare(b.tanggal) || a.dokumen.localeCompare(b.dokumen, "id", { numeric: true }) || a.id.localeCompare(b.id);

export type OpsiLembar = {
  /** "1" = A/B: rincian per transaksi ikut dicetak setelah rekap per item. Bawaan: tidak (rekap per item saja). */
  rincian?: string;
};

export function susunLembarDokter(b: BlokDokter, opsi: OpsiLembar = {}): LembarDokter {
  const persen = b.perCabang.length > 0 || ["V", "X", "Y", "Z"].includes(b.kategori);
  const barisAda: BarisInsentif[] = persen ? b.perCabang.flatMap((c) => c.lines) : b.baris;
  let cabang: CabangLembar[];
  let rekap: RekapItemLembar[] = [];
  if (persen) {
    cabang = b.perCabang.map((c) => ({
      cabangId: c.cabangId, cabang: c.cabang, omset: c.omset, persen: c.persen, insentif: c.insentif,
      baris: c.lines.map((r) => keBarisLembar(r, r.netto)).sort(urutBaris),
    }));
  } else {
    const perCabang = new Map<string, CabangLembar>();
    for (const r of b.baris) {
      const kunci = r.cabangId ?? `nama:${r.cabang}`;
      const c = perCabang.get(kunci) ?? { cabangId: r.cabangId, cabang: r.cabang, omset: null, persen: null, insentif: 0, baris: [] };
      c.insentif += r.insentif ?? 0;
      if ((r.insentif ?? 0) !== 0) c.baris.push(keBarisLembar(r, r.insentif ?? 0));
      perCabang.set(kunci, c);
    }
    cabang = [...perCabang.values()]
      .map((c) => ({ ...c, baris: c.baris.sort(urutBaris) }))
      .sort((x, y) => x.cabang.localeCompare(y.cabang, "id", { sensitivity: "base", numeric: true }));
    const grup = new Map<string, RekapItemLembar>();
    for (const r of b.baris.filter((x) => (x.insentif ?? 0) !== 0)) {
      const kunci = `${normalisasiItem(namaItem(r))}|${r.tarif ?? ""}`;
      const g = grup.get(kunci) ?? { item: namaItem(r), qty: 0, tarif: r.tarif, total: 0, dariPenjual: false };
      g.qty += r.qty; g.total += r.insentif ?? 0; g.dariPenjual = g.dariPenjual || r.dariPenjual === true;
      grup.set(kunci, g);
    }
    rekap = [...grup.values()].sort((x, y) => y.total - x.total || x.item.localeCompare(y.item, "id", { sensitivity: "base", numeric: true }));
  }
  return {
    employeeId: b.employeeId, nama: b.nama, kategori: b.kategori, jenis: persen ? "persen" : "nominal", persen: b.persen, total: b.total,
    cabang, rekap, tampilRincian: persen ? true : opsi.rincian === "1",
    adaDariPenjual: barisAda.some((r) => r.dariPenjual === true),
    jumlahBaris: persen ? barisAda.length : b.baris.filter((r) => (r.insentif ?? 0) !== 0).length,
    adaIsi: persen ? b.perCabang.length > 0 : b.baris.length > 0,
  };
}

/** Satu lembar per dokter. Tanpa saringan dokter, dokter tanpa baris insentif sama sekali tidak dicetak (jumlahnya dikembalikan). */
export function susunLembarSemua(hasil: HasilInsentif, opsi: OpsiLembar & { dokterDipilih?: boolean } = {}): { lembar: LembarDokter[]; dilewati: number } {
  const semua = hasil.dokter.map((b) => susunLembarDokter(b, opsi));
  if (opsi.dokterDipilih) return { lembar: semua, dilewati: 0 };
  const lembar = semua.filter((l) => l.adaIsi);
  return { lembar, dilewati: semua.length - lembar.length };
}
