import ExcelJS from "exceljs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CAB, hasilMentah, pelangganMentah, promoMentah, terlarisMentah } from "@/lib/__tests__/fixtures/marketing-mentah";

const sesi = vi.hoisted(() => ({
  user: { id: "u1" } as { id: string } | null, role: "OWNER" as string | null, boleh: true, profilError: null as unknown,
  rpc: [] as { nama: string; args: Record<string, unknown> }[], galat: {} as Record<string, { code?: string }>,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: sesi.user }, error: null }) },
    from: (tabel: string) => {
      const q: Record<string, unknown> = { select: () => q, eq: () => q, order: () => q };
      q.maybeSingle = async () => (tabel === "branches" ? { data: { id: CAB, name: "Kamo Ciawi" }, error: null } : { data: sesi.role ? { role: sesi.role, is_active: true } : null, error: sesi.profilError });
      q.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(res);
      return q;
    },
    rpc: async (nama: string, args: Record<string, unknown>) => {
      sesi.rpc.push({ nama, args });
      if (sesi.galat[nama]) return { data: null, error: sesi.galat[nama] };
      switch (nama) {
        case "marketing_followup_allowed": return { data: sesi.boleh, error: null };
        case "get_my_submenu_policy": return { data: [], error: null };
        case "marketing_dashboard_pelanggan": return { data: pelangganMentah({ detail_jenis: args.p_detail, detail_total: 0 }), error: null };
        case "marketing_dashboard_promo": return { data: promoMentah(), error: null };
        case "marketing_dashboard_terlaris": return { data: terlarisMentah(), error: null };
        case "marketing_dashboard_hasil_followup": return { data: hasilMentah(), error: null };
        default: return { data: null, error: { code: "42883" } };
      }
    },
  }),
}));

import { GET } from "./route";

const minta = (q = "") => GET(new Request(`https://kamo.test/api/dashboard/marketing-unduh${q}`));
async function buku(res: Response) { const b = new ExcelJS.Workbook(); await b.xlsx.load(Buffer.from(await res.arrayBuffer()) as never); return b; }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-20T05:00:00Z"));
  sesi.user = { id: "u1" }; sesi.role = "OWNER"; sesi.boleh = true; sesi.profilError = null; sesi.rpc = []; sesi.galat = {};
});

describe("GET /api/dashboard/marketing-unduh", () => {
  it.each([["promo", ["Ringkasan", "Promo", "Voucher", "Kampanye", "Definisi"]], ["terlaris", ["Ringkasan", "Semua", "Petshop", "Klinik", "Definisi"]],
    ["hasil", ["Funnel", "Funnel Klinik", "Detail Kontak", "Detail Klinik", "Definisi"]]])("Owner: blok %s -> xlsx dengan sheet yang benar dan header unduhan", async (blok, sheet) => {
    const res = await minta(`?blok=${blok}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(res.headers.get("Content-Disposition")).toMatch(/^attachment; filename="Marketing-[A-Za-z-]+_\d{4}-\d{2}-\d{2}-sd-\d{4}-\d{2}-\d{2}_Semua-cabang\.xlsx"$/);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect((await buku(res)).worksheets.map((s) => s.name)).toEqual(sheet);
  });
  it("pelanggan: sheet rincian aktif/baru/lama/tidur", async () => {
    const res = await minta("?blok=pelanggan&tidur=60");
    expect(res.status).toBe(200);
    const nama = (await buku(res)).worksheets.map((s) => s.name);
    expect(nama).toEqual(["Ringkasan", "Tren", "Aktif", "Baru", "Lama", "Tidur", "Definisi"]);
  });
  it("cabang valid dipakai dan tertera di nama berkas", async () => {
    const res = await minta(`?blok=promo&rc=${CAB}`);
    expect(res.headers.get("Content-Disposition")).toContain("Kamo-Ciawi");
    expect(sesi.rpc[0].args.p_cabang).toBe(CAB);
  });
  it("tanpa sesi 401; profil tak terbaca 503; Admin Online 403 sebelum database dibaca", async () => {
    sesi.user = null;
    expect((await minta("?blok=promo")).status).toBe(401);
    sesi.user = { id: "u1" }; sesi.role = null;
    expect((await minta("?blok=promo")).status).toBe(503);
    sesi.role = "ADMIN_ONLINE";
    for (const b of ["promo", "pelanggan", "terlaris", "hasil"]) expect((await minta(`?blok=${b}`)).status).toBe(403);
    expect(sesi.rpc).toEqual([]);
  });
  it("blok tidak dikenal 400", async () => {
    expect((await minta("?blok=semua")).status).toBe(400);
    expect((await minta("")).status).toBe(400);
  });
  it("blok hasil: peran tanpa akses Follow up pelanggan 403; blok lain tetap boleh", async () => {
    sesi.role = "FINANCE"; sesi.boleh = false;
    expect((await minta("?blok=hasil")).status).toBe(403);
    expect(sesi.rpc.map((r) => r.nama)).not.toContain("marketing_dashboard_hasil_followup");
    expect((await minta("?blok=promo")).status).toBe(200);
  });
  it("peran tanpa uang (STAFF): berkas tanpa kolom rupiah", async () => {
    sesi.role = "STAFF";
    const res = await minta("?blok=promo");
    expect(res.status).toBe(200);
    const b = await buku(res);
    let teks = "";
    b.eachSheet((s) => s.eachRow((r) => r.eachCell((c) => { teks += `${c.value}\n`; })));
    expect(teks).not.toMatch(/\(Rp\)/);
  });
  it("galat database -> JSON galat 500 dengan pesan ramah (tanpa detail internal)", async () => {
    sesi.galat = { marketing_dashboard_promo: { code: "57014" } };
    const res = await minta("?blok=promo");
    expect(res.status).toBe(500);
    expect((await res.json()).error).toMatch(/terlalu lama/);
  });
});
