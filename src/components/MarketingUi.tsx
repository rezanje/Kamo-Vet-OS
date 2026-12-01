// Bagian bersama blok Dashboard Marketing (selisih, kepala blok, pilihan tautan, gaya tabel). Tampilan saja.
import Link from "next/link";
import { selisihPersen } from "@/lib/marketing-dashboard";

export function Selisih({ sekarang, sebelum, label }: { sekarang: number | null; sebelum: number | null | undefined; label: string }) {
  const s = selisihPersen(sekarang, sebelum ?? null);
  if (s === null) return null;
  const bulat = Math.round(s * 10) / 10;
  if (bulat === 0) return <span data-selisih="sama" title={`Sama dengan ${label}`} style={{ fontSize: 10, color: "var(--td)", whiteSpace: "nowrap" }}>0%</span>;
  const naik = bulat > 0;
  return (
    <span data-selisih={naik ? "naik" : "turun"} title={`Dibanding ${label}`} style={{ fontSize: 10, fontWeight: 600, color: naik ? "#15803d" : "#b91c1c", whiteSpace: "nowrap" }}>
      {naik ? "▲" : "▼"} {Math.abs(bulat).toLocaleString("id-ID")}%
    </span>
  );
}

export function KepalaBlok({ ikon, warna, judul, kanan }: { ikon: string; warna: string; judul: string; kanan?: React.ReactNode }) {
  return (
    <div className="card-hd" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
      <span style={{ display: "flex", alignItems: "center", gap: 6 }}><i className={`ti ${ikon}`} style={{ color: warna }} /> {judul}</span>
      {kanan ? <span style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>{kanan}</span> : null}
    </div>
  );
}

export const catatan: React.CSSProperties = { fontSize: 10, color: "var(--tm)", margin: "6px 0 0", lineHeight: 1.45 };

export function Galat({ judul, pesan }: { judul: string; pesan: string }) {
  return (
    <div className="card" role="alert" data-blok-galat={judul} style={{ marginBottom: 13 }}>
      <div className="card-hd"><i className="ti ti-alert-triangle" style={{ color: "#d97706" }} /> {judul}</div>
      <p style={{ fontSize: 11.5, margin: 0, color: "var(--tm)" }}>{pesan}</p>
    </div>
  );
}

/** Pilihan kecil berupa tautan (bukan JavaScript): satu aktif. */
export function Pilihan({ daftar, aktif, label }: { daftar: { id: string; label: string; href: string }[]; aktif: string; label: string }) {
  return (
    <span role="group" aria-label={label} style={{ display: "inline-flex", gap: 3, flexWrap: "wrap", alignItems: "center" }}>
      <span style={{ fontSize: 10, color: "var(--tm)" }}>{label}</span>
      {daftar.map((d) => (
        <Link key={d.id} href={d.href} aria-current={d.id === aktif ? "true" : undefined} data-pilihan={d.id}
          style={{ fontSize: 10.5, padding: "2px 7px", borderRadius: 6, textDecoration: "none", border: ".5px solid var(--bd)", background: d.id === aktif ? "#2563eb" : "#fff", color: d.id === aktif ? "#fff" : "var(--tm)" }}>
          {d.label}
        </Link>
      ))}
    </span>
  );
}


export const th: React.CSSProperties = { fontSize: 10, fontWeight: 600, color: "var(--tm)", textAlign: "right", padding: "3px 6px", whiteSpace: "nowrap" };
export const td: React.CSSProperties = { fontSize: 11, textAlign: "right", padding: "3px 6px", whiteSpace: "nowrap", borderTop: ".5px solid var(--bd)" };
export const tdNama: React.CSSProperties = { ...td, textAlign: "left", whiteSpace: "normal", wordBreak: "break-word", minWidth: 120 };
