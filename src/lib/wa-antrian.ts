// Antrian Kirim WA (Andri 18 Des 2026): tidak ada WhatsApp keluar tanpa klik manusia.
// Di sini: menyiapkan DRAF (dipakai cron/engine, TANPA mengirim), memetakan galat database ke kalimat Indonesia, dan susunan teks layar.
// Jeda antar pesan, kuota harian per nomor, jam kirim, STOP dan izin diputuskan database (migrasi 20261226500000);
// angkanya dibaca dari pengaturan, bukan ditulis di kode ini.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

export type HasilSiapkan = { disiapkan: number; duplikat: number; ditahan: number; kedaluwarsa: number };
export type DrafItem = {
  jalur: "retensi" | "tagihan" | "struk" | "duka"; trigger_key: string; customer_id: string | null; pet_id?: string | null; branch_id: string | null;
  phone: string; message: string; idempotency_key: string; berlaku_sampai?: string; tagihan?: unknown[];
};

const UKURAN_PAKET = 200;

/** Simpan draf ke antrian (paket 200). Galat database = berhenti dan dilaporkan; tidak ada yang dikirim di sini. */
export async function siapkanDraf(db: Db, items: DrafItem[]): Promise<HasilSiapkan> {
  const total: HasilSiapkan = { disiapkan: 0, duplikat: 0, ditahan: 0, kedaluwarsa: 0 };
  // pembersihan draf kedaluwarsa ikut berjalan walau tidak ada kandidat baru
  const paket = items.length ? Array.from({ length: Math.ceil(items.length / UKURAN_PAKET) }, (_, i) => items.slice(i * UKURAN_PAKET, (i + 1) * UKURAN_PAKET)) : [[]];
  for (const isi of paket) {
    const { data, error } = await db.rpc("wa_antrian_siapkan", { p_items: isi });
    if (error || !data || typeof data !== "object") throw new Error("Daftar pesan WA belum bisa disiapkan. Tidak ada pesan yang dikirim; coba lagi.");
    const d = data as Record<string, unknown>;
    total.disiapkan += Number(d.dibuat ?? 0); total.duplikat += Number(d.duplikat ?? 0); total.ditahan += Number(d.ditahan ?? 0); total.kedaluwarsa += Number(d.kedaluwarsa ?? 0);
  }
  return total;
}

const GALAT: Record<string, string> = {
  WA_HARUS_MANUSIA: "Pesan hanya bisa dikirim lewat klik pengguna yang masuk.",
  WA_DIHENTIKAN: "Pengiriman WA sedang DIHENTIKAN. Lanjutkan dulu (Owner/Admin) sebelum menekan Kirim.",
  WA_JUMLAH: "Jumlah pesan yang dipilih berubah atau di luar batas (1-100). Muat ulang daftar lalu coba lagi.",
  WA_STATUS: "Status pesan sudah berubah (mungkin sudah diproses orang lain). Muat ulang daftar.",
  WA_JADWAL: "Tidak ada slot kirim dalam 60 hari ke depan. Periksa jam kirim dan kuota di Batas kirim.",
  WA_ATUR: "Nilai di luar batas: kuota 1-100, jeda minimal 4 menit dengan rata-rata minimal 5 menit, jam mulai harus lebih awal dari jam selesai.",
  WA_KUOTA_PERAN: "Kuota harian nomor hanya diubah Owner atau Admin.",
  WA_KOLOM_SERVER: "Bagian ini hanya diisi pengirim di server.",
  WA_ITEM: "Daftar pesan tidak valid.",
  ACCESS_DENIED: "Anda tidak punya hak untuk tindakan ini.",
};
const KODE_BARIS: Record<string, string> = {
  AKSES: "tidak punya hak untuk pesan ini", STATUS: "sudah diproses", KEDALUWARSA: "sudah kedaluwarsa",
  TANPA_PENGIRIM: "belum ada nomor WA pengirim yang aktif dan tersambung", TIDAK_ADA: "tidak ditemukan",
  STOP_NOMOR: "pelanggan minta berhenti (STOP)", STOP_PELANGGAN: "pelanggan minta berhenti (STOP)", BELUM_IZIN: "pelanggan belum memberi izin",
  NOMOR_TIDAK_VALID: "nomor tidak valid",
};

