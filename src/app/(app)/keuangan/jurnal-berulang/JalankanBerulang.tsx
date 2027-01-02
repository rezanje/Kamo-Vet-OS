"use client";

import Link from "next/link";
import { useActionState, useRef, useState } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import { ubahPilihan, type ItemJalankan } from "@/lib/recurring-jalankan";
import { jalankanBerulang, type StatusJalankan } from "./actions";

const rp = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");
const tgl = (t: string) => t.split("-").reverse().join("/");

export function JalankanBerulang({ items }: { items: ItemJalankan[] | null }) {
  const ref = useRef<HTMLDialogElement>(null);
  // Nomor sesi membuat isi dialog dipasang ulang tiap dibuka: hasil lama tidak terbawa.
  const [sesi, setSesi] = useState(0);
  const siap = (items ?? []).filter((i) => !i.kendala).length;
  return <>
    <button type="button" className="btn-acc" style={{ marginLeft: "auto" }}
      onClick={() => { setSesi((n) => n + 1); ref.current?.showModal(); }}>
      <i className="ti ti-player-play" /> Jalankan{siap > 0 ? ` (${siap})` : ""}
    </button>
    <dialog ref={ref} aria-labelledby="jalankan-judul" style={{ margin: "auto", border: ".5px solid var(--bd)", borderRadius: 12, padding: 0, maxWidth: 760, width: "calc(100% - 24px)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "12px 16px", borderBottom: ".5px solid var(--bd)" }}>
        <strong id="jalankan-judul" style={{ fontSize: 13 }}>Pilih transaksi berulang yang akan dijalankan</strong>
        <button type="button" className="btn-def" aria-label="Tutup" style={{ marginLeft: "auto", padding: "3px 8px" }} onClick={() => ref.current?.close()}>
          <i className="ti ti-x" />
        </button>
      </div>
      {sesi > 0 && <IsiJalankan key={sesi} items={items} tutup={() => ref.current?.close()} />}
    </dialog>
  </>;
}

export function IsiJalankan({ items, tutup }: { items: ItemJalankan[] | null; tutup: () => void }) {
  const [status, aksi] = useActionState<StatusJalankan | null, FormData>(jalankanBerulang, null);
  const [dipilih, setDipilih] = useState<Set<string>>(new Set());
  const [cari, setCari] = useState("");
  const [cabang, setCabang] = useState("");

  if (status && status.hasil.length > 0) return <HasilJalan status={status} tutup={tutup} />;
  if (!items) return <p role="alert" style={{ padding: 16, fontSize: 12 }}>Daftar belum dapat dimuat. Coba muat ulang halaman.</p>;

  const daftarCabang = [...new Set(items.map((i) => i.cabang))].sort();
  const kata = cari.trim().toLowerCase();
  const tampil = items.filter((i) => (!cabang || i.cabang === cabang)
    && (!kata || `${i.nama} ${i.cabang}`.toLowerCase().includes(kata)));
  const bisa = tampil.filter((i) => !i.kendala);
  const semua = bisa.length > 0 && bisa.every((i) => dipilih.has(i.key));
  const terpilih = items.filter((i) => !i.kendala && dipilih.has(i.key));
  const total = terpilih.reduce((a, i) => a + (i.nilai ?? 0), 0);
  const pilihSemua = () => setDipilih((lama) => {
    const baru = new Set(lama);
    for (const i of bisa) { if (semua) baru.delete(i.key); else baru.add(i.key); }
    return baru;
  });

  return <form action={aksi} style={{ padding: 16 }}>
    {terpilih.map((i) => <input key={i.key} type="hidden" name="item" value={i.key} />)}
    {status?.error && <div className="p2ban" role="alert" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}>{status.error}</div>}
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
      <select className="fi" aria-label="Cabang" value={cabang} onChange={(e) => setCabang(e.target.value)} style={{ width: 200 }}>
        <option value="">Semua cabang</option>
        {daftarCabang.map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
      <input className="fi" type="search" aria-label="Cari transaksi" placeholder="Cari nama transaksi" value={cari}
        onChange={(e) => setCari(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
        style={{ flex: 1, minWidth: 160 }} />
    </div>
    <div style={{ overflow: "auto", maxHeight: "50vh" }}>
      <table className="tbl" style={{ minWidth: 520 }}>
        <thead><tr>
          <th style={{ width: 34 }}><input type="checkbox" aria-label="Pilih semua" checked={semua} disabled={bisa.length === 0} onChange={pilihSemua} /></th>
          <th>Nama</th><th>Cabang</th><th>Tanggal</th><th style={{ textAlign: "right" }}>Nilai</th>
        </tr></thead>
        <tbody>
          {tampil.map((i) => <tr key={i.key} style={i.kendala ? { opacity: 0.65 } : undefined}>
            <td><input type="checkbox" aria-label={`${i.nama} ${tgl(i.tanggal)}`} checked={!i.kendala && dipilih.has(i.key)} disabled={!!i.kendala}
              onChange={() => setDipilih((lama) => ubahPilihan(items, lama, i.key))} /></td>
            <td style={{ fontSize: 11.5, fontWeight: 600 }}>{i.nama}</td>
            <td style={{ fontSize: 11 }}>{i.cabang}</td>
            <td style={{ fontSize: 11, whiteSpace: "nowrap" }}>{tgl(i.tanggal)}{i.kendala && <div style={{ fontSize: 10, color: "#92400e" }}>{i.kendala}</div>}</td>
            <td style={{ fontSize: 11.5, textAlign: "right", whiteSpace: "nowrap" }}>{i.nilai === null ? "—" : rp(i.nilai)}</td>
          </tr>)}
          {tampil.length === 0 && <tr><td colSpan={5} style={{ textAlign: "center", color: "var(--td)", padding: "18px 0", fontSize: 11 }}>
            {items.length === 0 ? "Tidak ada transaksi berulang yang aktif." : "Tidak ada yang cocok."}</td></tr>}
        </tbody>
      </table>
    </div>
    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 12 }}>
      <span aria-live="polite" style={{ fontSize: 11.5, color: "var(--tm)" }}>
        {terpilih.length > 0 ? `${terpilih.length} dipilih · total ${rp(total)}` : "Belum ada yang dipilih"}
      </span>
      <span style={{ marginLeft: "auto" }}>
        <SubmitButton className="btn-acc" disabled={terpilih.length === 0} pendingText="Menjalankan…">Jalankan yang dipilih</SubmitButton>
      </span>
    </div>
    <p style={{ fontSize: 10, color: "var(--td)", margin: "8px 0 0" }}>
      Jurnal dicatat sesuai tanggal di daftar. Bulan yang sudah dijalankan tidak akan tercatat dua kali.
    </p>
  </form>;
}

function HasilJalan({ status, tutup }: { status: StatusJalankan; tutup: () => void }) {
  const gagal = status.hasil.filter((h) => h.status === "gagal").length;
  const baru = status.hasil.filter((h) => h.status === "baru").length;
  return <div style={{ padding: 16 }}>
    <div role="status" className="p2ban" style={gagal
      ? { background: "#fffbeb", border: ".5px solid #fcd34d", color: "#92400e" }
      : { background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>
      {baru} transaksi dijalankan{gagal ? `, ${gagal} belum berhasil` : ""}.
    </div>
    <div style={{ overflow: "auto", maxHeight: "50vh" }}>
      <table className="tbl"><thead><tr><th>Nama</th><th>Bulan</th><th>Hasil</th></tr></thead><tbody>
        {status.hasil.map((h) => <tr key={`${h.scheduleId}|${h.periode}`}>
          <td style={{ fontSize: 11.5, fontWeight: 600 }}>{h.nama}</td>
          <td style={{ fontSize: 11 }}>{h.periode}</td>
          <td style={{ fontSize: 11, color: h.status === "gagal" ? "#b91c1c" : undefined }}>
            {h.status === "gagal" ? h.pesan : <>{h.status === "baru" ? "Berhasil" : "Sudah pernah dijalankan"} · <Link href={`/keuangan/jurnal?entry=${h.entryId}`}>Lihat jurnal</Link></>}
          </td>
        </tr>)}
      </tbody></table>
    </div>
    <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
      <button type="button" className="btn-acc" onClick={tutup}>Selesai</button>
    </div>
  </div>;
}
