// OKR (Objective → Key Result → Tugas), pengganti Google Sheet "OKR 2026" (Andri, 1 Des 2026).
// Berkas ini murni (tanpa server/DB): tipe hasil fungsi database, format angka/rupiah, validasi isian, pemetaan pesan galat.
// Hak sebenarnya ditegakkan database (okr_boleh); validasi di sini hanya merapikan isian sebelum dikirim.

export type UnitOkr = "ALL_PETSHOP" | "ALL_KLINIK" | "GROUP";
export const UNIT_OKR: readonly UnitOkr[] = ["ALL_PETSHOP", "ALL_KLINIK", "GROUP"];
export const LABEL_UNIT: Record<UnitOkr, string> = { ALL_PETSHOP: "Semua Petshop", ALL_KLINIK: "Semua Klinik", GROUP: "Grup" };

export const SATUAN_OKR = ["angka", "rupiah", "persen", "ekor", "transaksi", "pelanggan", "paket", "kali"] as const;
export type SatuanOkr = (typeof SATUAN_OKR)[number];
export const LABEL_SATUAN: Record<SatuanOkr, string> = { angka: "Angka", rupiah: "Rupiah", persen: "Persen", ekor: "Ekor", transaksi: "Transaksi", pelanggan: "Pelanggan", paket: "Paket", kali: "Kali" };

export const STATUS_TUGAS = ["Belum", "Berjalan", "Selesai", "Tertunda"] as const;
export type StatusTugas = (typeof STATUS_TUGAS)[number];

export type Warna = "hijau" | "kuning" | "merah" | "abu";
export const GAYA_WARNA: Record<Warna, { bg: string; fg: string; bar: string; label: string }> = {
  hijau: { bg: "#dcfce7", fg: "#166534", bar: "#16a34a", label: "Sesuai jalur" },
  kuning: { bg: "#fef3c7", fg: "#92400e", bar: "#d97706", label: "Agak tertinggal" },
  merah: { bg: "#fee2e2", fg: "#991b1b", bar: "#dc2626", label: "Tertinggal" },
  abu: { bg: "#f3f4f6", fg: "#4b5563", bar: "#9ca3af", label: "Belum ada nilai" },
};
export const warnaAman = (w: unknown): Warna => (w === "hijau" || w === "kuning" || w === "merah" ? w : "abu");

export type Akses = { lihat: boolean; kelola: boolean; peran: string | null };
export type TitikTren = { t: string; v: number | null };
export type ItemOkr = {
  id: string; tipe: "objective" | "kr"; nama: string; bulan: string; unit?: string; satuan: SatuanOkr; arah: "naik" | "turun"; jenis: "level" | "kumulatif";
  start_value: number | null; target_value: number | null; nilai: number | null; sumber: "otomatis" | "manual" | "ditimpa";
  nilai_otomatis: number | null; tanggal_nilai: string | null; progres_mentah: number | null; progres: number | null; target_berjalan: number | null; warna: Warna;
  metric_key: string | null; metric_cabang_ids: string[] | null; metric_param: number | null; periode_dari: string | null; periode_sampai: string | null; metric_rencana: string | null;
  manual_value: number | null; manual_note: string | null; pic_user_id: string | null; pic_label: string | null; tren: TitikTren[]; arsip: boolean;
  tugas?: { total: number; selesai: number } | null; krs?: ItemOkr[]; urutan?: number; objective_id?: string;
};
export type BulanOkr = { bulan: string; hari_ini: string; hari_berjalan: number; hari_bulan: number; objectives: ItemOkr[] };
export type TugasOkr = {
  id: string; kr_id: string; judul: string; pic_user_id: string | null; pic_label: string | null; status: StatusTugas; deadline: string | null;
  report: string | null; nilai_aktivitas: number | null; archived_at: string | null;
};
export type RiwayatOkr = { id: number; objek: string; objek_id: string; aksi: string; kolom: string | null; nilai_lama: string | null; nilai_baru: string | null; alasan: string | null; actor_nama?: string | null; actor_role?: string | null; dibuat_pada: string };
export type DetailOkr = {
  item: ItemOkr; objective: { id: string; nama: string; unit: string; bulan: string; arsip: boolean } | null; tugas: TugasOkr[] | null;
  snapshot: { tanggal: string; nilai: number | null; otomatis: number | null; sumber: string; start: number | null; target: number | null }[]; riwayat: RiwayatOkr[];
};
export type MetrikKatalog = { key: string; label: string; satuan: SatuanOkr; jenis: "level" | "kumulatif"; unit: string; cabang: boolean; param: string | null; definisi: string; rilis: number };
export type TugasSaya = { id: string; kr_id: string; kr: string; bulan: string; judul: string; status: StatusTugas; deadline: string | null; report: string | null };

