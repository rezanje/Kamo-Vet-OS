// Ringkasan penjualan online (total produk, qty, total harga) — logika murni, dipakai daftar Penjualan Online,
// unduhan CSV/Excel-nya, dan dites di __tests__/online-ringkasan.test.ts.
//
// Definisi (satu sumber; ditampilkan apa adanya di layar):
//  - Total harga   = jumlah kolom "Total" tiap order di daftar (sales.total). Untuk order online itu = Σ qty × harga barang
//                    (harga setelah diskon; belum termasuk komisi/potongan marketplace). Tidak ada definisi baru.
//  - Qty           = jumlah qty semua baris barang, dalam SATUAN JUAL baris itu (pcs/box/dst), bukan satuan dasar stok.
//  - Produk        = jumlah barang master berbeda (item_id berbeda); barang yang sudah terhapus dari master dihitung per nama.
//  - Order dibatalkan (void) TIDAK ikut semua angka di atas; jumlahnya dipisah.
import { CHANNELS } from "./online";

export type BarisJual = { itemId: string | null; kode: string | null; nama: string; satuan: string | null; qty: number; harga: number };
export type PesananJual = { id: string; total: number; lines: BarisJual[] };
export type TotalJual = { pesanan: number; produk: number; qty: number; total: number };
export type BarisProduk = { kunci: string; kode: string; nama: string; satuan: string; pesanan: number; qty: number; total: number };
export type RingkasanJual = TotalJual & {
  /** total order − Σ(qty × harga) barisnya. 0 = rincian per produk cocok dengan total harga. */
  selisihBaris: number;
  produkRinci: BarisProduk[];
};

export const DEFINISI_TOTAL: readonly string[] = [
  "Total harga = jumlah kolom Total tiap order di daftar ini (harga barang setelah diskon; belum dipotong komisi/biaya marketplace).",
  "Qty = jumlah qty semua baris barang, dalam satuan jual baris itu (pcs, box, dst) — bukan satuan dasar stok.",
  "Produk = jumlah barang master yang berbeda; barang yang sudah dihapus dari master dihitung per nama.",
  "Order dibatalkan (void) tidak ikut dihitung; jumlahnya ditampilkan terpisah.",
];

const angka = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const bulat2 = (n: number) => Math.round(n * 100) / 100;
const bulat3 = (n: number) => Math.round(n * 1000) / 1000;

export const qtyTampil = (n: number): string => {
  const [bulat, desimal] = String(bulat3(n)).split(".");
  return bulat.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + (desimal ? `,${desimal}` : "");
};

const kunciProduk = (l: BarisJual): string => (l.itemId ? `id:${l.itemId}` : `nama:${l.nama.trim().replace(/\s+/g, " ").toLowerCase()}`);

export function ringkasJual(pesanan: PesananJual[]): RingkasanJual {
  const peta = new Map<string, { kode: string; nama: string; satuan: Set<string>; orders: Set<string>; qty: number; total: number }>();
  let qty = 0, total = 0, totalBaris = 0;
  for (const p of pesanan) {
    total += angka(p.total);
    for (const l of p.lines) {
      const q = angka(l.qty), t = angka(l.qty) * angka(l.harga);
      qty += q; totalBaris += t;
      const k = kunciProduk(l);
      const e = peta.get(k) ?? { kode: l.kode ?? "", nama: l.nama, satuan: new Set<string>(), orders: new Set<string>(), qty: 0, total: 0 };
      e.qty += q; e.total += t; e.orders.add(p.id);
      if (l.satuan) e.satuan.add(l.satuan);
      if (!e.kode && l.kode) e.kode = l.kode;
      peta.set(k, e);
    }
  }
  const produkRinci: BarisProduk[] = [...peta.entries()]
    .map(([kunci, e]) => ({ kunci, kode: e.kode, nama: e.nama, satuan: [...e.satuan].sort().join(", "), pesanan: e.orders.size, qty: bulat3(e.qty), total: bulat2(e.total) }))
    .sort((a, b) => (a.kode || "\uffff").localeCompare(b.kode || "\uffff", "id") || a.nama.localeCompare(b.nama, "id") || a.kunci.localeCompare(b.kunci));
  return {
    pesanan: pesanan.length, produk: peta.size, qty: bulat3(qty), total: bulat2(total),
    selisihBaris: bulat2(total - totalBaris), produkRinci,
  };
}

