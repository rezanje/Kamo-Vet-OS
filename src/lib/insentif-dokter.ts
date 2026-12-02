// Laporan Insentif Dokter — logika murni (tanpa database), dites di __tests__/insentif-dokter.test.ts.
//
// Permintaan Mba Anisa (Finance Kamo): menu baru di Laporan untuk klasifikasi insentif dokter dari
// Insentif_new.xlsx. Hanya RINCIAN (tidak ada rekap per dokter); satu baris total insentif di ujung blok
// tiap dokter tetap ada karena dipakai penggajian.
//
// ATURAN
//   - Kategori V, X, Y, Z : insentif = persen x OMSET dokter itu PER CABANG. Omset = jumlah netto baris penjualan
//     yang diatribusikan ke dokter itu (peran "Dokter") di cabang tersebut — baris, atribusi, dan nilai netto yang
//     sama dengan laporan Penjualan per Tenaga Penjual, jadi angkanya sama dengan laporan itu. Baris kepala item Grup
//     membawa nilai paket dan baris isinya bernilai nol, jadi tidak ada hitung ganda. Retur/refund bernilai negatif
//     dan mengurangi omset cabangnya.
//   - Kategori A dan B    : insentif tetap per item = nominal (kolom A atau B daftar item) x qty untuk tiap baris
//     bernilai yang diatribusikan ke dokter itu dan namanya ada di daftar. Baris isi paket (netto nol) tidak
//     mendapat insentif; kepala paket cocok memakai nama Grupnya. Retur/refund (qty negatif) membalik insentif
//     baris asalnya. Baris yang namanya tidak ada di daftar mendapat 0 dan ditampilkan di kelompok "Tidak ada insentif".
//   - Isian Penjual (permintaan Mba Anisa, Des 2026): baris tanpa pelaksana (service_performers kosong) yang punya
//     Penjual SKU = dokter berkategori A/B pada daftar dihitung untuk dokter itu seperti baris peran Dokter (nominal x qty;
//     baris netto 0 tetap tanpa insentif), dengan penanda "Dihitung dari isian Penjual" pada Alasan. Baris yang punya
//     pelaksana tidak pernah dihitung dua kali (pelaksana menang). Untuk V/X/Y/Z baris Penjual TIDAK masuk omset, karena
//     omset harus sama dengan kolom peran Dokter laporan Penjualan per Tenaga Penjual. Penjual bukan dokter berkategori
//     tetap di "Tidak ada insentif".
//   - Dua kelompok baris per dokter (permintaan lanjutan Mba Anisa), supaya insentif yang terlewat mudah dicek:
//       "Ada insentif"       : baris yang dihitung (A/B: ada di daftar; V/X/Y/Z: semua baris bernilai = basis omset cabang);
//       "Tidak ada insentif" : baris yang tidak dihitung, masing-masing dengan alasannya (item tidak ada di daftar,
//                              nilai netto 0 = isi paket/gratis, atau tercatat sebagai Penjual dokumen lama
//                              pada dokter V/X/Y/Z).
//     Total insentif HANYA dari kelompok "Ada insentif".
//   - Pembulatan: tiap baris insentif dibulatkan ke rupiah utuh (setengah ke atas); total = jumlah baris yang
//     tampil, jadi layar, Excel, dan cetak selalu sama.

import {
  INSENTIF_ALIAS_ITEM, INSENTIF_ALIAS_ITEM_CABANG, INSENTIF_DOKTER, INSENTIF_ITEM_NOMINAL,
  type AliasItemCabangConfig, type AliasItemConfig, type DokterInsentifConfig, type ItemNominalConfig, type KategoriInsentif,
} from "./insentif-dokter-config";
import type { AtribusiPenjual, BarisPenjual } from "./laporan-tenaga-penjual";
import { PosDecimal } from "./pos-money";

export type { KategoriInsentif };
export const KATEGORI_PERSEN: readonly KategoriInsentif[] = ["V", "X", "Y", "Z"];
export const KATEGORI_NOMINAL: readonly KategoriInsentif[] = ["A", "B"];

// ── Normalisasi ───────────────────────────────────────────────────────────────

