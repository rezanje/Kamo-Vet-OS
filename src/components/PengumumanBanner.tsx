"use client";

import { useState, useSyncExternalStore } from "react";
import { usePathname, useRouter } from "next/navigation";
import { pahamiPengumuman } from "@/lib/pengumuman-actions";
import type { Pengumuman } from "@/lib/pengumuman";
import { PANEL_TUR } from "@/lib/tur-sasaran";
import { bacaTur, dengarTur, tulisTur, type TurAktif } from "@/lib/tur-store";
import { TurFitur } from "./TurFitur";

// Yang baru ditandai paham di tab ini. Di luar komponen supaya kerangka halaman lain yang masih memegang
// daftar lama tidak memunculkan banner itu lagi.
const paham = new Set<string>();

/** Mulai (atau ulangi) walkthrough dari langkah pertama. */
export function useMulaiTur() {
  const router = useRouter();
  const pathname = usePathname();
  return (awal: Omit<TurAktif, "ke">) => {
    tulisTur({ ...awal, ke: 0 });
    const tujuan = awal.langkah[0]?.halaman;
    if (tujuan && tujuan !== pathname) router.push(tujuan);
  };
}

export function PengumumanBanner({ userId, daftar }: { userId: string; daftar: Pengumuman[] }) {
  const tersimpan = useSyncExternalStore(dengarTur, bacaTur, () => null);
  const tur = tersimpan?.userId === userId ? tersimpan : null;
  const mulai = useMulaiTur();
  const [, segarkan] = useState(0);
  const [galat, setGalat] = useState("");

  const antre = daftar.filter((p) => !paham.has(`${userId}:${p.id}`));
  const tampil = antre[0];

  async function tandaiPaham(id: string) {
    const kunci = `${userId}:${id}`;
    setGalat("");
    paham.add(kunci);
    segarkan((n) => n + 1);
    const ok = await pahamiPengumuman(id).catch(() => false);
    if (!ok) {
      paham.delete(kunci);
      setGalat("Belum tersimpan. Cek koneksi lalu tekan Udah paham lagi.");
    }
  }

  return (
    <>
      {tampil && !tur && (
        <div className="p2ban tur-banner no-print" role="region" aria-label="Pengumuman fitur baru" {...{ [PANEL_TUR]: "" }}>
          <i className="ti ti-speakerphone" aria-hidden />
          <div className="tur-banner-isi">
            <strong>{tampil.judul}</strong>
            {tampil.isi && <span>{tampil.isi}</span>}
            {antre.length > 1 && <small>Masih ada {antre.length - 1} pengumuman lagi setelah ini.</small>}
            {galat && <small role="alert" style={{ color: "#b91c1c" }}>{galat}</small>}
          </div>
          <div className="tur-banner-aksi">
            {tampil.langkah.length > 0 && (
              <button type="button" className="btn-acc" onClick={() => mulai({ userId, id: tampil.id, judul: tampil.judul, langkah: tampil.langkah, coba: false })}>Lihat caranya</button>
            )}
            <button type="button" className="btn-def" onClick={() => void tandaiPaham(tampil.id)}>Udah paham</button>
          </div>
        </div>
      )}
      {tur && <TurFitur key={`${tur.id}:${tur.ke}`} tur={tur} onPaham={() => { tulisTur(null); if (!tur.coba) void tandaiPaham(tur.id); }} />}
    </>
  );
}
