// Pengumuman fitur baru + langkah walkthrough (murni; dites di __tests__/pengumuman.test.ts).
// Batas di sini sama dengan yang ditegakkan database (20261231200000_pengumuman_fitur.sql).
import { bolehBukaPath, type AturanTersimpan } from "./akses";
import { MODULES, TILES } from "./nav";
import { labelPeranAkun } from "./peran-vs-jabatan";

/**
 * halaman: jalur tempat langkah ini dikerjakan ("" = halaman mana pun yang sedang terbuka).
 * sasaran: tulisan di tombol/kolom yang disorot, boleh beberapa pilihan dipisah "|" ("" = tanpa sorotan).
 */
export type LangkahTur = { halaman: string; sasaran: string; keterangan: string };
export type Pengumuman = { id: string; judul: string; isi: string; langkah: LangkahTur[] };
export type PengumumanAdmin = Pengumuman & { peran: string[]; aktif: boolean; created_at: string; jumlah_sasaran: number; jumlah_paham: number };

export const PERAN_PENGUMUMAN = ["OWNER", "ADMIN", "ADMIN_UMUM", "FINANCE", "DOCTOR", "STAFF"].map((id) => ({ id, label: labelPeranAkun(id) }));
export const JUDUL_MAX = 120, ISI_MAX = 400, LANGKAH_MAX = 12, SASARAN_MAX = 120, KETERANGAN_MAX = 300;

const JALUR = /^\/([a-z0-9_-]+(\/[a-z0-9_-]+)*)?$/;
export const jalurSah = (path: string) => path.length <= 200 && JALUR.test(path);

/** Bentuk tak dikenal dibuang seluruhnya: setengah walkthrough lebih membingungkan daripada tidak ada. */
export function bacaLangkah(value: unknown): LangkahTur[] {
  if (!Array.isArray(value)) return [];
  const hasil: LangkahTur[] = [];
  for (const x of value) {
    if (!x || typeof x !== "object") return [];
    const { halaman, sasaran, keterangan } = x as Record<string, unknown>;
    if (typeof halaman !== "string" || typeof sasaran !== "string" || typeof keterangan !== "string") return [];
    if (halaman !== "" && !jalurSah(halaman)) return [];
    hasil.push({ halaman, sasaran, keterangan });
  }
  return hasil;
}

export type IsianPengumuman = { judul: string; isi: string; peran: string[]; langkah: LangkahTur[]; aktif: boolean };

/** Rapikan + periksa isian admin. Mengembalikan pesan yang bisa langsung dibaca admin bila ada yang salah. */
export function periksaPengumuman(mentah: { judul: string; isi: string; peran: string[]; langkah: string; aktif: boolean }): { data: IsianPengumuman } | { salah: string } {
  const judul = mentah.judul.trim(), isi = mentah.isi.trim();
  if (!judul) return { salah: "Judul wajib diisi." };
  if (judul.length > JUDUL_MAX) return { salah: `Judul maksimal ${JUDUL_MAX} huruf.` };
  if (isi.length > ISI_MAX) return { salah: `Penjelasan maksimal ${ISI_MAX} huruf.` };
  const peran = PERAN_PENGUMUMAN.map((p) => p.id).filter((id) => mentah.peran.includes(id));
  if (peran.length === 0) return { salah: "Pilih minimal satu peran yang perlu melihat pengumuman ini." };

  let parsed: unknown;
  try { parsed = JSON.parse(mentah.langkah || "[]"); } catch { parsed = null; }
  const langkah = bacaLangkah(parsed).map((l) => ({ halaman: l.halaman, sasaran: l.sasaran.trim(), keterangan: l.keterangan.trim() }));
  if (!Array.isArray(parsed) || langkah.length !== parsed.length) return { salah: "Langkah walkthrough tidak terbaca. Muat ulang halaman lalu coba lagi." };
  if (langkah.length > LANGKAH_MAX) return { salah: `Maksimal ${LANGKAH_MAX} langkah.` };
  if (langkah[0] && !langkah[0].halaman) return { salah: "Langkah 1: pilih halamannya dulu." };
  for (const [i, l] of langkah.entries()) {
    if (!l.keterangan) return { salah: `Langkah ${i + 1}: keterangan wajib diisi.` };
    if (l.keterangan.length > KETERANGAN_MAX) return { salah: `Langkah ${i + 1}: keterangan maksimal ${KETERANGAN_MAX} huruf.` };
    if (l.sasaran.length > SASARAN_MAX) return { salah: `Langkah ${i + 1}: tulisan tombol maksimal ${SASARAN_MAX} huruf.` };
  }
  return { data: { judul, isi, peran, langkah, aktif: mentah.aktif } };
}

/** Akun yang tidak bisa membuka salah satu halaman langkahnya tidak ditawari: walkthrough-nya pasti buntu. */
export const bisaMenjalankan = (p: Pengumuman, role: string, aturan: AturanTersimpan): boolean =>
  p.langkah.every((l) => !l.halaman || bolehBukaPath(role, l.halaman, aturan));

/** Pilihan halaman untuk formulir admin, dikelompokkan per modul; satu halaman muncul sekali saja. */
export function pilihanHalaman(): { modul: string; halaman: { href: string; label: string }[] }[] {
  const sudah = new Set<string>(["/me", "/kasir"]);
  const grup = MODULES.map((m) => ({
    modul: m.label,
    halaman: (TILES[m.id] ?? []).flatMap((t) => {
      if (!t.href || !jalurSah(t.href) || sudah.has(t.href)) return [];
      sudah.add(t.href);
      return [{ href: t.href, label: t.label }];
    }),
  })).filter((g) => g.halaman.length > 0);
  return [{ modul: "Umum", halaman: [{ href: "/me", label: "Dashboard Pribadi" }, { href: "/kasir", label: "POS Kasir" }] }, ...grup];
}
