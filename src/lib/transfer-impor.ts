// Impor Transfer Kas/Bank dari Excel/CSV (permintaan Mba Anisa, Des 2026).
//
// Modul ini murni: membaca berkas, mencocokkan rekening, memeriksa tiap baris dan menyusun kunci
// idempotensi. TIDAK ada aturan akuntansi di sini — jurnal, penomoran TF, kunci periode, rekonsiliasi
// dan cabang tetap diputuskan oleh RPC resmi `mutate_cash_transfer` yang sama dengan formulir transfer.
// Pemeriksaan di sini hanya menolak lebih awal supaya satu baris salah tidak membuat impor setengah jadi.
import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import { pecahBaris, tebakPemisah } from "./impor-csv";
import { tanggalSel } from "./saldo-awal-faktur";

export const MAKS_BARIS_TRANSFER = 200;
export const MAKS_BYTE_TRANSFER = 1_000_000;
export const NAMA_TEMPLATE_XLSX = "Format-Impor-Transfer-Kas-Bank-KamoGroup.xlsx";
export const NAMA_TEMPLATE_CSV = "Format-Impor-Transfer-Kas-Bank-KamoGroup.csv";
export const SHEET_TRANSFER = "Transfer";
export const SHEET_REKENING = "Daftar rekening";
export const SHEET_CABANG = "Daftar cabang";
export const KOLOM_TRANSFER = ["Tanggal", "Cabang Asal", "Rekening Asal", "Cabang Tujuan", "Rekening Tujuan", "Nominal", "Keterangan", "Nomor Referensi", "Biaya Admin"] as const;
/** Teks untuk rekening/transfer yang tidak terikat cabang (Pusat). Kolom cabang kosong = ikut cabang rekening. */
export const TEKS_PUSAT = "Pusat / tanpa cabang";
/** Baris data yang disiapkan (rumus cabang + dropdown) di template; sama dengan batas impor. */
export const BARIS_TEMPLATE = MAKS_BARIS_TRANSFER;
const MAKS_NILAI = 1_000_000_000_000;

export type CabangImpor = { id: string; name: string; is_active: boolean };

export type RekeningImpor = {
  id: string; nama: string; coa_code: string; jenis?: string | null; no_rekening?: string | null;
  branch_id: string | null; cabang?: string | null; is_active: boolean;
};

type Kunci = "tanggal" | "cabangAsal" | "asal" | "cabangTujuan" | "tujuan" | "nominal" | "keterangan" | "referensi" | "biaya";
const LABEL: Record<Kunci, string> = {
  tanggal: "Tanggal", cabangAsal: "Cabang Asal", asal: "Rekening Asal", cabangTujuan: "Cabang Tujuan", tujuan: "Rekening Tujuan", nominal: "Nominal",
  keterangan: "Keterangan", referensi: "Nomor Referensi", biaya: "Biaya Admin",
};
const ALIAS: Record<string, Kunci> = {
  tanggal: "tanggal", tgl: "tanggal", tanggaltransfer: "tanggal",
  cabangasal: "cabangAsal", cabangsumber: "cabangAsal", daricabang: "cabangAsal",
  cabangtujuan: "cabangTujuan", kecabang: "cabangTujuan",
  rekeningasal: "asal", asal: "asal", dari: "asal", darirekening: "asal", rekeningsumber: "asal", sumber: "asal",
  rekeningtujuan: "tujuan", tujuan: "tujuan", ke: "tujuan", kerekening: "tujuan",
  nominal: "nominal", jumlah: "nominal", nilai: "nominal",
  keterangan: "keterangan", catatan: "keterangan", memo: "keterangan",
  nomorreferensi: "referensi", noreferensi: "referensi", referensi: "referensi", nomorref: "referensi", noref: "referensi", ref: "referensi",
  biayaadmin: "biaya", biayabank: "biaya", biaya: "biaya", admin: "biaya",
};
const WAJIB: Kunci[] = ["tanggal", "asal", "tujuan", "nominal"];
const normalJudul = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Baris mentah dari berkas: nilai sel apa adanya (teks, angka, atau tanggal Excel). */
export type BarisMentah = {
  baris: number; tanggal: unknown; cabangAsal: string; asal: string; cabangTujuan: string; tujuan: string; nominal: unknown; keterangan: string; referensi: string; biaya: unknown;
  /** Sel yang berisi error Excel (#N/A, #REF!…): ditolak, bukan dianggap kosong. */
  selError: string[];
};
export type HasilBacaBerkas = { rows: BarisMentah[]; errors: string[] };

const kosong = (v: unknown) => v === null || v === undefined || (typeof v === "string" && v.trim() === "");
const teks = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? "").trim());

