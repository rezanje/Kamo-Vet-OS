// Grooming Loyalti pindah ke menu CRM (Andri, 7 Des 2026): "yang berkaitan dengan loyalti pindahkan ke CRM, bukan di pengaturan".
// Yang dibuktikan di sini: (1) menu: satu tile di CRM, hilang dari Pengaturan dan Laporan; (2) URL lama 308 ke URL baru dan
// login/hak tetap dijaga middleware; (3) HAK BUKA tidak berubah untuk setiap peran dan aturan Akses Grup (URL baru dinilai persis seperti URL lamanya);
// (4) gerbang halaman pengaturan (Owner/Admin/Admin Umum) dan revalidasi aksi menunjuk URL baru.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({
  sub: "akun-uji" as string | null,
  profile: { role: "OWNER", is_active: true } as { role: string; is_active?: boolean },
  rules: [] as { role: string; module_id: string }[],
  policy: [] as { role: string; module_id: string; allowed: string[] }[],
  override: null as unknown,
  halaman: { role: "OWNER" as string | null, rpc: [] as string[] },
  cache: [] as string[],
}));

vi.mock("next/cache", () => ({ revalidatePath: (p: string) => { state.cache.push(p); } }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw Object.assign(new Error(`REDIRECT:${url}`), { url }); } }));
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: { getClaims: async () => (state.sub ? { data: { claims: { sub: state.sub } }, error: null } : { data: null, error: { message: "no session" } }) },
    rpc: async (name: string) => (name === "get_my_access_override" ? { data: state.override, error: null } : name === "get_my_submenu_policy" ? { data: state.policy, error: null } : { data: [], error: null }),
    from: (table: string) => {
      if (table === "role_capabilities") { const c = { select: () => c, eq: () => c, maybeSingle: async () => ({ data: null }) }; return c; }
      if (["branches", "cashier_shifts", "user_branches"].includes(table)) {
        const result = table === "branches" ? { data: { id: "eb200000-0000-4000-8000-000000000001", is_active: true, type: "BOTH" } }
          : table === "cashier_shifts" ? { data: null } : { data: [{ branch_id: "eb200000-0000-4000-8000-000000000001" }] };
        const c = { select: () => c, eq: () => c, maybeSingle: async () => result, then: (r: (x: unknown) => unknown) => Promise.resolve(result).then(r) };
        return c;
      }
      return { select: () => table === "profiles" ? { eq: () => ({ maybeSingle: async () => ({ data: state.profile, error: null }) }) } : Promise.resolve({ data: state.rules, error: null }) };
    },
  }),
}));
// Dipakai halaman pengaturan (gerbang peran) dan aksi (RPC): klien terpisah dari middleware.
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.halaman.role ? { role: state.halaman.role } : null }) }) }) }),
    rpc: async (name: string) => { state.halaman.rpc.push(name); return { data: name === "loyalti_grooming_sinkron_massal" ? { pemilik_diproses: 0, pemilik_tersisa: 0 } : null, error: null }; },
  }),
}));

import { bolehBukaPath, modulDiizinkan, MODULE_PATHS, SEMUA_PERAN, ROLE_V2_MARKER } from "../akses";
import { ADMIN_ONLINE } from "../admin-online";
import { MODULES, TILES } from "../nav";
import { RUTE_PINDAH, jalurHakLama } from "../rute-pindah";
import { resolveSubmenu, submenuOfPath, submenuLabel, SUBMENU_ENTRIES } from "../submenu-access";
import { tabLabel } from "../tabs";
import { updateSession } from "../supabase/middleware";
import { GET as getLamaPengaturan, HEAD as headLamaPengaturan } from "@/app/(app)/pengaturan/grooming-loyalti/route";
import { GET as getLamaLaporan } from "@/app/(app)/laporan/grooming-loyalti/route";
import { simpanGroomingLoyalti } from "@/app/(app)/crm/grooming-loyalti/actions";
import { sinkronkanGroomingLoyalti } from "@/app/(app)/crm/grooming-loyalti/laporan/actions";
import PengaturanPage from "@/app/(app)/crm/grooming-loyalti/page";
import LaporanPage from "@/app/(app)/crm/grooming-loyalti/laporan/page";
import { GroomingLoyaltiTab } from "@/app/(app)/crm/grooming-loyalti/GroomingLoyaltiTab";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";

