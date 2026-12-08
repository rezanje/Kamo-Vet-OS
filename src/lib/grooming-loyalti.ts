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

export type ChipLoyalti = { tampil: boolean; gratis: boolean; judul: string; rincian: string };

/** Teks chip kasir/klinik/kartu pelanggan. Tidak tampil bila program mati. Bila ada kode aktif: kodenya DITAMPILKAN supaya kasir dapat mengetiknya. */
export function chipLoyalti(s: StatusKartu): ChipLoyalti {
  if (!s.aktif || s.ambang < 2) return { tampil: false, gratis: false, judul: "", rincian: "" };
  const sampai = s.kartuBerakhir ? ` Kartu berlaku sampai ${s.kartuBerakhir}.` : "";
  if (s.voucher.length > 0) {
    const kode = s.voucher.map((v) => `${v.kode} (sampai ${v.berlakuSampai})`).join(", ");
    return { tampil: true, gratis: true, judul: "Voucher grooming gratis tersedia",
      rincian: `Ketik kode ${kode} di kolom kode voucher/kampanye pada pembayaran grooming. Satu kali pakai, hanya untuk pemilik ini.` };
  }
  const sisa = Math.max(0, s.menujuVoucher);
  return { tampil: true, gratis: false, judul: `Grooming ke-${Math.min(s.ambang, s.stempel + 1)} dari ${s.ambang}`,
    rincian: `${sisa} grooming lagi sebelum kode voucher gratis terbit.${sampai}` };
}

/** Pesan bila kode voucher loyalti diketik tetapi keranjang tidak punya baris grooming yang BERSIH (voucher berdiri sendiri, Andri 8 Des 2026). */
export const PESAN_LYL_TANPA_BARIS = "Voucher grooming gratis berdiri sendiri: hanya berlaku untuk satu baris grooming yang TIDAK membawa promo atau diskon lain. Keranjang ini tidak punya baris seperti itu: hapus diskon pada baris grooming, atau tambahkan grooming yang tanpa promo.";

/** Bagian nota yang tidak boleh disentuh potongan lain (poin, diskon manual): harga kotor baris yang ditebus dikurangi potongan voucher. */
export function sisaBarisLoyalti(qty: number, harga: number, potongan: number): number {
  const kotor = Number(qty) * Number(harga);
  return Number.isFinite(kotor) && kotor > 0 ? Math.max(0, Math.round(kotor - Math.max(0, Number(potongan) || 0))) : 0;
}

/** Pesan bila diskon manual/poin akan menyentuh baris grooming yang ditebus voucher loyalti. */
export const PESAN_LYL_DISKON_LAIN = "Voucher grooming gratis berdiri sendiri: diskon manual atau poin tidak boleh mengenai baris grooming yang memakai voucher. Kurangi diskon/poin agar hanya mengenai barang lain.";
