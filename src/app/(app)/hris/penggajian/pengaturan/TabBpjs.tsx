"use client";
import { useState } from "react";
import { KOMPONEN_BPJS, LABEL_BPJS, type BasisBpjs, type ConfigBpjs, type KunciBpjs } from "@/lib/penggajian/config";
import { simpanPengaliBpjs } from "../slip-actions";
import { Angka, Isi, Kosong, Modal, rp, Saklar, Tanya, useAksi } from "../ui";
import { PilihAkun, useConfig, type Akun, type Orang } from "./bersama";

const PROVINSI = ["Aceh", "Sumatera Utara", "Sumatera Barat", "Riau", "Kepulauan Riau", "Jambi", "Bengkulu", "Sumatera Selatan", "Kepulauan Bangka Belitung", "Lampung", "Banten", "DKI Jakarta", "Jawa Barat", "Jawa Tengah", "DI Yogyakarta", "Jawa Timur", "Bali", "Nusa Tenggara Barat", "Nusa Tenggara Timur", "Kalimantan Barat", "Kalimantan Tengah", "Kalimantan Selatan", "Kalimantan Timur", "Kalimantan Utara", "Sulawesi Utara", "Gorontalo", "Sulawesi Tengah", "Sulawesi Barat", "Sulawesi Selatan", "Sulawesi Tenggara", "Maluku", "Maluku Utara", "Papua", "Papua Barat", "Papua Barat Daya", "Papua Selatan", "Papua Tengah", "Papua Pegunungan"];
const BASIS: [BasisBpjs, string][] = [["gaji_pokok_tetap", "Gaji Pokok + Tunjangan Tetap"], ["gaji_pokok", "Gaji Pokok"], ["ump", "UMP"], ["lain", "Basis Pengali Lainnya"]];
type Baris = { employeeId: string; provinsi: string; basisLain: string };
/** Tempel dari Excel: dua kolom dipisah tab, titik koma, atau koma terakhir. */
const bacaTempel = (t: string) => t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => l.split(/\t|;/).map((x) => x.trim()));

