// Segmen Grooming (CRM > Grooming Loyalti > Segmen). Satu RPC `loyalti_grooming_segmen` (hanya baca; hak + privasi diputuskan database) menjawab layar dan unduhan.
// Berkas ini murni (tanpa akses database): membaca saringan dari alamat, menyusun argumen RPC, memvalidasi jawaban, tautan, dan kolom Excel/CSV.

export const SEGMEN = [
  { id: "semua", label: "Semua pelanggan" },
  { id: "belum_pernah", label: "Belum pernah grooming" },
  { id: "tinggal_1", label: "Tinggal 1 lagi" },
  { id: "tinggal_2", label: "Tinggal 2 lagi" },
  { id: "tinggal_3", label: "Tinggal 3 lagi" },
  { id: "berhak", label: "Berhak gratis" },
  { id: "hampir_kedaluwarsa", label: "Kartu hampir kedaluwarsa" },
] as const;
export type SegmenId = (typeof SEGMEN)[number]["id"];

export const UNIT = [{ id: "petshop", label: "Petshop saja" }, { id: "klinik", label: "Klinik saja" }, { id: "keduanya", label: "Petshop + klinik" }] as const;
export type UnitId = (typeof UNIT)[number]["id"];

export const URUTAN = [
  { id: "stempel", label: "Stempel terbanyak" }, { id: "nama", label: "Nama A-Z" }, { id: "terakhir", label: "Grooming terakhir" },
  { id: "belanja", label: "Belanja 90 hari" }, { id: "nota_petshop", label: "Nota petshop terbanyak" }, { id: "kedaluwarsa", label: "Kartu paling cepat berakhir" },
] as const;
export type UrutId = (typeof URUTAN)[number]["id"];

export const PER_HALAMAN = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type FilterSegmen = { segmen: SegmenId; cabang: string | null; unit: UnitId | null; anjing: boolean | null; cari: string; urut: UrutId; hal: number };
type Param = Record<string, string | string[] | undefined>;

const satu = (v: string | string[] | undefined): string => (Array.isArray(v) ? v[0] : v) ?? "";
const urutBawaan = (segmen: SegmenId): UrutId => (segmen === "hampir_kedaluwarsa" ? "kedaluwarsa" : "stempel");

/** Saringan dari alamat; nilai asing jatuh ke bawaan (tidak pernah melempar), supaya alamat yang diketik tangan tidak merusak halaman. */
export function bacaFilterSegmen(sp: Param): FilterSegmen {
  const segmen = SEGMEN.find((s) => s.id === satu(sp.segmen))?.id ?? "semua";
  const cabang = UUID.test(satu(sp.cabang)) ? satu(sp.cabang).toLowerCase() : null;
  const unit = UNIT.find((u) => u.id === satu(sp.unit))?.id ?? null;
  const anjing = satu(sp.anjing) === "ya" ? true : satu(sp.anjing) === "tidak" ? false : null;
  const cari = satu(sp.cari).replace(/\s+/g, " ").trim().slice(0, 60);
  const urut = URUTAN.find((u) => u.id === satu(sp.urut))?.id ?? urutBawaan(segmen);
  const hal = Number.parseInt(satu(sp.hal), 10);
  return { segmen, cabang, unit, anjing, cari, urut, hal: Number.isFinite(hal) && hal >= 1 && hal <= 100000 ? hal : 1 };
}

export function argumenRpc(f: FilterSegmen, opsi: { ekspor?: boolean } = {}) {
  return {
    p_segmen: f.segmen, p_cabang: f.cabang, p_unit: f.unit, p_anjing: f.anjing,
    // Pencarian < 2 huruf ditolak database; layar menganggapnya kosong.
    p_cari: f.cari.length >= 2 ? f.cari : null,
    p_urut: f.urut, p_halaman: opsi.ekspor ? 1 : f.hal, p_per: PER_HALAMAN, p_ekspor: !!opsi.ekspor,
  };
}

/** Alamat halaman/unduhan dengan saringan; nilai bawaan tidak ditulis (alamat tetap pendek). */
export function parameterFilter(f: Partial<FilterSegmen>): URLSearchParams {
  const p = new URLSearchParams();
  if (f.segmen && f.segmen !== "semua") p.set("segmen", f.segmen);
  if (f.cabang) p.set("cabang", f.cabang);
  if (f.unit) p.set("unit", f.unit);
  if (f.anjing !== null && f.anjing !== undefined) p.set("anjing", f.anjing ? "ya" : "tidak");
  if (f.cari) p.set("cari", f.cari);
  if (f.urut && f.urut !== urutBawaan(f.segmen ?? "semua")) p.set("urut", f.urut);
  if (f.hal && f.hal > 1) p.set("hal", String(f.hal));
  return p;
}
export function tautanSegmen(dasar: string, f: Partial<FilterSegmen>): string {
  const q = parameterFilter(f).toString();
  return q ? `${dasar}?${q}` : dasar;
}

