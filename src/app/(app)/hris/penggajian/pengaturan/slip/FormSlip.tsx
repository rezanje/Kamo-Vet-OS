"use client";
import { BackLink } from "@/components/BackLink";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { LABEL_TIPE, TIPE_KOMPONEN, type AturanKomponen, type TipeKomponen } from "@/lib/penggajian/komponen";
import { rentangSlip } from "@/lib/penggajian/tanggal";
import { simpanSlip, type SlipIsian } from "../../slip-actions";
import { Angka, Grup, Isi, Kosong, Radio, rp, tgl, useAksi } from "../../ui";
import { ModalKomponen } from "./ModalKomponen";
import type { ShiftPilihan } from "./TarifPerShift";

export type KomponenPilihan = { id: string; nama: string; jenis: "tunjangan" | "potongan"; tipe: TipeKomponen; nominal: number; kena_pajak: boolean; aturan: unknown; is_active: boolean; calculation_basis: "fixed" | "net_turnover"; rate_percent: number };
const caraHadir = (k: KomponenPilihan) => k.tipe === "kehadiran" ? (k.aturan as AturanKomponen | null)?.cara : undefined, perShift = (k: KomponenPilihan) => caraHadir(k) === "shift";
type Orang = { id: string; nama: string; jabatan: string | null; slipLain: string | null };
// Dihitung sistem di setiap slip gaji bulanan; tidak bisa dilepas.
const SISTEM = {
  tunjangan: [["Gaji Pokok", "Dari data karyawan"], ["Lembur", "Dari pengajuan yang disetujui"], ["Komisi & insentif", "Dari penjualan dan layanan"]],
  potongan: [["Tidak Hadir", "Dari absensi dan Aturan gaji"], ["Terlambat", "Dari absensi dan Aturan gaji"], ["Kasbon", "Dari pengajuan yang disetujui"], ["BPJS", "Bila diaktifkan di tab BPJS"], ["PPh 21/26", "Bila diaktifkan di tab Pajak"]],
} as const;

