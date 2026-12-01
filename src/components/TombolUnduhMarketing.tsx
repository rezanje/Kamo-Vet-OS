"use client";

// Tombol "Unduh Excel" satu blok Dashboard Marketing. Berkas dibentuk di server (api/dashboard/marketing-unduh) dengan sesi pengguna;
// di sini hanya meminta, menampilkan "menyiapkan", dan galat singkat. Mengunduh filter yang SEDANG tampil (href dari server).
import { useState } from "react";

function namaDariHeader(disposisi: string | null): string | null {
  const m = /filename="([^"\r\n]+)"/.exec(disposisi ?? "");
  return m && /^[\w.\-]+$/.test(m[1]) ? m[1] : null;
}

export function TombolUnduhMarketing({ href, blok, label = "Unduh Excel" }: { href: string; blok: string; label?: string }) {
  const [sibuk, setSibuk] = useState(false);
  const [pesan, setPesan] = useState<string | null>(null);

  async function unduh() {
    if (sibuk) return;
    setSibuk(true); setPesan(null);
    try {
      const res = await fetch(href, { credentials: "same-origin", cache: "no-store" });
      if (!res.ok) {
        let teks = "Unduhan gagal. Coba lagi sebentar lagi.";
        try { const j = await res.json(); if (typeof j?.error === "string" && j.error) teks = j.error; } catch { /* badan bukan JSON: pesan umum */ }
        setPesan(teks);
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = namaDariHeader(res.headers.get("Content-Disposition")) ?? "Dashboard-Marketing.xlsx";
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setPesan("Unduhan gagal. Periksa koneksi lalu coba lagi.");
    } finally {
      setSibuk(false);
    }
  }

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
      <button type="button" className="btn-def" data-unduh-marketing={blok} onClick={unduh} disabled={sibuk} aria-busy={sibuk} style={{ padding: "3px 10px", fontSize: 11 }}>
        <i className="ti ti-file-spreadsheet" /> {sibuk ? "Menyiapkan…" : label}
      </button>
      {pesan && <span role="alert" data-unduh-marketing-galat style={{ fontSize: 10.5, color: "#b91c1c" }}>{pesan}</span>}
    </span>
  );
}