const BARU_PENGATURAN = "/crm/grooming-loyalti", BARU_LAPORAN = "/crm/grooming-loyalti/laporan", BARU_SEGMEN = "/crm/grooming-loyalti/segmen";
const LAMA_PENGATURAN = "/pengaturan/grooming-loyalti", LAMA_LAPORAN = "/laporan/grooming-loyalti", LAMA_SEGMEN = "/laporan/grooming-loyalti/segmen";
// Segmen Grooming (8 Des 2026) = halaman baru dengan hak buka = hak LAPORAN (alamat lama hanya acuan hak; tidak pernah ada halaman di sana).
const PASANGAN: [string, string][] = [[BARU_PENGATURAN, LAMA_PENGATURAN], [BARU_LAPORAN, LAMA_LAPORAN], [BARU_SEGMEN, LAMA_SEGMEN], [BARU_SEGMEN + "/unduh", LAMA_SEGMEN + "/unduh"]];
const rows = (role: string, ids: string[], submenus?: Record<string, string[]>) => ids.map(module_id => ({ role, module_id, ...(submenus?.[module_id] ? { submenus: submenus[module_id] } : {}) }));
const ROLES = [...SEMUA_PERAN, ADMIN_ONLINE];

beforeEach(() => { state.sub = "akun-uji"; state.profile = { role: "OWNER", is_active: true }; state.rules = []; state.policy = []; state.override = null; state.halaman = { role: "OWNER", rpc: [] }; state.cache = []; });

describe("menu: satu pintu di CRM, hilang dari Pengaturan dan Laporan", () => {
  const semua = Object.entries(TILES).flatMap(([modul, tiles]) => tiles.map(t => ({ modul, ...t })));
  it("tepat satu tile Grooming Loyalti, di modul CRM, menuju /crm/grooming-loyalti", () => {
    const hit = semua.filter(t => /grooming loyalti/i.test(t.label));
    expect(hit.map(t => [t.modul, t.href])).toEqual([["crm", BARU_PENGATURAN]]);
  });
  it("tidak ada tile Pengaturan atau Laporan yang memuat Grooming Loyalti, dan tidak ada tile menuju URL lama", () => {
    for (const modul of ["pengaturan", "laporan"]) expect(TILES[modul].filter(t => /loyalti/i.test(t.label) && /grooming/i.test(t.label)), modul).toEqual([]);
    expect(semua.filter(t => t.href && (t.href.startsWith(LAMA_PENGATURAN) || t.href.startsWith(LAMA_LAPORAN)))).toEqual([]);
  });
  it("konfigurasi loyalty (tier) tidak ikut berpindah", () => {
    expect(TILES.pengaturan.some(t => t.href === "/pengaturan/tier")).toBe(true);
  });
  it("tile dipetakan ke sub-menu LAMA (id di database tidak berganti) dan label Akses Grup jelas", () => {
    expect(submenuOfPath(BARU_PENGATURAN)?.id).toBe("pengaturan.grooming-loyalti");
    expect(submenuOfPath(BARU_LAPORAN)?.id).toBe("laporan.grooming-loyalti");
    expect(submenuLabel("pengaturan.grooming-loyalti")).toContain("pengaturan");
    expect(submenuLabel("laporan.grooming-loyalti")).toContain("laporan");
    expect(SUBMENU_ENTRIES.filter(e => e.id.endsWith(".grooming-loyalti")).map(e => `${e.id}|${e.module}`).sort()).toEqual(["laporan.grooming-loyalti|laporan", "pengaturan.grooming-loyalti|pengaturan"]);
    expect(SUBMENU_ENTRIES.some(e => e.id === "crm.grooming-loyalti")).toBe(false);
  });
  it("label tab browser untuk halaman laporan", () => {
    expect(tabLabel(BARU_PENGATURAN)).toBe("Grooming Loyalti");
    expect(tabLabel(BARU_LAPORAN)).toBe("Laporan Grooming Loyalti");
  });
});

