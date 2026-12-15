// Order marketplace yang belum cair terlalu lama = perlu ditanyakan ke Shopee / dicek pencairannya.
export const BATAS_HARI_BELUM_CAIR = 14;

const hariWIB = (iso: string): number => {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return NaN;
  const d = new Date(t + 7 * 3600_000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 86_400_000;
};

/** Selisih hari kalender WIB antara waktu order dan hariIni (YYYY-MM-DD, WIB). */
export function umurHariWIB(createdAt: string, hariIni: string): number {
  const a = hariWIB(createdAt), b = hariWIB(`${hariIni}T00:00:00+07:00`);
  return b - a;
}

export function belumCairTerlalu(r: { created_at: string; marketplace_status: string | null }, hariIni: string): boolean {
  if (r.marketplace_status !== "piutang") return false;
  const u = umurHariWIB(r.created_at, hariIni);
  return Number.isFinite(u) && u > BATAS_HARI_BELUM_CAIR;
}
