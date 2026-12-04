import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

// Nama petugas akun ("Dikerjakan oleh") pada daftar SO (kantor + kasir), detail SO (kantor + kasir) dan layar buat SO (pemilih petugas).
// Teks bebas lama tetap tampil; database tanpa fitur petugas = layar lama.
const s = vi.hoisted(() => ({
  orders: [] as Record<string, unknown>[], petugas: {} as Record<string, string[]>, ringkasError: false, info: null as null | Record<string, unknown>, infoError: false,
  calon: [] as Record<string, unknown>[], rpcCalls: [] as string[],
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw Error(url); }, notFound: () => { throw Error("notFound"); } }));
vi.mock("@/lib/opname-cancellation", () => ({ opnameWarehouseIds: async () => ["wh"], opnameCancellationBlock: async () => null }));
vi.mock("@/lib/opname-result-presence", () => ({ opnameHasResult: async () => false }));
vi.mock("@/lib/shift", () => ({ getOpenShift: async () => ({ branch_id: "br", branchName: "Cabang fiksi" }) }));
vi.mock("@/app/kasir/opname/gudang", () => ({ gudangCabang: async () => ({ id: "wh", name: "Gudang fiksi" }) }));
vi.mock("@/components/OpnameCancellationPanel", () => ({ OpnameCancellationPanel: () => null }));
vi.mock("@/app/(app)/pos/opname/[id]/HasilView", () => ({ HasilView: () => null }));
vi.mock("@/app/(app)/pos/opname/[id]/BebanKaryawanPanel", () => ({ BebanKaryawanPanel: () => null }));
vi.mock("@/app/kasir/opname/[id]/DaftarHitung", () => ({ DaftarHitung: () => <div data-daftar-hitung /> }));
vi.mock("@/components/BackLink", () => ({ BackLink: ({ children }: { children: unknown }) => <a>{children as never}</a> }));
vi.mock("@/components/LocalTransactionDraft", () => ({ PreservedForm: ({ children }: { children: unknown }) => <form>{children as never}</form>, LocalTransactionDraft: () => null }));
vi.mock("@/app/kasir/opname/baru/LingkupPicker", () => ({ LingkupPicker: () => <div data-lingkup-picker /> }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: "actor" } } }) },
  rpc: async (name: string, params: Record<string, unknown>) => {
    s.rpcCalls.push(name);
    if (name === "opname_petugas_ringkas") return s.ringkasError ? { data: null, error: { code: "PGRST202", message: "missing" } } : { data: Object.entries(s.petugas).map(([order_id, nama]) => ({ order_id, nama })).filter((r) => (params.p_orders as string[]).includes(r.order_id)), error: null };
    if (name === "opname_petugas_baca") return s.infoError ? { data: null, error: { code: "PGRST202", message: "missing" } } : { data: s.info, error: null };
    if (name === "opname_calon_petugas") return { data: s.calon, error: null };
    // #664: daftar laporan SO sebagian dimuat oleh halaman daftar kantor; di sini fungsi itu dianggap belum terpasang (bagian laporan tidak tampil)
    if (name === "daftar_opname_laporan") return { data: null, error: { code: "PGRST202", message: "missing" } };
    return { data: null, error: null };
  },
  from(table: string) {
    let single = false;
    const q = {
      select: () => q, eq: () => q, in: () => q, neq: () => q, order: () => q, limit: () => q, range: () => q, maybeSingle: () => { single = true; return q; },
      then(resolve: (v: unknown) => unknown) {
        if (table === "opname_orders") { const rows = s.orders; return Promise.resolve({ data: single ? rows[0] : rows, error: null, count: rows.length }).then(resolve); }
        if (table === "opname_order_items") return Promise.resolve({ data: [], error: null, count: 0 }).then(resolve);
        if (table === "profiles") return Promise.resolve({ data: { full_name: "Kepala Toko" }, error: null }).then(resolve);
        if (table === "item_categories") return Promise.resolve({ data: [{ id: "k1", name: "Makanan kucing" }], error: null }).then(resolve);
        if (table === "warehouses") return Promise.resolve({ data: [{ id: "wh", name: "Gudang fiksi", type: "VET", branches: { name: "Klinik fiksi" } }], error: null }).then(resolve);
        return Promise.resolve({ data: [], error: null, count: 0 }).then(resolve);
      },
    };
    return q;
  },
}) }));
import PosList from "@/app/(app)/pos/opname/page";
import KasirList from "@/app/kasir/opname/page";
import PosDetail from "@/app/(app)/pos/opname/[id]/page";
import KasirDetail from "@/app/kasir/opname/[id]/page";
import PosBaru from "@/app/(app)/pos/opname/baru/page";
import KasirBaru from "@/app/kasir/opname/baru/page";