describe("URL lama: 308 permanen ke URL baru (query ikut), berkas halaman lama sudah tidak ada", () => {
  const req = (path: string, method = "GET") => new NextRequest("https://vetos.test" + path, { method });
  it("pengaturan lama -> /crm/grooming-loyalti", async () => {
    const r = await getLamaPengaturan(req(LAMA_PENGATURAN + "?error=x%20y"));
    expect(r.status).toBe(308);
    const loc = new URL(r.headers.get("location")!);
    expect([loc.origin, loc.pathname, loc.search]).toEqual(["https://vetos.test", BARU_PENGATURAN, "?error=x%20y"]);
  });
  it("laporan lama -> /crm/grooming-loyalti/laporan dengan filter tanggal utuh", async () => {
    const r = await getLamaLaporan(req(LAMA_LAPORAN + "?dari=2026-11-01&sampai=2026-11-30&tampil=1"));
    expect(r.status).toBe(308);
    const loc = new URL(r.headers.get("location")!);
    expect([loc.pathname, loc.search]).toEqual([BARU_LAPORAN, "?dari=2026-11-01&sampai=2026-11-30&tampil=1"]);
  });
  it("HEAD sama dengan GET", async () => {
    const r = await headLamaPengaturan(req(LAMA_PENGATURAN, "HEAD"));
    expect([r.status, new URL(r.headers.get("location")!).pathname]).toEqual([308, BARU_PENGATURAN]);
  });
  it("tidak tersisa page.tsx / actions.ts di folder lama (hanya route.ts), halaman baru ada", () => {
    const app = join(process.cwd(), "src/app/(app)");
    for (const lama of ["pengaturan", "laporan"]) {
      expect(existsSync(join(app, lama, "grooming-loyalti/route.ts")), lama).toBe(true);
      expect(existsSync(join(app, lama, "grooming-loyalti/page.tsx")), lama).toBe(false);
      expect(existsSync(join(app, lama, "grooming-loyalti/actions.ts")), lama).toBe(false);
    }
    expect(existsSync(join(app, "crm/grooming-loyalti/page.tsx"))).toBe(true);
    expect(existsSync(join(app, "crm/grooming-loyalti/laporan/page.tsx"))).toBe(true);
  });
  it("tidak ada tautan keras ke URL lama di src (selain berkas pengalihan, tabel rute pindah, dan uji)", () => {
    const g = spawnSync("grep", ["-rnE", "(pengaturan|laporan)/grooming-loyalti", "src", "--include=*.ts", "--include=*.tsx", "--include=*.json"], { cwd: process.cwd(), encoding: "utf8" });
    expect(g.status === 0 || g.status === 1, "grep berjalan").toBe(true);
    const keluar = g.stdout.split("\n").filter(Boolean)
      .filter(l => !/__tests__|\.test\.|rute-pindah|\/(pengaturan|laporan)\/grooming-loyalti\/route\.ts|submenu-access\.ts/.test(l));
    expect(keluar).toEqual([]);
  }, 60_000);
});