// ───────────────────────── tanggal ─────────────────────────
const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const BLN = /^(\d{4})-(\d{2})(?:-\d{2})?$/;
const TGL = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const adalahUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
export const adalahTanggal = (v: unknown): v is string => typeof v === "string" && TGL.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/** "2026-11" atau "2026-11-15" → "2026-11-01"; selain itu null. */
export function awalBulan(v: unknown): string | null {
  const m = typeof v === "string" ? BLN.exec(v.trim()) : null;
  if (!m) return null;
  const bln = Number(m[2]);
  if (bln < 1 || bln > 12 || Number(m[1]) < 2000 || Number(m[1]) > 2100) return null;
  return `${m[1]}-${m[2]}-01`;
}
export function namaBulan(v: string): string {
  const a = awalBulan(v);
  return a ? `${BULAN[Number(a.slice(5, 7)) - 1]} ${a.slice(0, 4)}` : v;
}
export function geserBulan(v: string, n: number): string {
  const a = awalBulan(v) ?? v;
  const t = Number(a.slice(0, 4)) * 12 + Number(a.slice(5, 7)) - 1 + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}-01`;
}
export const bulanBerjalan = (hariIni: string): string => `${hariIni.slice(0, 7)}-01`;
export function tanggalPendek(v: string | null | undefined): string {
  if (!v || !TGL.test(v.slice(0, 10))) return "—";
  return `${Number(v.slice(8, 10))} ${BULAN[Number(v.slice(5, 7)) - 1].slice(0, 3)} ${v.slice(0, 4)}`;
}

// ───────────────────────── angka ─────────────────────────
const nf = (d: number) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: d, minimumFractionDigits: 0 });
/** Tampilan nilai menurut satuan. null → "—". */
export function formatNilai(n: number | null | undefined, satuan: string): string {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return "—";
  const v = Number(n);
  if (satuan === "rupiah") return `Rp ${nf(0).format(Math.round(v))}`;
  if (satuan === "persen") return `${nf(1).format(v)}%`;
  return nf(Math.abs(v) >= 1000 ? 0 : 2).format(v);
}
export function formatProgres(p: number | null | undefined): string {
  return p === null || p === undefined || !Number.isFinite(Number(p)) ? "—" : `${nf(1).format(Number(p))}%`;
}
/**
 * Isian angka pengguna → number. Terima "1.234,5", "1234.5", "1,5", "12.345" (titik ribuan), kosong → null, tidak valid → NaN.
 * Tidak menerima huruf/eksponen/Infinity.
 */
export function bacaAngka(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  let s = String(v).trim().replace(/\s/g, "").replace(/^Rp/i, "");
  if (s === "") return null;
  if (!/^-?[\d.,]+$/.test(s)) return NaN;
  if (s.includes(".") && s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (s.includes(",")) s = s.replace(",", ".");
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  if (!/^-?\d+(\.\d+)?$/.test(s)) return NaN;
  const n = Number(s);
  return Number.isFinite(n) && Math.abs(n) < 1e13 ? n : NaN;
}

// ───────────────────────── progres (cermin fungsi database; dipakai untuk pratinjau form dan tes) ─────────────────────────
/** Sama dengan okr_progres_mentah: kumulatif naik = nilai ÷ target; selain itu (nilai − awal) ÷ (target − awal). null bila tidak terhitung. */
export function progresMentah(start: number | null, target: number | null, nilai: number | null, arah: "naik" | "turun", jenis: "level" | "kumulatif"): number | null {
  if (nilai === null || target === null) return null;
  if (jenis === "kumulatif" && arah === "naik") return target === 0 ? null : (nilai / target) * 100;
  if (start === null || start === target) return null;
  return ((nilai - start) / (target - start)) * 100;
}
export const progresTampil = (mentah: number | null): number | null => (mentah === null ? null : Math.min(100, Math.max(0, mentah)));

// ───────────────────────── validasi isian ─────────────────────────
export type IsianItem = { nama: string; satuan: string; arah: string; jenis: string; start: number | null; target: number | null; metricKey: string; cabang: string[]; param: number | null; dari: string; sampai: string };
/** Pesan galat Indonesia atau null bila lolos. Database memeriksa ulang. */
export function validasiItem(i: IsianItem, bulan: string): string | null {
  const nama = i.nama.trim();
  if (nama.length < 2 || nama.length > 300) return "Nama wajib diisi (2 sampai 300 karakter).";
  if (!(SATUAN_OKR as readonly string[]).includes(i.satuan)) return "Satuan tidak dikenal.";
  if (i.arah !== "naik" && i.arah !== "turun") return "Arah harus naik atau turun.";
  if (i.jenis !== "level" && i.jenis !== "kumulatif") return "Jenis nilai harus level atau kumulatif.";
  if (i.start !== null && Number.isNaN(i.start)) return "Nilai awal bukan angka yang valid.";
  if (i.target !== null && Number.isNaN(i.target)) return "Target bukan angka yang valid.";
  if (i.target === null) return "Target wajib diisi.";
  if (i.start === null) return "Nilai awal wajib diisi (boleh 0).";
  if (i.start === i.target) return "Target harus berbeda dari nilai awal.";
  if (i.arah === "naik" && i.target < i.start) return "Arah naik: target harus lebih besar dari nilai awal. Pilih arah turun bila lebih kecil lebih baik.";
  if (i.arah === "turun" && i.target > i.start) return "Arah turun: target harus lebih kecil dari nilai awal.";
  if (i.param !== null && Number.isNaN(i.param)) return "Ambang metrik bukan angka yang valid.";
  if (i.dari && !adalahTanggal(i.dari)) return "Tanggal mulai periode tidak valid.";
  if (i.sampai && !adalahTanggal(i.sampai)) return "Tanggal akhir periode tidak valid.";
  const b = awalBulan(bulan);
  const akhir = b ? geserBulan(b, 1) : null;
  for (const t of [i.dari, i.sampai]) if (t && b && akhir && (t < b || t >= akhir)) return "Periode metrik harus berada di dalam bulan ini.";
  if (i.dari && i.sampai && i.dari > i.sampai) return "Tanggal mulai periode tidak boleh sesudah tanggal akhir.";
  if (i.cabang.some((c) => !adalahUuid(c))) return "Pilihan cabang tidak valid.";
  return null;
}
export function validasiTugas(judul: string, status: string, deadline: string, nilai: number | null): string | null {
  if (judul.trim().length < 2 || judul.trim().length > 500) return "Judul tugas wajib diisi (2 sampai 500 karakter).";
  if (!(STATUS_TUGAS as readonly string[]).includes(status)) return "Status tidak dikenal.";
  if (deadline && !adalahTanggal(deadline)) return "Tenggat tidak valid.";
  if (nilai !== null && Number.isNaN(nilai)) return "Nilai aktivitas bukan angka yang valid.";
  return null;
}

// ───────────────────────── pesan galat ─────────────────────────
export function pesanOkr(message: string): string {
  const m = /^(?:ERROR:\s*)?OKR_[A-Z_]+:\s*([\s\S]*)$/.exec(message.trim());
  if (m) return m[1].split("\n")[0];
  if (/ADMIN_ONLINE_FUNCTION_DENIED/.test(message)) return "Fitur ini tidak tersedia untuk akun Admin Online.";
  if (/permission denied|row-level security|not authorized/i.test(message)) return "Akun ini tidak punya hak untuk tindakan itu.";
  return message;
}
/** Hanya alamat internal /okr yang boleh dipakai sebagai tujuan kembali (cegah open-redirect). */
export function kembaliAman(v: unknown, bawaan = "/okr"): string {
  const s = typeof v === "string" ? v : "";
  return /^\/okr(?:[/?][A-Za-z0-9_\-./?=&%,:]*)?$/.test(s) && !s.includes("//") ? s : bawaan;
}

// ───────────────────────── pembaca hasil database (tahan nilai aneh) ─────────────────────────
const num = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
export function bacaItem(raw: unknown): ItemOkr {
  const r = (raw ?? {}) as Record<string, unknown>;
  const satuan = (SATUAN_OKR as readonly string[]).includes(String(r.satuan)) ? (r.satuan as SatuanOkr) : "angka";
  const item: ItemOkr = {
    id: String(r.id), tipe: r.tipe === "kr" ? "kr" : "objective", nama: String(r.nama ?? ""), bulan: String(r.bulan ?? "").slice(0, 10), unit: str(r.unit) ?? undefined, satuan,
    arah: r.arah === "turun" ? "turun" : "naik", jenis: r.jenis === "kumulatif" ? "kumulatif" : "level",
    start_value: num(r.start_value), target_value: num(r.target_value), nilai: num(r.nilai),
    sumber: r.sumber === "otomatis" || r.sumber === "ditimpa" ? r.sumber : "manual", nilai_otomatis: num(r.nilai_otomatis), tanggal_nilai: str(r.tanggal_nilai),
    progres_mentah: num(r.progres_mentah), progres: num(r.progres), target_berjalan: num(r.target_berjalan), warna: warnaAman(r.warna),
    metric_key: str(r.metric_key), metric_cabang_ids: Array.isArray(r.metric_cabang_ids) ? r.metric_cabang_ids.map(String) : null, metric_param: num(r.metric_param),
    periode_dari: str(r.periode_dari), periode_sampai: str(r.periode_sampai), metric_rencana: str(r.metric_rencana), manual_value: num(r.manual_value), manual_note: str(r.manual_note),
    pic_user_id: str(r.pic_user_id), pic_label: str(r.pic_label), arsip: r.arsip === true,
    tren: Array.isArray(r.tren) ? (r.tren as Record<string, unknown>[]).map((x) => ({ t: String(x.t), v: num(x.v) })) : [], urutan: num(r.urutan) ?? 0,
    tugas: r.tugas && typeof r.tugas === "object" ? { total: num((r.tugas as Record<string, unknown>).total) ?? 0, selesai: num((r.tugas as Record<string, unknown>).selesai) ?? 0 } : null,
  };
  if (Array.isArray(r.krs)) item.krs = r.krs.map(bacaItem);
  if (r.objective_id) item.objective_id = String(r.objective_id);
  return item;
}
export function bacaBulan(raw: unknown): BulanOkr {
  const r = (raw ?? {}) as Record<string, unknown>;
  return { bulan: String(r.bulan ?? ""), hari_ini: String(r.hari_ini ?? ""), hari_berjalan: num(r.hari_berjalan) ?? 0, hari_bulan: num(r.hari_bulan) ?? 30, objectives: Array.isArray(r.objectives) ? r.objectives.map(bacaItem) : [] };
}
export function bacaTugas(raw: unknown): TugasOkr {
  const r = (raw ?? {}) as Record<string, unknown>;
  const st = String(r.status);
  return { id: String(r.id), kr_id: String(r.kr_id), judul: String(r.judul ?? ""), pic_user_id: str(r.pic_user_id), pic_label: str(r.pic_label), status: (STATUS_TUGAS as readonly string[]).includes(st) ? (st as StatusTugas) : "Belum",
    deadline: str(r.deadline), report: str(r.report), nilai_aktivitas: num(r.nilai_aktivitas), archived_at: str(r.archived_at) };
}
export function bacaDetail(raw: unknown): DetailOkr {
  const r = (raw ?? {}) as Record<string, unknown>;
  return {
    item: bacaItem(r.item), objective: (r.objective as DetailOkr["objective"]) ?? null, tugas: Array.isArray(r.tugas) ? r.tugas.map(bacaTugas) : null,
    snapshot: Array.isArray(r.snapshot) ? (r.snapshot as Record<string, unknown>[]).map((s) => ({ tanggal: String(s.tanggal), nilai: num(s.nilai), otomatis: num(s.otomatis), sumber: String(s.sumber), start: num(s.start), target: num(s.target) })) : [],
    riwayat: Array.isArray(r.riwayat) ? (r.riwayat as Record<string, unknown>[]).map((h) => ({ id: Number(h.id), objek: String(h.objek), objek_id: String(h.objek_id), aksi: String(h.aksi), kolom: str(h.kolom), nilai_lama: str(h.nilai_lama), nilai_baru: str(h.nilai_baru), alasan: str(h.alasan), actor_nama: str(h.actor_nama), actor_role: str(h.actor_role), dibuat_pada: String(h.at ?? "") })) : [],
  };
}
export function bacaKatalog(raw: unknown): MetrikKatalog[] {
  return Array.isArray(raw) ? (raw as Record<string, unknown>[]).map((m) => ({ key: String(m.key), label: String(m.label), satuan: ((SATUAN_OKR as readonly string[]).includes(String(m.satuan)) ? m.satuan : "angka") as SatuanOkr,
    jenis: m.jenis === "kumulatif" ? "kumulatif" : "level", unit: String(m.unit ?? ""), cabang: m.cabang === true, param: str(m.param), definisi: String(m.definisi ?? ""), rilis: num(m.rilis) ?? 1 })) : [];
}

/** Ringkasan bar untuk kartu Objective: rata-rata progres tampil KR (yang terhitung). */
export function rataProgres(krs: ItemOkr[]): number | null {
  const p = krs.map((k) => k.progres).filter((x): x is number => x !== null);
  return p.length ? p.reduce((a, b) => a + b, 0) / p.length : null;
}
/** Titik sparkline 0..1 dari tren (nilai null dilewati). */
export function titikTren(tren: TitikTren[]): number[] {
  const v = tren.map((t) => t.v).filter((x): x is number => x !== null);
  if (v.length === 0) return [];
  const mn = Math.min(...v), mx = Math.max(...v);
  return v.map((x) => (mx === mn ? 0.5 : (x - mn) / (mx - mn)));
}
