// Pemetaan nama kolom berkas "Income" Shopee (Seller Centre → Penghasilan → Sudah Dilepas) → kolom yang dipakai.
// BELUM TERVERIFIKASI: belum ada berkas Shopee nyata. Bila nama kolom aslinya beda, TAMBAH SATU BARIS alias di bawah
// (huruf besar/kecil, spasi ganda, tanda baca, dan "(Rp)" tidak dibedakan). Tidak perlu mengubah kode lain.

export type KunciKolom = "orderNo" | "tanggalDana" | "dana" | "potonganTotal" | "biayaAdmin" | "biayaLayanan" | "biayaKomisi" | "biayaProses" | "biayaOngkir" | "pembeli" | "totalOrder";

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
  totalOrder: ["Total Pesanan", "Total Pembayaran", "Order Total", "Order Amount"],
};

export const NAMA_TAMPIL: Partial<Record<KunciKolom, string>> = {
  orderNo: "No. Pesanan", tanggalDana: "Tanggal dana dilepaskan", dana: "Dana diterima (Total Penghasilan / Jumlah Dilepaskan)",
};
export const KOLOM_WAJIB: KunciKolom[] = ["orderNo", "tanggalDana", "dana"];
export const KOLOM_BIAYA: KunciKolom[] = ["biayaAdmin", "biayaLayanan", "biayaKomisi", "biayaProses", "biayaOngkir"];

export function normKolom(v: unknown): string {
  return String(v ?? "").toLowerCase().replace(/\(\s*rp\.?\s*\)/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
}

const PETA_ALIAS: Map<string, KunciKolom> = (() => {
  const m = new Map<string, KunciKolom>();
  for (const [k, list] of Object.entries(ALIAS_KOLOM) as [KunciKolom, string[]][]) for (const a of list) { const n = normKolom(a); if (!m.has(n)) m.set(n, k); }
  return m;
})();

export const kunciDariHeader = (teks: unknown): KunciKolom | null => PETA_ALIAS.get(normKolom(teks)) ?? null;