describe("middleware: URL baru dan lama dijaga login dan hak yang sama", () => {
  const go = (path: string) => updateSession(new NextRequest("https://vetos.test" + path));
  const lolos = async (path: string) => (await go(path)).headers.get("x-middleware-next") === "1";
  const ke = async (path: string) => { const r = await go(path); const l = r.headers.get("location"); return l ? { status: r.status, path: new URL(l).pathname } : null; };

  it("tanpa sesi: 303 ke /login untuk URL baru dan lama (sama seperti rute lain)", async () => {
    state.sub = null;
    for (const p of [BARU_PENGATURAN, BARU_LAPORAN, LAMA_PENGATURAN, LAMA_LAPORAN, "/crm/promo"]) expect(await ke(p), p).toEqual({ status: 303, path: "/login" });
  });
  it.each([["OWNER", true, true], ["ADMIN", true, true], ["ADMIN_UMUM", true, true], ["DOCTOR", true, true], ["FINANCE", false, true], ["STAFF", false, false]] as const)(
    "%s (aturan bawaan): pengaturan=%s laporan=%s, URL lama sama persis", async (role, pengaturan, laporan) => {
      state.profile = { role, is_active: true };
      expect(await lolos(BARU_PENGATURAN), "baru pengaturan").toBe(pengaturan);
      expect(await lolos(LAMA_PENGATURAN), "lama pengaturan").toBe(pengaturan);
      expect(await lolos(BARU_LAPORAN), "baru laporan").toBe(laporan);
      expect(await lolos(LAMA_LAPORAN), "lama laporan").toBe(laporan);
    });
  it("Admin Online tetap ditolak di keempat URL dan dikirim ke layar impor", async () => {
    state.profile = { role: ADMIN_ONLINE, is_active: true };
    for (const p of [BARU_PENGATURAN, BARU_LAPORAN, LAMA_PENGATURAN, LAMA_LAPORAN]) expect(await ke(p), p).toEqual({ status: 303, path: "/penjualan/online/impor" });
  });
  it("modul CRM saja TIDAK membuka halaman ini (hak ikut sub-menu lama); modul pengaturan / laporan membukanya sesuai asalnya", async () => {
    state.profile = { role: "ADMIN_UMUM", is_active: true };
    state.rules = rows("ADMIN_UMUM", ["crm"]);
    expect([await lolos(BARU_PENGATURAN), await lolos(BARU_LAPORAN), await lolos("/crm/promo")]).toEqual([false, false, true]);
    state.rules = rows("ADMIN_UMUM", ["pengaturan"]);
    expect([await lolos(BARU_PENGATURAN), await lolos(BARU_LAPORAN)]).toEqual([true, false]);
    state.rules = rows("ADMIN_UMUM", ["laporan"]);
    expect([await lolos(BARU_PENGATURAN), await lolos(BARU_LAPORAN)]).toEqual([false, true]);
  });
  it("kebijakan sub-menu: hanya id lama yang membuka (aksi server POST ke URL baru melewati jaga yang sama)", async () => {
    state.profile = { role: "ADMIN_UMUM", is_active: true };
    state.rules = rows("ADMIN_UMUM", ["pengaturan"]);
    state.policy = [{ role: "ADMIN_UMUM", module_id: "pengaturan", allowed: ["pengaturan.grooming-loyalti"] }];
    expect(await lolos(BARU_PENGATURAN)).toBe(true);
    state.policy = [{ role: "ADMIN_UMUM", module_id: "pengaturan", allowed: ["pengaturan.cabang"] }];
    expect(await lolos(BARU_PENGATURAN)).toBe(false);
  });
});

