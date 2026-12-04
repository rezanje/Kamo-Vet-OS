// Laporan Rincian BMHP (permintaan Mba Anisa, Finance, Des 2026; awalnya "Anomali BMHP"): SEMUA baris invoice klinik ber-BMHP beserta
// komponennya, supaya setiap BMHP bisa ditinjau; penanda anomali (HPP mendekati/melebihi harga jual dll.) hanya sorotan opsional.
// Murni (tanpa database) supaya semua aturan bisa dites.
//
// Definisi baris: invoice_items dengan `bmhp_components` berisi objek {version, cost, components:[...]}, harga > 0, pada invoice
// yang tidak dibatalkan. `hpp` adalah HPP TOTAL baris (untuk seluruh qty); total jual = qty x harga satuan (sebelum diskon).
// % HPP = hpp / total jual. Operasi/Kastrasi/Tindakan juga baris `obat` ber-BMHP, jadi yang dipakai adalah bmhp_components,
// bukan kolom jenis.
//
// Penanda (chip) adalah DUGAAN dari aturan sederhana di bawah, bukan kesimpulan bahwa data salah. Yang memutuskan dokter/Finance.

import { amankanSel } from "./laporan-kategori-penjualan";

/** Pilihan batas % HPP minimal di layar. */
export const OPSI_PERSEN_HPP = [0, 50, 60, 70, 80, 90, 100] as const;
/** 0 = "Semua" (tanpa batas). */
export const PERSEN_HPP_BAWAAN = 0;
/** Rentang tanggal maksimal (hari) supaya pembacaan tetap lengkap dan tidak melewati batas waktu database. */
export const HARI_MAKS_ANOMALI_BMHP = 93;

export type KelompokAnomali = "semua" | "rugi";
export type UrutanBmhp = "hpp_tinggi" | "hpp_rendah" | "persen_tinggi" | "persen_rendah" | "tanggal" | "nama";
export const OPSI_URUTAN_BMHP: readonly { nilai: UrutanBmhp; label: string }[] = [
  { nilai: "hpp_tinggi", label: "HPP BMHP tertinggi" }, { nilai: "hpp_rendah", label: "HPP BMHP terendah" },
  { nilai: "persen_tinggi", label: "% HPP tertinggi" }, { nilai: "persen_rendah", label: "% HPP terendah" },
  { nilai: "tanggal", label: "Tanggal terbaru" }, { nilai: "nama", label: "Nama item A-Z" },
];
export const URUTAN_BAWAAN: UrutanBmhp = "hpp_tinggi";
export type ModeTampilan = "baris" | "item";
export const BARIS_PER_HALAMAN = 100;
export const ITEM_PER_HALAMAN = 50;

export type KomponenBmhp = {
  nama: string; itemId: string | null; qty: number; satuan: string; qtyDasar: number; faktor: number; biaya: number;
};

export type BarisSumberBmhp = {
  id: string; invoiceId: string; visitId: string; invoiceNo: string; tanggal: string; cabangId: string | null; cabang: string;
  item: string; qty: number; harga: number; hpp: number; bmhpComponents: unknown; servicePerformers: unknown;
};

export type KodePenanda = "kemasan_utuh" | "komponen_tidak_lazim" | "jumlah_di_atas_biasa" | "hpp_beda_komponen";
export type Penanda = { kode: KodePenanda; label: string; detail: string };

export type BarisAnomali = {
  id: string; invoiceId: string; visitId: string; invoiceNo: string; tanggal: string; cabangId: string | null; cabang: string;
  item: string; qty: number; harga: number; totalJual: number; hpp: number;
  /** hpp / totalJual dalam persen, 1 desimal. */
  persen: number;
  /** Jumlah biaya semua komponen (bisa berbeda dari `hpp` tersimpan). */
  jumlahKomponen: number;
  dokter: string;
  komponen: (KomponenBmhp & { porsi: number })[];
  terbesar: (KomponenBmhp & { porsi: number }) | null;
  penanda: Penanda[];
};

const angka = (v: unknown): number => { const n = typeof v === "number" ? v : Number(v); return Number.isFinite(n) ? n : 0; };
const bulat2 = (n: number) => Math.round(n * 100) / 100;
const persen1 = (n: number) => Math.round(n * 10) / 10;

/** true bila nama barang mengandung vaksin/vaccine (HPP produk vaksin memang tinggi). */
export function adalahVaksin(nama: string): boolean { return /vaksin|vaccine/i.test(nama); }

