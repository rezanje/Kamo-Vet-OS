import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { roundTripClient, type Call, type Reply } from "@/lib/__tests__/helpers/round-trip-client";

// Andri 28 Nov 2026: "tolong tambahan juga menu pencarian pasien antrian". Pencarian berjalan di database pada
// bacaan kunjungan yang sama, di dalam saringan tanggal/cabang/status, atau di semua tanggal (maks. 100).
// Fixture ini menerapkan saringan sungguhan (cabang, tanggal, status, urutan, batas) dan meniru `or` pencarian
// (nama hewan / pemilik / HP / no. antrian) supaya yang diuji adalah baris yang benar-benar dibaca layar.
const s = vi.hoisted(() => ({
  rt: null as null | ReturnType<typeof import("@/lib/__tests__/helpers/round-trip-client").roundTripClient>,
  rows: [] as Record<string, unknown>[],
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => s.rt!.client }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); } }));
vi.mock("@/lib/operational-branch", () => ({ resolveOperationalBranch: async () => null, availableOperationalBranches: async () => [] }));
vi.mock("@/lib/operational-branch-server", () => ({ requireOperationalBranch: async () => ({ id: "branch-a", name: "Cimanggis" }) }));
vi.mock("@/app/(app)/klinik/antrian/LiveRefresh", () => ({ LiveRefresh: () => null }));
vi.mock("@/lib/tanggal", async (original) => ({ ...await original<typeof import("@/lib/tanggal")>(), hariIniWIB: () => "2026-11-28" }));
import Page from "@/app/(app)/klinik/antrian/page";

function visit(id: string, status: string, createdAt: string, pet: string, owner: string, phone: string, extra: Record<string, unknown> = {}) {
  return {
    id, status, created_at: createdAt, branch_id: "branch-a", poli: "Poli Umum", dokter: null, keluhan: null,
    queue_number: `CMGG-${id.toUpperCase()}`, legacy_record_no: null, called_at: null, checked_in_at: null, service_started_at: null,
    service_finished_at: null, checked_out_at: null, archived_at: null,
    pets: { name: pet, species: "Kucing", breed: null, dob: null, photo_url: null },
    customers: { name: owner, phone, customer_review_statuses: null },
    branches: { code: "VET_CMGG" }, inpatient_records: [], invoices: [], ...extra,
  };
}

const time = (value: unknown) => Date.parse(String(value));
const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");
/** Tiruan `or` pencarian: cukup untuk kata kunci teks / HP di fixture ini. */
function cocok(row: Record<string, unknown>, ops: Call["ops"]): boolean {
  const orOps = ops.filter(([op]) => op === "or");
  if (!orOps.length) return true;
  const kunjungan = String(orOps.find(([, a]) => a.length === 1)?.[1][0] ?? "");
  const kueri = /queue_number\.ilike\."\*(.*?)\*"/.exec(kunjungan)?.[1].toLowerCase() ?? "";
  const pemilik = String(orOps.find(([, a]) => (a[1] as { referencedTable?: string })?.referencedTable === "cari_pemilik")?.[1][0] ?? "");
  const pet = row.pets as { name: string }, cust = row.customers as { name: string; phone: string };
  const varianHp = [...pemilik.matchAll(/phone\.match\.([^,]+)/g)].map((m) => m[1].replace(/\\D\?/g, ""));
  return pet.name.toLowerCase().includes(kueri) || cust.name.toLowerCase().includes(kueri)
    || String(row.queue_number).toLowerCase().includes(kueri)
    || varianHp.some((v) => digits(cust.phone).includes(v));
}
function apply(call: Call): Reply {
  if (call.name !== "visits") return { data: [] };
  let rows = s.rows.filter((row) => cocok(row, call.ops) && call.ops.every(([op, args]) => {
    const [column, value] = args as [string, unknown];
    switch (op) {
      case "in": return (value as unknown[]).includes(row[column]);
      case "eq": return row[column] === value;
      case "neq": return row[column] !== value;
      case "is": return row[column] === value;
      case "not": return row[column] !== null;
      case "gte": return time(row[column]) >= time(value);
      case "lt": return time(row[column]) < time(value);
      default: return true;
    }
  }));
  const order = call.ops.find(([op]) => op === "order")?.[1] as [string, { ascending: boolean }] | undefined;
  if (order) rows = [...rows].sort((a, b) => (time(a[order[0]]) - time(b[order[0]])) * (order[1].ascending ? 1 : -1));
  const limit = call.ops.find(([op]) => op === "limit")?.[1][0] as number | undefined;
  return { data: limit === undefined ? rows : rows.slice(0, limit) };
}

