// Pet Hotel (permintaan Andri, 1 Des 2026): jadwal feeding, catat Visit, foto/video, galeri, eskalasi, laporan.
// Logika murni (tanpa database/React) yang dipakai halaman, form, server action, dan Excel. Dites di __tests__/pet-hotel.test.ts.
//
// ASUMSI (belum dikonfirmasi Andri): "Visit" = satu sesi perawatan (feeding/monitoring/...) yang dicatat paramedis/petugas;
// penagihan tidak disentuh; foto/video dibagikan ke pemilik hanya lewat tautan privat yang dikirim staf.

export const JENIS_VISIT = [
  { id: "feeding", label: "Feeding" },
  { id: "monitoring", label: "Monitoring" },
  { id: "bermain", label: "Bermain" },
  { id: "jalan", label: "Jalan-jalan" },
  { id: "mandi", label: "Mandi" },
  { id: "obat", label: "Obat" },
] as const;
export type JenisVisit = (typeof JENIS_VISIT)[number]["id"];

export const OPSI_MAKAN_HABIS = [{ id: "habis", label: "Habis" }, { id: "sebagian", label: "Sebagian" }, { id: "tidak", label: "Tidak makan" }] as const;
export const OPSI_MINUM_PH = [{ id: "normal", label: "Normal" }, { id: "sedikit", label: "Sedikit" }, { id: "tidak", label: "Tidak minum" }] as const;
export const OPSI_BAB_PH = [{ id: "normal", label: "Normal" }, { id: "lembek", label: "Lembek" }, { id: "diare", label: "Diare" }, { id: "tidak", label: "Tidak BAB" }] as const;
export const OPSI_BAK_PH = [{ id: "normal", label: "Normal" }, { id: "sedikit", label: "Sedikit" }, { id: "tidak", label: "Tidak BAK" }] as const;
export const OPSI_KONDISI_PH = [
  { id: "baik", label: "Baik" }, { id: "lesu", label: "Lesu" }, { id: "muntah", label: "Muntah" }, { id: "diare", label: "Diare" }, { id: "lainnya", label: "Lainnya" },
] as const;

const ids = (o: readonly { id: string }[]) => o.map((x) => x.id) as string[];
const labelDari = (o: readonly { id: string; label: string }[], id: string | null | undefined) => o.find((x) => x.id === id)?.label ?? (id ?? "—");
export const labelJenis = (id: string | null | undefined) => labelDari(JENIS_VISIT, id);
export const labelMakan = (id: string | null | undefined) => labelDari(OPSI_MAKAN_HABIS, id);
export const labelMinum = (id: string | null | undefined) => labelDari(OPSI_MINUM_PH, id);
export const labelBab = (id: string | null | undefined) => labelDari(OPSI_BAB_PH, id);
export const labelBak = (id: string | null | undefined) => labelDari(OPSI_BAK_PH, id);
export const labelKondisi = (id: string | null | undefined) => labelDari(OPSI_KONDISI_PH, id);

export type StatusSlot = "belum" | "selesai" | "dilewati" | "terlewat";
export const LABEL_STATUS: Record<StatusSlot, string> = { belum: "Belum", selesai: "Selesai", dilewati: "Dilewati", terlewat: "Terlewat" };
/** Kelas badge yang sudah ada (g hijau, o oranye, r merah, b biru). */
export const BADGE_STATUS: Record<StatusSlot, string> = { belum: "b", selesai: "g", dilewati: "o", terlewat: "r" };
export const adalahStatusSlot = (v: unknown): v is StatusSlot => v === "belum" || v === "selesai" || v === "dilewati" || v === "terlewat";