export function FormSlip({ awal, komponen, karyawan, cabang, shift }: { shift: ShiftPilihan[]; awal: SlipIsian; komponen: KomponenPilihan[]; karyawan: Orang[]; cabang: { id: string; name: string }[] }) {
  const [f, setF] = useState(awal), u = (x: Partial<SlipIsian>) => setF((l) => ({ ...l, ...x }));
  const { jalan, sibuk, toast } = useAksi(), router = useRouter(), [modal, setModal] = useState<{ jenis: "tunjangan" | "potongan"; ubah: KomponenPilihan | null } | null>(null), [cari, setCari] = useState("");
  const tetap = f.periodeTipe === "tetap", contoh = rentangSlip("2026-06", f.tanggalMulai >= 1 && f.tanggalMulai <= 28 ? f.tanggalMulai : 1);
  const bisa = (k: KomponenPilihan) => tetap || (k.calculation_basis === "fixed" && k.tipe !== "kehadiran");
  const dipilih = new Map(f.komponen.map((k) => [k.id, k])), orang = karyawan.filter((k) => `${k.nama} ${k.jabatan ?? ""}`.toLowerCase().includes(cari.trim().toLowerCase()));
  const pindah = karyawan.filter((k) => k.slipLain && f.karyawan.includes(k.id));
  const kirim = () => {
    if (pindah.length && !confirm(`${pindah.length} karyawan akan dipindahkan dari slip lain ke slip ini: ${pindah.slice(0, 6).map((p) => p.nama).join(", ")}${pindah.length > 6 ? ", dan lainnya" : ""}. Lanjut?`)) return;
    jalan(() => simpanSlip({ ...f, komponen: f.komponen.filter((x) => { const k = komponen.find((y) => y.id === x.id); return k && bisa(k); }) }), () => router.push("/hris/penggajian/pengaturan"));
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); kirim(); }}>
      <section className="gh-kartu">
        <div className="gh-dua">
        <Isi label="Label Slip Gaji" wajib><input className="gh-in" required maxLength={80} placeholder="mis. Gaji Bulanan Groomer" value={f.nama} onChange={(e) => u({ nama: e.target.value })} /></Isi>
        <Isi label="Periode" wajib><select className="gh-in" value={f.periodeTipe} onChange={(e) => u({ periodeTipe: e.target.value as SlipIsian["periodeTipe"] })}><option value="tetap">Tetap (Gaji Bulanan)</option><option value="tidak_tetap">Tidak Tetap (THR, bonus, dan lainnya)</option></select></Isi>
        </div>
        {tetap ? <>
          <div className="gh-dua">
            <Isi label="Jangka Waktu" wajib bantu="Jangka lain belum didukung: absensi, lembur, dan pembukuan gaji KAMO bulanan."><select className="gh-in" value="1_bulanan" onChange={() => {}}><option value="1_bulanan">1 Bulanan</option><option disabled>1 Mingguan</option><option disabled>2 Mingguan</option><option disabled>Per sekian hari</option></select></Isi>
            <Isi label="Tanggal Mulai Periode" wajib bantu={`Contoh slip Juni 2026: ${tgl(contoh.awal)} – ${tgl(contoh.akhir)}`}><Angka nilai={f.tanggalMulai} min={1} ubah={(n) => u({ tanggalMulai: n ?? 0 })} /></Isi>
          </div>
          <Isi label="Berapa hari absensi terakhir yang dihitung untuk komponen kehadiran" bantu="Kosongkan untuk memakai seluruh periode."><div className="gh-sebaris"><Angka label="Hari absensi terakhir" lebar={110} nilai={f.cutoffHari} ubah={(cutoffHari) => u({ cutoffHari })} /> Hari menjelang akhir periode</div></Isi>
        </> : <Grup label="Isi otomatis" bantu="Nominal dihitung dari pengaturan di tab THR atau Tunjangan Cuti, lalu tetap bisa diubah per karyawan."><Radio label="Isi otomatis" nilai={f.isiOtomatis ?? "tidak"} ubah={(v) => u({ isiOtomatis: v === "tidak" ? null : v })} opsi={[["tidak", "Tidak, pakai komponen di bawah"], ["thr", "THR"], ["tunjangan_cuti", "Tunjangan Cuti"]]} /></Grup>}
      </section>
      <h2 style={{ fontSize: 15, fontWeight: 600, margin: "18px 0 10px" }}>Pilih komponen pendapatan dan komponen potongan untuk slip gaji ini</h2>
      <div className="gh-kolom">{(["tunjangan", "potongan"] as const).map((jenis) => <Kartu key={jenis} jenis={jenis} tetap={tetap} daftar={komponen.filter((k) => k.jenis === jenis && bisa(k) && (k.is_active || dipilih.has(k.id)))} dipilih={dipilih}
        pilih={(id) => u({ komponen: dipilih.has(id) ? f.komponen.filter((k) => k.id !== id) : [...f.komponen, { id, nominal: null, rate: null }] })} nilai={(id, x) => u({ komponen: f.komponen.map((k) => (k.id === id ? { ...k, ...x } : k)) })} buka={(ubah) => setModal({ jenis, ubah })} />)}</div>
      {tetap && <section className="gh-kartu" style={{ marginTop: 16 }}><div className="gh-top" style={{ marginBottom: 8 }}><h2 style={{ margin: 0 }}>Karyawan di slip ini</h2><span className="gh-pill c">{f.karyawan.length} dipilih</span><div className="gh-kanan"><input className="gh-in" type="search" style={{ width: 210 }} placeholder="Cari karyawan" aria-label="Cari karyawan" value={cari} onChange={(e) => setCari(e.target.value)} />
        <button type="button" className="gh-btn kecil" onClick={() => { const semua = orang.every((o) => f.karyawan.includes(o.id)), id = new Set(orang.map((o) => o.id)); u({ karyawan: semua ? f.karyawan.filter((x) => !id.has(x)) : [...new Set([...f.karyawan, ...id])] }); }}>Pilih / lepas semua</button></div></div>
        <p className="gh-sub">Satu karyawan punya satu slip tetap. Memilih karyawan dari slip lain akan memindahkannya ke sini.</p>
        <div style={{ maxHeight: 320, overflowY: "auto", display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(250px,1fr))", columnGap: 18 }}>{orang.map((o) => <label className="gh-item" key={o.id}><input type="checkbox" checked={f.karyawan.includes(o.id)} onChange={() => u({ karyawan: f.karyawan.includes(o.id) ? f.karyawan.filter((x) => x !== o.id) : [...f.karyawan, o.id] })} /><span className="nama">{o.nama}<small>{o.jabatan ?? "—"}{o.slipLain && ` · sekarang di ${o.slipLain}`}</small></span></label>)}</div>
        {!orang.length && <Kosong>Tidak ada karyawan yang cocok.</Kosong>}</section>}
      <div className="gh-sebaris" style={{ marginTop: 16, justifyContent: "flex-end" }}><BackLink className="gh-btn" href="/hris/penggajian/pengaturan">Batal</BackLink><button className="gh-btn utama" disabled={sibuk || !f.nama.trim()}>{sibuk ? "Menyimpan…" : "Simpan"}</button></div>
      {modal && <ModalKomponen shift={shift} jenis={modal.jenis} awal={modal.ubah} cabang={cabang} tetap={tetap} tutup={() => setModal(null)} jalan={jalan} sibuk={sibuk} beres={(id) => { if (!modal.ubah) u({ komponen: [...f.komponen, { id, nominal: null, rate: null }] }); setModal(null); }} />}
      {toast}
    </form>
  );
}

