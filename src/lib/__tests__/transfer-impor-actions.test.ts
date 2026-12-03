import ExcelJS from "exceljs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { clientHolder, refusal, revalidate } = vi.hoisted(() => ({ clientHolder: { db: null as unknown }, refusal: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => clientHolder.db }));
vi.mock("@/lib/role-action-access", async (orig) => ({ ...(await orig<typeof import("@/lib/role-action-access")>()), roleActionRefusal: refusal }));
vi.mock("next/cache", () => ({ revalidatePath: revalidate }));
vi.mock("@/lib/tanggal", async (orig) => ({ ...(await orig<typeof import("@/lib/tanggal")>()), hariIniWIB: () => "2026-12-03" }));
import { periksaImporTransfer, postingImporTransfer } from "@/app/(app)/kas-bank/transfer/impor/actions";

type Row = Record<string, unknown>;
type Fake = {
  role: string; active: boolean; closed: string | null; cabangOk: boolean; existing: Row[]; posted: Map<string, Row>; voided: Set<string>;
  rpc: ReturnType<typeof vi.fn>; failAt: number | null; seq: number;
};
const REK = [
  { id: "a", nama: "Bank BCA Toko (1740260461)", jenis: "Bank", coa_code: "120001", no_rekening: null, branch_id: null, is_active: true },
  { id: "b", nama: "Bank BCA Gudang (4270242486)", jenis: "Bank", coa_code: "120003", no_rekening: null, branch_id: null, is_active: true },
  { id: "c", nama: "Kas Toko CMS", jenis: "Kas", coa_code: "110006", no_rekening: null, branch_id: "br1", is_active: true },
];
function chain(result: () => { data: unknown; error: unknown }) {
  const c: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "is", "order"]) c[m] = () => c;
  c.maybeSingle = async () => result();
  c.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(result()).then(resolve, reject);
  return c;
}
function install(over: Partial<Fake> = {}): Fake {
  const f: Fake = { role: "FINANCE", active: true, closed: "2026-10-31", cabangOk: true, existing: [], posted: new Map(), voided: new Set(), rpc: vi.fn(), failAt: null, seq: 0, ...over };
  f.rpc.mockImplementation(async (name: string, args: Row) => {
    if (name === "user_can_access_branch") return { data: f.cabangOk, error: null };
    if (name === "get_cash_transfer_result") return { data: f.posted.get(String(args.p_request_key)) ?? null, error: null };
    if (name === "mutate_cash_transfer") {
      const key = String(args.p_request_key);
      if (f.posted.has(key)) return { data: f.posted.get(key), error: null };  // replay seperti RPC asli
      if (f.failAt !== null && f.seq === f.failAt) return { data: null, error: { code: "55P03", message: "lock timeout" } };
      f.seq += 1;
      const res = { transfer_id: `t${f.seq}`, no_transfer: `TF.2026.12.${String(f.seq).padStart(5, "0")}`, journal_entry_id: `j${f.seq}`, revision: 0 };
      f.posted.set(key, res);
      return { data: res, error: null };
    }
    throw new Error(`rpc tak dikenal ${name}`);
  });
  clientHolder.db = {
    auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) },
    rpc: f.rpc,
    from: (table: string) => {
      if (table === "profiles") return chain(() => ({ data: { role: f.role, is_active: f.active }, error: null }));
      if (table === "cash_accounts") return chain(() => ({ data: REK, error: null }));
      if (table === "branches") return chain(() => ({ data: [{ id: "br1", name: "Ciomas", is_active: true }], error: null }));
      if (table === "accounting_locks") return chain(() => ({ data: { closed_until: f.closed }, error: null }));
      if (table === "coa_accounts") return chain(() => ({ data: [
        ...REK.map((r) => ({ code: r.coa_code, is_active: true, is_header: false, type: "ASET", normal_balance: "D" })),
        { code: "740010", is_active: true, is_header: false, type: "BEBAN", normal_balance: "D" },
        { code: "182010", is_active: true, is_header: false, type: "ASET", normal_balance: "D" },
      ], error: null }));
      if (table === "cash_transfers") return chain(() => ({ data: [...f.existing, ...[...f.voided].map((id) => ({ id, voided_at: "2026-12-02" }))], error: null }));
      throw new Error(`tabel tak dikenal ${table}`);
    },
  };
  return f;
}
const HEADER = "Tanggal;Rekening Asal;Rekening Tujuan;Nominal;Keterangan\n";
const form = (csv: string, extra: Record<string, string> = {}, name = "transfer.csv") => {
  const d = new FormData(); d.set("file", new File([csv], name, { type: "text/csv" }));
  for (const [k, v] of Object.entries(extra)) d.set(k, v); return d;
};
const OK3 = HEADER + "2026-12-01;Bank BCA Toko;Bank BCA Gudang;1.000.000;a\n2026-12-01;120003;120001;250000,50;b\n2026-12-02;Kas Toko CMS;Bank BCA Toko;75000;c\n";
const KONF = { konfirmasi: "1" };

