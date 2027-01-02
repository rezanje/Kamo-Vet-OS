import type { ShiftType } from "./shift";

export const ALL_BRANCHES = "all";
export const BRANCH_HEADER = "x-kamo-operational-branch";
export const MODE_HEADER = "x-kamo-operational-mode";
/** Terisi "1" bila cabang halaman ini diambil dari datanya sendiri, bukan dari cabang kerja yang dipilih. */
export const RECORD_HEADER = "x-kamo-operational-record";
export const branchCookie = (mode: ShiftType) => `kamo-branch-${mode}`;
export type BranchContext = { userId: string; branchId: string };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function operationalMode(path: string): ShiftType | null {
  if (path === "/kasir" || path.startsWith("/kasir/")) return "petshop";
  if (path === "/klinik" || path.startsWith("/klinik/")) return "klinik";
  return null;
}
export function parseBranchContext(value: string | undefined, userId: string): BranchContext | null {
  try {
    const parsed = JSON.parse(value ?? "null");
    return parsed?.userId === userId && typeof parsed.branchId === "string" && (uuid.test(parsed.branchId) || parsed.branchId === ALL_BRANCHES)
      ? { userId, branchId: parsed.branchId } : null;
  } catch { return null; }
}
export function branchTypeMatches(type: string, mode: ShiftType) {
  return type === "BOTH" || type === (mode === "klinik" ? "KLINIK" : "PETSHOP");
}
/** Halaman tujuan setelah memilih cabang/shift: hanya jalur internal di mode yang sama (tidak pernah ke luar aplikasi). */
export function safeNext(value: string | null | undefined, mode: ShiftType): string | null {
  if (!value || value.length > 500 || !/^\/(?!\/)[^\\\s]*$/.test(value)) return null;
  try {
    const url = new URL(value, "http://kamo.invalid");
    return url.origin === "http://kamo.invalid" && operationalMode(url.pathname) === mode ? url.pathname + url.search : null;
  } catch { return null; }
}
export const branchSelectionUrl = (mode: ShiftType, next?: string | null) => {
  const tujuan = safeNext(next, mode);
  return `/mulai/cabang?mode=${mode}${tujuan ? `&next=${encodeURIComponent(tujuan)}` : ""}`;
};

/**
 * Halaman detail satu dokumen: cabangnya sudah pasti (cabang dokumen itu), jadi pengguna tidak perlu memilih cabang dulu.
 * `select` membaca branch_id dokumen lewat RLS pemanggil tanpa header cabang: dokumen di luar hak akun = tidak terbaca.
 */
export type RecordLookup = { table: string; select: string; id: string };
const DETAIL: [RegExp, string, string][] = [
  [/^\/klinik\/(?:pembayaran|rekam-medis|antrian)\/([^/]+)(?:\/|$)/, "visits", "branch_id"],
  [/^\/klinik\/(?:rawat-inap|pet-hotel)\/([^/]+)(?:\/|$)/, "inpatient_records", "visits(branch_id)"],
  [/^\/klinik\/racik\/([^/]+)(?:\/|$)/, "compounding_recipes", "medical_records(visits(branch_id))"],
  [/^\/klinik\/consent\/([^/]+)(?:\/|$)/, "consents", "visits(branch_id)"],
  [/^\/kasir\/struk\/([^/]+)(?:\/|$)/, "sales", "branch_id"],
];
export function recordLookup(path: string, search?: URLSearchParams): RecordLookup | null {
  // "Mulai shift" dari sebuah tagihan: shift dibuka di cabang tagihan itu, tanpa memilih cabang lagi.
  const asal = path === "/klinik/shift" ? safeNext(search?.get("next"), "klinik") : null;
  if (asal) return recordLookup(asal.split("?")[0]);
  for (const [pola, table, select] of DETAIL) {
    const id = pola.exec(path)?.[1];
    if (id && uuid.test(id)) return { table, select, id };
  }
  return null;
}
/** branch_id dari hasil baca di atas (relasi bisa berupa objek atau daftar berisi satu). */
export function recordBranchId(row: unknown): string | null {
  let isi = row as Record<string, unknown> | unknown[] | null | undefined;
  for (let i = 0; i < 6 && isi; i++) {
    if (Array.isArray(isi)) { isi = isi[0] as Record<string, unknown>; continue; }
    if (typeof isi.branch_id === "string") return isi.branch_id;
    isi = (isi.visits ?? isi.medical_records) as Record<string, unknown> | null;
  }
  return null;
}
