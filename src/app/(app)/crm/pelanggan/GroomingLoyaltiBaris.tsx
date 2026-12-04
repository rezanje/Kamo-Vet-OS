"use client";

import { useEffect, useState } from "react";
import { statusLoyaltiPelanggan } from "./actions";
import type { StatusLoyalti } from "@/lib/grooming-loyalti-server";

/** Satu baris di kartu pelanggan: stempel + kode voucher gratis yang aktif (bila ada) + masa berlaku kartu. Tidak tampil bila program mati. */
export function GroomingLoyaltiBaris({ id }: { id: string }) {
  const [hasil, setHasil] = useState<{ id: string; s: StatusLoyalti } | null>(null);
  useEffect(() => {
    let batal = false;
    statusLoyaltiPelanggan(id).then((r) => { if (!batal) setHasil({ id, s: r }); }).catch(() => { if (!batal) setHasil(null); });
    return () => { batal = true; };
  }, [id]);
  const s = hasil && hasil.id === id ? hasil.s : null;
  if (!s || !s.aktif) return null;
  return (
    <div data-testid="kartu-grooming-loyalti" style={{ fontSize: 11.5, margin: "6px 0" }}>
      <i className="ti ti-scissors" /> <b>Grooming Loyalti:</b> {s.voucher.length > 0 ? `kode voucher gratis: ${s.voucher.map((v) => v.kode).join(", ")}` : `${s.stempel} stempel, ${s.menujuVoucher} lagi menuju voucher gratis (ambang ${s.ambang})`}
      {s.kartuBerakhir ? ` · kartu berlaku sampai ${s.kartuBerakhir}` : ""}{s.gratisDiterima > 0 ? ` · gratis diterima: ${s.gratisDiterima}` : ""}
    </div>
  );
}
