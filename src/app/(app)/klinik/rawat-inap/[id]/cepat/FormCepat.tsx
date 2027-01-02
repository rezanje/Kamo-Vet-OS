"use client";
import { useEffect, useState, useTransition } from "react";
import { ketuk, TOMBOL_KETUK } from "@/lib/kandang";
import { createClient } from "@/lib/supabase/client";
import { catatCepat } from "../../kandang/actions";

const WARNA = { g: ["#15803d", "#e8f5ee"], o: ["#92400e", "#fffbeb"], r: ["#b91c1c", "#fef2f2"], b: ["#1d4ed8", "#eff6ff"] } as const;

export function FormCepat({ stayId, userId, tanggal, kunciAwal, paramedis }: { stayId: string; userId: string; tanggal: string; kunciAwal: string; paramedis: { id: string; nama: string }[] }) {
  const [pilih, setPilih] = useState<string[]>([]);
  const [catatan, setCatatan] = useState("");
  const [petugas, setPetugas] = useState("");
  const [foto, setFoto] = useState<{ url: string; nama: string } | null>(null);
  const [unggah, setUnggah] = useState(false);
  const [kunci, setKunci] = useState(kunciAwal);
  const [pesan, setPesan] = useState<{ ok: boolean; teks: string } | null>(null);
  const [pending, mulai] = useTransition();
  // Petugas diingat untuk akun dan hari yang sama saja, supaya perangkat bersama tidak mencatat atas nama orang kemarin.
  const ingat = `kandang:petugas:${userId}`;
  useEffect(() => {
    try {
      const [hari, id] = (localStorage.getItem(ingat) ?? "").split("|");
      // eslint-disable-next-line react-hooks/set-state-in-effect -- nilai hanya ada di browser
      if (hari === tanggal && paramedis.some((p) => p.id === id)) setPetugas(id);
    } catch { /* penyimpanan browser tertutup: petugas dipilih manual */ }
  }, [ingat, tanggal, paramedis]);

  async function ambilFoto(file: File | undefined) {
    if (!file) return;
    setUnggah(true); setPesan(null);
    try {
      const db = createClient();
      const path = `inap/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9.]/g, "-")}`;
      const { error } = await db.storage.from("pet-photos").upload(path, file, { upsert: true });
      if (error) throw error;
      setFoto({ url: db.storage.from("pet-photos").getPublicUrl(path).data.publicUrl, nama: file.name });
    } catch { setFoto(null); setPesan({ ok: false, teks: "Foto gagal diunggah. Coba lagi, atau simpan tanpa foto." }); }
    finally { setUnggah(false); }
  }

  function simpan(e: React.FormEvent) {
    e.preventDefault();
    setPesan(null);
    const f = new FormData();
    f.set("stayId", stayId); f.set("request_key", kunci); f.set("catatan", catatan); f.set("foto_url", foto?.url ?? ""); f.set("paramedic_id", petugas);
    for (const t of pilih) f.append("ketuk", t);
    mulai(async () => {
      let hasil: Awaited<ReturnType<typeof catatCepat>>;
      try { hasil = await catatCepat(f); } catch { hasil = { ok: false, error: "Koneksi terputus. Tekan Simpan sekali lagi; catatan tidak akan dobel." }; }
      if (!hasil.ok) return setPesan({ ok: false, teks: hasil.error });
      try { localStorage.setItem(ingat, `${tanggal}|${petugas}`); } catch { /* tidak wajib */ }
      setPilih([]); setCatatan(""); setFoto(null); setKunci(crypto.randomUUID()); setPesan({ ok: true, teks: "Tersimpan." });
    });
  }

  const kosong = !pilih.length && !catatan.trim() && !foto;
  return (
    <form onSubmit={simpan} data-testid="form-cepat" style={{ display: "grid", gap: 14 }}>
      {paramedis.length > 0 && (
        <label className="flab">Dicatat oleh *
          <select className="fi" required value={petugas} onChange={(e) => setPetugas(e.target.value)} aria-label="Dicatat oleh" style={{ minHeight: 40 }}>
            <option value="">— pilih petugas —</option>{paramedis.map((p) => <option key={p.id} value={p.id}>{p.nama}</option>)}
          </select>
        </label>
      )}
      <div role="group" aria-label="Kondisi pasien sekarang" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(130px,1fr))", gap: 8 }}>
        {TOMBOL_KETUK.map((t) => {
          const aktif = pilih.includes(t.id);
          const [teks, latar] = WARNA[t.nada];
          return (
            <button key={t.id} type="button" aria-pressed={aktif} disabled={pending} onClick={() => { setPilih((p) => ketuk(p, t.id)); setPesan(null); }}
              style={{ minHeight: 52, padding: "8px 12px", borderRadius: 10, border: `1.5px solid ${aktif ? teks : "var(--bd)"}`, background: aktif ? teks : latar, color: aktif ? "#fff" : teks,
                fontSize: 13.5, fontWeight: 600, display: "flex", alignItems: "center", gap: 8, textAlign: "left", cursor: "pointer" }}>
              <i className={`ti ${aktif ? "ti-check" : t.ikon}`} aria-hidden style={{ fontSize: 18 }} />{t.label}
            </button>
          );
        })}
      </div>
      <p style={{ fontSize: 11.5, color: "var(--tm)", margin: 0 }}>&ldquo;Obat diberikan&rdquo; hanya catatan. Dosis, stok, dan tagihan obat tetap dicatat di Obat Khusus.</p>
      <label className="flab">Catatan (bila perlu)
        <textarea className="fi" rows={2} maxLength={1000} value={catatan} onChange={(e) => setCatatan(e.target.value)} placeholder="mis. makan setelah dibujuk, muntah 1x jam 9" />
      </label>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", fontSize: 12.5 }}>
        <label className="btn-def" style={{ display: "inline-flex", gap: 6, alignItems: "center", minHeight: 40 }}>
          <i className="ti ti-camera" aria-hidden /> {unggah ? "Mengunggah…" : foto ? "Ganti foto" : "Tambah foto"}
          <input type="file" accept="image/*" disabled={unggah || pending} onChange={(e) => { void ambilFoto(e.target.files?.[0]); e.target.value = ""; }} style={{ position: "absolute", width: 1, height: 1, opacity: 0 }} />
        </label>
        {foto && <><span style={{ overflowWrap: "anywhere" }}>{foto.nama}</span><button type="button" className="btn-def" onClick={() => setFoto(null)}>Buang</button></>}
      </div>
      {pesan && <div role={pesan.ok ? "status" : "alert"} className="p2ban" style={{ margin: 0, color: pesan.ok ? "#15803d" : "#b91c1c" }}>{pesan.teks}</div>}
      <button type="submit" className="btn-acc" disabled={kosong || unggah || pending} style={{ justifyContent: "center", minHeight: 48, fontSize: 15, background: "#16a34a", position: "sticky", bottom: 10, zIndex: 2, opacity: 1, ...(kosong && !pending ? { background: "#9ca3af" } : null) }}>
        {pending ? "Menyimpan…" : pilih.length ? `Simpan (${pilih.length} dipilih)` : "Simpan"}
      </button>
    </form>
  );
}
