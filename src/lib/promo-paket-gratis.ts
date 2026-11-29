// Promo gratis (persen >= 100) pada PAKET (Grup) di tagihan klinik — permintaan Andri, 29 Nov 2026: "Syringe tetap gratis lah".
//
// Di klinik sebuah paket dipecah menjadi baris-baris isi (tiap isi punya item_id sendiri dan penanda `package_item_id`). Mesin promo
// melihat tiap baris isi sebagai barang biasa, jadi promo 100% yang hanya menyebut vaksin membiarkan syringe di paket yang sama
// tetap ditagih bagiannya (Rp695 dari paket Rp105.000). Aturan:
//
//   Jika sebuah promo gratis (persen >= 100, per satuan) mengenai SEMUA unit salah satu baris isi paket, dan paket itu hanya berisi
//   barang (tanpa baris jasa), seluruh baris isi paket itu ikut mendapat potongan sebesar nilai barisnya sendiri dengan promo yang
//   sama => paket Rp0. Promo parsial/nominal, paket berisi jasa, dan keranjang tanpa penanda paket: hasil mesin TIDAK berubah.
//
// Dipakai layar kasir DAN server lewat hitungPromoKeranjang (satu mesin, angka identik). Database menegakkan padanannya
// (migrasi 20261221000000: clinic_private.promo_gratis_item + penjaga lantai harga + batas diskon yang bisa dibenarkan).

import type { PromoHitung, PotonganBaris, BarisKeranjang } from "./promo-hitung";

/** Promo gratis menurut definisi mesin: persen >= 100, bukan total-per-paket / kolam kuantitas. */
export function promoGratis(p: PromoHitung | undefined): boolean {
  if (!p || p.discountType !== "percent") return false;
  if (p.discountMode === "package_total" || p.discountMode === "quantity_pool") return false;
  return Number(p.discountValue) >= 100;
}

/** Nilai baris dalam rupiah, dibulatkan ke sen (sama dengan round(qty * harga, 2) di database untuk baris tanpa diskon persen sendiri). */
export function nilaiBarisSenPaket(l: { qty: number; harga: number }): number {
  return Math.round((Number(l.qty) || 0) * (Number(l.harga) || 0) * 100) / 100;
}

export type HasilPaketGratis = { hasil: (PotonganBaris | null)[]; paketGratis: string[] };

/**
 * Pasca-proses hasil mesin per baris (`terbaik`, sejajar dengan `cart`). Mengembalikan salinan dan daftar id paket yang digratiskan.
 * Tanpa baris berpaket mengembalikan `terbaik` apa adanya.
 */
export function perluasPaketGratis(
  promos: readonly PromoHitung[],
  cart: readonly BarisKeranjang[],
  terbaik: readonly (PotonganBaris | null)[],
): HasilPaketGratis {
  const paket = new Map<string, number[]>();
  cart.forEach((baris, index) => {
    const id = baris.package_item_id;
    if (typeof id === "string" && id) paket.set(id, [...(paket.get(id) ?? []), index]);
  });
  if (paket.size === 0) return { hasil: [...terbaik], paketGratis: [] };

  const hasil = [...terbaik];
  const digratiskan: string[] = [];
  const promoById = new Map(promos.map((p) => [p.id, p]));
  for (const [paketId, indexes] of paket) {
    // Paket yang berisi jasa tidak ikut aturan ini (jasa tidak otomatis gratis karena satu barang gratis).
    if (indexes.some((i) => cart[i].item_type === "Jasa")) continue;
    // Salah satu isi harus mendapat promo gratis untuk SEMUA unitnya (syarat promo sudah dinilai mesin biasa).
    const pemicu = indexes.find((i) => {
      const h = terbaik[i];
      const qty = Number(cart[i].qty) || 0;
      return !!h && qty > 0 && (Number(cart[i].harga) || 0) > 0 && h.qtyKena >= qty - 1e-9 && promoGratis(promoById.get(h.promoId));
    });
    if (pemicu === undefined) continue;
    const promo = terbaik[pemicu]!;
    for (const i of indexes) {
      const nilai = nilaiBarisSenPaket(cart[i]);
      if (nilai <= 0) continue;
      hasil[i] = { item_id: cart[i].item_id, potongan: nilai, qtyKena: Number(cart[i].qty) || 0, promoId: promo.promoId, promoName: promo.promoName };
    }
    digratiskan.push(paketId);
  }
  return { hasil, paketGratis: digratiskan };
}
