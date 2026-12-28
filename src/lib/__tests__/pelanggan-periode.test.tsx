// @vitest-environment jsdom
// CRM › Pelanggan: saringan periode transaksi (?dari=&sampai=).
import React from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bacaPeriode, periodeBelumAktif } from "../pelanggan-periode";

type Rekam = { name: string; args: unknown; count?: string; or?: string; not?: unknown[]; order: string[]; range?: [number, number] };
const fx = vi.hoisted(() => ({ rpc: [] as Rekam[], idKartu: [] as string[][], error: null as null | { code?: string; message?: string }, ringkas: [] as unknown[] }));

const kartu = (id: string, name: string) => ({ id, name, phone: "0812", tier: "Bronze", points: 0, total_spending: 999000, created_at: "2026-01-01T00:00:00Z", pets: [] });
const KARTU = [kartu("a", "Ani"), kartu("b", "Budi"), kartu("c", "Cici")];

vi.mock("next/link", () => ({ default: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props}>{children}</a> }));
vi.mock("next/navigation", () => ({ usePathname: () => "/crm/pelanggan", useRouter: () => ({ push() {}, replace() {}, refresh() {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/supabase/server", () => {
  const query = (rows: { id?: string }[], error: unknown = null, rec?: Rekam) => {
    let hasil = rows, range: [number, number] = [0, 999];
    const q = {
      select() { return q; }, eq() { return q; }, is() { return q; },
      or(f: string) { if (rec) rec.or = f; return q; },
      not(...a: unknown[]) { if (rec) rec.not = a; return q; },
      order(k: string) { rec?.order.push(k); return q; },
      in(k: string, ids: string[]) { if (k === "id") { fx.idKartu.push(ids); hasil = rows.filter((r) => ids.includes(r.id!)); } return q; },
      range(a: number, b: number) { range = [a, b]; if (rec) rec.range = range; return q; },
      maybeSingle: async () => ({ data: { role: "OWNER" }, error: null }),
      then: (ok: (v: unknown) => void) => Promise.resolve(error ? { data: null, count: null, error } : { data: hasil.slice(range[0], range[1] + 1), count: hasil.length, error: null }).then(ok),
    };
    return q;
  };
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: "owner" } } }) },
    rpc(name: string, args: unknown, opts?: { count?: string }) {
      const rec: Rekam = { name, args, count: opts?.count, order: [] };
      fx.rpc.push(rec);
      return name === "pelanggan_transaksi_periode" ? query(fx.ringkas as { id: string }[], fx.error, rec) : query([]);
    },
    from: (table: string) => query(table === "customers" ? KARTU : []),
  };
  return { createClient: async () => client };
});

import PelangganPage from "../../app/(app)/crm/pelanggan/page";

const buka = async (sp: Record<string, string>) =>
  new DOMParser().parseFromString(renderToStaticMarkup(await PelangganPage({ searchParams: Promise.resolve(sp) })), "text/html");
const baris = (doc: Document) => [...doc.querySelector("table.tbl")!.querySelectorAll("tbody tr")].map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent));
const kepala = (doc: Document) => [...doc.querySelector("table.tbl")!.querySelectorAll("thead th")].map((th) => th.textContent);
const PERIODE = { dari: "2026-12-01", sampai: "2026-12-28" };

beforeEach(() => {
  fx.rpc.length = 0; fx.idKartu.length = 0; fx.error = null;
  // Urutan dari database (paling sering dulu) sengaja berbeda dari urutan kartu.
  fx.ringkas = [{ id: "c", jumlah: 7, total: 350000, terakhir: "2026-12-27T18:00:00Z" }, { id: "a", jumlah: 2, total: 100000, terakhir: "2026-12-05T02:00:00Z" }];
});

