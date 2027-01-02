"use client";

// Kotak cari di atas peta. Memilih hasil hanya memindahkan pin + mengisi kolom;
// menyimpan tetap lewat tombol Simpan, karena titik yang salah mengunci absen staf.
import { useRef, useState } from "react";
import { bulatkanKoordinat } from "@/lib/lokasi";
import {
  bacaTempelan, cariLokasi, diIndonesia, linkCariGoogleMaps, linkMapsPendek, linkWeb, type HasilLokasi,
} from "@/lib/cari-lokasi";

const CARA_GOOGLE = "Buka di Google Maps, klik nama tempatnya, salin link di bagian atas browser, lalu tempel di kotak ini.";

export function CariLokasi({ idCabang, nama, awal, onPilih }: {
  idCabang: string;
  nama: string;
  awal: string;
  onPilih: (lat: number, lng: number) => void;
}) {
  const [teks, setTeks] = useState(awal);
  const [sibuk, setSibuk] = useState(false);
  const [hasil, setHasil] = useState<HasilLokasi[]>([]);
  const [pesan, setPesan] = useState<{ teks: string; galat: boolean } | null>(null);
  const urutan = useRef(0);

  const tempatkan = (lat: number, lng: number, kiraKira: boolean, nama: string) => {
    onPilih(bulatkanKoordinat(lat), bulatkanKoordinat(lng));
    setHasil([]);
    setPesan({
      galat: false,
      teks: `Pin dipindah ke ${nama}. ${kiraKira ? "Ini baru titik kira-kira, geser pin ke bangunan cabang" : "Cek pin sudah pas di bangunan cabang"}, lalu tekan Simpan.`,
    });
  };

  const cari = async () => {
    const q = teks.trim();
    const ke = ++urutan.current;
    setHasil([]); setPesan(null); setSibuk(false);
    if (q.length < 3) { setPesan({ teks: "Ketik nama tempat atau alamat dulu.", galat: true }); return; }

    const t = bacaTempelan(q);
    if (t) {
      if (!diIndonesia(t.lat, t.lng)) setPesan({ teks: "Titik itu di luar Indonesia. Cek lagi angkanya, mungkin terbalik.", galat: true });
      else tempatkan(t.lat, t.lng, t.kiraKira, "titik yang ditempel");
      return;
    }
    if (linkWeb(q)) {
      setPesan({
        galat: true,
        teks: linkMapsPendek(q)
          ? "Link pendek belum bisa dibaca. Buka dulu linknya di browser, lalu salin link panjangnya dan tempel di sini."
          : "Link ini tidak memuat titik lokasi. Di Google Maps klik dulu nama tempatnya, baru salin linknya.",
      });
      return;
    }

    setSibuk(true);
    try {
      const h = await cariLokasi(q);
      if (ke !== urutan.current) return;
      setHasil(h.hasil);
      if (!h.hasil.length) setPesan({ teks: `Tidak ketemu di peta ini. ${CARA_GOOGLE}`, galat: true });
      else if (!h.persis) setPesan({ teks: "Alamat lengkapnya tidak ketemu, ini yang paling dekat.", galat: false });
    } catch {
      if (ke === urutan.current) setPesan({ teks: `Pencarian sedang tidak bisa dipakai. ${CARA_GOOGLE}`, galat: true });
    } finally {
      if (ke === urutan.current) setSibuk(false);
    }
  };

  return (
    <div style={{ marginBottom: 6 }}>
      <label className="flab" htmlFor={`cari-${idCabang}`}>Cari lokasi</label>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {/* Tanpa name: tidak ikut terkirim saat Simpan. Enter = cari, bukan simpan. */}
        <input id={`cari-${idCabang}`} className="fi" type="text" autoComplete="off" value={teks}
          placeholder="Nama tempat, alamat, atau tempel link Google Maps"
          onChange={(e) => setTeks(e.currentTarget.value)}
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (!e.nativeEvent.isComposing && !sibuk) void cari(); } }}
          style={{ flex: "1 1 220px", minWidth: 0, height: 32, fontSize: 12 }} />
        <button type="button" className="btn-def" style={{ padding: "4px 12px", fontSize: 11 }} disabled={sibuk} onClick={() => void cari()}>
          <i className="ti ti-search" /> {sibuk ? "Mencari…" : "Cari"}
        </button>
        <a className="btn-def" style={{ padding: "4px 10px", fontSize: 11 }} target="_blank" rel="noreferrer"
          href={linkCariGoogleMaps(linkWeb(teks) || !teks.trim() || teks === awal ? (awal === nama ? nama : `${nama}, ${awal}`) : teks)}>
          <i className="ti ti-external-link" /> Buka Google Maps
        </a>
      </div>
      {pesan && (
        <div role={pesan.galat ? "alert" : "status"} style={{ fontSize: 10.5, marginTop: 4, color: pesan.galat ? "#b91c1c" : "var(--td)" }}>
          {pesan.teks}
        </div>
      )}
      {hasil.length > 0 && (
        <ul aria-label="Hasil pencarian lokasi" style={{ listStyle: "none", margin: "4px 0 0", padding: 0, border: ".5px solid var(--bd)", borderRadius: 6, maxHeight: 220, overflowY: "auto" }}>
          {hasil.map((h) => (
            <li key={h.id} style={{ borderBottom: ".5px solid var(--bd)" }}>
              <button type="button" onClick={() => tempatkan(h.lat, h.lng, h.kiraKira, h.nama)}
                style={{ display: "block", width: "100%", textAlign: "left", padding: "7px 10px", background: "none", border: 0, cursor: "pointer", color: "inherit" }}>
                <span style={{ display: "block", fontSize: 11.5, fontWeight: 600 }}>{h.nama}</span>
                <span style={{ display: "block", fontSize: 10, color: "var(--td)" }}>{h.alamat}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
