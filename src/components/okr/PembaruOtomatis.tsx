"use client";

// Snapshot harian OKR tanpa cron: saat halaman dibuka dan data bulan berjalan belum diperbarui HARI INI, panggil aksi server sekali
// (penjaga sessionStorage mencegah ulang tak berujung bila gagal), lalu segarkan layar. Idempoten di database (satu snapshot per item per hari).
import { useEffect } from "react";
import { useRouter } from "next/navigation";

export function PembaruOtomatis({ bulan, hariIni, aksi }: { bulan: string; hariIni: string; aksi: (bulan: string) => Promise<{ ok: boolean; diperbarui?: number }> }) {
  const router = useRouter();
  useEffect(() => {
    let store: Storage | null = null;
    try { store = window.sessionStorage; } catch { store = null; }
    const kunci = `okr-auto:${bulan}:${hariIni}`;
    if (store?.getItem(kunci)) return;
    store?.setItem(kunci, "1");
    let batal = false;
    aksi(bulan).then((r) => { if (!batal && r.ok) router.refresh(); }).catch(() => undefined);
    return () => { batal = true; };
  }, [bulan, hariIni, aksi, router]);
  return null;
}
