"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Import } from "./Import";
import { hapusRun } from "./slip-actions";
import { Menu, useAksi } from "./ui";

/** Tombol kanan atas halaman kelompok slip & slip tidak tetap. */
export function AksiKelompok({ periode, grup, run, terkunci, pajak }: { periode: string; grup?: string; run?: string; terkunci: boolean; pajak: boolean }) {
  const [impor, setImpor] = useState(false), router = useRouter(), { jalan, sibuk, toast } = useAksi();
  const q = `periode=${periode}${grup ? `&grup=${grup}` : ""}${run ? `&run=${run}` : ""}`, url = (jenis: string, format: string) => `/hris/penggajian/unduh?${q}&jenis=${jenis}&format=${format}`;
  return (
    <>
      {!terkunci && <button type="button" className="gh-btn" onClick={() => setImpor(true)}><i className="ti ti-upload" /> Import</button>}
      <Menu label="Ekspor" ikon="ti-download">
        <a href={url("gaji", "xlsx")}><i className="ti ti-file-spreadsheet" /> XLSX (bisa di-import lagi)</a><a href={url("gaji", "csv")}><i className="ti ti-file-text" /> CSV ringkasan</a>
        {!run && <a href={url("prorata", "xlsx")}><i className="ti ti-calendar-stats" /> Perhitungan pro rata</a>}
        {pajak && !run && <a href={url("pajak", "xlsx")}><i className="ti ti-receipt-tax" /> Perhitungan pajak</a>}
        <a href={`/hris/penggajian/slip?${q}`}><i className="ti ti-printer" /> Semua slip (cetak/PDF)</a>
      </Menu>
      {run && !terkunci && <button type="button" className="gh-btn bahaya" disabled={sibuk} onClick={() => { if (confirm("Hapus slip tidak tetap ini beserta semua isinya?")) jalan(() => hapusRun(run), () => router.push(`/hris/penggajian?periode=${periode}`)); }}><i className="ti ti-trash" /> Hapus</button>}
      {impor && <Import periode={periode} run={run} ekspor={url("gaji", "xlsx")} tutup={() => setImpor(false)} />}
      {toast}
    </>
  );
}
