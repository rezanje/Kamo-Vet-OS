"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { Hasil } from "@/lib/followup-pipeline";

// Pengaturan pipeline. Owner: menu ON/OFF, izin wajib, cabang pilot, nilai aturan. Owner/Admin Umum: daftar petugas. Tanpa <form>.
type Aturan = { kunci: string; nilai: number | null; teks: string | null; satuan: string; catatan: string; ditetapkan: boolean };
type Petugas = { user_id: string; nama: string; peran: string; aktif: boolean; catatan: string | null; cabang: string[] };
type Calon = { user_id: string; nama: string; peran: string; cabang: string[] };
type CabangPilot = { cabang_id: string; nama: string; kode: string; situs: string; aktif: boolean; kontrol: boolean };
type Props = {
  aktif: boolean; izinWajib: boolean; apiWaAktif: boolean; kontrolPersen: number; owner: boolean;
  aturan: Aturan[]; petugas: Petugas[]; calon: Calon[]; cabang: CabangPilot[];
  setelan: (i: { aktif?: boolean; izinWajib?: boolean }) => Promise<Hasil>;
  petugasAtur: (i: { user: string; aktif: boolean; catatan: string }) => Promise<Hasil>;
  cabangAtur: (i: { cabang: string; aktif: boolean; kontrol: boolean | null }) => Promise<Hasil>;
  aturanSet: (i: { kunci: string; nilai: number | null; teks: string | null }) => Promise<Hasil>;
};
const cancelEnter = (e: React.KeyboardEvent) => { if (e.key === "Enter") e.preventDefault(); };