/** Kalimat untuk pengguna dari galat database; kode mentah tidak pernah ditampilkan apa adanya. */
export function pesanGalatAntrian(error: unknown): string {
  const text = String((error as { message?: unknown })?.message ?? error ?? "");
  const kode = /\b(WA_[A-Z_]+|ACCESS_DENIED|ADMIN_ONLINE[A-Z_]*)\b/.exec(text)?.[1];
  if (kode && GALAT[kode]) return GALAT[kode];
  if (kode?.startsWith("ADMIN_ONLINE")) return "Akun ini tidak punya akses ke fitur WA.";
  return "Tindakan belum bisa diproses. Coba lagi; bila berulang hubungi admin sistem.";
}
export const alasanBaris = (kode: string | null | undefined) => (kode ? KODE_BARIS[kode] ?? "tidak bisa diproses" : "tidak bisa diproses");

const JAM = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const TGL = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" });
const hari = (d: Date) => TGL.format(d);

/** "hari ini 14.05 WIB" / "besok 09.00 WIB" / "20 Des 09.00 WIB". */
export function labelJadwal(iso: string | null | undefined, sekarang = new Date()): string {
  if (!iso) return "-";
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return "-";
  const jam = JAM.format(t).replace(":", ".");
  const selisih = Math.round((Date.parse(hari(t)) - Date.parse(hari(sekarang))) / 86_400_000);
  const tanggal = selisih === 0 ? "hari ini" : selisih === 1 ? "besok" : selisih === -1 ? "kemarin"
    : new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short" }).format(t);
  return `${tanggal} ${jam} WIB`;
}

export type RingkasPengirim = { id: string; nama: string | null; nomor: string | null; status: string; kuota: number; terkirim_hari_ini: number; terjadwal_hari_ini: number; menunggu: number; jadwal_berikut: string | null };
export const kalimatKuota = (p: Pick<RingkasPengirim, "terkirim_hari_ini" | "kuota">) => `terkirim ${p.terkirim_hari_ini} dari ${p.kuota} hari ini`;

export type PratinjauPengirim = { pengirim: string; nomor: string | null; nama: string | null; jumlah: number; pertama: string; terakhir: string; besok_atau_nanti: number; kuota: number };
export type Pratinjau = { jumlah_ok: number; jumlah_ditolak: number; ditolak: { id: string; kode: string }[]; pengirim: PratinjauPengirim[] };

/** Isi dialog konfirmasi: "Kirim N pesan dari nomor X? ..." dengan angka jeda/kuota dari pengaturan dan perkiraan selesai dari database. */
export function kalimatKonfirmasi(p: Pratinjau, setting: { jeda_min_menit: number; jeda_maks_menit: number }, sekarang = new Date()): string[] {
  if (!p.pengirim.length) return ["Tidak ada pesan yang bisa dijadwalkan."];
  const baris = p.pengirim.map((x) => {
    const nomor = x.nomor ? `+${x.nomor}` : x.nama ?? "nomor pengirim";
    const sisa = x.besok_atau_nanti > 0 ? ` ${x.besok_atau_nanti} pesan melewati kuota hari ini dan menunggu hari kirim berikutnya.` : "";
    return `Kirim ${x.jumlah} pesan dari nomor ${nomor}? Terkirim satu per satu berjeda ${setting.jeda_min_menit}-${setting.jeda_maks_menit} menit, maks ${x.kuota}/hari/nomor. Perkiraan selesai ${labelJadwal(x.terakhir, sekarang)}.${sisa}`;
  });
  if (p.jumlah_ditolak > 0) baris.push(`${p.jumlah_ditolak} pesan tidak ikut: ${[...new Set(p.ditolak.map((d) => alasanBaris(d.kode)))].join("; ")}.`);
  return baris;
}