export type BarisSegmen = {
  id: string; nama: string; hp: string; stempel: number; sisa: number; berhak: boolean; kartu_mulai: string | null; kartu_berakhir: string | null; hampir_kedaluwarsa: boolean;
  terakhir_grooming: string | null; cabang_id: string | null; cabang: string | null; unit: "petshop" | "klinik" | "keduanya" | "tidak_ada"; pernah: boolean; aktif: boolean;
  nota_petshop: number; nota_klinik: number; belanja_petshop_90: number; belanja_klinik_90: number; anjing: number; kucing: number;
};
export type BagianUnit = { aktif: number; belum_pernah: number; pct: number };
export type RingkasanSegmen = {
  pelanggan_semua: number; pelanggan_aktif: number; belum_pernah_aktif: number; belum_pernah_semua: number; pct_belum_aktif: number; pct_belum_semua: number;
  unit: { petshop: BagianUnit; klinik: BagianUnit; keduanya: BagianUnit };
  stempel: { s1: number; s2: number; s3: number; s4: number; s5_atau_lebih: number };
  tinggal_1: number; tinggal_2: number; tinggal_3: number; berhak: number; hampir_kedaluwarsa: number;
  aktif_punya_anjing: number; belum_pernah_punya_anjing: number; belum_pernah_belanja_3x: number;
};
export type CabangSegmen = { cabang_id: string; cabang: string; cabang_kode: string; pelanggan_aktif: number; belum_pernah: number; pct_belum: number; berhak: number; tinggal_1_sampai_3: number };
export type JawabanSegmen = {
  hari: string; ambang: number; kedaluwarsa_hari: number; program_aktif: boolean; peran: string; nomor_penuh: boolean;
  ringkasan: RingkasanSegmen; per_cabang: CabangSegmen[]; total: number; halaman: number; per: number; baris: BarisSegmen[];
};

const angka = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const teks = (v: unknown): string | null => (typeof v === "string" ? v : null);
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const UNIT_BARIS = new Set(["petshop", "klinik", "keduanya", "tidak_ada"]);

/** Jawaban RPC -> bentuk bertipe; null bila bentuknya tidak dikenali (layar menampilkan galat, tidak menebak). Angka diperlakukan sebagai angka walau datang sebagai teks. */
export function bacaJawabanSegmen(data: unknown): JawabanSegmen | null {
  const d = rec(data);
  if (!d.ringkasan || !Array.isArray(d.baris) || !Array.isArray(d.per_cabang) || typeof d.hari !== "string") return null;
  const r = rec(d.ringkasan), st = rec(r.stempel), un = rec(r.unit);
  const bagian = (k: string): BagianUnit => { const u = rec(un[k]); return { aktif: angka(u.aktif), belum_pernah: angka(u.belum_pernah), pct: angka(u.pct) }; };
  return {
    hari: d.hari, ambang: angka(d.ambang), kedaluwarsa_hari: angka(d.kedaluwarsa_hari), program_aktif: d.program_aktif === true, peran: String(d.peran ?? ""), nomor_penuh: d.nomor_penuh === true,
    ringkasan: {
      pelanggan_semua: angka(r.pelanggan_semua), pelanggan_aktif: angka(r.pelanggan_aktif), belum_pernah_aktif: angka(r.belum_pernah_aktif), belum_pernah_semua: angka(r.belum_pernah_semua),
      pct_belum_aktif: angka(r.pct_belum_aktif), pct_belum_semua: angka(r.pct_belum_semua), unit: { petshop: bagian("petshop"), klinik: bagian("klinik"), keduanya: bagian("keduanya") },
      stempel: { s1: angka(st.s1), s2: angka(st.s2), s3: angka(st.s3), s4: angka(st.s4), s5_atau_lebih: angka(st.s5_atau_lebih) },
      tinggal_1: angka(r.tinggal_1), tinggal_2: angka(r.tinggal_2), tinggal_3: angka(r.tinggal_3), berhak: angka(r.berhak), hampir_kedaluwarsa: angka(r.hampir_kedaluwarsa),
      aktif_punya_anjing: angka(r.aktif_punya_anjing), belum_pernah_punya_anjing: angka(r.belum_pernah_punya_anjing), belum_pernah_belanja_3x: angka(r.belum_pernah_belanja_3x),
    },
    per_cabang: d.per_cabang.map((x) => {
      const c = rec(x);
      return { cabang_id: String(c.cabang_id ?? ""), cabang: String(c.cabang ?? "-"), cabang_kode: String(c.cabang_kode ?? ""), pelanggan_aktif: angka(c.pelanggan_aktif), belum_pernah: angka(c.belum_pernah), pct_belum: angka(c.pct_belum), berhak: angka(c.berhak), tinggal_1_sampai_3: angka(c.tinggal_1_sampai_3) };
    }),
    total: angka(d.total), halaman: angka(d.halaman) || 1, per: angka(d.per) || PER_HALAMAN,
    baris: d.baris.map((x) => {
      const b = rec(x);
      return {
        id: String(b.id ?? ""), nama: String(b.nama ?? "-"), hp: String(b.hp ?? ""), stempel: angka(b.stempel), sisa: angka(b.sisa), berhak: b.berhak === true, kartu_mulai: teks(b.kartu_mulai), kartu_berakhir: teks(b.kartu_berakhir),
        hampir_kedaluwarsa: b.hampir_kedaluwarsa === true, terakhir_grooming: teks(b.terakhir_grooming), cabang_id: teks(b.cabang_id), cabang: teks(b.cabang),
        unit: (UNIT_BARIS.has(String(b.unit)) ? b.unit : "tidak_ada") as BarisSegmen["unit"], pernah: b.pernah === true, aktif: b.aktif === true,
        nota_petshop: angka(b.nota_petshop), nota_klinik: angka(b.nota_klinik), belanja_petshop_90: angka(b.belanja_petshop_90), belanja_klinik_90: angka(b.belanja_klinik_90), anjing: angka(b.anjing), kucing: angka(b.kucing),
      };
    }),
  };
}

