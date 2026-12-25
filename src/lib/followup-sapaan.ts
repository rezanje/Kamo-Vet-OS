// Template Pesan Pipeline v3: pembersihan nama pemilik menjadi {sapaan}, dan kunci nomor WA untuk membuang pelanggan dobel.
// Bagian MURNI (tanpa database). Kembaran SQL-nya (clinic_private.fu_sapaan) ada di migrasi terpisah dan harus lolos tes yang sama.
import { normalisasiHp } from "./marketing-followup";

/**
 * Singkatan / nama cabang yang sering menempel di nama pelanggan (dari sheet "Uji nama" v3).
 * DRAF: daftar ini BELUM disetujui Andri / kasir. Menambah baris = menambah satu kata di sini; tidak ada logika lain yang berubah.
 */
export const CABANG_SINGKATAN: readonly string[] = [
  "BANTAR KEMANG", "BANTARKEMANG", "SURYA KENCANA", "SURYAKENCANA", "CIAWI", "BTKM", "CIMANGGU", "CMGG", "GRANADA", "GRND",
  "PANDURAYA", "PDRY", "CIOMAS", "SURKEN", "SRKN", "MUARA", "MUAR", "TKI", "GERLONG", "CMS",
];

export const SAPAAN: Record<string, string> = {
  PAK: "Pak", BAPAK: "Pak", BPK: "Pak", IBU: "Bu", IBUK: "Bu", BU: "Bu", MAS: "Mas", MBAK: "Mbak", MBA: "Mbak", KAK: "Kak", KA: "Kak",
};
// Gelar yang dibuang (bukan nama): dokter hewan dan sejenisnya.
export const GELAR = new Set(["DRH", "DR", "DRG", "PROF"]);
// Nama tidak layak (bukan orang): akun tampungan, marketplace, tes.
export const TAK_LAYAK = new Set([
  "UMUM", "CUSTOMER", "CUST", "CASH", "ONLINE", "SHOPEE", "TOKOPEDIA", "LAZADA", "BLIBLI", "TIKTOK", "TANPA", "NONAME", "NN", "TEST", "TES", "TESTING", "DUMMY", "COBA", "UJI", "PELANGGAN", "WALKIN", "GUEST",
]);
// Awalan nama usaha: dianggap bukan orang.
export const USAHA = new Set(["PT", "CV", "UD", "TOKO", "PETSHOP", "KLINIK", "APOTEK", "KOPERASI", "YAYASAN"]);

const FRASA_CABANG: string[][] = CABANG_SINGKATAN.map((s) => s.split(" ")).sort((a, b) => b.length - a.length);

function berakhirDengan(t: string[], f: string[]): boolean { return t.length >= f.length && f.every((w, i) => t[t.length - f.length + i] === w); }
function diawaliDengan(t: string[], f: string[]): boolean { return t.length >= f.length && f.every((w, i) => t[i] === w); }

/**
 * Nama pemilik di database -> sapaan untuk pesan. Mengembalikan "Pak Heri", "Bu Sari", "Kak Budi" atau "Kak" saja (nama kosong / tidak layak).
 * Tidak pernah melempar galat dan hanya mengeluarkan huruf, apostrof, dan spasi (aman ditempel di pesan).
 */
export function sapaan(nama: unknown): string {
  const mentah = typeof nama === "string" ? nama : "";
  const tanpaAksen = mentah.replace(/[ÁÀÂÄÃÅáàâäãå]/g, "A").replace(/[ÉÈÊËéèêë]/g, "E").replace(/[ÍÌÎÏíìîï]/g, "I").replace(/[ÓÒÔÖÕóòôöõ]/g, "O").replace(/[ÚÙÛÜúùûü]/g, "U").replace(/[Çç]/g, "C").replace(/[Ññ]/g, "N");
  let t = tanpaAksen.toUpperCase().replace(/[’‘`]/g, "'").replace(/[^A-Z' ]+/g, " ").replace(/'{2,}/g, "'").trim().split(/\s+/).filter((w) => w.replace(/'/g, "").length > 0);
  if (t.length === 0) return "Kak";

  let hormat: string | null = null;
  for (let putaran = 0; putaran < 12; putaran++) {
    const f = FRASA_CABANG.find((c) => berakhirDengan(t, c));
    if (f) { t = t.slice(0, t.length - f.length); continue; }
    const d = FRASA_CABANG.find((c) => diawaliDengan(t, c));
    if (d) { t = t.slice(d.length); continue; }
    if (t.length > 0 && GELAR.has(t[0])) { t = t.slice(1); continue; }
    if (t.length > 0 && hormat === null && SAPAAN[t[0]]) { hormat = SAPAAN[t[0]]; t = t.slice(1); continue; }
    break;
  }
  const depan = t[0] ?? "";
  const layak = depan.replace(/'/g, "").length >= 2 && !TAK_LAYAK.has(depan) && !USAHA.has(depan) && /[A-Z]/.test(depan);
  const nama1 = layak ? depan.charAt(0) + depan.slice(1).toLowerCase() : "";
  if (hormat) return nama1 ? `${hormat} ${nama1}` : hormat;
  return nama1 ? `Kak ${nama1}` : "Kak";
}

/** Kunci pembuang dobel: nomor WA dinormalkan ke 62xxxxxxxxxx (08, 62, +62, 0062 dianggap sama). null = nomor tidak sah. */
export function kunciNomorWa(hp: string | null | undefined): string | null { return normalisasiHp(hp); }

export type HasilDedup<T> = { simpan: T[]; dobel: T[]; tanpaNomor: T[] };
/** Satu nomor WA = satu penerima. Yang dipertahankan: prioritas terkecil (seri: yang lebih dulu di daftar). Urutan daftar awal dijaga. */
export function dedupPerNomorWa<T>(baris: readonly T[], hpDari: (x: T) => string | null | undefined, prioritasDari: (x: T) => number): HasilDedup<T> {
  const menang = new Map<string, T>();
  const tanpaNomor: T[] = [];
  const tanpa = new Set<T>();
  for (const b of baris) {
    const k = kunciNomorWa(hpDari(b));
    if (!k) { tanpaNomor.push(b); tanpa.add(b); continue; }
    const lama = menang.get(k);
    if (!lama || prioritasDari(b) < prioritasDari(lama)) menang.set(k, b);
  }
  const pemenang = new Set(menang.values());
  const simpan: T[] = [];
  const dobel: T[] = [];
  for (const b of baris) {
    if (tanpa.has(b)) continue;
    (pemenang.has(b) ? simpan : dobel).push(b);
  }
  return { simpan, dobel, tanpaNomor };
}
