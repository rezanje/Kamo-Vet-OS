// Pagar statis Pipeline Follow-up Tahap 1: tidak menyentuh pengirim WhatsApp, tidak ada formulir yang menulis lewat Enter, semua RPC yang dipanggil ada dan hanya untuk authenticated,
// hak buka rute = hak Follow up pelanggan (Finance, Staff, Admin Online tidak terbuka bawaan), menu ada di CRM.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bolehBukaPath } from "../akses";
import { TILES } from "../nav";
import { submenuOfPath } from "../submenu-access";
import { tabLabel } from "../tabs";

const root = join(__dirname, "../../..");
const baca = (rel: string) => readFileSync(join(root, rel), "utf8");
const kode = (rel: string) => baca(rel).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
function berkas(dir: string, acc: string[] = []): string[] {
  for (const n of readdirSync(join(root, dir))) { const rel = `${dir}/${n}`; if (statSync(join(root, rel)).isDirectory()) { if (n !== "__tests__") berkas(rel, acc); } else if (/\.(ts|tsx)$/.test(n) && !/\.test\./.test(n)) acc.push(rel); }
  return acc;
}
const SUMBER = [...berkas("src/app/(app)/crm/pipeline-follow-up"), ...berkas("src/components/followup-pipeline"), "src/lib/followup-pipeline.ts", "src/lib/followup-pipeline-server.ts"];
const migrasi = ["20261225700000_followup_pipeline", "20261225800000_followup_template_tanpa_stop", "20261226300000_followup_daftar_bersih"].map((n) => baca(`supabase/migrations/${n}.sql`)).join("\n");

describe("tidak menyentuh pengirim WhatsApp / WA Engine", () => {
  it("tidak ada impor wa-provider, kirimWA, fonnte, openwa, wa-engine dan tidak ada fetch ke luar", () => {
    for (const f of SUMBER) {
      const t = baca(f).replace(/\/\/[^\n]*/g, "");
      expect(t, f).not.toMatch(/wa-provider|kirimWA|fonnte|openwa|wa-engine|whatsapp_message_log|wa_engine_settings/i);
      expect(t, f).not.toMatch(/\bfetch\(/);
    }
  });
  it("tidak ada tombol kirim massal", () => {
    for (const f of SUMBER) expect(baca(f), f).not.toMatch(/Kirim semua|Hubungi semua|kirim massal<|bulk/i);
  });
});

describe("Enter tidak pernah menulis", () => {
  it("komponen penulis tidak memakai <form>; satu-satunya <form> di halaman adalah saringan GET (tanpa action)", () => {
    for (const f of SUMBER.filter((x) => x.includes("components/followup-pipeline"))) expect(kode(f), f).not.toMatch(/<form[\s>]/);
    const forms = SUMBER.flatMap((f) => [...kode(f).matchAll(/<form[^>]*>/g)].map((m) => `${f}: ${m[0]}`));
    expect(forms.length).toBeGreaterThanOrEqual(1);
    for (const x of forms) { expect(x).toMatch(/<form method="get"/); expect(x).not.toMatch(/action=/); expect(x).toMatch(/page\.tsx/); }
  });
  it("setiap komponen penulis membatalkan Enter di tingkat pembungkus", () => {
    for (const f of SUMBER.filter((x) => /components\/followup-pipeline\/(KartuAksi|DaftarPanel|BuatDaftarPanel|IzinPanel|TemplateEditor|PengaturanPanel)\.tsx$/.test(x))) expect(baca(f), f).toMatch(/onKeyDownCapture=\{cancelEnter\}/);
  });
  it("tombol Hubungi: nonaktif tanpa penangan klik, label 'Pengiriman WhatsApp belum aktif'", () => {
    const t = baca("src/components/followup-pipeline/KartuAksi.tsx");
    expect(t).toMatch(/<button[^>]*disabled aria-disabled="true" data-hubungi[^>]*>/); expect(t).not.toMatch(/data-hubungi[^>]*onClick/);
  });
});

describe("RPC yang dipanggil ada di migrasi dan hanya untuk authenticated", () => {
  const dipanggil = new Set(SUMBER.flatMap((f) => [...baca(f).matchAll(/["'`](followup_[a-z_]+)["'`]/g)].map((m) => m[1])));
  it("semua nama ada sebagai fungsi publik dan diberi EXECUTE hanya ke authenticated", () => {
    expect(dipanggil.size).toBeGreaterThanOrEqual(15);
    for (const fn of dipanggil) {
      expect(migrasi, fn).toMatch(new RegExp(`create (or replace )?function public\\.${fn}\\(`));
      expect(migrasi, fn).toMatch(new RegExp(`grant execute on function[^;]*public\\.${fn}\\(`));
    }
    expect(migrasi).toMatch(/to authenticated;/); expect(migrasi).not.toMatch(/grant execute[^;]*to (anon|public|service_role)/i);
  });
  it("setiap fungsi publik followup_* di migrasi dipakai aplikasi (tidak ada fungsi yatim) kecuali yang disengaja", () => {
    const semua = [...migrasi.matchAll(/create (?:or replace )?function public\.(followup_[a-z_]+)\(/g)].map((m) => m[1]);
    const yatim = semua.filter((x) => !dipanggil.has(x));
    expect(yatim, "fungsi tanpa pemanggil").toEqual([]);
  });
});

describe("rute, hak buka, dan menu", () => {
  const rute = ["/crm/pipeline-follow-up", "/crm/pipeline-follow-up/kartu/11111111-1111-4111-8111-111111111111", "/crm/pipeline-follow-up/template", "/crm/pipeline-follow-up/unduh"];
  it("hak buka = hak sub-menu Follow up pelanggan", () => { for (const r of rute) expect(submenuOfPath(r)?.id, r).toBe("crm.follow-up-pelanggan"); });
  it("Owner dan Admin terbuka; Finance, Staff dan Admin Online tidak terbuka bawaan", () => {
    for (const r of rute) {
      expect(bolehBukaPath("OWNER", r, []), r).toBe(true);
      expect(bolehBukaPath("ADMIN", r, []), r).toBe(true);
      expect(bolehBukaPath("FINANCE", r, []), r).toBe(false);
      expect(bolehBukaPath("ADMIN_ONLINE", r, []), r).toBe(false);
    }
    expect(bolehBukaPath("STAFF", "/crm/pipeline-follow-up", [])).toBe(false);
  });
  it("nama lain yang menjangkau rute (huruf besar, %-encoding) gagal tertutup untuk peran terbatas", () => {
    expect(bolehBukaPath("FINANCE", "/CRM/Pipeline-Follow-Up", [])).toBe(false);
    expect(bolehBukaPath("STAFF", "/crm/pipeline-follow-up/%6Bartu/x", [])).toBe(false);
  });
  it("menu CRM memuat tile Pipeline follow-up; label tab dikenal", () => {
    expect(TILES.crm.some((t) => t.href === "/crm/pipeline-follow-up" && t.label === "Pipeline follow-up")).toBe(true);
    expect(tabLabel("/crm/pipeline-follow-up/template")).toBe("Template pesan");
  });
});
