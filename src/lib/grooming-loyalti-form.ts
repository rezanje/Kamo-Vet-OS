// Pembaca formulir pengaturan Grooming Loyalti (murni; dites di grooming-loyalti-form.test.ts). Database tetap memvalidasi ulang semuanya.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TGL = /^\d{4}-\d{2}-\d{2}$/;

/** Pesan database (LG_*) -> kalimat untuk pemilik. */
export function pesanSimpan(raw: string | undefined): string {
  const m = (raw ?? "").replace(/^.*?LG_[A-Z_]+:\s*/, "");
  if (/LG_AKSES/.test(raw ?? "")) return "Hanya Owner, Admin, atau Admin Umum yang boleh mengubah pengaturan ini.";
  return m && m !== raw ? m : "Gagal menyimpan pengaturan grooming loyalti. Muat ulang halaman lalu coba lagi.";
}

/** Pesan bila program diaktifkan tanpa nilai minimum per stempel (M-3, review 3): database juga menolak (LG_MINIMUM_WAJIB). */
export const MINIMUM_WAJIB = "Nilai minimum per stempel (Rp) wajib lebih dari 0 agar program boleh aktif. Isi angka, misalnya setengah dari harga grooming termurah.";

/** Nilai minimum per stempel (Rp; 0 hanya boleh bila program dimatikan). Kosong = 0. Angka tidak valid / negatif = pesan. */
export function bacaMinimum(raw: FormDataEntryValue | null): number | string {
  const s = String(raw ?? "").trim().replace(/[.\s]/g, "").replace(",", ".");
  if (s === "") return 0;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0 || n > 100000000) return "Nilai minimum per stempel harus angka 0 sampai 100.000.000.";
  return Math.round(n * 100) / 100;
}

export function bacaDaftar(formData: FormData, nama: string): string[] {
  return [...new Set(formData.getAll(nama).map(String).filter((x) => UUID.test(x)))];
}

export function bacaPeriode(formData: FormData): { dari: string; sampai: string; catatan: string }[] | string {
  const dari = formData.getAll("periode_dari").map(String), sampai = formData.getAll("periode_sampai").map(String), catatan = formData.getAll("periode_catatan").map(String);
  const out: { dari: string; sampai: string; catatan: string }[] = [];
  for (let i = 0; i < dari.length; i++) {
    const d = dari[i].trim(), s = sampai[i]?.trim() ?? "", c = (catatan[i] ?? "").trim();
    if (!d && !s && !c) continue;
    if (!TGL.test(d) || !TGL.test(s)) return "Periode tidak dihitung: isi tanggal dari dan sampai dengan lengkap (atau kosongkan barisnya).";
    if (s < d) return "Periode tidak dihitung: tanggal sampai tidak boleh lebih awal dari tanggal dari.";
    out.push({ dari: d, sampai: s, catatan: c.slice(0, 200) });
  }
  return out;
}

