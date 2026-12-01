import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  akses: { ok: true, role: "OWNER", bolehUnduh: true } as { ok: boolean; role: string | null; bolehUnduh: boolean },
  pindah: vi.fn(), catat: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ klien: true }) }));
vi.mock("@/lib/marketing-followup-server", async (orig) => ({
  ...(await orig<typeof import("@/lib/marketing-followup-server")>()),
  periksaAksesMarketing: async () => mock.akses,
  catatDihubungi: (...a: unknown[]) => mock.catat(...a),
}));
vi.mock("@/lib/marketing-pipeline-server", async (orig) => ({
  ...(await orig<typeof import("@/lib/marketing-pipeline-server")>()),
  pindahTahap: (...a: unknown[]) => mock.pindah(...a),
}));
import { catatDihubungiAksi, pindahTahapAksi } from "./actions";

const C = "0f6b2c1e-3b0a-4f43-9a52-1f3e4d5c6b7a";
const K = "6c1a3a54-2a63-4c8a-8c45-9d6c3a1b2f10";
const dasar = { customerId: C, kunci: K, ke: "Booking" as const, tanggalBooking: "2026-12-05", tindakLanjut: "", hasil: "" as const, catatan: "janji" };

beforeEach(() => {
  mock.akses = { ok: true, role: "OWNER", bolehUnduh: true };
  mock.pindah.mockReset(); mock.pindah.mockResolvedValue({ ok: true, sudahAda: false });
  mock.catat.mockReset(); mock.catat.mockResolvedValue({ ok: true, sudahAda: false });
});

describe("pindahTahapAksi: gerbang server action", () => {
  it("isian sah diteruskan ke pindahTahap dengan sesi pengguna; catatan dipotong 2000 huruf", async () => {
    expect(await pindahTahapAksi({ ...dasar, catatan: "x".repeat(3000) })).toEqual({ ok: true, sudahAda: false });
    expect(mock.pindah).toHaveBeenCalledTimes(1);
    expect(mock.pindah.mock.calls[0][0]).toEqual({ klien: true });
    expect(mock.pindah.mock.calls[0][1]).toEqual({ customerId: C, kunci: K, ke: "Booking", tanggalBooking: "2026-12-05", tindakLanjut: "", hasil: "", catatan: "x".repeat(2000) });
  });
  it("tanpa akses Follow up pelanggan: ditolak, database tidak disentuh (peran tersembunyi tidak bisa memindah tahap lewat panggilan langsung)", async () => {
    mock.akses = { ok: false, role: null, bolehUnduh: false };
    const r = await pindahTahapAksi(dasar);
    expect(r).toEqual({ ok: false, pesan: expect.stringContaining("belum diberi akses") });
    expect(mock.pindah).not.toHaveBeenCalled();
  });
  it("data rusak ditolak sebelum apa pun dibaca: uuid, kunci, tahap tujuan, tipe isian, hasil", async () => {
    const rusak: unknown[] = [
      null, undefined, {}, { ...dasar, customerId: "x" }, { ...dasar, customerId: "" }, { ...dasar, kunci: "x" }, { ...dasar, kunci: undefined },
      { ...dasar, ke: "Datang" }, { ...dasar, ke: "Dihubungi" }, { ...dasar, ke: "Baru" }, { ...dasar, ke: 5 }, { ...dasar, tanggalBooking: 5 }, { ...dasar, tindakLanjut: null },
      { ...dasar, catatan: null }, { ...dasar, hasil: "Ngambek" }, { ...dasar, hasil: undefined },
    ];
    for (const r of rusak) {
      expect(await pindahTahapAksi(r as never)).toEqual({ ok: false, pesan: "Data tidak lengkap. Muat ulang halaman lalu coba lagi." });
    }
    expect(mock.pindah).not.toHaveBeenCalled();
  });
  it("semua tahap tujuan yang sah dan hasil Tertarik/Nanti diterima", async () => {
    for (const ke of ["Menjawab", "Booking", "Selesai", "Tidak berminat", "Nomor salah", "Tidak menjawab"] as const) await pindahTahapAksi({ ...dasar, ke });
    for (const hasil of ["", "Tertarik", "Nanti"] as const) await pindahTahapAksi({ ...dasar, ke: "Menjawab", hasil });
    expect(mock.pindah).toHaveBeenCalledTimes(9);
  });
  it("hasil dari pindahTahap (galat database) dikembalikan apa adanya", async () => {
    mock.pindah.mockResolvedValue({ ok: false, pesan: "Kasus ini sudah ditutup." });
    expect(await pindahTahapAksi(dasar)).toEqual({ ok: false, pesan: "Kasus ini sudah ditutup." });
  });
});

describe("catatDihubungiAksi (jalur lama tetap bekerja untuk kartu pipeline)", () => {
  const catat = { customerId: C, petId: null, tab: "grooming" as const, cabangId: null, hasil: "Tertarik", catatan: "a", kunci: K };
  it("meneruskan; menolak data rusak dan tanpa akses", async () => {
    expect(await catatDihubungiAksi(catat)).toEqual({ ok: true, sudahAda: false });
    expect(mock.catat).toHaveBeenCalledTimes(1);
    expect((await catatDihubungiAksi({ ...catat, tab: "ngawur" as never })).ok).toBe(false);
    mock.akses = { ok: false, role: null, bolehUnduh: false };
    expect((await catatDihubungiAksi(catat)).ok).toBe(false);
    expect(mock.catat).toHaveBeenCalledTimes(1);
  });
});
