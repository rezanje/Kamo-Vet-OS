/**
 * "Koreksi tindakan setelah bayar" (klinik): satu aksi untuk mengganti/membuang baris tagihan yang SUDAH dibayar.
 * Modul ini murni (tanpa akses data): bentuk data dari/ke RPC, kalimat akibat uang, dan pesan galat berbahasa Indonesia.
 * Semua keputusan uang/stok/jurnal ada di database (clinic_correct_paid_invoice); layar hanya menyusun pilihan dan menjelaskan akibatnya.
 */
import { pecahPaket, type ResepPaket } from "./paket-klinik";

export type BarisTagihanKonteks = {
  id: string; deskripsi: string; qty: number; harga: number; jenis: string; item_id: string | null;
  prescription_item_id: string | null; package_item_id: string | null; package_name: string | null; locked: boolean;
};
export type BarisRekamMedisKonteks = { id: string; nama: string; qty: number; harga: number | null; jenis: string | null; withdrawn: boolean; on_invoice: boolean };
export type KonteksKoreksi = {
  invoice_id: string; invoice_no: string; visit_id: string; total: number; paid_status: string; state: "A" | "B" | null;
  received: number; parts: { method: string; amount: number }[]; refuse: { code: string; message: string } | null; has_customer: boolean;
  /** Uang tagihan saja; `received` = uang tagihan + uang muka kwitansi yang ikut dibatalkan lalu dicatat ulang (advance_carry). */
  received_invoice?: number; advance_carry?: number; advance_carry_nos?: string[];
  invoice_lines: BarisTagihanKonteks[]; record_rows: BarisRekamMedisKonteks[];
};
export type TambahanRpc = { item_id: string; qty: number; price: number; unit?: string; package_item_id?: string; package_qty?: number };
export type HapusRpc = { invoice_item_id: string } | { prescription_item_id: string };
export type HasilKoreksi = {
  status: string; state: "A" | "B"; invoice_id: string; invoice_no: string; total_before: number; total_after: number; received: number;
  paid_to_invoice: number; selisih: number; still_due: number; paid_status: string; replayed?: boolean;
  advance: { id: string; no_uang_muka: string; amount: number } | null; dry?: boolean;
  /** Uang muka lama dari kwitansi yang sama: ikut dibatalkan bersama kwitansinya, lalu dicatat ulang bersama uang tagihan (uang pelanggan utuh). */
  advance_carried?: { amount: number; ids: string[]; nos: string[] } | null; received_invoice?: number;
};

export const rupiah = (n: number) => "Rp " + Math.round(Number(n) || 0).toLocaleString("id-ID");

/** Satu kalimat akibat uang, dibaca langsung oleh Owner sebelum menyimpan. */
export function kalimatSelisih(totalBaru: number, diterima: number, adaPemilik = true): string {
  const selisih = Math.round(totalBaru) - Math.round(diterima);
  if (selisih === 0) return `Total baru ${rupiah(totalBaru)} sama dengan uang yang sudah diterima. Uang tidak berubah; tagihan tetap Lunas.`;
  if (selisih > 0) return `Total baru ${rupiah(totalBaru)}, uang yang sudah diterima ${rupiah(diterima)}. Pelanggan masih harus membayar ${rupiah(selisih)}; sesudah disimpan, terima selisihnya di halaman tagihan yang sama.`;
  if (!adaPemilik) return `Total baru ${rupiah(totalBaru)} lebih kecil dari uang diterima ${rupiah(diterima)}, tetapi kunjungan ini tidak punya data pemilik, jadi kelebihannya tidak bisa disimpan sebagai uang muka. Lengkapi data pemilik dulu.`;
  return `Total baru ${rupiah(totalBaru)}, uang yang sudah diterima ${rupiah(diterima)}. Kelebihan ${rupiah(-selisih)} disimpan sebagai Uang Muka pasien: dipakai di tagihan berikutnya, atau dikembalikan lewat Refund Uang Muka (Finance).`;
}

