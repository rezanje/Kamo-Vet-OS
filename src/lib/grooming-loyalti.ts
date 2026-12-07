// Grooming Loyalti, desain V1 (Andri 3 Des 2026: "Gratisnya harus menggunakan diskon kode voucher").
// Setiap pemilik yang mencapai (ambang - 1) stempel menerima SATU kode voucher sekali pakai (LYL-XXXX-XXXX), terbit otomatis di dalam transaksi bayar.
// Kasir/klinik mengetik kode itu di kolom voucher/kampanye yang sudah ada. DATABASE adalah satu-satunya otoritas (trigger komit menolak kode milik orang lain,
// kedaluwarsa, bekas, item tak layak, atau jumlah potongan yang tidak pas). Modul ini hanya
//   * menerjemahkan jawaban RPC ke tipe aman (jawaban asing = bukan kode loyalti: perilaku lama persis; database tetap menolak diskon yang tidak pas),
//   * membatasi potongan voucher pada nilai yang diwajibkan database (satu baris grooming termurah) dan menyiapkan teks chip.

export type KodeLoyalti = { kode: string; customerId: string | null; potongan: number;
  /** indeks baris grooming yang ditebus (0-based; pada layer server dipetakan ke daftar asal); null bila tidak ada baris layak */ baris: number | null };

function angka(x: unknown): number { const n = Number(x); return Number.isFinite(n) ? n : 0; }
function teks(x: unknown): string | null { return typeof x === "string" && x.length > 0 ? x : null; }
function bulatSen(n: number): number { return Math.round(n * 100) / 100; }

/** Jawaban RPC loyalti_grooming_potongan -> KodeLoyalti. Bukan kode loyalti / bentuk salah / potongan <= 0 = null (tidak membatasi apa pun). */
export function parseKodeLoyalti(raw: unknown): KodeLoyalti | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.loyalti !== true) return null;
  const kode = teks(r.kode);
  if (!kode) return null;
  const ord = Math.floor(angka(r.baris));
  return { kode, customerId: teks(r.customer_id), potongan: Math.max(0, bulatSen(angka(r.potongan))), baris: ord >= 1 ? ord : null };
}

/**
 * Potongan voucher yang dikirim ke database untuk kode loyalti: tidak pernah melebihi yang sudah dihitung mesin voucher lama (`potongan`)
 * dan tidak pernah melebihi nilai yang diwajibkan database (harga bersih satu baris grooming termurah). Potongan 0 dari database
 * (tidak ada baris layak) = 0, bukan nilai penuh: kode tidak boleh menutup baris lain (dan trigger komit menolak dokumen tanpa baris layak).
 */
export function batasiVoucherLoyalti(potongan: number, kode: KodeLoyalti | null): number {
  if (!kode) return potongan;
  return Math.min(Math.max(0, potongan), kode.potongan);
}

export type StatusKartu = { aktif: boolean; ambang: number; stempel: number; bebas: number; menujuVoucher: number; berhak: boolean; kartuBerakhir: string | null; voucher: { kode: string; berlakuSampai: string }[] };

/** Teks chip kasir/klinik/kartu pelanggan: PENDEK dan tegas (Andri 7 Des 2026: "terlalu banyak tulisan"). Data terstruktur (kode, titik stempel) dirender oleh ChipGroomingLoyalti. */
export type ChipLoyalti = {
  tampil: boolean; gratis: boolean;
  /** Baris utama: 'GRATIS GROOMING' atau 'Grooming ke-4 \u2022 2 lagi GRATIS'. */ judul: string;
  /** Teks kecil (bukan kalimat panjang): aturan kode (gratis) / masa berlaku kartu (mau dapat). */ rincian: string;
  /** Kode aktif (urutan dari database) + tanggal berlaku versi pendek. Kosong bila belum ada. */ kode: { kode: string; sampai: string }[];
  /** Grooming yang sedang dibayar (stempel + 1, maksimum ambang), jumlah titik, titik terisi, sisa menuju gratis. */ ke: number; ambang: number; stempel: number; lagi: number;
};

const BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
/** '2027-03-07' (atau ISO penuh) -> '7 Mar 2027'. Tanpa Intl/zona waktu supaya server dan browser sama. Bentuk asing dikembalikan apa adanya. */
export function tanggalPendek(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  const bln = Number(m[2]), tgl = Number(m[3]);
  if (bln < 1 || bln > 12 || tgl < 1 || tgl > 31) return iso;
  return `${tgl} ${BULAN[bln - 1]} ${m[1]}`;
}

/** Chip kasir/klinik/kartu pelanggan. Tidak tampil bila program mati. Bila ada kode aktif: kodenya DITAMPILKAN supaya kasir dapat mengetik/menempelkannya. */
export function chipLoyalti(s: StatusKartu): ChipLoyalti {
  if (!s.aktif || s.ambang < 2) return { tampil: false, gratis: false, judul: "", rincian: "", kode: [], ke: 0, ambang: 0, stempel: 0, lagi: 0 };
  const ke = Math.min(s.ambang, s.stempel + 1), lagi = Math.max(0, s.menujuVoucher);
  const dasar = { tampil: true, ke, ambang: s.ambang, stempel: s.stempel, lagi };
  if (s.voucher.length > 0) {
    return { ...dasar, gratis: true, judul: "GRATIS GROOMING", rincian: "Satu kali pakai, hanya untuk pemilik ini.",
      kode: s.voucher.map((v) => ({ kode: v.kode, sampai: tanggalPendek(v.berlakuSampai) })) };
  }
  return { ...dasar, gratis: false, kode: [], judul: lagi > 0 ? `Grooming ke-${ke} \u2022 ${lagi} lagi GRATIS` : `Grooming ke-${ke} \u2022 GRATIS segera terbit`,
    rincian: s.kartuBerakhir ? `Kartu s/d ${tanggalPendek(s.kartuBerakhir)}` : "" };
}
