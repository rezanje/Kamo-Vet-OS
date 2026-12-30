"use client";
import type { ConfigThr } from "@/lib/penggajian/config";
import { Angka, Grup, Isi, Radio, Segmen, YA_TIDAK } from "../ui";
import { PilihProfil, useConfig, type Orang } from "./bersama";

export const BASIS_UPAH = [["gaji_pokok", "Gaji Pokok"], ["gaji_pokok_tetap", "Gaji Pokok + Tunjangan Tetap"]] as const;
export function TabThr({ awal, orang }: { awal: ConfigThr | null; orang: Orang[] }) {
  const { c, ubah, kaki } = useConfig("thr", awal);
  return (
    <>
      <PilihProfil profil={c.profil} orang={orang} ubah={(profil) => ubah({ profil })}>{(p, set) => <>
        <Isi label="Berapa masa kerja minimal supaya karyawan mendapatkan THR? (berlaku untuk semua)"><div className="gh-sebaris"><Angka label="Masa kerja minimal" nilai={c.minBulan} lebar={110} ubah={(n) => ubah({ minBulan: n ?? 0 })} /> Bulan</div></Isi>
        <Grup label="Berapa besar THR untuk tiap karyawan?"><div className="gh-sebaris"><Angka label="Pengali THR" nilai={p.pengali} lebar={110} ubah={(n) => set({ pengali: n ?? 0 })} /> kali
          <select className="gh-in" style={{ width: 270 }} aria-label="Basis THR" value={p.basis} onChange={(e) => set({ basis: e.target.value as typeof p.basis })}>{BASIS_UPAH.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div></Grup>
        <Grup label="Aktifkan perhitungan THR progresif" bantu="Pengali berbeda untuk masa kerja yang lebih lama."><Segmen label="THR progresif" nilai={p.progresif} opsi={YA_TIDAK} ubah={(progresif) => set({ progresif, tingkat: progresif && !p.tingkat.length ? [{ minTahun: 5, pengali: 1.5 }] : p.tingkat })} /></Grup>
        {p.progresif && <div style={{ marginBottom: 16 }}>{p.tingkat.map((t, i) => { const g = (x: Partial<typeof t>) => set({ tingkat: p.tingkat.map((y, j) => (j === i ? { ...y, ...x } : y)) }); return (
          <div className="gh-sebaris" key={i} style={{ marginBottom: 8, fontSize: 13 }}>Masa kerja mulai <Angka kecil label="Mulai tahun" nilai={t.minTahun} lebar={80} ubah={(n) => g({ minTahun: n ?? 0 })} /> tahun: <Angka kecil label="Pengali" nilai={t.pengali} lebar={80} ubah={(n) => g({ pengali: n ?? 0 })} /> × basis
            <button type="button" className="gh-ikon" aria-label="Hapus tingkat" onClick={() => set({ tingkat: p.tingkat.filter((_, j) => j !== i) })}><i className="ti ti-trash" /></button></div>); })}
          <button type="button" className="gh-btn kecil" onClick={() => set({ tingkat: [...p.tingkat, { minTahun: (p.tingkat.at(-1)?.minTahun ?? 0) + 5, pengali: p.tingkat.at(-1)?.pengali ?? 1 }] })}><i className="ti ti-plus" /> Tambah Baris</button></div>}
        <Grup label="Untuk karyawan dengan masa kerja di bawah 1 tahun, bagaimana perhitungan THR-nya?"><Radio label="Pro rata THR" nilai={p.prorata} ubah={(prorata) => set({ prorata })} opsi={[["hari", "Berdasarkan jumlah hari kalender, dari tanggal mulai bekerja hingga tanggal pembuatan THR, dibagi 365 hari"], ["bulan", "Berdasarkan jumlah bulan, dari bulan mulai bekerja hingga bulan pembuatan THR, dibagi 12"]]} /></Grup>
      </>}</PilihProfil>
      {kaki}
    </>
  );
}