/** Nama dokter: huruf kecil, titik/koma dibuang, spasi dirapatkan ("DRH. ANLISIA " == "drh anlisia"). */
export const normalisasiNamaDokter = (nama: string): string =>
  nama.toLocaleLowerCase("id-ID").replace(/[.,]/g, " ").replace(/\s+/g, " ").trim();

/** Nama item: potong spasi tepi, tanpa beda huruf besar/kecil, spasi ganda dirapatkan. */
export const normalisasiItem = (nama: string): string =>
  nama.trim().toLocaleLowerCase("id-ID").replace(/\s+/g, " ");

/** Kunci longgar hanya untuk mendeteksi nama yang MIRIP (tanda baca/spasi berbeda); tidak dipakai membayar. */
export const kunciLonggar = (nama: string): string =>
  nama.toLocaleLowerCase("id-ID").replace(/[^\p{L}\p{N}]+/gu, "");

// ── Pencocokan dokter dengan karyawan ─────────────────────────────────────────

export type KaryawanRingkas = { id: string; nama: string };

export type HasilPencocokanDokter = {
  /** employeeId → konfigurasi dokternya. */
  perKaryawan: Map<string, DokterInsentifConfig>;
  /** Dokter pada daftar yang tidak ketemu di data karyawan. */
  tidakCocok: DokterInsentifConfig[];
  /** Nama dokter yang cocok dengan lebih dari satu karyawan (semuanya ikut dihitung). */
  ganda: { dokter: DokterInsentifConfig; karyawanIds: string[] }[];
  /** Nama pada daftar yang sama setelah normalisasi (kesalahan berkas sumber). */
  kembarDiDaftar: string[];
};

export function cocokkanDokter(
  karyawan: readonly KaryawanRingkas[],
  daftar: readonly DokterInsentifConfig[] = INSENTIF_DOKTER,
): HasilPencocokanDokter {
  const perNama = new Map<string, string[]>();
  for (const k of karyawan) {
    const kunci = normalisasiNamaDokter(k.nama);
    perNama.set(kunci, [...(perNama.get(kunci) ?? []), k.id]);
  }
  const perKaryawan = new Map<string, DokterInsentifConfig>();
  const tidakCocok: DokterInsentifConfig[] = [];
  const ganda: HasilPencocokanDokter["ganda"] = [];
  const terlihat = new Set<string>();
  const kembarDiDaftar: string[] = [];
  for (const dokter of daftar) {
    const kunci = normalisasiNamaDokter(dokter.nama);
    if (terlihat.has(kunci)) kembarDiDaftar.push(dokter.nama);
    terlihat.add(kunci);
    const ids = perNama.get(kunci) ?? [];
    if (ids.length === 0) { tidakCocok.push(dokter); continue; }
    if (ids.length > 1) ganda.push({ dokter, karyawanIds: ids });
    for (const id of ids) perKaryawan.set(id, dokter);
  }
  return { perKaryawan, tidakCocok, ganda, kembarDiDaftar };
}

// ── Pencocokan item (kategori A dan B) ────────────────────────────────────────

export type IndeksItem = {
  tepat: Map<string, ItemNominalConfig>;
  longgar: Map<string, ItemNominalConfig>;
  /** Nama item SISTEM (dinormalisasi) -> item pada daftar; dicek lebih dulu daripada `tepat`. */
  alias: Map<string, ItemNominalConfig>;
  /** id cabang -> (nama item SISTEM dinormalisasi -> item pada daftar); dicek paling dulu, sebelum `alias` dan `tepat`. */
  aliasCabang: Map<string, Map<string, ItemNominalConfig>>;
  /** Nama item pada daftar yang kembar setelah normalisasi. */
  kembar: string[];
  /** Alias yang tidak dapat dipakai: tujuan tidak ada di daftar, atau nama sistem yang sama punya dua tujuan berbeda. */
  aliasBermasalah: { sistem: string; daftar: string; masalah: string }[];
};

