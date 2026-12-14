// Jalur kirim WA: OpenWA utama, Fonnte cadangan (29 Nov 2026). Tidak ada jaringan sungguhan: fetch dipalsukan.
import { afterEach, describe, expect, it, vi } from "vitest";
import { kirimWA, nomorWa, pilihanProvider, statusPengirimWa } from "../wa-provider";

const env = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;
const OPENWA = env({ WA_PROVIDER: "openwa", OPENWA_URL: "https://wa.contoh.test/", OPENWA_API_KEY: "owa_k1_uji", OPENWA_SESSION_ID: "sesi-uuid" });
afterEach(() => { vi.unstubAllGlobals(); });

describe("pemilihan pengirim", () => {
  it("bawaan tetap Fonnte supaya perilaku lama tidak berubah", () => {
    expect(pilihanProvider(env({}))).toBe("fonnte");
    expect(pilihanProvider(env({ WA_PROVIDER: "OpenWA" }))).toBe("openwa");
  });
  it("status layar tidak membuka rahasia dan menyebut yang kurang", () => {
    const s = statusPengirimWa(env({ WA_PROVIDER: "openwa", OPENWA_URL: "https://wa.contoh.test/rahasia/path" }));
    expect(s).toMatchObject({ provider: "openwa", utamaSiap: false, kurang: ["OPENWA_API_KEY"], cadangan: false, alamat: "https://wa.contoh.test" });
    expect(JSON.stringify(statusPengirimWa(env({ ...OPENWA, FONNTE_TOKEN: "f" })))).not.toContain("owa_k1_uji");
  });
  it("nomor dinormalisasi ke 62 dan nomor asal-asalan ditolak", () => {
    expect(nomorWa("0812-3456-7890")).toBe("6281234567890");
    expect(nomorWa("+62 812 3456 7890")).toBe("6281234567890");
    expect(nomorWa("021555")).toBeNull();
  });
});

describe("OpenWA", () => {
  it("mengirim ke endpoint send-text dengan chatId @c.us, X-API-Key, Idempotency-Key; sukses = messageId", async () => {
    const f = vi.fn(async () => Response.json({ messageId: "true_6281234567890@c.us_ABC", timestamp: 1 }, { status: 201 }));
    vi.stubGlobal("fetch", f);
    const hasil = await kirimWA("081234567890", "Halo", { env: OPENWA, idempotencyKey: "billing:a:b:2026-11-29" });
    expect(hasil).toEqual({ ok: true, reason: undefined, provider: "openwa", messageId: "true_6281234567890@c.us_ABC", sessionId: "sesi-uuid" });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://wa.contoh.test/api/sessions/sesi-uuid/messages/send-text");
    expect(init.headers).toMatchObject({ "X-API-Key": "owa_k1_uji", "Idempotency-Key": "billing:a:b:2026-11-29" });
    expect(JSON.parse(String(init.body))).toEqual({ chatId: "6281234567890@c.us", text: "Halo" });
  });
  it("jawaban 2xx tanpa messageId tidak dianggap terkirim", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({}, { status: 201 })));
    expect((await kirimWA("081234567890", "Halo", { env: OPENWA })).ok).toBe(false);
  });
  it("ditolak OpenWA (mis. sesi belum ready) → dialihkan ke cadangan Fonnte", async () => {
    const f = vi.fn(async (url: string) => url.includes("fonnte")
      ? Response.json({ status: true })
      : Response.json({ statusCode: 409, message: "Engine not ready", code: "ENGINE_PAGE_RELOADING" }, { status: 409 }));
    vi.stubGlobal("fetch", f);
    const hasil = await kirimWA("081234567890", "Halo", { env: env({ ...OPENWA, FONNTE_TOKEN: "tok" }) });
    expect(hasil).toMatchObject({ ok: true, provider: "fonnte", fallbackFrom: "openwa" });
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("cadangan bisa dimatikan", async () => {
    const f = vi.fn(async () => Response.json({ statusCode: 503, message: "x" }, { status: 503 }));
    vi.stubGlobal("fetch", f);
    const hasil = await kirimWA("081234567890", "Halo", { env: env({ ...OPENWA, FONNTE_TOKEN: "tok", WA_FALLBACK_FONNTE: "false" }) });
    expect(hasil).toMatchObject({ ok: false, provider: "openwa" });
    expect(hasil.reason).toContain("HTTP 503");
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("hasil TIDAK PASTI (waktu habis) tidak dialihkan ke Fonnte — mencegah pesan dobel dari dua nomor", async () => {
    const f = vi.fn(async () => { throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }); });
    vi.stubGlobal("fetch", f);
    const hasil = await kirimWA("081234567890", "Halo", { env: env({ ...OPENWA, FONNTE_TOKEN: "tok" }) });
    expect(hasil.ok).toBe(false);
    expect(hasil.reason).toContain("belum pasti");
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("server tidak terjangkau sama sekali (koneksi ditolak) → cadangan Fonnte", async () => {
    const f = vi.fn(async (url: string) => {
      if (url.includes("fonnte")) return Response.json({ status: true });
      throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    });
    vi.stubGlobal("fetch", f);
    expect(await kirimWA("081234567890", "Halo", { env: env({ ...OPENWA, FONNTE_TOKEN: "tok" }) })).toMatchObject({ ok: true, provider: "fonnte" });
  });
  it("OpenWA belum dikonfigurasi → cadangan Fonnte; tanpa Fonnte → gagal dengan nama env yang kurang", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ status: true })));
    expect(await kirimWA("081234567890", "Halo", { env: env({ WA_PROVIDER: "openwa", FONNTE_TOKEN: "tok" }) })).toMatchObject({ ok: true, provider: "fonnte" });
    const tanpa = await kirimWA("081234567890", "Halo", { env: env({ WA_PROVIDER: "openwa" }) });
    expect(tanpa.ok).toBe(false); expect(tanpa.reason).toContain("OPENWA_URL");
  });
  it("nomor tidak valid tidak pernah memanggil jaringan", async () => {
    const f = vi.fn(); vi.stubGlobal("fetch", f);
    expect((await kirimWA("12", "Halo", { env: OPENWA })).ok).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });
});

