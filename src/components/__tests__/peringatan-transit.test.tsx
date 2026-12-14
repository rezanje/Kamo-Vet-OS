import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const state = vi.hoisted(() => ({ hasil: null as null | { lebih1: number; lebih3: number; pemindahan: number; permintaan: number }, panggilan: 0 }));
vi.mock("@/lib/stok-transit-server", () => ({ muatPeringatanTransit: async () => { state.panggilan++; return state.hasil; } }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("next/link", () => ({ default: ({ href, children, style }: { href: string; children: unknown; style?: unknown }) => <a href={href} data-style={JSON.stringify(style)}>{children as never}</a> }));
import { BannerTransit, PeringatanTransitIsi } from "../PeringatanTransit";

beforeEach(() => { state.hasil = null; state.panggilan = 0; });

describe("banner Stok Transit", () => {
  it("teks sederhana: jumlah lebih dari 1 hari, yang lebih dari 3 hari, dan tautan ke laporan yang langsung menampilkan data", () => {
    const html = renderToStaticMarkup(<BannerTransit data={{ lebih1: 9, lebih3: 4, pemindahan: 2, permintaan: 7 }} />);
    expect(html).toContain("9 kiriman transit lebih dari 1 hari");
    expect(html).toContain("4 di antaranya lebih dari 3 hari");
    expect(html).toContain('href="/laporan/stok-slow-moving/transit?tampil=1"');
    expect(html).toContain("#fffbeb"); // kuning
    expect(html).toContain("data-peringatan-transit");
  });
  it("tanpa yang lebih dari 3 hari: kalimat itu tidak muncul", () => {
    expect(renderToStaticMarkup(<BannerTransit data={{ lebih1: 1, lebih3: 0, pemindahan: 1, permintaan: 0 }} />)).not.toContain("di antaranya");
  });
  it("tidak ada data (tidak berhak / tidak ada kiriman lama / galat): tidak ada banner", async () => {
    expect(await PeringatanTransitIsi()).toBeNull();
    expect(state.panggilan).toBe(1);
  });
  it("ada data: elemen banner dikembalikan", async () => {
    state.hasil = { lebih1: 3, lebih3: 0, pemindahan: 3, permintaan: 0 };
    expect(renderToStaticMarkup((await PeringatanTransitIsi())!)).toContain("3 kiriman transit lebih dari 1 hari");
  });
});

describe("banner terpasang di daftar Pemindahan dan Permintaan, di atas tabel", () => {
  const baca = (p: string) => readFileSync(join(__dirname, "../../app/(app)/pos", p, "page.tsx"), "utf8");
  it.each(["pemindahan", "permintaan"])("%s", (p) => {
    const s = baca(p);
    expect(s).toContain('import { PeringatanTransit } from "@/components/PeringatanTransit";');
    expect(s.indexOf("<PeringatanTransit />")).toBeGreaterThan(0);
    expect(s.indexOf("<PeringatanTransit />")).toBeLessThan(s.indexOf("<table"));
  });
});
