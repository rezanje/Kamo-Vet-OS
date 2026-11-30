"use client";

// Tombol "Unduh Excel" di kartu Ringkasan Transaksi & Pelanggan. Mengunduh periode dan cabang yang SEDANG tampil di kartu
// (bukan pilihan yang belum "Terapkan"). Berkas dibentuk di server; di sini hanya meminta, menampilkan "menyiapkan", dan galat singkat.
import { useState } from "react";

function namaDariHeader(disposisi: string | null): string | null {
  const m = /filename="([^"\r\n]+)"/.exec(disposisi ?? "");
  return m && /^[\w.\-]+$/.test(m[1]) ? m[1] : null;
}

export function TombolUnduhRingkasan({ periode, cabang }: { periode: string; cabang: string }) {
  const [sibuk, setSibuk] = useState(false);
  const [pesan, setPesan] = useState<string | null>(null);

  async function unduh(semua: boolean) {
    if (sibuk) return;
    setSibuk(true); setPesan(null);
    try {
      const q = new URLSearchParams({ rp: periode });
      if (semua) q.set("semua", "1"); else if (cabang) q.set("rc", cabang);
      const res = await fetch(`/api/dashboard/ringkasan-unduh?${q.toString()}`, { credentials: "same-origin", cache: "no-store" });
      if (!res.ok) {
        let teks = "Unduhan gagal. Coba lagi sebentar lagi.";
        try { const j = await res.json(); if (typeof j?.error === "string" && j.error) teks = j.error; } catch { /* badan bukan JSON: pakai pesan umum */ }
        setPesan(teks);
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = namaDariHeader(res.headers.get("Content-Disposition")) ?? "Ringkasan-Dashboard.xlsx";
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setPesan("Unduhan gagal. Periksa koneksi lalu coba lagi.");
    } finally {
      setSibuk(false);
    }
  }

  return (
    <>
      <button type="button" className="btn-def" data-unduh-ringkasan onClick={() => unduh(false)} disabled={sibuk} aria-busy={sibuk} style={{ padding: "3px 10px", fontSize: 11 }}>
        <i className="ti ti-file-spreadsheet" /> {sibuk ? "Menyiapkan…" : "Unduh Excel"}
      </button>
      <button type="button" className="btn-def" data-unduh-ringkasan-semua onClick={() => unduh(true)} disabled={sibuk} aria-busy={sibuk}
        title="Satu baris per cabang, periode sesuai pilihan; filter cabang di layar diabaikan" style={{ padding: "3px 10px", fontSize: 11 }}>
        <i className="ti ti-file-spreadsheet" /> {sibuk ? "Menyiapkan…" : "Unduh Excel (semua cabang)"}
      </button>
      {pesan && <span role="alert" data-unduh-ringkasan-galat style={{ fontSize: 10.5, color: "#b91c1c" }}>{pesan}</span>}
    </>
  );
}
