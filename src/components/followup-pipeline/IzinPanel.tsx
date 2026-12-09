"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { STATUS_IZIN, type Hasil } from "@/lib/followup-pipeline";

// Izin / STOP. STOP permanen: database menolak mencabutnya (hanya jejak, tidak ada hapus). Pencarian pelanggan = nama atau 4 digit akhir nomor; hasilnya tersamar.
type Orang = { id: string; nama: string; hp: string | null; izin: string };
type Props = {
  cari: (q: string) => Promise<Hasil<{ baris: Orang[] }>>;
  setIzin: (i: { customer: string; status: string; sumber: string; catatan: string }) => Promise<Hasil>;
  bolehIzin: boolean;
};
const cancelEnter = (e: React.KeyboardEvent) => { if (e.key === "Enter") e.preventDefault(); };
const SUMBER = [{ id: "kasir", label: "Dicatat kasir" }, { id: "lisan", label: "Lisan (di tempat)" }, { id: "wa_balasan", label: "Balasan WhatsApp" }, { id: "telepon", label: "Telepon" }];

export function IzinPanel({ cari, setIzin, bolehIzin }: Props) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [hasil, setHasil] = useState<Orang[] | null>(null);
  const [sumber, setSumber] = useState("kasir");
  const [pesan, setPesan] = useState<{ ok: boolean; teks: string } | null>(null);
  const [sibuk, setSibuk] = useState(false);
  const [, mulai] = useTransition();

  function cariOrang() {
    setSibuk(true);
    mulai(async () => { const r = await cari(q); setSibuk(false); if (r.ok) { setHasil(r.data.baris); setPesan(null); } else { setHasil(null); setPesan({ ok: false, teks: r.pesan }); } });
  }
  function ubah(o: Orang, status: "izin" | "stop") {
    setSibuk(true);
    mulai(async () => {
      const r = await setIzin({ customer: o.id, status, sumber, catatan: "" });
      setSibuk(false);
      if (r.ok) { setPesan({ ok: true, teks: `${o.nama}: ${STATUS_IZIN[status]} tersimpan.` }); setHasil((h) => h?.map((x) => (x.id === o.id ? { ...x, izin: status } : x)) ?? null); router.refresh(); }
      else setPesan({ ok: false, teks: r.pesan });
    });
  }
  if (!bolehIzin) return null;
  return (
    <div className="crm-sec" onKeyDownCapture={cancelEnter} style={{ marginBottom: 12 }}>
      <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>Catat izin atau STOP pelanggan</div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "end" }}>
        <label style={{ fontSize: 12 }}>Nama atau 4 digit akhir nomor<input value={q} onChange={(e) => setQ(e.target.value)} maxLength={60} style={{ display: "block" }} /></label>
        <button type="button" className="back-btn" onClick={cariOrang} disabled={sibuk || q.trim().length < 3}><i className="ti ti-search" /> Cari</button>
        <label style={{ fontSize: 12 }}>Sumber<select value={sumber} onChange={(e) => setSumber(e.target.value)} style={{ display: "block" }}>{SUMBER.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select></label>
      </div>
      {hasil && (
        <table className="tbl" style={{ marginTop: 8, width: "100%", fontSize: 12.5 }}>
          <tbody>
            {hasil.length === 0 && <tr><td>Tidak ditemukan.</td></tr>}
            {hasil.map((o) => (
              <tr key={o.id}>
                <td><b>{o.nama}</b> <span style={{ color: "var(--td)" }}>{o.hp ?? "-"}</span></td><td>{STATUS_IZIN[o.izin] ?? o.izin}</td>
                <td style={{ whiteSpace: "nowrap" }}>
                  <button type="button" className="back-btn" disabled={sibuk || o.izin === "stop" || o.izin === "izin"} onClick={() => ubah(o, "izin")}>Catat izin</button>{" "}
                  <button type="button" className="back-btn" disabled={sibuk || o.izin === "stop"} onClick={() => ubah(o, "stop")} style={{ color: "#b91c1c" }}>Catat STOP</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div style={{ fontSize: 11, color: "var(--td)", marginTop: 6 }}>STOP berlaku selamanya dan tidak bisa dicabut dari layar ini.</div>
      {pesan && <div role={pesan.ok ? "status" : "alert"} style={{ fontSize: 12, marginTop: 6, color: pesan.ok ? "#047857" : "#b91c1c" }}>{pesan.teks}</div>}
    </div>
  );
}
