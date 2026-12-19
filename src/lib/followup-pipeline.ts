// Pipeline Follow-up Pelanggan (Tahap 1). Bagian MURNI (tanpa database); aturannya ada di fungsi database followup_* dan dibuktikan lewat uji PostgreSQL.
// Tahap 1 TIDAK mengirim WhatsApp dari sistem: tombol "Hubungi" sengaja nonaktif sampai pengirim siap (Tahap 2). Jalur manual = salin naskah / buka WhatsApp milik petugas sendiri.

import { normalisasiHp } from "./marketing-followup";

export const HALAMAN_PIPELINE = "/crm/pipeline-follow-up";
export const LABEL_HUBUNGI_NONAKTIF = "Pengiriman WhatsApp belum aktif";
export const CATATAN_HUBUNGI_NONAKTIF = "Tombol ini akan mengirim pesan lewat WhatsApp sistem setelah pengirimnya siap (Tahap 2). Sampai saat itu, salin naskah atau buka WhatsApp Anda sendiri, lalu catat hasilnya.";

export const STATUS_KASUS = ["Terdeteksi", "Ditugaskan", "Dihubungi", "Tertarik/Janji", "Datang", "Ulang", "Ditolak", "Ditutup"] as const;
export type StatusKasus = (typeof STATUS_KASUS)[number];
/** Tab bawaan: "Perlu dikerjakan" (perlu) dan "Sedang menunggu" (menunggu); "aktif" = keduanya digabung (semua yang masih terbuka). Aturan menunggu ada di database (fu_menunggu). */
export const STATUS_BAWAAN = "perlu";
export const FILTER_STATUS = [{ id: "perlu", label: "Perlu dikerjakan" }, { id: "menunggu", label: "Sedang menunggu" }, { id: "aktif", label: "Semua yang masih terbuka" }, { id: "semua", label: "Semua" }, ...STATUS_KASUS.map((s) => ({ id: s, label: s }))] as const;
export const STATUS_TERBUKA = ["Terdeteksi", "Ditugaskan", "Dihubungi", "Tertarik/Janji"] as const;

/** Alasan menutup kasus (urutan tampil). Nilai = kode di followup_tutup_kasus; `catatanWajib` mengikuti aturan database (Lainnya wajib diberi catatan). */
export const ALASAN_TUTUP = [
  { id: "sudah_datang", label: "Sudah datang" },
  { id: "tidak_berminat", label: "Tidak berminat" },
  { id: "nomor_salah", label: "Nomor salah / tidak aktif" },
  { id: "sudah_ditangani", label: "Sudah ditangani di luar sistem" },
  { id: "lainnya", label: "Lainnya (isi catatan)" },
] as const;
export type AlasanTutup = (typeof ALASAN_TUTUP)[number]["id"];
export const adalahAlasanTutup = (v: unknown): v is AlasanTutup => typeof v === "string" && ALASAN_TUTUP.some((a) => a.id === v);
export const MAKS_CATATAN_TUTUP = 300;
export const MAKS_KASUS_TUTUP = 500;

export const HASIL_KONTAK = [
  { id: "terkirim", label: "Pesan sudah saya kirim (belum ada balasan)", jenis: "kontak" },
  { id: "tidak_dibalas", label: "Tidak dibalas / tidak diangkat", jenis: "kontak" },
  { id: "tertarik", label: "Tertarik", jenis: "balasan" },
  { id: "janji_datang", label: "Janji datang (isi tanggal)", jenis: "balasan" },
  { id: "nanti", label: "Nanti / masih mikir", jenis: "balasan" },
  { id: "tidak_berminat", label: "Tidak berminat", jenis: "balasan" },
  { id: "nomor_salah", label: "Nomor salah / tidak aktif", jenis: "balasan" },
  { id: "stop", label: "Minta STOP (jangan dihubungi lagi)", jenis: "balasan" },
] as const;
export type HasilKontak = (typeof HASIL_KONTAK)[number]["id"];
export const SALURAN = [{ id: "manual_wa", label: "WhatsApp saya sendiri" }, { id: "telepon", label: "Telepon" }] as const;

export const STATUS_IZIN: Record<string, string> = { izin: "Izin", stop: "STOP", belum_ada: "Belum ada" };

