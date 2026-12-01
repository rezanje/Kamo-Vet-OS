"use client";
import { useState } from "react";
import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { BATAS, jamDariFrekuensi, type Rencana } from "@/lib/pet-hotel";
import { simpanCheckin } from "../../actions";
import { PetHotelGaya } from "../../PetHotelGaya";

type Barang = { nama: string; jumlah: string; catatan: string };

/** Form check-in Pet Hotel (rencana makan, jam feeding, obat rutin, barang titipan, kontak darurat, perilaku/alergi). */
export function FormCheckin({ stayId, requestKey, rencana, tglMasuk, backHref }: { stayId: string; requestKey: string; rencana: Rencana | null; tglMasuk: string; backHref: string }) {
  const [jam, setJam] = useState<string[]>(rencana ? rencana.feeding_jam : jamDariFrekuensi(3));
  const [barang, setBarang] = useState<Barang[]>(rencana?.barang_titipan.map((b) => ({ nama: b.nama, jumlah: b.jumlah ?? "", catatan: b.catatan ?? "" })) ?? []);
  const [pemilik, setPemilik] = useState<string>(rencana?.makanan_dari ?? "klinik");
  const ubah = !!rencana;

  return (
    <form action={simpanCheckin} className="ph-form" style={{ display: "grid", gap: 14, maxWidth: 760 }} data-testid="form-checkin">
      <PetHotelGaya />
      <input type="hidden" name="stayId" value={stayId} />
      <input type="hidden" name="requestKey" value={requestKey} />
      <input type="hidden" name="tgl_masuk" value={tglMasuk} />

      <fieldset className="card" style={{ padding: 14, border: ".5px solid var(--bd)" }}>
        <legend style={{ fontWeight: 800, fontSize: 12.5, color: "var(--posb)", padding: "0 6px" }}>Makanan</legend>
        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", marginBottom: 8 }} role="radiogroup" aria-label="Makanan dari">
          {[["klinik", "Dari klinik"], ["pemilik", "Dari pemilik (dibawa)"]].map(([v, l]) => (
            <label key={v} style={{ display: "inline-flex", gap: 6, alignItems: "center", fontSize: 13, minHeight: 36 }}>
              <input type="radio" name="makanan_dari" value={v} checked={pemilik === v} onChange={() => setPemilik(v)} required /> {l}
            </label>
          ))}
        </div>
        <div className="ph-baris">
          <label className="flab">Merek makanan<input className="fi" name="merek" maxLength={120} defaultValue={rencana?.merek ?? ""} placeholder="mis. Royal Canin Kitten" /></label>
          <label className="flab">Porsi per kali makan<input className="fi" name="porsi" maxLength={120} defaultValue={rencana?.porsi ?? ""} placeholder="mis. 1 cup / 80 gram" /></label>
        </div>
        <div style={{ marginTop: 8 }}>
          <label className="flab" htmlFor="ph-frekuensi">Frekuensi feeding per hari</label>
          <select id="ph-frekuensi" className="fi" aria-label="Frekuensi feeding per hari" value={jam.length <= 4 ? String(jam.length) : "x"} style={{ maxWidth: 220 }}
            onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n)) setJam(jamDariFrekuensi(n)); }}>
            {[0, 1, 2, 3, 4].map((n) => <option key={n} value={n}>{n === 0 ? "Tanpa jadwal feeding" : `${n}x sehari`}</option>)}
            {jam.length > 4 && <option value="x">{jam.length}x sehari (diatur sendiri)</option>}
          </select>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }} data-testid="jam-feeding">
            {jam.map((j, i) => (
              <span key={i} style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
                <input className="fi" type="time" name="feeding_jam" aria-label={`Jam feeding ${i + 1}`} value={j} required style={{ width: 110 }}
                  onChange={(e) => setJam(jam.map((x, k) => (k === i ? e.target.value : x)))} />
                <button type="button" className="btn-def" aria-label={`Hapus jam feeding ${i + 1}`} onClick={() => setJam(jam.filter((_, k) => k !== i))} style={{ padding: "4px 8px" }}>×</button>
              </span>
            ))}
            {jam.length < BATAS.feedingMaks && <button type="button" className="btn-def" onClick={() => setJam([...jam, "12:00"])} style={{ padding: "4px 10px", fontSize: 11.5 }}>+ Tambah jam</button>}
          </div>
          <small style={{ color: "var(--tm)" }}>Setiap jam menjadi tugas &ldquo;Visit feeding&rdquo; di papan. Dihitung dari jam masuk tamu sampai pulang.</small>
        </div>
      </fieldset>

      <fieldset className="card" style={{ padding: 14, border: ".5px solid var(--bd)" }}>
        <legend style={{ fontWeight: 800, fontSize: 12.5, color: "var(--posb)", padding: "0 6px" }}>Rencana &amp; obat</legend>
        <div className="ph-baris">
          <label className="flab">Rencana keluar<input className="fi" type="date" name="rencana_keluar" defaultValue={rencana?.rencana_keluar ?? ""} /></label>
        </div>
        <label className="flab">Obat rutin (nama, dosis, jam)<textarea className="fi" name="obat_rutin" rows={2} maxLength={1000} defaultValue={rencana?.obat_rutin ?? ""} placeholder="kosong bila tidak ada" /></label>
      </fieldset>

      <fieldset className="card" style={{ padding: 14, border: ".5px solid var(--bd)" }}>
        <legend style={{ fontWeight: 800, fontSize: 12.5, color: "var(--posb)", padding: "0 6px" }}>Barang titipan</legend>
        <div style={{ display: "grid", gap: 6 }} data-testid="barang-titipan">
          {barang.map((b, i) => (
            <div key={i} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 120px), 1fr))", gap: 6, alignItems: "end" }}>
              <label className="flab">Barang<input className="fi" name="barang_nama" maxLength={120} value={b.nama} required onChange={(e) => setBarang(barang.map((x, k) => (k === i ? { ...x, nama: e.target.value } : x)))} placeholder="mis. Selimut" /></label>
              <label className="flab">Jumlah<input className="fi" name="barang_jumlah" maxLength={30} value={b.jumlah} onChange={(e) => setBarang(barang.map((x, k) => (k === i ? { ...x, jumlah: e.target.value } : x)))} /></label>
              <label className="flab">Catatan<input className="fi" name="barang_baris_catatan" maxLength={300} value={b.catatan} onChange={(e) => setBarang(barang.map((x, k) => (k === i ? { ...x, catatan: e.target.value } : x)))} placeholder="kondisi / warna" /></label>
              <button type="button" className="btn-def" aria-label={`Hapus barang ${i + 1}`} onClick={() => setBarang(barang.filter((_, k) => k !== i))} style={{ padding: "7px 10px" }}>×</button>
            </div>
          ))}
          {barang.length < BATAS.barangMaks && <button type="button" className="btn-def" onClick={() => setBarang([...barang, { nama: "", jumlah: "", catatan: "" }])} style={{ justifySelf: "start", padding: "5px 12px", fontSize: 11.5 }}>+ Tambah barang</button>}
        </div>
        <label className="flab" style={{ marginTop: 8 }}>Catatan barang titipan<textarea className="fi" name="barang_catatan" rows={2} maxLength={1000} defaultValue={rencana?.barang_catatan ?? ""} placeholder="mis. kandang dari rumah, harus dikembalikan" /></label>
      </fieldset>

      <fieldset className="card" style={{ padding: 14, border: ".5px solid var(--bd)" }}>
        <legend style={{ fontWeight: 800, fontSize: 12.5, color: "var(--posb)", padding: "0 6px" }}>Kontak darurat, perilaku &amp; alergi</legend>
        <div className="ph-baris">
          <label className="flab">Nama kontak darurat<input className="fi" name="kontak_darurat_nama" maxLength={120} defaultValue={rencana?.kontak_darurat_nama ?? ""} /></label>
          <label className="flab">No. HP kontak darurat<input className="fi" name="kontak_darurat_hp" inputMode="tel" maxLength={20} defaultValue={rencana?.kontak_darurat_hp ?? ""} placeholder="0812…" /></label>
        </div>
        <label className="flab">Perilaku (mis. takut suara keras, agresif ke anjing lain)<textarea className="fi" name="perilaku" rows={2} maxLength={1000} defaultValue={rencana?.perilaku ?? ""} /></label>
        <label className="flab">Alergi / pantangan makanan<textarea className="fi" name="alergi" rows={2} maxLength={1000} defaultValue={rencana?.alergi ?? ""} placeholder="kosong bila tidak ada" /></label>
      </fieldset>

      {ubah && (
        <label className="flab">Alasan perubahan *<input className="fi" name="alasan" required minLength={3} maxLength={500} placeholder="mis. pemilik minta ganti jam makan" /></label>
      )}
      <div style={{ display: "flex", gap: 8 }}>
        <Link href={backHref} className="btn-def" style={{ textDecoration: "none" }}>Batal</Link>
        <SubmitButton className="pay-btn" icon="ti-device-floppy" pendingText="Menyimpan…" style={{ width: "auto", flex: 1 }}>{ubah ? "Simpan perubahan check-in" : "Simpan check-in"}</SubmitButton>
      </div>
    </form>
  );
}
