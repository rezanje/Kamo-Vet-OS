import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DrafV3Panel } from "../DrafV3Panel";
import { SkripBalasanPanel } from "../SkripBalasanPanel";
import { TEMPLATE_V3 } from "@/lib/followup-template-v3";

describe("DrafV3Panel", () => {
  const html = renderToStaticMarkup(<DrafV3Panel />);
  it("menampilkan 16 draf (15 segmen + L_LAMA), semuanya berlabel DRAF, dengan data contoh terisi", () => {
    expect(TEMPLATE_V3).toHaveLength(16);
    expect((html.match(/data-draf="D3_/g) ?? []).length).toBe(16);
    expect(html).toContain("Halo Pak Heri, kami dari Kamo Klinik Hewan Ciawi");
    expect(html).toContain("Halo Pak Heri, kami dari Kamo Petshop Ciawi");
    expect(html).toContain("telepon 0811 1034 110");
    const pre = [...html.matchAll(/<pre[^>]*>([\s\S]*?)<\/pre>/g)].map((m) => m[1]);
    expect(pre).toHaveLength(16);
    for (const p of pre) expect(p).not.toMatch(/[{}]/);
  });
  it("tanpa STOP, tanpa formulir/tombol, pilot ditandai, variabel ditunda tercatat", () => {
    expect(html).not.toMatch(/balas stop|penutup stop/i);
    expect(html).not.toMatch(/<form|<button/);
    expect((html.match(/PILOT/g) ?? []).length).toBe(3);
    for (const v of ["{nama_cs}", "{masa_berlaku}", "{aturan_stempel}", "{produk_terakhir}", "{opsi_antar}", "{promo}"]) expect(html).toContain(v);
  });
});

describe("SkripBalasanPanel", () => {
  it("6 skrip, nama hewan masuk ke skrip 'tempat lain', tanpa tombol kirim", () => {
    const html = renderToStaticMarkup(<SkripBalasanPanel hewan="Doby" />);
    expect((html.match(/data-skrip="/g) ?? []).length).toBe(6);
    expect(html).toContain("semoga Doby sehat selalu");
    expect(html).not.toMatch(/<button|<form|<a /);
    expect(renderToStaticMarkup(<SkripBalasanPanel hewan={null} />)).toContain("semoga anabulnya sehat selalu");
  });
  it("hasil yang disarankan memakai label Catat hasil yang ada", () => {
    const html = renderToStaticMarkup(<SkripBalasanPanel hewan="Doby" />);
    expect(html).toContain("Catat hasil: Minta STOP (jangan dihubungi lagi)");
    expect(html).toContain("serahkan ke manajer cabang");
  });
});
