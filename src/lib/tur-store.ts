// Walkthrough yang sedang berjalan. Disimpan di sessionStorage karena langkahnya bisa pindah halaman,
// termasuk antar kerangka (kantor, kasir, dashboard pribadi) yang masing-masing memasang komponen baru.
import { bacaLangkah, type LangkahTur } from "./pengumuman";

/** ke === langkah.length berarti kartu penutup. coba = dijalankan admin dari halaman pengelola, tidak dicatat. */
export type TurAktif = { userId: string; id: string; judul: string; langkah: LangkahTur[]; ke: number; coba: boolean };

const KUNCI = "kamo.tur-fitur";
let tur: TurAktif | null = null;
let dibaca = false;
const pendengar = new Set<() => void>();

export function bacaTur(): TurAktif | null {
  if (dibaca || typeof window === "undefined") return tur;
  dibaca = true;
  try {
    const x = JSON.parse(sessionStorage.getItem(KUNCI) ?? "null") as TurAktif | null;
    const langkah = bacaLangkah(x?.langkah);
    if (x && langkah.length && Number.isInteger(x.ke) && x.ke >= 0 && x.ke <= langkah.length) {
      tur = { userId: String(x.userId), id: String(x.id), judul: String(x.judul), langkah, ke: x.ke, coba: x.coba === true };
    }
  } catch { /* penyimpanan diblokir/rusak: mulai tanpa walkthrough */ }
  return tur;
}

export function tulisTur(baru: TurAktif | null) {
  dibaca = true;
  tur = baru;
  try {
    if (baru) sessionStorage.setItem(KUNCI, JSON.stringify(baru)); else sessionStorage.removeItem(KUNCI);
  } catch { /* jalan terus dari memori */ }
  for (const f of pendengar) f();
}

export function dengarTur(f: () => void) {
  pendengar.add(f);
  return () => { pendengar.delete(f); };
}