/** Komponen dari kolom jsonb bmhp_components. null = bukan baris BMHP (kosong, '[]', bukan objek, tanpa daftar komponen). */
export function bacaKomponenBmhp(nilai: unknown): KomponenBmhp[] | null {
  if (!nilai || typeof nilai !== "object" || Array.isArray(nilai)) return null;
  const daftar = (nilai as { components?: unknown }).components;
  if (!Array.isArray(daftar)) return null;
  return daftar.filter((c): c is Record<string, unknown> => !!c && typeof c === "object").map((c) => ({
    nama: String(c.name ?? "").trim() || "(tanpa nama)",
    itemId: typeof c.item_id === "string" && c.item_id ? c.item_id : null,
    qty: angka(c.qty), satuan: String(c.unit ?? "").trim(), qtyDasar: angka(c.base_qty ?? c.qty), faktor: angka(c.factor) || 1, biaya: angka(c.cost),
  }));
}

/** Dokter pelaksana dari snapshot service_performers (nama dokter; bila kosong nama staf). */
export function namaPelaksana(snapshot: unknown): string {
  if (!snapshot || typeof snapshot !== "object") return "-";
  const s = snapshot as { doctor_name?: unknown; staff_name?: unknown };
  const dokter = typeof s.doctor_name === "string" ? s.doctor_name.trim() : "";
  const staf = typeof s.staff_name === "string" ? s.staff_name.trim() : "";
  return dokter || staf || "-";
}

/** Kunci pembanding komponen: id barang bila ada, kalau tidak nama kecil. */
const kunciKomponen = (k: KomponenBmhp) => k.itemId ?? `nama:${k.nama.toLowerCase()}`;
const kunciItem = (nama: string) => nama.trim().toLowerCase().replace(/\s+/g, " ");

// ── Aturan penanda (dugaan) ──────────────────────────────────────────────────────────────────────────────────────────
/** Satuan kemasan utuh. */
export const SATUAN_KEMASAN = /^(btl|botol|box|box_\d+|pack|pak|liter|ltr|dus|kaleng|jerigen|galon)$/i;
/** Barang habis pakai yang biasanya dipakai sedikit. */
export const NAMA_HABIS_PAKAI = /alkohol|alcohol|micropore|kapas|kasa|plester|perban|handscoon|sarung tangan|tisu|tissue|savlon|betadine|iodin|nacl|aquadest|masker|underpad|lakban/i;
export const AMBANG_KEMASAN_BIAYA = 0.2;      // komponen berkemasan utuh: biayanya >= 20% dari total jual baris
export const AMBANG_HABIS_PAKAI_BIAYA = 0.6;  // habis pakai: biayanya >= 60% dari total jual baris
export const AMBANG_TIDAK_LAZIM_MUNCUL = 0.05; // muncul di < 5% baris item yang sama
export const AMBANG_TIDAK_LAZIM_PORSI = 0.4;   // dan porsi biaya >= 40% dari jumlah komponen
export const MIN_BARIS_PEMBANDING = 10;        // butuh >= 10 baris item yang sama untuk menyebut "tidak lazim"
export const MIN_BARIS_MEDIAN = 5;             // butuh >= 5 baris yang memuat komponen itu untuk median qty
export const KALI_MEDIAN = 2;                  // qty komponen >= 2x median
export const AMBANG_JUMLAH_PORSI = 0.15;       // hanya komponen yang porsinya >= 15% dari jumlah biaya (spuit/kapas murah tidak ditandai)

/** Aturan 1: satu botol/kemasan utuh habis dipakai untuk satu baris. */
export function penandaKemasanUtuh(komponen: readonly KomponenBmhp[], totalJual: number): Penanda | null {
  if (!(totalJual > 0)) return null;
  for (const k of komponen) {
    const kemasan = SATUAN_KEMASAN.test(k.satuan) && k.qty >= 1 && k.biaya >= AMBANG_KEMASAN_BIAYA * totalJual;
    const habisPakai = NAMA_HABIS_PAKAI.test(k.nama) && k.biaya >= AMBANG_HABIS_PAKAI_BIAYA * totalJual;
    if (kemasan || habisPakai) {
      return { kode: "kemasan_utuh", label: "Satu botol/kemasan utuh", detail: `${k.nama}: ${k.qty} ${k.satuan}`.trim() + ` = ${persen1(k.biaya / totalJual * 100)}% dari harga jual` };
    }
  }
  return null;
}