async function render(params: Record<string, string> = {}) {
  s.rt = roundTripClient(apply, { userId: "staff-pagi" });
  return renderToStaticMarkup(await Page({ searchParams: Promise.resolve(params) }));
}
const visitCalls = () => s.rt!.calls.filter((c) => c.name === "visits");
const searchCalls = () => visitCalls().filter((c) => c.ops.some(([op]) => op === "or"));

beforeEach(() => {
  s.rows = [
    visit("a001", "Menunggu", "2026-11-28T02:00:00Z", "Bubu", "Andi Saputra", "0812-3456-7890"),
    visit("a002", "Diperiksa", "2026-11-28T03:00:00Z", "Milo", "Siti", "+62 857 1111 2222"),
    visit("a003", "Selesai", "2026-11-28T04:00:00Z", "Bubu Kecil", "Rina", "0899"),
    // Kemarin, belum dibayar (ikut "belum selesai dari hari sebelumnya").
    visit("b007", "Pembayaran", "2026-11-27T05:00:00Z", "Bubu Lama", "Joko", "0813"),
    visit("b008", "Menunggu", "2026-11-27T06:00:00Z", "Kiko", "Budi", "0877"),
    // Bulan lalu, sudah selesai: hanya ketemu lewat "semua tanggal".
    visit("c009", "Selesai", "2026-10-03T05:00:00Z", "Bubu Oktober", "Andi Saputra", "0812-3456-7890"),
    // Cabang lain: tidak pernah tampil.
    visit("x001", "Menunggu", "2026-11-28T02:30:00Z", "Bubu Cabang Lain", "Andi Saputra", "081234567890", { branch_id: "branch-b" }),
  ];
});

it("renders a search box that keeps the date/branch filters and adds no extra database round trip", async () => {
  const html = await render();
  expect(html).toContain('aria-label="Cari pasien antrian"');
  expect(html).toContain('name="q"');
  expect(html).toContain('name="semua_tanggal"');
  expect(searchCalls()).toHaveLength(0);
  const waves = Math.max(...s.rt!.calls.map((c) => c.wave));
  const withSearch = await render({ q: "bubu" });
  expect(Math.max(...s.rt!.calls.map((c) => c.wave))).toBe(waves);
  expect(withSearch).toContain("Bubu");
});

it("searches within the chosen date, branch and status tab, including unfinished patients from earlier days", async () => {
  const html = await render({ q: "bubu" }); // tab default Aktif = belum Selesai
  expect(html).toContain('href="/klinik/antrian/a001"');
  expect(html).toContain('href="/klinik/antrian/b007"'); // kemarin, belum dibayar
  expect(html).not.toContain('href="/klinik/antrian/b008"'); // kemarin, belum selesai, tapi tidak cocok
  expect(html).not.toContain('href="/klinik/antrian/a003"'); // Selesai, bukan tab Aktif
  expect(html).not.toContain('href="/klinik/antrian/a002"'); // tidak cocok
  expect(html).not.toContain('href="/klinik/antrian/c009"'); // tanggal lain
  expect(html).not.toContain('href="/klinik/antrian/x001"'); // cabang lain
  expect(html).toContain("2 kunjungan cocok dengan");
  // Tab Aktif menyembunyikan kunjungan Selesai: layar menawarkan tab Semua Antrian dengan kata kunci yang sama.
  expect(html).toContain("Tab ini tidak memuat kunjungan yang sudah Selesai");
  expect(html).toContain('href="/klinik/antrian?filter=semua&amp;tanggal=2026-11-28&amp;cabang=&amp;q=bubu"');
  // Baris hari ini dan baris sisa sama-sama dibaca dengan saringan pencarian dan cabang aktif.
  expect(searchCalls()).toHaveLength(2);
  for (const c of searchCalls()) expect(c.ops).toContainEqual(["in", ["branch_id", ["branch-a"]]]);
  // Penghitung kartu tetap menghitung seluruh antrian hari itu (tanpa saringan pencarian).
  expect(visitCalls().filter((c) => !c.ops.some(([op]) => op === "or"))).toHaveLength(1);
});

