// "Kembali" ikut halaman asal (permintaan Andri, 17 Des 2026).
//
// Masalah: buka struk dari Kartu Stok / Faktur Penjualan, lalu Kembali selalu ke daftar Penjualan.
// Cara kerja: halaman asal menempelkan alamatnya sendiri (path + filter) pada tautan ke detail penjualan
// sebagai `?from=<alamat>`; detail memakai alamat itu untuk tombol Kembali. Bila tidak ada `from` yang sah,
// perilaku lama (daftar yang diingat BackLink, lalu /penjualan).
//
// Keamanan: `from` datang dari URL sehingga tidak dipercaya. Hanya alamat internal polos yang diterima
// (diawali "/", bukan "//", tanpa backslash/spasi/kontrol/hash, tidak ke /api, /auth, /login) dan alamat
// harus identik dengan hasil normalisasi URL (tidak ada "..", tidak ada trik penyandian).
import { queryUntukDiingat } from "./menu-last-path";

const MAKS_PANJANG = 500;
const DASAR = "http://asal.invalid";
const DITOLAK = /^\/(?:api|auth|login|logout)(?:[/?]|$)/i;
const TIDAK_BOLEH = /[\u0000-\u0020\u007f\\#]/;
const DETAIL_PENJUALAN = /^\/penjualan\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Alamat asal yang aman (path + query internal) atau null. */
export function asalAman(input: unknown): string | null {
  if (typeof input !== "string" || input.length === 0 || input.length > MAKS_PANJANG) return null;
  if (!input.startsWith("/") || input.startsWith("//") || TIDAK_BOLEH.test(input) || DITOLAK.test(input)) return null;
  let url: URL;
  try { url = new URL(input, DASAR); } catch { return null; }
  if (url.origin !== DASAR || url.pathname + url.search !== input) return null;
  return input;
}

/** Tempelkan `from` hanya pada tautan detail penjualan (`/penjualan/<uuid>`); tautan lain apa adanya. */
export function denganAsal(href: string, asal: unknown): string {
  const aman = asalAman(asal);
  if (!aman || !DETAIL_PENJUALAN.test(href)) return href;
  return `${href}?from=${encodeURIComponent(aman)}`;
}

/** Alamat halaman ini sendiri dari path + searchParams (tanpa pesan sekali pakai seperti success/error). */
export function alamatAsal(pathname: string, sp: Record<string, string | string[] | undefined>): string {
  const params = new URLSearchParams();
  for (const [kunci, nilai] of Object.entries(sp)) {
    if (nilai === undefined) continue;
    for (const v of Array.isArray(nilai) ? nilai : [nilai]) params.append(kunci, v);
  }
  const query = queryUntukDiingat(params.toString());
  return query ? `${pathname}?${query}` : pathname;
}

/** Tujuan Kembali di detail penjualan: asal yang sah (bukan detail itu sendiri), selain itu daftar bawaan. */
export function hrefKembaliPenjualan(from: unknown, online: boolean, id: string): string {
  const asal = asalAman(from);
  const bawaan = online ? "/penjualan/online" : "/penjualan";
  if (!asal) return bawaan;
  const path = asal.split("?")[0];
  return path === `/penjualan/${id}` || path === `/penjualan/online/${id}` ? bawaan : asal;
}
