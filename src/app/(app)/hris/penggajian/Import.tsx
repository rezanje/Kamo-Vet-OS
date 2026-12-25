"use client";
import { useState } from "react";
import { imporIsian } from "./slip-actions";
import { Modal, useAksi } from "./ui";

export function Import({ periode, run, ekspor, tutup }: { periode: string; run?: string; ekspor: string; tutup: () => void }) {
  const { jalan, sibuk, toast } = useAksi(), [berkas, setBerkas] = useState<File | null>(null);
  const kirim = () => { const fd = new FormData(); fd.set("berkas", berkas!); fd.set("periode", periode); if (run) fd.set("run", run); jalan(() => imporIsian(fd), () => setBerkas(null)); };
  return (
    <Modal judul="Import nominal slip" ikon="ti-upload" tutup={tutup} kaki={<><button type="button" className="gh-btn" onClick={tutup}>Tutup</button><button type="button" className="gh-btn utama" disabled={!berkas || sibuk} onClick={kirim}>{sibuk ? "Mengimpor…" : "Import"}</button></>}>
      <ol style={{ margin: "0 0 14px 18px", fontSize: 13, lineHeight: 1.8, listStyle: "decimal" }}><li><a href={ekspor} style={{ color: "#0891b2" }}><u>Unduh berkas ekspor</u></a> slip ini.</li><li>Ubah kolom Pengali atau Nominal di lembar “Isian slip”.</li><li>Unggah lagi di bawah. Hanya angka yang berubah yang diimpor.</li></ol>
      <label className="gh-taruh"><i className="ti ti-file-spreadsheet" /> {berkas ? berkas.name : "Pilih berkas .xlsx (maks. 5 MB)"}<input type="file" hidden accept=".xlsx" onChange={(e) => setBerkas(e.target.files?.[0] ?? null)} /></label>
      {toast}
    </Modal>
  );
}