function Kartu({ jenis, tetap, daftar, dipilih, pilih, nilai, buka }: { jenis: "tunjangan" | "potongan"; tetap: boolean; daftar: KomponenPilihan[]; dipilih: Map<string, SlipIsian["komponen"][number]>; pilih: (id: string) => void; nilai: (id: string, x: { nominal?: number | null; rate?: number | null }) => void; buka: (k: KomponenPilihan | null) => void }) {
  const [cari, setCari] = useState(""), [saring, setSaring] = useState<"semua" | "sistem" | "kustom">("semua"), q = cari.trim().toLowerCase(), judul = jenis === "tunjangan" ? "Pendapatan" : "Potongan";
  const semuaSistem = tetap ? SISTEM[jenis] : [], sistem = saring === "kustom" ? [] : semuaSistem.filter(([n]) => n.toLowerCase().includes(q)), kustom = saring === "sistem" ? [] : daftar.filter((k) => k.nama.toLowerCase().includes(q));
  const grup: [string, KomponenPilihan[]][] = [...TIPE_KOMPONEN.map((t): [string, KomponenPilihan[]] => [LABEL_TIPE[t], kustom.filter((k) => k.calculation_basis === "fixed" && k.tipe === t)]), ["Persentase Omzet", kustom.filter((k) => k.calculation_basis === "net_turnover")]];
  return (
    <section className={`gh-komp${jenis === "tunjangan" ? " g" : ""}`}>
      <header><i className={`ti ${jenis === "tunjangan" ? "ti-trending-up" : "ti-trending-down"}`} /><b>{judul}</b><span className="gh-pill">{semuaSistem.length + daftar.filter((k) => dipilih.has(k.id)).length} Komponen</span></header>
      <div className="alat"><input className="gh-in" type="search" placeholder={`Cari ${judul.toLowerCase()}`} aria-label={`Cari ${judul.toLowerCase()}`} value={cari} onChange={(e) => setCari(e.target.value)} />
        <div className="gh-chips">{([["semua", "Semua"], ["sistem", "Bawaan sistem"], ["kustom", "Kustom"]] as const).map(([k, l]) => <button key={k} type="button" className="gh-chip" aria-pressed={saring === k} onClick={() => setSaring(k)}>{l}</button>)}</div></div>
      <div style={{ padding: "0 15px 10px", maxHeight: 460, overflowY: "auto" }}>
        {sistem.length > 0 && <><h3 className="gh-judul" style={{ margin: "12px 0 2px" }}>BAWAAN SISTEM ({sistem.length})</h3>{sistem.map(([n, k]) => <div className="gh-item" key={n}><i className="ti ti-lock kunci" title="Selalu dihitung sistem" /><span className="nama">{n}<small>{k}</small></span><span className="gh-pill">Otomatis</span></div>)}</>}
        {grup.filter(([, d]) => d.length).map(([label, d]) => <div key={label}><h3 className="gh-judul" style={{ margin: "12px 0 2px" }}>{label.toUpperCase()} ({d.length})</h3>{d.map((k) => { const p = dipilih.get(k.id), omzet = k.calculation_basis === "net_turnover"; return (
          <div className="gh-item" key={k.id}><input type="checkbox" aria-label={`Pakai ${k.nama}`} checked={!!p} onChange={() => pilih(k.id)} />
            <span className="nama">{k.nama}<small>{omzet ? `${k.rate_percent}% omzet` : k.tipe === "manual" ? "Diketik di slip" : k.tipe === "output_berjenjang" ? "Tarif berjenjang" : perShift(k) ? "Nominal per shift" : `${rp(k.nominal)}${caraHadir(k) === "penuh" ? " bila hadir penuh" : ""}`}{k.kena_pajak && " · kena pajak"}{!k.is_active && " · nonaktif"}</small></span>
            {p && (omzet ? <Angka kecil label={`Persentase ${k.nama} di slip ini`} placeholder={String(k.rate_percent)} lebar={80} nilai={p.rate} ubah={(rate) => nilai(k.id, { rate })} /> : (k.tipe === "tetap" || k.tipe === "output" || (k.tipe === "kehadiran" && !perShift(k))) && <Angka kecil label={`Nominal ${k.nama} di slip ini`} placeholder={Number(k.nominal).toLocaleString("id-ID")} lebar={110} nilai={p.nominal} ubah={(nominal) => nilai(k.id, { nominal })} />)}
            <span className="gh-pill tipe" title={label}>{label}</span>{!omzet && <button type="button" className="gh-ikon" aria-label={`Detail ${k.nama}`} onClick={() => buka(k)}><i className="ti ti-chevron-right" /></button>}</div>); })}</div>)}
        {!sistem.length && !kustom.length && <Kosong>Tidak ada komponen.</Kosong>}
      </div>
      <button type="button" className="gh-tambah" onClick={() => buka(null)}><i className="ti ti-plus" /> Tambah {judul}</button>
    </section>
  );
}
