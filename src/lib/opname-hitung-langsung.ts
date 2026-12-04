/**
 * SO HITUNG LANGSUNG (real time, seperti Excel) - keputusan pemilik (Andri, 4 Des 2026: "Saya minta SO nya real time").
 *
 * Petugas yang boleh menghitung melihat, di layar hitung, kolom Sistem / Hitungan / Selisih / HPP / Harga jual / Nilai yang dihitung ULANG
 * pada setiap ketukan. Datanya dari fungsi baca `opname_hitung_langsung(order)` (migrasi 20261224500000_so_selisih_langsung.sql); rumus di
 * berkas ini MENCERMINKAN jalur posting (stock_out_fifo untuk kurang, opname_surplus_cost untuk lebih, rata-rata bergerak) dan dibuktikan:
 *  - native: uji SQL membandingkan cermin plpgsql rumus ini dengan panel server dan dengan POSTING NYATA (kuitansi, jurnal, mutasi stok);
 *  - vitest: berkas kasus yang dibuat dari database native (opname-hitung-langsung.cases.json) dijalankan lewat fungsi TypeScript ini.
 *
 * Aturan angka:
 *  - sistem = foto stok pada kunci PERTAMA (beku) bila barang sudah dikunci, selain itu stok sistem SEKARANG (ikut bergerak saat ada penjualan).
 *  - selisih = hitungan - sistem. Belum diisi/belum dikunci = "belum dihitung" (tidak pernah dianggap nol, tidak masuk total minus/plus).
 *  - kurang: nilai HPP = -(biaya keluar FIFO lapisan sisa urut FEFO/tanggal; lapisan Rp0 dan kekurangan lapisan ditaksir biaya lapisan berbiaya
 *    terakhir yang terpakai, lalu harga masuk terakhir yang diketahui, lalu harga beli master); rata-rata bergerak = qty x HPP rata-rata. Tidak dibulatkan.
 *  - lebih: nilai HPP = round(selisih x HPP satuan lebih, 2) (setengah menjauhi nol, seperti numeric PostgreSQL; dihitung dengan bilangan bulat).
 *  - nilai jual = selisih x harga jual cabang. Total = jumlah baris dihitung (dibulatkan 2 desimal seperti database).
 *  - semua angka PERKIRAAN: lapisan berubah sampai SO diposting; angka final = kuitansi posting. Isian yang belum ditekan Kunci hanya ada di layar.
 */

export type Lapisan = [number, number]; // [sisa qty, biaya per unit], urut FIFO

export type KunciData = { hitung: number; sistem: number; sejak: string | null; terjual: number; masuk: number; keluar_lain: number };
/** Foto kunci PERTAMA yang bertahan sesudah Buka kunci: hitungan berikutnya tetap dibandingkan dengan foto ini, bukan stok sekarang. */
export type FotoData = { sistem: number; sejak: string | null; terjual: number; masuk: number; keluar_lain: number };

export type DataBarang = {
  item_id: string;
  stok: number;
  harga_jual: number;
  beli: number;
  valid: boolean;
  nilai_lapisan: number;
  lap?: Lapisan[];
  kn?: number;
  avg?: number;
  sur?: number;
  sur_sumber?: string;
  kunci?: KunciData;
  foto?: FotoData;
  /** saldo stok != jumlah lapisan atau biaya lapisan minus: posting menolak barang ini bila dihitung (hanya dikirim bila benar) */
  tak_konsisten?: boolean;
};

export type DataHitung = {
  versi: 1;
  order_id: string;
  no_opname: string;
  status: string;
  cakupan: "sebagian" | "global";
  metode_biaya: string | null;
  peran_lihat: "OWNER" | "FINANCE" | "PETUGAS";
  disaring_petugas: boolean;
  diambil_pada: string;
  /** alasan posting akan menolak yang tidak tergantung hitungan (gudang/cabang nonaktif, SO dengan hasil lama); daftar kosong = tidak ada */
  peringatan: string[];
  barang: DataBarang[];
};

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const str = (v: unknown) => (typeof v === "string" ? v : null);