const order = (id: string, o: Record<string, unknown> = {}) => ({ id, warehouse_id: "wh", no_opname: `OPO.${id}`, tanggal_mulai: "2026-12-03", penanggung_jawab: "Kepala Toko", dikerjakan_oleh: null, keterangan: null, status: "Terbuka",
  warehouses: { name: "Gudang fiksi", type: "VET" }, opname_results: [], opname_order_items: [], ...o });
const info = (o: Record<string, unknown> = {}) => ({ wajib: false, boleh_atur: true, petugas: [{ id: "p1", user_id: "u1", nama: "Santhi Yanithasari", peran_akun: "ADMIN", category_id: null, kategori: null, status: "aktif", ditugaskan_oleh_nama: "Owner", ditugaskan_at: null, dicabut_at: null, dicabut_alasan: null, baris_terkunci: 4, kunci_pertama: null, kunci_terakhir: null }], ...o });
const cell = (html: string, no: string) => (new RegExp(`OPO\\.${no}[\\s\\S]*?data-dikerjakan-oleh[^>]*>([^<]*)<`).exec(html)?.[1] ?? "(tidak ada)");
beforeEach(() => {
  s.orders = [order("1", { dikerjakan_oleh: "Santhi dan Amanda" }), order("2"), order("3", { dikerjakan_oleh: "teks lama" })];
  s.petugas = { "1": ["Dimas Cahyana", "Santhi Yanithasari", "Darul Firdaus", "Owner Kamo"], "2": ["Santhi Yanithasari"] };
  s.ringkasError = false; s.info = info(); s.infoError = false; s.calon = [{ user_id: "u1", full_name: "Santhi Yanithasari", role: "ADMIN" }]; s.rpcCalls = [];
});

it("daftar SO kantor: kolom Dikerjakan oleh menampilkan nama akun (diringkas +N), teks lama tetap ada bila belum ada petugas", async () => {
  const html = renderToStaticMarkup(await PosList({ searchParams: Promise.resolve({}) }));
  expect(html).toContain("<th>Dikerjakan oleh</th>");
  expect(cell(html, "1")).toBe("Dimas Cahyana, Santhi Yanithasari +2 · catatan: Santhi dan Amanda");
  expect(cell(html, "2")).toBe("Santhi Yanithasari");
  expect(cell(html, "3")).toBe("teks lama");
  expect(s.rpcCalls.filter((n) => n === "opname_petugas_ringkas")).toHaveLength(1);
});

it("daftar SO kantor: database tanpa fitur petugas -> kolom jatuh ke teks bebas lama, halaman tetap tampil", async () => {
  s.ringkasError = true;
  const html = renderToStaticMarkup(await PosList({ searchParams: Promise.resolve({}) }));
  expect(cell(html, "1")).toBe("Santhi dan Amanda"); expect(cell(html, "2")).toBe("—"); expect(cell(html, "3")).toBe("teks lama");
  expect(html).toContain("OPO.1"); expect(html).not.toContain("role=\"alert\"");
});

