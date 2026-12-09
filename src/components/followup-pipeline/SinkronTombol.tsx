"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { Hasil } from "@/lib/followup-pipeline";

// Hitung ulang "Datang" (dibaca dari nota lunas / invoice klinik lunas; tidak ada trigger di tabel uang). Aman diulang. Tanpa <form>.
export function SinkronTombol({ aksi }: { aksi: () => Promise<Hasil> }) {
  const router = useRouter();
  const [pesan, setPesan] = useState<{ ok: boolean; teks: string } | null>(null);
  const [sibuk, setSibuk] = useState(false);
  const [, mulai] = useTransition();
  function jalan() {
    setSibuk(true);
    mulai(async () => {
      const r = await aksi(); setSibuk(false);
      if (r.ok) { const d = r.data as { datang_baru?: number; ulang_baru?: number } | undefined; setPesan({ ok: true, teks: `Selesai: ${d?.datang_baru ?? 0} datang baru, ${d?.ulang_baru ?? 0} ulang baru.` }); router.refresh(); }
      else setPesan({ ok: false, teks: r.pesan });
    });
  }
  return (
    <span>
      <button type="button" className="back-btn" onClick={jalan} disabled={sibuk}><i className="ti ti-refresh" /> Hitung ulang Datang</button>
      {pesan && <span role={pesan.ok ? "status" : "alert"} style={{ marginLeft: 8, fontSize: 12, color: pesan.ok ? "#047857" : "#b91c1c" }}>{pesan.teks}</span>}
    </span>
  );
}
