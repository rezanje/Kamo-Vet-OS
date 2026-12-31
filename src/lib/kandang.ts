// Nomor kandang rawat inap & pet hotel: daftar kandang per cabang, penghuni, keterisian, dan catat cepat pemantauan.
// Logika murni (tanpa database/React). Aturannya ditegakkan lagi di database: migrasi 20261231990000. Dites di __tests__/kandang.test.ts.
import type { StayType } from "./inpatient-stay";

export type Peruntukan = "ranap" | "pet_hotel" | "semua";
export const PERUNTUKAN: readonly { id: Peruntukan; label: string }[] = [
  { id: "semua", label: "Ranap & pet hotel" }, { id: "ranap", label: "Ranap (sakit)" }, { id: "pet_hotel", label: "Pet hotel" },
];
export const labelPeruntukan = (id: string) => PERUNTUKAN.find((p) => p.id === id)?.label ?? id;
export const parsePeruntukan = (v: unknown): Peruntukan | null => PERUNTUKAN.find((p) => p.id === v)?.id ?? null;

export type Penghuni = {
  stay_id: string; branch_id: string; branch_name: string; stay_type: StayType; condition_status: string; admitted_at: string;
  masuk_at?: string | null; pet_name: string | null; species: string | null; owner_name: string | null;
};
export type Kandang = { id: string; branch_id: string; branch_name: string; code: string; peruntukan: Peruntukan; catatan: string | null; is_active: boolean; penghuni: Penghuni[] };
export type PapanKandang = { kandang: Kandang[]; tanpa_kandang: Penghuni[] };
export type Keterisian = {
  per_hari: { tanggal: string; tersedia: number; terisi: number }[];
  per_cabang: { branch_id: string; branch_name: string; tersedia: number; terisi: number }[];
};

export const KODE_MAKS = 20;
export const KANDANG_MAKS = 100;
const urutAlami = new Intl.Collator("id", { numeric: true, sensitivity: "base" });
export const urutkanKode = <T extends { code: string }>(rows: readonly T[]): T[] => [...rows].sort((a, b) => urutAlami.compare(a.code, b.code));

/** "R1-R10, VIP 1" menjadi daftar nomor. Nol di depan dipertahankan (R01-R03). Bukan rentang yang jelas = dianggap satu nomor ("LT2-A"). */
export function uraikanNomorKandang(teks: string): { ok: true; codes: string[] } | { ok: false; error: string } {
  const codes: string[] = [];
  const sudah = new Set<string>();
  for (const mentah of teks.split(/[,;\n]+/)) {
    const bagian = mentah.trim().replace(/\s+/g, " ");
    if (!bagian) continue;
    const m = /^(.*?)(\d+)\s*(?:-|–|s\/d|sampai)\s*(.*?)(\d+)$/i.exec(bagian);
    let isi = [bagian];
    if (m && (m[3].trim() === "" || m[3].trim().toLowerCase() === m[1].trim().toLowerCase())) {
      const awal = Number(m[2]), akhir = Number(m[4]);
      if (akhir < awal) return { ok: false, error: `Rentang ${bagian} terbalik. Tulis dari nomor kecil ke besar.` };
      if (akhir - awal >= KANDANG_MAKS) return { ok: false, error: `Paling banyak ${KANDANG_MAKS} kandang sekali tambah.` };
      const lebar = m[2].startsWith("0") ? m[2].length : 0;
      isi = Array.from({ length: akhir - awal + 1 }, (_, i) => `${m[1]}${String(awal + i).padStart(lebar, "0")}`);
    }
    for (const code of isi) {
      if (code.length > KODE_MAKS) return { ok: false, error: `Nomor ${code} terlalu panjang (paling panjang ${KODE_MAKS} huruf).` };
      const kunci = code.toLowerCase();
      if (sudah.has(kunci)) return { ok: false, error: `Nomor ${code} ditulis dua kali.` };
      sudah.add(kunci); codes.push(code);
    }
  }
  if (!codes.length) return { ok: false, error: "Tulis minimal satu nomor kandang." };
  if (codes.length > KANDANG_MAKS) return { ok: false, error: `Paling banyak ${KANDANG_MAKS} kandang sekali tambah.` };
  return { ok: true, codes };
}

export const persen = (terisi: number, tersedia: number): number | null => (tersedia > 0 ? Math.round((terisi / tersedia) * 100) : null);

/** Hitungan saat ini: hanya kandang yang dipakai. Kandang berisi dua hewan tetap satu kandang terisi. */
export function ringkasKandang(kandang: readonly Kandang[]) {
  const aktif = kandang.filter((k) => k.is_active);
  const terisi = aktif.filter((k) => k.penghuni.length > 0).length;
  return { total: aktif.length, terisi, kosong: aktif.length - terisi, persen: persen(terisi, aktif.length) };
}

export const namaPenghuni = (k: Pick<Kandang, "penghuni">) => k.penghuni.map((p) => p.pet_name ?? "tanpa nama").join(", ");
export const cocokTipe = (k: Pick<Kandang, "peruntukan">, tipe: StayType) => k.peruntukan === "semua" || k.peruntukan === (tipe === "pet_hotel" ? "pet_hotel" : "ranap");

