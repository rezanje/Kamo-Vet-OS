// Gerbang kirim WA: SATU pemeriksaan (STOP per nomor, STOP/izin Pipeline, nomor valid) yang dibaca SEMUA jalur kirim
// (pengingat retensi, blast tagihan, struk, WA duka, dan nanti Antrian Kirim) SEBELUM pesan dicatat/dikirim.
// Keputusannya ada di database (fungsi wa_cek_kirim, migrasi 20261226400000); di sini hanya pemanggil yang GAGAL TERTUTUP:
// bila pemeriksaan tidak bisa dijalankan, pesan TIDAK dikirim.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

export type WaJalur = "retensi" | "tagihan" | "struk" | "duka";
export type WaGerbang = { boleh: boolean; kode: string; alasan: string };

const ALASAN: Record<string, string> = {
  NOMOR_TIDAK_VALID: "Nomor WhatsApp pelanggan tidak valid",
  STOP_NOMOR: "Pelanggan minta berhenti (STOP) — tidak dikirim",
  STOP_PELANGGAN: "Pelanggan minta berhenti (STOP) — tidak dikirim",
  BELUM_IZIN: "Pelanggan belum memberi izin pesan pengingat — tidak dikirim",
  GAGAL_CEK: "Pemeriksaan STOP/izin belum bisa dijalankan — pesan tidak dikirim",
};

export async function cekBolehKirim(db: Db, input: { customerId?: string | null; phone: string | null | undefined; jalur: WaJalur }): Promise<WaGerbang> {
  const gagal: WaGerbang = { boleh: false, kode: "GAGAL_CEK", alasan: ALASAN.GAGAL_CEK };
  try {
    if (!db || typeof db.rpc !== "function") return gagal;
    const { data, error } = await db.rpc("wa_cek_kirim", { p_customer: input.customerId ?? null, p_phone: input.phone ?? "", p_jalur: input.jalur });
    if (error || !data || typeof data !== "object" || typeof (data as { boleh?: unknown }).boleh !== "boolean") return gagal;
    const d = data as { boleh: boolean; kode?: unknown };
    const kode = typeof d.kode === "string" ? d.kode : d.boleh ? "OK" : "GAGAL_CEK";
    return d.boleh ? { boleh: true, kode, alasan: "" } : { boleh: false, kode, alasan: ALASAN[kode] ?? ALASAN.GAGAL_CEK };
  } catch {
    return gagal;
  }
}
