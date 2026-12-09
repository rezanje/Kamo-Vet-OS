"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { OUTCOME_PERINGATAN, VARIABEL_NASKAH, type Hasil } from "@/lib/followup-pipeline";

// Template pesan (CRM > Follow-up pipeline > Template pesan). Owner/Admin Umum menyunting; yang lain hanya melihat.
// Pilih segmen -> ubah teks -> pratinjau dengan data CONTOH -> simpan (versi naik, riwayat tersimpan). Tanpa <form>: Enter tidak menyimpan.
export type TemplateBaris = { kode: string; judul: string; segmen: string; teks: string; catatan: string | null; aktif: boolean; versi: number; diubah_pada: string | null };
type Cabang = { cabang_id: string; nama: string };
type Props = {
  templates: TemplateBaris[]; cabang: Cabang[]; boleh: boolean;
  simpan: (i: { kode: string; teks: string; aktif: boolean }) => Promise<Hasil>;
  pratinjau: (i: { kode: string; teks: string; cabang: string | null }) => Promise<Hasil<{ teks: string; variabel_asing: string[]; ada_stop: boolean; panjang: number }>>;
  riwayat: (kode: string) => Promise<Hasil<{ baris: { versi: number; teks: string; aktif: boolean; waktu: string; oleh: string | null }[] }>>;
};
const cancelEnter = (e: React.KeyboardEvent) => { if (e.key === "Enter" && (e.target as HTMLElement).tagName !== "TEXTAREA") e.preventDefault(); };

