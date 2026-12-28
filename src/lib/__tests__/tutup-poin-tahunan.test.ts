import { beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ role: "OWNER", jawaban: [] as { data: unknown; error: unknown }[], rpc: [] as unknown[] }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(decodeURIComponent(url)); } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/loyalty-server", () => ({ jalankanPerawatanLoyalty: vi.fn() }));
const client = {
  auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role: db.role } }) }) }) }),
  rpc: async (nama: string, args: unknown) => { db.rpc.push([nama, args]); return db.jawaban.shift(); },
};
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client }));
import { tutupPoinTahunan } from "@/app/(app)/pengaturan/tier/actions";
import { bacaPoinBeredar } from "@/lib/poin-beredar";

const form = () => { const f = new FormData(); f.set("tahun", "2026"); return f; };
const kelompok = (pelanggan: number, selesai: boolean) => ({ data: { pelanggan, selesai }, error: null });

beforeEach(() => { db.role = "OWNER"; db.jawaban = []; db.rpc = []; });

it("menutup semua kelompok sampai selesai, bukan hanya 1.000 pelanggan pertama", async () => {
  db.jawaban = [kelompok(500, false), kelompok(500, false), kelompok(500, false), kelompok(12, true)];
  await expect(tutupPoinTahunan(form())).rejects.toThrow("Poin 1512 pelanggan ditutup untuk tahun 2026");
  expect(db.rpc).toEqual(Array(4).fill(["tutup_poin_tahunan", { p_tahun: 2026 }]));
});

it("terputus di tengah dilaporkan sebagai belum selesai", async () => {
  db.jawaban = [kelompok(500, false), { data: null, error: { message: "koneksi putus" } }];
  await expect(tutupPoinTahunan(form())).rejects.toThrow("?error=koneksi putus. Baru 500 pelanggan yang ditutup, tekan lagi untuk melanjutkan.");
});

it("selain OWNER ditolak tanpa menyentuh database", async () => {
  db.role = "ADMIN";
  await expect(tutupPoinTahunan(form())).rejects.toThrow("Hanya OWNER");
  expect(db.rpc).toEqual([]);
});

it("poin beredar yang gagal dibaca bukan 0", async () => {
  const diam = vi.spyOn(console, "error").mockImplementation(() => {});
  db.jawaban = [{ data: null, error: { message: "x" } }, { data: [{ total: 23000, pelanggan: 2300 }], error: null }];
  expect(await bacaPoinBeredar(client)).toBeNull();
  expect(await bacaPoinBeredar(client)).toEqual({ total: 23000, pelanggan: 2300 });
  diam.mockRestore();
});
