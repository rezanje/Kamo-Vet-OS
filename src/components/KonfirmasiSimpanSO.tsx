"use client";

import { useEffect, useRef, type KeyboardEvent } from "react";
import type { TeksKonfirmasi } from "@/lib/opname-konfirmasi-simpan";

/**
 * Konfirmasi WAJIB sebelum SO disimpan (memposting stok dan jurnal, atau menyimpan laporan). Satu-satunya jalan ke aksi server.
 * Fokus awal di "Batal" (aksi aman), Escape = Batal, Tab berputar di dalam dialog. Enter yang jatuh di dialog (bukan di tombol)
 * dan Enter yang ditahan dibatalkan: menyimpan hanya dengan mengklik/mengaktifkan "Ya, simpan" secara sengaja.
 */
export function KonfirmasiSimpanSO({ teks, onYa, onBatal }: { teks: TeksKonfirmasi; onYa: () => void; onBatal: () => void }) {
  const batal = useRef<HTMLButtonElement>(null);
  const ya = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const awal = document.activeElement;
    batal.current?.focus();
    return () => { if (awal instanceof HTMLElement && awal.isConnected) awal.focus(); };
  }, []);

  const tekan = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onBatal(); return; }
    if (e.key === "Enter") {
      // Enter pada tombol = mengaktifkan tombol itu (Batal lebih dulu terfokus). Selain itu, atau bila ditahan: tidak boleh berbuat apa-apa.
      const padaTombol = (e.target as HTMLElement).closest("button") !== null;
      if (!padaTombol || e.repeat) e.preventDefault();
      return;
    }
    if (e.key !== "Tab") return;
    const urutan = [batal.current, ya.current].filter((x): x is HTMLButtonElement => !!x);
    const i = urutan.indexOf(document.activeElement as HTMLButtonElement);
    const berikut = e.shiftKey ? urutan[(i <= 0 ? urutan.length : i) - 1] : urutan[(i + 1) % urutan.length];
    e.preventDefault(); berikut?.focus();
  };

  return (
    <div data-konfirmasi-simpan-so style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,.55)", zIndex: 1250, display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }}>
      <div role="alertdialog" aria-modal="true" aria-labelledby="konfirmasi-simpan-judul" aria-describedby="konfirmasi-simpan-isi" onKeyDown={tekan}
        style={{ background: "#fff", borderRadius: 12, border: "2px solid #b91c1c", maxWidth: 480, width: "100%", maxHeight: "85vh", overflowY: "auto", padding: 16, boxShadow: "0 10px 40px rgba(0,0,0,.35)" }}>
        <div id="konfirmasi-simpan-judul" style={{ fontSize: 18, fontWeight: 800, color: "#b91c1c", marginBottom: 6 }}>
          <i className="ti ti-alert-triangle" /> {teks.judul}
        </div>
        <div id="konfirmasi-simpan-isi" style={{ fontSize: 13, marginBottom: 4 }}>
          <div data-simpan-peringatan style={{ fontWeight: 700 }}>{teks.peringatan}</div>
          <div data-simpan-ringkasan style={{ marginTop: 6 }}>{teks.ringkasan}</div>
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
          <button ref={batal} type="button" className="btn-def" onClick={onBatal} style={{ padding: "8px 16px", fontWeight: 700 }}>{teks.labelBatal}</button>
          <button ref={ya} type="button" className="btn-acc" onClick={onYa} style={{ padding: "8px 16px" }}>{teks.labelYa}</button>
        </div>
      </div>
    </div>
  );
}