function bacaBarang(raw: unknown): DataBarang | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.item_id !== "string" || typeof r.valid !== "boolean") return null;
  const stok = num(r.stok), harga = num(r.harga_jual), beli = num(r.beli), nl = num(r.nilai_lapisan);
  if (stok === null || harga === null || beli === null || nl === null) return null;
  const out: DataBarang = { item_id: r.item_id, stok, harga_jual: harga, beli, valid: r.valid, nilai_lapisan: nl };
  if (r.lap !== undefined) {
    if (!Array.isArray(r.lap)) return null;
    const lap: Lapisan[] = [];
    for (const l of r.lap) {
      if (!Array.isArray(l) || l.length !== 2) return null;
      const q = num(l[0]), c = num(l[1]);
      if (q === null || c === null || q < 0 || c < 0) return null;
      lap.push([q, c]);
    }
    out.lap = lap;
  }
  for (const k of ["kn", "avg", "sur"] as const) {
    if (r[k] === undefined) continue;
    const v = num(r[k]);
    if (v === null || v < 0) return null;
    out[k] = v;
  }
  if (r.sur_sumber !== undefined) out.sur_sumber = str(r.sur_sumber) ?? undefined;
  if (r.tak_konsisten === true) out.tak_konsisten = true;
  if (r.kunci !== undefined) {
    if (!r.kunci || typeof r.kunci !== "object") return null;
    const k = r.kunci as Record<string, unknown>;
    const h = num(k.hitung), s = num(k.sistem), t = num(k.terjual), m = num(k.masuk), kl = num(k.keluar_lain);
    if (h === null || s === null || t === null || m === null || kl === null) return null;
    out.kunci = { hitung: h, sistem: s, sejak: str(k.sejak), terjual: t, masuk: m, keluar_lain: kl };
  }
  if (r.foto !== undefined) {
    if (!r.foto || typeof r.foto !== "object") return null;
    const k = r.foto as Record<string, unknown>;
    const s = num(k.sistem), t = num(k.terjual), m = num(k.masuk), kl = num(k.keluar_lain);
    if (s === null || t === null || m === null || kl === null) return null;
    out.foto = { sistem: s, sejak: str(k.sejak), terjual: t, masuk: m, keluar_lain: kl };
  }
  return out;
}

/** Validasi bentuk jawaban RPC; null = tidak sah (layar jatuh ke tampilan lama tanpa kolom langsung, tidak menebak). */
export function bacaHitungLangsung(raw: unknown): DataHitung | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.versi !== 1 || !Array.isArray(r.barang) || typeof r.order_id !== "string" || typeof r.status !== "string") return null;
  if (r.cakupan !== "sebagian" && r.cakupan !== "global") return null;
  if (r.peran_lihat !== "OWNER" && r.peran_lihat !== "FINANCE" && r.peran_lihat !== "PETUGAS") return null;
  const barang: DataBarang[] = [];
  for (const b of r.barang) {
    const x = bacaBarang(b);
    if (!x) return null;
    barang.push(x);
  }
  return {
    versi: 1, order_id: r.order_id, no_opname: str(r.no_opname) ?? "", status: r.status, cakupan: r.cakupan, metode_biaya: str(r.metode_biaya),
    peran_lihat: r.peran_lihat, disaring_petugas: r.disaring_petugas === true, diambil_pada: str(r.diambil_pada) ?? "",
    peringatan: Array.isArray(r.peringatan) ? r.peringatan.filter((x): x is string => typeof x === "string") : [], barang,
  };
}

// ---------------------------------------------------------------- aritmetika

const SKALA = 8; // desimal untuk perkalian bilangan bulat (qty dan HPP satuan database <= 6 desimal; 2 desimal cadangan)
const bulatBesar = (x: number) => BigInt(Math.round(x * 10 ** SKALA));

/** round(a*b, 2) setengah menjauhi nol seperti `numeric` PostgreSQL, tanpa galat pecahan biner. */
export function bulat2(a: number, b: number): number {
  const p = bulatBesar(a) * bulatBesar(b); // skala 1e16
  const nol = BigInt(0), pembagi = BigInt(10) ** BigInt(2 * SKALA - 2), dua = BigInt(2);
  const neg = p < nol;
  const abs = neg ? -p : p;
  const q = (abs * dua + pembagi) / (pembagi * dua); // setengah ke atas pada nilai mutlak
  const cents = Number(neg ? -q : q);
  return cents / 100;
}

export const bulatSen = (x: number): number => {
  const neg = x < 0;
  const r = Math.round(Math.abs(x) * 100 + 1e-9) / 100;
  return neg ? -r : r;
};

// ---------------------------------------------------------------- penilaian

export type BiayaKurang = { biaya: number; hppSatuan: number; sumber: string; kosong: boolean };