function isiSel(cell: ExcelJS.Cell): { nilai: unknown; error: string | null } {
  const value = cell.value as unknown;
  if (value == null) return { nilai: "", error: null };
  if (value instanceof Date || typeof value === "number") return { nilai: value, error: null };
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    if ("error" in o) return { nilai: "", error: String(o.error) || "#ERROR" };
    if ("result" in o) {
      const r = o.result;
      if (r && typeof r === "object" && "error" in (r as object)) return { nilai: "", error: String((r as { error: unknown }).error) || "#ERROR" };
      return { nilai: r instanceof Date || typeof r === "number" ? r : String(r ?? "").trim(), error: null };
    }
    if ("richText" in o) return { nilai: (o.richText as { text: string }[]).map((p) => p.text).join("").trim(), error: null };
    if ("text" in o) return { nilai: String(o.text ?? "").trim(), error: null };
    return { nilai: "", error: null };
  }
  return { nilai: String(value).trim(), error: null };
}

function susunBaris(isi: (kolom: number) => { nilai: unknown; error: string | null }, nomor: number, peta: Map<Kunci, number>): BarisMentah {
  const selError: string[] = [];
  const ambil = (k: Kunci): unknown => {
    const i = peta.get(k);
    if (i === undefined) return "";
    const { nilai, error } = isi(i);
    if (error) selError.push(`${LABEL[k]}: sel berisi error Excel ${error}`);
    return nilai;
  };
  return {
    baris: nomor, tanggal: ambil("tanggal"), cabangAsal: teks(ambil("cabangAsal")), asal: teks(ambil("asal")),
    cabangTujuan: teks(ambil("cabangTujuan")), tujuan: teks(ambil("tujuan")),
    nominal: ambil("nominal"), keterangan: teks(ambil("keterangan")), referensi: teks(ambil("referensi")), biaya: ambil("biaya"), selError,
  };
}

function petaKolom(judul: string[]): { peta: Map<Kunci, number>; hilang: Kunci[] } {
  const peta = new Map<Kunci, number>();
  judul.forEach((h, i) => { const k = ALIAS[normalJudul(h)]; if (k && !peta.has(k)) peta.set(k, i); });
  return { peta, hilang: WAJIB.filter((k) => !peta.has(k)) };
}

const barisKosong = (b: BarisMentah) => kosong(b.tanggal) && !b.cabangAsal && !b.asal && !b.cabangTujuan && !b.tujuan && kosong(b.nominal) && !b.keterangan && !b.referensi && kosong(b.biaya) && !b.selError.length;

function kumpulkan(semua: BarisMentah[]): HasilBacaBerkas {
  const rows = semua.filter((b) => !barisKosong(b));
  if (rows.length > MAKS_BARIS_TRANSFER) {
    return { rows: [], errors: [`Maksimal ${MAKS_BARIS_TRANSFER} baris per berkas (berkas ini ${rows.length} baris). Pecah menjadi beberapa berkas.`] };
  }
  if (!rows.length) return { rows: [], errors: ["Berkas belum berisi baris transfer."] };
  return { rows, errors: [] };
}

export async function bacaXlsxTransfer(bytes: Uint8Array): Promise<HasilBacaBerkas> {
  const book = new ExcelJS.Workbook();
  try { await book.xlsx.load(Buffer.from(bytes) as never); }
  catch { return { rows: [], errors: ["Berkas bukan Excel .xlsx yang dapat dibaca."] }; }
  const sheet = book.worksheets.find((s) => s.name.trim().toLowerCase() === SHEET_TRANSFER.toLowerCase())
    ?? book.worksheets.find((s) => ![SHEET_REKENING, "Petunjuk"].some((n) => n.toLowerCase() === s.name.trim().toLowerCase()));
  if (!sheet) return { rows: [], errors: [`Sheet "${SHEET_TRANSFER}" tidak ditemukan. Unduh format dari aplikasi.`] };
  const judul: string[] = [];
  const row1 = sheet.getRow(1);
  for (let c = 1; c <= Math.max(sheet.columnCount, row1.cellCount); c += 1) judul.push(teks(isiSel(row1.getCell(c)).nilai));
  const { peta, hilang } = petaKolom(judul);
  if (hilang.length) return { rows: [], errors: [`Kolom wajib tidak ditemukan: ${hilang.map((k) => LABEL[k]).join(", ")}.`] };
  const semua: BarisMentah[] = [];
  for (let r = 2; r <= sheet.rowCount; r += 1) {
    const row = sheet.getRow(r);
    semua.push(susunBaris((i) => isiSel(row.getCell(i + 1)), r, peta));
  }
  return kumpulkan(semua);
}

export function bacaCsvTransfer(isi: string): HasilBacaBerkas {
  const bersih = isi.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const garis = bersih.split("\n");
  const awal = garis.findIndex((g) => g.trim().length > 0);
  if (awal < 0) return { rows: [], errors: ["Berkas kosong."] };
  const pemisah = tebakPemisah(garis[awal]);
  const judul = pecahBaris(garis[awal], pemisah);
  const { peta, hilang } = petaKolom(judul);
  if (hilang.length) return { rows: [], errors: [`Kolom wajib tidak ditemukan: ${hilang.map((k) => LABEL[k]).join(", ")}.`] };
  const semua: BarisMentah[] = [];
  for (let i = awal + 1; i < garis.length; i += 1) {
    if (!garis[i].trim()) continue;
    const sel = pecahBaris(garis[i], pemisah);
    semua.push(susunBaris((k) => ({ nilai: sel[k] ?? "", error: null }), i + 1, peta));
  }
  return kumpulkan(semua);
}

