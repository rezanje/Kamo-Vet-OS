"use client";
import Link from "next/link";
import { Fragment, useMemo, useState } from "react";
import { namaFileAman } from "@/lib/dokumen";
import { STATUS_PTKP } from "@/lib/penggajian/pajak";
import { GAJI_POKOK_KOSONG } from "@/lib/penggajian/susun-slip";
import type { BarisTampil } from "@/lib/penggajian/tampilan";
import { createClient } from "@/lib/supabase/client";
import type { KaryawanSlip } from "./data";
import * as aksi from "./slip-actions";
import { Angka, Grup, Isi, Kosong, Modal, rp, Segmen, tgl, useAksi, YA_TIDAK } from "./ui";

/** `kelola` false = Finance: melihat dan membayar, tidak mengubah isi slip. */
type Konteks = { periode: string; khusus: boolean; kelola: boolean; runId?: string };
type Jalan = ReturnType<typeof useAksi>["jalan"];

export function KelompokSlip({ rows, terkunci, ...k }: Konteks & { rows: KaryawanSlip[]; terkunci: boolean }) {
  const { jalan, sibuk, toast } = useAksi();
  const [cari, setCari] = useState(""), [cabang, setCabang] = useState(""), [periksa, setPeriksa] = useState(false), [pilih, setPilih] = useState<Set<string>>(new Set()), [buka, setBuka] = useState<string | null>(null);
  const daftarCabang = useMemo(() => [...new Set(rows.map((r) => r.cabang).filter((x): x is string => !!x))].sort(), [rows]);
  const tampil = useMemo(() => { const q = cari.trim().toLowerCase(); return rows.filter((r) => (!q || `${r.nama} ${r.nik ?? ""} ${r.jabatan ?? ""} ${r.nomor}`.toLowerCase().includes(q)) && (!cabang || r.cabang === cabang) && (!periksa || r.hitung.peringatan?.length)); }, [rows, cari, cabang, periksa]);
  const terpilih = tampil.filter((r) => pilih.has(r.slipId)), semua = tampil.length > 0 && terpilih.length === tampil.length;
  const belum = terpilih.filter((r) => !r.dibayar), bayar = (r: KaryawanSlip[]) => `/hris/penggajian/rekap?periode=${k.periode}&pilih=${r.map((x) => x.employeeId).join(",")}`;
  const reset = (apa: "pengali" | "nominal") => {
    if (!confirm(apa === "pengali" ? `Kembalikan jumlah kehadiran ${belum.length} karyawan ke data absensi?` : `Buang nominal yang diketik di slip ${belum.length} karyawan dan pakai hitungan otomatis lagi? Komponen tipe Manual tidak berubah.`)) return;
    jalan(() => aksi.resetOtomatis({ periode: k.periode, employeeIds: belum.map((r) => r.employeeId), apa }));
  };
  const cetak = `/hris/penggajian/slip?periode=${k.periode}${k.runId ? `&run=${k.runId}` : ""}&karyawan=${terpilih.map((r) => r.employeeId).join(",")}`;
  return (
    <>
      <div className="gh-top">
        <input className="gh-in" type="search" style={{ width: 250 }} placeholder="Cari nama, NIK, jabatan" aria-label="Cari karyawan" value={cari} onChange={(e) => setCari(e.target.value)} />
        <select className="gh-in" style={{ width: 190 }} aria-label="Lokasi kantor" value={cabang} onChange={(e) => setCabang(e.target.value)}><option value="">Semua lokasi kantor</option>{daftarCabang.map((c) => <option key={c}>{c}</option>)}</select>
        {rows.some((r) => r.hitung.peringatan?.length) && <button type="button" className={`gh-chip`} aria-pressed={periksa} onClick={() => setPeriksa(!periksa)}>Perlu diperiksa</button>}
        {terpilih.length > 0 && <div className="gh-kanan"><span className="gh-pill c">{terpilih.length} dipilih</span>
          <a className="gh-btn kecil" href={cetak}><i className="ti ti-printer" /> Unduh slip</a>
          {belum.length > 0 && !k.khusus && <><Link className="gh-btn kecil hijau" href={bayar(belum)}><i className="ti ti-cash" /> Bayar {belum.length} karyawan</Link>{k.kelola && <><button type="button" className="gh-btn kecil" disabled={sibuk} onClick={() => reset("pengali")}><i className="ti ti-refresh" /> Reset pengali otomatis</button><button type="button" className="gh-btn kecil" disabled={sibuk} onClick={() => reset("nominal")}><i className="ti ti-restore" /> Reset nominal gaji</button></>}</>}
          {!terkunci && k.kelola && k.khusus && <button type="button" className="gh-btn kecil bahaya" disabled={sibuk} onClick={() => { if (confirm(`Keluarkan ${terpilih.length} karyawan dari slip ini?`)) jalan(() => aksi.hapusSlipKhusus(terpilih.map((r) => r.slipId)), () => setPilih(new Set())); }}><i className="ti ti-user-minus" /> Keluarkan dari slip</button>}
        </div>}
      </div>
      <div className="gh-kartu gh-gulir" style={{ padding: 0 }}>
        <table className="gh-tabel" style={{ minWidth: 760 }}>
          <thead><tr><th style={{ width: 40 }}><input type="checkbox" aria-label="Pilih semua" checked={semua} onChange={() => setPilih(semua ? new Set() : new Set(tampil.map((r) => r.slipId)))} /></th><th>Nama</th><th>Bank</th><th>Status Pembayaran</th><th className="ka">Total</th><th style={{ width: 44 }} /></tr></thead>
          <tbody>
            {tampil.map((r) => {
              const terbuka = buka === r.slipId, ubah = () => setBuka(terbuka ? null : r.slipId), blokir = r.hitung.peringatan?.some((p) => p.blokir);
              return (
                <Fragment key={r.slipId}>
                  <tr className={`gh-baris-kepala${terbuka ? " buka" : ""}`} onClick={(e) => { if (!(e.target as HTMLElement).closest("input, button, a")) ubah(); }}>
                    <td><input type="checkbox" aria-label={`Pilih ${r.nama}`} checked={pilih.has(r.slipId)} onChange={() => setPilih((p) => { const n = new Set(p); if (!n.delete(r.slipId)) n.add(r.slipId); return n; })} /></td>
                    <td><b style={{ fontWeight: 600 }}>{r.nama}</b><small>{[r.jabatan, r.cabang].filter(Boolean).join(" · ") || "—"}</small></td>
                    <td>{r.profil.bankRekening ? <>{r.profil.bankNama || "Bank"}<small>{r.profil.bankRekening}</small></> : <span className="gh-pill">Belum diisi</span>}</td>
                    <td>{r.dibayar || k.khusus ? <span className={`gh-pill ${r.dibayar ? "g" : "o"}`}>{r.dibayar ? "Sudah Bayar" : "Siap Bayar"}</span> : <Link className="gh-pill o" href={bayar([r])} title={`Bayar ${r.nama}`}>Siap Bayar <i className="ti ti-chevron-right" /></Link>}{!r.dibayar && blokir && <> <span className="gh-pill m">Perlu diperiksa</span></>}{!r.dibayar && r.hitung.peringatan?.some((p) => p.teks === GAJI_POKOK_KOSONG) && <> <span className="gh-pill m">Gaji kosong</span></>}</td>
                    <td className="ka"><b>{rp(r.slip.total)}</b>{r.slip.tunai > 0 && <small>tunai {rp(r.slip.tunai)}</small>}</td>
                    <td><button type="button" className="gh-ikon" aria-expanded={terbuka} aria-label={`Rincian ${r.nama}`} onClick={ubah}><i className={`ti ${terbuka ? "ti-chevron-up" : "ti-chevron-down"}`} /></button></td>
                  </tr>
                  {terbuka && <tr><td colSpan={6} style={{ background: "#fbfcfe" }}><Rincian r={r} k={k} terkunci={terkunci || r.dibayar || !k.kelola} jalan={jalan} sibuk={sibuk} /></td></tr>}
                </Fragment>
              );
            })}
            {!tampil.length && <tr><td colSpan={6}><Kosong>{rows.length ? "Tidak ada karyawan yang cocok." : "Belum ada karyawan di slip ini."}</Kosong></td></tr>}
          </tbody>
        </table>
      </div>
      {toast}
    </>
  );
}

