import { describe, expect, it, vi } from "vitest";
import { bacaFilterMarketing } from "../marketing-dashboard";
import { muatBlokUnduh, muatDashboardMarketing, muatKartuFollowUpTersaring } from "../marketing-dashboard-server";
import { CAB, hasilMentah, pelangganMentah, promoMentah, terlarisMentah } from "./fixtures/marketing-mentah";

type Opsi = { role?: string; boleh?: boolean; galat?: Record<string, { code?: string; message?: string }>; cabang?: { id: string; name: string }[]; ringkas?: number };
function klien(o: Opsi = {}) {
  const rpc = vi.fn(async (nama: string, args?: Record<string, unknown>) => {
    if (o.galat?.[nama]) return { data: null, error: o.galat[nama] };
    switch (nama) {
      case "marketing_followup_allowed": return { data: o.boleh ?? true, error: null };
      case "get_my_submenu_policy": return { data: [], error: null };
      case "marketing_dashboard_pelanggan": return { data: pelangganMentah({ dari: args?.p_dari, sampai: args?.p_sampai }), error: null };
      case "marketing_dashboard_promo": return { data: promoMentah(), error: null };
      case "marketing_dashboard_terlaris": return { data: terlarisMentah(), error: null };
      case "marketing_dashboard_hasil_followup": return { data: hasilMentah(), error: null };
      case "marketing_followup_ringkas": return { data: { lama: 1, grooming: 2, hari_ini: 3 }, error: null };
      case "marketing_followup_daftar": return { data: { total: o.ringkas ?? 7 }, error: null };
      default: return { data: null, error: { code: "42883" } };
    }
  });
  const role = o.role ?? "OWNER";
  return {
    rpc,
    auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) },
    from(tabel: string) {
      const q: Record<string, unknown> = {
        select: () => q, eq: () => q, order: () => q,
        maybeSingle: async () => ({ data: { role, is_active: true }, error: null }),
        then: (res: (v: unknown) => unknown) => Promise.resolve({ data: tabel === "branches" ? (o.cabang ?? [{ id: CAB, name: "Kamo Ciawi" }]) : [], error: null }).then(res),
      };
      return q;
    },
  };
}
const F = (sp: Record<string, string> = {}) => bacaFilterMarketing(sp);
const rpcNama = (c: ReturnType<typeof klien>) => c.rpc.mock.calls.map((x) => x[0] as string);