/** Angka batas: sama dengan clinic_private.pet_hotel_cfg() di migrasi (database memeriksa ulang). */
export const BATAS = {
  mediaMaks: 6,
  videoMaks: 2,
  fotoMaksByte: 5 * 1024 * 1024,
  videoMaksByte: 25 * 1024 * 1024,
  videoMaksDetik: 30,
  sisiMaksPx: 1600,
  kualitasJpeg: 0.8,
  feedingMaks: 6,
  bagiMaks: 3,        // tautan per pesan WhatsApp (tautan bertanda tangan panjang)
  bagiHari: [1, 3, 7] as const,
  mundurHari: 2,
  barangMaks: 30,
  bucket: "pet-hotel-media",
} as const;

export const BAGI_HARI_BAWAAN = 3;
export const JAM_BAWAAN = ["08:00", "13:00", "18:00", "21:00", "10:30", "15:30"] as const;

/** Frekuensi harian → jam feeding bawaan (bisa diubah staf). 1x = pagi; 2x = pagi+sore; 3x = pagi/siang/sore; 4x menambah malam. */
export function jamDariFrekuensi(n: number): string[] {
  const peta: Record<number, string[]> = { 0: [], 1: ["08:00"], 2: ["08:00", "18:00"], 3: ["08:00", "13:00", "18:00"], 4: ["08:00", "13:00", "18:00", "21:00"] };
  return peta[Math.max(0, Math.min(4, Math.trunc(n) || 0))].slice();
}

export const JAM_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const TANGGAL_RE = /^\d{4}-\d{2}-\d{2}$/;

