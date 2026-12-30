import { beforeEach, expect, it, vi } from "vitest";

const rpc = vi.fn();
const update = vi.fn();
let role = "ADMIN";
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT ${url}`); } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/master-guard", () => ({
  klienMasterAdmin: vi.fn(),
  assertRole: async (back: string, _apa: string, boleh: string[]) => {
    if (!boleh.includes(role)) throw new Error(`REDIRECT ${back}?error=akses`);
    return { rpc, from: () => ({ update }) };
  },
}));

import { simpanLokasiCabang } from "../actions";

const fd = (v: Record<string, string>) => { const f = new FormData(); for (const [k, x] of Object.entries(v)) f.set(k, x); return f; };

beforeEach(() => { rpc.mockReset(); update.mockReset(); role = "ADMIN"; });

it("menyimpan titik lokasi lewat fungsi database, bukan tulis langsung", async () => {
  rpc.mockResolvedValue({ error: null });
  await expect(simpanLokasiCabang(fd({ id: "b1", lat: "-6.5971", lng: "106.7991", radius_m: "150" }))).rejects.toThrow("success=1");
  expect(rpc).toHaveBeenCalledWith("atur_lokasi_cabang", { p_id: "b1", p_lat: -6.5971, p_lng: 106.7991, p_radius: 150 });
  expect(update).not.toHaveBeenCalled();
});

it("staf ditolak sebelum menyentuh database", async () => {
  role = "STAFF";
  await expect(simpanLokasiCabang(fd({ id: "b1", lat: "-6.5", lng: "106.7", radius_m: "150" }))).rejects.toThrow("error=akses");
  expect(rpc).not.toHaveBeenCalled();
});

it("pesan penolakan database tampil tanpa kode", async () => {
  rpc.mockResolvedValue({ error: { message: "LOKASI_CABANG_AKSES: hanya Super Admin/Admin yang bisa mengubah titik lokasi absen cabang." } });
  await expect(simpanLokasiCabang(fd({ id: "b1", lat: "", lng: "", radius_m: "150" })))
    .rejects.toThrow(encodeURIComponent("Hanya Super Admin/Admin yang bisa mengubah titik lokasi absen cabang."));
  expect(rpc).toHaveBeenCalledWith("atur_lokasi_cabang", { p_id: "b1", p_lat: null, p_lng: null, p_radius: 150 });
});
