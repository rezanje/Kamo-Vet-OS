// WA duka rawat inap (sendRipWa): saklar rip_enabled bawaan MATI, gerbang STOP, dicatat di riwayat, kunci rip:<id>. Tanpa jaringan, tanpa WA nyata.
import { beforeEach, describe, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({
  rip: true as boolean | null, setelanError: false, gerbang: { boleh: true, kode: "OK" } as Record<string, unknown> | null, logAda: false, tandaiError: false,
  branchId: "cabang-1" as string | null, phone: "081234567890",
  calls: [] as { name: string; args: unknown }[], inserted: [] as Record<string, unknown>[],
}));
const kirim = vi.hoisted(() => vi.fn(async () => ({ ok: true, provider: "openwa", messageId: "m-1", sessionId: "s-1" })));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (href: string) => { throw new Error(`REDIRECT ${href}`); } }));
vi.mock("@/lib/wa-provider", () => ({ kirimWA: kirim }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  from(table: string) {
    const q: Record<string, unknown> = {
      select: () => q, eq: () => q,
      insert: (row: Record<string, unknown>) => { fx.inserted.push(row); return q; },
      maybeSingle: async () => {
        if (table === "inpatient_records") return { data: { condition_status: "rip", visits: { branch_id: fx.branchId, customer_id: "cust-1", pets: { name: "Mochi" }, customers: { name: "Ibu Uji", phone: fx.phone }, branches: { name: "Cabang Uji" } } }, error: null };
        if (table === "wa_engine_settings") return { data: fx.rip === null ? null : { rip_enabled: fx.rip }, error: fx.setelanError ? { message: "x" } : null };
        if (table === "whatsapp_message_log") return { data: fx.logAda ? null : { id: "log-1" }, error: null };
        return { data: null, error: null };
      },
    };
    return q;
  },
  async rpc(name: string, args: unknown) {
    fx.calls.push({ name, args });
    if (name === "wa_cek_kirim") return { data: fx.gerbang, error: fx.gerbang ? null : { message: "gagal" } };
    if (name === "wa_log_tandai") return { data: null, error: fx.tandaiError ? { message: "gagal" } : null };
    return { data: null, error: { message: "tidak dikenal" } };
  },
}) }));

import { sendRipWa } from "../../app/(app)/klinik/rawat-inap/actions";

async function jalankan() {
  const f = new FormData(); f.set("recordId", "rec-1");
  try { await sendRipWa(f); } catch (e) { return String((e as Error).message); }
  return "TANPA REDIRECT";
}
const galat = (s: string) => decodeURIComponent(s);

beforeEach(() => {
  kirim.mockClear();
  Object.assign(fx, { rip: true, setelanError: false, gerbang: { boleh: true, kode: "OK" }, logAda: false, tandaiError: false, branchId: "cabang-1", phone: "081234567890" });
  fx.calls.length = 0; fx.inserted.length = 0;
});

describe("sendRipWa", () => {
  it("bawaan mati: tanpa saklar rip_enabled tidak ada pesan, tidak ada catatan", async () => {
    fx.rip = false;
    expect(galat(await jalankan())).toMatch(/error=WA duka belum diaktifkan/);
    fx.rip = null;
    expect(galat(await jalankan())).toMatch(/belum diaktifkan/);
    expect(kirim).not.toHaveBeenCalled(); expect(fx.inserted).toEqual([]);
  });

  it("saklar tidak terbaca = tidak dikirim", async () => {
    fx.setelanError = true;
    expect(galat(await jalankan())).toMatch(/belum bisa dibaca/);
    expect(kirim).not.toHaveBeenCalled();
  });

  it("pelanggan STOP atau pemeriksaan gagal = tidak dikirim, tidak dicatat", async () => {
    fx.gerbang = { boleh: false, kode: "STOP_NOMOR" };
    expect(galat(await jalankan())).toMatch(/STOP/);
    fx.gerbang = null;
    expect(galat(await jalankan())).toMatch(/Pemeriksaan STOP/);
    expect(kirim).not.toHaveBeenCalled(); expect(fx.inserted).toEqual([]);
  });

  it("tanpa cabang kunjungan = tidak dikirim (hak catat butuh cabang)", async () => {
    fx.branchId = null;
    expect(galat(await jalankan())).toMatch(/Cabang kunjungan/);
    expect(kirim).not.toHaveBeenCalled();
  });

  it("jalur sukses: dicatat dulu dengan kunci rip:<id>, kirim satu kali, status lewat wa_log_tandai", async () => {
    expect(await jalankan()).toMatch(/success=wa/);
    expect(fx.inserted).toHaveLength(1);
    expect(fx.inserted[0]).toMatchObject({ trigger_key: "rip_condolence", idempotency_key: "rip:rec-1", branch_id: "cabang-1", customer_id: "cust-1" });
    expect(kirim).toHaveBeenCalledTimes(1);
    expect(kirim.mock.calls[0]).toMatchObject([expect.any(String), expect.stringContaining("Mochi"), expect.objectContaining({ idempotencyKey: "rip:rec-1", branchId: "cabang-1" })]);
    expect(fx.calls.map((c) => c.name)).toEqual(["wa_cek_kirim", "wa_log_tandai"]);
    expect(fx.calls[0].args).toMatchObject({ p_jalur: "duka", p_customer: "cust-1" });
    expect(fx.calls[1].args).toMatchObject({ p_status: "sent", p_log: "log-1" });
  });

  it("kunci rip:<id> sudah ada = tidak dikirim ganda", async () => {
    fx.logAda = true;
    expect(galat(await jalankan())).toMatch(/sudah pernah diproses/);
    expect(kirim).not.toHaveBeenCalled();
  });

  it("kirim gagal tercatat failed dan pesan galat ditampilkan; gagal simpan status juga dilaporkan", async () => {
    kirim.mockResolvedValueOnce({ ok: false, provider: "openwa", messageId: undefined as never, sessionId: "s-1", reason: "Server mati" } as never);
    expect(galat(await jalankan())).toMatch(/WA gagal terkirim: Server mati/);
    expect(fx.calls.find((c) => c.name === "wa_log_tandai")?.args).toMatchObject({ p_status: "failed", p_error: "Server mati" });
    fx.tandaiError = true;
    expect(galat(await jalankan())).toMatch(/status belum tersimpan/);
  });
});