/** Aturan 4: HPP tersimpan di baris tidak sama dengan jumlah biaya komponen (selisih > Rp 1). */
export function penandaHppBedaKomponen(hpp: number, jumlahKomponen: number): Penanda | null {
  if (Math.abs(hpp - jumlahKomponen) <= 1) return null;
  return { kode: "hpp_beda_komponen", label: "HPP tersimpan beda dari jumlah komponen", detail: `HPP baris ${rp(hpp)} vs jumlah komponen ${rp(jumlahKomponen)}` };
}

type Pembanding = { baris: number; muncul: Map<string, number>; qtyPerUnit: Map<string, number[]> };
export type PembandingItem = Map<string, Pembanding>;

/** Frekuensi komponen dan qty per item (nama baris) dari SEMUA baris BMHP pada rentang/cabang terpilih (sebelum filter % dan vaksin). */
export function bangunPembanding(baris: readonly { item: string; qty: number; komponen: readonly KomponenBmhp[] }[]): PembandingItem {
  const peta: PembandingItem = new Map();
  for (const b of baris) {
    const kunci = kunciItem(b.item);
    const p = peta.get(kunci) ?? { baris: 0, muncul: new Map(), qtyPerUnit: new Map() };
    p.baris += 1;
    const dilihat = new Set<string>();
    for (const k of b.komponen) {
      const kk = kunciKomponen(k);
      const qtyUnit = k.qty / (b.qty > 0 ? b.qty : 1);
      if (!dilihat.has(kk)) { p.muncul.set(kk, (p.muncul.get(kk) ?? 0) + 1); dilihat.add(kk); }
      const daftar = p.qtyPerUnit.get(kk) ?? [];
      daftar.push(qtyUnit);
      p.qtyPerUnit.set(kk, daftar);
    }
    peta.set(kunci, p);
  }
  return peta;
}

export function median(nilai: readonly number[]): number {
  if (!nilai.length) return 0;
  const u = [...nilai].sort((a, b) => a - b);
  const t = Math.floor(u.length / 2);
  return u.length % 2 ? u[t] : (u[t - 1] + u[t]) / 2;
}

/** Aturan 2: komponen jarang muncul pada item yang sama tetapi menyumbang porsi biaya besar (mis. Micropore di obat tetes kutu). */
export function penandaKomponenTidakLazim(item: string, komponen: readonly (KomponenBmhp & { porsi: number })[], pembanding: PembandingItem): Penanda[] {
  const p = pembanding.get(kunciItem(item));
  if (!p || p.baris < MIN_BARIS_PEMBANDING) return [];
  const hasil: Penanda[] = [];
  for (const k of komponen) {
    const muncul = p.muncul.get(kunciKomponen(k)) ?? 0;
    if (muncul / p.baris < AMBANG_TIDAK_LAZIM_MUNCUL && k.porsi >= AMBANG_TIDAK_LAZIM_PORSI * 100) {
      hasil.push({ kode: "komponen_tidak_lazim", label: "Komponen tidak lazim untuk item", detail: `${k.nama} (${k.porsi}% dari biaya) hanya muncul di ${muncul} dari ${p.baris} baris "${item}"` });
    }
  }
  return hasil;
}

/** Aturan 3: qty komponen (per unit baris) >= 2x median qty komponen itu pada item yang sama. */
export function penandaJumlahDiAtasBiasa(item: string, qtyBaris: number, komponen: readonly (KomponenBmhp & { porsi: number })[], pembanding: PembandingItem): Penanda[] {
  const p = pembanding.get(kunciItem(item));
  if (!p) return [];
  const hasil: Penanda[] = [];
  for (const k of komponen) {
    const daftar = p.qtyPerUnit.get(kunciKomponen(k)) ?? [];
    if (daftar.length < MIN_BARIS_MEDIAN || k.porsi < AMBANG_JUMLAH_PORSI * 100) continue;
    const med = median(daftar);
    const qtyUnit = k.qty / (qtyBaris > 0 ? qtyBaris : 1);
    if (med > 0 && qtyUnit >= KALI_MEDIAN * med) {
      hasil.push({ kode: "jumlah_di_atas_biasa", label: "Jumlah komponen jauh di atas biasanya", detail: `${k.nama}: ${qtyUnit} ${k.satuan} per unit vs median ${med} (${daftar.length} baris)`.replace("  ", " ") });
    }
  }
  return hasil;
}

