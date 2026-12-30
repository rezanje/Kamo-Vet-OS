import { describe, expect, it, vi } from "vitest";
import { cekBolehKirim } from "../wa-gerbang";

const db = (hasil: unknown) => ({ rpc: vi.fn(async () => hasil) });

describe("cekBolehKirim (gerbang kirim WA)", () => {
  it("meneruskan pelanggan, nomor, jalur ke wa_cek_kirim dan menerima jawaban boleh", async () => {
    const d = db({ data: { boleh: true, kode: "OK" }, error: null });
    expect(await cekBolehKirim(d, { customerId: "c1", phone: "0812", jalur: "struk" })).toEqual({ boleh: true, kode: "OK", alasan: "" });
    expect(d.rpc).toHaveBeenCalledWith("wa_cek_kirim", { p_customer: "c1", p_phone: "0812", p_jalur: "struk" });
  });
  it.each(["STOP_NOMOR", "STOP_PELANGGAN", "BELUM_IZIN", "NOMOR_TIDAK_VALID"])("menahan %s dengan alasan berbahasa Indonesia", async (kode) => {
    const r = await cekBolehKirim(db({ data: { boleh: false, kode }, error: null }), { phone: "0812", jalur: "retensi" });
    expect(r.boleh).toBe(false); expect(r.kode).toBe(kode); expect(r.alasan).toMatch(/[a-z]{4}/);
  });
  it.each([
    ["galat database", { data: null, error: { message: "x" } }],
    ["jawaban kosong", { data: null, error: null }],
    ["jawaban bukan objek", { data: "ya", error: null }],
    ["boleh bukan boolean", { data: { boleh: "true" }, error: null }],
  ])("gagal tertutup: %s", async (_n, hasil) => {
    expect(await cekBolehKirim(db(hasil), { phone: "0812", jalur: "tagihan" })).toMatchObject({ boleh: false, kode: "GAGAL_CEK" });
  });
  it("gagal tertutup bila rpc melempar atau klien tidak punya rpc", async () => {
    expect((await cekBolehKirim({ rpc: async () => { throw new Error("jaringan"); } }, { phone: "0812", jalur: "duka" })).boleh).toBe(false);
    expect((await cekBolehKirim({}, { phone: "0812", jalur: "duka" })).boleh).toBe(false);
    expect((await cekBolehKirim(undefined, { phone: "0812", jalur: "duka" })).boleh).toBe(false);
  });
  it("kode tak dikenal dari server tetap menahan", async () => {
    expect(await cekBolehKirim(db({ data: { boleh: false, kode: "BARU" }, error: null }), { phone: "0812", jalur: "retensi" })).toMatchObject({ boleh: false, kode: "BARU" });
  });
});
