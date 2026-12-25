// Formula kustom komponen/lembur: angka, + - * / ( ), MIN, MAX, ROUND dan variabel yang disediakan.
// Dihitung dengan parser kecil sendiri (tidak pernah memakai eval), murni.

export type VariabelFormula = Record<string, number>;
type Token = { t: "angka"; v: number } | { t: "nama"; v: string } | { t: "op"; v: string };

function token(teks: string): Token[] {
  const out: Token[] = [];
  const re = /\s*(?:(\d+(?:\.\d+)?)|([A-Za-z_][A-Za-z0-9_]*)|([-+*/(),]))/y;
  const src = teks.trimEnd();
  while (re.lastIndex < src.length) {
    const mulai = re.lastIndex;
    const m = re.exec(src);
    if (!m) throw new Error(`Formula tidak dikenal di "${src.slice(mulai, mulai + 12).trim()}"`);
    if (m[1]) out.push({ t: "angka", v: Number(m[1]) });
    else if (m[2]) out.push({ t: "nama", v: m[2].toUpperCase() });
    else out.push({ t: "op", v: m[3] });
  }
  return out;
}

const FUNGSI: Record<string, (a: number[]) => number> = {
  MIN: (a) => Math.min(...a), MAX: (a) => Math.max(...a), ROUND: (a) => Math.round(a[0]),
};

export function hitungFormula(teks: string, variabel: VariabelFormula): number {
  const isi = String(teks ?? "").trim();
  if (!isi) throw new Error("Formula masih kosong");
  if (isi.length > 300) throw new Error("Formula terlalu panjang (maks. 300 huruf)");
  const tk = token(isi);
  let i = 0;
  const lihat = (v: string) => tk[i]?.t === "op" && tk[i].v === v;
  const wajib = (v: string) => { if (!lihat(v)) throw new Error(`Formula kurang tanda "${v}"`); i++; };
  const jumlah = (): number => {
    let n = kali();
    while (lihat("+") || lihat("-")) { const op = tk[i++].v; const r = kali(); n = op === "+" ? n + r : n - r; }
    return n;
  };
  const kali = (): number => {
    let n = faktor();
    while (lihat("*") || lihat("/")) {
      const op = tk[i++].v; const r = faktor();
      if (op === "/" && r === 0) throw new Error("Formula membagi dengan nol");
      n = op === "*" ? n * r : n / r;
    }
    return n;
  };
  const faktor = (): number => {
    const x = tk[i];
    if (!x) throw new Error("Formula belum selesai");
    if (lihat("-")) { i++; return -faktor(); }
    if (lihat("(")) { i++; const n = jumlah(); wajib(")"); return n; }
    i++;
    if (x.t === "angka") return x.v;
    if (x.t === "nama") {
      if (Object.hasOwn(FUNGSI, x.v)) {
        wajib("("); const arg = [jumlah()];
        while (lihat(",")) { i++; arg.push(jumlah()); }
        wajib(")");
        return FUNGSI[x.v](arg);
      }
      if (!Object.hasOwn(variabel, x.v)) throw new Error(`Variabel ${x.v} tidak dikenal`);
      return Number(variabel[x.v]);
    }
    throw new Error(`Formula tidak dikenal di "${x.v}"`);
  };
  const hasil = jumlah();
  if (i < tk.length) throw new Error(`Formula tidak dikenal di "${tk[i].v}"`);
  if (!Number.isFinite(hasil)) throw new Error("Hasil formula tidak valid");
  return hasil;
}

export const VARIABEL_LEMBUR = ["GAJI_POKOK", "TUNJANGAN_TETAP"] as const;
export const VARIABEL_KEHADIRAN = ["HADIR", "NOMINAL", "HARI_KERJA", "GAJI_POKOK"] as const;

/** null = formula sah; selain itu pesan kesalahannya. Variabel diuji dengan angka 1. */
export function periksaFormula(teks: string, variabel: readonly string[]): string | null {
  try { hitungFormula(teks, Object.fromEntries(variabel.map((v) => [v, 1]))); return null; }
  catch (e) { return e instanceof Error ? e.message : "Formula tidak valid"; }
}
