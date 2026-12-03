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
    expect(s).toMatchObject({ provider: "openwa", utamaSiap: false, kurang: ["OPENWA_API_KEY", "OPENWA_SESSION_ID"], cadangan: false, alamat: "https://wa.contoh.test" });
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
    expect(hasil).toEqual({ ok: true, reason: undefined, provider: "openwa", messageId: "true_6281234567890@c.us_ABC" });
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