beforeEach(() => { vi.clearAllMocks(); refusal.mockResolvedValue(null); });

describe("periksaImporTransfer (pratinjau, tanpa menulis)", () => {
  it("validates every row and never calls the posting RPC", async () => {
    const f = install();
    const r = await periksaImporTransfer(form(OK3));
    expect(r).toMatchObject({ ok: true, jumlahOk: 3, jumlahError: 0, bisaPosting: true, totalOk: 1325000.5 });
    expect(f.rpc.mock.calls.some(([n]) => n === "mutate_cash_transfer")).toBe(false);
    if (r.ok) expect(r.rows[2]).toMatchObject({ asalCabangId: "br1", antarCabang: true });
  });
  it("reports per-row errors and blocks posting", async () => {
    install();
    const r = await periksaImporTransfer(form(HEADER + "2026-12-01;Bank BCA Toko;Bank BCA Toko;1;x\n2026-12-09;Bank BCA Toko;Bank BCA Gudang;5;x\n2026-10-15;Bank BCA Toko;Bank BCA Gudang;5;x\n2026-12-01;Nope;Bank BCA Gudang;5;x\n2026-12-01;Bank BCA Toko;Bank BCA Gudang;-5;x\n"));
    expect(r).toMatchObject({ ok: true, jumlahOk: 0, jumlahError: 5, bisaPosting: false });
    if (r.ok) expect(r.rows.map((x) => x.errors[0])).toEqual([
      "Rekening asal dan tujuan tidak boleh sama.", "Tanggal tidak boleh di masa depan.", "Periode akuntansi sudah ditutup sampai 2026-10-31.", expect.stringContaining("tidak ditemukan"), expect.stringContaining("positif"),
    ]);
  });
  it("flags a transfer already posted by someone (duplicate warning, not an error)", async () => {
    install({ existing: [{ no_transfer: "TF.2026.12.00007", tanggal: "2026-12-01", from_account_id: "a", to_account_id: "b", jumlah: 1000000 }] });
    const r = await periksaImporTransfer(form(OK3));
    expect(r).toMatchObject({ ok: true, jumlahError: 0, jumlahPeringatan: 1 });
    if (r.ok) expect(r.rows[0].warnings[0]).toContain("TF.2026.12.00007");
  });
  it("rejects branch access, non-finance roles, inactive profiles, denied action policy and bad files", async () => {
    install({ cabangOk: false });
    const r = await periksaImporTransfer(form(OK3));
    expect(r).toMatchObject({ ok: true, jumlahError: 3 });
    for (const over of [{ role: "KASIR" }, { role: "DOKTER" }, { active: false }]) {
      const f = install(over);
      expect(await periksaImporTransfer(form(OK3))).toMatchObject({ ok: false, error: expect.stringContaining("OWNER/ADMIN/FINANCE") });
      expect(f.rpc).not.toHaveBeenCalled();
    }
    install(); refusal.mockResolvedValueOnce({ ok: false, outcome: "rejected", code: "ROLE_ACTION_DENIED", message: "Tindakan ini tidak diizinkan" });
    expect(await periksaImporTransfer(form(OK3))).toEqual({ ok: false, error: "Tindakan ini tidak diizinkan" });
    expect(refusal).toHaveBeenLastCalledWith(expect.anything(), "bank.cash_transfer.create");
    install();
    expect(await periksaImporTransfer(form("x", {}, "a.pdf"))).toMatchObject({ ok: false });
    expect(await periksaImporTransfer(new FormData())).toMatchObject({ ok: false });
  });
  it.each(["OWNER", "ADMIN", "ADMIN_UMUM", "FINANCE"])("allows %s like the transfer form", async (role) => {
    install({ role });
    expect(await periksaImporTransfer(form(OK3))).toMatchObject({ ok: true, jumlahOk: 3 });
  });
});

