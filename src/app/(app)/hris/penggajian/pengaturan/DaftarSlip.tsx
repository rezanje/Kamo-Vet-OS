"use client";
import Link from "next/link";
import type { SlipMaster } from "../data";
import { aktifkanSlip } from "../slip-actions";
import { Kosong, useAksi } from "../ui";

export function DaftarSlip({ slip, tanpaSlip }: { slip: (SlipMaster & { orang: number })[]; tanpaSlip: number }) {
  const { jalan, sibuk, toast } = useAksi();
  return (
    <>
      <div className="gh-top"><p className="gh-sub" style={{ margin: 0 }}>Satu slip berisi periode dan komponen untuk satu kelompok karyawan.</p><div className="gh-kanan"><Link className="gh-btn utama" href="/hris/penggajian/pengaturan/slip"><i className="ti ti-plus" /> Tambah Slip Gaji</Link></div></div>
      {tanpaSlip > 0 && slip.some((s) => s.periode_tipe === "tetap") && <div className="gh-pesan c"><i className="ti ti-info-circle" /> <span>{tanpaSlip} karyawan aktif belum masuk slip mana pun. Gajinya tetap dihitung dari gaji pokok dan komponen pribadinya, tanggal 1 sampai akhir bulan.</span></div>}
      <div className="gh-kartu gh-gulir" style={{ padding: 0 }}><table className="gh-tabel" style={{ minWidth: 700 }}>
        <thead><tr><th>No.</th><th>Label Slip Gaji</th><th>Periode</th><th>Jangka Waktu</th><th>Karyawan</th><th>Status</th><th /></tr></thead>
        <tbody>
          {slip.map((s, i) => <tr key={s.id}><td>{i + 1}</td><td><b style={{ fontWeight: 600 }}>{s.nama}</b>{s.isi_otomatis && <small>Isi otomatis dari tab {s.isi_otomatis === "thr" ? "THR" : "Tunjangan Cuti"}</small>}</td>
            <td>{s.periode_tipe === "tetap" ? "Tetap" : "Tidak Tetap"}</td><td>{s.periode_tipe === "tetap" ? <>1 Bulanan<small>Mulai tanggal {s.tanggal_mulai}</small></> : "Diisi saat dibuat"}</td>
            <td>{s.periode_tipe === "tetap" ? s.orang : "—"}</td><td><span className={`gh-pill${s.is_active ? " g" : ""}`}>{s.is_active ? "Aktif" : "Nonaktif"}</span></td>
            <td className="ka"><Link className="gh-btn kecil" href={`/hris/penggajian/pengaturan/slip?id=${s.id}`}><i className="ti ti-pencil" /> Ubah</Link> <button type="button" className="gh-btn kecil" disabled={sibuk} onClick={() => jalan(() => aktifkanSlip(s.id, !s.is_active))}>{s.is_active ? "Nonaktifkan" : "Aktifkan"}</button></td></tr>)}
          {!slip.length && <tr><td colSpan={7}><Kosong>Belum ada slip gaji. Buat slip pertama untuk mengelompokkan karyawan.</Kosong></td></tr>}
        </tbody></table></div>
      {toast}
    </>
  );
}
