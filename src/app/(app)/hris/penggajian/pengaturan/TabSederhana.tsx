"use client";
import { useState } from "react";
import { SATUAN_BULAT, type ConfigCuti, type ConfigPajak, type ConfigPembulatan, type ConfigPesangon } from "@/lib/penggajian/config";
import { hitungPesangon } from "@/lib/penggajian/pesangon";
import { bulatkan } from "@/lib/penggajian/bpjs";
import { Angka, Grup, Isi, Radio, rp, Segmen, Tanya, YA_TIDAK } from "../ui";
import { PilihAkun, useConfig, type Akun, type Orang } from "./bersama";
import { BASIS_UPAH } from "./TabThr";

export function TabCuti({ awal }: { awal: ConfigCuti | null }) {
  const { c, ubah, kaki } = useConfig("tunjangan_cuti", awal);
  return <>
    <Grup label="Aktifkan tunjangan cuti untuk karyawan?"><Segmen label="Tunjangan cuti" nilai={c.aktif} opsi={YA_TIDAK} ubah={(aktif) => ubah({ aktif })} /></Grup>
    {c.aktif && <>
      <Grup label="Mulai tunjangan cuti" bantu="Arti dan isian lanjutan “Tanggal Sama” di GajiHub belum terverifikasi, jadi belum bisa dipilih."><Radio label="Mulai tunjangan cuti" nilai="bergabung" opsi={[["bergabung", "Sesuai Tanggal Bergabung Karyawan"], ["sama", "Tanggal Sama untuk Semua Karyawan (belum terverifikasi)", undefined, true]]} ubah={() => {}} /></Grup>
      <Isi label="Masa kerja minimal" bantu="Isian tambahan KAMO, tidak terlihat di GajiHub. Dihitung dari tanggal bergabung sampai akhir periode slip."><div className="gh-sebaris"><Angka label="Masa kerja minimal" nilai={c.minBulan} lebar={110} ubah={(n) => ubah({ minBulan: n ?? 0 })} /> Bulan</div></Isi>
      <Grup label="Berapa besar tunjangan cuti untuk tiap karyawan?"><div className="gh-sebaris"><Angka label="Pengali" nilai={c.pengali} lebar={110} ubah={(n) => ubah({ pengali: n ?? 0 })} /> kali <select className="gh-in" aria-label="Basis" style={{ width: 270 }} value={c.basis} onChange={(e) => ubah({ basis: e.target.value as ConfigCuti["basis"] })}>{BASIS_UPAH.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div></Grup>
      <Grup label="Apakah tunjangan cuti kena pajak?"><Segmen label="Tunjangan cuti kena pajak" nilai={c.kenaPajak} opsi={YA_TIDAK} ubah={(kenaPajak) => ubah({ kenaPajak })} /></Grup>
      {c.kenaPajak && <Isi label="Apa kategori pajak tunjangan cuti?" bantu="Baru satu pilihan yang terlihat di referensi. Belum memengaruhi hitungan: tunjangan ditambahkan ke penghasilan bruto bulan itu."><select className="gh-in" style={{ maxWidth: 380 }} disabled><option>Honorarium dan Imbalan Lainnya Sejenis</option></select></Isi>}
      <div className="gh-pesan c"><i className="ti ti-info-circle" /> <span>Tunjangan dibayar lewat Tambah Slip Tidak Tetap dengan slip berisi otomatis Tunjangan Cuti. Sistem belum menahan pembayaran kedua di tahun yang sama, jadi cek dulu sebelum membuat slip baru.</span></div>
    </>}{kaki}</>;
}
export function TabPajak({ awal, akun, tanpaPtkp }: { awal: ConfigPajak | null; akun: Akun[]; tanpaPtkp: string[] }) {
  const { c, ubah, kaki } = useConfig("pajak", awal);
  return <>
    <div className="gh-isi" role="group" aria-label="Aktifkan pajak PPh 21/26"><span className="gh-label">Aktifkan pajak PPh 21/26? <Tanya teks="Jika pajak PPh diaktifkan, maka pada slip gaji akan secara otomatis dihitungkan komponen pajaknya." /></span><Segmen label="PPh 21/26" nilai={c.aktif} opsi={YA_TIDAK} ubah={(aktif) => ubah({ aktif })} /></div>
    {c.aktif && <>
      <Isi label="Akun utang PPh 21" wajib bantu="PPh yang dipotong dicatat sebagai utang sampai disetor."><PilihAkun label="Akun utang PPh 21" nilai={c.akunUtang} akun={akun.filter((a) => a.code.startsWith("3"))} ubah={(akunUtang) => ubah({ akunUtang })} /></Isi>
      <div className="gh-pesan c"><i className="ti ti-info-circle" /> <div>Cara hitung yang dipakai<ul><li>Januari–November: tarif efektif bulanan (TER) PP 58/2023 dari penghasilan bruto dan status PTKP.</li><li>Desember atau bulan berhenti: harus dihitung ulang setahun. Nominalnya diisi manual di slip, dan gaji tidak bisa dibayar sebelum diisi.</li><li>Metode Gross: pajak dipotong dari gaji karyawan. Metode Gross Up dan Nett yang ada di GajiHub belum didukung.</li></ul></div></div>
      {tanpaPtkp.length > 0 && <div className="gh-pesan"><i className="ti ti-alert-triangle" /> <span>{tanpaPtkp.length} karyawan belum punya status PTKP: {tanpaPtkp.slice(0, 8).join(", ")}{tanpaPtkp.length > 8 && ", dan lainnya"}. Isi lewat tombol “Bank &amp; pajak” di rincian slip.</span></div>}
    </>}{kaki}</>;
}
const JENIS_BULAT = [["atas", "Pembulatan ke Atas"], ["bawah", "Pembulatan ke Bawah"], ["terdekat", "Pembulatan ke Terdekat"]] as const;
export function TabPembulatan({ awal }: { awal: ConfigPembulatan | null }) {
  const { c, ubah, kaki } = useConfig("pembulatan", awal), [sembunyi, setSembunyi] = useState(false), mati = !c.aktif;
  return <>
    <div className="gh-isi" role="group" aria-label="Aktifkan pembulatan THP"><span className="gh-label">Aktifkan pembulatan THP {mati && <button type="button" className="gh-btn kecil" style={{ marginLeft: 6 }} onClick={() => setSembunyi(!sembunyi)}><i className={`ti ${sembunyi ? "ti-eye" : "ti-eye-off"}`} /> {sembunyi ? "Tampilkan pengaturan" : "Sembunyikan pengaturan jika tidak aktif"}</button>}</span><Segmen label="Pembulatan THP" nilai={c.aktif} opsi={YA_TIDAK} ubah={(aktif) => ubah({ aktif })} /></div>
    {!(mati && sembunyi) && <div style={{ maxWidth: 520 }}>
      <Isi label="Jenis periode pembulatan THP"><select className="gh-in" disabled={mati} value={c.periode} onChange={(e) => ubah({ periode: e.target.value as ConfigPembulatan["periode"] })}><option value="semua">Selalu diterapkan di setiap periode penggajian</option><option value="tetap">Hanya slip tetap (gaji bulanan)</option><option value="tidak_tetap">Hanya slip tidak tetap (THR/bonus)</option></select></Isi>
      <Isi label="Satuan pembulatan"><select className="gh-in" disabled={mati} value={c.satuan} onChange={(e) => ubah({ satuan: Number(e.target.value) })}>{SATUAN_BULAT.map((n) => <option key={n} value={n}>{n.toLocaleString("id-ID")}</option>)}</select></Isi>
      <Isi label="Jenis Pembulatan"><select className="gh-in" disabled={mati} value={c.jenis} onChange={(e) => ubah({ jenis: e.target.value as ConfigPembulatan["jenis"] })}>{JENIS_BULAT.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Isi>
      <span className="gh-bantu">Contoh: {rp(4_321_987)} menjadi {rp(bulatkan(4_321_987, c.jenis, c.satuan))}. Selisihnya tampil sebagai baris Pembulatan di slip.</span>
    </div>}{kaki}</>;
}
const PESANGON = [["up", "Apakah menggunakan Uang Pesangon (UP)?", ""], ["upmk", "Apakah menggunakan Uang Penghargaan Masa Kerja (UPMK)?", ""], ["uph", "Uang Pengganti Hak (UPH)", "Sisa cuti yang belum diambil dan hak lain sesuai perjanjian kerja."], ["pkwt", "Kompensasi PKWT", ""]] as const;
export function TabPesangon({ awal, orang }: { awal: ConfigPesangon | null; orang: Orang[] }) {
  const { c, ubah, kaki } = useConfig("pesangon", awal);
  const [f, setF] = useState({ masuk: "", berhenti: "", upah: 0, pengaliUp: 1, pengaliUpmk: 1, sisaCuti: 0, hariKerjaSebulan: 25, hakLain: 0, pkwt: false }), u = (x: Partial<typeof f>) => setF({ ...f, ...x });
  const h = f.masuk && f.berhenti && f.berhenti >= f.masuk && f.upah > 0 && f.hariKerjaSebulan > 0 ? hitungPesangon({ config: c, ...f }) : null;
  return <>
    {PESANGON.map(([k, l, t]) => <div key={k} className="gh-isi" role="group" aria-label={l} style={{ marginBottom: 20 }}><span className="gh-label">{l} {t && <Tanya teks={t} />}</span><Segmen label={l} nilai={c[k]} opsi={YA_TIDAK} ubah={(v) => ubah({ [k]: v })} /></div>)}
    {kaki}
    {Object.values(c).some(Boolean) && <section className="gh-kartu" style={{ marginTop: 22, maxWidth: 760 }}><h2>Simulasi hak karyawan berhenti</h2>
      <p className="gh-sub">Hanya alat hitung: tidak membuat slip dan tidak menyimpan apa pun. Tabel masa kerja memakai PP 35/2021. Pengali bergantung alasan berhenti dan dipengaruhi UU 27/2026, jadi isi sendiri setelah dicek.</p>
      <div className="gh-dua">
        <Isi label="Isi tanggal masuk dari karyawan"><select className="gh-in" value="" onChange={(e) => { const o = orang.find((x) => x.id === e.target.value); if (o?.masuk) u({ masuk: o.masuk }); }}><option value="">Pilih karyawan (opsional)</option>{orang.filter((o) => o.masuk).map((o) => <option key={o.id} value={o.id}>{o.nama}</option>)}</select></Isi>
        <Grup label="Status kontrak"><Segmen label="Status kontrak" nilai={f.pkwt} opsi={[[false, "Tetap"], [true, "Kontrak (PKWT)"]] as const} ubah={(pkwt) => u({ pkwt })} /></Grup>
        <Isi label="Tanggal masuk"><input type="date" className="gh-in" value={f.masuk} onChange={(e) => u({ masuk: e.target.value })} /></Isi><Isi label="Tanggal berhenti"><input type="date" className="gh-in" value={f.berhenti} onChange={(e) => u({ berhenti: e.target.value })} /></Isi>
        <Isi label="Upah sebulan (gaji pokok + tunjangan tetap)"><Angka nilai={f.upah || null} ubah={(n) => u({ upah: n ?? 0 })} /></Isi>
        {!f.pkwt && <Isi label="Pengali UP"><Angka nilai={f.pengaliUp} ubah={(n) => u({ pengaliUp: n ?? 0 })} /></Isi>}{!f.pkwt && <Isi label="Pengali UPMK"><Angka nilai={f.pengaliUpmk} ubah={(n) => u({ pengaliUpmk: n ?? 0 })} /></Isi>}
        {c.uph && <><Isi label="Sisa cuti (hari)"><Angka nilai={f.sisaCuti} ubah={(n) => u({ sisaCuti: n ?? 0 })} /></Isi><Isi label="Hari kerja sebulan"><Angka nilai={f.hariKerjaSebulan} ubah={(n) => u({ hariKerjaSebulan: n ?? 0 })} /></Isi><Isi label="Hak lain"><Angka nilai={f.hakLain} ubah={(n) => u({ hakLain: n ?? 0 })} /></Isi></>}
      </div>
      {h ? <table className="gh-tabel"><tbody><tr><td>Masa kerja</td><td className="ka">{Math.floor(h.bulan / 12)} tahun {h.bulan % 12} bulan</td></tr>{([["Uang Pesangon", h.up], ["Uang Penghargaan Masa Kerja", h.upmk], ["Uang Pengganti Hak", h.uph], ["Kompensasi PKWT", h.pkwt], ["Total", h.total]] as const).map(([l, n]) => <tr key={l}><td>{l === "Total" ? <b>{l}</b> : l}</td><td className="ka">{l === "Total" ? <b>{rp(n)}</b> : rp(n)}</td></tr>)}</tbody></table> : <span className="gh-bantu">Isi tanggal masuk, tanggal berhenti, dan upah untuk melihat hasilnya.</span>}
    </section>}</>;
}