/** Excel (.xlsx = zip, diawali "PK") atau CSV; ditentukan dari isi, bukan ekstensi saja. */
export async function bacaBerkasTransfer(bytes: Uint8Array, namaBerkas: string): Promise<HasilBacaBerkas> {
  if (bytes.length === 0) return { rows: [], errors: ["Berkas kosong."] };
  if (bytes.length > MAKS_BYTE_TRANSFER) return { rows: [], errors: ["Berkas maksimal 1 MB."] };
  const nama = namaBerkas.toLowerCase();
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (nama.endsWith(".xlsx")) {
    if (!zip) return { rows: [], errors: ["Berkas .xlsx tidak valid (bukan format Excel)."] };
    return bacaXlsxTransfer(bytes);
  }
  if (nama.endsWith(".csv") || nama.endsWith(".txt")) {
    if (zip) return { rows: [], errors: ["Berkas berakhiran .csv ternyata berformat Excel. Simpan ulang sebagai CSV atau unggah .xlsx."] };
    return bacaCsvTransfer(new TextDecoder("utf-8").decode(bytes));
  }
  return { rows: [], errors: ["Pilih berkas Excel (.xlsx) atau CSV (.csv) dari format impor transfer."] };
}

export const hashBerkas = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

// ───────────────────────── Nominal ─────────────────────────

const rpTeks = (n: number) => "Rp " + n.toLocaleString("id-ID", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });

/**
 * Nominal dari sel. Menerima "1.234.567,89" (Indonesia), "1,234,567.89" (Inggris), "1234567.89", "1234567,89", "Rp 1.500.000"
 * dan angka Excel. Titik/koma tunggal diikuti tepat 3 digit dibaca pemisah ribuan ("1.234" = 1234); diikuti 1–2 digit
 * dibaca desimal ("1234567.89" = 1.234.567,89). Selain itu ditolak. Penafsiran dikembalikan di `catatan` supaya tampil di pratinjau.
 */
export function bacaNominal(mentah: unknown): { nilai: number; catatan: string | null } | { error: string } {
  if (typeof mentah === "number") {
    if (!Number.isFinite(mentah)) return { error: "Nominal bukan angka." };
    if (Math.abs(mentah * 100 - Math.round(mentah * 100)) > 1e-6) return { error: "Nominal maksimal 2 angka di belakang koma." };
    return { nilai: Math.round(mentah * 100) / 100, catatan: null };
  }
  const s = teks(mentah).replace(/^rp\.?\s*/i, "").replace(/[\s\u00a0]/g, "");
  if (!s) return { error: "Nominal kosong." };
  if (/^[-−(]/.test(s)) return { error: "Nominal harus positif (tanpa tanda minus)." };
  if (/[^\d.,]/.test(s)) return { error: `Nominal "${teks(mentah)}" bukan angka.` };
  const titik = (s.match(/\./g) ?? []).length;
  const koma = (s.match(/,/g) ?? []).length;
  let bulat = s, desimal = "", catatan: string | null = null;
  const ribuan = (a: string, sep: string) => new RegExp(`^\\d{1,3}(?:\\${sep}\\d{3})+$`).test(a);
  if (titik && koma) {
    const dec = s.lastIndexOf(".") > s.lastIndexOf(",") ? "." : ",";
    const thou = dec === "." ? "," : ".";
    const idx = s.lastIndexOf(dec);
    bulat = s.slice(0, idx); desimal = s.slice(idx + 1);
    if ((s.match(dec === "." ? /\./g : /,/g) ?? []).length !== 1 || !ribuan(bulat, thou) || !/^\d{1,2}$/.test(desimal)) {
      return { error: `Format nominal "${teks(mentah)}" tidak konsisten. Pakai 1.234.567,89 atau 1234567.89.` };
    }
    bulat = bulat.replaceAll(thou, "");
  } else if (titik || koma) {
    const sep = titik ? "." : ",";
    const n = titik || koma;
    if (n > 1) {
      if (!ribuan(s, sep)) return { error: `Format nominal "${teks(mentah)}" tidak konsisten.` };
      bulat = s.replaceAll(sep, "");
    } else {
      const [a, b] = s.split(sep);
      if (!a || !b) return { error: `Format nominal "${teks(mentah)}" tidak valid.` };
      if (b.length === 3 && a.length <= 3) { bulat = a + b; }
      else if (b.length <= 2) { bulat = a; desimal = b; }
      else return { error: `Format nominal "${teks(mentah)}" meragukan. Tulis tanpa pemisah ribuan (1234567) atau 1.234.567,89.` };
    }
  }
  const nilai = Number(desimal ? `${bulat}.${desimal}` : bulat);
  if (!Number.isFinite(nilai)) return { error: `Nominal "${teks(mentah)}" bukan angka.` };
  if (titik || koma) catatan = `Nominal "${teks(mentah)}" dibaca ${rpTeks(nilai)}.`;
  return { nilai, catatan };
}

// ───────────────────────── Rekening ─────────────────────────

const norm = (t: string) => t.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
const tanpaKurung = (t: string) => norm(t.replace(/\s*\([^)]*\)\s*$/, ""));
const isiKurung = (t: string) => /\(([^)]+)\)\s*$/.exec(t)?.[1]?.replace(/\s/g, "").toLowerCase() ?? null;

