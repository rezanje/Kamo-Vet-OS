// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { roundTripClient, type Call, type Reply } from "@/lib/__tests__/helpers/round-trip-client";

// Andri 29 Nov 2026: "banyak yang space kosong ... rata2 hampir di semua menu". Perubahan TAMPILAN saja: Riwayat aktivitas
// pindah ke bar atas, banner cabang jadi garis tipis, Kembali + judul (+ catatan) satu baris, jarak global lebih rapat.
// Fungsi, tautan, akses, dan CSS cetak tidak berubah.
const s = vi.hoisted(() => ({
  rt: null as null | ReturnType<typeof import("@/lib/__tests__/helpers/round-trip-client").roundTripClient>,
  role: "OWNER",
  path: "/penjualan/faktur/f1",
  hdrs: {} as Record<string, string>,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => s.rt!.client }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(s.hdrs) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); },
  usePathname: () => s.path,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock("@/app/login/actions", () => ({ logout: vi.fn() }));
vi.mock("@/lib/operational-branch", () => ({ resolveOperationalBranch: async () => null, availableOperationalBranches: async () => [] }));
vi.mock("@/lib/operational-branch-server", () => ({ requireOperationalBranch: async () => ({ id: "branch-a", name: "Cimanggis" }) }));
vi.mock("@/app/(app)/klinik/antrian/LiveRefresh", () => ({ LiveRefresh: () => null }));
vi.mock("@/lib/tanggal", async (original) => ({ ...await original<typeof import("@/lib/tanggal")>(), hariIniWIB: () => "2026-11-28" }));

import AppLayout from "@/app/(app)/layout";
import { ActiveBranch } from "@/components/ActiveBranch";
import { ActivityHistoryLink, ActivityNavigationProvider } from "@/components/ActivityHistoryLink";
import { ActivityMenuLink } from "@/components/ActivityMenuLink";
import { LaporanPage } from "@/components/LaporanPage";
import { MasterPage } from "@/components/MasterPage";
import Antrian from "@/app/(app)/klinik/antrian/page";

const css = readFileSync("src/app/globals.css", "utf8");
const BRANCH_ID = "3c5d0a77-0000-4000-8000-000000000001";

function respond(call: Call): Reply {
  if (call.kind === "rpc") return { data: [] };
  if (call.kind !== "from") return {};
  switch (call.name) {
    case "profiles": return { data: { full_name: "Pengguna Fiktif", role: s.role, is_active: true } };
    case "branches": return { data: [{ id: BRANCH_ID, code: "VET_CIAW", name: "Kamo Pets Clinic Ciawi", type: "KLINIK" }] };
    case "cashier_shifts": return { data: null };
    default: return { data: [] };
  }
}

type El = ReactElement<Record<string, unknown>>;
/** Semua elemen React (pohon belum dirender) yang lolos `pred`, beserta induk langsungnya. */
function walk(node: ReactNode, pred: (el: El) => boolean, parent: El | null = null): { el: El; parent: El | null }[] {
  if (Array.isArray(node)) return node.flatMap(n => walk(n, pred, parent));
  if (!isValidElement(node)) return [];
  const el = node as El;
  return [...(pred(el) ? [{ el, parent }] : []), ...walk(el.props.children as ReactNode, pred, el)];
}
const withClass = (name: string) => (el: El) => typeof el.props.className === "string" && (el.props.className as string).split(/\s+/).includes(name);
const named = (name: string) => (el: El) => typeof el.type === "function" && el.type.name === name;

beforeEach(() => { s.role = "OWNER"; s.path = "/penjualan/faktur/f1"; s.hdrs = {}; s.rt = roundTripClient(respond); });

