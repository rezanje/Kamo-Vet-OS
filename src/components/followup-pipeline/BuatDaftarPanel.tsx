"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { Hasil } from "@/lib/followup-pipeline";

// Owner/Admin Umum: buat kasus dari segmen untuk SATU cabang. "Hitung dulu" tidak menulis apa pun (uji); "Buat daftar" menulis kasus (idempoten: pelanggan yang sudah punya kasus terbuka tidak dobel).
// Cabang pilot menyisihkan 20% acak sebagai kelompok pembanding (tidak dihubungi). Tanpa <form>.
type Props = {
  cabang: { cabang_id: string; nama: string }[]; segmen: { kode: string; nama: string }[];
  buat: (i: { segmen: string; cabang: string; maks: number; uji: boolean }) => Promise<Hasil>;
};
const cancelEnter = (e: React.KeyboardEvent) => { if (e.key === "Enter") e.preventDefault(); };

export function BuatDaftarPanel({ cabang, segmen, buat }: Props) {
  const router = useRouter();
  const [cab, setCab] = useState(cabang[0]?.cabang_id ?? "");
  const [seg, setSeg] = useState("");
  const [maks, setMaks] = useState("500");
  const [pesan, setPesan] = useState<{ ok: boolean; teks: string } | null>(null);
  const [sibuk, setSibuk] = useState(false);
  const [, mulai] = useTransition();

  function jalankan(uji: boolean) {
    const n = Number.parseInt(maks, 10);
    if (!cab) { setPesan({ ok: false, teks: "Pilih cabang dulu." }); return; }
    if (!Number.isInteger(n) || n < 1 || n > 2000) { setPesan({ ok: false, teks: "Jumlah maksimum 1 sampai 2000." }); return; }
    setSibuk(true);
    mulai(async () => {
      const r = await buat({ segmen: seg, cabang: cab, maks: n, uji });
      setSibuk(false);
      if (r.ok) {
        const d = (r.data ?? {}) as Record<string, unknown>;
        setPesan({ ok: true, teks: `${uji ? "Perkiraan (belum menulis apa pun): " : "Selesai: "}kandidat ${String(d.kandidat_cabang ?? "-")}, ${uji ? "akan dibuat" : "dibuat"} ${String((uji ? d.akan_dibuat : d.dibuat) ?? "-")}, kelompok pembanding ${String(d.kontrol ?? "-")}.` });
        if (!uji) router.refresh();
      } else setPesan({ ok: false, teks: r.pesan });
    });
  }
  if (cabang.length === 0) return <div className="p2ban">Belum ada cabang pilot yang dinyalakan. Owner menyalakannya di Pengaturan.</div>;
  return (
    <div className="crm-sec" onKeyDownCapture={cancelEnter} style={{ display: "flex", gap: 8, alignItems: "end", flexWrap: "wrap" }}>
      <label style={{ fontSize: 12 }}>Cabang<select value={cab} onChange={(e) => setCab(e.target.value)} style={{ display: "block" }}>{cabang.map((c) => <option key={c.cabang_id} value={c.cabang_id}>{c.nama}</option>)}</select></label>
      <label style={{ fontSize: 12 }}>Segmen<select value={seg} onChange={(e) => setSeg(e.target.value)} style={{ display: "block" }}><option value="">Semua segmen aktif</option>{segmen.map((s) => <option key={s.kode} value={s.kode}>{s.kode} · {s.nama}</option>)}</select></label>
      <label style={{ fontSize: 12 }}>Maks.<input inputMode="numeric" value={maks} onChange={(e) => setMaks(e.target.value.replace(/\D/g, ""))} style={{ display: "block", width: 70 }} /></label>
      <button type="button" className="back-btn" onClick={() => jalankan(true)} disabled={sibuk}><i className="ti ti-calculator" /> Hitung dulu</button>
      <button type="button" className="btn-primary" onClick={() => jalankan(false)} disabled={sibuk}><i className="ti ti-list-details" /> Buat daftar</button>
      {pesan && <div role={pesan.ok ? "status" : "alert"} style={{ flexBasis: "100%", fontSize: 12, color: pesan.ok ? "#047857" : "#b91c1c" }}>{pesan.teks}</div>}
    </div>
  );
}