export type CocokRekening = { rekening: RekeningImpor } | { error: string };

/**
 * Cocokkan teks ke rekening: kode akun atau nama persis (huruf besar/kecil dan spasi ganda diabaikan) lebih dulu;
 * baru nama tanpa nomor rekening di kurung, atau nomor rekeningnya. Lebih dari satu kandidat = ambigu (ditolak).
 */
export function cocokkanRekening(teksMasuk: string, daftar: RekeningImpor[]): CocokRekening {
  const q = norm(teksMasuk);
  if (!q) return { error: "Rekening kosong." };
  const qAngka = q.replace(/\s/g, "");
  // Pilihan dropdown template berbentuk "Nama rekening [kode] - Cabang": kodenya yang dipakai.
  const kodeLabel = /\[([^\]]+)\]/.exec(teksMasuk)?.[1]?.trim().toLowerCase();
  const tierLabel = kodeLabel ? daftar.filter((r) => r.coa_code.trim().toLowerCase() === kodeLabel) : [];
  const tier1 = tierLabel.length ? tierLabel : daftar.filter((r) => r.coa_code.trim().toLowerCase() === q || norm(r.nama) === q);
  const tier2 = daftar.filter((r) => tanpaKurung(r.nama) === q || isiKurung(r.nama) === qAngka || (r.no_rekening && r.no_rekening.replace(/\s/g, "").toLowerCase() === qAngka));
  const pakai = tier1.length ? tier1 : tier2;
  if (!pakai.length) return { error: `Rekening "${teksMasuk.trim()}" tidak ditemukan. Salin nama atau kode dari sheet "${SHEET_REKENING}".` };
  if (pakai.length > 1) return { error: `Rekening "${teksMasuk.trim()}" ambigu (${pakai.map((r) => r.nama).join("; ")}). Pakai kode akun.` };
  const r = pakai[0];
  if (!r.is_active) return { error: `Rekening "${r.nama}" tidak aktif.` };
  return { rekening: r };
}

/** Teks pilihan rekening di dropdown template: "Nama rekening [kode] - Cabang". */
export const labelRekening = (r: RekeningImpor) => `${r.nama} [${r.coa_code}] - ${r.cabang ?? TEKS_PUSAT}`;

// ───────────────────────── Cabang ─────────────────────────

const PUSAT = new Set(["pusat", "pusat / tanpa cabang", "tanpa cabang", "pusat/tanpa cabang", "-"]);
/** id = null berarti Pusat / tanpa cabang. */
export type CocokCabang = { id: string | null; nama: string } | { error: string };

/** Cocokkan nama cabang persis (huruf besar/kecil dan spasi ganda diabaikan). "Pusat" / "tanpa cabang" = tanpa cabang. */
export function cocokkanCabang(teksMasuk: string, daftar: CabangImpor[]): CocokCabang {
  const q = norm(teksMasuk);
  if (PUSAT.has(q)) return { id: null, nama: TEKS_PUSAT };
  const hit = daftar.filter((c) => norm(c.name) === q);
  if (!hit.length) return { error: `Cabang "${teksMasuk.trim()}" tidak ditemukan. Pilih dari dropdown atau sheet "${SHEET_CABANG}".` };
  if (hit.length > 1) return { error: `Cabang "${teksMasuk.trim()}" ambigu (${hit.length} cabang bernama sama).` };
  if (!hit[0].is_active) return { error: `Cabang "${hit[0].name}" tidak aktif.` };
  return { id: hit[0].id, nama: hit[0].name };
}

// ───────────────────────── Pemeriksaan baris ─────────────────────────

export type KonteksPemeriksaan = {
  rekening: RekeningImpor[];
  /** Semua cabang (untuk membaca kolom Cabang Asal/Tujuan). */
  cabang: CabangImpor[];
  hariIni: string;                     // YYYY-MM-DD WIB
  ditutupSampai: string | null;        // accounting_locks.closed_until
  /** Transfer aktif yang sudah ada (belum dibatalkan) untuk peringatan duplikat. */
  sudahAda: { no_transfer: string; tanggal: string; from_account_id: string; to_account_id: string; jumlah: number }[];
  /** Cabang (atau null = Pusat) yang boleh dipakai pemakai ini dan aktif; kunci "" = Pusat. */
  cabangBoleh: (id: string | null) => string | null;   // null = boleh, selain itu alasan
};

export type BarisPeriksa = {
  baris: number;
  tanggal: string | null; asalId: string | null; asalNama: string; asalKode: string; asalCabangId: string | null; asalCabangNama: string;
  tujuanId: string | null; tujuanNama: string; tujuanKode: string; tujuanCabangId: string | null; tujuanCabangNama: string;
  /** Cabang diisi di berkas dan berbeda dari cabang bawaan rekening (rekening tanpa cabang): ikut kunci idempotensi. */
  cabangDipilih: boolean;
  nominal: number | null; biaya: number; keterangan: string | null; referensi: string | null;
  antarCabang: boolean;
  errors: string[]; warnings: string[]; notes: string[];
};

