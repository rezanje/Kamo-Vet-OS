// Nomor WA per cabang (14 Des 2026): klien OpenWA + aksi layar "Nomor WA" (sambung/scan, cek, putuskan, aktif).
// Jaringan & database dipalsukan; tidak ada server WA sungguhan.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  senders: [] as Record<string, unknown>[],
  branches: [
    { id: "11111111-1111-4111-8111-111111111111", code: "KLN-SBY", is_active: true },
    { id: "22222222-2222-4222-8222-222222222222", code: "TUTUP", is_active: false },
  ] as Record<string, unknown>[],
}));

vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT ${url}`); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/master-guard", () => ({
  assertRole: async () => {
    function query(table: string) {
      const rows = () => (table === "wa_senders" ? db.senders : db.branches);
      const filters: ((r: Record<string, unknown>) => boolean)[] = [];
      let aksi: { jenis: "update"; isi: Record<string, unknown> } | null = null;
      const q = {
        select: () => q,
        eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return aksi ? jalankan() : q; },
        is: (k: string, v: unknown) => { filters.push((r) => (r[k] ?? null) === v); return q; },
        maybeSingle: async () => ({ data: rows().filter((r) => filters.every((f) => f(r)))[0] ?? null, error: null }),
        update: (isi: Record<string, unknown>) => { aksi = { jenis: "update", isi }; return q; },
        insert: async (isi: Record<string, unknown>) => { db.senders.push({ id: `row-${db.senders.length + 1}`, is_active: true, ...isi }); return { error: null }; },
      };
      const jalankan = async () => {
        for (const r of rows().filter((x) => filters.every((f) => f(x)))) Object.assign(r, aksi!.isi);
        return { error: null };
      };
      return q;
    }
    return { from: query, auth: { getUser: async () => ({ data: { user: { id: "admin-1" } } }) } };
  },
}));

import { labelStatusSesi, namaSesiBaru, openWa } from "../openwa";
import { aturAktifNomor, cekNomor, putuskanNomor, sambungkanNomor } from "../../app/(app)/pengaturan/wa-engine/nomor-actions";

const C1 = "11111111-1111-4111-8111-111111111111";
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
// Dibaca seperti Next membaca searchParams ("+" = spasi).
const redirectKe = async (p: Promise<unknown>) => {
  try { await p; } catch (e) {
    const u = new URL(String((e as Error).message).replace("REDIRECT ", ""), "https://kamo.test");
    return `${u.pathname}?${[...u.searchParams].map(([k, v]) => `${k}=${v}`).join("&")}`;
  }
  throw new Error("tidak redirect");
};

beforeEach(() => {
  db.senders.length = 0;
  vi.stubEnv("OPENWA_URL", "https://wa.contoh.test/api/");
  vi.stubEnv("OPENWA_API_KEY", "owa_k1_uji");
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("klien OpenWA", () => {
  it("nama sesi selalu lolos aturan OpenWA (huruf/angka/strip, 3–50) dan unik per sambungan", () => {
    for (const kode of ["KLN-SBY", "Cab. Malang #2", null, "", "x".repeat(80)]) expect(namaSesiBaru(kode)).toMatch(/^[a-z0-9-]{3,50}$/);
    expect(namaSesiBaru("KLN-SBY", "abc123")).toBe("kamo-kln-sby-abc123");
    expect(namaSesiBaru(null, "abc123")).toBe("kamo-pusat-abc123");
  });
  it("status OpenWA diterjemahkan ke bahasa staf", () => {
    expect(labelStatusSesi("ready").label).toBe("Tersambung");
    expect(labelStatusSesi("qr_ready").label).toBe("Menunggu scan barcode");
    expect(labelStatusSesi(undefined).label).toBe("Belum disambungkan");
  });
  it("memanggil /api/sessions dengan X-API-Key; alamat dengan /api di belakang tetap benar", async () => {
    const f = vi.fn(async () => Response.json({ id: "s1", name: "kamo-x", status: "created", phone: null }, { status: 201 }));
    vi.stubGlobal("fetch", f);
    const hasil = await openWa.buatSesi("kamo-x");
    expect(hasil).toMatchObject({ ok: true, data: { id: "s1", status: "created", phone: null } });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://wa.contoh.test/api/sessions");
    expect(init).toMatchObject({ method: "POST", headers: { "X-API-Key": "owa_k1_uji" } });
    expect(JSON.parse(String(init.body))).toEqual({ name: "kamo-x" });
  });
  it("barcode hanya diterima dalam bentuk gambar", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ qrCode: "data:image/png;base64,AAA", status: "qr_ready" })));
    expect(await openWa.qr("s1")).toEqual({ ok: true, data: "data:image/png;base64,AAA" });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ qrCode: "javascript:alert(1)" })));
    expect((await openWa.qr("s1")).ok).toBe(false);
  });
  it("server belum dikonfigurasi → tidak memanggil jaringan", async () => {
    vi.stubEnv("OPENWA_API_KEY", "");
    const f = vi.fn(); vi.stubGlobal("fetch", f);
    expect(await openWa.daftarSesi()).toMatchObject({ ok: false, reason: expect.stringContaining("OPENWA_API_KEY") });
    expect(f).not.toHaveBeenCalled();
  });
});

describe("layar Nomor WA", () => {
  it("Sambungkan cabang baru: buat sesi, simpan, mulai, lalu buka barcode cabang itu", async () => {
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/api/sessions") && init?.method === "POST") return Response.json({ id: "sesi-c1", name: JSON.parse(String(init.body)).name, status: "created", phone: null }, { status: 201 });
      if (url.endsWith("/start")) return Response.json({ status: "initializing" });
      return Response.json({}, { status: 500 });
    });
    vi.stubGlobal("fetch", f);
    expect(await redirectKe(sambungkanNomor(form({ scope: C1 })))).toBe(`/pengaturan/wa-engine?tab=nomor&scan=${C1}`);
    expect(db.senders).toEqual([expect.objectContaining({ branch_id: C1, session_id: "sesi-c1", session_name: expect.stringMatching(/^kamo-kln-sby-/), status: "created", updated_by: "admin-1" })]);
    expect(f.mock.calls.map((c) => String(c[0]))).toEqual(["https://wa.contoh.test/api/sessions", "https://wa.contoh.test/api/sessions/sesi-c1/start"]);
  });
  it("sambung ulang memakai sesi lama; sesi yang hilang di server diganti sesi baru", async () => {
    db.senders.push({ id: "r1", branch_id: C1, session_id: "lama", is_active: true });
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/sessions/lama")) return Response.json({ message: "not found" }, { status: 404 });
      if (url.endsWith("/api/sessions") && init?.method === "POST") return Response.json({ id: "baru", name: "kamo-kln-sby-x", status: "created" }, { status: 201 });
      return Response.json({ status: "initializing" });
    });
    vi.stubGlobal("fetch", f);
    await redirectKe(sambungkanNomor(form({ scope: C1 })));
    expect(db.senders).toHaveLength(1);
    expect(db.senders[0]).toMatchObject({ id: "r1", session_id: "baru" });
  });
  it("nomor yang sudah tersambung tidak dibuatkan barcode lagi", async () => {
    db.senders.push({ id: "r1", branch_id: null, session_id: "pusat", is_active: true });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ id: "pusat", name: "kamo-pusat-a", status: "ready", phone: "6281200000000" })));
    expect(await redirectKe(sambungkanNomor(form({ scope: "pusat" })))).toContain("success=tersambung");
    expect(db.senders[0]).toMatchObject({ status: "ready", phone: "6281200000000" });
  });
  it("Cek status setelah scan menyimpan nomor yang tersambung; masih menunggu → tetap di barcode", async () => {
    db.senders.push({ id: "r1", branch_id: C1, session_id: "sesi-c1", is_active: true });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ id: "sesi-c1", name: "n", status: "qr_ready", phone: null })));
    expect(await redirectKe(cekNomor(form({ scope: C1, dari_scan: "1" })))).toContain(`scan=${C1}`);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ id: "sesi-c1", name: "n", status: "ready", phone: "6281311112222" })));
    expect(await redirectKe(cekNomor(form({ scope: C1, dari_scan: "1" })))).toContain("success=tersambung");
    expect(db.senders[0]).toMatchObject({ status: "ready", phone: "6281311112222" });
  });
  it("Putuskan: keluar dari WhatsApp, nomor dihapus dari layar, sesi disimpan untuk sambung ulang", async () => {
    db.senders.push({ id: "r1", branch_id: C1, session_id: "sesi-c1", phone: "6281311112222", status: "ready", is_active: true });
    const f = vi.fn(async () => Response.json({ status: "disconnected" })); vi.stubGlobal("fetch", f);
    expect(await redirectKe(putuskanNomor(form({ scope: C1 })))).toContain("success=diputus");
    expect(String((f.mock.calls[0] as unknown[])[0])).toBe("https://wa.contoh.test/api/sessions/sesi-c1/logout");
    expect(db.senders[0]).toMatchObject({ status: "disconnected", phone: null, session_id: "sesi-c1" });
  });
  it("Aktif/nonaktif hanya mengubah pemakaian nomor (cabang lalu memakai nomor pusat)", async () => {
    db.senders.push({ id: "r1", branch_id: C1, session_id: "sesi-c1", is_active: true });
    await redirectKe(aturAktifNomor(form({ scope: C1, aktif: "0" })));
    expect(db.senders[0].is_active).toBe(false);
  });
  it("cabang tidak dikenal / nonaktif / isian asal ditolak tanpa memanggil server WA", async () => {
    const f = vi.fn(); vi.stubGlobal("fetch", f);
    expect(await redirectKe(sambungkanNomor(form({ scope: "22222222-2222-4222-8222-222222222222" })))).toContain("error=Cabang tidak ditemukan");
    expect(await redirectKe(sambungkanNomor(form({ scope: "pusat' or 1=1" })))).toContain("error=Cabang tidak dikenal");
    expect(f).not.toHaveBeenCalled();
    expect(db.senders).toHaveLength(0);
  });
  it("server WA menolak → pesan jelas, tidak ada data setengah jadi", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ message: "Maximum sessions reached" }, { status: 429 })));
    expect(await redirectKe(sambungkanNomor(form({ scope: C1 })))).toContain("error=Server WA menolak (HTTP 429): Maximum sessions reached");
    expect(db.senders).toHaveLength(0);
  });
});