describe("Riwayat aktivitas pindah ke bar atas", () => {
  it("compact: tombol kecil dengan tujuan, nama lengkap, dan tautan objek yang sama", () => {
    s.path = "/pembelian/penerimaan/receipt-id";
    const html = renderToStaticMarkup(<ActivityNavigationProvider allowed><ActivityMenuLink compact /></ActivityNavigationProvider>);
    expect(html).toContain('class="no-print act-top"');
    expect(html).toContain('aria-label="Riwayat aktivitas menu"');
    expect(html).toContain("<span>Riwayat</span>");
    expect(html).toContain("entity=goods_receipts&amp;object=receipt-id");
    expect(html).toContain('aria-label="Riwayat aktivitas"');
    // baris lama (margin 12) tidak dipakai lagi di mode compact
    expect(html).not.toContain("margin-bottom:12px");
  });

  it("compact: akses tetap menentukan — tersembunyi bila tidak diizinkan", () => {
    s.path = "/pembelian/penerimaan/receipt-id";
    expect(renderToStaticMarkup(<ActivityNavigationProvider allowed={false}><ActivityMenuLink compact /></ActivityNavigationProvider>)).toBe("");
    expect(renderToStaticMarkup(<ActivityNavigationProvider allowed={false}><ActivityHistoryLink entity="goods_receipts" id="x" compact /></ActivityNavigationProvider>)).toBe("");
  });

  it("bentuk lama (default) tidak berubah: teks penuh di baris sendiri", () => {
    s.path = "/pembelian/penerimaan/receipt-id";
    const html = renderToStaticMarkup(<ActivityNavigationProvider allowed><ActivityMenuLink /></ActivityNavigationProvider>);
    expect(html).toContain("Riwayat aktivitas menu");
    expect(html).toContain("margin-bottom:12px");
    expect(renderToStaticMarkup(<ActivityNavigationProvider allowed><ActivityHistoryLink entity="goods_receipts" id="x" /></ActivityNavigationProvider>)).toContain("Riwayat aktivitas</a>");
  });

  it("layout utama: Riwayat ada di bar atas (topbar-r), tidak lagi di dalam area isi (.ct)", async () => {
    const tree = await AppLayout({ children: <div id="isi" /> });
    const menu = walk(tree, el => el.type === ActivityMenuLink);
    expect(menu).toHaveLength(1);
    expect(menu[0].el.props.compact).toBe(true);
    expect(menu[0].parent && withClass("topbar-r")(menu[0].parent)).toBe(true);
    const [ct] = walk(tree, withClass("ct"));
    expect(walk(ct.el.props.children as ReactNode, el => el.type === ActivityMenuLink)).toHaveLength(0);
    // jam tetap di bar atas, pencarian global tetap ada
    expect(walk(menu[0].parent!.props.children as ReactNode, named("Clock"))).toHaveLength(1);
    expect(walk(tree, named("CariGlobal"))).toHaveLength(1);
  });

  it("kerangka kasir klinik lama (STAFF tanpa akses khusus) tetap memakai bentuk lama di area isi", async () => {
    s.role = "STAFF";
    const tree = await AppLayout({ children: null });
    const menu = walk(tree, el => el.type === ActivityMenuLink);
    expect(menu).toHaveLength(1);
    expect(menu[0].el.props.compact).toBeUndefined();
    expect(menu[0].parent && withClass("ct")(menu[0].parent)).toBe(true);
  });
});