export const keteranganGabung = (keterangan: string | null, referensi: string | null) =>
  [keterangan, referensi ? `(Ref: ${referensi})` : null].filter(Boolean).join(" ") || null;

export function periksaBaris(rows: BarisMentah[], ctx: KonteksPemeriksaan): BarisPeriksa[] {
  const hasil: BarisPeriksa[] = rows.map((m) => {
    const errors: string[] = [...m.selError], warnings: string[] = [], notes: string[] = [];
    let tanggal: string | null = null;
    if (kosong(m.tanggal)) errors.push("Tanggal kosong.");
    else {
      tanggal = tanggalSel(m.tanggal);
      if (!tanggal) errors.push(`Tanggal "${teks(m.tanggal)}" tidak valid. Pakai YYYY-MM-DD atau DD/MM/YYYY.`);
      else if (tanggal > ctx.hariIni) errors.push("Tanggal tidak boleh di masa depan.");
      else if (ctx.ditutupSampai && tanggal <= ctx.ditutupSampai) errors.push(`Periode akuntansi sudah ditutup sampai ${ctx.ditutupSampai}.`);
    }
    const asal = cocokkanRekening(m.asal, ctx.rekening);
    const tujuan = cocokkanRekening(m.tujuan, ctx.rekening);
    if ("error" in asal) errors.push(`Asal: ${asal.error}`);
    if ("error" in tujuan) errors.push(`Tujuan: ${tujuan.error}`);
    if ("rekening" in asal && "rekening" in tujuan && asal.rekening.id === tujuan.rekening.id) errors.push("Rekening asal dan tujuan tidak boleh sama.");
    let nominal: number | null = null;
    const n = bacaNominal(m.nominal);
    if ("error" in n) errors.push(n.error);
    else if (n.nilai <= 0) errors.push("Nominal harus lebih dari 0.");
    else if (n.nilai > MAKS_NILAI) errors.push("Nominal terlalu besar.");
    else { nominal = n.nilai; if (n.catatan) notes.push(n.catatan); }
    let biaya = 0;
    if (!kosong(m.biaya)) {
      const b = bacaNominal(m.biaya);
      if ("error" in b) errors.push(`Biaya admin: ${b.error}`);
      else { biaya = b.nilai; if (b.catatan) notes.push(`Biaya admin: ${b.catatan}`); }
    }
    const keterangan = m.keterangan || null;
    const referensi = m.referensi || null;
    if ((keteranganGabung(keterangan, referensi) ?? "").length > 1000) errors.push("Keterangan + referensi maksimal 1.000 karakter.");
    const a = "rekening" in asal ? asal.rekening : null;
    const t = "rekening" in tujuan ? tujuan.rekening : null;
    // Cabang tiap sisi: kosong = cabang rekening (rekening tanpa cabang = Pusat), sama dengan formulir transfer.
    // Terisi = harus cocok dengan cabang rekening; rekening tanpa cabang (bank/marketplace/pusat) boleh dicatat ke cabang mana pun.
    const sisi = (rek: RekeningImpor | null, teksCabang: string, label: "asal" | "tujuan") => {
      const bawaan = rek?.branch_id ?? null;
      if (!teksCabang.trim()) return { id: bawaan, nama: bawaan ? (rek?.cabang ?? namaCabang(bawaan)) : TEKS_PUSAT, dipilih: false };
      const c = cocokkanCabang(teksCabang, ctx.cabang);
      if ("error" in c) { errors.push(`Cabang ${label}: ${c.error}`); return { id: bawaan, nama: teksCabang.trim(), dipilih: false }; }
      if (rek && bawaan !== null && c.id !== bawaan) {
        errors.push(`Cabang ${label} "${c.nama}" tidak sesuai: rekening "${rek.nama}" milik cabang ${rek.cabang ?? namaCabang(bawaan)}. Kosongkan kolom cabang atau pilih rekening cabang tersebut.`);
        return { id: bawaan, nama: c.nama, dipilih: false };
      }
      return { id: c.id, nama: c.nama, dipilih: c.id !== bawaan };
    };
    const namaCabang = (id: string) => ctx.cabang.find((c) => c.id === id)?.name ?? "cabang rekening";
    const sa = sisi(a, m.cabangAsal, "asal");
    const st = sisi(t, m.cabangTujuan, "tujuan");
    for (const [rek, cab, label] of [[a, sa, "asal"], [t, st, "tujuan"]] as const) {
      if (!rek) continue;
      const alasan = ctx.cabangBoleh(cab.id);
      if (alasan) errors.push(`Rekening ${label} "${rek.nama}": ${alasan}`);
    }
    return {
      baris: m.baris, tanggal, asalId: a?.id ?? null, asalNama: a?.nama ?? m.asal, asalKode: a?.coa_code ?? "", asalCabangId: sa.id, asalCabangNama: sa.nama,
      tujuanId: t?.id ?? null, tujuanNama: t?.nama ?? m.tujuan, tujuanKode: t?.coa_code ?? "", tujuanCabangId: st.id, tujuanCabangNama: st.nama,
      cabangDipilih: sa.dipilih || st.dipilih,
      nominal, biaya, keterangan, referensi, antarCabang: !!a && !!t && sa.id !== st.id, errors, warnings, notes,
    };
  });

  // Peringatan duplikat (tidak memblokir; pemakai harus menyatakan sudah memeriksa): sama persis di dalam berkas,
  // atau sudah tercatat (tanggal + rekening asal/tujuan + nominal sama).
  const kunci = (r: BarisPeriksa) => `${r.tanggal}|${r.asalId}|${r.tujuanId}|${r.nominal}`;
  const hitung = new Map<string, number[]>();
  for (const r of hasil) {
    if (!r.tanggal || !r.asalId || !r.tujuanId || r.nominal === null) continue;
    hitung.set(kunci(r), [...(hitung.get(kunci(r)) ?? []), r.baris]);
  }
  for (const r of hasil) {
    if (!r.tanggal || !r.asalId || !r.tujuanId || r.nominal === null) continue;
    const kembar = (hitung.get(kunci(r)) ?? []).filter((b) => b !== r.baris);
    if (kembar.length) r.warnings.push(`Sama persis dengan baris ${kembar.join(", ")} di berkas ini (tanggal, asal, tujuan, nominal).`);
    const ada = ctx.sudahAda.filter((x) => x.tanggal === r.tanggal && x.from_account_id === r.asalId && x.to_account_id === r.tujuanId && Number(x.jumlah) === r.nominal);
    if (ada.length) r.warnings.push(`Sudah ada transfer yang sama: ${ada.map((x) => x.no_transfer).join(", ")}.`);
  }
  return hasil;
}