export function bangunIndeksItem(
  daftar: readonly ItemNominalConfig[] = INSENTIF_ITEM_NOMINAL,
  daftarAlias: readonly AliasItemConfig[] = INSENTIF_ALIAS_ITEM,
  daftarAliasCabang: readonly AliasItemCabangConfig[] = INSENTIF_ALIAS_ITEM_CABANG,
): IndeksItem {
  const tepat = new Map<string, ItemNominalConfig>();
  const longgar = new Map<string, ItemNominalConfig>();
  const kembar: string[] = [];
  for (const item of daftar) {
    const k = normalisasiItem(item.item);
    if (tepat.has(k)) kembar.push(item.item); else tepat.set(k, item);
    const l = kunciLonggar(item.item);
    if (!longgar.has(l)) longgar.set(l, item);
  }
  const alias = new Map<string, ItemNominalConfig>();
  const aliasBermasalah: IndeksItem["aliasBermasalah"] = [];
  for (const a of daftarAlias) {
    const tujuan = tepat.get(normalisasiItem(a.daftar));
    if (!tujuan) { aliasBermasalah.push({ ...a, masalah: "Tujuan alias tidak ada di daftar nominal insentif" }); continue; }
    const k = normalisasiItem(a.sistem);
    const lama = alias.get(k);
    if (lama && lama !== tujuan) { aliasBermasalah.push({ ...a, masalah: `Nama sistem ini sudah beralias ke \"${lama.item}\"` }); continue; }
    alias.set(k, tujuan);
  }
  const aliasCabang = new Map<string, Map<string, ItemNominalConfig>>();
  for (const a of daftarAliasCabang) {
    const label = `${a.cabang}: ${a.sistem}`;
    const tujuan = tepat.get(normalisasiItem(a.daftar));
    if (!tujuan) { aliasBermasalah.push({ sistem: label, daftar: a.daftar, masalah: "Tujuan alias cabang tidak ada di daftar nominal insentif" }); continue; }
    const peta = aliasCabang.get(a.cabangId) ?? new Map<string, ItemNominalConfig>();
    const k = normalisasiItem(a.sistem);
    const lama = peta.get(k);
    if (lama && lama !== tujuan) { aliasBermasalah.push({ sistem: label, daftar: a.daftar, masalah: `Nama sistem ini di cabang tersebut sudah beralias ke "${lama.item}"` }); continue; }
    peta.set(k, tujuan);
    aliasCabang.set(a.cabangId, peta);
  }
  return { tepat, longgar, alias, aliasCabang, kembar, aliasBermasalah };
}

// ── Hasil ─────────────────────────────────────────────────────────────────────

export type StatusBaris = "ada" | "tidak";
export const LABEL_STATUS: Record<StatusBaris, string> = { ada: "Ada insentif", tidak: "Tidak ada insentif" };
export type TampilInsentif = "semua" | "ada" | "tidak";
export const TAMPIL_INSENTIF: readonly TampilInsentif[] = ["semua", "ada", "tidak"];
export const LABEL_TAMPIL: Record<TampilInsentif, string> = { semua: "Semua", ada: "Ada insentif", tidak: "Tidak ada insentif" };
export const ALASAN_BASIS_OMSET = "Masuk basis omset cabang";
export const ALASAN_TIDAK_DI_DAFTAR = "Item tidak ada di daftar nominal insentif";
export const ALASAN_NILAI_NOL = "Nilai netto Rp 0 (isi paket atau gratis); nilainya ada di baris kepala paket";
export const ALASAN_PENJUAL_LAMA = "Tercatat sebagai Penjual (dokumen lama), bukan Dokter";
/** Penanda baris A/B yang dibayar karena dokter tercatat sebagai Penjual (tanpa pelaksana) pada baris itu. */
export const PENANDA_DARI_PENJUAL = "Dihitung dari isian Penjual";
/** Sama, tetapi untuk baris dari isian Penjual yang tetap tidak dibayar (tidak di daftar / netto nol). */
export const PENANDA_DARI_PENJUAL_TIDAK = "Tercatat dari isian Penjual";
export const ALASAN_NOMINAL = "Ada di daftar nominal insentif";
export const alasanAlias = (namaDaftar: string): string => `${ALASAN_NOMINAL} (alias; nama di daftar: ${namaDaftar})`;
export const alasanAliasCabang = (namaDaftar: string): string => `${ALASAN_NOMINAL} (alias khusus cabang; nama di daftar: ${namaDaftar})`;