const rp = (n: number) => "Rp " + Math.round(angka(n)).toLocaleString("id-ID");

/** Satu baris sumber -> baris laporan, tanpa filter. null bila bukan baris BMHP (tanpa komponen terbaca atau harga <= 0). */
export function bentukBaris(sumber: BarisSumberBmhp): Omit<BarisAnomali, "penanda"> | null {
  const komponenMentah = bacaKomponenBmhp(sumber.bmhpComponents);
  const harga = angka(sumber.harga); const qty = angka(sumber.qty);
  if (!komponenMentah || !(harga > 0) || !(qty > 0)) return null;
  const totalJual = bulat2(qty * harga);
  const hpp = bulat2(angka(sumber.hpp));
  const jumlahKomponen = bulat2(komponenMentah.reduce((s, k) => s + k.biaya, 0));
  const komponen = komponenMentah
    .map((k) => ({ ...k, porsi: jumlahKomponen > 0 ? persen1(k.biaya / jumlahKomponen * 100) : 0 }))
    .sort((a, b) => b.biaya - a.biaya);
  return {
    id: sumber.id, invoiceId: sumber.invoiceId, visitId: sumber.visitId, invoiceNo: sumber.invoiceNo, tanggal: sumber.tanggal,
    cabangId: sumber.cabangId, cabang: sumber.cabang, item: sumber.item, qty, harga, totalJual, hpp,
    persen: persen1(hpp / totalJual * 100), jumlahKomponen, dokter: namaPelaksana(sumber.servicePerformers),
    komponen, terbesar: komponen[0] ?? null,
  };
}

export type FilterAnomali = { persenMin: number; denganVaksin: boolean; kelompok: KelompokAnomali; cari: string; dokter: string; urut: UrutanBmhp };

/** Rugi = HPP >= harga jual. Selisih di bawah Rp 1 dianggap sama (HPP disimpan 2 desimal, harga rupiah bulat). */
const TOLERANSI_RUPIAH = 1;
export const adalahRugi = (b: { hpp: number; totalJual: number }): boolean => b.hpp >= b.totalJual - TOLERANSI_RUPIAH;

const kecil = (t: string) => t.trim().toLowerCase();
export function lolosFilter(b: Pick<BarisAnomali, "item" | "persen" | "hpp" | "totalJual"> & { dokter?: string }, f: FilterAnomali): boolean {
  if (!f.denganVaksin && adalahVaksin(b.item)) return false;
  if (kecil(f.cari) && !kecil(b.item).includes(kecil(f.cari))) return false;
  if (kecil(f.dokter) && !kecil(b.dokter ?? "").includes(kecil(f.dokter))) return false;
  // Ambang dihitung dari angka asli (bukan persen yang dibulatkan), dengan toleransi pembulatan Rp 1 yang sama seperti `adalahRugi`.
  if (b.hpp + TOLERANSI_RUPIAH < b.totalJual * f.persenMin / 100) return false;
  if (f.kelompok === "rugi" && !adalahRugi(b)) return false;
  return true;
}

const tanggalTurun = (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0);
/** Pembanding urutan baris; seri selalu dipecah tanggal (terbaru dulu), nomor invoice, lalu id supaya urutan stabil. */
export function pembandingUrutan(urut: UrutanBmhp): (a: BarisAnomali, b: BarisAnomali) => number {
  const utama = ((): ((a: BarisAnomali, b: BarisAnomali) => number) => {
    switch (urut) {
      case "hpp_rendah": return (a, b) => a.hpp - b.hpp;
      case "persen_tinggi": return (a, b) => b.persen - a.persen;
      case "persen_rendah": return (a, b) => a.persen - b.persen;
      case "tanggal": return (a, b) => tanggalTurun(a.tanggal, b.tanggal);
      case "nama": return (a, b) => a.item.localeCompare(b.item, "id");
      default: return (a, b) => b.hpp - a.hpp;
    }
  })();
  return (a, b) => utama(a, b) || tanggalTurun(a.tanggal, b.tanggal) || a.invoiceNo.localeCompare(b.invoiceNo) || a.id.localeCompare(b.id);
}

