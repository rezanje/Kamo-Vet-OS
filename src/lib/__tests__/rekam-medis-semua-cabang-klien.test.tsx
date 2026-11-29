import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Rekam medis semua cabang (Andri 28 Nov 2026, migrasi 20261220000000): klien baca Rekam Medis mengirim header
// penanda dan TIDAK mengirim header cabang operasional; daftar bawaan semua cabang; "Cabang aktif saja" = filter lama.
const s = vi.hoisted(() => ({ headers: new Map<string, string>(), dibuat: [] as { opsi: Record<string, unknown> }[] }));
vi.mock("next/headers", () => ({
  headers: async () => ({ get: (k: string) => s.headers.get(k) ?? null }),
  cookies: async () => ({ getAll: () => [], set: () => undefined }),
}));
vi.mock("@supabase/ssr", () => ({
  createServerClient: (_url: string, _key: string, opsi: Record<string, unknown>) => { s.dibuat.push({ opsi }); return { tanda: "klien" }; },
}));
vi.mock("next/link", () => ({ default: ({ children, href, ...props }: React.PropsWithChildren<{ href: string }>) => <a href={href} {...props}>{children}</a> }));

import { createClient, createClientLintasCabang, createClientRekamMedis, HEADER_BACA_REKAM_MEDIS } from "@/lib/supabase/server";
import { bacaPilihanCabang } from "@/lib/daftar-rekam-medis";
import { PilihCabangDaftar } from "@/app/(app)/klinik/rekam-medis/KontrolDaftar";

const CABANG = "3a000000-0000-4000-8000-00000000000a";
const headerGlobal = (i: number) => ((s.dibuat[i].opsi.global as { headers?: Record<string, string> } | undefined)?.headers ?? {});

beforeEach(() => { s.headers = new Map(); s.dibuat = []; });

describe("createClientRekamMedis", () => {
  it("mengirim x-kamo-baca-rekam-medis: 1 dan tanpa header cabang operasional, walau ada cabang aktif", async () => {
    s.headers.set("x-kamo-operational-branch", CABANG);
    const { cabangAktif } = await createClientRekamMedis();
    expect(HEADER_BACA_REKAM_MEDIS).toBe("x-kamo-baca-rekam-medis");
    expect(headerGlobal(0)).toEqual({ "x-kamo-baca-rekam-medis": "1" });
    expect(cabangAktif).toBe(CABANG);
  });
  it("cabang aktif bukan uuid / Semua cabang = null; header penanda tetap", async () => {
    s.headers.set("x-kamo-operational-branch", "all");
    const { cabangAktif } = await createClientRekamMedis();
    expect(cabangAktif).toBeNull();
    expect(headerGlobal(0)).toEqual({ "x-kamo-baca-rekam-medis": "1" });
  });
  it("klien lain TIDAK membawa header penanda (layar lain tetap seperti sebelumnya)", async () => {
    s.headers.set("x-kamo-operational-branch", CABANG);
    await createClient();
    await createClientLintasCabang();
    expect(headerGlobal(0)).toEqual({ "x-kamo-operational-branch": CABANG });
    expect(headerGlobal(1)).toEqual({});
  });
});

describe("pilihan cabang daftar", () => {
  it("bacaPilihanCabang: hanya 'aktif' yang menyaring; selain itu semua cabang", () => {
    expect(bacaPilihanCabang("aktif")).toBe("aktif");
    for (const v of [undefined, "", "semua", "AKTIF", "1", ["aktif"]]) expect(bacaPilihanCabang(v as string | undefined)).toBe("semua");
  });
  it("PilihCabangDaftar: Semua cabang aktif bawaan; tautan membawa filter lain; Cabang aktif saja menambah cabang=aktif", () => {
    let html = renderToStaticMarkup(<PilihCabangDaftar q="kuro" kelompok="pasien" tampilan="semua" obat="rc" cabang="" />);
    expect(html).toContain('aria-current="page" title="Rekam medis dari semua cabang klinik">Semua cabang</a>');
    expect(html).toContain('href="/klinik/rekam-medis?q=kuro&amp;tampilan=semua&amp;kelompok=pasien&amp;obat=rc"');
    expect(html).toContain('href="/klinik/rekam-medis?q=kuro&amp;tampilan=semua&amp;kelompok=pasien&amp;obat=rc&amp;cabang=aktif"');
    html = renderToStaticMarkup(<PilihCabangDaftar q="" kelompok="kunjungan" tampilan="rawat-jalan" cabang="aktif" />);
    expect(html).toContain('aria-current="page" title="Hanya cabang aktif (ditambah riwayat impor tanpa cabang)">Cabang aktif saja</a>');
    expect(html).not.toContain('aria-current="page" title="Rekam medis dari semua cabang klinik"');
  });
});