// ---------- saringan daftar (alamat → nilai aman) ----------

export const STATUS_ONLINE = ["piutang", "cair", "lunas"] as const;
export type StatusOnline = (typeof STATUS_ONLINE)[number];
export const LABEL_STATUS_ONLINE: Record<StatusOnline, string> = { piutang: "Belum cair", cair: "Cair", lunas: "Lunas" };
export type SaringanOnline = { dari: string | null; sampai: string | null; channel: string | null; status: StatusOnline | null };
export const SARINGAN_KOSONG: SaringanOnline = { dari: null, sampai: null, channel: null, status: null };

const tanggalSah = (v: string | string[] | undefined): string | null => {
  if (typeof v !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]) ? v : null;
};

export function bacaSaringanOnline(sp: Record<string, string | string[] | undefined>): SaringanOnline {
  let dari = tanggalSah(sp.dari), sampai = tanggalSah(sp.sampai);
  if (dari && sampai && dari > sampai) [dari, sampai] = [sampai, dari];
  const channel = typeof sp.channel === "string" && (CHANNELS as readonly string[]).includes(sp.channel) ? sp.channel : null;
  const status = typeof sp.status === "string" && (STATUS_ONLINE as readonly string[]).includes(sp.status) ? (sp.status as StatusOnline) : null;
  return { dari, sampai, channel, status };
}

/** Hari WIB (UTC+7): "sampai" mencakup seluruh harinya (batas atas eksklusif = hari berikutnya 00:00 WIB). */
export function batasWaktuSaringan(s: SaringanOnline): { gte: string | null; lt: string | null } {
  const besok = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
  return { gte: s.dari ? `${s.dari}T00:00:00+07:00` : null, lt: s.sampai ? `${besok(s.sampai)}T00:00:00+07:00` : null };
}

const BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const tglTampil = (iso: string) => `${Number(iso.slice(8, 10))} ${BULAN[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

export function labelSaringan(s: SaringanOnline): string {
  const tanggal = s.dari && s.sampai ? `${tglTampil(s.dari)} – ${tglTampil(s.sampai)}` : s.dari ? `Mulai ${tglTampil(s.dari)}` : s.sampai ? `Sampai ${tglTampil(s.sampai)}` : "Semua tanggal";
  return [tanggal, s.channel ?? "Semua channel", s.status ? LABEL_STATUS_ONLINE[s.status] : "Semua status"].join(" · ");
}

export function kueriSaringan(s: SaringanOnline): string {
  const q = new URLSearchParams();
  if (s.dari) q.set("dari", s.dari);
  if (s.sampai) q.set("sampai", s.sampai);
  if (s.channel) q.set("channel", s.channel);
  if (s.status) q.set("status", s.status);
  return q.toString();
}

// ---------- keranjang form order manual ----------

export const DEFINISI_KERANJANG: readonly string[] = [
  "Total = Σ qty × harga yang diisi per baris (sama dengan Total Order dan yang akan tersimpan).",
  "Qty = jumlah qty semua baris, dalam satuan yang dipilih di tiap baris.",
  "Produk = jumlah barang master berbeda. Baris tanpa barang dari master SKU tidak dihitung dan tidak disimpan.",
];

export function ringkasKeranjang(rows: { item_id: string; qty: number; harga: number }[]): TotalJual & { barisDiabaikan: number } {
  const sah = rows.filter((r) => r.item_id);
  return {
    pesanan: 1, produk: new Set(sah.map((r) => r.item_id)).size,
    qty: bulat3(sah.reduce((a, r) => a + angka(r.qty), 0)),
    total: bulat2(sah.reduce((a, r) => a + angka(r.qty) * angka(r.harga), 0)),
    barisDiabaikan: rows.length - sah.length,
  };
}
