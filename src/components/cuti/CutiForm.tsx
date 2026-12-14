"use client";

import { useState, useTransition } from "react";
import { EmployeePicker, type PilihanKaryawan } from "@/components/EmployeePicker";
import { kompresFotoJpeg } from "@/lib/kompres-foto";
import {
  JENIS_CUTI, KATEGORI_CUTI_KHUSUS, KETERANGAN_JENIS_CUTI, LABEL_JENIS_CUTI, MAKS_FOTO_CUTI, MAKS_FOTO_CUTI_BYTE,
  type JenisCuti, type JenisFotoCuti,
} from "@/lib/cuti";

type Foto = Record<JenisFotoCuti, File[]>;
const KOSONG: Foto = { surat: [], obat: [], lain: [] };

// Form pengajuan cuti/izin/sakit/cuti khusus. Foto dikompres di HP lalu dikirim ke server action
// (foto_surat, foto_obat, foto_lain). Aturan sebenarnya diperiksa fungsi database ajukan_cuti().
export function CutiForm({
  aksi, karyawan, saldoTeks,
}: {
  aksi: (formData: FormData) => void | Promise<void>;
  karyawan?: PilihanKaryawan[];   // diisi = mode HR (mengajukan atas nama karyawan)
  saldoTeks?: string;
}) {
  const [jenis, setJenis] = useState<JenisCuti>("Cuti");
  const [kategori, setKategori] = useState("");
  const [foto, setFoto] = useState<Foto>(KOSONG);
  const [galat, setGalat] = useState<string | null>(null);
  const [tahap, setTahap] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const sibuk = pending || tahap !== null;
  const sakit = jenis === "Sakit";

  const pilih = (k: JenisFotoCuti, maks: number) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []).slice(0, maks);
    setFoto((f) => ({ ...f, [k]: files }));
  };

  const kirim = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setGalat(null);
    if (sakit && (!foto.surat.length || !foto.obat.length)) {
      setGalat("Pengajuan sakit wajib melampirkan foto surat sakit dan foto obat.");
      return;
    }
    const dipakai: [JenisFotoCuti, File[]][] = sakit ? [["surat", foto.surat], ["obat", foto.obat], ["lain", foto.lain]] : [["lain", foto.lain]];
    if (dipakai.reduce((n, [, f]) => n + f.length, 0) > MAKS_FOTO_CUTI) {
      setGalat(`Maksimal ${MAKS_FOTO_CUTI} foto.`);
      return;
    }
    const fd = new FormData(e.currentTarget);
    fd.delete("foto_surat"); fd.delete("foto_obat"); fd.delete("foto_lain");
    setTahap("Menyiapkan foto…");
    for (const [k, files] of dipakai) {
      for (const file of files) {
        const blob = await kompresFotoJpeg(file);
        if (blob.size > MAKS_FOTO_CUTI_BYTE) {
          setTahap(null);
          setGalat("Foto terlalu besar. Pilih foto lain.");
          return;
        }
        fd.append(`foto_${k}`, new File([blob], `${k}.jpg`, { type: "image/jpeg" }));
      }
    }
    setTahap("Mengirim…");
    startTransition(async () => {
      await aksi(fd);
      setTahap(null);
    });
  };

  return (
    <form onSubmit={kirim} style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
      {saldoTeks && (
        <div style={{ gridColumn: "1 / -1", fontSize: 11, background: "#f0f7ff", border: ".5px solid #bfdbfe", borderRadius: 8, padding: "7px 10px", color: "#1e3a8a" }}>
          <i className="ti ti-beach" /> {saldoTeks}
        </div>
      )}
      {karyawan && (
        <div style={{ gridColumn: "1 / -1" }}>
          <label className="flab" htmlFor="cuti-employee">Karyawan *</label>
          <EmployeePicker inputId="cuti-employee" name="employee_id" required employees={karyawan} placeholder="Ketik nama karyawan aktif…" />
        </div>
      )}
      <div>
        <label className="flab" htmlFor="cuti-jenis">Jenis *</label>
        <select id="cuti-jenis" className="fi" name="jenis" value={jenis} onChange={(e) => setJenis(e.target.value as JenisCuti)}>
          {JENIS_CUTI.map((j) => <option key={j} value={j}>{LABEL_JENIS_CUTI[j]}</option>)}
        </select>
      </div>
      {jenis === "Cuti Khusus" ? (
        <div>
          <label className="flab" htmlFor="cuti-kategori">Keperluan *</label>
          <select id="cuti-kategori" className="fi" name="kategori" required value={kategori} onChange={(e) => setKategori(e.target.value)}>
            <option value="">Pilih keperluan</option>
            {KATEGORI_CUTI_KHUSUS.map((k) => <option key={k}>{k}</option>)}
          </select>
        </div>
      ) : <div />}
      <div style={{ gridColumn: "1 / -1", fontSize: 10.5, color: "var(--tm)" }}>{KETERANGAN_JENIS_CUTI[jenis]}</div>
      <div>
        <label className="flab" htmlFor="cuti-mulai">Tanggal mulai *</label>
        <input id="cuti-mulai" className="fi" name="tanggal_mulai" type="date" required />
      </div>
      <div>
        <label className="flab" htmlFor="cuti-selesai">Tanggal selesai</label>
        <input id="cuti-selesai" className="fi" name="tanggal_selesai" type="date" />
      </div>
      <div style={{ gridColumn: "1 / -1" }}>
        <label className="flab" htmlFor="cuti-alasan">Alasan{jenis === "Cuti Khusus" && kategori === "Lainnya" ? " *" : ""}</label>
        <input id="cuti-alasan" className="fi" name="alasan" maxLength={300} placeholder="mis. acara keluarga"
          required={jenis === "Cuti Khusus" && kategori === "Lainnya"} />
      </div>
      {sakit ? (
        <>
          <div>
            <label className="flab" htmlFor="cuti-foto-surat">Foto surat sakit *</label>
            <input id="cuti-foto-surat" className="fi" name="foto_surat" type="file" accept="image/*" onChange={pilih("surat", 2)} multiple />
          </div>
          <div>
            <label className="flab" htmlFor="cuti-foto-obat">Foto obat *</label>
            <input id="cuti-foto-obat" className="fi" name="foto_obat" type="file" accept="image/*" onChange={pilih("obat", 2)} multiple />
          </div>
        </>
      ) : (
        <div style={{ gridColumn: "1 / -1" }}>
          <label className="flab" htmlFor="cuti-foto-lain">Foto pendukung (opsional)</label>
          <input id="cuti-foto-lain" className="fi" name="foto_lain" type="file" accept="image/*" onChange={pilih("lain", 3)} multiple />
        </div>
      )}
      {galat && <div role="alert" style={{ gridColumn: "1 / -1", fontSize: 11, color: "#b91c1c" }}>{galat}</div>}
      <button type="submit" className="btn-acc" disabled={sibuk} style={{ gridColumn: "1 / -1", justifyContent: "center", opacity: sibuk ? 0.7 : 1 }}>
        <i className={`ti ${sibuk ? "ti-loader-2" : "ti-send"}`} /> {sibuk ? (tahap ?? "Mengirim…") : "Ajukan"}
      </button>
    </form>
  );
}