/** Biaya keluar untuk selisih KURANG sebesar `need` (>0): cermin stock_out_fifo (sumber 'opname') / rata-rata bergerak. */
export function biayaKurang(b: DataBarang, metode: string | null, need: number): BiayaKurang {
  if (metode === "moving_average") {
    const biaya = need * (b.avg ?? 0);
    return { biaya, hppSatuan: biaya / need, sumber: "HPP rata-rata bergerak gudang", kosong: biaya === 0 };
  }
  let sisa = need, diambil = 0, dasar = 0, tanpaHarga = 0, terakhirPositif: number | null = null;
  for (const [q, c] of b.lap ?? []) {
    const t = Math.min(q, Math.max(sisa, 0));
    sisa -= q;
    if (t > 0) {
      diambil += t;
      dasar += t * c;
      if (c === 0) tanpaHarga += t;
      else terakhirPositif = c;
    }
  }
  const kurangLapisan = Math.max(need - diambil, 0);
  let cadangan = 0;
  if (kurangLapisan > 0 || tanpaHarga > 0) {
    cadangan = terakhirPositif ?? b.kn ?? (b.beli > 0 ? b.beli : 0);
  }
  const biaya = dasar + (kurangLapisan + tanpaHarga) * cadangan;
  const sumber = kurangLapisan > 0 ? "FIFO lapisan; kekurangan lapisan ditaksir biaya terakhir yang diketahui"
    : tanpaHarga > 0 ? "FIFO lapisan; lapisan Rp0 ditaksir biaya terakhir yang diketahui" : "FIFO lapisan gudang";
  return { biaya, hppSatuan: biaya / need, sumber, kosong: biaya === 0 };
}

export type Arah = "kurang" | "lebih" | "sama";

export type HasilBaris = {
  /** false = belum dihitung (belum diketik dan belum dikunci). */
  dihitung: boolean;
  terkunci: boolean;
  /** stok sistem SEKARANG (bergerak saat ada penjualan) */
  stok: number;
  /** angka pembanding selisih: foto kunci pertama bila pernah dikunci, selain itu stok sekarang */
  sistem: number;
  hitungan: number | null;
  selisih: number | null;
  arah: Arah | null;
  hppSatuan: number | null;
  hppSumber: string | null;
  /** bertanda: negatif = kurang */
  nilaiHpp: number | null;
  nilaiJual: number | null;
  hargaJual: number;
  /** stok sekarang - foto kunci pertama (hanya barang yang pernah dikunci) */
  bergerak: number | null;
  terjual: number | null;
  /** belum dihitung: nilai lapisan sekarang dan stok x harga jual (informasi, tidak masuk total) */
  potensiHpp: number | null;
  potensiJual: number | null;
  hppKosong: boolean;
  perluUlang: boolean;
  tidakValid: boolean;
  /** saldo stok tidak sama dengan jumlah lapisan (posting menolak); hanya berarti bila barang sudah dihitung */
  saldoTakKonsisten: boolean;
  /** satu penanda bila baris bermasalah (HPP kosong / hitungan perlu diulang / barang tidak valid) */
  bermasalah: boolean;
};

/**
 * Satu baris. `ketik` = angka yang sedang diketik (null/NaN = kosong). Barang terkunci memakai hitungan + foto kunci dari database dan
 * mengabaikan `ketik`.
 */
export function hitungBaris(b: DataBarang, metode: string | null, ketik: number | null): HasilBaris {
  const terkunci = !!b.kunci;
  const hitungan = terkunci ? b.kunci!.hitung : ketik !== null && Number.isFinite(ketik) && ketik >= 0 ? ketik : null;
  const beku = b.kunci ?? b.foto ?? null; // foto kunci pertama (beku) bila pernah dikunci, walau sekarang dibuka
  const sistem = beku ? beku.sistem : b.stok;
  const dasar = {
    terkunci, stok: b.stok, sistem, hargaJual: b.harga_jual, tidakValid: !b.valid, saldoTakKonsisten: false,
    bergerak: beku ? b.stok - beku.sistem : null, terjual: beku ? beku.terjual : null,
  };
  if (hitungan === null) {
    const hppKosong = b.stok > 0 && b.nilai_lapisan === 0;
    return {
      ...dasar, dihitung: false, hitungan: null, selisih: null, arah: null, hppSatuan: null, hppSumber: null, nilaiHpp: null, nilaiJual: null,
      potensiHpp: b.nilai_lapisan, potensiJual: Math.max(b.stok, 0) * b.harga_jual, hppKosong, perluUlang: false, bermasalah: hppKosong,
    };
  }
  const selisih = hitungan - sistem;
  let nilaiHpp = 0, hppSatuan: number | null = null, hppSumber: string | null = null, hppKosong = false, perluUlang = false;
  let arah: Arah = "sama";
  if (selisih < 0) {
    arah = "kurang";
    const need = sistem - hitungan;
    const k = biayaKurang(b, metode, need);
    nilaiHpp = -k.biaya; hppSatuan = k.hppSatuan; hppSumber = k.sumber; hppKosong = k.kosong;
    perluUlang = b.stok < need;
  } else if (selisih > 0) {
    arah = "lebih";
    const unit = b.sur ?? 0;
    nilaiHpp = bulat2(selisih, unit); hppSatuan = unit;
    hppSumber = b.sur_sumber ?? (unit > 0 ? "HPP lebih" : "tanpa harga"); hppKosong = unit === 0;
  }
  return {
    ...dasar, dihitung: true, hitungan, selisih, arah, hppSatuan, hppSumber, nilaiHpp, nilaiJual: selisih * b.harga_jual,
    potensiHpp: null, potensiJual: null, hppKosong, perluUlang, saldoTakKonsisten: b.tak_konsisten === true,
    bermasalah: hppKosong || perluUlang || !b.valid || b.tak_konsisten === true,
  };
}

