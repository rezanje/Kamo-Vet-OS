"use client";

import { useEffect, useState } from "react";
import { statusLoyaltiPelanggan } from "./actions";
import type { StatusLoyalti } from "@/lib/grooming-loyalti-server";

/** Satu baris di kartu pelanggan: "Grooming ke-X dari N" + masa berlaku kartu. Tidak tampil bila program mati. */
export function GroomingLoyaltiBaris({ id }: { id: string }) {
  const [s, setS] = useState<StatusLoyalti | null>(null);
  useEffect(() => {
    let batal = false;
    setS(null);
    statusLoyaltiPelanggan(id).then((r) => { if (!batal) setS(r); }).catch(() => { if (!batal) setS(null); });
    return () => { batal = true; };
  }, [id]);
  if (!s || !s.aktif) return null;
  return (
    <div data-testid="kartu-grooming-loyalti" style={{ fontSize: 11.5, margin: "6px 0" }}>
      <i className="ti ti-scissors" /> <b>Grooming Loyalti:</b> {s.berhak ? `kartu penuh, grooming berikutnya GRATIS` : `Grooming ke-${s.ke} dari ${s.ambang}`}
      {s.kartuBerakhir ? ` · kartu berlaku sampai ${s.kartuBerakhir}` : ""}{s.gratisDiterima > 0 ? ` · gratis diterima: ${s.gratisDiterima}` : ""}
    </div>
  );
}
