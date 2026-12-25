"use client";
import { useState, type ReactNode } from "react";
import { catatanConfig, CONFIG_AWAL, type BarisCakupan, type Cakupan, type KunciConfig, type PayrollConfig } from "@/lib/penggajian/config";
import { simpanConfig } from "../slip-actions";
import { useAksi } from "../ui";

export type Orang = { id: string; nama: string; jabatan: string | null; departemen: string | null; masuk: string | null };
export type Akun = { code: string; name: string };

/** Satu tab = satu formulir: perubahan baru berlaku setelah Simpan. */
export function useConfig<K extends KunciConfig>(kunci: K, awal: PayrollConfig[K] | null) {
  const [c, setC] = useState<PayrollConfig[K]>(awal ?? CONFIG_AWAL[kunci]), [simpanan, setSimpanan] = useState(awal ? JSON.stringify(awal) : "");
  const { jalan, sibuk, toast } = useAksi(), teks = JSON.stringify(c), berubah = teks !== simpanan;
  const simpan = (nilai: PayrollConfig[K] = c) => jalan(() => simpanConfig(kunci, nilai), () => { setC(nilai); setSimpanan(JSON.stringify(nilai)); });
  const catatan = catatanConfig(kunci, c);
  const kaki = <>
    {catatan.length > 0 && <div className="gh-pesan"><i className="ti ti-scale" /><div>Perlu dicek terhadap aturan:<ul>{catatan.map((x) => <li key={x}>{x}</li>)}</ul></div></div>}
    <div className="gh-sebaris" style={{ marginTop: 18 }}><button type="button" className="gh-btn utama" disabled={sibuk || !berubah} onClick={() => simpan()}>{sibuk ? "Menyimpan…" : "Simpan"}</button>
      <span className="gh-bantu" style={{ margin: 0 }}>{!simpanan ? "Belum pernah disimpan, jadi belum dipakai di perhitungan." : berubah ? "Ada perubahan yang belum disimpan." : "Tersimpan."}</span></div>
    {toast}
  </>;
  return { c, setC, ubah: (x: Partial<PayrollConfig[K]>) => setC({ ...c, ...x }), simpan, sibuk, kaki, toast };
}

