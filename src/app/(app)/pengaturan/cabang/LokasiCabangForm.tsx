"use client";

// Satu form lokasi absen per cabang. Titik bisa diisi tiga cara, hasilnya sama-sama
// mengisi kolom Lintang/Bujur yang dikirim ke simpanLokasiCabang:
// 1) cari tempat / tap / geser pin di peta, 2) tombol GPS "Pakai lokasi saya sekarang",
// 3) ketik / tempel angka manual.
// Penyimpanan tetap lewat server action + RPC atur_lokasi_cabang (kunci Super Admin/Admin).
import dynamic from "next/dynamic";
import { useState } from "react";
import { NumberInput } from "@/components/NumberInput";
import { CariLokasi } from "./CariLokasi";
import { bulatkanKoordinat, pesanGagalGps, peringatanAkurasi } from "@/lib/lokasi";

const PetaLokasi = dynamic(() => import("./PetaLokasi"), {
  ssr: false,
  loading: () => <div style={{ height: 280, display: "grid", placeItems: "center", fontSize: 11, color: "var(--td)" }}>Memuat peta…</div>,
});

type Cabang = { id: string; code: string; name: string; lat: number | null; lng: number | null; radius_m: number; alamat?: string | null };

const kecil = { fontSize: 10.5, padding: "4px 6px", height: 28 } as const;

function angka(v: string): number | null {
  if (v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function LokasiCabangForm({
  cabang, bolehKelola, action,
}: {
  cabang: Cabang;
  bolehKelola: boolean;
  action: (formData: FormData) => void | Promise<void>;
}) {
  const [lat, setLat] = useState(cabang.lat === null ? "" : String(cabang.lat));
  const [lng, setLng] = useState(cabang.lng === null ? "" : String(cabang.lng));
  const [radius, setRadius] = useState(String(cabang.radius_m));
  const [petaBuka, setPetaBuka] = useState(false);
  const [fokus, setFokus] = useState<{ lat: number; lng: number } | null>(null);
  const [gps, setGps] = useState<{ status: "idle" | "baca" | "ok" | "gagal"; pesan: string }>({ status: "idle", pesan: "" });

  const latN = angka(lat);
  const lngN = angka(lng);
  const radiusN = angka(radius) ?? 0;
  const berubah = lat !== (cabang.lat === null ? "" : String(cabang.lat))
    || lng !== (cabang.lng === null ? "" : String(cabang.lng))
    || radius !== String(cabang.radius_m);

  const pilihTitik = (la: number, ln: number) => {
    setLat(String(la));
    setLng(String(ln));
  };

  const pakaiLokasiSaya = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGps({ status: "gagal", pesan: pesanGagalGps(null) });
      return;
    }
    setGps({ status: "baca", pesan: "Membaca lokasi HP…" });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        pilihTitik(bulatkanKoordinat(pos.coords.latitude), bulatkanKoordinat(pos.coords.longitude));
        setPetaBuka(true);
        setGps({ status: "ok", pesan: peringatanAkurasi(pos.coords.accuracy, radiusN) ?? "Lokasi terbaca." });
      },
      (err) => setGps({ status: "gagal", pesan: pesanGagalGps(err.code) }),
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 },
    );
  };

  return (
    <form
      action={action}
      style={{
        display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap",
        padding: "8px 0", borderBottom: ".5px solid var(--bd)",
      }}
    >
      <input type="hidden" name="id" value={cabang.id} />
      <div style={{ minWidth: 210, flex: "1 1 210px" }}>
        <div style={{ fontSize: 11.5, fontWeight: 600 }}>{cabang.name}</div>
        <div style={{ fontSize: 9.5, color: "var(--td)", fontFamily: "monospace" }}>{cabang.code}</div>
      </div>
      <div>
        <label className="flab" htmlFor={`lat-${cabang.id}`}>Lintang (lat)</label>
        <NumberInput id={`lat-${cabang.id}`} className="fi" name="lat" type="number" step="any" value={lat}
          onChange={(e) => setLat(e.currentTarget.value)}
          placeholder="-6.5971" disabled={!bolehKelola} style={{ ...kecil, width: 120 }} />
      </div>
      <div>
        <label className="flab" htmlFor={`lng-${cabang.id}`}>Bujur (lng)</label>
        <NumberInput id={`lng-${cabang.id}`} className="fi" name="lng" type="number" step="any" value={lng}
          onChange={(e) => setLng(e.currentTarget.value)}
          placeholder="106.7991" disabled={!bolehKelola} style={{ ...kecil, width: 120 }} />
      </div>
      <div>
        <label className="flab" htmlFor={`radius-${cabang.id}`}>Radius (m)</label>
        {/* step harus 1: dengan step=10 & min=1, angka bulat seperti 300 dianggap tidak valid
            dan browser MEMBLOKIR submit tanpa pesan apa pun. */}
        <NumberInput id={`radius-${cabang.id}`} className="fi" name="radius_m" type="number" min={1} step={1} value={radius}
          onChange={(e) => setRadius(e.currentTarget.value)}
          disabled={!bolehKelola} style={{ ...kecil, width: 90 }} />
      </div>
      <div style={{ paddingBottom: 4 }}>
        <span className={`bge ${cabang.lat !== null ? "g" : "r"}`}>
          {cabang.lat !== null ? "Terkunci lokasi" : "Belum bisa absen"}
        </span>
      </div>
      <button type="button" className="btn-def" style={{ padding: "4px 10px", fontSize: 10.5 }}
        aria-expanded={petaBuka} onClick={() => setPetaBuka((b) => !b)}>
        <i className="ti ti-map-pin" /> {petaBuka ? "Tutup peta" : bolehKelola ? "Pilih di peta" : "Lihat peta"}
      </button>
      {bolehKelola && (
        <button type="button" className="btn-def" style={{ padding: "4px 10px", fontSize: 10.5 }}
          onClick={pakaiLokasiSaya} disabled={gps.status === "baca"}>
          <i className="ti ti-current-location" /> Pakai lokasi saya sekarang
        </button>
      )}
      {bolehKelola && (
        <button type="submit" className={berubah ? "btn-acc" : "btn-def"} style={{ padding: "4px 10px", fontSize: 10.5 }}>
          Simpan
        </button>
      )}
      {gps.pesan && (
        <div role={gps.status === "gagal" ? "alert" : "status"}
          style={{ flexBasis: "100%", fontSize: 10.5, color: gps.status === "gagal" ? "#b91c1c" : "var(--td)" }}>
          {gps.pesan}
        </div>
      )}
      {petaBuka && (
        <div style={{ flexBasis: "100%" }}>
          {bolehKelola && (
            <CariLokasi idCabang={cabang.id} nama={cabang.name} awal={cabang.alamat?.trim() || cabang.name}
              onPilih={(la, ln) => { pilihTitik(la, ln); setFokus({ lat: la, lng: ln }); }} />
          )}
          <PetaLokasi lat={latN} lng={lngN} radius={radiusN} bisaUbah={bolehKelola} fokus={fokus} onPilih={pilihTitik} />
          <div style={{ fontSize: 10, color: "var(--td)", marginTop: 4 }}>
            {bolehKelola
              ? "Cari lokasinya, ketuk titik cabang di peta atau geser pin merah. Lingkaran hijau = area absen. Jangan lupa tekan Simpan."
              : "Lingkaran hijau = area absen cabang ini."}
          </div>
        </div>
      )}
    </form>
  );
}