export type BarisInsentif = {
  id: string;
  tanggal: string;
  dokumen: string;
  href: string;
  cabangId: string | null;
  cabang: string;
  pelanggan: string;
  pasien: string;
  item: string;
  qty: number;
  /** Nilai netto baris (sama dengan laporan Penjualan per Tenaga Penjual). */
  netto: number;
  retur: boolean;
  basis: "Nominal tetap per item" | "Omset cabang" | "—";
  /** A/B: nominal per qty. V/X/Y/Z: persen (0..1). */
  tarif: number | null;
  /** null = tidak dihitung per baris (insentif V/X/Y/Z dihitung per cabang pada baris omset). */
  insentif: number | null;
  status: StatusBaris;
  /** Alasan status (mengapa ada / tidak ada insentif). */
  alasan: string;
  /** Nama pada daftar yang mirip (tanda baca/spasi berbeda) — tidak dibayar sampai namanya disamakan. */
  mirip?: string;
  /** Baris ini dinisbahkan ke dokter lewat isian Penjual (tanpa pelaksana); alasan memuat penandanya. */
  dariPenjual?: true;
};

export type BarisOmsetCabang = {
  cabangId: string | null;
  cabang: string;
  omset: number;
  persen: number;
  insentif: number;
  jumlahBaris: number;
  lines: BarisInsentif[];
};

export type BlokDokter = {
  employeeId: string;
  /** Nama pada data karyawan (dipakai di seluruh layar). */
  nama: string;
  /** Nama pada berkas sumber insentif. */
  namaSumber: string;
  kategori: KategoriInsentif;
  persen: number;
  /** A/B: baris yang namanya ada di daftar, terurut tanggal. Kosong untuk V/X/Y/Z. */
  baris: BarisInsentif[];
  /** Semua kategori: baris yang TIDAK mendapat insentif (tidak di daftar, nilai nol, penjual lama), terurut tanggal. */
  tidakAda: BarisInsentif[];
  /** V/X/Y/Z: per cabang A-Z, tiap cabang membawa baris transaksinya dan baris omset x persen. */
  perCabang: BarisOmsetCabang[];
  /** Total insentif dokter: hanya dari kelompok "Ada insentif" (A/B: jumlah baris; V/X/Y/Z: jumlah per cabang). */
  total: number;
};

export type PeringatanInsentif = {
  /** Dokter pada daftar yang tidak ada di data karyawan. */
  dokterTidakCocok: DokterInsentifConfig[];
  /** Dokter pada daftar yang cocok dengan lebih dari satu karyawan. */
  dokterGanda: { nama: string; jumlah: number }[];
  /** Karyawan dengan penjualan peran Dokter tetapi tidak punya kategori pada daftar. */
  tanpaKategori: { employeeId: string; nama: string; baris: number; netto: number }[];
  /** Item bernilai yang tidak ada di daftar nominal (kategori A/B), terbesar dulu, bila dijumlah lintas dokter. */
  itemTidakDiDaftar: { item: string; qty: number; netto: number; baris: number; mirip?: string }[];
  /** Baris retur/refund tanpa qty (refund paket klinik) milik dokter A/B: nominalnya tidak ikut dibalik. */
  refundPaketTanpaQty: number;
  namaItemKembarDiDaftar: string[];
  namaDokterKembarDiDaftar: string[];
  /** Alias item yang tidak berlaku (tujuan hilang dari daftar / nama sistem ganda): perlu diperbaiki di config. */
  aliasBermasalah: { sistem: string; daftar: string; masalah: string }[];
};

export type HasilInsentif = {
  dokter: BlokDokter[];
  /** Jumlah total insentif semua dokter pada saringan ini (satu baris penutup, bukan rekap per dokter). */
  totalSemua: number;
  peringatan: PeringatanInsentif;
};

export type MasukanInsentif = {
  atribusi: readonly AtribusiPenjual[];
  karyawan: readonly KaryawanRingkas[];
  /** Saringan dokter (employeeId); kosong = semua dokter berkategori. */
  dokterId?: string;
  daftarDokter?: readonly DokterInsentifConfig[];
  daftarItem?: readonly ItemNominalConfig[];
  daftarAlias?: readonly AliasItemConfig[];
  /** Alias khusus cabang (id cabang + nama sistem -> daftar); bawaan = INSENTIF_ALIAS_ITEM_CABANG. */
  daftarAliasCabang?: readonly AliasItemCabangConfig[];
};