type Dialog = { jenis: "ubah"; b: BarisTampil } | { jenis: "tambah"; tipe: "tunjangan" | "potongan" } | { jenis: "pecah" } | { jenis: "profil" };
function Rincian({ r, k, terkunci, jalan, sibuk }: { r: KaryawanSlip; k: Konteks; terkunci: boolean; jalan: Jalan; sibuk: boolean }) {
  const [dialog, setDialog] = useState<Dialog | null>(null), [catatan, setCatatan] = useState(r.catatan ?? "");
  const tutup = () => setDialog(null), h = r.hitung;
  const hapus = (b: BarisTampil) => { if (confirm(`Hapus ${b.nama}?`)) jalan(() => (k.khusus ? aksi.hapusBarisKhusus({ slipId: r.slipId, barisId: b.hapus! }) : aksi.hapusBaris({ periode: k.periode, employeeId: r.employeeId, barisId: b.hapus! }))); };
  const kolom = (judul: string, tipe: "tunjangan" | "potongan", baris: BarisTampil[], total: number) => (
    <section className={`gh-komp${tipe === "tunjangan" ? " g" : ""}`}>
      <header><i className={`ti ${tipe === "tunjangan" ? "ti-trending-up" : "ti-trending-down"}`} /><b>{judul}</b><span className="gh-pill">{baris.length} Komponen</span></header>
      {baris.map((b) => (
        <div className="gh-slipbaris" key={b.id}>
          <div className="nama">{b.nama} {b.diubah && <span className="gh-pill o">Diubah</span>}<small>{[b.tag, b.keterangan].filter(Boolean).join(" · ")}</small>{b.diubah && b.otomatis !== null && <small>Hitungan otomatis {rp(b.otomatis)}</small>}{b.catatan && <small>Catatan: {b.catatan}</small>}</div>
          <span className="nilai">{rp(b.nominal)}</span>
          {!terkunci && (b.hapus ? <button type="button" className="gh-ikon" aria-label={`Hapus ${b.nama}`} disabled={sibuk} onClick={() => hapus(b)}><i className="ti ti-trash" /></button>
            : b.kunci ? <button type="button" className="gh-ikon" aria-label={`Ubah ${b.nama}`} onClick={() => setDialog({ jenis: "ubah", b })}><i className="ti ti-pencil" /></button>
              : <i className="ti ti-lock" style={{ color: "#eab308", width: 26, textAlign: "center" }} title="Angka dari sistem, tidak bisa diubah di slip" />)}
        </div>
      ))}
      {!baris.length && <div className="gh-slipbaris" style={{ color: "#64748b" }}>Tidak ada {judul.toLowerCase()}</div>}
      <div className="gh-subtotal"><span>Subtotal {judul}</span><span>{rp(total)}</span></div>
      {!terkunci && <button type="button" className="gh-tambah" onClick={() => setDialog({ jenis: "tambah", tipe })}><i className="ti ti-plus" /> Tambah {judul}</button>}
    </section>
  );
  const unduh = (jenis: string) => `/hris/penggajian/unduh?periode=${k.periode}&jenis=${jenis}&format=xlsx&karyawan=${r.employeeId}${k.runId ? `&run=${k.runId}` : ""}`;
  return (
    <div className="gh-rinci">
      <div className="gh-top" style={{ marginBottom: 10 }}>
        <div><small>Nomor slip</small><b style={{ fontSize: 13 }}>{r.nomor}</b></div>{r.hadir && <div><small>Kehadiran</small><b style={{ fontSize: 13 }}>{r.hadir}</b></div>}
        <div className="gh-kanan">
          {h.prorata && <a className="gh-btn kecil" href={unduh("prorata")}><i className="ti ti-download" /> Perhitungan pro rata</a>}
          {h.pph && <a className="gh-btn kecil" href={unduh("pajak")}><i className="ti ti-download" /> Perhitungan pajak</a>}
          {k.kelola && <button type="button" className="gh-btn kecil" onClick={() => setDialog({ jenis: "profil" })}><i className="ti ti-id" /> Bank &amp; pajak</button>}
          {k.kelola && <Link className="gh-btn kecil" href={`/hris/karyawan/${r.employeeId}`}><i className="ti ti-user" /> Lihat Detail Karyawan</Link>}
          {!terkunci && <button type="button" className="gh-btn kecil" onClick={() => setDialog({ jenis: "pecah" })}><i className="ti ti-arrows-split" /> Pecah Slip Gaji</button>}
          <Link className="gh-btn kecil garis" href={`/hris/penggajian/slip?periode=${k.periode}&karyawan=${r.employeeId}${k.runId ? `&run=${k.runId}` : ""}`}><i className="ti ti-file-invoice" /> Lihat Slip</Link>
        </div>
      </div>
      {h.peringatan?.map((p) => <div key={p.teks} className={`gh-pesan${p.blokir ? " m" : ""}`}><i className="ti ti-alert-triangle" /> <span>{p.teks}{p.blokir && ". Slip belum bisa dibayar sampai ini dibereskan."}</span></div>)}
      {!!h.hariBelumLewat && !r.dibayar && <div className="gh-pesan"><i className="ti ti-calendar-time" /> <span>{h.hariBelumLewat} hari kerja belum lewat saat slip dihitung, jadi belum dihitung hadir atau tidak hadir. Generate ulang setelah periodenya selesai.</span></div>}
      {!!h.bolosPerShift && <div className="gh-pesan c"><i className="ti ti-info-circle" /> <span>{h.bolosPerShift} hari tidak hadir tidak kena potongan bolos, karena shift itu dibayar per kehadiran dan sudah tidak dibayar.</span></div>}
      <div className="gh-kolom">{kolom("Pendapatan", "tunjangan", r.slip.pendapatan, r.slip.totalPendapatan)}{kolom("Potongan", "potongan", r.slip.potongan, r.slip.totalPotongan)}</div>
      {!terkunci && !k.khusus && <p className="gh-bantu" style={{ margin: "10px 0" }}>Kasbon dipotong otomatis dari pengajuan yang disetujui. <Link href="/hris/pengajuan"><u>Tambah kasbon di menu Pengajuan</u></Link> supaya utangnya tercatat, lalu Generate ulang.</p>}
      {!!h.lembur?.rincian.length && (
        <details className="gh-kartu" style={{ padding: 13, margin: "12px 0" }}><summary style={{ cursor: "pointer", fontWeight: 600, fontSize: 13 }}>Detail lembur ({h.lembur.rincian.length} hari)</summary>
          <div className="gh-gulir"><table className="gh-tabel" style={{ marginTop: 8 }}><thead><tr><th>Tanggal</th><th>Pengaturan</th><th className="ka">Diajukan</th><th className="ka">Diakui</th><th className="ka">Upah sejam</th><th className="ka">Upah lembur</th></tr></thead>
            <tbody>{h.lembur.rincian.map((l) => <tr key={l.tanggal}><td>{tgl(l.tanggal)}{l.catatan && <small>{l.catatan}</small>}</td><td>{l.aturan ?? "—"}</td><td className="ka">{l.jam.toLocaleString("id-ID")} jam</td><td className="ka">{l.diakui.toLocaleString("id-ID")} jam</td><td className="ka">{rp(l.upahSejam)}</td><td className="ka">{rp(l.upah)}</td></tr>)}</tbody></table></div>
        </details>
      )}
      <div className="gh-thp"><div><span>Total Take Home Pay</span><b>{rp(r.slip.total)}</b></div>{r.slip.tunai > 0 && <div><span>Transfer</span>{rp(r.slip.transfer)}</div>}{r.slip.tunai > 0 && <div><span>Tunai</span>{rp(r.slip.tunai)}</div>}</div>
      <div className="gh-kolom">
        <div><Isi label="Catatan"><textarea className="gh-in" rows={3} maxLength={300} value={catatan} disabled={terkunci} placeholder="Catatan untuk slip ini" onChange={(e) => setCatatan(e.target.value)} /></Isi>
          {!terkunci && catatan.trim() !== (r.catatan ?? "") && <button type="button" className="gh-btn kecil" disabled={sibuk} onClick={() => jalan(() => aksi.simpanCatatan({ slipId: r.slipId, khusus: k.khusus, catatan }))}>Simpan catatan</button>}</div>
        <Lampiran r={r} khusus={k.khusus} kelola={k.kelola} jalan={jalan} sibuk={sibuk} />
      </div>
      {dialog?.jenis === "ubah" && <UbahKomponen b={dialog.b} sibuk={sibuk} tutup={tutup} simpan={(u) => jalan(() => (k.khusus ? aksi.ubahBarisKhusus({ slipId: r.slipId, barisId: dialog.b.kunci!, ...u }) : aksi.ubahBaris({ periode: k.periode, employeeId: r.employeeId, kunci: dialog.b.kunci!, ...u })), tutup)} />}
      {dialog?.jenis === "tambah" && <TambahManual tipe={dialog.tipe} sibuk={sibuk} tutup={tutup} simpan={(t) => jalan(() => (k.khusus ? aksi.tambahBarisKhusus({ slipId: r.slipId, ...t }) : aksi.tambahBaris({ periode: k.periode, employeeId: r.employeeId, ...t })), tutup)} />}
      {dialog?.jenis === "pecah" && <Pecah r={r} sibuk={sibuk} tutup={tutup} simpan={(tunai) => jalan(() => aksi.simpanTunai({ slipId: r.slipId, khusus: k.khusus, tunai }), tutup)} />}
      {dialog?.jenis === "profil" && <Profil r={r} sibuk={sibuk} tutup={tutup} simpan={(p) => jalan(() => aksi.simpanProfil(p), tutup)} />}
    </div>
  );
}

