// muatNaskahLama: gagal apa pun = null (halaman lama memakai teks bawaan), tidak pernah melempar.
import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
import { muatNaskahLama } from "../followup-pipeline-server";

type K = Parameters<typeof muatNaskahLama>[0];
const klien = (rpc: unknown) => ({ rpc }) as unknown as K;

describe("muatNaskahLama", () => {
  it("mengembalikan jawaban database apa adanya", async () => {
    const r = await muatNaskahLama(klien(vi.fn(async () => ({ data: { grooming: "Halo {nama}" }, error: null }))));
    expect(r).toEqual({ grooming: "Halo {nama}" });
  });
  it("galat database, jawaban kosong, bukan objek, fungsi hilang, atau pelemparan: null", async () => {
    expect(await muatNaskahLama(klien(vi.fn(async () => ({ data: null, error: { code: "PGRST202", message: "x" } }))))).toBeNull();
    expect(await muatNaskahLama(klien(vi.fn(async () => ({ data: null, error: null }))))).toBeNull();
    expect(await muatNaskahLama(klien(vi.fn(async () => ({ data: "teks", error: null }))))).toBeNull();
    expect(await muatNaskahLama(klien(vi.fn(() => { throw new Error("jaringan"); })))).toBeNull();
    expect(await muatNaskahLama({} as K)).toBeNull();
  });
  it("memanggil fungsi yang benar tanpa argumen", async () => {
    const rpc = vi.fn(async () => ({ data: {}, error: null }));
    await muatNaskahLama(klien(rpc));
    expect(rpc).toHaveBeenCalledWith("followup_template_lama");
  });
});
