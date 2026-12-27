"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import { geserPeriode } from "@/lib/penggajian/tanggal";
import { hitungPenggajian } from "./actions";
import type { Grup } from "./data";
import { Import } from "./Import";
import { buatRun } from "./slip-actions";
import { Isi, Kosong, Menu, Modal, rp, tgl, useAksi } from "./ui";

const dasar = (p: string) => new Date(`${p}-01T00:00:00Z`);
const namaBulan = (p: string, bulan: "long" | "short" = "long") => dasar(p).toLocaleDateString("id-ID", { timeZone: "UTC", month: bulan });
const ke = (p: string) => `/hris/penggajian?periode=${p}`;
const SARING = [["departemen", "Struktur Organisasi"], ["jabatan", "Jabatan"], ["cabang", "Lokasi Kantor"]] as const;
type Urut = "nama" | "awal" | "orang" | "siap" | "sudah" | "total";

export function Dashboard({ periode, iniBulan, grup, sudahDibuat, terkunci, slipTidakTetap }: { periode: string; iniBulan: string; grup: Grup[]; sudahDibuat: boolean; terkunci: boolean; slipTidakTetap: { id: string; nama: string }[] }) {
  const router = useRouter();
  const [cari, setCari] = useState(""), [saring, setSaring] = useState({ departemen: "", jabatan: "", cabang: "", aktif: "Semua" }), [bukaSaring, setBukaSaring] = useState(false);
  const [urut, setUrut] = useState<{ k: Urut; naik: boolean } | null>(null), [dialog, setDialog] = useState<"slip" | "import" | null>(null);
  const refSaring = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!bukaSaring) return;
    const luar = (e: MouseEvent) => { if (!refSaring.current?.contains(e.target as Node)) setBukaSaring(false); };
    document.addEventListener("mousedown", luar); return () => document.removeEventListener("mousedown", luar);
  }, [bukaSaring]);
  const opsi = useMemo(() => Object.fromEntries(SARING.map(([k]) => [k, [...new Set(grup.flatMap((g) => g.orang.map((o) => o[k])).filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b, "id-ID"))])), [grup]);
  const rows = useMemo(() => {
    const q = cari.trim().toLowerCase(), adaSaring = SARING.some(([k]) => saring[k]) || saring.aktif !== "Semua";
    const out = grup.map((g) => {
      const cocok = !q || g.nama.toLowerCase().includes(q);
      const orang = g.orang.filter((o) => SARING.every(([k]) => !saring[k] || o[k] === saring[k]) && (saring.aktif === "Semua" || o.aktif === (saring.aktif === "Aktif")) && (cocok || o.nama.toLowerCase().includes(q)));
      return { ...g, jumlah: orang.length, siap: orang.filter((o) => o.status === "siap").length, sudah: orang.filter((o) => o.status === "dibayar").length, belum: orang.filter((o) => o.status === "belum").length,
        total: orang.reduce((a, o) => a + o.total, 0), perhatian: orang.filter((o) => o.perhatian).length, orang, cocok };
    }).filter((g) => g.jumlah > 0 || (g.cocok && !adaSaring));
    if (urut) { const nilai = (g: (typeof out)[number]) => ({ nama: g.nama, awal: g.awal, orang: g.jumlah, siap: g.siap, sudah: g.sudah, total: g.total })[urut.k];
      out.sort((a, b) => { const x = nilai(a), y = nilai(b); return (typeof x === "string" ? x.localeCompare(String(y), "id-ID") : x - Number(y)) * (urut.naik ? 1 : -1); }); }
    return out;
  }, [grup, cari, saring, urut]);
  const jumlahSlip = rows.reduce((a, g) => a + g.siap + g.sudah, 0), jumlahOrang = new Set(rows.flatMap((g) => g.orang.map((o) => o.id))).size;
  const aktifSaring = SARING.filter(([k]) => saring[k]).length + (saring.aktif === "Semua" ? 0 : 1);
  const kepala = (k: Urut, children: string, kanan?: boolean) => (
    <th className={kanan ? "ka" : undefined} aria-sort={urut?.k === k ? (urut.naik ? "ascending" : "descending") : "none"}><button type="button" onClick={() => setUrut((u) => ({ k, naik: u?.k === k ? !u.naik : true }))}>{children} <i className={`ti ${urut?.k === k ? (urut.naik ? "ti-sort-ascending" : "ti-sort-descending") : "ti-arrows-sort"}`} /></button></th>
  );
  // Jalur enam bulan berakhir di bulan terpilih atau bulan ini, mana yang lebih dekat.
  const akhir = periode <= iniBulan && periode > geserPeriode(iniBulan, -6) ? iniBulan : periode;
  const ekspor = (jenis: string, format: string) => `/hris/penggajian/unduh?periode=${periode}&jenis=${jenis}&format=${format}`;

  return (
    <>
      <div className="gh-top"><h1>Payroll</h1>
        <div className="gh-kanan">
          <Menu label="Panduan" ikon="ti-help-circle"><div style={{ width: 330, padding: "8px 10px", fontSize: 12.5, lineHeight: 1.6 }}><b>Urutan kerja tiap bulan</b><ol style={{ margin: "6px 0 0 18px", listStyle: "decimal" }}><li>Atur Slip Gaji: komponen dan karyawan per slip.</li><li>Generate Payroll untuk bulan ini.</li><li>Buka kelompok slip, periksa dan isi komponen manual.</li><li>Rekap &amp; Pembayaran: pilih rekening lalu sahkan. Setelah itu slip terkunci.</li><li>THR/bonus dibuat lewat Tambah Slip Tidak Tetap.</li></ol></div></Menu>
          <button type="button" className="gh-btn utama" onClick={() => setDialog("slip")}><i className="ti ti-plus" /> Tambah Slip Tidak Tetap</button>
          <button type="button" className="gh-btn" onClick={() => setDialog("import")} disabled={!sudahDibuat || terkunci} title={terkunci ? "Slip bulan ini sudah dibayar" : sudahDibuat ? undefined : "Generate Payroll dulu"}><i className="ti ti-upload" /> Import</button>
          <Menu label="Ekspor" ikon="ti-download">
            <a href={ekspor("gaji", "xlsx")}><i className="ti ti-file-spreadsheet" /> XLSX (bisa di-import lagi)</a><a href={ekspor("gaji", "csv")}><i className="ti ti-file-text" /> CSV ringkasan</a>
          </Menu>
        </div>
      </div>
      <div className="gh-top">
        <div style={{ position: "relative" }} ref={refSaring}>
          <button type="button" className={`gh-btn${bukaSaring || aktifSaring ? " garis" : ""}`} aria-expanded={bukaSaring} onClick={() => setBukaSaring(!bukaSaring)}><i className="ti ti-filter" /> Filter{aktifSaring > 0 && ` (${aktifSaring})`}</button>
          {bukaSaring && <div className="gh-saring">
            {SARING.map(([k, label]) => <Isi key={k} label={label}><select className="gh-in" value={saring[k]} onChange={(e) => setSaring({ ...saring, [k]: e.target.value })}><option value="">Semua</option>{opsi[k].map((x) => <option key={x}>{x}</option>)}</select></Isi>)}
            <Isi label="Golongan" bantu="Data golongan belum ada di data karyawan."><select className="gh-in" disabled><option>Pilih Golongan</option></select></Isi>
            <Isi label="Status Keaktifan"><select className="gh-in" value={saring.aktif} onChange={(e) => setSaring({ ...saring, aktif: e.target.value })}><option>Semua</option><option>Aktif</option><option>Nonaktif</option></select></Isi>
            {aktifSaring > 0 && <button type="button" className="gh-btn kecil" style={{ marginBottom: 12 }} onClick={() => setSaring({ departemen: "", jabatan: "", cabang: "", aktif: "Semua" })}>Hapus filter</button>}
          </div>}
        </div>
        <div className="gh-kanan">
          <form action={hitungPenggajian} onSubmit={(e) => { if (sudahDibuat && !confirm(`Hitung ulang semua slip ${namaBulan(periode)} dari absensi dan pengaturan terbaru? Isian manual tetap dipakai.`)) e.preventDefault(); }}>
            <input type="hidden" name="periode" value={periode} /><input type="hidden" name="layar" value="dashboard" />
            <SubmitButton className="gh-btn garis" icon="ti-bolt" pendingText="Memperbarui slip…" disabled={terkunci}>Generate Payroll</SubmitButton>
          </form>
          <Link className="gh-btn garis" href="/hris/penggajian/pengaturan"><i className="ti ti-settings" /> Atur Slip Gaji</Link>
          <Link className="gh-btn" href={`/hris/penggajian/rekap?periode=${periode}`}><i className="ti ti-cash" /> Rekap &amp; Pembayaran</Link>
          <input className="gh-in" style={{ width: 190 }} type="search" placeholder="Cari" aria-label="Cari slip atau karyawan" value={cari} onChange={(e) => setCari(e.target.value)} />
        </div>
      </div>

      <nav className="gh-bulan" aria-label="Pilih bulan">
        <Link className="panah" href={ke(geserPeriode(periode, -6))} aria-label="Mundur 6 bulan"><i className="ti ti-player-track-prev" /></Link>
        <div className="jalur">{Array.from({ length: 6 }, (_, i) => geserPeriode(akhir, i - 5)).map((p) => <Link key={p} href={ke(p)} aria-current={p === periode ? "date" : undefined} className={p > iniBulan ? "nanti" : undefined}><b>{namaBulan(p)}</b>{p.slice(0, 4)}</Link>)}</div>
        <Link className="panah" href={ke(geserPeriode(periode, 6))} aria-label="Maju 6 bulan"><i className="ti ti-player-track-next" /></Link>
      </nav>
      <div className="gh-top"><div className="gh-kanan">
        <Link className="gh-btn" href={ke(iniBulan)}>Bulan Ini</Link>
        <select className="gh-in" style={{ width: 140 }} aria-label="Bulan" value={periode.slice(5)} onChange={(e) => router.push(ke(`${periode.slice(0, 4)}-${e.target.value}`))}>{Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0")).map((m) => <option key={m} value={m}>{namaBulan(`2026-${m}`)}</option>)}</select>
        <Link className="gh-btn utama" href={ke(geserPeriode(periode, -1))} aria-label="Bulan sebelumnya"><i className="ti ti-caret-left" /></Link>
        <Link className="gh-btn utama" href={ke(geserPeriode(periode, 1))} aria-label="Bulan berikutnya"><i className="ti ti-caret-right" /></Link>
      </div></div>

      <div className="gh-tiga">
        <div className="k"><i className="ti ti-calendar" /><div><span>Periode</span><b>{namaBulan(periode, "short")} {periode.slice(0, 4)}</b></div></div>
        <div className="u"><i className="ti ti-file-text" /><div><span>Total Slip</span><b>{jumlahSlip}</b></div></div>
        <div className="h"><i className="ti ti-users" /><div><span>Total Karyawan</span><b>{jumlahOrang}</b></div></div>
      </div>

      <div className="gh-kartu gh-gulir" style={{ padding: 0 }}>
        <table className="gh-tabel" style={{ minWidth: 820 }}>
          <thead><tr><th style={{ width: 54 }}>No.</th>{kepala("nama", "Slip")}{kepala("awal", "Periode")}{kepala("orang", "Karyawan")}{kepala("siap", "Siap Bayar")}{kepala("sudah", "Sudah Bayar")}{kepala("total", "Total", true)}</tr></thead>
          <tbody>
            {rows.map((g, i) => (
              <tr key={g.kunci} className={g.href ? "gh-baris-kepala" : undefined} onClick={g.href ? (e) => { if (!(e.target as HTMLElement).closest("a")) router.push(g.href); } : undefined}>
                <td>{i + 1}</td>
                <td>{g.href ? <Link href={g.href} style={{ fontWeight: 600, color: "#0891b2" }}>{g.nama}</Link> : <b style={{ fontWeight: 600 }}>{g.nama}</b>}
                  <small>{g.jenis === "tetap" ? "Tetap" : "Tidak tetap"}{g.belum > 0 && ` · ${g.belum} belum di-generate`}</small>
                  {g.perhatian > 0 && <span className="gh-pill m"><i className="ti ti-alert-triangle" /> {g.perhatian} perlu diperiksa</span>}</td>
                <td>{tgl(g.awal)} – {tgl(g.akhir)}</td><td>{g.jumlah}</td>
                <td><span className={`gh-pill${g.siap ? " o" : ""}`}>{g.siap}</span></td><td><span className={`gh-pill${g.sudah ? " g" : ""}`}>{g.sudah}</span></td>
                <td className="ka">{g.belum && !g.total ? "—" : rp(g.total)}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={7}><Kosong>{cari || aktifSaring ? "Tidak ada slip yang cocok dengan pencarian atau filter." : "Belum ada slip di bulan ini. Tekan Generate Payroll untuk membuatnya."}</Kosong></td></tr>}
          </tbody>
        </table>
      </div>
      {dialog === "slip" && <DialogSlip slip={slipTidakTetap} periode={periode} tutup={() => setDialog(null)} />}
      {dialog === "import" && <Import periode={periode} ekspor={ekspor("gaji", "xlsx")} tutup={() => setDialog(null)} />}
    </>
  );
}

function DialogSlip({ slip, periode, tutup }: { slip: { id: string; nama: string }[]; periode: string; tutup: () => void }) {
  const router = useRouter(), { jalan, sibuk, toast } = useAksi();
  const [f, setF] = useState({ templateId: "", awal: "", akhir: "" });
  const salah = f.awal && f.akhir && f.akhir < f.awal ? "Akhir periode tidak boleh sebelum awal periode" : "";
  return (
    <Modal judul="Tambah Slip Tidak Tetap" tutup={tutup} kaki={<><button type="button" className="gh-btn" onClick={tutup}>Batal</button>
      <button type="submit" form="slip-khusus" className="gh-btn utama" disabled={sibuk || !f.templateId || !f.awal || !f.akhir || !!salah}>{sibuk ? "Menyimpan…" : "Simpan"}</button></>}>
      <form id="slip-khusus" onSubmit={(e) => { e.preventDefault(); jalan(() => buatRun(f), (h) => router.push(`/hris/penggajian/khusus/${h.id}?info=${encodeURIComponent(h.pesan)}`)); }}>
        <Isi label="Nama Slip Tidak Tetap" wajib bantu={slip.length ? undefined : <>Belum ada slip tidak tetap. <Link href="/hris/penggajian/pengaturan/slip?tipe=tidak_tetap"><u>Buat dulu di Atur Slip Gaji</u></Link>.</>}>
          <select className="gh-in" required value={f.templateId} onChange={(e) => setF({ ...f, templateId: e.target.value })}><option value="">Pilih slip</option>{slip.map((s) => <option key={s.id} value={s.id}>{s.nama}</option>)}</select>
        </Isi>
        <div className="gh-dua">
          <Isi label="Awal Periode" wajib><input className="gh-in" type="date" required value={f.awal} onChange={(e) => setF({ ...f, awal: e.target.value })} /></Isi>
          <Isi label="Akhir Periode" wajib><input className="gh-in" type="date" required value={f.akhir} onChange={(e) => setF({ ...f, akhir: e.target.value })} /></Isi>
        </div>
        {salah && <div className="gh-pesan m" role="alert"><i className="ti ti-alert-circle" /> {salah}</div>}
        <span className="gh-bantu">Slip masuk ke bulan akhir periode{f.akhir && f.akhir.slice(0, 7) !== periode ? `, yaitu ${namaBulan(f.akhir.slice(0, 7))} ${f.akhir.slice(0, 4)}` : ""}. Masa kerja THR dihitung sampai akhir periode.</span>
      </form>
      {toast}
    </Modal>
  );
}
