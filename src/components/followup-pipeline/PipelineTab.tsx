import Link from "next/link";
import type { CSSProperties } from "react";
import { HALAMAN_PIPELINE } from "@/lib/followup-pipeline";

// Tab di dalam menu CRM "Pipeline follow-up". Tab manajer hanya tampil bagi yang berhak; database tetap memutuskan isinya.
const aktifGaya = (a: boolean): CSSProperties => (a ? { background: "#eff6ff", color: "#2563eb", borderColor: "#bfdbfe", fontWeight: 700 } : {});
export type TabPipeline = "kerja" | "ringkasan" | "segmen" | "izin" | "template" | "pengaturan" | "audit";

export function PipelineTab({ aktif, manajer, ringkasan, owner = false }: { aktif: TabPipeline; manajer: boolean; ringkasan: boolean; owner?: boolean }) {
  const t: { id: TabPipeline; href: string; label: string; icon: string; tampil: boolean }[] = [
    { id: "kerja", href: HALAMAN_PIPELINE, label: "Daftar kerja", icon: "ti-list-check", tampil: true },
    { id: "ringkasan", href: `${HALAMAN_PIPELINE}/ringkasan`, label: "Ringkasan", icon: "ti-chart-funnel", tampil: ringkasan },
    { id: "segmen", href: `${HALAMAN_PIPELINE}/segmen`, label: "Segmen", icon: "ti-users-group", tampil: ringkasan },
    { id: "izin", href: `${HALAMAN_PIPELINE}/izin`, label: "STOP / Izin", icon: "ti-shield-check", tampil: true },
    { id: "template", href: `${HALAMAN_PIPELINE}/template`, label: "Template pesan", icon: "ti-message-2", tampil: true },
    { id: "pengaturan", href: `${HALAMAN_PIPELINE}/pengaturan`, label: "Pengaturan", icon: "ti-settings", tampil: manajer },
    { id: "audit", href: `${HALAMAN_PIPELINE}/audit`, label: "Audit", icon: "ti-history", tampil: owner },
  ];
  return (
    <div role="tablist" aria-label="Pipeline follow-up" style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
      {t.filter((x) => x.tampil).map((x) => (
        <Link key={x.id} href={x.href} prefetch={false} role="tab" aria-selected={aktif === x.id} className="back-btn" style={aktifGaya(aktif === x.id)}><i className={`ti ${x.icon}`} /> {x.label}</Link>
      ))}
    </div>
  );
}

export function Judul({ teks, balik = "/crm" }: { teks: string; balik?: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 11, flexWrap: "wrap" }}>
      <Link href={balik} className="back-btn"><i className="ti ti-arrow-left" /> Kembali</Link>
      <span style={{ color: "var(--td)" }}>·</span>
      <span style={{ fontSize: 13, fontWeight: 500 }}>{teks}</span>
    </div>
  );
}

export function Galat({ pesan }: { pesan: string }) {
  return <div role="alert" className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c", marginBottom: 12 }}><i className="ti ti-alert-circle" /> {pesan}</div>;
}