export type Status = {
  aktif: boolean; level: string | null; peran: string | null; api_wa_aktif: boolean; izin_wajib: boolean; boleh_kelola: boolean; boleh_ringkasan: boolean; boleh_edit_naskah: boolean;
  nomor_penuh_semua: boolean; hari: string; jam_mulai: number | string; jam_selesai: number | string; jeda_hari: number; maks_per_30_hari: number; kontrol_persen: number;
};
export type Siap = { boleh: boolean; kode?: string; pesan?: string; peringatan?: string };
export type BarisKerja = {
  id: string; customer_id: string; nama: string; hp: string | null; hewan: string | null; segmen: string; segmen_nama: string; tujuan: string | null; perkiraan: boolean; alasan: Record<string, unknown> | null;
  cabang_id: string; cabang: string; status: string; status_efektif: string; ditugaskan_ke: string | null; ditugaskan_nama: string | null; milik_saya: boolean; is_kontrol: boolean | null;
  jatuh_tempo: string | null; jumlah_kontak: number; kontak_terakhir_at: string | null; janji_tanggal: string | null; izin: string; siap: Siap | null;
  /** true = sedang menunggu balasan/kedatangan pelanggan (database; kembali otomatis ke Perlu dikerjakan). */
  menunggu?: boolean;
};
export type DaftarKerja = {
  hari: string; level: string; total: number; penghitung: Record<string, number>; per_segmen: Record<string, number>; baris: BarisKerja[];
};
export type Kartu = {
  id: string; customer_id: string; nama: string; hp: string | null; nomor_penuh: string | null; nomor_wa: string | null; nomor_penuh_boleh: boolean; hewan: string | null; segmen: string; segmen_nama: string;
  perkiraan: boolean; alasan: Record<string, unknown> | null; cabang_id: string; cabang: string; alamat: string | null; telepon_cabang: string | null; status: string; is_kontrol: boolean; ditugaskan_ke: string | null;
  milik_saya: boolean; jatuh_tempo: string | null; jumlah_kontak: number; jumlah_tidak_dibalas: number; kontak_terakhir_at: string | null; janji_tanggal: string | null; izin: string; naskah: string | null;
  template_kode: string | null; naskah_catatan: string | null; siap: Siap; api_wa_aktif: boolean;
  riwayat: { waktu: string; jenis: string; saluran: string; hasil: string; catatan: string | null; oleh: string | null }[];
};
export type Hasil<T = unknown> = { ok: true; data: T; pesan?: string } | { ok: false; pesan: string; kode?: string; sebagian?: boolean };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const adalahUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

const GALAT_UMUM = "Belum bisa diproses. Muat ulang halaman lalu coba lagi.";
/** Kalimat ramah per kode galat fungsi database (tanpa kode, tanpa istilah teknis). Kode asli tetap ada di `kodeGalat` untuk title/log. */
const PESAN_FU: Record<string, string> = {
  FU_BALASAN: "Catat dulu bahwa pesan sudah dikirim (pilih \"Pesan sudah saya kirim\"), lalu catat balasan pelanggan.",
  FU_JEDA: "Pelanggan ini baru saja dihubungi. Jeda antar kontak belum lewat, coba lagi nanti.",
  FU_MAKS_30_HARI: "Batas kontak pelanggan dalam 30 hari sudah tercapai. Tunggu sampai kontak paling lama lewat 30 hari.",
  FU_JAM: "Di luar jam kirim. Coba lagi pada jam kerja.",
  FU_JANJI: "Isi tanggal janji datang (hari ini atau sesudahnya).",
  FU_PARAM: "Isian belum sesuai. Periksa lagi isiannya, lalu coba lagi.",
  FU_AKSES_CABANG: "Kasus ini hanya bisa dibuka atau dicatat oleh petugas yang ditugaskan di cabangnya (atau Owner/Admin Umum).",
  FU_AKSES: "Akun Anda tidak berhak melakukan ini. Minta Owner menambahkan Anda sebagai petugas follow-up.",
  FU_KONTROL: "Pelanggan ini masuk kelompok pembanding (kontrol) selama pilot, jadi belum boleh dihubungi.",
  FU_STOP: "Pelanggan ini sudah minta STOP. Tidak boleh dihubungi lagi.",
  FU_STOP_PERMANEN: "Pelanggan ini sudah minta STOP. Statusnya tidak bisa diubah lagi.",
  FU_IZIN_WAJIB: "Saat ini hanya pelanggan yang sudah memberi izin yang boleh dihubungi.",
  FU_PELANGGAN: "Pelanggan ini belum bisa dihubungi: nomor tidak sah, ada komplain yang masih terbuka, atau datanya disembunyikan.",
  FU_API_BELUM_AKTIF: "Pengiriman WhatsApp dari sistem belum aktif. Kirim lewat WhatsApp Anda sendiri, lalu catat hasilnya.",
  FU_NONAKTIF: "Menu Pipeline Follow-up belum dinyalakan oleh Owner.",
  FU_KASUS_TIDAK_ADA: "Kasus tidak ditemukan. Muat ulang halaman lalu coba lagi.",
  FU_KASUS_TUTUP: "Kasus ini sudah ditutup (selesai, ditolak, atau pelanggan sudah datang), jadi tidak bisa dicatat atau diambil lagi.",
  FU_KUNCI_DIPAKAI: "Permintaan ini sudah dipakai untuk kasus lain. Muat ulang halaman lalu coba lagi.",
  FU_SUDAH_DITUGASKAN: "Kasus ini sudah dipegang petugas lain.",
  FU_PETUGAS: "Akun itu tidak bisa menjadi petugas follow-up. Pilih akun aktif berperan Admin, Staff, atau Dokter.",
  FU_CABANG: "Pilih cabang pilot yang aktif.",
  FU_IZIN_TETAP: "Catatan izin tidak bisa diubah atau dihapus.",
  FU_JEJAK_TETAP: "Catatan ini tidak bisa diubah atau dihapus.",
  FU_KASUS_TETAP: "Data kasus ini tidak bisa diubah atau dihapus; tutup kasus lewat status.",
  FU_NASKAH: "Naskah belum memenuhi syarat. Periksa panjang naskah dan variabel.",
};