const bulat = (angka: number | string | InstanceType<typeof PosDecimal>): number => new PosDecimal(angka).toDecimalPlaces(0).toNumber();
const urutTeks = (a: string, b: string): number => a.localeCompare(b, "id", { sensitivity: "base", numeric: true });
const nama = (baris: BarisPenjual): string => baris.namaItem ?? baris.item.replace(/^(Retur|Refund) · /, "");

function barisDasar(baris: BarisPenjual): Omit<BarisInsentif, "basis" | "tarif" | "insentif" | "status" | "alasan" | "mirip"> {
  return {
    id: baris.id, tanggal: baris.tanggal, dokumen: baris.dokumen, href: baris.href,
    cabangId: baris.cabangId, cabang: baris.cabang, pelanggan: baris.pelanggan, pasien: baris.pasien,
    item: baris.item, qty: baris.qty, netto: baris.netto, retur: baris.retur,
  };
}

const urutBaris = (a: BarisInsentif, b: BarisInsentif): number =>
  a.tanggal.localeCompare(b.tanggal) || a.dokumen.localeCompare(b.dokumen) || a.id.localeCompare(b.id);

export function hitungInsentifDokter(masukan: MasukanInsentif): HasilInsentif {
  const { atribusi, karyawan } = masukan;
  const cocok = cocokkanDokter(karyawan, masukan.daftarDokter);
  const indeks = bangunIndeksItem(masukan.daftarItem, masukan.daftarAlias, masukan.daftarAliasCabang);
  const namaKaryawan = new Map(karyawan.map((k) => [k.id, k.nama]));

  const blok = new Map<string, BlokDokter>();
  const blokUntuk = (employeeId: string): BlokDokter | null => {
    const dokter = cocok.perKaryawan.get(employeeId);
    if (!dokter) return null;
    let b = blok.get(employeeId);
    if (!b) {
      b = {
        employeeId, nama: namaKaryawan.get(employeeId) ?? dokter.nama, namaSumber: dokter.nama,
        kategori: dokter.kategori, persen: dokter.persen, baris: [], tidakAda: [], perCabang: [], total: 0,
      };
      blok.set(employeeId, b);
    }
    return b;
  };

  const tanpaKategori = new Map<string, { employeeId: string; nama: string; baris: number; netto: number }>();
  const itemTak = new Map<string, { item: string; qty: number; netto: number; baris: number; mirip?: string }>();
  let refundPaketTanpaQty = 0;
  const cabangPerDokter = new Map<string, Map<string, BarisOmsetCabang>>();

  // Dokter yang dipilih di saringan tetap tampil (kosong) walau tidak punya baris.
  if (masukan.dokterId) blokUntuk(masukan.dokterId);

  for (const { baris, employeeId, peran } of atribusi) {
    if (!employeeId) continue;
    if (masukan.dokterId && employeeId !== masukan.dokterId) continue;
    const dokter = cocok.perKaryawan.get(employeeId);
    // Isian Penjual (tanpa pelaksana, dokumen lama): dokter berkategori A/B tetap mendapat nominal per item seperti
    // peran Dokter (performers selalu menang: atribusiPenjual hanya memberi peran Penjual bila tidak ada pelaksana).
    // Kategori V/X/Y/Z TIDAK ikut: omsetnya mengikuti kolom peran Dokter laporan Penjualan per Tenaga Penjual,
    // jadi baris Penjual tidak masuk basis omset (angka tetap sama dengan laporan itu).
    let dariPenjual = false;
    if (peran === "Penjual") {
      const bp = dokter ? blokUntuk(employeeId) : null;
      if (!bp) continue;
      if (!KATEGORI_NOMINAL.includes(bp.kategori)) {
        bp.tidakAda.push({ ...barisDasar(baris), basis: "—", tarif: null, insentif: 0, status: "tidak", alasan: ALASAN_PENJUAL_LAMA });
        continue;
      }
      dariPenjual = true;
    } else if (peran !== "Dokter") continue;
    const tanda = (alasan: string, dihitung: boolean): { alasan: string; dariPenjual?: true } =>
      dariPenjual ? { alasan: `${alasan} · ${dihitung ? PENANDA_DARI_PENJUAL : PENANDA_DARI_PENJUAL_TIDAK}`, dariPenjual: true } : { alasan };
    if (!dokter) {
      // Dokter tanpa kategori: hanya dilaporkan bila ada penjualan bernilai.
      if (baris.netto === 0) continue;
      const lama = tanpaKategori.get(employeeId) ?? { employeeId, nama: namaKaryawan.get(employeeId) ?? `Karyawan terhapus (ID ${employeeId.slice(-8)})`, baris: 0, netto: 0 };
      lama.baris += 1; lama.netto += baris.netto;
      tanpaKategori.set(employeeId, lama);
      continue;
    }
    const b = blokUntuk(employeeId)!;
    if (baris.netto === 0) {
      b.tidakAda.push({ ...barisDasar(baris), basis: "—", tarif: null, insentif: 0, status: "tidak", ...tanda(ALASAN_NILAI_NOL, false) });
      continue;
    }

    if (KATEGORI_PERSEN.includes(b.kategori)) {
      const kunciCabang = baris.cabangId ?? `nama:${baris.cabang}`;
      const peta = cabangPerDokter.get(employeeId) ?? new Map<string, BarisOmsetCabang>();
      const c = peta.get(kunciCabang) ?? { cabangId: baris.cabangId, cabang: baris.cabang, omset: 0, persen: b.persen, insentif: 0, jumlahBaris: 0, lines: [] };
      c.omset += baris.netto;
      c.jumlahBaris += 1;
      c.lines.push({ ...barisDasar(baris), basis: "Omset cabang", tarif: b.persen, insentif: null, status: "ada", alasan: ALASAN_BASIS_OMSET });
      peta.set(kunciCabang, c);
      cabangPerDokter.set(employeeId, peta);
      continue;
    }

    // Kategori A / B: nominal tetap per item.
    const kunciNama = normalisasiItem(nama(baris));
    // Urutan: alias KHUSUS CABANG dokumen ini (id cabang + nama sistem), lalu alias umum, lalu nama persis.
    // Baris isi paket (netto 0) sudah disingkirkan di atas, jadi hanya baris bernilai (kepala paket/item biasa) yang cocok.
    const lewatAliasCabang = baris.cabangId ? indeks.aliasCabang.get(baris.cabangId)?.get(kunciNama) : undefined;
    const lewatAlias = lewatAliasCabang ?? indeks.alias.get(kunciNama);
    const item = lewatAlias ?? indeks.tepat.get(kunciNama);
    if (item) {
      const nominal = b.kategori === "A" ? item.A : item.B;
      if (baris.retur && baris.qty === 0) refundPaketTanpaQty += 1;
      b.baris.push({
        ...barisDasar(baris), basis: "Nominal tetap per item", tarif: nominal,
        insentif: bulat(new PosDecimal(nominal).times(baris.qty)), status: "ada",
        ...tanda(lewatAliasCabang ? alasanAliasCabang(lewatAliasCabang.item) : lewatAlias ? alasanAlias(lewatAlias.item) : ALASAN_NOMINAL, true),
      });
      continue;
    }
    const mirip = indeks.longgar.get(kunciLonggar(nama(baris)));
    b.tidakAda.push({
      ...barisDasar(baris), basis: "—", tarif: null, insentif: 0, status: "tidak",
      ...tanda(mirip ? `${ALASAN_TIDAK_DI_DAFTAR} (mirip: ${mirip.item}; samakan namanya agar dihitung)` : ALASAN_TIDAK_DI_DAFTAR, false),
      ...(mirip ? { mirip: mirip.item } : {}),
    });
    const kunciTak = normalisasiItem(nama(baris));
    const t = itemTak.get(kunciTak) ?? { item: nama(baris).trim(), qty: 0, netto: 0, baris: 0, ...(mirip ? { mirip: mirip.item } : {}) };
    t.qty += baris.qty; t.netto += baris.netto; t.baris += 1;
    itemTak.set(kunciTak, t);
  }

  for (const b of blok.values()) {
    b.tidakAda.sort(urutBaris);
    if (KATEGORI_PERSEN.includes(b.kategori)) {
      b.perCabang = [...(cabangPerDokter.get(b.employeeId)?.values() ?? [])]
        .map((c) => ({ ...c, insentif: bulat(new PosDecimal(c.omset).times(c.persen)), lines: [...c.lines].sort(urutBaris) }))
        .sort((x, y) => urutTeks(x.cabang, y.cabang) || (x.cabangId ?? "").localeCompare(y.cabangId ?? ""));
      b.total = b.perCabang.reduce((j, c) => j + c.insentif, 0);
    } else {
      b.baris.sort(urutBaris);
      b.total = b.baris.reduce((j, r) => j + (r.insentif ?? 0), 0);
    }
  }

  const dokter = [...blok.values()]
    .filter((b) => b.baris.length + b.tidakAda.length + b.perCabang.length > 0 || !!masukan.dokterId)
    .sort((a, b) => urutTeks(a.nama, b.nama) || a.employeeId.localeCompare(b.employeeId));

  return {
    dokter,
    totalSemua: dokter.reduce((j, b) => j + b.total, 0),
    peringatan: {
      dokterTidakCocok: cocok.tidakCocok,
      dokterGanda: cocok.ganda.map((g) => ({ nama: g.dokter.nama, jumlah: g.karyawanIds.length })),
      tanpaKategori: [...tanpaKategori.values()].sort((a, b) => b.netto - a.netto),
      itemTidakDiDaftar: [...itemTak.values()].sort((a, b) => b.netto - a.netto || urutTeks(a.item, b.item)),
      refundPaketTanpaQty,
      namaItemKembarDiDaftar: indeks.kembar,
      namaDokterKembarDiDaftar: cocok.kembarDiDaftar,
      aliasBermasalah: indeks.aliasBermasalah,
    },
  };
}