describe("Banner cabang aktif: satu garis tipis, Ganti cabang tetap ada", () => {
  it("tetap role=status, no-print, nama cabang + Ganti cabang ke pemilihan cabang", async () => {
    s.hdrs = { "x-kamo-operational-branch": BRANCH_ID, "x-kamo-operational-mode": "klinik" };
    const html = renderToStaticMarkup((await ActiveBranch({ catalog: [{ id: BRANCH_ID, code: "VET_CIAW", name: "Kamo Pets Clinic Ciawi", type: "KLINIK" } as never] }))!);
    expect(html).toContain('role="status"');
    expect(html).toContain("p2ban p2ban-cabang no-print");
    expect(html).toContain("Cabang aktif: VET_CIAW");
    expect(html).toContain('href="/mulai/cabang?mode=klinik"');
    expect(html).toContain("Ganti cabang");
    // Halaman detail yang cabangnya ikut dokumen diberi label jelas, bukan "cabang aktif".
    s.hdrs = { ...s.hdrs, "x-kamo-operational-record": "1" };
    expect(renderToStaticMarkup((await ActiveBranch({ catalog: [{ id: BRANCH_ID, code: "VET_CIAW", name: "Kamo Pets Clinic Ciawi", type: "KLINIK" } as never] }))!)).toContain("Cabang data ini: VET_CIAW");
    // padding/margin besar yang dulu ditulis inline sudah pindah ke CSS tipis
    expect(html).not.toContain("padding:8px 16px");
  });

  it("CSS banner tipis: satu baris, tanpa margin bawah, padding kecil; layar sempit boleh turun baris", () => {
    const rule = /\.p2ban\.p2ban-cabang \{([^}]*)\}/.exec(css)![1];
    expect(rule).toContain("margin: 0");
    expect(rule).toMatch(/padding: 3px 14px/);
    expect(rule).toContain("flex-wrap: nowrap");
    expect(css).toMatch(/@media \(max-width: 700px\) \{ \.p2ban\.p2ban-cabang \{ flex-wrap: wrap/);
  });
});

describe("Kembali + judul satu baris", () => {
  const parse = (html: string) => new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const flexRow = (html: string, judul: string) => {
    const title = [...parse(html).querySelectorAll("div")].find(d => d.children.length === 0 && d.textContent === judul)!;
    const row = title.parentElement!.parentElement!;
    return { row, back: row.querySelector("a.back-btn") };
  };

  it("MasterPage: tautan Kembali (BackLink) dan judul ada di baris flex yang sama; tautan & teks sama", () => {
    const html = renderToStaticMarkup(
      <MasterPage back="/pos" icon="ti-tag" iconBg="#fff" iconFg="#000" title="MEREK" desc="Daftar merek" successMsg="ok" bolehKelola readOnlyNote="x"
        aksi={<a href="/baru">Baru</a>}><p>isi</p></MasterPage>,
    );
    const { row, back } = flexRow(html, "MEREK");
    expect(back?.getAttribute("href")).toBe("/pos");
    expect(back?.textContent?.trim()).toBe("Kembali");
    expect(row.getAttribute("style")).toContain("flex-wrap:wrap");
    expect(row.querySelector("a[href='/baru']")).toBeTruthy();
    // tidak ada lagi baris terpisah yang hanya berisi tautan Kembali
    const sendiri = [...parse(html).querySelectorAll("div")].filter(d => d.children.length === 1 && d.firstElementChild?.matches("a.back-btn"));
    expect(sendiri).toHaveLength(0);
  });

  it("LaporanPage: Daftar Laporan + judul satu baris", () => {
    const html = renderToStaticMarkup(<LaporanPage icon="ti-chart-bar" title="RINCIAN X" desc="d" siap={false}>{null}</LaporanPage>);
    const { row, back } = flexRow(html, "RINCIAN X");
    expect(back?.getAttribute("href")).toBe("/laporan");
    expect(back?.textContent).toContain("Daftar Laporan");
    expect(row.contains(back)).toBe(true);
  });

  it("Antrian: Kembali, judul, dan catatan Pembaruan otomatis satu baris; stat card tetap 4", async () => {
    const html = renderToStaticMarkup(await Antrian({ searchParams: Promise.resolve({}) }));
    const title = [...parse(html).querySelectorAll("div")].find(d => d.children.length === 0 && d.textContent === "ANTRIAN PASIEN")!;
    const row = title.parentElement!.parentElement!;
    const back = row.querySelector("a.back-btn")!;
    expect(back.getAttribute("href")).toBe("/klinik");
    expect(back.textContent).toContain("Kembali");
    const note = [...row.querySelectorAll("span")].find(sp => sp.textContent?.includes("Pembaruan otomatis · cabang"))!;
    expect(note).toBeTruthy();
    expect(note.getAttribute("style")).toContain("margin-left:auto");
    // urutan DOM: Kembali, judul, catatan
    const kids = [...row.children];
    expect(kids.indexOf(back)).toBeLessThan(kids.indexOf(title.parentElement!));
    expect(kids.indexOf(title.parentElement!)).toBeLessThan(kids.indexOf(note));
    for (const label of ["TOTAL ANTRIAN", "MENUNGGU", "SEDANG DIPERIKSA", "SELESAI"]) expect(html).toContain(label);
    // stat card lebih ringkas (angka 22px, bukan 26px)
    expect(html).toContain("font-size:22px;font-weight:800");
    expect(html).not.toContain("font-size:26px;font-weight:800");
  });
});

describe("CSS global: jarak lebih rapat, cetak tidak berubah", () => {
  const rule = (sel: string) => new RegExp(`(?:^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";
  it("padding area isi, bar atas, banner, kartu angka lebih kecil dari sebelumnya", () => {
    expect(rule(".ct")).toContain("padding: 10px 14px 14px"); // dulu 16px semua sisi
    expect(rule(".topbar")).toContain("height: 38px"); // dulu 42px
    expect(rule(".p2ban")).toContain("margin-bottom: 8px"); // dulu 12px
    expect(rule(".kgrid")).toContain("margin-bottom: 10px"); // dulu 14px
    expect(rule(".kcard")).toContain("padding: 9px 12px"); // dulu 12px
    expect(rule(".topbar-r")).toContain("display: flex");
  });
  it("aturan CETAK tidak berubah: chrome disembunyikan, isi tanpa padding", () => {
    const cetak = /@media print \{\s*\.sb, \.topbar, \.no-print \{ display: none !important; \}\s*\.shell, \.main, \.ct \{ display: block !important; height: auto !important; overflow: visible !important; background: #fff !important; \}\s*\.ct \{ padding: 0 !important; \}\s*@page \{ margin: 16mm; \}\s*\}/;
    expect(cetak.test(css)).toBe(true);
  });
  it("aturan baris Kembali polos hanya berlaku di layar (tidak menyentuh cetak)", () => {
    const m = /@media screen \{\s*(\.ct > div:first-child:has\(> \.back-btn:first-child\):not\(:has\(> div\)\)) \{ margin-bottom: 6px !important; \}\s*\}/.exec(css);
    expect(m).toBeTruthy();
  });
});
