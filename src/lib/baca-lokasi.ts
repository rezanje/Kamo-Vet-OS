// Baca titik lokasi HP saat absen + sebab gagalnya, supaya staf tahu apa yang harus dibetulkan.
// Dipakai tombol absen (browser) dan server action (hanya kalimatnya).

export type SebabLokasi = "izin" | "sinyal" | "lama" | "browser";
export type HasilLokasi = { ok: true; lat: number; lng: number } | { ok: false; sebab: SebabLokasi };

// Kode Geolocation API: 1 = izin ditolak, 2 = posisi tak tersedia, 3 = waktu habis.
const SEBAB: Record<number, SebabLokasi> = { 1: "izin", 2: "sinyal", 3: "lama" };

const PERCOBAAN: PositionOptions[] = [
  { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 },
  // GPS lemah di dalam gedung: ulang sekali memakai Wi-Fi/seluler. Radius tetap diperiksa server.
  { enableHighAccuracy: false, timeout: 15_000, maximumAge: 60_000 },
];

export async function bacaLokasiHp(geo: Geolocation | undefined, saatUlang?: () => void): Promise<HasilLokasi> {
  if (!geo) return { ok: false, sebab: "browser" };
  let hasil: HasilLokasi = { ok: false, sebab: "sinyal" };
  for (const [i, opsi] of PERCOBAAN.entries()) {
    if (i > 0) saatUlang?.();
    hasil = await new Promise<HasilLokasi>((selesai) => geo.getCurrentPosition(
      (pos) => selesai({ ok: true, lat: pos.coords.latitude, lng: pos.coords.longitude }),
      (e) => selesai({ ok: false, sebab: SEBAB[e.code] ?? "sinyal" }),
      opsi,
    ));
    if (hasil.ok || hasil.sebab === "izin") return hasil;   // izin ditolak: mengulang tidak ada gunanya
  }
  return hasil;
}

const PESAN: Record<SebabLokasi, string> = {
  izin: "Izin lokasi di HP belum nyala. iPhone: buka Settings > Privacy & Security > Location Services, nyalakan, lalu izinkan Safari Websites (atau Chrome). Android: nyalakan Lokasi, lalu izinkan lokasi untuk browser. Setelah itu buka ulang halaman ini dan absen lagi.",
  sinyal: "HP belum mendapat titik lokasi. Pastikan lokasi HP dan Wi-Fi menyala, pindah ke dekat jendela atau pintu, lalu coba lagi.",
  lama: "Lokasi HP terlalu lama terbaca. Pindah ke dekat jendela atau pintu, tunggu sebentar, lalu coba lagi.",
  browser: "Browser ini tidak bisa membaca lokasi. Buka lewat Safari atau Chrome, lalu coba lagi.",
};

/** Kalimat untuk sebab yang dikirim tombol absen; null bila tidak dikenal (versi lama / isian lain). */
export function pesanSebabLokasi(sebab: unknown): string | null {
  return typeof sebab === "string" && Object.hasOwn(PESAN, sebab) ? PESAN[sebab as SebabLokasi] : null;
}
