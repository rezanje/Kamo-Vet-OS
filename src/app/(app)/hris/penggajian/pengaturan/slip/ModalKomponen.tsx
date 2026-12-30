"use client";
import { useState } from "react";
import { VARIABEL_KEHADIRAN } from "@/lib/penggajian/formula";
import { berbasisOutput, KETERANGAN_TIPE, LABEL_TIPE, TIPE_KOMPONEN, type AturanKomponen, type TarifShift, type TipeKomponen } from "@/lib/penggajian/komponen";
import { simpanKomponenSlip } from "../../slip-actions";
import { Angka, Grup, Isi, Modal, Segmen, type useAksi, YA_TIDAK } from "../../ui";
import { HARI } from "../TabLembur";
import type { KomponenPilihan } from "./FormSlip";
import { TarifPerShift, type ShiftPilihan } from "./TarifPerShift";

const KETERANGAN_CARA = {
  hadir: "Nominal × jumlah hari hadir.",
  shift: "Nominal tetap tiap shift, cukup absen masuk. Shift yang tidak didaftarkan atau jadwal yang salah tidak dibayar.",
  penuh: "Dibayar sekali kalau semua hari kerja di jadwal hadir tanpa telat. Cuti, izin, dan sakit dihitung tidak hadir.",
};
const HADIR = { cara: "hadir" as const, shift: [] as TarifShift[], statusHari: "semua" as const, hari: [0, 1, 2, 3, 4, 5, 6], fullShift: false, per: "hari" as const, batas: null, lokasi: [] as string[], formula: "" };
export function ModalKomponen({ jenis, awal, cabang, shift, tetap, tutup, jalan, sibuk, beres }: { jenis: "tunjangan" | "potongan"; awal: KomponenPilihan | null; cabang: { id: string; name: string }[]; shift: ShiftPilihan[]; tetap: boolean; tutup: () => void; jalan: ReturnType<typeof useAksi>["jalan"]; sibuk: boolean; beres: (id: string) => void }) {
  const judul = jenis === "tunjangan" ? "Pendapatan" : "Potongan";
  const [f, setF] = useState({ nama: awal?.nama ?? "", tipe: (awal?.tipe ?? "") as TipeKomponen | "", nominal: awal ? Number(awal.nominal) : null as number | null, kenaPajak: awal?.kena_pajak ?? false });
  const [a, setA] = useState<Required<AturanKomponen>>({ ...HADIR, jenjang: [{ sampai: null, tarif: 0 }], ...(awal?.aturan as AturanKomponen | null) }), u = (x: Partial<AturanKomponen>) => setA({ ...a, ...x });
  const tipe = TIPE_KOMPONEN.filter((t) => t !== "kehadiran" || (jenis === "tunjangan" && tetap)), hadir = f.tipe === "kehadiran";
  const lokasi = <Grup label="Lokasi kerja" bantu={a.lokasi.length ? undefined : "Tidak dipilih = semua lokasi."}><div className="gh-chips">{cabang.map((c) => <button key={c.id} type="button" className="gh-chip" aria-pressed={a.lokasi.includes(c.id)} onClick={() => u({ lokasi: a.lokasi.includes(c.id) ? a.lokasi.filter((x) => x !== c.id) : [...a.lokasi, c.id] })}>{c.name}</button>)}</div></Grup>;
  return (
    <Modal judul={awal ? awal.nama : `Tambah ${judul}`} kecil={awal ? `Ubah ${judul.toLowerCase()}` : "Komponen baru"} ikon={awal ? "ti-pencil" : "ti-plus"} lebar={hadir} tutup={tutup}
      kaki={<><button type="button" className="gh-btn" onClick={tutup}>Batal</button><button type="button" className="gh-btn utama" disabled={sibuk || !f.nama.trim() || !f.tipe} onClick={() => jalan(() => simpanKomponenSlip({ id: awal?.id ?? null, jenis, nama: f.nama, tipe: f.tipe as TipeKomponen, nominal: f.nominal ?? 0, kenaPajak: f.kenaPajak, aturan: a }), (h) => beres(h.id!))}>{sibuk ? "Menyimpan…" : "Simpan komponen"}</button></>}>
      <h3 className="gh-judul">INFORMASI DASAR</h3>
      {awal && <div className="gh-pesan c"><i className="ti ti-info-circle" /> <span>Perubahan berlaku di semua slip yang memakai komponen ini, mulai Generate berikutnya.</span></div>}
      <Isi label={`Nama ${judul}`} wajib><input className="gh-in" maxLength={80} placeholder={`Nama ${judul.toLowerCase()}`} value={f.nama} onChange={(e) => setF({ ...f, nama: e.target.value })} /></Isi>
      <Isi label="Tipe Komponen" wajib bantu={f.tipe ? KETERANGAN_TIPE[f.tipe] : undefined}><select className="gh-in" value={f.tipe} onChange={(e) => setF({ ...f, tipe: e.target.value as TipeKomponen })}><option value="" disabled>Pilih tipe komponen</option>{tipe.map((t) => <option key={t} value={t}>{LABEL_TIPE[t]}</option>)}</select></Isi>
      {f.tipe && f.tipe !== "manual" && f.tipe !== "output_berjenjang" && !(hadir && a.cara === "shift") && <Isi label={berbasisOutput(f.tipe) ? "Tarif per output" : hadir && a.cara === "hadir" ? "Nominal per kehadiran" : "Nominal"}><Angka nilai={f.nominal} ubah={(nominal) => setF({ ...f, nominal })} /></Isi>}
      {f.tipe === "output_berjenjang" && <Grup label="Jenjang output" bantu="Tarif jenjang yang tercapai berlaku untuk seluruh jumlah output.">{a.jenjang.map((j, i) => { const akhir = i === a.jenjang.length - 1, g = (x: Partial<typeof j>) => u({ jenjang: a.jenjang.map((y, k) => (k === i ? { ...y, ...x } : y)) }); return <div className="gh-sebaris" key={i} style={{ marginBottom: 8, fontSize: 13 }}>{akhir ? <span style={{ width: 170 }}>Seterusnya</span> : <>Sampai <Angka kecil label="Sampai output" lebar={80} nilai={j.sampai} ubah={(sampai) => g({ sampai: sampai ?? 0 })} /> output</>}: Rp <Angka kecil label="Tarif jenjang" lebar={120} nilai={j.tarif} ubah={(n) => g({ tarif: n ?? 0 })} />
        <button type="button" className="gh-ikon" aria-label="Hapus jenjang" disabled={akhir} onClick={() => u({ jenjang: a.jenjang.filter((_, k) => k !== i) })}><i className="ti ti-trash" /></button></div>; })}
        <button type="button" className="gh-btn kecil" onClick={() => u({ jenjang: [...a.jenjang.slice(0, -1), { sampai: (a.jenjang.at(-2)?.sampai ?? 0) + 10, tarif: 0 }, a.jenjang.at(-1)!] })}><i className="ti ti-plus" /> Tambah Jenjang</button></Grup>}
      <Grup label={jenis === "tunjangan" ? "Apakah pendapatan ini kena pajak?" : "Apakah potongan ini mengurangi penghasilan kena pajak?"}><Segmen label="Kena pajak" nilai={f.kenaPajak} opsi={YA_TIDAK} ubah={(kenaPajak) => setF({ ...f, kenaPajak })} /></Grup>
      {hadir && <><h3 className="gh-judul">ATURAN KEHADIRAN</h3>
        <Grup label="Dibayar berdasarkan" bantu={KETERANGAN_CARA[a.cara]}><Segmen label="Dibayar berdasarkan" nilai={a.cara} opsi={[["hadir", "Per hari hadir"], ["shift", "Per shift"], ["penuh", "Hadir penuh"]] as const} ubah={(cara) => u({ cara })} /></Grup>
        {a.cara === "shift" && <><TarifPerShift nilai={a.shift} shift={shift} cabang={cabang} ubah={(x) => u({ shift: x })} />{lokasi}</>}
        {a.cara === "hadir" && <>
        <Grup label="Status hari"><Segmen label="Status hari" nilai={a.statusHari} opsi={[["semua", "Semua"], ["kerja", "Hari kerja"], ["libur", "Bukan hari kerja"]] as const} ubah={(statusHari) => u({ statusHari })} /></Grup>
        <Grup label="Hari berlaku"><div className="gh-chips">{HARI.map(([n, l]) => <button key={n} type="button" className="gh-chip" aria-pressed={a.hari.includes(n)} onClick={() => u({ hari: a.hari.includes(n) ? a.hari.filter((h) => h !== n) : [...a.hari, n].sort() })}>{l}</button>)}</div></Grup>
        <div className="gh-dua"><Grup label="Hanya kehadiran full shift?" bantu="Tidak telat dan tidak pulang cepat."><Segmen label="Full shift" nilai={a.fullShift} opsi={YA_TIDAK} ubah={(fullShift) => u({ fullShift })} /></Grup>
          <Grup label="Dihitung per" bantu="Absensi KAMO satu catatan per hari, jadi hasil keduanya sama."><Segmen label="Dihitung per" nilai={a.per} opsi={[["hari", "Hari"], ["shift", "Shift"]] as const} ubah={(per) => u({ per })} /></Grup></div>
        <Isi label="Batas kehadiran per periode" bantu="Kosongkan bila tanpa batas."><Angka lebar={130} nilai={a.batas} ubah={(batas) => u({ batas })} /></Isi>
        {lokasi}
        <Isi label="Formula (opsional)" bantu={`Kosong = jumlah hadir × nominal. Variabel: ${VARIABEL_KEHADIRAN.join(", ")}`}><input className="gh-in" maxLength={300} placeholder="HADIR * NOMINAL" value={a.formula} onChange={(e) => u({ formula: e.target.value })} /></Isi></>}</>}
    </Modal>
  );
}
