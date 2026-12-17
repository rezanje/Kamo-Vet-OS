"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { jagaEnterForm } from "@/lib/enter-tidak-simpan";
import { BOM_PERAN, BOM_PERAN_LABEL, type BomSetelan } from "@/lib/bahan-operasional-medis";
import { kategoriBom, setelBom } from "../actions";

/** Pengaturan Owner: saklar, akun beban, peran yang boleh mencatat, batas mundur, dan kategori khusus. Bukan <form>. */
export function PengaturanBom({ setelan, akun, kategori, terpilih }: {
  setelan: BomSetelan; akun: { code: string; name: string }[]; kategori: { id: string; name: string }[]; terpilih: string[];
}) {
  const router = useRouter();
  const [pending, mulai] = useTransition();
  const [aktif, setAktif] = useState(setelan.aktif);
  const [code, setCode] = useState(setelan.beban_code ?? "");
  const [peran, setPeran] = useState<string[]>(setelan.peran);
  const [mundur, setMundur] = useState(String(setelan.mundur_hari));
  const [pilih, setPilih] = useState("");
  const [hasil, setHasil] = useState<{ ok: boolean; teks: string } | null>(null);
  const nama = (id: string) => kategori.find(k => k.id === id)?.name ?? id;
  const jalan = (fn: () => Promise<{ ok: true; pesan: string } | { ok: false; error: string }>) => mulai(async () => {
    const res = await fn();
    setHasil(res.ok ? { ok: true, teks: res.pesan } : { ok: false, teks: res.error });
    if (res.ok) router.refresh();
  });
  return (
    <div onKeyDownCapture={jagaEnterForm} style={{ display: "grid", gap: 14 }}>
      <div style={{ display: "grid", gap: 8 }}>
        <label style={{ fontSize: 12 }}><input type="checkbox" checked={aktif} onChange={e => setAktif(e.target.checked)} /> Fitur aktif (perawat/admin boleh mencatat)</label>
        <label style={{ fontSize: 11 }}>Akun beban (jurnal: Beban di debit, Persediaan di kredit)
          <select className="fi" value={code} onChange={e => setCode(e.target.value)} style={{ display: "block", width: 360 }}>
            <option value="">— belum diatur —</option>
            {akun.map(a => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}
          </select>
        </label>
        <div style={{ fontSize: 11 }}>Peran yang boleh mencatat (Owner selalu boleh)
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 4 }}>
            {BOM_PERAN.map(p => (
              <label key={p} style={{ fontSize: 11.5 }}><input type="checkbox" checked={peran.includes(p)} onChange={e => setPeran(cur => e.target.checked ? [...cur, p] : cur.filter(x => x !== p))} /> {BOM_PERAN_LABEL[p]}</label>
            ))}
          </div>
        </div>
        <label style={{ fontSize: 11 }}>Boleh mundur tanggal (hari) untuk non-Owner
          <input className="fi" inputMode="numeric" value={mundur} onChange={e => setMundur(e.target.value)} style={{ display: "block", width: 80 }} />
        </label>
        <div><button type="button" className="btn-acc" disabled={pending} onClick={() => jalan(() => setelBom({ aktif, beban_code: code, peran, mundur_hari: Number(mundur) }))}>Simpan setelan</button></div>
      </div>

      <div>
        <div style={{ fontSize: 12, fontWeight: 500, marginBottom: 6 }}>Kategori Bahan Operasional Medis</div>
        <div style={{ fontSize: 11, color: "var(--tm)", marginBottom: 6 }}>Barang di kategori yang ditandai tidak muncul di pilihan BMHP / obat dokter dan hanya bisa dicatat lewat layar ini. Pindahkan barangnya lewat master barang.</div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
          {terpilih.length === 0 && <span style={{ fontSize: 11, color: "var(--td)" }}>Belum ada kategori yang ditandai.</span>}
          {terpilih.map(id => (
            <span key={id} className="bge g">{nama(id)} <button type="button" aria-label={`Lepas ${nama(id)}`} disabled={pending} onClick={() => jalan(() => kategoriBom({ category_id: id, aktif: false }))} style={{ border: 0, background: "transparent", cursor: "pointer" }}>×</button></span>
          ))}
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <select className="fi" value={pilih} onChange={e => setPilih(e.target.value)} style={{ width: 320 }}>
            <option value="">Pilih kategori untuk ditandai…</option>
            {kategori.filter(k => !terpilih.includes(k.id)).map(k => <option key={k.id} value={k.id}>{k.name}</option>)}
          </select>
          <button type="button" className="btn-def" disabled={pending || !pilih} onClick={() => jalan(() => kategoriBom({ category_id: pilih, aktif: true }))}>Tandai</button>
        </div>
      </div>
      {hasil && (
        <div className="p2ban" role={hasil.ok ? "status" : "alert"} style={hasil.ok
          ? { background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" } : { background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}>
          {hasil.teks}
        </div>
      )}
    </div>
  );
}