export const labelPersen = (persen: number): string =>
  `${new PosDecimal(persen).times(100).toDecimalPlaces(2).toNumber().toLocaleString("id-ID", { maximumFractionDigits: 2 })}%`;

// ── Susunan datar untuk Excel (dan tes konsistensi layar = berkas) ─────────────

export const KOLOM_EXCEL_INSENTIF = [
  "Dokter", "Kategori", "Status insentif", "Alasan", "Tanggal", "Dokumen", "Cabang", "Pelanggan", "Pasien",
  "Item", "Qty", "Nilai netto", "Nominal per item", "Persen", "Insentif",
] as const;
export const KOLOM_ANGKA_EXCEL_INSENTIF = ["Qty", "Nilai netto", "Nominal per item", "Persen", "Insentif"];

type SelExcel = string | number;

const barisExcel = (b: BlokDokter, r: BarisInsentif): SelExcel[] => [
  b.nama, b.kategori, LABEL_STATUS[r.status], r.alasan, r.tanggal, r.dokumen, r.cabang, r.pelanggan, r.pasien,
  r.item, r.qty, r.netto,
  r.basis === "Nominal tetap per item" && r.tarif !== null ? r.tarif : "",
  r.basis === "Omset cabang" && r.tarif !== null ? r.tarif : "",
  r.insentif ?? "",
];