describe("muatDashboardMarketing", () => {
  it("Admin Online: tidak membaca database sama sekali (tampil=false)", async () => {
    const c = klien({ role: "ADMIN_ONLINE" });
    const d = await muatDashboardMarketing(c, "ADMIN_ONLINE", F(), "2026-11-30");
    expect(d.tampil).toBe(false);
    expect(c.rpc).not.toHaveBeenCalled();
    expect(d.pelanggan).toBeNull(); expect(d.hasil).toBeNull(); expect(d.promo).toBeNull();
  });
  it("tanpa peran atau tanpa klien: tidak tampil", async () => {
    expect((await muatDashboardMarketing(klien(), null, F(), "2026-11-30")).tampil).toBe(false);
    expect((await muatDashboardMarketing({}, "OWNER", F(), "2026-11-30")).tampil).toBe(false);
  });
  it("Owner: satu panggilan per blok untuk periode dan pembandingnya, tanpa penarikan baris", async () => {
    const c = klien();
    const d = await muatDashboardMarketing(c, "OWNER", F(), "2026-11-30");
    expect(d.tampil).toBe(true); expect(d.lihatUang).toBe(true); expect(d.aksesFollowUp).toBe(true);
    const n = rpcNama(c);
    expect(n.filter((x) => x === "marketing_dashboard_pelanggan")).toHaveLength(2);
    expect(n.filter((x) => x === "marketing_dashboard_promo")).toHaveLength(2);
    expect(n.filter((x) => x === "marketing_dashboard_hasil_followup")).toHaveLength(2);
    expect(n.filter((x) => x === "marketing_dashboard_terlaris")).toHaveLength(1);
    const p = c.rpc.mock.calls.find((x) => x[0] === "marketing_dashboard_pelanggan" && (x[1] as { p_dari: string }).p_dari === "2026-11-01")![1] as Record<string, unknown>;
    expect(p).toMatchObject({ p_dari: "2026-11-01", p_sampai: "2026-11-30", p_cabang: null, p_tidur: 90, p_detail: null, p_limit: 0, p_hari_ini: "2026-11-30" });
  });
  it("cabang valid diteruskan; cabang yang tidak ada di daftar dibuang (tidak dikirim ke database)", async () => {
    const c = klien();
    const d = await muatDashboardMarketing(c, "OWNER", F({ rc: CAB }), "2026-11-30");
    expect(d.filter.cabang).toBe(CAB);
    expect((c.rpc.mock.calls.find((x) => x[0] === "marketing_dashboard_terlaris")![1] as { p_cabang: string }).p_cabang).toBe(CAB);
    const c2 = klien();
    const d2 = await muatDashboardMarketing(c2, "OWNER", F({ rc: "22222222-2222-4222-8222-222222222222" }), "2026-11-30");
    expect(d2.filter.cabang).toBe("");
    expect((c2.rpc.mock.calls.find((x) => x[0] === "marketing_dashboard_terlaris")![1] as { p_cabang: null }).p_cabang).toBeNull();
  });
  it("jendela dan ambang diteruskan; rincian menaikkan batas hanya untuk periode utama", async () => {
    const c = klien();
    await muatDashboardMarketing(c, "OWNER", F({ tidur: "180", n: "30", rinci: "tidur" }), "2026-11-30");
    const pel = c.rpc.mock.calls.filter((x) => x[0] === "marketing_dashboard_pelanggan").map((x) => x[1] as Record<string, unknown>);
    expect(pel.map((a) => a.p_tidur)).toEqual([180, 180]);
    expect(pel.filter((a) => a.p_detail === "tidur")).toHaveLength(1);
    expect(pel.filter((a) => a.p_limit === 200)).toHaveLength(1);
    const h = c.rpc.mock.calls.filter((x) => x[0] === "marketing_dashboard_hasil_followup").map((x) => x[1] as Record<string, unknown>);
    expect(h.every((a) => a.p_hari === 30)).toBe(true);
  });
  it("tanpa akses Follow up pelanggan: blok Hasil tidak dibaca dan tidak tampil", async () => {
    const c = klien({ role: "FINANCE", boleh: false });
    const d = await muatDashboardMarketing(c, "FINANCE", F(), "2026-11-30");
    expect(d.tampil).toBe(true);
    expect(d.aksesFollowUp).toBe(false);
    expect(d.hasil).toBeNull();
    expect(rpcNama(c)).not.toContain("marketing_dashboard_hasil_followup");
  });
  it("peran tanpa uang (STAFF): lihatUang=false", async () => {
    const d = await muatDashboardMarketing(klien({ role: "STAFF", boleh: false }), "STAFF", F(), "2026-11-30");
    expect(d.lihatUang).toBe(false);
  });
  it("galat satu blok tidak menjatuhkan blok lain; timeout 57014 = pesan ramah", async () => {
    const c = klien({ galat: { marketing_dashboard_promo: { code: "57014", message: "statement timeout" } } });
    const d = await muatDashboardMarketing(c, "OWNER", F(), "2026-11-30");
    expect(d.promo).toMatchObject({ galat: expect.stringMatching(/terlalu lama/) });
    expect(d.pelanggan && d.pelanggan.galat === undefined).toBe(true);
    expect(d.terlaris.galat).toBeUndefined();
  });
  it("galat periode pembanding: blok tetap tampil, sebelum = null", async () => {
    const c = klien();
    const asli = c.rpc.getMockImplementation()!;
    c.rpc.mockImplementation(async (nama: string, args?: Record<string, unknown>) =>
      nama === "marketing_dashboard_pelanggan" && args?.p_dari === "2026-10-01" ? { data: null, error: { code: "57014" } } : asli(nama, args));
    const d = await muatDashboardMarketing(c, "OWNER", F(), "2026-11-30");
    expect(d.pelanggan).toMatchObject({ sebelum: null });
  });
  it("fungsi belum terpasang: blok null (halaman tetap hidup), terlaris menjadi pesan", async () => {
    const c = klien({ galat: { marketing_dashboard_pelanggan: { code: "42883", message: "function marketing_dashboard_pelanggan does not exist" } } });
    const d = await muatDashboardMarketing(c, "OWNER", F(), "2026-11-30");
    expect(d.pelanggan).toBeNull();
  });
});