/** Uang muka lama dari kwitansi yang sama ikut dicatat ulang: dijelaskan sebelum menyimpan supaya Owner tahu nomor uang muka akan berganti. */
export function kalimatUangMukaIkut(jumlah: number | null | undefined, nomor: string[] | null | undefined): string | null {
  if (!(Number(jumlah) > 0)) return null;
  const no = (nomor ?? []).filter(Boolean).join(", ");
  return `Termasuk Uang Muka ${no || "pelanggan"} ${rupiah(Number(jumlah))} dari kwitansi yang sama: uang muka itu ikut dibatalkan lalu dicatat ulang bersama uang tagihan (dipakai dulu untuk tagihan ini bila totalnya naik; sisanya menjadi Uang Muka baru). Uang pelanggan tidak hilang.`;
}

export function ringkasanHasil(h: HasilKoreksi): string[] {
  const out = [`Tagihan ${h.invoice_no} dikoreksi: total ${rupiah(h.total_before)} menjadi ${rupiah(h.total_after)} (nomor tagihan tetap sama).`];
  if (h.advance_carried && Number(h.advance_carried.amount) > 0) {
    const lama = (h.advance_carried.nos ?? []).join(", ") || "lama";
    out.push(`Uang Muka ${lama} (${rupiah(h.advance_carried.amount)}) dari kwitansi yang sama dibatalkan dan dicatat ulang bersama uang tagihan; tidak ada uang yang hilang.`);
  }
  if (h.advance) out.push(`Kelebihan ${rupiah(h.advance.amount)} tersimpan sebagai Uang Muka ${h.advance.no_uang_muka}. Kembalikan ke pelanggan lewat Refund Uang Muka bila diminta.`);
  else if (h.still_due > 0) out.push(`Masih kurang ${rupiah(h.still_due)}: terima selisihnya di halaman tagihan (status ${h.paid_status}).`);
  else out.push("Tagihan Lunas. Struk/PDF yang dicetak ulang hanya memuat baris yang sekarang.");
  if (h.replayed) out.push("Permintaan ini sudah pernah tersimpan; tidak ada yang diulang.");
  return out;
}

const PESAN: Record<string, string> = {
  ACCESS_DENIED: "Hanya Owner (atau peran yang diberi izin \"Batalkan penerimaan\" di Akses Grup) yang boleh mengoreksi tindakan setelah bayar pada cabang ini.",
  REASON_REQUIRED: "Alasan wajib diisi (minimal 5 huruf, maksimal 500).",
  IDEMPOTENCY_CONFLICT: "Permintaan ini sudah dipakai untuk koreksi lain. Muat ulang halaman lalu coba lagi.",
  PERIOD_LOCKED: "Periode akuntansi sudah ditutup; koreksi dibukukan hari ini sehingga tidak bisa dilanjutkan. Hubungi Finance.",
  SHIFT_BELUM_DIBUKA: "Buka shift klinik Anda dulu; uang yang dicatat ulang masuk ke shift Anda.",
  LAST_LINE: "Semua baris tidak boleh dikosongkan. Untuk membatalkan seluruh tagihan pakai Batalkan tagihan.",
  LINE_INVALID: "Pilihan baris tidak valid. Muat ulang halaman lalu pilih lagi.",
  LINE_WITHDRAWN: "Baris rekam medis itu sudah ditarik dari penagihan. Muat ulang halaman.",
  RECIPE_LINKED: "Baris racikan/tanpa master tidak bisa dikoreksi dari sini.",
  PACKAGE_INCOMPLETE: "Isi paket tidak sesuai resep paket. Pilih paketnya lagi dari daftar.",
  ADVANCE_INVALID: "Total baru lebih kecil dari uang diterima dan kunjungan tanpa data pemilik; kelebihan tidak bisa disimpan sebagai uang muka.",
  STOCK_SHORT: "Stok pengganti tidak cukup. Pilih item lain atau tambah stok dulu.",
  COST_MISSING: "Harga pokok item belum lengkap; tidak ada yang diubah. Hubungi Finance.",
  JOURNAL_UNBALANCED: "Jurnal koreksi tidak seimbang, jadi tidak ada yang diubah. Hubungi tim pengembang.",
};
export const PESAN_KOREKSI_BELUM_TERKONFIRMASI = "Koreksi belum terkonfirmasi. Periksa status tagihan sebelum mencoba lagi; tidak ada yang diulang otomatis.";