export function tanggalSah(v: string | null | undefined): boolean {
  if (!v || !TANGGAL_RE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** Tanggal WIB (yyyy-mm-dd) dari waktu apa pun. */
export function tanggalWIB(waktu: string | Date): string {
  const d = typeof waktu === "string" ? new Date(waktu) : waktu;
  return new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
}
export function jamWIB(waktu: string | Date | null | undefined): string {
  if (!waktu) return "—";
  const d = typeof waktu === "string" ? new Date(waktu) : waktu;
  if (Number.isNaN(d.getTime())) return "—";
  return new Date(d.getTime() + 7 * 3600_000).toISOString().slice(11, 16);
}
export function tanggalPanjangWIB(tanggal: string): string {
  if (!tanggalSah(tanggal)) return tanggal;
  return new Date(`${tanggal}T00:00:00Z`).toLocaleDateString("id-ID", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" });
}
export function tanggalPendekWIB(tanggal: string): string {
  if (!tanggalSah(tanggal)) return tanggal;
  return new Date(`${tanggal}T00:00:00Z`).toLocaleDateString("id-ID", { timeZone: "UTC", day: "2-digit", month: "short", year: "numeric" });
}
/** Nilai <input type="datetime-local"> (WIB) dari waktu. */
export function datetimeLokalWIB(waktu: string | Date): string {
  const d = typeof waktu === "string" ? new Date(waktu) : waktu;
  return new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 16);
}
/** datetime-local WIB → ISO dengan zona +07:00 (kosong/tak sah = null). */
export function waktuDariInput(v: string | null | undefined): string | null {
  if (!v || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return null;
  const d = new Date(`${v}:00+07:00`);
  return Number.isNaN(d.getTime()) || datetimeLokalWIB(d) !== v ? null : `${v}:00+07:00`;
}

/** Hari menginap: tiap hari kalender WIB yang disentuh tamu dihitung (masuk dan pulang pada hari yang sama = 1 hari). */
export function hariMenginap(masuk: string, pulang: string | null | undefined, sekarang: Date = new Date()): number {
  const a = tanggalWIB(masuk);
  const b = tanggalWIB(pulang ?? sekarang);
  const selisih = Math.round((new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / 86400000);
  return Math.max(1, selisih + 1);
}

// ───────────── tipe hasil fungsi database ─────────────
export type SlotPapan = { slot: number; jam: string; planned_at: string; status: StatusSlot; session_id: string | null; waktu: string | null };
export type TamuPapan = {
  stay_id: string; branch_id: string; branch_name: string; pet_name: string | null; species: string | null; owner_name: string | null;
  admitted_at: string; discharged_at: string | null; condition_status: string; stay_type: string; ada_rencana: boolean; rencana_keluar: string | null;
  makanan_dari: string | null; merek: string | null; porsi: string | null; feeding_jam: string[]; alergi_ada: boolean; sesi_tambahan: number; foto: number; slots: SlotPapan[];
};
export type RingkasPapan = {
  tamu: number; slot_total: number; selesai: number; dilewati: number; terlewat: number; belum: number; jatuh_tempo: number; selesai_jatuh_tempo: number; kepatuhan_pct: number | null;
};
export type Papan = { tanggal: string; asof: string; terlewat_menit: number; tamu: TamuPapan[]; ringkas: RingkasPapan };

export type MediaSesi = { id: string; path: string; type: "foto" | "video"; mime: string; size: number; hidden: boolean; hidden_reason: string | null; created_at: string };
export type SesiDetail = {
  id: string; tanggal: string; slot: number | null; jam_rencana: string | null; status: "selesai" | "dilewati"; jenis: JenisVisit; waktu: string; porsi: string | null;
  makan_habis: string | null; minum: string | null; bab: string | null; bak: string | null; kondisi: string | null; catatan: string | null;
  paramedic_id: string | null; paramedic_name: string | null; revision: number; recorded_at: string; recorded_by_name: string | null; media: MediaSesi[];
};
export type BarangTitipan = { nama: string; jumlah: string | null; catatan: string | null };
export type Rencana = {
  id: string; stay_id: string; branch_id: string; tgl_masuk: string; rencana_keluar: string | null; makanan_dari: "pemilik" | "klinik"; merek: string | null; porsi: string | null;
  feeding_jam: string[]; obat_rutin: string | null; barang_titipan: BarangTitipan[]; barang_catatan: string | null; kontak_darurat_nama: string | null; kontak_darurat_hp: string | null;
  perilaku: string | null; alergi: string | null; berakhir_at: string | null; revision: number;
};
export type SlotDetail = { tanggal: string; slot: number; jam: string; planned_at: string; session_id: string | null; status: StatusSlot };
export type Detail = {
  stay: { id: string; branch_id: string; branch_name: string; visit_id: string; stay_type: string; condition_status: string; admitted_at: string; discharged_at: string | null;
          pet_name: string | null; species: string | null; breed: string | null; owner_name: string | null; doctor_name: string | null };
  plan: Rencana | null; sesi: SesiDetail[]; slots: SlotDetail[];
  eskalasi: { id: string; alasan: string; created_at: string } | null;
  perubahan: { kind: "plan" | "session"; ref_id: string; alasan: string; edited_at: string; edited_by_name: string | null }[];
  bagi: { id: string; media_ids: string[]; hari: number; expires_at: string; created_at: string; created_by_name: string | null }[];
  asof: string; terlewat_menit: number;
};
export type LaporanCabang = {
  branch_id: string; branch_name: string; tamu: number; hari_inap: number; jatuh_tempo: number; selesai: number; dilewati: number; tanpa_catatan: number;
  kepatuhan_pct: number | null; sesi_total: number; sesi_tambahan: number; media: number;
};
export type Laporan = { dari: string; sampai: string; asof: string; terlewat_menit: number; per_cabang: LaporanCabang[]; per_hari: { tanggal: string; hunian: number }[] };

// ───────────── galat ramah ─────────────
const GALAT_DIKENAL = /^(PET_HOTEL_[A-Z_]+|ACCESS_DENIED|IDEMPOTENCY_CONFLICT|CARE_INVALID|ADMIN_ONLINE_FUNCTION_DENIED|VISIT_ARCHIVED): ([\s\S]{1,300})$/;
/** Hanya pesan dari penjaga database kita yang ditampilkan apa adanya; selain itu pesan umum (tidak membocorkan detail). */
export function pesanGalatPetHotel(error: { message?: string; code?: string } | null | undefined): string {
  const msg = error?.message ?? "";
  const m = GALAT_DIKENAL.exec(msg);
  if (m) return m[2].split("\n")[0];
  if (/ADMIN_ONLINE_FUNCTION_DENIED/.test(msg)) return "Peran Admin Online tidak dapat memakai fitur ini.";
  if (error?.code === "PGRST202" || error?.code === "42883") return "Fitur Pet Hotel belum aktif di database. Hubungi admin.";
  if (/row-level security|permission denied|JWT/i.test(msg)) return "Akses ditolak untuk akun atau cabang ini.";
  return "Belum tersimpan. Muat ulang halaman lalu coba lagi.";
}

// ───────────── check-in ─────────────
export type MasukanCheckin = {
  makanan_dari: string; merek: string; porsi: string; frekuensi: number; feeding_jam: string[]; obat_rutin: string; rencana_keluar: string;
  barang: { nama: string; jumlah: string; catatan: string }[]; barang_catatan: string; kontak_darurat_nama: string; kontak_darurat_hp: string; perilaku: string; alergi: string;
};
export type HasilValidasi<T> = { ok: true; data: T } | { ok: false; error: string };

const teks = (v: unknown) => String(v ?? "").trim();
const atauNull = (v: string) => (v === "" ? null : v);

export function validasiCheckin(m: MasukanCheckin): HasilValidasi<Record<string, unknown>> {
  if (m.makanan_dari !== "pemilik" && m.makanan_dari !== "klinik") return { ok: false, error: "Pilih makanan dari pemilik atau dari klinik." };
  const jam = [...new Set(m.feeding_jam.map(teks).filter(Boolean))].sort();
  if (jam.length !== m.feeding_jam.map(teks).filter(Boolean).length) return { ok: false, error: "Jam feeding tidak boleh kembar." };
  if (jam.length > BATAS.feedingMaks) return { ok: false, error: `Jam feeding paling banyak ${BATAS.feedingMaks} per hari.` };
  if (jam.some((j) => !JAM_RE.test(j))) return { ok: false, error: "Jam feeding harus berbentuk JJ:MM (mis. 08:00)." };
  if (m.rencana_keluar && !tanggalSah(m.rencana_keluar)) return { ok: false, error: "Rencana keluar bukan tanggal yang sah." };
  const barang = m.barang.map((b) => ({ nama: teks(b.nama), jumlah: teks(b.jumlah), catatan: teks(b.catatan) })).filter((b) => b.nama || b.jumlah || b.catatan);
  if (barang.length > BATAS.barangMaks) return { ok: false, error: `Barang titipan paling banyak ${BATAS.barangMaks}.` };
  if (barang.some((b) => !b.nama)) return { ok: false, error: "Isi nama untuk setiap barang titipan (atau hapus barisnya)." };
  if (barang.some((b) => b.nama.length > 120 || b.jumlah.length > 30 || b.catatan.length > 300)) return { ok: false, error: "Nama barang maks 120, jumlah 30, catatan 300 huruf." };
  const hp = teks(m.kontak_darurat_hp);
  if (hp && !/^[0-9+][0-9 ()-]{5,19}$/.test(hp)) return { ok: false, error: "Nomor kontak darurat tidak valid (angka, spasi, tanda hubung)." };
  for (const [nama, v, maks] of [["Merek", m.merek, 120], ["Porsi", m.porsi, 120], ["Obat rutin", m.obat_rutin, 1000], ["Catatan barang", m.barang_catatan, 1000],
    ["Nama kontak darurat", m.kontak_darurat_nama, 120], ["Perilaku", m.perilaku, 1000], ["Alergi", m.alergi, 1000]] as const) {
    if (teks(v).length > maks) return { ok: false, error: `${nama} terlalu panjang (maks ${maks} huruf).` };
  }
  return {
    ok: true,
    data: {
      makanan_dari: m.makanan_dari, merek: atauNull(teks(m.merek)), porsi: atauNull(teks(m.porsi)), feeding_jam: jam, obat_rutin: atauNull(teks(m.obat_rutin)),
      rencana_keluar: atauNull(teks(m.rencana_keluar)), barang_titipan: barang.map((b) => ({ nama: b.nama, jumlah: atauNull(b.jumlah), catatan: atauNull(b.catatan) })),
      barang_catatan: atauNull(teks(m.barang_catatan)), kontak_darurat_nama: atauNull(teks(m.kontak_darurat_nama)), kontak_darurat_hp: atauNull(hp),
      perilaku: atauNull(teks(m.perilaku)), alergi: atauNull(teks(m.alergi)),
    },
  };
}

/** Formulir check-in → masukan; barang_nama[]/barang_jumlah[]/barang_catatan_baris[]/feeding_jam[] boleh berulang. */
export function bacaFormCheckin(f: FormData): MasukanCheckin {
  const daftar = (k: string) => f.getAll(k).map((v) => String(v ?? ""));
  const nama = daftar("barang_nama"), jumlah = daftar("barang_jumlah"), cat = daftar("barang_baris_catatan");
  return {
    makanan_dari: teks(f.get("makanan_dari")), merek: teks(f.get("merek")), porsi: teks(f.get("porsi")), frekuensi: Number(teks(f.get("frekuensi"))) || 0,
    feeding_jam: daftar("feeding_jam"), obat_rutin: teks(f.get("obat_rutin")), rencana_keluar: teks(f.get("rencana_keluar")),
    barang: nama.map((n, i) => ({ nama: n, jumlah: jumlah[i] ?? "", catatan: cat[i] ?? "" })), barang_catatan: teks(f.get("barang_catatan")),
    kontak_darurat_nama: teks(f.get("kontak_darurat_nama")), kontak_darurat_hp: teks(f.get("kontak_darurat_hp")), perilaku: teks(f.get("perilaku")), alergi: teks(f.get("alergi")),
  };
}

// ───────────── catat visit ─────────────
export type MediaMasuk = { path: string; type: "foto" | "video"; mime: string; size: number };
export type MasukanVisit = {
  tanggal: string; slot: number | null; status: "selesai" | "dilewati"; jenis: string; waktu: string; porsi: string; makan_habis: string; minum: string; bab: string; bak: string;
  kondisi: string; catatan: string; paramedic_id: string; media: MediaMasuk[];
};

export function validasiVisit(m: MasukanVisit, opsi: { hariIni?: string } = {}): HasilValidasi<{ tanggal: string; slot: number | null; session: Record<string, unknown>; media: MediaMasuk[] }> {
  if (!tanggalSah(m.tanggal)) return { ok: false, error: "Tanggal visit tidak valid." };
  const hariIni = opsi.hariIni ?? tanggalWIB(new Date());
  if (m.tanggal > hariIni) return { ok: false, error: "Visit tidak bisa dicatat untuk hari yang belum tiba." };
  const selisih = Math.round((new Date(`${hariIni}T00:00:00Z`).getTime() - new Date(`${m.tanggal}T00:00:00Z`).getTime()) / 86400000);
  if (selisih > BATAS.mundurHari) return { ok: false, error: `Visit hanya boleh dicatat sampai ${BATAS.mundurHari} hari ke belakang.` };
  if (m.slot !== null && (!Number.isInteger(m.slot) || m.slot < 1 || m.slot > BATAS.feedingMaks)) return { ok: false, error: "Slot jadwal tidak valid." };
  if (m.status !== "selesai" && m.status !== "dilewati") return { ok: false, error: "Status visit tidak valid." };
  const catatan = teks(m.catatan);
  if (catatan.length > 1000) return { ok: false, error: "Catatan maks 1000 huruf." };
  if (m.status === "dilewati") {
    if (m.slot === null) return { ok: false, error: "Hanya slot jadwal yang bisa dilewati." };
    if (catatan.length < 3) return { ok: false, error: "Isi alasan slot dilewati (minimal 3 huruf)." };
    return { ok: true, data: { tanggal: m.tanggal, slot: m.slot, session: { status: "dilewati", jenis: "feeding", catatan, waktu: waktuDariInput(m.waktu) ?? undefined }, media: [] } };
  }
  if (!ids(JENIS_VISIT).includes(m.jenis)) return { ok: false, error: "Pilih jenis visit." };
  if (m.slot !== null && m.jenis !== "feeding") return { ok: false, error: "Visit pada slot jadwal harus berjenis Feeding." };
  if (!ids(OPSI_KONDISI_PH).includes(m.kondisi)) return { ok: false, error: "Pilih kondisi tamu." };
  for (const [v, opsi2, nama] of [[m.makan_habis, OPSI_MAKAN_HABIS, "makan habis"], [m.minum, OPSI_MINUM_PH, "minum"], [m.bab, OPSI_BAB_PH, "BAB"], [m.bak, OPSI_BAK_PH, "BAK"]] as const) {
    if (v && !ids(opsi2).includes(v)) return { ok: false, error: `Pilihan ${nama} tidak valid.` };
  }
  if (!UUID_RE.test(m.paramedic_id)) return { ok: false, error: "Pilih paramedis/petugas yang mencatat." };
  if (teks(m.porsi).length > 120) return { ok: false, error: "Porsi maks 120 huruf." };
  const waktu = m.waktu ? waktuDariInput(m.waktu) : null;
  if (m.waktu && !waktu) return { ok: false, error: "Waktu visit tidak valid." };
  const cek = validasiMedia(m.media);
  if (!cek.ok) return cek;
  return {
    ok: true,
    data: {
      tanggal: m.tanggal, slot: m.slot,
      session: {
        status: "selesai", jenis: m.jenis, kondisi: m.kondisi, paramedic_id: m.paramedic_id, porsi: atauNull(teks(m.porsi)), makan_habis: atauNull(m.makan_habis), minum: atauNull(m.minum),
        bab: atauNull(m.bab), bak: atauNull(m.bak), catatan: atauNull(catatan), ...(waktu ? { waktu } : {}),
      },
      media: m.media,
    },
  };
}

export function validasiMedia(media: MediaMasuk[]): HasilValidasi<MediaMasuk[]> {
  if (media.length > BATAS.mediaMaks) return { ok: false, error: `Paling banyak ${BATAS.mediaMaks} foto/video per visit.` };
  if (media.filter((x) => x.type === "video").length > BATAS.videoMaks) return { ok: false, error: `Paling banyak ${BATAS.videoMaks} video per visit.` };
  for (const x of media) {
    if (x.type === "foto" && (!["image/jpeg", "image/png"].includes(x.mime) || x.size > BATAS.fotoMaksByte)) return { ok: false, error: "Foto harus JPEG/PNG dan tidak lebih dari 5 MB." };
    if (x.type === "video" && (!["video/mp4", "video/quicktime", "video/webm"].includes(x.mime) || x.size > BATAS.videoMaksByte)) return { ok: false, error: "Video harus MP4/MOV/WebM dan tidak lebih dari 25 MB." };
    if (x.type !== "foto" && x.type !== "video") return { ok: false, error: "Jenis berkas tidak dikenal." };
    if (!Number.isFinite(x.size) || x.size <= 0) return { ok: false, error: "Ukuran berkas tidak valid." };
  }
  return { ok: true, data: media };
}

export function bacaFormVisit(f: FormData): MasukanVisit {
  let media: MediaMasuk[] = [];
  try {
    const mentah = JSON.parse(String(f.get("media") ?? "[]"));
    if (Array.isArray(mentah)) {
      media = mentah.filter((x) => x && typeof x === "object").map((x) => ({ path: String(x.path ?? ""), type: x.type === "video" ? "video" : "foto", mime: String(x.mime ?? ""), size: Number(x.size) }));
    }
  } catch { media = []; }
  const slotMentah = teks(f.get("slot"));
  return {
    tanggal: teks(f.get("tanggal")), slot: slotMentah === "" ? null : Number(slotMentah), status: teks(f.get("status")) === "dilewati" ? "dilewati" : "selesai",
    jenis: teks(f.get("jenis")) || "feeding", waktu: teks(f.get("waktu")), porsi: teks(f.get("porsi")), makan_habis: teks(f.get("makan_habis")), minum: teks(f.get("minum")),
    bab: teks(f.get("bab")), bak: teks(f.get("bak")), kondisi: teks(f.get("kondisi")), catatan: teks(f.get("catatan")), paramedic_id: teks(f.get("paramedic_id")), media,
  };
}

// ───────────── media ─────────────
const EKSTENSI: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm" };
export const ekstensiMedia = (mime: string): string | null => EKSTENSI[mime] ?? null;
export const jenisMedia = (mime: string): "foto" | "video" | null => (mime.startsWith("image/") ? "foto" : mime.startsWith("video/") ? "video" : null);

/** Jalur objek storage: <cabang>/<rawat inap>/<uuid>.<ext> (sama dengan yang diperiksa kebijakan storage & fungsi simpan). */
export function jalurMedia(branchId: string, stayId: string, id: string, mime: string): string | null {
  const ext = ekstensiMedia(mime);
  if (!ext || !UUID_RE.test(branchId) || !UUID_RE.test(stayId) || !UUID_RE.test(id)) return null;
  return `${branchId.toLowerCase()}/${stayId.toLowerCase()}/${id.toLowerCase()}.${ext}`;
}

/** Ukuran akhir foto setelah dikecilkan: sisi terpanjang <= batas, proporsi tetap, tidak diperbesar. */
export function ukuranKompres(lebar: number, tinggi: number, maks: number = BATAS.sisiMaksPx): { lebar: number; tinggi: number } {
  if (!(lebar > 0) || !(tinggi > 0)) return { lebar: 0, tinggi: 0 };
  const skala = Math.min(1, maks / Math.max(lebar, tinggi));
  return { lebar: Math.max(1, Math.round(lebar * skala)), tinggi: Math.max(1, Math.round(tinggi * skala)) };
}

export function periksaBerkasPilihan(berkas: { type: string; size: number }, sudahVideo: number): string | null {
  if (berkas.type.startsWith("image/")) return null;   // foto selalu dikompres dulu; batas dicek setelah kompres
  if (berkas.type.startsWith("video/")) {
    if (!["video/mp4", "video/quicktime", "video/webm"].includes(berkas.type)) return "Format video harus MP4, MOV, atau WebM.";
    if (berkas.size > BATAS.videoMaksByte) return "Video terlalu besar (maks 25 MB).";
    if (sudahVideo >= BATAS.videoMaks) return `Paling banyak ${BATAS.videoMaks} video per visit.`;
    return null;
  }
  return "Hanya foto atau video yang bisa dilampirkan.";
}

// ───────────── pembagian ke pemilik ─────────────
export function normalisasiHpWa(nomor: string | null | undefined): string | null {
  const digit = String(nomor ?? "").replace(/[^0-9+]/g, "");
  let d = digit.startsWith("+") ? digit.slice(1) : digit;
  if (d.startsWith("0")) d = "62" + d.slice(1);
  else if (d.startsWith("8")) d = "62" + d;
  return /^62[0-9]{8,13}$/.test(d) ? d : null;
}

export function pesanBagiPemilik(p: { namaHewan: string; namaPemilik?: string | null; cabang: string; tautan: string[]; hari: number; kadaluarsa: string; ringkas?: string | null }): string {
  const sapa = p.namaPemilik ? `Halo Kak ${p.namaPemilik}` : "Halo Kak";
  const baris = [`${sapa}, ini dari ${p.cabang}. Berikut dokumentasi ${p.namaHewan} selama menginap:`, ""];
  if (p.ringkas) baris.push(p.ringkas, "");
  p.tautan.forEach((t, i) => baris.push(`${i + 1}. ${t}`));
  baris.push("", `Tautan bersifat pribadi dan berlaku ${p.hari} hari (sampai ${p.kadaluarsa}). Mohon tidak diteruskan ke orang lain. Terima kasih sudah mempercayakan ${p.namaHewan} kepada kami 🐾`);
  return baris.join("\n");
}

export function tautanWa(nomor: string | null | undefined, pesan: string): string | null {
  const wa = normalisasiHpWa(nomor);
  return wa ? `https://wa.me/${wa}?text=${encodeURIComponent(pesan)}` : null;
}

// ───────────── ringkasan & kelompok ─────────────
export function kelompokPerHari(sesi: SesiDetail[]): { tanggal: string; sesi: SesiDetail[] }[] {
  const peta = new Map<string, SesiDetail[]>();
  for (const s of sesi) peta.set(s.tanggal, [...(peta.get(s.tanggal) ?? []), s]);
  return [...peta.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([tanggal, daftar]) => ({ tanggal, sesi: [...daftar].sort((x, y) => (x.waktu < y.waktu ? -1 : 1)) }));
}

export type RingkasMenginap = {
  hari: number; sesiSelesai: number; sesiDilewati: number; slotTerlewat: number; sesiTambahan: number; foto: number; video: number; catatanKondisi: string[];
  kondisiTerakhir: string | null; kepatuhanPct: number | null;
};
export function ringkasMenginap(d: Detail, sekarang: Date = new Date()): RingkasMenginap {
  const selesai = d.sesi.filter((s) => s.status === "selesai");
  const media = d.sesi.flatMap((s) => s.media).filter((m) => !m.hidden);
  const jatuhTempo = d.slots.filter((s) => new Date(s.planned_at).getTime() <= sekarang.getTime());
  const terlewat = jatuhTempo.filter((s) => s.status === "terlewat").length;
  const urut = [...selesai].sort((a, b) => (a.waktu < b.waktu ? 1 : -1));
  return {
    hari: hariMenginap(d.stay.admitted_at, d.stay.discharged_at, sekarang),
    sesiSelesai: selesai.length, sesiDilewati: d.sesi.filter((s) => s.status === "dilewati").length, slotTerlewat: terlewat,
    sesiTambahan: d.sesi.filter((s) => s.slot === null).length, foto: media.filter((m) => m.type === "foto").length, video: media.filter((m) => m.type === "video").length,
    catatanKondisi: selesai.map((s) => s.catatan).filter((x): x is string => !!x).slice(-5),
    kondisiTerakhir: urut[0]?.kondisi ?? null,
    kepatuhanPct: jatuhTempo.length ? Math.round((100 * jatuhTempo.filter((s) => s.status === "selesai").length) / jatuhTempo.length) : null,
  };
}

/** Papan: tamu mana yang punya slot Terlewat (disorot). */
export const adaTerlewat = (t: TamuPapan) => t.slots.some((s) => s.status === "terlewat");
export function urutkanTamuPapan(tamu: TamuPapan[]): TamuPapan[] {
  return [...tamu].sort((a, b) => Number(adaTerlewat(b)) - Number(adaTerlewat(a)) || a.branch_name.localeCompare(b.branch_name, "id") || (a.pet_name ?? "").localeCompare(b.pet_name ?? "", "id"));
}
export function labelFrekuensi(jam: string[]): string {
  return jam.length ? `${jam.length}x sehari (${jam.join(", ")})` : "Tanpa jadwal feeding";
}
export function adalahUuid(v: unknown): v is string {
  return typeof v === "string" && UUID_RE.test(v);
}
