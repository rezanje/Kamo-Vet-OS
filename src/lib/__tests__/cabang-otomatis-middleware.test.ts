// Melihat data tidak boleh mentok di "Pilih cabang" (Mas Aldi, 1 Januari 2027): cabang mengikuti dokumen / shift / akses akun.
// Klien tiruan di sini menerapkan saringan kueri dan RLS cabang, supaya akses lintas cabang benar-benar teruji.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const U = (n: number) => `eb200000-0000-4000-8000-00000000000${n}`;
const [A, B, TOKO, TOKO2] = [U(1), U(2), U(3), U(4)];
const [VISIT_B, RANAP_B, RACIK_B, STRUK, VISIT_IMPOR] = [U(5), U(6), U(7), U(8), U(9)];
const s = vi.hoisted(() => ({ role: "DOCTOR", grants: [] as string[], shift: null as null | { type: string; branch: string } }));

vi.mock("@supabase/ssr", () => ({ createServerClient: () => {
  const boleh = (id: string | null) => !!id && (s.role === "OWNER" || s.grants.includes(id));
  const visit = (branch_id: string | null) => ({ id: branch_id ? VISIT_B : VISIT_IMPOR, branch_id });
  const rows = (table: string): Record<string, unknown>[] => ({
    profiles: [{ id: "akun", role: s.role, is_active: true }],
    user_branches: s.grants.map(branch_id => ({ user_id: "akun", branch_id })),
    branches: [[A, "KLINIK"], [B, "KLINIK"], [TOKO, "PETSHOP"], [TOKO2, "PETSHOP"]].map(([id, type]) => ({ id, type, name: id, code: id, is_active: true })),
    cashier_shifts: s.shift ? [{ id: "shift", opened_by: "akun", status: "open", shift_type: s.shift.type, branch_id: s.shift.branch, branches: { name: "X" } }] : [],
    visits: [visit(B), visit(null)].filter(v => v.branch_id === null || boleh(v.branch_id)),
    inpatient_records: boleh(B) ? [{ id: RANAP_B, visits: visit(B) }] : [],
    compounding_recipes: boleh(B) ? [{ id: RACIK_B, medical_records: { visits: [visit(B)] } }] : [],
    sales: boleh(TOKO2) ? [{ id: STRUK, branch_id: TOKO2 }] : [],
  } as Record<string, Record<string, unknown>[]>)[table] ?? [];
  return {
    auth: { getClaims: async () => ({ data: { claims: { sub: "akun" } }, error: null }) },
    rpc: async () => ({ data: [], error: null }),
    from: (table: string) => {
      let data = rows(table); let satu = false;
      const q = {
        select: () => q, order: () => q,
        eq: (k: string, v: unknown) => { data = data.filter(r => r[k] === v); return q; },
        in: (k: string, v: unknown[]) => { data = data.filter(r => v.includes(r[k])); return q; },
        maybeSingle: () => { satu = true; return q; },
        then: (ok: (r: unknown) => unknown) => Promise.resolve({ data: satu ? data[0] ?? null : data, error: null }).then(ok),
      };
      return q;
    },
  };
} }));
import { updateSession } from "../supabase/middleware";

async function buka(path: string, { cookie, method = "GET" }: { cookie?: string; method?: string } = {}) {
  const request = new NextRequest(`https://vetos.test${path}`, { method });
  request.headers.set("x-kamo-operational-record", "1"); // palsu dari luar
  const mode = path.startsWith("/kasir") ? "petshop" : "klinik";
  if (cookie) request.cookies.set(`kamo-branch-${mode}`, JSON.stringify({ userId: "akun", branchId: cookie }));
  const r = await updateSession(request);
  const lokasi = r.headers.get("location");
  return {
    lolos: r.headers.get("x-middleware-next") === "1",
    cabang: r.headers.get("x-middleware-request-x-kamo-operational-branch"),
    dariData: r.headers.get("x-middleware-request-x-kamo-operational-record") === "1",
    tujuan: lokasi ? new URL(lokasi) : null,
    simpan: r.cookies.get(`kamo-branch-${mode}`)?.value,
  };
}
beforeEach(() => { s.role = "DOCTOR"; s.grants = [A, B]; s.shift = null; });

