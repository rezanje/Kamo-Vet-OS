import ExcelJS from "exceljs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cakupanKosong, mentah } from "@/lib/__tests__/fixtures/ringkasan-mentah";

const CAB = "11111111-1111-4111-8111-111111111111";
const CAB2 = "22222222-2222-4222-8222-222222222222";

type Rpc = { nama: string; args: Record<string, unknown> };
const sesi = vi.hoisted(() => ({
  user: { id: "u1" } as { id: string } | null, role: "OWNER" as string | null, profilError: null as unknown,
  cabang: [] as { id: string; name: string }[], rpc: [] as Rpc[], rpcHasil: null as null | ((a: Record<string, unknown>) => { data: unknown; error: unknown }),
  profilDibaca: 0,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: sesi.user }, error: null }) },
    from: (tabel: string) => {
      const q: Record<string, unknown> = {};
      q.select = () => q; q.eq = () => q;
      q.order = async () => ({ data: sesi.cabang, error: null });
      q.maybeSingle = async () => { sesi.profilDibaca++; return { data: sesi.role ? { role: sesi.role } : null, error: sesi.profilError }; };
      void tabel;
      return q;
    },
    rpc: async (nama: string, args: Record<string, unknown>) => { sesi.rpc.push({ nama, args }); return sesi.rpcHasil ? sesi.rpcHasil(args) : { data: mentah(), error: null }; },
  }),
}));

import { GET } from "./route";

const minta = (q = "") => GET(new Request(`https://kamo.test/api/dashboard/ringkasan-unduh${q}`));
async function buku(res: Response) {
  const b = new ExcelJS.Workbook();
  await b.xlsx.load(Buffer.from(await res.arrayBuffer()) as never);
  return b;
}

// Tanggal dipatok tengah bulan: pada tanggal 1 "bulan ini" hanya satu hari (nama berkas tanpa "-sd-"), tes jadi bergantung kalender.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-20T05:00:00Z"));
  sesi.user = { id: "u1" }; sesi.role = "OWNER"; sesi.profilError = null; sesi.rpc = []; sesi.rpcHasil = null; sesi.profilDibaca = 0;
  sesi.cabang = [{ id: CAB, name: "Kamo Ciawi" }, { id: CAB2, name: "Kamo Cimanggu" }];
});

afterEach(() => { vi.useRealTimers(); });