/** Pilihan kandang satu cabang untuk satu tipe: kosong yang cocok, kosong peruntukan lain, lalu yang terisi (perlu centang berbagi). */
export function kelompokPilihan(kandang: readonly Kandang[], branchId: string, tipe: StayType, stayId?: string) {
  const rows = urutkanKode(kandang.filter((k) => k.branch_id === branchId && k.is_active && !k.penghuni.some((p) => p.stay_id === stayId)));
  const kosong = rows.filter((k) => !k.penghuni.length);
  return { cocok: kosong.filter((k) => cocokTipe(k, tipe)), lain: kosong.filter((k) => !cocokTipe(k, tipe)), terisi: rows.filter((k) => k.penghuni.length > 0) };
}

/** Kandang per rawat inap, untuk label di daftar. */
export function kandangPerPasien(papan: PapanKandang | null): Map<string, Kandang> {
  const out = new Map<string, Kandang>();
  for (const k of papan?.kandang ?? []) for (const p of k.penghuni) out.set(p.stay_id, k);
  return out;
}
export const cabangPunyaKandang = (papan: PapanKandang | null, branchId: string) => !!papan?.kandang.some((k) => k.is_active && k.branch_id === branchId);

// ───────────── catat cepat ─────────────
export type Ketuk = { id: string; label: string; grup: string | null; ikon: string; nada: "g" | "o" | "r" | "b" };
/** Urutan, tulisan, dan kelompok harus sama dengan fungsi database clinic_inpatient_quick_log (dijaga tes). Satu pilihan per kelompok. */
export const TOMBOL_KETUK: readonly Ketuk[] = [
  { id: "makan_habis", label: "Makan habis", grup: "makan", ikon: "ti-bowl", nada: "g" },
  { id: "makan_sisa", label: "Makan sisa", grup: "makan", ikon: "ti-bowl", nada: "o" },
  { id: "makan_tidak", label: "Tidak mau makan", grup: "makan", ikon: "ti-bowl", nada: "r" },
  { id: "minum", label: "Minum", grup: "minum", ikon: "ti-droplet", nada: "g" },
  { id: "minum_tidak", label: "Tidak mau minum", grup: "minum", ikon: "ti-droplet-off", nada: "r" },
  { id: "obat", label: "Obat diberikan", grup: null, ikon: "ti-pill", nada: "b" },
  { id: "bab_normal", label: "BAB normal", grup: "bab", ikon: "ti-circle-check", nada: "g" },
  { id: "bab_lembek", label: "BAB lembek", grup: "bab", ikon: "ti-alert-circle", nada: "o" },
  { id: "bab_cair", label: "BAB cair", grup: "bab", ikon: "ti-alert-circle", nada: "r" },
  { id: "pipis", label: "Pipis", grup: "pipis", ikon: "ti-droplet", nada: "g" },
  { id: "muntah", label: "Muntah", grup: null, ikon: "ti-alert-circle", nada: "r" },
  { id: "aktif", label: "Aktif", grup: "gerak", ikon: "ti-paw", nada: "g" },
  { id: "lemas", label: "Lemas", grup: "gerak", ikon: "ti-paw", nada: "o" },
  { id: "tidur", label: "Tidur nyenyak", grup: null, ikon: "ti-moon", nada: "g" },
  { id: "kandang_bersih", label: "Kandang dibersihkan", grup: null, ikon: "ti-sparkles", nada: "b" },
];

/** Ketuk = pilih, ketuk lagi = batal; pilihan lain dalam kelompok yang sama otomatis lepas. */
export function ketuk(terpilih: readonly string[], id: string): string[] {
  if (terpilih.includes(id)) return terpilih.filter((x) => x !== id);
  const grup = TOMBOL_KETUK.find((t) => t.id === id)?.grup;
  return [...terpilih.filter((x) => !grup || TOMBOL_KETUK.find((t) => t.id === x)?.grup !== grup), id];
}

// ───────────── galat ramah ─────────────
export function pesanGalatKandang(error: { message?: string; code?: string } | null | undefined): string {
  const msg = error?.message ?? "";
  const m = /(?:ACCESS_DENIED|KANDANG_[A-Z]+|CATAT_CEPAT_[A-Z]+|IDEMPOTENCY_CONFLICT): ([^\n]+)/.exec(msg);
  if (m) return m[1].charAt(0).toUpperCase() + m[1].slice(1) + (/[.!?]$/.test(m[1]) ? "" : ".");
  if (/CARE_INVALID/.test(msg)) return "Pilih paramedis yang bertugas di cabang ini.";
  if (/ADMIN_ONLINE_FUNCTION_DENIED/.test(msg)) return "Peran Admin Online tidak dapat memakai fitur ini.";
  if (error?.code === "PGRST202" || error?.code === "42883") return "Fitur kandang belum aktif di database. Hubungi admin.";
  if (/row-level security|permission denied|JWT|ACCESS_DENIED/i.test(msg)) return "Akses ditolak untuk akun atau cabang ini.";
  return "Belum tersimpan. Muat ulang halaman lalu coba lagi.";
}
