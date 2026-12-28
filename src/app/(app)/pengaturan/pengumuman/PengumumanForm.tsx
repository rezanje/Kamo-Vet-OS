"use client";

import { useActionState, useState } from "react";
import { useRouter } from "next/navigation";
import { ISI_MAX, JUDUL_MAX, KETERANGAN_MAX, LANGKAH_MAX, PERAN_PENGUMUMAN, SASARAN_MAX, type LangkahTur, type PengumumanAdmin } from "@/lib/pengumuman";
import { simpanPengumuman } from "./actions";

type Baris = LangkahTur & { kunci: number };

export function PengumumanForm({ awal, halaman }: { awal: PengumumanAdmin | null; halaman: { modul: string; halaman: { href: string; label: string }[] }[] }) {
  const router = useRouter();
  const [state, kirim, proses] = useActionState(simpanPengumuman, null);
  // Semua isian dikendalikan: React mengosongkan isian bebas setelah action, padahal pesan salah isi tidak boleh menghapus ketikan.
  const [judul, setJudul] = useState(awal?.judul ?? "");
  const [isi, setIsi] = useState(awal?.isi ?? "");
  const [peran, setPeran] = useState<string[]>(awal?.peran ?? []);
  const [aktif, setAktif] = useState(awal?.aktif ?? false);
  const [langkah, setLangkah] = useState<Baris[]>(() => (awal?.langkah ?? []).map((l, i) => ({ ...l, kunci: i })));
  const dikenal = new Set(halaman.flatMap((g) => g.halaman.map((h) => h.href)));

  const ubah = (i: number, isian: Partial<LangkahTur>) => setLangkah((s) => s.map((l, j) => (j === i ? { ...l, ...isian } : l)));
  const naik = (i: number) => setLangkah((s) => { const t = [...s]; [t[i - 1], t[i]] = [t[i], t[i - 1]]; return t; });
  const tambah = () => setLangkah((s) => [...s, { halaman: s.at(-1)?.halaman ?? "", sasaran: "", keterangan: "", kunci: Math.max(-1, ...s.map((l) => l.kunci)) + 1 }]);

  return (
    <form action={kirim} style={{ display: "grid", gap: 12, maxWidth: 760 }}>
      <input type="hidden" name="id" value={awal?.id ?? ""} />
      <input type="hidden" name="langkah" value={JSON.stringify(langkah.map(({ halaman, sasaran, keterangan }) => ({ halaman, sasaran, keterangan })))} />
      <div>
        <label className="flab" htmlFor="pg-judul">Judul</label>
        <input id="pg-judul" className="fi" name="judul" required maxLength={JUDUL_MAX} value={judul} onChange={(e) => setJudul(e.target.value)} placeholder="Contoh: Lembur sekarang dicatat lewat absen" />
      </div>
      <div>
        <label className="flab" htmlFor="pg-isi">Penjelasan singkat</label>
        <textarea id="pg-isi" className="fi" name="isi" rows={2} maxLength={ISI_MAX} value={isi} onChange={(e) => setIsi(e.target.value)} />
      </div>
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="flab">Muncul buat siapa</legend>
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
          {PERAN_PENGUMUMAN.map((p) => (
            <label key={p.id} style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
              <input type="checkbox" name="peran" value={p.id} checked={peran.includes(p.id)}
                onChange={(e) => setPeran((s) => (e.target.checked ? [...s, p.id] : s.filter((x) => x !== p.id)))} /> {p.label}
            </label>
          ))}
        </div>
      </fieldset>

      <div>
        <span className="flab">Langkah &ldquo;Lihat caranya&rdquo; (boleh dikosongkan)</span>
        <div style={{ display: "grid", gap: 10 }}>
          {langkah.map((l, i) => (
            <div key={l.kunci} role="group" aria-label={`Langkah ${i + 1}`} style={{ border: ".5px solid var(--bd)", borderRadius: 8, padding: 10, display: "grid", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <strong style={{ flex: 1 }}>Langkah {i + 1}</strong>
                {i > 0 && <button type="button" className="btn-def" onClick={() => naik(i)}>Naikkan</button>}
                <button type="button" className="btn-def" onClick={() => setLangkah((s) => s.filter((_, j) => j !== i))}>Hapus</button>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <label className="flab" style={{ flex: "1 1 220px" }}>Halaman
                  <select className="fi" value={l.halaman} onChange={(e) => ubah(i, { halaman: e.target.value })}>
                    <option value="">{i === 0 ? "Pilih halaman" : "Halaman yang lagi terbuka"}</option>
                    {l.halaman && !dikenal.has(l.halaman) && <option value={l.halaman}>{l.halaman}</option>}
                    {halaman.map((g) => <optgroup key={g.modul} label={g.modul}>{g.halaman.map((h) => <option key={h.href} value={h.href}>{h.label}</option>)}</optgroup>)}
                  </select>
                </label>
                <label className="flab" style={{ flex: "1 1 220px" }}>Tulisan di tombol yang disorot
                  <input className="fi" maxLength={SASARAN_MAX} value={l.sasaran} onChange={(e) => ubah(i, { sasaran: e.target.value })} placeholder="Persis seperti di layar, mis. Simpan" />
                </label>
              </div>
              <label className="flab">Keterangan
                <textarea className="fi" rows={2} maxLength={KETERANGAN_MAX} value={l.keterangan} onChange={(e) => ubah(i, { keterangan: e.target.value })} />
              </label>
            </div>
          ))}
        </div>
        {langkah.length < LANGKAH_MAX && <button type="button" className="btn-def" style={{ marginTop: 8 }} onClick={tambah}><i className="ti ti-plus" /> Tambah langkah</button>}
        <div style={{ fontSize: 11.5, color: "var(--tm)", marginTop: 6 }}>
          Ada dua tombol yang boleh ditekan? Pisahkan dengan garis tegak: Pilih di peta | Pakai lokasi saya sekarang.
        </div>
      </div>

      <label style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
        <input type="checkbox" name="aktif" value="1" checked={aktif} onChange={(e) => setAktif(e.target.checked)} /> Tampilkan ke peran di atas
      </label>
      {state?.salah && <div role="alert" style={{ color: "#b91c1c" }}>{state.salah}</div>}
      <div style={{ display: "flex", gap: 8 }}>
        <button type="submit" className="btn-acc" disabled={proses}>{proses ? "Menyimpan…" : "Simpan pengumuman"}</button>
        {awal && <button type="button" className="btn-def" onClick={() => router.push("/pengaturan/pengumuman")}>Batal</button>}
      </div>
    </form>
  );
}