it("finds the same owner by 0812.. and +62 812..", async () => {
  for (const q of ["0812 3456", "+62812-3456"]) {
    const html = await render({ q, filter: "semua" });
    expect(html).toContain('href="/klinik/antrian/a001"');
    expect(html).not.toContain('href="/klinik/antrian/a002"');
  }
});

it("searches all dates newest first, capped at 100, still inside the branch and status tab", async () => {
  const html = await render({ q: "bubu", semua_tanggal: "1", filter: "semua" });
  const [cari] = searchCalls();
  expect(searchCalls()).toHaveLength(1); // tanpa bacaan sisa: semua tanggal sudah tercakup
  expect(cari.ops.some(([op]) => op === "gte" || op === "lt")).toBe(false);
  expect(cari.ops).toContainEqual(["limit", [100]]);
  expect(cari.ops).toContainEqual(["order", ["created_at", { ascending: false }]]);
  expect(cari.ops).toContainEqual(["in", ["branch_id", ["branch-a"]]]);
  expect(html).toContain('href="/klinik/antrian/c009"');
  expect(html).toContain('href="/klinik/antrian/a003"');
  expect(html).not.toContain('href="/klinik/antrian/x001"');
  expect(html.indexOf("/klinik/antrian/a003")).toBeLessThan(html.indexOf("/klinik/antrian/c009"));
  expect(html).toContain("di semua tanggal (terbaru dulu)");
  expect(html).not.toContain("Tab ini tidak memuat kunjungan yang sudah Selesai");
  expect(html).toContain("3 Okt"); // baris tanggal lain membawa tanggalnya
  expect(html).not.toContain("BELUM SELESAI DARI HARI SEBELUMNYA");
  expect(html).toMatch(/name="semua_tanggal" checked=""/);

  const selesai = await render({ q: "bubu", semua_tanggal: "1", filter: "menunggu" });
  expect(searchCalls()[0].ops).toContainEqual(["eq", ["status", "Menunggu"]]);
  expect(selesai).toContain('href="/klinik/antrian/a001"');
  expect(selesai).not.toContain('href="/klinik/antrian/c009"');
});

it("warns when the all-dates result hits the 100-row cap", async () => {
  s.rows = Array.from({ length: 105 }, (_, i) =>
    visit(`r${i}`, "Selesai", new Date(Date.UTC(2026, 9, 1) + i * 3_600_000).toISOString(), "Bubu", "Andi", "0812"));
  const html = await render({ q: "bubu", semua_tanggal: "1", filter: "semua" });
  expect(html).toContain("100 kunjungan cocok");
  expect(html).toContain("Menampilkan 100 kunjungan terbaru");
});

it("keeps the search in status tabs, offers Reset, and explains empty or too-short searches", async () => {
  const html = await render({ q: "zzz-tidak-ada", semua_tanggal: "1" });
  expect(html).toContain("q=zzz-tidak-ada");
  expect(html).toContain("filter=menunggu&amp;tanggal=2026-11-28&amp;cabang=&amp;q=zzz-tidak-ada&amp;semua_tanggal=1");
  expect(html).toContain('aria-label="Hapus pencarian"');
  expect(html).toContain("Tidak ada pasien yang cocok dengan");

  const pendek = await render({ q: "b" });
  expect(pendek).toContain("Ketik minimal 2 huruf/angka");
  expect(searchCalls()).toHaveLength(0);
  expect(pendek).toContain('href="/klinik/antrian/a001"'); // daftar tetap tampil, tidak disaring
});
