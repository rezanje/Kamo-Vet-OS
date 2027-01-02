// Jarak titik ke titik untuk absen berlokasi (migrasi 0087).
// Murni, dites di __tests__/lokasi.test.ts.

const R_BUMI_M = 6_371_000;
const rad = (d: number) => (d * Math.PI) / 180;

// Haversine — cukup akurat untuk jarak ratusan meter dan tidak butuh library.
export function jarakMeter(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R_BUMI_M * Math.asin(Math.min(1, Math.sqrt(a))));
}

export function validasiKoordinat(lat: number, lng: number): string | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return "Koordinat tidak valid";
  if (lat < -90 || lat > 90) return "Lintang (latitude) harus antara -90 dan 90";
  if (lng < -180 || lng > 180) return "Bujur (longitude) harus antara -180 dan 180";
  return null;
}

// Titik dari peta / GPS dibulatkan 6 desimal (~10 cm): cukup untuk radius absen,
// dan kolom lintang/bujur tidak terisi angka sepanjang 15 digit.
export function bulatkanKoordinat(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

// Pusat peta saat cabang belum punya titik (Bogor, tempat mayoritas cabang).
export const PUSAT_PETA_BAWAAN = { lat: -6.5971, lng: 106.7991 } as const;

// Kode error Geolocation API: 1 = izin ditolak, 2 = posisi tak tersedia, 3 = waktu habis.
export function pesanGagalGps(kode: number | null): string {
  if (kode === 1) return "Izin lokasi ditolak. Izinkan akses lokasi untuk situs ini di pengaturan browser, lalu coba lagi.";
  if (kode === 2) return "Lokasi HP belum terbaca. Nyalakan GPS / lokasi HP, lalu coba lagi.";
  if (kode === 3) return "Lokasi terlalu lama terbaca. Coba lagi di tempat terbuka atau dekat jendela.";
  return "Browser ini tidak bisa membaca lokasi. Pilih titik di peta atau isi angka manual.";
}

// GPS dengan akurasi lebih kasar dari radius absen berisiko menaruh titik di luar
// cabang; admin diberi peringatan, bukan diblokir.
export function peringatanAkurasi(akurasiM: number, radiusM: number): string | null {
  if (!Number.isFinite(akurasiM) || akurasiM <= 0) return null;
  const bulat = Math.round(akurasiM);
  if (Number.isFinite(radiusM) && radiusM > 0 && akurasiM > radiusM / 2) {
    return `Akurasi GPS sekitar ${bulat} m, cukup kasar dibanding radius ${radiusM} m. Cek pin di peta, geser kalau meleset.`;
  }
  return `Akurasi GPS sekitar ${bulat} m.`;
}
