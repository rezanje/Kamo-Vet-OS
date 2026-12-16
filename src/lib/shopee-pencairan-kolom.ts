// Pemetaan nama kolom berkas "Income" Shopee (Seller Centre → Penghasilan → Sudah Dilepas) → kolom yang dipakai.
// Diverifikasi terhadap berkas Income nyata (akun bogorpetonline, 15 Des 2026): sheet "Penghasilan", header di baris 3
// (baris 1-2 = judul kelompok), kolom "Lihat berdasarkan" = Order | Sku. Akun lain & berkas berbahasa Inggris BELUM terverifikasi.
// Bila nama kolom aslinya beda, TAMBAH SATU BARIS alias di bawah
// (huruf besar/kecil, spasi ganda, tanda baca, dan "(Rp)" tidak dibedakan). Tidak perlu mengubah kode lain.

export type KunciKolom = "orderNo" | "tanggalDana" | "dana" | "potonganTotal" | "biayaAdmin" | "biayaLayanan" | "biayaKomisi" | "biayaProses" | "biayaOngkir" | "pembeli" | "totalOrder" | "lihat";

export const ALIAS_KOLOM: Record<KunciKolom, string[]> = {
  orderNo: ["No. Pesanan", "Nomor Pesanan", "No Pesanan", "Order ID", "Order No", "Order SN", "Order Number"],
  tanggalDana: ["Tanggal Dana Dilepaskan", "Tanggal Pelepasan Dana", "Tanggal Dilepas", "Tanggal Pembayaran", "Dana Dilepaskan Pada", "Payout Completed Date", "Release Date", "Payment Date", "Released Date", "Escrow Release Date"],
  dana: ["Total Penghasilan", "Jumlah Dilepaskan", "Jumlah Dana Dilepaskan", "Dana Dilepaskan", "Dana Diterima", "Total Dana Dilepaskan", "Total Released Amount", "Released Amount", "Total Income", "Payout Amount", "Settlement Amount"],
  potonganTotal: ["Total Potongan", "Total Biaya", "Total Fees", "Total Fee"],
  biayaAdmin: ["Biaya Administrasi", "Biaya Admin", "Commission Fee", "Administration Fee"],
  biayaLayanan: ["Biaya Layanan", "Biaya Layanan Gratis Ongkir", "Service Fee"],
  biayaKomisi: ["Biaya Komisi", "Komisi"],
  biayaProses: ["Biaya Proses Pesanan", "Order Processing Fee", "Transaction Fee"],
  biayaOngkir: ["Biaya Pengiriman", "Ongkos Kirim Ditanggung Penjual", "Shipping Fee Charged by Logistic Provider"],
  pembeli: ["Username (Pembeli)", "Username Pembeli", "Username", "Buyer Username"],
  totalOrder: ["Harga Produk", "Product Price", "Total Pesanan", "Total Pembayaran", "Order Total", "Order Amount"],
  lihat: ["Lihat berdasarkan", "Lihat menurut", "View by", "View By"],
};

export const NAMA_TAMPIL: Partial<Record<KunciKolom, string>> = {
  orderNo: "No. Pesanan", tanggalDana: "Tanggal dana dilepaskan", dana: "Dana diterima (Total Penghasilan / Jumlah Dilepaskan)",
};
export const KOLOM_WAJIB: KunciKolom[] = ["orderNo", "tanggalDana", "dana"];
export const KOLOM_BIAYA: KunciKolom[] = ["biayaAdmin", "biayaLayanan", "biayaKomisi", "biayaProses", "biayaOngkir"];
/** Kolom sheet Penghasilan nyata yang berisi biaya (nilai negatif): semua "Biaya ..." (Platform, Gratis Ongkir XTRA per ukuran/kategori,
 *  Layanan Promo XTRA, Kampanye, Komisi AMS, Isi Saldo Otomatis), Premi, FBS Fee, PPh 22. Hanya untuk pembanding tampilan. */
const AWALAN_BIAYA = ["biaya ", "premi", "fbs fee", "pph 22", "service fee", "commission fee", "transaction fee", "administration fee", "order processing fee"];
export function adalahKolomBiaya(teks: unknown): boolean {
  const n = normKolom(teks);
  if (!n) return false;
  const k = kunciDariHeader(teks);
  if (k && (KOLOM_BIAYA as string[]).includes(k)) return true;
  return AWALAN_BIAYA.some(a => (a.endsWith(" ") ? n.startsWith(a) : n === a || n.startsWith(a + " ")));
}

export function normKolom(v: unknown): string {
  return String(v ?? "").toLowerCase().replace(/\(\s*rp\.?\s*\)/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
}

const PETA_ALIAS: Map<string, KunciKolom> = (() => {
  const m = new Map<string, KunciKolom>();
  for (const [k, list] of Object.entries(ALIAS_KOLOM) as [KunciKolom, string[]][]) for (const a of list) { const n = normKolom(a); if (!m.has(n)) m.set(n, k); }
  return m;
})();

export const kunciDariHeader = (teks: unknown): KunciKolom | null => PETA_ALIAS.get(normKolom(teks)) ?? null;