export function PengaturanPanel(p: Props) {
  const router = useRouter();
  const [pesan, setPesan] = useState<{ ok: boolean; teks: string } | null>(null);
  const [sibuk, setSibuk] = useState(false);
  const [calon, setCalon] = useState("");
  const [nilai, setNilai] = useState<Record<string, string>>({});
  const [, mulai] = useTransition();
  const jalan = (fn: () => Promise<Hasil>, ok: string) => {
    setSibuk(true);
    mulai(async () => { const r = await fn(); setSibuk(false); setPesan(r.ok ? { ok: true, teks: ok } : { ok: false, teks: r.pesan }); if (r.ok) router.refresh(); });
  };
  const simpanAturan = (a: Aturan) => {
    const mentah = nilai[a.kunci];
    if (mentah === undefined) return;
    const teks = a.satuan === "teks";
    const n = mentah.trim() === "" ? null : Number(mentah.replace(",", "."));
    if (!teks && n !== null && !Number.isFinite(n)) { setPesan({ ok: false, teks: "Isi angka." }); return; }
    jalan(() => p.aturanSet({ kunci: a.kunci, nilai: teks ? null : n, teks: teks ? (mentah.trim() === "" ? null : mentah.trim()) : null }), `Aturan ${a.kunci} tersimpan.`);
  };

  return (
    <div onKeyDownCapture={cancelEnter} style={{ display: "grid", gap: 14 }}>
      {pesan && <div role={pesan.ok ? "status" : "alert"} className="p2ban" style={{ background: pesan.ok ? "#ecfdf5" : "#fef2f2", color: pesan.ok ? "#047857" : "#b91c1c" }}>{pesan.teks}</div>}

      <section className="crm-sec">
        <b style={{ fontSize: 13 }}>Status fitur</b>
        <div style={{ fontSize: 12.5, marginTop: 6 }}>Menu Pipeline: <b>{p.aktif ? "NYALA" : "MATI (disembunyikan dari petugas)"}</b> · Pengiriman WhatsApp sistem: <b>{p.apiWaAktif ? "nyala" : "belum aktif"}</b> · Kelompok pembanding: <b>{p.kontrolPersen}%</b></div>
        {p.owner && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
            <button type="button" className="back-btn" disabled={sibuk} onClick={() => jalan(() => p.setelan({ aktif: !p.aktif }), p.aktif ? "Menu dimatikan." : "Menu dinyalakan.")}>{p.aktif ? "Matikan menu" : "Nyalakan menu"}</button>
            <button type="button" className="back-btn" disabled={sibuk} onClick={() => jalan(() => p.setelan({ izinWajib: !p.izinWajib }), "Pengaturan izin tersimpan.")}>Wajib ada izin pelanggan: {p.izinWajib ? "ya (klik untuk mematikan)" : "tidak (klik untuk mewajibkan)"}</button>
          </div>
        )}
        {!p.owner && <div style={{ fontSize: 11, color: "var(--td)", marginTop: 6 }}>Hanya Owner yang menyalakan menu dan mengubah aturan.</div>}
      </section>

      <section className="crm-sec">
        <b style={{ fontSize: 13 }}>Cabang yang ikut</b>
        <table className="tbl" style={{ width: "100%", fontSize: 12.5, marginTop: 6 }}>
          <tbody>
            {p.cabang.map((c) => (
              <tr key={c.cabang_id}><td>{c.nama}</td><td>{c.aktif ? "ikut" : "tidak ikut"}</td><td>pembanding {c.kontrol ? "ya" : "tidak"}</td>
                <td>{p.owner && <button type="button" className="back-btn" disabled={sibuk} onClick={() => jalan(() => p.cabangAtur({ cabang: c.cabang_id, aktif: !c.aktif, kontrol: null }), "Cabang diperbarui.")}>{c.aktif ? "Keluarkan" : "Ikutkan"}</button>}</td></tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="crm-sec">
        <b style={{ fontSize: 13 }}>Petugas follow-up (kepala toko / admin cabang)</b>
        <div style={{ fontSize: 11, color: "var(--td)" }}>Petugas hanya melihat pelanggan cabangnya sendiri. Finance dan Admin Online tidak bisa menjadi petugas.</div>
        <table className="tbl" style={{ width: "100%", fontSize: 12.5, marginTop: 6 }}>
          <tbody>
            {p.petugas.length === 0 && <tr><td>Belum ada petugas.</td></tr>}
            {p.petugas.map((x) => (
              <tr key={x.user_id}><td>{x.nama} <span style={{ color: "var(--td)" }}>({x.peran})</span></td><td>{x.cabang.join(", ") || "tanpa cabang"}</td><td>{x.aktif ? "aktif" : "nonaktif"}</td>
                <td><button type="button" className="back-btn" disabled={sibuk} onClick={() => jalan(() => p.petugasAtur({ user: x.user_id, aktif: !x.aktif, catatan: "" }), "Petugas diperbarui.")}>{x.aktif ? "Nonaktifkan" : "Aktifkan"}</button></td></tr>
            ))}
          </tbody>
        </table>
        <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
          <select aria-label="Tambah petugas" value={calon} onChange={(e) => setCalon(e.target.value)}>
            <option value="">Pilih akun…</option>{p.calon.map((c) => <option key={c.user_id} value={c.user_id}>{c.nama} ({c.peran}; {c.cabang.join(", ") || "tanpa cabang"})</option>)}
          </select>
          <button type="button" className="back-btn" disabled={sibuk || !calon} onClick={() => jalan(() => p.petugasAtur({ user: calon, aktif: true, catatan: "" }), "Petugas ditambahkan.")}>Tambah petugas</button>
        </div>
      </section>

      <section className="crm-sec">
        <b style={{ fontSize: 13 }}>Aturan angka</b>
        <div style={{ fontSize: 11, color: "var(--td)" }}>Yang bertanda BELUM DITETAPKAN sengaja kosong: segmen terkait tetap mati sampai Andri menetapkannya (interval vaksin, syarat Feeder Club).</div>
        <table className="tbl" style={{ width: "100%", fontSize: 12, marginTop: 6 }}>
          <tbody>
            {p.aturan.map((a) => {
              const awal = a.satuan === "teks" ? a.teks ?? "" : a.nilai == null ? "" : String(a.nilai);
              return (
                <tr key={a.kunci}>
                  <td><code>{a.kunci}</code>{!a.ditetapkan && <span style={{ color: "#b45309", fontWeight: 700 }}> · belum ditetapkan</span>}<div style={{ color: "var(--td)", fontSize: 11 }}>{a.catatan}</div></td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <input aria-label={a.kunci} value={nilai[a.kunci] ?? awal} disabled={!p.owner} onChange={(e) => setNilai((s) => ({ ...s, [a.kunci]: e.target.value }))} style={{ width: a.satuan === "teks" ? 200 : 80 }} /> {a.satuan !== "teks" && a.satuan}
                    {p.owner && <button type="button" className="back-btn" style={{ marginLeft: 6 }} disabled={sibuk || nilai[a.kunci] === undefined || nilai[a.kunci] === awal} onClick={() => simpanAturan(a)}>Simpan</button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}