/** Semua baris BMHP periode -> baris yang lolos filter, lengkap dengan penanda, diurut menurut `f.urut`. */
export function susunAnomali(sumber: readonly BarisSumberBmhp[], f: FilterAnomali): { baris: BarisAnomali[]; totalBarisBmhp: number } {
  const semua = sumber.map(bentukBaris).filter((b): b is NonNullable<ReturnType<typeof bentukBaris>> => b !== null);
  const pembanding = bangunPembanding(semua);
  const baris = semua.filter((b) => lolosFilter(b, f)).map((b): BarisAnomali => {
    const penanda: Penanda[] = [];
    const utuh = penandaKemasanUtuh(b.komponen, b.totalJual); if (utuh) penanda.push(utuh);
    penanda.push(...penandaKomponenTidakLazim(b.item, b.komponen, pembanding));
    penanda.push(...penandaJumlahDiAtasBiasa(b.item, b.qty, b.komponen, pembanding));
    const beda = penandaHppBedaKomponen(b.hpp, b.jumlahKomponen); if (beda) penanda.push(beda);
    return { ...b, penanda };
  });
  baris.sort(pembandingUrutan(f.urut));
  return { baris, totalBarisBmhp: semua.length };
}

// ── Ringkasan ───────────────────────────────────────────────────────────────────────────────────────────────────────
export type RingkasanKelompok = { nama: string; baris: number; totalJual: number; totalHpp: number; persen: number };
export type RingkasanAnomali = {
  baris: number; totalJual: number; totalHpp: number;
  /** Rata-rata berbobot nilai: total HPP / total jual. */
  persenRata: number;
  perCabang: RingkasanKelompok[]; perDokter: RingkasanKelompok[]; perItem: RingkasanKelompok[];
};

function kelompokkan(baris: readonly BarisAnomali[], kunci: (b: BarisAnomali) => string, batas = 10): RingkasanKelompok[] {
  const peta = new Map<string, { baris: number; totalJual: number; totalHpp: number }>();
  for (const b of baris) {
    const k = kunci(b); const p = peta.get(k) ?? { baris: 0, totalJual: 0, totalHpp: 0 };
    p.baris += 1; p.totalJual += b.totalJual; p.totalHpp += b.hpp; peta.set(k, p);
  }
  return [...peta.entries()]
    .map(([nama, p]) => ({ nama, baris: p.baris, totalJual: bulat2(p.totalJual), totalHpp: bulat2(p.totalHpp), persen: p.totalJual > 0 ? persen1(p.totalHpp / p.totalJual * 100) : 0 }))
    .sort((a, b) => b.baris - a.baris || b.totalHpp - a.totalHpp || a.nama.localeCompare(b.nama))
    .slice(0, batas);
}

export function ringkasAnomali(baris: readonly BarisAnomali[]): RingkasanAnomali {
  const totalJual = bulat2(baris.reduce((s, b) => s + b.totalJual, 0));
  const totalHpp = bulat2(baris.reduce((s, b) => s + b.hpp, 0));
  return {
    baris: baris.length, totalJual, totalHpp, persenRata: totalJual > 0 ? persen1(totalHpp / totalJual * 100) : 0,
    perCabang: kelompokkan(baris, (b) => b.cabang || "-"), perDokter: kelompokkan(baris, (b) => b.dokter),
    perItem: kelompokkan(baris, (b) => b.item),
  };
}

// ── Tampilan per item tindakan ──────────────────────────────────────────────────────────────────────────────────────
export type KomposisiItem = { nama: string; satuan: string; muncul: number; medianQtyPerUnit: number; rataBiayaPerUnit: number };
export type RingkasItem = {
  item: string; jumlah: number; totalHpp: number; rataHpp: number; minHpp: number; maxHpp: number;
  rataPersen: number; minPersen: number; maxPersen: number; terakhir: string; komposisi: KomposisiItem[];
};