it("daftar SO kasir: kolom Dikerjakan oleh dengan nama petugas", async () => {
  const html = renderToStaticMarkup(await KasirList({ searchParams: Promise.resolve({}) }));
  expect(html).toContain("<th>Dikerjakan oleh</th>");
  expect(cell(html, "2")).toBe("Santhi Yanithasari");
  expect(cell(html, "1")).toContain("Dimas Cahyana");
});

it("detail SO kantor: Dikerjakan oleh = nama petugas aktif + teks lama; panel petugas tampil dengan formulir untuk yang berhak", async () => {
  s.orders = [order("1", { dikerjakan_oleh: "Amanda" })];
  const html = renderToStaticMarkup(await PosDetail({ params: Promise.resolve({ id: "1" }), searchParams: Promise.resolve({}) }));
  expect(/data-dikerjakan-oleh[^>]*>([^<]*)</.exec(html)?.[1]).toBe("Santhi Yanithasari · catatan: Amanda");
  expect(html).toContain("data-panel-petugas"); expect(html).toContain("Santhi Yanithasari"); expect(html).toContain("PETUGAS SO");
});

it("detail SO kantor: bukan pengatur -> panel hanya baca; database lama (fungsi tidak ada) -> tanpa panel, teks lama tetap", async () => {
  s.orders = [order("1", { dikerjakan_oleh: "Amanda" })];
  s.info = info({ boleh_atur: false });
  const baca = renderToStaticMarkup(await PosDetail({ params: Promise.resolve({ id: "1" }), searchParams: Promise.resolve({}) }));
  expect(baca).toContain("data-panel-petugas"); expect(baca).not.toContain("<form");
  s.infoError = true;
  const lama = renderToStaticMarkup(await PosDetail({ params: Promise.resolve({ id: "1" }), searchParams: Promise.resolve({}) }));
  expect(lama).not.toContain("data-panel-petugas");
  expect(/data-dikerjakan-oleh[^>]*>([^<]*)</.exec(lama)?.[1]).toBe("Amanda");
});

it("detail SO kasir: Dikerjakan oleh dan panel petugas ikut tampil", async () => {
  s.orders = [order("1")];
  const html = renderToStaticMarkup(await KasirDetail({ params: Promise.resolve({ id: "1" }), searchParams: Promise.resolve({}) }));
  expect(/data-dikerjakan-oleh[^>]*>([^<]*)</.exec(html)?.[1]).toBe("Santhi Yanithasari");
  expect(html).toContain("data-panel-petugas");
});

it("layar buat SO kantor: pemilih petugas ada di bawah kolom teks bebas (yang lama tetap ada)", async () => {
  const html = renderToStaticMarkup(await PosBaru({ searchParams: Promise.resolve({ gudang: "wh" }) }));
  expect(html).toContain("data-petugas-picker"); expect(html).toContain("Petugas (akun pengguna)"); expect(html).toContain("Pilih petugas");
  expect(html).toContain('name="dikerjakan_oleh"'); expect(html).toContain("Dikerjakan oleh (teks bebas, opsional)");
  expect(html).not.toContain("disabled=\"\"><i class=\"ti ti-user-plus\"");
});

it("layar buat SO kasir: pemilih petugas ada; daftar akun gagal dimuat -> tombol nonaktif, tetap bisa buat SO", async () => {
  const ok = renderToStaticMarkup(await KasirBaru({ searchParams: Promise.resolve({}) }));
  expect(ok).toContain("data-petugas-picker"); expect(ok).toContain("Mulai hitung");
  s.calon = [];
  const kosong = renderToStaticMarkup(await KasirBaru({ searchParams: Promise.resolve({}) }));
  expect(kosong).toContain("SO tetap bisa dibuat tanpa petugas"); expect(kosong).toMatch(/<button[^>]*disabled=""[^>]*>[^<]*<i class="ti ti-user-plus"/);
});
