import type { ReactNode } from "react";

export type KartuTotal = { label: string; nilai: ReactNode; catatan?: ReactNode; sorot?: boolean };

// Deretan kartu angka kecil (Jumlah order / Produk / Qty / Total harga). Tanpa state: aman dipakai server maupun klien.
export function KartuTotalJual({ kartu, label }: { kartu: KartuTotal[]; label: string }) {
  return (
    <div role="group" aria-label={label} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 8 }}>
      {kartu.map((k) => (
        <div key={k.label} data-kartu={k.label} style={{ padding: "8px 11px", borderRadius: 6, border: `.5px solid ${k.sorot ? "#fca5a5" : "var(--bd)"}`, background: k.sorot ? "#fef2f2" : "var(--bg2, #f9fafb)" }}>
          <div style={{ fontSize: 10, color: "var(--tm)" }}>{k.label}</div>
          <div style={{ fontSize: 15, fontWeight: 700, color: k.sorot ? "#b91c1c" : "var(--tx)" }}>{k.nilai}</div>
          {k.catatan && <div style={{ fontSize: 9.5, color: "var(--td)", marginTop: 1 }}>{k.catatan}</div>}
        </div>
      ))}
    </div>
  );
}
