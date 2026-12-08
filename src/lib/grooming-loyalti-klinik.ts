// Grooming Loyalti di layar DEPAN klinik (pendaftaran + antrian), Andri 8 Des 2026: "di klinik gimana sistemnya untuk grooming loyalti? karena di daftar pasien tidak muncul apa-apa".
// Hanya TEKS STATUS: stempel, "N grooming lagi", ada/tidaknya voucher gratis. Tidak ada kode voucher (kode hanya tampil di layar pembayaran), tidak ada riwayat, tidak ada nomor HP.
// Modul ini murni (tanpa server): mengubah status kartu / jawaban RPC menjadi teks aman.

import type { ChipLoyalti, StatusKartu } from "./grooming-loyalti";

/** Jumlah pelanggan unik maksimum per panggilan lencana antrian (sama dengan batas baris "sisa" antrian). */
export const BATAS_LENCANA = 200;

/**
 * Chip di bawah pesan "Pelanggan terdaftar: ..." pada layar pendaftaran. Sama dengan chip pembayaran (chipLoyalti) KECUALI: kode voucher dan tanggal berlaku TIDAK ditulis
 * (petugas pendaftaran hanya perlu tahu bahwa pemilik berhak; kode diketik kasir di layar pembayaran).
 */
export function chipRingkasLoyalti(s: StatusKartu): ChipLoyalti {
  if (!s.aktif || s.ambang < 2) return { tampil: false, gratis: false, judul: "", rincian: "" };
  if (s.voucher.length > 0) {
    return { tampil: true, gratis: true, judul: "Voucher grooming gratis tersedia", rincian: "Kode voucher diketik kasir pada pembayaran grooming. Satu kali pakai, hanya untuk pemilik ini." };
  }
  const sisa = Math.max(0, s.menujuVoucher);
  return { tampil: true, gratis: false, judul: `Grooming ke-${Math.min(s.ambang, s.stempel + 1)} dari ${s.ambang}`, rincian: `${sisa} grooming lagi sebelum voucher gratis terbit.` };
}

/** 'voucher' = ada voucher gratis aktif; 'satu' = tepat 1 grooming lagi sampai voucher terbit. Pelanggan lain tidak punya lencana. */
export type LencanaLoyalti = "voucher" | "satu";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Jawaban RPC loyalti_grooming_lencana ({ "<uuid>": "voucher" | "satu" }) -> Map. Bentuk asing / nilai asing / kunci bukan uuid dibuang. */
export function parseLencanaLoyalti(raw: unknown): Map<string, LencanaLoyalti> {
  const hasil = new Map<string, LencanaLoyalti>();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return hasil;
  for (const [id, nilai] of Object.entries(raw as Record<string, unknown>)) {
    if (UUID.test(id) && (nilai === "voucher" || nilai === "satu")) hasil.set(id, nilai);
  }
  return hasil;
}

export function teksLencana(l: LencanaLoyalti): string {
  return l === "voucher" ? "Voucher grooming gratis" : "1 grooming lagi \u2192 voucher";
}