describe("belum memilih cabang", () => {
  it("akun satu cabang langsung masuk ke cabangnya", async () => {
    s.grants = [A, TOKO];
    expect(await buka("/klinik/antrian")).toMatchObject({ lolos: true, cabang: A, dariData: false });
    expect(await buka("/kasir/pengeluaran")).toMatchObject({ lolos: true, cabang: TOKO });
  });
  it("akun banyak cabang / akses penuh melihat semua cabang yang boleh diaksesnya", async () => {
    expect(await buka("/klinik/rawat-inap")).toMatchObject({ lolos: true, cabang: "all" });
    s.role = "OWNER"; s.grants = [];
    expect(await buka("/klinik")).toMatchObject({ lolos: true, cabang: "all" });
  });
  it("akun tanpa cabang klinik tetap tidak masuk", async () => {
    s.grants = [TOKO];
    expect(await buka("/klinik/antrian")).toMatchObject({ lolos: false });
  });
  it("kasir petshop banyak cabang tetap memilih, lalu kembali ke halaman yang dibuka", async () => {
    s.grants = [TOKO, TOKO2];
    const r = await buka("/kasir/retur?q=1");
    expect(r.tujuan?.pathname).toBe("/mulai/cabang");
    expect(r.tujuan?.searchParams.get("next")).toBe("/kasir/retur?q=1");
  });
});

describe("halaman detail memakai cabang datanya", () => {
  it.each([`/klinik/pembayaran/${VISIT_B}`, `/klinik/pembayaran/${VISIT_B}/invoice?invoice_id=x`, `/klinik/rekam-medis/${VISIT_B}`,
    `/klinik/rawat-inap/${RANAP_B}/tagihan`, `/klinik/racik/${RACIK_B}`])("%s terbuka tanpa memilih, walau sedang memilih cabang lain", async (path) => {
    expect(await buka(path)).toMatchObject({ lolos: true, cabang: B, dariData: true });
    expect(await buka(path, { cookie: A })).toMatchObject({ lolos: true, cabang: B, dariData: true });
    expect(await buka(path, { cookie: A, method: "POST" })).toMatchObject({ lolos: true, cabang: B });
    expect(await buka(path, { cookie: B })).toMatchObject({ lolos: true, cabang: B, dariData: false });
  });
  it("shift berjalan di cabang lain tidak menghalangi melihat, dan pilihan cabang kerja tidak diubah", async () => {
    s.shift = { type: "klinik", branch: A };
    expect(await buka(`/klinik/pembayaran/${VISIT_B}`, { cookie: A })).toMatchObject({ lolos: true, cabang: B, simpan: undefined });
  });
  it("struk petshop dari laporan terbuka tanpa memilih", async () => {
    s.grants = [TOKO, TOKO2];
    expect(await buka(`/kasir/struk/${STRUK}`)).toMatchObject({ lolos: true, cabang: TOKO2 });
  });
  it("data cabang di luar akses TIDAK memberi cabang itu", async () => {
    s.grants = [A];
    for (const path of [`/klinik/pembayaran/${VISIT_B}`, `/klinik/rawat-inap/${RANAP_B}`, `/klinik/racik/${RACIK_B}`]) {
      expect(await buka(path), path).toMatchObject({ cabang: A, dariData: false });
      expect(await buka(path, { method: "POST" }), path).toMatchObject({ cabang: A });
    }
  });
  it("riwayat impor tanpa cabang memakai cabang yang dipilih / bawaan akun", async () => {
    expect(await buka(`/klinik/rekam-medis/${VISIT_IMPOR}`, { cookie: A })).toMatchObject({ lolos: true, cabang: A });
    expect(await buka(`/klinik/rekam-medis/${VISIT_IMPOR}`)).toMatchObject({ lolos: true, cabang: "all" });
  });
  it("Mulai shift dari tagihan membuka shift di cabang tagihan itu", async () => {
    const path = `/klinik/shift?next=${encodeURIComponent(`/klinik/pembayaran/${VISIT_B}`)}`;
    expect(await buka(path)).toMatchObject({ lolos: true, cabang: B });
    expect(await buka(path, { method: "POST", cookie: A })).toMatchObject({ lolos: true, cabang: B });
  });
});

describe("shift berjalan menentukan cabang kerja", () => {
  beforeEach(() => { s.shift = { type: "klinik", branch: B }; });
  it("halaman kerja mengikuti cabang shift dan pilihannya disimpan", async () => {
    for (const cookie of [undefined, A, "all"]) {
      const r = await buka("/klinik/registrasi", { cookie });
      expect(r).toMatchObject({ lolos: true, cabang: B });
      expect(JSON.parse(r.simpan!)).toEqual({ userId: "akun", branchId: B });
    }
  });
  it("form yang terlanjur dikirim dari cabang lain ditolak, bukan dipindah diam-diam", async () => {
    const r = await buka("/klinik/registrasi", { cookie: A, method: "POST" });
    expect(r.lolos).toBe(false);
    expect(r.tujuan?.searchParams.get("error")).toContain("Pilih cabang");
    expect(r.tujuan?.searchParams.get("next")).toBeNull();
  });
  it("shift di cabang yang aksesnya sudah dicabut tidak membuka cabang itu", async () => {
    s.grants = [A];
    expect((await buka("/klinik/registrasi", { cookie: A })).lolos).toBe(false);
  });
});
