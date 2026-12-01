"use client";

// Snapshot harian OKR tanpa cron: saat halaman dibuka dan data bulan berjalan belum diperbarui HARI INI, panggil aksi server sekali
// (penjaga sessionStorage mencegah ulang tak berujung bila gagal), lalu segarkan layar. Idempoten di database (satu snapshot per item per hari).
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

export function PembaruOtomatis({ bulan, hariIni, aksi }: { bulan: string; hariIni: string; aksi: (bulan: string) => Promise<{ ok: boolean; diperbarui?: number }> }) {
  const router = useRouter();
  const [status, setStatus] = useState<"diam" | "jalan" | "selesai" | "gagal">("diam");
  useEffect(() => {
    let store: Storage | null = null;
    try { store = window.sessionStorage; } catch { store = null; }
    const kunci = `okr-auto:${bulan}:${hariIni}`;
    if (store?.getItem(kunci)) return;
    store?.setItem(kunci, "1");
    setStatus("jalan");
    let batal = false;
    aksi(bulan).then((r) => { if (batal) return; setStatus(r.ok ? "selesai" : "gagal"); if (r.ok) router.refresh(); }).catch(() => { if (!batal) setStatus("gagal"); });
    return () => { batal = true; };
  }, [bulan, hariIni, aksi, router]);
  if (status === "jalan") return <div role="status" style={{ fontSize: 11.5, color: "var(--tm)", margin: "0 0 8px" }}>Memperbarui nilai dari data sistem…</div>;
  return null;
}
