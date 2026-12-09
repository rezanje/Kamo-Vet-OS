import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// Andri 9 Des 2026: nama dan logo PERUSAHAAN di seluruh UI = "Kamo Group". Merek lama "KAMO PET CARE" / "PT Kamo Group"
// tidak boleh muncul lagi di teks tampilan. Pengecualian yang disengaja (nama CABANG, nama berkas unduhan "...-VetOS.xlsx",
// komentar kode, data uji) tidak kena pola di bawah. Komentar dibuang sebelum dicocokkan.
const ROOT = join(__dirname, "..", "..");
const POLA: [string, RegExp][] = [
  ["merek lama 'PET CARE'", /PET\s*CARE/i],
  ["'PT Kamo Group' sebagai nama perusahaan", /PT Kamo Group/],
  ["'VetOS' sebagai nama perusahaan di kepala sidebar/login", /<div[^>]*>VetOS<\/div>/],
];

function berkas(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) { if (n !== "__tests__" && n !== "node_modules") berkas(p, out); continue; }
    if (/\.(tsx?|jsx?)$/.test(n) && !/\.test\.|\.spec\./.test(n)) out.push(p);
  }
  return out;
}
const tanpaKomentar = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"\x27`])\/\/.*$/gm, "$1");

describe("merek perusahaan = Kamo Group (penjaga repo)", () => {
  it("tidak ada teks tampilan 'KAMO PET CARE' / 'Kamo Pet Care' / 'PT Kamo Group' / <div>VetOS</div> di src", { timeout: 60_000 }, () => {
    const temuan: string[] = [];
    for (const f of berkas(ROOT)) {
      const s = tanpaKomentar(readFileSync(f, "utf8"));
      for (const [nama, re] of POLA) if (re.test(s)) temuan.push(`${relative(ROOT, f)}: ${nama}`);
    }
    expect(temuan).toEqual([]);
  });

  it("judul tab browser = 'Kamo Group'", () => {
    expect(readFileSync(join(ROOT, "app", "layout.tsx"), "utf8")).toMatch(/title:\s*"Kamo Group"/);
  });

  it("berkas logo utama ada di public/", () => {
    expect(statSync(join(ROOT, "..", "public", "kamo-logo.png")).size).toBeGreaterThan(1000);
    expect(statSync(join(ROOT, "..", "public", "kamo-mark.png")).size).toBeGreaterThan(500);
  });
});