/** Kode FU_* dari galat database ("" bila bukan galat fungsi follow-up). Hanya untuk title/log, tidak untuk layar. */
export function kodeGalat(err: { message?: string; code?: string } | null | undefined): string {
  const f = /(FU_[A-Z0-9_]+)/.exec(String(err?.message ?? ""));
  return f ? f[1] : String(err?.code ?? "");
}

/** Pesan galat database -> kalimat Indonesia untuk layar (kode FU_* dan kalimat mentah database tidak ditampilkan; galat tak dikenal tidak membocorkan detail). */
export function pesanGalat(err: { message?: string; code?: string } | null | undefined): string {
  const m = String(err?.message ?? "");
  const kode = String(err?.code ?? "");
  const f = /(FU_[A-Z0-9_]+)(?::[ \t]*([^\n]*))?/.exec(m);
  if (f) {
    const [, fu, detail = ""] = f;
    if (fu === "FU_JEDA") {
      const d = /dihubungi (\d{2}-\d{2}-\d{4} \d{2}:\d{2}).*?(\d+) hari/.exec(detail);
      if (d) return `Pelanggan ini sudah dihubungi pada ${d[1]}. Tunggu minimal ${d[2]} hari sejak kontak terakhir sebelum menghubungi lagi.`;
    }
    if (fu === "FU_MAKS_30_HARI") {
      const d = /dihubungi (\d+) kali dalam 30 hari \(batas (\d+)\)/.exec(detail);
      if (d) return `Pelanggan ini sudah dihubungi ${d[1]} kali dalam 30 hari (batas ${d[2]}). Tunggu sampai kontak paling lama lewat 30 hari.`;
    }
    if (fu === "FU_JAM") {
      const d = /jam (\d{2}:\d{2})-(\d{2}:\d{2})/.exec(detail);
      if (d) return `Di luar jam kirim (${d[1]}-${d[2]} WIB). Coba lagi pada jam kerja.`;
    }
    // Kalimat naskah dari database sudah berbahasa awam dan memuat angka/variabel yang berguna; hanya bentuk yang dikenal dipakai.
    if (fu === "FU_NASKAH" && /^(naskah|variabel) [^\n]{3,200}$/.test(detail)) return detail.charAt(0).toUpperCase() + detail.slice(1);
    return PESAN_FU[fu] ?? GALAT_UMUM;
  }
  if (kode === "42501") return "Akun Anda tidak berhak melakukan ini.";
  if (kode === "23505") return "Catatan ini sudah tercatat. Muat ulang halaman untuk melihat hasilnya.";
  if (kode === "PGRST202" || kode === "42883") return "Fitur belum terpasang di database.";
  if (kode === "57014") return "Permintaan terlalu lama. Persempit saringan lalu coba lagi.";
  return GALAT_UMUM;
}

