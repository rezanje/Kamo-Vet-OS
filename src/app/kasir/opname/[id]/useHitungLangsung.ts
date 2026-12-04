"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { bacaIsian, hitungBaris, hitungTotal, type DataBarang, type DataHitung, type HasilBaris, type TotalLangsung } from "@/lib/opname-hitung-langsung";

/** Jawaban server action `muatHitungLangsung` (diteruskan dari DaftarHitung supaya layar ini tidak mengimpor kode server). */
export type PemuatLangsung = () => Promise<{ ok: true; data: DataHitung } | { ok: false; pesan: string; ditolak: boolean }>;

export type StateLangsung = {
  data: DataHitung;
  /** hasil per barang (kunci = item_id), dihitung ULANG pada setiap ketukan */
  hasil: Map<string, HasilBaris>;
  total: TotalLangsung;
  /** barang belum dikunci yang stok sistemnya bergerak sejak layar ini dibuka */
  stokBerubah: Set<string>;
  memuat: boolean;
  galat: string | null;
  terakhir: Date | null;
  segarkan: () => void;
};

export const INTERVAL_POLLING_MS = 20_000;

/**
 * Hitung langsung: gabungkan data server (stok, lapisan, foto kunci) dengan isian di layar. `kunci` = peta barang terkunci milik layar
 * (sumber kebenaran seketika sesudah tombol Kunci/Buka, sebelum data server dimuat ulang). Polling berkala hanya saat tab terlihat.
 */
export function useHitungLangsung({ awal, muat, kunci, isian, intervalMs = INTERVAL_POLLING_MS }: {
  awal: DataHitung | null;
  muat?: PemuatLangsung;
  kunci: Record<string, number>;
  isian: Record<string, string>;
  intervalMs?: number;
}): StateLangsung | null {
  const [data, setData] = useState<DataHitung | null>(awal);
  const [memuat, setMemuat] = useState(false);
  const [galat, setGalat] = useState<string | null>(null);
  const [terakhir, setTerakhir] = useState<Date | null>(awal ? new Date() : null);
  const [ditolak, setDitolak] = useState(false);
  const sibuk = useRef(false);
  // stok pertama yang terlihat per barang di layar ini (pembanding sorotan "stok sistem bergerak")
  const [stokAwal, setStokAwal] = useState<Record<string, number>>(() => Object.fromEntries((awal?.barang ?? []).map((b) => [b.item_id, b.stok])));
  // stok yang terlihat pada saat tombol Kunci ditekan (foto sementara sampai data server dimuat ulang)
  const [beku, setBeku] = useState<Record<string, number>>({});

  const segarkan = useCallback(async () => {
    if (!muat || sibuk.current) return;
    sibuk.current = true;
    setMemuat(true);
    try {
      const r = await muat();
      if (r.ok) {
        // barang yang baru muncul memakai stok pertama yang terlihat sebagai pembanding sorotan (di callback async, bukan di effect)
        setStokAwal((prev) => {
          let ubah = false;
          const next = { ...prev };
          for (const b of r.data.barang) if (next[b.item_id] === undefined) { next[b.item_id] = b.stok; ubah = true; }
          return ubah ? next : prev;
        });
        setData(r.data); setGalat(null); setTerakhir(new Date()); setDitolak(false);
      } else if (r.ditolak) { setDitolak(true); setGalat(r.pesan); }
      else setGalat(r.pesan);
    } catch {
      setGalat("Angka hitung langsung belum dapat dimuat. Coba lagi.");
    } finally {
      sibuk.current = false;
      setMemuat(false);
    }
  }, [muat]);

  // polling berkala (hanya saat tab terlihat) + segarkan saat tab kembali terlihat
  useEffect(() => {
    if (!muat || !awal || ditolak) return;
    const id = setInterval(() => { if (document.visibilityState !== "hidden") void segarkan(); }, intervalMs);
    const lihat = () => { if (document.visibilityState === "visible") void segarkan(); };
    document.addEventListener("visibilitychange", lihat);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", lihat); };
  }, [muat, awal, ditolak, intervalMs, segarkan]);

  // setelah Kunci/Buka: ambil data baru seketika (foto kunci resmi dari database) dan bekukan stok yang terlihat untuk barang yang baru dikunci
  const kunciSig = JSON.stringify(Object.entries(kunci).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  const sigSebelum = useRef(kunciSig);
  const dataRef = useRef(data);
  useEffect(() => { dataRef.current = data; }, [data]);
  useEffect(() => {
    if (sigSebelum.current === kunciSig) return;
    sigSebelum.current = kunciSig;
    const stok = new Map((dataRef.current?.barang ?? []).map((b) => [b.item_id, b.foto?.sistem ?? b.stok]));
    setBeku((prev) => {
      const next = { ...prev };
      for (const id of Object.keys(kunci)) if (next[id] === undefined && stok.has(id)) next[id] = stok.get(id)!;
      for (const id of Object.keys(next)) if (kunci[id] === undefined) delete next[id];
      return next;
    });
    if (muat && awal) void segarkan();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kunciSig]);

  const isianSig = JSON.stringify(isian);
  const hasilState = useMemo(() => {
    if (!data || ditolak) return null;
    const hasil = new Map<string, HasilBaris>();
    const stokBerubah = new Set<string>();
    const isianObj = JSON.parse(isianSig) as Record<string, string>;
    for (const b of data.barang) {
      const kunciLayar = kunci[b.item_id];
      let efektif: DataBarang = b;
      if (kunciLayar !== undefined) {
        // terkunci di layar: foto resmi database bila sudah ada dan cocok; kalau belum, foto sementara = stok yang terlihat saat Kunci ditekan
        if (!(b.kunci && b.kunci.hitung === kunciLayar)) {
          efektif = { ...b, kunci: { hitung: kunciLayar, sistem: beku[b.item_id] ?? b.foto?.sistem ?? b.stok, sejak: null, terjual: b.foto?.terjual ?? 0, masuk: 0, keluar_lain: 0 } };
        }
      } else if (b.kunci) {
        // dibuka di layar (data server belum dimuat ulang): foto kunci pertama bertahan, hitungan hilang
        const { kunci: lama, ...tanpa } = b;
        efektif = { ...tanpa, foto: { sistem: lama.sistem, sejak: lama.sejak, terjual: lama.terjual, masuk: lama.masuk, keluar_lain: lama.keluar_lain } };
      }
      const ketik = kunciLayar === undefined ? bacaIsian(isianObj[b.item_id]) : null;
      const h = hitungBaris(efektif, data.metode_biaya, ketik);
      hasil.set(b.item_id, h);
      if (!h.terkunci && stokAwal[b.item_id] !== undefined && stokAwal[b.item_id] !== b.stok) stokBerubah.add(b.item_id);
    }
    return { hasil, stokBerubah, total: hitungTotal(hasil.values()) };
  }, [data, ditolak, isianSig, kunci, beku, stokAwal]);

  if (!data || !hasilState) return null;
  return { data, ...hasilState, memuat, galat, terakhir, segarkan: () => { void segarkan(); } };
}