// ───────────────────────── Idempotensi ─────────────────────────

/** Isi baris yang ikut menentukan kunci: baris yang sama persis dari berkas yang sama selalu menghasilkan kunci yang sama. */
export function isiKunci(r: BarisPeriksa) {
  const dasar = [r.tanggal, r.asalId, r.tujuanId, r.nominal, r.biaya, keteranganGabung(r.keterangan, r.referensi)];
  // Cabang ikut kunci hanya bila dipilih sendiri di berkas; berkas lama (cabang ikut rekening) tetap menghasilkan kunci yang sama.
  return JSON.stringify(r.cabangDipilih ? [...dasar, r.asalCabangId, r.tujuanCabangId] : dasar);
}

/** Kunci permintaan RPC: hash berkas + nomor baris + hash isi baris (≤120 karakter, per pemakai di sisi database). */
export function kunciPermintaan(hash: string, r: BarisPeriksa) {
  return `imp-tf:${hash.slice(0, 40)}:${r.baris}:${createHash("sha256").update(isiKunci(r)).digest("hex").slice(0, 16)}`;
}

/** Header untuk `mutate_cash_transfer` — bentuk sama dengan formulir transfer (cabang mengikuti cabang rekening). */
export function headerTransfer(r: BarisPeriksa) {
  return {
    tanggal: r.tanggal, from_account_id: r.asalId, to_account_id: r.tujuanId, jumlah: r.nominal, biaya_admin: r.biaya,
    branch_id: r.asalCabangId, to_branch_id: r.tujuanCabangId, keterangan: keteranganGabung(r.keterangan, r.referensi),
  };
}

// ───────────────────────── Berkas keluaran ─────────────────────────

const gayaJudul = (sheet: ExcelJS.Worksheet) => {
  sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  sheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "17365D" } };
};

/** Kolom template (1-based): A Tanggal, B Cabang Asal, C Rekening Asal, D Cabang Tujuan, E Rekening Tujuan, F Nominal, G Keterangan, H Referensi, I Biaya. */
const URUT_REKENING = (a: RekeningImpor, b: RekeningImpor) =>
  (a.cabang ?? "").localeCompare(b.cabang ?? "", "id") || a.nama.localeCompare(b.nama, "id");

