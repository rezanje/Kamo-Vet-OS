// Pencarian titik cabang untuk peta absen: nama tempat / alamat lewat Nominatim
// (data OpenStreetMap), atau tempelan link Google Maps / pasangan koordinat.
// Aturan pakai Nominatim (operations.osmfoundation.org/policies/nominatim):
// maks 1 permintaan per detik, hasil wajib di-cache, dan DILARANG autocomplete —
// jadi pencarian hanya jalan saat tombol Cari / Enter ditekan, bukan tiap ketikan.

export type TitikTempel = { lat: number; lng: number; kiraKira: boolean };
export type HasilLokasi = { id: string; nama: string; alamat: string; lat: number; lng: number; kiraKira: boolean };

const DESIMAL = String.raw`(-?\d{1,3}(?:\.\d+)?)`;
const PASANGAN = new RegExp(String.raw`^\(?\s*${DESIMAL}\s*[,;\s]\s*${DESIMAL}\s*\)?$`);

export function diIndonesia(lat: number, lng: number): boolean {
  return lat >= -11.5 && lat <= 6.5 && lng >= 94.5 && lng <= 141.5;
}

const titik = (a: string, b: string, kiraKira = false): TitikTempel => ({ lat: Number(a), lng: Number(b), kiraKira });

export function linkMapsPendek(teks: string): boolean {
  return /^(https?:\/\/)?(maps\.app\.goo\.gl|goo\.gl\/maps)\//i.test(teks.trim());
}

export function linkWeb(teks: string): boolean {
  return /^https?:\/\//i.test(teks.trim()) || linkMapsPendek(teks);
}

// null = bukan koordinat / link yang memuat koordinat.
export function bacaTempelan(teks: string): TitikTempel | null {
  const t = teks.trim();
  const polos = PASANGAN.exec(t);
  if (polos) return titik(polos[1], polos[2]);
  if (!/^https?:\/\//i.test(t)) return null;
  let url: URL;
  try { url = new URL(t); } catch { return null; }
  if (!/(^|\.)google\.(com|[a-z]{2}|com?\.[a-z]{2})$/i.test(url.hostname)) return null;
  // !3d..!4d = pin tempatnya sendiri; @lat,lng hanya tengah layar, bisa meleset jauh.
  const pin = [...t.matchAll(new RegExp(`!3d${DESIMAL}!4d${DESIMAL}`, "g"))].at(-1);
  if (pin) return titik(pin[1], pin[2]);
  for (const k of ["q", "query", "ll", "destination"]) {
    const p = PASANGAN.exec(url.searchParams.get(k) ?? "");
    if (p) return titik(p[1], p[2]);
  }
  const layar = new RegExp(`/@${DESIMAL},${DESIMAL}`).exec(t);
  return layar ? titik(layar[1], layar[2], true) : null;
}

// Alamat Indonesia lengkap hampir tidak pernah cocok utuh di OpenStreetMap: nomor,
// RT/RW, dan singkatan dibuang, lalu dicoba dari yang paling rinci ke yang lebih umum.
export function variasiKueri(teks: string): string[] {
  const bersih = teks
    .replace(/\bRT\s*\.?\s*\d+\s*\/?\s*(RW\s*\.?\s*\d+)?/gi, "")
    .replace(/\bRW\s*\.?\s*\d+/gi, "")
    .replace(/\b(No|Nomor)\s*\.?\s*\d+\s*[A-Z]?\b(\s*dan\s*\d+\s*[A-Z]?\b)?/gi, "")
    .replace(/\b(Jl|Jln)\b\.?\s*/gi, "Jalan ")
    .replace(/\bKec\b\.?\s*/gi, "").replace(/\bKecamatan\s+/gi, "")
    .replace(/\b(Kab\b\.?|Kabupaten|Kota)\s+/gi, "")
    .replace(/\bSel\./gi, "Selatan").replace(/\bTim\./gi, "Timur").replace(/\bBar\./gi, "Barat")
    .replace(/\bRw\./g, "Rawa").replace(/\bLkr\./gi, "Lingkar")
    .replace(/\b\d{5}\b/g, "");
  const bagian = bersih.split(",").map((b) => b.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (bagian.length === 0) return [];
  const provinsi = /^(jawa (barat|tengah|timur)|banten|dki jakarta|indonesia)$/i;
  const inti = bagian.filter((b) => !provinsi.test(b));
  const pakai = inti.length ? inti : bagian;
  const kota = pakai[pakai.length - 1];
  const daftar = [pakai.join(", ")];
  if (pakai.length > 2) daftar.push(`${pakai[0]}, ${kota}`);
  // Kelurahan: bagian sebelum kecamatan dan kota.
  if (pakai.length > 2) daftar.push(`${pakai[Math.max(1, pakai.length - 3)]}, ${kota}`);
  return [...new Set(daftar)];
}

type BarisNominatim = { place_id: number; lat: string; lon: string; name?: string; display_name: string; category?: string };

export function petakanHasil(baris: BarisNominatim[]): HasilLokasi[] {
  return baris.flatMap((b) => {
    const lat = Number(b.lat), lng = Number(b.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return [];
    const nama = b.name?.trim() || b.display_name.split(",")[0].trim();
    return [{
      id: String(b.place_id), nama, alamat: b.display_name, lat, lng,
      // Jalan / wilayah = titik tengahnya, bukan bangunan cabang.
      kiraKira: ["highway", "boundary", "place", "landuse"].includes(b.category ?? ""),
    }];
  });
}

const cache = new Map<string, HasilLokasi[]>();
const JEDA_MS = 1100;
let giliran = 0;

async function tanya(q: string): Promise<HasilLokasi[]> {
  const kunci = q.toLowerCase();
  const ada = cache.get(kunci);
  if (ada) return ada;
  const mulai = Math.max(Date.now(), giliran);
  giliran = mulai + JEDA_MS;
  if (mulai > Date.now()) await new Promise((r) => setTimeout(r, mulai - Date.now()));
  const p = new URLSearchParams({
    q, format: "jsonv2", limit: "6", countrycodes: "id", "accept-language": "id",
    viewbox: "106.3,-6.0,108.0,-7.3", // Jabodetabek–Bandung diutamakan, tidak membatasi
  });
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${p}`, { signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`pencarian lokasi ${res.status}`);
  const hasil = petakanHasil(await res.json() as BarisNominatim[]);
  cache.set(kunci, hasil);
  return hasil;
}

// Berhenti di variasi pertama yang ada hasilnya. persis=false: yang cocok versi lebih umum.
export async function cariLokasi(teks: string): Promise<{ hasil: HasilLokasi[]; persis: boolean }> {
  const daftar = variasiKueri(teks);
  for (const [i, q] of daftar.entries()) {
    const hasil = await tanya(q);
    if (hasil.length) return { hasil, persis: i === 0 };
  }
  return { hasil: [], persis: true };
}

export function linkCariGoogleMaps(teks: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(teks.trim())}`;
}