export function pesanKoreksi(raw: string | null | undefined): string {
  const text = String(raw ?? "").trim();
  const tolak = /^KOREKSI_[A-Z_]+:\s*([\s\S]+)$/.exec(text);
  if (tolak) return tolak[1].trim();
  const kode = /^([A-Z_]{4,40}):/.exec(text)?.[1];
  if (kode === "PERIOD_LOCKED" || kode === "PERIODE_TERKUNCI") return PESAN.PERIOD_LOCKED;
  if (kode && PESAN[kode]) return PESAN[kode];
  if (/lock timeout|55P03|40P01|deadlock/i.test(text)) return "Tagihan sedang dipakai kasir lain. Tunggu sebentar lalu coba lagi.";
  if (/permission denied|42501/i.test(text)) return PESAN.ACCESS_DENIED;
  return PESAN_KOREKSI_BELUM_TERKONFIRMASI;
}

export type PilihanPengganti =
  | { jenis: "item"; item_id: string; nama: string; qty: number; harga: number; satuan: string }
  | { jenis: "paket"; paket_id: string; nama: string; jumlah: number; harga: number };

/** Master harga per satuan baris (bobot pembagian harga paket). */
export type HargaSatuan = (itemId: string, satuan: string, faktor: number) => number;

/** Susun muatan RPC dari pilihan di layar. Paket dipecah memakai fungsi yang SAMA dengan kasir (pecahPaket); database memeriksa ulang kelengkapannya. */
export function susunTambahan(pilihan: PilihanPengganti[], resepPaket: Map<string, ResepPaket>, hargaSatuan: HargaSatuan): { ok: true; add: TambahanRpc[] } | { ok: false; pesan: string } {
  const add: TambahanRpc[] = [];
  for (const p of pilihan) {
    if (p.jenis === "item") {
      if (!Number.isInteger(p.qty) || p.qty < 1) return { ok: false, pesan: `Jumlah ${p.nama} harus bilangan bulat minimal 1.` };
      if (!(p.harga >= 0)) return { ok: false, pesan: `Harga ${p.nama} tidak boleh negatif.` };
      add.push({ item_id: p.item_id, qty: p.qty, price: p.harga, unit: p.satuan });
      continue;
    }
    const resep = resepPaket.get(p.paket_id);
    if (!resep) return { ok: false, pesan: `Isi paket ${p.nama} belum terbaca. Muat ulang halaman.` };
    const hasil = pecahPaket(resep, p.harga, p.jumlah, hargaSatuan);
    if (hasil.error) return { ok: false, pesan: hasil.error };
    for (const b of hasil.baris) {
      // pecahPaket sudah mengalikan qty dengan jumlah paket dan membagi harga pas ke harga paket
      add.push({ item_id: b.item_id, qty: b.qty, price: b.harga, unit: b.satuan, package_item_id: p.paket_id, package_qty: p.jumlah });
    }
  }
  return { ok: true, add };
}

export function nilaiBaru(
  baris: BarisTagihanKonteks[], hapus: ReadonlySet<string>, add: TambahanRpc[],
): number {
  const tetap = baris.filter((b) => !hapus.has(b.id)).reduce((a, b) => a + Number(b.qty) * Number(b.harga), 0);
  return Math.round(tetap + add.reduce((a, b) => a + b.qty * b.price, 0));
}