describe("postingImporTransfer", () => {
  it("posts every row through mutate_cash_transfer with the same header shape as the form, one key per row", async () => {
    const f = install();
    const r = await postingImporTransfer(form(OK3, KONF));
    expect(r).toMatchObject({ ok: true, lengkap: true, jumlahPosted: 3, totalPosted: 1325000.5 });
    const calls = f.rpc.mock.calls.filter(([n]) => n === "mutate_cash_transfer").map(([, a]) => a);
    expect(calls).toHaveLength(3);
    expect(new Set(calls.map((a) => a.p_request_key)).size).toBe(3);
    expect(calls.every((a) => a.p_action === "create" && a.p_transfer_id === null && a.p_expected_revision === null && a.p_reason === null)).toBe(true);
    expect(calls[2].p_header).toEqual({ tanggal: "2026-12-02", from_account_id: "c", to_account_id: "a", jumlah: 75000, biaya_admin: 0, branch_id: "br1", to_branch_id: null, keterangan: "c" });
    expect(calls[1].p_header).toMatchObject({ jumlah: 250000.5 });
    expect(r.ok && r.rows.map((x) => x.noTransfer)).toEqual(["TF.2026.12.00001", "TF.2026.12.00002", "TF.2026.12.00003"]);
    expect(r.ok && Buffer.from(r.xlsxBase64, "base64").subarray(0, 2).toString()).toBe("PK");
    expect(revalidate).toHaveBeenCalledWith("/kas-bank/transfer");
  });
  it("all-or-nothing gate: one bad row means no RPC call at all", async () => {
    const f = install();
    const r = await postingImporTransfer(form(OK3 + "2026-12-01;Nope;Bank BCA Gudang;5;x\n", KONF));
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("Tidak ada yang diposting") });
    expect(f.rpc.mock.calls.some(([n]) => n === "mutate_cash_transfer")).toBe(false);
  });
  it("requires the confirmation tick and, with duplicate warnings, the warning tick", async () => {
    const f = install({ existing: [{ no_transfer: "TF.1", tanggal: "2026-12-01", from_account_id: "a", to_account_id: "b", jumlah: 1000000 }] });
    expect(await postingImporTransfer(form(OK3))).toMatchObject({ ok: false, error: expect.stringContaining("konfirmasi") });
    expect(await postingImporTransfer(form(OK3, KONF))).toMatchObject({ ok: false, error: expect.stringContaining("peringatan") });
    expect(f.rpc.mock.calls.some(([n]) => n === "mutate_cash_transfer")).toBe(false);
    expect(await postingImporTransfer(form(OK3, { ...KONF, konfirmasi_peringatan: "1" }))).toMatchObject({ ok: true, jumlahPosted: 3 });
  });
  it("refuses roles outside OWNER/ADMIN/ADMIN_UMUM/FINANCE and a denied role-action policy", async () => {
    const f = install({ role: "KASIR" });
    expect(await postingImporTransfer(form(OK3, KONF))).toMatchObject({ ok: false });
    install(); refusal.mockResolvedValue({ ok: false, outcome: "rejected", code: "ROLE_ACTION_DENIED", message: "Tindakan ini tidak diizinkan" });
    const g = install(); refusal.mockResolvedValue({ ok: false, outcome: "rejected", code: "X", message: "Tindakan ini tidak diizinkan" });
    expect(await postingImporTransfer(form(OK3, KONF))).toEqual({ ok: false, error: "Tindakan ini tidak diizinkan" });
    expect(f.rpc.mock.calls.length + g.rpc.mock.calls.length).toBe(0);
  });
  it("re-uploading the same file never double posts: replayed rows are recognised and skipped", async () => {
    const f = install();
    await postingImporTransfer(form(OK3, KONF));
    expect(f.seq).toBe(3);
    const preview = await periksaImporTransfer(form(OK3));
    expect(preview).toMatchObject({ ok: true, jumlahOk: 0, jumlahSudah: 3, bisaPosting: false });
    const again = await postingImporTransfer(form(OK3, KONF));
    expect(again).toMatchObject({ ok: false, error: expect.stringContaining("sudah terposting") });
    expect(f.seq).toBe(3);
    expect(f.posted.size).toBe(3);
  });
  it("stops at the first failure, marks the rest as not processed, and a re-upload resumes without duplicates", async () => {
    const f = install({ failAt: 1 });
    const r = await postingImporTransfer(form(OK3, KONF));
    expect(r).toMatchObject({ ok: true, lengkap: false, jumlahPosted: 1 });
    expect(r.ok && r.rows.map((x) => x.status)).toEqual(["posted", "gagal", "belum"]);
    expect(r.ok && r.rows[1].pesan).toContain("Unggah berkas yang sama");
    expect(f.rpc.mock.calls.filter(([n]) => n === "mutate_cash_transfer")).toHaveLength(2);
    f.failAt = null;
    const preview = await periksaImporTransfer(form(OK3));
    expect(preview).toMatchObject({ ok: true, jumlahSudah: 1, jumlahOk: 2 });
    const retry = await postingImporTransfer(form(OK3, KONF));
    expect(retry).toMatchObject({ ok: true, lengkap: true, jumlahPosted: 2 });
    expect(retry.ok && retry.rows.map((x) => x.status)).toEqual(["sudah", "posted", "posted"]);
    expect(f.posted.size).toBe(3);
  });
  it("treats an incomplete RPC result as a failure and never claims success", async () => {
    const f = install();
    f.rpc.mockImplementation(async (name: string) => name === "mutate_cash_transfer" ? { data: { transfer_id: "t" }, error: null } : { data: name === "user_can_access_branch" ? true : null, error: null });
    const r = await postingImporTransfer(form(OK3, KONF));
    expect(r).toMatchObject({ ok: true, lengkap: false, jumlahPosted: 0 });
    expect(r.ok && r.rows[0].status).toBe("gagal");
  });
  it("a different file (even one changed row) gets different keys, so only an identical file is idempotent", async () => {
    const f = install();
    await postingImporTransfer(form(OK3, KONF));
    const edited = OK3.replace("75000", "75001");
    const preview = await periksaImporTransfer(form(edited));
    expect(preview).toMatchObject({ ok: true, jumlahSudah: 0 });
    expect(f.posted.size).toBe(3);
  });
  it("a previously imported row whose transfer was later voided blocks the re-upload", async () => {
    const f = install();
    await postingImporTransfer(form(OK3, KONF));
    f.voided.add("t1");
    const preview = await periksaImporTransfer(form(OK3));
    expect(preview).toMatchObject({ ok: true, jumlahError: 1 });
    expect(preview.ok && preview.rows[0].errors[0]).toContain("dibatalkan");
  });
  it("reads xlsx uploads the same way as csv", async () => {
    install();
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("Transfer");
    sheet.addRow(["Tanggal", "Rekening Asal", "Rekening Tujuan", "Nominal", "Keterangan"]);
    sheet.addRow([new Date(Date.UTC(2026, 11, 1)), "Bank BCA Toko", "Bank BCA Gudang", 1000000, "x"]);
    const d = new FormData();
    d.set("file", new File([new Uint8Array(await book.xlsx.writeBuffer())], "t.xlsx"));
    expect(await periksaImporTransfer(d)).toMatchObject({ ok: true, jumlahOk: 1, totalOk: 1000000 });
  });
});
