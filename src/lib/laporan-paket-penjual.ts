// Laporan Penjualan per Tenaga Penjual — baris item Grup/paket klinik (invoice_items.package_item_id terisi).
//
// Di database penjualan paket tersimpan sebagai baris ISI paket saja (harga paket disebar ke isinya). Laporan ini
// menampilkannya seperti yang dijual kasir: SATU baris kepala bernama item Grup (mis. "Promo Vaccine Pentacat") yang
// membawa nilai jual paket, sedangkan baris isinya (nama, qty, stok) tetap ada tetapi bernilai nol.
//
// Hanya lapisan laporan: tidak mengubah invoice, jurnal, stok, atau total apa pun. Jumlah netto/bruto per orang,
// per invoice, dan per perusahaan IDENTIK dengan sebelum baris kepala dibentuk (kepala = jumlah isi, isi = 0).

import type { BarisPenjual } from "./laporan-tenaga-penjual";

export type InfoPaketBaris = { paketId: string; paketQty: number };
export type ItemPaket = { nama: string; kode: string };

export type NilaiAsalPaket = {
  /** Nilai baris isi SEBELUM dinolkan; dipakai membalik refund ke baris kepala. */
  bruto: number;
  netto: number;
  kepala: BarisPenjual;
};

export type HasilPaket = {
  /** Baris kepala baru (satu per invoice × paket × atribusi). Sudah siap ditambahkan ke daftar baris. */
  kepala: BarisPenjual[];
  /** Per id baris invoice_items isi paket: nilai aslinya dan kepala tempat nilai itu dipindahkan. */
  asal: Map<string, NilaiAsalPaket>;
};

const kunciAtribusi = (b: BarisPenjual): string => `${b.dokterId ?? ""}|${b.stafId ?? ""}|${b.penjualId ?? ""}`;

/**
 * Membentuk baris kepala per (invoice × item Grup) dan menolkan bruto/netto baris isinya (DIUBAH di tempat).
 *
 * - Kepala: item = nama item Grup, itemId/kode = item Grup, qty = package_qty, jenis "Paket", bruto/netto = jumlah isi.
 * - Atribusi kepala = atribusi isinya. Bila isi satu paket dalam satu invoice punya atribusi berbeda (di data nyata
 *   belum pernah terjadi), dibuat satu kepala per atribusi berisi jumlah isi atribusi itu, supaya total tiap orang tidak bergeser.
 * - Isi paket yang info/nama item Grup-nya tidak terbaca dibiarkan seperti semula (tanpa kepala).
 */
export function bentukBarisPaket(
  sumber: readonly { sumberId: string; baris: BarisPenjual }[],
  infoPaket: ReadonlyMap<string, InfoPaketBaris>,
  itemPaket: ReadonlyMap<string, ItemPaket>,
): HasilPaket {
  type Kelompok = { paketId: string; paketQty: number; isi: { sumberId: string; baris: BarisPenjual }[] };
  const perAtribusi = new Map<string, Kelompok>();
  for (const entri of sumber) {
    const info = infoPaket.get(entri.sumberId);
    if (!info || !itemPaket.has(info.paketId)) continue;
    const kunci = `${entri.baris.dokumenId}\u0000${info.paketId}\u0000${kunciAtribusi(entri.baris)}`;
    const kelompok = perAtribusi.get(kunci) ?? { paketId: info.paketId, paketQty: info.paketQty, isi: [] };
    kelompok.isi.push(entri);
    perAtribusi.set(kunci, kelompok);
  }

  const kepala: BarisPenjual[] = [];
  const asal = new Map<string, NilaiAsalPaket>();
  for (const [kunci, kelompok] of perAtribusi) {
    const pertama = kelompok.isi[0].baris;
    const paket = itemPaket.get(kelompok.paketId)!;
    const brutoKepala = kelompok.isi.reduce((jumlah, { baris }) => jumlah + baris.bruto, 0);
    const nettoKepala = kelompok.isi.reduce((jumlah, { baris }) => jumlah + baris.netto, 0);
    const baris: BarisPenjual = {
      ...pertama,
      id: `klinik-paket-${kunci.replace(/\u0000/g, "-")}`,
      jenis: "Paket",
      item: paket.nama,
      qty: kelompok.paketQty > 0 ? kelompok.paketQty : 1,
      bruto: brutoKepala,
      netto: nettoKepala,
      itemId: kelompok.paketId,
      namaItem: paket.nama,
      satuan: null,
      kode: paket.kode,
    };
    kepala.push(baris);
    for (const { sumberId, baris: isi } of kelompok.isi) {
      asal.set(sumberId, { bruto: isi.bruto, netto: isi.netto, kepala: baris });
      isi.bruto = 0;
      isi.netto = 0;
    }
  }
  return { kepala, asal };
}
