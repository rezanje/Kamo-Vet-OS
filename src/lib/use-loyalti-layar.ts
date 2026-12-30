"use client";

// Grooming Loyalti V1, sisi layar kasir/POS: dua hook kecil yang dipakai bersama.
//  - usePotonganKodeLoyalti: jumlah potongan yang DIWAJIBKAN database untuk kode loyalti pada keranjang ini. null = bukan kode loyalti (tidak membatasi apa pun).
//    Selama jawaban belum datang (atau gagal) nilainya 0: total di layar lebih TINGGI, tidak pernah lebih rendah dari yang ditagih server.
//  - useKodeLoyaltiPemilik: kode loyalti HANYA milik pelanggan yang sedang dipilih (daftar umum dari server tidak membawa kode loyalti siapa pun).
import { useEffect, useMemo, useState } from "react";
import type { KodeKampanye } from "./kode-kampanye";
import type { VoucherRow } from "./voucher";

export type BarisLayarLoyalti = { item_id: string | null; qty: number; harga: number; promo: number; diskon_persen?: number | null; promo_id?: string | null; item_discount_value?: number | null; item_discount_type?: string | null };
export type AmbilPotonganLoyalti = (kode: string, customerId: string, lines: BarisLayarLoyalti[]) => Promise<{ potongan: number; baris?: number | null } | null>;
export type KodePemilik = { vouchers: VoucherRow[]; kodeKampanye: KodeKampanye[] };
export type AmbilKodePemilik = (customerId: string) => Promise<KodePemilik>;
const KOSONG: KodePemilik = { vouchers: [], kodeKampanye: [] };

/** Kode yang diketik/diterjemahkan menjadi kode loyalti (voucher mentah LYLV- atau kode kampanye LYL-). */
export const adalahKodeLoyalti = (kode: string | null | undefined) => /^LYLV?-/i.test(String(kode ?? "").trim());

/** Jawaban database untuk kode loyalti pada keranjang: potongan (harga KOTOR satu baris grooming bersih, maksimum nilai voucher) dan indeks barisnya (0-based pada `lines`). */
export type PraLoyalti = { potongan: number; baris: number | null;
  /** true hanya bila database sudah menjawab keranjang INI (membedakan "tidak ada baris layak" dari menunggu / gagal membaca). */ terjawab: boolean };

/**
 * Voucher LOYALTI berdiri sendiri (Andri 8 Des 2026): layar menanyakan baris yang ditebus dari baris KOTOR (promo 0) lalu mengeluarkan baris itu dari promo dan diskon golongan.
 * null = bukan kode loyalti. Selama jawaban belum datang / gagal: {potongan 0, baris null} (tidak ada baris yang dikeluarkan, potongan 0: total di layar lebih TINGGI).
 */
export function usePraLoyalti(a: { kode: string | null; customerId: string | null; lines: BarisLayarLoyalti[]; ambil: AmbilPotonganLoyalti }): PraLoyalti | null {
  const aktif = !!a.kode && !!a.customerId && adalahKodeLoyalti(a.kode);
  const sig = aktif ? JSON.stringify([a.kode, a.customerId, a.lines.map((l) => [l.item_id ?? "", l.qty, l.harga, l.promo, l.promo_id ?? "", l.item_discount_value ?? 0, l.item_discount_type ?? "", l.diskon_persen ?? 0])]) : "";
  const [jawab, setJawab] = useState<{ sig: string; r: PraLoyalti | null } | null>(null);
  useEffect(() => {
    if (!sig || !a.kode || !a.customerId) return;
    let batal = false;
    a.ambil(a.kode, a.customerId, a.lines)
      .then((r) => { if (!batal) setJawab({ sig, r: r ? { potongan: r.potongan, baris: r.baris ?? null, terjawab: true } : null }); })
      .catch(() => { if (!batal) setJawab({ sig, r: null }); });
    return () => { batal = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  if (!aktif) return null;
  return jawab && jawab.sig === sig && jawab.r !== null ? jawab.r : { potongan: 0, baris: null, terjawab: false };
}

/** Hanya potongannya (tampilan lama): null = bukan kode loyalti. */
export function usePotonganKodeLoyalti(a: { kode: string | null; customerId: string | null; lines: BarisLayarLoyalti[]; ambil: AmbilPotonganLoyalti }): number | null {
  const r = usePraLoyalti(a);
  return r === null ? null : r.potongan;
}

export function useKodeLoyaltiPemilik(customerId: string | null | undefined, ambil: AmbilKodePemilik): KodePemilik {
  const [jawab, setJawab] = useState<{ id: string; data: KodePemilik } | null>(null);
  useEffect(() => {
    if (!customerId) return;
    let batal = false;
    ambil(customerId)
      .then((data) => { if (!batal) setJawab({ id: customerId, data }); })
      .catch(() => { if (!batal) setJawab(null); });
    return () => { batal = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerId]);
  return useMemo(() => (customerId && jawab && jawab.id === customerId ? jawab.data : KOSONG), [customerId, jawab]);
}
