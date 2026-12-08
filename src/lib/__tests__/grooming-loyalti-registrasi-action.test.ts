import { beforeEach, expect, it, vi } from "vitest";

// Grooming Loyalti di layar pendaftaran (Andri 8 Des 2026): lookupPetsByPhone ASLI dengan infrastruktur diganti.
// Yang dijaga: satu pembacaan status, hanya TEKS (tanpa kode voucher / riwayat), tidak ada pembacaan bila nomor tak cocok, program mati / galat = null.
const s = vi.hoisted(() => ({
  rpc: [] as Array<{ name: string; args: Record<string, unknown> }>,
  pick: null as Record<string, unknown> | null,
  status: null as Record<string, unknown> | null,
  statusError: null as { code?: string; message: string } | null,
  statusThrow: false,
}));

vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); } }));
vi.mock("@/lib/operational-branch-server", () => ({ requireOperationalBranch: async () => ({ id: "cabang" }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "staf" } } }) },
    rpc: async (name: string, args: Record<string, unknown>) => {
      s.rpc.push({ name, args });
      if (name === "customer_pick_by_phone") return { data: s.pick, error: null };
      if (name === "loyalti_grooming_status") {
        if (s.statusThrow) throw new Error("putus");
        return { data: s.status, error: s.statusError };
      }
      return { data: null, error: null };
    },
    from(table: string) {
      const q: Record<string, unknown> = {};
      const chain = () => q;
      Object.assign(q, {
        select: chain, eq: chain, order: chain,
        maybeSingle: async () => ({ data: table === "customers" ? { id: "pemilik-ada", name: "Jeki" } : null, error: null }),
        then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: table === "pets" ? [{ id: "p1", name: "Mochi" }] : [], error: null }).then(resolve),
      });
      return q;
    },
  }),
}));

import { lookupPetsByPhone } from "@/app/(app)/klinik/registrasi/actions";

const kartu = (o: Record<string, unknown> = {}) => ({ aktif: true, ambang: 6, stempel: 2, bebas: 2, menuju_voucher: 3, berhak: false, kartu_mulai: "2026-12-01", kartu_berakhir: "2027-05-30", tebus_total: 0, voucher: [],
  riwayat: [{ tanggal: "2026-12-01", jenis: "stempel", sumber: "klinik", cabang: "Cabang Rahasia", item: "Grooming X", nilai_gratis: 0 }], ...o });
const statusCalls = () => s.rpc.filter((r) => r.name === "loyalti_grooming_status");

beforeEach(() => { s.rpc = []; s.pick = { status: "one", customer_id: "pemilik-ada" }; s.status = kartu(); s.statusError = null; s.statusThrow = false; });

it("nomor cocok: satu pembacaan status untuk pelanggan itu, jawaban memuat chip status saja", async () => {
  const r = await lookupPetsByPhone("0812-3456-7890");
  expect(statusCalls()).toEqual([{ name: "loyalti_grooming_status", args: { p_customer: "pemilik-ada" } }]);
  expect(r.customer).toMatchObject({ id: "pemilik-ada", name: "Jeki" });
  expect(r.loyalti).toMatchObject({ tampil: true, gratis: false, judul: "Grooming ke-3 dari 6" });
  expect(r.loyalti?.rincian).toContain("3 grooming lagi");
});

it("tidak membocorkan riwayat, cabang, tanggal kartu, atau kode voucher ke petugas pendaftaran", async () => {
  s.status = kartu({ berhak: true, voucher: [{ kode: "LYL-ABCD-EFGH", berlaku_sampai: "2027-01-31" }] });
  const r = await lookupPetsByPhone("0812-3456-7890");
  expect(r.loyalti).toMatchObject({ tampil: true, gratis: true, judul: "Voucher grooming gratis tersedia" });
  const teks = JSON.stringify(r);
  for (const rahasia of ["LYL-ABCD-EFGH", "2027-01-31", "Cabang Rahasia", "Grooming X", "riwayat", "2027-05-30"]) expect(teks).not.toContain(rahasia);
  // hanya kunci yang sudah ada di layar ini + loyalti
  expect(Object.keys(r).sort()).toEqual(["customer", "loyalti", "pets"]);
});

it("program mati (aktif=false) atau status tidak terbaca: loyalti null, pendaftaran tetap jalan", async () => {
  s.status = { aktif: false };
  expect((await lookupPetsByPhone("0812-3456-7890")).loyalti).toBeNull();
  s.status = kartu(); s.statusError = { code: "42501", message: "LG_AKSES" };
  const r = await lookupPetsByPhone("0812-3456-7890");
  expect(r.loyalti).toBeNull();
  expect(r.customer).toMatchObject({ id: "pemilik-ada" });
  s.statusError = null; s.statusThrow = true;
  const r2 = await lookupPetsByPhone("0812-3456-7890");
  expect(r2.loyalti).toBeNull();
  expect(r2.pets).toHaveLength(1);
});

it("nomor tidak cocok / ganda / kosong: nol pembacaan loyalti dan bentuk jawaban lama persis", async () => {
  s.pick = { status: "ambiguous", count: 2 };
  expect(await lookupPetsByPhone("0812-3456-7890")).toEqual({ customer: null, pets: [] });
  s.pick = null;
  expect(await lookupPetsByPhone("0812-3456-7890")).toEqual({ customer: null, pets: [] });
  expect(await lookupPetsByPhone("   ")).toEqual({ customer: null, pets: [] });
  expect(statusCalls()).toHaveLength(0);
});
