"use client";

// Peta pemilih titik absen cabang. Dimuat hanya di browser (next/dynamic, ssr: false)
// karena Leaflet butuh window. Ubin peta dari OpenStreetMap: gratis, tanpa kunci API,
// wajib mencantumkan atribusi.
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { useEffect, useRef } from "react";
import { PUSAT_PETA_BAWAAN, bulatkanKoordinat } from "@/lib/lokasi";

type Props = {
  lat: number | null;
  lng: number | null;
  radius: number;
  bisaUbah: boolean;
  /** Hasil pencarian terakhir: peta didekatkan ke sini (objek baru = fokus ulang). */
  fokus?: { lat: number; lng: number } | null;
  onPilih: (lat: number, lng: number) => void;
};

// Pin berbentuk div: ikon gambar bawaan Leaflet rusak jalurnya bila dibundel.
const ikonPin = L.divIcon({
  className: "kamo-pin",
  html: '<span style="display:block;width:22px;height:22px;border-radius:50% 50% 50% 0;background:#dc2626;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4);transform:rotate(-45deg)"></span>',
  iconSize: [22, 22],
  iconAnchor: [11, 22],
});

export default function PetaLokasi({ lat, lng, radius, bisaUbah, fokus, onPilih }: Props) {
  const wadah = useRef<HTMLDivElement>(null);
  const peta = useRef<L.Map | null>(null);
  const pin = useRef<L.Marker | null>(null);
  const lingkar = useRef<L.Circle | null>(null);
  const pilih = useRef(onPilih);
  useEffect(() => { pilih.current = onPilih; }, [onPilih]);

  // Buat peta sekali.
  useEffect(() => {
    if (!wadah.current) return;
    const ada = lat !== null && lng !== null;
    const m = L.map(wadah.current, { scrollWheelZoom: false }).setView(
      ada ? [lat, lng] : [PUSAT_PETA_BAWAAN.lat, PUSAT_PETA_BAWAAN.lng],
      ada ? 17 : 12,
    );
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>',
    }).addTo(m);
    if (bisaUbah) {
      m.on("click", (e: L.LeafletMouseEvent) => {
        pilih.current(bulatkanKoordinat(e.latlng.lat), bulatkanKoordinat(e.latlng.lng));
      });
    }
    peta.current = m;
    return () => {
      m.remove();
      peta.current = null; pin.current = null; lingkar.current = null;
    };
    // Peta hanya dibuat ulang bila izin ubah berubah; titik disinkronkan efek di bawah.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bisaUbah]);

  // Sinkronkan pin + lingkaran radius dengan isi kolom.
  useEffect(() => {
    const m = peta.current;
    if (!m) return;
    if (lat === null || lng === null) {
      pin.current?.remove(); pin.current = null;
      lingkar.current?.remove(); lingkar.current = null;
      return;
    }
    const titik = L.latLng(lat, lng);
    const r = Number.isFinite(radius) && radius > 0 ? radius : 0;
    if (!pin.current) {
      pin.current = L.marker(titik, { icon: ikonPin, draggable: bisaUbah, keyboard: false }).addTo(m);
      pin.current.on("dragend", () => {
        const p = pin.current?.getLatLng();
        if (p) pilih.current(bulatkanKoordinat(p.lat), bulatkanKoordinat(p.lng));
      });
      // Titik pertama (tap di peta jauh / GPS): dekatkan supaya pin bisa digeser presisi.
      m.setView(titik, Math.max(m.getZoom(), 17));
    } else {
      pin.current.setLatLng(titik);
    }
    if (!lingkar.current) {
      lingkar.current = L.circle(titik, { radius: r, color: "#16a34a", weight: 1.5, fillOpacity: 0.12, interactive: false }).addTo(m);
    } else {
      lingkar.current.setLatLng(titik).setRadius(r);
    }
    if (!m.getBounds().contains(titik)) m.panTo(titik);
  }, [lat, lng, radius, bisaUbah]);

  useEffect(() => {
    if (fokus) peta.current?.setView([fokus.lat, fokus.lng], 17);
  }, [fokus]);

  // isolation: lapisan Leaflet (z-index s/d 1000) tidak menimpa menu/topbar aplikasi.
  return (
    <div
      ref={wadah}
      data-testid="peta-lokasi"
      role="region"
      aria-label="Peta titik cabang"
      style={{ height: 280, width: "100%", borderRadius: 6, border: ".5px solid var(--bd)", isolation: "isolate", cursor: bisaUbah ? "crosshair" : undefined }}
    />
  );
}