// Nomor WA per cabang (14 Des 2026): pengirim dipilih dari tabel wa_senders — cabang → pusat → OPENWA_SESSION_ID.
type Baris = { branch_id: string | null; session_id: string | null; is_active: boolean };
const C1 = "11111111-1111-4111-8111-111111111111";
function dbPalsu(rows: Baris[], gagal = false) {
  const filter = vi.fn();
  return {
    filter,
    from: (t: string) => ({
      select: () => ({
        or: async (f: string) => {
          filter(t, f);
          if (gagal) return { data: null, error: { message: "x" } };
          return { data: rows.filter((r) => r.branch_id === null || f.includes(`branch_id.eq.${r.branch_id}`)), error: null };
        },
      }),
    }),
  };
}
const OPENWA_TANPA_SESI = env({ WA_PROVIDER: "openwa", OPENWA_URL: "https://wa.contoh.test", OPENWA_API_KEY: "owa_k1_uji" });
const sesiDipakai = (f: ReturnType<typeof vi.fn>) => f.mock.calls.map((c) => String(c[0])).filter((u) => u.includes("/sessions/")).map((u) => u.split("/sessions/")[1].split("/")[0]);

describe("nomor WA per cabang", () => {
  it("memakai nomor cabang bila ada, bukan nomor pusat", async () => {
    const f = vi.fn(async () => Response.json({ messageId: "m" }, { status: 201 })); vi.stubGlobal("fetch", f);
    const db = dbPalsu([{ branch_id: null, session_id: "pusat", is_active: true }, { branch_id: C1, session_id: "cabang-1", is_active: true }]);
    const hasil = await kirimWA("081234567890", "Halo", { env: OPENWA_TANPA_SESI, db, branchId: C1 });
    expect(hasil).toMatchObject({ ok: true, provider: "openwa", sessionId: "cabang-1" });
    expect(sesiDipakai(f)).toEqual(["cabang-1"]);
  });
  it("cabang belum punya nomor / nomornya dimatikan → nomor pusat", async () => {
    const f = vi.fn(async () => Response.json({ messageId: "m" }, { status: 201 })); vi.stubGlobal("fetch", f);
    const db = dbPalsu([{ branch_id: null, session_id: "pusat", is_active: true }, { branch_id: C1, session_id: "cabang-1", is_active: false }]);
    expect(await kirimWA("081234567890", "Halo", { env: OPENWA_TANPA_SESI, db, branchId: C1 })).toMatchObject({ ok: true, sessionId: "pusat" });
  });
  it("nomor cabang PASTI menolak (belum tersambung) → dicoba lewat nomor pusat", async () => {
    const f = vi.fn(async (url: string) => url.includes("cabang-1")
      ? Response.json({ message: "Session not ready" }, { status: 409 })
      : Response.json({ messageId: "m" }, { status: 201 }));
    vi.stubGlobal("fetch", f);
    const db = dbPalsu([{ branch_id: null, session_id: "pusat", is_active: true }, { branch_id: C1, session_id: "cabang-1", is_active: true }]);
    expect(await kirimWA("081234567890", "Halo", { env: OPENWA_TANPA_SESI, db, branchId: C1 })).toMatchObject({ ok: true, sessionId: "pusat" });
    expect(sesiDipakai(f)).toEqual(["cabang-1", "pusat"]);
  });
  it("hasil nomor cabang TIDAK PASTI → tidak dikirim ulang lewat nomor pusat (cegah pesan dobel)", async () => {
    const f = vi.fn(async () => { throw Object.assign(new Error("timeout"), { name: "TimeoutError" }); }); vi.stubGlobal("fetch", f);
    const db = dbPalsu([{ branch_id: null, session_id: "pusat", is_active: true }, { branch_id: C1, session_id: "cabang-1", is_active: true }]);
    const hasil = await kirimWA("081234567890", "Halo", { env: env({ ...OPENWA_TANPA_SESI, FONNTE_TOKEN: "tok" }), db, branchId: C1 });
    expect(hasil).toMatchObject({ ok: false, sessionId: "cabang-1" });
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("server WA mati → tidak mencoba nomor lain di server yang sama, langsung cadangan Fonnte", async () => {
    const f = vi.fn(async (url: string) => {
      if (url.includes("fonnte")) return Response.json({ status: true });
      throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    });
    vi.stubGlobal("fetch", f);
    const db = dbPalsu([{ branch_id: null, session_id: "pusat", is_active: true }, { branch_id: C1, session_id: "cabang-1", is_active: true }]);
    expect(await kirimWA("081234567890", "Halo", { env: env({ ...OPENWA_TANPA_SESI, FONNTE_TOKEN: "tok" }), db, branchId: C1 })).toMatchObject({ ok: true, provider: "fonnte" });
    expect(sesiDipakai(f)).toEqual(["cabang-1"]);
  });
  it("belum ada nomor tersambung sama sekali → gagal dengan petunjuk ke layar Nomor WA, tanpa memanggil OpenWA", async () => {
    const f = vi.fn(); vi.stubGlobal("fetch", f);
    const hasil = await kirimWA("081234567890", "Halo", { env: OPENWA_TANPA_SESI, db: dbPalsu([]), branchId: C1 });
    expect(hasil.ok).toBe(false); expect(hasil.reason).toContain("Nomor WA");
    expect(f).not.toHaveBeenCalled();
  });
  it("tabel tidak terbaca → tetap memakai OPENWA_SESSION_ID (cara lama) tanpa menebak; id cabang asal-asalan diabaikan", async () => {
    const f = vi.fn(async () => Response.json({ messageId: "m" }, { status: 201 })); vi.stubGlobal("fetch", f);
    expect(await kirimWA("081234567890", "Halo", { env: OPENWA, db: dbPalsu([], true), branchId: C1 })).toMatchObject({ ok: true, sessionId: "sesi-uuid" });
    const db = dbPalsu([]);
    await kirimWA("081234567890", "Halo", { env: OPENWA, db, branchId: "x),branch_id.not.is.null" });
    expect(db.filter).toHaveBeenCalledWith("wa_senders", "branch_id.is.null");
  });
});
