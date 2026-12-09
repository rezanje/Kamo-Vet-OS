"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { HALAMAN_PIPELINE, ringkasAlasan, tanggalPendek, type BarisKerja, type Hasil } from "@/lib/followup-pipeline";

// Tabel daftar kerja + (Owner/Admin Umum/Admin pusat) penugasan beberapa kasus ke satu petugas. Penugasan BUKAN pengiriman: tidak ada pesan terkirim dari sini.
// Tanpa <form>: Enter tidak menjalankan apa pun.
type Petugas = { user_id: string; nama: string; cabang: string[] };
type Props = {
  baris: BarisKerja[]; bolehTugaskan: boolean; petugas: Petugas[];
  tugaskan: (i: { kasus: string[]; user: string | null }) => Promise<Hasil>;
};
const cancelEnter = (e: React.KeyboardEvent) => { if (e.key === "Enter") e.preventDefault(); };
const warnaStatus: Record<string, string> = { Terdeteksi: "#6b7280", Ditugaskan: "#2563eb", Dihubungi: "#d97706", "Tertarik/Janji": "#7c3aed", Datang: "#047857", Ulang: "#047857", Ditolak: "#b91c1c", Ditutup: "#6b7280" };

export function DaftarPanel({ baris, bolehTugaskan, petugas, tugaskan }: Props) {
  const router = useRouter();
  const [pilih, setPilih] = useState<Set<string>>(new Set());
  const [user, setUser] = useState("");
  const [pesan, setPesan] = useState<{ ok: boolean; teks: string } | null>(null);
  const [sibuk, setSibuk] = useState(false);
  const [, mulai] = useTransition();
  const bisaDipilih = (b: BarisKerja) => bolehTugaskan && b.is_kontrol !== true && ["Terdeteksi", "Ditugaskan", "Dihubungi", "Tertarik/Janji"].includes(b.status);
  const ubah = (id: string) => setPilih((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  function jalankan() {
    if (pilih.size === 0) { setPesan({ ok: false, teks: "Centang minimal satu pelanggan." }); return; }
    setSibuk(true);
    mulai(async () => {
      const r = await tugaskan({ kasus: [...pilih], user: user || null });
      setSibuk(false);
      if (r.ok) {
        const d = r.data as { berhasil?: number; dilewati?: number } | undefined;
        setPesan({ ok: true, teks: `${d?.berhasil ?? 0} kasus diproses${d?.dilewati ? `, ${d.dilewati} dilewati (cabang petugas tidak cocok, kontrol, atau sudah dihubungi)` : ""}.` });
        setPilih(new Set()); router.refresh();
      } else setPesan({ ok: false, teks: r.pesan });
    });
  }

  return (
    <div onKeyDownCapture={cancelEnter}>
      {bolehTugaskan && (
        <div className="crm-sec" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 8 }}>
          <span style={{ fontSize: 12 }}>{pilih.size} dipilih</span>
          <select aria-label="Petugas" value={user} onChange={(e) => setUser(e.target.value)}>
            <option value="">Lepas penugasan (tanpa petugas)</option>
            {petugas.map((p) => <option key={p.user_id} value={p.user_id}>{p.nama} ({p.cabang.join(", ") || "tanpa cabang"})</option>)}
          </select>
          <button type="button" className="back-btn" onClick={jalankan} disabled={sibuk || pilih.size === 0}><i className="ti ti-user-check" /> Tugaskan yang dicentang</button>
          {pesan && <span role={pesan.ok ? "status" : "alert"} style={{ fontSize: 12, color: pesan.ok ? "#047857" : "#b91c1c" }}>{pesan.teks}</span>}
        </div>
      )}
      <div style={{ overflowX: "auto" }}>
        <table className="tbl" style={{ width: "100%", fontSize: 12.5 }}>
          <thead>
            <tr>{bolehTugaskan && <th aria-label="Pilih" />}<th>Pelanggan</th><th>Hewan</th><th>Alasan</th><th>Cabang</th><th>Status</th><th>Petugas</th><th>Jatuh tempo</th><th /></tr>
          </thead>
          <tbody>
            {baris.length === 0 && <tr><td colSpan={9} style={{ padding: 14, color: "var(--td)" }}>Tidak ada kasus dengan saringan ini.</td></tr>}
            {baris.map((b) => (
              <tr key={b.id} data-kasus={b.id}>
                {bolehTugaskan && <td>{bisaDipilih(b) && <input type="checkbox" aria-label={`Pilih ${b.nama}`} checked={pilih.has(b.id)} onChange={() => ubah(b.id)} />}</td>}
                <td><b>{b.nama}</b><div style={{ fontSize: 11, color: "var(--td)" }}>{b.hp ?? "-"}{b.izin === "stop" && <span style={{ color: "#b91c1c", fontWeight: 700 }}> · STOP</span>}</div></td>
                <td>{b.hewan ?? "-"}</td>
                <td><span title={b.tujuan ?? ""}>{b.segmen}: {b.segmen_nama}</span><div style={{ fontSize: 11, color: "var(--td)" }}>{ringkasAlasan(b.alasan, b.perkiraan)}</div></td>
                <td>{b.cabang}</td>
                <td><span style={{ color: warnaStatus[b.status_efektif] ?? "inherit", fontWeight: 600 }}>{b.status_efektif}</span>{b.is_kontrol === true && <span title="Kelompok pembanding"> · kontrol</span>}</td>
                <td>{b.ditugaskan_nama ?? "-"}{b.milik_saya && <span style={{ color: "#2563eb" }}> (saya)</span>}</td>
                <td>{tanggalPendek(b.jatuh_tempo)}</td>
                <td><Link prefetch={false} href={`${HALAMAN_PIPELINE}/kartu/${b.id}`} className="back-btn">Buka kartu</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
