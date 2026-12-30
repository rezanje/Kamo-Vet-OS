"use client";

import { useMulaiTur } from "@/components/PengumumanBanner";
import type { LangkahTur } from "@/lib/pengumuman";

/** Jalankan walkthrough sebagai percobaan: tidak menandai siapa pun sudah paham. */
export function CobaTur(p: { userId: string; id: string; judul: string; langkah: LangkahTur[] }) {
  const mulai = useMulaiTur();
  return <button type="button" className="btn-def" onClick={() => mulai({ ...p, coba: true })}>Coba</button>;
}