/** Saringan halaman daftar (dari URL). Nilai di luar daftar dibuang ke bawaan. */
export type FilterKerja = { cabang: string; segmen: string; status: string; saya: boolean; kontrol: "tanpa" | "saja" | "semua"; hal: number };
const SEGMEN_KODE = /^[A-Z][A-Za-z0-9]{0,5}$/;
export function bacaFilterKerja(sp: Record<string, string | string[] | undefined>): FilterKerja {
  const one = (k: string) => { const v = sp[k]; return (Array.isArray(v) ? v[0] : v) ?? ""; };
  const status = one("status");
  const kontrol = one("kontrol");
  const hal = Number.parseInt(one("hal"), 10);
  return {
    cabang: adalahUuid(one("cabang")) ? one("cabang") : "",
    segmen: SEGMEN_KODE.test(one("segmen")) ? one("segmen") : "",
    status: FILTER_STATUS.some((s) => s.id === status) ? status : STATUS_BAWAAN,
    saya: one("saya") === "1",
    kontrol: kontrol === "saja" || kontrol === "semua" ? kontrol : "tanpa",
    hal: Number.isInteger(hal) && hal >= 1 && hal <= 10000 ? hal : 1,
  };
}
export const PER_HALAMAN = 50;
export function argumenKerja(f: FilterKerja, hal = f.hal) {
  return { p_cabang: f.cabang || null, p_segmen: f.segmen || null, p_status: f.status, p_saya: f.saya, p_kontrol: f.kontrol, p_halaman: hal, p_per: PER_HALAMAN };
}
export function queryKerja(f: FilterKerja, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams();
  if (f.cabang) p.set("cabang", f.cabang);
  if (f.segmen) p.set("segmen", f.segmen);
  if (f.status !== STATUS_BAWAAN) p.set("status", f.status);
  if (f.saya) p.set("saya", "1");
  if (f.kontrol !== "tanpa") p.set("kontrol", f.kontrol);
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  const s = p.toString();
  return s ? "?" + s : "";
}

/** Tautan WhatsApp milik petugas sendiri (manual). Hanya nomor 62 sah; pesan di-encode penuh. null bila nomor tidak ada/tidak sah. */
export function tautanWa(nomor: string | null | undefined, pesan: string | null | undefined): string | null {
  const wa = normalisasiHp(nomor);
  if (!wa) return null;
  return `https://wa.me/${wa}${pesan ? `?text=${encodeURIComponent(pesan)}` : ""}`;
}

/** Hubungi (kirim lewat WhatsApp sistem): nonaktif selama pengirim belum aktif. Tahap 2 mengubah satu kondisi ini. */
export function hubungiNonaktif(apiWaAktif: boolean): boolean { return !apiWaAktif; }

export const ALASAN_TEKS: Record<string, string> = {
  stempel: "stempel", sisa: "sisa stempel", n_hari: "hari sejak terakhir", bulan_tahun: "kunjungan terakhir", tanggal: "tanggal",
};
/** Alasan masuk daftar dalam satu kalimat pendek (dari JSON alasan database). */
export function ringkasAlasan(a: Record<string, unknown> | null | undefined, perkiraan = false): string {
  if (!a) return perkiraan ? "perkiraan" : "";
  const bagian: string[] = [];
  if (a.stempel != null) bagian.push(`stempel ${String(a.stempel)}${a.sisa != null ? `, sisa ${String(a.sisa)}` : ""}`);
  if (a.n_hari != null) bagian.push(`${String(a.n_hari)} hari sejak terakhir`);
  if (a.tanggal) bagian.push(`jadwal ${String(a.tanggal)}`);
  if (typeof a.catatan === "string" && a.catatan) bagian.push(a.catatan);
  if (perkiraan) bagian.push("perkiraan");
  return bagian.join(" · ");
}

export const VARIABEL_NASKAH: readonly { v: string; arti: string }[] = [
  { v: "{nama}", arti: "Nama pelanggan (sapaan: Halo Kak {nama})" }, { v: "{nama_pelanggan}", arti: "Nama pelanggan (sama dengan {nama})" }, { v: "{nama_hewan}", arti: "Nama hewan" },
  { v: "{cabang}", arti: "Nama cabang" }, { v: "{alamat}", arti: "Alamat cabang" }, { v: "{telepon}", arti: "Telepon cabang" }, { v: "{jumlah_stempel}", arti: "Jumlah stempel grooming" },
  { v: "{sisa}", arti: "Sisa stempel menuju gratis" }, { v: "{n_hari}", arti: "Berapa hari sejak kunjungan terakhir" }, { v: "{tanggal}", arti: "Tanggal jadwal / jatuh tempo" },
  { v: "{bulan_tahun}", arti: "Bulan-tahun kunjungan terakhir" }, { v: "{petugas}", arti: "Nama petugas yang menghubungi" }, { v: "{promo}", arti: "Teks promo yang diisi admin (kosong bila belum diisi)" },
];

/** CSV: sel diamankan dari rumus (=, +, -, @, tab, CR di awal). */
export function amankanSelCsv(v: unknown): string {
  const s = v == null ? "" : String(v);
  return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
}

export function tanggalPendek(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return new Intl.DateTimeFormat("id-ID", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Jakarta" }).format(d);
}
export const persen = (v: number | null | undefined) => (v == null ? "-" : `${v.toLocaleString("id-ID")}%`);