const KATEGORI = [["semua", "Semua Karyawan"], ["departemen", "Struktur Organisasi"], ["jabatan", "Jabatan"], ["karyawan", "Karyawan"]] as const;
/** "Berlaku Untuk": beberapa baris kategori, cocok salah satu berarti berlaku. */
export function EditorCakupan({ nilai, ubah, orang }: { nilai: Cakupan; ubah: (c: Cakupan) => void; orang: Orang[] }) {
  const ganti = (i: number, b: BarisCakupan) => ubah(nilai.map((x, j) => (j === i ? b : x)));
  const opsi = (jenis: BarisCakupan["jenis"]): [string, string][] => jenis === "karyawan" ? orang.map((o) => [o.id, o.nama]) : [...new Set(orang.map((o) => (jenis === "jabatan" ? o.jabatan : o.departemen)?.trim()).filter((x): x is string => !!x))].sort().map((x) => [x, x]);
  return (
    <div className="gh-isi" role="group" aria-label="Berlaku Untuk"><span className="gh-label">Berlaku Untuk<em> *</em></span>
      {nilai.map((b, i) => (
        <div key={i} className="gh-sebaris" style={{ marginBottom: 8, alignItems: "flex-start" }}>
          <select className="gh-in" style={{ width: 200 }} aria-label="Kategori" value={b.jenis} onChange={(e) => ganti(i, { jenis: e.target.value as BarisCakupan["jenis"], nilai: [] })}>{KATEGORI.map(([k, l]) => <option key={k} value={k}>{l}</option>)}<option disabled>Pangkat (belum ada di data karyawan)</option></select>
          {b.jenis !== "semua" && <div style={{ flex: 1, minWidth: 220 }}>
            <select className="gh-in" aria-label="Tambah pilihan" value="" onChange={(e) => e.target.value && ganti(i, { ...b, nilai: [...b.nilai, e.target.value] })}><option value="">Pilih untuk menambah…</option>{opsi(b.jenis).filter(([v]) => !b.nilai.includes(v)).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            <div className="gh-chips">{b.nilai.map((v) => <button key={v} type="button" className="gh-chip" aria-label={`Lepas ${orang.find((o) => o.id === v)?.nama ?? v}`} onClick={() => ganti(i, { ...b, nilai: b.nilai.filter((x) => x !== v) })}>{orang.find((o) => o.id === v)?.nama ?? (b.jenis === "karyawan" ? "Karyawan nonaktif" : v)} <i className="ti ti-x" /></button>)}</div>
          </div>}
          <button type="button" className="gh-ikon" aria-label="Hapus baris" disabled={nilai.length === 1} onClick={() => ubah(nilai.filter((_, j) => j !== i))}><i className="ti ti-trash" /></button>
        </div>
      ))}
      <button type="button" className="gh-btn kecil" onClick={() => ubah([...nilai, { jenis: "jabatan", nilai: [] }])}><i className="ti ti-plus" /> Tambah Baris</button>
    </div>
  );
}

type Profil = { id: string; nama: string; cakupan: Cakupan };
/** Pemilih profil: profil khusus diperiksa dari atas, "Pengaturan Default" (paling akhir) menampung sisanya. */
export function PilihProfil<P extends Profil>({ profil, ubah, orang, children }: { profil: P[]; ubah: (p: P[]) => void; orang: Orang[]; children: (p: P, set: (x: Partial<P>) => void) => ReactNode }) {
  const [aktif, setAktif] = useState(profil.at(-1)!.id), p = profil.find((x) => x.id === aktif) ?? profil.at(-1)!, bawaan = p === profil.at(-1);
  const set = (x: Partial<P>) => ubah(profil.map((y) => (y.id === p.id ? { ...y, ...x } : y)));
  const tambah = () => { const id = crypto.randomUUID(); ubah([{ ...p, id, nama: `Pengaturan ${profil.length + 1}`, cakupan: [{ jenis: "jabatan", nilai: [] }] }, ...profil]); setAktif(id); };
  return (
    <>
      <div className="gh-sebaris" style={{ paddingBottom: 18, marginBottom: 18, borderBottom: "1px solid #eef1f5" }}>
        <select className="gh-in" style={{ maxWidth: 520 }} aria-label="Profil pengaturan" value={p.id} onChange={(e) => setAktif(e.target.value)}>{[...profil].reverse().map((x) => <option key={x.id} value={x.id}>{x.nama}</option>)}</select>
        <button type="button" className="gh-btn" onClick={tambah}><i className="ti ti-plus" /> Tambah profil</button>
        {!bawaan && <button type="button" className="gh-btn bahaya" onClick={() => { if (confirm(`Hapus profil ${p.nama}?`)) ubah(profil.filter((x) => x.id !== p.id)); }}><i className="ti ti-trash" /> Hapus profil</button>}
      </div>
      {!bawaan && <><label className="gh-isi"><span className="gh-label">Nama profil<em> *</em></span><input className="gh-in" style={{ maxWidth: 520 }} maxLength={80} value={p.nama} onChange={(e) => set({ nama: e.target.value } as Partial<P>)} /></label><EditorCakupan nilai={p.cakupan} orang={orang} ubah={(cakupan) => set({ cakupan } as Partial<P>)} /></>}
      {children(p, set)}
    </>
  );
}
export function PilihAkun({ nilai, akun, ubah, label }: { nilai: string; akun: Akun[]; ubah: (v: string) => void; label: string }) {
  return <select className="gh-in" aria-label={label} value={nilai} onChange={(e) => ubah(e.target.value)}><option value="">Pilih akun</option>{nilai && !akun.some((a) => a.code === nilai) && <option value={nilai}>{nilai} (tidak ada di bagan akun)</option>}{akun.map((a) => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</select>;
}
