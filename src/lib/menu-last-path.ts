// Ingat halaman terakhir per modul (mis. laporan yang sedang dibuka beserta filternya),
// supaya pindah modul lalu kembali tidak melempar pengguna ke halaman utama modul.
// Disimpan per tab browser (sessionStorage), bukan per akun: aman dan hilang saat tab ditutup.

export const LAST_PATH_KEY = "vetos:last-path";

type Store = Pick<Storage, "getItem" | "setItem">;

/** Modul = segmen pertama path ("/laporan/penjualan-rinci" → "laporan"). Dashboard tidak diingat. */
export function moduleOf(pathname: string): string | null {
  const seg = pathname.split("/")[1] ?? "";
  return seg ? seg : null;
}

function read(store: Store | null | undefined): Record<string, string> {
  if (!store) return {};
  try {
    const raw = JSON.parse(store.getItem(LAST_PATH_KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** Hanya path internal milik modul itu sendiri yang boleh disimpan/dipakai. */
export function isSafeModulePath(moduleId: string, path: string): boolean {
  if (typeof path !== "string" || !path.startsWith(`/${moduleId}`)) return false;
  if (path.startsWith("//") || path.includes("\\")) return false;
  const rest = path.slice(moduleId.length + 1);
  return rest === "" || rest.startsWith("/") || rest.startsWith("?");
}

export function rememberPath(store: Store | null | undefined, pathname: string, search = ""): void {
  const mod = moduleOf(pathname);
  if (!store || !mod) return;
  const query = queryUntukDiingat(search);
  const full = `${pathname}${query ? `?${query}` : ""}`;
  if (!isSafeModulePath(mod, full)) return;
  if (sudahGagal(store, full)) return;
  const all = read(store);
  all[mod] = full;
  try {
    store.setItem(LAST_PATH_KEY, JSON.stringify(all));
  } catch {
    // Penyimpanan penuh/ditolak: abaikan, navigasi tetap jalan normal.
  }
}

/**
 * Tujuan klik menu modul. Kalau modul itu sedang aktif, klik = kembali ke halaman utama
 * modul (perilaku lama). Kalau modul lain, buka halaman terakhirnya bila ada.
 */
export function moduleHref(store: Store | null | undefined, moduleId: string, defaultHref: string, activeModuleId: string): string {
  if (moduleId === activeModuleId) return defaultHref;
  const saved = read(store)[moduleId];
  return saved && isSafeModulePath(moduleId, saved) && !sudahGagal(store, saved) ? saved : defaultHref;
}

// --- Laporan "dibekukan" di posisi terakhir (permintaan Reza 19 Nov 2026) ---
// Tab halaman dan kotak di Daftar Laporan hanya tahu alamat tanpa filter, sehingga kembali ke
// laporan = laporan kosong lagi. Simpan alamat lengkap terakhir tiap halaman laporan yang sudah
// ditampilkan (`tampil=1`, lihat src/lib/report-gate.ts) beserta filter dan halaman tabelnya,
// lalu pakai saat pengguna kembali ke halaman itu lewat tautan polos.

export const LAST_PAGE_URL_KEY = "vetos:last-page-url";

/** Parameter sekali pakai (pesan sukses/galat, tanda draf terkirim, mode ubah) — jangan ikut diingat. */
const SEKALI_PAKAI = /^(error|info|posted|hapus|edit|entry|koreksi_error|success(_.*)?|request_.*|draft_.*|replace_.*)$/;

/** Query tanpa parameter sekali pakai; "" bila tidak ada yang tersisa. */
export function queryUntukDiingat(search: string): string {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  for (const key of [...new Set(params.keys())]) if (SEKALI_PAKAI.test(key)) params.delete(key);
  return params.toString();
}

function pathPolos(path: string): boolean {
  return path.startsWith("/") && !path.startsWith("//") && !/[?#\\]/.test(path) && path !== "/";
}

export function rememberPageUrl(store: Store | null | undefined, pathname: string, search = ""): void {
  if (!store || !pathPolos(pathname)) return;
  const query = queryUntukDiingat(search);
  // Hanya laporan yang sudah ditampilkan; kunjungan polos tidak menghapus posisi terakhir.
  if (!new URLSearchParams(query).getAll("tampil").includes("1")) return;
  if (sudahGagal(store, `${pathname}?${query}`)) return;
  const all = readMap(store, LAST_PAGE_URL_KEY);
  all[pathname] = `${pathname}?${query}`;
  try {
    store.setItem(LAST_PAGE_URL_KEY, JSON.stringify(all));
  } catch {
    // Penyimpanan penuh/ditolak: abaikan, laporan tetap bisa dibuka seperti biasa.
  }
}

/**
 * Alamat tujuan saat kembali ke sebuah halaman laporan. Hanya berlaku untuk tautan polos
 * (tanpa filter); tautan yang sudah membawa filter sendiri (drill-down, konfigurasi tersimpan)
 * tidak diubah.
 */
export function lastPageUrl(store: Store | null | undefined, href: string): string {
  if (!store || !pathPolos(href)) return href;
  const saved = readMap(store, LAST_PAGE_URL_KEY)[href];
  return typeof saved === "string" && saved.startsWith(`${href}?`) && !/[#\\]/.test(saved) && !sudahGagal(store, saved) ? saved : href;
}

function readMap(store: Store, key: string): Record<string, string> {
  try {
    const raw = JSON.parse(store.getItem(key) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, string>) : {};
  } catch {
    return {};
  }
}

// --- Laporan yang jatuh ke kartu galat tidak boleh diingat (keluhan Andri 14 Des 2026) ---
// Rincian Penjualan rentang 1 Nov–12 Des gagal dibaca. Perekam posisi (IngatPosisiHalaman, di layout) tetap
// menyimpan alamat bertanda tampil=1, sehingga tab, menu Laporan, dan Daftar Laporan terus membuka alamat yang
// rusak, walau tabnya sudah ditutup. Kartu galat (laporan/error.tsx) menandai alamat itu: penyimpanan alamat
// menolaknya, pembaca mengabaikannya, dan catatan lama dihapus. Per tab browser (sessionStorage).

export const LAPORAN_GAGAL_KEY = "vetos:laporan-gagal";
const BATAS_GAGAL = 30;

function kanonik(pathname: string, search: string): string {
  const query = queryUntukDiingat(search);
  return query ? `${pathname}?${query}` : pathname;
}

function kunciAlamat(alamat: string): string {
  const at = alamat.indexOf("?");
  return at < 0 ? alamat : kanonik(alamat.slice(0, at), alamat.slice(at + 1));
}

function sudahGagal(store: Store | null | undefined, alamat: string): boolean {
  if (!store) return false;
  let daftar: unknown;
  try { daftar = JSON.parse(store.getItem(LAPORAN_GAGAL_KEY) ?? "[]"); } catch { return false; }
  return Array.isArray(daftar) && daftar.includes(kunciAlamat(alamat));
}

/** Tandai alamat laporan ini gagal dibaca dan hapus catatan posisinya (alamat polos tetap bisa dibuka). */
export function tandaiLaporanGagal(store: Store | null | undefined, pathname: string, search = ""): void {
  if (!store || !pathPolos(pathname)) return;
  const kunci = kanonik(pathname, search);
  try {
    const mentah = JSON.parse(store.getItem(LAPORAN_GAGAL_KEY) ?? "[]");
    const daftar: string[] = Array.isArray(mentah) ? mentah.filter((x): x is string => typeof x === "string") : [];
    if (!daftar.includes(kunci)) store.setItem(LAPORAN_GAGAL_KEY, JSON.stringify([...daftar, kunci].slice(-BATAS_GAGAL)));
    // Catatan yang sudah terlanjur tersimpan (versi lama atau sebelum galat): hapus bila sama persis.
    const halaman = readMap(store, LAST_PAGE_URL_KEY);
    if (typeof halaman[pathname] === "string" && kunciAlamat(halaman[pathname]) === kunci) {
      delete halaman[pathname];
      store.setItem(LAST_PAGE_URL_KEY, JSON.stringify(halaman));
    }
    const mod = moduleOf(pathname);
    const modul = read(store);
    if (mod && typeof modul[mod] === "string" && sudahGagal(store, modul[mod])) {
      delete modul[mod];
      store.setItem(LAST_PATH_KEY, JSON.stringify(modul));
    }
  } catch {
    // Penyimpanan penuh/rusak: abaikan; kartu galat tetap tampil.
  }
}
