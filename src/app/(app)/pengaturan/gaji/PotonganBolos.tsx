"use client";

import { useState } from "react";
import { NumberInput } from "@/components/NumberInput";
import type { CaraBolos } from "@/lib/payroll-aturan";

const kecil = { fontSize: 9.5, color: "var(--td)", marginTop: 3 };

/** Cara potong bolos: prorata dari gaji pokok masing-masing, atau satu nominal untuk semua. */
export function PotonganBolos({ cara: awal, nominal }: { cara: CaraBolos | ""; nominal: number | "" }) {
  const [cara, setCara] = useState(awal);
  return (
    <>
      <div>
        <label className="flab" htmlFor="bolos_cara">Cara potong bolos</label>
        <select id="bolos_cara" className="fi" name="bolos_cara" value={cara} onChange={(e) => setCara(e.target.value as CaraBolos)} required>
          <option value="" disabled>Pilih cara</option>
          <option value="prorata">Prorata: gaji pokok ÷ hari kerja</option>
          <option value="nominal">Nominal tetap per hari</option>
        </select>
        <div style={kecil}>
          {cara === "prorata" && "Hari kerja = hari yang dijadwalkan masuk di periode itu, di luar Libur. Tanggal tanpa jadwal dihitung kerja kecuali hari Minggu. Contoh: Rp 2.600.000 ÷ 26 hari = Rp 100.000 per hari bolos. "}
          Tidak berlaku untuk shift yang dibayar per kehadiran, misalnya uang duduk dokter.
        </div>
      </div>
      {cara === "nominal" && (
        <div>
          <label className="flab" htmlFor="bolos_per_hari">Potongan bolos per hari</label>
          <NumberInput id="bolos_per_hari" className="fi" name="bolos_per_hari" type="number" min={0} step="any" defaultValue={nominal} required />
          <div style={kecil}>Ketik 0 kalau tidak ada potongan.</div>
        </div>
      )}
    </>
  );
}