/** Per item tindakan: jumlah baris, rata/min/maks HPP baris, rata % HPP, dan komposisi komponen lazim (median qty komponen per 1 qty baris). */
export function ringkasPerItem(baris: readonly BarisAnomali[], urut: UrutanBmhp = URUTAN_BAWAAN): RingkasItem[] {
  const peta = new Map<string, BarisAnomali[]>();
  for (const b of baris) { const k = kunciItem(b.item); const d = peta.get(k) ?? []; d.push(b); peta.set(k, d); }
  const hasil: RingkasItem[] = [...peta.values()].map((d) => {
    const hpp = d.map((b) => b.hpp); const pct = d.map((b) => b.persen);
    const komp = new Map<string, { nama: string; satuan: string; qty: number[]; biaya: number[] }>();
    for (const b of d) for (const k of b.komponen) {
      const kk = kunciKomponen(k); const per = b.qty > 0 ? b.qty : 1;
      const x = komp.get(kk) ?? { nama: k.nama, satuan: k.satuan, qty: [], biaya: [] };
      x.qty.push(k.qty / per); x.biaya.push(k.biaya / per); komp.set(kk, x);
    }
    return {
      item: d[0].item, jumlah: d.length, totalHpp: bulat2(hpp.reduce((s, n) => s + n, 0)),
      rataHpp: bulat2(hpp.reduce((s, n) => s + n, 0) / d.length), minHpp: Math.min(...hpp), maxHpp: Math.max(...hpp),
      rataPersen: persen1(pct.reduce((s, n) => s + n, 0) / d.length), minPersen: Math.min(...pct), maxPersen: Math.max(...pct),
      terakhir: d.reduce((m, b) => (b.tanggal > m ? b.tanggal : m), ""),
      komposisi: [...komp.values()].map((x) => ({
        nama: x.nama, satuan: x.satuan, muncul: x.qty.length, medianQtyPerUnit: bulat2(median(x.qty)),
        rataBiayaPerUnit: bulat2(x.biaya.reduce((s, n) => s + n, 0) / x.biaya.length),
      })).sort((a, b) => b.muncul - a.muncul || b.rataBiayaPerUnit - a.rataBiayaPerUnit || a.nama.localeCompare(b.nama, "id")),
    };
  });
  const utama = ((): ((a: RingkasItem, b: RingkasItem) => number) => {
    switch (urut) {
      case "hpp_rendah": return (a, b) => a.rataHpp - b.rataHpp;
      case "persen_tinggi": return (a, b) => b.rataPersen - a.rataPersen;
      case "persen_rendah": return (a, b) => a.rataPersen - b.rataPersen;
      case "tanggal": return (a, b) => tanggalTurun(a.terakhir, b.terakhir);
      case "nama": return (a, b) => a.item.localeCompare(b.item, "id");
      default: return (a, b) => b.rataHpp - a.rataHpp;
    }
  })();
  return hasil.sort((a, b) => utama(a, b) || b.jumlah - a.jumlah || a.item.localeCompare(b.item, "id"));
}

/** Potongan halaman 1-based; halaman di luar jangkauan dijepit. */
export function potongHalaman<T>(daftar: readonly T[], halaman: number, perHalaman: number): { isi: T[]; halaman: number; totalHalaman: number; dari: number; sampai: number } {
  const totalHalaman = Math.max(1, Math.ceil(daftar.length / perHalaman));
  const h = Math.min(Math.max(1, Math.floor(halaman) || 1), totalHalaman);
  const awal = (h - 1) * perHalaman;
  const isi = daftar.slice(awal, awal + perHalaman);
  return { isi, halaman: h, totalHalaman, dari: isi.length ? awal + 1 : 0, sampai: awal + isi.length };
}

/** Warna sel % HPP: >=100 merah, >=80 oranye, >=70 kuning, selain itu tanpa warna. */
export function warnaPersen(persen: number): { latar: string; teks: string } | null {
  if (persen >= 100) return { latar: "#fee2e2", teks: "#b91c1c" };
  if (persen >= 80) return { latar: "#ffedd5", teks: "#c2410c" };
  if (persen >= 70) return { latar: "#fef9c3", teks: "#854d0e" };
  return null;
}

// ── Parameter layar/unduhan ─────────────────────────────────────────────────────────────────────────────────────────
export function bacaFilterAnomali(params: { min?: string | null; vaksin?: string | null; kelompok?: string | null; cari?: string | null; dokter?: string | null; urut?: string | null }): FilterAnomali {
  const min = Number(params.min);
  const persenMin = (OPSI_PERSEN_HPP as readonly number[]).includes(min) ? min : PERSEN_HPP_BAWAAN;
  const urut = OPSI_URUTAN_BMHP.find((o) => o.nilai === params.urut)?.nilai ?? URUTAN_BAWAAN;
  // Vaksin ikut BAWAAN (Mba Anisa ingin meninjau semua BMHP); hanya "0" yang mengecualikannya.
  return {
    persenMin, denganVaksin: params.vaksin !== "0", kelompok: params.kelompok === "rugi" ? "rugi" : "semua",
    cari: (params.cari ?? "").trim().slice(0, 80), dokter: (params.dokter ?? "").trim().slice(0, 80), urut,
  };
}
export const bacaModeTampilan = (mode?: string | null): ModeTampilan => (mode === "item" ? "item" : "baris");