export function TemplateEditor({ templates, cabang, boleh, simpan, pratinjau, riwayat }: Props) {
  const router = useRouter();
  const [kode, setKode] = useState(templates[0]?.kode ?? "");
  const aktifT = templates.find((t) => t.kode === kode);
  const [teks, setTeks] = useState(aktifT?.teks ?? "");
  const [aktif, setAktif] = useState(aktifT?.aktif ?? true);
  const [cab, setCab] = useState<string>("");
  const [lihat, setLihat] = useState<{ teks: string; variabel_asing: string[]; ada_stop: boolean; panjang: number } | null>(null);
  const [hist, setHist] = useState<{ versi: number; teks: string; aktif: boolean; waktu: string; oleh: string | null }[] | null>(null);
  const [pesan, setPesan] = useState<{ ok: boolean; teks: string } | null>(null);
  const [sibuk, setSibuk] = useState(false);
  const [, mulai] = useTransition();
  const area = useRef<HTMLTextAreaElement>(null);

  function pilihKode(k: string) {
    const t = templates.find((x) => x.kode === k);
    setKode(k); setTeks(t?.teks ?? ""); setAktif(t?.aktif ?? true); setLihat(null); setHist(null); setPesan(null);
  }
  function sisip(v: string) {
    const el = area.current; if (!el) { setTeks((t) => t + v); return; }
    const a = el.selectionStart ?? teks.length, b = el.selectionEnd ?? teks.length;
    setTeks(teks.slice(0, a) + v + teks.slice(b));
  }
  function lihatContoh() {
    setSibuk(true);
    mulai(async () => { const r = await pratinjau({ kode, teks, cabang: cab || null }); setSibuk(false); if (r.ok) { setLihat(r.data); setPesan(null); } else { setLihat(null); setPesan({ ok: false, teks: r.pesan }); } });
  }
  function simpanTeks() {
    setSibuk(true);
    mulai(async () => {
      const r = await simpan({ kode, teks, aktif });
      setSibuk(false);
      if (r.ok) { setPesan({ ok: true, teks: `Tersimpan sebagai versi ${String((r.data as { versi?: number })?.versi ?? "")}.` }); setHist(null); router.refresh(); }
      else setPesan({ ok: false, teks: r.pesan });
    });
  }
  function lihatRiwayat() {
    mulai(async () => { const r = await riwayat(kode); if (r.ok) setHist(r.data.baris); else setPesan({ ok: false, teks: r.pesan }); });
  }
  const berubah = aktifT ? teks !== aktifT.teks || aktif !== aktifT.aktif : false;
  const tanpaStop = !/STOP/i.test(teks);

  return (
    <div onKeyDownCapture={cancelEnter} style={{ display: "grid", gap: 10 }}>
      {!boleh && <div className="p2ban" role="status">Anda hanya bisa melihat. Yang boleh mengubah naskah: Owner dan Admin Umum.</div>}
      <label style={{ fontSize: 12 }}>Naskah
        <select value={kode} onChange={(e) => pilihKode(e.target.value)} style={{ display: "block", maxWidth: 520 }}>
          {templates.map((t) => <option key={t.kode} value={t.kode}>{t.kode} · {t.judul} (v{t.versi}{t.aktif ? "" : ", nonaktif"})</option>)}
        </select>
      </label>
      {aktifT?.catatan && <div style={{ fontSize: 11.5, color: "var(--td)" }}>{aktifT.catatan}</div>}
      <label style={{ fontSize: 12 }}>Isi pesan (30 sampai 1200 huruf)
        <textarea ref={area} value={teks} onChange={(e) => setTeks(e.target.value)} rows={7} maxLength={1200} readOnly={!boleh} aria-label="Isi pesan" style={{ display: "block", width: "100%", maxWidth: 640 }} />
      </label>
      <div style={{ fontSize: 11, color: tanpaStop ? "#b91c1c" : "var(--td)" }}>{teks.length}/1200 huruf. {tanpaStop ? OUTCOME_PERINGATAN : "Baris STOP ada."}</div>
      <div>
        <div style={{ fontSize: 11.5, fontWeight: 600, marginBottom: 4 }}>Variabel yang tersedia (klik untuk menyisipkan)</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {VARIABEL_NASKAH.map((x) => <button key={x.v} type="button" title={x.arti} disabled={!boleh} className="back-btn" style={{ padding: "2px 8px", fontSize: 11.5 }} onClick={() => sisip(x.v)}>{x.v}</button>)}
        </div>
        <ul style={{ fontSize: 11, color: "var(--td)", margin: "6px 0 0", paddingLeft: 18 }}>{VARIABEL_NASKAH.map((x) => <li key={x.v}><code>{x.v}</code> {x.arti}</li>)}</ul>
      </div>
      <label style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 6 }}><input type="checkbox" checked={aktif} disabled={!boleh} onChange={(e) => setAktif(e.target.checked)} /> Naskah aktif (nonaktif = tidak dipakai; halaman lama memakai teks bawaannya)</label>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <label style={{ fontSize: 12 }}>Contoh untuk cabang <select value={cab} onChange={(e) => setCab(e.target.value)}><option value="">(cabang pilot pertama)</option>{cabang.map((c) => <option key={c.cabang_id} value={c.cabang_id}>{c.nama}</option>)}</select></label>
        <button type="button" className="back-btn" onClick={lihatContoh} disabled={sibuk}><i className="ti ti-eye" /> Pratinjau</button>
        {boleh && <button type="button" className="btn-primary" onClick={simpanTeks} disabled={sibuk || !berubah}><i className="ti ti-device-floppy" /> Simpan</button>}
        <button type="button" className="back-btn" onClick={lihatRiwayat}><i className="ti ti-history" /> Riwayat perubahan</button>
      </div>
      {lihat && (
        <div className="crm-sec" data-pratinjau>
          <div style={{ fontSize: 11, color: "var(--td)" }}>Pratinjau dengan data CONTOH (Wulan Juliana, Doby). Bukan pelanggan sungguhan.</div>
          <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", margin: "6px 0 0", fontSize: 13 }}>{lihat.teks}</pre>
          {lihat.variabel_asing.length > 0 && <div role="alert" style={{ color: "#b91c1c", fontSize: 12 }}>Variabel tidak dikenal: {lihat.variabel_asing.join(" ")}</div>}
        </div>
      )}
      {hist && (
        <div className="crm-sec" data-riwayat>
          <div style={{ fontWeight: 600, fontSize: 12.5 }}>Riwayat {kode}</div>
          {hist.length === 0 && <div style={{ fontSize: 12 }}>Belum ada perubahan sejak naskah bawaan.</div>}
          {hist.map((h) => <div key={h.versi} style={{ borderTop: ".5px solid var(--bd)", padding: "6px 0", fontSize: 12 }}><b>v{h.versi}</b> · {h.waktu.slice(0, 16).replace("T", " ")} · {h.oleh ?? "-"}{h.aktif ? "" : " · nonaktif"}<div style={{ whiteSpace: "pre-wrap", color: "var(--td)" }}>{h.teks}</div></div>)}
        </div>
      )}
      {pesan && <div role={pesan.ok ? "status" : "alert"} className="p2ban" style={{ background: pesan.ok ? "#ecfdf5" : "#fef2f2", color: pesan.ok ? "#047857" : "#b91c1c" }}>{pesan.teks}</div>}
    </div>
  );
}