// ---------------------------------------------------------------- total

export type TotalLangsung = {
  jumlahDihitung: number; jumlahKurang: number; jumlahLebih: number; jumlahSama: number; jumlahBelum: number;
  minusQty: number; minusHpp: number; minusJual: number; plusQty: number; plusHpp: number; plusJual: number;
  netoQty: number; netoHpp: number; netoJual: number;
  belumQty: number; belumPotensiHpp: number; belumPotensiJual: number;
  jumlahBermasalah: number; jumlahHppKosong: number; jumlahPerluUlang: number; jumlahStokBergerak: number;
  /** barang dihitung yang saldo stoknya tidak sama dengan jumlah lapisan (posting menolak) */
  jumlahSaldoTakKonsisten: number;
  /** barang yang stok SISTEMnya sendiri minus (mis. sesudah pembalikan); selisih dihitung terhadap angka minus itu */
  jumlahSistemMinus: number;
};

/** Total semua baris (bukan hanya yang tampil). Besaran minus_* positif, neto_* bertanda; belum dihitung TIDAK masuk minus/plus/neto. */
export function hitungTotal(hasil: Iterable<HasilBaris>): TotalLangsung {
  const t: TotalLangsung = {
    jumlahDihitung: 0, jumlahKurang: 0, jumlahLebih: 0, jumlahSama: 0, jumlahBelum: 0, minusQty: 0, minusHpp: 0, minusJual: 0, plusQty: 0, plusHpp: 0, plusJual: 0,
    netoQty: 0, netoHpp: 0, netoJual: 0, belumQty: 0, belumPotensiHpp: 0, belumPotensiJual: 0, jumlahBermasalah: 0, jumlahHppKosong: 0, jumlahPerluUlang: 0, jumlahStokBergerak: 0, jumlahSaldoTakKonsisten: 0, jumlahSistemMinus: 0,
  };
  for (const h of hasil) {
    if (h.bermasalah) t.jumlahBermasalah++;
    if (h.hppKosong && h.dihitung) t.jumlahHppKosong++;
    if (h.perluUlang) t.jumlahPerluUlang++;
    if (h.dihitung && h.saldoTakKonsisten) t.jumlahSaldoTakKonsisten++;
    if (h.sistem < 0) t.jumlahSistemMinus++;
    if (h.bergerak !== null && h.bergerak !== 0) t.jumlahStokBergerak++;
    if (!h.dihitung) {
      t.jumlahBelum++;
      t.belumQty += Math.max(h.stok, 0);
      t.belumPotensiHpp += h.potensiHpp ?? 0;
      t.belumPotensiJual += h.potensiJual ?? 0;
      continue;
    }
    t.jumlahDihitung++;
    const sel = h.selisih ?? 0, hpp = h.nilaiHpp ?? 0, jual = h.nilaiJual ?? 0;
    t.netoQty += sel; t.netoHpp += hpp; t.netoJual += jual;
    if (sel < 0) { t.jumlahKurang++; t.minusQty += -sel; t.minusHpp += -hpp; t.minusJual += -jual; }
    else if (sel > 0) { t.jumlahLebih++; t.plusQty += sel; t.plusHpp += hpp; t.plusJual += jual; }
    else t.jumlahSama++;
  }
  for (const k of ["minusHpp", "minusJual", "plusHpp", "plusJual", "netoHpp", "netoJual", "belumPotensiHpp", "belumPotensiJual"] as const) t[k] = bulatSen(t[k]);
  return t;
}

/** Angka isian (teks input) -> angka atau null bila kosong/tidak sah. Dibulatkan 6 desimal (ketelitian qty database). */
export function bacaIsian(teks: string | undefined): number | null {
  if (teks === undefined) return null;
  const s = teks.trim().replace(",", ".");
  if (s === "" || !/^-?\d*\.?\d+$|^\d+\.$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 1e6) / 1e6;
}
