"use client";

import { useEffect, useState } from "react";
import { statusLoyaltiPelanggan } from "./actions";
import type { StatusLoyalti } from "@/lib/grooming-loyalti-server";
import { ChipGroomingLoyalti } from "@/components/ChipGroomingLoyalti";
import { chipLoyalti } from "@/lib/grooming-loyalti";

/** Satu baris di kartu pelanggan (pendek & tegas): kode voucher gratis aktif + SALIN, atau 'Grooming ke-N • M lagi GRATIS' + titik stempel. Tidak tampil bila program mati. */
export function GroomingLoyaltiBaris({ id }: { id: string }) {
  const [hasil, setHasil] = useState<{ id: string; s: StatusLoyalti } | null>(null);
  useEffect(() => {
    let batal = false;
    statusLoyaltiPelanggan(id).then((r) => { if (!batal) setHasil({ id, s: r }); }).catch(() => { if (!batal) setHasil(null); });
    return () => { batal = true; };
  }, [id]);
  const s = hasil && hasil.id === id ? hasil.s : null;
  if (!s || !s.aktif) return null;
  return <ChipGroomingLoyalti chip={chipLoyalti(s)} testId="kartu-grooming-loyalti" ringkas gratisDiterima={s.gratisDiterima} />;
}