/** Pesan galat untuk pengguna dari kode galat RPC; tidak pernah membocorkan teks mentah database. */
export function pesanGalatSegmen(error: { code?: string | null; message?: string | null } | null | undefined): string {
  const kode = String(error?.code ?? ""), pesan = String(error?.message ?? "");
  if (/LG_AKSES_UNDUH/.test(pesan)) return "Unduhan segmen hanya untuk Owner, Admin, dan Admin Umum.";
  if (kode === "42501" || /LG_AKSES/.test(pesan)) return "Segmen grooming hanya untuk Owner, Admin, Admin Umum, dan Finance yang boleh melihat semua cabang.";
  if (kode === "PGRST202" || kode === "42883") return "Segmen grooming belum tersedia (database belum diperbarui).";
  if (/LG_SEGMEN_PARAM/.test(pesan)) return "Saringan tidak valid. Ubah saringan lalu coba lagi.";
  return "Segmen grooming belum dapat dibaca. Coba muat ulang sebentar lagi.";
}

export const LABEL_UNIT: Record<BarisSegmen["unit"], string> = { petshop: "Petshop", klinik: "Klinik", keduanya: "Petshop + klinik", tidak_ada: "Belum bertransaksi" };

export function statusBaris(b: Pick<BarisSegmen, "berhak" | "stempel" | "sisa" | "pernah">): string {
  if (b.berhak) return "Berhak gratis";
  if (b.stempel > 0) return `Tinggal ${b.sisa} lagi`;
  return b.pernah ? "Kartu kosong (sudah pernah grooming)" : "Belum pernah grooming";
}

export const pctTeks = (n: number): string => `${n.toLocaleString("id-ID", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

/** Tautan kartu pelanggan di CRM > Pelanggan: nomor LENGKAP bila ada (pencarian tepat), selain itu nama; `pilih` membuka kartu yang tepat bila ada di halaman hasil. */
export function tautanKartuPelanggan(b: Pick<BarisSegmen, "id" | "nama" | "hp">, nomorPenuh: boolean): string {
  const cari = nomorPenuh && /\d{6,}/.test(b.hp) ? b.hp : b.nama;
  return `/crm/pelanggan?${new URLSearchParams({ cari, pilih: b.id })}`;
}

export const KOLOM_EXCEL = [
  "Nama", "No HP", "Status", "Stempel", "Sisa menuju gratis", "Kartu mulai", "Kartu berakhir", "Kartu hampir kedaluwarsa", "Grooming terakhir", "Cabang terakhir belanja", "Unit",
  "Pernah grooming", "Nota petshop", "Nota klinik", "Belanja petshop 90 hari (Rp)", "Belanja klinik 90 hari (Rp)", "Anjing", "Kucing",
] as const;
export const KOLOM_EXCEL_ANGKA = new Set([3, 4, 12, 13, 14, 15, 16, 17]);

export function barisExcel(b: BarisSegmen): (string | number)[] {
  return [
    b.nama, b.hp, statusBaris(b), b.stempel, b.berhak ? 0 : b.sisa, b.kartu_mulai ?? "", b.kartu_berakhir ?? "", b.hampir_kedaluwarsa ? "Ya" : "Tidak", b.terakhir_grooming ?? "", b.cabang ?? "",
    LABEL_UNIT[b.unit], b.pernah ? "Ya" : "Belum", b.nota_petshop, b.nota_klinik, b.belanja_petshop_90, b.belanja_klinik_90, b.anjing, b.kucing,
  ];
}

/** Ringkasan saringan untuk lembar keterangan unduhan. */
export function ringkasSaringan(f: FilterSegmen, cabangNama?: string | null): string {
  const s = SEGMEN.find((x) => x.id === f.segmen)?.label ?? "Semua pelanggan";
  const u = f.unit ? UNIT.find((x) => x.id === f.unit)?.label : null;
  return [s, cabangNama ? `cabang terakhir: ${cabangNama}` : null, u, f.anjing === true ? "punya anjing" : f.anjing === false ? "tanpa anjing" : null, f.cari ? `nama memuat "${f.cari}"` : null]
    .filter(Boolean).join("; ");
}
