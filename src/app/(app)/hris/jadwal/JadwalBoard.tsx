"use client";

import { useState } from "react";
import { simpanJadwal } from "./actions";

export type ShiftOpsi = { id: string; nama: string; warna: string; is_libur: boolean; jam: string;
  cabang: string;   // label pemilik shift
  utama: boolean;   // shift cabang yang sedang dibuka / berlaku di semua cabang
};
export type KaryawanBaris = { id: string; nama: string; jabatan: string | null };

const HAPUS = "__hapus__";
// Setiap kata harus ada, urutan bebas: "cmgg pca" menemukan "VET CMGG - PCA S1".
export const cocokCari = (cari: string, ...teks: (string | null)[]) => {
  const isi = teks.join(" ").toLowerCase();
  return cari.toLowerCase().split(/\s+/).every((kata) => isi.includes(kata));
};
const kunci = (empId: string, tgl: string) => `${empId}|${tgl}`;

export function JadwalBoard({
  karyawan, shifts, shiftNonaktif = [], hari, awal, cabang, bulan, bolehKelola,
}: {
  karyawan: KaryawanBaris[];
  shifts: ShiftOpsi[];
  shiftNonaktif?: ShiftOpsi[];
  hari: { tanggal: string; hari: number; namaHari: string; akhirPekan: boolean }[];
  awal: Record<string, string>;   // "empId|tanggal" → shiftId
  cabang: string;
  bulan: string;
  bolehKelola: boolean;
}) {
  const [kuas, setKuas] = useState<string>((shifts.find((s) => s.utama) ?? shifts[0])?.id ?? HAPUS);
  const [isi, setIsi] = useState<Record<string, string>>(awal);
  const [ubah, setUbah] = useState<Record<string, string>>({});

  const [cariShift, setCariShift] = useState("");
  const [cariOrang, setCariOrang] = useState("");
  const [bukaLain, setBukaLain] = useState(false);

  const shiftById = new Map([...shiftNonaktif, ...shifts].map((s) => [s.id, s]));

  // Cari shift selalu ke semua cabang; tanpa pencarian, shift cabang lain dilipat supaya kuas ringkas.
  // Kuas terpilih selalu ikut tampil supaya jelas shift apa yang sedang ditempel.
  const jumlahLain = shifts.filter((s) => !s.utama).length;
  const shiftTampil = shifts.filter((s) => s.id === kuas
    || (cariShift.trim() ? cocokCari(cariShift, s.nama, s.cabang, s.jam) : s.utama || bukaLain));
  const shiftCocok = !cariShift.trim() || shifts.some((s) => cocokCari(cariShift, s.nama, s.cabang, s.jam));
  const orangTampil = karyawan.filter((k) => cocokCari(cariOrang, k.nama, k.jabatan));

  const olesSatu = (empId: string, tgl: string) => {
    if (!bolehKelola) return;
    const k = kunci(empId, tgl);
    const nilai = kuas === HAPUS ? "" : kuas;
    // Klik ulang dengan kuas yang sama = hapus, biar tidak perlu ganti kuas cuma untuk mengoreksi.
    const akhir = isi[k] === nilai ? "" : nilai;
    setIsi((s) => ({ ...s, [k]: akhir }));
    setUbah((s) => ({ ...s, [k]: akhir }));
  };

  const olesBaris = (empId: string) => {
    if (!bolehKelola) return;
    const nilai = kuas === HAPUS ? "" : kuas;
    const isiBaru = { ...isi };
    const ubahBaru = { ...ubah };
    for (const h of hari) {
      const k = kunci(empId, h.tanggal);
      isiBaru[k] = nilai;
      ubahBaru[k] = nilai;
    }
    setIsi(isiBaru);
    setUbah(ubahBaru);
  };

  // Enter di kotak cari tidak boleh ikut mengirim form jadwal.
  const tahanEnter = (e: React.KeyboardEvent) => { if (e.key === "Enter") e.preventDefault(); };

  const jumlahUbah = Object.keys(ubah).length;
  const rows = Object.entries(ubah).map(([k, v]) => {
    const [employee_id, tanggal] = k.split("|");
    return { employee_id, tanggal, shift_id: v || null };
  });

  return (
    <form action={simpanJadwal}>
      <input type="hidden" name="cabang" value={cabang} />
      <input type="hidden" name="bulan" value={bulan} />
      <input type="hidden" name="rows" value={JSON.stringify(rows)} />

      {bolehKelola && (
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 6 }}>
          <span style={{ fontSize: 11, color: "var(--tm)" }}>Kuas:</span>
          <input
            className="fi" type="search" aria-label="Cari shift" placeholder="Cari shift, mis. cmgg pca"
            value={cariShift} onChange={(e) => setCariShift(e.target.value)} onKeyDown={tahanEnter}
            style={{ fontSize: 11, height: 28, width: 190 }}
          />
          {jumlahLain > 0 && !cariShift.trim() && (
            <button type="button" className="btn-def" style={{ height: 28, fontSize: 11 }} onClick={() => setBukaLain(!bukaLain)}>
              {bukaLain ? "Sembunyikan shift cabang lain" : `Tampilkan shift cabang lain (${jumlahLain})`}
            </button>
          )}
          <span style={{ fontSize: 10, color: "var(--td)" }}>
            Pilih shift, lalu klik sel untuk menempel · klik nama karyawan untuk sebulan penuh
          </span>
        </div>
      )}
      {bolehKelola && (
        <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", marginBottom: 10, maxHeight: 150, overflowY: "auto" }}>
          {shiftTampil.map((s) => (
            <button
              key={s.id} type="button" onClick={() => setKuas(s.id)}
              style={{
                border: kuas === s.id ? "2px solid #16213e" : ".5px solid var(--bd)",
                background: kuas === s.id ? s.warna : "#fff",
                color: kuas === s.id ? "#fff" : "var(--tx)",
                borderRadius: 7, padding: "4px 10px", fontSize: 11, cursor: "pointer", fontWeight: 600,
              }}
              title={`${s.jam} · ${s.cabang}`}
            >
              <span style={{
                display: "inline-block", width: 8, height: 8, borderRadius: 2,
                background: s.warna, marginRight: 6, verticalAlign: 0,
                border: kuas === s.id ? "1px solid #fff" : "none",
              }} />
              {s.nama} <span style={{ fontWeight: 400, opacity: 0.75 }}>{s.is_libur ? "libur" : s.jam}</span>
            </button>
          ))}
          <button
            key={HAPUS} type="button" onClick={() => setKuas(HAPUS)}
            style={{
              border: kuas === HAPUS ? "2px solid #16213e" : ".5px solid var(--bd)",
              background: kuas === HAPUS ? "#64748b" : "#fff",
              color: kuas === HAPUS ? "#fff" : "var(--tx)",
              borderRadius: 7, padding: "4px 10px", fontSize: 11, cursor: "pointer", fontWeight: 600,
            }}
          >
            Kosongkan
          </button>
          {!shiftCocok && <span style={{ fontSize: 11, color: "var(--td)" }}>Tidak ada shift yang cocok.</span>}
        </div>
      )}

      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}>
        <input
          className="fi" type="search" aria-label="Cari karyawan" placeholder="Cari nama atau jabatan"
          value={cariOrang} onChange={(e) => setCariOrang(e.target.value)} onKeyDown={tahanEnter}
          style={{ fontSize: 11, height: 28, width: 220 }}
        />
        <span style={{ fontSize: 11, color: "var(--td)" }}>
          {cariOrang.trim() ? `${orangTampil.length} dari ${karyawan.length} karyawan` : `${karyawan.length} karyawan`}
        </span>
      </div>

      <div style={{ overflow: "auto", maxHeight: "65vh", border: ".5px solid var(--bd)", borderRadius: 8 }}>
        {/* width max-content: tanpa ini browser melebarkan kolom nama sampai kolom tanggal terdorong keluar layar */}
          <table className="tbl" style={{ width: "max-content", minWidth: "100%" }}>
          <thead>
            <tr>
              <th style={{ position: "sticky", left: 0, top: 0, background: "#16213e", zIndex: 3, width: 170, minWidth: 170 }}>Karyawan</th>
              {hari.map((h) => (
                <th key={h.tanggal} style={{ position: "sticky", top: 0, zIndex: 2, width: 34, minWidth: 34, textAlign: "center", padding: "6px 2px" }}>
                  <div style={{ fontSize: 9, opacity: 0.75 }}>{h.namaHari}</div>
                  <div style={{ fontSize: 11 }}>{h.hari}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {orangTampil.map((k) => (
              <tr key={k.id}>
                <td
                  onClick={() => olesBaris(k.id)}
                  title={bolehKelola ? "Klik: isi sebulan penuh dengan kuas terpilih" : undefined}
                  style={{
                    position: "sticky", left: 0, background: "#fff", zIndex: 1,
                    fontSize: 11.5, fontWeight: 600, cursor: bolehKelola ? "pointer" : "default",
                    borderRight: ".5px solid var(--bd)",
                  }}
                >
                  {k.nama}
                  {k.jabatan && <div style={{ fontSize: 9.5, color: "var(--td)", fontWeight: 400 }}>{k.jabatan}</div>}
                </td>
                {hari.map((h) => {
                  const sid = isi[kunci(k.id, h.tanggal)] ?? "";
                  const s = sid ? shiftById.get(sid) : null;
                  return (
                    <td
                      key={h.tanggal}
                      onClick={() => olesSatu(k.id, h.tanggal)}
                      title={s ? `${s.nama} ${s.jam}` : "kosong"}
                      style={{
                        textAlign: "center", padding: 2, cursor: bolehKelola ? "pointer" : "default",
                        background: s ? s.warna : h.akhirPekan ? "#f8fafc" : undefined,
                        color: s ? "#fff" : "var(--td)",
                        fontSize: 9.5, fontWeight: 700, userSelect: "none",
                      }}
                    >
                      {s ? (s.is_libur ? "L" : s.nama.slice(0, 2).toUpperCase()) : "·"}
                    </td>
                  );
                })}
              </tr>
            ))}
            {karyawan.length > 0 && orangTampil.length === 0 && (
              <tr><td colSpan={hari.length + 1} style={{ color: "var(--td)", padding: "20px 10px", fontSize: 11 }}>
                Tidak ada karyawan yang cocok.
              </td></tr>
            )}
            {karyawan.length === 0 && (
              <tr><td colSpan={hari.length + 1} style={{ textAlign: "center", color: "var(--td)", padding: "20px 0", fontSize: 11 }}>
                Tidak ada karyawan aktif.
              </td></tr>
            )}
          </tbody>
        </table>
      </div>

      {bolehKelola && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 12 }}>
          <span style={{ fontSize: 11, color: jumlahUbah > 0 ? "#b55a35" : "var(--td)" }}>
            {jumlahUbah > 0 ? `${jumlahUbah} sel belum disimpan` : "Belum ada perubahan"}
          </span>
          <button type="submit" className="btn-acc" style={{ background: "var(--posb)" }} disabled={jumlahUbah === 0}>
            <i className="ti ti-device-floppy" /> Simpan jadwal
          </button>
        </div>
      )}
    </form>
  );
}
