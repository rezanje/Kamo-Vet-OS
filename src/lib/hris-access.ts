export const PERAN_PENGELOLA_HRIS = ["OWNER", "ADMIN", "ADMIN_UMUM"] as const;

export function bolehKelolaHris(role: string): boolean {
  return PERAN_PENGELOLA_HRIS.includes(role as (typeof PERAN_PENGELOLA_HRIS)[number]);
}

export function bolehKelolaPayroll(role: string): boolean {
  return role === "OWNER";
}

/** Lihat slip dan bayar gaji. FINANCE membayar, tetapi tidak menghitung atau mengubah angkanya (itu bolehKelolaPayroll). */
export function bolehBayarPayroll(role: string): boolean {
  return role === "OWNER" || role === "FINANCE";
}

export function bolehLihatDataPribadi(role: string): boolean {
  return role === "STAFF" || role === "DOCTOR";
}