describe("muatBlokUnduh", () => {
  it("promo/terlaris/hasil: satu panggilan batas besar, tanpa pembanding", async () => {
    const c = klien();
    await muatBlokUnduh(c, "promo", F(), "2026-11-30");
    await muatBlokUnduh(c, "terlaris", F({ bagian: "Klinik" }), "2026-11-30");
    await muatBlokUnduh(c, "hasil", F({ n: "7" }), "2026-11-30");
    const a = Object.fromEntries(c.rpc.mock.calls.map((x) => [x[0] as string, x[1] as Record<string, unknown>]));
    expect(a.marketing_dashboard_promo.p_limit).toBe(5000);
    expect(a.marketing_dashboard_terlaris).toMatchObject({ p_bagian: "semua", p_limit: 5000 });
    expect(a.marketing_dashboard_hasil_followup).toMatchObject({ p_limit: 5000, p_hari: 7 });
    expect(c.rpc).toHaveBeenCalledTimes(3);
  });
  it("pelanggan: empat rincian (aktif, baru, lama, tidur)", async () => {
    const c = klien();
    const h = await muatBlokUnduh(c, "pelanggan", F({ tidur: "60" }), "2026-11-30");
    expect(c.rpc.mock.calls.map((x) => (x[1] as { p_detail: string }).p_detail)).toEqual(["aktif", "baru", "lama", "tidur"]);
    expect(h.galat).toBeUndefined();
  });
  it("galat database -> pesan, bukan lemparan", async () => {
    const c = klien({ galat: { marketing_dashboard_promo: { code: "57014" } } });
    expect(await muatBlokUnduh(c, "promo", F(), "2026-11-30")).toMatchObject({ galat: expect.stringMatching(/terlalu lama/) });
  });
});

describe("muatKartuFollowUpTersaring", () => {
  it("bawaan (tanpa cabang, 90) memakai kartu lama; selain itu memanggil daftar per tab dengan cabang dan hari", async () => {
    const c = klien({ ringkas: 12 });
    const lama = await muatKartuFollowUpTersaring(c, { cabang: "", hari: 90 });
    expect(rpcNama(c)).toContain("marketing_followup_ringkas");
    expect(rpcNama(c)).not.toContain("marketing_followup_daftar");
    expect(lama).toEqual({ lama: 1, grooming: 2, hariIni: 3 });
    const c2 = klien({ ringkas: 12 });
    const k = await muatKartuFollowUpTersaring(c2, { cabang: CAB, hari: 180 });
    expect(k).toEqual({ lama: 12, grooming: 12, hariIni: 12 });
    const dipanggil = c2.rpc.mock.calls.filter((x) => x[0] === "marketing_followup_daftar").map((x) => x[1] as Record<string, unknown>);
    expect(dipanggil).toHaveLength(3);
    expect(dipanggil.every((a) => a.p_cabang === CAB && a.p_status === "belum" && a.p_limit === 0)).toBe(true);
    expect(dipanggil.find((a) => a.p_tab === "lama")!.p_hari).toBe(180);
    expect(dipanggil.find((a) => a.p_tab === "grooming")!.p_hari).toBe(90);
  });
  it("tanpa akses: null; galat: kartu galat", async () => {
    expect(await muatKartuFollowUpTersaring(klien({ role: "STAFF", boleh: false }), { cabang: CAB, hari: 60 })).toBeNull();
    const k = await muatKartuFollowUpTersaring(klien({ galat: { marketing_followup_daftar: { code: "XX000" } } }), { cabang: CAB, hari: 60 });
    expect(k).toMatchObject({ galat: expect.any(String) });
  });
});
