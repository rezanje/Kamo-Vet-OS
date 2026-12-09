import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// Andri 9 Des 2026: nama dan logo PERUSAHAAN di seluruh UI = "Kamo Group". Merek lama "KAMO PET CARE" / "PT Kamo Group"
// tidak boleh muncul lagi di teks tampilan. Andri 9 Des 2026 (susulan): "ganti semua sisa tulisan VETOS" ->
// teks tampilan, nama berkas unduhan ("...-KamoGroup.xlsx") dan properti dokumen (creator) tidak boleh lagi memuat VetOS.
// Komentar kode dibuang sebelum dicocokkan (bukan teks tampilan).
//
// DAFTAR PENGECUALIAN (fungsional, JANGAN diganti: mengganti = sesi/draf pengguna hilang atau event tidak nyambung):
//  - token huruf kecil "vetos" yang diikuti ":" "." "_" "-" = kunci sessionStorage/localStorage/draf ("vetos:transaction-draft:v1:..."),
//    nama event DOM ("vetos:draft-restore"), kunci cookie/penyimpanan ("vetos.tabs", "vetos_notif_seen"). Dipakai di src/components,
//    src/lib, src/app/kasir, src/app/(app)/**. Bukan teks yang dilihat pengguna.
//  - berkas uji (*.test.*, __tests__) tidak dipindai (memakai host palsu "https://vetos.test").
//  - package.json "name": "vetos" dan .claude/launch.json berada di luar src (nama paket/pratinjau dev, bukan UI).
const ROOT = join(__dirname, "..", "..");
const POLA: [string, RegExp][] = [
  ["merek lama 'PET CARE'", /PET\s*CARE/i],
  ["'PT Kamo Group' sebagai nama perusahaan", /PT Kamo Group/],
  ["'VetOS' sebagai nama perusahaan di kepala sidebar/login", /<div[^>]*>VetOS<\/div>/],
  // huruf besar/campuran = tulisan merek yang terlihat (teks UI, nama berkas, properti creator Excel/PDF)
  ["tulisan 'VetOS' / 'VETOS' / 'Vetos' yang terlihat (teks, nama berkas unduhan, creator dokumen)", /VetOS|VETOS|Vetos|VetOs|vetOS/],
  // huruf kecil boleh hanya sebagai awalan kunci/event fungsional: vetos: vetos. vetos_ vetos-
  ["kata 'vetos' huruf kecil di luar kunci fungsional (mis. placeholder nama@vetos.local)", /@vetos|vetos(?![:._-])/],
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
