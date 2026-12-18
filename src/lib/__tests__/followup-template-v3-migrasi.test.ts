import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CABANG_SINGKATAN, GELAR, SAPAAN, TAK_LAYAK, USAHA } from "../followup-sapaan";
import { TEMPLATE_V3, VARIABEL_V3 } from "../followup-template-v3";

// Sinkron SQL <-> TypeScript: migrasi draf v3 memuat salinan teks dan daftar kata. Tes ini membuat salinan yang menyimpang langsung merah.
const SQL = readFileSync(join(process.cwd(), "supabase/migrations/20261226600000_followup_template_v3_draf.sql"), "utf8");
const arr = (nama: string) => {
  const m = new RegExp(`${nama} text\\[\\] := array\\[(.*?)\\];`, "s").exec(SQL);
  expect(m, nama).not.toBeNull();
  return [...m![1].matchAll(/'((?:[^']|'')*)'/g)].map((x) => x[1].replace(/''/g, "'"));
};
const baris = [...SQL.matchAll(/^ \('(D3_[A-Za-z0-9_]+)', '((?:[^']|'')*)', '((?:[^']|'')*)', '((?:[^']|'')*)', '((?:[^']|'')*)'\)/gm)].map((m) => ({ kode: m[1], segmen: m[2], judul: m[3], teks: m[4].replace(/''/g, "'"), catatan: m[5] }));

describe("migrasi draf v3 sinkron dengan TypeScript", () => {
  it("16 baris draf, kode dan teks persis TEMPLATE_V3", () => {
    expect(baris).toHaveLength(16);
    expect(baris.map((b) => b.kode)).toEqual(TEMPLATE_V3.map((t) => t.kodeDraf));
    for (const [i, b] of baris.entries()) { expect(b.teks).toBe(TEMPLATE_V3[i].teks); expect(b.judul.startsWith("[DRAF v3] ")).toBe(true); expect(b.catatan).toContain(TEMPLATE_V3[i].kodeSaatIni); }
  });
  it("segmen tiap draf = segmen TEMPLATE_V3 (L_LAMA memakai 'lama' seperti naskah lama)", () => {
    for (const [i, b] of baris.entries()) expect(b.segmen).toBe(TEMPLATE_V3[i].segmen === "L_LAMA" ? "lama" : TEMPLATE_V3[i].segmen);
  });
  it("daftar singkatan cabang, gelar, tak layak, usaha sama dengan konstanta sapaan() (urutan frasa: kata terbanyak dulu)", () => {
    expect(arr("v_cab").slice().sort()).toEqual([...CABANG_SINGKATAN].sort());
    expect(arr("v_cab").map((s) => s.split(" ").length)).toEqual([...arr("v_cab").map((s) => s.split(" ").length)].sort((a, b) => b - a));
    expect(arr("v_gelar")).toEqual([...GELAR]);
    expect(arr("v_tak")).toEqual([...TAK_LAYAK]);
    expect(arr("v_usaha")).toEqual([...USAHA]);
  });
  it("kata sapaan hormat di SQL = kunci SAPAAN di TypeScript", () => {
    const m = /v_tok in \((.*?)\) then/s.exec(SQL)!;
    const sql = [...m[1].matchAll(/'([A-Z]+)'/g)].map((x) => x[1]);
    expect(sql.sort()).toEqual(Object.keys(SAPAAN).sort());
    for (const [k, v] of Object.entries(SAPAAN)) if (v !== "Kak") expect(SQL).toContain(`when '${k}' then '${v}'`);
    expect(SQL).toContain("else 'Kak' end;");
  });
  it("kunci variabel di fu_render_v3 = VARIABEL_V3 (11 variabel, tidak lebih)", () => {
    const kunci = [...SQL.matchAll(/'(\{[a-z_]+\})'/g)].map((m) => m[1]);
    expect([...new Set(kunci)].filter((k) => !/nama_cs|masa_berlaku|aturan_stempel|produk_terakhir|opsi_antar|promo/.test(k)).sort()).toEqual(VARIABEL_V3.map((v) => v.v).sort());
  });
  it("migrasi tidak mengganti fungsi lama dan tidak menyentuh followup_segmen / pengirim WhatsApp", () => {
    const kode = SQL.replace(/--[^\n]*/g, "");
    expect(kode).not.toMatch(/create or replace/i);
    expect(kode).not.toMatch(/update\s+public\.followup_segmen|whatsapp_message_log|wa_engine/i);
  });
});