/** Jumlah hari inklusif antara dua tanggal YYYY-MM-DD. */
export function jumlahHari(dari: string, sampai: string): number {
  return Math.round((Date.parse(`${sampai}T00:00:00Z`) - Date.parse(`${dari}T00:00:00Z`)) / 86_400_000) + 1;
}

export const teksKomponen = (k: KomponenBmhp & { porsi: number }): string => `${k.nama} — ${k.qty} ${k.satuan}`.trim() + ` — ${rp(k.biaya)} (${k.porsi}%)`;

export const KETERANGAN_PENANDA = "Penanda adalah dugaan dari aturan sederhana, bukan kesimpulan bahwa data salah. Perlu dicek dokter/Finance.";

// ── Excel ───────────────────────────────────────────────────────────────────────────────────────────────────────────
export const KOLOM_ANOMALI_BMHP = [
  "Tanggal", "No. Invoice", "Cabang", "Item", "Qty", "Harga satuan (Rp)", "Total jual (Rp)", "HPP BMHP (Rp)", "% HPP",
  "Jumlah komponen (Rp)", "Dokter pelaksana", "Komponen terbesar", "Porsi terbesar (%)", "Dugaan (bukan kesimpulan)", "Rincian komponen", "Hasil cek dokter",
] as const;

/** Lembar rata: SATU BARIS PER KOMPONEN (kolom induk diulang) supaya bisa di-pivot/difilter di Excel. */
export const KOLOM_KOMPONEN_BMHP = [
  "Tanggal", "No. Invoice", "Cabang", "Item", "Dokter pelaksana", "Qty baris", "Harga satuan (Rp)", "Total jual (Rp)", "HPP baris (Rp)", "% HPP",
  "Komponen", "Qty komponen", "Satuan", "Biaya komponen (Rp)", "Porsi biaya (%)",
] as const;

export function barisExcelKomponen(b: BarisAnomali): (string | number)[][] {
  // Baris tanpa komponen tetap muncul (satu baris kosong) supaya jumlah baris nota di Excel sama dengan di layar.
  const komponen = b.komponen.length ? b.komponen : [{ nama: "(tanpa komponen)", qty: 0, satuan: "", biaya: 0, porsi: 0 }];
  return komponen.map((k) => [
    b.tanggal, b.invoiceNo, b.cabang, b.item, b.dokter, b.qty, b.harga, b.totalJual, b.hpp, b.persen, k.nama, k.qty, k.satuan, k.biaya, k.porsi,
  ].map((v) => (typeof v === "string" ? amankanSel(v) : v)));
}

export const KOLOM_ITEM_BMHP = [
  "Item", "Jumlah baris", "Total HPP (Rp)", "Rata-rata HPP baris (Rp)", "HPP terendah (Rp)", "HPP tertinggi (Rp)", "Rata-rata % HPP", "% HPP terendah", "% HPP tertinggi",
  "Terakhir dipakai", "Komposisi lazim (median qty per 1 qty baris)",
] as const;

export function barisExcelItem(r: RingkasItem): (string | number)[] {
  return [
    r.item, r.jumlah, r.totalHpp, r.rataHpp, r.minHpp, r.maxHpp, r.rataPersen, r.minPersen, r.maxPersen, r.terakhir,
    r.komposisi.map((k) => `${k.nama} — median ${k.medianQtyPerUnit} ${k.satuan}`.trim() + ` (muncul di ${k.muncul} dari ${r.jumlah} baris)`).join("\n"),
  ].map((v) => (typeof v === "string" ? amankanSel(v) : v));
}

export function barisExcelAnomali(b: BarisAnomali): (string | number)[] {
  return [
    b.tanggal, b.invoiceNo, b.cabang, b.item, b.qty, b.harga, b.totalJual, b.hpp, b.persen, b.jumlahKomponen, b.dokter,
    b.terbesar?.nama ?? "", b.terbesar?.porsi ?? 0, b.penanda.map((p) => `${p.label}: ${p.detail}`).join("; "),
    b.komponen.map(teksKomponen).join("\n"), "",
  ].map((v) => (typeof v === "string" ? amankanSel(v) : v));
}
