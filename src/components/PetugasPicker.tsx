"use client";

import { useMemo, useState } from "react";
import { labelPeran, type CalonPetugas } from "@/lib/opname-petugas";

/**
 * Pemilih petugas SO lewat akun pengguna (kotak dialog). Mengirim entri formulir `petugas` = "<akun>" atau "<akun>|<kategori>" (satu per pilihan);
 * server (buatPerintah / tugaskanPetugas) meneruskannya ke database, yang memeriksa akun aktif, cabang yang sama, dan kategori dalam lingkup SO.
 * Tidak memilih siapa pun = perilaku lama (tanpa petugas).
 */
export type KategoriPilihan = { id: string; name: string };

export function PetugasPicker({
  calon, kategori = [], name = "petugas", judul = "Petugas (akun pengguna)", tombol = "Pilih petugas",
}: {
  calon: CalonPetugas[];
  kategori?: KategoriPilihan[];
  name?: string;
  judul?: string;
  tombol?: string;
}) {
  const [terbuka, setTerbuka] = useState(false);
  const [cari, setCari] = useState("");
  // userId -> kategori ("" = semua barang di SO)
  const [pilih, setPilih] = useState<Record<string, string>>({});
  const dipilih = Object.keys(pilih);
  const nama = (id: string) => calon.find((c) => c.user_id === id)?.full_name ?? id;
  const tampil = useMemo(() => {
    const q = cari.trim().toLowerCase();
    return calon.filter((c) => !q || c.full_name.toLowerCase().includes(q) || labelPeran(c.role).toLowerCase().includes(q));
  }, [calon, cari]);
  const ganti = (id: string) => setPilih((m) => {
    const next = { ...m };
    if (id in next) delete next[id]; else next[id] = "";
    return next;
  });

  return (
    <div className="fg" data-petugas-picker>
      <label className="flab">{judul}</label>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <button type="button" className="btn-def" style={{ padding: "5px 12px", fontSize: 11 }} onClick={() => setTerbuka(true)} disabled={calon.length === 0}>
          <i className="ti ti-user-plus" /> {tombol}
        </button>
        <span data-petugas-ringkas style={{ fontSize: 11.5, color: "var(--tm)" }}>
          {dipilih.length === 0
            ? (calon.length === 0 ? "Daftar akun belum dapat dimuat; SO tetap bisa dibuat tanpa petugas." : "Belum ada petugas dipilih (boleh kosong).")
            : dipilih.map((id) => `${nama(id)}${pilih[id] ? ` (${kategori.find((k) => k.id === pilih[id])?.name ?? "kategori"})` : ""}`).join(", ")}
        </span>
      </div>
      {dipilih.map((id) => <input key={id} type="hidden" name={name} value={pilih[id] ? `${id}|${pilih[id]}` : id} />)}

      {terbuka && (
        <div role="dialog" aria-modal="true" aria-label="Pilih petugas SO"
          // Dialog ini dirender DI DALAM <form action={buatPerintah}>: Enter pada kotak cari/centang/pilihan akan mengirim (membuat) SO sebelum waktunya.
          // Enter hanya boleh bekerja pada tombol (Selesai). Dicegah di tingkat dialog supaya semua isian di dalamnya aman.
          onKeyDown={(e) => { if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement) && !(e.target instanceof HTMLTextAreaElement)) e.preventDefault(); }}
          style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.4)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 60 }}>
          <div style={{ background: "#fff", borderRadius: 10, padding: 16, width: "min(560px, 94vw)", maxHeight: "86vh", overflow: "auto" }}>
            <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>Pilih petugas SO</div>
            <div style={{ fontSize: 11, color: "var(--tm)", marginBottom: 8 }}>
              Hanya akun aktif di cabang gudang ini (dan Owner/Admin pusat). Untuk SO sebagian, tiap petugas bisa dibatasi pada satu kategori barang.
            </div>
            <input className="fi" type="search" placeholder="Cari nama atau peran" aria-label="Cari akun" value={cari} onChange={(e) => setCari(e.target.value)} style={{ marginBottom: 8 }} />
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              {tampil.map((c) => (
                <div key={c.user_id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 2px", borderBottom: ".5px solid #eee" }}>
                  <label style={{ display: "flex", alignItems: "center", gap: 6, flex: 1, fontSize: 12 }}>
                    <input type="checkbox" checked={c.user_id in pilih} onChange={() => ganti(c.user_id)} aria-label={`Pilih ${c.full_name}`} />
                    <span>{c.full_name}</span>
                    <span style={{ fontSize: 10.5, color: "var(--td)" }}>{labelPeran(c.role)}</span>
                  </label>
                  {c.user_id in pilih && kategori.length > 0 && (
                    <select className="fi" aria-label={`Lingkup ${c.full_name}`} style={{ width: 190, fontSize: 11 }} value={pilih[c.user_id]}
                      onChange={(e) => setPilih((m) => ({ ...m, [c.user_id]: e.target.value }))}>
                      <option value="">Semua barang di SO</option>
                      {kategori.map((k) => <option key={k.id} value={k.id}>Kategori: {k.name}</option>)}
                    </select>
                  )}
                </div>
              ))}
              {tampil.length === 0 && <div style={{ fontSize: 11.5, color: "var(--td)", padding: 8 }}>Tidak ada akun yang cocok.</div>}
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 12 }}>
              <span style={{ fontSize: 11.5 }}>{dipilih.length} dipilih</span>
              <button type="button" className="btn-acc" onClick={() => setTerbuka(false)}>Selesai</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
