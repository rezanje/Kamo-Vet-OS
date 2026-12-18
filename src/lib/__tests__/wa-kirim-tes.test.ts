// Tombol "Kirim tes" di Nomor WA (17 Des 2026): kirim dari SATU sesi saja, tanpa pindah nomor dan tanpa cadangan Fonnte.
import { afterEach, describe, expect, it, vi } from "vitest";
import { kirimTesDariSesi } from "../wa-provider";

const env = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;
const OPENWA = env({ WA_PROVIDER: "openwa", OPENWA_URL: "https://wa.contoh.test", OPENWA_API_KEY: "owa_k1_uji", FONNTE_TOKEN: "f" });
afterEach(() => { vi.unstubAllGlobals(); });

describe("kirim tes dari satu nomor", () => {
  it("mengirim lewat sesi yang dipilih ke nomor tujuan yang dinormalisasi", async () => {
    const f = vi.fn(async () => Response.json({ messageId: "m1" }, { status: 201 }));
    vi.stubGlobal("fetch", f);
    const h = await kirimTesDariSesi("0812-3456-7890", "Tes", "sesi-pusat", { env: OPENWA, idempotencyKey: "tes-1" });
    expect(h).toEqual({ ok: true, reason: undefined, provider: "openwa", messageId: "m1", sessionId: "sesi-pusat" });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://wa.contoh.test/api/sessions/sesi-pusat/messages/send-text");
    expect(JSON.parse(String(init.body))).toEqual({ chatId: "6281234567890@c.us", text: "Tes" });
    expect(init.headers).toMatchObject({ "Idempotency-Key": "tes-1" });
  });
  it("ditolak = gagal, tidak mencoba nomor lain atau Fonnte", async () => {
    const f = vi.fn(async () => Response.json({ message: "session not ready" }, { status: 409 }));
    vi.stubGlobal("fetch", f);
    const h = await kirimTesDariSesi("081234567890", "Tes", "sesi-pusat", { env: OPENWA });
    expect(h.ok).toBe(false);
    expect(h.reason).toContain("409");
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("nomor tujuan asal-asalan atau server belum diatur ditolak tanpa memanggil jaringan", async () => {
    const f = vi.fn(); vi.stubGlobal("fetch", f);
    expect((await kirimTesDariSesi("021555", "Tes", "s", { env: OPENWA })).ok).toBe(false);
    expect((await kirimTesDariSesi("081234567890", "Tes", "s", { env: env({}) })).reason).toContain("OPENWA_URL");
    expect(f).not.toHaveBeenCalled();
  });
});
