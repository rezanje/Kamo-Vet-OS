import { beforeEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// muatPanelPetugas: data tidak terbaca -> tidak ada muatan; bukan pengatur / SO tertutup -> tidak memuat calon & kategori; pengatur -> calon + kategori.
const s = vi.hoisted(() => ({ calls: [] as string[], categories: [{ id: "k1", name: "Makanan kucing" }], fromThrows: false }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: () => { throw Error("redirect"); } }));
import { PetugasPanel, muatPanelPetugas } from "@/components/PetugasPanel";
import type { PetugasInfo } from "@/lib/opname-petugas";

const db = () => ({
  rpc: async (name: string) => { s.calls.push(name); return { data: [{ user_id: "u1", full_name: "Santhi", role: "ADMIN" }], error: null }; },
  from(table: string) { s.calls.push(table); if (s.fromThrows) throw Error("boom"); const q = { select: () => q, order: () => q, limit: () => q, then: (r: (v: unknown) => unknown) => Promise.resolve({ data: s.categories, error: null }).then(r) }; return q; },
}) as never;
const info = (o: Partial<PetugasInfo> = {}): PetugasInfo => ({ wajib: false, boleh_atur: true, petugas: [], ...o });
beforeEach(() => { s.calls = []; s.fromThrows = false; });

it("info null (tidak terbaca): tidak ada muatan dan tidak ada panggilan database", async () => {
  expect(await muatPanelPetugas(db(), null, "w", true)).toEqual({ calon: [], kategori: [] });
  expect(s.calls).toEqual([]);
});
it("pengatur + SO terbuka: memuat calon petugas dan kategori", async () => {
  expect(await muatPanelPetugas(db(), info(), "w", true)).toEqual({ calon: [{ user_id: "u1", full_name: "Santhi", role: "ADMIN" }], kategori: [{ id: "k1", name: "Makanan kucing" }] });
  expect(s.calls).toEqual(["opname_calon_petugas", "item_categories"]);
});
it("bukan pengatur atau SO tertutup: tidak memuat apa pun", async () => {
  for (const [boleh, terbuka] of [[false, true], [true, false]] as const) {
    s.calls = [];
    expect(await muatPanelPetugas(db(), info({ boleh_atur: boleh }), "w", terbuka)).toEqual({ calon: [], kategori: [] });
    expect(s.calls).toEqual([]);
  }
});
it("kategori gagal dimuat: calon tetap ada, kategori kosong (pemilih tetap jalan tanpa pilihan lingkup)", async () => {
  s.fromThrows = true;
  const r = await muatPanelPetugas(db(), info(), "w", true);
  expect(r.calon).toHaveLength(1); expect(r.kategori).toEqual([]);
});
it("PetugasPanel: info null -> tidak tampil; ada info -> panel dengan aksi server terpasang", () => {
  expect(PetugasPanel({ orderId: "o", terbuka: true, kembali: "pos", info: null, calon: [], kategori: [] })).toBeNull();
  const el = PetugasPanel({ orderId: "o", terbuka: true, kembali: "kasir", info: info(), calon: [], kategori: [] }) as unknown as { props: Record<string, unknown> };
  expect(el.props).toMatchObject({ orderId: "o", terbuka: true, kembali: "kasir" });
  expect(typeof el.props.tugaskan).toBe("function"); expect(typeof el.props.cabut).toBe("function"); expect(typeof el.props.atur).toBe("function");
  expect(renderToStaticMarkup(PetugasPanel({ orderId: "o", terbuka: true, kembali: "pos", info: info(), calon: [], kategori: [] }) as never)).toContain("data-panel-petugas");
});
