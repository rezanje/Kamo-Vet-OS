"use client";

// Bagian kecil layar OKR yang butuh browser: konfirmasi hapus dan ganti status langsung dari daftar.
import type { ReactNode } from "react";

/** Tombol submit yang minta konfirmasi dulu. */
export function TombolKonfirmasi({ pesan, className, children, title }: { pesan: string; className?: string; children: ReactNode; title?: string }) {
  return (
    <button
      type="submit"
      className={className}
      title={title}
      onClick={(e) => { if (!window.confirm(pesan)) e.preventDefault(); }}
    >
      {children}
    </button>
  );
}

/** Pilihan status yang langsung menyimpan ketika diganti. Tombol "Simpan" tetap ada bila JavaScript mati. */
export function PilihStatus({ nilai, pilihan, label }: { nilai: string; pilihan: readonly string[]; label: string }) {
  return (
    <>
      <select
        name="status"
        className="fi"
        aria-label={label}
        defaultValue={nilai}
        style={{ fontSize: 11, padding: "3px 6px", height: 28, minWidth: 120 }}
        onChange={(e) => e.currentTarget.form?.requestSubmit()}
      >
        {pilihan.map((p) => <option key={p} value={p}>{p}</option>)}
      </select>
      <noscript><button type="submit" className="btn-def" style={{ height: 28, fontSize: 11 }}>Simpan</button></noscript>
    </>
  );
}