describe("GET /api/dashboard/ringkasan-unduh", () => {
  it.each(["OWNER", "ADMIN", "ADMIN_UMUM", "FINANCE"])("%s boleh: berkas xlsx dengan nama dan header unduhan", async (role) => {
    sesi.role = role;
    const res = await minta("?rp=bulan-ini");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(res.headers.get("Content-Disposition")).toMatch(/^attachment; filename="Ringkasan-Dashboard_\d{4}-\d{2}-\d{2}-sd-\d{4}-\d{2}-\d{2}_Semua-cabang\.xlsx"$/);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    const b = await buku(res);
    expect(b.worksheets.map((s) => s.name)).toEqual(["Ringkasan", "5 Pelanggan Teratas", "Definisi"]);
  });

  it.each(["ADMIN_ONLINE", "DOCTOR", "STAFF", "", "owner_palsu"])("peran %s ditolak 403 TANPA membaca database ringkasan", async (role) => {
    sesi.role = role || null;
    const res = await minta("?rp=bulan-ini");
    expect(res.status).toBe(role ? 403 : 503);
    expect(res.headers.get("Content-Type")).toContain("application/json");
    expect(sesi.rpc).toHaveLength(0);
    if (role) expect(((await res.json()) as { error: string }).error).toContain("Owner, Admin, Admin Umum, dan Finance");
  });

  it("tanpa sesi = 401 dan tidak membaca apa pun; profil tak terbaca = 503 (gagal tertutup)", async () => {
    sesi.user = null;
    expect((await minta()).status).toBe(401);
    expect(sesi.profilDibaca).toBe(0);
    sesi.user = { id: "u1" }; sesi.profilError = { message: "x" };
    expect((await minta()).status).toBe(503);
    expect(sesi.rpc).toHaveLength(0);
  });

  it("periode dan cabang dari URL dibaca ulang di server lewat fungsi database (bukan angka dari klien) dan terbawa ke berkas", async () => {
    sesi.rpcHasil = ({ p_cabang }) => ({ data: mentah({ cabang: p_cabang, trx: 777, omzet: 9_999_999 }), error: null });
    const res = await minta(`?rp=7-hari&rc=${CAB}&trx=1&omzet=2&angka=3`);
    expect(res.status).toBe(200);
    expect(sesi.rpc.length).toBe(3);
    expect(sesi.rpc.every((r) => r.nama === "dashboard_ringkasan_transaksi" && r.args.p_cabang === CAB)).toBe(true);
    expect(res.headers.get("Content-Disposition")).toContain("_Kamo-Ciawi.xlsx");
    const s = (await buku(res)).getWorksheet("Ringkasan")!;
    let omzet: unknown; let cabang: unknown; let periode: unknown;
    s.eachRow((r) => { const a = r.getCell(1).value; if (a === "Omzet" && omzet === undefined) omzet = r.getCell(2).value; if (a === "Cabang") cabang = r.getCell(2).value; if (a === "Periode") periode = r.getCell(2).value; });
    expect(omzet).toBe(9_999_999); // dari database, bukan dari parameter klien
    expect(cabang).toBe("Kamo Ciawi");
    expect(String(periode)).toContain("7 hari terakhir");
  });

  it("cabang asing / bukan uuid / periode ngawur jatuh ke Semua cabang dan Bulan ini", async () => {
    const res = await minta("?rp=tahun-depan&rc=bukan-uuid");
    expect(res.headers.get("Content-Disposition")).toContain("_Semua-cabang.xlsx");
    expect(sesi.rpc.every((r) => r.args.p_cabang === null)).toBe(true);
    const asing = await minta("?rc=33333333-3333-4333-8333-333333333333");
    expect(asing.headers.get("Content-Disposition")).toContain("_Semua-cabang.xlsx");
  });

  it("semua=1: filter cabang diabaikan, periode dipakai, satu panggilan per cabang aktif, lembar Per Cabang, nama berkas Per-cabang", async () => {
    sesi.rpcHasil = ({ p_cabang }) => ({ data: p_cabang === CAB ? mentah({ trx: 10, omzet: 1_100_000 }) : p_cabang === CAB2 ? mentah({ trx: 8, omzet: 1_200_000 }) : mentah(), error: null });
    const res = await minta(`?rp=bulan-lalu&rc=${CAB}&semua=1`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Disposition")).toMatch(/_Per-cabang\.xlsx"$/);
    const dipakai = sesi.rpc.filter((r) => r.args.p_cabang !== null).map((r) => r.args.p_cabang);
    expect(dipakai.sort()).toEqual([CAB, CAB2]);
    const periodeCabang = new Set(sesi.rpc.filter((r) => r.args.p_cabang !== null).map((r) => `${r.args.p_dari}|${r.args.p_sampai}`));
    expect(periodeCabang.size).toBe(1);
    const b = await buku(res);
    expect(b.worksheets.map((s) => s.name)).toEqual(["Ringkasan", "Per Cabang", "5 Pelanggan Teratas", "Definisi"]);
    const pc = b.getWorksheet("Per Cabang")!;
    const nama: unknown[] = []; pc.eachRow((r, n) => { if (n > 1 && r.getCell(2).value !== null) nama.push(r.getCell(1).value); });
    expect(nama.slice(0, 2)).toEqual(["Kamo Ciawi", "Kamo Cimanggu"]);
    expect(nama.at(-1)).toBe("TOTAL SEMUA CABANG");
  });

  it("semua=1 bukan '1' tidak mengaktifkan mode semua cabang", async () => {
    const res = await minta("?semua=true");
    expect(res.headers.get("Content-Disposition")).toContain("_Semua-cabang.xlsx");
    expect(sesi.rpc.length).toBe(3);
  });

  it("peran ditolak pada semua=1 juga 403 tanpa panggilan database", async () => {
    sesi.role = "STAFF";
    expect((await minta("?semua=1")).status).toBe(403);
    expect(sesi.rpc).toHaveLength(0);
  });

  it("galat database: pesan biasa (tanpa detail teknis), status 500, bukan berkas", async () => {
    sesi.rpcHasil = () => ({ data: null, error: { message: "relation x secret_detail", code: "XX000" } });
    const res = await minta();
    expect(res.status).toBe(500);
    const j = (await res.json()) as { error: string };
    expect(j.error).toBe("Ringkasan transaksi belum dapat dihitung. Coba muat ulang halaman.");
    expect(JSON.stringify(j)).not.toContain("secret_detail");
  });

  it("timeout (57014) memberi saran periode lebih pendek; pada semua=1 satu cabang gagal = tidak ada berkas", async () => {
    sesi.rpcHasil = () => ({ data: null, error: { message: "canceling", code: "57014" } });
    const a = await minta();
    expect(a.status).toBe(500);
    expect(((await a.json()) as { error: string }).error).toContain("periode yang lebih pendek");

    sesi.rpcHasil = ({ p_cabang }) => (p_cabang === CAB2 ? { data: null, error: { message: "gagal", code: "XX000" } } : { data: mentah(), error: null });
    const b = await minta("?semua=1");
    expect(b.status).toBe(500);
    expect(b.headers.get("Content-Type")).toContain("application/json");
    expect(((await b.json()) as { error: string }).error).toBe("Ringkasan per cabang belum dapat dihitung. Coba lagi sebentar lagi.");
  });

  it("fungsi database belum terpasang: 503 dengan pesan biasa", async () => {
    sesi.rpcHasil = () => ({ data: null, error: { message: "Could not find the function public.dashboard_ringkasan_transaksi", code: "PGRST202" } });
    const res = await minta();
    expect(res.status).toBe(503);
  });

  it("data lengkap Petshop/Klinik tidak hilang: nama pelanggan berawalan rumus aman di berkas yang diunduh", async () => {
    sesi.rpcHasil = () => ({ data: mentah({ top: [{ customer_id: "c1", nama: "=1+1", trx: 1, omzet: 5 }], bagian: { Petshop: cakupanKosong(), Klinik: cakupanKosong() } }), error: null });
    const s = (await buku(await minta())).getWorksheet("5 Pelanggan Teratas")!;
    expect(s.getRow(2).getCell(3).value).toBe("'=1+1");
  });
});
