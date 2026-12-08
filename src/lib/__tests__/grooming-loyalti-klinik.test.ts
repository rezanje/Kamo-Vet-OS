import { describe, expect, it, vi } from "vitest";
import { chipRingkasLoyalti, parseLencanaLoyalti, teksLencana, BATAS_LENCANA } from "@/lib/grooming-loyalti-klinik";
import { bacaLencanaLoyalti } from "@/lib/grooming-loyalti-klinik-server";
import type { StatusKartu } from "@/lib/grooming-loyalti";

const kartu = (o: Partial<StatusKartu> = {}): StatusKartu => ({ aktif: true, ambang: 6, stempel: 2, bebas: 2, menujuVoucher: 3, berhak: false, kartuBerakhir: "2027-04-01", voucher: [], ...o });
const A = "a0000000-0000-4000-8000-000000000001";
const B = "b0000000-0000-4000-8000-000000000002";

describe("chipRingkasLoyalti (layar pendaftaran: status saja, tanpa kode voucher)", () => {
  it("menampilkan nomor grooming berikutnya dan sisa menuju voucher", () => {
    const c = chipRingkasLoyalti(kartu());
    expect(c.tampil).toBe(true);
    expect(c.gratis).toBe(false);
    expect(c.judul).toBe("Grooming ke-3 dari 6");
    expect(c.rincian).toContain("3 grooming lagi");
  });
  it("voucher tersedia: tanpa kode (kode hanya di kasir) dan tanpa tanggal berlaku", () => {
    const c = chipRingkasLoyalti(kartu({ berhak: true, voucher: [{ kode: "LYL-ABCD-EFGH", berlakuSampai: "2027-01-01" }] }));
    expect(c.gratis).toBe(true);
    expect(c.judul).toBe("Voucher grooming gratis tersedia");
    expect(JSON.stringify(c)).not.toContain("LYL-");
    expect(JSON.stringify(c)).not.toContain("2027-01-01");
    expect(c.rincian).toMatch(/kasir/i);
  });
  it("program mati atau ambang tak masuk akal: tidak tampil", () => {
    expect(chipRingkasLoyalti(kartu({ aktif: false })).tampil).toBe(false);
    expect(chipRingkasLoyalti(kartu({ ambang: 1 })).tampil).toBe(false);
  });
  it("tanpa stempel sama sekali: tetap 'Grooming ke-1 dari 6' (pelanggan terdaftar, program hidup)", () => {
    expect(chipRingkasLoyalti(kartu({ stempel: 0, bebas: 0, menujuVoucher: 5 })).judul).toBe("Grooming ke-1 dari 6");
  });
});

describe("parseLencanaLoyalti (jawaban RPC -> peta aman)", () => {
  it("hanya menerima 'voucher' dan 'satu' untuk id uuid; sisanya dibuang", () => {
    const m = parseLencanaLoyalti({ [A]: "voucher", [B]: "satu", "bukan-uuid": "voucher", "c0000000-0000-4000-8000-000000000003": "lain", "d0000000-0000-4000-8000-000000000004": 1 });
    expect([...m.entries()].sort()).toEqual([[A, "voucher"], [B, "satu"]]);
  });
  it("bentuk asing (null, array, string, angka) = peta kosong", () => {
    for (const x of [null, undefined, [], "x", 5, true]) expect(parseLencanaLoyalti(x).size).toBe(0);
  });
  it("teks lencana: pendek, tanpa kode, tanpa nomor HP", () => {
    expect(teksLencana("voucher")).toBe("Voucher grooming gratis");
    expect(teksLencana("satu")).toBe("1 grooming lagi \u2192 voucher");
  });
});

describe("bacaLencanaLoyalti (satu panggilan untuk semua baris yang terlihat)", () => {
  const klien = (rpc: ReturnType<typeof vi.fn>) => ({ rpc }) as never;
  it("satu RPC untuk seluruh pelanggan unik (tanpa N+1), id kosong/duplikat dibuang", async () => {
    const rpc = vi.fn(async () => ({ data: { [A]: "voucher" }, error: null }));
    const m = await bacaLencanaLoyalti(klien(rpc), [A, A, null, undefined, B, ""]);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("loyalti_grooming_lencana", { p_customers: [A, B] });
    expect(m.get(A)).toBe("voucher");
    expect(m.size).toBe(1);
  });
  it("tanpa pelanggan: nol panggilan", async () => {
    const rpc = vi.fn();
    expect((await bacaLencanaLoyalti(klien(rpc), [null, undefined])).size).toBe(0);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("200 baris unik tetap SATU panggilan; di atas batas dipotong, bukan dipecah", async () => {
    const rpc = vi.fn(async () => ({ data: {}, error: null }));
    const ids = Array.from({ length: 450 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    await bacaLencanaLoyalti(klien(rpc), ids);
    expect(rpc).toHaveBeenCalledTimes(1);
    const kirim = (rpc.mock.calls[0] as unknown as [string, { p_customers: string[] }])[1].p_customers;
    expect(kirim).toHaveLength(BATAS_LENCANA);
    expect(kirim).toEqual(ids.slice(0, BATAS_LENCANA));
  });
  it("galat database / fungsi belum ada (PGRST202) / lempar galat = peta kosong, halaman tidak jatuh", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await bacaLencanaLoyalti(klien(vi.fn(async () => ({ data: null, error: { code: "PGRST202", message: "x" } }))), [A])).size).toBe(0);
    expect(err).not.toHaveBeenCalled();
    expect((await bacaLencanaLoyalti(klien(vi.fn(async () => ({ data: null, error: { code: "42501", message: "x" } }))), [A])).size).toBe(0);
    expect((await bacaLencanaLoyalti(klien(vi.fn(async () => { throw new Error("putus"); })), [A])).size).toBe(0);
    expect((await bacaLencanaLoyalti({} as never, [A])).size).toBe(0);
    err.mockRestore();
  });
});