export async function buatTemplateTransferXlsx(rekening: RekeningImpor[], cabang?: CabangImpor[]): Promise<Uint8Array> {
  const aktif = rekening.filter((x) => x.is_active).sort(URUT_REKENING);
  const namaCabang = (cabang ? cabang.filter((c) => c.is_active).map((c) => c.name) : [...new Set(aktif.map((r) => r.cabang).filter((n): n is string => !!n))])
    .sort((a, b) => a.localeCompare(b, "id"));
  const book = new ExcelJS.Workbook();
  book.creator = "Kamo Group";
  book.calcProperties.fullCalcOnLoad = true;
  const sheet = book.addWorksheet(SHEET_TRANSFER, { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = KOLOM_TRANSFER.map((header, i) => ({ header, width: [14, 28, 44, 28, 44, 18, 36, 20, 14][i] }));
  gayaJudul(sheet);
  sheet.getColumn(1).numFmt = "dd/mm/yyyy";
  for (const col of [3, 5, 7, 8]) sheet.getColumn(col).numFmt = "@";
  for (const col of [6, 9]) sheet.getColumn(col).numFmt = "#,##0.00";

  const daftar = book.addWorksheet(SHEET_REKENING, { views: [{ state: "frozen", ySplit: 1 }] });
  daftar.columns = [
    { header: "Kode", width: 10 }, { header: "Nama rekening", width: 40 }, { header: "Jenis", width: 8 }, { header: "Cabang", width: 30 },
    { header: "Pilihan di dropdown (Rekening Asal/Tujuan)", width: 64 },
  ];
  gayaJudul(daftar);
  for (const r of aktif) daftar.addRow([r.coa_code, r.nama, r.jenis ?? "", r.cabang ?? TEKS_PUSAT, labelRekening(r)]);
  const akhirRek = Math.max(2, aktif.length + 1);

  const cab = book.addWorksheet(SHEET_CABANG, { views: [{ state: "frozen", ySplit: 1 }] });
  cab.columns = [{ header: "Cabang (pilihan Cabang Asal/Tujuan)", width: 40 }];
  gayaJudul(cab);
  for (const n of [TEKS_PUSAT, ...namaCabang]) cab.addRow([n]);
  const akhirCab = namaCabang.length + 2;

  // Cabang terisi otomatis dari rekening yang dipilih (rumus); boleh ditimpa dengan pilihan dropdown, mis. rekening bank Pusat
  // yang dicatat ke cabang tertentu. Kosong = ikut cabang rekening.
  const barisAkhir = BARIS_TEMPLATE + 1;
  for (let r = 2; r <= barisAkhir; r += 1) {
    for (const [kolomCab, kolomRek] of [["B", "C"], ["D", "E"]] as const) {
      const sel = sheet.getCell(`${kolomCab}${r}`);
      sel.value = {
        formula: `IF(${kolomRek}${r}="","",IFERROR(INDEX('${SHEET_REKENING}'!$D$2:$D$${akhirRek},MATCH(${kolomRek}${r},'${SHEET_REKENING}'!$E$2:$E$${akhirRek},0)),""))`,
      } as ExcelJS.CellFormulaValue;
      sel.font = { color: { argb: "FF6B7280" } };
    }
  }
  // exceljs mendukung aturan per rentang (sqref="B2:B201") tetapi tipenya tidak mengeksposnya; isi XML diperiksa di tes.
  const dataValidations = (sheet as unknown as { dataValidations: { add: (alamat: string, model: ExcelJS.DataValidation) => void } }).dataValidations;
  const dvList = (rentang: string, alamat: string, judul: string) => dataValidations.add(alamat, {
    type: "list", allowBlank: true, formulae: [rentang], showErrorMessage: true, errorStyle: "stop", errorTitle: judul,
    error: `Pilih dari daftar (klik panah di sel). Nama/kode lain ditolak.`, showInputMessage: true, promptTitle: judul, prompt: "Pilih dari daftar.",
  });
  const rentangCab = `'${SHEET_CABANG}'!$A$2:$A$${akhirCab}`;
  const rentangRek = `'${SHEET_REKENING}'!$E$2:$E$${akhirRek}`;
  dvList(rentangCab, `B2:B${barisAkhir}`, "Cabang Asal");
  dvList(rentangRek, `C2:C${barisAkhir}`, "Rekening Asal");
  dvList(rentangCab, `D2:D${barisAkhir}`, "Cabang Tujuan");
  dvList(rentangRek, `E2:E${barisAkhir}`, "Rekening Tujuan");
  dataValidations.add(`A2:A${barisAkhir}`, {
    type: "date", operator: "greaterThan", allowBlank: true, formulae: [new Date(Date.UTC(2000, 0, 1))], showErrorMessage: true, errorStyle: "stop",
    errorTitle: "Tanggal", error: "Isi tanggal yang valid, mis. 03/12/2026 atau 2026-12-03.", showInputMessage: true, promptTitle: "Tanggal", prompt: "Contoh: 03/12/2026",
  });
  dataValidations.add(`F2:F${barisAkhir}`, {
    type: "decimal", operator: "greaterThan", allowBlank: true, formulae: [0], showErrorMessage: true, errorStyle: "stop",
    errorTitle: "Nominal", error: "Isi angka lebih dari 0 (tanpa Rp), maksimal 2 angka di belakang koma.", showInputMessage: true, promptTitle: "Nominal", prompt: "Angka rupiah, lebih dari 0.",
  });
  dataValidations.add(`I2:I${barisAkhir}`, {
    type: "decimal", operator: "greaterThanOrEqual", allowBlank: true, formulae: [0], showErrorMessage: true, errorStyle: "stop",
    errorTitle: "Biaya Admin", error: "Isi angka 0 atau lebih, atau kosongkan.",
  });

  const guide = book.addWorksheet("Petunjuk");
  guide.columns = [{ width: 22 }, { width: 100 }];
  [
    ["Satu baris", `Satu transfer antar rekening kas/bank. Maksimal ${MAKS_BARIS_TRANSFER} baris per berkas. Sheet "${SHEET_TRANSFER}" sudah menyediakan ${BARIS_TEMPLATE} baris kosong berisi dropdown; baris apa pun yang terisi di bawah judul akan diproses.`],
    ["Dropdown", `Kolom Cabang Asal, Rekening Asal, Cabang Tujuan, Rekening Tujuan, Tanggal, Nominal dan Biaya Admin sudah diberi pilihan/aturan Excel: klik sel lalu panah untuk memilih, tidak perlu mengetik nama. Pilihannya diambil dari sheet "${SHEET_REKENING}" dan "${SHEET_CABANG}" (daftar saat format diunduh).`],
    ["Tanggal", "Tanggal Excel biasa (mis. 03/12/2026) atau teks YYYY-MM-DD. Tidak boleh di masa depan dan tidak boleh di periode akuntansi yang sudah ditutup."],
    ["Cabang Asal / Tujuan", "Cabang masing-masing sisi transfer, di samping kolom rekeningnya. Kolom cabang terisi otomatis dari rekening yang dipilih (rumus, tulisan abu-abu). Rekening milik satu cabang (mis. Kas Toko CMGG) hanya boleh dipasangkan dengan cabang itu. Rekening tanpa cabang (bank, marketplace, kas pusat) boleh dicatat ke cabang mana pun: pilih cabangnya di dropdown (menimpa rumus), atau biarkan = Pusat / tanpa cabang. Cabang asal berbeda dari cabang tujuan = transfer antar cabang."],
    ["Rekening Asal/Tujuan", `Pilih dari dropdown (bentuk: Nama rekening [kode] - Cabang). Untuk berkas CSV atau ketikan manual: kode akun (mis. 120001) atau nama rekening seperti di sheet "${SHEET_REKENING}". Rekening tidak aktif, tidak dikenal, atau ambigu ditolak.`],
    ["Nominal", "Rupiah, lebih dari 0, maksimal 2 angka di belakang koma. Di Excel isi sebagai angka. Di CSV boleh 1.234.567,89 atau 1234567.89 atau 1500000; titik/koma tunggal diikuti tepat 3 angka dibaca pemisah ribuan (1.500 = 1500). Pratinjau menampilkan angka yang terbaca."],
    ["Keterangan", "Opsional, maksimal 1.000 karakter bersama nomor referensi."],
    ["Nomor Referensi", "Opsional, mis. nomor bukti bank. Ditambahkan di akhir keterangan sebagai (Ref: ...)."],
    ["Biaya Admin", "Opsional. Dipotong dari rekening asal dan dicatat sebagai beban administrasi bank, sama seperti formulir transfer."],
    ["Berkas lama", "Berkas tanpa kolom Cabang Asal/Cabang Tujuan tetap bisa diunggah: cabang diambil dari cabang masing-masing rekening, seperti sebelumnya."],
    ["Pratinjau", "Berkas diperiksa dulu tanpa menyimpan apa pun. Transfer baru diposting setelah semua baris OK dan Anda menekan Posting. Pratinjau menampilkan cabang asal dan cabang tujuan tiap baris."],
    ["Nomor transfer", "Nomor TF dibuat sistem saat posting dan ditampilkan di hasil impor."],
    ["Berkas yang sama", "Mengunggah berkas yang sama lagi tidak memposting ulang baris yang sudah terposting."],
  ].forEach(([a, b]) => guide.addRow([a, b]));
  guide.getColumn(2).alignment = { wrapText: true, vertical: "top" };
  return new Uint8Array(await book.xlsx.writeBuffer());
}

/** CSV berpemisah titik koma dengan BOM: terbuka rapi di Excel berbahasa Indonesia. */
export function buatTemplateTransferCsv(): string {
  return "\uFEFF" + KOLOM_TRANSFER.join(";") + "\r\n";
}

export type HasilBarisXlsx = {
  baris: number; tanggal: string | null; cabangAsal: string; asal: string; cabangTujuan: string; tujuan: string; nominal: number | null; biaya: number;
  keterangan: string | null; status: string; no_transfer: string | null; pesan: string;
};
export async function buatHasilTransferXlsx(rows: HasilBarisXlsx[]): Promise<Uint8Array> {
  const book = new ExcelJS.Workbook();
  book.creator = "Kamo Group";
  const sheet = book.addWorksheet("Hasil impor", { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = ["Baris", "Tanggal", "Cabang Asal", "Rekening Asal", "Cabang Tujuan", "Rekening Tujuan", "Nominal", "Biaya Admin", "Keterangan", "Status", "Nomor Transfer", "Pesan"]
    .map((header, i) => ({ header, width: [7, 12, 26, 32, 26, 32, 16, 12, 34, 16, 18, 60][i] }));
  gayaJudul(sheet);
  sheet.getColumn(7).numFmt = "#,##0.00"; sheet.getColumn(8).numFmt = "#,##0.00";
  for (const r of rows) sheet.addRow([r.baris, r.tanggal ?? "", r.cabangAsal, r.asal, r.cabangTujuan, r.tujuan, r.nominal, r.biaya, r.keterangan ?? "", r.status, r.no_transfer ?? "", r.pesan]);
  return new Uint8Array(await book.xlsx.writeBuffer());
}
