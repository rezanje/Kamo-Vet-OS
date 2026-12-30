"use client";
import { useState } from "react";
import type { ConfigProrata } from "@/lib/penggajian/config";
import { hapusPerubahanGaji, tambahPerubahanGaji } from "../slip-actions";
import { Angka, Grup, Isi, Radio, rp, Saklar, Segmen, tgl, useAksi, YA_TIDAK } from "../ui";
import { PilihProfil, useConfig, type Orang } from "./bersama";

export function TabProrata({ awal, orang, perubahan }: { awal: ConfigProrata | null; orang: Orang[]; perubahan: { id: string; employeeId: string; berlaku: string; gajiLama: number }[] }) {
  const { c, ubah, kaki } = useConfig("prorata", awal), { jalan, sibuk, toast } = useAksi(), [f, setF] = useState({ employeeId: "", berlaku: "", gajiLama: null as number | null });
  return <>
    <Grup label="Aktifkan pro rata gaji?" bantu="Tidak = karyawan yang masuk atau berhenti di tengah bulan tetap dihitung gaji penuh dikurangi hari tidak hadir, seperti sekarang."><Segmen label="Pro rata" nilai={c.aktif} opsi={YA_TIDAK} ubah={(aktif) => ubah({ aktif })} /></Grup>
    {c.aktif && <PilihProfil profil={c.profil} orang={orang} ubah={(profil) => ubah({ profil })}>{(p, set) => <>
      <Grup label="Bagaimana perhitungan gaji untuk karyawan yang promosi di tengah periode penggajian?"><Radio label="Promosi" nilai={p.promosi} ubah={(promosi) => set({ promosi })} opsi={[["proporsional", "Proporsional", "Gaji lama sampai sehari sebelum berlaku, gaji baru sesudahnya"], ["gaji_baru", "Gaji Baru", "Seluruh periode memakai gaji baru"]]} /></Grup>
      <Grup label="Bagaimana perhitungan gaji untuk karyawan yang masuk atau keluar di tengah periode penggajian?"><Radio label="Masuk atau keluar" nilai={p.masukKeluar} ubah={(masukKeluar) => set({ masukKeluar })} opsi={[["proporsional", "Proporsional", "Pro rata sesuai jumlah hari masuk bulan tersebut"], ["penuh", "Gaji Penuh", "Karyawan mendapatkan gaji penuh"]]} /></Grup>
      <Grup label="Apakah tanggal berhenti kerja dihitung sebagai hari kerja terakhir?"><Segmen label="Tanggal berhenti" nilai={p.tanggalBerhentiDihitung} opsi={YA_TIDAK} ubah={(v) => set({ tanggalBerhentiDihitung: v })} /></Grup>
      <Grup label="Bagaimana perhitungan pro rata di perusahaan Anda?"><Radio label="Basis pro rata" nilai={p.basis} ubah={(basis) => set({ basis })} opsi={[["hari_kerja", "Berdasarkan Hari Kerja", "Pro rata sesuai jumlah hari kerja masuk bulan tersebut"], ["hari_kalender", "Berdasarkan Hari Kalender", "Pro rata sesuai jumlah hari pada bulan tersebut"], ["manual", "Berdasarkan Hari Kerja Ditetapkan Manual", "Jumlah hari kerja dalam sebulan"]]} />
        {p.basis === "hari_kalender" && <Saklar label="Kurangi hari libur (Day Off) sesuai jadwal karyawan" ket="Jumlah hari dalam periode dikurangi tanggal Day Off di jadwal karyawan." nilai={p.kurangiDayOff} ubah={(v) => set({ kurangiDayOff: v })} />}
        {p.basis === "manual" && <Angka label="Jumlah hari kerja dalam sebulan" nilai={p.hariManual} lebar={110} ubah={(n) => set({ hariManual: n ?? 0 })} />}</Grup>
      <Grup label="Hari kerja per minggu bila jadwal belum ada" bantu="Dipakai untuk tanggal tanpa jadwal, misalnya sebelum karyawan masuk."><Segmen label="Hari kerja per minggu" nilai={p.mingguKerja} opsi={[[5, "5 hari"], [6, "6 hari"]] as const} ubah={(mingguKerja) => set({ mingguKerja })} /></Grup>
    </>}</PilihProfil>}
    {kaki}
    <section className="gh-kartu" style={{ marginTop: 22 }}><h2>Perubahan gaji di tengah periode</h2><p className="gh-sub">Setelah mengubah gaji pokok karyawan, catat gaji lamanya di sini supaya bulan itu bisa dihitung proporsional.</p>
      <form className="gh-sebaris" style={{ alignItems: "flex-end" }} onSubmit={(e) => { e.preventDefault(); jalan(() => tambahPerubahanGaji({ ...f, gajiLama: f.gajiLama ?? 0 }), () => setF({ employeeId: "", berlaku: "", gajiLama: null })); }}>
        <Isi label="Karyawan"><select className="gh-in" required style={{ width: 230 }} value={f.employeeId} onChange={(e) => setF({ ...f, employeeId: e.target.value })}><option value="">Pilih karyawan</option>{orang.map((o) => <option key={o.id} value={o.id}>{o.nama}</option>)}</select></Isi>
        <Isi label="Gaji baru berlaku mulai"><input type="date" required className="gh-in" value={f.berlaku} onChange={(e) => setF({ ...f, berlaku: e.target.value })} /></Isi>
        <Isi label="Gaji pokok lama"><Angka nilai={f.gajiLama} lebar={170} ubah={(gajiLama) => setF({ ...f, gajiLama })} /></Isi><div className="gh-isi"><button className="gh-btn" disabled={sibuk || f.gajiLama === null}><i className="ti ti-plus" /> Catat</button></div>
      </form>
      {perubahan.map((x) => <div className="gh-item" key={x.id}><span className="nama">{orang.find((o) => o.id === x.employeeId)?.nama ?? "Karyawan nonaktif"}<small>Mulai {tgl(x.berlaku)} · sebelumnya {rp(x.gajiLama)}</small></span><button type="button" className="gh-ikon" aria-label="Hapus perubahan gaji" disabled={sibuk} onClick={() => { if (confirm("Hapus catatan perubahan gaji ini?")) jalan(() => hapusPerubahanGaji(x.id)); }}><i className="ti ti-trash" /></button></div>)}
    </section>{toast}
  </>;
}