/** Satu sheet "Rincian insentif": kelompok Ada insentif lalu Tidak ada insentif per dokter, total dokter, dan total semua. */
export function susunBarisExcelInsentif(hasil: HasilInsentif, tampil: TampilInsentif): SelExcel[][] {
  const keluar: SelExcel[][] = [];
  const kosong = (n: number): SelExcel[] => Array(n).fill("");
  for (const b of hasil.dokter) {
    if (tampil !== "tidak") {
      for (const r of b.baris) keluar.push(barisExcel(b, r));
      for (const c of b.perCabang) {
        for (const r of c.lines) keluar.push(barisExcel(b, r));
        keluar.push([
          b.nama, b.kategori, LABEL_STATUS.ada, `Omset cabang x persen (${c.jumlahBaris} baris bernilai)`, "", "", c.cabang, "", "",
          `OMSET CABANG ${c.cabang}`, "", c.omset, "", c.persen, c.insentif,
        ]);
      }
    }
    if (tampil !== "ada") for (const r of b.tidakAda) keluar.push(barisExcel(b, r));
    keluar.push([
      b.nama, b.kategori, "", "Jumlah dari kelompok Ada insentif saja", "", "", "", "", "",
      `TOTAL INSENTIF ${b.nama}`, "", "", "", "", b.total,
    ]);
  }
  keluar.push([...kosong(9), "TOTAL INSENTIF SEMUA DOKTER (kelompok Ada insentif)", "", "", "", "", hasil.totalSemua]);
  return keluar;
}