describe("hak buka: URL baru == URL lama untuk SETIAP peran dan aturan Akses Grup", () => {
  const modulIds = MODULES.map(m => m.id);
  const pilihan: string[][] = [[], ...modulIds.map(m => [m]), modulIds, ["crm", "pengaturan"], ["crm", "laporan"], ["klinik", "kasir"], ["pos", "quest-staff", "pos-shift"], ["laporan", "pengaturan"], ["crm", "klinik", "laporan"]];
  const submenuSet: Record<string, string[]>[] = [
    {}, { pengaturan: ["pengaturan.grooming-loyalti"] }, { pengaturan: ["pengaturan.cabang"] }, { pengaturan: [] }, { laporan: ["laporan.grooming-loyalti"] }, { laporan: ["laporan.promo"] },
    { crm: ["crm.promo"] }, { crm: [] }, { crm: ["pengaturan.grooming-loyalti", "laporan.grooming-loyalti"] },
    { pengaturan: ["pengaturan.grooming-loyalti"], laporan: ["laporan.grooming-loyalti"], crm: ["crm.promo"] },
  ];
  const akhiran = ["", "?dari=2026-11-01&sampai=2026-11-30", "#a", "/", "/x/y", "/x?q=1"];

  it("pasangan baru/lama identik untuk semua peran x pilihan modul x v2 x kebijakan sub-menu x akhiran jalur", () => {
    let dicek = 0;
    for (const role of ROLES) for (const ids of pilihan) for (const v2 of [false, true]) for (const sm of submenuSet) {
      const aturan = rows(role, [...(v2 ? [ROLE_V2_MARKER] : []), ...ids], sm);
      for (const [baru, lama] of PASANGAN) for (const a of akhiran) {
        expect(bolehBukaPath(role, baru + a, aturan), `${role} ${ids.join("+")} v2=${v2} ${JSON.stringify(sm)} ${baru}${a}`).toBe(bolehBukaPath(role, lama + a, aturan));
        dicek++;
      }
    }
    expect(dicek).toBeGreaterThan(20000);
  });
  it("Segmen Grooming: hak buka PERSIS hak laporan (sub-menu laporan.grooming-loyalti), bukan hak pengaturan; Finance boleh, Admin Online tidak", () => {
    expect(submenuOfPath(BARU_SEGMEN)?.id).toBe("laporan.grooming-loyalti");
    expect(submenuOfPath(BARU_SEGMEN + "/unduh")?.id).toBe("laporan.grooming-loyalti");
    for (const role of ROLES) for (const ids of pilihan) for (const sm of submenuSet) {
      const aturan = rows(role, ids, sm);
      expect(bolehBukaPath(role, BARU_SEGMEN, aturan), `${role} ${ids.join("+")} ${JSON.stringify(sm)}`).toBe(bolehBukaPath(role, BARU_LAPORAN, aturan));
    }
    expect(bolehBukaPath("FINANCE", BARU_SEGMEN, [])).toBe(true);
    expect(bolehBukaPath(ADMIN_ONLINE, BARU_SEGMEN, [])).toBe(false);
  });
  it("tabel bawaan (tanpa aturan tersimpan) dipatok eksplisit", () => {
    const bawaan = (role: string) => [bolehBukaPath(role, BARU_PENGATURAN, []), bolehBukaPath(role, BARU_LAPORAN, [])];
    expect(bawaan("OWNER")).toEqual([true, true]);
    expect(bawaan("ADMIN")).toEqual([true, true]);
    expect(bawaan("ADMIN_UMUM")).toEqual([true, true]);
    expect(bawaan("FINANCE")).toEqual([false, true]); // laporan lewat modul Laporan; pengaturan tidak pernah dimiliki Finance
    expect(bawaan("STAFF")).toEqual([false, false]);
    expect(bawaan("DOCTOR")).toEqual([true, true]); // jalur terbuka; halaman pengaturan dan database yang menolak
    expect(bawaan(ADMIN_ONLINE)).toEqual([false, false]);
  });
  it("Admin Online ditolak walau diberi seluruh modul dan setiap sub-menu", () => {
    for (const [baru] of PASANGAN) for (const a of akhiran) {
      expect(bolehBukaPath(ADMIN_ONLINE, baru + a, rows(ADMIN_ONLINE, [ROLE_V2_MARKER, ...modulIds, "kasir"]))).toBe(false);
      expect(bolehBukaPath(ADMIN_ONLINE, baru + a, [])).toBe(false);
    }
  });
  it("nama aneh (huruf besar, %-encoding, garis miring ganda, titik) gagal tertutup untuk selain Owner, apa pun modulnya", () => {
    const aneh = ["/CRM/grooming-loyalti", "/crm/Grooming-Loyalti", "/crm/%67rooming-loyalti", "//crm/grooming-loyalti", "/crm//grooming-loyalti/laporan", "/crm/grooming-loyalti/%6Caporan", "/crm/grooming-loyalti%2Flaporan"];
    for (const role of ["ADMIN", "ADMIN_UMUM", "FINANCE", "STAFF", "DOCTOR"]) for (const p of aneh) {
      for (const aturan of [[], rows(role, ["crm"]), rows(role, [ROLE_V2_MARKER, ...modulIds]), rows(role, modulIds)]) expect(bolehBukaPath(role, p, aturan), `${role} ${p}`).toBe(false);
    }
    for (const p of aneh) expect(bolehBukaPath("OWNER", p, [])).toBe(true);
  });
  it("rute CRM lain tidak terpengaruh (awalan hanya cocok pada batas segmen)", () => {
    for (const p of ["/crm/grooming-loyaltix", "/crm/grooming", "/crm/promo", "/crm/pelanggan/abc", "/crm/komplain"]) expect(jalurHakLama(p), p).toBeNull();
    expect(bolehBukaPath("ADMIN_UMUM", "/crm/promo", rows("ADMIN_UMUM", ["crm"]))).toBe(true);
    expect(bolehBukaPath("ADMIN_UMUM", "/crm/grooming-loyaltix", rows("ADMIN_UMUM", ["crm"]))).toBe(true); // bukan rute pindahan; aturan CRM biasa (halamannya 404)
    expect(bolehBukaPath("STAFF", "/crm/komplain", [])).toBe(true);
  });
  it("tabel rute pindah: awalan terpanjang lebih dulu, padanan lama benar", () => {
    // Laporan Bahan Operasional Medis (20 Des 2026) menambah satu baris: hak buka = hak laporan Penjualan di Bawah Modal.
    // Pipeline Follow-up (9 Des 2026) menambah satu baris di depan: hak buka = hak halaman Follow up pelanggan (lihat followup-pipeline-guard.test.ts).
    expect(RUTE_PINDAH.map(r => [r.baru, r.lama])).toEqual([["/klinik/bahan-operasional", "/klinik/rekam-medis"], ["/laporan/bahan-operasional-medis", "/laporan/jual-bawah-modal"], ["/crm/pipeline-follow-up", "/crm/follow-up"], [BARU_SEGMEN, LAMA_SEGMEN], [BARU_LAPORAN, LAMA_LAPORAN], [BARU_PENGATURAN, LAMA_PENGATURAN]]);
    expect(jalurHakLama(BARU_SEGMEN + "/unduh?format=xlsx")).toBe(LAMA_SEGMEN + "/unduh?format=xlsx");
    expect(jalurHakLama(BARU_LAPORAN + "?dari=1")).toBe(LAMA_LAPORAN + "?dari=1");
    expect(jalurHakLama(BARU_PENGATURAN + "/")).toBe(LAMA_PENGATURAN + "/");
    expect(resolveSubmenu("crm", BARU_PENGATURAN)).toEqual({ kind: "unmapped" });
    expect(Object.keys(MODULE_PATHS)).toContain("crm");
    expect(modulDiizinkan("FINANCE", [])).not.toContain("crm");
  });
});