describe("bacaPeriode", () => {
  it("dua tanggal, tanggal terbalik, satu tanggal, dan isian tidak sah", () => {
    expect(bacaPeriode("2026-12-01", "2026-12-28")).toEqual(PERIODE);
    expect(bacaPeriode("2026-12-28", "2026-12-01")).toEqual(PERIODE);
    expect(bacaPeriode("", "2026-11-20")).toEqual({ dari: "2026-11-01", sampai: "2026-11-20" });
    expect(bacaPeriode("2026-01-05", undefined)?.dari).toBe("2026-01-05");
    for (const x of [undefined, "", "2026-02-30", "01/12/2026", "0001-01-01", ["2026-12-01"]]) expect(bacaPeriode(x, x)).toBeNull();
  });
  it("hanya fungsi yang belum terpasang dianggap belum aktif", () => {
    expect(periodeBelumAktif({ code: "PGRST202" })).toBe(true);
    expect(periodeBelumAktif({ code: "42501", message: "pelanggan_transaksi_periode" })).toBe(false);
    expect(periodeBelumAktif(null)).toBe(false);
  });
});

describe("halaman", () => {
  it("tanpa periode: daftar biasa, fungsi periode tidak dipanggil", async () => {
    const doc = await buka({});
    expect(fx.rpc.some((r) => r.name === "pelanggan_transaksi_periode")).toBe(false);
    expect(kepala(doc)).toContain("Total Pembelian");
    expect(kepala(doc)).not.toContain("Transaksi");
    expect(baris(doc)).toHaveLength(3);
  });

  it("dengan periode: pelanggan yang bertransaksi saja, urutan database, angka periode (bukan total seumur hidup)", async () => {
    const doc = await buka({ ...PERIODE, cari: "ci", tersembunyi: "1", tidak_datang: "2" });
    const r = fx.rpc.find((x) => x.name === "pelanggan_transaksi_periode")!;
    expect(r).toMatchObject({ args: { p_dari: "2026-12-01", p_sampai: "2026-12-28" }, count: "exact", order: ["jumlah", "total", "id"], range: [0, 49], not: ["hidden_at", "is", null] });
    expect(r.or).toContain("ci");
    expect(fx.idKartu).toContainEqual(["c", "a"]);
    expect(fx.rpc.some((x) => x.name === "pelanggan_tidak_datang")).toBe(false);
    const isi = baris(doc);
    expect(isi.map((b) => b[1])).toEqual([expect.stringContaining("Cici"), expect.stringContaining("Ani")]);
    expect(isi[0]).toEqual(expect.arrayContaining(["7x", "Rp 350.000", "28 Des 2026"])); // 01.00 WIB = tanggal 28
    expect(doc.querySelector('[role="status"]')?.textContent).toContain("2 pelanggan bertransaksi 01 Des 2026 – 28 Des 2026");
    expect(doc.querySelector<HTMLInputElement>("#periode_dari")?.getAttribute("value")).toBe("2026-12-01");
  });

  it("tidak ada transaksi: pesan kosong", async () => {
    fx.ringkas = [];
    expect((await buka(PERIODE)).querySelector("tbody")?.textContent).toBe("Tidak ada pelanggan yang bertransaksi di periode ini.");
  });

  it("fungsi belum terpasang: daftar biasa + pesan; galat lain tidak disamarkan", async () => {
    fx.error = { code: "PGRST202", message: "not found" };
    const doc = await buka(PERIODE);
    expect(doc.querySelector('[role="status"]')?.textContent).toContain("belum aktif");
    expect(baris(doc)).toHaveLength(3);
    fx.error = { code: "57014", message: "timeout" };
    expect((await buka(PERIODE)).querySelector('[role="alert"]')?.textContent).toContain("belum dapat dimuat");
  });
});

it("laporan Pelanggan Teratas memakai batas hari WIB, sama dengan fungsi periode", () => {
  const sumber = readFileSync(join(process.cwd(), "src/app/(app)/laporan/pelanggan-teratas/page.tsx"), "utf8");
  expect(sumber.match(/\$\{dari\}T00:00:00\+07:00/g)).toHaveLength(2);
  expect(sumber.match(/\$\{sampai\}T23:59:59\.999\+07:00/g)).toHaveLength(2);
});