const Kaki = ({ tutup, sibuk, form, teks = "Simpan" }: { tutup: () => void; sibuk: boolean; form: string; teks?: string }) => <><button type="button" className="gh-btn" onClick={tutup}>Batal</button><button type="submit" form={form} className="gh-btn utama" disabled={sibuk}>{sibuk ? "Menyimpan…" : teks}</button></>;

function UbahKomponen({ b, sibuk, tutup, simpan }: { b: BarisTampil; sibuk: boolean; tutup: () => void; simpan: (u: { pengali: number | null; nominal: number | null; catatan: string | null }) => void }) {
  const [pengali, setPengali] = useState(b.pengali), [nominal, setNominal] = useState<number | null>(b.diubah || !b.ubahPengali ? b.nominal : null), [catatan, setCatatan] = useState(b.catatan ?? "");
  // Nominal sama dengan hitungan otomatis = bukan isian manual, supaya tetap ikut kalau sumbernya berubah.
  const kirim = () => simpan({ pengali: b.ubahPengali ? pengali : null, nominal: nominal !== null && (b.ubahPengali || b.diubah || nominal !== b.nominal) ? nominal : null, catatan: catatan || null });
  return (
    <Modal judul={b.nama} kecil="Ubah komponen" ikon="ti-pencil" tutup={tutup} kaki={<Kaki tutup={tutup} sibuk={sibuk} form="ubah-komponen" />}>
      <form id="ubah-komponen" onSubmit={(e) => { e.preventDefault(); kirim(); }}>
        {b.ubahPengali && <Isi label="Pengali" bantu={b.tarif !== null ? `Tarif saat ini ${rp(b.tarif)} per satuan. Nominal dihitung otomatis dari pengali.` : undefined}><Angka nilai={pengali} ubah={setPengali} /></Isi>}
        <Isi label={b.ubahPengali ? "Nominal khusus (opsional)" : "Nominal"} bantu={b.ubahPengali ? "Isi hanya kalau nominalnya bukan pengali × tarif." : b.otomatis !== null ? `Hitungan otomatis ${rp(b.otomatis)}. Kosongkan untuk memakainya lagi.` : "Kosongkan untuk memakai hitungan otomatis lagi."}><Angka nilai={nominal} ubah={setNominal} /></Isi>
        <Isi label="Catatan"><input className="gh-in" maxLength={300} value={catatan} onChange={(e) => setCatatan(e.target.value)} /></Isi>
      </form>
    </Modal>
  );
}
function TambahManual({ tipe, sibuk, tutup, simpan }: { tipe: "tunjangan" | "potongan"; sibuk: boolean; tutup: () => void; simpan: (t: { tipe: "tunjangan" | "potongan"; nama: string; nominal: number; kenaPajak: boolean; catatan: string | null }) => void }) {
  const [f, setF] = useState({ nama: "", nominal: null as number | null, kenaPajak: false, catatan: "" }), judul = tipe === "tunjangan" ? "Pendapatan" : "Potongan";
  return (
    <Modal judul={`Tambah ${judul}`} kecil="Hanya untuk slip ini" tutup={tutup} kaki={<Kaki tutup={tutup} sibuk={sibuk} form="tambah-manual" />}>
      <form id="tambah-manual" onSubmit={(e) => { e.preventDefault(); simpan({ tipe, ...f, nominal: f.nominal ?? 0, catatan: f.catatan || null }); }}>
        <Isi label="Nama" wajib><input className="gh-in" required maxLength={80} value={f.nama} onChange={(e) => setF({ ...f, nama: e.target.value })} /></Isi>
        <Isi label="Nominal" wajib><Angka nilai={f.nominal} min={1} ubah={(nominal) => setF({ ...f, nominal })} /></Isi>
        <Grup label={tipe === "tunjangan" ? "Kena pajak?" : "Mengurangi penghasilan kena pajak?"}><Segmen label="Kena pajak" nilai={f.kenaPajak} opsi={YA_TIDAK} ubah={(kenaPajak) => setF({ ...f, kenaPajak })} /></Grup>
        <Isi label="Catatan"><input className="gh-in" maxLength={300} value={f.catatan} onChange={(e) => setF({ ...f, catatan: e.target.value })} /></Isi>
      </form>
    </Modal>
  );
}
function Pecah({ r, sibuk, tutup, simpan }: { r: KaryawanSlip; sibuk: boolean; tutup: () => void; simpan: (tunai: number) => void }) {
  const [tunai, setTunai] = useState<number | null>(r.slip.tunai || null), n = tunai ?? 0, lebih = n > r.slip.total;
  return (
    <Modal judul="Pecah Slip Gaji" kecil={r.nama} ikon="ti-arrows-split" tutup={tutup} kaki={<Kaki tutup={tutup} sibuk={sibuk || lebih} form="pecah" />}>
      <form id="pecah" onSubmit={(e) => { e.preventDefault(); if (!lebih) simpan(n); }}>
        <p className="gh-sub">Bagi take home pay {rp(r.slip.total)} menjadi pembayaran tunai dan transfer. Jumlah totalnya tidak berubah.</p>
        <Isi label="Dibayar tunai" bantu="Kosongkan bila seluruhnya ditransfer."><Angka nilai={tunai} ubah={setTunai} /></Isi>
        {lebih ? <div className="gh-pesan m" role="alert"><i className="ti ti-alert-circle" /> Bagian tunai melebihi take home pay</div> : <div className="gh-pesan c">Ditransfer: <b>{rp(r.slip.total - n)}</b></div>}
      </form>
    </Modal>
  );
}
function Profil({ r, sibuk, tutup, simpan }: { r: KaryawanSlip; sibuk: boolean; tutup: () => void; simpan: (p: aksi.ProfilIsian) => void }) {
  const [f, setF] = useState(r.profil), u = (x: Partial<aksi.ProfilIsian>) => setF({ ...f, ...x });
  return (
    <Modal judul="Bank, pajak & BPJS" kecil={r.nama} ikon="ti-id" lebar tutup={tutup} kaki={<Kaki tutup={tutup} sibuk={sibuk} form="profil-payroll" />}>
      <form id="profil-payroll" onSubmit={(e) => { e.preventDefault(); simpan(f); }}>
        <h3 className="gh-judul">REKENING PENERIMA</h3>
        <div className="gh-dua"><Isi label="Bank"><input className="gh-in" maxLength={60} value={f.bankNama} onChange={(e) => u({ bankNama: e.target.value })} /></Isi><Isi label="Nomor rekening"><input className="gh-in" inputMode="numeric" maxLength={40} value={f.bankRekening} onChange={(e) => u({ bankRekening: e.target.value })} /></Isi></div>
        <Isi label="Atas nama"><input className="gh-in" maxLength={100} value={f.bankAtasNama} onChange={(e) => u({ bankAtasNama: e.target.value })} /></Isi>
        <h3 className="gh-judul">PAJAK &amp; BPJS</h3>
        <div className="gh-dua">
          <Isi label="Status PTKP"><select className="gh-in" value={f.ptkp} onChange={(e) => u({ ptkp: e.target.value })}><option value="">Belum diisi</option>{STATUS_PTKP.map((s) => <option key={s}>{s}</option>)}</select></Isi>
          <Isi label="Tanggal berhenti kerja" bantu="Dipakai bila Pro Rata aktif."><input className="gh-in" type="date" value={f.tglBerhenti ?? ""} onChange={(e) => u({ tglBerhenti: e.target.value || null })} /></Isi>
          {([["luarNegeri", "Wajib pajak luar negeri (PPh 26)?"], ["kesehatan", "Ikut BPJS Kesehatan?"], ["ketenagakerjaan", "Ikut BPJS Ketenagakerjaan?"], ["pensiun", "Ikut Jaminan Pensiun?"]] as const).map(([k, l]) => <Grup key={k} label={l}><Segmen label={l} nilai={f[k]} opsi={YA_TIDAK} ubah={(v) => u({ [k]: v })} /></Grup>)}
        </div>
      </form>
    </Modal>
  );
}
function Lampiran({ r, khusus, kelola, jalan, sibuk }: { r: KaryawanSlip; khusus: boolean; kelola: boolean; jalan: Jalan; sibuk: boolean }) {
  const [atas, setAtas] = useState(false);
  const unggah = (files: FileList | null) => {
    const f = files?.[0]; if (!f) return;
    jalan(async () => {
      if (f.size > 10_485_760) return { ok: false, pesan: "Ukuran berkas maksimal 10 MB" };
      if (!f.size) return { ok: false, pesan: "Berkas kosong" };
      const nama = namaFileAman(f.name), path = `${r.slipId}/${Date.now()}-${nama}`;
      const { error } = await createClient().storage.from("payroll-lampiran").upload(path, f);
      if (error) return { ok: false, pesan: "Berkas belum terunggah. Coba lagi" };
      return aksi.catatLampiran({ slipId: r.slipId, khusus, path, nama: f.name.slice(0, 160), ukuran: f.size });
    });
  };
  return (
    <div><span className="gh-label">Lampiran</span>
      {kelola ? <label className={`gh-taruh${atas ? " atas" : ""}`} onDragOver={(e) => { e.preventDefault(); setAtas(true); }} onDragLeave={() => setAtas(false)} onDrop={(e) => { e.preventDefault(); setAtas(false); if (!sibuk) unggah(e.dataTransfer.files); }}>
        <i className="ti ti-cloud-upload" /> Tarik berkas ke sini atau klik untuk memilih<br />Maksimal 10 MB<input type="file" hidden disabled={sibuk} onChange={(e) => { unggah(e.target.files); e.target.value = ""; }} />
      </label> : !r.lampiran.length && <p className="gh-bantu">Tidak ada lampiran.</p>}
      {r.lampiran.map((l) => <div className="gh-item" key={l.id}><i className="ti ti-paperclip" /><span className="nama">{l.nama}<small>{(l.ukuran / 1024).toLocaleString("id-ID", { maximumFractionDigits: 0 })} KB</small></span>
        <button type="button" className="gh-ikon" aria-label={`Unduh ${l.nama}`} disabled={sibuk} onClick={() => jalan(() => aksi.tautanLampiran(l.id), (h) => { if (h.id) window.location.assign(h.id); })}><i className="ti ti-download" /></button>
        {kelola && <button type="button" className="gh-ikon" aria-label={`Hapus ${l.nama}`} disabled={sibuk} onClick={() => { if (confirm(`Hapus lampiran ${l.nama}?`)) jalan(() => aksi.hapusLampiran(l.id)); }}><i className="ti ti-trash" /></button>}</div>)}
    </div>
  );
}