describe("halaman pengaturan: gerbang peran sama seperti sebelum pindah, dan semua tautan/revalidasi menunjuk URL baru", () => {
  const buka = async (role: string | null) => {
    state.halaman = { role, rpc: [] };
    try { await PengaturanPage({ searchParams: Promise.resolve({}) }); return "tampil"; } catch (e) { return (e as { url?: string }).url ?? String(e); }
  };
  it.each([["OWNER", "tampil"], ["ADMIN", "tampil"], ["ADMIN_UMUM", "tampil"], ["FINANCE", "/crm"], ["STAFF", "/crm"], ["DOCTOR", "/crm"], [ADMIN_ONLINE, "/crm"], [null, "/crm"]] as const)("%s -> %s", async (role, hasil) => {
    expect(await buka(role)).toBe(hasil);
    expect(state.halaman.rpc).toEqual(hasil === "tampil" ? ["loyalti_grooming_baca_setting"] : []);
  });
  it("sumber halaman: tidak lagi menaut ke /pengaturan; tab Pengaturan/Laporan menaut ke URL CRM", () => {
    const src = readFileSync(join(process.cwd(), "src/app/(app)/crm/grooming-loyalti/page.tsx"), "utf8");
    expect(src).not.toMatch(/["'`]\/pengaturan["'`/]/);
    const tab = readFileSync(join(process.cwd(), "src/app/(app)/crm/grooming-loyalti/GroomingLoyaltiTab.tsx"), "utf8");
    expect(tab).toContain(BARU_PENGATURAN); expect(tab).toContain(BARU_LAPORAN);
    const lap = readFileSync(join(process.cwd(), "src/app/(app)/crm/grooming-loyalti/laporan/page.tsx"), "utf8");
    expect(lap).toContain('kembali={{ href: "/crm"'); expect(lap).not.toMatch(/["'`]\/laporan["'`]/);
  });
  it.each([["OWNER", true], ["ADMIN", true], ["ADMIN_UMUM", true], ["FINANCE", false], ["STAFF", false], ["DOCTOR", false], [ADMIN_ONLINE, false], [null, false]] as const)(
    "halaman laporan: tab Pengaturan untuk %s = %s (hanya yang lolos gerbang pengaturan); laporan sendiri dijaga RPC", async (role, tampil) => {
      state.halaman = { role, rpc: [] };
      const el = await LaporanPage({ searchParams: Promise.resolve({}) }) as ReactElement<{ aksi: ReactElement<{ bolehPengaturan: boolean; aktif: string }>; kembali: { href: string } }>;
      expect(el.props.aksi.props.bolehPengaturan).toBe(tampil);
      expect(el.props.aksi.props.aktif).toBe("laporan");
      expect(el.props.kembali.href).toBe("/crm");
      expect(state.halaman.rpc).toEqual([]); // membuka laporan tanpa menekan Tampilkan tidak menarik data
    });
  it("tab: Pengaturan hanya bila diizinkan; Laporan selalu; tautan ke URL CRM; tab aktif ditandai", () => {
    const penuh = renderToStaticMarkup(GroomingLoyaltiTab({ aktif: "laporan", bolehPengaturan: true }));
    expect(penuh).toContain(`href="${BARU_PENGATURAN}"`); expect(penuh).toContain(`href="${BARU_LAPORAN}"`);
    expect(penuh).toMatch(/href="\/crm\/grooming-loyalti\/laporan"[^>]*aria-selected="true"|aria-selected="true"[^>]*href="\/crm\/grooming-loyalti\/laporan"/);
    const ringkas = renderToStaticMarkup(GroomingLoyaltiTab({ aktif: "laporan", bolehPengaturan: false }));
    expect(ringkas).not.toContain(`href="${BARU_PENGATURAN}"`); expect(ringkas).toContain(`href="${BARU_LAPORAN}"`);
  });
  it("aksi simpan: revalidatePath dan redirect ke URL pengaturan baru; RPC tidak berubah", async () => {
    const f = new FormData();
    f.set("kunci", "kunci-uji-0001"); f.set("ambang", "6"); f.set("kedaluwarsa_hari", "180"); f.set("tanggal_mulai", "2026-12-04"); f.set("nilai_min_stempel", "20000");
    f.append("item_hitung", "11111111-1111-4111-8111-111111111111"); f.append("item_gratis", "11111111-1111-4111-8111-111111111111"); f.set("aktif", "on");
    let url = ""; try { await simpanGroomingLoyalti(f); } catch (e) { url = (e as { url: string }).url; }
    expect(state.halaman.rpc).toEqual(["loyalti_grooming_simpan"]);
    expect(state.cache).toEqual([BARU_PENGATURAN]);
    expect(url).toBe(`${BARU_PENGATURAN}?success=1`);
  });
  it("aksi sinkron: revalidatePath dan redirect ke URL laporan baru; RPC tidak berubah", async () => {
    const f = new FormData(); f.set("dari", "2026-11-01"); f.set("sampai", "2026-11-30");
    let url = ""; try { await sinkronkanGroomingLoyalti(f); } catch (e) { url = (e as { url: string }).url; }
    expect(state.halaman.rpc[0]).toBe("loyalti_grooming_sinkron_massal");
    expect(state.cache).toEqual([BARU_LAPORAN]);
    expect(url).toBe(`${BARU_LAPORAN}?dari=2026-11-01&sampai=2026-11-30&tampil=1&sinkron=0`);
  });
});