export function TabBpjs({ awal, akun, orang, pengali }: { awal: ConfigBpjs | null; akun: Akun[]; orang: Orang[]; pengali: Baris[] }) {
  const { c, ubah, kaki } = useConfig("bpjs", awal), [dialog, setDialog] = useState<"basis" | null>(null);
  const kartu = (k: "ketenagakerjaan" | "kesehatan", judul: string, daftar: KunciBpjs[]) => {
    const basis = k === "kesehatan" ? "basisKesehatan" : "basisKetenagakerjaan";
    return <section className="gh-komp"><div style={{ display: "flex", padding: "14px 16px", borderBottom: "1px solid #eef1f5", alignItems: "center" }}><b>{judul}</b>{c[k] && <button type="button" className="gh-btn kecil" style={{ marginLeft: "auto" }} onClick={() => ubah({ [k]: false })}>Nonaktifkan</button>}</div>
      <div style={{ padding: 16 }}>{!c[k] ? <button type="button" className="gh-btn utama" onClick={() => ubah({ [k]: true })}>Aktifkan</button> : <>
        <Isi label="Basis pengali"><select className="gh-in" value={c[basis]} onChange={(e) => ubah({ [basis]: e.target.value })}>{BASIS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Isi>
        <div className="gh-dua">{daftar.map((x) => <Isi key={x} label={`${LABEL_BPJS[x]} %`}><Angka nilai={c.persen[x]} ubah={(n) => ubah({ persen: { ...c.persen, [x]: n ?? 0 } })} /></Isi>)}</div>
        {k === "kesehatan" ? <><Isi label="Batas atas upah BPJS Kesehatan"><Angka nilai={c.batasKesehatan} ubah={(n) => ubah({ batasKesehatan: n ?? 0 })} /></Isi><Isi label="Akun beban iuran perusahaan" wajib><PilihAkun label="Akun beban" nilai={c.akunBebanKesehatan} akun={akun.filter((a) => a.code.startsWith("7"))} ubah={(v) => ubah({ akunBebanKesehatan: v })} /></Isi></>
          : <><Isi label="Batas atas upah Jaminan Pensiun"><Angka nilai={c.batasPensiun} ubah={(n) => ubah({ batasPensiun: n ?? 0 })} /></Isi><Isi label="Akun beban iuran perusahaan" wajib><PilihAkun label="Akun beban" nilai={c.akunBebanKetenagakerjaan} akun={akun.filter((a) => a.code.startsWith("7"))} ubah={(v) => ubah({ akunBebanKetenagakerjaan: v })} /></Isi></>}
        <span className="gh-bantu">Tarif dan batas upah di atas adalah usulan awal. Cocokkan dengan tagihan BPJS terakhir{k === "ketenagakerjaan" && ", terutama JKK yang tergantung kelas risiko usaha"}.</span>
      </>}</div></section>;
  };
  const ump = c.ump.find((u) => u.provinsi === c.domisili), dibulatkan = KOMPONEN_BPJS.some((k) => c.bulat[k] !== "tidak");
  return <>
    <div className="gh-kolom" style={{ marginBottom: 16 }}>{kartu("ketenagakerjaan", "BPJS Ketenagakerjaan", ["jht_perusahaan", "jht_karyawan", "jp_perusahaan", "jp_karyawan", "jkk", "jkm"])}{kartu("kesehatan", "BPJS Kesehatan", ["kes_perusahaan", "kes_karyawan"])}</div>
    <section className="gh-kartu" style={{ maxWidth: 760 }}><h2 style={{ marginBottom: 16 }}>Pengaturan BPJS</h2>
      <Isi label="Domisili kantor sebagai dasar perhitungan UMP BPJS"><div className="gh-sebaris"><select className="gh-in" style={{ width: 260 }} value={c.domisili} onChange={(e) => ubah({ domisili: e.target.value })}><option value="">Pilih provinsi</option>{PROVINSI.map((p) => <option key={p}>{p}</option>)}</select><span>{ump ? rp(ump.total) : c.domisili ? "UMP belum diisi di tabel bawah" : ""}</span> <Tanya teks="Upah di bawah UMP dihitung memakai UMP. Nilainya diambil dari tabel UMP di bawah." /></div></Isi>
      <Isi label="Akun utang BPJS" wajib bantu="Iuran karyawan dan perusahaan dicatat sebagai utang sampai disetor. Belum ada akun khususnya di bagan akun; buat dulu bila perlu."><PilihAkun label="Akun utang BPJS" nilai={c.akunUtang} akun={akun.filter((a) => a.code.startsWith("3"))} ubah={(akunUtang) => ubah({ akunUtang })} /></Isi>
      <Saklar label="Pembulatan nominal BPJS" ket="Setiap komponen BPJS dapat diatur apakah hasil perhitungannya dibulatkan ke rupiah penuh atau dibiarkan 2 angka di belakang koma." nilai={dibulatkan} ubah={(v) => ubah({ bulat: Object.fromEntries(KOMPONEN_BPJS.map((k) => [k, v ? "terdekat" : "tidak"])) as ConfigBpjs["bulat"] })} />
      {dibulatkan && <div className="gh-dua" style={{ marginTop: 12 }}>{KOMPONEN_BPJS.map((k) => <Isi key={k} label={LABEL_BPJS[k]}><select className="gh-in kecil" value={c.bulat[k]} onChange={(e) => ubah({ bulat: { ...c.bulat, [k]: e.target.value } })}><option value="tidak">Tidak dibulatkan</option><option value="terdekat">Terdekat</option><option value="atas">Ke atas</option><option value="bawah">Ke bawah</option></select></Isi>)}</div>}
      <h3 className="gh-judul" style={{ marginTop: 18 }}>UPAH MINIMUM PROVINSI (UMP) YANG BERLAKU DI PERUSAHAAN ANDA</h3>
      {c.ump.map((u, i) => { const g = (x: Partial<typeof u>) => ubah({ ump: c.ump.map((y, j) => (j === i ? { ...y, ...x } : y)) }); return <div className="gh-sebaris" key={i} style={{ marginBottom: 8, flexWrap: "nowrap" }}><select className="gh-in" aria-label="Provinsi" value={u.provinsi} onChange={(e) => g({ provinsi: e.target.value })}><option value="">Provinsi</option>{PROVINSI.map((p) => <option key={p} disabled={p !== u.provinsi && c.ump.some((x) => x.provinsi === p)}>{p}</option>)}</select><Angka label="Total UMP" nilai={u.total || null} placeholder="0" ubah={(n) => g({ total: n ?? 0 })} /><button type="button" className="gh-ikon" aria-label="Hapus UMP" onClick={() => ubah({ ump: c.ump.filter((_, j) => j !== i) })}><i className="ti ti-trash" /></button></div>; })}
      {!c.ump.length && <p className="gh-sub">Belum ada UMP. Tambah provinsi domisili kantor lebih dulu.</p>}
      <button type="button" className="gh-btn" style={{ width: "100%" }} onClick={() => ubah({ ump: [...c.ump, { provinsi: c.ump.length ? "" : c.domisili, total: 0 }] })}><i className="ti ti-plus" /> Tambah Baris</button>
      <div className="gh-sebaris" style={{ margin: "22px 0 10px" }}><h3 className="gh-judul" style={{ margin: 0 }}>BASIS PENGALI LAINNYA</h3><button type="button" className="gh-btn kecil" style={{ marginLeft: "auto" }} onClick={() => setDialog("basis")}><i className="ti ti-upload" /> Import</button></div>
      {c.basisLain.map((b, i) => { const g = (x: Partial<typeof b>) => ubah({ basisLain: c.basisLain.map((y, j) => (j === i ? { ...y, ...x } : y)) }); return <div className="gh-sebaris" key={b.id} style={{ marginBottom: 8, flexWrap: "nowrap" }}><input className="gh-in" aria-label="Nama basis" maxLength={60} value={b.nama} onChange={(e) => g({ nama: e.target.value })} /><Angka label="Total basis" nilai={b.total || null} placeholder="0" ubah={(n) => g({ total: n ?? 0 })} /><button type="button" className="gh-ikon" aria-label="Hapus basis" disabled={!i} onClick={() => ubah({ basisLain: c.basisLain.filter((_, j) => j !== i) })}><i className="ti ti-trash" /></button></div>; })}
      <button type="button" className="gh-btn" style={{ width: "100%" }} onClick={() => ubah({ basisLain: [...c.basisLain, { id: crypto.randomUUID(), nama: "", total: 0 }] })}><i className="ti ti-plus" /> Tambah Baris</button>
      {kaki}
    </section>
    <PerKaryawan orang={orang} awal={pengali} config={awal} />
    {dialog && <Tempel judul="Import basis pengali" contoh="Nama[Tab]Total, satu baris per basis. Contoh: Staf Senior   4500000" tutup={() => setDialog(null)} pakai={(rows) => {
      const out = [...c.basisLain];
      for (const [nama, total] of rows) { const n = Number((total ?? "").replace(/[^\d]/g, "")); if (!nama || !n) return `Baris "${nama ?? ""}" tidak punya nama dan total yang benar`; const i = out.findIndex((b) => b.nama.toLowerCase() === nama.toLowerCase()); if (i >= 0) out[i] = { ...out[i], total: n }; else out.push({ id: crypto.randomUUID(), nama, total: n }); }
      ubah({ basisLain: out }); return null; }} />}
  </>;
}

function PerKaryawan({ orang, awal, config }: { orang: Orang[]; awal: Baris[]; config: ConfigBpjs | null }) {
  const [rows, setRows] = useState(awal), [impor, setImpor] = useState(false), [asal, setAsal] = useState(JSON.stringify(awal)), { jalan, sibuk, toast } = useAksi();
  const set = (i: number, x: Partial<Baris>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...x } : r)));
  return <section className="gh-kartu"><div className="gh-top" style={{ marginBottom: 8 }}><h2 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Pengali BPJS per Karyawan</h2><div className="gh-kanan"><button type="button" className="gh-btn kecil" disabled={!config} onClick={() => setImpor(true)}><i className="ti ti-upload" /> Import</button></div></div>
    <p className="gh-sub">Pengali BPJS Menggunakan Upah Minimum Provinsi (UMP) per Karyawan</p>
    <div className="gh-pesan c"><ul><li>Jika UMP karyawan tidak diatur (atau karyawan tidak ditambahkan di sini), dipakai UMP {config?.domisili || "domisili kantor"}.</li><li>Jika pengali lainnya tidak diatur, dipakai pengali {config?.basisLain[0]?.nama ?? "Default"}.</li></ul></div>
    {rows.map((r, i) => <div className="gh-sebaris" key={i} style={{ marginBottom: 8, flexWrap: "nowrap" }}>
      <select className="gh-in" aria-label="Karyawan" value={r.employeeId} onChange={(e) => set(i, { employeeId: e.target.value })}><option value="">Pilih karyawan</option>{r.employeeId && !orang.some((o) => o.id === r.employeeId) && <option value={r.employeeId}>Karyawan nonaktif</option>}{orang.map((o) => <option key={o.id} value={o.id} disabled={o.id !== r.employeeId && rows.some((x) => x.employeeId === o.id)}>{o.nama}</option>)}</select>
      <select className="gh-in" aria-label="UMP" value={r.provinsi} onChange={(e) => set(i, { provinsi: e.target.value })}><option value="">UMP domisili kantor</option>{config?.ump.map((u) => <option key={u.provinsi} value={u.provinsi}>{u.provinsi} ({rp(u.total)})</option>)}</select>
      <select className="gh-in" aria-label="Pengali lainnya" value={r.basisLain} onChange={(e) => set(i, { basisLain: e.target.value })}><option value="">Pengali Default</option>{config?.basisLain.slice(1).map((b) => <option key={b.id} value={b.id}>{b.nama} ({rp(b.total)})</option>)}</select>
      <button type="button" className="gh-ikon" aria-label="Hapus baris karyawan" onClick={() => setRows(rows.filter((_, j) => j !== i))}><i className="ti ti-trash" /></button></div>)}
    {!rows.length && <Kosong>Tidak ada data</Kosong>}
    <button type="button" className="gh-btn garis" style={{ width: "100%" }} disabled={!config} onClick={() => setRows([...rows, { employeeId: "", provinsi: "", basisLain: "" }])}><i className="ti ti-plus" /> Tambah Baris</button>
    {!config && <span className="gh-bantu">Simpan Pengaturan BPJS dulu.</span>}
    {JSON.stringify(rows) !== asal && <button type="button" className="gh-btn utama" style={{ marginTop: 12 }} disabled={sibuk || rows.some((r) => !r.employeeId)} onClick={() => jalan(() => simpanPengaliBpjs(rows), () => setAsal(JSON.stringify(rows)))}>{sibuk ? "Menyimpan…" : "Simpan pengali per karyawan"}</button>}
    {impor && config && <Tempel judul="Import pengali per karyawan" contoh="Nama karyawan[Tab]Provinsi UMP[Tab]Nama basis. Provinsi dan basis boleh kosong." tutup={() => setImpor(false)} pakai={(t) => {
      const out = [...rows];
      for (const [nama, prov = "", basis = ""] of t) {
        const cocok = orang.filter((o) => o.nama.toLowerCase() === nama?.toLowerCase());
        if (cocok.length !== 1) return cocok.length ? `Ada lebih dari satu karyawan bernama ${nama}. Tambahkan manual` : `Karyawan ${nama} tidak ditemukan`;
        const u = prov ? config.ump.find((x) => x.provinsi.toLowerCase() === prov.toLowerCase()) : null, b = basis ? config.basisLain.find((x) => x.nama.toLowerCase() === basis.toLowerCase()) : null;
        if (prov && !u) return `UMP ${prov} belum ada di Pengaturan BPJS`; if (basis && !b) return `Basis ${basis} belum ada di Pengaturan BPJS`;
        const baris = { employeeId: cocok[0].id, provinsi: u?.provinsi ?? "", basisLain: b && b.id !== "default" ? b.id : "" }, i = out.findIndex((x) => x.employeeId === baris.employeeId);
        if (i >= 0) out[i] = baris; else out.push(baris);
      }
      setRows(out); return null; }} />}
    {toast}</section>;
}
function Tempel({ judul, contoh, tutup, pakai }: { judul: string; contoh: string; tutup: () => void; pakai: (rows: string[][]) => string | null }) {
  const [t, setT] = useState(""), [salah, setSalah] = useState("");
  return <Modal judul={judul} ikon="ti-upload" tutup={tutup} kaki={<><button type="button" className="gh-btn" onClick={tutup}>Batal</button><button type="button" className="gh-btn utama" disabled={!t.trim()} onClick={() => { const e = pakai(bacaTempel(t)); if (e) setSalah(e); else tutup(); }}>Masukkan ke tabel</button></>}>
    <Isi label="Salin dari Excel lalu tempel di sini" bantu={contoh}><textarea className="gh-in" rows={7} value={t} onChange={(e) => { setT(e.target.value); setSalah(""); }} /></Isi>{salah && <div className="gh-pesan m" role="alert"><i className="ti ti-alert-circle" /> {salah}</div>}<span className="gh-bantu">Belum tersimpan sampai tombol Simpan ditekan.</span></Modal>;
}
