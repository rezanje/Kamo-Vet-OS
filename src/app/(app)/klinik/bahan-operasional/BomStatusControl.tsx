"use client";

import { useState, useTransition } from "react";
import { BOM_STATUS, BOM_STATUS_CATATAN, BOM_STATUS_LABEL, type BomStatus } from "@/lib/bahan-operasional-medis";
import { aturStatusBom } from "./actions";

/** Satu kontrol tiga pilihan per barang (Owner): Tidak / Ya (hanya Bahan Operasional) / Ya (juga boleh di BMHP). Bukan <form>. */
export function BomStatusControl({ itemId, status }: { itemId: string; status: BomStatus }) {
  const [saatIni, setSaatIni] = useState<BomStatus>(status);
  const [pilih, setPilih] = useState<BomStatus>(status);
  const [pending, mulai] = useTransition();
  const [hasil, setHasil] = useState<{ ok: boolean; teks: string } | null>(null);
  const simpan = () => mulai(async () => {
    const res = await aturStatusBom({ item_id: itemId, status: pilih });
    if (res.ok) { setSaatIni(pilih); setHasil({ ok: true, teks: res.pesan }); } else setHasil({ ok: false, teks: res.error });
  });
  return (
    <div style={{ display: "grid", gap: 6 }}>
      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
        <select className="fi" aria-label="Bahan Operasional Medis" value={pilih} onChange={e => { setPilih(e.target.value as BomStatus); setHasil(null); }} style={{ width: 250 }}>
          {BOM_STATUS.map(s => <option key={s} value={s}>{BOM_STATUS_LABEL[s]}</option>)}
        </select>
        <button type="button" className="btn-def" disabled={pending || pilih === saatIni} onClick={simpan}>Simpan</button>
      </div>
      <div style={{ fontSize: 10.5, color: "var(--tm)" }}>{BOM_STATUS_CATATAN[pilih]}</div>
      {hasil && <div role={hasil.ok ? "status" : "alert"} style={{ fontSize: 11, color: hasil.ok ? "#15803d" : "#b91c1c" }}>{hasil.teks}</div>}
    </div>
  );
}
