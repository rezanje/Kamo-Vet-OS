import type { ReactNode } from "react";

// Section header gaya referensi Kamo: badge nomor navy + judul.
// Kanan: action (mis. tombol) kalau diisi, kalau tidak tampil logo utama Kamo Group (public/kamo-logo.png, 560x260).
export function SecHeader({ num, title, desc, action }: { num: string; title: string; desc: string; action?: ReactNode }) {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 14, paddingBottom: 12, borderBottom: ".5px solid var(--bd)" }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
        <div style={{ width: 38, height: 38, background: "#16213e", borderRadius: 6, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
          <span style={{ fontSize: 16, fontWeight: 800, color: "#fff", lineHeight: 1 }}>{num}</span>
        </div>
        <div>
          <div style={{ fontSize: 14, fontWeight: 700, color: "var(--tx)", letterSpacing: ".01em" }}>{title}</div>
          <div style={{ fontSize: 10, color: "var(--tm)", marginTop: 2 }}>{desc}</div>
        </div>
      </div>
      <div style={{ flexShrink: 0, textAlign: "right" }}>
        {action ?? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src="/kamo-logo.png" alt="Kamo Group" width={96} height={45} style={{ display: "block", width: 96, height: "auto" }} />
        )}
      </div>
    </div>
  );
}
