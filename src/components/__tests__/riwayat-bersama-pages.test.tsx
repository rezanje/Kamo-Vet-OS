import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// RS-2 (UAT 30 Okt 2026): OWNER, cabang aktif VET_CMGG, CRM → pelanggan → hewan → riwayat menampilkan 0 riwayat
// karena SELECT biasa menyembunyikan riwayat bersama hasil impor. Fixture fiktif berbentuk UAT: dua riwayat
// bersama (15/1 dan 16/1 WIB) + satu kunjungan cabang. "cabang" = header cabang aktif (SELECT biasa tidak melihat
// riwayat bersama); "semua" = Semua cabang sungguhan (SELECT biasa melihatnya untuk OWNER/ADMIN).
const s = vi.hoisted(() => ({
  role: "OWNER", active: true, mode: "cabang" as "cabang" | "semua",
  shared: [] as Record<string, unknown>[], extraNormal: [] as Record<string, unknown>[],
  rpcError: "" as "" | "list" | "detail", profileError: false, petError: false, visitError: false,
  detailOverride: null as null | { data: unknown; error: unknown }, petCustomer: "cust-uji",
  rpcCalls: [] as { name: string; args: Record<string, unknown> }[],
  otherBranch: [] as Record<string, unknown>[], otherRecords: [] as Record<string, unknown>[], rekmedError: false,
}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("next/link", () => ({ default: ({ children, href, ...props }: React.PropsWithChildren<{ href: string }>) => <a href={href} {...props}>{children}</a> }));
vi.mock("@/lib/dokter", () => ({ daftarDokter: async () => [] }));
vi.mock("@/lib/service-performers-server", () => ({ loadServiceStaff: async () => [], loadBranchGroomingPolicy: async () => null }));
vi.mock("@/lib/rombongan-server", () => ({ bacaSaudaraKunjungan: async () => [] }));
vi.mock("@/lib/katalog-racikan-server", () => ({ bolehRacikKhusus: async () => false, loadKatalogRacikan: async () => [] }));
vi.mock("@/app/(app)/klinik/rekam-medis/[visitId]/RekamForm", () => ({ RekamForm: () => null }));
vi.mock("@/app/(app)/klinik/rekam-medis/[visitId]/RacikanInline", () => ({ RacikanInline: () => null }));
vi.mock("@/app/(app)/klinik/rawat-inap/actions", () => ({ admitInpatient: vi.fn(), continueToInpatient: vi.fn() }));

const PET = "pet-uji", CUST = "cust-uji", S1 = "visit-s1", S2 = "visit-s2", A1 = "visit-a1";
const sharedRow = (id: string, tanggal: string, n: number) => ({
  visit_id: id, pet_id: PET, customer_id: CUST, tanggal, dokter: `drh. Uji ${n}`, keluhan: `Keluhan uji ${n}`,
  diagnosis: `UJI DIAGNOSIS ${n} - BUKAN PASIEN NYATA`, anamnesis: `Anamnesis uji ${n}`, gejala_klinis: `Gejala uji ${n}`, terapi: `UJI TERAPI ${n}`,
});
const embedded = { pets: { name: "UJI KUCING SINTETIS", species: "Kucing", breed: null }, customers: { name: "UJI SIM REKMED 291026", phone: "0800000000" } };
const normalOf = (r: Record<string, unknown>) => ({
  id: r.visit_id, pet_id: PET, branch_id: null, created_at: r.tanggal, dokter: r.dokter, keluhan: r.keluhan, legacy_source_key: `wowo-test::${r.visit_id}`,
  ...embedded, branches: null, medical_records: { diagnosis: r.diagnosis, anamnesis: r.anamnesis }, inpatient_records: [],
});
const branchVisit = {
  id: A1, pet_id: PET, branch_id: "branch-a", created_at: "2026-02-01T01:00:00+00:00", dokter: "drh. Cabang", keluhan: "Keluhan cabang",
  legacy_source_key: null, ...embedded, branches: { code: "VET_CMGG" }, medical_records: { diagnosis: "Diagnosis cabang", anamnesis: null },
  inpatient_records: [], poli: "Poli Umum", status: "Selesai",
};

// RLS yang ditiru: SELECT berheader cabang ("cabang") melihat riwayat impor hanya untuk DOKTER aktif (20261109100100);
// tanpa header ("semua" atau klien lintas cabang) OWNER/ADMIN dan DOKTER aktif melihatnya; STAFF tidak pernah.
// Klien Rekam Medis (header baca rekam medis, 20261220000000): peran klinik aktif (OWNER, ADMIN, DOKTER, STAFF klinik)
// melihat SEMUA kunjungan (semua cabang + impor); FINANCE / nonaktif = aturan lintas cabang lama.
// Kunjungan cabang lain (`otherBranch`, branch-b) terlihat lewat header cabang-a tidak pernah; lintas cabang hanya OWNER/ADMIN.
type Jenis = "cabang" | "lintas" | "rekmed";
function visibleVisits(jenis: Jenis = "cabang") {
  const lintas = jenis !== "cabang";
  if (jenis === "rekmed" && s.active && ["OWNER", "ADMIN", "DOCTOR", "STAFF"].includes(s.role)) {
    return [branchVisit, ...s.shared.map(normalOf), ...s.extraNormal, ...s.otherBranch];
  }
  const lihatImpor = s.active && (s.role === "DOCTOR" || ((lintas || s.mode === "semua") && ["OWNER", "ADMIN"].includes(s.role)));
  const lihatCabangLain = s.active && ["OWNER", "ADMIN"].includes(s.role) && (lintas || s.mode === "semua");
  return [branchVisit, ...(lihatImpor ? s.shared.map(normalOf) : []), ...s.extraNormal, ...(lihatCabangLain ? s.otherBranch : [])];
}

vi.mock("@/lib/supabase/server", () => {
  const client = (jenis: Jenis) => ({
    auth: { getUser: async () => ({ data: { user: { id: "actor" } } }) },
    rpc: async (name: string, args: Record<string, unknown>) => {
      s.rpcCalls.push({ name, args });
      if (name === "daftar_rekam_medis_halaman") {
        if (s.visitError) return { data: null, error: { message: "PRIVATE visits failure" } };
        const lingkup = visibleVisits(jenis).filter(r => (!args.p_pet || r.pet_id === args.p_pet)
          && (!args.p_cabang || r.branch_id === args.p_cabang || (r.branch_id == null && !!r.legacy_source_key)));
        const offset = args.p_offset as number, batas = args.p_batas as number;
        return { data: { jumlah: lingkup.length, batas, offset, baris: lingkup.slice(offset, offset + batas),
          ringkasan: { riwayat: lingkup.length, hewan: new Set(lingkup.map(r => r.pet_id)).size, impor: lingkup.filter(r => r.legacy_source_key).length } }, error: null };
      }
      if (name === "riwayat_bersama_hewan") {
        if (s.rpcError === "list") return { data: null, error: { code: "42501", message: "PRIVATE backend detail" } };
        const all = s.shared.filter(r => r.pet_id === args.p_pet);
        const dari = args.p_dari as number, jumlah = args.p_jumlah as number;
        return { data: all.slice(dari, dari + jumlah), error: null };
      }
      if (name === "detail_riwayat_bersama") {
        if (s.detailOverride) return s.detailOverride;
        if (s.rpcError === "detail") return { data: null, error: { code: "42501", message: "PRIVATE backend detail" } };
        return { data: s.shared.filter(r => r.visit_id === args.p_visit), error: null };
      }
      return { data: false, error: null };
    },
    from: (table: string) => {
      const filters: [string, unknown][] = [];
      let range: [number, number] | null = null;
      const source = (): { data: Record<string, unknown>[] | null; error: unknown } => {
        if (table === "profiles") return s.profileError ? { data: null, error: { message: "x" } } : { data: [{ id: "actor", role: s.role, is_active: s.active }], error: null };
        if (table === "pets") return s.petError ? { data: null, error: { message: "x" } } : { data: [{ id: PET, customer_id: s.petCustomer, name: "UJI KUCING SINTETIS", species: "Kucing", breed: null, customers: embedded.customers }], error: null };
        if (jenis === "rekmed" && s.rekmedError) return { data: null, error: { message: "PRIVATE rekmed failure" } };
        if (table === "visits") return s.visitError ? { data: null, error: { message: "PRIVATE visits failure" } } : { data: visibleVisits(jenis).map(v => ({ customer_id: CUST, ...v })), error: null };
        if (table === "medical_records") {
          const ids = new Set(visibleVisits(jenis).map(v => v.id));
          return { data: [...s.shared.filter(r => ids.has(r.visit_id as string)).map(r => ({ id: `mr-${r.visit_id}`, visit_id: r.visit_id, diagnosis: r.diagnosis,
            anamnesis: r.anamnesis, gejala_klinis: r.gejala_klinis, catatan_resep: r.terapi })),
            ...s.otherRecords.filter(r => ids.has(r.visit_id as string))], error: null };
        }
        return { data: [], error: null };
      };
      const result = () => {
        const r = source();
        const rows = r.data?.filter(row => filters.every(([k, v]) => row[k] === v)) ?? null;
        return { rows, error: r.error };
      };
      const query = {
        select: () => query, eq: (k: string, v: unknown) => { filters.push([k, v]); return query; },
        in: () => query, is: () => query, or: () => query, order: () => query, limit: () => query,
        range: (a: number, b: number) => { range = [a, b]; return query; },
        maybeSingle: async () => { const r = result(); return { data: r.rows?.[0] ?? null, error: r.error }; },
        then: (resolve: (v: unknown) => unknown) => {
          const r = result();
          const data = r.rows && range ? r.rows.slice(range[0], range[1] + 1) : r.rows;
          return Promise.resolve({ data, count: r.rows ? r.rows.length : null, error: r.error }).then(resolve);
        },
      };
      return query;
    },
  });
  return {
    createClient: async () => client("cabang"),
    createClientLintasCabang: async () => ({ client: client("lintas"), cabangAktif: s.mode === "cabang" ? "branch-a" : null }),
    createClientRekamMedis: async () => ({ client: client("rekmed"), cabangAktif: s.mode === "cabang" ? "branch-a" : null }),
  };
});
import ListPage from "@/app/(app)/klinik/rekam-medis/page";
import DetailPage from "@/app/(app)/klinik/rekam-medis/[visitId]/page";
import { RekamMedisGagalDimuat, RiwayatBersamaDetail } from "@/app/(app)/klinik/rekam-medis/[visitId]/RiwayatBersamaDetail";
import { RekamLintasCabangDetail } from "@/app/(app)/klinik/rekam-medis/[visitId]/RekamLintasCabangDetail";

const listHtml = async (search: Record<string, string> = { pet: PET }) => renderToStaticMarkup(await ListPage({ searchParams: Promise.resolve(search) }));
const detail = async (visitId: string) => DetailPage({ params: Promise.resolve({ visitId }), searchParams: Promise.resolve({}) });
const occurrences = (html: string, needle: string) => html.split(needle).length - 1;
const listCalls = () => s.rpcCalls.filter(c => c.name === "riwayat_bersama_hewan");

beforeEach(() => {
  Object.assign(s, { role: "OWNER", active: true, mode: "cabang", extraNormal: [], rpcError: "", profileError: false, petError: false,
    visitError: false, detailOverride: null, petCustomer: CUST, rpcCalls: [], otherBranch: [], otherRecords: [], rekmedError: false });
  s.shared = [sharedRow(S2, "2026-01-15T17:00:00+00:00", 2), sharedRow(S1, "2026-01-14T17:00:00+00:00", 1)];
});

describe("pet history list (customer → pet → history)", () => {
  it.each(["cabang", "semua"] as const)("OWNER (%s) sees both shared imports + branch visit, each once, with the same shared rows", async mode => {
    s.mode = mode;
    const html = await listHtml();
    expect(html).toContain("15 Jan 2026");
    expect(html).toContain("16 Jan 2026");
    expect(html).toContain("UJI DIAGNOSIS 1 - BUKAN PASIEN NYATA");
    expect(html).toContain("UJI DIAGNOSIS 2 - BUKAN PASIEN NYATA");
    expect(html).toContain("Diagnosis cabang");
    for (const id of [S1, S2, A1]) expect(occurrences(html, `href="/klinik/rekam-medis/${id}"`)).toBe(1);
    expect(occurrences(html, "Riwayat impor (semua cabang)")).toBe(2);
    expect(occurrences(html, ">Impor</span>")).toBe(2);
    expect(html).not.toContain("Belum ada riwayat medis untuk anabul ini.");
    // Newest first (server order): branch visit (1 Feb), then 16/1, then 15/1.
    expect(html.indexOf(A1)).toBeLessThan(html.indexOf(S2));
    expect(html.indexOf(S2)).toBeLessThan(html.indexOf(S1));
    // One server page; read WITHOUT the branch header. Default since 28 Nov 2026 (Andri): ALL branches (p_cabang null),
    // also with an active branch; "?cabang=aktif" restores the active-branch filter (branch + imports).
    expect(listCalls()).toHaveLength(0);
    expect(s.rpcCalls).toEqual([{ name: "daftar_rekam_medis_halaman",
      args: { p_cabang: null, p_cari: null, p_tampilan: "semua", p_pet: PET, p_batas: 50, p_offset: 0 } }]);
  });
  it("counts the shared imports in the stats (no more 0 riwayat / 0 hasil import)", async () => {
    const html = await listHtml();
    expect(html).toMatch(/RIWAYAT TERSIMPAN<\/div><div[^>]*>3</);
    expect(html).toMatch(/HASIL IMPORT<\/div><div[^>]*>2</);
  });
  it.each(["ADMIN", "DOCTOR"])("%s at the active branch also sees the imports (server RPC, no RS-2 reader call)", async role => {
    s.role = role;
    const html = await listHtml();
    expect(listCalls()).toHaveLength(0);
    for (const id of [S1, S2, A1]) expect(occurrences(html, `href="/klinik/rekam-medis/${id}"`)).toBe(1);
    expect(html).toContain("Diagnosis cabang");
  });
  it("STAFF klinik (aktif) now sees the imports too (20261220000000: all clinic roles read all branches + imports)", async () => {
    s.role = "STAFF";
    const html = await listHtml();
    for (const id of [S1, S2, A1]) expect(occurrences(html, `href="/klinik/rekam-medis/${id}"`)).toBe(1);
    expect(listCalls()).toHaveLength(0);
  });
  it.each([["FINANCE", true], ["OWNER", false]] as const)("%s (active=%s) without RLS access sees no imports, only the branch visit", async (role, active) => {
    s.role = role; s.active = active;
    const html = await listHtml();
    expect(html).not.toContain(`href="/klinik/rekam-medis/${S1}"`);
    expect(html).toContain("Diagnosis cabang");
    expect(listCalls()).toHaveLength(0);
  });
  it("general list (no pet): one server page for ALL branches by default; ?cabang=aktif = the active branch", async () => {
    await listHtml({ kelompok: "kunjungan" });
    expect(s.rpcCalls).toEqual([{ name: "daftar_rekam_medis_halaman",
      args: { p_cabang: null, p_cari: null, p_tampilan: "rawat-jalan", p_pet: null, p_batas: 50, p_offset: 0 } }]);
    s.rpcCalls.length = 0;
    await listHtml({ kelompok: "kunjungan", cabang: "aktif" });
    expect(s.rpcCalls).toEqual([{ name: "daftar_rekam_medis_halaman",
      args: { p_cabang: "branch-a", p_cari: null, p_tampilan: "rawat-jalan", p_pet: null, p_batas: 50, p_offset: 0 } }]);
  });
  it("shows a generic failure (never an empty or partial history) when the server read fails", async () => {
    s.visitError = true;
    const html = await listHtml();
    expect(html).toContain('role="alert"');
    expect(html).toContain("belum dapat dimuat lengkap");
    expect(html).not.toContain("<table");
    expect(html).not.toContain("Belum ada riwayat medis");
    expect(html).not.toContain("PRIVATE");
  });
  it("pages 1001 shared rows + the branch row on the server without a 1000-row cap or duplicates", async () => {
    s.shared = Array.from({ length: 1001 }, (_, i) => sharedRow(`v-${String(i).padStart(5, "0")}`, `2025-01-01T${String(i % 24).padStart(2, "0")}:00:00+00:00`, i));
    const html = await listHtml();
    expect(html).toMatch(/RIWAYAT TERSIMPAN<\/div><div[^>]*>1002</);
    expect(html).not.toContain('role="alert"');
    expect(occurrences(html, `href="/klinik/rekam-medis/${A1}"`)).toBe(1);
    expect(html.match(/href="\/klinik\/rekam-medis\/(v-|visit-)[^"]*"/g)).toHaveLength(50);
    expect(s.rpcCalls.map(c => c.name)).toEqual(["daftar_rekam_medis_halaman"]);
  });
});

describe("history detail", () => {
  const sharedProps = async (id: string) => {
    const out = await detail(id) as React.ReactElement<Record<string, unknown>>;
    expect(out.type).toBe(RiwayatBersamaDetail);
    return { props: out.props, html: renderToStaticMarkup(out) };
  };
  it.each(["cabang", "semua"] as const)("OWNER (%s) gets the same read-only renderer with date, doctor, clinical fields and therapy", async mode => {
    s.mode = mode;
    const { props, html } = await sharedProps(S1);
    expect((props.row as Record<string, unknown>).visit_id).toBe(S1);
    expect(html).toContain("15 Januari 2026");
    for (const text of ["drh. Uji 1", "Anamnesis uji 1", "Gejala uji 1", "UJI DIAGNOSIS 1 - BUKAN PASIEN NYATA", "UJI TERAPI 1", "UJI KUCING SINTETIS", "UJI SIM REKMED 291026", "baca saja"]) {
      expect(html).toContain(text);
    }
    // No edit/billing/consent/inpatient actions: no form controls and no links out except back to the pet history.
    expect(html).not.toMatch(/<form|<button|<input|<textarea|<select/i);
    expect(html.match(/href="[^"]*"/g)).toEqual([`href="/klinik/rekam-medis?pet=${PET}"`]);
    expect(html).toContain(`href="/klinik/rekam-medis?pet=${PET}"`);
    expect(s.rpcCalls).toEqual([{ name: "detail_riwayat_bersama", args: { p_visit: S1 } }]);
  });
  it("is not found only when the reader answers empty and the normal read found nothing", async () => {
    await expect(detail("visit-tidak-ada")).rejects.toThrow("NOT_FOUND");
  });
  it.each([
    ["the reader is refused", () => { s.rpcError = "detail"; }],
    ["the reader answers malformed", () => { s.detailOverride = { data: { visit_id: S1 }, error: null }; }],
    ["the profile cannot be read", () => { s.profileError = true; }],
    ["the pet belongs to another customer", () => { s.petCustomer = "cust-lain"; }],
    ["the pet cannot be read", () => { s.petError = true; }],
    ["the normal read sees a shared visit the reader refuses", () => { s.mode = "semua"; s.detailOverride = { data: [], error: null }; }],
  ])("shows a generic failure, not 404, when %s", async (_label, setup) => {
    setup();
    const out = await detail(S1) as React.ReactElement;
    expect(out.type).toBe(RekamMedisGagalDimuat);
    const html = renderToStaticMarkup(out);
    expect(html).toContain("Rekam medis belum dapat dimuat");
    expect(html).not.toContain("PRIVATE");
  });
  it("a failing normal read of a non-shared visit is a failure, not 404", async () => {
    s.visitError = true; s.role = "ADMIN";
    expect((await detail(A1) as React.ReactElement).type).toBe(RekamMedisGagalDimuat);
  });
  it.each([["DOCTOR", "cabang"], ["DOCTOR", "semua"], ["ADMIN", "cabang"]] as const)(
    "%s (%s) opens an import listed in the branch list as the read-only renderer (no RS-2 reader, no work page)", async (role, mode) => {
      s.role = role; s.mode = mode;
      const { props, html } = await sharedProps(S1);
      expect((props.row as Record<string, unknown>).visit_id).toBe(S1);
      for (const text of ["15 Januari 2026", "drh. Uji 1", "Anamnesis uji 1", "UJI DIAGNOSIS 1 - BUKAN PASIEN NYATA", "UJI TERAPI 1", "UJI KUCING SINTETIS", "baca saja"]) {
        expect(html).toContain(text);
      }
      expect(html).not.toMatch(/<form|<button|<input|<textarea|<select/i);
      expect(s.rpcCalls.filter(c => c.name === "detail_riwayat_bersama")).toHaveLength(0);
    });
  it("STAFF klinik opens an import as the read-only cross-branch view (20261220000000), no RS-2 reader, no work page", async () => {
    s.role = "STAFF";
    const IMP = "3c1a0000-0000-4000-8000-0000000000c1";  // id asli selalu uuid
    s.shared = [sharedRow(IMP, "2026-01-14T17:00:00+00:00", 1)];
    const out = await detail(IMP) as React.ReactElement;
    expect(out.type).toBe(RekamLintasCabangDetail);
    const html = renderToStaticMarkup(out);
    expect(html).toContain("baca saja");
    expect(html).not.toMatch(/<form|<input|<textarea|<select/i);
    expect(s.rpcCalls.filter(c => c.name === "detail_riwayat_bersama")).toHaveLength(0);
  });
  it.each([["FINANCE", true], ["DOCTOR", false]] as const)("%s (active=%s) still gets 404 for an import (RLS hides it), no reader call", async (role, active) => {
    s.role = role; s.active = active;
    await expect(detail(S1)).rejects.toThrow("NOT_FOUND");
    expect(s.rpcCalls.filter(c => c.name === "detail_riwayat_bersama")).toHaveLength(0);
  });
  it("DOCTOR: an unreadable profile is a failure, not the work page", async () => {
    s.role = "DOCTOR"; s.profileError = true;
    expect((await detail(S1) as React.ReactElement).type).toBe(RekamMedisGagalDimuat);
  });
  it("ADMIN under Semua cabang keeps the existing page (no reader call)", async () => {
    s.role = "ADMIN"; s.mode = "semua";
    const out = await detail(S1) as React.ReactElement;
    expect(out.type).not.toBe(RiwayatBersamaDetail);
    expect(out.type).not.toBe(RekamMedisGagalDimuat);
    expect(s.rpcCalls.filter(c => c.name === "detail_riwayat_bersama")).toHaveLength(0);
  });
  it("OWNER opening a branch visit keeps the existing page (no reader call)", async () => {
    const out = await detail(A1) as React.ReactElement;
    expect(out.type).not.toBe(RiwayatBersamaDetail);
    expect(s.rpcCalls.filter(c => c.name === "detail_riwayat_bersama")).toHaveLength(0);
  });
});

// Andri 28 Nov 2026: "rekmed tidak muncul, pokoknya harus muncul di semua cabang. untuk semua role klinik."
describe("rekam medis cabang lain (20261220000000): baca saja untuk peran klinik", () => {
  const B1 = "3b1a0000-0000-4000-8000-0000000000b1";
  const pasang = () => {
    s.otherBranch = [{ id: B1, pet_id: PET, branch_id: "branch-b", created_at: "2026-03-02T02:00:00+00:00", dokter: "drh. Cabang B", keluhan: "Muntah cabang B",
      legacy_source_key: null, ...embedded, branches: { code: "VET_GRND", name: "Kamo Pets Clinic Granada" }, medical_records: { diagnosis: "Gastritis B", anamnesis: null },
      inpatient_records: [], poli: "Poli Umum", status: "Selesai", archived_at: null }];
    s.otherRecords = [{ id: "mr-b1", visit_id: B1, created_at: "2026-03-02T02:30:00+00:00", diagnosis: "Gastritis B", anamnesis: "Anamnesa cabang B",
      therapy: "Terapi cabang B", gejala_klinis: null, hasil_penunjang: null, follow_up: null, catatan_resep: null, suhu: 38.5, berat: 4 }];
  };
  it.each(["DOCTOR", "STAFF", "ADMIN", "OWNER"])("%s at branch A sees the branch-B visit in the default list (all branches)", async (role) => {
    pasang(); s.role = role;
    const html = await listHtml({ kelompok: "kunjungan", tampilan: "semua" });
    expect(html).toContain(`href="/klinik/rekam-medis/${B1}"`);
    expect(html).toContain("Gastritis B");
  });
  it("FINANCE (not a clinic role) does not gain the branch-B visit through the list", async () => {
    pasang(); s.role = "FINANCE";
    const html = await listHtml({ kelompok: "kunjungan", tampilan: "semua" });
    expect(html).not.toContain(`href="/klinik/rekam-medis/${B1}"`);
  });
  it.each(["DOCTOR", "STAFF"])("%s at branch A opens the branch-B visit as a read-only view with its clinical content", async (role) => {
    pasang(); s.role = role;
    const out = await detail(B1) as React.ReactElement;
    expect(out.type).toBe(RekamLintasCabangDetail);
    const html = renderToStaticMarkup(out);
    for (const t of ["Kamo Pets Clinic Granada", "drh. Cabang B", "Muntah cabang B", "Anamnesa cabang B", "Gastritis B", "Terapi cabang B", "baca saja", "UJI KUCING SINTETIS"]) {
      expect(html).toContain(t);
    }
    expect(html).not.toMatch(/<form|<input|<textarea|<select/i);
    expect(html).not.toContain("Buka rekam medis lengkap");
    expect(html).toContain(`href="/klinik/rekam-medis/pasien/${PET}"`);
  });
  it.each([["FINANCE", true], ["DOCTOR", false], ["STAFF", false]] as const)("%s (active=%s) still gets 404 for the branch-B visit", async (role, active) => {
    pasang(); s.role = role; s.active = active;
    await expect(detail(B1)).rejects.toThrow("NOT_FOUND");
  });
  it("an imported visit with a placeholder owner hides the raw owner name and phone in the read-only view", async () => {
    pasang(); s.role = "DOCTOR";
    s.otherBranch = s.otherBranch.map(r => ({ ...r, legacy_source_key: "uji-impor-1", customers: { name: "drive-download-20261101", phone: "0811111111" } }));
    const html = renderToStaticMarkup(await detail(B1) as React.ReactElement);
    expect(html).toContain("Pemilik perlu verifikasi");
    expect(html).not.toContain("drive-download");
    expect(html).not.toContain("0811111111");
  });
  it("a failing cross-branch read is a failure page, never a 404 or an empty record", async () => {
    pasang(); s.role = "DOCTOR"; s.rekmedError = true;
    expect((await detail(B1) as React.ReactElement).type).toBe(RekamMedisGagalDimuat);
  });
  it("a non-uuid id stays a plain 404 (no cross-branch read)", async () => {
    s.role = "DOCTOR";
    await expect(detail("bukan-uuid")).rejects.toThrow("NOT_FOUND");
  });
  it("the branch-A visit still opens the normal work page (not the read-only view)", async () => {
    pasang(); s.role = "DOCTOR";
    const out = await detail(A1) as React.ReactElement;
    expect(out.type).not.toBe(RekamLintasCabangDetail);
    expect(out.type).not.toBe(RekamMedisGagalDimuat);
  });
});
